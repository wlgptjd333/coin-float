'use strict';
// old: a copy of flow.js modelLiq up to v1.99.159 (rows joined as loadLiqMap did)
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
// new: bars [{h,l,c,v,a,b}] with the open interest at the bar's open (a) and close (b), oldest first; one pass from the
// newest bar back, carrying the lowest low / highest high after each bar and the share of positions still open.
// P: { k: churn share of volume, d: [distance...], w: [weight...], g: [closing-speed multiple...], st: ln price step, wide: 1 }
function newModel(bars, P) {
    var n = bars.length, ref = bars[n - 1].c, st = P.st, HALF = Math.ceil(0.5 / st), N = 2 * HALF + 2, base = Math.log(ref) - HALF * st, J = P.d.length;
    var out = [new Float64Array(N + 2), new Float64Array(N + 2)], run = [new Float64Array(N + 2), new Float64Array(N + 2)];
    var lo = Infinity, hi = -Infinity, keep = new Float64Array(J).fill(1), g = P.g, i, j, k;
    function edge(s, x, d) { if (x < 0) x = 0; if (x >= N) return; var q = Math.floor(x); out[s][q] += d * (1 - x + q); run[s][q + 1] += d; }
    function put(s, x0, x1, cut, m) {                     // mass m spread over ln price x0..x1 (in steps), only the part price has not reached
        if (x1 - x0 < 1) { var mid = (x0 + x1) / 2; x0 = mid - 0.5; x1 = mid + 0.5; }
        var r = m / (x1 - x0);
        if (s === 0) { if (cut < x1) x1 = cut; } else if (cut > x0) x0 = cut;
        if (x1 > x0) { edge(s, x0, r); edge(s, x1, -r); }
    }
    for (i = n - 1; i >= 0; i--) {
        var b = bars[i], churn = P.k * b.v, add = Math.max(0, b.b - b.a) + churn, close = Math.min(0.95, (Math.max(0, b.a - b.b) + churn) / b.a);
        var cl = Math.min(lo, b.c), ch = Math.max(hi, b.c), xl = (Math.log(b.l) - base) / st, xh = (Math.log(b.h) - base) / st, cutL = (Math.log(cl) - base) / st, cutH = (Math.log(ch) - base) / st;
        for (j = 0; j < J; j++) {
            var m = add * P.w[j] * keep[j]; if (m > 0) { put(0, xl + P.L0[j] / st, xh + P.L1[j] / st, cutL, m); put(1, xl + P.S0[j] / st, xh + P.S1[j] / st, cutH, m); }
            keep[j] *= g[j] === 1 ? 1 - close : Math.pow(1 - close, g[j]);
        }
        if (b.l < lo) lo = b.l; if (b.h > hi) hi = b.h;
    }
    for (var s = 0; s < 2; s++) { var acc = 0; for (k = 0; k < N; k++) { acc += run[s][k]; out[s][k] += acc; if (out[s][k] < 1e-9) out[s][k] = 0; } }
    return { base: base, st: st, N: N, L: out[0], S: out[1] };
}
function params(o) { // distances with widths: half-way (log) to the neighbours when wide
    var d = o.d, J = d.length, r = { k: o.k, d: d, w: o.w, g: o.g || d.map(function () { return 1; }), st: o.st || 0.001, L0: [], L1: [], S0: [], S1: [] };
    for (var j = 0; j < J; j++) {
        var a = d[j], b = d[j]; if (o.wide) { a = j ? Math.sqrt(d[j] * d[j - 1]) : d[j] * Math.sqrt(d[0] / d[1]); b = j < J - 1 ? Math.sqrt(d[j] * d[j + 1]) : d[j] * Math.sqrt(d[J - 1] / d[J - 2]); }
        r.L0.push(Math.log(1 - b)); r.L1.push(Math.log(1 - a)); r.S0.push(Math.log(1 + a)); r.S1.push(Math.log(1 + b));
    }
    return r;
}
module.exports = { oldModel: oldModel, newModel: newModel, params: params };
