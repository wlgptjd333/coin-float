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

test('호가 벽: bars paint on the bottom layer, labels paint on top and shift past other bars on the same edge', function () {
    var src = load.read('flow.js'), zones = [], tagXs = [], fillCount = 0;
    var cfg = { depth: { bars: true, walls: 6, labels: true, lpos: 'edge', lstyle: 'usd', side: 'left', barW: 15, rowPx: 4, opacity: 50, group: 'auto', minWall: 1000, lines: 'off', font: 10 } };
    var other = { l: 0, r: 0 }, layers = [], feats = {}, clock = { now: 1e12 };
    var bids = new Map(), asks = new Map();
    for (var i = 1; i <= 200; i++) { bids.set(+(100 - i * 0.01).toFixed(2), 1); asks.set(+(100 + i * 0.01).toFixed(2), 1); }
    bids.set(99.5, 900); asks.set(100.5, 800);
    var ctx = {
        clock: clock, Date: { now: function () { return clock.now; } }, Math: Math, Map: Map, Float64Array: Float64Array,
        Book: { has: true, quotes: function () { return { bid: 99.99, ask: 100.01 }; }, start: function () {}, stop: function () {} },
        XB: { sync: function () {} }, ver: 'v1', bookVer: function () { return ctx.ver; },
        eachLevel: function (fn) { bids.forEach(function (q, p) { fn(p, q, true); }); asks.forEach(function (q, p) { fn(p, q, false); }); },
        lastPrice: function () { return 100; }, fmtAmt: String, fmtUsd: String,
        tag: function (c, text, x) { tagXs.push(x); return String(text).length * 6; },
        CF: {
            S: function (k) { return cfg[k]; }, priceAt: function (y) { return 102 - y / 100; }, yOf: function (p) { return (102 - p) * 100; },
            hexA: function (c) { return c; }, legendHit: function () { return false; }, C: { up: '#0ECB81', down: '#F6465D', inkHi: '#FFFFFF' },
            sideDrew: function () {}, sideBars: function (w, skip) { return skip === 'depth' ? other : { l: Math.max(other.l, 68), r: other.r }; },
            layer: function (z, fn) { zones.push(z); layers.push({ z: z, fn: fn }); return function () {}; },
            registerFeature: function (k, f) { feats[k] = f; }
        }
    };
    vm.createContext(ctx);
    vm.runInContext('function UP() { return CF.C.up; } function DOWN() { return CF.C.down; }\n' +
        cut(src, 'var walls = { map: new Map()', '// resting liquidity within') +
        cut(src, "CF.registerFeature('depth', {", '// ---- heatmap'), ctx);
    feats.depth.start();
    var c = canvas([]); c.fillRect = function () { fillCount++; };
    assert.deepEqual(zones, ['bottom', 'top'], 'bars under candles, labels over them');
    layers[0].fn(c, 400, 400);                                          // warm up wall age
    clock.now += 1500; ctx.ver = 'v2';
    fillCount = 0; tagXs = [];
    layers[0].fn(c, 400, 400);
    assert.ok(fillCount > 0 && tagXs.length === 0, 'bottom phase draws bars only, no labels');
    fillCount = 0;
    layers[1].fn(c, 400, 400);
    assert.ok(fillCount === 0 && tagXs.length > 0, 'top phase draws labels only, no bars');
    var aloneXs = tagXs.slice();
    other = { l: 96, r: 0 }; tagXs = [];
    layers[1].fn(c, 400, 400);
    assert.equal(tagXs.length, aloneXs.length);
    assert.ok(tagXs.every(function (x) { return x >= 96; }), 'labels clear other bars on the same edge: ' + tagXs);
});

test('예상 청산맵: bottom phase paints bars and reports side strip, top phase paints labels only', function () {
    var src = load.read('flow.js'), drew = 0, fills = 0, tags = 0;
    var cfgs = { liqmap: { barW: 12, side: 'left', mode: 'top', count: 4, labels: true, labelN: 4, opacity: 30, palette: 'cyan', lines: 'off' }, chart: { scale: 'lin' } };
    var g = {
        CF: { S: function (k) { return cfgs[k]; }, priceAt: function (y) { return 200 - y / 2; }, yOf: function (p) { return (200 - p) * 2; },
            hexA: function (c) { return c; }, legCol: null, legendHit: null, C: { inkHi: '#FFFFFF' },
            sideDrew: function (k, px) { if (k === 'liqmap') drew = px; }, sideBars: function () { return { l: 0, r: 0 }; } },
        lmap: { seq: 1 }, lastPrice: function () { return 100; }, tag: function () { tags++; return 20; }, fmtAmt: String, LIQ_COL: '#38BDF8',
        Math: Math, Map: Map, Set: Set, isFinite: isFinite
    };
    vm.createContext(g);
    vm.runInContext(cut(src, 'function lmBarCol(', '// The model is rebuilt') + cut(src, 'function lmPick(', '// The rows behind the model'), g);
    var levels = []; for (var i = 0; i < 100; i++) { var v = i % 10 === 5 ? 20 : 10; levels.push({ price: 50 + i, L: i < 50 ? v : 0, S: i >= 50 ? v : 0 }); }
    var c = canvas([]); c.fillRect = function () { fills++; };
    g.paintLiqLevels(c, 400, 400, levels, 'bars');
    assert.ok(fills > 0 && drew > 0 && tags === 0, 'bars phase draws bars and reports strip without labels');
    fills = 0; tags = 0;
    g.paintLiqLevels(c, 400, 400, levels, 'labels');
    assert.ok(fills === 0 && tags > 0, 'labels phase draws labels without redrawing bars');
});
