// The OI pane (flow.js): the change the legend reads for a candle is the change its bar shows, on every interval.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function ctx(candles, sec) {
    var src = load.read('flow.js');
    var a = src.indexOf('function candleAt('), b = src.indexOf('// small text with a halo', a);
    var c0 = src.indexOf('var oi = {'), c1 = src.indexOf('\n', c0);
    var d0 = src.indexOf('function oiVal('), d1 = src.indexOf('// Binance keeps only the last 30 days', d0);
    var e0 = src.indexOf('function oiAll('), e1 = src.indexOf("CF.registerSub('oi'", e0);
    var c = {
        Math: Math, UP: function () { return 'up'; }, DOWN: function () { return 'down'; },
        CF: { candles: function () { return candles; }, secs: function () { return sec; }, nextOpen: function (t) { return t + sec; },
              S: function () { return { unit: 'usd', color: '#FFB300' }; }, hexA: function (x) { return x; } }
    };
    vm.createContext(c);
    vm.runInContext(src.slice(c0, c1) + '\n' + src.slice(a, b) + src.slice(d0, d1) + src.slice(e0, e1) +
        '\nthis.oi = oi; this.oiAt = oiAt; this.oiPoints = oiPoints; this.oiDeltas = oiDeltas;', c);
    return c;
}
function series(t0, step, n, liveFrom) {
    var out = [];
    for (var i = 0; i < n; i++) out.push({ time: t0 + i * step, coin: 1000 + 37 * Math.sin(i / 3) + i, usd: 5e7 + 1e6 * Math.sin(i / 3) + 1e4 * i });
    return liveFrom == null ? out : out.slice(0, liveFrom);
}
// every candle with a bar: legend's cur - prev equals the bar
function sameAsBars(m, msg) {
    var bars = m.oiDeltas(m.oiPoints()), byT = {};
    bars.forEach(function (p) { byT[p.time] = p.value; });
    var seen = 0;
    Object.keys(byT).forEach(function (t) {
        var r = m.oiAt(+t);
        assert.ok(r && r.prev, msg + ': a previous sample for ' + t);
        assert.ok(Math.abs((r.cur.usd - r.prev.usd) - byT[t]) < 1e-6, msg + ' @' + t + ': legend ' + (r.cur.usd - r.prev.usd) + ' vs bar ' + byT[t]);
        seen++;
    });
    assert.ok(seen > 5, msg + ': bars to compare');
}

test('weekly candles with daily samples: the change is from the week before, like the bar', function () {
    var W = 7 * 86400, t0 = Date.UTC(2026, 5, 1) / 1000;                  // a Monday
    var cs = []; for (var i = 0; i < 20; i++) cs.push({ time: t0 + i * W });
    var m = ctx(cs, W);
    m.oi.pts = series(t0, 86400, 20 * 7);
    sameAsBars(m, '1w');
    var r = m.oiAt(t0 + 5 * W);
    assert.equal(r.cur.time, t0 + 5 * W + 6 * 86400, 'the week\'s last day');
    assert.equal(r.prev.time, t0 + 5 * W - 86400, 'the last day of the week before');
});

test('1-minute candles with 5-minute samples and live samples: the change is still sample to sample', function () {
    var t0 = Date.UTC(2026, 5, 1) / 1000, cs = [];
    for (var i = 0; i < 300; i++) cs.push({ time: t0 + i * 60 });
    var m = ctx(cs, 60);
    m.oi.pts = series(t0, 300, 50);
    var live = series(t0 + 250 * 60, 60, 50);                               // one per candle from candle 250 on
    m.oi.lv = live;
    sameAsBars(m, '1m');
    var r = m.oiAt(t0 + 123 * 60);                                          // between two history samples
    assert.equal(r.cur.time, t0 + 120 * 60); assert.equal(r.prev.time, t0 + 115 * 60);
    r = m.oiAt(t0 + 250 * 60);                                              // the first live sample: from the history before it
    assert.equal(r.cur, live[0]); assert.equal(r.prev.time, t0 + 245 * 60);
    r = m.oiAt(t0 + 260 * 60);
    assert.equal(r.cur, live[10]); assert.equal(r.prev, live[9]);
});
