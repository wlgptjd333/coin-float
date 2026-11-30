import java.nio.file.*;
import java.util.*;

/**
 * Reversal check of the Pine library oscillators, for counter-trend use, on the 1m CSVs in data/
 * (open time, o, h, l, c, volume, taker buy volume).
 *
 * 15m / 1h / 4h bars are built from the 1m bars. Each indicator is computed with the formula of its Pine script in
 * app/src/main/assets/pine_lib.js (default inputs) and gives "turn up from oversold" (long) and "turn down from
 * overbought" (short) signals, entered at the close of the signal bar. The move in the trade's direction is measured
 * after two horizons (15m: 1 h / 4 h, 1h: 4 h / 1 d, 4h: 1 d / 4 d) and compared with:
 *  - "every bar": the plain drift in that direction (what a random entry got), and
 *  - "new 20-bar low / high": entering on any fresh extreme, no indicator.
 * A signal of the same rule and side within the short horizon of the last one is skipped (clusters count once).
 * No fees in the numbers; a round trip costs about 0.1 %.
 *
 * java -Xmx3g PineBt.java data BTCUSDT ETHUSDT ...
 */
public class PineBt {
    static final String[] TF = { "15m", "1h", "4h" };
    static final int[] TF_MIN = { 15, 60, 240 };
    static final int[][] HZ = { { 4, 16 }, { 4, 24 }, { 6, 24 } };
    static final String[][] HZ_NAME = { { "1h", "4h" }, { "4h", "1d" }, { "1d", "4d" } };

    static final String[] RULES = {
        "every bar (drift)", "new 20-bar extreme (no indicator)", "exhaustion (app rule: 3x vol, 0.8% bar, 40% wick)",
        "Fisher 9: crosses its trigger beyond ±1.5", "Fisher 9: crosses its trigger beyond ±2.5",
        "KST: crosses its signal on the far side of 0", "Vortex 14: VI+ / VI- cross", "BOP 14: crosses 0",
        "WaveTrend: WT1/WT2 cross beyond ±60", "Stoch RSI: K/D cross beyond 20/80", "RSI 14: back inside 30/70",
        "CCI 20: back inside ±100", "Williams %R 14: back inside -80/-20", "MFI 14: back inside 20/80",
        "TSI: crosses its signal beyond ±20", "CMO 9: back inside ±50",
        "Fisher ±1.5 cross AND a new 20-bar extreme in the last 3 bars", "WaveTrend cross AND a new 20-bar extreme in the last 3 bars"
    };

    static class Bars { double[] o, h, l, c, v; int n; }

    static Bars build(long[] t, double[] o, double[] h, double[] l, double[] c, double[] v, int min) {
        long ms = min * 60000L;
        ArrayList<double[]> out = new ArrayList<>();
        double[] cur = null; long key = Long.MIN_VALUE; int cnt = 0;
        for (int i = 0; i < t.length; i++) {
            long k = t[i] / ms;
            if (k != key) {
                if (cur != null && cnt == min) out.add(cur);
                cur = new double[] { o[i], h[i], l[i], c[i], v[i] }; key = k; cnt = 1;
            } else { cur[1] = Math.max(cur[1], h[i]); cur[2] = Math.min(cur[2], l[i]); cur[3] = c[i]; cur[4] += v[i]; cnt++; }
        }
        if (cur != null && cnt == min) out.add(cur);
        Bars r = new Bars(); r.n = out.size();
        r.o = new double[r.n]; r.h = new double[r.n]; r.l = new double[r.n]; r.c = new double[r.n]; r.v = new double[r.n];
        for (int i = 0; i < r.n; i++) { double[] x = out.get(i); r.o[i] = x[0]; r.h[i] = x[1]; r.l[i] = x[2]; r.c[i] = x[3]; r.v[i] = x[4]; }
        return r;
    }

