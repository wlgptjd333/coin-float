// chart.js's indicator engine against independent ports of TradingView's built-ins (ta.sma / ta.ema / ta.rma /
// ta.rsi / ta.stdev / ta.atr / ta.supertrend / ta.vwap), on random-walk candles at three price scales. ta.ema and
// ta.rma are na until `length` values and start from their SMA; Binance's session (VWAP, CVD resets) is UTC.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var load = require('./load');

// + - * and a 31-bit generator only, so the candles are the same on every machine
function candles(n, seed, start, sec, t0) {
    var x = seed, out = [], p = start;
    var rnd = function () { x = (x * 48271) % 2147483647; return x / 2147483647; };
    for (var i = 0; i < n; i++) {
        var amp = start * 0.004 * (i % 200 < 120 ? 0.5 : 1.5), o = p, c = o + (rnd() - 0.5) * 2 * amp + (i % 400 < 200 ? 1 : -1) * amp * 0.08;
        var h = Math.max(o, c) + rnd() * amp * 0.6, l = Math.min(o, c) - rnd() * amp * 0.6, v = 100 + rnd() * 200;
        if (rnd() < 0.1) v *= 4;
        var b = v * (0.3 + rnd() * 0.4);
        out.push({ time: t0 + i * sec, open: o, high: h, low: l, close: c, volume: v, buy: b, qv: v * (h + l) / 2, qb: b * (h + l) / 2 });
        p = c;
    }
    return out;
}

// ---- references ------------------------------------------------------------------------------------------------
function sma(src, len) {
    return src.map(function (_, i) {
        if (i < len - 1) return null;
        var s = 0; for (var j = i - len + 1; j <= i; j++) { if (src[j] == null) return null; s += src[j]; }
        return s / len;
    });
}
function emaLike(src, len, alpha) {          // ta.ema (alpha 2 / (len + 1)) and ta.rma (alpha 1 / len)
    var out = [], cnt = 0, sum = 0, prev = null;
    for (var i = 0; i < src.length; i++) {
        var v = src[i];
        if (v == null) { out.push(null); continue; }
        if (prev == null) { sum += v; cnt++; if (cnt === len) prev = sum / len; }
        else prev = alpha * v + (1 - alpha) * prev;
        out.push(prev);
    }
    return out;
}
function ema(src, len) { return emaLike(src, len, 2 / (len + 1)); }
function rma(src, len) { return emaLike(src, len, 1 / len); }
function rsi(close, len) {
    var u = [null], d = [null];
    for (var i = 1; i < close.length; i++) { u.push(Math.max(close[i] - close[i - 1], 0)); d.push(Math.max(close[i - 1] - close[i], 0)); }
    var ru = rma(u, len), rd = rma(d, len);
    return ru.map(function (g, i) { var l = rd[i]; return g == null || l == null ? null : l === 0 ? 100 : g === 0 ? 0 : 100 - 100 / (1 + g / l); });
}
function stdev(src, len) {                   // ta.stdev(biased = true): the population standard deviation
    var m = sma(src, len);
    return src.map(function (_, i) {
        if (m[i] == null) return null;
        var s = 0; for (var j = i - len + 1; j <= i; j++) s += (src[j] - m[i]) * (src[j] - m[i]);
        return Math.sqrt(s / len);
    });
}
function macd(close, f, s, g, oscSma, sigSma) {   // TradingView's MACD: oscillator and signal MA type inputs
    var fa = oscSma ? sma(close, f) : ema(close, f), sl = oscSma ? sma(close, s) : ema(close, s);
    var line = close.map(function (_, i) { return fa[i] == null || sl[i] == null ? null : fa[i] - sl[i]; });
    var sig = sigSma ? sma(line, g) : ema(line, g);
    return { macd: line, sig: sig, hist: line.map(function (v, i) { return v == null || sig[i] == null ? null : v - sig[i]; }) };
}
function atr(cs, len) {                      // ta.atr: ta.rma of ta.tr(true)
    return rma(cs.map(function (c, i) {
        if (i === 0) return c.high - c.low;
        var pc = cs[i - 1].close; return Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    }), len);
}
function supertrend(cs, factor, len) {       // the Pine reference of ta.supertrend; direction -1 = up, 1 = down
    var a = atr(cs, len), st = [], dir = [], ub = [], lb = [];
    for (var i = 0; i < cs.length; i++) {
        if (a[i] == null) { st.push(null); dir.push(null); ub.push(null); lb.push(null); continue; }
        var src = (cs[i].high + cs[i].low) / 2, up = src + factor * a[i], lo = src - factor * a[i];
        var pl = lb[i - 1] == null ? 0 : lb[i - 1], pu = ub[i - 1] == null ? 0 : ub[i - 1], pc = i > 0 ? cs[i - 1].close : null;
        // bar 0 (an ATR of length 1 only) has no close[1]: the Pine reference keeps nz(na) = 0 there, a line at zero that
        // no chart would draw; the new bands are taken instead
        lo = pc == null || lo > pl || pc < pl ? lo : pl;
        up = pc == null || up < pu || pc > pu ? up : pu;
        var d = i === 0 || a[i - 1] == null ? 1 : st[i - 1] === ub[i - 1] ? (cs[i].close > up ? -1 : 1) : (cs[i].close < lo ? 1 : -1);
        ub.push(up); lb.push(lo); dir.push(d); st.push(d === -1 ? lo : up);
    }
    return { st: st, dir: dir };
}
function period(t, anchor) {                 // timeframe.change in the exchange's time zone (UTC); weeks start on Monday
    var d = new Date(t * 1000);
    if (anchor === 'month') return d.getUTCFullYear() + '-' + d.getUTCMonth();
    if (anchor === 'week') return Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000 - ((d.getUTCDay() + 6) % 7) * 86400) / 86400);
    return d.getUTCFullYear() + '-' + d.getUTCMonth() + '-' + d.getUTCDate();
}
function vwap(cs, anchor, m1, m2) {          // ta.vwap(hlc3, anchor change, mult)
    var sv = 0, v = 0, s2 = 0, out = { vw: [], u1: [], l2: [] };
    for (var i = 0; i < cs.length; i++) {
        var c = cs[i], src = (c.high + c.low + c.close) / 3, nw = i === 0 || period(c.time, anchor) !== period(cs[i - 1].time, anchor);
        sv = (nw ? 0 : sv) + src * c.volume; v = (nw ? 0 : v) + c.volume; s2 = (nw ? 0 : s2) + c.volume * src * src;
        var w = sv / v, sd = Math.sqrt(Math.max(0, s2 / v - w * w));
        out.vw.push(w); out.u1.push(w + m1 * sd); out.l2.push(w - m2 * sd);
    }
    return out;
}
function cvd(cs, reset, usd) {
    var run = 0;
    return cs.map(function (c, i) {
        if (reset !== 'none' && i > 0 && period(c.time, reset) !== period(cs[i - 1].time, reset)) run = 0;
        return (run += usd ? 2 * c.qb - c.qv : 2 * c.buy - c.volume);
    });
}

