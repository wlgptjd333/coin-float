// The order book (flow.js Book): a snapshot that keeps failing (offline, or refused for good in a blocked region) is
// asked again with a growing delay, not every 3 s forever; the socket coming back asks at once.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function bookCtx(answer, opt) {
    var src = load.read('flow.js');
    var a = src.indexOf('function diffFollows('), b = src.indexOf("// ---- other exchanges' books", a);
    if (a < 0 || b < 0) throw new Error('marker not found in flow.js');
    var now = 0, timers = [], asks = [], hooks = [];
    var ctx = {
        Map: Map, Math: Math, Infinity: Infinity, isFinite: isFinite,
        Date: { now: function () { return now; } },
        setTimeout: function (fn, ms) { var t = { fn: fn, at: now + (ms || 0), id: timers.length + 1 }; timers.push(t); return t.id; },
        clearTimeout: function (id) { timers = timers.filter(function (t) { return t.id !== id; }); },
        FAPI: 'https://fapi.binance.com', bandCache: {}, XB: { sync: function () {}, stop: function () {}, prune: function () {} },
        getJson: function (url) { asks.push(url); return answer(); },
        streams: { pub: { sub: function () {}, unsub: function () {}, hooks: hooks } },
        CF: { symbol: function () { return (opt && opt.sym) || 'BTCUSDT'; }, ind: {}, redraw: function () {}, active: opt && opt.active, onActive: opt && opt.onActive }
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.Book = Book;', ctx);
    return {
        Book: ctx.Book, asks: asks, hooks: hooks, ctx: ctx,
        run: async function (ms) {
            var end = now + ms;
            for (;;) {
                await new Promise(function (r) { setImmediate(r); });      // let promise callbacks schedule their timers
                timers.sort(function (x, y) { return x.at - y.at; });
                if (!timers.length || timers[0].at > end) break;
                var t = timers.shift(); now = t.at; t.fn();
            }
            now = end;
        }
    };
}

test('a snapshot that keeps failing is asked about a dozen times in 10 minutes, not 200', async function () {
    var m = bookCtx(function () { return Promise.reject(new Error('HTTP 451')); });
    m.Book.start();
    await m.run(600000);
    assert.ok(m.asks.length >= 10 && m.asks.length <= 16, String(m.asks.length));
    var before = m.asks.length;
    m.hooks.forEach(function (h) { h(); });                            // the socket came back: ask at once
    await m.run(10);
    assert.equal(m.asks.length, before + 1);
    m.Book.stop();
    await m.run(600000);
    assert.equal(m.asks.length, before + 1, 'nothing more once stopped');
});

test('one success starts the delay over', async function () {
    var fail = true;
    var m = bookCtx(function () { return fail ? Promise.reject(new Error('offline')) : Promise.resolve({ lastUpdateId: 5, bids: [['100', '1']], asks: [['101', '1']] }); });
    m.Book.start();
    await m.run(200000);                                              // several failures: the delay has grown
    fail = false; m.hooks.forEach(function (h) { h(); }); await m.run(10);
    assert.equal(m.Book.has, true); assert.equal(m.Book.fails, 0);
});

test('best bid / ask: a removed best level rescans only its own side, and the quotes stay exact', async function () {
    var scans = { bids: 0, asks: 0 };
    var m = bookCtx(function () { return Promise.resolve({ lastUpdateId: 10, bids: [], asks: [] }); });
    m.Book.start(); await m.run(10);
    var B = m.Book, bids = B.bids, asks = B.asks;
    for (var i = 1; i <= 500; i++) { bids.set(1000 - i, 1); asks.set(1000 + i, 1); }
    // count full walks of each side from here on
    var fb = bids.forEach, fa = asks.forEach;
    bids.forEach = function (f) { scans.bids++; return fb.call(bids, f); };
    asks.forEach = function (f) { scans.asks++; return fa.call(asks, f); };
    B.best = null; B.quotes();
    scans.bids = scans.asks = 0;
    var last = 10, seed = 1;
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    for (var k = 0; k < 400; k++) {
        var q = B.quotes(), b = [], a = [];
        if (k % 4 === 0) b.push([String(q.bid), '0']);                    // the best bid is taken out
        else b.push([String(Math.floor(q.bid - 1 - rnd() * 50)), rnd() < 0.3 ? '0' : '2']);
        if (k % 4 === 1 && rnd() < 0.5) b.push([String(q.bid + 0.5), '3']); // a better bid comes in
        a.push([String(Math.ceil(q.ask + 1 + rnd() * 50)), rnd() < 0.3 ? '0' : '2']);
        B.onDiff({ s: 'BTCUSDT', U: last + 1, u: last + 2, pu: last, b: b, a: a }); last += 2;
        var hb = -Infinity, la = Infinity;
        fb.call(bids, function (x, p) { if (p > hb) hb = p; }); fa.call(asks, function (x, p) { if (p < la) la = p; });
        var got = B.quotes(); assert.equal(got.bid, hb, 'bid after diff ' + k); assert.equal(got.ask, la, 'ask after diff ' + k);
    }
    assert.ok(scans.bids >= 90 && scans.bids <= 110, 'the bid side is walked when its best goes: ' + scans.bids);
    assert.equal(scans.asks, 0, 'the ask side, whose best never went, is never walked');
});

