// The long / short ratio pane (flow.js): its 5-minute refresh asks only for the rows since the last one it has, and ends
// with exactly what a full download would have given.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

var STEP = 300;                                          // 5m charts read 5-minute ratios
function server(nowSec) {
    // Binance: one row per period, the last 30 days, the newest `limit` (from startTime on when it is given)
    return function (url) {
        var u = new URL(url), q = u.searchParams, limit = +q.get('limit'), start = q.get('startTime') ? +q.get('startTime') / 1000 : null;
        var end = Math.floor(nowSec() / STEP) * STEP, first = end - 30 * 86400 + STEP, rows = [];
        for (var t = end; t >= first && rows.length < (start == null ? limit : 1e9); t -= STEP) if (start == null || t >= start) rows.push(t);
        rows.reverse(); if (start != null) rows = rows.slice(0, limit);
        var path = u.pathname.split('/').pop();
        return rows.map(function (t) { var v = String(1 + (t / STEP % 7) / 10 + (path.length % 3) / 100); return { timestamp: t * 1000, longShortRatio: v, buySellRatio: v, longAccount: '0.6' }; });
    };
}
function ctx() {
    var src = load.read('flow.js');
    var a = src.indexOf('// Long / short ratios'), b = src.indexOf('window.__flow', a);
    var now = 1767000000, urls = [], answer = server(function () { return now; }), refreshed = 0;
    var c = {
        Math: Math, Infinity: Infinity, Array: Array, Promise: Promise, URL: URL,
        Date: { now: function () { return now * 1000; } },
        setInterval: function () { return 1; }, clearInterval: function () {},
        FAPI: 'https://fapi.binance.com', OI_PERIOD: { '5m': '5m' }, PERIOD_SEC: { '5m': 300 },
        candleStartOf: function (t) { return t; }, chart: {}, LW: {}, document: { hidden: false },
        getJson: function (url) { urls.push(url); return Promise.resolve(answer(url)); },
        sharedJson: function (url) { return c.getJson(url); },
        CF: { symbol: function () { return 'BTCUSDT'; }, interval: function () { return '5m'; }, refreshSub: function () { refreshed++; }, defineSettings: function () {},
              registerSub: function () {}, registerFeature: function () {}, styleSubs: function () {}, active: function () { return true; }, C: {}, S: function () { return {}; } }
    };
    vm.createContext(c);
    var kb = src.indexOf('function keepBox'), ke = src.indexOf('\n}\n', kb) + 3;
    c.CF.registerFeature = function (k, def) { if (k === 'lsr') c.feature = def; };
    vm.runInContext(src.slice(kb, ke) + src.slice(a, b) + '\nthis.lsr = lsr; this.lsrLoad = lsrLoad;', c);
    return { c: c, urls: urls, tick: function (s) { now += s; }, full: function (path) { return answer('https://x/futures/data/' + path + '?limit=500'); } };
}
function flush() { return new Promise(function (r) { setImmediate(r); }); }

test('the refresh asks only for the new rows and keeps what a full answer holds', async function () {
    var m = ctx();
    m.c.lsrLoad(); await flush();
    assert.equal(m.urls.length, 3);
    m.urls.forEach(function (u) { assert.match(u, /limit=500$/); assert.doesNotMatch(u, /startTime/); });
    assert.equal(m.c.lsr.acc.length, 500);
    for (var k = 0; k < 4; k++) {                                     // four refreshes, 5 minutes apart
        m.urls.length = 0; m.tick(300);
        m.c.lsrLoad(); await flush();
        assert.equal(m.urls.length, 3);
        m.urls.forEach(function (u) { assert.match(u, /startTime=\d+/); assert.ok(+/limit=(\d+)/.exec(u)[1] <= 5, u); });
    }
    [['acc', 'globalLongShortAccountRatio', 'longShortRatio'], ['top', 'topLongShortPositionRatio', 'longShortRatio'], ['taker', 'takerlongshortRatio', 'buySellRatio']].forEach(function (e) {
        var want = m.full(e[1]).map(function (r) { return { t: r.timestamp / 1000, v: +r[e[2]], long: 0.6 }; });
        assert.deepEqual(JSON.parse(JSON.stringify(m.c.lsr[e[0]])), want, e[0]);
    });
});

