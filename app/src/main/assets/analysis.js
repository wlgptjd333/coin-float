// Auto analysis ("자동 분석"): one tap draws what a chart reader would mark by hand, found in the loaded candles:
//  - support and resistance: price levels where three or more swing highs/lows lined up (the nearest one each side)
//  - a trend line: the latest line through swing lows (or highs) that price has kept to since, touched three times or more
//  - the swing structure (higher highs and lows, or lower), said in one word in the legend
//  - from patterns.js: a channel / triangle / wedge (the last two swing highs and lows as two lines; it replaces the separate
//    trend lines). FVG and harmonic patterns were removed in 1.98.7: no edge over decoys (tools/backtest/levels.js, patterns.js).
// Swing points are fractals (a high with 4 lower highs each side), drawn as small dots only where they make a line, so the
// reason for each line is visible without a marker on every swing.
// Which lines: always the last 500 finished candles of the chart's timeframe (see LOOK), nearest first, as many as set.
// Backtest: tools/backtest/fair.js (2026-12-06) compared each line with a decoy at the same distance from the price and found
// no difference in how often price bounced (both about 60 %). The earlier figures (58-69 % against 27-53 %) came from decoys
// placed unevenly and are withdrawn. The lines are a map of where swings piled up, not a forecast.
(function () {
'use strict';
var CF = window.CF;
// one visual hierarchy for everything drawn over the candles (chart.js TIER): key lines, context lines, their labels
var T = (CF && CF.TIER) || { key: 0.72, ctx: 0.42, label: 0.82 };
if (!CF) return;

// ---- detection (pure, also run by tools/backtest/autoan.js) ----------------------------------------------------------
function atr(cs, n) {
    var s = 0, i, tr;
    for (i = 0; i < cs.length; i++) {
        tr = i ? Math.max(cs[i].high - cs[i].low, Math.abs(cs[i].high - cs[i - 1].close), Math.abs(cs[i].low - cs[i - 1].close)) : cs[i].high - cs[i].low;
        s = i < n ? (s * i + tr) / (i + 1) : (s * (n - 1) + tr) / n;
    }
    return s;
}
function pivots(cs, k, from, to) {
    var out = [], i, j, hi, lo;
    for (i = Math.max(from, k); i <= to - k; i++) {
        hi = lo = true;
        for (j = 1; j <= k && (hi || lo); j++) {
            if (cs[i - j].high >= cs[i].high || cs[i + j].high > cs[i].high) hi = false;
            if (cs[i - j].low <= cs[i].low || cs[i + j].low < cs[i].low) lo = false;
        }
        if (hi) out.push({ i: i, p: cs[i].high, hi: true });
        if (lo) out.push({ i: i, p: cs[i].low, hi: false });
    }
    return out;
}
// swing points within `tol` of each other (a band at most 2 x tol wide) form a level; highs and lows count alike,
// since an old resistance is often the next support
function levels(pv, tol, min) {
    var ps = pv.slice().sort(function (a, b) { return a.p - b.p; }), cl = [], cur = null, i;
    for (i = 0; i < ps.length; i++) {
        if (cur && ps[i].p - cur.lo <= tol * 2) { cur.pts.push(ps[i]); cur.hi = ps[i].p; }
        else { cur = { lo: ps[i].p, hi: ps[i].p, pts: [ps[i]] }; cl.push(cur); }
    }
    return cl.filter(function (c) { return c.pts.length >= min; }).map(function (c) {
        var s = 0, first = Infinity; c.pts.forEach(function (p) { s += p.p; if (p.i < first) first = p.i; });
        c.pts.sort(function (a, b) { return a.i - b.i; });
        return { price: s / c.pts.length, lo: c.lo, hi: c.hi, touches: c.pts.length, first: first, pts: c.pts };
    });
}
function tlAt(L, i) { return L.log ? L.a.p * Math.exp(L.slope * (i - L.a.i)) : L.a.p + L.slope * (i - L.a.i); }
// lines through two swing lows (up) or highs (down) with no close beyond them by more than `tol` since, touched by at least
// `min` swing points; newest first. Two lines sharing a swing point are one line drawn twice: only the newer is kept.
function trendlines(cs, pv, tol, last, up, min, isLog) {
    var ps = pv.filter(function (p) { return p.hi !== up; }), all = [], a, b, i, j, lg = !!isLog;
    if (ps.length > 30) ps = ps.slice(ps.length - 30);
    var logP = lg ? ps.map(function (p) { return p.p > 0 ? Math.log(p.p) : NaN; }) : null;
    for (b = ps.length - 1; b >= 1; b--) {
        for (a = b - 1; a >= 0; a--) {
            var A = ps[a], B = ps[b];
            if (B.i - A.i < 6 || (up ? B.p <= A.p : B.p >= A.p)) continue;
            if (lg && (A.p <= 0 || B.p <= 0)) continue;
            var sl = lg ? (logP[b] - logP[a]) / (B.i - A.i) : (B.p - A.p) / (B.i - A.i);
            // Filter by >= `min` pivot touches BEFORE scanning up to 500 candles (~10-20x faster, bit-identical)
            var t = [];
            for (i = 0; i < ps.length; i++) {
                if (ps[i].i >= A.i) {
                    var ty = lg ? A.p * Math.exp(sl * (ps[i].i - A.i)) : A.p + sl * (ps[i].i - A.i);
                    if (Math.abs(ps[i].p - ty) <= tol) t.push(ps[i]);
                }
            }
            if (t.length < min) continue;
            var ok = true;
            for (j = A.i + 1; j <= last && ok; j++) {
                var y = lg ? A.p * Math.exp(sl * (j - A.i)) : A.p + sl * (j - A.i);
                if (up ? cs[j].close < y - tol : cs[j].close > y + tol) ok = false;
            }
            if (!ok) continue;
            all.push({ a: A, slope: sl, log: lg, touches: t.length, pts: t, up: up, end: t[t.length - 1].i });
        }
    }
    all.sort(function (x, y) { return y.end - x.end || y.touches - x.touches; });
    var out = [];
    all.forEach(function (c) {
        if (out.some(function (o) { return o.pts.some(function (p) { return c.pts.indexOf(p) >= 0; }); })) return;
        out.push(c);
    });
    return out;
}
function structure(pv) {
    var H = pv.filter(function (p) { return p.hi; }), L = pv.filter(function (p) { return !p.hi; });
    if (H.length < 2 || L.length < 2) return 0;
    var hh = H[H.length - 1].p > H[H.length - 2].p, hl = L[L.length - 1].p > L[L.length - 2].p;
    return hh && hl ? 1 : !hh && !hl ? -1 : 0;
}
// Always the same 500 finished candles of the chart's timeframe, whatever the screen shows or how much history is loaded:
// the same coin and timeframe give the same lines on the phone and the PC until the next candle closes.
var LOOK = 500;
function analyze(cs, last, isLog) {
    var from = Math.max(0, last - LOOK), a = atr(cs.slice(Math.max(0, last - 100), last + 1), 14), lg = !!isLog;
    var pv = pivots(cs, 4, from, last), ups = trendlines(cs, pv, a * 0.3, last, true, 3, lg), downs = trendlines(cs, pv, a * 0.3, last, false, 3, lg);
    return {
        atr: a, pivots: pv, levels: levels(pv, a * 0.5, 3), last: last,
        up: ups[0] || null, down: downs[0] || null, ups: ups, downs: downs, trend: structure(pv)
    };
}

// ---- what is shown: the nearest of each kind, within reach of the price ---------------------------------------------
var CNT = [['0', '끔'], ['1', '1'], ['2', '2'], ['3', '3'], ['5', '5']];
var STYLE_ONLY_KEYS = { pos: 1, srStyle: 1, srW: 1, srA: 1, srBand: 1, fibAll: 1 };
CF.defineSettings('auto', {
    title: '자동 분석', onChange: function (c, k) {
        if (!CF.ind.auto) return;
        if (k && STYLE_ONLY_KEYS[k]) { CF.redrawNow(); CF.scheduleLegend(); return; }
        if (k == null || k === 'fibBase') st.key = '';
        compute(); CF.redrawNow(); CF.scheduleLegend();
    },
    fields: [
        { t: 'sec', label: '개수' },
        { k: 'nSR', t: 'sel', label: '지지 · 저항', def: '1', opts: CNT },
        { k: 'nTL', t: 'sel', label: '추세선', def: '1', opts: CNT.slice(0, 4) },
        { k: 'nOB', t: 'sel', label: '오더블록', def: '1', opts: CNT.slice(0, 4) },
        // placed by it: the support / resistance names (own and 큰 흐름) and the Fibonacci ratios
        { k: 'pos', adv: true, t: 'sel', label: '선 이름 · 숫자 위치', def: 'center', opts: [['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']], showIf: function (c) { return (+c.nSR || 0) > 0 || !!c.htf || !!c.fib; } },
        { t: 'sec', label: '지지 · 저항 스타일', adv: true },
        { k: 'srStyle', t: 'sel', label: '선 모양', def: 'solid', opts: [['solid', '실선'], ['dashed', '점선'], ['dotted', '점']], showIf: function (c) { return (+c.nSR || 0) > 0 || !!c.htf; } },
        { k: 'srW', t: 'range', label: '선 두께', def: 1, min: 0.5, max: 3, step: 0.5, unit: 'px', showIf: function (c) { return (+c.nSR || 0) > 0 || !!c.htf; } },
        { k: 'srA', t: 'range', label: '선 진하기', def: 45, min: 15, max: 100, step: 5, unit: '%', showIf: function (c) { return (+c.nSR || 0) > 0 || !!c.htf; } },
        { k: 'srBand', t: 'bool', label: '구간 배경 채우기', def: true, showIf: function (c) { return (+c.nSR || 0) > 0; } },
        { t: 'sec', label: '그릴 것' },
        { k: 'htf', t: 'bool', label: '큰 흐름 지지 · 저항', sub: '한 단계 큰 봉 기준', def: true },
        { k: 'fib', t: 'bool', label: '피보나치 되돌림', def: true },
        { k: 'fibBase', t: 'sel', label: '피보나치 기준 파동', def: 'now', opts: [['now', '지금 파동'], ['big', '큰 파동']], showIf: function (c) { return !!c.fib; } },
        { k: 'fibAll', t: 'bool', label: '피보나치 모든 비율', sub: '끄면 핵심 비율만', def: false, showIf: function (c) { return !!c.fib; } },
        { k: 'ch', t: 'bool', label: '채널 · 삼각수렴 · 쐐기', def: true },
        { k: 'bigCh', t: 'bool', label: '큰 봉 채널', def: false },
        { k: 'bigChExt', t: 'bool', label: '채널 확장선', def: false, showIf: function (c) { return !!c.bigCh; } },
        { t: 'custom', build: function () { return pinRow(); } }
    ]
});
var st = { key: '', r: null, p: null, show: null, off: null, offT: null, offAx: null, anim: 0 };
function num(v) { return +v || 0; }
function pick() {
    var c = CF.S('auto'), r = st.r, cs = CF.candles(), n = cs.length;
    if (!r || !n) return null;
    // measured from the last finished candle, so every device picks the same lines until the next close
    var px = cs[r.last].close, A = r.atr, reach = A * 15, out = { sup: [], res: [], lines: [], obs: [] };
    var nSR = num(c.nSR), nTL = num(c.nTL), nOB = num(c.nOB);
    out.sup = r.levels.filter(function (l) { return l.hi < px && px - l.price < reach; }).sort(function (a, b) { return b.price - a.price; }).slice(0, nSR);
    out.res = r.levels.filter(function (l) { return l.lo > px && l.price - px < reach; }).sort(function (a, b) { return a.price - b.price; }).slice(0, nSR);
    out.sup.forEach(function (l) { l.big = false; });
    out.res.forEach(function (l) { l.big = false; });
    [r.ups, r.downs].forEach(function (list) {
        list.filter(function (L) {
            var y = tlAt(L, r.last);
            return Math.abs(y - px) < reach && (L.up ? y <= px + A * 0.3 : y >= px - A * 0.3);
        }).slice(0, nTL).forEach(function (L) { out.lines.push(L); });
    });
    out.big = [];
    if (!(CF._rp && CF._rp.active()) && c.htf && big.r && big.key === CF.symbol() + '|' + UP_TF[CF.interval()]) {
        var BL = big.r.levels, BR = big.r.atr * 6;
        var bs = BL.filter(function (l) { return l.hi < px && px - l.price < BR; }).sort(function (a, b) { return b.price - a.price; })[0];
        var bres = BL.filter(function (l) { return l.lo > px && l.price - px < BR; }).sort(function (a, b) { return a.price - b.price; })[0];
        [[bs, true], [bres, false]].forEach(function (q) {
            if (!q[0]) return;
            // the same price as a line of this timeframe: that line is drawn bolder instead of a second line
            var same = (q[1] ? out.sup : out.res).filter(function (l) { return Math.abs(l.price - q[0].price) < A; })[0];
            if (same) same.big = true; else out.big.push({ price: q[0].price, sup: q[1] });
        });
    }
    var P = st.p, ch = P && c.ch ? P.channel : null;
    if (ch && ch.kind !== 'broad') {
        out.ch = ch;
        out.lines = nTL > 1 ? out.lines.filter(function (L) {
            return !L.pts.some(function (p) { return ch.pts.some(function (q) { return Math.abs(p.i - q.i) <= 2 && Math.abs(p.p - q.p) <= A * 0.5; }); });
        }) : [];   // its sides already are the nearest trend lines
    }
    if (c.fib && st.fib) out.fib = st.fib;
    if (P && nOB) {
        var from = r.last - LOOK, ob = P.smc.obs.filter(function (o) { return o.touched < 0 && o.i >= from; });
        out.obs = ob.filter(function (o) { return o.up && o.top < px && px - o.top < reach; }).sort(function (a, b) { return b.top - a.top; }).slice(0, nOB)
            .concat(ob.filter(function (o) { return !o.up && o.bot > px && o.bot - px < reach; }).sort(function (a, b) { return a.bot - b.bot; }).slice(0, nOB));
    }
    // an order block on top of a support / resistance band says the same thing twice: keep the band
    var busy = out.sup.concat(out.res).map(function (l) { return [l.lo - A * 0.1, l.hi + A * 0.1]; });
    out.obs = out.obs.filter(function (o) { return !busy.some(function (b) { return o.bot < b[1] && o.top > b[0]; }); });
    return out;
}
// Fibonacci on the big swing: within the 500 candles, the latest zigzag swing of at least 8 ATR that every close since has
// stayed inside; with none, the window's own highest high and lowest low (the later of the two is where the move ended).
var FIB_R = [0.236, 0.382, 0.5, 0.618, 0.705, 0.786];
function bigFib(cs, last, A, isLog) {
    var from = Math.max(1, last - LOOK), P = CF.patterns ? CF.patterns.zigzag(cs, from, last, A * 2.5).pts : [], k, j, a = null, b = null;
    for (k = P.length - 1; k >= 1 && !a; k--) {
        var p = P[k - 1], q = P[k], lo = Math.min(p.p, q.p), hi = Math.max(p.p, q.p), inside = true;
        if (hi - lo < A * 8) continue;
        for (j = q.i + 1; j <= last && inside; j++) if (cs[j].close < lo || cs[j].close > hi) inside = false;
        if (inside) { a = p; b = q; }
    }
    if (!a) {
        var H = { i: from, p: -Infinity }, L = { i: from, p: Infinity };
        for (j = from; j <= last; j++) { if (cs[j].high > H.p) H = { i: j, p: cs[j].high }; if (cs[j].low < L.p) L = { i: j, p: cs[j].low }; }
        if (H.i > L.i) { a = L; b = H; } else { a = H; b = L; }
    }
    var up = b.p > a.p, size = Math.abs(b.p - a.p);
    if (!(size > 0) || size < A * 3) return null;                         // flat candles (ATR 0): no swing, not six lines on one price
    var useLog = !!isLog && a.p > 0 && b.p > 0;
    return { a: a, b: b, up: up, log: useLog, levels: FIB_R.map(function (r) {
        return { r: r, p: useLog ? Math.exp(Math.log(b.p) - (Math.log(b.p) - Math.log(a.p)) * r) : b.p + (up ? -1 : 1) * r * size };
    }) };
}
// Fibonacci on the swing running now (the default): the last finished zigzag swing point of 5 ATR to the furthest price
// since, as TradingView's auto Fibonacci does. tools/backtest/levels.js (BTC 2018-2026): on this swing the deep ratios held
// better than decoys at the same distance (0.786 +3 to +6 points on 15m / 1h / 4h, 0.705 +2 to +3), the golden pocket
// (0.618-0.65) and 0.5 did not; on the big swing none did. So 0.705 and 0.786 are the two lines shown by default.
function nowFib(cs, last, A) {
    if (!CF.patterns) return null;
    var z = CF.patterns.zigzag(cs, Math.max(1, last - 300), last, A * 5), P = z.pts;
    if (!P.length || !z.live) return null;
    var a = P[P.length - 1], b = z.live, up = b.p > a.p, size = Math.abs(b.p - a.p);
    if (size < A * 3) return null;
    return { a: a, b: b, up: up, log: false, now: true, levels: FIB_R.map(function (r) { return { r: r, p: b.p + (up ? -1 : 1) * r * size }; }) };
}
// ---- 큰 흐름: support / resistance from one timeframe up ------------------------------------------------------------------
var UP_TF = { '1m': '1h', '3m': '1h', '5m': '1h', '15m': '4h', '30m': '4h', '1h': '1d', '2h': '1d', '4h': '1w', '6h': '1w', '8h': '1w', '12h': '1w', '1d': '1w', '3d': '1M', '1w': '1M' };
var TF_NAME = { '1h': '1시간', '4h': '4시간', '1d': '일봉', '1w': '주봉', '1M': '월봉' };
var big = { key: '', at: 0, until: 0, r: null, iv: '', busy: false, seq: 0 };
// when the forming candle of an interval (opened at t, the one before at prev) closes, in seconds
function closeOf(t, prev, iv) {
    if (iv !== '1M') return t + (t - prev);
    var d = new Date(t * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000;
}
function bigFetch() {
    if (CF._rp && CF._rp.active()) return;
    var iv = UP_TF[CF.interval()], key = CF.symbol() + '|' + iv;
    if (!iv || !CF.klines || !CF.S('auto').htf) { big.r = null; big.iv = ''; big.key = ''; big.at = 0; big.until = 0; return; }
    // the levels come from finished big candles: nothing changes until the forming one closes (every 5 minutes at each
    // candle open was 12 downloads an hour for levels that move once an hour, a day or a week)
    if ((big.busy && key === big.key) || (key === big.key && (Date.now() - big.at < 5 * 60000 || Date.now() < big.until))) return;
    if (key !== big.key) { big.r = null; big.iv = ''; big.until = 0; }
    var seq = ++big.seq;
    big.busy = true; big.key = key;
    CF.klines(iv, 500).then(function (cs) {
        if (seq !== big.seq) return;
        big.busy = false; big.at = Date.now();
        if (big.key !== CF.symbol() + '|' + UP_TF[CF.interval()]) return;   // switched while loading
        big.until = cs.length > 1 ? closeOf(cs[cs.length - 1].time, cs[cs.length - 2].time, iv) * 1000 + 60000 : 0;
        if (cs.length > 1) cs = cs.slice(0, -1);                        // the big candle still forming moves its swings
        if (cs.length > 60) {
            var last = cs.length - 1, from = Math.max(0, last - 499), a = atr(cs.slice(Math.max(0, last - 100), last + 1), 14);
            big.r = a > 0 ? { atr: a, levels: levels(pivots(cs, 4, from, last), a * 0.5, 3) } : null;
        } else big.r = null;
        big.iv = iv;
        st.show = pick(); CF.redrawNow();
    }, function () { if (seq === big.seq) { big.busy = false; big.at = Date.now() - 4.5 * 60000; big.until = 0; } });
}
// One fixed basis, whatever the price axis shows (L on or off), so switching the axis never changes which lines are found:
// sloped lines (trend lines, channels) are straight in log price (a steady % rise), the way long crypto trends are drawn;
// Fibonacci ratios are measured in plain price, as everywhere else. Both are drawn point by point, so every
// line passes through its swing points on either axis (straight on one, gently curved on the other).
var TL_LOG = true;
// The big-timeframe channel (1.98.8): one parallel channel on daily candles (weekly when the chart is daily or longer), from
// finished swings only. It is fetched once per closed candle of that timeframe, so it moves at most once a day.
var BIGCH_DAY = 86400, bch = { key: '', until: 0, busy: false, seq: 0, ch: null, t0: 0, step: 0 };
function bigChTf() { var iv = CF.interval(); return /^(1d|3d|1w|1M)$/.test(iv) ? '1w' : '1d'; }
// one parallel channel from the finished candles of the big timeframe (the forming one is dropped: it would move its swings)
function bigChannel(cs, step, P) {
    if (cs.length > 1) cs = cs.slice(0, -1);
    var last = cs.length - 1, ch = null;
    if (last > 60) {
        var A = P.atrAt(cs, Math.max(1, last - 100), last, 14), z = A > 0 ? P.zigzag(cs, Math.max(1, last - 300), last, A * 2.5) : null;
        ch = z ? P.channel(cs, z, last, A, true) : null;
        if (ch && !/^(chup|chdn|range)$/.test(ch.kind)) ch = null;          // parallel only
    }
    // the next look: once the next candle of that timeframe has closed
    return { ch: ch, t0: last >= 0 ? cs[0].time : 0, step: step, until: last >= 0 ? (cs[last].time + 2 * step) * 1000 + 60000 : 0 };
}
function bigChFetch() {
    if (CF._rp && CF._rp.active()) return;
    if (!CF.S('auto').bigCh || !CF.klines || !CF.patterns) { bch.ch = null; bch.key = ''; bch.until = 0; return; }
    var tf = bigChTf(), key = CF.symbol() + '|' + tf;
    if (key !== bch.key) { bch.ch = null; bch.until = 0; }
    if ((bch.busy && key === bch.key) || (key === bch.key && Date.now() < bch.until)) return;
    var seq = ++bch.seq; bch.busy = true; bch.key = key;
    CF.klines(tf, 500).then(function (cs) {
        if (seq !== bch.seq) return;
        bch.busy = false;
        if (bch.key !== CF.symbol() + '|' + bigChTf()) return;
        var r = bigChannel(cs, tf === '1w' ? 7 * BIGCH_DAY : BIGCH_DAY, CF.patterns);
        bch.ch = r.ch; bch.t0 = r.t0; bch.step = r.step; bch.until = Math.max(r.until, Date.now() + 5 * 60000);       // never sooner than 5 minutes
        CF.redrawNow();
    }, function () { if (seq === bch.seq) { bch.busy = false; bch.until = Date.now() + 5 * 60000; } });
}
function compute() {
    bigFetch();
    bigChFetch();
    // the last candle is still forming: it is left out, so the lines only change when a candle closes
    var cs = CF.candles(), n = cs.length, last = n - 2;
    // dataVer: a resync can correct closed candles without changing their count or times
    var key = n + '|' + (n ? cs[0].time + '|' + cs[n - 1].time : '') + '|' + CF.interval() + '|' + CF.symbol() + '|' + (CF.dataVer ? CF.dataVer() : 0);
    if (key === st.key && st.r) { st.show = pick(); return; }
    st.key = key; st.r = last > 30 ? analyze(cs, last, TL_LOG) : null;
    st.p = last > 60 && CF.patterns ? CF.patterns.find(cs, last, LOOK, TL_LOG) : null;
    st.fib = !st.r ? null : CF.S('auto').fibBase === 'big' ? bigFib(cs, last, st.r.atr, false) : nowFib(cs, last, st.r.atr); st.show = pick();
}

// ---- drawing ---------------------------------------------------------------------------------------------------------
function xi(i) { return CF.xOfLogical(i); }
var CH_NAME = { chup: '상승 채널', chdn: '하락 채널', range: '박스권', tri: '삼각수렴', wedgeup: '상승 쐐기', wedgedn: '하락 쐐기' };
// a line given as price(i), drawn in short steps so it lands on the right prices on a log or a plain axis alike
function trace(ctx, f, i0, i1, cont) {
    var x0 = xi(i0), x1 = xi(i1); if (x0 == null || x1 == null) return false;
    var k = Math.max(1, Math.min(64, Math.ceil(Math.abs(x1 - x0) / 8))), j, i, y, x, started = !!cont;
    for (j = 0; j <= k; j++) {
        var frac = j / k;
        i = i0 + (i1 - i0) * frac; var p = f(i); y = p > 0 ? CF.yOf(p) : null;
        if (y == null) continue;
        x = x0 + (x1 - x0) * frac;
        if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; }
    }
    return started;
}
function ease(t) { return 1 - Math.pow(1 - t, 3); }
function dots(ctx, pts, col, r) {
    var rad = r || 2.6;
    ctx.fillStyle = col;
    pts.forEach(function (p) { var x = xi(p.i), y = CF.yOf(p.p); if (x == null || y == null) return; ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill(); });
}
// Reuse chart.js frame-cached candle collision check
function onCandle(x0, x1, y0, y1) { return CF.onCandle ? CF.onCandle(x0, x1, y0, y1) : false; }
// Labels never sit on a candle: from where they want to be (pos: left / center / right of [a, b], TradingView-style) they
// slide sideways to the nearest free spot along their line, and are left out when there is none.
// the part of the pane left free by the side bars (호가 벽, 예상 청산맵, 매물대), set at each paint: labels stay out of the bars
// on either edge (매물대 is on the left by default, where the names used to sit on its bars)
var free = { l: 0, r: Infinity };
function spot(tw, y, a, b, pos, w) {
    a = Math.max(2, a, free.l); b = Math.min(w - 2, b, free.r);
    if (b - a < tw) return null;
    var want = pos === 'left' ? a + 2 : pos === 'right' ? b - tw - 2 : (a + b - tw) / 2, step = Math.max(6, tw / 3), k, x;
    for (k = 0; k * step <= b - a; k++) {
        x = want + k * step; if (x + tw <= b && !onCandle(x, x + tw, y - 6, y + 6)) return x;
        x = want - k * step; if (k && x >= a && !onCandle(x, x + tw, y - 6, y + 6)) return x;
    }
    return null;
}
var held = null;                                                         // names waiting until every line is drawn
function word(ctx, text, x, y, col, align, span, alpha) {
    if (held) { held.push([ctx, text, x, y, col, align, span, alpha]); return; }
    ctx.font = '600 10px -apple-system, "Segoe UI", Roboto, sans-serif'; ctx.textAlign = align || 'right'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    var tw = ctx.measureText(text).width, al = ctx.textAlign, x0 = al === 'right' ? x - tw : al === 'center' ? x - tw / 2 : x;
    if (span) {                                                         // [a, b, pos]: the stretch of line the label may go on
        x0 = spot(tw, y, span[0], span[1], span[2], span[1]);
        if (x0 == null) { ctx.textAlign = 'start'; return; }
        ctx.textAlign = 'left'; x = x0;
    } else if (onCandle(x0, x0 + tw, y - 6, y + 6)) { ctx.textAlign = 'start'; return; }
    // not cut by the top edge, not on the legend (a line just above the view used to show half its label there)
    if (y < 7 || (CF.legendHit && CF.legendHit(x0 - 1, y - 6, x0 + tw + 1, y + 6))) { ctx.textAlign = 'start'; return; }
    if (CF.claimBox && !CF.claimBox(x0 - 1, y - 6, x0 + tw + 1, y + 6, 'auto')) { ctx.textAlign = 'start'; return; }   // another label is there
    ctx.lineWidth = 3; ctx.strokeStyle = CF.C.halo; ctx.strokeText(text, x, y);
    var a = alpha != null ? alpha : 1, lifted = CF.txtCol ? CF.txtCol(col, a * ctx.globalAlpha) : col;
    ctx.fillStyle = a < 1 ? CF.hexA(lifted, a) : lifted; ctx.fillText(text, x, y); ctx.textAlign = 'start';
}
function clip(ctx, w, h) {
    if (!st.anim) return;
    var t = Math.min(1, (Date.now() - st.anim) / 450);
    ctx.beginPath(); ctx.rect(0, 0, w * ease(t), h); ctx.clip();
    if (t < 1) {
        if (!st.animRaf) st.animRaf = requestAnimationFrame(function () { st.animRaf = 0; CF.redrawNow(); });
    } else st.anim = 0;
}
function paintBottom(ctx, w, h) {
    var s = st.show; if (!s) return;
    var A = st.r.atr, n = CF.candles().length;
    ctx.save(); clip(ctx, w, h);
    if (s.ch) {                                                          // a faint fill between the channel's sides
        var L = s.ch, xa = xi(L.start), xb = xi(n - 1), P = CF.patterns;
        if (xa != null && xb != null) {
            ctx.fillStyle = CF.hexA(CF.C.accent, 0.05); ctx.beginPath();
            trace(ctx, function (i) { return P.at(L.up, i); }, L.start, n - 1);
            trace(ctx, function (i) { return P.at(L.dn, i); }, n - 1, L.start, true);
            ctx.closePath(); ctx.fill();
        }
    }
    s.obs.forEach(function (o) {                                         // order blocks: a faint box with a thin edge
        var x = xi(o.i), y1 = CF.yOf(o.top), y2 = CF.yOf(o.bot); if (x == null || y1 == null || y2 == null) return;
        var col = o.up ? CF.C.up : CF.C.down;
        ctx.fillStyle = CF.hexA(col, 0.08); ctx.fillRect(x, y1, w - x, Math.max(2, y2 - y1));
        ctx.strokeStyle = CF.hexA(col, T.ctx * 0.8); ctx.lineWidth = 1; ctx.strokeRect(Math.round(x) + 0.5, Math.round(y1) + 0.5, Math.round(w - x), Math.max(2, Math.round(y2 - y1)));
    });
    // levels: a band as wide as the swing points that make it, from the first of them to the right edge
    var c = CF.S('auto'), srA = (c.srA != null ? c.srA : 50) / 100;
    if (c.srBand !== false) [[s.sup, CF.C.up], [s.res, CF.C.down]].forEach(function (g) {
        g[0].forEach(function (l, k) {
            // (capped at ±0.3 ATR so a loose cluster does not paint a wide slab over the candles)
            var x = Math.max(0, xi(l.first) || 0), lo = Math.max(Math.min(l.lo, l.price - A * 0.08), l.price - A * 0.3), hi = Math.min(Math.max(l.hi, l.price + A * 0.08), l.price + A * 0.3);
            var y1 = CF.yOf(hi), y2 = CF.yOf(lo); if (y1 == null || y2 == null) return;
            ctx.fillStyle = CF.hexA(g[1], (k ? 0.06 : 0.1) * srA); ctx.fillRect(x, y1, w - x, Math.max(2, y2 - y1));
        });
    });
    ctx.restore();
}
// the big channel: its lines are given per candle of their own timeframe; here they are read by time, so they land on the
// right prices on any chart interval
function paintBigCh(ctx, w, h, ext) {
    var cs = CF.candles(), n = cs.length; if (n < 2) return;
    var L = bch.ch, P = CF.patterns;
    var timeOf = CF.timeOfLogical || (CF._ && CF._.timeOfLogical) || function (i) {
        if (i >= 0 && i < n - 1) { var k = Math.floor(i); return cs[k].time + (i - k) * (cs[k + 1].time - cs[k].time); }
        return cs[n - 1].time + (i - (n - 1)) * CF.secs();
    };
    var big = function (t) { return (t - bch.t0) / bch.step; };
    var lineAt = function (ln, shift) { return function (i) { var p = P.at(ln, big(timeOf(i))); return ln.log ? p * Math.exp(shift) : p + shift; }; };
    var width = L.up.a - L.dn.a;                                       // the channel's width (in log price for a log line)
    var startT = bch.t0 + L.start * bch.step;
    var l0 = CF.logicalOfTime ? CF.logicalOfTime(startT) : (n - 1) - (cs[n - 1].time - startT) / CF.secs();
    var i0 = Math.max(0, Math.round(isFinite(l0) ? l0 : 0)), i1 = n - 1 + 20;
    var col = CF.C.inkDim;
    var draw = function (f, dash, alpha) {
        ctx.setLineDash(dash); ctx.strokeStyle = CF.hexA(col, alpha); ctx.lineWidth = 1; ctx.beginPath();
        if (trace(ctx, f, i0, i1)) ctx.stroke();
    };
    draw(lineAt(L.up, 0), [], T.key);
    draw(lineAt(L.dn, 0), [], T.key);
    if (ext) { draw(lineAt(L.up, width), [4, 4], T.ctx); draw(lineAt(L.dn, -width), [4, 4], T.ctx); }
    ctx.setLineDash([]);
}
function paintTop(ctx, w, h) {
    var s = st.show; if (!s) return;
    var n = CF.candles().length, used = [], sb = CF.sideBars ? CF.sideBars(w) : { l: 0, r: 0 };
    free = { l: sb.l, r: w - sb.r };
    ctx.save(); clip(ctx, w, h);
    held = [];                                                           // a trend line used to run through a name drawn before it
    var c = CF.S('auto'), pos = c.pos || 'center', srW = +c.srW || 1, srA = (c.srA != null ? c.srA : 50) / 100;
    var srDash = c.srStyle === 'solid' ? [] : c.srStyle === 'dotted' ? [2, 3] : [6, 4];
    var srDotR = Math.max(1.8, Math.min(2.6, 1.4 + srW * 0.6));
    var tag = function (text, y, col, x, alpha) {
        var ty = used.every(function (u) { return Math.abs(u - (y - 8)) >= 12; }) ? y - 8 : y + 9;
        used.push(ty); word(ctx, text, w - 6, ty, col, 'right', [x || 0, w, pos], alpha);
    };
    [[s.sup, CF.C.up, '지지'], [s.res, CF.C.down, '저항']].forEach(function (g) {
        g[0].forEach(function (l, k) {
            var y = CF.yOf(l.price), x = Math.max(0, xi(l.first) || 0); if (y == null) return;
            y = Math.round(y) + 0.5;
            var al = k ? srA * 0.55 : srA;
            ctx.strokeStyle = CF.hexA(g[1], al); ctx.lineWidth = l.big ? Math.min(3, srW + 0.5) : srW; ctx.setLineDash(srDash);
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]);
            dots(ctx, l.pts, CF.hexA(g[1], Math.min(0.9, al * 1.15)), srDotR);
            if (!k) tag(g[2], y, g[1], x, Math.min(T.label, Math.max(0.55, srA * 1.25)));
        });
    });
    if (s.big.length) {
        var ba = Math.min(0.75, srA * 1.05), bg = ctx.createLinearGradient(0, 0, w, 0);
        bg.addColorStop(0, CF.hexA(CF.C.inkDim, ba * 0.22)); bg.addColorStop(1, CF.hexA(CF.C.inkDim, ba));
        var bigLabelA = Math.min(0.95, Math.max(0.55, srA * 1.25));
        s.big.forEach(function (b) {                                         // 큰 흐름: sleek right-anchored fading hairline
            var y = CF.yOf(b.price); if (y == null) return;
            y = Math.round(y) + 0.5;
            ctx.strokeStyle = bg; ctx.lineWidth = Math.min(2, srW + 0.25); ctx.setLineDash(srDash);
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]);
            tag((TF_NAME[big.iv] || '') + ' ' + (b.sup ? '지지' : '저항'), y, CF.C.inkDim, 0, bigLabelA);
        });
    }
    s.lines.forEach(function (L) {
        var col = L.up ? CF.C.up : CF.C.down, f = function (i) { return tlAt(L, i); };
        ctx.strokeStyle = CF.hexA(col, T.key); ctx.lineWidth = 1.25; ctx.setLineDash([]);
        ctx.beginPath(); if (!trace(ctx, f, L.a.i, n - 1)) return; ctx.stroke();
        ctx.setLineDash([4, 4]); ctx.strokeStyle = CF.hexA(col, T.ctx); ctx.beginPath(); if (trace(ctx, f, n - 1, n - 1 + 25)) ctx.stroke(); ctx.setLineDash([]);
        dots(ctx, L.pts, CF.hexA(col, T.key));
    });
    if (s.ch) {
        var L = s.ch, P = CF.patterns, ac = CF.C.accent;
        var projEnd = n - 1 + 20;
        if (L.up.s !== L.dn.s) {
            var apex = (L.dn.a - L.up.a) / (L.up.s - L.dn.s);
            if (isFinite(apex) && apex > n - 1 && apex < projEnd) projEnd = apex;
        }
        [L.up, L.dn].forEach(function (ln, k) {
            var f = function (i) { return P.at(ln, i); };
            ctx.strokeStyle = CF.hexA(ac, T.key); ctx.lineWidth = 1.25; ctx.setLineDash([]);
            ctx.beginPath(); if (!trace(ctx, f, L.start, n - 1)) return; ctx.stroke();
            ctx.setLineDash([4, 4]); ctx.strokeStyle = CF.hexA(ac, T.ctx); ctx.beginPath(); if (projEnd > n - 1 && trace(ctx, f, n - 1, projEnd)) ctx.stroke(); ctx.setLineDash([]);
            // the name sits just right of the last candle, above the top side, where there are no candles to cover
            var xn = xi(n - 1 + 2), pn = P.at(ln, n - 1 + 2), yn = pn > 0 ? CF.yOf(pn) : null;
            if (!k && xn != null && yn != null && yn > 12 && yn < h - 10) word(ctx, CH_NAME[L.kind], Math.max(free.l, Math.min(xn, free.r - 52)), yn - 10, ac, 'left', null, T.label);
        });
        dots(ctx, L.pts, CF.hexA(ac, T.key));
    }
    if (!(CF._rp && CF._rp.active()) && c.bigCh && bch.ch) paintBigCh(ctx, w, h, !!c.bigChExt);
    if (s.fib) {
        var F = s.fib, gold = CF.C.inkDim,   // neutral: gold already means POC, orange EMA 20 and the weekly levels
             fa = xi(F.a.i), fb = xi(F.b.i), ya = CF.yOf(F.a.p), yb = CF.yOf(F.b.p);
        if (fa != null && fb != null && ya != null && yb != null) {      // the swing it is measured on (quiet diagonal)
            ctx.setLineDash([2, 4]); ctx.strokeStyle = CF.hexA(gold, 0.26); ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(fa, ya); ctx.lineTo(fb, yb); ctx.stroke(); ctx.setLineDash([]);
        }
        // by default two lines: on the swing running now 0.705 and 0.786 (ICT OTE zone, +2~+5%p in 8y backtest), on the big swing
        // the two ratios around the price. The whole ladder was five more lines across the candles.
        var fl = F.levels;
        if (!c.fibAll && F.now) fl = fl.filter(function (l) { return l.r === 0.705 || l.r === 0.786; });
        else if (!c.fibAll) {
            var cs0 = CF.candles(), px0 = cs0.length ? cs0[cs0.length - 1].close : null, above = null, below = null;
            if (px0 != null) fl.forEach(function (l) {
                if (l.p >= px0 && (!above || l.p < above.p)) above = l;
                if (l.p < px0 && (!below || l.p > below.p)) below = l;
            });
            fl = [above, below].filter(Boolean);
        }
        var fx0 = fb == null ? 0 : Math.max(0, fb);
        // Subtle shaded OTE zone between 0.705 and 0.786 so the two lines read as one cohesive institutional zone
        if (!c.fibAll && F.now && fl.length === 2) {
            var oy1 = CF.yOf(fl[0].p), oy2 = CF.yOf(fl[1].p);
            if (oy1 != null && oy2 != null) {
                ctx.fillStyle = CF.hexA(gold, 0.055);
                ctx.fillRect(fx0, Math.min(oy1, oy2), Math.max(0, w - fx0), Math.abs(oy2 - oy1));
            }
        }
        fl.forEach(function (l) {
            var y = CF.yOf(l.p); if (y == null) return;
            y = Math.round(y) + 0.5;
            ctx.strokeStyle = CF.hexA(gold, l.r === 0.786 ? T.ctx + 0.12 : T.ctx); ctx.lineWidth = 1; ctx.setLineDash(l.r === 0.786 ? [] : [2, 4]);
            ctx.beginPath(); ctx.moveTo(fx0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]);
            word(ctx, String(l.r), fx0 + 4, y - 6, gold, 'left', [fx0, w, pos], T.label);
        });
    }
    s.obs.forEach(function (o) {
        var x = xi(o.i), y = CF.yOf(o.up ? o.bot : o.top); if (x == null || y == null) return;
        word(ctx, 'OB', Math.max(4, x + 4), y + (o.up ? 7 : -7), o.up ? CF.C.up : CF.C.down, 'left', [x, w, 'left'], T.label * 0.85);
    });
    var names = held; held = null;
    names.forEach(function (a) { word.apply(null, a); });
    ctx.restore();
}
function axis() {
    var s = st.show; if (!s) return [];
    return s.sup.map(function (l) { return { price: l.price, text: CF.fmtPrice(l.price), bg: CF.C.up }; })
        .concat(s.res.map(function (l) { return { price: l.price, text: CF.fmtPrice(l.price), bg: CF.C.down }; }))
        .concat(s.big.map(function (b) { return { price: b.price, text: CF.fmtPrice(b.price), bg: CF.C.inkDim }; }));
}

