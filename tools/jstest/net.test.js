// The chart's network layer (chart.js "Data" section): request time limits, the websocket stream's batched
// subscriptions, its reconnect back-off and its watchdog. Pieces of chart.js run in a sandbox with fake fetch / sockets.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function slice(start, end) {
    var src = load.read('chart.js'), a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found in chart.js: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}

// ---- request time limits ------------------------------------------------------------------------------------------
function net(fakeFetch) {
    var ctx = { fetch: fakeFetch, AbortController: AbortController, setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, Object: Object, Error: Error };
    vm.createContext(ctx);
    vm.runInContext(slice('// ---- REST requests', '// ---- Hyperliquid') + '\nthis.netFetch = netFetch; this.netJson = netJson;', ctx);
    return ctx;
}
function never() { return new Promise(function () {}); }

test('a request that never answers fails after its time limit and is aborted', async function () {
    var signal = null;
    var n = net(function (url, o) { signal = o.signal; return never(); });
    await assert.rejects(n.netJson('https://x/a', null, 30), /timeout/);
    assert.equal(signal.aborted, true);
});

test('a body that never finishes downloading fails too (the limit covers reading it)', async function () {
    var n = net(function () { return Promise.resolve({ ok: true, status: 200, json: never }); });
    await assert.rejects(n.netJson('https://x/a', null, 30), /timeout/);
});

test('answers pass through; a refusal keeps its status for the callers', async function () {
    var n = net(function (url) { return Promise.resolve(/bad/.test(url) ? { ok: false, status: 451 } : { ok: true, status: 200, json: function () { return Promise.resolve([1, 2]); } }); });
    assert.deepEqual(await n.netJson('https://x/good', null, 1000), [1, 2]);
    await assert.rejects(n.netJson('https://x/bad', null, 1000), function (e) { return e.status === 451 && /451/.test(e.message); });
    var opt = { method: 'POST', body: '{}' }, seen = null;
    var m = net(function (url, o) { seen = o; return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({}); } }); });
    await m.netJson('https://x/p', opt, 1000);
    assert.equal(seen.method, 'POST'); assert.equal(seen.body, '{}'); assert.ok(seen.signal);
    assert.equal(opt.signal, undefined);                              // the caller's options are not changed
});

// ---- Binance's rate limit -----------------------------------------------------------------------------------------
test('after a 418 from Binance its host is not asked again until Retry-After has passed; other hosts still are', async function () {
    var calls = [], status = 418;
    var n = net(function (url) {
        calls.push(url);
        return Promise.resolve({ ok: status === 200, status: status, headers: { get: function (h) { return h === 'retry-after' ? '120' : null; } }, json: function () { return Promise.resolve([]); } });
    });
    await assert.rejects(n.netJson('https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT', null, 1000), /418/);
    status = 200;
    await assert.rejects(n.netJson('https://fapi.binance.com/fapi/v1/depth?symbol=BTCUSDT', null, 1000), function (e) { return e.status === 429; });
    assert.equal(calls.length, 1);                                    // the second never left the phone
    var w = vm.runInContext('netWait("https://fapi.binance.com/x")', n);
    assert.ok(w > 118000 && w <= 120000, String(w));
    assert.deepEqual(await n.netJson('https://api.binance.com/api/v3/klines', null, 1000), []);    // spot has its own limit
    assert.deepEqual(await n.netJson('https://www.okx.com/api/v5/x', null, 1000), []);
    vm.runInContext('NET.until["fapi.binance.com"] = Date.now() - 1', n);                          // the wait is over
    assert.deepEqual(await n.netJson('https://fapi.binance.com/fapi/v1/depth?symbol=BTCUSDT', null, 1000), []);
});

test('a 429 without a readable Retry-After waits 30 s; a 429 from another exchange changes nothing', async function () {
    var n = net(function () { return Promise.resolve({ ok: false, status: 429, headers: { get: function () { return null; } } }); });
    await assert.rejects(n.netJson('https://fapi.binance.com/a', null, 1000), /429/);
    var w = vm.runInContext('netWait("https://fapi.binance.com/b")', n);
    assert.ok(w > 29000 && w <= 30000, String(w));
    await assert.rejects(n.netJson('https://api.bybit.com/a', null, 1000), /429/);
    assert.equal(vm.runInContext('netWait("https://api.bybit.com/b")', n), 0);
});
