// Indicator values against straightforward reference implementations.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var load = require('./load');

var SETTINGS = {
    ma: { lines: [{ p: 5, t: 'sma', on: true }, { p: 3, t: 'sma', on: false }] },
    ema: { lines: [{ p: 10, t: 'ema', on: true }] },
    boll: { period: 20, mult: 2 },
    rsi: { period: 14, maOn: true, maLen: 5, maType: 'sma' },
    macd: { fast: 12, slow: 26, signal: 9, oscType: 'ema', sigType: 'ema' },
    cvd: { reset: 'day', unit: 'coin', xex: false },
    vol: { maOn: true, maLen: 20 },
    vwap: { anchor: 'day', m1: 1, m2: 2 },
    st: { period: 10, factor: 3 }
};

// deterministic bars: 15-minute candles over three UTC days, a wave plus drift
function bars(n, drift) {
    var out = [], t0 = Date.UTC(2026, 0, 1) / 1000, prev = 100;
    for (var i = 0; i < n; i++) {
        var close = 100 + (drift || 0) * i + 8 * Math.sin(i / 7) + 3 * Math.cos(i / 3);
        var vol = 50 + (i * 37) % 23;
        out.push({ time: t0 + i * 900, open: prev, high: Math.max(prev, close) + 1 + (i % 3), low: Math.min(prev, close) - 1 - (i % 2),
                   close: close, volume: vol, buy: vol * (0.3 + 0.4 * ((i * 13) % 10) / 10) });
        prev = close;
    }
    return out;
}
var C = bars(300);
var closes = C.map(function (c) { return c.close; });

function close(a, b, msg) {
    if (a == null || b == null) { assert.equal(a, b, msg); return; }
    assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), msg + ': ' + a + ' vs ' + b);
}
function sma(arr, p, i) { if (i < p - 1) return null; var s = 0; for (var j = i - p + 1; j <= i; j++) s += arr[j]; return s / p; }
function emaSeries(arr, p, seedSma) {   // seeded with the first value, or with the SMA of the first p values
    var k = 2 / (p + 1), out = [];
    for (var i = 0; i < arr.length; i++) {
        if (seedSma) out[i] = i < p - 1 ? null : i === p - 1 ? sma(arr, p, i) : out[i - 1] + k * (arr[i] - out[i - 1]);
        else out[i] = i === 0 ? arr[0] : out[i - 1] + k * (arr[i] - out[i - 1]);
    }
    return out;
}

var eng = load.indicators(SETTINGS);
var D = eng.run(C);

test('simple moving average', function () {
    for (var i = 0; i < C.length; i++) close(D.ma[0][i], sma(closes, 5, i), 'MA5 @' + i);
    assert.ok(D.ma[1].every(function (v) { return v === null; }), 'a line that is off has no values');
});

test('exponential moving average starts from the simple average', function () {
    var ref = emaSeries(closes, 10, true);
    for (var i = 0; i < C.length; i++) close(D.ema[0][i], ref[i], 'EMA10 @' + i);
});

test('Bollinger bands: mean ± 2 population standard deviations', function () {
    for (var i = 0; i < C.length; i++) {
        var m = sma(closes, 20, i);
        if (m == null) { assert.equal(D.bMid[i], null); continue; }
        var sq = 0; for (var j = i - 19; j <= i; j++) sq += (closes[j] - m) * (closes[j] - m);
        var sd = Math.sqrt(sq / 20);
        close(D.bMid[i], m, 'mid @' + i); close(D.bUp[i], m + 2 * sd, 'up @' + i); close(D.bLo[i], m - 2 * sd, 'low @' + i);
    }
});

