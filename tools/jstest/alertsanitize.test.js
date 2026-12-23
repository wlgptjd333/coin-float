// Rules read back in alerts.js (sanitizeRule) hold the same numbers the app's AlertRule.fromJson gives them: its
// defaults for what is missing or not a number, its clamps, and whole numbers where it reads an Int. Otherwise the
// browser checks a rule the app does not (a null mult made the browser's volume rule fire at every candle).
'use strict';
var test = require('node:test'), assert = require('node:assert'), vm = require('vm');
var load = require('./load');

function sanitizer() {
    var src = load.read('alerts.js'), a = src.indexOf('var VALID_KINDS'), b = src.indexOf('// the stored rules and history');
    assert.ok(a > 0 && b > a, 'markers in alerts.js');
    var ctx = {
        IVS: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '1w'],
        uid: function () { return 'anew'; }
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b), ctx);
    return function (o) { var r = ctx.sanitizeRule(JSON.parse(JSON.stringify(o))); return r && JSON.parse(JSON.stringify(r)); };
}
var base = { id: 'r1', symbol: 'BTCUSDT', interval: '15m', kind: 'vol' };
function w(o) { return Object.assign({}, base, o); }

test('missing or broken numbers take the app\'s defaults', function () {
    var s = sanitizer(), r = s(base);
    assert.deepStrictEqual([r.mult, r.len, r.right, r.volMult, r.lvl, r.len2, r.bbm, r.vlen, r.minBody, r.range, r.wick, r.t1, r.p1, r.t2, r.p2],
        [3, 20, 3, 0, 70, 50, 2, 20, 0, 0.4, 0.4, 0, 0, 0, 0]);
    assert.strictEqual(s(w({ mult: null })).mult, 3);              // fired at every candle in the browser before
    assert.strictEqual(s(w({ mult: 'abc' })).mult, 3);
    assert.strictEqual(s(w({ mult: '' })).mult, 3);
    assert.strictEqual(s(w({ mult: true })).mult, 3);
    assert.strictEqual(s(w({ vlen: {} })).vlen, 20);
});

test('numeric strings become numbers', function () {
    var s = sanitizer(), r = s(w({ kind: 'ind', cond: 'pma', len: '200', len2: '50', mult: '4.5', lvl: '30' }));
    assert.strictEqual(r.len, 200);
    assert.strictEqual(r.len2, 50);
    assert.strictEqual(r.mult, 4.5);
    assert.strictEqual(r.lvl, 30);
});

test('numbers are clamped like the app clamps them, Ints cut toward zero', function () {
    var s = sanitizer();
    var lo = s(w({ mult: 0.5, len: 1, right: 0, volMult: -1, lvl: -5, len2: 1, bbm: 0.1, vlen: 1, minBody: -1, range: 0, wick: 0 }));
    assert.deepStrictEqual([lo.mult, lo.len, lo.right, lo.volMult, lo.lvl, lo.len2, lo.bbm, lo.vlen, lo.minBody, lo.range, lo.wick],
        [1.2, 2, 1, 0, 0, 2, 0.5, 5, 0, 0.1, 0.1]);
    var hi = s(w({ mult: 99, len: 999, right: 11, volMult: 21, lvl: 101, len2: 401, bbm: 6, vlen: 201, minBody: 11, range: 21, wick: 1 }));
    assert.deepStrictEqual([hi.mult, hi.len, hi.right, hi.volMult, hi.lvl, hi.len2, hi.bbm, hi.vlen, hi.minBody, hi.range, hi.wick],
        [50, 400, 10, 20, 100, 400, 5, 200, 10, 20, 0.9]);
    var cut = s(w({ len: 20.9, right: '3.7', vlen: 19.99, mult: 2.75, t1: 1700000000000.6 }));
    assert.deepStrictEqual([cut.len, cut.right, cut.vlen, cut.mult, cut.t1], [20, 3, 19, 2.75, 1700000000000]);
});

