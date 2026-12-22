// orderflow.js 거래소 합산: switching one exchange on or off in the settings touches that exchange's stream only.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function xexCtx() {
    var src = load.read('orderflow.js'), a = src.indexOf('var X = { want'), b = src.indexOf("// ---- the other exchanges' CVD", a);
    if (a < 0 || b < 0) throw new Error('marker not found in orderflow.js');
    var opened = [], cfg = { by: true, ok: true, hl: true };
    function conn(id) { var c = { id: id, closed: false, close: function () { c.closed = true; } }; opened.push(c); return c; }
    var ctx = {
        CF: { S: function () { return cfg; }, symbol: function () { return 'BTCUSDT'; }, candles: function () { return []; },
              scheduleLegend: function () {}, ind: { cvd: false }, C: {} },
        FL: { xHub: { by: { sub: function () { return conn('by'); } }, ok: { sub: function () { return conn('ok'); } } },
              okxCt: function () { return { then: function (f) { f(0.01); } }; },
              xSock: function () { return conn('hl'); } },
        E: { users: 1, listeners: [] },
        xcOpen: function () {}, xcSave: function () {}, xcAdd: function () {}, addTrade: function () {},
        JSON: JSON, Object: Object, Math: Math, console: console
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.X = X; this.xStart = xStart; this.xApply = xApply;', ctx);
    return { ctx: ctx, cfg: cfg, opened: opened };
}

test('turning one exchange off closes only its stream; turning it on opens only it', function () {
    var x = xexCtx();
    x.ctx.X.want = true; x.ctx.xStart();
    assert.deepEqual(x.opened.map(function (c) { return c.id; }), ['by', 'ok', 'hl']);
    x.cfg.ok = false; x.ctx.xApply();
    assert.deepEqual(x.opened.map(function (c) { return c.id + (c.closed ? ' closed' : ''); }), ['by', 'ok closed', 'hl']);
    assert.equal(x.opened.length, 3, 'Bybit and Hyperliquid were not opened again');
    assert.equal(x.ctx.X.status.ok, undefined, 'the switched-off exchange leaves the legend');
    x.cfg.ok = true; x.ctx.xApply();
    assert.deepEqual(x.opened.map(function (c) { return c.id + (c.closed ? ' closed' : ''); }), ['by', 'ok closed', 'hl', 'ok']);
});

test('with the feature off, a settings change opens nothing', function () {
    var x = xexCtx();
    x.cfg.hl = false; x.ctx.xApply();
    assert.equal(x.opened.length, 0);
});
