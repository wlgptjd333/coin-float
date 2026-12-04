import java.nio.file.*;
import java.util.*;

/**
 * Divergence check of BOP, CVD and the Fisher transform (with RSI as the reference), for counter-trend entries, on the
 * 1m CSVs in data/ (open time, o, h, l, c, volume, taker buy volume).
 *
 * 15m / 1h / 4h bars are built from the 1m bars. A bullish divergence is a bar that makes a new 20-bar low AND a lower
 * low than the last swing low (a low that is the lowest of the 3 bars on each side, 5 to 60 bars back), while the
 * indicator is HIGHER than it was at that swing low. Bearish is the mirror at highs. Entry at the signal bar's close;
 * the move in the trade's direction after two horizons per interval is compared with the drift of a random entry and
 * with "any new 20-bar extreme". One count per cluster. No fees (a round trip costs about 0.1 %).
 *  - BOP: sma((close - open) / (high - low), 14), as in pine_lib.js
 *  - CVD: running sum of (taker buy - taker sell) volume per bar
 *  - Fisher: Fisher transform 9 of hl2, as in pine_lib.js
 *  - RSI 14 (Wilder)
 *
 * java -Xmx4g DivBt.java data BTCUSDT ETHUSDT ...
 */
public class DivBt {
    static final String[] TF = { "15m", "1h", "4h" };
    static final int[] TF_MIN = { 15, 60, 240 };
    static final int[][] HZ = { { 4, 16 }, { 4, 24 }, { 6, 24 } };
    static final String[][] HZ_NAME = { { "1h", "4h" }, { "4h", "1d" }, { "1d", "4d" } };
    static final String[] RULES = {
        "every bar (drift)", "new 20-bar extreme (no indicator)",
        "RSI 14 divergence", "BOP 14 divergence", "CVD divergence", "Fisher 9 divergence",
        "BOP divergence + BOP already turning", "CVD divergence + this bar's delta turned (buyers / sellers)",
        "Fisher divergence + Fisher crosses its trigger", "two or more of BOP / CVD / Fisher diverge together"
    };

    static class Bars { double[] o, h, l, c, v, b; int n; }
    static Bars build(long[] t, double[][] d, int min) {
        long ms = min * 60000L; ArrayList<double[]> out = new ArrayList<>(); double[] cur = null; long key = Long.MIN_VALUE; int cnt = 0;
        for (int i = 0; i < t.length; i++) {
            long k = t[i] / ms;
            if (k != key) { if (cur != null && cnt == min) out.add(cur); cur = new double[] { d[0][i], d[1][i], d[2][i], d[3][i], d[4][i], d[5][i] }; key = k; cnt = 1; }
            else { cur[1] = Math.max(cur[1], d[1][i]); cur[2] = Math.min(cur[2], d[2][i]); cur[3] = d[3][i]; cur[4] += d[4][i]; cur[5] += d[5][i]; cnt++; }
        }
        if (cur != null && cnt == min) out.add(cur);
        Bars r = new Bars(); r.n = out.size(); r.o = new double[r.n]; r.h = new double[r.n]; r.l = new double[r.n]; r.c = new double[r.n]; r.v = new double[r.n]; r.b = new double[r.n];
        for (int i = 0; i < r.n; i++) { double[] x = out.get(i); r.o[i] = x[0]; r.h[i] = x[1]; r.l[i] = x[2]; r.c[i] = x[3]; r.v[i] = x[4]; r.b[i] = x[5]; }
        return r;
    }
    static class Acc {
        long[] n = new long[2]; double[] sum = new double[2], sq = new double[2]; long[] win = new long[2]; long[][] hn = new long[2][2]; double[][] hs = new double[2][2];
        void add(int hz, double r, boolean late) { n[hz]++; sum[hz] += r; sq[hz] += r * r; if (r > 0) win[hz]++; int s = late ? 1 : 0; hn[s][hz]++; hs[s][hz] += r; }
        double mean(int hz) { return n[hz] == 0 ? 0 : sum[hz] / n[hz]; }
        double t(int hz) { if (n[hz] < 3) return 0; double m = mean(hz), var = sq[hz] / n[hz] - m * m; return var <= 0 ? 0 : m / Math.sqrt(var / n[hz]); }
    }

