// Auto analysis (analysis.js): swing levels, trend lines and open gaps on hand-made candles.
'use strict';
var test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');

function load() {
    var noop = function () {}, ctx = {
        window: {}, document: { getElementById: function () { return null; } }, Math: Math, JSON: JSON, Date: Date
    };
    ctx.window.CF = {
        defineSettings: noop, onData: noop, legendItems: noop, S: function () { return { nSR: '2', nTL: '1', nFVG: '1', nOB: '1' }; }
    };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'analysis.js'), 'utf8'), ctx);
    return ctx.window.__auto;
}
function bar(t, o, h, l, c) { return { time: t, open: o, high: h, low: l, close: c, volume: 1 }; }
// a zig-zag between 100 and 110 with a slowly rising floor: swing lows on a line, swing highs at one level
function zigzag() {
    var cs = [], t = 0, i, k;
    for (k = 0; k < 8; k++) {
        var lo = 100 + k * 0.5;
        for (i = 0; i < 10; i++) { var p = lo + (110 - lo) * (i / 9); cs.push(bar(t++, p - 0.2, p + 0.3, p - 0.3, p + 0.2)); }
        for (i = 0; i < 10; i++) { var q = 110 - (110 - lo - 0.5) * (i / 9); cs.push(bar(t++, q + 0.2, q + 0.3, q - 0.3, q - 0.2)); }
    }
    return cs;
}

test('levels: swing highs at the same price make one resistance level', function () {
    var cs = zigzag(), r = load().analyze(cs, cs.length - 1);
    var top = r.levels.filter(function (l) { return Math.abs(l.price - 110.3) < 0.5; });
    assert.strictEqual(top.length, 1);
    assert.ok(top[0].touches >= 3, 'touches ' + top[0].touches);
});

test('trend line: rising swing lows give an up line, no down line on flat highs', function () {
    var cs = zigzag(), r = load().analyze(cs, cs.length - 1);
    assert.ok(r.up, 'up line found');
    assert.ok(r.up.slope > 0 && r.up.touches >= 3);
    assert.strictEqual(r.down, null);
});

test('gaps: an open gap is kept, a gap traded back through is dropped', function () {
    var cs = zigzag(), n = cs.length, last = cs[n - 1].close, t = cs[n - 1].time + 1;
    // a jump: candle 1 high = last+1, candle 3 low = last+6 -> open gap (last+1, last+6)
    cs.push(bar(t++, last, last + 1, last - 0.5, last + 0.8));
    cs.push(bar(t++, last + 0.8, last + 7, last + 0.8, last + 6.8));
    cs.push(bar(t++, last + 6.8, last + 8, last + 6, last + 7.5));
    var r = load().analyze(cs, cs.length - 1);
    assert.ok(r.gaps.some(function (g) { return g.up && Math.abs(g.bot - (last + 1)) < 1e-9 && Math.abs(g.top - (last + 6)) < 1e-9; }));
    cs.push(bar(t++, last + 7.5, last + 7.6, last + 0.5, last + 0.6));      // all the way back down through it
    r = load().analyze(cs, cs.length - 1);
    assert.ok(!r.gaps.some(function (g) { return g.up && Math.abs(g.bot - (last + 1)) < 1e-9; }));
});

test('log mode: exponential rising lows match a log trendline but not a linear one', function () {
    var cs = [], t = 0, i, k;
    for (k = 0; k < 5; k++) {
        var lo = 100 * Math.pow(1.35, k), hi = lo * 1.5;
        for (i = 0; i < 10; i++) { var p = lo * Math.pow(hi / lo, i / 9); cs.push(bar(t++, p * 0.99, p * 1.005, p * 0.995, p * 1.002)); }
        var nextLo = 100 * Math.pow(1.35, k + 1);
        for (i = 0; i < 10; i++) { var q = hi * Math.pow(nextLo / hi, i / 9); cs.push(bar(t++, q * 1.01, q * 1.005, q * 0.995, q * 0.998)); }
    }
    var A = load(), last = cs.length - 1;
    var rLog = A.analyze(cs, last, true);
    var rLin = A.analyze(cs, last, false);
    assert.ok(rLog.up && rLog.up.log === true && rLog.up.touches >= 3, 'log up line found');
    assert.strictEqual(rLin.up, null, 'linear up line should fail across exponential lows');
});

test('log mode: bigFib computes geometric 0.5 level in log mode and arithmetic in normal mode', function () {
    var cs = [bar(0, 100, 101, 100, 100)], t = 1, i;
    for (i = 0; i < 15; i++) {
        var p = 100 + 300 * (i / 14);
        cs.push(bar(t++, p, p + 0.5, p - 0.5, p));
    }
    for (i = 0; i < 5; i++) cs.push(bar(t++, 350, 351, 349, 350));
    var A = load(), last = cs.length - 1;
    var fLin = A.bigFib(cs, last, 5, false);
    var fLog = A.bigFib(cs, last, 5, true);
    assert.ok(fLin && fLog);
    var mLin = fLin.levels.filter(function (l) { return l.r === 0.5; })[0].p;
    var mLog = fLog.levels.filter(function (l) { return l.r === 0.5; })[0].p;
    assert.ok(Math.abs(mLin - 250) < 2, 'linear 0.5 near 250, got ' + mLin);
    assert.ok(Math.abs(mLog - 200) < 2, 'log 0.5 near 200, got ' + mLog);
});
