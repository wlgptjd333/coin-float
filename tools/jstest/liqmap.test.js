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
    var c0 = src.indexOf('function lmPeaks('), c1 = src.indexOf('// The rows behind the model');
    var last = 106.2, cfgs = { liqmap: { barW: 20, side: 'left', mode: 'top', count: 12, labels: false, labelN: 4, opacity: 30, palette: 'cyan', lines: 'off' }, chart: { scale: 'lin' }, depth: {} };
    var g = { CF: { S: function (k) { return cfgs[k]; }, priceAt: function (y) { return 200 - y / 2; }, yOf: function (p) { return (200 - p) * 2; },
            hexA: function (c) { return c; }, ind: {}, legCol: null, legendHit: null, C: { inkHi: '#FFFFFF' } },
        lmap: { seq: 1 }, lastPrice: function () { return last; }, tag: function () {}, fmtAmt: String, LIQ_COL: '#38BDF8', Math: Math, Map: Map, Set: Set, isFinite: isFinite };
    vm.createContext(g);
    vm.runInContext(src.slice(a, b + 2) + '\n' + src.slice(src.indexOf('function lmBarCol('), src.indexOf('// The model is rebuilt')) + src.slice(c0, c1), g);
    var levels = []; for (var i = 0; i < 120; i++) { var v = 50 + (i % 12 === 6 ? 40 : 0); levels.push({ price: 10 + i * 1.5, L: i < 65 ? v : 0, S: i >= 65 ? v : 0 }); }   // a pile every 12 levels
    var ctx = { fillRect: function () {}, createLinearGradient: function () { return { addColorStop: function () {} }; }, measureText: function () { return { width: 10 }; },
        beginPath: function () {}, moveTo: function () {}, lineTo: function () {}, closePath: function () {}, fill: function () {}, stroke: function () {}, setLineDash: function () {} };
    g.paintLiqLevels(ctx, 400, 400, levels);
    var first = g.lmap.hotCache;
    assert.strictEqual(Array.from(first.hotRank.values()).filter(function (r) { return r === 1; }).length, 4, 'close amounts: only the 4 biggest shine');
    last = 107.2; g.paintLiqLevels(ctx, 400, 400, levels);            // still between the levels at 106 and 107.5
    assert.strictEqual(g.lmap.hotCache, first, 'same ranking, nothing recomputed');
    last = 108; g.paintLiqLevels(ctx, 400, 400, levels);              // crossed the level at 107.5: it is under the price now
    assert.notStrictEqual(g.lmap.hotCache, first);
});

test('one bar for a pile, however many steps it is wide: a slope that falls away from the price is no row of bars', function () {
    var c0 = src.indexOf('function lmPeaks('), peaks = new Function(src.slice(c0, src.indexOf('\n}\n', c0) + 2) + ' return lmPeaks;')();
    var ls = [], i; for (i = 0; i < 60; i++) ls.push({ price: 100 + i, L: 0, S: 100 - i });                        // a slope only
    var at = function (l, px, y) { return peaks(l, px, y || function (p) { return 1000 - 10 * p; }).map(function (c) { return c.price; }); };
    assert.deepStrictEqual(at(ls, 99), [100], 'its top, once');
    ls[30].S = 200; assert.deepStrictEqual(at(ls, 99), [100, 130], 'and a pile further out');
    ls[33].S = 150; assert.deepStrictEqual(at(ls, 99), [100, 130], 'not a second one 3 steps on');
    assert.deepStrictEqual(at(ls, 99, function (p) { return 1000 - 0.4 * p; }), [130], 'zoomed out, close piles are one');
    for (i = 0; i < 60; i++) ls[i].S = 7; assert.deepStrictEqual(at(ls, 99).length, 1, 'a flat stretch: one at most');
    ls.forEach(function (c) { if (c.price < 120) { c.L = c.price; c.S = 0; } }); assert.deepStrictEqual(at(ls, 120), [119, 120], 'each side by itself');
});

test('beside other bars on its edge the whole shape is a dotted outline, alone a soft fill', function () {
    var c0 = src.indexOf('function lmShape('), log, n = function () {}, ctx = { beginPath: n, moveTo: n, lineTo: n, closePath: n, fill: function () { log.push('fill'); }, stroke: function () { log.push('stroke'); }, setLineDash: function (d) { log.push(d.length); } };
    var shape = new Function('CF', 'lmBarCol', src.slice(c0, src.indexOf('\n}\n', c0) + 2) + ' return lmShape;')({ C: {}, hexA: function (c) { return c; } }, function () { return '#fff'; });
    var pts = [[{ y: 1, v: 1, c: {} }, { y: 2, v: 2, c: {} }], []];
    log = []; shape(ctx, pts, { opacity: 32 }, 2, 50, 400, false, true); assert.deepStrictEqual(log, [2, 'stroke', 0], 'and the dash is put back');
    log = []; shape(ctx, pts, { opacity: 32 }, 2, 50, 400, false, false); assert.deepStrictEqual(log, ['fill']);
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