    public static void main(String[] args) throws Exception {
        String dir = args[0]; List<String> coins = Arrays.asList(Arrays.copyOfRange(args, 1, args.length));
        Map<String, double[][]> raw = new LinkedHashMap<>(); Map<String, long[]> times = new HashMap<>();
        for (String coin : coins) {
            List<String> rows = Files.readAllLines(Paths.get(dir, coin + "_1m.csv"));
            int m = rows.size(); long[] t = new long[m]; double[][] d = new double[6][m];
            for (int i = 0; i < m; i++) { String[] f = rows.get(i).split(","); t[i] = Long.parseLong(f[0]); for (int k = 0; k < 6; k++) d[k][i] = Double.parseDouble(f[k + 1]); }
            raw.put(coin, d); times.put(coin, t);
        }
        System.out.println("Divergences of BOP, CVD and Fisher (RSI for reference) as counter-trend entries. Coins: " + String.join(" ", coins));
        System.out.println("Mean move in the trade's direction (%), t-stat, share in profit; vs drift = minus a random entry's mean. No fees (round trip about 0.10 %).");
        for (int tf = 0; tf < TF.length; tf++) {
            Acc[][] acc = new Acc[2][RULES.length];
            for (int s = 0; s < 2; s++) for (int k = 0; k < RULES.length; k++) acc[s][k] = new Acc();
            for (String coin : coins) run(build(times.get(coin), raw.get(coin), TF_MIN[tf]), tf, acc);
            for (int s = 0; s < 2; s++) {
                System.out.println();
                System.out.println("=== " + TF[tf] + " · " + (s == 0 ? "LONG at a lower low (bullish divergence)" : "SHORT at a higher high (bearish divergence)") + " · horizons " + HZ_NAME[tf][0] + " / " + HZ_NAME[tf][1]);
                System.out.printf("%-60s %6s | %8s %6s %5s %8s | %8s %6s %5s %8s | %7s %7s%n", "rule", "n", "mean " + HZ_NAME[tf][0], "t", "win%", "vs drift", "mean " + HZ_NAME[tf][1], "t", "win%", "vs drift", "1st half", "2nd half");
                for (int k = 0; k < RULES.length; k++) {
                    Acc a = acc[s][k]; if (a.n[1] == 0) continue;
                    double d0 = acc[s][0].mean(0), d1 = acc[s][0].mean(1);
                    System.out.printf("%-60s %6d | %8.3f %6.1f %5.1f %8.3f | %8.3f %6.1f %5.1f %8.3f | %7.3f %7.3f%n", RULES[k], a.n[1],
                        a.mean(0), a.t(0), 100.0 * a.win[0] / Math.max(1, a.n[0]), a.mean(0) - d0, a.mean(1), a.t(1), 100.0 * a.win[1] / Math.max(1, a.n[1]), a.mean(1) - d1,
                        a.hn[0][1] == 0 ? 0 : a.hs[0][1] / a.hn[0][1], a.hn[1][1] == 0 ? 0 : a.hs[1][1] / a.hn[1][1]);
                }
            }
        }
    }

    static double lo(double[] x, int a, int b) { double m = Double.MAX_VALUE; for (int j = a; j <= b; j++) m = Math.min(m, x[j]); return m; }
    static double hi(double[] x, int a, int b) { double m = -Double.MAX_VALUE; for (int j = a; j <= b; j++) m = Math.max(m, x[j]); return m; }

