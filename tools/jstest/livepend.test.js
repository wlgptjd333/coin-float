// The browser's real-time alerts (alerts.js webLiveClosed): candles that close before the first history arrives are kept
// aside, the last 500 at most, so a history that keeps failing does not grow the list without end.
'use strict';
var test = require('node:test'), assert = require('node:assert'), vm = require('vm');
var load = require('./load');

function closed() {
    var src = load.read('alerts.js'), a = src.indexOf('function webLiveClosed('), b = src.indexOf('function webLiveCandle(');
    assert.ok(a > 0 && b > a, 'markers in alerts.js');
    var ctx = { IV_MS: { '1m': 6e4 }, webFollows: function () { return true; } };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b), ctx);
    return ctx.webLiveClosed;
}

test('closed candles before the first history: the last 500 are kept', function () {
    var f = { iv: '1m', bars: null }, add = closed();
    for (var i = 0; i < 1200; i++) add(f, { t: i * 6e4 });
    assert.strictEqual(f.pend.length, 500);
    assert.strictEqual(f.pend[0].t, 700 * 6e4);
    assert.strictEqual(f.pend[499].t, 1199 * 6e4);
});
