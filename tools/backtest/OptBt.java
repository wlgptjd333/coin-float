import java.nio.file.*;
import java.time.*;
import java.util.*;

/**
 * Options-expiry check for counter-trend use (data from OptFetch.java).
 *   java OptBt.java data
 * A  Deribit Friday 08:00 UTC expiries (weekly / month-end / quarter-end) against Mon-Thu 08:00: size of the move around
 *    08:00, and whether the move into 08:00 reverses after it (fade return).
 * B  15m flush lows (new 20-bar low) near an expiry against other times.
 * C  Round-strike pinning at 08:00.
 * D  Max pain (stand-in from cumulative traded volume per strike; strike-level open interest has no public history):
 *    does the price move from the cut (7 / 3 / 1 day before) toward it by expiry? Placebos: the same level one week later,
 *    and a plain average of past prices (max pain from traded volume sits where price has traded).
 * E  Biggest call strike above / put strike below the price at the cut: touched less often than the same distance a week
 *    later? What happens 1 h / 4 h after the first touch?
 */
public class OptBt {
    static final long M5 = 300000L, H = 3600000L, D = 86400000L;

    static class Series { long[] t; double[] o, h, l, c; }

    static Series load(Path p) throws Exception {
        List<String> rows = Files.readAllLines(p);
        Series s = new Series();
        int n = rows.size();
        s.t = new long[n]; s.o = new double[n]; s.h = new double[n]; s.l = new double[n]; s.c = new double[n];
        for (int i = 0; i < n; i++) {
            String[] f = rows.get(i).split(",");
            s.t[i] = Long.parseLong(f[0]); s.o[i] = Double.parseDouble(f[1]); s.h[i] = Double.parseDouble(f[2]);
            s.l[i] = Double.parseDouble(f[3]); s.c[i] = Double.parseDouble(f[4]);
        }
        return s;
    }

    /** index of the bar that opens at or before t */
    static int at(Series s, long t) {
        int i = Arrays.binarySearch(s.t, t);
        return i >= 0 ? i : -i - 2;
    }

    /** price at time t: open of the bar starting at t (NaN outside the data or across a gap) */
    static double px(Series s, long t) {
        int i = at(s, t);
        if (i < 0 || i >= s.t.length || t - s.t[i] > 30 * 60000L) return Double.NaN;
        return s.t[i] == t ? s.o[i] : s.c[i];
    }

    static boolean lastFriday(ZonedDateTime z) { return z.plusDays(7).getMonthValue() != z.getMonthValue(); }

    /** 0 Mon-Thu, 1 weekly Friday, 2 month-end Friday, 3 quarter-end Friday, -1 other */
    static int kind(long t) {
        ZonedDateTime z = Instant.ofEpochMilli(t).atZone(ZoneOffset.UTC);
        DayOfWeek d = z.getDayOfWeek();
        if (d.getValue() <= 4) return 0;
        if (d != DayOfWeek.FRIDAY) return -1;
        if (!lastFriday(z)) return 1;
        return z.getMonthValue() % 3 == 0 ? 3 : 2;
    }

    static final String[] KIND = {"Mon-Thu 08:00", "weekly Fri", "month-end Fri", "quarter-end Fri"};

    static class Acc {
        double s, ss; int n;
        void add(double x) { if (Double.isNaN(x)) return; s += x; ss += x * x; n++; }
        double mean() { return n == 0 ? Double.NaN : s / n; }
        double sd() { return n < 2 ? Double.NaN : Math.sqrt(Math.max(0, (ss - s * s / n) / (n - 1))); }
        double t() { return mean() / (sd() / Math.sqrt(n)); }
    }

    static String f(double x, int d) { return Double.isNaN(x) ? "  -  " : String.format("%" + (d + 5) + "." + d + "f", x); }
    static String pct(Acc a) { return f(a.mean() * 100, 3) + "% (t" + f(a.t(), 1) + ")"; }

    static double ln(double a, double b) { return Math.log(b / a); }

    public static void main(String[] a) throws Exception {
        String dir = a[0];
        for (String cur : new String[]{"BTC", "ETH"}) {
            Series s = load(Paths.get(dir, cur + "USDT_5m.csv"));
            System.out.println("\n================ " + cur + "  5m candles " + Instant.ofEpochMilli(s.t[0]) + " .. " + Instant.ofEpochMilli(s.t[s.t.length - 1]) + " ================");
            partA(s);
            partB(s);
            partB2(s);
            partC(s, cur);
            partDE(dir, s, cur);
            partLive(dir, s, cur);
        }
    }

