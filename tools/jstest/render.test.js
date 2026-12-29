// Chart rendering costs: what a paint (one per price tick) does, run in a Node sandbox with a fake chart.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var vm = require('vm');
var load = require('./load');

// the source between two markers of chart.js (start included, end excluded)
function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
function bars(n, sec) {
    var out = [], t0 = 1767225600;                                       // 2026-01-01 00:00 UTC
    for (var i = 0; i < n; i++) out.push({ time: t0 + i * sec, open: 100, high: 101 + (i % 7), low: 99 - (i % 5), close: 100, volume: 1 });
    return out;
}

// ---- day separators ----------------------------------------------------------------------------------------------
function sepSandbox(rows, sec) {
    var layers = [], calls = { tz: 0 };
    var ctx = {
        candles: rows, calls: calls, C: { muted: '#848E9C' },
        S: function () { return { sep: true, tz: 'utc' }; }, curSec: function () { return sec; },
        tz: function (t) { calls.tz++; var d = new Date(t * 1000); return { Y: d.getUTCFullYear(), M: d.getUTCMonth(), D: d.getUTCDate() }; },
        hexA: function () { return 'rgba(0,0,0,.3)'; }, barSpacingPx: function () { return 1; },
        chart: { timeScale: function () { return { getVisibleLogicalRange: function () { return { from: 0, to: ctx.candles.length - 1 }; }, logicalToCoordinate: function (i) { return i; } }; } },
        addLayer: function (z, fn) { layers.push(fn); }, Date: Date, Math: Math
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('chart.js'), '// ---- day / week separators', "addLayer('top', function (ctx, w, h) {\n    if (!S('chart').hilo"), ctx);
    var paint = function () {
        var xs = [], fake = { setLineDash: function () {}, beginPath: function () {}, stroke: function () {}, lineTo: function () {}, moveTo: function (x) { xs.push(x); } };
        layers[0](fake, 400, 300);
        return xs;
    };
    return { ctx: ctx, calls: calls, paint: paint };
}

test('day separators work out each candle\'s day once, not on every paint', function () {
    var s = sepSandbox(bars(4500, 60), 60);                              // 1m candles, zoomed far out on a phone
    var first = s.paint();
    assert.equal(first.length, 3, 'three midnights in 4,500 minutes');
    assert.equal(s.calls.tz, 4500);
    s.calls.tz = 0;
    assert.deepEqual(s.paint(), first, 'the same lines');
    assert.equal(s.calls.tz, 0, 'a repaint (a price tick) makes no Date at all (it made 4,500)');
    s.ctx.candles.push({ time: s.ctx.candles[4499].time + 60, open: 1, high: 1, low: 1, close: 1, volume: 1 });
    s.paint();
    assert.equal(s.calls.tz, 1, 'a new candle costs one');
    s.ctx.candles = bars(100, 60).map(function (c) { c.time += 82800; return c; });   // another coin / interval: worked out again
    s.calls.tz = 0;
    assert.equal(s.paint().length, 1);
    assert.equal(s.calls.tz, 100);
});

// ---- labels keep off the candles (CF.onCandle) ----------------------------------------------------------------------
function ocSandbox(rows, bs, lastX) {
    var calls = { y: 0 };
    var ctx = {
        candles: rows, calls: calls, Promise: Promise, Math: Math, Float32Array: Float32Array, Uint32Array: Uint32Array,
        barSpacingPx: function () { return bs; },
        logicalToX: function (l) { return lastX + (l - (ctx.candles.length - 1)) * bs; },
        yOf: function (p) { calls.y++; return 300 - p; },
        chart: { timeScale: function () { return { getVisibleLogicalRange: function () { var n = ctx.candles.length; return { from: n - 1 - lastX / bs, to: n - 1 }; } }; } }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('chart.js'), 'var ocFrame = null', '// Fibonacci retracement: 24 level slots') + '\nthis.onCandle = onCandle;', ctx);
    return ctx;
}
// the plain reading: every candle whose wick the box touches
function touches(rows, bs, lastX, x0, x1, y0, y1) {
    var n = rows.length;
    for (var i = 0; i < n; i++) {
        var x = lastX + (i - (n - 1)) * bs; if (x < x0 - 2 - bs || x > x1 + 2 + bs) continue;
        if (300 - rows[i].high - 2 < y1 && 300 - rows[i].low + 2 > y0) return true;
    }
    return false;
}

