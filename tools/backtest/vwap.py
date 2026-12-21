# tools/backtest/vwap.py - does the chart's daily VWAP (anchored at 00:00 UTC, as chart.js vwapPeriod 'day') act as a level?
# Data: Binance spot klines from data.binance.vision (monthly zips, 2018-01 on), BTCUSDT and ETHUSDT, 15m and 1h.
# Decoys: the same VWAP line shifted by +-k ATR (k = 1, 1.5, 2): the same shape and slope, no meaning. A real level should
# beat its shifted copies; a line that only looks like one should not.
#  touch : first touch after 4 candles clear of the line (from above = support, from below = resistance), not in the first
#          8 candles of the day. race: within H candles of the same day, does a close reach R ATR on the near side (bounce)
#          before a close R ATR through (break)? edge = bounce% - break%.
#  pull  : price k ATR away from the line (k 1 / 2 / 3, buckets): the move back toward it after H candles, in ATR, for the VWAP,
#          the day's open and a plain average of the day's closes (no volume) at the same distance: is the VWAP a magnet?
#  cross : a close crossing the line; the move in the crossing's direction after H candles, in ATR, against the same for
#          the decoy crossings.
# usage: python3 tools/backtest/vwap.py [cache_dir]   (data.binance.vision must be reachable)
# Result (results-2026-12-21-vwap.txt): no level effect (broken more often than its shifted copies), no follow-through after a
# cross, a small drift away from it when price is 1-3 ATR off (the same as a plain average of the day, below fees).
import sys, os, io, zipfile, urllib.request, math
CACHE = sys.argv[1] if len(sys.argv) > 1 else 'vwapdata'
os.makedirs(CACHE, exist_ok=True)
COINS = ['BTCUSDT', 'ETHUSDT']
TFS = {'15m': 16, '1h': 8}          # H: 4 h and 8 h
R = 1.0
SHIFTS = [0.0, -2.0, -1.5, -1.0, 1.0, 1.5, 2.0]

def months():
    for y in range(2018, 2027):
        for m in range(1, 13):
            if (y, m) > (2026, 11): return
            yield y, m