    /** today's expiries: max pain from open interest vs from lifetime traded volume (how good is the stand-in in D/E?) */
    static void partLive(String dir, Series s, String cur) throws Exception {
        Path p = Paths.get(dir, "deribit", cur + "_live.csv");
        if (!Files.exists(p)) return;
        double spot = s.c[s.c.length - 1];
        TreeMap<Long, TreeMap<Double, double[]>> oi = new TreeMap<>(), vol = new TreeMap<>();
        for (String r : Files.readAllLines(p)) {
            String[] f = r.split(",");
            long x = Long.parseLong(f[0]);
            double k = Double.parseDouble(f[1]);
            if (k < spot * 0.6 || k > spot * 1.6) continue;
            int side = f[2].equals("C") ? 0 : 1;
            oi.computeIfAbsent(x, q -> new TreeMap<>()).computeIfAbsent(k, q -> new double[2])[side] += Double.parseDouble(f[3]);
            vol.computeIfAbsent(x, q -> new TreeMap<>()).computeIfAbsent(k, q -> new double[2])[side] += Double.parseDouble(f[4]);
        }
        System.out.println("\nLive (" + cur + " spot " + Math.round(spot) + "): max pain from open interest vs from traded volume, biggest OI call / put strike");
        System.out.println("   expiry        OI notional $M   MP(OI)   MP(volume)   call wall(OI)  put wall(OI)   corr(OI share, volume share)");
        for (long x : oi.keySet()) {
            TreeMap<Double, double[]> o = oi.get(x), v = vol.get(x);
            double tot = 0, cw = 0, pw = 0, cb = 0, pb = 0;
            Acc so = new Acc();
            double sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0; int n = 0;
            double ot = 0, vt = 0;
            for (double[] q : o.values()) ot += q[0] + q[1];
            for (double[] q : v.values()) vt += q[0] + q[1];
            for (Map.Entry<Double, double[]> e : o.entrySet()) {
                double k = e.getKey(), c = e.getValue()[0], pp = e.getValue()[1];
                tot += c + pp;
                if (k > spot && c > cb) { cb = c; cw = k; }
                if (k < spot && pp > pb) { pb = pp; pw = k; }
                double[] w = v.get(k);
                for (int side = 0; side < 2; side++) {
                    double xx = e.getValue()[side] / ot, yy = w[side] / vt;
                    sx += xx; sy += yy; sxx += xx * xx; syy += yy * yy; sxy += xx * yy; n++;
                }
            }
            if (tot * spot < 20e6) continue;
            double corr = (n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
            System.out.println(String.format("   %s   %8.0f     %8.0f   %8.0f     %8.0f      %8.0f        %5.2f",
                    Instant.ofEpochMilli(x).toString().substring(0, 10), tot * spot / 1e6, maxPain(o), maxPain(v), cw, pw, corr));
        }
    }

    // ---------------------------------------------------------------- A
    static void partA(Series s) {
        System.out.println("\nA. Around 08:00 UTC (Deribit expiry time). |move| in %, fade = move after 08:00 in the direction against the move into it");
        System.out.println("   group               n   |-1h..0|  |0..+1h|  |0..+4h|  |0..+24h|   fade 1h after 4h in   fade 4h after 24h in   fade 24h after 24h in  fade 4h, |24h in|>3%  n");
        long first = (s.t[0] / D + 2) * D + 8 * H, last = s.t[s.t.length - 1] - 2 * D;
        for (int g = 0; g < 4; g++) {
            Acc pre1 = new Acc(), post1 = new Acc(), post4 = new Acc(), post24 = new Acc(), f1 = new Acc(), f4 = new Acc(), f24 = new Acc(), big = new Acc();
            for (long t = first; t < last; t += D) {
                if (kind(t) != g) continue;
                double p0 = px(s, t), pm1 = px(s, t - H), pm4 = px(s, t - 4 * H), pm24 = px(s, t - D), p1 = px(s, t + H), p4 = px(s, t + 4 * H), p24 = px(s, t + D);
                pre1.add(Math.abs(ln(pm1, p0)));
                post1.add(Math.abs(ln(p0, p1)));
                post4.add(Math.abs(ln(p0, p4)));
                post24.add(Math.abs(ln(p0, p24)));
                double in4 = ln(pm4, p0), in24 = ln(pm24, p0);
                f1.add(-Math.signum(in4) * ln(p0, p1));
                f4.add(-Math.signum(in24) * ln(p0, p4));
                f24.add(-Math.signum(in24) * ln(p0, p24));
                if (Math.abs(in24) > 0.03) big.add(-Math.signum(in24) * ln(p0, p4));
            }
            System.out.println(String.format("   %-16s %5d %s %s %s %s   %s   %s   %s   %s %4d", KIND[g], post1.n,
                    f(pre1.mean() * 100, 3), f(post1.mean() * 100, 3), f(post4.mean() * 100, 3), f(post24.mean() * 100, 3),
                    pct(f1), pct(f4), pct(f24), pct(big), big.n));
        }
        // hourly profile of 5m |return| on expiry Fridays vs Mon-Thu, 05:00-11:00
        System.out.println("   mean |5m move| by hour (UTC), %:   hour  Mon-Thu  weeklyFri  monthEnd+quarter");
        for (int hr = 5; hr <= 11; hr++) {
            Acc[] g = {new Acc(), new Acc(), new Acc()};
            for (int i = 1; i < s.t.length; i++) {
                long t = s.t[i];
                if ((t % D) / H != hr) continue;
                int k = kind(t - (t % D) + 8 * H);
                if (k < 0) continue;
                int gi = k == 0 ? 0 : k == 1 ? 1 : 2;
                g[gi].add(Math.abs(ln(s.c[i - 1], s.c[i])));
            }
            System.out.println(String.format("                                      %02d:00 %s %s %s", hr, f(g[0].mean() * 100, 3), f(g[1].mean() * 100, 3), f(g[2].mean() * 100, 3)));
        }
    }

    // ---------------------------------------------------------------- B
    static void partB(Series s) {
        // 15m bars from 5m
        int n = s.t.length / 3;
        ArrayList<double[]> b = new ArrayList<>();
        ArrayList<Long> bt = new ArrayList<>();
        for (int i = 0; i + 2 < s.t.length; ) {
            if (s.t[i] % (15 * 60000L) != 0) { i++; continue; }
            if (s.t[i + 2] - s.t[i] != 2 * M5) { i++; continue; }
            b.add(new double[]{s.o[i], Math.max(s.h[i], Math.max(s.h[i + 1], s.h[i + 2])), Math.min(s.l[i], Math.min(s.l[i + 1], s.l[i + 2])), s.c[i + 2]});
            bt.add(s.t[i]);
            i += 3;
        }
        System.out.println("\nB. 15m new 20-bar low / high (every such bar), reversal return from the bar's close; near = expiry Friday 08:00 within +-12 h");
        System.out.println("   side  where                   n   up%/down% 4h   mean 1h          mean 4h");
        for (int side = 0; side < 2; side++) {
            Acc[] r1 = {new Acc(), new Acc(), new Acc()}, r4 = {new Acc(), new Acc(), new Acc()};
            int[] win = new int[3];
            for (int i = 20; i + 16 < b.size(); i++) {
                long t = bt.get(i);
                if (bt.get(i + 16) - t != 16 * 15 * 60000L) continue;
                double ext = side == 0 ? Double.MAX_VALUE : -Double.MAX_VALUE;
                for (int j = i - 20; j < i; j++) ext = side == 0 ? Math.min(ext, b.get(j)[2]) : Math.max(ext, b.get(j)[1]);
                boolean hit = side == 0 ? b.get(i)[2] < ext : b.get(i)[1] > ext;
                if (!hit) continue;
                // nearest Friday 08:00
                long day8 = t - (t % D) + 8 * H;
                int g = 0;
                for (long cand : new long[]{day8 - D, day8, day8 + D}) {
                    if (Math.abs(t + 15 * 60000L - cand) > 12 * H) continue;
                    int k = kind(cand);
                    if (k == 1) g = Math.max(g, 1);
                    if (k >= 2) g = 2;
                }
                double c0 = b.get(i)[3], dir = side == 0 ? 1 : -1;
                double x1 = dir * ln(c0, b.get(i + 4)[3]), x4 = dir * ln(c0, b.get(i + 16)[3]);
                r1[g].add(x1); r4[g].add(x4);
                if (x4 > 0) win[g]++;
            }
            String[] gn = {"other times", "near weekly Fri", "near month/quarter end"};
            for (int g = 0; g < 3; g++)
                System.out.println(String.format("   %-5s %-22s %6d   %5.1f%%   %s   %s", side == 0 ? "low" : "high", gn[g], r4[g].n,
                        100.0 * win[g] / Math.max(1, r4[g].n), pct(r1[g]), pct(r4[g])));
        }
    }

    /** B with one number per event: anchors at month-end Friday 08:00 and placebo anchors; 15m new 20-bar highs / lows
     *  closing within +-12 h of the anchor, fade return 4 h later averaged per event, t over events. */
    static void partB2(Series s) {
        ArrayList<double[]> b = new ArrayList<>();
        ArrayList<Long> bt = new ArrayList<>();
        for (int i = 0; i + 2 < s.t.length; ) {
            if (s.t[i] % (15 * 60000L) != 0 || s.t[i + 2] - s.t[i] != 2 * M5) { i++; continue; }
            b.add(new double[]{s.o[i], Math.max(s.h[i], Math.max(s.h[i + 1], s.h[i + 2])), Math.min(s.l[i], Math.min(s.l[i + 1], s.l[i + 2])), s.c[i + 2]});
            bt.add(s.t[i]);
            i += 3;
        }
        long[] btA = new long[bt.size()];
        for (int i = 0; i < btA.length; i++) btA[i] = bt.get(i);
        String[] names = {"month-end Fri", "  pre 08:00 only", "  post 08:00 only", "  2020-2022", "  2023-2026", "placebo: last Wed", "placebo: Fri before", "placebo: 1st Fri"};
        System.out.println("\nB2. Same as B, one number per event (mean fade 4h of its 15m new extremes within +-12 h), t over events");
        System.out.println("   anchor                   highs: events  down%  mean 4h          lows: events  up%   mean 4h");
        for (int a = 0; a < names.length; a++) {
            StringBuilder line = new StringBuilder(String.format("   %-22s", names[a]));
            for (int side = 1; side >= 0; side--) {
                Acc ev = new Acc();
                int pos = 0;
                for (long day = (s.t[0] / D + 2) * D; day < s.t[s.t.length - 1] - 2 * D; day += D) {
                    long anc = day + 8 * H;
                    ZonedDateTime z = Instant.ofEpochMilli(anc).atZone(ZoneOffset.UTC);
                    boolean ok;
                    if (a <= 4) ok = z.getDayOfWeek() == DayOfWeek.FRIDAY && lastFriday(z);
                    else if (a == 5) ok = z.getDayOfWeek() == DayOfWeek.WEDNESDAY && lastFriday(z);
                    else if (a == 6) ok = z.getDayOfWeek() == DayOfWeek.FRIDAY && lastFriday(z.plusDays(7));
                    else ok = z.getDayOfWeek() == DayOfWeek.FRIDAY && z.getDayOfMonth() <= 7;
                    if (!ok) continue;
                    if (a == 3 && z.getYear() > 2022) continue;
                    if (a == 4 && z.getYear() <= 2022) continue;
                    Acc e = new Acc();
                    int i0 = Arrays.binarySearch(btA, anc - 13 * H);
                    if (i0 < 0) i0 = -i0 - 1;
                    for (int i = Math.max(20, i0); i + 16 < b.size() && btA[i] < anc + 12 * H; i++) {
                        long close = btA[i] + 15 * 60000L;
                        if (close < anc - 12 * H || close > anc + 12 * H) continue;
                        if (a == 1 && close > anc) continue;
                        if (a == 2 && close <= anc) continue;
                        if (btA[i + 16] - btA[i] != 16 * 15 * 60000L) continue;
                        double ext = side == 0 ? Double.MAX_VALUE : -Double.MAX_VALUE;
                        for (int j = i - 20; j < i; j++) ext = side == 0 ? Math.min(ext, b.get(j)[2]) : Math.max(ext, b.get(j)[1]);
                        if (side == 0 ? b.get(i)[2] >= ext : b.get(i)[1] <= ext) continue;
                        e.add((side == 0 ? 1 : -1) * ln(b.get(i)[3], b.get(i + 16)[3]));
                    }
                    if (e.n == 0) continue;
                    ev.add(e.mean());
                    if (e.mean() > 0) pos++;
                }
                line.append(String.format("        %4d   %5.1f%%  %s", ev.n, 100.0 * pos / Math.max(1, ev.n), pct(ev)));
            }
            System.out.println(line);
        }
    }

    // ---------------------------------------------------------------- C
    static double step(double p, double frac, double[] steps) {
        double best = steps[0];
        for (double x : steps) if (x <= p * frac) best = x;
        return best;
    }

    static void partC(Series s, String cur) {
        double[] steps = cur.equals("BTC") ? new double[]{50, 100, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000}
                : new double[]{1, 2, 5, 10, 25, 50, 100, 200, 250, 500, 1000};
        System.out.println("\nC. Round-strike pinning: distance from the nearest multiple of a strike step, as a share of the step (0 .. 0.5, 0.25 if no pin)");
        System.out.println("   group              n   fine step(~1.5%) 06:00 -> 08:00     coarse step(~6%) 06:00 -> 08:00");
        long first = (s.t[0] / D + 2) * D + 8 * H, last = s.t[s.t.length - 1] - D;
        for (int g = 0; g < 4; g++) {
            Acc f6 = new Acc(), f8 = new Acc(), c6 = new Acc(), c8 = new Acc();
            for (long t = first; t < last; t += D) {
                if (kind(t) != g) continue;
                double p6 = px(s, t - 2 * H), p8 = px(s, t);
                if (Double.isNaN(p6) || Double.isNaN(p8)) continue;
                double fs = step(p6, 0.015, steps), cs = step(p6, 0.06, steps);
                f6.add(dist(p6, fs)); f8.add(dist(p8, fs)); c6.add(dist(p6, cs)); c8.add(dist(p8, cs));
            }
            System.out.println(String.format("   %-16s %5d   %s -> %s (t vs .25 %s)     %s -> %s (t %s)", KIND[g], f8.n,
                    f(f6.mean(), 3), f(f8.mean(), 3), f((f8.mean() - 0.25) / (f8.sd() / Math.sqrt(f8.n)), 1),
                    f(c6.mean(), 3), f(c8.mean(), 3), f((c8.mean() - 0.25) / (c8.sd() / Math.sqrt(c8.n)), 1)));
        }
    }

    static double dist(double p, double st) { double r = p / st; return Math.abs(r - Math.rint(r)); }

    // ---------------------------------------------------------------- D, E
    static class Exp { long t; double del; TreeMap<Double, double[][]> k = new TreeMap<>(); }

    /** cumulative call / put volume per strike from daily bars that ended by the cut */
    static TreeMap<Double, double[]> cum(Exp e, long cut) {
        TreeMap<Double, double[]> m = new TreeMap<>();
        for (Map.Entry<Double, double[][]> x : e.k.entrySet()) {
            double c = 0, p = 0;
            for (double[] r : x.getValue()) {
                if (r[1] + D > cut) continue;
                if (r[0] == 0) c += r[2]; else p += r[2];
            }
            if (c > 0 || p > 0) m.put(x.getKey(), new double[]{c, p});
        }
        return m;
    }

    static double maxPain(TreeMap<Double, double[]> m) {
        double best = Double.NaN, bestV = Double.MAX_VALUE;
        for (double K : m.keySet()) {
            double v = 0;
            for (Map.Entry<Double, double[]> x : m.entrySet()) {
                double k = x.getKey();
                v += x.getValue()[0] * Math.max(K - k, 0) + x.getValue()[1] * Math.max(k - K, 0);
            }
            if (v < bestV) { bestV = v; best = K; }
        }
        return best;
    }

    static List<Exp> loadExp(String dir, String cur) throws Exception {
        if (!Files.exists(Paths.get(dir, "deribit", cur + "_delivery.csv"))) return new ArrayList<>();
        Map<Long, Double> del = new HashMap<>();
        for (String r : Files.readAllLines(Paths.get(dir, "deribit", cur + "_delivery.csv"))) {
            String[] f = r.split(",");
            del.put(Long.parseLong(f[0]), Double.parseDouble(f[1]));
        }
        List<Exp> out = new ArrayList<>();
        Path d = Paths.get(dir, "deribit", cur);
        if (!Files.isDirectory(d)) return out;
        try (DirectoryStream<Path> ds = Files.newDirectoryStream(d, "*.csv")) {
            for (Path p : ds) {
                Exp e = new Exp();
                e.t = Long.parseLong(p.getFileName().toString().replace(".csv", ""));
                e.del = del.getOrDefault(e.t, Double.NaN);
                Map<Double, List<double[]>> tmp = new HashMap<>();
                for (String r : Files.readAllLines(p)) {
                    String[] f = r.split(",");
                    tmp.computeIfAbsent(Double.parseDouble(f[0]), q -> new ArrayList<>())
                            .add(new double[]{f[1].equals("C") ? 0 : 1, Long.parseLong(f[2]), Double.parseDouble(f[3])});
                }
                for (Map.Entry<Double, List<double[]>> x : tmp.entrySet()) e.k.put(x.getKey(), x.getValue().toArray(new double[0][]));
                if (!e.k.isEmpty()) out.add(e);
            }
        }
        out.sort(Comparator.comparingLong(x -> x.t));
        return out;
    }

    static double avgPast(Series s, long cut, int days) {
        Acc a = new Acc();
        for (int i = 0; i < days * 24; i++) a.add(px(s, cut - i * H));
        return a.mean();
    }

    static void partDE(String dir, Series s, String cur) throws Exception {
        List<Exp> ex = loadExp(dir, cur);
        if (ex.isEmpty()) { System.out.println("\nD/E: no Deribit files"); return; }
        System.out.println("\nD. Max pain from cumulative traded volume (stand-in for open interest), " + ex.size() + " Friday expiries "
                + Instant.ofEpochMilli(ex.get(0).t).toString().substring(0, 10) + " .. " + Instant.ofEpochMilli(ex.get(ex.size() - 1).t).toString().substring(0, 10));
        System.out.println("   x = ln(maxpain / price at cut), y = ln(price at expiry / price at cut); slope = sum xy / sum x^2 (1 = ends at max pain, 0 = no pull)");
        System.out.println("   group            cut    n  median|x|  toward%  slope(t)        | placebo +7d: toward% slope(t)  | past-average level: toward% slope(t)");
        String[] gn = {"", "weekly", "month-end", "quarter-end"};
        for (int days : new int[]{7, 3, 1}) {
            for (int g = 1; g <= 4; g++) {
                List<Double> ax = new ArrayList<>();
                double sxy = 0, sxx = 0, pxy = 0, pxx = 0, mxy = 0, mxx = 0;
                List<double[]> pts = new ArrayList<>(), plc = new ArrayList<>(), avg = new ArrayList<>();
                for (Exp e : ex) {
                    int k = kind(e.t);
                    if (g <= 3 && k != g) continue;
                    long cut = e.t - days * D;
                    TreeMap<Double, double[]> m = cum(e, cut);
                    if (m.size() < 5) continue;
                    double mp = maxPain(m), p0 = px(s, cut), p1 = Double.isNaN(e.del) ? px(s, e.t) : e.del;
                    if (Double.isNaN(mp) || Double.isNaN(p0) || Double.isNaN(p1)) continue;
                    double x = ln(p0, mp), y = ln(p0, p1);
                    pts.add(new double[]{x, y});
                    ax.add(Math.abs(x));
                    double q0 = px(s, cut + 7 * D), q1 = px(s, e.t + 7 * D);
                    if (!Double.isNaN(q0) && !Double.isNaN(q1)) plc.add(new double[]{ln(q0, mp), ln(q0, q1)});
                    double av = avgPast(s, cut, 14);
                    avg.add(new double[]{ln(p0, av), y});
                }
                if (pts.size() < 5) continue;
                Collections.sort(ax);
                System.out.println(String.format("   %-14s T-%dd %4d   %5.2f%%   %s  | %s  | %s", g == 4 ? "all Fridays" : gn[g], days, pts.size(),
                        ax.get(ax.size() / 2) * 100, reg(pts), reg(plc), reg(avg)));
            }
        }
        // halves for all Fridays, T-3d
        System.out.println("   halves (all Fridays, T-3d):");
        for (int half = 0; half < 2; half++) {
            List<double[]> pts = new ArrayList<>();
            for (int i = half * ex.size() / 2; i < (half + 1) * ex.size() / 2; i++) {
                Exp e = ex.get(i);
                long cut = e.t - 3 * D;
                TreeMap<Double, double[]> m = cum(e, cut);
                if (m.size() < 5) continue;
                double mp = maxPain(m), p0 = px(s, cut), p1 = Double.isNaN(e.del) ? px(s, e.t) : e.del;
                if (Double.isNaN(p0) || Double.isNaN(p1)) continue;
                pts.add(new double[]{ln(p0, mp), ln(p0, p1)});
            }
            System.out.println("     " + (half == 0 ? "first " : "second") + " n " + pts.size() + "  " + reg(pts));
        }

        // E. walls
        System.out.println("\nE. Walls at T-3d: biggest call-volume strike above the price, biggest put-volume strike below. Window cut .. expiry");
        System.out.println("   wall   n  median dist  touched%  placebo +7d touched%  | after first touch, fade return: 1h            4h            (placebo 1h / 4h)");
        for (int side = 0; side < 2; side++) {
            int n = 0, touch = 0, ptouch = 0, pn = 0;
            Acc a1 = new Acc(), a4 = new Acc(), b1 = new Acc(), b4 = new Acc();
            List<Double> dist = new ArrayList<>();
            for (Exp e : ex) {
                long cut = e.t - 3 * D;
                TreeMap<Double, double[]> m = cum(e, cut);
                double p0 = px(s, cut);
                if (m.size() < 5 || Double.isNaN(p0)) continue;
                double wall = Double.NaN, best = 0;
                for (Map.Entry<Double, double[]> x : m.entrySet()) {
                    double k = x.getKey(), v = x.getValue()[side];
                    if (side == 0 ? k <= p0 : k >= p0) continue;
                    if (v > best) { best = v; wall = k; }
                }
                if (Double.isNaN(wall)) continue;
                double d = ln(p0, wall);
                n++; dist.add(Math.abs(d));
                double[] r = touchFade(s, cut, e.t, wall, side);
                if (r != null) { touch++; a1.add(r[0]); a4.add(r[1]); }
                double q0 = px(s, cut + 7 * D);
                if (!Double.isNaN(q0)) {
                    pn++;
                    double[] q = touchFade(s, cut + 7 * D, e.t + 7 * D, q0 * Math.exp(d), side);
                    if (q != null) { ptouch++; b1.add(q[0]); b4.add(q[1]); }
                }
            }
            Collections.sort(dist);
            System.out.println(String.format("   %-4s %4d   %5.2f%%      %5.1f%%     %5.1f%%               | n %3d  %s  %s  (n %3d  %s / %s)",
                    side == 0 ? "call" : "put", n, dist.isEmpty() ? 0 : dist.get(dist.size() / 2) * 100, 100.0 * touch / Math.max(1, n),
                    100.0 * ptouch / Math.max(1, pn), a1.n, pct(a1), pct(a4), b1.n, pct(b1), pct(b4)));
        }
    }

    /** first touch of the level between from and to (5m highs / lows); returns fade return 1 h and 4 h after the touch */
    static double[] touchFade(Series s, long from, long to, double level, int side) {
        int i = at(s, from), j = at(s, to);
        if (i < 0 || j < 0) return null;
        for (int q = i + 1; q < j && q < s.t.length; q++) {
            boolean hit = side == 0 ? s.h[q] >= level : s.l[q] <= level;
            if (!hit) continue;
            double p1 = px(s, s.t[q] + H), p4 = px(s, s.t[q] + 4 * H), dir = side == 0 ? -1 : 1;
            return new double[]{dir * ln(level, p1), dir * ln(level, p4)};
        }
        return null;
    }

    static String reg(List<double[]> pts) {
        if (pts.size() < 5) return "   -   ";
        double sxy = 0, sxx = 0;
        int toward = 0, cnt = 0;
        for (double[] p : pts) {
            sxy += p[0] * p[1]; sxx += p[0] * p[0];
            if (Math.abs(p[0]) < 0.001) continue;
            cnt++;
            if (Math.signum(p[0]) == Math.signum(p[1])) toward++;
        }
        double b = sxy / sxx, se = 0;
        for (double[] p : pts) { double r = p[1] - b * p[0]; se += r * r; }
        se = Math.sqrt(se / (pts.size() - 1) / sxx);
        return String.format("%5.1f%% %6.2f(t%5.1f)", 100.0 * toward / Math.max(1, cnt), b, b / se);
    }
}
