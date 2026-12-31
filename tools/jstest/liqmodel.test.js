// The estimated liquidation map's model (flow.js modelLiq): node --test tools/jstest/*.test.js
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var src = require('./load').read('flow.js');
var g = { Math: Math, Float64Array: Float64Array, Infinity: Infinity };
vm.createContext(g); vm.runInContext(src.slice(src.indexOf('var LM = {'), src.indexOf('var lmap = {')), g);
var LM = g.LM, model = g.modelLiq, bands = g.lmBands();
// one distance only, for the tests that follow a single level
function only(d, fn) { var keep = Object.assign({}, LM); LM.near = d * 0.999; LM.far = d * 1.001; LM.bands = 1; try { fn(); } finally { Object.assign(LM, keep); } }
function bar(l, h, c, a, b) { return { h: h, l: l, c: c, a: a, b: b == null ? a : b }; }
function sum(ls, k, lo, hi) { return ls.reduce(function (s, c) { return s + (c.price > (lo || 0) && c.price < (hi || 1e9) ? c[k] / c.price : 0); }, 0); }

test('new open interest opens one long and one short: the same coins on both sides, all of them placed', function () {
    var ls = model([bar(100, 100.5, 100.2, 1000, 1100)].concat([bar(100.2, 100.2, 100.2, 1100), bar(100.2, 100.2, 100.2, 1100)]));
    assert.ok(Math.abs(sum(ls, 'L') - 100) < 1, String(sum(ls, 'L'))); assert.ok(Math.abs(sum(ls, 'S') - 100) < 1);
    assert.ok(ls.every(function (c) { return c.price < 100.2 ? !c.S : !c.L; }), 'longs under the price, shorts over it');
});
test('a later candle clears exactly the part of a level it reached', function () {
    var d = 0.04; only(d, function () {
    var open = bar(99, 101, 100, 1000, 1100);                               // entries spread over 99-101
    var before = model([open, bar(100, 100, 100, 1100), bar(100, 100, 100, 1100)]);
    var after = model([open, bar(100 * (1 - d), 100, 100, 1100), bar(100, 100, 100, 1100)]);   // down to the middle of that band
    var band = [99 * (1 - d) * 0.998, 101 * (1 - d) * 1.002], b0 = sum(before, 'L', band[0], band[1]), b1 = sum(after, 'L', band[0], band[1]);
    assert.ok(b1 > b0 * 0.35 && b1 < b0 * 0.65, b1 + ' of ' + b0);
    assert.equal(sum(after, 'L', 100 * (1 - d) * 1.002, 1e9), 0, 'nothing left above the low');
    assert.ok(Math.abs(sum(after, 'S') - sum(before, 'S')) < 1e-6, 'the shorts were not reached');
    });
});
test('falling open interest shrinks what was opened before it', function () {
    var o = bar(100, 100, 100, 1000, 1100), a = sum(model([o, bar(100, 100, 100, 1100), bar(100, 100, 100, 1100)]), 'L');
    var c = sum(model([o, bar(100, 100, 100, 1100, 550), bar(100, 100, 100, 550)]), 'L');
    assert.ok(Math.abs(c / a - 0.5) < 0.01, 'half the open interest closed: half is left');
});
test('volume renews positions without adding any: the old ones make room, the close distances first', function () {
    function at(v) { var o = bar(100, 100, 100, 1000, 1100), t = bar(130, 130, 130, 1100); t.v = v; return model([o, t, bar(125, 125, 125, 1100)]); }
    function share(ls, d) { return sum(ls, 'L', 100 * (1 - d) * 0.999, 100 * (1 - d) * 1.001); }
    var still = at(0), busy = at(3000);
    assert.ok(share(busy, 0.01) < share(still, 0.01) * 0.7, '1 % away: many replaced, ' + share(busy, 0.01) / share(still, 0.01));
    var wild = []; for (var i = 0; i < 50; i++) { var b = bar(100, 100, 100, 1000); b.v = 1e5; wild.push(b); }
    assert.ok(sum(model(wild), 'L') <= 1000 * 1.001, 'never more than the open interest, however big the volume');
    var none = bar(100, 100, 100, 0); none.v = 500; assert.equal(model([none, none, none]).length, 0, 'no open interest: no map from the volume alone');
});
test('the one pass equals stepping through every candle', function () {
    var seed = 5, r = function () { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }, bars = [], p = 100, oi = 1000, i, j, z;
    for (i = 0; i < 200; i++) { var q = p * Math.exp((r() - 0.5) * 0.02), a = oi; oi *= 1 + (r() - 0.5) * 0.02; bars.push(bar(Math.min(p, q) * 0.997, Math.max(p, q) * 1.003, q, a, oi)); bars[i].v = 30 * r(); p = q; }
    var reach = LM.reach; LM.reach = 1.5;                                       // the walk ends away from where it began: keep all of it
    var want = { L: 0, S: 0 }, side = { L: -1, S: 1 }, Q = 400;
    bars.forEach(function (b, i) {
        bands.forEach(function (w) {
            var m = (Math.max(0, b.b - b.a) + b.a * (1 - Math.exp(-w.t * b.v / b.a))) * w.w, lo = b.c, hi = b.c;
            for (z = i + 1; z < bars.length; z++) { var k = bars[z]; m *= Math.min(1, k.b / k.a) * Math.exp(-w.t * k.v / k.a); lo = Math.min(lo, k.l); hi = Math.max(hi, k.h); }
            for (var s = 0; s < Q; s++) { var f = (s + 0.5) / Q; if (b.l * (1 - w.b) * Math.pow(b.h * (1 - w.a) / b.l / (1 - w.b), f) < lo) want.L += m / Q; if (b.l * (1 + w.a) * Math.pow(b.h * (1 + w.b) / b.l / (1 + w.a), f) > hi) want.S += m / Q; }
        });
    });
    var ls = model(bars); LM.reach = reach;
    ['L', 'S'].forEach(function (k) { assert.ok(Math.abs(sum(ls, k) / want[k] - 1) < 0.01, k + ' ' + sum(ls, k) + ' ' + want[k]); });
});
test('the distance bands cover the range without a gap and share out the whole of a position', function () {
    assert.equal(bands.length, LM.bands); assert.ok(Math.abs(bands.reduce(function (s, b) { return s + b.w; }, 0) - 1) < 1e-9);
    bands.forEach(function (b, i) { if (i) assert.ok(Math.abs(b.a / bands[i - 1].b - 1) < 1e-9); });
    assert.ok(Math.abs(bands[0].a - LM.near) < 1e-9 && Math.abs(bands[LM.bands - 1].b / LM.far - 1) < 1e-9);
});
test('no data, or a coin without open interest: nothing is drawn', function () {
    assert.equal(model([]).length, 0);
    assert.equal(model([bar(1, 1, 1, 0), bar(1, 1, 1, 0), bar(1, 1, 1, 0), bar(1, 1, 1, 0)]).length, 0);
});
