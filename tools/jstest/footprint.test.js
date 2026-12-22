// Footprint candle tints (orderflow.js fpTints / fpSync), run in a Node sandbox with a fake chart.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var vm = require('vm');
var load = require('./load');

function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}

// 1-minute candles, trades held for the last `held` of them; the view shows candles [from, to]
function sandbox(n, held) {
    var src = load.read('orderflow.js'), view = { from: n - 20, to: n - 1 }, tints = [], cs = [];
    for (var i = 0; i < n; i++) cs.push({ time: 1699999980 + i * 60, open: 1, close: i % 2 ? 2 : 0.5 });
    var min = new Map();
    for (var j = n - held; j < n; j++) min.set(cs[j].time, { ver: 1, src: { bn: { b: new Map(), s: new Map(), bq: 1, sq: 1 } } });
    var ctx = {
        E: { min: min, ver: 1, liveFirst: 0, histStarted: true, lo: cs[n - held].time, hi: cs[n - 1].time },
        fp: { on: true, active: false, k: 1, tintKey: '', lastVer: -1, lastVis: '' },
        CLEAR: 'rgba(0,0,0,0)', UP: function () { return 'up'; }, DOWN: function () { return 'dn'; },
        srcKey: function () { return 'bn'; }, lastLabel: function () {}, startHistory: function () {},
        chart: { timeScale: function () { return { getVisibleLogicalRange: function () { return view; } }; } },
        CF: {
            candles: function () { return cs; }, nextOpen: function (t) { return t + 60; }, secs: function () { return 60; },
            chartType: function () { return 'candle'; }, barSpacing: function () { return 40; }, S: function () { return { minW: 30 }; },
            candleOverride: function () {}, symbol: function () { return 'BTCUSDT'; }, interval: function () { return '1m'; },
            barTint: function (o, map) { tints.push(Object.keys(map).length); }
        },
        Math: Math, Object: Object, Map: Map, Infinity: Infinity
    };
    vm.createContext(ctx);
    vm.runInContext(cut(src, 'function minFrom(', '\n// ---- order sizes') + cut(src, 'function visibleIdx(', 'function lastLabel(') + cut(src, 'function candleEnd(', '\n// ===') , ctx);
    return { ctx: ctx, view: view, tints: tints, cs: cs };
}

test('panning a footprint chart does not send every candle to the chart again on each candle it moves', function () {
    var s = sandbox(600, 300);
    s.ctx.fpSync(true);
    assert.equal(s.tints.length, 1);
    assert.equal(s.tints[0], 300, 'every candle with trades is see-through, on screen or not');
    for (var k = 1; k <= 30; k++) { s.view.from -= 1; s.view.to -= 1; s.ctx.fpSync(false); }
    assert.equal(s.tints.length, 1, 'the tinted set stays the same while the view moves: no new setData');
    // a new trade version re-checks, and only a changed set is sent
    s.ctx.E.ver = 2; s.ctx.fpSync(false);
    assert.equal(s.tints.length, 1);
    s.ctx.E.min.set(s.cs[200].time, { ver: 1, src: { bn: { b: new Map(), s: new Map(), bq: 1, sq: 0 } } }); s.ctx.E.lo = s.cs[200].time;
    s.ctx.E.ver = 3; s.ctx.fpSync(false);
    assert.equal(s.tints.length, 2);
    assert.equal(s.tints[1], 400 - 0 - 99, 'from the oldest held minute on: candles 200..599 minus the 99 without trades');
});

test('a daily candle on a zoomed-in footprint walks only the minutes the engine holds, not all 1,440', function () {
    var src = load.read('orderflow.js'), gets = 0, min = new Map();
    var day = 1699920000, held0 = day + 20 * 3600;                   // 4 hours held, at the end of the day
    for (var mt = held0; mt < held0 + 4 * 3600; mt += 60) min.set(mt, { ver: 1, src: { bn: { b: new Map([[10, 1]]), s: new Map(), bq: 1, sq: 0 } } });
    var get = min.get; min.get = function (k) { gets++; return get.call(min, k); };
    var ctx = { E: { min: min, lo: held0, hi: held0 + 4 * 3600 - 60, gen: 1, cov: [] }, Math: Math, Map: Map, Infinity: Infinity, Date: Date,
        memFrom: function () { return 0; }, coverOf: function () { return 1; } };
    vm.createContext(ctx);
    vm.runInContext(cut(src, 'function minFrom(', '\n// ---- order sizes') + cut(src, 'var cellCache', '// the same cells binned') + cut(src, '// zero-allocation check', 'function fpTints('), ctx);
    var c = ctx.cells(day, day + 86400, 'bn');
    assert.equal(c.bq, 240, 'every held minute counted');
    assert.ok(gets <= 2 * 240, 'minutes looked up: ' + gets + ' (2 x 1,440 before)');
    gets = 0; assert.equal(ctx.hasTrades(day, day + 86400, ['bn']), true); assert.ok(gets <= 1, String(gets));
    gets = 0; assert.equal(ctx.hasTrades(day - 86400, day, ['bn']), false); assert.equal(gets, 0, 'a day before anything held: no lookups');
});
