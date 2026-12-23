// Bar replay (chart_replay.js) as seen from chart.js: what leaving a replay for another coin or interval does.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var vm = require('vm');
var load = require('./load');

function hooks(state) {
    var src = load.read('chart.js'), a = src.indexOf('function rpAny()'), b = src.indexOf('// ---- day / week', a);
    if (a < 0 || b < 0) throw new Error('replay hooks not found in chart.js');
    var ends = [];
    var ctx = {
        loadedKey: 'BTCUSDT|15m', ends: ends,
        CF: { _rp: {
            any: function () { return !!state.rp; }, active: function () { return !!(state.rp && !state.rp.picking); }, picking: function () { return !!(state.rp && state.rp.picking); },
            end: function (silent, skipReload) { ends.push([silent, skipReload]); state.rp = null; }
        } }
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b), ctx);
    return ctx;
}

test('switching interval or coin mid-replay ends it without reloading the one we leave', function () {
    var h = hooks({ rp: { picking: false } });
    h.leaveReplay();
    assert.deepEqual(h.ends, [[true, true]], 'skipReload reaches the replay module (it was dropped, so the old chart was fetched again)');
});

test('the replay\'s cut-off candles are not kept as the coin\'s cached copy on the way out', function () {
    var h = hooks({ rp: { picking: false } });
    h.leaveReplay();
    assert.equal(h.loadedKey, '', 'bcSave() in reload() finds no key to save under');
});

test('picking a start candle (full history on screen) or no replay at all keeps the copy', function () {
    var h = hooks({ rp: { picking: true } });
    h.leaveReplay();
    assert.equal(h.loadedKey, 'BTCUSDT|15m');
    assert.deepEqual(h.ends, [[true, true]]);
    var none = hooks({ rp: null });
    none.leaveReplay();
    assert.deepEqual(none.ends, []);
    assert.equal(none.loadedKey, 'BTCUSDT|15m');
});

test('a replay shows no countdown to its last candle\'s close (it read 00:00 the whole replay); leaving it shows the live one again', function () {
    var src = load.read('chart.js'), a = src.indexOf('var closeReported'), b = src.indexOf('var cdTimer', a);
    var sent = [], cd = { textContent: '' }, rp = { on: true };
    var ctx = { candles: [{ time: 1000 }], interval: '1m', immersive: true, nextOpen: function (t) { return t + 60; }, Date: Date, Math: Math,
        bridge: function (k, v) { sent.push(v); }, $: function () { return cd; }, fmtLeft: function (s) { return String(s); },
        rpActive: function () { return rp.on; } };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b), ctx);
    ctx.reportClose(); ctx.updateCountdown();
    assert.deepEqual(sent, [], 'nothing new to report: the header keeps none');
    assert.equal(cd.textContent, '');
    rp.on = false;
    ctx.reportClose(); ctx.updateCountdown();
    assert.deepEqual(sent, ['1m|1060000']);
    assert.notEqual(cd.textContent, '');
});

test('the price at the top follows the candles a replay puts on screen, and the full history after it', function () {
    assert.match(load.read('chart.js'), /rebuildAfterReplay: function \(\) \{[^\n]*setAllData\(\); if \(candles\.length\) showPrice\(candles\[candles\.length - 1\]\.close, 0\); \}/);
});