test('a label tested against the candles reads only the candles under it, once per paint', async function () {
    var rows = bars(4500, 60), s = ocSandbox(rows, 0.08, 360);       // zoomed out as far as it goes: 4,500 candles on a phone
    assert.equal(s.onCandle(300, 330, 0, 12), false, 'over the candles');
    assert.ok(s.calls.y < 1000, 'the 30 px under the label, not the whole screen: ' + s.calls.y + ' engine calls (was 9,000)');
    var first = s.calls.y;
    s.onCandle(300, 330, 20, 32);
    assert.equal(s.calls.y, first, 'the same candles again in the same paint: no engine call');
    await Promise.resolve();
    s.onCandle(300, 330, 0, 12);
    assert.equal(s.calls.y, first * 2, 'the next paint reads them again (the price scale may have moved)');
});

test('the candles a label touches are found as before', async function () {
    var rows = bars(3000, 60), s = ocSandbox(rows, 0.4, 380);
    for (var k = 0; k < 400; k++) {
        var x0 = (k * 37) % 400 - 10, y0 = 180 + (k * 13) % 40;
        assert.equal(s.onCandle(x0, x0 + 24, y0, y0 + 10), touches(rows, 0.4, 380, x0, x0 + 24, y0, y0 + 10), 'box ' + k);
        if (k % 50 === 49) await Promise.resolve();                   // a few paints
    }
});

// ---- the forming candle's indicator points (pushInd) ------------------------------------------------------------------
function indSandbox() {
    var src = load.read('chart.js'), sent = [];
    var stS = {
        update: function (p) { sent.push(p.value); }, setData: function (a) { sent.push('all:' + a.length); },
        priceToCoordinate: function (v) { return 500 - v; }, options: function () { return { lastValueVisible: false }; }
    };
    var ctx = {
        sent: sent, stS: stS, candles: bars(50, 60), window: { devicePixelRatio: 2 }, ind: { st: true }, maS: [], emaS: [], P: {},
        D: { stDir: [], stUp: [], stDn: [] }, stDrawn: { i: -1, dir: 0 }, CLEAR: 'rgba(0,0,0,0)',
        S: function () { return { up: '#0ECB81', down: '#F6465D' }; }, subsUpdate: function () {}, Math: Math
    };
    for (var i = 0; i < 50; i++) { ctx.D.stDir[i] = 1; ctx.D.stUp[i] = 90; }
    vm.createContext(ctx);
    vm.runInContext(cut(src, 'var gate = { on', '// ---- bottom panes') + '\n' + cut(src, 'function regate(', 'function histPts(') +
        '\nthis.pushInd = pushInd; this.setStData = setStData; this.liveUpd = liveUpd;', ctx);
    return ctx;
}

test('Supertrend\'s forming point waits for a pixel of movement like the other lines', function () {
    var s = indSandbox();
    s.setStData(); s.sent.length = 0;
    s.D.stUp[49] = 90.1; s.pushInd(49);
    assert.deepEqual(s.sent, [90.1], 'the first tick after a rebuild is drawn');
    [90.2, 90.25, 90.3, 90.32].forEach(function (v) { s.D.stUp[49] = v; s.pushInd(49); });
    assert.deepEqual(s.sent, [90.1], 'moves under a pixel are not handed to the engine (each made it rebuild the whole line)');
    s.D.stUp[49] = 91; s.pushInd(49);
    assert.deepEqual(s.sent, [90.1, 91], 'a pixel or more is drawn at once');
    s.D.stDir[49] = -1; s.D.stDn[49] = 120; s.pushInd(49);
    assert.equal(s.sent[2], 'all:50', 'a flip still rebuilds the line (the break before it changes colour)');
});

