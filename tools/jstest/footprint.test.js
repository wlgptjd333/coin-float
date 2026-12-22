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

// the see-through set kept between syncs (fp.tc / fp.touch): the same candles, colored the same, as a full walk of every
// candle after every change, while a new trade looks at its own candle only
function engineBox(secs) {
    var src = load.read('orderflow.js'), cs = [], spacing = { v: 40 }, srcs = { v: 'bn' }, sent = [];
    var ctx = {
        E: { min: new Map(), ver: 1, liveFirst: 0, histStarted: true, lo: Infinity, hi: -Infinity, tick: 1, dirty: new Set() },
        fp: { on: true, active: false, k: 1, tintKey: '', lastVer: -1, lastVis: '', tc: null, touch: new Set() },
        CLEAR: 'clear', UP: function () { return 'up'; }, DOWN: function () { return 'dn'; },
        srcKey: function () { return srcs.v; }, lastLabel: function () {}, startHistory: function () {},
        chart: { timeScale: function () { return { getVisibleLogicalRange: function () { return null; } }; } },
        CF: {
            candles: function () { return cs; }, nextOpen: function (t) { return t + secs; }, secs: function () { return secs; },
            chartType: function () { return 'candle'; }, barSpacing: function () { return spacing.v; }, S: function () { return { minW: 30 }; },
            candleOverride: function () {}, symbol: function () { return 'BTCUSDT'; }, interval: function () { return secs + 's'; },
            barTint: function (o, map) { sent.push(JSON.parse(JSON.stringify(map))); }
        },
        Math: Math, Object: Object, Map: Map, Set: Set, Infinity: Infinity, JSON: JSON
    };
    vm.createContext(ctx);
    vm.runInContext(cut(src, 'function minuteOf(', '\n// ---- order sizes') + cut(src, 'function addTrade(', '// id ranges') +
        cut(src, 'function visibleIdx(', 'function lastLabel(') + cut(src, 'function candleEnd(', '\n// ==='), ctx);
    // the walk before the set was kept: every candle back to the oldest held minute
    function full() {
        var map = {}, t0 = Infinity, list = srcs.v.split(',');
        ctx.E.min.forEach(function (m, mt) { if (mt < t0) t0 = mt; });
        for (var i = cs.length - 1; i >= 0 && ctx.candleEnd(i) > t0; i--) {
            var c = cs[i]; if (ctx.hasTrades(c.time, ctx.candleEnd(i), list)) map[c.time] = { color: 'clear', wickColor: 'clear', borderColor: c.close >= c.open ? 'up' : 'dn' };
        }
        return ctx.fp.active ? map : {};
    }
    return { ctx: ctx, cs: cs, sent: sent, spacing: spacing, srcs: srcs, full: full };
}

[60, 300].forEach(function (secs) {
    test('kept footprint set matches a full walk after trades, history, new candles, pruning and source changes (' + secs + ' s candles)', function () {
        var b = engineBox(secs), E = b.ctx.E, cs = b.cs, seed = 7;
        function rnd(n) { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; }
        var t0 = 1700000000 - (1700000000 % secs);
        for (var i = 0; i < 200; i++) cs.push({ time: t0 + i * secs, open: 1, close: i % 3 ? 2 : 0.5 });
        function nowSec() { return cs[cs.length - 1].time + rnd(secs); }
        b.ctx.fpSync(true);
        var lastKeys = '', sends = 0;
        for (var step = 0; step < 3000; step++) {
            var op = rnd(100);
            if (op < 45) b.ctx.addTrade(rnd(4) ? 'bn' : 'by', nowSec() * 1000, 100, 1, true);                       // live
            else if (op < 60) { var lo = E.lo === Infinity ? nowSec() : E.lo; b.ctx.addTrade('bn', (lo - 60 * (1 + rnd(30))) * 1000, 100, 1, false); }   // history
            else if (op < 68) cs.push({ time: cs[cs.length - 1].time + secs, open: 1, close: rnd(2) ? 2 : 0.5 });   // a new candle
            else if (op < 72) { var cut0 = E.lo + 60 * rnd(20); E.lo = Infinity; E.hi = -Infinity;                  // prune
                E.min.forEach(function (m, mt) { if (mt < cut0) E.min.delete(mt); else { if (mt < E.lo) E.lo = mt; if (mt > E.hi) E.hi = mt; } }); }
            else if (op < 75) b.srcs.v = b.srcs.v === 'bn' ? 'bn,by' : 'bn';                                         // another exchange starts
            else if (op < 77) { var f = cs[0].time; for (var k = 1; k <= 5; k++) cs.unshift({ time: f - k * secs, open: 1, close: 2 }); }   // older candles
            else if (op < 82) cs[cs.length - 1].close = rnd(2) ? 2 : 0.5;                                            // the forming candle turns
            else if (op < 85) b.spacing.v = b.spacing.v === 40 ? 20 : 40;                                             // zoom out / in
            else b.ctx.addTrade('bn', (E.lo === Infinity ? nowSec() : E.lo + 60 * rnd(400)) * 1000, 100, 1, true);  // anywhere held
            E.ver++;
            var before = b.sent.length;
            b.ctx.fpSync(rnd(50) === 0);
            var ref = b.full(), refKeys = Object.keys(ref).join(',');
            if (b.sent.length > before) { sends++; assert.deepEqual(b.sent[b.sent.length - 1], ref, 'step ' + step + ': sent tints'); lastKeys = refKeys; }
            assert.equal(lastKeys, refKeys, 'step ' + step + ': the chart shows the see-through set a full walk gives');
        }
        assert.ok(sends > 20, 'the set changed along the way: ' + sends);
    });
});

test('a new trade re-checks its own candle, not every candle the engine holds', function () {
    var b = engineBox(60), E = b.ctx.E, cs = b.cs, t0 = 1700000040;
    for (var i = 0; i < 1500; i++) cs.push({ time: t0 + i * 60, open: 1, close: 2 });
    for (var j = 1500 - 780; j < 1500; j++) b.ctx.addTrade('bn', (cs[j].time + 5) * 1000, 100, 1, true);   // 13 hours held
    b.ctx.fpSync(true);
    assert.equal(b.sent.length, 1); assert.equal(Object.keys(b.sent[0]).length, 780);
    var gets = 0, get = E.min.get; E.min.get = function (k) { gets++; return get.call(E.min, k); };
    for (var k = 0; k < 100; k++) { b.ctx.addTrade('bn', (cs[1499].time + 10) * 1000, 100, 1, true); b.ctx.fpSync(false); }
    assert.ok(gets <= 100 * 3, 'minutes looked up for 100 syncs: ' + gets + ' (100 x 780 before)');
    assert.equal(b.sent.length, 1, 'nothing changed: nothing sent');
    cs.push({ time: cs[1499].time + 60, open: 1, close: 2 }); b.ctx.addTrade('bn', (cs[1500].time + 1) * 1000, 100, 1, true);
    gets = 0; b.ctx.fpSync(false);
    assert.ok(gets <= 10, 'a new candle with trades: ' + gets);
    assert.equal(b.sent.length, 2); assert.equal(Object.keys(b.sent[1]).length, 781);
});
