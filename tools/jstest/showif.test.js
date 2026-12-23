// Settings that do nothing in some state are not offered there (showIf): the chart sheet on line-type charts and long
// intervals, 주요 레벨 and 소진 마커 names with nothing to name, the 시세 줄 look with the strip off. Hiding a row never
// changes the value kept for it, a section left with no rows loses its header, and an open sheet follows the interval.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
// chart.js's settings store (S) and its 'chart' schema, with the chart type, interval and saved values given
function chartSettings(saved) {
    var src = load.read('chart.js');
    var ctx = { CFGS: { chart: saved || {} }, AXK: 'axisFont', PALETTE: ['#2962FF'], chartType: 'candle', sec: 900, Math: Math };
    vm.createContext(ctx);
    vm.runInContext(cut(src, 'var SCHEMA = {}', 'function saveCfg()') +
        cut(src, "defineSettings('chart'", "defineSettings('vol'") +
        /function isValueType\(\) \{[^\n]*\}/.exec(src)[0] +
        '\nfunction curSec() { return sec; }\nthis.__S = S; this.__SCHEMA = SCHEMA;', ctx);
    return {
        shown: function (type, sec) {
            ctx.chartType = type; ctx.sec = sec;
            var c = ctx.__S('chart');
            return ctx.__SCHEMA.chart.fields.filter(function (f) { return f.k && (!f.showIf || f.showIf(c)); }).map(function (f) { return f.k; });
        },
        S: function () { return ctx.__S('chart'); }
    };
}
function schemaOf(file, key, end, venue) {
    var defs = {}, ctx = { CF: { defineSettings: function (k, d) { defs[k] = d; }, venue: function () { return venue || 'bn'; } } };
    ctx.defineSettings = ctx.CF.defineSettings; ctx.watchListBox = function () {};
    vm.createContext(ctx);
    vm.runInContext(cut(load.read(file), key, end), ctx);
    return defs[Object.keys(defs)[0]];
}
function shown(def, cfg) {
    var c = {};
    def.fields.forEach(function (f) { if (f.k) c[f.k] = f.def; });
    Object.keys(cfg).forEach(function (k) { c[k] = cfg[k]; });
    return def.fields.filter(function (f) { return f.k && (!f.showIf || f.showIf(c)); }).map(function (f) { return f.k; });
}

test('차트 설정: hollow candles only on candle charts, the screen high / low only where bars have highs and lows', function () {
    var ch = chartSettings();
    var types = ['candle', 'ha', 'bar', 'line', 'area', 'baseline'];
    assert.deepEqual(types.map(function (t) { return ch.shown(t, 900).indexOf('hollow') >= 0; }), [true, true, false, false, false, false]);
    assert.deepEqual(types.map(function (t) { return ch.shown(t, 900).indexOf('hilo') >= 0; }), [true, true, true, false, false, false]);
    // the same rules as the drawing
    var src = load.read('chart.js');
    assert.match(src, /candleSeries\.applyOptions\(\{ visible: chartType === 'candle' \|\| chartType === 'ha' \}\)/);
    assert.match(src, /if \(!S\('chart'\)\.hilo \|\| !candles\.length \|\| isValueType\(\)\) return;/);
});

test('차트 설정: the date separators are not offered on 1w and longer, where they are not drawn', function () {
    var ch = chartSettings();
    assert.ok(ch.shown('candle', 86400).indexOf('sep') >= 0, '1d');
    assert.ok(ch.shown('candle', 259200).indexOf('sep') >= 0, '3d');
    assert.ok(ch.shown('candle', 604800).indexOf('sep') < 0, '1w');
    assert.ok(ch.shown('candle', 2592000).indexOf('sep') < 0, '1M');
    assert.match(load.read('chart.js'), /if \(!S\('chart'\)\.sep \|\| curSec\(\) >= 604800 \|\| !candles\.length\) return;/);
});

test('a hidden row keeps its value: back on a candle chart (or a shorter interval) it is as it was', function () {
    var ch = chartSettings({ hollow: true, hilo: false, sep: true });
    assert.ok(ch.shown('line', 604800).indexOf('hollow') < 0);
    var c = ch.S();
    assert.equal(c.hollow, true); assert.equal(c.hilo, false); assert.equal(c.sep, true);
    // the sheet leaves a hidden field before it writes anything
    assert.match(load.read('chart_sheets.js'), /var cur = S\(key\);\n {4}if \(f\.showIf && !f\.showIf\(cur\)\) return null;/);
});

