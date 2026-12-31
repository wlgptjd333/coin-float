// 호가 벽 (flow.js paintDepth) and the strip it reports to chart.js sideBars, the walls' first pick after a quick off / on,
// and where 예상 청산맵 (paintLiqLevels) puts its amounts beside other bars on its edge. Run in a Node sandbox.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
function canvas(xs) {
    var nop = function () {};
    return { fillRect: nop, createLinearGradient: function () { return { addColorStop: nop }; }, setLineDash: nop, beginPath: nop, moveTo: nop,
        lineTo: nop, closePath: nop, fill: nop, stroke: nop, measureText: function (t) { return { width: String(t).length * 6 }; }, xs: xs };
}
// a book around 100 with one big bid and one big ask, the depth feature as registered, and chart.js sideBars beside it
function depthBox(cfg) {
    var clock = { now: 1e12 }, layers = [], feats = {}, sides = { ind: { depth: true }, S: function (k) { return cfg[k]; } };
    vm.createContext(sides);
    vm.runInContext(cut(load.read('chart.js'), '// The strips the side bars take', 'function legendHit('), sides);
    var bids = new Map(), asks = new Map();
    for (var i = 1; i <= 200; i++) { bids.set(+(100 - i * 0.01).toFixed(2), 1); asks.set(+(100 + i * 0.01).toFixed(2), 1); }
    bids.set(99.5, 900); asks.set(100.5, 800);
    var ctx = {
        clock: clock, Date: { now: function () { return clock.now; } }, Math: Math, Map: Map, Float64Array: Float64Array,
        Book: { has: true, quotes: function () { return { bid: 99.99, ask: 100.01 }; }, start: function () {}, stop: function () {} },
        XB: { sync: function () {} }, ver: 'v1',
        eachLevel: function (fn) { bids.forEach(function (q, p) { fn(p, q, true); }); asks.forEach(function (q, p) { fn(p, q, false); }); },
        lastPrice: function () { return 100; }, tag: function () {}, fmtAmt: String, fmtUsd: String,
        CF: {
            S: function (k) { return cfg[k]; }, priceAt: function (y) { return 102 - y / 100; }, yOf: function (p) { return (102 - p) * 100; },
            hexA: function () { return 'x'; }, legendHit: function () { return false; }, C: { up: 'u', down: 'd', inkHi: 'i' },
            sideDrew: sides.sideDrew, layer: function (z, fn) { layers.push(fn); return function () { layers.splice(layers.indexOf(fn), 1); }; },
            registerFeature: function (k, f) { feats[k] = f; }
        }
    };
    ctx.bookVer = function () { return ctx.ver; };
    vm.createContext(ctx);
    var src = load.read('flow.js');
    vm.runInContext('function UP() { return CF.C.up; } function DOWN() { return CF.C.down; }\n' +
        cut(src, 'var walls = { map: new Map()', '// resting liquidity within') +
        cut(src, "CF.registerFeature('depth', {", '// ---- heatmap') + '\nthis.walls = walls;', ctx);
    // the depth feature's legend reads bookBands / XB.names, never called here
    return { ctx: ctx, sides: sides, clock: clock, feat: feats.depth, paint: function () { layers.forEach(function (fn) { fn(canvas([]), 400, 400); }); } };
}
function depthCfg(bars) {
    return { depth: { bars: bars, walls: 6, labels: false, side: 'right', barW: 15, rowPx: 4, opacity: 50, group: 'auto', minWall: 1000, lines: 'off', font: 10 } };
}

test('호가 벽 with its depth bars off: the wall bars drawn take the strip, so other labels keep off them', function () {
    var b = depthBox(depthCfg(false));
    b.feat.start();
    b.paint();                                                          // first look: the walls are too new to show
    assert.deepEqual(JSON.parse(JSON.stringify(b.sides.sideBars(400))), { l: 0, r: 0 }, 'no wall drawn yet: no strip');
    b.clock.now += 1500; b.ctx.ver = 'v2'; b.paint();
    assert.equal(b.sides.sideBars(400).r, 400 * 15 / 100 + 8, 'walls drawn: the strip they may grow to');
    b.ctx.CF.S('depth').walls = 0; b.paint();
    assert.equal(b.sides.sideBars(400).r, 0, 'no walls and no bars: nothing kept');
});

test('호가 벽 switched off and on again: the walls are picked again on the first paint, not 1.5 s later', function () {
    var b = depthBox(depthCfg(false));
    b.feat.start(); b.paint();
    b.clock.now += 1500; b.ctx.ver = 'v2'; b.paint();
    assert.ok(b.sides.sideBars(400).r > 0, 'walls on screen');
    b.feat.stop(); b.clock.now += 300;
    b.feat.start(); b.paint();                                          // the same book (unchanged version) a moment later
    assert.ok(b.ctx.walls.map.size > 0, 'the walls are read from the book at once');
    b.clock.now += 1300; b.paint();                                     // past the age a new wall needs, still the same book
    assert.ok(b.sides.sideBars(400).r > 0, 'and drawn as soon as they are old enough');
});

// 예상 청산맵 amounts on the left, with 호가 벽 bars (or 매물대) drawn on the same edge
function liqLabelXs(other) {
    var xs = [], cfgs = { liqmap: { barW: 10, side: 'left', mode: 'top', count: 4, labels: true, labelN: 4, opacity: 30, palette: 'cyan', lines: 'off' }, chart: { scale: 'lin' } };
    var src = load.read('flow.js');
    var g = { CF: { S: function (k) { return cfgs[k]; }, priceAt: function (y) { return 200 - y / 2; }, yOf: function (p) { return (200 - p) * 2; },
            hexA: function (c) { return c; }, legCol: null, legendHit: null, C: { inkHi: '#FFFFFF' }, sideDrew: function () {},
            sideBars: function (w, skip) { return skip === 'liqmap' ? other : { l: Math.max(other.l, 48), r: other.r }; } },
        lmap: { seq: 1 }, lastPrice: function () { return 100; }, tag: function (ctx, text, x) { xs.push(x); }, fmtAmt: String, LIQ_COL: '#38BDF8',
        Math: Math, Map: Map, Set: Set, isFinite: isFinite };
    vm.createContext(g);
    vm.runInContext(cut(src, 'function lmBarCol(', '// The model is rebuilt') + cut(src, 'function lmPick(', '// The rows behind the model'), g);
    var levels = []; for (var i = 0; i < 100; i++) { var v = i % 10 === 5 ? 20 : 10; levels.push({ price: 50 + i, L: i < 50 ? v : 0, S: i >= 50 ? v : 0 }); }
    g.paintLiqLevels(canvas(xs), 400, 400, levels);
    return xs;
}

test('예상 청산맵: the amounts start past other bars drawn on the same edge', function () {
    var alone = liqLabelXs({ l: 0, r: 0 });
    assert.ok(alone.length > 0 && alone.every(function (x) { return x <= 40 + 5; }), 'alone: right at the end of its own bar');
    var beside = liqLabelXs({ l: 68, r: 0 });                           // 호가 벽 bars 60 px wide on the left
    assert.equal(beside.length, alone.length);
    assert.ok(beside.every(function (x) { return x >= 68; }), 'past the other bars: ' + beside);
    assert.deepEqual(liqLabelXs({ l: 0, r: 68 }), alone, 'bars on the other edge move nothing');
});
