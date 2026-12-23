// Drawings (그리기): the DR store and the code around it, run in a Node sandbox with a fake chart and storage.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var vm = require('vm');
var load = require('./load');

// the source between two markers of a chart script (start included, end excluded)
function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}

// DR plus the named pieces of chart.js, with the rest of the page faked. Returns the sandbox: its globals are the page's.
function sandbox(pieces) {
    var src = load.read('chart.js'), store = {};
    var code = cut(src, 'var DR = {', 'var drSaveHooks');
    (pieces || []).forEach(function (p) { code += '\n' + cut(src, p[0], p[1]); });
    var ctx = {
        store: store,
        LS: {
            get: function (k, d) { return Object.prototype.hasOwnProperty.call(store, k) ? JSON.parse(store[k]) : d; },
            set: function (k, v) { store[k] = JSON.stringify(v); },
            list: function (k) { var v = ctx.LS.get(k, null); return Array.isArray(v) ? v : []; }
        },
        symbol: 'BTCUSDT', interval: '15m', HEX: /^#[0-9a-f]{6}$/i,
        drSaveHooks: [], saved: [], toasts: [], calls: { rail: 0, tool: [], hint: [] },
        gesture: null, trashArmed: null,
        attachLayers: function () {}, redrawLayers: function () {}, refreshUndo: function () {},
        refreshRail: function () { ctx.calls.rail++; },
        setTool: function (t) { ctx.calls.tool.push(t); ctx.DR.tool = t; ctx.DR.draft = null; },
        showHint: function (m) { ctx.calls.hint.push(m); },
        toast: function (msg, btn, fn) { ctx.toasts.push({ msg: msg, btn: btn, fn: fn }); },
        setTimeout: setTimeout, clearTimeout: clearTimeout, JSON: JSON, Math: Math, Object: Object, String: String, isFinite: isFinite
    };
    ctx.drSaveHooks.push(function (sym, list) { ctx.saved.push([sym, list.map(function (d) { return d.id; })]); });
    vm.createContext(ctx);
    vm.runInContext(code + '\nthis.DR = DR;', ctx);
    return ctx;
}
function hline(id, price) { return { id: id, type: 'hline', a: { time: 1700000000, price: price } }; }

test('switching coins drops the last coin\'s selection bar, armed delete-all and half-done gesture', function () {
    var s = sandbox();
    s.store['dr.ETHUSDT'] = JSON.stringify([hline(1, 3000)]);
    s.DR.list = [hline(4, 90000)]; s.DR.sel = 4;
    s.trashArmed = setTimeout(function () {}, 60000);
    s.gesture = { mode: 'move', d: s.DR.list[0] };
    s.symbol = 'ETHUSDT'; s.DR.load();
    assert.equal(s.DR.sel, null);
    assert.equal(s.trashArmed, null, 'the armed 전체삭제? does not carry over to the next coin');
    assert.equal(s.gesture, null);
    assert.ok(s.calls.rail >= 1, 'the rail and the selection bar are drawn again for the new coin');
    assert.deepEqual(s.DR.list.map(function (d) { return d.id; }), [1]);
});

test('switching coins with a tool on keeps the tool but starts its first point again', function () {
    var s = sandbox();
    s.DR.tool = 'trend'; s.DR.draft = { id: 0, type: 'trend', a: { time: 1, price: 1 }, awaiting: true };
    s.symbol = 'ETHUSDT'; s.DR.load();
    assert.deepEqual(s.calls.tool, ['trend'], 'the tool is set again, which also puts back its first hint');
    assert.equal(s.DR.draft, null);
});

// onTrash and its undo, on top of the DR sandbox
function trashBox() {
    var s = sandbox([['function undoDelete(', 'function setRail(']]);
    s.symLabel = function (x) { return x; }; s.console = console;
    return s;
}
function ids(list) { return list.map(function (d) { return d.id; }); }