test('RSI with Wilder smoothing, and its moving average', function () {
    var g = 0, l = 0, ref = [null];
    for (var i = 1; i < C.length; i++) {
        var ch = closes[i] - closes[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
        if (i <= 14) { g += up; l += dn; if (i === 14) { g /= 14; l /= 14; } }
        else { g = (g * 13 + up) / 14; l = (l * 13 + dn) / 14; }
        ref[i] = i < 14 ? null : l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    for (i = 0; i < C.length; i++) {
        close(D.rsi[i], ref[i], 'RSI @' + i);
        if (D.rsi[i] != null) assert.ok(D.rsi[i] >= 0 && D.rsi[i] <= 100);
        close(D.rsiMa[i], i < 14 + 5 - 1 ? null : sma(ref, 5, i), 'RSI MA @' + i);
    }
});

test('MACD, signal and histogram (both averages start from their simple average, like ta.ema)', function () {
    var f = emaSeries(closes, 12, true), s = emaSeries(closes, 26, true), macd = [];
    for (var i = 0; i < C.length; i++) macd[i] = i >= 25 ? f[i] - s[i] : null;
    var sig = emaSeries(macd.slice(25), 9, true);
    for (i = 0; i < C.length; i++) {
        close(D.macd[i], macd[i], 'MACD @' + i);
        var sv = i < 25 ? null : sig[i - 25];
        close(D.sig[i], sv, 'signal @' + i);
        close(D.hist[i], sv == null ? null : macd[i] - sv, 'hist @' + i);
    }
});

test('volume moving average', function () {
    var v = C.map(function (c) { return c.volume; });
    for (var i = 0; i < C.length; i++) close(D.volMa[i], sma(v, 20, i), 'vol MA @' + i);
});

test('CVD adds taker-buy minus taker-sell and restarts each UTC day', function () {
    var run = 0;
    for (var i = 0; i < C.length; i++) {
        var d = 2 * C[i].buy - C[i].volume;
        if (i > 0 && Math.floor(C[i].time / 86400) !== Math.floor(C[i - 1].time / 86400)) run = 0;
        run += d;
        close(D.delta[i], d, 'delta @' + i); close(D.cvd[i], run, 'CVD @' + i);
    }
});

test('a CVD reset that would come on every candle keeps adding up (매일 on daily candles was each candle\'s delta)', function () {
    function days(n, sec) {
        var out = [], t0 = Date.UTC(2026, 0, 5) / 1000;
        for (var i = 0; i < n; i++) out.push({ time: t0 + i * sec, open: 1, high: 1, low: 1, close: 1, volume: 100, buy: 50 + 8 * Math.sin(i * 1.3) + 2 });
        return out;
    }
    [['day', 86400], ['day', 3 * 86400], ['week', 604800], ['month', 2592000]].forEach(function (x) {
        var e = load.indicators(Object.assign({}, SETTINGS, { cvd: { reset: x[0], unit: 'coin', xex: false } }));
        e.sec = x[1];
        var rows = days(40, x[1]), Dd = e.run(rows), run = 0;
        rows.forEach(function (c, i) { run += 2 * c.buy - c.volume; close(Dd.cvd[i], run, x[0] + ' on ' + x[1] + ' s candles @' + i); });
    });
    var e4 = load.indicators(SETTINGS); e4.sec = 14400;    // 4-hour candles: 매일 still restarts each day
    var r4 = days(30, 14400), D4 = e4.run(r4);
    assert.equal(D4.cvd[6], D4.delta[6], 'the first candle of the second day starts again');
    assert.notEqual(D4.cvd[5], D4.delta[5]);
});

test('VWAP restarts each UTC day', function () {
    var pv = 0, vv = 0;
    for (var i = 0; i < C.length; i++) {
        if (i === 0 || Math.floor(C[i].time / 86400) !== Math.floor(C[i - 1].time / 86400)) { pv = 0; vv = 0; }
        var tp = (C[i].high + C[i].low + C[i].close) / 3;
        pv += tp * C[i].volume; vv += C[i].volume;
        close(D.vw[i], pv / vv, 'VWAP @' + i);
        assert.ok(D.vwU1[i] >= D.vw[i] && D.vwL1[i] <= D.vw[i] && D.vwU2[i] >= D.vwU1[i]);
    }
});

test('Supertrend follows a clear trend', function () {
    var up = load.indicators(SETTINGS).run(bars(200, 0.8)), down = load.indicators(SETTINGS).run(bars(200, -0.8));
    assert.equal(up.stDir[199], 1); assert.ok(up.stUp[199] < 100 + 0.8 * 199 && up.stDn[199] === null);
    assert.equal(down.stDir[199], -1); assert.ok(down.stDn[199] != null && down.stUp[199] === null);
    for (var i = 0; i < 9; i++) assert.equal(up.stDir[i], null, 'no ATR before ' + 10 + ' bars');
});

test('updating the forming candle gives the same values as a full recompute', function () {
    var live = load.indicators(SETTINGS), rows = bars(120).map(function (c) { return Object.assign({}, c); });
    var Dl = live.run(rows), last = rows.length - 1;
    [107.5, 95.25, 101].forEach(function (px) {               // the last candle moves a few times, as on the live stream
        rows[last].close = px; rows[last].high = Math.max(rows[last].high, px); rows[last].low = Math.min(rows[last].low, px);
        live.step(last);
    });
    var full = load.indicators(SETTINGS).run(rows.map(function (c) { return Object.assign({}, c); }));
    ['ma', 'ema'].forEach(function (k) { close(Dl[k][0][last], full[k][0][last], k); });
    ['bMid', 'bUp', 'rsi', 'rsiMa', 'macd', 'sig', 'hist', 'cvd', 'vw', 'atr', 'stFl', 'stFu', 'stDir', 'volMa']
        .forEach(function (k) { close(Dl[k][last], full[k][last], k); });
});
