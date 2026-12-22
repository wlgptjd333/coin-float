// The footprint's price step (orderflow.js tickFor): a failed exchangeInfo uses a guessed step for the session only and
// asks again later; a step made from the exchange's tick is stored for good as before.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function ctx() {
    var src = load.read('orderflow.js');
    var a = src.indexOf('// A failed exchangeInfo used'), b = src.indexOf('var visHook = null;', a);
    var nice = /^var NICE = .*$/m.exec(src)[0];
    var now = 1767000000000, store = {}, asks = [], fail = true;
    var c = {
        Math: Math, Promise: Promise, Error: Error,
        Date: { now: function () { return now; } },
        FAPI: 'https://fapi.binance.com',
        LS: { get: function (k, d) { return k in store ? JSON.parse(store[k]) : d; }, set: function (k, v) { store[k] = JSON.stringify(v); } },
        getJson: function (url) {
            asks.push(url);
            return fail ? Promise.reject(new Error('timeout')) : Promise.resolve({ symbols: [{ symbol: 'BTCUSDT', filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.10' }] }] });
        },
        CF: { precision: function () { return 2; }, candles: function () { return [{ close: 100000 }]; } }
    };
    vm.createContext(c);
    vm.runInContext(nice + '\n' + src.slice(a, b), c);
    return { c: c, store: store, asks: asks, ok: function () { fail = false; }, tick: function (ms) { now += ms; } };
}

test('a failed exchangeInfo is not stored: the same guess for the session, the exchange asked again later', async function () {
    var m = ctx();
    var g1 = await m.c.tickFor('BTCUSDT');
    assert.ok(g1 > 0);
    assert.equal(m.store.ofBin, undefined, 'the guess is not stored');
    var g2 = await m.c.tickFor('BTCUSDT');
    assert.equal(g2, g1);
    assert.equal(m.asks.length, 1, 'not asked again at once');
    m.tick(11 * 60000);
    var g3 = await m.c.tickFor('BTCUSDT');
    assert.equal(m.asks.length, 2, 'asked again later');
    assert.equal(g3, g1, 'still failing: the same guess');
    m.ok(); m.tick(11 * 60000);
    var real = await m.c.tickFor('BTCUSDT');
    assert.equal(real, 2, 'BTC: 0.1 tick x 20 near 0.002 % of the price');
    assert.deepEqual(JSON.parse(m.store.ofBin), { BTCUSDT: 2 });
    await m.c.tickFor('BTCUSDT');
    assert.equal(m.asks.length, 3, 'a stored step is not asked again');
});

test('a coin whose step is stored keeps it without asking', async function () {
    var m = ctx();
    m.store.ofBin = JSON.stringify({ BTCUSDT: 5 });
    assert.equal(await m.c.tickFor('BTCUSDT'), 5);
    assert.equal(m.asks.length, 0);
});