// ---- comparison --------------------------------------------------------------------------------------------------
// relative tolerance: running sums (SMA, VWAP) and the VWAP variance (a difference of two near-equal squares) round
// differently from the direct sums here; that is float noise, not a different formula
function same(got, want, tol, msg) {
    assert.equal(got.length >= want.length, true, msg + ': length');
    for (var i = 0; i < want.length; i++) {
        var a = got[i], b = want[i];
        if (b == null) { assert.equal(a, null, msg + ' @' + i + ' should be empty'); continue; }
        assert.ok(a != null && Math.abs(a - b) <= tol * Math.max(Math.abs(b), 1e-300), msg + ' @' + i + ': ' + a + ' vs ' + b);
    }
}
function settings(o) {
    return Object.assign({
        ma: { lines: [{ p: 20, t: 'sma', on: true }, { p: 50, t: 'ema', on: true }] },
        ema: { lines: [{ p: 20, t: 'ema', on: true }, { p: 200, t: 'ema', on: true }] },
        boll: { period: 20, mult: 2 },
        rsi: { period: 14, maOn: true, maLen: 14, maType: 'sma' },
        macd: { fast: 12, slow: 26, signal: 9, oscType: 'ema', sigType: 'ema' },
        cvd: { reset: 'day', unit: 'usd', xex: false },
        vol: { maOn: true, maLen: 20 },
        vwap: { anchor: 'day', m1: 1, m2: 2 },
        st: { period: 10, factor: 3 }
    }, o || {});
}
// BTC-, alt- and meme-sized prices, on 15-minute candles starting off the hour (so day / week / month starts fall mid-way)
var SETS = [[7, 60000], [99, 3.2], [1234, 0.0000123]].map(function (s) { return candles(1500, s[0], s[1], 900, Date.UTC(2026, 10, 28, 3, 15) / 1000); });
function run(cs, o, sec) { var e = load.indicators(settings(o)); if (sec) e.sec = sec; return e.run(cs.map(function (c) { return Object.assign({}, c); })); }
function closes(cs) { return cs.map(function (c) { return c.close; }); }

