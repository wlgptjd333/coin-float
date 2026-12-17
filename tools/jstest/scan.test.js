// Coin scanner (scan.js): the candle cache top-up and one coin read through the edge meter.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var vm = require('vm'), load = require('./load');

function scan() {
    var CF = { defineSettings: function () {}, S: function () { return { n: '50', form: true }; } };
    var ctx = { window: { CF: CF }, Math: Math, JSON: JSON, Date: Date, Float64Array: Float64Array, Promise: Promise };
    vm.createContext(ctx);
    vm.runInContext(load.read('edge.js'), ctx);
    vm.runInContext(load.read('scan.js'), ctx);
    return { S: ctx.window.__scan, E: ctx.window.CF_EDGE };
}
var H = 3600000, STEP = 4 * H;
// a Binance kline row
function k(t, o, h, l, c, v, tb, step) { return [t, String(o), String(h), String(l), String(c), String(v), t + (step || STEP) - 1, '0', 0, String(tb), '0', '0']; }

test('a top-up keeps the stored candles, adds the new closed ones and leaves the forming one apart', function () {
    var S = scan().S, cached = [];
    for (var i = 0; i < 10; i++) cached.push([i * STEP, 1, 2, 0.5, 1.5, 10, 5]);
    var now = 11 * STEP + 1000;                                  // bar 10 has closed, bar 11 is forming
    var raw = [k(9 * STEP, 1, 2, 0.5, 1.6, 11, 6), k(10 * STEP, 1, 2, 0.5, 1.7, 12, 6), k(11 * STEP, 1, 2, 0.5, 1.8, 13, 6)];
    var m = S.merge(cached, raw, now, STEP);
    assert.equal(m.closed.length, 11);
    assert.equal(m.closed[9][4], 1.6, 'the exchange\'s copy of a stored candle wins');
    assert.equal(m.closed[10][0], 10 * STEP);
    assert.equal(m.forming[0], 11 * STEP);
    var kl = S.asKlines(m, STEP);
    assert.equal(kl.length, 12);
    assert.equal(kl[11][6], 12 * STEP - 1, 'the forming candle closes after now');
    assert.equal(kl[0][9], 5, 'taker buy volume in its Binance column');
});

test('a hole between the stored candles and the new ones asks for everything again', function () {
    var S = scan().S, cached = [[0, 1, 1, 1, 1, 1, 1], [STEP, 1, 1, 1, 1, 1, 1]];
    assert.equal(S.merge(cached, [k(5 * STEP, 1, 1, 1, 1, 1, 1)], 7 * STEP, STEP), null);
});

test('at most 498 closed candles are kept', function () {
    var S = scan().S, raw = [];
    for (var i = 0; i < 499; i++) raw.push(k(i * STEP, 1, 1, 1, 1, 1, 1));
    var m = S.merge(null, raw, 600 * STEP, STEP);
    assert.equal(m.closed.length, S.KEEP);
    assert.equal(m.forming, null);
});

test('a 4h close above the last 20 highs, on twice the volume, above EMA200 is listed as the measured breakout', function () {
    var x = scan(), S = x.S, rows = [], p = 100, t0 = Date.UTC(2026, 0, 1), n = 498, i;
    // a slow rise (price above its EMA200), then 25 quiet candles under 110, then the breakout on the last closed one
    for (i = 0; i < n - 26; i++) { p = 80 + 25 * i / (n - 26); rows.push(k(t0 + i * STEP, p, p * 1.004, p * 0.996, p * 1.001, 1000, 480)); }
    for (; i < n - 1; i++) rows.push(k(t0 + i * STEP, 105, 106, 104, 105 + (i % 2) * 0.5, 900, 450));
    rows.push(k(t0 + i * STEP, 105.5, 109, 105, 108.5, 2600, 1500));
    var now = t0 + n * STEP + 60000;
    rows.push(k(t0 + n * STEP, 108.5, 108.8, 108.2, 108.6, 50, 25));      // forming
    var r = S.readCoin({ sym: 'BTCUSDT' }, { '4h': rows }, now);
    var brk = r.hits.filter(function (h) { return h.k === 'brk20' && h.tf === '4h'; });
    assert.equal(brk.length, 1, JSON.stringify(r.hits.map(function (h) { return h.k; })));
    assert.equal(brk[0].barsAgo, 0);
    assert.equal(brk[0].ok, true, 'BTC is one of the backtest\'s coins');
    assert.ok(Math.abs(brk[0].since - (108.6 / 108.5 - 1) * 100) < 1e-9);
    assert.ok(brk[0].s.ok, 'only measured rows are listed');
    var alt = S.readCoin({ sym: 'PEPEUSDT' }, { '4h': rows }, now).hits[0];
    assert.equal(alt.ok, false, 'a coin outside the backtest is marked');
});
