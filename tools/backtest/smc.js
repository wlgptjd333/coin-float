// Backtest of auto Fibonacci, order blocks, BOS / CHoCH and liquidity sweeps (app/src/main/assets/patterns.js).
// Found every E candles from the 400 candles before that point only; each item is counted once.
//  - levels (fib retracements, order block edges): first touch within H candles, R away before R through, against a decoy of
//    the same level 0.7-3 ATR away (as autoan.js)
//  - events (BOS, CHoCH, sweeps): from the close of the event candle, 2 ATR in the event's direction before 1 ATR against,
//    against the same trade from a random candle in the same direction
// usage: node tools/backtest/smc.js candles.csv [H] [E]
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var ctx = { window: {}, Math: Math, JSON: JSON };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'patterns.js'), 'utf8'), ctx);
var PT = ctx.window.CF.patterns;
var cs = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').slice(1).map(function (l) {
    var x = l.split(',').map(Number); return { time: x[0], open: x[1], high: x[2], low: x[3], close: x[4], volume: x[5] };
});
var H = +process.argv[3] || 72, E = +process.argv[4] || 4, seed = 11;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function touch(t, y, sup, R) {
    for (var j = t + 1; j <= Math.min(cs.length - 1, t + H); j++) {
        var c = cs[j];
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
function trade(t, up, tgt, stp) {
    var e = cs[t].close;
    for (var j = t + 1; j <= Math.min(cs.length - 1, t + H * 2); j++) {
        var c = cs[j];
        if (up ? c.low <= e - stp : c.high >= e + stp) return 0;
        if (up ? c.high >= e + tgt : c.low <= e - tgt) return 1;
    }
    return null;
}
function run(lo, hi, title) {
    var S = {}, seen = {};
    function add(k, r) { if (r === null) return; S[k] = S[k] || [0, 0]; S[k][0] += r; S[k][1]++; }
    function both(name, y, sup, t, R) {
        var px = cs[t].close; add(name, touch(t, y, sup, R));
        var sh = (0.7 + rnd() * 2.3) * R * (rnd() < 0.5 ? -1 : 1); if (Math.abs(y + sh - px) < 0.5 * R) sh = -sh;
        add(name + ' ~decoy', touch(t, y + sh, sup, R));
    }
    function ev(name, t, up, A) {
        add(name, trade(t, up, 2 * A, A));
        add(name + ' ~rand', trade(400 + Math.floor(rnd() * (cs.length - 400 - H * 2)), up, 2 * A, A));
    }
    for (var t = Math.max(lo, 400); t < Math.min(hi, cs.length - H * 2); t += E) {
        var off = t - 400, w = cs.slice(off, t + 1), last = w.length - 1, from = last - 300;
        var A = PT.atrAt(w, last - 100, last, 14), z = PT.zigzag(w, from, last, A * 2.5), px = cs[t].close;
        var f = PT.fib(w, z, last, A);
        if (f && !seen['f' + (f.a.i + off)]) {
            seen['f' + (f.a.i + off)] = 1;
            f.levels.forEach(function (l) {
                if (f.up ? px - l.p < 0.5 * A : l.p - px < 0.5 * A) return;
                both('fib ' + l.r, l.p, f.up, t, A); both('fib all', l.p, f.up, t, A); both('fib all 2R', l.p, f.up, t, 2 * A);
            });
        }
        var s = PT.smc(w, z, from, last, A);
        s.obs.forEach(function (o) {
            var key = 'o' + (o.i + off); if (seen[key] || o.touched >= 0) return;
            var edge = o.up ? o.top : o.bot;
            if (o.up ? px - edge < 0.5 * A : edge - px < 0.5 * A) return;
            seen[key] = 1;
            both('ob', edge, o.up, t, A); both('ob 2R', edge, o.up, t, 2 * A);
        });
        s.events.forEach(function (e) { if (e.i > last - E) ev(e.kind + (e.up ? ' up' : ' down'), e.i + off, e.up, A); });
        s.sweeps.forEach(function (e) { if (e.i > last - E) ev('sweep' + (e.up ? ' up' : ' down'), e.i + off, e.up, A); });
    }
    console.log('== ' + title);
    Object.keys(S).sort().forEach(function (k) {
        var p = S[k][0] / S[k][1], se = Math.sqrt(p * (1 - p) / S[k][1]);
        console.log((k + '                         ').slice(0, 22), (p * 100).toFixed(1) + '%', '±' + (se * 100).toFixed(1), 'n=' + S[k][1]);
    });
}
var mid = Math.floor(cs.length / 2);
run(0, cs.length, 'all'); run(0, mid, 'first half'); run(mid, cs.length, 'second half');
