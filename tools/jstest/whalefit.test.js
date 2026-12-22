// pro.js whale CVD: with an axis per line, a class that hardly moved is not blown up to the full height of the pane.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function whale(axis, deltas) {
    var src = load.read('pro.js');
    var a = src.indexOf('var CLS = ['), b = src.indexOf("CF.registerFeature('whale'", a);
    if (a < 0 || b < 0) throw new Error('marker not found in pro.js');
    var n = deltas.length, now = 1e6, cs = [];
    for (var i = 0; i < n; i++) cs.push({ time: now - (n - i) * 60 });
    var cfg = { c0: false, c1: true, c2: true, c3: true, c4: true, axis: axis, width: 2 }, series = [], def = null;
    var fitProvider = function (fn) {
        return function (orig) { var r = orig(), x = fn(r.priceRange.minValue, r.priceRange.maxValue); return { priceRange: { minValue: Math.min(x[0], r.priceRange.minValue), maxValue: Math.max(x[1], r.priceRange.maxValue) } }; };
    };
    var CF = {
        S: function () { return cfg; }, defineSettings: function () {}, registerSub: function (k, d) { def = d; },
        candles: function () { return cs; }, interval: function () { return '1m'; }, secs: function () { return 60; }, nextOpen: function (t) { return t + 60; },
        atLeast: function (span) { return fitProvider(function (lo, hi) { var m = (lo + hi) / 2, h = span(lo, hi) / 2; return [m - h, m + h]; }); },
        compactFormat: {}, C: {}
    };
    var chart = {
        addSeries: function (t, o) { var se = { opts: o }; series.push(se); return se; },
        timeScale: function () { return { getVisibleLogicalRange: function () { return { from: 0, to: n - 1 }; } }; }
    };
    // per candle: [bought, sold] of each of the five classes
    var OF = { E: { szVer: 1, gen: 1, cov: [], bf: {} }, histHours: function () { return 4; }, coverOf: function () { return 1; },
        sizes: function (t) { var j = (t - cs[0].time) / 60, s = []; deltas[j].forEach(function (d) { s.push(Math.max(0, d), Math.max(0, -d)); }); return s; } };
    var ctx = { CF: CF, OF: OF, chart: chart, LW: { LineSeries: 'line' }, Date: { now: function () { return now * 1000; } }, Math: Math, Infinity: Infinity };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b), ctx);
    def.create(1, null);
    // the range the engine would fit each line to, from the values of that line alone
    return series.map(function (se, k) {
        var cum = 0, lo = Infinity, hi = -Infinity;
        deltas.forEach(function (d) { cum += d[k]; lo = Math.min(lo, cum); hi = Math.max(hi, cum); });
        var r = se.opts.autoscaleInfoProvider(function () { return { priceRange: { minValue: lo, maxValue: hi } }; }).priceRange;
        return r.maxValue - r.minValue;
    });
}

var rows = [];
for (var i = 0; i < 60; i++) rows.push([0, (i % 2 ? 1 : -1) * 5e5, 3e5, 2e5, i === 30 ? 1000 : 0]);   // 1M+: one tiny order

test('a quiet class on its own axis keeps a floor from the busiest class on screen', function () {
    var h = whale('own', rows), big = Math.max.apply(null, h.slice(1, 4));
    assert.ok(big >= 1e7, 'the 1만~10만 class moved by ' + big);
    assert.ok(h[4] >= 0.25 * big - 1, '1M+ (moved by 1000) fits a range of ' + h[4] + ', it filled the pane');
    assert.equal(h[2], 59 * 3e5, 'a busy class keeps its own range');
});

test('on the shared axis nothing is widened', function () {
    var h = whale('shared', rows);
    assert.equal(h[4], 1000);
});
