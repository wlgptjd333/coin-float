// The funding pane (flow.js): a settled funding is taken in by asking only for the fundings since the last one kept,
// and one that reaches the exchange's history a moment late is asked for again instead of missing for 8 hours.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

var H8 = 8 * 3600000;
function ctx() {
    var src = load.read('flow.js');
    var k0 = src.indexOf('function keepBox('), k1 = src.indexOf('function fmtUsd(', k0);
    var a = src.indexOf("var fund = { list: []"), b = src.indexOf('// Long / short ratios', a);
    var now = Date.UTC(2026, 11, 22, 7, 59, 50), lag = 0, urls = [], polls = [], feats = {};
    function settledUpTo() { return Math.floor((now - lag) / H8) * H8; }
    function answer(url, quiet) {
        if (!quiet) urls.push(url);
        var q = new URL(url).searchParams;
        if (/premiumIndex/.test(url)) return { lastFundingRate: '0.0001', nextFundingTime: Math.floor(now / H8) * H8 + H8 };
        var limit = +q.get('limit'), top = settledUpTo(), out = [];
        var from = q.get('startTime') ? Math.ceil(+q.get('startTime') / H8) * H8 : top - (limit - 1) * H8;
        for (var t = from; t <= top && out.length < limit; t += H8) out.push({ fundingTime: t, fundingRate: String(0.0001 * ((t / H8) % 5)) });
        return out;
    }
    var noop = function () {};
    var c = {
        Math: Math, Object: Object, Array: Array, Promise: Promise, URL: URL, Infinity: Infinity,
        Date: { now: function () { return now; } },
        setInterval: function (fn) { polls.push(fn); return polls.length; }, clearInterval: noop,
        FAPI: 'https://fapi.binance.com', candleStartOf: function (t) { return t; }, UP: function () { return '#0f0'; }, DOWN: function () { return '#f00'; },
        chart: {}, LW: {}, document: { hidden: false },
        getJson: function (url) { return Promise.resolve(answer(url)); },
        CF: { symbol: function () { return 'BTCUSDT'; }, interval: function () { return '1h'; }, refreshSub: noop, defineSettings: noop, registerSub: noop, toast: noop,
              registerFeature: function (k, d) { feats[k] = d; }, styleSubs: noop, scheduleLegend: noop, subSeries: function () { return null; }, active: function () { return true; },
              candles: function () { return []; }, hexA: function (x) { return x; }, C: {}, S: function () { return {}; } }
    };
    vm.createContext(c);
    vm.runInContext(src.slice(k0, k1) + src.slice(a, b) + '\nthis.fund = fund; this.fundPoints = fundPoints;', c);
    return { c: c, urls: urls, feats: feats, poll: function () { polls.forEach(function (p) { p(); }); },
             set now(v) { now = v; }, get now() { return now; }, set lag(v) { lag = v; }, full: function () { return answer('https://x/fapi/v1/fundingRate?limit=1000', true); } };
}
function flush() { return new Promise(function (r) { setImmediate(r); }); }
async function settle(n) { for (var i = 0; i < (n || 4); i++) await flush(); }

test('a settled funding asks only for the new ones; one that comes late is asked for again', async function () {
    var m = ctx();
    m.feats.fund.start(); await settle();
    assert.equal(m.c.fund.list.length, 1000);
    m.urls.length = 0;
    m.lag = 30000;                                                    // the 08:00 funding reaches the history 30 s late
    m.now += 15000; m.poll(); await settle();                         // 08:00:05: the next funding time moved on
    var hist = m.urls.filter(function (u) { return /fundingRate/.test(u); });
    assert.equal(hist.length, 1); assert.match(hist[0], /startTime=\d+/);
    assert.notEqual(m.c.fund.list[m.c.fund.list.length - 1].t * 1000, Math.floor(m.now / H8) * H8, 'not in the history yet');
    m.lag = 0;
    m.now += 60000; m.poll(); await settle();                         // the next minute: asked again
    m.now += 60000; m.poll(); await settle();
    hist = m.urls.filter(function (u) { return /fundingRate/.test(u); });
    assert.equal(hist.length, 2, hist.join(' | '));
    var want = m.full().map(function (r) { return { t: r.fundingTime / 1000, r: +r.fundingRate }; });
    assert.deepEqual(JSON.parse(JSON.stringify(m.c.fund.list)), want, 'the same 1,000 fundings as a full answer');
    m.now += 60000; m.poll(); await settle();
    assert.equal(m.urls.filter(function (u) { return /fundingRate/.test(u); }).length, 2, 'nothing more once it is in ' + m.urls.join(' ; '));
});

test('back on a coin after a funding was settled: only the new ones, from the kept list', async function () {
    var m = ctx();
    m.feats.fund.start(); await settle();
    m.feats.fund.stop();
    m.now += 3 * H8; m.urls.length = 0;
    m.feats.fund.start(); await settle();
    var hist = m.urls.filter(function (u) { return /fundingRate/.test(u); });
    assert.equal(hist.length, 1); assert.match(hist[0], /startTime=/);
    var want = m.full().map(function (r) { return { t: r.fundingTime / 1000, r: +r.fundingRate }; });
    assert.deepEqual(JSON.parse(JSON.stringify(m.c.fund.list)), want);
});

test('a settled funding shows in the pane though the legend read the bars while it was being asked for', async function () {
    var m = ctx();
    m.feats.fund.start(); await settle();
    m.c.CF.scheduleLegend = function () { m.c.fundPoints(); };         // the legend reads the bars right after the request goes
    m.now += 15000; m.poll(); await settle();                         // 08:00:05: the 08:00 funding was settled
    var pts = m.c.fundPoints(), list = m.c.fund.list;
    assert.equal(list.length, 1000, 'a full list: same length as before');
    assert.equal(pts[pts.length - 1].time, list[list.length - 1].t, 'the newest bar is the newest funding');
});
