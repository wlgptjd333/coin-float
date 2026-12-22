// Bar replay (chart_replay.js) on its own: what ending a replay leaves on the chart.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function fakeEl() {
    var e = { className: '', innerHTML: '', textContent: '', style: {}, onclick: null,
        querySelector: function () { return fakeEl(); }, querySelectorAll: function () { return []; },
        appendChild: function () {}, remove: function () {}, click: function () {} };
    return e;
}
function replayCtx() {
    var cs = [], log = [];
    for (var i = 0; i < 200; i++) cs.push({ time: 1000 + i * 60, open: 1, high: 2, low: 0.5, close: 1 + i / 100, volume: 1 });
    var els = {}, noop = function () {};
    var state = { candles: cs, shown: null, $: function (id) { return els[id] || (els[id] = fakeEl()); } };
    var _ = {
        $: function (id) { return state.$(id); },
        DR: { redraw: noop }, SEC: { '1m': 60 }, venueOf: function () { return 'bn'; },
        provisional: function () { return false; }, setTool: noop, showHint: noop, unsubKline: noop, stopFeatures: noop, bumpLoadSeq: noop,
        setCandles: function (a) { state.candles = a; log.push(['set', a.length]); },
        rebuildAfterReplay: function () { state.shown = state.candles.length; log.push(['rebuild', state.candles.length]); },
        reload: function (sym) { log.push(['reload', sym]); },
        pushLast: function () { state.shown = state.candles.length; }, showPrice: noop, crosshairTimeFmt: function () { return ''; }
    };
    var CF = {
        _: _, LW: { createSeriesMarkers: function () { return { setMarkers: function (ms) { state.marks = ms; }, detach: noop }; } },
        chart: { subscribeClick: noop, timeScale: function () { return { scrollToRealTime: noop }; } },
        C: { up: '#0f0', down: '#f00' }, fmtPrice: String, fmtVol: String, pad2: String,
        mainSeries: function () { return {}; }, indexOfTime: function () { return 0; }, toast: noop, bridge: noop,
        openSheet: noop, closeSheet: noop, noteRow: fakeEl, scheduleLegend: noop, backState: noop,
        candles: function () { return state.candles; }, crossTime: function () { return null; }, active: function () { return true; },
        symbol: function () { return 'BTCUSDT'; }, interval: function () { return '1m'; }
    };
    state.CF = CF;
    state.sheet = null;
    CF.openSheet = function (title, rows) { state.sheet = rows; };
    var ctx = { window: { CF: CF }, document: { hidden: false, createElement: fakeEl, body: fakeEl() }, Math: Math, Date: Date,
                setInterval: function () { return 1; }, clearInterval: noop };
    vm.createContext(ctx);
    vm.runInContext(load.read('chart_replay.js'), ctx);
    return { rp: ctx.window.__rp, state: state, log: log, full: cs };
}

test('ending a replay puts the full history back on screen before asking the exchange again', function () {
    var m = replayCtx();
    m.rp.start(99);
    m.rp.step(); m.rp.step();
    assert.equal(m.state.shown, 102, 'replaying: 102 candles drawn');
    m.log.length = 0;
    m.rp.end();
    assert.equal(m.state.candles.length, 200);
    assert.equal(m.state.shown, 200, 'the series and indicators follow the full list (they stayed on the cut one, also when the request failed)');
    assert.deepEqual(m.log.map(function (x) { return x[0]; }), ['set', 'rebuild', 'reload']);
});

test('the replay bar colours the running result by class, so a theme switch recolours it while paused', function () {
    var m = replayCtx();
    m.rp.start(99);
    m.rp.trade('long'); m.rp.step();
    var info = m.state.$('rp_info').innerHTML;
    assert.ok(/<b class="up">롱 \+/.test(info), info);
    assert.ok(!/style="color/.test(info), 'no palette colour written into the bar');
    m.rp.trade('close'); m.rp.step();
    assert.ok(/누적 <b class="up">\+/.test(m.state.$('rp_info').innerHTML));
});

test('replay trade marks and the result sheet follow a theme switch', function () {
    var m = replayCtx();
    m.rp.start(99);
    m.rp.trade('long'); m.rp.step(); m.rp.trade('close');
    assert.equal(m.state.marks.map(function (x) { return x.color; }).join(), ['#0f0', '#0f0'].join());
    m.state.CF.C.up = '#00a'; m.state.CF.C.down = '#a00';            // the palette changes mid-replay
    m.state.CF._rp.marks();                                         // what applyChartCfg calls after computeColors
    assert.equal(m.state.marks.map(function (x) { return x.color; }).join(), ['#00a', '#00a'].join(), 'the marks take the new colours');
    assert.ok(m.state.marks.every(function (x) { return !('up' in x); }), 'only marker fields go to the chart');
    m.rp.end();
    var html = m.state.sheet.map(function (r) { return r.innerHTML; }).join('');
    assert.ok(/누적 <b class="up">\+/.test(html), html);
    assert.ok(!/style="color/.test(html), 'no palette colour written into the result sheet');
});
