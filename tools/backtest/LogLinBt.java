import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

/**
 * Fair, distance-matched backtest comparing Linear vs Log vs Linear+Log Confluence
 * for auto-analysis trendlines and Fibonacci retracements (matching analysis.js).
 */
public class LogLinBt {

    static final String DATA_DIR = "c:\\Users\\User\\dev\\coin-float\\tools\\backtest\\data";
    static final double[] FIB_R = {0.236, 0.382, 0.5, 0.618, 0.786};
    static final double[] FIB_SUB = {0.382, 0.5, 0.618, 0.786};

    static final class Bar {
        final long time;
        final double open, high, low, close;
        Bar(long time, double open, double high, double low, double close) {
            this.time = time; this.open = open; this.high = high; this.low = low; this.close = close;
        }
    }

    static final class Pivot {
        final int i;
        final double p;
        final boolean hi;
        Pivot(int i, double p, boolean hi) { this.i = i; this.p = p; this.hi = hi; }
    }

    static final class Trendline {
        final Pivot a, b;
        final boolean up, isLog;
        final double slopeLin;
        final double ratioLog;
        final int touches, end;
        final List<Pivot> pts;

        Trendline(Pivot a, Pivot b, boolean up, boolean isLog, double slopeLin, double ratioLog, int touches, int end, List<Pivot> pts) {
            this.a = a; this.b = b; this.up = up; this.isLog = isLog;
            this.slopeLin = slopeLin; this.ratioLog = ratioLog;
            this.touches = touches; this.end = end; this.pts = pts;
        }

        double at(int idx) {
            if (!isLog) return a.p + slopeLin * (idx - a.i);
            return a.p * Math.pow(ratioLog, (double) (idx - a.i) / (b.i - a.i));
        }
    }

    static final class FibSwing {
        final Pivot a, b;
        final boolean up;
        final double sizeLin, ratioBA;
        FibSwing(Pivot a, Pivot b) {
            this.a = a; this.b = b;
            this.up = b.p > a.p;
            this.sizeLin = Math.abs(b.p - a.p);
            this.ratioBA = b.p / a.p;
        }
        double levelLin(double r) { return b.p + (up ? -1.0 : 1.0) * r * sizeLin; }
        double levelLog(double r) { return Math.exp(Math.log(b.p) - (Math.log(b.p) - Math.log(a.p)) * r); }
        double rangeRatio() {
            double lo = Math.min(a.p, b.p), hi = Math.max(a.p, b.p);
            return lo > 0 ? (hi / lo) - 1.0 : 0.0;
        }
    }

    static final class Stat {
        long raceWin, raceN, rejWin, rejN;
        long decRaceWin, decRaceN, decRejWin, decRejN;
        double sumRealD, sumDecD;
        long dN;

        void add(double dReal, double dDec, Integer rRace, Integer rRej, Integer dRace, Integer dRej) {
            sumRealD += dReal;
            sumDecD += dDec;
            dN++;
            if (rRace != null) { raceWin += rRace; raceN++; }
            if (rRej != null) { rejWin += rRej; rejN++; }
            if (dRace != null) { decRaceWin += dRace; decRaceN++; }
            if (dRej != null) { decRejWin += dRej; decRejN++; }
        }
    }

    static final class Bucket {
        final Stat all = new Stat();
        final Stat h1 = new Stat();
        final Stat h2 = new Stat();
        Stat half(boolean isH1) { return isH1 ? h1 : h2; }
    }

    static final class Rng {
        long seed = 7L;
        double next() {
            seed = (seed * 1103515245L + 12345L) & 0x7FFFFFFFL;
            return seed / 2147483648.0;
        }
    }

