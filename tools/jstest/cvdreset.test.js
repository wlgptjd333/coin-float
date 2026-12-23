// CVD 누적 초기화: a period no longer than one candle (매일 on 1d, 매주 on 1w, 매월 on 1M) left no running sum, so the
// line was each candle's delta from the top of the pane to the bottom ("CVD 선 꽉 참"). Such a choice is not offered on
// that interval, and a stored one (the old 고급 profile set 매일) adds up instead.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function ok(sec) {
    var src = load.read('chart.js'), a = src.indexOf('var CVD_RESET_SEC'), b = src.indexOf('function newD()', a);
    assert.ok(a >= 0 && b > a, 'markers in chart.js');
    var ctx = { curSec: function () { return sec; } };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.__ok = cvdResetOk;', ctx);
    return function (k) { return ctx.__ok([k]); };
}

test('a reset period is offered only where it is longer than one candle', function () {
    var h4 = ok(14400), d1 = ok(86400), d3 = ok(259200), w1 = ok(604800), m1 = ok(2592000);
    assert.deepEqual(['none', 'day', 'week', 'month'].map(h4), [true, true, true, true], '4h: all');
    assert.deepEqual(['none', 'day', 'week', 'month'].map(d1), [true, false, true, true], '1d: no 매일');
    assert.deepEqual(['none', 'day', 'week', 'month'].map(d3), [true, false, true, true], '3d: no 매일');
    assert.deepEqual(['none', 'day', 'week', 'month'].map(w1), [true, false, false, true], '1w: no 매일 · 매주');
    assert.deepEqual(['none', 'day', 'week', 'month'].map(m1), [true, false, false, false], '1M: 안 함 only');
});

test('the engine and the sheet use the same rule', function () {
    var src = load.read('chart.js'), sh = load.read('chart_sheets.js');
    assert.match(src, /P\.cvdReset = cvdResetOk\(\[cv\.reset\]\) \? cv\.reset : 'none';/);
    assert.match(src, /k: 'reset', t: 'sel'[^\n]*optOk: cvdResetOk/);
    assert.match(sh, /f\.optOk \? f\.opts\.filter\(f\.optOk\)/);
});

// VWAP 초기화 기준: same rule, but VWAP has no 안 함, so 매월 stays on monthly candles and a stored period that is too short
// runs as the next one offered (the one the sheet shows for it).
function vw(sec) {
    var src = load.read('chart.js'), a = src.indexOf('var CVD_RESET_SEC'), b = src.indexOf('function newD()', a);
    var ctx = { curSec: function () { return sec; } };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.__ok = vwResetOk; this.__run = vwReset;', ctx);
    return { ok: function (k) { return ctx.__ok([k]); }, run: ctx.__run };
}

test('VWAP reset: only periods longer than one candle, the next one runs for a stored short one', function () {
    var ks = ['day', 'week', 'month'];
    assert.deepEqual(ks.map(vw(14400).ok), [true, true, true], '4h: all');
    assert.deepEqual(ks.map(vw(86400).ok), [false, true, true], '1d: no 매일');
    assert.deepEqual(ks.map(vw(604800).ok), [false, false, true], '1w: 매월 only');
    assert.deepEqual(ks.map(vw(2592000).ok), [false, false, true], '1M: 매월 stays');
    assert.deepEqual(ks.map(vw(14400).run), ['day', 'week', 'month']);
    assert.deepEqual(ks.map(vw(86400).run), ['week', 'week', 'month']);
    assert.deepEqual(ks.map(vw(604800).run), ['month', 'month', 'month']);
    var src = load.read('chart.js');
    assert.match(src, /P\.vwA = vwReset\(vw\.anchor\)/);
    assert.match(src, /k: 'anchor', t: 'sel'[^\n]*optOk: vwResetOk/);
});
