'use strict';
// snapshots every EV hours at hh:30; the app's own input at that moment; T1 = swept mass vs open-interest drop per 5m bar
// over the next EV hours; T2 = the 12 drawn bars vs same-distance decoys, first touch within 24 h
var fs = require('fs'), D = require('./liqdata.js'), M = require('./zz-model.js'), dir = process.argv[2], sym = process.argv[3], conf = JSON.parse(fs.readFileSync(process.argv[4])), EV = +process.argv[5] || 2;
function ols(X, y) { // X: array of columns; returns beta, t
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
function rowsOld(s, aligned) { var h0 = Math.floor((s - off) / 12), oi = [], kl = []; for (var k = h0 - 499; k <= h0; k++) { oi.push({ coin: aligned ? (k === h0 ? d.oi[s] : H1[k].b) : d.oi[off + k * 12] }); kl.push(k === h0 ? agg(off + k * 12, 12, s) : H1[k]); } return { oi: oi, kl: kl }; }
function profOld(cells) { var p = cells.map(function (c) { return c.price; }), cu = [new Float64Array(p.length + 1), new Float64Array(p.length + 1)]; cells.forEach(function (c, i) { cu[0][i + 1] = cu[0][i] + c.L; cu[1][i + 1] = cu[1][i] + c.S; });
    function at(x) { var a = 0, b = p.length; while (a < b) { var m = (a + b) >> 1; if (p[m] < x) a = m + 1; else b = m; } return a; }
    return { mass: function (sd, a, b) { return b > a ? cu[sd][at(b)] - cu[sd][at(a)] : 0; }, usd: true }; }
function profNew(r) { var cu = [r.L, r.S].map(function (A) { var c = new Float64Array(A.length + 1); for (var i = 0; i < A.length; i++) c[i + 1] = c[i] + A[i]; return c; });
    function F(c, x) { var y = (Math.log(x) - r.base) / r.st; if (y <= 0) return 0; if (y >= r.N) return c[r.N]; var k = Math.floor(y); return c[k] + (c[k + 1] - c[k]) * (y - k); }
    return { mass: function (sd, a, b) { return b > a ? F(cu[sd], b) - F(cu[sd], a) : 0; } }; }
var V = conf.map(function (c) { if (c.old) return c; c.P = M.params(c); return c; });
function profile(c, s, pl) {
    if (c.old) { var o = rowsOld(s, c.aligned); if (pl) { var o2 = rowsOld(s - 2016, c.aligned), k = o.oi[499].coin / o2.oi[499].coin; o.oi = o2.oi.map(function (x) { return { coin: x.coin * k }; }); } return profOld(M.oldModel(o.oi, o.kl, null)); }
    var r = rowsNew(s, c.res); if (pl) r = placebo(r, s, c.res); return profNew(M.newModel(r, c.P));
}
var rg = new Float64Array(n), dO = new Float64Array(n), i; for (i = 0; i < n; i++) { rg[i] = Math.log(d.h[i] / d.l[i]); dO[i] = i < n - 1 ? (d.oi[i + 1] - d.oi[i]) / d.oi[i] : 0; }
function extOf(w) { var o = new Float64Array(n), hq = [], lq = [], a = 0, b = 0; for (var i = 0; i < n; i++) { while (a < hq.length && hq[a] < i - w) a++; while (b < lq.length && lq[b] < i - w) b++; if (a < hq.length) o[i] = Math.max(0, Math.log(d.h[i] / d.h[hq[a]]), Math.log(d.l[lq[b]] / d.l[i])); while (hq.length > a && d.h[hq[hq.length - 1]] <= d.h[i]) hq.pop(); hq.push(i); while (lq.length > b && d.l[lq[lq.length - 1]] >= d.l[i]) lq.pop(); lq.push(i); } return o; }
var e1 = extOf(12), e2 = extOf(288), e3 = extOf(2016), MID = (Date.UTC(2025, 0, 1) - d.t0) / 300000;
if (MID < 60000) MID = Math.floor(n / 2);
var T1 = [0, 1].map(function () { return { y: [], c: [[], [], [], [], [], [], [], [], [], []], x: V.map(function () { return []; }), p: V.map(function () { return []; }) }; });
var T2 = V.map(function () { return [[], []]; });
var KEYS = ['drop15 bp', 'drop60 bp', 'vol x', 'through1h ATR', 'range x'];
var first = off + 12 * 520 + 2016 + 8640, cnt = 0;
for (var s = first + 6; s < n - 300; s += 12 * EV) {
    var hf = s < MID ? 0 : 1, px = d.c[s - 1], ev = 0, er = 0, j, k; for (i = s - 288; i < s; i++) { ev += d.v[i] / 288; er += rg[i] / 288; }
    var atrh = 0; for (i = 1; i <= 24; i++) { var hb = H1[Math.floor((s - off) / 12) - i]; atrh += (hb.h - hb.l) / 24; }
    var A = V.map(function (c) { return profile(c, s, false); }), B = V.map(function (c) { return profile(c, s, true); });
    var lo = px, hi = px, t = T1[hf];
    for (i = s; i < s + 12 * EV; i++) {
        var nl = Math.min(lo, d.l[i]), nh = Math.max(hi, d.h[i]);
        if (nl < lo || nh > hi) {
            var R = rg[i] / er, W = d.v[i] / ev; t.y.push(Math.max(-0.02, Math.min(0.02, -dO[i])) * 1e4);
            [1, R, R * R, W, W * W, e1[i] / er, e2[i] / er, e3[i] / er, Math.abs(Math.log(d.c[i] / d.o[i])) / er, -dO[i - 1] * 1e4].forEach(function (v, k) { t.c[k].push(v); });
            [A, B].forEach(function (Q, z) { Q.forEach(function (f, m) { var x = f.mass(0, nl, lo) + f.mass(1, hi, nh); (z ? t.p : t.x)[m].push(x / (d.oi[s] * (f.usd ? px : 1)) * 1e4); }); });
        }
        lo = nl; hi = nh;
    }
    if (cnt++ % Math.round(12 / EV)) continue;
    // T2: window +-W, 40 rows (a drawn bar takes 10 px of about 400); the 12 biggest, a third to each side first
    var win = Math.max(0.02, 5 * atrh / px), step = win / 20, dec = [];
    A.forEach(function (f, m) {
        var rows = []; for (k = 0; k < 20; k++) { rows.push({ s: 0, y: px * (1 - (k + 0.5) * step), v: f.mass(0, px * (1 - (k + 1) * step), px * (1 - k * step)), k: k }); rows.push({ s: 1, y: px * (1 + (k + 0.5) * step), v: f.mass(1, px * (1 + k * step), px * (1 + (k + 1) * step)), k: k }); }
        rows.sort(function (a, b) { return b.v - a.v; }); var pick = [], c = [0, 0];
        rows.forEach(function (r) { if (r.v > 0 && c[r.s] < 4) { c[r.s]++; r.on = true; pick.push(r); } }); rows.forEach(function (r) { if (r.v > 0 && !r.on && pick.length < 12) { r.on = true; pick.push(r); } });
        rows.forEach(function (r) { // every row in the window: a drawn bar (1) or a decoy (0), with its distance row
            for (var z = s; z < s + 288; z++) if (r.s ? d.h[z] >= r.y : d.l[z] <= r.y) break;
            if (z >= s + 288 || z + 12 >= n) return;
            var mx = 0; for (var u = z; u < z + 12; u++) mx = Math.max(mx, r.s ? d.h[u] - r.y : r.y - d.l[u]);
            T2[m][hf].push([r.k, r.on ? 1 : 0, s, Math.max(-0.05, Math.min(0.05, (d.oi[z] - d.oi[z + 3]) / d.oi[z])) * 1e4, Math.max(-0.08, Math.min(0.08, (d.oi[z] - d.oi[z + 12]) / d.oi[z])) * 1e4, Math.min(30, d.v[z] / ev), Math.min(10, mx / atrh), Math.min(30, rg[z] / er)]);
        });
    });
}
console.log('\n=====', sym, 'snapshots', cnt, 'T1 rows', T1[0].y.length, T1[1].y.length);
function f(x, w, p) { return (x >= 0 ? ' ' : '') + x.toFixed(p === undefined ? 1 : p) + ''; }
V.forEach(function (c, m) {
    var line = (c.name + '                                  ').slice(0, 26);
    [0, 1].forEach(function (h) {
        var t = T1[h]; if (!t.y.length) return; var a = ols(t.c.concat([t.x[m]]), t.y), b = ols(t.c.concat([t.p[m], t.x[m]]), t.y), p = ols(t.c.concat([t.p[m]]), t.y);
        line += (h ? ' | TEST ' : ' train ') + 't ' + f(a.t[10]) + ' coef ' + f(a.b[10], 0, 3) + ' placebo ' + f(p.t[10]) + ' over placebo ' + f(b.t[11]);
    });
    console.log(line);
});
console.log('T2: drawn bar minus same-distance decoy (t by day)');
V.forEach(function (c, m) {
    var line = (c.name + '                                  ').slice(0, 26);
    [0, 1].forEach(function (h) {
        var g = {}, rows = T2[m][h]; rows.forEach(function (r) { (g[r[0]] = g[r[0]] || [[], []])[r[1]].push(r); });
        line += h ? ' | TEST' : ' train'; var on = 0; rows.forEach(function (r) { on += r[1]; }); line += ' n' + on;
        KEYS.forEach(function (_, q) {
            var day = {}, N = 0, S = 0, base = 0; Object.keys(g).forEach(function (k) { var o = g[k][1], z = g[k][0]; if (o.length < 5 || z.length < 5) return; var mz = 0; z.forEach(function (r) { mz += r[3 + q] / z.length; }); o.forEach(function (r) { var e = r[3 + q] - mz; S += e; N++; base += mz; var u = Math.floor(r[2] / 288); day[u] = (day[u] || 0) + e; }); });
            var v = 0, me = S / N; Object.keys(day).forEach(function (u) { v += day[u] * day[u]; }); line += '  ' + KEYS[q].split(' ')[0] + f(me, 0, 2) + '/' + (base / N).toFixed(2) + '(t' + f(S / Math.sqrt(v)) + ')';
        });
    });
    console.log(line);
});
