// The 7-year edge meter (edge.js): the live path must read candles exactly the way the backtest did.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var vm = require('vm'), load = require('./load');

function edge() {
    var ctx = { window: {}, Math: Math, JSON: JSON };
    vm.createContext(ctx);
    vm.runInContext(load.read('edge.js'), ctx);
    return ctx.window.CF_EDGE;
}
// a deterministic random walk with volume and taker-buy volume
function walk(n, seed, step, t0) {
    var s = seed, rows = [], p = 100;
    function rnd() { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }
    for (var i = 0; i < n; i++) {
        var o = p, c = o * (1 + (rnd() - 0.5) * 0.03), h = Math.max(o, c) * (1 + rnd() * 0.01), l = Math.min(o, c) * (1 - rnd() * 0.01);
        var v = 1000 + rnd() * 1000, tb = v * (0.35 + rnd() * 0.3);
        rows.push({ t: t0 + i * step, o: o, h: h, l: l, c: c, v: v, tb: tb });
        p = c;
    }
    return rows;
}
function kline(r, step) { return [r.t, String(r.o), String(r.h), String(r.l), String(r.c), String(r.v), r.t + step - 1, '0', 0, String(r.tb), '0', '0']; }
var H = 3600000;

test('a finished candle read through the live forming path equals the backtest\'s own bar', function () {
    var E = edge(), rows = walk(700, 7, 4 * H, 0), q = E.TF['4h'].q;
    var P = E.prep(rows, q, 0), last = P[P.length - 1];
    var f = E.formingView(E.prep(rows.slice(0, -1), q, 0), rows[rows.length - 1], E.TF['4h']);
    ['rsi', 'ema', 'atr', 'dp', 'maxHigh20', 'minLow20', 'avgVol20', 'max50', 'hi90', 'lo10'].forEach(function (k) {
        assert.ok(Math.abs(f[k] - last[k]) < 1e-9 * Math.max(1, Math.abs(last[k])), k + ': ' + f[k] + ' vs ' + last[k]);
    });
    var p = E.partial(P, P.length - 1, rows[rows.length - 1], q, null);
    assert.ok(Math.abs(p.rsi - last.rsi) < 1e-9 && Math.abs(p.ema - last.ema) < 1e-9 && Math.abs(p.atr - last.atr) < 1e-9);
});

test('the shipped table only holds rows that passed the bar (n >= 30, both halves positive)', function () {
    var E = edge(), seen = 0;
    E.TFS.forEach(function (tf) {
        Object.keys(E.TABLE[tf] || {}).forEach(function (k) {
            var s = E.TABLE[tf][k];
            if (!s.ok) return;
            seen++;
            assert.ok(s.n >= 30 && s.m1 > 0 && s.m2 > 0 && s.a1 > 50 && s.a2 > 50, tf + ' ' + k);
            assert.ok(E.DEFS.some(function (d) { return d.k === k; }), 'a table row without a rule: ' + k);
        });
    });
    assert.ok(seen >= 5, 'the table is missing (run tools/backtest/edge.js --write)');
});

test('a flat delta feed (taker buy = volume / 2) never fires a delta condition', function () {
    var E = edge(), rows = walk(400, 3, 4 * H, 0).map(function (r) { r.tb = r.v / 2; return r; });
    var P = E.prep(rows, 300, 0);
    for (var i = 300; i < P.length; i++) { assert.equal(E.C.dpHi.f(P[i]), false); assert.equal(E.C.dpLo.f(P[i]), false); }
});

test('the live read finds a 12h buy thrust on the candle that just closed, with its measured odds and +/-1 ATR levels', function () {
    var E = edge(), step = 12 * H, now = 1000 * step + 5 * H;
    var rows = walk(1001, 11, step, 0);
    var i = 999, prev = rows.slice(i - 20, i), hi = Math.max.apply(null, prev.map(function (r) { return r.h; }));
    var avg = prev.reduce(function (a, r) { return a + r.v; }, 0) / 20, b = rows[i];
    b.o = rows[i - 1].c; b.c = hi * 1.05; b.h = hi * 1.06; b.l = b.o * 0.995; b.v = avg * 4; b.tb = b.v * 0.95;
    rows[i + 1].o = b.c; rows[i + 1].c = b.c; rows[i + 1].h = b.c * 1.001; rows[i + 1].l = b.c * 0.999;
    var kl = { '12h': rows.map(function (r) { return kline(r, step); }) };
    var out = E.evaluate(kl, now);
    var hit = out.hits.filter(function (h) { return h.tf === '12h' && h.k === 'bt'; })[0];
    assert.ok(hit, 'no 12h bt hit: ' + JSON.stringify(out.hits.map(function (h) { return h.k; })));
    assert.equal(hit.barsAgo, 0);
    assert.equal(hit.dir, 1);
    assert.ok(hit.tp > hit.close && hit.sl < hit.close);
    assert.ok(Math.abs(hit.tp - hit.close - hit.atr) < 1e-9);
    assert.equal(hit.s, E.TABLE['12h'].bt);
});

test('no verified signal means no hit (the card says "no edge"), never a made-up score', function () {
    var E = edge(), step = 4 * H, rows = walk(1000, 5, step, 0).map(function (r) { r.tb = r.v / 2; r.v = 1000; return r; });
    var out = E.evaluate({ '4h': rows.map(function (r) { return kline(r, step); }) }, 1000 * step + H);
    out.hits.forEach(function (h) { assert.ok(h.k.indexOf('brk') === 0, 'only price-breakout rules can fire on a flat feed: ' + h.k); });
});

test('a hit whose +/-1 ATR target or stop was already touched is marked over (stop first inside a bar)', function () {
    var E = edge(), P = [{ c: 100 }, { h: 101, l: 99.5 }, { h: 103, l: 100 }];
    assert.equal(E.resolved(P, 0, null, 1, 102, 98), 'tp');
    assert.equal(E.resolved(P, 0, null, 1, 104, 98), null);
    assert.equal(E.resolved(P, 0, { h: 105, l: 97 }, 1, 104, 98), 'sl');
    assert.equal(E.resolved(P, 0, null, -1, 98, 102.5), 'sl');
    var step = 12 * H, rows = walk(1001, 11, step, 0), i = 999;
    var prev = rows.slice(i - 20, i), hi = Math.max.apply(null, prev.map(function (r) { return r.h; }));
    var avg = prev.reduce(function (a, r) { return a + r.v; }, 0) / 20, b = rows[i];
    b.o = rows[i - 1].c; b.c = hi * 1.05; b.h = hi * 1.06; b.l = b.o * 0.995; b.v = avg * 4; b.tb = b.v * 0.95;
    rows[i + 1].o = b.c; rows[i + 1].c = b.c; rows[i + 1].l = b.c * 0.999; rows[i + 1].h = b.c * 1.5;
    var out = E.evaluate({ '12h': rows.map(function (r) { return kline(r, step); }) }, 1000 * step + 5 * H);
    var hit = out.hits.filter(function (h) { return h.k === 'bt'; })[0];
    assert.ok(hit && hit.done === 'tp', 'the forming candle already reached +1 ATR');
});
