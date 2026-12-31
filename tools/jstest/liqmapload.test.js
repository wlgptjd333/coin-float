// The rows behind the estimated liquidation map (flow.js): what is downloaded, when, and that a refresh by its few new
// rows builds the same bars as a whole download.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');
var MIN = 60000, P = 5 * MIN, H = 60 * MIN, START = Date.UTC(2026, 11, 22, 9, 2);

// Binance: candles from the open one back, open-interest samples stamped with the moment they were taken
function serve(url, now) {
    var u = new URL(url), q = u.searchParams, iv = (q.get('interval') || q.get('period')) === '1h' ? H : P, limit = +q.get('limit'), start = q.get('startTime') ? +q.get('startTime') : null;
    var end = Math.floor(now / iv) * iv, rows = [], t;
    if (start != null) for (t = Math.ceil(start / iv) * iv; t <= end && rows.length < limit; t += iv) rows.push(t); else { for (t = end; rows.length < limit; t -= iv) rows.push(t); rows.reverse(); }
    if (/klines/.test(url)) return rows.map(function (t) {
        var h = -1, l = 1e9, c = 0, v = 0; for (var m = t; m < Math.min(t + iv, now); m += MIN) { var p = 100 + (m / MIN * 7 % 23) / 10; h = Math.max(h, p); l = Math.min(l, p); c = p; v += 1; }
        if (!v) { h = l = c = 100; }
        return [t, String(c), String(h), String(l), String(c), String(v)];
    });
    return rows.map(function (t) { return { timestamp: t, sumOpenInterest: String(1000 + t / P % 17) }; });
}
function lmCtx(answer) {
    var src = load.read('flow.js'), a = src.indexOf('// The rows behind the model'), b = src.indexOf('// Funding rate: past fundings', a);
    if (a < 0 || b < 0) throw new Error('marker not found in flow.js');
    var now = START, timers = [], gets = [], toasts = [], feat = null, sym = 'BTCUSDT', model = [], own = null;
    var ctx = {
        Math: Math, Promise: Promise, Infinity: Infinity, Object: Object, isFinite: isFinite,
        Date: { now: function () { return now; } }, document: { hidden: false },
        setTimeout: function (fn, ms) { timers.push({ fn: fn, at: now + ms, on: true }); return timers.length; },
        clearTimeout: function (id) { if (timers[id - 1]) timers[id - 1].on = false; },
        FAPI: 'https://fapi.binance.com', lmap: { levels: [], seq: 0, timer: null, off: null },
        getJson: function (url) { gets.push(url); return new Promise(function (ok) { ok((answer || serve)(url, now)); }); },
        sharedJson: function (url) { return ctx.getJson(url); },
        modelLiq: function (bars) { model.push(bars); return [{ price: 100, L: 1, S: 0 }]; }, paintLiqMap: function () {},
        CF: { liveBars: function (s, iv, n) { return own && s === sym && iv === own.iv ? own.cs.slice(-n) : null; }, symbol: function () { return sym; }, active: function () { return ctx.shown; }, redraw: function () {},
              toast: function (t) { toasts.push(t); }, layer: function () { return function () {}; }, registerFeature: function (k, d) { if (k === 'liqmap') feat = d; } }, shown: true
    };
    vm.createContext(ctx);
    var kb = src.indexOf('function keepBox('), ke = src.indexOf('\nfunction fmtUsd', kb);
    vm.runInContext(src.slice(kb, ke) + '\n' + src.slice(a, b), ctx);
    return {
        ctx: ctx, feat: feat, gets: gets, lmap: ctx.lmap, model: model, toasts: toasts, timers: timers, setSym: function (s) { sym = s; }, setOwn: function (o) { own = o; },
        get now() { return now; }, set now(v) { now = v; },
        run: async function (ms) {
            var end = now + ms;
            for (;;) {
                for (var i = 0; i < 4; i++) await new Promise(function (r) { setImmediate(r); });
                var due = timers.filter(function (t) { return t.on && t.at <= end; }).sort(function (x, y) { return x.at - y.at; });
                if (!due.length) break;
                due[0].on = false; now = due[0].at; due[0].fn();
            }
            now = end;
        }
    };
}
function plain(x) { return JSON.parse(JSON.stringify(x)); }

