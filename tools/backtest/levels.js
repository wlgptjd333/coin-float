// One fair test for every kind of level the chart draws (2026-12-08), so they can be ranked against each other.
// Each level is compared with decoys at the SAME distance from the price, on the same side, kept away from every real level
// of any kind (as fair.js). A level is counted once, at its first sighting, from closed candles only.
//   race R : after the first touch within H candles, does price move R ATR away from the level before closing R ATR through?
//   rej    : does the first candle that touches it close back on the near side?
// Kinds: auto support / resistance (analysis.js levels), FVG (near edge and middle), order block (near edge, patterns.js smc),
// Fibonacci (analysis.js bigFib, nearest ratio each side), channel / triangle / wedge sides (patterns.js channel, sloped),
// one-timeframe-up support / resistance (큰 흐름), 주요 레벨 (previous day / week high and low, today's / this week's open),
// 매물대 POC and value-area edges (last 150 and 500 candles, 48 rows, as chart.js vpCompute).
// usage: node tools/backtest/levels.js candles.csv upper.csv day.csv week.csv [H=72] [E=12] [fromYear]
// Result (results-2026-12-08-levels.txt, BTC 2018-2026, 15m / 1h / 4h): order blocks +2..+3 points; POC holds on the touch
// (+4) but bounces less (-3..-6); S/R, FVG, Fibonacci, channels, one-TF-up S/R within +-1; previous day / week high-low and
// the day open -3..-5 (broken or swept more often than decoys).
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var A_ = path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets');
var ctx = { window: {}, document: { getElementById: function () { return null; } }, Math: Math, JSON: JSON }, noop = function () {};
ctx.window.CF = { defineSettings: noop, onData: noop, legendItems: noop };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(A_, 'patterns.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(A_, 'analysis.js'), 'utf8'), ctx);
var PT = ctx.window.CF.patterns, AU = ctx.window.__auto;
function load(f) {
    return fs.readFileSync(f, 'utf8').trim().split('\n').slice(1).map(function (l) {
        var x = l.split(',').map(Number); return { time: x[0], open: x[1], high: x[2], low: x[3], close: x[4], volume: x[5] };
    });
}
var cs = load(process.argv[2]), up = load(process.argv[3]), day = load(process.argv[4]), wk = load(process.argv[5]);
var H = +process.argv[6] || 72, E = +process.argv[7] || 12, Y0 = +process.argv[8] || 0, seed = 7;
var TFMS = cs[1].time - cs[0].time, UPMS = up[1].time - up[0].time;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }

