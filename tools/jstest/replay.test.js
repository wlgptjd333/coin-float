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