// ---- a pane rebuilt on its own (CF.refreshSub) ------------------------------------------------------------------------
test('a pane rebuilt by its feed keeps the other lines\' held-back points held', function () {
    var src = load.read('chart.js'), sent = [];
    function line(name) {
        return { name: name, update: function (p) { sent.push(name + ':' + p.value); }, setData: function () { sent.push(name + ':all'); },
            priceToCoordinate: function (v) { return 500 - v; }, options: function () { return { lastValueVisible: false }; }, priceScale: function () { return {}; } };
    }
    var ma = line('ma'), liqL = line('liq');
    var ctx = { window: { devicePixelRatio: 1 }, subLive: { liq: { L: liqL } }, SUBS: { liq: { setData: function (o) { o.L.setData([]); } } },
        scheduleLegend: function () {}, Object: Object, Math: Math };
    vm.createContext(ctx);
    vm.runInContext(cut(src, 'var gate = { on', 'function flushInd') + '\n' + cut(src, 'function eachSeries(', 'function sidOpt(') + '\n' +
        cut(src, 'function refreshSub(key)', 'function subsUpdate(') + '\nthis.liveUpd = liveUpd; this.refreshSub = refreshSub;', ctx);
    var t = 1767225600;
    ctx.liveUpd(ma, { time: t, value: 100 }); ctx.liveUpd(liqL, { time: t, value: 5 });
    ctx.liveUpd(ma, { time: t, value: 100.3 }); ctx.liveUpd(liqL, { time: t, value: 5.2 });
    assert.deepEqual(sent, ['ma:100', 'liq:5'], 'moves under a pixel are held');
    ctx.refreshSub('liq');                                               // a liquidation came in
    ctx.liveUpd(ma, { time: t, value: 100.4 }); ctx.liveUpd(liqL, { time: t, value: 5.3 });
    assert.deepEqual(sent, ['ma:100', 'liq:5', 'liq:all', 'liq:5.3'],
        'only the rebuilt pane draws its next point; the average stays held (it was handed to the engine again, a full rebuild of that line)');
});

test('a Supertrend flip rebuilds its own line only: the other lines stay held', function () {
    var s = indSandbox(), maSent = [];
    var ma = { update: function (p) { maSent.push(p.value); }, priceToCoordinate: function (v) { return 500 - v; }, options: function () { return { lastValueVisible: false }; } };
    var t = s.candles[49].time;
    s.setStData();
    s.liveUpd(ma, { time: t, value: 100 }); s.liveUpd(ma, { time: t, value: 100.2 });
    assert.deepEqual(maSent, [100]);
    s.D.stDir[49] = -1; s.D.stDn[49] = 120; s.pushInd(49);             // the forming candle flips Supertrend
    assert.equal(s.sent[s.sent.length - 1], 'all:50');
    s.liveUpd(ma, { time: t, value: 100.3 });
    assert.deepEqual(maSent, [100], 'the average is not handed to the engine again because Supertrend was rebuilt');
    s.D.stDn[49] = 119.8; s.pushInd(49);
    assert.equal(s.sent[s.sent.length - 1], 119.8, 'Supertrend itself draws its next point after the rebuild');
});

// ---- the crosshair over the liquidation bubbles -------------------------------------------------------------------------
function crossSandbox(hoverAt) {
    var src = load.read('chart.js'), handler = null, calls = { redraw: 0 };
    var ctx = {
        calls: calls, crossTime: null, prevCrossTime: null, crossY: null, ind: { liq: true },
        chart: { subscribeCrosshairMove: function (fn) { handler = fn; } },
        nearAxisBadge: function () { return false; }, redrawLayers: function () { calls.redraw++; },
        scheduleLegend: function () {}, futureLabel: function () {}
    };
    ctx.window = { CF: { bubbleHover: function (t) { return t != null && t === hoverAt; } } };
    ctx.CF = ctx.window.CF;
    vm.createContext(ctx);
    vm.runInContext(cut(src, 'chart.subscribeCrosshairMove(function (param) {', '// Past the newest candle'), ctx);
    return { ctx: ctx, calls: calls, move: function (t) { handler({ time: t, point: { x: 1, y: 1 }, paneIndex: 1 }); } };
}

