// What a fired alert shows (alerts.js eventTitle / eventText): the same strings as the app's notification
// (AlertNotifyTextTest.kt holds AlertNotifier.contentTitle / contentText to this list).
'use strict';
var test = require('node:test'), assert = require('node:assert'), vm = require('vm');
var load = require('./load');

function notify() {
    var src = load.read('alerts.js'), ctx = {};
    var pick = function (start, end) { var a = src.indexOf(start), b = src.indexOf(end, a + 1); assert.ok(a > 0 && b > a, 'marker ' + start); return src.slice(a, b); };
    vm.createContext(ctx);
    vm.runInContext(pick('var IV_LABEL', '\n') + '\n' + pick('function base(', '\n') + '\n' + pick('function eventTitle(', 'function alertProfilesBox(') +
        '\nthis.title = eventTitle; this.text = eventText;', ctx);
    return ctx;
}

test('title: coin, interval as the form names it, what happened; text: the one line', function () {
    var n = notify();
    var e = { symbol: 'BTCUSDT', interval: '5m', title: '거래량 4.5배', brief: '+0.52% · 96,821.2' };
    assert.strictEqual(n.title(e), 'BTC 5분 · 거래량 4.5배');
    assert.strictEqual(n.text(e), '+0.52% · 96,821.2');
    var live = Object.assign({}, e, { interval: '1d', live: true, title: 'EMA50 돌파', brief: '62,857.8 위에서 거래 중' });
    assert.strictEqual(n.title(live), 'BTC 일봉 · EMA50 돌파');
    assert.strictEqual(n.text(live), '마감 전 · 62,857.8 위에서 거래 중');
    assert.strictEqual(n.title({ symbol: 'HL-ETH', interval: '4h', title: '저점 소진' }), 'ETH 4시간 · 저점 소진');
    assert.strictEqual(n.title({ symbol: 'BTCUSDT', interval: '1w', title: '골든 크로스' }), 'BTC 주봉 · 골든 크로스');
});

test('events from before 1.92.0 have only the long detail', function () {
    var n = notify();
    var old = { symbol: 'BTCUSDT', interval: '15m', title: 't', detail: '거래량 평균의 3배로 신저가 · RSI 30 · 🚫 추격 숏 금지\n되돌림 구간' };
    assert.strictEqual(n.text(old), '거래량 평균의 3배로 신저가 · RSI 30');
});

// AlertNotifyTextTest.lineNameDropsThePriceOfOlderHorizontalLabels holds AlertEngine.lineName to the same list
test('line name: only the price of an older automatic label is dropped', function () {
    var src = load.read('alerts.js'), a = src.indexOf('function lineName('), b = src.indexOf('\n}\n', a), ctx = {};
    assert.ok(a > 0 && b > a);
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b + 2) + '\nthis.lineName = lineName;', ctx);
    assert.strictEqual(ctx.lineName('수평선 60,600', true), '수평선');
    assert.strictEqual(ctx.lineName('수평 레이 0.0000082', true), '수평 레이');
    assert.strictEqual(ctx.lineName('1차 목표 2', true), '1차 목표 2');      // a name the user gave keeps its number
    assert.strictEqual(ctx.lineName('98.5', true), '98.5');
    assert.strictEqual(ctx.lineName('', true), '가격');
    assert.strictEqual(ctx.lineName('', false), '추세선');
    assert.strictEqual(ctx.lineName('연장선', false), '연장선');
});