    // ---- CSV & Resampling ------------------------------------------------------------------
    static List<Bar> loadResampled(Path path, long intervalMs) throws IOException {
        List<Bar> out = new ArrayList<>();
        long curBucket = -1;
        double o = 0, h = 0, l = 0, c = 0;
        try (BufferedReader br = Files.newBufferedReader(path, StandardCharsets.UTF_8)) {
            String line;
            while ((line = br.readLine()) != null) {
                if (line.isEmpty()) continue;
                char ch = line.charAt(0);
                if (ch < '0' || ch > '9') continue; // skip header if present
                int c1 = line.indexOf(',');
                int c2 = line.indexOf(',', c1 + 1);
                int c3 = line.indexOf(',', c2 + 1);
                int c4 = line.indexOf(',', c3 + 1);
                int c5 = line.indexOf(',', c4 + 1);
                if (c4 < 0) continue;
                long t = Long.parseLong(line.substring(0, c1));
                double bo = Double.parseDouble(line.substring(c1 + 1, c2));
                double bh = Double.parseDouble(line.substring(c2 + 1, c3));
                double bl = Double.parseDouble(line.substring(c3 + 1, c4));
                double bc = Double.parseDouble(c5 >= 0 ? line.substring(c4 + 1, c5) : line.substring(c4 + 1));
                long b = (t / intervalMs) * intervalMs;
                if (b != curBucket) {
                    if (curBucket >= 0) out.add(new Bar(curBucket, o, h, l, c));
                    curBucket = b; o = bo; h = bh; l = bl; c = bc;
                } else {
                    if (bh > h) h = bh;
                    if (bl < l) l = bl;
                    c = bc;
                }
            }
            if (curBucket >= 0) out.add(new Bar(curBucket, o, h, l, c));
        }
        return out;
    }

    // ---- analysis.js exact algorithms ------------------------------------------------------
    static double atr(List<Bar> cs, int from, int to, int n) {
        double s = 0;
        int k = 0;
        for (int i = Math.max(0, from); i <= to; i++, k++) {
            Bar cur = cs.get(i);
            double tr;
            if (i > 0) {
                double prevC = cs.get(i - 1).close;
                tr = Math.max(cur.high - cur.low, Math.max(Math.abs(cur.high - prevC), Math.abs(cur.low - prevC)));
            } else {
                tr = cur.high - cur.low;
            }
            s = k < n ? (s * k + tr) / (k + 1) : (s * (n - 1) + tr) / n;
        }
        return s;
    }

    static List<Pivot> pivots(List<Bar> cs, int k, int from, int to) {
        List<Pivot> out = new ArrayList<>();
        for (int i = Math.max(from, k); i <= to - k; i++) {
            boolean hi = true, lo = true;
            double ciHi = cs.get(i).high, ciLo = cs.get(i).low;
            for (int j = 1; j <= k && (hi || lo); j++) {
                if (cs.get(i - j).high >= ciHi || cs.get(i + j).high > ciHi) hi = false;
                if (cs.get(i - j).low <= ciLo || cs.get(i + j).low < ciLo) lo = false;
            }
            if (hi) out.add(new Pivot(i, ciHi, true));
            if (lo) out.add(new Pivot(i, ciLo, false));
        }
        return out;
    }

