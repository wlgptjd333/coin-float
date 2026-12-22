// pro.js keeps a coin's market briefing for 30 s to show it again at once; older copies are dropped, not kept per coin
// for the whole session.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function briefCode(now) {
    var src = load.read('pro.js');
    var a = src.indexOf('var briefCache = {}'), b = src.indexOf('function briefOpen', a);
    if (a < 0 || b < 0) throw new Error('marker not found in pro.js');
    var ctx = { Date: { now: function () { return now.t; } }, Object: Object };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.keep = briefKeep; this.cache = function () { return briefCache; };', ctx);
    return ctx;
}

test('opening the briefing on 30 coins keeps only the ones still shown again', function () {
    var now = { t: 1e9 }, g = briefCode(now);
    for (var i = 0; i < 30; i++) { g.keep('C' + i + 'USDT', {}); now.t += 5000; }
    var keys = Object.keys(g.cache());
    assert.ok(keys.length <= 7, keys.join());
    assert.ok(keys.indexOf('C29USDT') >= 0 && keys.indexOf('C0USDT') < 0);
    now.t += 60000; g.keep('BTCUSDT', {});
    assert.deepEqual(Object.keys(g.cache()), ['BTCUSDT']);
});