def load(sym, tf):
    rows = []
    for y, m in months():
        name = '%s-%s-%d-%02d' % (sym, tf, y, m)
        path = os.path.join(CACHE, name + '.csv')
        if not os.path.exists(path):
            url = 'https://data.binance.vision/data/spot/monthly/klines/%s/%s/%s.zip' % (sym, tf, name)
            try:
                data = urllib.request.urlopen(url, timeout=60).read()
            except Exception as e:
                print('miss', name, e); continue
            z = zipfile.ZipFile(io.BytesIO(data)); open(path, 'wb').write(z.read(z.namelist()[0]))
        for line in open(path):
            p = line.split(',')
            if not p[0][:1].isdigit(): continue
            t = int(p[0])
            t = t // 1000 if t > 10**14 else t        # 2025 on: microseconds
            rows.append((t // 1000, float(p[1]), float(p[2]), float(p[3]), float(p[4]), float(p[5])))
    rows.sort(); out = []
    for r in rows:
        if not out or r[0] > out[-1][0]: out.append(r)
    return out

def prep(cs):
    n = len(cs); vw = [0.0] * n; atr = [0.0] * n; day = [0] * n; k = [0] * n
    pv = vv = 0.0; d0 = -1; cnt = 0; a = None
    for i, (t, o, h, l, c, v) in enumerate(cs):
        d = t // 86400
        if d != d0: pv = vv = 0.0; d0 = d; cnt = 0
        tp = (h + l + c) / 3; pv += tp * v; vv += v; cnt += 1
        vw[i] = pv / vv if vv > 0 else tp; day[i] = d; k[i] = cnt
        tr = h - l if i == 0 else max(h - l, abs(h - cs[i-1][4]), abs(l - cs[i-1][4]))
        a = tr if a is None else a + (tr - a) / 14
        atr[i] = a
    return vw, atr, day, k

def run(cs, H):
    vw, atr, day, k = prep(cs); n = len(cs); res = {}
    for s in SHIFTS:
        line = [vw[i] + s * atr[i] for i in range(n)]
        tn = tb = tk = 0; cross = []; half = [[0, 0, 0], [0, 0, 0]]
        for i in range(12, n - H):
            if k[i] <= 8: continue
            L = line[i]; h, l, c = cs[i][2], cs[i][3], cs[i][4]
            above = all(cs[j][3] > line[j] for j in range(i - 4, i)) and day[i - 4] == day[i]
            below = all(cs[j][2] < line[j] for j in range(i - 4, i)) and day[i - 4] == day[i]
            side = 1 if (above and l <= L) else -1 if (below and h >= L) else 0
            if side:
                out = 0; a = atr[i]
                for j in range(i + 1, i + 1 + H):
                    if day[j] != day[i]: break
                    cj = cs[j][4]
                    if side * (cj - line[j]) >= R * a: out = 1; break
                    if side * (line[j] - cj) >= R * a: out = -1; break
                hf = 0 if i < n // 2 else 1
                if out == 1: tb += 1; half[hf][0] += 1
                elif out == -1: tk += 1; half[hf][1] += 1
                half[hf][2] += 1; tn += 1
            if day[i - 1] == day[i] and (cs[i - 1][4] - line[i - 1]) * (c - L) < 0:
                d = 1 if c > L else -1
                cross.append(d * (cs[i + H][4] - c) / atr[i])
        res[s] = (tn, tb, tk, half, cross)
    return res

def fmt(tn, tb, tk):
    return '%6d  bounce %5.1f%%  break %5.1f%%  edge %+5.1f' % (tn, 100.0 * tb / max(tn, 1), 100.0 * tk / max(tn, 1), 100.0 * (tb - tk) / max(tn, 1))
def tstat(x):
    if len(x) < 2: return 0.0
    m = sum(x) / len(x); sd = math.sqrt(sum((v - m) ** 2 for v in x) / (len(x) - 1))
    return m / (sd / math.sqrt(len(x))) if sd else 0.0

print('VWAP (daily, UTC) as a level, against its own line shifted by +-k ATR. R = %.1f ATR. Binance spot 2018-01 .. 2026-11.' % R)
for tf, H in TFS.items():
    pool = {s: [0, 0, 0, [], [[0, 0, 0], [0, 0, 0]]] for s in SHIFTS}
    for sym in COINS:
        cs = load(sym, tf)
        print('\n%s %s: %d candles, H = %d' % (sym, tf, len(cs), H))
        if len(cs) < 1000: continue
        r = run(cs, H)
        for s in SHIFTS:
            tn, tb, tk, half, cross = r[s]
            m = sum(cross) / len(cross) if cross else 0
            print('  %-9s touch %s | cross n %6d  move %+6.3f ATR  t %+5.1f' % ('VWAP' if s == 0 else '%+.1f ATR' % s, fmt(tn, tb, tk), len(cross), m, tstat(cross)))
            P = pool[s]; P[0] += tn; P[1] += tb; P[2] += tk; P[3] += cross
            for hf in (0, 1):
                for q in range(3): P[4][hf][q] += half[hf][q]
    print('\n== %s pooled (BTC + ETH)' % tf)
    dec = [0, 0, 0]; dcross = []
    for s in SHIFTS:
        tn, tb, tk, cross, half = pool[s]
        m = sum(cross) / len(cross) if cross else 0
        h1 = 100.0 * (half[0][0] - half[0][1]) / max(half[0][2], 1); h2 = 100.0 * (half[1][0] - half[1][1]) / max(half[1][2], 1)
        print('  %-9s touch %s  (1st half %+5.1f, 2nd %+5.1f) | cross move %+6.3f ATR (n %d)' % ('VWAP' if s == 0 else '%+.1f ATR' % s, fmt(tn, tb, tk), h1, h2, m, len(cross)))
        if s != 0: dec[0] += tn; dec[1] += tb; dec[2] += tk; dcross += cross
    tn, tb, tk = pool[0.0][:3]
    if tn and dec[0]:
        p1 = (tb - tk) / tn; p2 = (dec[1] - dec[2]) / dec[0]
        v1 = (tb + tk) / tn - p1 * p1; v2 = (dec[1] + dec[2]) / dec[0] - p2 * p2
        z = (p1 - p2) / math.sqrt(v1 / tn + v2 / dec[0])
        print('  VWAP touch edge minus decoys: %+5.1f points (z %+4.1f)' % (100 * (p1 - p2), z))
        rc = pool[0.0][3]
        print('  cross: VWAP %+6.3f ATR (t %+4.1f) vs decoys %+6.3f ATR (t %+4.1f) after %d candles' % (sum(rc) / len(rc), tstat(rc), sum(dcross) / len(dcross), tstat(dcross), H))

# ---- pull: is price drawn back to the VWAP more than to the day's open or a plain average of the day? -----------------------
print('\npull: price k..k+1 ATR away (k = 1, 2, 3; first 8 candles of the day skipped), mean move back toward the line after H')
for tf, H in TFS.items():
    acc = {}
    for sym in COINS:
        cs = load(sym, tf)
        if len(cs) < 1000: continue
        vw, atr, day, k = prep(cs); n = len(cs)
        op = [0.0] * n; av = [0.0] * n; s_ = 0.0; c_ = 0
        for i in range(n):
            if k[i] == 1: o0 = cs[i][1]; s_ = 0.0; c_ = 0
            s_ += cs[i][4]; c_ += 1; op[i] = o0; av[i] = s_ / c_
        for name, ln in (('VWAP', vw), ('day open', op), ('plain avg', av)):
            for i in range(12, n - H, 2):
                if k[i] <= 8 or day[i + H] != day[i]: continue
                d = (cs[i][4] - ln[i]) / atr[i]; b = int(abs(d))
                if b < 1: continue
                b = min(b, 3); sg = 1 if d > 0 else -1
                acc.setdefault((name, b), []).append(-sg * (cs[i + H][4] - cs[i][4]) / atr[i])
    print('  %s (H = %d, BTC + ETH)' % (tf, H))
    for b in (1, 2, 3):
        print('    %d%s ATR away: ' % (b, '+' if b == 3 else '') + '  '.join('%s %+6.3f (t %+5.1f, n %d)' % (nm, sum(acc[(nm, b)]) / len(acc[(nm, b)]), tstat(acc[(nm, b)]), len(acc[(nm, b)])) for nm in ('VWAP', 'day open', 'plain avg') if acc.get((nm, b))))