    static List<Trendline> trendlines(List<Bar> cs, List<Pivot> pv, double tol, int last, boolean up, int min, boolean isLog) {
        List<Pivot> ps = new ArrayList<>();
        for (Pivot p : pv) if (p.hi != up) ps.add(p);
        if (ps.size() > 30) ps = ps.subList(ps.size() - 30, ps.size());
        List<Trendline> all = new ArrayList<>();
        for (int b = ps.size() - 1; b >= 1; b--) {
            Pivot B = ps.get(b);
            for (int a = b - 1; a >= 0; a--) {
                Pivot A = ps.get(a);
                if (B.i - A.i < 6 || (up ? B.p <= A.p : B.p >= A.p)) continue;
                if (isLog && (A.p <= 0 || B.p <= 0)) continue;
                double sl = (B.p - A.p) / (B.i - A.i);
                double ratio = isLog ? B.p / A.p : 1.0;
                double span = B.i - A.i;
                boolean ok = true;
                for (int j = A.i + 1; j <= last; j++) {
                    double y = isLog ? A.p * Math.pow(ratio, (j - A.i) / span) : A.p + sl * (j - A.i);
                    double cl = cs.get(j).close;
                    if (up ? cl < y - tol : cl > y + tol) { ok = false; break; }
                }
                if (!ok) continue;
                List<Pivot> touches = new ArrayList<>();
                for (Pivot q : ps) {
                    if (q.i >= A.i) {
                        double y = isLog ? A.p * Math.pow(ratio, (q.i - A.i) / span) : A.p + sl * (q.i - A.i);
                        if (Math.abs(q.p - y) <= tol) touches.add(q);
                    }
                }
                if (touches.size() < min) continue;
                all.add(new Trendline(A, B, up, isLog, sl, ratio, touches.size(), touches.get(touches.size() - 1).i, touches));
            }
        }
        all.sort((x, y) -> {
            int c = Integer.compare(y.end, x.end);
            return c != 0 ? c : Integer.compare(y.touches, x.touches);
        });
        List<Trendline> out = new ArrayList<>();
        Set<Pivot> used = Collections.newSetFromMap(new IdentityHashMap<>());
        for (Trendline c : all) {
            boolean shares = false;
            for (Pivot p : c.pts) if (used.contains(p)) { shares = true; break; }
            if (shares) continue;
            out.add(c);
            used.addAll(c.pts);
        }
        return out;
    }

    static List<Pivot> zigzag(List<Bar> cs, int from, int to, double dev) {
        List<Pivot> pts = new ArrayList<>();
        int dir = 0;
        int extI = 0, hiI = 0, loI = 0;
        double extP = 0, hi = 0, lo = 0;
        boolean hasExt = false;
        for (int i = from; i <= to; i++) {
            Bar c = cs.get(i);
            if (!hasExt) {
                hasExt = true; hi = c.high; lo = c.low; hiI = i; loI = i; continue;
            }
            if (dir == 0) {
                if (c.high > hi) { hi = c.high; hiI = i; }
                if (c.low < lo) { lo = c.low; loI = i; }
                if (hi - lo >= dev) {
                    if (hiI > loI) {
                        pts.add(new Pivot(loI, lo, false)); dir = 1; extI = hiI; extP = hi;
                    } else {
                        pts.add(new Pivot(hiI, hi, true)); dir = -1; extI = loI; extP = lo;
                    }
                }
                continue;
            }
            if (dir > 0) {
                if (c.high >= extP) { extI = i; extP = c.high; }
                else if (extP - c.low >= dev) { pts.add(new Pivot(extI, extP, true)); dir = -1; extI = i; extP = c.low; }
            } else {
                if (c.low <= extP) { extI = i; extP = c.low; }
                else if (c.high - extP >= dev) { pts.add(new Pivot(extI, extP, false)); dir = 1; extI = i; extP = c.high; }
            }
        }
        return pts;
    }

    static FibSwing bigFib(List<Bar> cs, int last, double A, int look) {
        int from = Math.max(1, last - look);
        List<Pivot> P = zigzag(cs, from, last, A * 2.5);
        Pivot a = null, b = null;
        for (int k = P.size() - 1; k >= 1 && a == null; k--) {
            Pivot p = P.get(k - 1), q = P.get(k);
            double lo = Math.min(p.p, q.p), hi = Math.max(p.p, q.p);
            if (hi - lo < A * 8.0) continue;
            boolean inside = true;
            for (int j = q.i + 1; j <= last; j++) {
                double cl = cs.get(j).close;
                if (cl < lo || cl > hi) { inside = false; break; }
            }
            if (inside) { a = p; b = q; }
        }
        if (a == null) {
            Pivot H = new Pivot(from, -1e18, true), L = new Pivot(from, 1e18, false);
            for (int j = from; j <= last; j++) {
                Bar cj = cs.get(j);
                if (cj.high > H.p) H = new Pivot(j, cj.high, true);
                if (cj.low < L.p) L = new Pivot(j, cj.low, false);
            }
            if (H.i > L.i) { a = L; b = H; } else { a = H; b = L; }
        }
        if (Math.abs(b.p - a.p) < A * 3.0 || a.p <= 0 || b.p <= 0) return null;
        return new FibSwing(a, b);
    }

