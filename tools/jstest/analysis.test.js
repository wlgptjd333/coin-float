// Auto analysis (analysis.js): swing levels and trend lines on hand-made candles.
'use strict';
var test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');

function load() {
    var noop = function () {}, ctx = {
        window: {}, document: { getElementById: function () { return null; } }, Math: Math, JSON: JSON, Date: Date
    };
    ctx.window.CF = {
        defineSettings: noop, onData: noop, legendItems: noop, S: function () { return { nSR: '2', nTL: '1', nOB: '1' }; }
    };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'analysis.js'), 'utf8'), ctx);
    return ctx.window.__auto;
}
function bar(t, o, h, l, c) { return { time: t, open: o, high: h, low: l, close: c, volume: 1 }; }
// a zig-zag between 100 and 110 with a slowly rising floor: swing lows on a line, swing highs at one level
function zigzag() {
    var cs = [], t = 0, i, k;
    for (k = 0; k < 8; k++) {
        var lo = 100 + k * 0.5;
        for (i = 0; i < 10; i++) { var p = lo + (110 - lo) * (i / 9); cs.push(bar(t++, p - 0.2, p + 0.3, p - 0.3, p + 0.2)); }
        for (i = 0; i < 10; i++) { var q = 110 - (110 - lo - 0.5) * (i / 9); cs.push(bar(t++, q + 0.2, q + 0.3, q - 0.3, q - 0.2)); }
    }
    return cs;
}

test('levels: swing highs at the same price make one resistance level', function () {
    var cs = zigzag(), r = load().analyze(cs, cs.length - 1);
    var top = r.levels.filter(function (l) { return Math.abs(l.price - 110.3) < 0.5; });
    assert.strictEqual(top.length, 1);
    assert.ok(top[0].touches >= 3, 'touches ' + top[0].touches);
});

test('trend line: rising swing lows give an up line, no down line on flat highs', function () {
    var cs = zigzag(), r = load().analyze(cs, cs.length - 1);
    assert.ok(r.up, 'up line found');
    assert.ok(r.up.slope > 0 && r.up.touches >= 3);
    assert.strictEqual(r.down, null);
});

test('log mode: exponential rising lows match a log trendline but not a linear one', function () {
    var cs = [], t = 0, i, k;
    for (k = 0; k < 5; k++) {
        var lo = 100 * Math.pow(1.35, k), hi = lo * 1.5;
        for (i = 0; i < 10; i++) { var p = lo * Math.pow(hi / lo, i / 9); cs.push(bar(t++, p * 0.99, p * 1.005, p * 0.995, p * 1.002)); }
        var nextLo = 100 * Math.pow(1.35, k + 1);
        for (i = 0; i < 10; i++) { var q = hi * Math.pow(nextLo / hi, i / 9); cs.push(bar(t++, q * 1.01, q * 1.005, q * 0.995, q * 0.998)); }
    }
    var A = load(), last = cs.length - 1;
    var rLog = A.analyze(cs, last, true);
    var rLin = A.analyze(cs, last, false);
    assert.ok(rLog.up && rLog.up.log === true && rLog.up.touches >= 3, 'log up line found');
    assert.strictEqual(rLin.up, null, 'linear up line should fail across exponential lows');
});

test('log mode: bigFib computes geometric 0.5 level in log mode and arithmetic in normal mode', function () {
    var cs = [bar(0, 100, 101, 100, 100)], t = 1, i;
    for (i = 0; i < 15; i++) {
        var p = 100 + 300 * (i / 14);
        cs.push(bar(t++, p, p + 0.5, p - 0.5, p));
    }
    for (i = 0; i < 5; i++) cs.push(bar(t++, 350, 351, 349, 350));
    var A = load(), last = cs.length - 1;
    var fLin = A.bigFib(cs, last, 5, false);
    var fLog = A.bigFib(cs, last, 5, true);
    assert.ok(fLin && fLog);
    var mLin = fLin.levels.filter(function (l) { return l.r === 0.5; })[0].p;
    var mLog = fLog.levels.filter(function (l) { return l.r === 0.5; })[0].p;
    assert.ok(Math.abs(mLin - 250) < 2, 'linear 0.5 near 250, got ' + mLin);
    assert.ok(Math.abs(mLog - 200) < 2, 'log 0.5 near 200, got ' + mLog);
});