test('an interval switch (the heatmap stops and starts) keeps the live book: no new snapshot', async function () {
    var on = true, xb = [], opt = { active: function () { return on; } };
    var m = bookCtx(function () { return Promise.resolve({ lastUpdateId: 5, bids: [['100', '1']], asks: [['101', '1']] }); }, opt);
    m.ctx.XB.stop = function () { xb.push('stop'); };
    m.Book.start(); await m.run(10);
    assert.equal(m.asks.length, 1); assert.equal(m.Book.has, true);
    m.Book.stop(); await m.run(800);                                  // the candles of the new interval are on their way
    assert.equal(m.Book.has, true, 'kept for a moment');
    m.Book.start(); await m.run(60000);
    assert.equal(m.asks.length, 1, 'handed back as it is, not asked for again');
    assert.equal(m.Book.has, true); assert.deepEqual(xb, [], 'the other exchanges kept too');
    m.Book.stop(); await m.run(6000);
    assert.equal(m.Book.has, false, 'nobody came back: gone'); assert.deepEqual(xb, ['stop']);
    // another coin within the moment starts over
    m.Book.start(); await m.run(10); m.Book.stop(); await m.run(100);
    opt.sym = 'ETHUSDT'; m.Book.start(); await m.run(10);
    assert.equal(m.Book.sym, 'ETHUSDT'); assert.equal(m.asks.length, 3);
    assert.ok(/ETHUSDT/.test(m.asks[2]));
    // off screen it goes at once
    on = false; m.Book.stop();
    assert.equal(m.Book.has, false);
});

test('leaving the screen while the book is kept for a moment lets it go then, not when the app comes back', async function () {
    var on = true, xb = [], hooks = [], unsubs = [];
    var opt = { active: function () { return on; }, onActive: function (fn) { hooks.push(fn); } };
    var m = bookCtx(function () { return Promise.resolve({ lastUpdateId: 5, bids: [['100', '1']], asks: [['101', '1']] }); }, opt);
    m.ctx.XB.stop = function () { xb.push('stop'); };
    m.ctx.streams.pub.unsub = function (n) { unsubs.push(n); };
    assert.equal(hooks.length, 1, 'the book listens to the chart leaving the screen');
    m.Book.start(); await m.run(10);
    m.Book.stop();                                                    // an interval switch: kept for the next user
    await m.run(500);
    assert.equal(m.Book.has, true);
    on = false; hooks.forEach(function (h) { h(false); });            // the app goes to the background right after
    assert.equal(m.Book.has, false, 'gone at once');
    assert.deepEqual(xb, ['stop'], 'the other exchanges\' books closed with it');
    assert.equal(unsubs.length, 1, 'the depth stream given back');
    await m.run(60000);
    assert.deepEqual(xb, ['stop'], 'nothing left to end later');
    // a book in use is not touched by the hook (its feature's stop does that)
    on = true; m.Book.start(); await m.run(10);
    hooks.forEach(function (h) { h(true); });
    assert.equal(m.Book.has, true);
});

test('a kept book handed back follows the stream speed asked for while it waited', async function () {
    var subs = [], opt = { active: function () { return true; } };
    var m = bookCtx(function () { return Promise.resolve({ lastUpdateId: 5, bids: [['100', '1']], asks: [['101', '1']] }); }, opt);
    m.ctx.streams.pub.sub = function (n) { subs.push('+' + n); };
    m.ctx.streams.pub.unsub = function (n) { subs.push('-' + n); };
    // the order-book panel (100 ms) is closed and the walls (500 ms) turned on in the same moment (a profile switch)
    m.Book.setFast(true); m.Book.start(); await m.run(10);
    assert.deepEqual(subs, ['+btcusdt@depth@100ms']);
    m.Book.stop(); m.Book.setFast(false);                             // the panel's stop: the book first, then its speed
    m.Book.start(); await m.run(2000);
    assert.deepEqual(subs, ['+btcusdt@depth@100ms', '-btcusdt@depth@100ms', '+btcusdt@depth@500ms'], 'back to 500 ms');
    assert.equal(m.asks.length, 2, 'the new stream\'s chain starts from a new snapshot');
    // and the other way: the panel opens (100 ms) right after the walls left
    m.Book.stop(); m.Book.setFast(true); m.Book.start(); await m.run(2000);
    assert.equal(subs[subs.length - 1], '+btcusdt@depth@100ms');
    assert.equal(m.Book.name, 'btcusdt@depth@100ms');
});