    // ---- Outcome Evaluators ----------------------------------------------------------------
    @FunctionalInterface interface LineFn { double at(int j); }

    static Integer testRace(List<Bar> cs, int t, int H, LineFn fn, boolean sup, double R) {
        int lim = Math.min(cs.size() - 1, t + H);
        for (int j = t + 1; j <= lim; j++) {
            double y = fn.at(j);
            Bar c = cs.get(j);
            if (!(sup ? c.low <= y + 0.1 * R : c.high >= y - 0.1 * R)) continue;
            int limM = Math.min(cs.size() - 1, j + H);
            for (int m = j; m <= limM; m++) {
                double ym = fn.at(m);
                Bar d = cs.get(m);
                boolean brk = sup ? d.close < ym - R : d.close > ym + R;
                boolean win = m == j ? (sup ? d.close >= ym + R : d.close <= ym - R)
                                     : (sup ? d.high >= ym + R : d.low <= ym - R);
                if (brk) return 0;
                if (win) return 1;
            }
            return null;
        }
        return null;
    }

    static Integer testRej(List<Bar> cs, int t, int H, LineFn fn, boolean sup) {
        int lim = Math.min(cs.size() - 1, t + H);
        for (int j = t + 1; j <= lim; j++) {
            double y = fn.at(j);
            Bar c = cs.get(j);
            if (!(sup ? c.low <= y : c.high >= y)) continue;
            return (sup ? c.close > y : c.close < y) ? 1 : 0;
        }
        return null;
    }

    static void record(Map<String, Bucket> map, String key, boolean isH1,
                       List<Bar> cs, int t, int H, double A, LineFn fn, boolean sup, Rng rng) {
        double px = cs.get(t).close;
        double y0 = fn.at(t);
        double d0 = Math.abs(y0 - px);
        if (d0 < 0.8 * A || d0 > 10.0 * A) return;
        if (sup ? y0 >= px : y0 <= px) return;

        double scale = 0.7 + rng.next() * 0.6; // mean 1.0, min 0.56 ATR
        double dDec = d0 * scale;
        double shift = (sup ? -1.0 : 1.0) * (dDec - d0);
        LineFn decFn = j -> fn.at(j) + shift;

        Integer rRace = testRace(cs, t, H, fn, sup, A);
        Integer rRej = testRej(cs, t, H, fn, sup);
        Integer dRace = testRace(cs, t, H, decFn, sup, A);
        Integer dRej = testRej(cs, t, H, decFn, sup);

        Bucket b = map.computeIfAbsent(key, k -> new Bucket());
        b.all.add(d0 / A, dDec / A, rRace, rRej, dRace, dRej);
        b.half(isH1).add(d0 / A, dDec / A, rRace, rRej, dRace, dRej);
    }

    static double windowRange(List<Bar> cs, int from, int to) {
        double hi = -1e18, lo = 1e18;
        for (int i = Math.max(0, from); i <= to; i++) {
            Bar b = cs.get(i);
            if (b.high > hi) hi = b.high;
            if (b.low < lo) lo = b.low;
        }
        return lo > 0 ? (hi / lo) - 1.0 : 0.0;
    }

    static Trendline pickNearest(List<Trendline> list, int t, double px, boolean up, double A) {
        Trendline best = null;
        double bestDist = 1e18;
        double reach = A * 15.0;
        for (Trendline L : list) {
            double y = L.at(t);
            double dist = Math.abs(y - px);
            if (dist < reach && (up ? y <= px + A * 0.3 : y >= px - A * 0.3)) {
                if (dist >= 0.8 * A && dist <= 10.0 * A && (up ? y < px : y > px) && dist < bestDist) {
                    best = L;
                    bestDist = dist;
                }
            }
        }
        return best;
    }

