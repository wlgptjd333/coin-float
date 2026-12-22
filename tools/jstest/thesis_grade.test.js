// 내 예측 (pro.js): open theses are graded against Binance candles when the tab is drawn, and the tab is drawn again
// after each grading. Every grading counted as a change, so the redraw graded again: two requests per open thesis,
// over and over, for as long as the tab stayed open.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function tick() { return new Promise(function (r) { setImmediate(r); }); }
function gradeCtx(theses) {
    var src = load.read('pro.js'), a = src.indexOf('function loadTheses()'), b = src.indexOf('var briefCache = {}', a);
    if (a < 0 || b < 0) throw new Error('marker not found in pro.js');
    var store = { theses: theses }, gets = [];
    var ctx = {
        Date: Date, Math: Math, Promise: Promise, Array: Array, String: String, JSON: JSON,
        FAPI: 'https://fapi.binance.com', thesisGradeBusy: false,
        LS: { get: function (k, d) { return k in store ? JSON.parse(JSON.stringify(store[k])) : d; }, set: function (k, v) { store[k] = JSON.parse(JSON.stringify(v)); } },
        soft: function (p) { return p.catch(function () { return null; }); },
        getJson: function (u) {
            gets.push(u);
            var q = new URL(u), st = +q.searchParams.get('startTime'), step = q.searchParams.get('interval') === '1m' ? 60000 : 900000, rows = [];
            for (var t = st; t < Date.now() && rows.length < 100; t += step) rows.push([t, '100', '101', '99', '100.5', '1', t + step - 1]);
            return Promise.resolve(rows);
        }
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.grade = gradeTheses;', ctx);
    return { grade: ctx.grade, gets: gets, store: store };
}

test('the redraw after grading does not grade the same thesis again', async function () {
    var at = Date.now() - 2 * 3600000;
    var m = gradeCtx([{ id: 'a', sym: 'BTCUSDT', dir: 'long', px: 100, atr: 5, at: at, r1h: null, r4h: null, r24h: null, hit: 0, done: false }]);
    var redraws = 0;
    function draw() { redraws++; if (redraws < 50) m.grade(draw); }       // what renderBrief does on the 내 예측 tab
    draw();
    for (var i = 0; i < 30; i++) await tick();
    assert.equal(m.gets.length, 2, 'one round (15m + 1m candles), not a request loop: ' + m.gets.length);
    assert.ok(m.store.theses[0].r1h != null, 'the 1 hour result is stored');
    assert.ok(redraws <= 2, 'redrawn once with the result: ' + redraws);
});

test('a grading that finds nothing new does not redraw', async function () {
    var at = Date.now() - 2 * 3600000;
    var m = gradeCtx([{ id: 'b', sym: 'ETHUSDT', dir: 'short', px: 100, atr: 5, at: at, r1h: null, r4h: null, r24h: null, hit: 0, done: false }]);
    m.grade(); for (var i = 0; i < 10; i++) await tick();
    var first = JSON.stringify(m.store.theses);
    var m2 = gradeCtx(JSON.parse(first)), redrawn = 0;
    m2.grade(function () { redrawn++; }); for (var j = 0; j < 10; j++) await tick();
    assert.equal(m2.gets.length, 2);
    assert.equal(redrawn, 0, 'same values as stored: no redraw');
});