test('moving averages, EMA lines, Bollinger bands and the volume average match ta.sma / ta.ema / ta.stdev', function () {
    SETS.forEach(function (cs, n) {
        var D = run(cs), cl = closes(cs), m = sma(cl, 20), sd = stdev(cl, 20);
        same(D.ma[0], m, 1e-9, n + ' MA20'); same(D.ma[1], ema(cl, 50), 1e-12, n + ' MA line as EMA50');
        same(D.ema[0], ema(cl, 20), 1e-12, n + ' EMA20'); same(D.ema[1], ema(cl, 200), 1e-12, n + ' EMA200');
        same(D.bMid, m, 1e-9, n + ' BB basis');
        same(D.bUp, m.map(function (v, i) { return v == null ? null : v + 2 * sd[i]; }), 1e-9, n + ' BB upper');
        same(D.bLo, m.map(function (v, i) { return v == null ? null : v - 2 * sd[i]; }), 1e-9, n + ' BB lower');
        same(D.volMa, sma(cs.map(function (c) { return c.volume; }), 20), 1e-9, n + ' volume MA');
    });
});

test('RSI is ta.rsi and its SMA / EMA is ta.sma / ta.ema of it', function () {
    SETS.forEach(function (cs, n) {
        var cl = closes(cs), r = rsi(cl, 14);
        same(run(cs).rsi, r, 1e-12, n + ' RSI14');
        same(run(cs).rsiMa, sma(r, 14), 1e-9, n + ' RSI SMA');
        same(run(cs, { rsi: { period: 7, maOn: true, maLen: 9, maType: 'ema' } }).rsiMa, ema(rsi(cl, 7), 9), 1e-12, n + ' RSI7 EMA9');
    });
});

test('MACD matches TradingView\'s from its first point, with every MA type choice', function () {
    SETS.forEach(function (cs, n) {
        var cl = closes(cs), i;
        [['ema', 'ema'], ['sma', 'ema'], ['ema', 'sma'], ['sma', 'sma']].forEach(function (t) {
            var D = run(cs, { macd: { fast: 12, slow: 26, signal: 9, oscType: t[0], sigType: t[1] } });
            var ref = macd(cl, 12, 26, 9, t[0] === 'sma', t[1] === 'sma'), tag = n + ' ' + t.join('/');
            // MACD is a difference of two near-equal averages: the SMA ones come from a running sum here
            same(D.macd, ref.macd, 1e-6, tag + ' MACD'); same(D.sig, ref.sig, 1e-6, tag + ' signal');
            for (i = 0; i < cs.length; i++) {
                if (ref.hist[i] == null) { assert.equal(D.hist[i], null); continue; }
                assert.ok(Math.abs(D.hist[i] - ref.hist[i]) <= 1e-6 * Math.abs(ref.macd[i]) + 1e-12 * cl[i], tag + ' hist @' + i);
            }
        });
        var D5 = run(cs, { macd: { fast: 5, slow: 35, signal: 5, oscType: 'ema', sigType: 'ema' } }), r5 = macd(cl, 5, 35, 5, false, false);
        for (i = 0; i < cs.length; i++) {          // near zero the line is all rounding: compare against the price too
            if (r5.sig[i] == null) { assert.equal(D5.sig[i], null); continue; }
            assert.ok(Math.abs(D5.macd[i] - r5.macd[i]) <= 1e-9 * Math.abs(r5.macd[i]) + 1e-12 * cl[i], n + ' MACD 5/35/5 @' + i);
            assert.ok(Math.abs(D5.sig[i] - r5.sig[i]) <= 1e-9 * Math.abs(r5.sig[i]) + 1e-12 * cl[i], n + ' signal 5/35/5 @' + i);
        }
    });
});

