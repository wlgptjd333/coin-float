// The trade engine's history back-fill (orderflow.js pump / onAgg): a reconnect gap of hours fetches only the trades
// inside the footprint's history window, not every trade back to where the old connection stopped.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
var RATE = 10;                                                       // trades per second on the fake exchange
function engine(histH) {
    var now = 1.8e12, timers = [], asked = [];
    var T0 = now - 24 * 3600000;                                       // trade id 0 at T0, RATE a second since
    var timeOf = function (id) { return T0 + Math.floor(id * 1000 / RATE); };
    var ctx = {
        Math: Math, Map: Map, Set: Set, Infinity: Infinity, Object: Object, Array: Array, Promise: Promise, console: console,
        Date: { now: function () { return now; } },
        setTimeout: function (fn, ms) { var t = { fn: fn, at: now + (ms || 0), id: timers.length + 1 + Math.random() }; timers.push(t); return t.id; },
        clearTimeout: function (id) { timers = timers.filter(function (t) { return t.id !== id; }); },
        fp: { active: false }, saveSoon: function () {}, FAPI: 'https://fapi.binance.com',
        CF: { S: function () { return { hist: String(histH) }; }, netWait: function () { return 0; }, redraw: function () {}, scheduleLegend: function () {},
            ind: {}, secs: function () { return 60; }, orderTimer: function () { return { begin: function () {}, cancel: function () {} }; } }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('orderflow.js'), 'var REQ_GAP_MS', '// ---- IndexedDB'), ctx);
    ctx.getJson = function (url) {
        asked.push(url);
        var m = /fromId=(\d+)&limit=(\d+)/.exec(url), from = +m[1], n = +m[2], rows = [];
        for (var id = from; id < from + n; id++) rows.push({ a: id, p: '100', q: '1', T: timeOf(id), m: id % 2 === 0 });
        return Promise.resolve(rows);
    };
    vm.runInContext('E.users = 1; E.sym = "BTCUSDT"; E.tick = 0.1;', ctx);
    return {
        E: ctx.E, asked: asked, ctx: ctx,
        trade: function (id) { now = timeOf(id); ctx.onAgg({ s: 'BTCUSDT', a: id, p: '100', q: '1', T: timeOf(id), m: false }); },
        run: async function () {
            for (var k = 0; k < 100000; k++) {
                await new Promise(function (r) { setImmediate(r); });
                timers.sort(function (x, y) { return x.at - y.at; });
                if (!timers.length) break;
                var t = timers.shift(); if (t.at > now) now = t.at; t.fn();
            }
        },
        timeOf: timeOf
    };
}

test('a gap of 10 hours is filled back only to the 4-hour history window', async function () {
    var x = engine(4), first = 100000, back = first + 10 * 3600 * RATE;
    x.trade(first); x.trade(first + 1);                                // live, then the chart left in the background
    x.trade(back);                                                    // shown again 10 hours later: a gap of 360,000 trades
    var shown = x.ctx.Date.now();
    await x.run();
    var window = 4 * 3600 * RATE / 1000;                              // 144 requests cover the window
    assert.ok(x.asked.length >= window - 3 && x.asked.length <= window + 2, 'requests: ' + x.asked.length + ' (the whole gap is 360)');
    assert.equal(x.E.bf.q.length, 0);
    assert.equal(x.E.bf.done, x.E.bf.total, 'the progress ends at 100 %');
    // the window itself is complete: the newest held range reaches from before the window start up to the live trade
    var live = x.E.cov[x.E.cov.length - 1];
    assert.equal(live.a1, back);
    assert.ok(live.t0 <= shown - 4 * 3600000 + 300000, 'covered from ' + new Date(live.t0).toISOString());
});

test('a short gap inside the window is still filled completely', async function () {
    var x = engine(4), first = 100000;
    x.trade(first); x.trade(first + 25000);                           // 40 minutes missed
    await x.run();
    assert.equal(x.asked.length, 25);
    assert.equal(x.E.cov.length, 1, 'one gap-free range');
    assert.equal(x.E.cov[0].a0, first); assert.equal(x.E.cov[0].a1, first + 25000);
});
