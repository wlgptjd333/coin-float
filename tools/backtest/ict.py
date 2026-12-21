# tools/backtest/ict.py - FVG, inverse FVG and equal-low / equal-high sweeps, tested the way ICT traders use them
# (2026-12-22, after levels.js found FVGs no better than decoys when every gap was counted regardless of trend).
# Data: Binance spot klines (data.binance.vision monthly zips), BTCUSDT + ETHUSDT, 1h and 4h, 2018-01 .. 2026-11.
#  structure : 3-left / 3-right pivots (confirmed 3 candles later); a close above the last pivot high turns it bullish
#              (MSS / BOS up), a close below the last pivot low bearish. Trend: close above / below EMA 200.
#  FVG       : candle i with low[i] > high[i-2] (bullish) or high[i] < low[i-2] (bearish), at least 0.3 ATR tall.
#              "aligned" = created with structure and EMA 200 on its side. Event: the first retrace to its middle (CE),
#              3..100 candles later, before any close through its far edge. Entry at CE.
#  iFVG      : a gap closed through (close beyond its far edge) flips; event: the first retest of its CE from the other
#              side within 100 candles; entry the other way.
#  EQL / EQH : two pivot lows (highs) within 0.15 ATR, 5..100 candles apart, nothing lower (higher) in between. Event: a
#              candle that trades below (above) them by at most 1 ATR and closes back above (below). Entry at the close,
#              against the sweep. Baseline: the same sweep of a single pivot (not equal).
#  race      : +1 ATR before -1 ATR, by closes, within H candles (1h: 24, 4h: 12). ret: close after H, in the trade's
#              direction, minus 0.1 % fees.
#  decoys    : FVG / iFVG zones shifted 1 and 1.5 ATR further from price (same age, same filters), first touch the same way.
# usage: python3 tools/backtest/ict.py [cache_dir] [SYM1,SYM2,...]   (data.binance.vision must be reachable)
import sys, os, io, zipfile, urllib.request, math
CACHE = sys.argv[1] if len(sys.argv) > 1 else 'ictdata'
os.makedirs(CACHE, exist_ok=True)
COINS = (sys.argv[2] if len(sys.argv) > 2 else 'BTCUSDT,ETHUSDT').split(',')
TFS = {'1h': 24, '4h': 12}
FEE = 0.001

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
            try: data = urllib.request.urlopen(url, timeout=60).read()
            except Exception as e: print('miss', name, e); continue
            z = zipfile.ZipFile(io.BytesIO(data)); open(path, 'wb').write(z.read(z.namelist()[0]))
        for line in open(path):
            p = line.split(',')
            if not p[0][:1].isdigit(): continue
            t = int(p[0]); t = t // 1000 if t > 10**14 else t
            rows.append((t // 1000, float(p[1]), float(p[2]), float(p[3]), float(p[4])))
    rows.sort(); out = []
    for r in rows:
        if not out or r[0] > out[-1][0]: out.append(r)
    return out

def indicators(cs):
    n = len(cs); atr = [0.0] * n; ema = [0.0] * n; a = None; e = None
    for i, (t, o, h, l, c) in enumerate(cs):
        tr = h - l if i == 0 else max(h - l, abs(h - cs[i-1][4]), abs(l - cs[i-1][4]))
        a = tr if a is None else a + (tr - a) / 14; atr[i] = a
        e = c if e is None else e + (c - e) * 2 / 201; ema[i] = e
    # pivots known at i (confirmed 3 later) and structure
    ph = [None] * n; pl = [None] * n; struct = [0] * n
    lastH = lastL = None; st = 0; pivH = []; pivL = []
    for i in range(n):
        j = i - 3
        if j >= 3:
            if all(cs[j][2] > cs[k][2] for k in range(j - 3, j + 4) if k != j): lastH = cs[j][2]; pivH.append(j)
            if all(cs[j][3] < cs[k][3] for k in range(j - 3, j + 4) if k != j): lastL = cs[j][3]; pivL.append(j)
        c = cs[i][4]
        if lastH is not None and c > lastH: st = 1; lastH = None
        elif lastL is not None and c < lastL: st = -1; lastL = None
        struct[i] = st
    return atr, ema, struct, pivH, pivL

def race(cs, i, entry, d, a, H):
    for j in range(i + 1, min(len(cs), i + 1 + H)):
        c = cs[j][4]
        if d * (c - entry) >= a: return 1
        if d * (entry - c) >= a: return -1
    return 0

def ret(cs, i, entry, d, H):
    j = min(len(cs) - 1, i + H)
    return d * (cs[j][4] - entry) / entry - FEE

class Acc:
    def __init__(s): s.n = s.w = s.l = 0; s.r = []; s.h = [[0, 0, 0], [0, 0, 0]]
    def add(s, out, r, half):
        s.n += 1; s.r.append(r); s.h[half][2] += 1
        if out == 1: s.w += 1; s.h[half][0] += 1
        elif out == -1: s.l += 1; s.h[half][1] += 1
    def edge(s): return 100.0 * (s.w - s.l) / max(s.n, 1)
    def line(s, name):
        m = sum(s.r) / len(s.r) if s.r else 0
        sd = math.sqrt(sum((x - m) ** 2 for x in s.r) / max(len(s.r) - 1, 1)) if len(s.r) > 1 else 0
        t = m / (sd / math.sqrt(len(s.r))) if sd else 0
        h = ['%+5.1f' % (100.0 * (q[0] - q[1]) / max(q[2], 1)) for q in s.h]
        return '  %-34s n %5d  win %5.1f%%  loss %5.1f%%  edge %+5.1f (halves %s / %s) | ret after fee %+6.3f%% (t %+4.1f)' % (name, s.n, 100.0 * s.w / max(s.n, 1), 100.0 * s.l / max(s.n, 1), s.edge(), h[0], h[1], 100 * m, t)

def fvg_tests(cs, H, A):
    atr, ema, struct, pivH, pivL = indicators(cs); n = len(cs)
    for i in range(210, n - 1):
        lo2, hi2 = cs[i-2][3], cs[i-2][2]; h, l = cs[i][2], cs[i][3]
        for d in (1, -1):
            if d == 1 and l > hi2: bot, top = hi2, l
            elif d == -1 and h < lo2: bot, top = h, lo2
            else: continue
            a0 = atr[i]
            if top - bot < 0.3 * a0: continue
            ce = (top + bot) / 2
            aligned = struct[i] == d and d * (cs[i][4] - ema[i]) > 0
            counter = struct[i] == -d and d * (cs[i][4] - ema[i]) < 0
            tag = 'aligned' if aligned else 'counter' if counter else 'mixed'
            # real (shift 0) and decoys shifted further from price
            for shift in (0.0, 1.0, 1.5):
                c_ = ce - d * shift * a0; far = (bot if d == 1 else top) - d * shift * a0
                flipped = None
                for j in range(i + 1, min(n - H, i + 101)):
                    cj, hj, lj = cs[j][4], cs[j][2], cs[j][3]
                    if flipped is None:
                        if d * (far - cj) > 0: flipped = j; continue        # closed through the far edge: inverted
                        if j - i >= 3 and ((d == 1 and lj <= c_) or (d == -1 and hj >= c_)):
                            half = 0 if j < n // 2 else 1
                            key = ('FVG ' + tag) + ('' if shift == 0 else ' ~decoy')
                            A.setdefault(key, Acc()).add(race(cs, j, c_, d, atr[j], H), ret(cs, j, c_, d, H), half)
                            break
                    else:
                        if j - flipped >= 1 and ((d == 1 and hj >= c_) or (d == -1 and lj <= c_)):
                            half = 0 if j < n // 2 else 1
                            key = 'iFVG ' + ('aligned' if struct[j] == -d else 'other') + ('' if shift == 0 else ' ~decoy')
                            A.setdefault(key, Acc()).add(race(cs, j, c_, -d, atr[j], H), ret(cs, j, c_, -d, H), half)
                            break

def eq_tests(cs, H, A):
    atr, ema, struct, pivH, pivL = indicators(cs); n = len(cs)
    for d, piv, idx in ((1, pivL, 3), (-1, pivH, 2)):       # d = trade direction after the sweep
        for p2 in range(1, len(piv)):
            j2 = piv[p2]; v2 = cs[j2][idx]; a0 = atr[j2]
            mate = None
            for p1 in range(p2 - 1, -1, -1):
                j1 = piv[p1]
                if j2 - j1 > 100: break
                if j2 - j1 < 5: continue
                v1 = cs[j1][idx]
                between = [cs[k][idx] for k in range(j1 + 1, j2)]
                if d == 1 and between and min(between) < min(v1, v2): continue
                if d == -1 and between and max(between) > max(v1, v2): continue
                if abs(v1 - v2) <= 0.15 * a0: mate = j1; break
            lvl = (min(v2, cs[mate][idx]) if d == 1 else max(v2, cs[mate][idx])) if mate is not None else v2
            for i in range(j2 + 4, min(n - H, j2 + 104)):
                h, l, c = cs[i][2], cs[i][3], cs[i][4]
                if d == 1 and c < lvl: break                       # closed through: no sweep, gone
                if d == -1 and c > lvl: break
                if (d == 1 and l < lvl and lvl - l <= atr[i] and c > lvl) or (d == -1 and h > lvl and h - lvl <= atr[i] and c < lvl):
                    half = 0 if i < n // 2 else 1
                    trend = 'with trend' if d * (c - ema[i]) > 0 else 'against trend'
                    name = ('EQL sweep long' if d == 1 else 'EQH sweep short') if mate is not None else ('single low sweep long' if d == 1 else 'single high sweep short')
                    A.setdefault(name + ', ' + trend, Acc()).add(race(cs, i, c, d, atr[i], H), ret(cs, i, c, d, H), half)
                    A.setdefault(name, Acc()).add(race(cs, i, c, d, atr[i], H), ret(cs, i, c, d, H), half)
                    break

print('ICT-style FVG / iFVG / equal-high-low sweeps, Binance spot %s 2018-01 .. 2026-11.' % ' + '.join(COINS) + ' race = +1 ATR before -1 ATR by closes.')
for tf, H in TFS.items():
    A = {}
    for sym in COINS:
        cs = load(sym, tf); print('%s %s: %d candles' % (sym, tf, len(cs)))
        if len(cs) < 1000: continue
        fvg_tests(cs, H, A); eq_tests(cs, H, A)
    print('\n== %s (H = %d candles)' % (tf, H))
    for k in sorted(A): print(A[k].line(k))