test('moving the crosshair repaints the chart only onto or off a candle with a bubble', function () {
    var s = crossSandbox(300);
    s.move(100); s.move(160); s.move(220);
    assert.equal(s.calls.redraw, 0, 'liquidations on but no bubble under the crosshair: no repaint (it was one per candle crossed)');
    s.move(300);
    assert.equal(s.calls.redraw, 1, 'onto the bubble\'s candle: its amount shows');
    s.move(360);
    assert.equal(s.calls.redraw, 2, 'off it again: the amount goes');
    s.move(420);
    assert.equal(s.calls.redraw, 2);
    s.ctx.ind.liq = false; s.move(300);
    assert.equal(s.calls.redraw, 2, 'liquidations off: nothing to repaint');
});

test('the bubbles that can be labelled are known from the last paint', function () {
    var src = load.read('flow.js');
    var cfg = { liq: { bubbles: true, lpos: 'hover', labelN: 0, font: 9 } };
    var drawn = [{ t: 120 }, { t: 610 }];
    var ctx = {
        CF: { S: function (k) { return cfg[k]; }, crossTime: function () { return null; }, legCol: String },
        liq: { list: [1], hasMin: false },
        liqItems: function (w, h, fn) { drawn.forEach(function (e) { fn(e, 0, 0, 4, 1, cfg.liq, 0, 0); }); },
        candleStartOf: function (t) { return Math.floor(t / 60) * 60; },              // 1m candles
        bubbleLabel: function () {}, fmtAmt: String, DOWN: String, UP: String
    };
    vm.createContext(ctx);
    vm.runInContext(cut(src, '// The times of the bubbles that the last paint', '// ---- other exchanges'), ctx);
    var fake = {};
    ctx.paintLiqLabels(fake, 400, 300);
    assert.equal(ctx.CF.bubbleHover(120), true, 'the candle 120..179 has a liquidation bubble');
    assert.equal(ctx.CF.bubbleHover(600), true);
    assert.equal(ctx.CF.bubbleHover(180), false);
    assert.equal(ctx.CF.bubbleHover(null), false);
    cfg.liq.bubbles = false; ctx.paintLiqLabels(fake, 400, 300);
    assert.equal(ctx.CF.bubbleHover(120), false, 'bubbles turned off: the crosshair repaints nothing for them');
});

// ---- held-back ticks do not copy the series options ----------------------------------------------------------------------
test('a held-back tick reads whether the line shows its value without copying its options', function () {
    var s = indSandbox(), sent = [], reads = 0, opts = { lastValueVisible: false };
    var line = {
        update: function (p) { sent.push(p.value); }, priceToCoordinate: function (v) { return 500 - v; },
        options: function () { reads++; return JSON.parse(JSON.stringify(opts)); },       // the engine hands out a deep copy
        applyOptions: function (o) { Object.assign(opts, o); }
    };
    var t = s.candles[49].time;
    s.liveUpd(line, { time: t, value: 100 });
    for (var k = 1; k <= 50; k++) s.liveUpd(line, { time: t, value: 100 + k / 1000 });
    assert.deepEqual(sent, [100], 'moves under a pixel are held');
    assert.equal(reads, 1, 'options read once for 50 held ticks (it was 50 deep copies)');
    line.applyOptions({ lastValueVisible: true });                       // the value label turned on
    s.liveUpd(line, { time: t, value: 100.06 });
    assert.deepEqual(sent, [100, 100.06], 'a line whose value shows on the axis follows every tick again');
    assert.equal(reads, 2);
    line.applyOptions({ color: '#fff', lastValueVisible: false });
    s.liveUpd(line, { time: t, value: 100.07 }); s.liveUpd(line, { time: t, value: 100.08 });
    assert.deepEqual(sent, [100, 100.06], 'turned off again: held');
    assert.equal(opts.color, '#fff', 'the options still reach the engine');
});