test('a line whose first download failed is downloaded whole again, the others only completed', async function () {
    var m = ctx(), fail = true, get = m.c.getJson;
    m.c.getJson = function (url) { if (fail && /topLongShort/.test(url)) { m.urls.push(url); return Promise.reject(new Error('timeout')); } return get(url); };
    m.c.lsrLoad(); await flush();
    assert.equal(m.c.lsr.top.length, 0);
    fail = false; m.urls.length = 0; m.tick(300);
    m.c.lsrLoad(); await flush();
    var top = m.urls.filter(function (u) { return /topLongShort/.test(u); });
    assert.equal(top.length, 1); assert.doesNotMatch(top[0], /startTime/);
    assert.equal(m.c.lsr.top.length, 500);
    assert.ok(m.urls.filter(function (u) { return /startTime/.test(u); }).length === 2);
});

test('a 30-day-old row leaves as it would from a full answer', async function () {
    var m = ctx();
    m.c.lsr.of = 'BTCUSDT|5m';
    var end = Math.floor(m.c.Date.now() / 1000 / STEP) * STEP;
    m.c.lsr.acc = [{ t: end - 31 * 86400, v: 1, long: 0 }, { t: end - STEP, v: 1, long: 0 }, { t: end, v: 1, long: 0 }];
    m.c.lsrLoad(); await flush();
    assert.ok(m.c.lsr.acc.every(function (p) { return p.t > end - 30 * 86400; }));
    assert.equal(m.c.lsr.acc[m.c.lsr.acc.length - 1].t, end);
});

test('the first download is the shared one: the liquidation map asking for the same hours at the same moment reuses it', function () {
    var src = load.read('flow.js'), a = src.indexOf('function lsrLoad()'), b = src.indexOf('function lsrAt(', a);
    var lm = src.slice(src.indexOf('function loadLiqMap()'), src.indexOf('var LMAP_MS'));
    assert.match(src.slice(a, b), /sharedJson\(url \+ '&limit=' \+ LSR_ROWS\)/);
    // the same URL as the liquidation map's own (period 1h, 500 rows)
    assert.match(lm, /lmRows\(raw\.ls, FAPI \+ '\/futures\/data\/globalLongShortAccountRatio\?symbol=' \+ sym \+ '&period=1h', sharedJson,/);
    assert.match(lm, /full\(url \+ '&limit=' \+ LM_ROWS\)/);
    assert.match(lm, /var LM_ROWS = 500\b/);
});

test('back on the pane: the kept rows are drawn at once, and only what is missing is asked for', async function () {
    var m = ctx();
    m.c.feature.start(); await flush();
    assert.equal(m.urls.length, 3);
    var drawn = m.c.lsr.acc.length;
    m.c.feature.stop();
    assert.equal(m.c.lsr.acc.length, 0);
    m.urls.length = 0;
    m.c.feature.start(); await flush();                             // the same period: the exchange has nothing newer
    assert.equal(m.urls.length, 0, m.urls.join(' | '));
    assert.equal(m.c.lsr.acc.length, drawn);
    m.c.feature.stop(); m.tick(3 * 300); m.urls.length = 0;
    m.c.feature.start(); await flush();                             // three periods later: the rows since, nothing more
    assert.equal(m.urls.length, 3);
    m.urls.forEach(function (u) { assert.match(u, /startTime=\d+/); assert.ok(+/limit=(\d+)/.exec(u)[1] <= 6, u); });
    [['acc', 'globalLongShortAccountRatio', 'longShortRatio'], ['top', 'topLongShortPositionRatio', 'longShortRatio'], ['taker', 'takerlongshortRatio', 'buySellRatio']].forEach(function (e) {
        var want = m.full(e[1]).map(function (r) { return { t: r.timestamp / 1000, v: +r[e[2]], long: 0.6 }; });
        assert.deepEqual(JSON.parse(JSON.stringify(m.c.lsr[e[0]])), want, e[0]);
    });
});
