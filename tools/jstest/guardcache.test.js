// pro.js keeps the last 4h candles of a coin for the briefing's guard line, reused until that 4h candle closes. One
// copy per coin opened used to stay for the whole session (about 0.2 MB each).
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function guardCode() {
    var src = load.read('pro.js');
    var a = src.indexOf('var guardCache = {}'), b = src.indexOf('function applyGuardTicker', a);
    if (a < 0 || b < 0) throw new Error('marker not found in pro.js');
    var ctx = { Date: Date, Object: Object };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.keep = guardKeep; this.cache = guardCache;', ctx);
    return ctx;
}
function k4(closeMs) { return [[0, '1', '1', '1', '1', '1', closeMs]]; }

test('switching through 30 coins keeps a handful of 4h copies, not 30', function () {
    var g = guardCode(), later = Date.now() + 3600000;
    for (var i = 0; i < 30; i++) g.keep('C' + i + 'USDT', { k4: k4(later), g: {}, at: Date.now() + i });
    var keys = Object.keys(g.cache);
    assert.equal(keys.length, 4);
    assert.ok(keys.indexOf('C29USDT') >= 0, 'the newest stays');
});

test('copies whose 4h candle has closed are dropped; the open ones stay', function () {
    var g = guardCode(), now = Date.now();
    g.keep('OLDUSDT', { k4: k4(now - 1000), g: {}, at: now - 5000 });
    g.keep('BTCUSDT', { k4: k4(now + 60000), g: {}, at: now - 4000 });
    g.keep('ETHUSDT', { k4: k4(now + 60000), g: {}, at: now });
    assert.deepEqual(Object.keys(g.cache).sort(), ['BTCUSDT', 'ETHUSDT']);
});