test('undo of a deleted drawing after switching coins puts it back on its own coin, not on the one on screen', function () {
    var s = trashBox();
    s.DR.list = [hline(1, 90000), hline(2, 91000)]; s.DR.sel = 2; s.DR.save();
    s.onTrash();
    assert.deepEqual(ids(s.DR.list), [1]);
    var undo = s.toasts[s.toasts.length - 1].fn;
    s.store['dr.ETHUSDT'] = JSON.stringify([hline(1, 3000)]);
    s.symbol = 'ETHUSDT'; s.DR.load();
    undo();
    assert.deepEqual(ids(s.DR.list), [1], 'the ETH chart keeps only its own drawing');
    assert.equal(s.DR.list[0].a.price, 3000);
    assert.deepEqual(ids(JSON.parse(s.store['dr.ETHUSDT'])), [1], 'nothing of BTC saved under ETH');
    assert.deepEqual(ids(JSON.parse(s.store['dr.BTCUSDT'])), [1, 2], 'BTC has its drawing back');
    assert.deepEqual(s.saved[s.saved.length - 1], ['BTCUSDT', [1, 2]], 'line alerts are told the BTC list');
});

test('undo of 전체삭제 after switching coins never replaces the new coin\'s drawings', function () {
    var s = trashBox();
    s.DR.list = [hline(1, 90000), hline(2, 91000)]; s.DR.save();
    s.onTrash(); s.onTrash();                              // arm, then delete all
    assert.equal(s.DR.list.length, 0);
    var undo = s.toasts[s.toasts.length - 1].fn;
    s.store['dr.ETHUSDT'] = JSON.stringify([hline(1, 3000), hline(5, 3100)]);
    s.symbol = 'ETHUSDT'; s.DR.load();
    undo();
    assert.deepEqual(ids(s.DR.list), [1, 5]);
    assert.deepEqual(JSON.parse(s.store['dr.ETHUSDT']).map(function (d) { return d.a.price; }), [3000, 3100], 'ETH drawings kept');
    assert.deepEqual(ids(JSON.parse(s.store['dr.BTCUSDT'])), [1, 2], 'BTC drawings back');
});

test('undo on the same coin still brings the drawing back selected, with a fresh number if a new one took its own', function () {
    var s = trashBox();
    s.DR.list = [hline(1, 90000), hline(2, 91000)]; s.DR.nextId = 3; s.DR.sel = 2; s.DR.save();
    s.onTrash();
    var undo = s.toasts[s.toasts.length - 1].fn;
    s.DR.load();                                           // away and back: the next drawing number starts at 2 again
    s.DR.list.push(hline(s.DR.nextId++, 92000)); s.DR.save();
    undo();
    assert.deepEqual(ids(s.DR.list), [1, 2, 3]);
    assert.equal(s.DR.list[2].a.price, 91000, 'the deleted drawing is back');
    assert.equal(s.DR.sel, 3);
    assert.equal(s.DR.nextId, 4);
});

test('a drag cut short by a second finger puts the drawing back where it was', function () {
    var s = sandbox([['function cancelGesture()', 'function swallow(']]);
    var d = { id: 1, type: 'channel', a: { time: 100, price: 10 }, b: { time: 200, price: 20 }, off: -2, fib: undefined };
    delete d.fib;
    s.DR.list = [d]; s.DR.save();
    s.gesture = { mode: 'move', d: d, moved: false, snap: JSON.stringify(d) };
    d.a = { time: 130, price: 12 }; d.b = { time: 230, price: 22 }; d.offR = 0.9;   // what onMove did while the finger moved
    s.gesture.moved = true;
    s.cancelGesture();
    assert.equal(s.gesture, null);
    assert.deepEqual(d, { id: 1, type: 'channel', a: { time: 100, price: 10 }, b: { time: 200, price: 20 }, off: -2 });
    assert.strictEqual(s.DR.list[0], d, 'the same object stays in the list');
    assert.equal(s.store['dr.BTCUSDT'], JSON.stringify([d]), 'what is on screen is what is saved');
});

test('a cancelled tap that never moved leaves the drawing alone', function () {
    var s = sandbox([['function cancelGesture()', 'function swallow(']]);
    var d = hline(1, 100);
    s.gesture = { mode: 'move', d: d, moved: false, snap: JSON.stringify(hline(1, 50)) };
    s.cancelGesture();
    assert.equal(d.a.price, 100);
});