// ---- legend: one line, the gist ---------------------------------------------------------------------------------------
function span(c, t) { return '<span style="color:' + c + '">' + t + '</span>'; }
function legend() {
    var s = st.show, cs = CF.candles(); if (!s || !cs.length) return span(CF.C.muted, '봉이 더 필요해요');
    var px = cs[cs.length - 1].close, parts = [], tr = st.r.trend;
    var pct = function (p) { var v = (p - px) / px * 100, n = Math.abs(v) < 0.05 ? 0 : v; return span(CF.C.muted, (n >= 0 ? '+' : '') + n.toFixed(1) + '%'); };
    parts.push(tr > 0 ? span(CF.C.up, '상승 흐름') : tr < 0 ? span(CF.C.down, '하락 흐름') : span(CF.C.inkDim, '횡보'));
    // the prices are on the axis already: the legend says how far away they are
    if (s.sup[0]) parts.push(span(CF.C.up, '지지') + ' ' + pct(s.sup[0].price));
    if (s.res[0]) parts.push(span(CF.C.down, '저항') + ' ' + pct(s.res[0].price));
    if (s.ch) parts.push(span(CF.C.accent, CH_NAME[s.ch.kind]));
    return parts.join(' ' + span(CF.C.muted, '·') + ' ');
}

