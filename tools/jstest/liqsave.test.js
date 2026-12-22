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
