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
        E: { min: min, ver: 1, liveFirst: 0, histStarted: true },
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
    vm.runInContext(cut(src, 'function visibleIdx(', 'function lastLabel(') + cut(src, 'function candleEnd(', '\n// ===') , ctx);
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
    s.ctx.E.min.set(s.cs[200].time, { ver: 1, src: { bn: { b: new Map(), s: new Map(), bq: 1, sq: 0 } } });
    s.ctx.E.ver = 3; s.ctx.fpSync(false);
    assert.equal(s.tints.length, 2);
    assert.equal(s.tints[1], 400 - 0 - 99, 'from the oldest held minute on: candles 200..599 minus the 99 without trades');
});