test('주요 레벨: the name switch and its place are offered only while a level line is on', function () {
    var def = schemaOf('signals.js', "CF.defineSettings('levels'", 'var lv = {');
    var none = shown(def, { day: false, week: false, dopen: false, wopen: false });
    assert.ok(none.indexOf('labels') < 0 && none.indexOf('lpos') < 0, 'no line, no name');
    ['day', 'week', 'dopen', 'wopen'].forEach(function (k) {
        var cfg = { day: false, week: false, dopen: false, wopen: false }; cfg[k] = true;
        var s = shown(def, cfg);
        assert.ok(s.indexOf('labels') >= 0 && s.indexOf('lpos') >= 0, k + ' alone has names');
    });
    assert.ok(shown(def, { labels: false }).indexOf('lpos') < 0, 'names off: no place for them');
});

test('소진 마커: the name switch is offered only while a marker that carries a name is on', function () {
    var bn = schemaOf('signals.js', "CF.defineSettings('exh'", 'var exh = {', 'bn');
    assert.ok(shown(bn, { sc: false, low: false, high: false }).indexOf('tags') < 0, 'every marker off');
    assert.ok(shown(bn, { sc: true, low: false, high: false }).indexOf('tags') >= 0, 'SC alone');
    assert.ok(shown(bn, { sc: false, low: false, high: true }).indexOf('tags') >= 0, 'EXH alone');
    var hl = schemaOf('signals.js', "CF.defineSettings('exh'", 'var exh = {', 'hl');
    assert.ok(shown(hl, { sc: true, low: false, high: false }).indexOf('tags') < 0, '투매 does not run off Binance');
});

test('시세 줄: the look of the strip is offered only while it shows', function () {
    var def = schemaOf('chart_strips.js', "defineSettings('watch'", 'var wt = {');
    var off = shown(def, { mode: 'off' });
    assert.ok(off.indexOf('layout') < 0 && off.indexOf('show') < 0);
    ['fav', 'vol', 'up', 'down'].forEach(function (m) {
        var s = shown(def, { mode: m });
        assert.ok(s.indexOf('layout') >= 0 && s.indexOf('show') >= 0, m);
    });
});

test('a section header whose rows are all hidden is left out; one with a row stays', function () {
    var ctx = { $: function () { return null; } };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('chart_sheets.js'), 'function headedRows(', 'function refreshSettings(') + '\nthis.__h = headedRows;', ctx);
    function row(c, n) { return { className: c, n: n }; }
    var out = ctx.__h([row('sec', 'A'), row('fld', 'a'), row('sec', 'B'), row('sec', 'C'), row('fld', 'c'), row('sec', 'D')]);
    assert.deepEqual(out.map(function (r) { return r.n; }), ['A', 'a', 'C', 'c']);
    assert.deepEqual(ctx.__h([]), []);
});

test('an open settings sheet is drawn again when the interval or the coin changes; another sheet is left alone', function () {
    var calls = [], cls = {};
    var ctx = {
        $: function () { return { classList: { contains: function (c) { return !!cls[c]; } } }; },
        openSettings: function (k, back) { calls.push([k, back]); },
        settingsKey: null, settingsBack: null
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('chart_sheets.js'), 'function refreshSettings(', 'function openSettings(') + '\nthis.__r = refreshSettings;', ctx);
    ctx.__r(); assert.equal(calls.length, 0, 'nothing open');
    var back = function () {};
    ctx.settingsKey = 'chart'; ctx.settingsBack = back; cls.show = true; cls.cfg = true;
    ctx.__r(); assert.deepEqual(calls, [['chart', back]], 'reopened in place, with its ‹');
    cls.cfg = false; ctx.__r(); assert.equal(calls.length, 1, 'a drawing\'s sheet is not a settings sheet');
    var src = load.read('chart.js');
    assert.match(src, /markInterval\(\); dropHiddenSel\(\); reload\(false\); settingsFollow\(\);/);
    assert.match(src, /DR\.load\(\); reload\(true\); settingsFollow\(\);/);
    assert.match(src, /\{ reload\(false\); settingsFollow\(\); return; \}/);
});
