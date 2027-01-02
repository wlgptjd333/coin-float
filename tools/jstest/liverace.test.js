// Live candles against data that comes late (chart.js): an update held back by the redraw interval, and a REST answer
// that was on its way while the socket went on, must not put older numbers over newer ones.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function cut(start, end) {
    var src = load.read('chart.js'), a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found in chart.js: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
function clock() {
    var now = 1.7e12, seq = 0, timers = [];
    return {
        Date: { now: function () { return now; } },
        setTimeout: function (fn, ms) { timers.push({ id: ++seq, at: now + (ms || 0), fn: fn }); return seq; },
        clearTimeout: function (id) { timers = timers.filter(function (t) { return t.id !== id; }); },
        advance: function (ms) {
            var end = now + ms;
            for (;;) {
                timers.sort(function (a, b) { return a.at - b.at; });
                if (!timers[0] || timers[0].at > end) break;
                var t = timers.shift(); now = Math.max(now, t.at); t.fn();
            }
            now = end;
        }
    };
}
var T = 1.7e9;
function bar(i, close, v) { return { time: T + i * 60, open: 100, high: 200, low: 50, close: close, volume: v, buy: v / 2, qv: v * 100, qb: v * 50, n: 1 }; }
function raw(i, close, v) { return [(T + i * 60) * 1000, 100, 200, 50, close, v, 0, v * 100, 1, v / 2, v * 50]; }
function msg(i, close, v, x) { return { t: (T + i * 60) * 1000, o: 100, h: 200, l: 50, c: close, v: v, V: v / 2, q: v * 100, Q: v * 50, n: 1, x: !!x }; }

function chartCtx() {
    var c = clock(), none = function () {}, answer = [];
    var ctx = {
        Date: c.Date, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, Math: Math, Array: Array, Promise: Promise,
        S: function () { return { live: 400 }; }, rpActive: function () { return false; }, klineHeld: null, candles: [bar(0, 100, 10)],
        provisional: false, loadedKey: 'BTCUSDT|1m', symbol: 'BTCUSDT', interval: '1m', loadSeq: 1, curSec: function () { return 60; }, freshAt: 0,
        MAX_BARS: 5000, D: null, newD: none, computeAllInd: none, chartType: 'candle', toHA: none, setAllData: none, refitLowerPanes: none,
        scheduleLegend: none, DR: { redraw: none }, reload: function () { ctx.reloaded = true; }, pushLast: none, showPrice: none,
        reportClose: none, updateCountdown: none, crossTime: 1,
        getKlines: function () { return new Promise(function (res) { answer.push(res); }); },
        parseRows: function (a) { return { rows: a.map(function (k) { return { time: k[0] / 1000, open: k[1], high: k[2], low: k[3], close: k[4], volume: k[5], qv: k[7], buy: k[9], qb: k[10] }; }) }; }
    };
    vm.createContext(ctx);
    vm.runInContext(cut('function withLive(', '// =====================================================================================================\n// Native API'), ctx);
    return { ctx: ctx, c: c, answer: answer, last: function (n) { var a = ctx.candles; return a[a.length - n]; } };
}
var settle = function () { return new Promise(function (r) { setImmediate(r); }); };

test('a closed candle keeps its final numbers when an older update was still waiting to be drawn', function () {
    var k = chartCtx();
    k.ctx.onKline(msg(0, 101, 11));                                  // drawn at once
    k.c.advance(250); k.ctx.onKline(msg(0, 102, 12));                // held back by the redraw interval
    k.c.advance(100); k.ctx.onKline(msg(0, 105, 15, true));          // the closing message
    k.c.advance(1000);
    assert.equal(k.last(1).close, 105, 'the timer does not put the older close back');
    assert.equal(k.last(1).volume, 15);
    k.ctx.onKline(msg(1, 106, 1));
    assert.equal(k.last(2).close, 105, 'nor does the next candle');
});

