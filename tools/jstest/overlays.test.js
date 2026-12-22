// On-chart overlays (flow.js, orderflow.js, signals.js, chart.js): settings that do something only when shown, labels that
// keep clear of the bars on their own side, and colours taken from the theme.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
// one settings schema of flow.js, run on its own
function flowSchema(key, nextKey) {
    var defs = {}, ctx = { CF: { defineSettings: function (k, d) { defs[k] = d; } } };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('flow.js'), "CF.defineSettings('" + key + "'", "CF.defineSettings('" + nextKey + "'"), ctx);
    return defs[key];
}
function shown(def, cfg) {
    var c = {};
    def.fields.forEach(function (f) { if (f.k) c[f.k] = f.def; });
    Object.keys(cfg).forEach(function (k) { c[k] = cfg[k]; });
    return def.fields.filter(function (f) { return f.k && (!f.showIf || f.showIf(c)); }).map(function (f) { return f.k; });
}

test('호가 벽: with no walls to show, the wall settings are not offered (they changed nothing)', function () {
    var def = flowSchema('depth', 'heat');
    var off = shown(def, { walls: 0 });
    ['labels', 'lpos', 'lstyle', 'font', 'lines', 'group', 'minWall'].forEach(function (k) { assert.ok(off.indexOf(k) < 0, k + ' hidden at 0 walls'); });
    assert.ok(off.indexOf('side') >= 0, 'the side still places the depth bars');
    assert.ok(shown(def, { walls: 0, bars: false }).indexOf('side') < 0, 'nothing left for the side to place');
    var on = shown(def, { walls: 6 });
    ['labels', 'lpos', 'lstyle', 'font', 'lines', 'group', 'minWall', 'side'].forEach(function (k) { assert.ok(on.indexOf(k) >= 0, k + ' shown with walls'); });
    assert.ok(shown(def, { walls: 6, labels: false }).indexOf('font') < 0, 'the label size still follows the label switch');
});
