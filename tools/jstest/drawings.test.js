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