test('the first model: 500 hours, the newest of them in 5-minute bars, each with the open interest at both its ends', async function () {
    var m = lmCtx(); m.feat.start(); await m.run(0);
    assert.equal(m.gets.length, 4); m.gets.forEach(function (u) { assert.match(u, /limit=500$/); });
    var b = m.model[0], fine = b.filter(function (x) { return x.sec === 300; });
    assert.ok(fine.length > 480 && b.length > 900, b.length + ' / ' + fine.length);
    for (var i = 1; i < b.length; i++) assert.equal(b[i].t, b[i - 1].t + b[i - 1].sec, 'no hole and no overlap at ' + i);
    b.slice(0, -1).forEach(function (x) { assert.equal(x.a, 1000 + x.t * 1000 / P % 17); assert.equal(x.b, 1000 + (x.t + x.sec) * 1000 / P % 17); });
    var z = b[b.length - 1]; assert.equal(z.a, z.b, 'the open candle has no closing sample yet: it opens nothing');
});
test('refreshed shortly after each 5-minute sample, by the few new rows only, and the bars equal a whole download', async function () {
    var m = lmCtx(); m.feat.start(); await m.run(0);
    for (var i = 0; i < 30; i++) {
        var n = m.gets.length; await m.run(P);
        var tails = m.gets.slice(n); assert.equal(tails.length, 2);
        tails.forEach(function (u) { assert.match(u, /startTime=\d+/); assert.ok(+/limit=(\d+)/.exec(u)[1] <= 4, u); });
    }
    var got = plain(m.model[m.model.length - 1]), full = lmCtx();
    full.now = Math.floor((m.now - 20000) / P) * P + 20000; full.feat.start(); await full.run(0);
    var want = plain(full.model[0]), from = want.filter(function (b) { return b.sec === 300; })[0].t;
    assert.deepEqual(got.filter(function (b) { return b.t >= from; }), want.filter(function (b) { return b.t >= from; }));
});
test('a long session stays bounded: old 5-minute bars become hours', async function () {
    var m = lmCtx(); m.feat.start(); await m.run(0); await m.run(9 * H);
    var b = m.model[m.model.length - 1], fine = b.filter(function (x) { return x.sec === 300; }).length;
    assert.ok(fine <= 512 && b.length <= 1012, fine + ' / ' + b.length);
    for (var i = 1; i < b.length; i++) assert.equal(b[i].t, b[i - 1].t + b[i - 1].sec);
    b.slice(0, -1).forEach(function (x) { assert.equal(x.a, 1000 + x.t * 1000 / P % 17); assert.equal(x.b, 1000 + (x.t + x.sec) * 1000 / P % 17); });
});
test('back to the app before the next sample: drawn again with no request; later only the missing rows', async function () {
    var m = lmCtx(); m.feat.start(); await m.run(0);
    for (var i = 0; i < 3; i++) { m.feat.stop(); await m.run(MIN / 2); m.feat.start(); await m.run(0); }
    assert.equal(m.gets.length, 4); assert.equal(m.lmap.levels.length, 1, 'drawn from the kept model');
    m.feat.stop(); await m.run(3 * H); assert.equal(m.gets.length, 4, 'nothing while it is off');
    m.feat.start(); await m.run(0);
    assert.equal(m.gets.length, 6); m.gets.slice(4).forEach(function (u) { assert.match(u, /startTime=/); });
    m.feat.stop(); await m.run(48 * H); m.feat.start(); await m.run(0);
    assert.equal(m.gets.length, 10, 'two days away: whole again');
});
test('hidden or another tab: no request, and off leaves no timer', async function () {
    var m = lmCtx(); m.feat.start(); await m.run(0);
    m.ctx.document.hidden = true; await m.run(H); assert.equal(m.gets.length, 4);
    m.ctx.document.hidden = false; m.ctx.shown = false; await m.run(H); assert.equal(m.gets.length, 4);
    m.feat.stop(); assert.equal(m.timers.filter(function (t) { return t.on; }).length, 0);
});
test('another coin has its own rows, and coming back to the first one uses the kept ones', async function () {
    var m = lmCtx(); m.feat.start(); await m.run(0);
    m.feat.stop(); m.setSym('ETHUSDT'); m.feat.start(); await m.run(0);
    assert.equal(m.gets.length, 8); assert.ok(m.gets.slice(4).every(function (u) { return /ETHUSDT/.test(u); }));
    m.feat.stop(); m.setSym('BTCUSDT'); m.feat.start(); await m.run(0);
    assert.equal(m.gets.length, 8);
});
test('a 5m or 1h chart: its own candles are used, only open interest is asked', async function () {
    var m = lmCtx(), cs = []; for (var i = 499; i >= 0; i--) cs.push({ time: Math.floor(START / P) * 300 - i * 300, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 });
    m.setOwn({ iv: '5m', cs: cs }); m.feat.start(); await m.run(0);
    assert.equal(m.gets.filter(function (u) { return /interval=5m/.test(u); }).length, 0); assert.equal(m.gets.length, 3);
    assert.equal(m.model[0][m.model[0].length - 1].h, 2);
});
test('a failed refresh keeps the drawn map, says so once and asks again at the next sample', async function () {
    var fail = false, m = lmCtx(function (u, now) { if (fail) throw new Error('timeout'); return serve(u, now); });
    m.feat.start(); await m.run(0); fail = true; await m.run(3 * P);
    assert.equal(m.toasts.length, 1); assert.equal(m.lmap.levels.length, 1); assert.equal(m.model.length, 1);
    fail = false; await m.run(P); assert.equal(m.model.length, 2);
});
test('a refreshed model drops the sweep and ranking worked out for the one before it', async function () {
    var m = lmCtx(); m.feat.start(); await m.run(0);
    m.lmap.swKey = (m.lmap.seq + 1) + '|100|100'; m.lmap.swRes = [{ price: 1, L: 1, S: 0 }]; m.lmap.hotCache = { k: 'old' };   // a paint during the refresh
    await m.run(P);
    assert.equal(m.lmap.swKey, null); assert.equal(m.lmap.swRes, null); assert.equal(m.lmap.hotCache, null);
});
