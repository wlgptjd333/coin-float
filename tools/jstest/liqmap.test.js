// Which bars of the estimated liquidation map are drawn (flow.js lmPick): node --test tools/jstest/*.test.js
'use strict';
var test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
var src = require('./load').read('flow.js');
var a = src.indexOf('function lmPick('), b = src.indexOf('\n}\n', a);
var lmPick = new Function(src.slice(a, b + 2) + ' return lmPick;')();
var yOf = function (p) { return 1000 - p; };
function side(from, vals, k) { return vals.map(function (v, i) { return { price: from + i * 20, L: k === 'L' ? v : 0, S: k === 'S' ? v : 0 }; }).sort(function (x, y) { return y.L + y.S - x.L - x.S; }); }

test('both sides get bars when one side is far bigger', function () {
    var up = side(500, [5, 4, 3, 2, 1, 1], 'S'), dn = side(0, [90, 80, 70, 60, 50, 95, 85, 75, 65, 55, 45, 35], 'L');
    var hot = Array.from(lmPick(up, dn, 12, 10, yOf));
    assert.strictEqual(hot.length, 12);
    assert.strictEqual(hot.filter(function (c) { return c.S; }).length, 4);
    assert.strictEqual(hot[0].L, 95, 'the biggest one first');
});
test('no more than asked, never closer than the gap, and one empty side leaves its places to the other', function () {
    var dn = side(0, [9, 8, 7, 6, 5, 4, 3, 2], 'L');
    assert.strictEqual(lmPick([], dn, 5, 10, yOf).size, 5);
    var ys = Array.from(lmPick([], dn, 8, 30, yOf)).map(function (c) { return yOf(c.price); });
    ys.forEach(function (y, i) { ys.forEach(function (z, j) { if (i !== j) assert.ok(Math.abs(y - z) >= 30); }); });
});

test('a price tick that crosses no level keeps the ranking: the map does not sort every level again on each tick', function () {
    var vm = require('vm');
    var c0 = src.indexOf('function paintLiqLevels('), c1 = src.indexOf('// The rows behind the model');
    var last = 106, cfgs = { liqmap: { barW: 20, side: 'left', mode: 'top', count: 12, labels: false, labelN: 4, opacity: 30, palette: 'cyan', lines: 'off' }, chart: { scale: 'lin' }, depth: {} };
    var g = { CF: { S: function (k) { return cfgs[k]; }, priceAt: function (y) { return 200 - y / 2; }, yOf: function (p) { return (200 - p) * 2; },
            hexA: function (c) { return c; }, ind: {}, legCol: null, legendHit: null, C: { inkHi: '#FFFFFF' } },
        lmap: { seq: 1 }, lastPrice: function () { return last; }, tag: function () {}, fmtAmt: String, LIQ_COL: '#38BDF8', Math: Math, Map: Map, Set: Set, isFinite: isFinite };
    vm.createContext(g);
    vm.runInContext(src.slice(a, b + 2) + '\n' + src.slice(src.indexOf('function lmBarCol('), src.indexOf('// The model is rebuilt')) + src.slice(c0, c1), g);
    var levels = []; for (var i = 0; i < 40; i++) levels.push({ price: 10 + i * 5, L: i < 19 ? 10 + i : 0, S: i >= 19 ? 50 - i : 0 });
    var ctx = { fillRect: function () {}, createLinearGradient: function () { return { addColorStop: function () {} }; }, measureText: function () { return { width: 10 }; },
        beginPath: function () {}, moveTo: function () {}, lineTo: function () {}, stroke: function () {}, setLineDash: function () {} };
    g.paintLiqLevels(ctx, 400, 400, levels);
    var first = g.lmap.hotCache;
    assert.strictEqual(Array.from(first.hotRank.values()).filter(function (r) { return r === 1; }).length, 4, 'close amounts: only the 4 biggest shine');
    last = 108.5; g.paintLiqLevels(ctx, 400, 400, levels);            // still between the levels at 105 and 110
    assert.strictEqual(g.lmap.hotCache, first, 'same ranking, nothing recomputed');
    last = 111; g.paintLiqLevels(ctx, 400, 400, levels);              // crossed the level at 110: it is under the price now
    assert.notStrictEqual(g.lmap.hotCache, first);
});

// flow.js lmSwept: the prices seen since the model was built, which clear the levels they ran through
function swept(iv) {
    var vm = require('vm'), cs = [], g = { CF: { candles: function () { return cs; }, symbol: function () { return 'BTCUSDT'; }, interval: function () { return g.iv; } },
        lmap: { sym: 'BTCUSDT', end: 5000, lo: Infinity, hi: -Infinity, bar: null }, iv: iv, Math: Math, Infinity: Infinity };
    vm.createContext(g);
    vm.runInContext(src.slice(src.indexOf('function lmSwept('), src.indexOf('function lmLeft(')), g);
    return { g: g, cs: cs, run: function () { return g.lmSwept(); } };
}
test('on 1d the forming candle\'s new low after the model counts, the low it had before does not', function () {
    var s = swept('1d');
    s.cs.push({ time: 0, open: 100, high: 110, low: 90, close: 100 });      // the day began before the model (end 5000)
    var r = s.run();
    assert.strictEqual(r.lo, 100, 'the day\'s low of 90 may predate the model: only the price now');
    s.cs[0].low = 85; s.cs[0].close = 99;                                   // a wick to 85 between two paints, back at 99
    r = s.run();
    assert.strictEqual(r.lo, 85, 'the new low came after the model');
    assert.strictEqual(r.hi, 100);
    s.g.iv = '4h'; s.cs[0] = { time: 0, open: 100, high: 104, low: 80, close: 99 };   // another interval, the same start time
    assert.strictEqual(s.run().lo, 85, 'a candle of another interval is no new low');
});
