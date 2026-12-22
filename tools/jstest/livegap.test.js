// The browser's live alert check (alerts.js webLiveCandle) after missing candles: a failed history download must not
// let the check run against a hole, and a candle that closes after the hole must not be appended.
'use strict';
var test = require('node:test'), assert = require('node:assert'), vm = require('vm');
var load = require('./load');
var M = 60000;

// the source between two markers of alerts.js (start included, end excluded); fails loudly when a marker moves
function slice(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    assert.ok(a > 0 && b > a, 'markers in alerts.js: ' + start);
    return src.slice(a, b);
}
function live() {
    var src = load.read('alerts.js');
    var code = slice(src, 'var IV_MS =', '\n') + '\n' + slice(src, 'function webFollows(', 'function webChime()') +
        slice(src, 'function webLiveHistory(', 'var btn = document');
    var ctx = { clock: 0, fetches: [], checked: [] };
    ctx.Date = { now: function () { return ctx.clock; } };
    ctx.wl = { v: { bn: { quiet: 0 } } };
    ctx.webVenue = function () { return 'bn'; };
    ctx.isLive = function () { return true; };
    ctx.data = { rules: [{ id: 'a', on: true, symbol: 'BTCUSDT', interval: '1m' }], fired: [] };
    ctx.webEvalRule = function (r, bars) { ctx.checked.push(bars.map(function (b) { return b.t; })); return null; };
    // each download waits until the test answers it
    ctx.webFetchBars = function () { return new Promise(function (res) { ctx.fetches.push(res); }); };
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    return ctx;
}
function bars(from, to) { var out = []; for (var t = from; t <= to; t += M) out.push({ t: t, o: 1, h: 1, l: 1, c: 1, v: 1, tb: 1 }); return out; }
function tick(e, f, t, closed) { e.clock += 1000; e.webLiveCandle(f, { t: t, o: 1, h: 1, l: 1, c: 1, v: 1, tb: 1 }, !!closed); }
function settle() { return new Promise(function (r) { setImmediate(r); }); }

test('candles follow without a hole', function () {
    var e = live();
    assert.ok(e.webFollows(10 * M, 11 * M, M, false, undefined));
    assert.ok(!e.webFollows(10 * M, 10 * M, M, false, undefined));
    assert.ok(!e.webFollows(10 * M, 30 * M, M, false, undefined));            // a hole
    assert.ok(e.webFollows(10 * M, 30 * M, M, false, 30 * M));                // its download succeeded: the market was closed
    assert.ok(e.webFollows(10 * M, 13 * M, M, true, undefined));              // a weekly feed, as the check treats it
    assert.ok(!e.webFollows(null, 10 * M, M, false, 10 * M));
});

test('a failed gap download keeps the check off and the hole out of the candles', async function () {
    var e = live(), f = { sym: 'BTCUSDT', iv: '1m', bars: bars(0, 10 * M), forming: null, evalAt: 0, loadAt: 0 };
    // the socket comes back 20 minutes later: a gap, downloaded at once, nothing checked
    tick(e, f, 30 * M);
    assert.strictEqual(e.fetches.length, 1);
    assert.strictEqual(e.checked.length, 0);
    e.fetches.shift()([]); await settle();                                     // the download failed
    // the next ticks: still no check against the old candles, and no new download before the backoff
    tick(e, f, 30 * M); tick(e, f, 30 * M);
    assert.strictEqual(e.checked.length, 0);
    assert.strictEqual(e.fetches.length, 0);
    // after the backoff the same gap is asked for again
    e.clock += 6000; tick(e, f, 30 * M);
    assert.strictEqual(e.fetches.length, 1);
    e.fetches.shift()(null); await settle();                                   // failed again
    // the candle closes: it is not appended after the hole
    tick(e, f, 31 * M);
    assert.strictEqual(f.bars[f.bars.length - 1].t, 10 * M);
    assert.strictEqual(e.checked.length, 0);
    // a new gap: downloaded at once; this time the candles come, with the one that closed meanwhile kept
    assert.strictEqual(e.fetches.length, 1);
    e.fetches.shift()(bars(0, 29 * M)); await settle();
    assert.deepStrictEqual(f.bars.slice(-2).map(function (b) { return b.t; }), [29 * M, 30 * M]);
    tick(e, f, 31 * M);
    assert.strictEqual(e.checked.length, 1);
    assert.deepStrictEqual(e.checked[0].slice(-3), [29 * M, 30 * M, 31 * M]);
});

test('a market that was closed is checked once its download succeeded', async function () {
    var e = live(), f = { sym: 'BTCUSDT', iv: '1m', bars: bars(0, 10 * M), forming: null, evalAt: 0, loadAt: 0 };
    tick(e, f, 30 * M);
    e.fetches.shift()(bars(0, 10 * M)); await settle();                        // the history still ends at the close
    tick(e, f, 30 * M);
    assert.strictEqual(e.checked.length, 1);
    assert.strictEqual(e.fetches.length, 0);
    // its first candle closes and is kept; the next one follows it
    tick(e, f, 31 * M);
    assert.deepStrictEqual(f.bars.slice(-2).map(function (b) { return b.t; }), [10 * M, 30 * M]);
    assert.strictEqual(e.checked.length, 2);
});