// ---- 지금 선 고정: the lines on screen become ordinary drawings, and the auto analysis goes off ----------------------------
function pinRow() {
    var b = document.createElement('button'); b.className = 'row-opt';
    b.innerHTML = '<span>지금 선 고정<small>지금 선을 그림으로 남겨요</small></span>';
    b.onclick = function () {
        var s = st.show, cs = CF.candles(), n = cs.length, out = [], T = function (i) { return cs[Math.max(0, Math.min(n - 1, i))].time; };
        if (!CF.ind.auto || !s || !n || !CF.addDrawings) { CF.toast('자동 분석을 먼저 켜 주세요'); return; }
        var P = CF.patterns, last = T(n - 1);
        s.sup.concat(s.res).forEach(function (l) { out.push({ type: 'hline', a: { time: last, price: l.price }, col: s.sup.indexOf(l) >= 0 ? CF.C.up : CF.C.down }); });
        s.big.forEach(function (l) { out.push({ type: 'hline', a: { time: last, price: l.price }, col: CF.C.inkDim, w: 2 }); });
        s.lines.forEach(function (L) {
            out.push({ type: 'trend', a: { time: T(L.a.i), price: L.a.p }, b: { time: last, price: tlAt(L, n - 1) }, ext: 'right', col: L.up ? CF.C.up : CF.C.down });
        });
        if (s.ch) [s.ch.up, s.ch.dn].forEach(function (ln) {
            out.push({ type: 'trend', a: { time: T(s.ch.start), price: P.at(ln, s.ch.start) }, b: { time: last, price: P.at(ln, n - 1) }, ext: 'right', col: CF.C.accent });
        });
        if (s.fib) out.push(s.fib.log
            ? { type: 'fib', a: { time: T(s.fib.a.i), price: s.fib.a.p }, b: { time: T(s.fib.b.i), price: s.fib.b.p }, fib: { log: true } }
            : { type: 'fib', a: { time: T(s.fib.a.i), price: s.fib.a.p }, b: { time: T(s.fib.b.i), price: s.fib.b.p } });
        if (!out.length) { CF.toast('고정할 선이 없어요'); return; }
        CF.addDrawings(out); CF.setInd('auto', false); sync(false); CF.closeSheet && CF.closeSheet();
        CF.toast('선 ' + out.length + '개를 그림으로 고정했어요');
    };
    return b;
}