// ---- the saved candle width ------------------------------------------------------------------------------------------
test('the candle width is written to storage only when it changed', function () {
    var src = load.read('chart.js'), writes = 0, store = {}, timers = [], range = { from: 100, to: 200 };
    var ctx = {
        LS: { get: function (k, d) { return k in store ? JSON.parse(store[k]) : d; }, set: function (k, v) { writes++; store[k] = JSON.stringify(v); } },
        chart: { timeScale: function () { return { getVisibleLogicalRange: function () { return range; }, width: function () { return 600; } }; } },
        document: { hidden: false }, candles: [1], $: function () { return { className: 'hide' }; },
        setTimeout: function (fn) { timers.push(fn); return timers.length; }, clearTimeout: function () {},
        clampN: function (v) { return v; }, MIN_BAR_SPACING: 0.5, MAX_BAR_SPACING: 50, Math: Math, isFinite: isFinite
    };
    vm.createContext(ctx);
    vm.runInContext(cut(src, 'var zoomSaveT = 0;', "$('to_latest').onclick"), ctx);
    function save() { ctx.saveZoom(); timers.pop()(); }
    save();
    assert.equal(writes, 1); assert.equal(ctx.savedBarSpacing(), 6);
    for (var k = 0; k < 30; k++) { range = { from: 101 + k, to: 201 + k }; save(); }   // 30 candles open, same zoom
    assert.equal(writes, 1, 'the chart moving by a candle writes nothing (it wrote once per candle)');
    range = { from: 150, to: 200 }; save();
    assert.equal(writes, 2, 'a zoom is saved');
    assert.equal(ctx.savedBarSpacing(), 12);
    delete store.barSpacing; save();
    assert.equal(writes, 3, 'storage cleared elsewhere: written again');
});

// ---- the volume profile over the forming candle --------------------------------------------------------------------------
function vpSandbox(rows) {
    var src = load.read('chart.js'), clock = { now: 1e12 }, timers = [], paints = { n: 0 };
    var ctx = {
        candles: rows, symbol: 'BTCUSDT', interval: '1m', dataVer: 1, clock: clock, timers: timers, paints: paints,
        setTimeout: function (fn, ms) { timers.push({ fn: fn, at: clock.now + ms }); return timers.length; },
        clearTimeout: function (id) { if (id) timers[id - 1] = null; },
        active: true, document: { hidden: false }, frvpCache: new WeakMap(),
        redrawLayers: function () { paints.n++; ctx.vpCompute(); },
        S: function () { return { range: 'all', rows: 48, trades: false }; },
        chart: { timeScale: function () { return {}; } }, clampN: function (v, a, b) { return Math.max(a, Math.min(b, v)); },
        Date: { now: function () { return clock.now; } }, Math: Math, Float64Array: Float64Array, Infinity: Infinity
    };
    vm.createContext(ctx);
    vm.runInContext(cut(src, 'var vpCache = {', "addLayer('bottom', function (ctx, w, h) {\n    CF.pocY"), ctx);
    return ctx;
}

test('a new high of the forming candle inside the profile\'s range waits like a volume change; one past it rebuilds at once', function () {
    var rows = bars(1500, 60), s = vpSandbox(rows), last = rows[1499];
    last.high = 102; last.low = 99; last.volume = 1;                    // the loaded range is 94 .. 107
    var first = s.vpCompute();
    last.high = 103; last.volume = 1.2; s.clock.now += 200;
    assert.equal(s.vpCompute(), first, 'a new high inside the range keeps the drawn profile for now');
    last.high = 104; last.volume = 1.3; s.clock.now += 200;
    assert.equal(s.vpCompute(), first);
    s.clock.now += 1200;
    var later = s.vpCompute();
    assert.notEqual(later, first, 'after 1.5 s it is worked out again');
    var fresh = vpSandbox(rows).vpCompute();
    assert.deepEqual(Array.from(later.buy), Array.from(fresh.buy), 'and comes out exactly as a fresh profile');
    assert.equal(later.lo, fresh.lo); assert.equal(later.step, fresh.step);
    last.high = 120; last.volume = 1.4; s.clock.now += 100;
    var wide = s.vpCompute();
    assert.notEqual(wide, later, 'a high past the range moves every row: rebuilt at once, as before');
    assert.equal(wide.lo + wide.rows * wide.step, 120);
    last.low = 50; s.clock.now += 100;
    assert.equal(s.vpCompute().lo, 50, 'a low past it too');
});

// the timers waiting, run when the clock reaches them
function runTimers(s) {
    s.timers.forEach(function (t, k) { if (t && t.at <= s.clock.now) { s.timers[k] = null; t.fn(); } });
}
function pending(s) { return s.timers.filter(Boolean).length; }