test('ATR and Supertrend follow ta.atr and ta.supertrend', function () {
    SETS.forEach(function (cs, n) {
        [[10, 3], [7, 2.5], [1, 3]].forEach(function (p) {
            var D = run(cs, { st: { period: p[0], factor: p[1] } }), ref = supertrend(cs, p[1], p[0]), tag = n + ' ST ' + p.join('/');
            same(D.atr, atr(cs, p[0]), 1e-12, tag + ' ATR');
            same(D.stDir.map(function (d) { return d == null ? null : -d; }), ref.dir, 0, tag + ' direction');
            same(D.stDir.map(function (d, i) { return d == null ? null : d === 1 ? D.stUp[i] : D.stDn[i]; }), ref.st, 1e-12, tag + ' line');
        });
    });
});

test('VWAP and its bands restart at 00:00 UTC (Binance\'s session), Monday 00:00 UTC and the 1st 00:00 UTC', function () {
    SETS.forEach(function (cs, n) {
        ['day', 'week', 'month'].forEach(function (a) {
            var D = run(cs, { vwap: { anchor: a, m1: 1, m2: 2 } }), ref = vwap(cs, a, 1, 2);
            same(D.vw, ref.vw, 1e-12, n + ' VWAP ' + a);
            // the band's variance is sum(v·p²)/sum(v) - vwap²: its rounding is ~1e-16 of price², so allow that much
            for (var i = 0; i < cs.length; i++) {
                var slack = 1e-7 * ref.vw[i];
                assert.ok(Math.abs(D.vwU1[i] - ref.u1[i]) <= slack, n + ' VWAP ' + a + ' band 1 @' + i);
                assert.ok(Math.abs(D.vwL2[i] - ref.l2[i]) <= 2 * slack, n + ' VWAP ' + a + ' band 2 @' + i);
            }
        });
    });
});

test('CVD restarts on the same UTC boundaries, in coins and in USD', function () {
    SETS.forEach(function (cs, n) {
        [['none', 'usd'], ['day', 'usd'], ['week', 'coin'], ['month', 'coin']].forEach(function (x) {
            same(run(cs, { cvd: { reset: x[0], unit: x[1], xex: false } }).cvd, cvd(cs, x[0], x[1] === 'usd'), 1e-12, n + ' CVD ' + x.join(' '));
        });
    });
});

// Live: each candle opens flat, moves a few times and closes, one stepInd per tick (as pushLast does), from a single
// loaded candle on. Every value of every candle must end where a full recompute over the same candles puts it.
test('candle by candle, tick by tick, every indicator ends where a full recompute does', function () {
    var cs = SETS[1].slice(0, 700);
    [{}, { macd: { fast: 12, slow: 26, signal: 9, oscType: 'sma', sigType: 'sma' }, rsi: { period: 7, maOn: true, maLen: 9, maType: 'ema' },
          cvd: { reset: 'week', unit: 'coin', xex: false }, vwap: { anchor: 'month', m1: 0.5, m2: 3 }, st: { period: 1, factor: 2 } },
     { macd: { fast: 3, slow: 4, signal: 2, oscType: 'ema', sigType: 'sma' }, rsi: { period: 2, maOn: true, maLen: 2, maType: 'sma' },
          boll: { period: 2, mult: 1 }, vol: { maOn: true, maLen: 2 } }].forEach(function (o, vi) {
        var live = load.indicators(settings(o)), rows = [Object.assign({}, cs[0])], Dl = live.run(rows);
        for (var i = 1; i < cs.length; i++) {
            var f = cs[i], bar = Object.assign({}, f, { close: f.open, high: f.open, low: f.open, volume: 0, buy: 0, qv: 0, qb: 0 });
            rows.push(bar); live.step(i);
            Object.assign(bar, { close: f.high, high: f.high, volume: f.volume / 2, buy: f.buy / 3, qv: f.qv / 2, qb: f.qb / 3 }); live.step(i);
            rows[i] = Object.assign({}, f); live.step(i);
        }
        var Df = run(cs, o);
        Object.keys(Df).forEach(function (k) {
            if (k === 'done') return;
            (Array.isArray(Df[k][0]) ? Df[k] : [Df[k]]).forEach(function (want, q) {
                var got = Array.isArray(Df[k][0]) ? Dl[k][q] : Dl[k];
                if (typeof want[0] === 'boolean') { want.forEach(function (w, j) { assert.equal(got[j], w, vi + ' ' + k + ' @' + j); }); return; }
                same(got, want, 1e-9, vi + ' ' + k + (Array.isArray(Df[k][0]) ? q : ''));
            });
        });
    });
});
