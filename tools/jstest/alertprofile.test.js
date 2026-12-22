// Applying an alert profile in alerts.js: a result past the app's 100 rules is refused with the limit's toast, instead
// of the rules past 100 being dropped without a word (the app keeps only the first 100, AlertRule.MAX_RULES).
'use strict';
var test = require('node:test'), assert = require('node:assert'), vm = require('vm');
var load = require('./load');

function profiles(rules) {
    var src = load.read('alerts.js'), a = src.indexOf('function makeRule('), b = src.indexOf('var VALID_KINDS');
    assert.ok(a > 0 && b > a, 'markers in alerts.js');
    var n = 0, ctx = {
        data: { rules: rules }, toasts: [], stored: 0, curAlertProfile: '',
        uid: function () { return 'id' + (n++); },
        store: function () { ctx.stored++; }, refreshMarkers: function () {},
        LS: { set: function () {} }, JSON: JSON, Object: Object, Array: Array
    };
    ctx.CF = { toast: function (t) { ctx.toasts.push(t); }, symbol: function () { return 'BTCUSDT'; } };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b), ctx);
    return ctx;
}
function others(k) {
    var out = [];
    for (var i = 0; i < k; i++) out.push({ id: 'o' + i, symbol: 'ETHUSDT', interval: '1h', kind: 'vol' });
    return out;
}
var prof = { n: '기본 (BTC)', rules: [{ interval: '5m', kind: 'vol' }, { interval: '1d', kind: 'brk' }, { interval: '4h', kind: 'ind' }] };

test('a profile that fits is applied', function () {
    var c = profiles(others(97));
    assert.strictEqual(c.applyAlertProfile(prof, ['BTCUSDT']), true);
    assert.strictEqual(c.data.rules.length, 100);
    assert.strictEqual(c.stored, 1);
    assert.deepStrictEqual(c.toasts, ['"기본 (BTC)" 알람 프로필을 적용했어요']);
});

test('a profile that would pass 100 rules changes nothing and says why', function () {
    var before = others(98), c = profiles(before.slice());
    assert.strictEqual(c.applyAlertProfile(prof, ['BTCUSDT']), false);
    assert.strictEqual(c.data.rules.length, 98);
    assert.deepStrictEqual(c.data.rules.map(function (r) { return r.id; }), before.map(function (r) { return r.id; }));
    assert.strictEqual(c.stored, 0);
    assert.strictEqual(c.curAlertProfile, '');
    assert.deepStrictEqual(c.toasts, ['알람은 100개까지 만들 수 있어요']);
});

test('the coin\'s own rules are replaced, so they do not count against the limit', function () {
    var rules = others(97).concat([{ id: 'b1', symbol: 'BTCUSDT', interval: '5m', kind: 'vol' }, { id: 'b2', symbol: 'BTCUSDT', interval: '1h', kind: 'vol' }]);
    var c = profiles(rules);
    assert.strictEqual(c.applyAlertProfile(prof, ['BTCUSDT'], true), true);
    assert.strictEqual(c.data.rules.length, 100);
    assert.deepStrictEqual(c.toasts, []);
});
