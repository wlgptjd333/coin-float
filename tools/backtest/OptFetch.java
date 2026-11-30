import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.util.regex.*;

/**
 * Public data for the options-expiry check (OptBt.java).
 *   klines  <dir> <fromYYYY-MM-DD> SYM...      Binance USD-M 5m candles -> <dir>/SYM_5m.csv (t,o,h,l,c,v)
 *   deribit <dir> <fromYYYY-MM-DD> CUR...      Deribit delivery prices and, for every Friday 08:00 UTC expiry since the date,
 *                                              daily traded volume of each option of that expiry with a strike within
 *                                              0.6x-1.6x of the delivery price -> <dir>/deribit/CUR/<expiryMs>.csv
 *                                              (strike,C|P,dayMs,volume). Strike-level open interest has no public history.
 *   live    <dir> CUR...                       today's open interest and lifetime daily volume of every live option
 *                                              (to check how close the volume stand-in is to real open interest)
 */
public class OptFetch {
    static HttpClient http = HttpClient.newBuilder().connectTimeout(java.time.Duration.ofSeconds(20)).build();

    static String get(String url) throws Exception {
        for (int attempt = 0; attempt < 8; attempt++) {
            try {
                HttpResponse<String> r = http.send(HttpRequest.newBuilder(URI.create(url)).timeout(java.time.Duration.ofSeconds(60)).GET().build(),
                        HttpResponse.BodyHandlers.ofString());
                if (r.statusCode() == 200) return r.body();
                if (r.statusCode() == 400 && !r.body().contains("too_many")) { System.out.println("HTTP 400 " + url + " " + r.body()); return null; }
            } catch (IOException e) { /* retry */ }
            Thread.sleep(1500L * (attempt + 1));
        }
        System.out.println("failed " + url);
        return null;
    }

    public static void main(String[] a) throws Exception {
        String mode = a[0], dir = a[1];
        if (mode.equals("klines")) klines(dir, day(a[2]), Arrays.copyOfRange(a, 3, a.length));
        else if (mode.equals("deribit")) for (int i = 3; i < a.length; i++) deribit(dir, day(a[2]), a[i]);
        else if (mode.equals("live")) for (int i = 2; i < a.length; i++) live(dir, a[i]);
    }

    static long day(String s) { return java.time.LocalDate.parse(s).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli(); }

    static void klines(String dir, long start, String[] syms) throws Exception {
        long now = System.currentTimeMillis() / 300000 * 300000;
        for (String sym : syms) {
            Path out = Paths.get(dir, sym + "_5m.csv");
            if (Files.exists(out) && Files.size(out) > 1000000) { System.out.println(sym + " 5m cached"); continue; }
            ArrayList<String> rows = new ArrayList<>();
            long from = start;
            while (from < now) {
                String body = get("https://fapi.binance.com/fapi/v1/klines?symbol=" + sym + "&interval=5m&limit=1500&startTime=" + from);
                if (body == null) break;
                String[] parts = body.substring(1, body.length() - 1).split("\\],\\[");
                long last = -1;
                for (String p : parts) {
                    p = p.replace("[", "").replace("]", "").replace("\"", "");
                    if (p.isEmpty()) continue;
                    String[] f = p.split(",");
                    long t = Long.parseLong(f[0]);
                    if (t >= now) continue;
                    rows.add(f[0] + "," + f[1] + "," + f[2] + "," + f[3] + "," + f[4] + "," + f[5]);
                    last = t;
                }
                if (last < 0) { from += 1500L * 300000; continue; }
                from = last + 300000;
                Thread.sleep(200);
            }
            Files.write(out, rows);
            System.out.println(sym + " 5m " + rows.size() + " rows");
        }
    }

    static final Pattern NAME = Pattern.compile("\"instrument_name\":\"([^\"]+)\"");
    static final Pattern EXP = Pattern.compile("\"expiration_timestamp\":(\\d+)");
    static final Pattern CRE = Pattern.compile("\"creation_timestamp\":(\\d+)");
    static final Pattern KIND = Pattern.compile("\"kind\":\"([a-z_]+)\"");

    /** instrument -> {expiry, creation} for the currency's inverse options (name CUR-DDMMMYY-STRIKE-C/P). */
    static Map<String, long[]> instruments(String host, String cur, boolean expired) throws Exception {
        String body = get("https://" + host + "/api/v2/public/get_instruments?currency=" + cur + "&kind=option&expired=" + expired + (expired ? "&include_old=true" : ""));
        Map<String, long[]> m = new HashMap<>();
        for (String obj : body.split("\\},\\{")) {
            Matcher n = NAME.matcher(obj), e = EXP.matcher(obj), c = CRE.matcher(obj);
            if (!n.find() || !e.find() || !c.find()) continue;
            String name = n.group(1);
            if (!name.startsWith(cur + "-") || name.split("-").length != 4) continue;
            m.put(name, new long[]{Long.parseLong(e.group(1)), Long.parseLong(c.group(1))});
        }
        return m;
    }

    static TreeMap<Long, Double> delivery(String dir, String cur) throws Exception {
        Path out = Paths.get(dir, "deribit", cur + "_delivery.csv");
        Files.createDirectories(out.getParent());
        TreeMap<Long, Double> d = new TreeMap<>();
        Pattern p = Pattern.compile("\"date\":\"([0-9-]+)\",\"delivery_price\":([0-9.eE+-]+)");
        for (int off = 0; off < 4000; off += 100) {
            String body = get("https://www.deribit.com/api/v2/public/get_delivery_prices?index_name=" + cur.toLowerCase() + "_usd&count=100&offset=" + off);
            Matcher m = p.matcher(body);
            int n = 0;
            while (m.find()) { d.put(day(m.group(1)) + 8 * 3600000L, Double.parseDouble(m.group(2))); n++; }
            if (n < 100) break;
        }
        ArrayList<String> rows = new ArrayList<>();
        for (Map.Entry<Long, Double> e : d.entrySet()) rows.add(e.getKey() + "," + e.getValue());
        Files.write(out, rows);
        System.out.println(cur + " delivery prices " + d.size());
        return d;
    }

