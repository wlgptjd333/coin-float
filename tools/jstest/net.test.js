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
