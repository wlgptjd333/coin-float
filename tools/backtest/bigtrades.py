"""Large taker orders on Binance USD-M (aggTrades from data.binance.vision): how often each size shows up, what price
does after it, whether its price acts as a level later, and how busy the stream is. args: data_dir SYMBOL..."""
import sys, glob, numpy as np, pandas as pd

FEE = 0.10
def load(d, s):
    parts = []
    for f in sorted(glob.glob(f"{d}/{s}-aggTrades-*.csv")):
        x = pd.read_csv(f, header=None, usecols=[1, 2, 5, 6], names=['p', 'q', 't', 'm'], dtype={1: 'float64', 2: 'float64'},
                        low_memory=False, skiprows=lambda i: False)
        x = x[pd.to_numeric(x['t'], errors='coerce').notna()]
        x['t'] = x['t'].astype('int64'); x['p'] = x['p'].astype('float64'); x['q'] = x['q'].astype('float64')
        x['m'] = x['m'].astype(str).str.lower().eq('true')
        parts.append(x)
    return pd.concat(parts, ignore_index=True).sort_values('t', kind='stable').reset_index(drop=True)

def orders(x):
    usd = x.p * x.q
    new = (x.t.values[1:] != x.t.values[:-1]) | (x.m.values[1:] != x.m.values[:-1])
    gid = np.concatenate([[0], np.cumsum(new)])
    g = pd.DataFrame({'g': gid, 't': x.t.values, 'usd': usd.values, 'pu': (x.p * usd).values, 'buy': ~x.m.values})
    o = g.groupby('g', sort=False).agg(t=('t', 'first'), usd=('usd', 'sum'), pu=('pu', 'sum'), buy=('buy', 'first'))
    o['price'] = o.pu / o.usd
    return o.reset_index(drop=True)

def tstat(a):
    a = a[~np.isnan(a)]
    return (a.mean(), a.mean() / (a.std(ddof=1) / np.sqrt(len(a))) if len(a) > 2 and a.std() > 0 else 0, len(a))

