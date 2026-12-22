// Answers that are already on the phone are used again instead of being downloaded again: one request for two features
// asking the same thing at once (chart.js netShared), the chart's own candles when they are the ones a feature needs
// (chart.js liveBars: Sell Climax's 1,500 hours, the liquidation map's 500).
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm'), fs = require('fs'), path = require('path');
var load = require('./load');

function slice(file, start, end) {
    var src = load.read(file), a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found in ' + file + ': ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
function tick() { return new Promise(function (r) { setImmediate(r); }); }

// ---- chart.js: shared requests and the chart's own candles ------------------------------------------------------------
function core(fakeFetch, now) {
    var ctx = { fetch: fakeFetch, AbortController: AbortController, setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, Object: Object, Error: Error,
                Date: { now: function () { return now.t; } }, Math: Math };
    vm.createContext(ctx);
    vm.runInContext(slice('chart.js', '// ---- REST requests', '// ---- Hyperliquid') +
        '\nvar candles = [], symbol = "BTCUSDT", interval = "1h", SEC = { "1m": 60, "1h": 3600, "1w": 604800 }, provisional = false, replay = false, loadedKey = "", freshAt = 0;' +
        '\nfunction rpActive() { return replay; }' +
        '\nthis.netShared = netShared; this.liveBars = liveBars; this.set = function (o) { Object.keys(o).forEach(function (k) { eval(k + " = o[k]"); }); };', ctx);
    return ctx;
}
function ok(v) { return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(v); } }); }

test('two features asking the same thing at the same moment share one request', async function () {
    var calls = 0, now = { t: 1e12 };
    var n = core(function () { calls++; return ok([{ a: 1 }]); }, now);
    var p1 = n.netShared('https://fapi.binance.com/oi', 5000), p2 = n.netShared('https://fapi.binance.com/oi', 5000);
    var r = await Promise.all([p1, p2]);
    assert.equal(calls, 1);
    assert.equal(r[0], r[1]);
    now.t += 3000; await n.netShared('https://fapi.binance.com/oi', 5000);
    assert.equal(calls, 1, 'right after: the same answer');
    now.t += 3000; await n.netShared('https://fapi.binance.com/oi', 5000);
    assert.equal(calls, 2, 'later: asked again');
    await n.netShared('https://fapi.binance.com/other', 5000);
    assert.equal(calls, 3, 'another request is its own');
});

test('a failed shared request is not kept: the next asker tries again', async function () {
    var calls = 0, now = { t: 1e12 };
    var n = core(function () { calls++; return calls === 1 ? Promise.resolve({ ok: false, status: 500 }) : ok([]); }, now);
    await assert.rejects(n.netShared('https://x/a', 5000), /500/);
    assert.deepEqual(await n.netShared('https://x/a', 5000), []);
    assert.equal(calls, 2);
});

test("the chart's own candles stand in for a request only when they are the exchange's, complete and current", function () {
    var H = 3600, now = { t: Date.UTC(2026, 11, 22, 9, 30) }, cur = Date.UTC(2026, 11, 22, 9) / 1000, cs = [];
    for (var i = 0; i < 1600; i++) cs.push({ time: cur - (1599 - i) * H });
    var n = core(function () { throw new Error('no request expected'); }, now);
    n.set({ candles: cs, loadedKey: 'BTCUSDT|1h', freshAt: now.t - 1000 });
    var got = n.liveBars('BTCUSDT', '1h', 1500);
    assert.equal(got.length, 1500);
    assert.equal(got[1499].time, cur, 'the last one is the hour forming now');
    assert.equal(n.liveBars('ETHUSDT', '1h', 1500), null, 'another coin');
    assert.equal(n.liveBars('BTCUSDT', '1m', 1500), null, 'another interval');
    assert.equal(n.liveBars('BTCUSDT', '1h', 1700), null, 'fewer loaded than needed');
    n.set({ provisional: true }); assert.equal(n.liveBars('BTCUSDT', '1h', 1500), null, 'the cached copy'); n.set({ provisional: false });
    n.set({ replay: true }); assert.equal(n.liveBars('BTCUSDT', '1h', 1500), null, 'a replay'); n.set({ replay: false });
    n.set({ freshAt: now.t - 120000 }); assert.equal(n.liveBars('BTCUSDT', '1h', 1500), null, 'not brought up to date lately (back from the background)');
    n.set({ freshAt: now.t - 1000 });
    now.t = Date.UTC(2026, 11, 22, 10, 0, 5);
    assert.equal(n.liveBars('BTCUSDT', '1h', 1500), null, 'the new hour has not come in yet');
    now.t = Date.UTC(2026, 11, 22, 9, 30);
    var gap = cs.slice(); gap.splice(1000, 1); n.set({ candles: gap });
    assert.equal(n.liveBars('BTCUSDT', '1h', 1500), null, 'an hour missing');
});

// ---- signals.js: Sell Climax from the chart's hours --------------------------------------------------------------------
test('Sell Climax on a 1h chart reads the chart\'s own 1,500 hours and downloads nothing', async function () {
    var calls = 0, clock = Date.UTC(2026, 0, 5, 10, 10), H = 3600, cur = Date.UTC(2026, 0, 5, 10) / 1000, cs = [], own = null;
    for (var i = 0; i < 1500; i++) cs.push({ time: cur - (1499 - i) * H, open: 100, high: 101, low: 99, close: 100, volume: 10, buy: 5, qv: 1000 });
    var noop = function () {};
    var CF = {
        C: {}, ind: {}, defineSettings: noop, onData: noop, legendItems: noop, scheduleLegend: noop, redrawNow: noop,
        S: function () { return { sc: true, len: 20, auto: true, low: true, high: false }; },
        candles: function () { return cs; }, secs: function () { return 3600; }, interval: function () { return '1h'; },
        symbol: function () { return 'BTCUSDT'; }, venue: function () { return 'bn'; }, nextOpen: function (t) { return t + 3600; },
        liveBars: function (s, iv, n) { return own && s === 'BTCUSDT' && iv === '1h' && n === 1500 ? own : null; },
        json: function () { calls++; return new Promise(function () {}); }
    };
    var ctx = { window: { CF: CF }, setInterval: noop, Math: Math, JSON: JSON, Date: { now: function () { return clock; } }, document: { hidden: false } };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(load.ASSETS, 'signals.js'), 'utf8'), ctx);
    var S = ctx.window.__sig;
    own = cs;
    S.scLoad(); await tick();
    assert.equal(calls, 0);
    assert.equal(S.sc.hours.length, 1499, 'closed hours only');
    assert.deepEqual(JSON.parse(JSON.stringify(S.sc.hours[0])), { t: cs[0].time, h: 101, l: 99, v: 10, b: 5, q: 1000 });
    own = null; clock = Date.UTC(2026, 0, 5, 11, 1); S.scLoad(); await tick();   // the chart on another interval: downloaded
    assert.equal(calls, 1);
});
