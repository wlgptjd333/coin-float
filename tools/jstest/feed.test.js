// The live data path's per-message work: timers per trade, repaints per update, and the order book's diff chain.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function between(file, start, end) {
    var src = load.read(file), a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found in ' + file + ': ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
// a fake clock: setTimeout / clearTimeout counted, run in time order by advance(ms)
function clock() {
    var now = 1e6, seq = 0, timers = [], made = 0, cleared = 0;
    return {
        Date: { now: function () { return now; } },
        setTimeout: function (fn, ms) { made++; var t = { id: ++seq, at: now + (ms || 0), fn: fn }; timers.push(t); return t.id; },
        clearTimeout: function (id) { var i = timers.findIndex(function (t) { return t.id === id; }); if (i >= 0) { cleared++; timers.splice(i, 1); } },
        advance: function (ms) {
            var end = now + ms;
            for (;;) {
                timers.sort(function (a, b) { return a.at - b.at; });
                var t = timers[0]; if (!t || t.at > end) break;
                timers.shift(); now = Math.max(now, t.at); t.fn();
            }
            now = end;
        },
        get made() { return made; }, get cleared() { return cleared; }, get pending() { return timers.length; }
    };
}
function orderTimerIn(ctx) {
    vm.runInContext(between('chart.js', 'function orderTimer(', 'function Stream(') + '\nthis.orderTimer = orderTimer;', ctx);
    return ctx.orderTimer;
}

test('data repaint: dropped when another repaint drew both layers meanwhile, kept when only one was drawn', function () {
    var c = clock(), redraws = 0;
    var ctx = vm.createContext({ Date: c.Date, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, Math: Math, active: true, layers: { bottom: [], top: [] } });
    vm.runInContext(between('chart.js', 'var DATA_REDRAW_MS', 'function addLayer(') + '\nthis.req = requestDataRedraw; this.painted = layerPainted;', ctx);
    ctx.redrawLayers = function () { redraws++; };
    ctx.req(); ctx.painted('bottom'); ctx.painted('top');               // a live candle repainted the chart
    c.advance(1000);
    assert.equal(redraws, 0, 'no second repaint of the same picture');
    ctx.req(); ctx.painted('bottom'); ctx.painted('top'); ctx.req();    // a repaint, then new data after it
    c.advance(1000);
    assert.equal(redraws, 1, 'data that came after a repaint is still drawn');
    ctx.req(); ctx.painted('top');                                      // a light repaint of one layer only
    c.advance(1000);
    assert.equal(redraws, 2, 'kept when the other layer was not drawn');
});