// ---- wiring ----------------------------------------------------------------------------------------------------------
var btn = document.getElementById('ana_btn');
function sync(animate) {
    var on = !!CF.ind.auto;
    if (btn) btn.classList.toggle('on', on);
    if (on) {
        compute();
        if (!st.off) { st.off = CF.layer('bottom', paintBottom); st.offT = CF.layer('top', paintTop); st.offAx = CF.axisLabels(axis); if (animate && !CF.reducedMotion()) st.anim = Date.now(); }
    } else if (st.off) {
        st.off(); st.offT(); st.offAx(); st.off = st.offT = st.offAx = null; st.show = null;
        st.anim = 0; if (st.animRaf) { cancelAnimationFrame(st.animRaf); st.animRaf = 0; }
    } else return;
    CF.redrawNow(); CF.scheduleLegend();
}
if (btn) btn.onclick = function () {
    var on = !CF.ind.auto;
    if (on && !CF.reducedMotion()) st.anim = Date.now();
    CF.setInd('auto', on); sync(on);
    if (on && st.r && !st.show.sup.length && !st.show.res.length && !st.show.lines.length && !st.show.ch && !st.show.fib && !st.show.obs.length && !st.show.big.length) CF.toast('이 근처에는 뚜렷한 선이 없어요');
};
CF.onData(function (kind) { if (kind === 'last') return; sync(false); });
// (L on / off changes only how the lines are drawn, not which lines: see compute)
CF.legendItems(function () {
    if (!CF.ind.auto && !CF.isHidden('auto')) return [];
    if (!CF.ind.auto && st.off) sync(false);                           // switched off from the legend or the indicator list
    if (CF.ind.auto && !st.off) sync(true);
    return [CF.builtinItem('auto', '<b>Auto S/R</b>' + (CF.ind.auto ? ' ' + legend() : ''))];
});
window.__auto = { compute: compute, bigFetch: bigFetch, closeOf: closeOf, bigChannel: bigChannel, bigCh: function () { return bch; }, analyze: analyze, bigFib: bigFib, nowFib: nowFib, tlAt: tlAt, st: st, big: big };
})();