// ---- detection: copies of analysis.js (pivots, levels, gaps) so trend lines (slow, not tested here) are skipped -------------
function atr(c, n) { var s = 0, i, tr; for (i = 0; i < c.length; i++) { tr = i ? Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close)) : c[i].high - c[i].low; s = i < n ? (s * i + tr) / (i + 1) : (s * (n - 1) + tr) / n; } return s; }
function pivots(c, k, from, to) {
    var out = [], i, j, hi, lo;
    for (i = Math.max(from, k); i <= to - k; i++) {
        hi = lo = true;
        for (j = 1; j <= k && (hi || lo); j++) { if (c[i - j].high >= c[i].high || c[i + j].high > c[i].high) hi = false; if (c[i - j].low <= c[i].low || c[i + j].low < c[i].low) lo = false; }
        if (hi) out.push({ i: i, p: c[i].high }); if (lo) out.push({ i: i, p: c[i].low });
    }
    return out;
}
function levels(pv, tol, min) {
    var ps = pv.slice().sort(function (a, b) { return a.p - b.p; }), cl = [], cur = null;
    ps.forEach(function (p) { if (cur && p.p - cur.lo <= tol * 2) { cur.pts.push(p); cur.hi = p.p; } else { cur = { lo: p.p, hi: p.p, pts: [p] }; cl.push(cur); } });
    return cl.filter(function (c) { return c.pts.length >= min; }).map(function (c) { var s = 0; c.pts.forEach(function (p) { s += p.p; }); return { price: s / c.pts.length, lo: c.lo, hi: c.hi }; });
}
function gaps(c, from, last, minSize) {
    var out = [], i, j;
    for (i = Math.max(from, 2); i <= last; i++) {
        var g = null;
        if (c[i].low > c[i - 2].high && c[i].low - c[i - 2].high >= minSize) g = { i: i - 1, top: c[i].low, bot: c[i - 2].high, up: true };
        else if (c[i].high < c[i - 2].low && c[i - 2].low - c[i].high >= minSize) g = { i: i - 1, top: c[i - 2].low, bot: c[i].high, up: false };
        if (!g) continue;
        for (j = i + 1; j <= last && g; j++) {
            if (g.up) { if (c[j].low <= g.bot) g = null; else if (c[j].low < g.top) g.top = c[j].low; }
            else { if (c[j].high >= g.top) g = null; else if (c[j].high > g.bot) g.bot = c[j].high; }
        }
        if (g && g.top - g.bot >= minSize * 0.5) out.push(g);
    }
    return out;
}
function vp(c, a, z, rows) {
    var lo = Infinity, hi = -Infinity, i, j;
    for (i = a; i <= z; i++) { if (c[i].low < lo) lo = c[i].low; if (c[i].high > hi) hi = c[i].high; }
    var step = (hi - lo) / rows, v = new Float64Array(rows);
    for (i = a; i <= z; i++) {
        var k = c[i], sp = k.high - k.low, b0 = Math.min(rows - 1, Math.floor((k.low - lo) / step)), b1 = Math.min(rows - 1, Math.floor((k.high - lo) / step));
        if (!(sp > 0) || b0 === b1) { v[b0] += k.volume; continue; }
        for (j = b0; j <= b1; j++) { var t = Math.min(k.high, lo + (j + 1) * step), b = Math.max(k.low, lo + j * step); v[j] += k.volume * Math.max(0, t - b) / sp; }
    }
    var tot = 0, poc = 0, max = 0; for (j = 0; j < rows; j++) { tot += v[j]; if (v[j] > max) { max = v[j]; poc = j; } }
    var vl = poc, vh = poc, acc = v[poc];
    while (acc < tot * 0.7 && (vl > 0 || vh < rows - 1)) { var u = vh < rows - 1 ? v[vh + 1] : -1, d = vl > 0 ? v[vl - 1] : -1; if (u >= d) { vh++; acc += u; } else { vl--; acc += d; } }
    return { poc: lo + (poc + 0.5) * step, vah: lo + (vh + 1) * step, val: lo + vl * step };
}
// last index of `arr` whose bar has closed by time `ms` (bar i closes at arr[i].time + span)
function closedIdx(arr, span, ms) { var lo = 0, hi = arr.length - 1, r = -1; while (lo <= hi) { var m = (lo + hi) >> 1; if (arr[m].time + span <= ms) { r = m; lo = m + 1; } else hi = m - 1; } return r; }
function idxAt(arr, ms) { var lo = 0, hi = arr.length - 1, r = -1; while (lo <= hi) { var m = (lo + hi) >> 1; if (arr[m].time <= ms) { r = m; lo = m + 1; } else hi = m - 1; } return r; }

