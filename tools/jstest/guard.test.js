// The 4h guard ticker (pro.js): one download per 4h candle, also for a coin with too few candles for any signal.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), vm = require('vm');

function load(env) {
    var noop = function () {};
    var CF = {
        chart: {}, LW: {}, LS: { get: function (k, d) { return d; }, set: noop }, C: {},
        defineSettings: noop, registerSub: noop, registerFeature: noop, onData: noop,
        symbol: function () { return env.sym; }, candles: function () { return env.candles || [{ close: 1 }]; }, active: function () { return true; },
        shown: function () { return env.onScreen !== false; },
        showTicker: function (item) { env.shown = item; }, clearTicker: function () { env.shown = null; env.cleared++; }
    };
    var ctx = {
        window: { CF: CF, __flow: {}, __of: {} }, document: { hidden: false, getElementById: function () { return null; } },
        setInterval: noop, setTimeout: noop, clearTimeout: noop, Math: Math, JSON: JSON, Promise: Promise, Date: env.Date,
        fetch: function () { if (env.fetchImpl) return env.fetchImpl(); env.calls++; var r = env.rows(); return Promise.resolve({ ok: true, json: function () { return r; } }); }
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

test('the EMA200 side of a 4h volume candle is read against the live price, not a replay\'s or the last coin\'s', function () {
    var clock = Date.UTC(2026, 0, 5, 1, 0), H4 = 4 * 3600000;
    var env = { sym: 'BTCUSDT', calls: 0, cleared: 0, shown: null, candles: [{ close: 150 }], onScreen: false, Date: { now: function () { return clock; } }, rows: function () { return []; } };
    var P = load(env);
    P.guardKeep('BTCUSDT', { k4: [[0, '1', '1', '1', '1', '1', clock + H4]], at: clock,
        g: { ema200_4h: 100, bigVol4h: { dir: 1, vRatio: 5, t: clock - H4 } } });
    P.scanGuardTicker();                                              // replay at 150, live price below the EMA
    assert.equal(env.shown, null, 'nothing is put up from the replay\'s price');
    assert.equal(env.calls, 0);
    env.onScreen = true; env.candles = [{ close: 90 }];
    P.scanGuardTicker();
    assert.equal(env.shown, null, 'live 90 is under the EMA: no 양봉 warning');
    assert.equal(env.cleared, 1);
    env.candles = [{ close: 120 }];
    P.scanGuardTicker();
    assert.ok(env.shown && /EMA200 상단/.test(env.shown.text), 'live 120 is over it');
});

test('one download at a time, and a failed one is not asked again at every candle open', async function () {
    var clock = Date.UTC(2026, 0, 5, 1, 0), H4 = 4 * 3600000, mode = 'hang', hold = [];
    var env = {
        sym: 'BTCUSDT', calls: 0, cleared: 0, shown: null, Date: { now: function () { return clock; } },
        rows: function () { var cur = Math.floor(clock / H4) * H4; return [[cur, '1', '1.1', '0.9', '1', '10', cur + H4 - 1, '10', 0, '5']]; }
    };
    var P = load(env), tick = function () { return new Promise(function (r) { setImmediate(r); }); };
    // the exchange: first an answer still on its way, then a failure, then an answer
    env.fetchImpl = function () {
        env.calls++;
        if (mode === 'hang') return new Promise(function (res) { hold.push(res); });
        if (mode === 'fail') return Promise.resolve({ ok: false, status: 503, json: function () { return null; } });
        var r = env.rows(); return Promise.resolve({ ok: true, json: function () { return r; } });
    };
    P.scanGuardTicker(); clock += 60000; P.scanGuardTicker(); await tick();
    assert.equal(env.calls, 1, 'the answer on its way is not asked for again');
    mode = 'fail'; hold[0]({ ok: false, status: 503, json: function () { return null; } }); await tick(); await tick();
    clock += 60000; P.scanGuardTicker(); await tick();
    assert.equal(env.calls, 1, 'a minute after a failure: not yet');
    clock += 31000; mode = 'ok'; P.scanGuardTicker(); await tick(); await tick();
    assert.equal(env.calls, 2, 'asked again after the wait');
    clock += 60000; P.scanGuardTicker(); await tick();
    assert.equal(env.calls, 2, 'kept until its 4h candle closes');
});
