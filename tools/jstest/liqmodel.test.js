// The estimated liquidation map's model (flow.js modelLiq): node --test tools/jstest/*.test.js
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var src = require('./load').read('flow.js');
var g = { Math: Math, Float64Array: Float64Array, Infinity: Infinity };
vm.createContext(g); vm.runInContext(src.slice(src.indexOf('var LM = {'), src.indexOf('var lmap = {')), g);
var LM = g.LM, model = g.modelLiq;
function bar(l, h, c, a, b, v) { return { h: h, l: l, c: c, v: v || 0, a: a, b: b == null ? a : b }; }
function flat(n, oi) { var o = []; for (var i = 0; i < n; i++) o.push(bar(100, 100, 100, oi)); return o; }
function sum(ls, k, lo, hi) { return ls.reduce(function (s, c) { return s + (c.price > (lo || 0) && c.price < (hi || 1e9) ? c[k] / c.price : 0); }, 0); }

test('new open interest opens one long and one short: the same coins on both sides, all of them placed', function () {
    var ls = model([bar(100, 100.5, 100.2, 1000, 1100)].concat(flat(0)).concat([bar(100.2, 100.2, 100.2, 1100), bar(100.2, 100.2, 100.2, 1100)]));
    assert.ok(Math.abs(sum(ls, 'L') - 100) < 1, String(sum(ls, 'L'))); assert.ok(Math.abs(sum(ls, 'S') - 100) < 1);
    assert.ok(ls.every(function (c) { return c.price < 100.2 ? !c.S : !c.L; }), 'longs under the price, shorts over it');
});
test('a later candle clears exactly the part of a level it reached', function () {
    var open = bar(99, 101, 100, 1000, 1100), d = LM.dist[2];               // entries spread over 99-101
    var before = model([open, bar(100, 100, 100, 1100), bar(100, 100, 100, 1100)]);
    var after = model([open, bar(100 * (1 - d), 100, 100, 1100), bar(100, 100, 100, 1100)]);   // down to the middle of that band
    var band = [99 * (1 - d) * 0.998, 101 * (1 - d) * 1.002], b0 = sum(before, 'L', band[0], band[1]), b1 = sum(after, 'L', band[0], band[1]);
    assert.ok(b1 > b0 * 0.35 && b1 < b0 * 0.65, b1 + ' of ' + b0);
    assert.equal(sum(after, 'L', 100 * (1 - d) * 1.002, 1e9), 0, 'nothing left above the low');
    assert.ok(Math.abs(sum(after, 'S') - sum(before, 'S')) < 1e-6, 'the shorts were not reached');
});
test('falling open interest and churned volume shrink what was opened before them', function () {
    var o = bar(100, 100, 100, 1000, 1100), a = sum(model([o, bar(100, 100, 100, 1100), bar(100, 100, 100, 1100)]), 'L');
    var c = sum(model([o, bar(100, 100, 100, 1100, 550), bar(100, 100, 100, 550)]), 'L');
    assert.ok(Math.abs(c / a - 0.5) < 0.01, 'half the open interest closed: half is left');
    if (LM.churn > 0) {
        var k = model([o, bar(100, 100, 100, 1100, 1100, 1100), bar(100, 100, 100, 1100)]);
        assert.ok(Math.abs(sum(k, 'L') - (100 * (1 - LM.churn) + 1100 * LM.churn)) < 1, 'the replaced share is opened again at the new price');
    }
});
test('the one pass equals stepping through every candle', function () {
    var seed = 5, r = function () { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }, bars = [], p = 100, oi = 1000, i, j, z;
    for (i = 0; i < 200; i++) { var q = p * Math.exp((r() - 0.5) * 0.02), a = oi; oi *= 1 + (r() - 0.5) * 0.02; bars.push(bar(Math.min(p, q) * 0.997, Math.max(p, q) * 1.003, q, a, oi, 200)); p = q; }
    var want = { L: 0, S: 0 }, side = { L: -1, S: 1 }, Q = 400;
    bars.forEach(function (b, i) {
        LM.dist.forEach(function (d, j) {
            var m = (Math.max(0, b.b - b.a) + LM.churn * b.v) * LM.share[j], lo = b.c, hi = b.c;
            for (z = i + 1; z < bars.length; z++) { var k = bars[z]; m *= 1 - (Math.max(0, k.a - k.b) + LM.churn * k.v) / k.a; lo = Math.min(lo, k.l); hi = Math.max(hi, k.h); }
            for (var s = 0; s < Q; s++) { var e = b.l * Math.pow(b.h / b.l, (s + 0.5) / Q); if (e * (1 - d) < lo) want.L += m / Q; if (e * (1 + d) > hi) want.S += m / Q; }
        });
    });
    var ls = model(bars);
    ['L', 'S'].forEach(function (k) { assert.ok(Math.abs(sum(ls, k) / want[k] - 1) < 0.01, k + ' ' + sum(ls, k) + ' ' + want[k]); });
});
test('no data, or a coin without open interest: nothing is drawn', function () {
    assert.equal(model([]).length, 0);
    assert.equal(model([bar(1, 1, 1, 0), bar(1, 1, 1, 0), bar(1, 1, 1, 0), bar(1, 1, 1, 0)]).length, 0);
});