// ---- outcome ------------------------------------------------------------------------------------------------------------
function touch(t, f, sup, R, mode) {
    if (mode === 'hit') { for (var jj = t + 1; jj <= Math.min(cs.length - 1, t + H); jj++) { var cc = cs[jj], yv = f(jj); if (sup ? cc.low <= yv : cc.high >= yv) return 1; } return t + H < cs.length ? 0 : null; }
    for (var j = t + 1; j <= Math.min(cs.length - 1, t + H); j++) {
        var y = f(j), c = cs[j];
        if (mode === 'rej') { if (!(sup ? c.low <= y : c.high >= y)) continue; return (sup ? c.close > y : c.close < y) ? 1 : 0; }
        if (!(sup ? c.low <= y + 0.1 * R : c.high >= y - 0.1 * R)) continue;
        for (var m = j; m <= Math.min(cs.length - 1, j + H); m++) {
            var d = cs[m], yy = f(m), brk = sup ? d.close < yy - R : d.close > yy + R;
            var win = m === j ? (sup ? d.close >= yy + R : d.close <= yy - R) : (sup ? d.high >= yy + R : d.low <= yy - R);
            if (brk) return 0; if (win) return 1;
        }
        return null;
    }
    return null;
}
var S = {}, MID = 0, VAR = process.env.VAR === '1', MODES = ['r1', 'r2', 'rej', 'hit'];
function add(k, r, half) { if (r === null) return; [k, k + (half ? ' @2' : ' @1')].forEach(function (q) { S[q] = S[q] || [0, 0]; S[q][0] += r; S[q][1]++; }); }
var REAL = [];
// f(j) = level price at candle j (flat levels: constant)
function both(name, f, t, A) {
    // a level counts only when a decoy could be placed for it (same distance band, same side, clear of every real level),
    // so crowded spots are not kept for the real side alone
    var px = cs[t].close, y0 = f(t), sup = y0 < px, d = Math.abs(y0 - px), half = t >= MID, D = [];
    for (var k = 0; k < 2; k++) {
        for (var q = 0; q < 40; q++) {
            var c = Math.max(0.5 * A, d * (0.6 + rnd() * 0.8)), yy = px + (sup ? -c : c);
            if (REAL.every(function (r) { return Math.abs(r - yy) > 0.4 * A; })) { D.push((sup ? -1 : 1) * (c - d)); break; }
        }
    }
    if (!D.length) return;
    MODES.forEach(function (m) { add(name + ' |' + m, touch(t, f, sup, m === 'r2' ? 2 * A : A, m === 'rej' || m === 'hit' ? m : 'race'), half); });
    D.forEach(function (sh) {
        var g = function (j) { return f(j) + sh; };
        MODES.forEach(function (m) { add(name + ' |' + m + ' ~', touch(t, g, sup, m === 'r2' ? 2 * A : A, m === 'rej' || m === 'hit' ? m : 'race'), half); });
    });
}
var seen = {};
function once(key) { if (seen[key]) return false; seen[key] = 1; return true; }
function flat(y) { return function () { return y; }; }