    static final Pattern VOL = Pattern.compile("\"volume\":\\[([^\\]]*)\\]");
    static final Pattern TICKS = Pattern.compile("\"ticks\":\\[([^\\]]*)\\]");

    /** "dayMs,volume" rows for the instrument's daily bars from creation to the end time. */
    static List<String> dailyVolume(String host, String name, long from, long to) throws Exception {
        String body = get("https://" + host + "/api/v2/public/get_tradingview_chart_data?instrument_name=" + name
                + "&start_timestamp=" + from + "&end_timestamp=" + to + "&resolution=1D");
        List<String> rows = new ArrayList<>();
        if (body == null) return rows;
        Matcher v = VOL.matcher(body), t = TICKS.matcher(body);
        if (!v.find() || !t.find() || v.group(1).isEmpty()) return rows;
        String[] vs = v.group(1).split(","), ts = t.group(1).split(",");
        for (int i = 0; i < vs.length && i < ts.length; i++) {
            double x = Double.parseDouble(vs[i]);
            if (x > 0) rows.add(ts[i] + "," + vs[i]);
        }
        return rows;
    }

    static void deribit(String dir, long start, String cur) throws Exception {
        TreeMap<Long, Double> del = delivery(dir, cur);
        Map<String, long[]> ins = instruments("history.deribit.com", cur, true);
        System.out.println(cur + " expired options " + ins.size());
        // group by expiry, Fridays 08:00 UTC only
        TreeMap<Long, List<String>> byExp = new TreeMap<>();
        for (Map.Entry<String, long[]> e : ins.entrySet()) {
            long x = e.getValue()[0];
            if (x < start) continue;
            java.time.ZonedDateTime z = java.time.Instant.ofEpochMilli(x).atZone(java.time.ZoneOffset.UTC);
            if (z.getDayOfWeek() != java.time.DayOfWeek.FRIDAY || z.getHour() != 8) continue;
            Double dp = del.get(x);
            if (dp == null) continue;
            double k = Double.parseDouble(e.getKey().split("-")[2]);
            if (k < dp * 0.6 || k > dp * 1.6) continue;
            byExp.computeIfAbsent(x, q -> new ArrayList<>()).add(e.getKey());
        }
        int total = 0;
        for (List<String> l : byExp.values()) total += l.size();
        System.out.println(cur + " Friday expiries " + byExp.size() + ", instruments in range " + total);
        ExecutorService pool = Executors.newFixedThreadPool(8);
        AtomicInteger done = new AtomicInteger();
        for (Map.Entry<Long, List<String>> e : byExp.entrySet()) {
            Path out = Paths.get(dir, "deribit", cur, e.getKey() + ".csv");
            Files.createDirectories(out.getParent());
            if (Files.exists(out)) { done.addAndGet(e.getValue().size()); continue; }
            List<Future<List<String>>> fs = new ArrayList<>();
            for (String name : e.getValue()) {
                long[] info = ins.get(name);
                fs.add(pool.submit(() -> {
                    List<String> r = dailyVolume("history.deribit.com", name, info[1] - 86400000L, info[0]);
                    String[] p = name.split("-");
                    List<String> o = new ArrayList<>();
                    for (String x : r) o.add(p[2] + "," + p[3] + "," + x);
                    Thread.sleep(60);
                    return o;
                }));
            }
            List<String> rows = new ArrayList<>();
            for (Future<List<String>> f : fs) rows.addAll(f.get());
            Files.write(out, rows);
            int d = done.addAndGet(e.getValue().size());
            System.out.println(cur + " " + java.time.Instant.ofEpochMilli(e.getKey()) + " " + e.getValue().size() + " options, " + d + "/" + total);
        }
        pool.shutdown();
    }

    static final Pattern OI = Pattern.compile("\"open_interest\":([0-9.eE+-]+)");

    static void live(String dir, String cur) throws Exception {
        String body = get("https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=" + cur + "&kind=option");
        Map<String, Double> oi = new HashMap<>();
        for (String obj : body.split("\\},\\{")) {
            Matcher n = NAME.matcher(obj), o = OI.matcher(obj);
            if (n.find() && o.find()) oi.put(n.group(1), Double.parseDouble(o.group(1)));
        }
        Map<String, long[]> ins = instruments("www.deribit.com", cur, false);
        Path out = Paths.get(dir, "deribit", cur + "_live.csv");
        Files.createDirectories(out.getParent());
        ExecutorService pool = Executors.newFixedThreadPool(8);
        List<Future<String>> fs = new ArrayList<>();
        long now = System.currentTimeMillis();
        for (Map.Entry<String, long[]> e : ins.entrySet()) {
            String name = e.getKey();
            long[] info = e.getValue();
            fs.add(pool.submit(() -> {
                double v = 0;
                for (String r : dailyVolume("www.deribit.com", name, info[1] - 86400000L, now)) v += Double.parseDouble(r.split(",")[1]);
                String[] p = name.split("-");
                Thread.sleep(60);
                return info[0] + "," + p[2] + "," + p[3] + "," + oi.getOrDefault(name, 0.0) + "," + v;
            }));
        }
        List<String> rows = new ArrayList<>();
        for (Future<String> f : fs) rows.add(f.get());
        pool.shutdown();
        Files.write(out, rows);
        System.out.println(cur + " live options " + rows.size());
    }
}