test('a resync that corrects closed candles (same count and times) builds the profile again', function () {
    var rows = bars(1500, 60), s = vpSandbox(rows);
    var first = s.vpCompute(), hi = first.lo + first.rows * first.step;
    // the exchange's copy: same candles and times, one closed candle reaching far higher (a new array, a new data version)
    var fixed = rows.map(function (c) { return Object.assign({}, c); });
    fixed[700].high = 150; fixed[700].volume = 50;
    s.candles = fixed;
    assert.equal(s.vpCompute(), first, 'same data version: the cache cannot tell');
    s.dataVer++; s.clock.now += 100;
    var again = s.vpCompute();
    assert.notEqual(again, first, 'rebuilt at once, not after the next candle closes');
    assert.ok(again.lo + again.rows * again.step > hi + 40, 'over the corrected range');
});

test('a change held by the profile\'s 1.5 s window is drawn when the window ends, even with no tick after it', function () {
    var rows = bars(1500, 60), s = vpSandbox(rows), last = rows[1499];
    last.high = 102; last.low = 99; last.volume = 1;
    var first = s.vpCompute();
    assert.equal(pending(s), 0, 'nothing held: no timer');
    for (var k = 1; k <= 5; k++) { last.volume = 1 + k / 10; s.clock.now += 100; assert.equal(s.vpCompute(), first); }   // ticks inside the window
    assert.equal(pending(s), 1, 'one timer for every held tick');
    s.clock.now += 1000; runTimers(s);
    assert.equal(s.paints.n, 0, 'not before the window ends');
    s.clock.now += 1000; runTimers(s);                                   // the ticks stopped; the window has ended
    assert.equal(s.paints.n, 1, 'one repaint at the end of the window');
    var now = s.vpCompute(), fresh = vpSandbox(rows).vpCompute();
    assert.notEqual(now, first);
    assert.deepEqual(Array.from(now.buy), Array.from(fresh.buy), 'the last state is what is drawn');
    assert.equal(pending(s), 0, 'and nothing waits after it');
});

test('the profile\'s trailing repaint stays away when a tick already rebuilt it, and stops with the chart', function () {
    var rows = bars(1500, 60), s = vpSandbox(rows), last = rows[1499];
    last.high = 102; last.low = 99; last.volume = 1;
    s.vpCompute();
    last.volume = 1.1; s.clock.now += 100; s.vpCompute();
    s.clock.now += 1450; last.volume = 1.2; s.vpCompute();               // a tick after the window rebuilt it
    s.clock.now += 300; runTimers(s);
    assert.equal(s.paints.n, 0, 'already drawn: no extra repaint');
    last.volume = 1.3; s.clock.now += 100; s.vpCompute();
    assert.equal(pending(s), 1);
    s.vpTrailStop();                                                     // hidden, or another coin
    s.clock.now += 5000; runTimers(s);
    assert.equal(s.paints.n, 0);
    s.document.hidden = true; s.vpCompute(); s.clock.now += 5000; runTimers(s);
    assert.equal(s.paints.n, 0, 'a hidden page is not repainted');
});

// ---- order book walls on a price tick ------------------------------------------------------------------------------------
function wallSandbox() {
    var src = load.read('flow.js'), clock = { now: 1e12 }, calls = { y: 0 }, price = { last: 100 };
    var ctx = {
        clock: clock, calls: calls, price: price,
        walls: { map: new Map(), ver: 1 }, Book: { quotes: function () { return { bid: 99.99, ask: 100.01 }; } },
        lastPrice: function () { return price.last; },
        CF: { yOf: function (p) { calls.y++; return (110 - p) * 20; } },
        Date: { now: function () { return clock.now; } }, Math: Math
    };
    vm.createContext(ctx);
    vm.runInContext(cut(src, '// 0: left out, 1: competes', 'function paintDepth('), ctx);
    var born = clock.now - 60000;
    [[95, 40, true], [97, 20, true], [98.5, 15, true], [99.5, 30, true], [100.5, 25, false], [101, 10, false], [103, 50, false], [105, 12, false]]
        .forEach(function (w, k) { ctx.walls.map.set('w' + k, { p: w[0], v: w[1], v0: w[1], bid: w[2], seen: clock.now, born: born, shown: false }); });
    return ctx;
}
function picked(top) { return top.map(function (st) { return st.p + ':' + st.rank; }).sort().join(' '); }

