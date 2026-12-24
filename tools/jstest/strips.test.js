// The market strip under the full-screen bar (chart_strips.js).
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function fakeEl() {
    var cls = {};
    return { style: {}, textContent: '', innerHTML: '', title: '',
        classList: { toggle: function (c, on) { if (on === undefined) on = !cls[c]; if (on) cls[c] = 1; else delete cls[c]; return !!on; }, contains: function (c) { return !!cls[c]; } },
        addEventListener: function () {}, appendChild: function () {}, querySelector: function () { return fakeEl(); } };
}
function stripsCtx() {
    var els = {}, noop = function () {}, never = function () { return new Promise(function () {}); };
    var _ = { $: function (id) { return els[id] || (els[id] = fakeEl()); }, immersive: function () { return true; }, started: function () { return true; },
              venueOf: function (s) { return /^HL-/.test(s) ? 'hl' : 'bn'; }, hlCoins: {}, hlGuess: function (s) { return s.slice(3); } };
    var CF = { _: _, C: { up: '#0f0', down: '#f00' }, LS: { get: function (k, d) { return d; }, set: noop },
        S: function (k) { return k === 'chart' ? { stats: true } : { mode: 'off', layout: 'row', show: 'both' }; }, setCfg: noop, defineSettings: noop,
        streams: { market: { sub: noop, unsub: noop } }, markSub: noop, markUnsub: noop, markLast: function () { return null; }, hlCoin: never, hlPost: never, json: never, fetch: never,
        fmtPrice: String, fmtVol: String, pad2: function (n) { return (n < 10 ? '0' : '') + n; },
        noteRow: fakeEl, toast: noop, bridge: noop, openSettings: noop, active: function () { return true; }, symbol: function () { return 'HL-BTC'; } };
    var ctx = { window: { CF: CF, addEventListener: noop, innerWidth: 400 }, document: { hidden: false, createElement: fakeEl }, Math: Math, Date: Date,
                Promise: Promise, JSON: JSON, setTimeout: function () { return 1; }, clearTimeout: noop, localStorage: { getItem: function () { return null; } } };
    vm.createContext(ctx);
    vm.runInContext(load.read('chart_strips.js'), ctx);
    return { S: CF._strips, el: _.$ };
}

test('the funding rate is coloured by class, so a theme switch recolours it at once', function () {
    var m = stripsCtx();
    m.S.syncStrip();
    m.S.stripHl({ funding: '0.0001', openInterest: '0', dayNtlVlm: '0' }, 0);
    var fr = m.el('ms_fr');
    assert.equal(fr.textContent, '+0.0100%');
    assert.ok(fr.classList.contains('up') && !fr.classList.contains('down'));
    assert.ok(!fr.style.color, 'no inline colour left from the palette at the time');
    m.S.stripHl({ funding: '-0.0002', openInterest: '0', dayNtlVlm: '0' }, 0);
    assert.ok(fr.classList.contains('down') && !fr.classList.contains('up'));
    m.S.stripHl({ funding: '0', openInterest: '0', dayNtlVlm: '0' }, 0);
    assert.ok(!fr.classList.contains('down') && !fr.classList.contains('up'), 'zero: plain text colour');
});

test('turnover ranking: a list that fails to download is asked for again after a minute, not after its 5-minute refresh', async function () {
    var noop = function () {}, timers = [], asks = 0;
    var _ = { $: function () { return fakeEl(); }, immersive: function () { return false; }, started: function () { return true; },
              venueOf: function () { return 'bn'; }, hlCoins: {}, hlGuess: function (s) { return s; } };
    var CF = { _: _, C: {}, LS: { get: function (k, d) { return d; }, set: noop },
        S: function (k) { return k === 'chart' ? { stats: false } : { mode: 'vol', n: 8, layout: 'row', show: 'both' }; }, setCfg: noop, defineSettings: noop,
        streams: { market: { sub: noop, unsub: noop } }, markSub: noop, markUnsub: noop, markLast: function () { return null; },
        hlCoin: noop, hlPost: noop, json: function () { asks++; return Promise.reject(new Error('offline')); }, fetch: noop,
        fmtPrice: String, fmtVol: String, pad2: String, noteRow: fakeEl, toast: noop, bridge: noop, openSettings: noop,
        active: function () { return true; }, symbol: function () { return 'BTCUSDT'; } };
    var ctx = { window: { CF: CF, addEventListener: noop, innerWidth: 400 }, document: { hidden: false, createElement: fakeEl }, Math: Math, Date: Date,
                Promise: Promise, JSON: JSON, setTimeout: function (fn, ms) { timers.push({ fn: fn, ms: ms }); return timers.length; }, clearTimeout: noop,
                localStorage: { getItem: function () { return null; } } };
    vm.createContext(ctx);
    vm.runInContext(load.read('chart_strips.js'), ctx);
    CF._strips.watchSync();
    await new Promise(function (r) { setImmediate(r); });
    var t = timers.filter(function (x) { return x.ms >= 1000; }).pop();
    assert.equal(asks, 1);
    assert.equal(t.ms, 60000);
    t.fn(); await new Promise(function (r) { setImmediate(r); });
    assert.equal(asks, 2, 'the failed list was asked for again');
});
