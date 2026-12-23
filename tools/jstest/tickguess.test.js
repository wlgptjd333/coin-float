// The footprint's price step (orderflow.js tickFor): a failed exchangeInfo uses a guessed step for the session only and
// asks again later; a step made from the exchange's tick is stored for good as before.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function ctx(bridge, page) {
    var src = load.read('orderflow.js');
    var a = src.indexOf('// A failed exchangeInfo used'), b = src.indexOf('var visHook = null;', a);
    var nice = /^var NICE = .*$/m.exec(src)[0];
    var now = 1767000000000, store = {}, asks = [], fail = true;
    page = page || {};
    var c = {
        localStorage: { removeItem: function (k) { delete page[k]; } },
        Math: Math, Promise: Promise, Error: Error,
        window: bridge ? { AndroidBridge: bridge } : {},
        Date: { now: function () { return now; } },
        FAPI: 'https://fapi.binance.com',
        LS: { get: function (k, d) { return k in store ? JSON.parse(store[k]) : d; }, set: function (k, v) { store[k] = JSON.stringify(v); } },
        getJson: function (url) {
            asks.push(url);
            return fail ? Promise.reject(new Error('timeout')) : Promise.resolve({ symbols: [
                { symbol: 'BTCUSDT', filters: [{ filterType: 'LOT_SIZE', stepSize: '0.001' }, { filterType: 'PRICE_FILTER', tickSize: '0.10' }] },
                { symbol: 'ETHUSDT', filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.01' }] }] });
        },
        CF: { precision: function () { return 2; }, candles: function () { return [{ close: 100000 }]; } }
    };
    vm.createContext(c);
    vm.runInContext(nice + '\n' + src.slice(a, b), c);
    return { c: c, store: store, page: page, asks: asks, ok: function () { fail = false; }, tick: function (ms) { now += ms; } };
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

test('one exchangeInfo for every coin: the ticks of all contracts are kept on the device for a day', async function () {
    var m = ctx(); m.ok();
    var both = await Promise.all([m.c.tickFor('BTCUSDT'), m.c.tickFor('ETHUSDT')]);
    assert.equal(m.asks.length, 1, 'two coins at once share one request');
    assert.equal(m.asks[0], 'https://fapi.binance.com/fapi/v1/exchangeInfo', 'no ?symbol=: futures ignores it and sends the whole list');
    assert.equal(both[0], 2);
    assert.ok(both[1] > 0);
    assert.deepEqual(JSON.parse(m.store.ofTicks).m, { BTCUSDT: '0.10', ETHUSDT: '0.01' });
    delete m.store.ofBin;
    m.tick(3600000);
    assert.equal(await m.c.tickFor('ETHUSDT'), both[1], 'the same step from the kept tick');
    assert.equal(m.asks.length, 1, 'a new coin within the day does not download the list again');
    delete m.store.ofBin;
    m.tick(24 * 3600000);
    await m.c.tickFor('BTCUSDT');
    assert.equal(m.asks.length, 2, 'a day-old list is asked for again');
});

test('a coin the kept list lacks: guessed, asked again only once the list is 10 minutes old', async function () {
    var m = ctx(); m.ok();
    await m.c.tickFor('BTCUSDT');
    assert.equal(m.asks.length, 1);
    var g = await m.c.tickFor('NEWUSDT');
    assert.ok(g > 0);
    assert.equal(m.asks.length, 1, 'a fresh list is not asked for again at once');
    assert.equal(JSON.parse(m.store.ofBin).NEWUSDT, undefined, 'the guess is not stored');
    m.tick(11 * 60000);
    await m.c.tickFor('NEWUSDT');
    assert.equal(m.asks.length, 2, 'asked again later (listed since)');
});

test('a failed list is not kept and a later call asks again', async function () {
    var m = ctx();
    await m.c.tickFor('BTCUSDT');
    assert.equal(m.store.ofTicks, undefined);
    m.ok(); m.tick(11 * 60000);
    assert.equal(await m.c.tickFor('BTCUSDT'), 2);
    assert.equal(m.asks.length, 2);
});

test('in the app the tick comes from the app: no exchangeInfo download, the same step', async function () {
    var asked = [];
    var m = ctx({ binanceTick: function (s) { asked.push(s); return { BTCUSDT: '0.10', ETHUSDT: '0.01' }[s] || ''; } });
    m.ok();
    assert.equal(await m.c.tickFor('BTCUSDT'), 2, 'the same step as from the downloaded list');
    delete m.store.ofBin;
    assert.equal(await m.c.tickFor('BTCUSDT'), 2);
    assert.deepEqual(asked, ['BTCUSDT', 'BTCUSDT']);
    assert.equal(m.asks.length, 0, 'no exchangeInfo request');
    assert.equal(m.store.ofTicks, undefined, 'nothing kept on the page');
    var web = ctx(); web.ok();
    assert.equal(await web.c.tickFor('ETHUSDT'), await m.c.tickFor('ETHUSDT'), 'app and web give the same step');
    assert.equal(m.asks.length, 0);
});

test('a contract the app does not list (or an old app without the call): as on the web', async function () {
    var m = ctx({ binanceTick: function () { return ''; } }); m.ok();
    assert.equal(await m.c.tickFor('BTCUSDT'), 2);
    assert.equal(m.asks.length, 1, 'asked the exchange');
    var old = ctx({ sysDark: function () { return '1'; } }); old.ok();
    assert.equal(await old.c.tickFor('BTCUSDT'), 2);
    assert.equal(old.asks.length, 1);
    var broken = ctx({ binanceTick: function () { throw new Error('bridge gone'); } }); broken.ok();
    assert.equal(await broken.c.tickFor('BTCUSDT'), 2);
    assert.equal(broken.asks.length, 1);
});

test('in the app the ticks map is not kept on the page: an old copy is dropped, a downloaded one lives for the session', async function () {
    var old = { 'cf.ofTicks': '{"at":1,"m":{}}', 'cf.ofBin': '{}' };
    var m = ctx({ binanceTick: function () { return ''; } }, old); m.ok();
    assert.equal(old['cf.ofTicks'], undefined, 'the old copy is gone');
    assert.equal(old['cf.ofBin'], '{}', 'nothing else touched');
    assert.equal(await m.c.tickFor('BTCUSDT'), 2);
    assert.equal(m.store.ofTicks, undefined, 'not written back');
    m.tick(60000);
    assert.ok(await m.c.tickFor('ETHUSDT') > 0);
    assert.equal(m.asks.length, 1, 'the downloaded map is used for the next coin');
    var web = { 'cf.ofTicks': '{"at":1,"m":{}}' };
    ctx(null, web);
    assert.equal(web['cf.ofTicks'], '{"at":1,"m":{}}', 'the web keeps its copy');
});