test('a price tick that leaves every wall on its side keeps the picked walls', function () {
    var s = wallSandbox(), cfg = { walls: 4, font: 11 };
    var first = s.visibleWalls(cfg, 90, 110), was = picked(first);
    assert.equal(first.length, 4);
    var y0 = s.calls.y;
    for (var k = 0; k < 20; k++) { s.price.last = 100 + (k % 5) / 100; s.clock.now += 50; assert.equal(s.visibleWalls(cfg, 90, 110), first); }
    assert.equal(s.calls.y, y0, '20 ticks place no wall again (each ranked and placed them all)');
    s.price.last = 101.2; s.clock.now += 50;                              // the sell wall at 100.5 and 101 are now under the price
    var moved = s.visibleWalls(cfg, 90, 110);
    assert.ok(moved.every(function (st) { return st.bid || st.p > 101.2; }), 'a sell wall under the price is dropped at once');
    assert.notEqual(picked(moved), was);
    var fresh = wallSandbox(); fresh.price.last = 101.2;
    fresh.visibleWalls(cfg, 90, 110);                                    // the same inputs from scratch (twice: the shown bonus settles)
    assert.equal(picked(moved), picked(fresh.visibleWalls(cfg, 90, 110)), 'the same walls as worked out from scratch');
    s.walls.ver++;
    assert.notEqual(s.visibleWalls(cfg, 90, 110), moved, 'a new book still picks again');
});

// ---- the pane name rows on a price tick ----------------------------------------------------------------------------------
test('a pane value ticking at the same length does not measure its row again', function () {
    var src = load.read('chart.js'), fits = 0, value = '55.10';
    var row = { clientWidth: 300, scrollWidth: 120, classList: { contains: function () { return false; }, toggle: function () {} }, getAttribute: function () { return '1'; } };
    var tag = { getAttribute: function () { return 'rsi'; }, closest: function () { return row; } };
    var ctx = {
        paneTagEls: [tag], paneRowEls: [row], candles: [1, 2, 3], openTag: null, thinPane: {}, lastLegendI: -1,
        memberOf: function () { return { legend: function () { return '<span style="color:#7E57C2">RSI ' + value + '</span>'; }, name: function () { return 'RSI'; } }; },
        S: function () { return { paneNames: 'full' }; }, escHtml: String, isHid: function () { return false; },
        setTimeout: function (fn) { fits++; fn(); return 0; }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(src, 'var lastLegendI = -1;', '// The tag row sits at the top of its pane'), ctx);
    ctx.fillPaneValues(2);
    assert.equal(fits, 1, 'the first value is measured');
    ['55.12', '55.18', '54.97', '55.03'].forEach(function (v) { value = v; ctx.fillPaneValues(2); });
    assert.equal(fits, 1, 'four ticks of the same length: no layout read (it was one per 400 ms)');
    value = '100.00'; ctx.fillPaneValues(2);
    assert.equal(fits, 2, 'longer text: measured again');
    row.scrollWidth = 295; ctx.fitPaneOverflow();                        // the row is now nearly full
    value = '100.01'; ctx.fillPaneValues(2);
    assert.equal(fits, 3, 'a nearly full row is measured on every change, as before');
});

test('a past range waits 1.5 s for new trades like the forming candle, instead of rebuilding on every trade', function () {
    var rows = bars(1500, 60), s = vpSandbox(rows), ver = 1;
    s.S = function () { return { range: 'visible', rows: 48, trades: true }; };
    s.chart = { timeScale: function () { return { getVisibleLogicalRange: function () { return { from: 600, to: 900 }; } }; } };
    s.vpTradeHook = function (i) { return i < 0 ? ver : null; };     // the trade version; no candle fully covered
    var first = s.vpCompute();
    ver++; s.clock.now += 200;
    assert.equal(s.vpCompute(), first, 'a live trade elsewhere keeps the drawn profile for now');
    assert.equal(pending(s), 1, 'with one repaint waiting for the window to end');
    ver++; s.clock.now += 1400;
    var later = s.vpCompute();
    assert.notEqual(later, first, 'after 1.5 s it is worked out again (backfilled trades show)');
    assert.equal(s.vpCompute(), later, 'and kept while nothing changes');
});
