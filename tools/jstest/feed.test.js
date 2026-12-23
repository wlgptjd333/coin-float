// The live data path's per-message work: timers per trade, repaints per update, and the order book's diff chain.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function between(file, start, end) {
    var src = load.read(file), a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found in ' + file + ': ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
// a fake clock: setTimeout / clearTimeout counted, run in time order by advance(ms)
function clock() {
    var now = 1e6, seq = 0, timers = [], made = 0, cleared = 0;
    return {
        Date: { now: function () { return now; } },
        setTimeout: function (fn, ms) { made++; var t = { id: ++seq, at: now + (ms || 0), fn: fn }; timers.push(t); return t.id; },
        clearTimeout: function (id) { var i = timers.findIndex(function (t) { return t.id === id; }); if (i >= 0) { cleared++; timers.splice(i, 1); } },
        advance: function (ms) {
            var end = now + ms;
            for (;;) {
                timers.sort(function (a, b) { return a.at - b.at; });
                var t = timers[0]; if (!t || t.at > end) break;
                timers.shift(); now = Math.max(now, t.at); t.fn();
            }
            now = end;
        },
        get made() { return made; }, get cleared() { return cleared; }, get pending() { return timers.length; }
    };
}
function orderTimerIn(ctx) {
    vm.runInContext(between('chart.js', 'function orderTimer(', 'function Stream(') + '\nthis.orderTimer = orderTimer;', ctx);
    return ctx.orderTimer;
}