def run(d, s):
    x = load(d, s)
    t0 = x.t.iloc[0] // 1000; t1 = x.t.iloc[-1] // 1000
    n = t1 - t0 + 1; days = n / 86400
    sec = (x.t.values // 1000 - t0)
    # per-second last price, forward filled; message count per second
    px = np.full(n, np.nan); px[sec] = x.p.values
    px = pd.Series(px).ffill().values
    cnt = np.bincount(sec, minlength=n)
    print(f"\n=== {s}: {days:.1f} days, {len(x):,} aggTrades = {len(x)/n:.1f}/s on average, p50 {np.percentile(cnt,50):.0f}/s, p99 {np.percentile(cnt,99):.0f}/s, max {cnt.max()}/s")
    o = orders(x); del x
    o['s'] = o.t // 1000 - t0
    print(f"taker orders (aggTrades merged by time and side): {len(o):,} = {len(o)/n:.1f}/s")
    q = np.percentile(o.usd, [50, 90, 99, 99.5, 99.9])
    print("order size percentiles 50/90/99/99.5/99.9: " + " / ".join(f"${v:,.0f}" for v in q))
    # the app's auto threshold: 99.5th percentile of the last 2000 orders, floor $30K
    roll = o.usd.rolling(2000, min_periods=50).quantile(0.995).shift(1).fillna(np.inf).values
    auto = np.maximum(roll, 30000)
    print(f"auto threshold over the week: p10 ${np.percentile(auto[np.isfinite(auto)],10):,.0f}  median ${np.median(auto[np.isfinite(auto)]):,.0f}  p90 ${np.percentile(auto[np.isfinite(auto)],90):,.0f}")
    dirn = np.where(o.buy.values, 1.0, -1.0)
    def fwd(idx, h):
        ss = o.s.values[idx] + h; ok = ss < n
        r = np.full(len(idx), np.nan)
        r[ok] = dirn[idx][ok] * (px[ss[ok]] / o.price.values[idx][ok] - 1) * 100
        return r
    # level test: one minute after the order, price on the order's side of its price; when it first comes back to that
    # price, the move over the next 15 min in the order's direction (does the level hold?). Baseline: same test on random
    # orders of any size.
    def level(idx, maxage):
        out = {'touch': 0, 'n': 0, 'bounce': []}
        ages = []
        for i in idx:
            s0 = o.s.values[i] + 60
            if s0 + maxage + 900 >= n: continue
            P = o.price.values[i]; d = dirn[i]
            if d * (px[s0] - P) <= 0: continue
            out['n'] += 1
            w = px[s0:s0 + maxage]
            hit = np.nonzero(d * (w - P) <= 0)[0]
            if not len(hit): continue
            k = s0 + hit[0]; out['touch'] += 1; ages.append(hit[0] + 60)
            out['bounce'].append(d * (px[k + 900] / P - 1) * 100)
        return out, np.array(ages)
    rng = np.random.default_rng(1)
    base_idx = rng.choice(len(o), size=min(4000, len(o)), replace=False)
    bl, bages = level(base_idx, 4 * 3600)
    bb = np.array(bl['bounce'])
    print(f"baseline (random orders): level comes back within 4h {bl['touch']/max(1,bl['n'])*100:.0f}% | 15m after the touch {bb.mean():+.3f}% (n {len(bb)})")
    rows = [('auto (app)', o.usd.values >= auto)]
    for th in (50e3, 100e3, 250e3, 500e3, 1e6, 2e6):
        rows.append((f"${th/1e3:,.0f}K+" if th < 1e6 else f"${th/1e6:.0f}M+", o.usd.values >= th))
    print("size | per hour | follow after 1m 5m 15m 60m (t) | 60m net of fees | level back within 15m/1h/4h | 15m after touch: <15m / 15-60m / 1-4h old")
    for name, mask in rows:
        idx = np.nonzero(mask)[0]
        if len(idx) < 5: print(f"{name:12s} n={len(idx)}"); continue
        f = [tstat(fwd(idx, h)) for h in (60, 300, 900, 3600)]
        sub = idx if len(idx) <= 3000 else rng.choice(idx, 3000, replace=False)
        lv, ages = level(sub, 4 * 3600)
        b = np.array(lv['bounce'])
        within = [np.mean(ages <= a) * lv['touch'] / max(1, lv['n']) * 100 if len(ages) else 0 for a in (900, 3600, 14400)]
        def bucket(lo, hi):
            m = (ages > lo) & (ages <= hi)
            return f"{b[m].mean():+.3f}({m.sum()})" if m.sum() else "-"
        print(f"{name:12s} {len(idx)/days/24:7.1f}/h | " + " ".join(f"{m_:+.3f}({t_:+.1f})" for m_, t_, _ in f) +
              f" | {f[3][0]-FEE:+.3f} | {within[0]:.0f}% {within[1]:.0f}% {within[2]:.0f}% | {bucket(0,900)} {bucket(900,3600)} {bucket(3600,14400)}")
    # candle-grouped bubbles (the app's default view): how many candles carry one, per interval
    for name, mask in rows[:4]:
        idx = np.nonzero(mask)[0]
        for iv, secs in (('1m', 60), ('5m', 300), ('15m', 900), ('1h', 3600)):
            c = len(np.unique(o.s.values[idx] // secs * 2 + o.buy.values[idx]))
            pass
    print("bubbles on screen: candle-grouped, share of candles with a buy or sell bubble")
    for name, mask in rows[:5]:
        idx = np.nonzero(mask)[0]
        cells = []
        for iv, secs in (('1m', 60), ('5m', 300), ('15m', 900), ('1h', 3600)):
            ncand = n // secs
            c = len(np.unique(o.s.values[idx] // secs))
            cells.append(f"{iv} {c/ncand*100:.0f}%")
        print(f"   {name:12s} " + "  ".join(cells))

d = sys.argv[1]
for s in sys.argv[2:]: run(d, s)
