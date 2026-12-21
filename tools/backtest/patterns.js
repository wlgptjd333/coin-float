// Backtest of the chart patterns in app/src/main/assets/patterns.js.
// Patterns are found every E candles from the 400 candles before that point only, and each pattern is counted once.
//  - lines (channel, triangle, wedge sides; the harmonic D zone): on the first touch within H candles, does price move R
//    away from the line before closing R through it? Each line gets a decoy of the same shape 0.7-3 ATR away, as in
//    autoan.js; if the lines mean nothing both rates match.
//  - double top / bottom, head and shoulders: from the close that breaks the neckline, is the measured target (pattern
//    height) reached before the stop (the last peak)? Baseline: the same target and stop distances, same direction, from a
//    random candle.
// usage: node tools/backtest/patterns.js candles.csv [H] [E] [zigzag ATRs]
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var ctx = { window: {}, Math: Math, JSON: JSON };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'patterns.js'), 'utf8'), ctx);
var PT = ctx.window.CF.patterns;

var cs = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').slice(1).map(function (l) {
    var x = l.split(',').map(Number); return { time: x[0], open: x[1], high: x[2], low: x[3], close: x[4], volume: x[5] };
});
var H = +process.argv[3] || 72, E = +process.argv[4] || 4;
if (process.argv[5]) PT.setZZ(+process.argv[5]);
var seed = 7;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function touch(t, f, sup, R) {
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
// from the close of candle t: target (signed distance) before stop?
function trade(t, tgt, stp, horizon) {
    var e = cs[t].close, up = tgt > 0;
    for (var j = t + 1; j <= Math.min(cs.length - 1, t + horizon); j++) {
        var c = cs[j];
        if (up ? c.low <= e + stp : c.high >= e + stp) return 0;
        if (up ? c.high >= e + tgt : c.low <= e + tgt) return 1;
    }
    return null;
}
function run(lo, hi, title) {
    var S = {}, seen = {};
    function add(k, r) { if (r === null || r === undefined) return; S[k] = S[k] || [0, 0]; S[k][0] += r; S[k][1]++; }
    function both(name, f, sup, t, R) {
        var px = cs[t].close, d0 = f(t) - px;
        add(name, touch(t, f, sup, R));
        var sh = (0.7 + rnd() * 2.3) * R * (rnd() < 0.5 ? -1 : 1); if (Math.abs(d0 + sh) < 0.5 * R) sh = -sh;
        add(name + ' ~decoy', touch(t, function (j) { return f(j) + sh; }, sup, R));
    }
    for (var t = Math.max(lo, 400); t < Math.min(hi, cs.length - H); t += E) {
        var off = t - 400, w = cs.slice(off, t + 1), r = PT.find(w, w.length - 1, 300), A = r.atr, px = cs[t].close;
        var ch = r.channel;
        if (ch) {
            var key = 'c' + (ch.pts[ch.pts.length - 4].i + off) + ch.kind;
            if (!seen[key]) {
                seen[key] = 1;
                var g = ch.kind === 'chup' || ch.kind === 'chdn' || ch.kind === 'range' ? 'channel' : ch.kind;
                var fu = function (j) { return PT.at(ch.up, j - off); }, fd = function (j) { return PT.at(ch.dn, j - off); };
                if (fu(t) - px > 0.5 * A) both(g + ' top', fu, false, t, A);
                if (px - fd(t) > 0.5 * A) both(g + ' bottom', fd, true, t, A);
                if (ch.touches >= 5) { if (fu(t) - px > 0.5 * A) both(g + ' 5+ top', fu, false, t, A); if (px - fd(t) > 0.5 * A) both(g + ' 5+ bottom', fd, true, t, A); }
                if (g === 'channel') { if (fu(t) - px > 0.5 * A) both('ch.' + ch.kind + ' top', fu, false, t, A); if (px - fd(t) > 0.5 * A) both('ch.' + ch.kind + ' bottom', fd, true, t, A); }
            }
        }
        (r.harmonic || []).forEach(function (h) {                          // removed from the app in 1.98.7
            var key = 'h' + (h.X.i + off) + h.k;
            if (seen[key]) return; seen[key] = 1;
            var edge = h.bull ? h.hi : h.lo;
            if (h.bull ? px - edge < 0.5 * A : edge - px < 0.5 * A) return;     // already in (or past) the zone
            both('harm ' + h.k, function () { return edge; }, h.bull, t, A);
            both('harm all', function () { return edge; }, h.bull, t, A);
            both('harm all 2R', function () { return edge; }, h.bull, t, 2 * A);
            both('harm ' + h.k + ' 2R', function () { return edge; }, h.bull, t, 2 * A);
        });
        r.classic.forEach(function (p) {
            var bi = p.brk; if (bi < 0) return;
            var key = 'p' + (p.from + off) + p.k;
            if (seen[key]) return;
            if (bi + off < t - E + 1) { seen[key] = 1; return; }                // the break happened before this window: missed
            seen[key] = 1;
            var tb = bi + off, e = cs[tb].close, tgt = p.top ? -p.h : p.h, stp = (p.top ? Math.max(p.stop, e + A) : Math.min(p.stop, e - A)) - e;
            if (p.top ? tgt > -A : tgt < A) return;
            add(p.k, trade(tb, tgt, stp, H * 3));
            add(p.k + ' ~rand', trade(400 + Math.floor(rnd() * (cs.length - 400 - H * 3)), tgt, stp, H * 3));
        });
    }
    console.log('== ' + title);
    Object.keys(S).sort().forEach(function (k) {
        var p = S[k][0] / S[k][1], se = Math.sqrt(p * (1 - p) / S[k][1]);
        console.log((k + '                         ').slice(0, 26), (p * 100).toFixed(1) + '%', '±' + (se * 100).toFixed(1), 'n=' + S[k][1]);
    });
}
var mid = Math.floor(cs.length / 2);
run(0, cs.length, 'all'); run(0, mid, 'first half'); run(mid, cs.length, 'second half');