test('a missing second point is the first, as in the app', function () {
    var s = sanitizer(), r = s(w({ kind: 'line', p1: '101.5', t1: '0' }));
    assert.strictEqual(r.p1, 101.5);
    assert.strictEqual(r.p2, 101.5);
    assert.strictEqual(r.t1, 0);
    assert.strictEqual(r.t2, 0);
});

test('rules the app drops are dropped here too', function () {
    var s = sanitizer();
    assert.strictEqual(s(w({ interval: '10m' })), null);                // was turned into a 15m rule the app never checks
    assert.strictEqual(s(w({ interval: undefined })), null);
    assert.strictEqual(s(w({ kind: 'rsi' })), null);
    assert.strictEqual(s(w({ symbol: '' })), null);
    assert.strictEqual(s(w({ symbol: 'B' })), null);
    assert.strictEqual(s(w({ symbol: 'BTC/USDT' })), null);
    assert.strictEqual(s(w({ symbol: '-BTC' })), null);
    assert.strictEqual(s(w({ symbol: 'VAR-BTC' })), null);
    assert.strictEqual(s(w({ kind: 'line', p1: 0, p2: 0 })), null);
    assert.strictEqual(s(w({ kind: 'line', p1: 100, p2: -1 })), null);
    assert.strictEqual(s(w({ kind: 'line', p1: 'abc' })), null);
    assert.strictEqual(s(w({ kind: 'line' })), null);
    assert.strictEqual(s(null), null);
});

test('rules the app keeps are kept, with its symbol and id', function () {
    var s = sanitizer();
    assert.strictEqual(s(w({ symbol: 'btcusdt' })).symbol, 'BTCUSDT');   // the app reads it upper-cased
    assert.strictEqual(s(w({ symbol: 'HL-KPEPE', interval: '6h' })).symbol, 'HL-KPEPE');
    assert.strictEqual(s(w({ kind: 'line', p1: 100, t2: 5, p2: 101 })).p2, 101);
    assert.strictEqual(s(w({ id: 'a_b c-1' })).id, 'abc-1');               // the app keeps letters, digits and '-'
    assert.strictEqual(s(w({ id: '' })).id, 'anew');
    assert.strictEqual(s(w({ id: undefined })).id, 'anew');
    ['vol', 'sc', 'exh', 'div', 'ind', 'brk'].forEach(function (k) { assert.ok(s(w({ kind: k })), k); });
});

test('a line alert\'s drawn part (from / to) as the app reads it', function () {
    var s = sanitizer(), line = { kind: 'line', p1: 1, p2: 2, t1: 5, t2: 9 };
    var r = s(w(Object.assign({ from: 5, to: -3 }, line)));
    assert.deepStrictEqual([r.from, r.to], [5, 0]);
    r = s(w(Object.assign({ from: '7.9', to: 'abc' }, line)));
    assert.deepStrictEqual([r.from, r.to], [7, 0]);
    r = s(w(line));
    assert.deepStrictEqual([r.from, r.to], [0, 0]);                              // older rules: no ends, as before
    r = s(w({ from: 5, to: 9 }));
    assert.deepStrictEqual([r.from, r.to], [0, 0]);                              // only a line has them
});

test('a price-move rule keeps a move of at least 0.1 %, like AlertRule.fromJson', function () {
    var s = sanitizer();
    assert.strictEqual(s(w({ kind: 'move' })).minBody, 1);           // missing: 1 %
    assert.strictEqual(s(w({ kind: 'move', minBody: 0 })).minBody, 0.1);   // 0 would fire at every candle
    assert.strictEqual(s(w({ kind: 'move', minBody: '2.5' })).minBody, 2.5);
    assert.strictEqual(s(w({ kind: 'move', minBody: 40 })).minBody, 10);
    assert.strictEqual(s(w({ minBody: 0 })).minBody, 0);              // the volume rule still takes no body limit
});