test('big channel: rising parallel daily swings give one channel, the forming candle is left out', function () {
    var ctxP = { window: { CF: {} }, Math: Math, JSON: JSON };
    vm.createContext(ctxP);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'patterns.js'), 'utf8'), ctxP);
    var P = ctxP.window.CF.patterns, D = 86400, cs = [], t = 1e9, i, k;
    // a rising channel in log price: floor and roof both grow 1% a candle, swings every 10 candles
    for (k = 0; k < 16; k++) for (i = 0; i < 10; i++) {
        var n = k * 10 + i, f = 100 * Math.exp(0.01 * n), pos = k % 2 ? 1 - i / 9 : i / 9, p = f * Math.exp(0.15 * pos);
        cs.push(bar(t + n * D, p, p * 1.002, p * 0.998, p));
    }
    cs.push(bar(t + cs.length * D, 1, 1e6, 0.01, 1));                    // a wild forming candle must not count
    var r = load().bigChannel(cs, D, P);
    assert.ok(r.ch, 'channel found');
    assert.ok(/^(chup|range)$/.test(r.ch.kind), 'kind ' + r.ch.kind);
    assert.ok(r.ch.up.log && Math.abs(r.ch.up.s - r.ch.dn.s) < 0.004, 'parallel');
    assert.strictEqual(r.t0, t);
    assert.strictEqual(r.until, (cs[cs.length - 2].time + 2 * D) * 1000 + 60000);
});

test('big-timeframe levels: downloaded again once the big candle has closed, not every 5 minutes before', async function () {
    var clock = Date.UTC(2026, 0, 5, 1, 0), calls = 0, H4 = 4 * 3600;
    var FakeDate = function (v) { return new Date(v === undefined ? clock : v); };
    FakeDate.now = function () { return clock; }; FakeDate.UTC = Date.UTC;
    var ctx = { window: {}, document: { getElementById: function () { return null; } }, Math: Math, JSON: JSON, Promise: Promise, Date: FakeDate };
    ctx.window.CF = {
        defineSettings: function () {}, onData: function () {}, legendItems: function () {}, redrawNow: function () {},
        S: function () { return { htf: true, nSR: '1', nTL: '1', nOB: '1' }; }, interval: function () { return '15m'; }, symbol: function () { return 'BTCUSDT'; },
        candles: function () { return []; },
        klines: function () {
            calls++;
            var cs = [], cur = Math.floor(clock / 1000 / H4) * H4;               // the 4h candles, the last one forming
            for (var i = 499; i >= 0; i--) { var t = cur - i * H4, p = 100 + 5 * Math.sin(i / 6); cs.push(bar(t, p, p + 1, p - 1, p)); }
            return Promise.resolve(cs);
        }
    };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'analysis.js'), 'utf8'), ctx);
    var A = ctx.window.__auto, tick = function () { return new Promise(function (r) { setImmediate(r); }); };
    A.bigFetch(); await tick();
    assert.strictEqual(calls, 1);
    assert.ok(A.big.r, 'levels read');
    for (var m = 0; m < 30; m++) { clock += 5 * 60000; A.bigFetch(); await tick(); }   // 01:05 ... 03:30: 15m candles open
    assert.strictEqual(calls, 1, 'no download while the 00:00 4h candle is still forming');
    clock = Date.UTC(2026, 0, 5, 4, 2); A.bigFetch(); await tick();                // it closed at 04:00
    assert.strictEqual(calls, 2);
    assert.strictEqual(A.closeOf(Date.UTC(2026, 1, 1) / 1000, Date.UTC(2026, 0, 1) / 1000, '1M'), Date.UTC(2026, 2, 1) / 1000, 'a month closes when the next one starts');
});

test('flat candles: no Fibonacci drawn on one price', function () {
    var cs = [], i;
    for (i = 0; i < 200; i++) cs.push(bar(i, 1, 1, 1, 1));
    var A = load(), r = A.analyze(cs, 198, true);
    assert.strictEqual(r.atr, 0);
    assert.strictEqual(A.bigFib(cs, 198, r.atr, false), null);
    assert.strictEqual(A.bigFib(cs, 198, r.atr, true), null);
});

test('a resync that corrects closed candles (same count and times) finds the lines again', function () {
    var cs = zigzag(), ver = 1, noop = function () {}, ctx = {
        window: {}, document: { getElementById: function () { return null; } }, Math: Math, JSON: JSON, Date: Date
    };
    ctx.window.CF = {
        defineSettings: noop, onData: noop, legendItems: noop, S: function () { return { nSR: '2', nTL: '1', nOB: '1' }; },
        interval: function () { return '15m'; }, symbol: function () { return 'BTCUSDT'; }, candles: function () { return cs; },
        dataVer: function () { return ver; }
    };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'analysis.js'), 'utf8'), ctx);
    var A = ctx.window.__auto;
    A.compute();
    var r0 = A.st.r;
    assert.ok(r0, 'lines found');
    A.compute();
    assert.strictEqual(A.st.r, r0, 'nothing new: not worked out again');
    // the exchange's copy of the same candles, every closed price 5 % higher
    cs = cs.map(function (c) { return { time: c.time, open: c.open * 1.05, high: c.high * 1.05, low: c.low * 1.05, close: c.close * 1.05, volume: 1 }; });
    A.compute();
    assert.strictEqual(A.st.r, r0, 'same count and times, same data version: kept (the key alone cannot tell)');
    ver++;
    A.compute();
    assert.notStrictEqual(A.st.r, r0, 'a new data version: worked out again');
    assert.ok(Math.abs(A.st.r.atr - r0.atr * 1.05) < 1e-9, 'from the corrected candles');
});
