// Backtest of the auto analysis lines (app/src/main/assets/analysis.js) against decoy lines.
// For each check point (every E candles) the lines are found from the 400 candles before it only. Then, on the first touch
// of the line within H candles, does price move 1 ATR away from the line (a reaction) before closing 1 ATR through it?
// Each real line gets a decoy of the same shape moved 0.7-3 ATR up or down; if the lines mean nothing both rates match.
// usage: node tools/backtest/autoan.js candles.csv H E       (csv: time,open,high,low,close,volume with a header line)
// 2026-12-05, Bitstamp BTC/USD 2025-01-07 ~ 2026-12-05 (github.com/ff137/bitstamp-btcusd-minute-data, resampled):
//   real 58-63 % vs decoy 45-53 % on 15m, 1h and 4h for levels and gaps, in both halves of the period;
//   trend lines +3 to +10 points only (1h second half: 61 % vs 58 %).
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var ctx = { window: {}, document: { getElementById: function () { return null; } }, Math: Math, JSON: JSON };
var noop = function () {};
ctx.window.CF = { defineSettings: noop, onData: noop, legendItems: noop };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'analysis.js'), 'utf8'), ctx);
var analyze = ctx.window.__auto.analyze;

var cs = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').slice(1).map(function (l) {
    var x = l.split(',').map(Number); return { time: x[0], open: x[1], high: x[2], low: x[3], close: x[4], volume: x[5] };
});
var H = +process.argv[3] || 72, E = +process.argv[4] || 6, seed = 7;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
// 1 = moved R away first, 0 = closed R through first, null = not touched (or no outcome) within H
function test(t, f, sup, R) {
    for (var j = t + 1; j <= Math.min(cs.length - 1, t + H); j++) {
        var y = f(j), c = cs[j];
        if (!(sup ? c.low <= y + 0.1 * R : c.high >= y - 0.1 * R)) continue;
        for (var m = j; m <= Math.min(cs.length - 1, j + H); m++) {
            var d = cs[m], brk = sup ? d.close < y - R : d.close > y + R;
            var win = m === j ? (sup ? d.close >= y + R : d.close <= y - R) : (sup ? d.high >= y + R : d.low <= y - R);
            if (brk) return 0; if (win) return 1;
        }
        return null;
    }
    return null;
}
function run(lo, hi, title) {
    var S = {};
    function add(k, r) { if (r === null) return; S[k] = S[k] || [0, 0]; S[k][0] += r; S[k][1]++; }
    for (var t = Math.max(lo, 400); t < Math.min(hi, cs.length - H); t += E) {
        var off = t - 400, w = cs.slice(off, t + 1), a = analyze(w, w.length - 1), px = cs[t].close, R = a.atr;
        var both = function (name, f, sup) {
            var d0 = f(t) - px; add(name, test(t, f, sup, R));
            var sh = (0.7 + rnd() * 2.3) * R * (rnd() < 0.5 ? -1 : 1); if (Math.abs(d0 + sh) < 0.5 * R) sh = -sh;
            add(name + ' decoy', test(t, function (j) { return f(j) + sh; }, sup, R));
        };
        var sup = a.levels.filter(function (l) { return px - l.price > R * 0.5; }).sort(function (x, y) { return y.price - x.price; })[0];
        var res = a.levels.filter(function (l) { return l.price - px > R * 0.5; }).sort(function (x, y) { return x.price - y.price; })[0];
        if (sup) both('level support', function () { return sup.price; }, true);
        if (res) both('level resist', function () { return res.price; }, false);
        [a.up, a.down].forEach(function (L) {
            if (!L) return;
            var f = function (j) { return L.a.p + L.slope * (j - off - L.a.i); }, d = f(t) - px;
            if (L.up && d < -0.5 * R && d > -6 * R) both('trend line up', f, true);
            if (!L.up && d > 0.5 * R && d < 6 * R) both('trend line down', f, false);
        });
        var gb = (a.gaps || []).filter(function (g) { return g.top < px - 0.5 * R; }).sort(function (x, y) { return y.top - x.top; })[0];
        var ga = (a.gaps || []).filter(function (g) { return g.bot > px + 0.5 * R; }).sort(function (x, y) { return x.bot - y.bot; })[0];
        if (gb) both('fvg below', function () { return gb.top; }, true);
        if (ga) both('fvg above', function () { return ga.bot; }, false);
    }
    console.log('== ' + title);
    Object.keys(S).sort().forEach(function (k) {
        var p = S[k][0] / S[k][1], se = Math.sqrt(p * (1 - p) / S[k][1]);
        console.log((k + '                    ').slice(0, 22), (p * 100).toFixed(1) + '%', '±' + (se * 100).toFixed(1), 'n=' + S[k][1]);
    });
}
var mid = Math.floor(cs.length / 2);
run(0, cs.length, 'all'); run(0, mid, 'first half'); run(mid, cs.length, 'second half');