test('order timer: closes ms after the latest order began, with one timer however many orders come', function () {
    var c = clock(), ctx = vm.createContext({ Date: c.Date, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
    var fired = [], t = orderTimerIn(ctx)(500, function () { fired.push(c.Date.now()); });
    for (var i = 0; i < 50; i++) { t.begin(); c.advance(20); }          // 50 orders, 20 ms apart (a busy second)
    assert.deepEqual(fired, [], 'nothing closes while orders keep coming');
    assert.ok(c.made <= 3, 'a few timers, not one per order: ' + c.made);
    assert.equal(c.cleared, 0);
    var last = c.Date.now() - 20;
    c.advance(1000);
    assert.deepEqual(fired, [last + 500], 'the last order closes 500 ms after it began, as before');
    t.begin(); t.cancel(); c.advance(1000);
    assert.equal(fired.length, 1, 'cancel stops it');
});

test('trade sizes: a busy market no longer sets a timer per trade, and the last order is still counted', function () {
    var c = clock(), E = { min: new Map(), dirty: new Set(), szVer: 0 };
    var ctx = vm.createContext({ Date: c.Date, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, Math: Math, E: E, CF: {} });
    ctx.CF.orderTimer = orderTimerIn(ctx);
    vm.runInContext(between('orderflow.js', 'function minuteOf(', '// dollars per class') + '\nthis.sizeFeed = sizeFeed; this.sizeFlush = sizeFlush;', ctx);
    var T = 1700000000000;
    for (var i = 0; i < 50; i++) { ctx.sizeFeed('l', T + i * 20, 100000, 0.5, i % 2 === 0); c.advance(20); }
    assert.ok(c.made <= 3, 'timers set for 50 orders: ' + c.made);
    c.advance(600);
    var m = E.min.get(Math.floor(T / 60000) * 60), total = m.sz.reduce(function (a, b) { return a + b; }, 0);
    assert.equal(total, 50 * 50000, 'every order counted, the last one by the timer');
});

// flow.js's order book (snapshot + diff chain) with a fake REST answer and socket
function bookCtx(snapshotId) {
    var c = clock(), asked = [], subs = {};
    var ctx = vm.createContext({
        Date: c.Date, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, Math: Math, Map: Map, Promise: Promise, isFinite: isFinite, Infinity: Infinity,
        FAPI: 'https://fapi.binance.com', bandCache: {},
        XB: { sync: function () {}, stop: function () {}, prune: function () {} },
        streams: { pub: { sub: function (n, h) { subs[n] = h; }, unsub: function (n) { delete subs[n]; } } },
        CF: { symbol: function () { return 'BTCUSDT'; }, ind: {}, redraw: function () {} }
    });
    var answers = [];
    ctx.getJson = function (url) { asked.push(url); return Promise.resolve(answers.shift() || { lastUpdateId: snapshotId, bids: [['99', '1']], asks: [['101', '1']] }); };
    vm.runInContext(between('flow.js', 'function diffFollows(', 'streams.pub.hooks.push') + '\nthis.Book = Book;', ctx);
    return { c: c, Book: ctx.Book, asked: asked, answers: answers, send: function (d) { Object.keys(subs).forEach(function (n) { subs[n](d); }); } };
}
function diff(U, u, pu, bid) { return { s: 'BTCUSDT', U: U, u: u, pu: pu, b: bid ? [[String(bid), '2']] : [], a: [] }; }
var tick = function () { return new Promise(function (r) { setImmediate(r); }); };

test('order book: a snapshot taken between two diffs is continued, not asked for again', async function () {
    // Binance futures ids are not contiguous: the diff after the one ending at 149 starts at 157
    var x = bookCtx(152);
    x.Book.start();
    x.send(diff(140, 149, 130, 98)); x.send(diff(157, 160, 149, 97));
    await tick();
    assert.equal(x.Book.has, true, 'synced');
    assert.equal(x.Book.lastU, 160);
    assert.equal(x.Book.bids.get(97), 2, 'the diff after the snapshot is applied');
    x.c.advance(30000); await tick();
    assert.equal(x.asked.length, 1, 'one snapshot');
});

test('order book: the first live diff after an idle snapshot may start past id + 1 when it follows on', async function () {
    var x = bookCtx(152);
    x.Book.start(); await tick();                                       // no diffs while the snapshot was in flight
    assert.equal(x.Book.first, true);
    x.send(diff(157, 160, 150, 97));
    assert.equal(x.Book.lastU, 160, 'taken');
    assert.equal(x.Book.syncing, false, 'no re-sync');
    x.send(diff(165, 170, 160, 96));
    assert.equal(x.Book.lastU, 170);
    x.send(diff(175, 180, 171, 95));                                    // pu does not match: a real gap
    assert.equal(x.Book.syncing, true, 'a real gap still re-syncs');
});

test('order book: a chain that keeps breaking is asked for again further and further apart', async function () {
    var x = bookCtx(500);
    x.Book.start();
    x.send(diff(600, 610, 590, 98));                                    // starts after the snapshot: a gap
    await tick();
    assert.equal(x.Book.has, false);
    var times = [];
    for (var k = 0; k < 5; k++) {
        var n = x.asked.length, t0 = x.c.Date.now();
        while (x.asked.length === n && x.c.Date.now() - t0 < 60000) { x.c.advance(100); x.send(diff(600 + k, 610 + k, 590, 98)); }
        times.push(x.c.Date.now() - t0);
        await tick();
    }
    assert.ok(times[0] <= 1300, 'first retry soon: ' + times);
    assert.ok(times[3] >= 9000 && times[4] <= 10100, 'then up to 10 s apart: ' + times);
});

test('data repaint: dropped when another repaint drew both layers meanwhile, kept when only one was drawn', function () {
    var c = clock(), redraws = 0;
    var ctx = vm.createContext({ Date: c.Date, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, Math: Math, active: true, layers: { bottom: [], top: [] }, klineLast: 0, klineMinMs: function () { return 400; } });
    vm.runInContext(between('chart.js', 'var DATA_REDRAW_MS', 'function addLayer(') + '\nthis.req = requestDataRedraw; this.painted = layerPainted;', ctx);
    ctx.redrawLayers = function () { redraws++; };
    ctx.req(); ctx.painted('bottom'); ctx.painted('top');               // a live candle repainted the chart
    c.advance(1000);
    assert.equal(redraws, 0, 'no second repaint of the same picture');
    ctx.req(); ctx.painted('bottom'); ctx.painted('top'); ctx.req();    // a repaint, then new data after it
    c.advance(1000);
    assert.equal(redraws, 1, 'data that came after a repaint is still drawn');
    ctx.req(); ctx.painted('top');                                      // a light repaint of one layer only
    c.advance(1000);
    assert.equal(redraws, 2, 'kept when the other layer was not drawn');
    // live candles every 400 ms and trades all the time: the candle's own repaint shows them, no extra one in between
    for (var k = 0; k < 50; k++) {
        if (k % 4 === 0) { ctx.klineLast = c.Date.now(); ctx.painted('bottom'); ctx.painted('top'); }
        ctx.req(); c.advance(100);
    }
    assert.equal(redraws, 2, 'no repaint between two live candles');
    c.advance(1000); assert.equal(redraws, 3, 'a candle that stays away: drawn by the timer');
    ctx.klineMinMs = function () { return 2000; }; ctx.klineLast = c.Date.now(); ctx.req();
    c.advance(500); assert.equal(redraws, 4, 'a slow candle setting never holds the data longer than half a second');
});