    static void evaluateSeries(List<Bar> cs, int look, int H, int E, Map<String, Bucket> map, Rng rng) {
        if (cs.size() <= look + H + 10) return;
        int startT = look;
        int endT = cs.size() - H - 1;
        int midT = startT + (endT - startT) / 2;

        for (int t = startT; t < endT; t += E) {
            boolean isH1 = t < midT;
            int from = Math.max(0, t - look);
            double A = atr(cs, Math.max(0, t - 100), t, 14);
            if (!(A > 0)) continue;
            double px = cs.get(t).close;
            double winRng = windowRange(cs, from, t);

            List<Pivot> pv = pivots(cs, 4, from, t);
            List<Trendline> upLin = trendlines(cs, pv, A * 0.3, t, true, 3, false);
            List<Trendline> dnLin = trendlines(cs, pv, A * 0.3, t, false, 3, false);
            List<Trendline> upLog = trendlines(cs, pv, A * 0.3, t, true, 3, true);
            List<Trendline> dnLog = trendlines(cs, pv, A * 0.3, t, false, 3, true);

            String[] regimes = winRng >= 0.80 ? new String[]{"all", "r30", "r80"}
                             : winRng >= 0.30 ? new String[]{"all", "r30"}
                             : new String[]{"all"};

            for (int side = 0; side < 2; side++) {
                boolean sup = (side == 0);
                List<Trendline> lins = sup ? upLin : dnLin;
                List<Trendline> logs = sup ? upLog : dnLog;

                Trendline nearLin = pickNearest(lins, t, px, sup, A);
                Trendline nearLog = pickNearest(logs, t, px, sup, A);

                if (nearLin != null) {
                    LineFn fnLin = nearLin::at;
                    for (String rg : regimes) record(map, "TL_LIN_" + rg, isH1, cs, t, H, A, fnLin, sup, rng);

                    // Check if any same-direction log trendline overlaps within 0.5 ATR at t
                    double yLinT = nearLin.at(t);
                    Trendline matchLog = null;
                    double bestDiff = 1e18;
                    for (Trendline lg : logs) {
                        double diff = Math.abs(lg.at(t) - yLinT);
                        if (diff <= 0.5 * A && diff < bestDiff) { bestDiff = diff; matchLog = lg; }
                    }
                    if (matchLog != null) {
                        final Trendline fLin = nearLin, fLog = matchLog;
                        LineFn fnMid = j -> 0.5 * (fLin.at(j) + fLog.at(j));
                        for (String rg : regimes) record(map, "TL_CONF_" + rg, isH1, cs, t, H, A, fnMid, sup, rng);
                    } else {
                        for (String rg : regimes) record(map, "TL_LIN_ONLY_" + rg, isH1, cs, t, H, A, fnLin, sup, rng);
                    }
                }

                if (nearLog != null) {
                    LineFn fnLog = nearLog::at;
                    for (String rg : regimes) record(map, "TL_LOG_" + rg, isH1, cs, t, H, A, fnLog, sup, rng);

                    double yLogT = nearLog.at(t);
                    boolean hasLinNear = false;
                    for (Trendline ln : lins) {
                        if (Math.abs(ln.at(t) - yLogT) <= 0.5 * A) { hasLinNear = true; break; }
                    }
                    if (!hasLinNear) {
                        for (String rg : regimes) record(map, "TL_LOG_ONLY_" + rg, isH1, cs, t, H, A, fnLog, sup, rng);
                    }
                }

                // Fakeout hypothesis: when both nearest linear and nearest log exist on the same side,
                // and log sits deeper from current price than linear by > 0.5 ATR
                if (nearLin != null && nearLog != null) {
                    double yLinT = nearLin.at(t), yLogT = nearLog.at(t);
                    boolean logDeeper = sup ? (yLogT < yLinT - 0.5 * A) : (yLogT > yLinT + 0.5 * A);
                    if (logDeeper) {
                        for (String rg : regimes) {
                            record(map, "TL_DEEP_LIN_" + rg, isH1, cs, t, H, A, nearLin::at, sup, rng);
                            record(map, "TL_DEEP_LOG_" + rg, isH1, cs, t, H, A, nearLog::at, sup, rng);
                        }
                    }
                }
            }

            // Fibonacci
            FibSwing fib = bigFib(cs, t, A, look);
            if (fib != null) {
                double fRng = fib.rangeRatio();
                String[] fRegimes = fRng >= 0.80 ? new String[]{"all", "r30", "r80"}
                                  : fRng >= 0.30 ? new String[]{"all", "r30"}
                                  : new String[]{"all"};
                for (double r : FIB_R) {
                    double yLin = fib.levelLin(r);
                    double yLog = fib.levelLog(r);
                    boolean supLin = yLin < px, supLog = yLog < px;
                    for (String rg : fRegimes) {
                        record(map, "FIB_LIN_" + rg, isH1, cs, t, H, A, j -> yLin, supLin, rng);
                        record(map, "FIB_LOG_" + rg, isH1, cs, t, H, A, j -> yLog, supLog, rng);
                    }
                    if (fRng >= 0.30 && (r == 0.382 || r == 0.5 || r == 0.618 || r == 0.786)) {
                        String rTag = String.valueOf(r);
                        record(map, "FIB_LIN_r30_" + rTag, isH1, cs, t, H, A, j -> yLin, supLin, rng);
                        record(map, "FIB_LOG_r30_" + rTag, isH1, cs, t, H, A, j -> yLog, supLog, rng);
                    }
                    if (Math.abs(yLin - yLog) > 0.5 * A) {
                        record(map, "FIB_DIV_LIN", isH1, cs, t, H, A, j -> yLin, supLin, rng);
                        record(map, "FIB_DIV_LOG", isH1, cs, t, H, A, j -> yLog, supLog, rng);
                    }
                    // Cross-ratio cluster: linear ratio r within 0.5 ATR of a different log ratio r2
                    boolean cross = false;
                    for (double r2 : FIB_R) {
                        if (Math.abs(r2 - r) < 1e-6) continue;
                        if (Math.abs(yLin - fib.levelLog(r2)) <= 0.5 * A) { cross = true; break; }
                    }
                    if (cross) {
                        record(map, "FIB_CROSS", isH1, cs, t, H, A, j -> yLin, supLin, rng);
                    }
                }
            }
        }
    }

