// The large-trade bubbles' automatic size line (flow.js): top 0.1 % by default, top 0.5 % on "auto5", a floor, and
// the 0.5 % line standing in until there are enough orders for 0.1 % to mean anything.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function bigCode() {
    var src = load.read('flow.js');
    var a = src.indexOf('var big = {'), b = src.indexOf('// one buy and one sell bubble per candle', a);
    if (a < 0 || b < 0) throw new Error('marker not found in flow.js');
    var ctx = { Float64Array: Float64Array, Math: Math };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.__big = big; this.__upd = updateThreshold; this.__lim = bigLimit;', ctx);
    return { big: ctx.__big, update: ctx.__upd, limit: ctx.__lim };
}
function feed(m, sizes) {
    sizes.forEach(function (usd) { m.big.recent[m.big.pos] = usd; m.big.pos = (m.big.pos + 1) % m.big.recent.length; if (m.big.filled < m.big.recent.length) m.big.filled++; });
    m.update();
}
var auto = { mode: 'auto', floor: 30000 }, auto5 = { mode: 'auto5', floor: 30000 }, fixed = { mode: 'fixed', fixed: 100000, floor: 30000 };

test('top 0.1 % once 1,000 orders are in, top 0.5 % on auto5', function () {
    var m = bigCode(), s = [];
    for (var i = 1; i <= 10000; i++) s.push(i * 100);              // $100 .. $1,000,000, evenly
    feed(m, s);
    assert.equal(m.limit(auto), 999100);                           // 10,000 * 0.999 → the 9,991st smallest
    assert.equal(m.limit(auto5), 995100);
    assert.equal(m.limit(fixed), 100000);
});

test('the 0.5 % line stands in below 1,000 orders', function () {
    var m = bigCode(), s = [];
    for (var i = 1; i <= 500; i++) s.push(i * 1000);
    feed(m, s);
    assert.equal(m.limit(auto), m.limit(auto5));
    assert.ok(m.big.thrReady);
});

test('the floor holds in a quiet market', function () {
    var m = bigCode(), s = [];
    for (var i = 0; i < 2000; i++) s.push(500);
    feed(m, s);
    assert.equal(m.limit(auto), 30000);
});
