// The strips labels keep clear of (chart.js sideBars): only bars that were drawn take one, run in a Node sandbox.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var vm = require('vm');
var load = require('./load');

function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}

function box() {
    var src = load.read('chart.js'), layers = [], cfg = {
        vp: { width: 25, side: 'left', opacity: 40, va: true, split: false, poc: false },
        liqmap: { barW: 14, side: 'left' }, depth: { barW: 15, side: 'right', bars: true }
    }, prof = { v: null };
    var ctx = {
        ind: { vp: true, liqmap: false, depth: false }, cfg: cfg, prof: prof, C: { inkDim: '#888', up: 'u', down: 'd' },
        S: function (k) { return cfg[k]; }, CF: {}, addLayer: function (z, fn) { layers.push(fn); },
        vpCompute: function () { return prof.v; }, yOf: function (p) { return 300 - p; }, hexA: function () { return 'c'; },
        legendHit: function () { return false; }, Math: Math
    };
    vm.createContext(ctx);
    vm.runInContext(cut(src, '// The strips the side bars take', 'function legendHit(') +
        cut(src, "addLayer('bottom', function (ctx, w, h) {\n    CF.pocY", '// a ray starts at a, goes through b') , ctx);
    var canvas = { fillRect: function () {} };
    return { ctx: ctx, ind: ctx.ind, prof: prof, paint: function (w, h) { layers[0](canvas, w, h); } };
}
function profile(lo, rows) {
    var buy = new Float64Array(rows), sell = new Float64Array(rows);
    for (var j = 0; j < rows; j++) buy[j] = 1 + j;
    return { lo: lo, step: 1, rows: rows, buy: buy, sell: sell, max: rows, poc: rows - 1, vaLo: 0, vaHi: rows - 1 };
}

test('매물대 switched on but drawing no bar keeps no strip for labels', function () {
    var b = box();
    b.paint(400, 300);                                                   // too few candles: no profile
    assert.deepEqual(JSON.parse(JSON.stringify(b.ctx.sideBars(400))), { l: 0, r: 0 });
    b.prof.v = profile(1000, 10); b.paint(400, 300);                     // a profile, all of it above the view
    assert.equal(b.ctx.sideBars(400).l, 0, 'nothing on screen: nothing kept');
    b.prof.v = profile(100, 10); b.paint(400, 300);                      // rows in view
    assert.equal(b.ctx.sideBars(400).l, 400 * 25 / 100 + 8, 'drawn: the strip as wide as the bars may grow, as before');
    b.prof.v = null; b.paint(400, 300);
    assert.equal(b.ctx.sideBars(400).l, 0, 'its bars gone on the next paint: the strip goes too');
});

test('a side bar strip counts only while its feature is on, on the side it is drawn', function () {
    var b = box();
    b.prof.v = profile(100, 10); b.paint(400, 300);
    b.ind.vp = false;
    assert.equal(b.ctx.sideBars(400).l, 0, '매물대 off');
    b.paint(400, 300); b.ind.vp = true;
    assert.equal(b.ctx.sideBars(400).l, 0, 'and its last paint drew nothing');
    b.ind.liqmap = true; b.ind.depth = true;
    assert.deepEqual(JSON.parse(JSON.stringify(b.ctx.sideBars(400))), { l: 0, r: 0 }, '예상 청산맵 and 호가 벽 on, no data yet');
    b.ctx.sideDrew('liqmap', 56); b.ctx.sideDrew('depth', 60);
    assert.deepEqual(JSON.parse(JSON.stringify(b.ctx.sideBars(400))), { l: 64, r: 68 });
    assert.deepEqual(JSON.parse(JSON.stringify(b.ctx.sideBars(400, 'liqmap'))), { l: 0, r: 68 }, 'a layer asking past the others leaves its own out');
    b.ctx.cfg.depth.bars = false;
    assert.equal(b.ctx.sideBars(400).r, 68, 'with the bars off the walls report what they draw, and keep that strip');
    b.ctx.sideDrew('depth', 0);
    assert.equal(b.ctx.sideBars(400).r, 0, 'no wall drawn either: none');
});