    static void printHeader(String title) {
        System.out.println();
        System.out.println("================================================================================================================");
        System.out.println(title);
        System.out.println("================================================================================================================");
        System.out.printf("%-22s | %6s %5s %5s %5s %5s | %6s %5s %5s %5s %5s | %5s %5s%n",
                "BUCKET", "race%", "dec%", "edge", "H1e", "H2e", "rej%", "dec%", "edge", "H1e", "H2e", "nRace", "avgD");
        System.out.println("-----------------------+----------------------------------+----------------------------------+------------");
    }

    static String fmtPct(long w, long n) { return n > 0 ? String.format(Locale.US, "%5.1f", 100.0 * w / n) : "  n/a"; }
    static String fmtEdge(long w, long n, long dw, long dn) {
        if (n == 0 || dn == 0) return "  n/a";
        double e = 100.0 * w / n - 100.0 * dw / dn;
        return String.format(Locale.US, "%+5.1f", e);
    }

    static void printRow(String label, Bucket b) {
        if (b == null || b.all.raceN == 0) return;
        Stat a = b.all, s1 = b.h1, s2 = b.h2;
        double dReal = a.dN > 0 ? a.sumRealD / a.dN : 0;
        double dDec = a.dN > 0 ? a.sumDecD / a.dN : 0;
        System.out.printf(Locale.US, "%-22s | %6s %5s %5s %5s %5s | %6s %5s %5s %5s %5s | %5d %4.2f/%.2f%n",
                label,
                fmtPct(a.raceWin, a.raceN), fmtPct(a.decRaceWin, a.decRaceN), fmtEdge(a.raceWin, a.raceN, a.decRaceWin, a.decRaceN),
                fmtEdge(s1.raceWin, s1.raceN, s1.decRaceWin, s1.decRaceN), fmtEdge(s2.raceWin, s2.raceN, s2.decRaceWin, s2.decRaceN),
                fmtPct(a.rejWin, a.rejN), fmtPct(a.decRejWin, a.decRejN), fmtEdge(a.rejWin, a.rejN, a.decRejWin, a.decRejN),
                fmtEdge(s1.rejWin, s1.rejN, s1.decRejWin, s1.decRejN), fmtEdge(s2.rejWin, s2.rejN, s2.decRejWin, s2.decRejN),
                a.raceN, dReal, dDec);
    }

