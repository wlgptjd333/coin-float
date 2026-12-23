// The spot CVD's candle pages (chart.js spotFill): an answer for an interval left meanwhile does not free the request in
// flight for the new one, so a full repaint does not ask for the same page twice.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
test('a spot page answered after an interval switch does not let the new page be asked for twice', async function () {
    var asked = [], pending = [];
    var ctx = {
        Math: Math, Map: Map, Date: Date, Array: Array, Promise: Promise, JSON: JSON,
        S: function () { return { unit: 'usd', spot: true }; }, LS: { get: function (k, d) { return d; }, set: function () {} },
        symbol: 'BTCUSDT', interval: '1h', ind: { cvd: true }, active: true, candles: [], subLive: {}, P: {},
        scheduleLegend: function () {}, spotLive: function () {}, setTimeout: setTimeout, clearTimeout: clearTimeout,
        netFetch: function (url, o, read) {
            asked.push(url);
            return new Promise(function (res) { pending.push(function (rows) { res(read({ ok: true, status: 200, json: function () { return rows; } })); }); });
        }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('chart.js'), 'var spot = {', 'function spotLive(') + '\nthis.spot = spot; this.spotFill = spotFill;', ctx);
    var t0 = 1.7e9;
    function bars(iv) { var out = []; for (var i = 0; i < 100; i++) out.push({ time: t0 + i * iv }); return out; }
    ctx.candles = bars(3600);
    ctx.spotFill();                                                  // the 1h page is on its way
    assert.equal(asked.length, 1);
    // the interval changes to 15m (the spot CVD feature restarts: stop bumps seq), the new page is asked for
    ctx.spot.seq++; ctx.spot.busy = false;
    ctx.interval = '15m'; ctx.candles = bars(900);
    ctx.spotFill();
    assert.equal(asked.length, 2);
    pending[0]([]);                                                  // the 1h answer arrives late
    await new Promise(function (r) { setImmediate(r); });
    ctx.spotFill();                                                  // a full repaint while the 15m page is still on its way
    assert.equal(asked.length, 2, 'not asked for again: ' + asked.join(' '));
    var rows = []; for (var i = 0; i < 100; i++) rows.push([(t0 + i * 900) * 1000, 0, 0, 0, 0, 0, 0, '10', 0, 0, '6']);
    pending[1](rows);
    await new Promise(function (r) { setImmediate(r); });
    assert.equal(ctx.spot.busy, false);
    assert.equal(ctx.spot.map.size, 100);
});

test('the kept spot candles before the first loaded candle go once there are many more than candles; nothing drawn changes', async function () {
    var asked = [];
    var ctx = {
        Math: Math, Map: Map, Date: Date, Array: Array, Promise: Promise, JSON: JSON,
        S: function () { return { unit: 'usd', spot: true }; }, LS: { get: function (k, d) { return d; }, set: function () {} },
        symbol: 'BTCUSDT', interval: '1m', ind: { cvd: true }, active: true, candles: [], subLive: {}, P: { cvdReset: 'none' },
        cvdPeriod: function () { return 0; },
        scheduleLegend: function () {}, spotLive: function () {}, setTimeout: setTimeout, clearTimeout: clearTimeout,
        netFetch: function (url) { asked.push(url); return new Promise(function () {}); }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('chart.js'), 'var spot = {', 'function spotLive(') + '\nthis.spot = spot; this.spotFill = spotFill; this.spotRefresh = spotRefresh; this.spotCvd = spotCvd;', ctx);
    var t0 = 1.7e9, i, cs = [];
    for (i = 0; i < 1500; i++) cs.push({ time: t0 + i * 60 });
    ctx.candles = cs;
    var sp = ctx.spot;
    sp.sym = 'BTCUSDT'; sp.iv = '1m'; sp.key = 'BTCUSDT|1m'; sp.from = t0 - 4000 * 60; sp.last = t0 + 1499 * 60;
    for (i = -4000; i < 1500; i++) sp.map.set(t0 + i * 60, { qv: 10 + (i % 7), qb: 6 + (i % 3) });   // a day of older spot candles kept
    var before = JSON.stringify(ctx.spotCvd());
    ctx.spotRefresh();
    assert.equal(sp.map.size, 1500, 'only the loaded candles\' times are kept');
    assert.equal(JSON.stringify(ctx.spotCvd()), before, 'the same spot CVD');
    ctx.spotFill();
    assert.equal(asked.length, 0, 'the loaded candles are still covered: nothing asked for');
    // a few more than candles (the first page reaches past the chart's first candle) are left alone
    sp.map.set(t0 - 60, { qv: 1, qb: 1 }); ctx.spotRefresh();
    assert.equal(sp.map.size, 1501);
});

// the spot CVD after a switch between two futures coins on one spot coin, and after a coin with no spot name
test('the kept spot candles follow a switch to another futures coin on the same spot coin, and a coin with no spot name', async function () {
    var asked = [];
    var ctx = {
        Math: Math, Map: Map, Date: Date, Array: Array, Promise: Promise, JSON: JSON,
        S: function () { return { unit: 'usd', spot: true }; }, LS: { get: function (k, d) { return d; }, set: function () {} },
        symbol: '1000PEPEUSDT', interval: '1h', ind: { cvd: true }, active: true, candles: [], subLive: {}, P: { cvdReset: 'none' },
        cvdPeriod: function () { return 0; },
        scheduleLegend: function () {}, spotLive: function () {}, setTimeout: setTimeout, clearTimeout: clearTimeout,
        netFetch: function (url, o, read) {
            asked.push(url);
            var rows = []; for (var i = 0; i < 100; i++) rows.push([(t0 + i * 3600) * 1000, 0, 0, 0, 0, 0, 0, '10', 0, 0, '6']);
            return Promise.resolve(read({ ok: true, status: 200, json: function () { return rows; } }));
        }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('chart.js'), 'var spot = {', 'function spotLive(') + '\nthis.spot = spot; this.spotFill = spotFill; this.spotCvd = spotCvd; this.spotMine = spotMine;', ctx);
    var t0 = 1.7e9, cs = [];
    for (var i = 0; i < 100; i++) cs.push({ time: t0 + i * 3600 });
    ctx.candles = cs;
    ctx.spotFill(); await new Promise(function (r) { setImmediate(r); });
    assert.equal(asked.length, 1);
    assert.equal(ctx.spotCvd().length, 100);
    ctx.symbol = 'PEPEUSDT';                                          // the same spot coin (PEPEUSDT)
    ctx.spotFill(); await new Promise(function (r) { setImmediate(r); });
    assert.ok(ctx.spotMine(), 'the kept spot candles are this coin\'s');
    assert.equal(ctx.spotCvd().length, 100, 'the spot CVD is drawn');
    assert.equal(asked.length, 1, 'nothing downloaded again');
    ctx.symbol = '币安人生USDT';                                        // no spot name to read
    ctx.spotFill();
    assert.equal(ctx.spotCvd().length, 0);
    ctx.symbol = 'PEPEUSDT';                                          // back
    ctx.spotFill(); await new Promise(function (r) { setImmediate(r); });
    assert.equal(ctx.spot.none, false, 'not left as having no spot market');
    assert.equal(ctx.spotCvd().length, 100);
});