test('a selected drawing switched off for the new interval is let go; one shown there stays selected', function () {
    var s = sandbox([['function ivGroup()', 'function undoDrawing(']]);   // ivGroup, drawingVisible, dropHiddenSel
    s.DR.list = [{ id: 1, type: 'hline', a: { time: 1, price: 1 }, vis: { h: false } }, hline(2, 5)];
    s.DR.sel = 1; s.interval = '15m'; s.dropHiddenSel();
    assert.equal(s.DR.sel, 1, 'still on screen on 15m');
    s.interval = '1h'; s.dropHiddenSel();
    assert.equal(s.DR.sel, null, 'hidden on hourly candles: not selected any more');
    assert.ok(s.calls.rail >= 1, 'its style bar goes away');
    s.DR.sel = 2; s.dropHiddenSel();
    assert.equal(s.DR.sel, 2);
});

// The time <-> candle mapping, the anchored VWAP and the position outcome on a fake chart: 10 px a candle, x = 100 + 10 x
// logical index, y = 500 - price (the engine's own conversions round to whole candles, as the real one does).
var T0 = 1700006400;                                                 // a round hour (UTC)
function rows(sec, n, at) {
    var out = [];
    for (var i = 0; i < n; i++) { var p = at ? at(i) : 100 + i; out.push({ time: T0 + i * sec, open: p, high: p + 1, low: p - 1, close: p, volume: 1 + i, buy: 0.5 }); }
    return out;
}
function geo(pieces, iv, list) {
    var src = load.read('chart.js'), SECS = { '1m': 60, '15m': 900, '1h': 3600, '4h': 14400 };
    var code = cut(src, 'function logicalOfTime(', '// does a box (pane pixels)');
    (pieces || []).forEach(function (p) { code += '\n' + cut(src, p[0], p[1]); });
    var ctx = {
        candles: list, interval: iv, symbol: 'BTCUSDT', dataVer: 1, MAGNET: 'weak', DR: { list: [], redraw: function () {} }, gesture: null,
        curSec: function () { return SECS[ctx.interval]; }, nextOpen: function (t) { return t + SECS[ctx.interval]; },
        S: function () { return { scale: 'normal' }; },
        chart: {
            timeScale: function () { return {
                logicalToCoordinate: function (i) { return ctx.empty ? null : 100 + i * 10; },
                coordinateToLogical: function (x) { return ctx.empty ? null : Math.round((x - 100) / 10); },
                getVisibleLogicalRange: function () { return { from: 0, to: ctx.candles.length }; }
            }; },
            paneSize: function () { return { width: 800, height: 600 }; }
        },
        mainSeries: function () { return { priceToCoordinate: function (p) { return 500 - p; }, coordinateToPrice: function (y) { return 500 - y; } }; },
        clampN: function (v, a, b) { return v < a ? a : v > b ? b : v; },
        WeakMap: WeakMap, Math: Math, JSON: JSON, isFinite: isFinite, Float64Array: Float64Array
    };
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    return ctx;
}
var AVWAP = ['var avwapCache', 'function paintAvwap('], INIT = ['function initDrawing(', '// writing / editing a text drawing'];

test('an anchored VWAP drawn on 15m starts at the hourly candle that holds its anchor candle', function () {
    var s = geo([AVWAP], '1h', rows(3600, 10));
    var d = { id: 1, type: 'avwap', a: { time: T0 + 3 * 3600 + 900, price: 100 } };   // the 15m candle at 03:15
    assert.equal(s.avwapOf(d).i0, 3, 'the 03:00 hourly candle, not 04:00');
    s.candles = rows(3600, 10); d = { id: 1, type: 'avwap', a: { time: T0 + 3 * 3600, price: 100 } };
    assert.equal(s.avwapOf(d).i0, 3, 'a candle\'s own open time is that candle');
});

