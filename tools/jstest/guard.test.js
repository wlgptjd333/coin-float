// The 4h guard ticker (pro.js): one download per 4h candle, also for a coin with too few candles for any signal.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), vm = require('vm');

function load(env) {
    var noop = function () {};
    var CF = {
        chart: {}, LW: {}, LS: { get: function (k, d) { return d; }, set: noop }, C: {},
        defineSettings: noop, registerSub: noop, registerFeature: noop, onData: noop,
        symbol: function () { return env.sym; }, candles: function () { return [{ close: 1 }]; }, active: function () { return true; },
        showTicker: function (item) { env.shown = item; }, clearTicker: function () { env.shown = null; env.cleared++; }
    };
    var ctx = {
        window: { CF: CF, __flow: {}, __of: {} }, document: { hidden: false, getElementById: function () { return null; } },
        setInterval: noop, setTimeout: noop, clearTimeout: noop, Math: Math, JSON: JSON, Promise: Promise, Date: env.Date,
        fetch: function () { env.calls++; var r = env.rows(); return Promise.resolve({ ok: true, json: function () { return r; } }); }
    };
    // the chart's request helpers (CF.fetch / CF.json, chart.js) go through the context's fetch here
    CF.fetch = function (u, o, read) { return ctx.fetch(u, o).then(function (r) { return read ? read(r) : r; }); };
    CF.json = function (u, o) { return CF.fetch(u, o, function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }); };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'pro.js'), 'utf8'), ctx);
    return ctx.window.__pro;
}

test('a coin with fewer than 60 4h candles is not downloaded again at every candle open', async function () {
    var H4 = 4 * 3600000, clock = Date.UTC(2026, 0, 5, 1, 0);
    var env = {
        sym: 'NEWUSDT', calls: 0, cleared: 0, shown: { id: 'old coin' },
        Date: { now: function () { return clock; } },
        rows: function () {                                                // 30 candles, the last one forming (index 6: close time)
            var out = [], cur = Math.floor(clock / H4) * H4;
            for (var i = 29; i >= 0; i--) { var t = cur - i * H4; out.push([t, '1', '1.1', '0.9', '1', '10', t + H4 - 1, '10', 0, '5']); }
            return out;
        }
    };
    var P = load(env), tick = function () { return new Promise(function (r) { setImmediate(r); }); };
    P.scanGuardTicker(); await tick();
    assert.equal(env.calls, 1);
    assert.equal(env.shown, null, 'the last coin\'s warning is taken down');
    for (var m = 0; m < 20; m++) { clock += 5 * 60000; P.scanGuardTicker(); await tick(); }   // 01:05 ... 02:40
    assert.equal(env.calls, 1, 'kept until the 00:00 candle closes');
    clock = Date.UTC(2026, 0, 5, 4, 1); P.scanGuardTicker(); await tick();
    assert.equal(env.calls, 2);
});
