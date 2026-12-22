// Chart rendering costs: what a paint (one per price tick) does, run in a Node sandbox with a fake chart.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var vm = require('vm');
var load = require('./load');

// the source between two markers of chart.js (start included, end excluded)
function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
function bars(n, sec) {
    var out = [], t0 = 1767225600;                                       // 2026-01-01 00:00 UTC
    for (var i = 0; i < n; i++) out.push({ time: t0 + i * sec, open: 100, high: 101 + (i % 7), low: 99 - (i % 5), close: 100, volume: 1 });
    return out;
}

// ---- day separators ----------------------------------------------------------------------------------------------
function sepSandbox(rows, sec) {
    var layers = [], calls = { tz: 0 };
    var ctx = {
        candles: rows, calls: calls, C: { muted: '#848E9C' },
        S: function () { return { sep: true, tz: 'utc' }; }, curSec: function () { return sec; },
        tz: function (t) { calls.tz++; var d = new Date(t * 1000); return { Y: d.getUTCFullYear(), M: d.getUTCMonth(), D: d.getUTCDate() }; },
        hexA: function () { return 'rgba(0,0,0,.3)'; }, barSpacingPx: function () { return 1; },
        chart: { timeScale: function () { return { getVisibleLogicalRange: function () { return { from: 0, to: ctx.candles.length - 1 }; }, logicalToCoordinate: function (i) { return i; } }; } },
        addLayer: function (z, fn) { layers.push(fn); }, Date: Date, Math: Math
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('chart.js'), '// ---- day / week separators', "addLayer('top', function (ctx, w, h) {\n    if (!S('chart').hilo"), ctx);
    var paint = function () {
        var xs = [], fake = { setLineDash: function () {}, beginPath: function () {}, stroke: function () {}, lineTo: function () {}, moveTo: function (x) { xs.push(x); } };
        layers[0](fake, 400, 300);
        return xs;
    };
    return { ctx: ctx, calls: calls, paint: paint };
}

test('day separators work out each candle\'s day once, not on every paint', function () {
    var s = sepSandbox(bars(4500, 60), 60);                              // 1m candles, zoomed far out on a phone
    var first = s.paint();
    assert.equal(first.length, 3, 'three midnights in 4,500 minutes');
    assert.equal(s.calls.tz, 4500);
    s.calls.tz = 0;
    assert.deepEqual(s.paint(), first, 'the same lines');
    assert.equal(s.calls.tz, 0, 'a repaint (a price tick) makes no Date at all (it made 4,500)');
    s.ctx.candles.push({ time: s.ctx.candles[4499].time + 60, open: 1, high: 1, low: 1, close: 1, volume: 1 });
    s.paint();
    assert.equal(s.calls.tz, 1, 'a new candle costs one');
    s.ctx.candles = bars(100, 60).map(function (c) { c.time += 82800; return c; });   // another coin / interval: worked out again
    s.calls.tz = 0;
    assert.equal(s.paint().length, 1);
    assert.equal(s.calls.tz, 100);
});
