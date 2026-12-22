// The live liquidations' per-minute totals (flow.js) are kept in localStorage, about 0.3 MB for three days of BTC. They
// are saved when the page hides or the coin changes; while on screen the timer is only insurance, and must not rewrite
// that much every few seconds.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function liqCode() {
    var src = load.read('flow.js');
    var a = src.indexOf('var liq = {'), b = src.indexOf('// candle open time -> { L, S, x }', a);
    if (a < 0 || b < 0) throw new Error('marker not found in flow.js');
    var now = 1765000000000, timers = [], writes = [];
    var ctx = {
        Math: Math, Object: Object,
        Date: { now: function () { return now; } },
        setTimeout: function (fn, ms) { timers.push({ fn: fn, at: now + ms }); return timers.length; },
        clearTimeout: function () {},
        LS: { set: function (k, v) { writes.push(k); }, get: function (k, d) { return d; } },
        CF: { symbol: function () { return 'BTCUSDT'; }, S: function () { return { bubbles: false, minUsd: 100000 }; }, redraw: function () {} },
        flashStart: function () {}, liqRefreshSoon: function () {}
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nliq.key = "liq.BTCUSDT"; liq.mkey = "liq.m.BTCUSDT"; this.liqAdd = liqAdd;', ctx);
    return {
        add: ctx.liqAdd, writes: writes,
        run: function (ms) {                                         // let time pass, firing due timers
            var end = now + ms;
            while (true) {
                timers.sort(function (x, y) { return x.at - y.at; });
                if (!timers.length || timers[0].at > end) break;
                var t = timers.shift(); now = t.at; t.fn();
            }
            now = end;
        }
    };
}

test('an hour of steady liquidations rewrites the stored minutes at most 12 times', function () {
    var m = liqCode();
    for (var s = 0; s < 3600; s += 5) { m.add('bn', 1765000000000 + s * 1000, s % 10 ? 'L' : 'S', 90000, 25000); m.run(5000); }
    var minuteWrites = m.writes.filter(function (k) { return k === 'liq.m.BTCUSDT'; }).length;
    assert.ok(minuteWrites >= 11 && minuteWrites <= 12, String(minuteWrites));
});

// leaving the chart and coming back (the app to the background, another coin and back)
function liqLife() {
    var src = load.read('flow.js');
    var a = src.indexOf('var liq = {'), b = src.indexOf('// candle open time -> { L, S, x }', a);
    var c = src.indexOf('var liqUsers = {};'), d = src.indexOf('function liqSyncFade()', c);
    if (a < 0 || b < 0 || c < 0 || d < 0) throw new Error('marker not found in flow.js');
    var now = 1765000000000, sym = 'BTCUSDT', store = {}, writes = [], reads = [];
    var ctx = {
        Math: Math, Object: Object, JSON: JSON,
        Date: { now: function () { return now; } },
        setTimeout: function () { return 1; }, clearTimeout: function () {},
        LS: { set: function (k, v) { writes.push(k); store[k] = JSON.stringify(v); }, get: function (k, dflt) { reads.push(k); return k in store ? JSON.parse(store[k]) : dflt; } },
        CF: { symbol: function () { return sym; }, S: function () { return { bubbles: false, minUsd: 100000 }; }, redraw: function () {} },
        streams: { market: { sub: function () {}, unsub: function () {} } },
        flashStart: function () {}, liqRefreshSoon: function () {}, liqXStart: function () {}, liqXStop: function () {}
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\n' + src.slice(c, d) + '\nthis.liqAdd = liqAdd; this.liqCollect = liqCollect; this.liq = liq;', ctx);
    return { ctx: ctx, writes: writes, reads: reads, store: store, setSym: function (s) { sym = s; } };
}

test('leaving with no new liquidation writes nothing, and coming back to the same coin reads nothing', function () {
    var m = liqLife();
    m.ctx.liqCollect('liq', true);
    m.ctx.liqAdd('bn', 1765000000000 - 60000, 'L', 90000, 250000);
    m.ctx.liqCollect('liq', false);
    assert.deepEqual(m.writes, ['liq.BTCUSDT', 'liq.m.BTCUSDT'], 'what changed is saved');
    var saved = m.store['liq.m.BTCUSDT'];
    m.writes.length = 0; m.reads.length = 0;
    for (var i = 0; i < 5; i++) { m.ctx.liqCollect('liq', true); m.ctx.liqCollect('liq', false); }
    assert.deepEqual(m.writes, [], 'five returns with nothing new: no write');
    assert.deepEqual(m.reads, [], 'and nothing read again');
    m.ctx.liqCollect('liq', true);
    assert.equal(m.ctx.liq.list.length, 1, 'the kept liquidation is there');
    assert.ok(m.ctx.liq.hasMin);
    m.ctx.liqAdd('bn', 1765000000000, 'S', 90000, 300000);
    m.ctx.liqCollect('liq', false);
    assert.deepEqual(m.writes, ['liq.BTCUSDT', 'liq.m.BTCUSDT']);
    assert.notEqual(m.store['liq.m.BTCUSDT'], saved);
});

test('another coin reads its own stored minutes, never the last coin\'s', function () {
    var m = liqLife();
    m.store['liq.m.ETHUSDT'] = JSON.stringify({ '1764999960': { L: 5, S: 0 } }); m.store['liq.ETHUSDT'] = '[]';
    m.ctx.liqCollect('liq', true);
    m.ctx.liqAdd('bn', 1765000000000 - 60000, 'L', 90000, 250000);
    m.ctx.liqCollect('liq', false);
    m.setSym('ETHUSDT'); m.ctx.liqCollect('liq', true);
    assert.deepEqual(Object.keys(m.ctx.liq.min), ['1764999960']);
    assert.equal(m.ctx.liq.min['1764999960'].L, 5);
    m.ctx.liqCollect('liq', false);
    m.setSym('BTCUSDT'); m.ctx.liqCollect('liq', true);
    assert.equal(m.ctx.liq.list.length, 1, 'BTC from storage again');
});
