// The spot CVD's candle pages (chart.js spotFill): an answer for an interval left meanwhile does not free the request in
// flight for the new one, so a full repaint does not ask for the same page twice.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
test('a spot page answered after an interval switch does not let the new page be asked for twice', async function () {
    var asked = [], pending = [];
    var ctx = {
        Math: Math, Map: Map, Date: Date, Array: Array, Promise: Promise, JSON: JSON,
        S: function () { return { unit: 'usd', spot: true }; }, LS: { get: function (k, d) { return d; }, set: function () {} },
        symbol: 'BTCUSDT', interval: '1h', ind: { cvd: true }, active: true, candles: [], subLive: {}, P: {},
        scheduleLegend: function () {}, spotLive: function () {}, setTimeout: setTimeout, clearTimeout: clearTimeout,
        netFetch: function (url, o, read) {
            asked.push(url);
            return new Promise(function (res) { pending.push(function (rows) { res(read({ ok: true, status: 200, json: function () { return rows; } })); }); });
        }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('chart.js'), 'var spot = {', 'function spotLive(') + '\nthis.spot = spot; this.spotFill = spotFill;', ctx);
    var t0 = 1.7e9;
    function bars(iv) { var out = []; for (var i = 0; i < 100; i++) out.push({ time: t0 + i * iv }); return out; }
    ctx.candles = bars(3600);
    ctx.spotFill();                                                  // the 1h page is on its way
    assert.equal(asked.length, 1);
    // the interval changes to 15m (the spot CVD feature restarts: stop bumps seq), the new page is asked for
    ctx.spot.seq++; ctx.spot.busy = false;
    ctx.interval = '15m'; ctx.candles = bars(900);
    ctx.spotFill();
    assert.equal(asked.length, 2);
    pending[0]([]);                                                  // the 1h answer arrives late
    await new Promise(function (r) { setImmediate(r); });
    ctx.spotFill();                                                  // a full repaint while the 15m page is still on its way
    assert.equal(asked.length, 2, 'not asked for again: ' + asked.join(' '));
    var rows = []; for (var i = 0; i < 100; i++) rows.push([(t0 + i * 900) * 1000, 0, 0, 0, 0, 0, 0, '10', 0, 0, '6']);
    pending[1](rows);
    await new Promise(function (r) { setImmediate(r); });
    assert.equal(ctx.spot.busy, false);
    assert.equal(ctx.spot.map.size, 100);
});
