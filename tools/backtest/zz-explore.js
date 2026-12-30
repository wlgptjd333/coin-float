'use strict';
var D = require('./liqdata.js'), dir = process.argv[2], syms = process.argv.slice(3);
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
function corr(a, b, lag) { var n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0; for (var i = 10; i < a.length - 10; i++) { var x = a[i], y = b[i + lag]; if (!isFinite(x) || !isFinite(y)) continue; n++; sa += x; sb += y; aa += x * x; bb += y * y; ab += x * y; } return (ab / n - sa / n * sb / n) / Math.sqrt((aa / n - sa * sa / n / n) * (bb / n - sb * sb / n / n)); }
var DIST = [0.004, 0.006, 0.008, 0.01, 0.013, 0.016, 0.02, 0.025, 0.032, 0.04, 0.05, 0.065, 0.08, 0.1, 0.13, 0.17, 0.22, 0.3];
// swept mass per bar for one liquidation distance: a price grid per side, everything shrinks by the closing share
function swept(d, add, close, dist, from) {
    var n = d.n, ST = 0.0005, base = Math.log(d.c[0]) - 3, N = Math.ceil(6 / ST), L = new Float64Array(N), S = new Float64Array(N), G = 1, out = new Float64Array(n);
    var top = 0, bot = N, sh = Math.log(1 - dist), su = Math.log(1 + dist);          // highest long bin / lowest short bin holding anything
    for (var i = 0; i < n; i++) {
        var lo = Math.floor((Math.log(d.l[i]) - base) / ST), hi = Math.floor((Math.log(d.h[i]) - base) / ST), x = 0, k;
        for (k = Math.min(N - 1, top); k >= lo && k >= 0; k--) if (L[k]) { x += L[k]; L[k] = 0; } top = Math.min(top, lo - 1);
        for (k = Math.max(0, bot); k <= hi && k < N; k++) if (S[k]) { x += S[k]; S[k] = 0; } bot = Math.max(bot, hi + 1);
        out[i] = x * G; G *= 1 - close[i];
        if (add[i] > 0) {
            var p = Math.log((d.h[i] + d.l[i] + d.c[i]) / 3) - base, a = Math.floor((p + sh) / ST), b = Math.floor((p + su) / ST);
            if (a < lo) { L[a] += add[i] / G; if (a > top) top = a; } if (b > hi) { S[b] += add[i] / G; if (b < bot) bot = b; }
        }
        if (G < 1e-100) { for (k = 0; k < N; k++) { L[k] *= G; S[k] *= G; } G = 1; }
    }
    return out;
}
syms.forEach(function (sym) {
    var d = D.read(dir, sym), n = d.n, i, dO = new Float64Array(n), ab = new Float64Array(n);
    for (i = 0; i < n - 1; i++) { dO[i] = (d.oi[i + 1] - d.oi[i]) / d.oi[i]; ab[i] = Math.abs(dO[i]); }
    console.log('\n=====', sym, new Date(d.t0).toISOString().slice(0, 10), n, 'holes', d.holes);
    var lv = Float64Array.from(d.v, function (x) { return Math.log(1 + x); }), la = Float64Array.from(ab, function (x) { return Math.min(x, 0.01); });
    console.log('align |oi[i+1]-oi[i]| with volume of bar i+lag:', [-3, -2, -1, 0, 1, 2].map(function (g) { return g + ':' + corr(la, lv, g).toFixed(3); }).join('  '));
    // the same on hours
    var hn = Math.floor(n / 12), ha = new Float64Array(hn), hv = new Float64Array(hn), off = (12 - (d.t0 / 300000) % 12) % 12;
    for (i = 0; i < hn - 1; i++) { ha[i] = Math.min(0.03, Math.abs(d.oi[off + (i + 1) * 12] / d.oi[off + i * 12] - 1) || 0); var s = 0; for (var q = 0; q < 12; q++) s += d.v[off + i * 12 + q] || 0; hv[i] = Math.log(1 + s); }
    console.log('  hours:', [-2, -1, 0, 1, 2].map(function (g) { return g + ':' + corr(ha, hv, g).toFixed(3); }).join('  '));
    var t = 0; for (i = 0; i < n; i++) t += d.v[i] / d.oi[i]; console.log('volume / OI a day', (t / n * 288).toFixed(2), 'mean |dOI| a day', (function () { var s = 0; for (var i = 0; i < n; i++) s += ab[i]; return (s / n * 288).toFixed(3); })());
    [0, 0.02, 0.05, 0.1, 0.2].forEach(function (kap) {
        var add = new Float64Array(n), cl = new Float64Array(n), add2 = new Float64Array(n);
        for (i = 0; i < n; i++) { var c = kap * d.v[i]; add[i] = Math.max(0, dO[i]) * d.oi[i] + c; cl[i] = Math.min(0.9, Math.max(0, -dO[i]) + c / d.oi[i]); }
        for (i = 0; i < n; i++) add2[i] = i >= 2016 ? add[i - 2016] * d.oi[i] / d.oi[i - 2016] : 0;         // placebo: the sizes of a week earlier at today's prices
        // controls
        var W = 8640, use = [], ya = [], C = [[], [], [], [], [], [], [], [], [], []], vr = 0, rr = 0;
        var mx = new Float64Array(n), mn = new Float64Array(n);
        var rg = new Float64Array(n), ext = {};
        for (i = 0; i < n; i++) rg[i] = Math.log(d.h[i] / d.l[i]);
        function extOf(w) { var o = new Float64Array(n), hq = [], lq = []; for (var i = 0; i < n; i++) { while (hq.length && hq[0] < i - w) hq.shift(); while (lq.length && lq[0] < i - w) lq.shift(); if (hq.length) o[i] = Math.max(0, Math.log(d.h[i] / d.h[hq[0]]), Math.log(d.l[lq[0]] / d.l[i])); while (hq.length && d.h[hq[hq.length - 1]] <= d.h[i]) hq.pop(); hq.push(i); while (lq.length && d.l[lq[lq.length - 1]] >= d.l[i]) lq.pop(); lq.push(i); } return o; }
        var e1 = extOf(12), e2 = extOf(288), e3 = extOf(2016);
        var X = DIST.map(function (q) { return swept(d, add, cl, q); }), P = DIST.map(function (q) { return swept(d, add2, cl, q); });
        [[0, 0.5, 'half1'], [0.5, 1, 'half2']].forEach(function (hf) {
            var a = Math.max(W, Math.floor(n * hf[0])), z = Math.min(n - 2, Math.floor(n * hf[1])), idx = [], y = [], col = [[], [], [], [], [], [], [], [], [], []];
            var ev = 0, er = 0; for (i = a - 288; i < a; i++) { ev += d.v[i] / 288; er += rg[i] / 288; }
            for (i = a; i < z; i++) {
                if (e1[i] > 0) { var R = rg[i] / er, V = d.v[i] / ev; idx.push(i); y.push(Math.max(-0.02, Math.min(0.02, -dO[i])) * 1e4); [1, R, R * R, V, V * V, e1[i] / er, e2[i] / er, e3[i] / er, Math.abs(Math.log(d.c[i] / d.o[i])) / er, -dO[i - 1] * 1e4].forEach(function (v, k) { col[k].push(v); }); }
                ev += (d.v[i] - ev) / 288; er += (rg[i] - er) / 288;
            }
            function pick(A) { return idx.map(function (i) { return A[i] / d.oi[i] * 1e4; }); }
            var base = ols(col, y), line = 'k' + kap + ' ' + hf[2] + ' n' + idx.length + ' r2 ctrl ' + base.r2.toFixed(4);
            var res = DIST.map(function (q, j) { var x = pick(X[j]), p = pick(P[j]), f = ols(col.concat([p, x]), y); return (q * 100).toFixed(1) + ':' + f.t[f.t.length - 1].toFixed(1) + '/' + f.t[f.t.length - 2].toFixed(1) + '(' + f.b[f.b.length - 1].toFixed(2) + ')'; });
            console.log(line + '\n   dist%:t real/placebo(coef) ' + res.join(' '));
        });
    });
});