test('an update held back is still drawn by the timer, and before the next candle opens', function () {
    var k = chartCtx();
    k.ctx.onKline(msg(0, 101, 11));
    k.c.advance(100); k.ctx.onKline(msg(0, 102, 12));
    assert.equal(k.last(1).close, 101);
    k.c.advance(400);
    assert.equal(k.last(1).close, 102, 'by the timer');
    k.c.advance(100); k.ctx.onKline(msg(0, 103, 13));
    k.ctx.onKline(msg(1, 104, 1));
    assert.equal(k.last(2).close, 103, 'by the next candle');
});

test('a resync answer taken before a candle closed does not undo the close or the candle after it', async function () {
    var k = chartCtx();
    k.ctx.candles = [bar(0, 100, 10), bar(1, 101, 5)];
    k.ctx.resync();
    k.ctx.onKline(msg(1, 109, 30, true));                            // candle 1 closes while the answer is on its way
    k.c.advance(500); k.ctx.onKline(msg(2, 110, 2));                 // and candle 2 opens
    k.answer[0]([raw(0, 99, 12), raw(1, 103, 20)]);
    await settle();
    assert.deepEqual(Array.from(k.ctx.candles, function (b) { return [b.time - T, b.close, b.volume]; }),
        [[0, 99, 12], [60, 109, 30], [120, 110, 2]], 'the older candle is corrected, the live ones stay');
});

test('a resync answer newer than the candles on screen replaces them', async function () {
    var k = chartCtx();
    k.ctx.candles = [bar(0, 100, 10), bar(1, 101, 5)];
    k.ctx.resync();
    k.answer[0]([raw(1, 103, 20), raw(2, 104, 21), raw(3, 105, 3)]);
    await settle();
    assert.deepEqual(Array.from(k.ctx.candles, function (b) { return b.close; }), [100, 103, 104, 105]);
});

test('spot CVD: a late page does not put older numbers over the live spot candles', async function () {
    var pending = [];
    var ctx = {
        Math: Math, Map: Map, Date: Date, Array: Array, Promise: Promise, JSON: JSON, Infinity: Infinity,
        S: function () { return { unit: 'usd', spot: true }; }, LS: { get: function (k, d) { return d; }, set: function () {} },
        symbol: 'BTCUSDT', interval: '1m', ind: { cvd: true }, active: true, candles: [bar(0, 1, 1), bar(1, 1, 1)], subLive: {}, P: {},
        curSec: function () { return 60; }, scheduleLegend: function () {}, setTimeout: setTimeout, clearTimeout: clearTimeout,
        netFetch: function (u, o, read) { return new Promise(function (res) { pending.push(function (rows) { res(read({ ok: true, status: 200, json: function () { return rows; } })); }); }); },
        netJson: function () { return new Promise(function (res) { pending.push(res); }); }
    };
    vm.createContext(ctx);
    vm.runInContext(cut('var spot = {', 'function spotLive(') + cut('function spotTail(', 'var CVDSPOT') + '\nthis.spot = spot; this.spotFill = spotFill; this.spotTail = spotTail;', ctx);
    function row(i, qv) { return [(T + i * 60) * 1000, 0, 0, 0, 0, 0, 0, String(qv), 0, 0, String(qv / 2)]; }
    ctx.spotFill();
    ctx.spot.map.set(T + 60, { qv: 50, qb: 30 });                    // the socket went on while the page was on its way
    pending.shift()([row(0, 10), row(1, 20)]);
    await settle();
    assert.equal(ctx.spot.map.get(T).qv, 10);
    assert.equal(ctx.spot.map.get(T + 60).qv, 50, 'first page');
    ctx.spot.last = Math.floor(Date.now() / 60000) * 60;
    ctx.spotTail(function () {});
    ctx.spot.map.set(T + 60, { qv: 70, qb: 40 });
    pending.shift()([row(1, 60), row(2, 5)]);
    await settle();
    assert.equal(ctx.spot.map.get(T + 60).qv, 70, 'candles missed');
    assert.equal(ctx.spot.map.get(T + 120).qv, 5);
});
