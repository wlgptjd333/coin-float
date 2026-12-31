// Is the estimated liquidation map (flow.js modelLiq) worth drawing, and is it better than the one before 1.99.160?
// Binance deletes past liquidations, so there is no direct answer; two indirect ones, on the app's own input at a moment
// (500 hours, the newest 41 in 5-minute bars), every 2 hours, half past, for each coin:
//   A  the next 2 hours, every 5m candle that goes past the range since that moment: does the open interest fall more when
//      the map had more on the prices just reached? Regression with the candle's range, volume, body, how far it passed the
//      last hour's / day's / week's extreme and the last change of the open interest held equal. t of the map's own term.
//   B  every 12 hours, the 12 bars the chart would draw (40 rows over +-5 average hours' range, a third to each side first):
//      volume and range of the candle that first touches a bar within 24 h, against the undrawn rows at the same distance.
//      "- old" is the paired difference to the old model, day by day.
// "sham" is the same model fed with the position sizes of a week earlier on today's prices: what is left of the effect there
// comes from the price path alone, not from the open interest.
// usage: node tools/backtest/liqdata.js data 2023-01 2026-11 BTCUSDT ...   then   node tools/backtest/liqmap.js data BTCUSDT
'use strict';
var fs = require('fs'), path = require('path'), D = require('./liqdata.js'), dir = process.argv[2], sym = process.argv[3], EV = 2;
var flow = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'flow.js'), 'utf8');
var g = new Function(flow.slice(flow.indexOf('var LM = {'), flow.indexOf('var lmap = {')) + '; return { LM: LM, modelLiq: modelLiq };')();
var BASE = Object.assign({}, g.LM);
// the model up to 1.99.159: hourly, one entry price a candle, five leverages, 0.5 % maintenance margin
var TIERS = [[5, 0.12], [10, 0.28], [25, 0.28], [50, 0.22], [100, 0.10]], MMR = 0.005;
function oldModel(oiRows, kl, lsRows) {
    var n = Math.min(oiRows.length, kl.length); if (n < 3) return [];
    var ref = kl[n - 1].c, bucket = ref * 0.0015, lv = new Map(), share = 0.5;
    function key(p) { return Math.round(p / bucket); }
    function cell(k) { var c = lv.get(k); if (!c) { c = { price: k * bucket, L: 0, S: 0 }; lv.set(k, c); } return c; }
    for (var i = 1; i < n; i++) {
        var bar = kl[i], dBase = oiRows[i].coin - oiRows[i - 1].coin, prevBase = oiRows[i - 1].coin;
        if (lsRows && lsRows[i] != null) share = lsRows[i];
        lv.forEach(function (c) { if (c.L && c.price >= bar.l) c.L = 0; if (c.S && c.price <= bar.h) c.S = 0; });
        if (dBase > 0) {
            var px = (bar.h + bar.l + bar.c) / 3, addUsd = dBase * px;
            TIERS.forEach(function (t) { cell(key(px * (1 - 1 / t[0] + MMR))).L += addUsd * share * t[1]; cell(key(px * (1 + 1 / t[0] - MMR))).S += addUsd * (1 - share) * t[1]; });
        } else if (dBase < 0 && prevBase > 0) { var f = 1 - Math.min(1, -dBase / prevBase); lv.forEach(function (c) { c.L *= f; c.S *= f; }); }
    }
    var out = []; lv.forEach(function (c) { if (c.L > 0 || c.S > 0) out.push(c); });
    return out.sort(function (a, b) { return a.price - b.price; });
}
// least squares; X: columns; b: slopes, t: their t values
function ols(X, y) { 
    var k = X.length, n = y.length, A = [], b = [], i, j, r;
    for (i = 0; i < k; i++) { A.push(new Float64Array(k * 2)); A[i][k + i] = 1; b.push(0); for (j = 0; j <= i; j++) { var s = 0, p = X[i], q = X[j]; for (r = 0; r < n; r++) s += p[r] * q[r]; A[i][j] = s; } s = 0; for (r = 0; r < n; r++) s += X[i][r] * y[r]; b[i] = s; }
    for (i = 0; i < k; i++) for (j = i + 1; j < k; j++) A[i][j] = A[j][i];
    for (i = 0; i < k; i++) { var pv = i; for (r = i + 1; r < k; r++) if (Math.abs(A[r][i]) > Math.abs(A[pv][i])) pv = r; var T = A[i]; A[i] = A[pv]; A[pv] = T; var d = A[i][i] || 1e-12; for (j = 0; j < 2 * k; j++) A[i][j] /= d; for (r = 0; r < k; r++) if (r !== i) { var f = A[r][i]; if (f) for (j = 0; j < 2 * k; j++) A[r][j] -= f * A[i][j]; } }
    var beta = b.map(function (_, u) { var s = 0; for (var v = 0; v < k; v++) s += A[u][k + v] * b[v]; return s; });
    var sse = 0, my = 0, sst = 0; for (r = 0; r < n; r++) my += y[r] / n;
    for (r = 0; r < n; r++) { var e = y[r]; for (i = 0; i < k; i++) e -= beta[i] * X[i][r]; sse += e * e; sst += (y[r] - my) * (y[r] - my); }
    return { b: beta, t: beta.map(function (x, u) { return x / Math.sqrt(A[u][k + u] * sse / (n - k)); }), r2: 1 - sse / sst };
}
var d = D.read(dir, sym), n = d.n, off = (12 - (d.t0 / 300000) % 12) % 12, seed = 11;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function agg(i, len, end) { // bars [i, i+len) but nothing after `end` (exclusive)
    var h = -1, l = Infinity, v = 0, e = Math.min(i + len, end); for (var k = i; k < e; k++) { if (d.h[k] > h) h = d.h[k]; if (d.l[k] < l) l = d.l[k]; v += d.v[k]; }
    return { h: h, l: l, c: d.c[e - 1], v: v, a: d.oi[i], b: d.oi[e] };        // e <= snapshot index, whose sample is known
}
var H1 = []; for (var q = off; q + 12 < n; q += 12) H1.push(agg(q, 12, n));       // full hours; index (i-off)/12
function rowsNew(s, res) { // s = snapshot index (its OI sample known, bars before s known)
    var out = [], h0 = Math.floor((s - off) / 12), fine = res ? Math.floor(500 * res / 12) - 1 : 0, k;
    for (k = h0 - 500; k < h0 - fine; k++) out.push(H1[k]);
    if (res) for (k = off + (h0 - fine) * 12; k < s; k += res) out.push(agg(k, res, s)); else out.push(agg(off + h0 * 12, 12, s));
    return out;
}
function placebo(rows, s, res) { // sizes of a week earlier on today's prices
    var p = rowsNew(s - 2016, res), r = rows.length, m = p.length; return rows.map(function (x, i) { var y = p[m - r + i] || p[0], k = x.a / y.a; return { h: x.h, l: x.l, c: x.c, v: y.v * k, a: x.a, b: y.b * k }; });
}
function rowsOld(s) { var h0 = Math.floor((s - off) / 12), oi = [], kl = []; for (var k = h0 - 499; k <= h0; k++) { oi.push({ coin: d.oi[off + k * 12] }); kl.push(k === h0 ? agg(off + k * 12, 12, s) : H1[k]); } return { oi: oi, kl: kl }; }
function prof(cells) { // both models answer price cells in dollars; the mass between two prices, a cell at its middle
    var p = cells.map(function (c) { return c.price; }), cu = [new Float64Array(p.length + 1), new Float64Array(p.length + 1)];
    cells.forEach(function (c, i) { cu[0][i + 1] = cu[0][i] + c.L; cu[1][i + 1] = cu[1][i] + c.S; });
    function at(x) { var a = 0, b = p.length; while (a < b) { var m = (a + b) >> 1; if (p[m] < x) a = m + 1; else b = m; } return a; }
    return function (sd, a, b) { return b > a ? cu[sd][at(b)] - cu[sd][at(a)] : 0; };
}
var V = [{ name: 'old' }, { name: 'new' }, { name: 'old, sham', sham: true }, { name: 'new, sham', sham: true }].concat(process.argv[4] === 'all' ? [
    { name: 'churn 0', set: { churn: 0 } }, { name: 'churn .02', set: { churn: 0.02 } }, { name: 'churn .1', set: { churn: 0.1 } },
    { name: 'hours only', res: 0 }, { name: 'hours only, churn 0', res: 0, set: { churn: 0 } }, { name: '15m, churn 0', res: 3, set: { churn: 0 } },
    { name: 'mid 3 %', set: { mid: 0.03 } }, { name: 'mid 5 %', set: { mid: 0.05 } }, { name: 'spread .9', set: { spread: 0.9 } }, { name: 'spread 1.6', set: { spread: 1.6 } }
    , { name: 'peaks first', peaks: true }, { name: 'peaks, churn 0', peaks: true, set: { churn: 0 } }, { name: 'churn 0, sham', sham: true, set: { churn: 0 } }
] : []);
V.forEach(function (c) { c.old = c.name.slice(0, 3) === 'old'; if (c.res == null) c.res = 1; });
function profile(c, s) {
    if (c.old) {
        var o = rowsOld(s); if (c.sham) { var o2 = rowsOld(s - 2016), k = o.oi[499].coin / o2.oi[499].coin; o.oi = o2.oi.map(function (x) { return { coin: x.coin * k }; }); }
        return prof(oldModel(o.oi, o.kl, null));
    }
    var r = rowsNew(s, c.res); if (c.sham) r = placebo(r, s, c.res);
    Object.assign(g.LM, BASE, c.set || {}); return prof(g.modelLiq(r));
}
var rg = new Float64Array(n), dO = new Float64Array(n), i; for (i = 0; i < n; i++) { rg[i] = Math.log(d.h[i] / d.l[i]); dO[i] = i < n - 1 ? (d.oi[i + 1] - d.oi[i]) / d.oi[i] : 0; }
function extOf(w) { var o = new Float64Array(n), hq = [], lq = [], a = 0, b = 0; for (var i = 0; i < n; i++) { while (a < hq.length && hq[a] < i - w) a++; while (b < lq.length && lq[b] < i - w) b++; if (a < hq.length) o[i] = Math.max(0, Math.log(d.h[i] / d.h[hq[a]]), Math.log(d.l[lq[b]] / d.l[i])); while (hq.length > a && d.h[hq[hq.length - 1]] <= d.h[i]) hq.pop(); hq.push(i); while (lq.length > b && d.l[lq[lq.length - 1]] >= d.l[i]) lq.pop(); lq.push(i); } return o; }
var e1 = extOf(12), e2 = extOf(288), e3 = extOf(2016), MID = (Date.UTC(2025, 0, 1) - d.t0) / 300000;
if (MID < 60000) MID = Math.floor(n / 2);
var T1 = [0, 1].map(function () { return { y: [], c: [[], [], [], [], [], [], [], [], [], []], x: V.map(function () { return []; }) }; });
var T2 = V.map(function () { return [[], []]; });
var first = off + 12 * 520 + 2016 + 8640, cnt = 0;
for (var s = first + 6; s < n - 300; s += 12 * EV) {
    var hf = s < MID ? 0 : 1, px = d.c[s - 1], ev = 0, er = 0, j, k; for (i = s - 288; i < s; i++) { ev += d.v[i] / 288; er += rg[i] / 288; }
    var atrh = 0; for (i = 1; i <= 24; i++) { var hb = H1[Math.floor((s - off) / 12) - i]; atrh += (hb.h - hb.l) / 24; }
    var A = V.map(function (c) { return profile(c, s); });
    var lo = px, hi = px, t = T1[hf];
    for (i = s; i < s + 12 * EV; i++) {
        var nl = Math.min(lo, d.l[i]), nh = Math.max(hi, d.h[i]);
        if (nl < lo || nh > hi) {
            var R = rg[i] / er, W = d.v[i] / ev; t.y.push(Math.max(-0.02, Math.min(0.02, -dO[i])) * 1e4);
            [1, R, R * R, W, W * W, e1[i] / er, e2[i] / er, e3[i] / er, Math.abs(Math.log(d.c[i] / d.o[i])) / er, -dO[i - 1] * 1e4].forEach(function (v, k) { t.c[k].push(v); });
            A.forEach(function (f, m) { t.x[m].push((f(0, nl, lo) + f(1, hi, nh)) / (d.oi[s] * px) * 1e4); });
        }
        lo = nl; hi = nh;
    }
    if (cnt++ % Math.round(12 / EV)) continue;
    // T2: window +-W, 40 rows (a drawn bar takes 10 px of about 400); the 12 biggest, a third to each side first
    var win = Math.max(0.02, 5 * atrh / px), step = win / 20;
    A.forEach(function (f, m) {
        var rows = []; for (k = 0; k < 20; k++) { rows.push({ s: 0, y: px * (1 - (k + 0.5) * step), v: f(0, px * (1 - (k + 1) * step), px * (1 - k * step)), k: k }); rows.push({ s: 1, y: px * (1 + (k + 0.5) * step), v: f(1, px * (1 + k * step), px * (1 + (k + 1) * step)), k: k }); }
        if (V[m].peaks) rows.forEach(function (r) { r.pk = rows.every(function (o) { return o.s !== r.s || Math.abs(o.k - r.k) !== 1 || o.v < r.v; }) ? 1 : 0; });
        rows.sort(function (a, b) { return (b.pk || 0) - (a.pk || 0) || b.v - a.v; }); var pick = [], c = [0, 0];
        rows.forEach(function (r) { if (r.v > 0 && c[r.s] < 4) { c[r.s]++; r.on = true; pick.push(r); } }); rows.forEach(function (r) { if (r.v > 0 && !r.on && pick.length < 12) { r.on = true; pick.push(r); } });
        rows.forEach(function (r) { // every row in the window: a drawn bar (1) or a decoy (0), with its distance row
            for (var z = s; z < s + 288; z++) if (r.s ? d.h[z] >= r.y : d.l[z] <= r.y) break;
            if (z >= s + 288 || z + 12 >= n) return;
            T2[m][hf].push([r.k, r.on ? 1 : 0, s, Math.min(30, d.v[z] / ev), Math.min(30, rg[z] / er), Math.max(-0.05, Math.min(0.05, (d.oi[z] - d.oi[z + 3]) / d.oi[z])) * 1e4]);
        });
    });
}
console.log('\n===== ' + sym + ' from ' + new Date(d.t0).toISOString().slice(0, 10) + ', ' + cnt + ' moments; first half / second half (from ' + new Date(d.t0 + MID * 300000).toISOString().slice(0, 10) + ')');
function pad(x, w) { x = String(x); while (x.length < w) x = ' ' + x; return x; }
// per day: the drawn bars' excess over the undrawn rows of the same distance row, as a share of the latter
function excess(rows, q) {
    var by = {}, day = {}, N = 0, base = 0, sum = 0; rows.forEach(function (r) { (by[r[0]] = by[r[0]] || [[], []])[r[1]].push(r); });
    Object.keys(by).forEach(function (k) { var z = by[k][0], o = by[k][1], mz = 0; if (z.length < 5 || o.length < 5) return; z.forEach(function (r) { mz += r[q] / z.length; }); o.forEach(function (r) { var u = Math.floor(r[2] / 288), e = r[q] - mz; N++; base += mz; sum += e; day[u] = (day[u] || 0) + e; }); });
    return { day: day, N: N, base: base / N, eff: sum / N };
}
function tOf(day) { var s = 0, v = 0; Object.keys(day).forEach(function (u) { s += day[u]; v += day[u] * day[u]; }); return s / Math.sqrt(v); }
function minus(a, b) { var o = {}; Object.keys(a.day).forEach(function (u) { o[u] = a.day[u] / a.N; }); Object.keys(b.day).forEach(function (u) { o[u] = (o[u] || 0) - b.day[u] / b.N; }); return tOf(o); }
console.log('                      A: t (slope)                    B: volume +% (t)      - old t      range +% (t)       open interest fall, bp (t)');
V.forEach(function (c, m) {
    var line = (c.name + '                      ').slice(0, 20), A = '', B = '', P = '', R = '', O = '';
    [0, 1].forEach(function (h) {
        var t = T1[h], a = ols(t.c.concat([t.x[m]]), t.y), x = excess(T2[m][h], 3), y = excess(T2[m][h], 4), z = excess(T2[m][h], 5), old = excess(T2[0][h], 3);
        A += pad(a.t[10].toFixed(1), 7) + ' (' + pad(a.b[10].toFixed(3), 6) + ')'; B += pad((100 * x.eff / x.base).toFixed(1), 7) + ' (' + pad(tOf(x.day).toFixed(1), 4) + ')'; P += pad(m ? minus(x, old).toFixed(1) : '', 6);
        R += pad((100 * y.eff / y.base).toFixed(1), 6) + ' (' + pad(tOf(y.day).toFixed(1), 4) + ')'; O += pad(z.eff.toFixed(1), 6) + ' (' + pad(tOf(z.day).toFixed(1), 4) + ')';
    });
    console.log(line + A + ' |' + B + ' |' + P + ' |' + R + ' |' + O);
});