    static void run(Bars b, int tf, Acc[][] acc) {
        int n = b.n, h0 = HZ[tf][0], h1 = HZ[tf][1];
        double[] o = b.o, h = b.h, l = b.l, c = b.c;
        // BOP 14
        double[] bop = new double[n]; { double s = 0; double[] raw = new double[n];
            for (int i = 0; i < n; i++) { raw[i] = h[i] == l[i] ? 0 : (c[i] - o[i]) / (h[i] - l[i]); s += raw[i]; if (i >= 14) s -= raw[i - 14]; bop[i] = i >= 13 ? s / 14 : Double.NaN; } }
        // CVD and per-bar delta
        double[] cvd = new double[n], delta = new double[n]; { double s = 0; for (int i = 0; i < n; i++) { delta[i] = 2 * b.b[i] - b.v[i]; s += delta[i]; cvd[i] = s; } }
        // Fisher 9 of hl2
        double[] fish = new double[n]; Arrays.fill(fish, Double.NaN);
        { double vv = 0, f = 0; double[] m = new double[n]; for (int i = 0; i < n; i++) m[i] = (h[i] + l[i]) / 2;
          for (int i = 8; i < n; i++) { double mx = hi(m, i - 8, i), mn = lo(m, i - 8, i), rg = mx - mn; double r = rg == 0 ? 0 : 0.66 * ((m[i] - mn) / rg - 0.5) + 0.67 * vv;
            vv = r > 0.99 ? 0.999 : r < -0.99 ? -0.999 : r; f = 0.5 * Math.log((1 + vv) / (1 - vv)) + 0.5 * f; fish[i] = f; } }
        // RSI 14 (Wilder)
        double[] rsi = new double[n]; Arrays.fill(rsi, Double.NaN);
        { double au = 0, ad = 0; for (int i = 1; i < n; i++) { double d = c[i] - c[i - 1], u = Math.max(d, 0), dn = Math.max(-d, 0);
            if (i <= 14) { au += u / 14; ad += dn / 14; if (i < 14) continue; } else { au = (au * 13 + u) / 14; ad = (ad * 13 + dn) / 14; }
            rsi[i] = ad == 0 ? 100 : 100 - 100 / (1 + au / ad); } }

        int[][] last = new int[2][RULES.length]; for (int[] a : last) Arrays.fill(a, -1000000);
        int half = n / 2;
        for (int i = 70; i + h1 < n; i++) {
            boolean[][] sig = new boolean[2][RULES.length];
            sig[0][0] = sig[1][0] = true;
            boolean newLo = l[i] <= lo(l, i - 19, i - 1), newHi = h[i] >= hi(h, i - 19, i - 1);
            sig[0][1] = newLo; sig[1][1] = newHi;
            // the last swing low / high that is confirmed by bar i (3 bars each side), 5-60 bars back
            int jl = -1, jh = -1;
            for (int j = i - 5; j >= i - 60 && (jl < 0 || jh < 0); j--) {
                if (jl < 0 && l[j] == lo(l, j - 3, j + 3)) jl = j;
                if (jh < 0 && h[j] == hi(h, j - 3, j + 3)) jh = j;
            }
            for (int s = 0; s < 2; s++) {
                int j = s == 0 ? jl : jh;
                boolean px = s == 0 ? newLo && j >= 0 && l[i] < l[j] : newHi && j >= 0 && h[i] > h[j];
                if (!px) continue;
                double sg = s == 0 ? 1 : -1;               // long: indicator higher; short: indicator lower
                boolean dR = !Double.isNaN(rsi[i]) && !Double.isNaN(rsi[j]) && sg * (rsi[i] - rsi[j]) > 0;
                boolean dB = !Double.isNaN(bop[i]) && !Double.isNaN(bop[j]) && sg * (bop[i] - bop[j]) > 0;
                boolean dC = sg * (cvd[i] - cvd[j]) > 0;
                boolean dF = !Double.isNaN(fish[i]) && !Double.isNaN(fish[j]) && sg * (fish[i] - fish[j]) > 0;
                sig[s][2] = dR; sig[s][3] = dB; sig[s][4] = dC; sig[s][5] = dF;
                sig[s][6] = dB && sg * (bop[i] - bop[i - 1]) > 0;
                sig[s][7] = dC && sg * delta[i] > 0;
                sig[s][8] = dF && !Double.isNaN(fish[i - 1]) && sg * (fish[i] - fish[i - 1]) > 0;
                sig[s][9] = (dB ? 1 : 0) + (dC ? 1 : 0) + (dF ? 1 : 0) >= 2;
            }
            double r0 = (c[i + h0] - c[i]) / c[i] * 100, r1 = (c[i + h1] - c[i]) / c[i] * 100;
            for (int s = 0; s < 2; s++) for (int k = 0; k < RULES.length; k++) {
                if (!sig[s][k]) continue;
                if (k > 0 && i - last[s][k] < h0) continue;
                last[s][k] = i;
                double sign = s == 0 ? 1 : -1;
                acc[s][k].add(0, sign * r0, i >= half); acc[s][k].add(1, sign * r1, i >= half);
            }
        }
    }
}
