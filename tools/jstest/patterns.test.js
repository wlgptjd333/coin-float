// Chart patterns (patterns.js): zigzag, channels / triangles, harmonic zones on hand-made candles.
'use strict';
var test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');

function load() {
    var ctx = { window: {}, Math: Math };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'patterns.js'), 'utf8'), ctx);
    return ctx.window.CF.patterns;
}
// candles walking straight between the given swing prices, `len` candles per leg, wicks 0.3 each side
function walk(swings, len) {
    var cs = [], t = 0;
    for (var k = 0; k < swings.length - 1; k++) {
        for (var i = 0; i < len; i++) {
            var a = swings[k] + (swings[k + 1] - swings[k]) * i / len, b = swings[k] + (swings[k + 1] - swings[k]) * (i + 1) / len;
            cs.push({ time: t++, open: a, close: b, high: Math.max(a, b) + 0.3, low: Math.min(a, b) - 0.3, volume: 1 });
        }
    }
    return cs;
}

test('zigzag: swings bigger than the threshold, alternating high and low', function () {
    var P = load(), cs = walk([100, 110, 104, 114, 108], 10), z = P.zigzag(cs, 0, cs.length - 1, 4);
    assert.strictEqual(JSON.stringify(z.pts.map(function (p) { return p.hi; })), '[false,true,false,true]');
    assert.ok(Math.abs(z.pts[1].p - 110.3) < 0.01);
    assert.ok(z.live && !z.live.hi);
});

test('channel: highs and lows climbing in step make a rising channel', function () {
    var P = load(), cs = walk([100, 110, 104, 114, 108, 118, 112, 117], 10), last = cs.length - 1;
    var z = P.zigzag(cs, 0, last, 4), ch = P.channel(cs, z, last, 1.5);
    assert.ok(ch, 'found');
    assert.strictEqual(ch.kind, 'chup');
    assert.ok(Math.abs(ch.up.s - ch.dn.s) < 1e-9, 'parallel sides');
});

test('channel: lower highs and higher lows make a triangle', function () {
    var P = load(), cs = walk([100, 120, 104, 117, 107, 114, 111], 10), last = cs.length - 1;
    var z = P.zigzag(cs, 0, last, 2), ch = P.channel(cs, z, last, 1);
    assert.ok(ch, 'found');
    assert.strictEqual(ch.kind, 'tri');
});

test('harmonic: X-A-B-C in Gartley ratios gives a zone near the 0.786 retracement', function () {
    // X 100, A 120 (XA 20), B 120 - 0.618 x 20 = 107.64, C 107.64 + 0.618 x 12.36 = 115.28; D expected at 120 - 0.786 x 20 = 104.28
    var P = load(), cs = walk([100, 120, 107.64, 115.28, 110], 12), last = cs.length - 1;
    var z = P.zigzag(cs, 0, last, 4), hs = P.harmonic(z, last, 1);
    var g = hs.filter(function (h) { return h.k === 'gartley'; })[0];
    assert.ok(g, 'gartley found: ' + JSON.stringify(hs.map(function (h) { return h.k; })));
    assert.ok(g.bull);
    assert.ok(g.lo <= 104.6 && g.hi >= 104, 'zone covers D: ' + g.lo + '-' + g.hi);
});

test('harmonic: ratios that fit nothing give no pattern', function () {
    var P = load(), cs = walk([100, 120, 118, 130, 125], 12), last = cs.length - 1;
    var z = P.zigzag(cs, 0, last, 1.5);
    assert.strictEqual(P.harmonic(z, last, 1).length, 0);
});

test('fib: retracement levels of the last big swing that price is still inside', function () {
    var P = load(), cs = walk([100, 130, 120], 10), last = cs.length - 1;
    var z = P.zigzag(cs, 0, last, 4), f = P.fib(cs, z, last, 1);
    assert.ok(f && f.up, 'found an up swing');
    var l618 = f.levels.filter(function (l) { return l.r === 0.618; })[0];
    assert.ok(Math.abs(l618.p - (130.3 - 0.618 * 30.6)) < 0.01);
    var cs2 = walk([100, 130, 95], 10), z2 = P.zigzag(cs2, 0, cs2.length - 1, 4);
    var f2 = P.fib(cs2, z2, cs2.length - 1, 1);
    assert.ok(!f2 || !f2.up, 'a pullback past the start ends the up swing');
});

test('smc: a close above the last swing high is a break up with an order block at the low before it', function () {
    var P = load(), cs = walk([100, 110, 104, 116], 10), last = cs.length - 1;
    var z = P.zigzag(cs, 0, last, 4), s = P.smc(cs, z, 0, last, 1);
    var up = s.events.filter(function (e) { return e.up; });
    assert.ok(up.length >= 1, 'break up found');
    var ob = s.obs.filter(function (o) { return o.up; })[0];
    assert.ok(ob && ob.bot < 104.5 && ob.top > 103.5, 'order block at the pullback low: ' + JSON.stringify(ob));
});

test('log mode: exponentially parallel highs and lows make a log channel and geometric fib', function () {
    var P = load();
    // Alternating swings climbing by 1.4x every 20 bars: lows 140 -> 196, highs 280 -> 392
    var cs = walk([100, 200, 140, 280, 196, 392, 340], 10), last = cs.length - 1;
    var z = P.zigzag(cs, 0, last, 20);
    var ch = P.channel(cs, z, last, 20, true);
    assert.ok(ch, 'log channel found');
    assert.strictEqual(ch.kind, 'chup');
    assert.strictEqual(ch.up.log, true);
    assert.ok(Math.abs(ch.up.s - ch.dn.s) < 1e-3, 'parallel slopes in log space');

    var csFib = walk([100, 400, 250], 10), lastF = csFib.length - 1;
    var zF = P.zigzag(csFib, 0, lastF, 20);
    var fLog = P.fib(csFib, zF, lastF, 5, true);
    assert.ok(fLog && fLog.log, 'log fib found');
    var m50 = fLog.levels.filter(function (l) { return l.r === 0.5; })[0].p;
    assert.ok(Math.abs(m50 - 200) < 3, 'log 0.5 level near 200, got ' + m50);
});

test('find: the chart axis only bends the channel; harmonic and Fibonacci stay in plain price', function () {
    var P = load(), cs = [], t = 0, i, k, bar = function (tt, o, h, l, c) { return { time: tt, open: o, high: h, low: l, close: c, volume: 1 }; };
    for (k = 0; k < 6; k++) {
        var lo = 100 * Math.pow(1.3, k), hi = lo * 1.6;
        for (i = 0; i < 12; i++) { var p = lo * Math.pow(hi / lo, i / 11); cs.push(bar(t++, p, p * 1.004, p * 0.996, p)); }
        var nl = 100 * Math.pow(1.3, k + 1);
        for (i = 0; i < 12; i++) { var q = hi * Math.pow(nl / hi, i / 11); cs.push(bar(t++, q, q * 1.004, q * 0.996, q)); }
    }
    var last = cs.length - 1, a = P.find(cs, last, 300, true), b = P.find(cs, last, 300, false);
    assert.strictEqual(JSON.stringify(a.fib), JSON.stringify(b.fib));
    assert.strictEqual(JSON.stringify(a.harmonic), JSON.stringify(b.harmonic));
});
