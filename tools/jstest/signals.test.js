// Exhaustion markers (signals.js): the Sell Climax marks from 1h candles.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), vm = require('vm');

var T0 = 1700000000 - 1400 * 3600;
function load(secs, cs) {
    var noop = function () {};
    var CF = {
        C: {}, ind: {}, defineSettings: noop, onData: noop, legendItems: noop,
        S: function () { return { sc: true, len: 20, auto: true, low: true, high: false }; },
        candles: function () { return cs; }, secs: function () { return secs; }, interval: function () { return secs === 900 ? '15m' : '1h'; },
        symbol: function () { return 'BTCUSDT'; }, venue: function () { return 'bn'; }, nextOpen: function (t) { return t + secs; }
    };
    var ctx = { window: { CF: CF }, setInterval: noop, fetch: function () { return new Promise(function () {}); }, Math: Math, JSON: JSON, Date: Date, document: { hidden: false } };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'signals.js'), 'utf8'), ctx);
    return ctx.window.__sig;
}
// 1,499 closed hours; every 23rd one makes a new low on five times the volume with taker selling
function hours() {
    var hs = [];
    for (var i = 0; i < 1499; i++) {
        var v = 10 + (i * 7) % 13, big = i % 23 === 0;
        hs.push({ t: T0 + i * 3600, h: 101, l: big ? 90 - i * 0.01 : 99 + 3 * Math.sin(i / 9), v: big ? v * 5 : v, b: big ? v * 0.5 : v * ((i * 13) % 10) / 10, q: v * 100 });
    }
    return hs;
}
function candles(n, secs) {
    var cs = [];
    for (var i = 0; i < n; i++) { var p = 100 + 5 * Math.sin(i / 30); cs.push({ time: T0 + i * secs, open: p, high: p + 1, low: p - 1 - (i % 17 === 0 ? 3 : 0), close: p, volume: 10 }); }
    return cs;
}

test('a candle opening does not work out the qualifying hours again, and the marks stay the same', function () {
    var cs = candles(5000, 900), S = load(900, cs), sc = S.sc;
    sc.hours = hours(); sc.sym = 'BTCUSDT';
    S.scCompute();
    var hits = sc.hits, before = JSON.stringify(sc.list);
    assert.ok(sc.list.length > 10, 'marks found: ' + sc.list.length);
    sc.list.forEach(function (m) {
        // on 15m candles the mark sits on the candle with the hour's lowest low
        var inHour = cs.filter(function (c) { return c.time >= m.hour && c.time < m.hour + 3600; });
        var low = Math.min.apply(null, inHour.map(function (c) { return c.low; }));
        assert.equal(cs[m.i].low, low);
    });
    cs.push({ time: cs[cs.length - 1].time + 900, open: 100, high: 101, low: 99, close: 100, volume: 10 });
    S.scCompute();
    assert.equal(sc.hits, hits, 'the hours were not scanned again');
    assert.equal(JSON.stringify(sc.list), before);
    // new hours (the next fetch) are scanned again
    sc.hours = hours().slice(0, 1400);
    S.scCompute();
    assert.notEqual(sc.hits, hits);
    assert.ok(sc.list.every(function (m) { return m.hour < T0 + 1400 * 3600; }));
});

test('on 1h candles each mark sits on its own hour', function () {
    var hs = hours(), cs = candles(1500, 3600), S = load(3600, cs);
    S.sc.hours = hs; S.sc.sym = 'BTCUSDT'; S.scCompute();
    assert.ok(S.sc.list.length > 10);
    S.sc.list.forEach(function (m) { assert.equal(cs[m.i].time, m.hour); });
});