test('an anchored VWAP on the forming 1m candle still shows on the hourly chart', function () {
    var s = geo([AVWAP], '1h', rows(3600, 10));
    var d = { id: 1, type: 'avwap', a: { time: T0 + 9 * 3600 + 37 * 60, price: 100 } };  // 09:37, inside the forming 09:00 candle
    var r = s.avwapOf(d);
    assert.ok(r, 'it vanished: no hourly candle opens at or after 09:37 yet');
    assert.equal(r.i0, 9);
    assert.equal(s.avwapOf({ id: 2, type: 'avwap', a: { time: T0 + 10 * 3600, price: 1 } }), null, 'one in the future has no candle');
});

test('an anchored VWAP from before the first loaded candle is not summed from candle 0', function () {
    var s = geo([AVWAP], '1m', rows(60, 30));
    var d = { id: 1, type: 'avwap', a: { time: T0 - 2 * 86400, price: 100 } };   // a 15m candle two days back
    assert.equal(s.avwapOf(d), null, 'drawn from the first 1m candle with a wrong value and label');
    s.candles = rows(60, 30).map(function (c) { c.time -= 3 * 86400; return c; }).concat(rows(60, 30));   // older history came in
    assert.ok(s.avwapOf(d), 'drawn again once its candle is loaded');
    s.candles = rows(900, 10); d = { id: 2, type: 'avwap', a: { time: T0 + 7 * 60, price: 100 } };   // inside the first 15m candle
    assert.equal(s.avwapOf(d).i0, 0);
});

test('a position drawn on 15m counts the first hourly candle after its entry', function () {
    // entry at 02:15 inside the 02:00 hourly candle; the 03:00 candle reaches the target
    var s = geo([['var posCache', 'function paintPosition(']], '1h', rows(3600, 6, function (i) { return i === 3 ? 120 : 100; }));
    var d = { id: 1, type: 'long', a: { time: T0 + 2 * 3600 + 900, price: 100 }, b: { time: T0 + 5 * 3600, price: 110 }, c: { time: T0 + 2 * 3600 + 900, price: 90 } };
    var o = s.positionOutcome(d);
    assert.equal(o.kind, 'target', 'the 03:00 candle was skipped');
    assert.equal(o.i, 3);
});

test('a position entered before the first loaded candle shows no outcome until those candles are loaded', function () {
    var older = rows(3600, 4, function (i) { return i === 2 ? 80 : 100; });                     // the stop (90) was hit at 02:00
    var s = geo([['var posCache', 'function paintPosition(']], '1h', older.slice(3).concat(rows(3600, 6).map(function (c) { c.time += 4 * 3600; c.high = c.low = c.close = 100; return c; })));
    var d = { id: 1, type: 'long', a: { time: T0 + 900, price: 100 }, b: { time: T0 + 9 * 3600, price: 110 }, c: { time: T0 + 900, price: 90 } };
    assert.equal(s.positionOutcome(d), null, 'it read open: the stop at 02:00 is not loaded');
    s.candles = older.concat(s.candles.slice(1));
    assert.equal(s.positionOutcome(d).kind, 'stop');
});

test('an anchored VWAP tapped right of the newest candle starts on the newest, so it is drawn and can be tapped', function () {
    var s = geo([AVWAP, INIT], '1h', rows(3600, 10));
    var d = { id: 1, type: 'avwap', a: { time: s.timeOfLogical(12.4), price: 100 } };
    s.initDrawing(d);
    assert.equal(d.a.time, T0 + 9 * 3600);
    assert.ok(s.avwapOf(d), 'it was kept in the future: no candle, nothing drawn');
    var e = { id: 2, type: 'avwap', a: { time: s.timeOfLogical(4.6), price: 100 } };
    s.initDrawing(e);
    assert.equal(e.a.time, T0 + 5 * 3600, 'the candle under the tap, as before');
});

