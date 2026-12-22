// The screen-off batch choices in alerts.js (batchOffer): the app batches a rule only when its candles are shorter than
// the period (AlertBatch.batched), so a period up to the shortest switched-on rule's candle would change nothing.
'use strict';
var test = require('node:test'), assert = require('node:assert'), vm = require('vm');
var load = require('./load');

function offer(rules) {
    var src = load.read('alerts.js'), a = src.indexOf('var BATCH_PRESETS'), b = src.indexOf('function batchBox(');
    assert.ok(a > 0 && b > a, 'markers in alerts.js');
    var ctx = {};
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b), ctx);
    return JSON.parse(JSON.stringify(ctx.batchOffer(rules)));
}
// '1m' a switched-on rule on 1m candles, '-1m' a switched-off one
function rules() { return Array.prototype.map.call(arguments, function (iv) { return { interval: iv.replace(/^-/, ''), on: iv.charAt(0) !== '-' }; }); }

test('every preset batches something with a 1m or 5m rule on', function () {
    assert.deepStrictEqual(offer(rules('1m', '4h')), { shortest: 1, presets: [10, 15, 30, 60], min: 10 });
    assert.deepStrictEqual(offer(rules('5m', '1d')), { shortest: 5, presets: [10, 15, 30, 60], min: 10 });
});

test('only periods longer than the shortest rule\'s candle are offered', function () {
    assert.deepStrictEqual(offer(rules('15m', '4h')), { shortest: 15, presets: [30, 60], min: 16 });
    assert.deepStrictEqual(offer(rules('30m')), { shortest: 30, presets: [60], min: 31 });
    assert.deepStrictEqual(offer(rules('1h', '1d')), { shortest: 60, presets: [], min: 61 });
    assert.deepStrictEqual(offer(rules('2h')), { shortest: 120, presets: [], min: 121 });
});

test('switched-off rules do not count; nothing to offer from 4h up', function () {
    assert.deepStrictEqual(offer(rules('-1m', '15m')), { shortest: 15, presets: [30, 60], min: 16 });
    assert.strictEqual(offer(rules('4h', '1d', '-5m')), null);
    assert.strictEqual(offer(rules('-5m')), null);
    assert.strictEqual(offer([]), null);
});