    static void printSuite(String title, Map<String, Bucket> map) {
        printHeader(title);
        String[] order = {
            "TL_LIN_all", "TL_LOG_all", "TL_CONF_all", "TL_LIN_ONLY_all", "TL_LOG_ONLY_all",
            "TL_LIN_r30", "TL_LOG_r30", "TL_CONF_r30", "TL_LIN_ONLY_r30", "TL_LOG_ONLY_r30",
            "TL_LIN_r80", "TL_LOG_r80", "TL_CONF_r80",
            "TL_DEEP_LIN_all", "TL_DEEP_LOG_all", "TL_DEEP_LIN_r30", "TL_DEEP_LOG_r30",
            "FIB_LIN_all", "FIB_LOG_all", "FIB_LIN_r30", "FIB_LOG_r30", "FIB_LIN_r80", "FIB_LOG_r80",
            "FIB_LIN_r30_0.382", "FIB_LOG_r30_0.382", "FIB_LIN_r30_0.5", "FIB_LOG_r30_0.5",
            "FIB_LIN_r30_0.618", "FIB_LOG_r30_0.618", "FIB_LIN_r30_0.786", "FIB_LOG_r30_0.786",
            "FIB_DIV_LIN", "FIB_DIV_LOG", "FIB_CROSS"
        };
        for (String k : order) printRow(k, map.get(k));
    }

    public static void main(String[] args) throws Exception {
        Rng rng = new Rng();

        String[] majors = {"BTCUSDT", "ETHUSDT"};
        long[][] majorSpecs = {
            {3600_000L, 500, 72, 12},   // 1h
            {14400_000L, 500, 48, 4},   // 4h
            {86400_000L, 300, 30, 2}    // 1d
        };
        String[] majorNames = {"BTC+ETH 1h (2020-2026)", "BTC+ETH 4h (2020-2026)", "BTC+ETH 1d (2020-2026)"};

        for (int s = 0; s < majorSpecs.length; s++) {
            Map<String, Bucket> map = new LinkedHashMap<>();
            long iv = majorSpecs[s][0];
            int look = (int) majorSpecs[s][1], H = (int) majorSpecs[s][2], E = (int) majorSpecs[s][3];
            for (String sym : majors) {
                Path p = Paths.get(DATA_DIR, sym + "_5m.csv");
                List<Bar> bars = loadResampled(p, iv);
                evaluateSeries(bars, look, H, E, map, rng);
            }
            printSuite(majorNames[s], map);
        }

        String[] alts = {"SOLUSDT", "XRPUSDT", "DOGEUSDT", "HYPEUSDT", "BNBUSDT", "ADAUSDT", "LINKUSDT", "SUIUSDT"};
        long[][] altSpecs = {
            {3600_000L, 500, 48, 6},    // 1h
            {14400_000L, 500, 30, 2}    // 4h
        };
        String[] altNames = {"8 Altcoins 1h (180d)", "8 Altcoins 4h (180d)"};
        for (int s = 0; s < altSpecs.length; s++) {
            Map<String, Bucket> map = new LinkedHashMap<>();
            long iv = altSpecs[s][0];
            int look = (int) altSpecs[s][1], H = (int) altSpecs[s][2], E = (int) altSpecs[s][3];
            for (String sym : alts) {
                Path p = Paths.get(DATA_DIR, sym + "_1m.csv");
                List<Bar> bars = loadResampled(p, iv);
                evaluateSeries(bars, look, H, E, map, rng);
            }
            printSuite(altNames[s], map);
        }
    }
}