    // ---- Pine-like helpers (NaN until enough bars) ----
    static double[] nan(int n) { double[] a = new double[n]; Arrays.fill(a, Double.NaN); return a; }
    static double[] sma(double[] x, int len) {
        double[] r = nan(x.length); double s = 0; int k = 0;
        for (int i = 0; i < x.length; i++) {
            if (Double.isNaN(x[i])) { s = 0; k = 0; continue; }
            s += x[i]; k++; if (k > len) { s -= x[i - len]; k = len; }
            if (k == len) r[i] = s / len;
        }
        return r;
    }
    static double[] ema(double[] x, int len) {
        double[] r = nan(x.length); double a = 2.0 / (len + 1), e = Double.NaN;
        for (int i = 0; i < x.length; i++) { if (Double.isNaN(x[i])) continue; e = Double.isNaN(e) ? x[i] : a * x[i] + (1 - a) * e; r[i] = e; }
        return r;
    }
    static double[] rma(double[] x, int len) {
        double[] r = nan(x.length); double e = Double.NaN; double s = 0; int k = 0;
        for (int i = 0; i < x.length; i++) {
            if (Double.isNaN(x[i])) continue;
            if (Double.isNaN(e)) { s += x[i]; k++; if (k == len) { e = s / len; r[i] = e; } continue; }
            e = (e * (len - 1) + x[i]) / len; r[i] = e;
        }
        return r;
    }
    static double[] rsi(double[] c, int len) {
        int n = c.length; double[] up = nan(n), dn = nan(n);
        for (int i = 1; i < n; i++) { double d = c[i] - c[i - 1]; up[i] = Math.max(d, 0); dn[i] = Math.max(-d, 0); }
        double[] u = rma(up, len), d = rma(dn, len), r = nan(n);
        for (int i = 0; i < n; i++) if (!Double.isNaN(u[i]) && !Double.isNaN(d[i])) r[i] = d[i] == 0 ? 100 : u[i] == 0 ? 0 : 100 - 100 / (1 + u[i] / d[i]);
        return r;
    }
    static double hi(double[] x, int i, int len) { double m = -Double.MAX_VALUE; for (int j = i - len + 1; j <= i; j++) m = Math.max(m, x[j]); return m; }
    static double lo(double[] x, int i, int len) { double m = Double.MAX_VALUE; for (int j = i - len + 1; j <= i; j++) m = Math.min(m, x[j]); return m; }
    static boolean ok(double... v) { for (double d : v) if (Double.isNaN(d)) return false; return true; }

    // ---- accumulation ----
    static class Acc {
        long[] n = new long[2]; double[] sum = new double[2], sq = new double[2]; long[] win = new long[2];
        long[][] hn = new long[2][2]; double[][] hs = new double[2][2];
        void add(int hz, double r, boolean late) { n[hz]++; sum[hz] += r; sq[hz] += r * r; if (r > 0) win[hz]++; int s = late ? 1 : 0; hn[s][hz]++; hs[s][hz] += r; }
        double mean(int hz) { return n[hz] == 0 ? 0 : sum[hz] / n[hz]; }
        double t(int hz) { if (n[hz] < 3) return 0; double m = mean(hz), var = sq[hz] / n[hz] - m * m; return var <= 0 ? 0 : m / Math.sqrt(var / n[hz]); }
    }

    public static void main(String[] args) throws Exception {
        String dir = args[0];
        List<String> coins = Arrays.asList(Arrays.copyOfRange(args, 1, args.length));
        // load once
        Map<String, double[][]> raw = new LinkedHashMap<>(); Map<String, long[]> times = new HashMap<>();
        for (String coin : coins) {
            List<String> rows = Files.readAllLines(Paths.get(dir, coin + "_1m.csv"));
            int m = rows.size(); long[] t = new long[m]; double[][] d = new double[5][m];
            for (int i = 0; i < m; i++) {
                String[] f = rows.get(i).split(",");
                t[i] = Long.parseLong(f[0]); for (int k = 0; k < 5; k++) d[k][i] = Double.parseDouble(f[k + 1]);
            }
            raw.put(coin, d); times.put(coin, t);
        }
        System.out.println("Pine oscillators as counter-trend (reversal) entries. Coins: " + String.join(" ", coins));
        System.out.println("Mean move in the trade's direction (%), t-stat, share of trades in profit, and the same mean in the first / second half of the period.");
        System.out.println("vs drift = mean minus the plain drift of that side (a random entry). No fees: a round trip costs about 0.10 %.");
        for (int tf = 0; tf < TF.length; tf++) {
            Acc[][] acc = new Acc[2][RULES.length];
            for (int s = 0; s < 2; s++) for (int k = 0; k < RULES.length; k++) acc[s][k] = new Acc();
            for (String coin : coins) {
                double[][] d = raw.get(coin);
                Bars b = build(times.get(coin), d[0], d[1], d[2], d[3], d[4], TF_MIN[tf]);
                run(b, tf, acc);
            }
            for (int s = 0; s < 2; s++) {
                System.out.println();
                System.out.println("=== " + TF[tf] + " · " + (s == 0 ? "LONG after a low (turn up)" : "SHORT after a high (turn down)") + " · horizons " + HZ_NAME[tf][0] + " / " + HZ_NAME[tf][1]);
                System.out.printf("%-62s %6s | %8s %6s %5s %8s | %8s %6s %5s %8s | %7s %7s%n", "rule", "n",
                    "mean " + HZ_NAME[tf][0], "t", "win%", "vs drift", "mean " + HZ_NAME[tf][1], "t", "win%", "vs drift", "1st half", "2nd half");
                for (int k = 0; k < RULES.length; k++) {
                    Acc a = acc[s][k]; if (a.n[1] == 0) continue;
                    double d0 = acc[s][0].mean(0), d1 = acc[s][0].mean(1);
                    System.out.printf("%-62s %6d | %8.3f %6.1f %5.1f %8.3f | %8.3f %6.1f %5.1f %8.3f | %7.3f %7.3f%n", RULES[k], a.n[1],
                        a.mean(0), a.t(0), 100.0 * a.win[0] / Math.max(1, a.n[0]), a.mean(0) - d0,
                        a.mean(1), a.t(1), 100.0 * a.win[1] / Math.max(1, a.n[1]), a.mean(1) - d1,
                        a.hn[0][1] == 0 ? 0 : a.hs[0][1] / a.hn[0][1], a.hn[1][1] == 0 ? 0 : a.hs[1][1] / a.hn[1][1]);
                }
            }
        }
    }

