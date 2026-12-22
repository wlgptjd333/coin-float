// The predicted liquidation map (flow.js) is built from three hourly histories. Returning to the app restarts every
// feature; a model younger than its 10-minute refresh is drawn again instead of downloaded again.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function lmCtx() {
    var src = load.read('flow.js');
    var a = src.indexOf('function lmHours('), b = src.indexOf('// Bid / Ask: best bid and best ask', a);
    if (a < 0 || b < 0) throw new Error('marker not found in flow.js');
    var now = Date.UTC(2026, 11, 22, 9), timers = [], gets = [], feat = null, sym = 'BTCUSDT', model = [], own = null;
    var ctx = {
        Math: Math, Promise: Promise, Infinity: Infinity, Object: Object,
        Date: { now: function () { return now; } },
        document: { hidden: false },
        setTimeout: function (fn, ms) { var t = { fn: fn, at: now + ms, id: timers.length + 1, on: true }; timers.push(t); return t.id; },
        clearTimeout: function (id) { if (timers[id - 1]) timers[id - 1].on = false; },
        FAPI: 'https://fapi.binance.com',
        lmap: { levels: [], seq: 0, timer: null, off: null, ready: false },
        getJson: function (url) { gets.push(url); return Promise.resolve(/klines/.test(url) ? [[now - 3600000, '1', '2', '0.5', '1.5']] : [{ timestamp: now - 3600000, sumOpenInterest: '1', sumOpenInterestValue: '1', longAccount: '0.5' }]); },
        sharedJson: function (url) { return ctx.getJson(url); },
        modelLiq: function (oiRows, kl) { model.push(kl); return [{ price: 100, L: 1, S: 0 }]; },
        paintLiqMap: function () {},
        CF: { liveBars: function (s, iv, n) { return own && s === sym && iv === '1h' && n === 500 ? own : null; }, symbol: function () { return sym; }, active: function () { return true; }, redraw: function () {}, toast: function () {}, layer: function () { return function () {}; },
              registerFeature: function (k, d) { if (k === 'liqmap') feat = d; } }
    };
    vm.createContext(ctx);
    var kb = src.indexOf('function keepBox('), ke = src.indexOf('\nfunction fmtUsd', kb);
    vm.runInContext(src.slice(kb, ke) + '\n' + src.slice(a, b), ctx);
    return {
        feat: feat, gets: gets, lmap: ctx.lmap, model: model, setSym: function (s) { sym = s; }, setOwn: function (o) { own = o; },
        get now() { return now; },
        run: async function (ms) {
            var end = now + ms;
            for (;;) {
                await new Promise(function (r) { setImmediate(r); });
                var due = timers.filter(function (t) { return t.on && t.at <= end; }).sort(function (x, y) { return x.at - y.at; });
                if (!due.length) break;
                due[0].on = false; now = due[0].at; due[0].fn();
            }
            now = end;
        }
    };
}

test('back to the app within 10 minutes: the model is drawn again with no download', async function () {
    var m = lmCtx();
    m.feat.start(); await m.run(0);
    assert.equal(m.gets.length, 3);
    for (var i = 0; i < 4; i++) { m.feat.stop(); await m.run(60000); m.feat.start(); await m.run(0); }   // four quick returns
    assert.equal(m.gets.length, 3);
    assert.equal(m.lmap.levels.length, 1, 'drawn from the kept model');
    await m.run(6 * 60000 + 1000);                                    // 10 minutes after the download: refreshed once
    assert.equal(m.gets.length, 6);
    await m.run(10 * 60000);
    assert.equal(m.gets.length, 9, 'then every 10 minutes as before');
});

test('an older model, or another coin, is downloaded at once', async function () {
    var m = lmCtx();
    m.feat.start(); await m.run(0); m.feat.stop();
    await m.run(11 * 60000);
    m.feat.start(); await m.run(0);
    assert.equal(m.gets.length, 6);
    m.feat.stop(); m.setSym('ETHUSDT'); m.feat.start(); await m.run(0);
    assert.equal(m.gets.length, 9);
    assert.ok(/ETHUSDT/.test(m.gets[8]));
});

test('the chart on 1h: its own last 500 hours are used, only OI and the long / short ratio are downloaded', async function () {
    var m = lmCtx(), H = 3600, t0 = Math.floor(m.now / 1000 / H) * H - 499 * H, cs = [];
    for (var i = 0; i < 500; i++) cs.push({ time: t0 + i * H, open: 1, high: 2, low: 0.5, close: 1.5 });
    m.setOwn(cs);
    m.feat.start(); await m.run(0);
    assert.equal(m.gets.length, 2);
    assert.ok(m.gets.every(function (u) { return !/klines/.test(u); }), 'no candle download');
    assert.equal(m.lmap.levels.length, 1);
    m.setOwn(null); m.feat.stop(); await m.run(11 * 60000); m.feat.start(); await m.run(0);   // on another interval: asked as before
    assert.equal(m.gets.length, 5);
    assert.ok(m.gets.slice(2).some(function (u) { return /klines/.test(u); }));
});

test('back and forth between coins: each one\'s model younger than 10 minutes is drawn again with no download', async function () {
    var m = lmCtx();
    m.feat.start(); await m.run(0);                                   // BTC
    m.feat.stop(); m.setSym('ETHUSDT'); m.feat.start(); await m.run(0);
    assert.equal(m.gets.length, 6);
    for (var i = 0; i < 3; i++) {
        m.feat.stop(); m.setSym('BTCUSDT'); m.feat.start(); await m.run(30000);
        m.feat.stop(); m.setSym('ETHUSDT'); m.feat.start(); await m.run(30000);
    }
    assert.equal(m.gets.length, 6, 'six switches, no download');
    assert.equal(m.lmap.levels.length, 1);
});
