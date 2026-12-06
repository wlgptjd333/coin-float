// Backtest of the bigger-timeframe lines in the auto analysis ("큰 흐름"): support / resistance, the trend line and the
// Fibonacci swing found on a higher timeframe, tested on the chart's own candles.
// The higher-timeframe candles are made from the chart's candles (only finished ones before the check point). On the first
// touch within H chart candles: R (chart ATR) away before R through, against a decoy of the same line 0.7-3 chart ATRs away.
// usage: node tools/backtest/htf.js candles.csv factor [H] [E]     e.g. 1h candles, factor 24 = daily lines
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var ctx = { window: {}, document: { getElementById: function () { return null; } }, Math: Math, JSON: JSON };
var noop = function () {};
ctx.window.CF = { defineSettings: noop, onData: noop, legendItems: noop };
vm.createContext(ctx);
['patterns.js', 'analysis.js'].forEach(function (f) { vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', f), 'utf8'), ctx); });
var PT = ctx.window.CF.patterns, analyze = ctx.window.__auto.analyze;
var cs = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').slice(1).map(function (l) {
    var x = l.split(',').map(Number); return { time: x[0], open: x[1], high: x[2], low: x[3], close: x[4], volume: x[5] };
});
var F = +process.argv[3] || 24, H = +process.argv[4] || 72, E = +process.argv[5] || 6, seed = 5;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
// higher-timeframe candles: every F chart candles, aligned to time
var big = [], map = [];                                                 // map[i] = index of the big candle chart candle i is in
(function () {
    var span = (cs[1].time - cs[0].time) * F, cur = null;
    cs.forEach(function (c, i) {
        var b = c.time - c.time % span;
        if (!cur || cur.time !== b) { cur = { time: b, open: c.open, high: c.high, low: c.low, close: c.close, last: i }; big.push(cur); }
        else { cur.high = Math.max(cur.high, c.high); cur.low = Math.min(cur.low, c.low); cur.close = c.close; cur.last = i; }
        map[i] = big.length - 1;
    });
})();
function touch(t, f, sup, R) {
    for (var j = t + 1; j <= Math.min(cs.length - 1, t + H); j++) {
        var y = f(j), c = cs[j];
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
function run(lo, hi, title) {
    var S = {}, seen = {};
    function add(k, r) { if (r === null) return; S[k] = S[k] || [0, 0]; S[k][0] += r; S[k][1]++; }
    function both(name, f, sup, t, R) {
        var px = cs[t].close; add(name, touch(t, f, sup, R)); add(name + ' 2R', touch(t, f, sup, 2 * R));
        var sh = (0.7 + rnd() * 2.3) * R * (rnd() < 0.5 ? -1 : 1); if (Math.abs(f(t) + sh - px) < 0.5 * R) sh = -sh;
        var g = function (j) { return f(j) + sh; };
        add(name + ' ~decoy', touch(t, g, sup, R)); add(name + ' 2R ~decoy', touch(t, g, sup, 2 * R));
    }
    for (var t = Math.max(lo, 400 * F); t < Math.min(hi, cs.length - H); t += E) {
        var bl = map[t] - 1;                                             // last finished big candle
        if (bl < 400) continue;
        var bw = big.slice(bl - 399, bl + 1), last = bw.length - 1, boff = bl - 399;
        var A = PT.atrAt(cs, t - 100, t, 14), px = cs[t].close;         // chart ATR
        var r = analyze(bw, last), BA = r.atr;
        var sup = r.levels.filter(function (l) { return px - l.price > A * 0.5 && px - l.price < BA * 10; }).sort(function (a, b) { return b.price - a.price; })[0];
        var res = r.levels.filter(function (l) { return l.price - px > A * 0.5 && l.price - px < BA * 10; }).sort(function (a, b) { return a.price - b.price; })[0];
        if (sup && !seen['s' + sup.price]) { seen['s' + sup.price] = 1; both('htf support', function () { return sup.price; }, true, t, A); }
        if (res && !seen['r' + res.price]) { seen['r' + res.price] = 1; both('htf resist', function () { return res.price; }, false, t, A); }
        [r.up, r.down].forEach(function (L) {
            if (!L) return;
            var key = 'l' + (L.a.i + boff) + L.up; if (seen[key]) return;
            // price at chart candle j: the line runs through big-candle positions; place chart candle j by its fraction
            var f = function (j) { var bi = map[j] - boff + ((j - big[map[j]].last + F - 1) / F) - 1 + 0.5; return L.a.p + L.slope * (bi - L.a.i); };
            var d = f(t) - px;
            if (L.up && d < -0.5 * A && d > -BA * 6) { seen[key] = 1; both('htf trend up', f, true, t, A); }
            if (!L.up && d > 0.5 * A && d < BA * 6) { seen[key] = 1; both('htf trend down', f, false, t, A); }
        });
        var z = PT.zigzag(bw, last - 300, last, BA * 2.5), fb = PT.fib(bw, z, last, BA);
        if (fb && !seen['f' + (fb.a.i + boff)]) {
            seen['f' + (fb.a.i + boff)] = 1;
            fb.levels.forEach(function (l) {
                if (fb.up ? px - l.p < 0.5 * A : l.p - px < 0.5 * A) return;
                both('htf fib', function () { return l.p; }, fb.up, t, A);
            });
        }
    }
    console.log('== ' + title);
    Object.keys(S).sort().forEach(function (k) {
        var p = S[k][0] / S[k][1], se = Math.sqrt(p * (1 - p) / S[k][1]);
        console.log((k + '                         ').slice(0, 24), (p * 100).toFixed(1) + '%', '±' + (se * 100).toFixed(1), 'n=' + S[k][1]);
    });
}
var mid = Math.floor(cs.length / 2);
run(0, cs.length, 'all'); run(0, mid, 'first half'); run(mid, cs.length, 'second half');