test('dragging an anchored VWAP\'s handle puts it on the candle under the finger', function () {
    var s = geo([AVWAP, INIT, ['function anchorAt(', '// ---- interaction'], ['function onMove(', 'var lastTap']], '1h', rows(3600, 10));
    s.MAGNET = 'off'; s.local = function (e) { return { x: e.x, y: e.y }; }; s.ONE_POINT = { avwap: 1 };
    var d = { id: 1, type: 'avwap', a: { time: T0 + 2 * 3600, price: 300 } };
    var ev = function (x, y) { return { x: x, y: y, pointerId: 1, stopPropagation: function () {}, preventDefault: function () {} }; };
    s.gesture = { mode: 'handle', d: d, which: 'a', startP: { x: 120, y: 200 }, moved: false, id: 1 };
    s.onMove(ev(147, 200));                                          // x 147 = logical 4.7: on candle 5's body
    assert.equal(s.avwapOf(d).i0, 5, 'it went to candle 4 (left of the finger)');
    assert.equal(d.a.time, T0 + 5 * 3600);
    s.gesture = { mode: 'move', d: d, startP: { x: 150, y: 200 }, moved: false, id: 1, orig: { a: { x: 150, y: 200 }, b: null, c: null } };
    s.onMove(ev(127, 200));                                          // dragged 2.3 candles left: logical 2.7, on candle 3
    assert.equal(d.a.time, T0 + 3 * 3600);
});

test('a second finger (a pinch) before the end point of a tap-tap line keeps its first point and hint', function () {
    var s = geo([['function anchorAt(', '// ---- interaction'], ['function onDown(', 'function onMove('], ['function cancelGesture()', 'function swallow(']], '1h', rows(3600, 10));
    var hints = [], tools = [];
    s.DR = { list: [], tool: 'trend', draft: null, hidden: false, redraw: function () {} };
    s.rpPicking = function () { return false; }; s.inMain = function () { return true; }; s.local = function (e) { return { x: e.x, y: e.y }; };
    s.wrap = { setPointerCapture: function () {} }; s.ONE_POINT = {}; s.cloneA = function (a) { return { time: a.time, price: a.price }; };
    s.showHint = function (m) { hints.push(m); }; s.setTool = function (t) { tools.push(t); s.DR.tool = t; s.DR.draft = null; hints.push('first'); };
    var ev = function (x, primary) { return { x: x, y: 200, pointerId: primary ? 1 : 2, isPrimary: primary, target: {}, stopPropagation: function () {}, preventDefault: function () {} }; };
    // the first tap put the start point down and waits for the end point
    s.DR.draft = { id: 0, type: 'trend', a: { time: T0 + 2 * 3600, price: 300 }, b: { time: T0 + 2 * 3600, price: 300 }, awaiting: true };
    s.onDown(ev(160, true));                                          // finger one goes down ...
    s.onDown(ev(190, false));                                         // ... and a second one: a pinch
    assert.ok(s.DR.draft, 'the start point was thrown away');
    assert.equal(s.DR.draft.awaiting, true, 'the next tap still places the end point');
    assert.equal(s.DR.draft.a.time, T0 + 2 * 3600);
    assert.equal(hints[hints.length - 1], '끝점을 눌러 주세요', 'the hint was cleared while the tool stayed on');
    // a drag that draws the whole line at once starts again from its first point, with its hint
    s.DR.draft = null; s.gesture = null;
    s.onDown(ev(160, true)); s.onDown(ev(190, false));
    assert.equal(s.DR.draft, null);
    assert.deepEqual(tools, ['trend'], 'the tool is set again, which puts its first hint back');
});

test('a line drawn over a position box is picked near the line; the box anywhere else inside it', function () {
    var s = geo([['function px(a)', 'function label('], ['function segDist(', '// ---- pointer -> anchor'], ['function rayEnd(', 'function drawingColor('], ['function trendEnds(', '// "+1,234.5']], '1h', rows(3600, 10));
    s.drawingVisible = function () { return true; };
    var box = { id: 1, type: 'long', a: { time: T0, price: 300 }, b: { time: T0 + 8 * 3600, price: 380 }, c: { time: T0, price: 260 } };
    var line = { id: 2, type: 'trend', a: { time: T0 + 2 * 3600, price: 310 }, b: { time: T0 + 6 * 3600, price: 350 } };
    s.DR.list = [box, line];
    // the box: x 100 .. 180, y 120 (target) .. 240 (stop); the line from (120, 190) to (160, 150)
    assert.equal(s.hitDrawing({ x: 140, y: 171 }), line, 'the line sat inside the box and could never be selected');
    assert.equal(s.hitDrawing({ x: 110, y: 230 }), box, 'away from the line the box is picked');
    var box2 = JSON.parse(JSON.stringify(box)); box2.id = 3;
    s.DR.list = [box, box2];
    assert.equal(s.hitDrawing({ x: 110, y: 230 }), box2, 'of two boxes on top of each other, the one on top');
    s.DR.list = [box, line];
    assert.equal(s.hitDrawing({ x: 400, y: 50 }), null, 'nothing there');
});

