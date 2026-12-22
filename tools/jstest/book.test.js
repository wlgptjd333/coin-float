// The order book (flow.js Book): a snapshot that keeps failing (offline, or refused for good in a blocked region) is
// asked again with a growing delay, not every 3 s forever; the socket coming back asks at once.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function bookCtx(answer) {
    var src = load.read('flow.js');
    var a = src.indexOf('function applyDiff('), b = src.indexOf("// ---- other exchanges' books", a);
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
        CF: { symbol: function () { return 'BTCUSDT'; }, ind: {}, redraw: function () {} }
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.Book = Book;', ctx);
    return {
        Book: ctx.Book, asks: asks, hooks: hooks,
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
