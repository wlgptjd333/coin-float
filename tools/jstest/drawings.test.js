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
            set: function (k, v) { store[k] = JSON.stringify(v); }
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