test('a drag that starts on a locked drawing is left to the chart (it pans); a tap still selects it', function () {
    var s = geo([['// A locked drawing does not hold the finger', 'function local('], ['function onDown(', '// A drag that does not finish'],
        ['// the chart\'s click after a tap on a locked drawing', 'chart.subscribeClick']], '1h', rows(3600, 10));
    var box = { id: 7, type: 'rect', lock: true, a: { time: T0, price: 300 }, b: { time: T0 + 5 * 3600, price: 250 } }, opened = [], held = 0;
    s.DR = { list: [box], tool: null, draft: null, hidden: false, sel: null, redraw: function () {}, save: function () {} };
    s.rpPicking = function () { return false; }; s.inMain = function () { return true; }; s.local = function (e) { return { x: e.x, y: e.y }; };
    s.wrap = { setPointerCapture: function () { held++; } }; s.hitDrawing = function () { return box; }; s.hitHandle = function () { return null; };
    s.refreshRail = function () {}; s.drawingVisible = function () { return true; }; s.px = function (a) { return a; };
    s.openDrawingSettings = function (d) { opened.push(d.id); }; s.Date = Date;
    var stopped = 0;
    var ev = function (x) { return { x: x, y: 200, pointerId: 1, isPrimary: true, target: {}, stopPropagation: function () { stopped++; }, preventDefault: function () {} }; };
    // a drag: nothing is held, so the chart's own touch / mouse events go on and it pans
    s.onDown(ev(140)); s.onMove(ev(170)); s.onUp(ev(170));
    assert.equal(s.gesture, null, 'the drag was taken as a drawing gesture: the chart could not pan');
    assert.equal(held + stopped, 0, 'the pointer was captured or stopped');
    assert.equal(s.takeLockedTap(), false, 'a drag is no tap');
    assert.equal(s.DR.sel, null);
    // a tap: selected once the chart's click has run; a second tap opens its settings
    s.onDown(ev(140)); s.onUp(ev(141));
    assert.equal(s.takeLockedTap(), true); assert.equal(s.DR.sel, 7);
    s.onDown(ev(140)); s.onUp(ev(140)); s.takeLockedTap();
    assert.deepEqual(opened, [7]);
    // an unlocked drawing is still moved by a drag
    box.lock = false; s.DR.sel = null;
    s.onDown(ev(140));
    assert.equal(s.gesture.mode, 'move');
});

test('undo with a tool on drops the half-made drawing and asks for its first point again', function () {
    var s = sandbox([['function undoDrawing(', 'function refreshUndo(']]);
    s.DR.list = [hline(1, 90000)]; s.DR.save();
    s.DR.tool = 'trend'; s.DR.draft = { id: 0, type: 'trend', a: { time: 1, price: 1 }, b: { time: 1, price: 1 }, awaiting: true };
    s.undoDrawing(false);
    assert.deepEqual(s.DR.list, []);
    assert.equal(s.DR.draft, null);
    assert.deepEqual(s.calls.tool, ['trend'], 'the tool is set again, so the hint is the first point\'s, not the end point\'s');
    s.DR.tool = null; s.undoDrawing(true);
    assert.deepEqual(s.DR.list.map(function (d) { return d.id; }), [1]);
    assert.deepEqual(s.calls.tool, ['trend'], 'no tool on: none is switched on');
});