var W = 600, t0 = W + 10;
if (Y0) while (t0 < cs.length && new Date(cs[t0].time).getUTCFullYear() < Y0) t0++;
MID = Math.floor((t0 + cs.length - H) / 2);
for (var t = t0; t < cs.length - H; t += E) {
    var off = t - W, w = cs.slice(off, t + 1), last = w.length - 1, A = atr(w.slice(last - 100), 14), px = cs[t].close, reach = A * 15;
    var ms = cs[t].time + TFMS, C = [];                 // candidates: [name, key, f]
    function lvl(name, key, y) { if (Math.abs(y - px) >= 0.5 * A && Math.abs(y - px) <= reach) C.push([name, key, flat(y), y]); }
    function nearest(name, keyf, list) {            // list of {y, key}; nearest one each side
        var s = list.filter(function (o) { return o.y < px; }).sort(function (a, b) { return b.y - a.y; })[0];
        var r = list.filter(function (o) { return o.y > px; }).sort(function (a, b) { return a.y - b.y; })[0];
        [s, r].forEach(function (o) { if (o) lvl(name, keyf(o), o.y); });
    }
    // auto S/R: last 500 candles, as analysis.js
    var L = levels(pivots(w, 4, last - 500, last), A * 0.5, 3);
    nearest('sr', function (o) { return Math.round(o.y / (A * 0.5)); }, L.filter(function (l) { return l.hi < px || l.lo > px; }).map(function (l) { return { y: l.price }; }));
    // FVG: open gaps of the last 150 candles, nearest each side; near edge and middle
    var G = gaps(w, last - 150, last, A * 0.3);
    var gs = G.filter(function (g) { return g.top <= px; }).sort(function (a, b) { return b.top - a.top; })[0], gr = G.filter(function (g) { return g.bot >= px; }).sort(function (a, b) { return a.bot - b.bot; })[0];
    if (gs) { lvl('fvg edge', 'g' + (gs.i + off), gs.top); lvl('fvg mid', 'g' + (gs.i + off), (gs.top + gs.bot) / 2); }
    if (gr) { lvl('fvg edge', 'g' + (gr.i + off), gr.bot); lvl('fvg mid', 'g' + (gr.i + off), (gr.top + gr.bot) / 2); }
    // order blocks: untouched, from the last 500 candles, as analysis.js pick()
    var zz = PT.zigzag(w, last - 500, last, A * 2.5), sm = PT.smc(w, zz, last - 500, last, A);
    var ob = sm.obs.filter(function (o) { return o.touched < 0; });
    var os = ob.filter(function (o) { return o.up && o.top < px; }).sort(function (a, b) { return b.top - a.top; })[0], or = ob.filter(function (o) { return !o.up && o.bot > px; }).sort(function (a, b) { return a.bot - b.bot; })[0];
    if (os) { lvl('ob edge', 'o' + (os.i + off), os.top); lvl('ob mid', 'o' + (os.i + off), (os.top + os.bot) / 2); }
    if (or) { lvl('ob edge', 'o' + (or.i + off), or.bot); lvl('ob mid', 'o' + (or.i + off), (or.top + or.bot) / 2); }
    // Fibonacci: the app's big swing, nearest ratio each side
    var F = AU.bigFib(w, last, A, false);
    if (F) nearest('fib', function (o) { return 'f' + (F.a.i + off) + ':' + o.r; }, F.levels.map(function (l) { return { y: l.p, r: l.r }; }));
    // channel / triangle / wedge sides (sloped)
    var ch = PT.channel(w, zz, last, A, true);
    if (ch && ch.kind !== 'broad') {
        [ch.up, ch.dn].forEach(function (Ln, s) {
            var f = function (j) { return PT.at(Ln, j - off); }, y = f(t);
            if (Math.abs(y - px) >= 0.5 * A && Math.abs(y - px) <= reach) C.push(['channel', 'c' + (ch.start + off) + ':' + s, f, y]);
        });
    }
    // one timeframe up S/R (큰 흐름): last 500 closed bars of the upper timeframe, nearest within 6 of its ATRs
    var ui = closedIdx(up, UPMS, ms);
    if (ui > 520) {
        var uw = up.slice(ui - 500, ui + 1), uA = atr(uw.slice(-101), 14), UL = levels(pivots(uw, 4, 0, uw.length - 1), uA * 0.5, 3);
        nearest('htf sr', function (o) { return 'u' + Math.round(o.y / (uA * 0.25)); }, UL.filter(function (l) { return (l.hi < px || l.lo > px) && Math.abs(l.price - px) < uA * 6; }).map(function (l) { return { y: l.price }; }));
    }
    // 주요 레벨
    var di = idxAt(day, ms - 1), wi = idxAt(wk, ms - 1);
    if (di > 0) { var pd = day[di - 1]; lvl('prev day hi/lo', 'dh' + pd.time, pd.high); lvl('prev day hi/lo', 'dl' + pd.time, pd.low); lvl('day open', 'do' + day[di].time, day[di].open); }
    if (wi > 0) { var pw = wk[wi - 1]; lvl('prev week hi/lo', 'wh' + pw.time, pw.high); lvl('prev week hi/lo', 'wl' + pw.time, pw.low); lvl('week open', 'wo' + wk[wi].time, wk[wi].open); }
    // 매물대
    [150, 500].forEach(function (n) {
        var v = vp(w, last - n + 1, last, 48);
        lvl('poc ' + n, 'p' + n + ':' + Math.round(v.poc / (A * 0.5)), v.poc);
        lvl('va edge ' + n, 'v' + n + ':' + Math.round(v.vah / (A * 0.5)), v.vah); lvl('va edge ' + n, 'v' + n + ':' + Math.round(v.val / (A * 0.5)), v.val);
    });
    if (VAR) {
        // FVG as traders use it (ICT): any size, big displacement gaps (>= 1 ATR), the 50 % line (consequent encroachment),
        // gaps of the timeframe above, and the nearest unfilled gap of the whole 500 candles
        var GA = gaps(w, last - 500, last, 0);
        var pickG = function (list, nm, big) {
            list = list.filter(function (g) { return !big || g.top - g.bot >= A; });
            var a = list.filter(function (g) { return g.top <= px; }).sort(function (x, y) { return y.top - x.top; })[0], b = list.filter(function (g) { return g.bot >= px; }).sort(function (x, y) { return x.bot - y.bot; })[0];
            if (a) { lvl(nm + ' edge', nm + (a.i + off), a.top); lvl(nm + ' ce', nm + (a.i + off), (a.top + a.bot) / 2); lvl(nm + ' far', nm + (a.i + off), a.bot); }
            if (b) { lvl(nm + ' edge', nm + (b.i + off), b.bot); lvl(nm + ' ce', nm + (b.i + off), (b.top + b.bot) / 2); lvl(nm + ' far', nm + (b.i + off), b.top); }
        };
        pickG(GA, 'fvgV any', false); pickG(GA, 'fvgV big', true);
        if (ui > 160) { var uw2 = up.slice(ui - 150, ui + 1), UG = gaps(uw2, 2, uw2.length - 1, 0); pickG(UG.map(function (g) { return { i: g.i + ui - 150 - off, top: g.top, bot: g.bot }; }), 'fvgV htf', false); }
        // Fibonacci: every ratio, golden pocket (0.618-0.65, middle 0.634) and OTE 0.705, on three ways to pick the swing
        var swings = { big: AU.bigFib(w, last, A, false) };
        [3, 5].forEach(function (dev) {
            var z2 = PT.zigzag(w, last - 300, last, A * dev), P2 = z2.pts;
            if (z2.live && P2.length) { var a = P2[P2.length - 1], b = z2.live; if (Math.abs(b.p - a.p) >= 3 * A) swings['zz' + dev] = { a: a, b: b, up: b.p > a.p }; }
        });
        Object.keys(swings).forEach(function (k) {
            var F2 = swings[k]; if (!F2) return; var size = Math.abs(F2.b.p - F2.a.p), upw = F2.b.p > F2.a.p;
            [0.382, 0.5, 0.618, 0.634, 0.705, 0.786].forEach(function (r) {
                var y = F2.b.p + (upw ? -1 : 1) * r * size;
                if ((upw && y < px) || (!upw && y > px)) lvl('fibV ' + k + ' ' + r, 'F' + k + (F2.a.i + off) + ':' + (F2.b.i + off) + ':' + r, y);
            });
        });
        // confluence: golden pocket of the big swing inside an unmitigated order block or an FVG
        var Fb = swings.big;
        if (Fb) {
            var sz = Math.abs(Fb.b.p - Fb.a.p), uq = Fb.b.p > Fb.a.p, g1 = Fb.b.p + (uq ? -1 : 1) * 0.618 * sz, g2 = Fb.b.p + (uq ? -1 : 1) * 0.65 * sz, glo = Math.min(g1, g2) - 0.2 * A, ghi = Math.max(g1, g2) + 0.2 * A;
            var inOb = ob.some(function (o) { return o.bot <= ghi && o.top >= glo; }), inG = GA.some(function (g) { return g.bot <= ghi && g.top >= glo; });
            var gm = (g1 + g2) / 2, key = 'C' + (Fb.a.i + off) + ':' + (Fb.b.i + off);
            if ((uq && gm < px) || (!uq && gm > px)) { lvl('fibV gp', key, gm); if (inOb) lvl('fibV gp+ob', key, gm); if (inG) lvl('fibV gp+fvg', key, gm); if (!inOb && !inG) lvl('fibV gp alone', key, gm); }
        }
    }
    REAL = C.map(function (c) { return c[3]; }).concat(L.map(function (l) { return l.price; }));
    C.forEach(function (c) { if (once(c[0] + '|' + c[1])) both(c[0], c[2], t, A); });
}
var names = Object.keys(S).filter(function (k) { return k.slice(-2) !== ' ~' && k.indexOf(' @') < 0; }).sort();
console.log(process.argv[2], 'H', H, 'E', E, 'from', new Date(cs[t0].time).toISOString().slice(0, 10));
console.log('kind |test           real   n      decoy  edge   z     half1  half2  dn');
names.forEach(function (k) {
    var a = S[k], d = S[k + ' ~'] || [0, 1], p1 = a[0] / a[1], p2 = d[0] / d[1], z = (p1 - p2) / Math.sqrt(p1 * (1 - p1) / a[1] + p2 * (1 - p2) / d[1] + 1e-12);
    var hf = [1, 2].map(function (h) { var x = S[k + ' @' + h], y = S[k + ' ~ @' + h] || S[k + ' ~' + ' @' + h]; return x && y ? (100 * (x[0] / x[1] - y[0] / y[1])).toFixed(1) : '-'; });
    console.log((k + '                         ').slice(0, 22), (100 * p1).toFixed(1).padStart(5), String(a[1]).padStart(6), (100 * p2).toFixed(1).padStart(6), (100 * (p1 - p2)).toFixed(1).padStart(6), z.toFixed(1).padStart(5), hf[0].padStart(6), hf[1].padStart(6), String(d[1]).padStart(6));
});
