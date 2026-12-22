// Settings values as the chart reads them (chart.js fieldValue): a value typed into a number field comes back usable.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function fields() {
    var src = load.read('chart.js'), a = src.indexOf('function clampN('), b = src.indexOf('function S(key)', a);
    assert.ok(a >= 0 && b > a, 'markers in chart.js');
    var ctx = { PALETTE: ['#2962FF'], HEX: /^#[0-9a-fA-F]{6}$/, Math: Math };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.__fv = fieldValue;', ctx);
    return ctx.__fv;
}

test('a whole-number field keeps whole numbers: a typed 20.5 period is 20 or 21, never 20.5', function () {
    var fv = fields(), period = { k: 'period', t: 'num', def: 20, min: 2, max: 200, step: 1 };
    var v = fv(period, 20.5);
    assert.equal(v % 1, 0, 'whole: ' + v);
    assert.equal(fv(period, 7.2), 7);
    assert.equal(fv(period, 999), 200, 'still capped');
    assert.equal(fv(period, 1.4), 2, 'still floored at the minimum');
    // a decimal field keeps its decimals
    assert.equal(fv({ k: 'mult', t: 'num', def: 2, min: 0.5, max: 5, step: 0.1 }, 2.35), 2.35);
    assert.equal(fv({ k: 'w', t: 'range', def: 1, min: 0.5, max: 3, step: 0.5 }, 1.5), 1.5);
});

test('every indicator still computes after a decimal was typed into a period field', function () {
    var fv = fields(), num = function (v, min, max) { return fv({ t: 'num', def: v, min: min, max: max, step: 1 }, v + 0.5); };
    var settings = {
        ma: { lines: [{ p: 5, t: 'sma', on: true }] }, ema: { lines: [{ p: 10, t: 'ema', on: true }] },
        boll: { period: num(20, 2, 200), mult: 2 },
        rsi: { period: num(14, 2, 100), maOn: true, maLen: num(5, 2, 100), maType: 'sma' },
        macd: { fast: num(12, 2, 100), slow: num(26, 3, 200), signal: num(9, 2, 100), oscType: 'sma', sigType: 'sma' },
        cvd: { reset: 'day', unit: 'coin', xex: false }, vol: { maOn: true, maLen: num(20, 2, 200) },
        vwap: { anchor: 'day', m1: 1, m2: 2 }, st: { period: num(10, 1, 100), factor: 3 }
    };
    var rows = [];
    for (var i = 0; i < 120; i++) rows.push({ time: i * 900, open: 100, high: 102 + (i % 3), low: 98, close: 100 + 3 * Math.sin(i / 5), volume: 5 + (i % 4), buy: 2 });
    var D = load.indicators(settings).run(rows), last = rows.length - 1;
    ['bMid', 'bUp', 'rsi', 'rsiMa', 'macd', 'sig', 'volMa', 'atr'].forEach(function (k) {
        assert.ok(typeof D[k][last] === 'number' && isFinite(D[k][last]), k + ' at the last candle: ' + D[k][last]);
    });
});
