// Number settings that must stay on one side of another (chart.js gt / lt): MACD slow above fast, RSI oversold below
// overbought, VWAP band 2 outside band 1. What S() hands out is what the engine computes with, so a contradictory pair
// can never be shown or used.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function env() {
    var src = load.read('chart.js'), a = src.indexOf('function clampN('), b = src.indexOf('function saveCfg(', a);
    assert.ok(a >= 0 && b > a, 'markers in chart.js');
    var ctx = { PALETTE: ['#2962FF'], HEX: /^#[0-9a-fA-F]{6}$/, Math: Math, SCHEMA: {}, CFGS: {}, cfgCache: {} };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.__S = S; this.__rel = relBounds;', ctx);
    // the real field definitions, taken from chart.js so the test follows the schema
    function field(k, label) {
        var m = new RegExp("\\{ k: '" + k + "', t: 'num', label: '" + label + "'.*?\\}(?=,?\\s*(//.*)?$)", 'm').exec(src);
        assert.ok(m, 'field ' + k); return vm.runInContext('(' + m[0] + ')', ctx);
    }
    ctx.SCHEMA.macd = { fields: [field('fast', '단기 EMA'), field('slow', '장기 EMA'), field('signal', '시그널')] };
    ctx.SCHEMA.rsi = { fields: [{ k: 'levels', t: 'bool', def: true }, field('ob', '과매수 기준'), field('os', '과매도 기준')] };
    ctx.SCHEMA.vwap = { fields: [{ k: 'b1', t: 'bool', def: false }, field('m1', '밴드 1 배수'), { k: 'b2', t: 'bool', def: false }, field('m2', '밴드 2 배수')] };
    return { ctx: ctx, S: function (k, saved) { ctx.CFGS[k] = saved; ctx.cfgCache = {}; vm.runInContext('cfgCache = this.cfgCache', ctx); return ctx.__S(k); } };
}

test('MACD: the slow period is always above the fast one, and the engine reads it as is', function () {
    var e = env();
    assert.equal(e.S('macd', { fast: 30, slow: 26 }).slow, 31, 'pushed past fast');
    assert.equal(e.S('macd', { fast: 12, slow: 12 }).slow, 13);
    assert.equal(e.S('macd', { fast: 100, slow: 3 }).slow, 101);
    assert.equal(e.S('macd', { fast: 12, slow: 26 }).slow, 26, 'a valid pair is untouched');
    var src = load.read('chart.js');
    assert.ok(!/Math\.max\(m\.slow, m\.fast \+ 1\)/.test(src), 'no silent fix-up left in the engine');
    assert.ok(!/Math\.max\(m\.slow, m\.fast \+ 1\)/.test(load.read('chart_sheets.js')), 'nor in the list label');
});

test('RSI: oversold stays below overbought, only while the levels are shown', function () {
    var e = env();
    var c = e.S('rsi', { levels: true, ob: 50, os: 50 });
    assert.ok(c.os < c.ob, c.os + ' < ' + c.ob);
    assert.equal(e.S('rsi', { levels: true, ob: 70, os: 30 }).os, 30);
});

test('VWAP: band 2 stays outside band 1 when both are on, and either band alone is free', function () {
    var e = env();
    var c = e.S('vwap', { b1: true, b2: true, m1: 2, m2: 1 });
    assert.ok(c.m2 > c.m1, c.m1 + ' / ' + c.m2);
    c = e.S('vwap', { b1: true, b2: true, m1: 5, m2: 5 });
    assert.ok(c.m2 > c.m1 && c.m2 <= 5 && c.m1 >= 0.1, 'band 1 at its largest leaves band 2 room: ' + c.m1 + ' / ' + c.m2);
    assert.equal(e.S('vwap', { b1: false, b2: true, m1: 3, m2: 0.5 }).m2, 0.5, 'band 2 alone may be narrow');
    assert.equal(e.S('vwap', { b1: true, b2: false, m1: 3, m2: 0.5 }).m1, 3, 'band 1 alone may be wide');
});

test('the sheet offers only the values on the allowed side', function () {
    var e = env(), f = e.ctx.SCHEMA.macd.fields;
    var b = e.ctx.__rel(f, { fast: 20, slow: 26, signal: 9 }, f[1]);
    assert.deepEqual(Array.from(b), [21, 200]);
});

test('switching band 2 on moves band 1, and that recomputes the bands (no style-only refresh with the old width)', function () {
    // v1.99.58's ordering made a band switch (b1, b2: style fields) change the widths the engine reads; the style-only
    // refresh of v1.99.43 then kept the bands at the old width while the sheet showed the new one
    var e = env(), src = load.read('chart.js');
    var a = src.indexOf('var CALC_FIELDS = '), b = src.indexOf("defineSettings('chart'", a);
    assert.ok(a >= 0 && b > a, 'markers in chart.js');
    var calls = [];
    e.ctx.CORE_CALC_KEYS = ['vwap'];
    e.ctx.scheduleRefresh = function (calc) { calls.push(calc); };
    e.ctx.JSON = JSON; e.ctx.Object = Object;
    vm.runInContext(src.slice(a, b) + '\nthis.__changed = calcChanged;', e.ctx);
    function set(saved, k) { var c = e.S('vwap', saved); e.ctx.__changed(c, k); return c; }
    set({ b1: true, b2: false, m1: 3, m2: 2 }, null);
    var c = set({ b1: true, b2: false, m1: 3, m2: 2 }, 'bandColor');
    assert.equal(calls[calls.length - 1], false, 'a colour alone only restyles');
    c = set({ b1: true, b2: true, m1: 3, m2: 2 }, 'b2');
    assert.ok(c.m1 < 3, 'band 1 moved under band 2: ' + c.m1);
    assert.equal(calls[calls.length - 1], true, 'the moved width is computed');
    set({ b1: true, b2: true, m1: 3, m2: 2 }, 'bandColor');
    assert.equal(calls[calls.length - 1], false, 'and nothing more after that');
});