    static void run(Bars b, int tf, Acc[][] acc) {
        int n = b.n, h0 = HZ[tf][0], h1 = HZ[tf][1];
        double[] o = b.o, h = b.h, l = b.l, c = b.c, v = b.v;
        double[] hl2 = new double[n], hlc3 = new double[n], tr = new double[n];
        for (int i = 0; i < n; i++) {
            hl2[i] = (h[i] + l[i]) / 2; hlc3[i] = (h[i] + l[i] + c[i]) / 3;
            tr[i] = i == 0 ? h[i] - l[i] : Math.max(h[i] - l[i], Math.max(Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
        }
        // Fisher 9
        double[] fish = nan(n); { double vv = 0, f = 0; for (int i = 8; i < n; i++) { double hi = hi(hl2, i, 9), lo = lo(hl2, i, 9), rng = hi - lo;
            double r = rng == 0 ? 0 : 0.66 * ((hl2[i] - lo) / rng - 0.5) + 0.67 * vv; vv = r > 0.99 ? 0.999 : r < -0.99 ? -0.999 : r;
            f = 0.5 * Math.log((1 + vv) / (1 - vv)) + 0.5 * f; fish[i] = f; } }
        // KST
        double[] roc10 = nan(n), roc15 = nan(n), roc20 = nan(n), roc30 = nan(n);
        for (int i = 0; i < n; i++) { if (i >= 10) roc10[i] = 100 * (c[i] - c[i - 10]) / c[i - 10]; if (i >= 15) roc15[i] = 100 * (c[i] - c[i - 15]) / c[i - 15];
            if (i >= 20) roc20[i] = 100 * (c[i] - c[i - 20]) / c[i - 20]; if (i >= 30) roc30[i] = 100 * (c[i] - c[i - 30]) / c[i - 30]; }
        double[] r1 = sma(roc10, 10), r2 = sma(roc15, 10), r3 = sma(roc20, 10), r4 = sma(roc30, 15), kst = nan(n);
        for (int i = 0; i < n; i++) if (ok(r1[i], r2[i], r3[i], r4[i])) kst[i] = r1[i] + 2 * r2[i] + 3 * r3[i] + 4 * r4[i];
        double[] kstSig = sma(kst, 9);
        // Vortex 14
        double[] vip = nan(n), vim = nan(n);
        for (int i = 14; i < n; i++) { double p = 0, m = 0, s = 0; for (int j = i - 13; j <= i; j++) { p += Math.abs(h[j] - l[j - 1]); m += Math.abs(l[j] - h[j - 1]); s += tr[j]; }
            if (s > 0) { vip[i] = p / s; vim[i] = m / s; } }
        // BOP 14
        double[] bopRaw = new double[n]; for (int i = 0; i < n; i++) bopRaw[i] = h[i] == l[i] ? 0 : (c[i] - o[i]) / (h[i] - l[i]);
        double[] bop = sma(bopRaw, 14);
        // WaveTrend 10/21
        double[] esa = ema(hlc3, 10), dev = new double[n]; for (int i = 0; i < n; i++) dev[i] = Math.abs(hlc3[i] - esa[i]);
        double[] dd = ema(dev, 10), ci = nan(n); for (int i = 0; i < n; i++) if (dd[i] > 0) ci[i] = (hlc3[i] - esa[i]) / (0.015 * dd[i]);
        double[] wt1 = ema(ci, 21), wt2 = sma(wt1, 4);
        // RSI 14, Stoch RSI 3/3/14/14
        double[] rs = rsi(c, 14), st = nan(n);
        for (int i = 13; i < n; i++) { double hi = -1e9, lo = 1e9; boolean good = true; for (int j = i - 13; j <= i; j++) { if (Double.isNaN(rs[j])) { good = false; break; } hi = Math.max(hi, rs[j]); lo = Math.min(lo, rs[j]); }
            if (good) st[i] = hi == lo ? 0 : 100 * (rs[i] - lo) / (hi - lo); }
        double[] sk = sma(st, 3), sd = sma(sk, 3);
        // CCI 20
        double[] tpS = sma(hlc3, 20), cci = nan(n);
        for (int i = 19; i < n; i++) { double md = 0; for (int j = i - 19; j <= i; j++) md += Math.abs(hlc3[j] - tpS[i]); md /= 20; if (md > 0) cci[i] = (hlc3[i] - tpS[i]) / (0.015 * md); }
        // Williams %R 14
        double[] wpr = nan(n); for (int i = 13; i < n; i++) { double hh = hi(h, i, 14), ll = lo(l, i, 14); if (hh > ll) wpr[i] = -100 * (hh - c[i]) / (hh - ll); }
        // MFI 14
        double[] mfi = nan(n);
        for (int i = 14; i < n; i++) { double pos = 0, neg = 0; for (int j = i - 13; j <= i; j++) { double mf = hlc3[j] * v[j]; if (hlc3[j] > hlc3[j - 1]) pos += mf; else if (hlc3[j] < hlc3[j - 1]) neg += mf; }
            mfi[i] = neg == 0 ? 100 : 100 - 100 / (1 + pos / neg); }
        // TSI 25/13/13
        double[] pc = nan(n), apc = nan(n); for (int i = 1; i < n; i++) { pc[i] = c[i] - c[i - 1]; apc[i] = Math.abs(pc[i]); }
        double[] num = ema(ema(pc, 25), 13), den = ema(ema(apc, 25), 13), tsi = nan(n);
        for (int i = 0; i < n; i++) if (ok(num[i], den[i]) && den[i] != 0) tsi[i] = 100 * num[i] / den[i];
        double[] tsiSig = ema(tsi, 13);
        // CMO 9
        double[] cmo = nan(n); for (int i = 9; i < n; i++) { double su = 0, sdn = 0; for (int j = i - 8; j <= i; j++) { double m = c[j] - c[j - 1]; if (m >= 0) su += m; else sdn -= m; }
            cmo[i] = su + sdn == 0 ? 0 : 100 * (su - sdn) / (su + sdn); }
        // volume average for the exhaustion rule
        double[] vAvg = nan(n); { double s = 0; for (int i = 0; i < n; i++) { s += v[i]; if (i >= 20) s -= v[i - 20]; if (i >= 20) vAvg[i] = (s - v[i]) / 19.0; } }
        // new 20-bar extremes (low / high of this bar vs the previous 19)
        boolean[] newLo = new boolean[n], newHi = new boolean[n];
        for (int i = 20; i < n; i++) { newLo[i] = l[i] <= lo(l, i - 1, 19); newHi[i] = h[i] >= hi(h, i - 1, 19); }

        int[][] last = new int[2][RULES.length]; for (int[] a : last) Arrays.fill(a, -1000000);
        int half = n / 2;
        for (int i = 40; i + h1 < n; i++) {
            boolean[][] sig = new boolean[2][RULES.length];
            sig[0][0] = sig[1][0] = true;
            sig[0][1] = newLo[i]; sig[1][1] = newHi[i];
            // exhaustion: climax volume vs the last 20 bars' average, bar range >= 0.8 %, new 20-bar extreme, close back >= 40 % of the range
            double rng = h[i] - l[i];
            if (ok(vAvg[i]) && vAvg[i] > 0 && v[i] >= 3 * vAvg[i] && rng / c[i] >= 0.008) {
                sig[0][2] = newLo[i] && (c[i] - l[i]) >= 0.4 * rng;
                sig[1][2] = newHi[i] && (h[i] - c[i]) >= 0.4 * rng;
            }
            if (ok(fish[i], fish[i - 1], fish[i - 2])) {
                boolean up = fish[i - 1] <= fish[i - 2] && fish[i] > fish[i - 1], dn = fish[i - 1] >= fish[i - 2] && fish[i] < fish[i - 1];
                sig[0][3] = up && fish[i - 1] < -1.5; sig[1][3] = dn && fish[i - 1] > 1.5;
                sig[0][4] = up && fish[i - 1] < -2.5; sig[1][4] = dn && fish[i - 1] > 2.5;
            }
            if (ok(kst[i], kst[i - 1], kstSig[i], kstSig[i - 1])) {
                sig[0][5] = kst[i - 1] <= kstSig[i - 1] && kst[i] > kstSig[i] && kst[i] < 0;
                sig[1][5] = kst[i - 1] >= kstSig[i - 1] && kst[i] < kstSig[i] && kst[i] > 0;
            }
            if (ok(vip[i], vim[i], vip[i - 1], vim[i - 1])) { sig[0][6] = vip[i - 1] <= vim[i - 1] && vip[i] > vim[i]; sig[1][6] = vip[i - 1] >= vim[i - 1] && vip[i] < vim[i]; }
            if (ok(bop[i], bop[i - 1])) { sig[0][7] = bop[i - 1] <= 0 && bop[i] > 0; sig[1][7] = bop[i - 1] >= 0 && bop[i] < 0; }
            if (ok(wt1[i], wt2[i], wt1[i - 1], wt2[i - 1])) {
                sig[0][8] = wt1[i - 1] <= wt2[i - 1] && wt1[i] > wt2[i] && wt2[i] < -60;
                sig[1][8] = wt1[i - 1] >= wt2[i - 1] && wt1[i] < wt2[i] && wt2[i] > 60;
            }
            if (ok(sk[i], sd[i], sk[i - 1], sd[i - 1])) {
                sig[0][9] = sk[i - 1] <= sd[i - 1] && sk[i] > sd[i] && sk[i] < 20;
                sig[1][9] = sk[i - 1] >= sd[i - 1] && sk[i] < sd[i] && sk[i] > 80;
            }
            if (ok(rs[i], rs[i - 1])) { sig[0][10] = rs[i - 1] < 30 && rs[i] >= 30; sig[1][10] = rs[i - 1] > 70 && rs[i] <= 70; }
            if (ok(cci[i], cci[i - 1])) { sig[0][11] = cci[i - 1] < -100 && cci[i] >= -100; sig[1][11] = cci[i - 1] > 100 && cci[i] <= 100; }
            if (ok(wpr[i], wpr[i - 1])) { sig[0][12] = wpr[i - 1] < -80 && wpr[i] >= -80; sig[1][12] = wpr[i - 1] > -20 && wpr[i] <= -20; }
            if (ok(mfi[i], mfi[i - 1])) { sig[0][13] = mfi[i - 1] < 20 && mfi[i] >= 20; sig[1][13] = mfi[i - 1] > 80 && mfi[i] <= 80; }
            if (ok(tsi[i], tsiSig[i], tsi[i - 1], tsiSig[i - 1])) {
                sig[0][14] = tsi[i - 1] <= tsiSig[i - 1] && tsi[i] > tsiSig[i] && tsi[i] < -20;
                sig[1][14] = tsi[i - 1] >= tsiSig[i - 1] && tsi[i] < tsiSig[i] && tsi[i] > 20;
            }
            if (ok(cmo[i], cmo[i - 1])) { sig[0][15] = cmo[i - 1] < -50 && cmo[i] >= -50; sig[1][15] = cmo[i - 1] > 50 && cmo[i] <= 50; }
            boolean recentLo = newLo[i] || newLo[i - 1] || newLo[i - 2], recentHi = newHi[i] || newHi[i - 1] || newHi[i - 2];
            sig[0][16] = sig[0][3] && recentLo; sig[1][16] = sig[1][3] && recentHi;
            sig[0][17] = sig[0][8] && recentLo; sig[1][17] = sig[1][8] && recentHi;

            double r0 = (c[i + h0] - c[i]) / c[i] * 100, rr1 = (c[i + h1] - c[i]) / c[i] * 100;
            for (int s = 0; s < 2; s++) for (int k = 0; k < RULES.length; k++) {
                if (!sig[s][k]) continue;
                if (k > 0 && i - last[s][k] < h0) continue;            // one count per cluster
                last[s][k] = i;
                double sign = s == 0 ? 1 : -1;
                acc[s][k].add(0, sign * r0, i >= half); acc[s][k].add(1, sign * rr1, i >= half);
            }
        }
    }
}
