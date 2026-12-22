// pro.js "내 예측": the price a prediction is recorded at, and how it is graded.
'use strict';
var test = require('node:test'), assert = require('node:assert'), vm = require('vm'), load = require('./load.js');
var Q = 900000, M = 60000;

function setup(o) {
    var src = load.read('pro.js'), a = src.indexOf('function loadTheses('), b = src.indexOf('var briefCache', a);
    assert.ok(a > 0 && b > a, 'thesis code not found in pro.js');
    var store = o.list || [], ctx = {
        LS: { get: function () { return JSON.parse(JSON.stringify(store)); }, set: function (k, v) { store = JSON.parse(JSON.stringify(v)); } },
        CF: { _rp: { active: function () { return !!o.replay; } }, candles: function () { return o.candles || []; }, symbol: function () { return o.symbol || 'BTCUSDT'; }, interval: function () { return '15m'; }, toast: function () {} },
        FAPI: '', curAtr: function (p) { return p * 0.015; }, soft: function (p) { return p.catch(function () { return null; }); },
        getJson: function (u) { return /interval=1m/.test(u) ? (o.mins ? Promise.resolve(o.mins) : Promise.reject(new Error('down'))) : Promise.resolve(o.rows); }
    };
    vm.createContext(ctx);
    vm.runInContext('var thesisGradeBusy = false;\n' + src.slice(a, b), ctx);
    return { add: ctx.addThesis, result: ctx.thesisResult, get list() { return store; },
        grade: function () { ctx.gradeTheses(); return new Promise(function (r) { setTimeout(function () { r(store[0]); }, 20); }); } };
}
var bar = function (t, len, hi, lo, cl) { return [t, cl, hi, lo, cl, 0, t + len - 1]; };
var day = Math.floor((Date.now() - 26 * 3600000) / Q) * Q, at = day + 5 * M + 20000;
function thesis(dir) { return { id: 'a', sym: 'BTCUSDT', dir: dir, px: 100, atr: 1, at: at, r1h: null, r4h: null, r24h: null, hit: 0, done: false }; }
// the entry candle spans 98..102; one later candle dips to 98.5; then flat
function rows() { var r = []; for (var k = 0; k < 100; k++) r.push(k === 0 ? bar(day, Q, 102, 98, 100) : k === 1 ? bar(day + Q, Q, 100, 98.5, 100) : bar(day + k * Q, Q, 100.5, 99.5, 100.4)); return r; }

test('a move right after the entry counts', async function () {
    var mins = [bar(day + 6 * M, M, 101.5, 100, 101)];
    assert.equal((await setup({ list: [thesis('long')], rows: rows(), mins: mins }).grade()).hit, 1);
    assert.equal((await setup({ list: [thesis('short')], rows: rows(), mins: mins }).grade()).hit, -1);
});
test('minutes before the entry never count', async function () {
    var mins = [bar(day + 4 * M, M, 102, 100, 101), bar(day + 6 * M, M, 100.2, 99.8, 100)];
    assert.equal((await setup({ list: [thesis('long')], rows: rows(), mins: mins }).grade()).hit, -1);
});
test('without the 1m candles the grading waits', async function () {
    var t = await setup({ list: [thesis('long')], rows: rows() }).grade();
    assert.equal(t.hit, 0); assert.equal(t.done, false);
});
test('a prediction is recorded at the live price, not the briefing\'s', function () {
    var d = { sym: 'BTCUSDT', price: 100, atr15: 1 };
    var s = setup({ candles: [{ close: 103 }] }); s.add(d, 'long');
    assert.equal(s.list[0].px, 103);
    var other = setup({ candles: [{ close: 3000 }], symbol: 'ETHUSDT' }); other.add(d, 'long');
    assert.equal(other.list[0].px, 100);
    var rp = setup({ candles: [{ close: 50 }], replay: true }); rp.add(d, 'long');
    assert.equal(rp.list[0].px, 100);
});
test('a long that dips first and is up after 24 hours is right, a short is wrong', async function () {
    var mins = [bar(day + 6 * M, M, 100.2, 99.8, 100)];
    var l = setup({ list: [thesis('long')], rows: rows(), mins: mins }), t = await l.grade();
    assert.equal(t.hit, -1); assert.equal(t.done, true); assert.equal(l.result(t), 1);
    assert.equal(l.result(await setup({ list: [thesis('short')], rows: rows(), mins: mins }).grade()), -1);
    assert.equal(l.result(thesis('long')), 0);
});
