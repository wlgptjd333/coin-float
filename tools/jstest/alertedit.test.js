// Editing an alert in the browser (alerts.js): when it then watches something else, the signals it sent are forgotten,
// so the first signal for the new settings on the same candle is not taken as already sent.
'use strict';
var test = require('node:test'), assert = require('node:assert'), vm = require('vm');
var load = require('./load');

function edit() {
    var src = load.read('alerts.js'), a = src.indexOf('function webRuleMoved('), b = src.indexOf('function webChime()');
    assert.ok(a > 0 && b > a, 'markers in alerts.js');
    var ctx = {};
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b), ctx);
    return ctx;
}
var line = { id: 'r1', symbol: 'BTCUSDT', interval: '15m', kind: 'line', t1: 0, p1: 100, t2: 0, p2: 100, once: true };
function w(o) { return Object.assign({}, line, o); }

test('a rule watching something else after an edit', function () {
    var e = edit();
    assert.ok(!e.webRuleMoved(line, w({})));
    assert.ok(!e.webRuleMoved(line, w({ once: false, label: 'x', dir: 1 })));     // other settings keep what was sent
    assert.ok(e.webRuleMoved(line, w({ p1: 101, p2: 101 })));                     // the line moved
    assert.ok(e.webRuleMoved(line, w({ t2: 60000 })));
    assert.ok(e.webRuleMoved(line, w({ symbol: 'ETHUSDT' })));
    assert.ok(e.webRuleMoved(line, w({ interval: '1h' })));
    assert.ok(e.webRuleMoved(line, w({ kind: 'rsi' })));
    var rsi = { id: 'r2', symbol: 'BTCUSDT', interval: '15m', kind: 'rsi', p1: 1 };
    assert.ok(!e.webRuleMoved(rsi, Object.assign({}, rsi, { p1: 2 })));            // points count only for a line
    assert.ok(!e.webRuleMoved(undefined, line));                                   // a new rule sent nothing
});

test('only the edited rule forgets its signals', function () {
    var e = edit();
    var fired = ['r1|line-1', 'r10|line-1', 'r2|rsi-5', 'r1|line-2'];
    assert.strictEqual(JSON.stringify(e.webUnfire(fired, 'r1')), '["r10|line-1","r2|rsi-5"]');
    assert.strictEqual(e.webUnfire(undefined, 'r1').length, 0);
});

test('a drawn line\'s alert follows the line, its log scale included', function () {
    var e = edit(), r = w({ t1: 1000, p1: 100, t2: 5000, p2: 110 });
    var l = { t1: 1000, p1: 100, t2: 5000, p2: 110, log: false };
    assert.ok(!e.lineMove(r, l));                                                  // nothing moved (no log flag yet = off)
    assert.ok(e.lineMove(r, Object.assign({}, l, { log: true })));                // only the scale changed
    assert.strictEqual(r.log, true);
    assert.ok(!e.lineMove(r, Object.assign({}, l, { log: true })));
    assert.ok(e.lineMove(r, Object.assign({}, l, { p2: 120, log: true })));
    assert.strictEqual(r.p2, 120);
});

test('the part of a drawing a line alert watches, as chart.js draws it', function () {
    var e = edit(), span = function (d) { return JSON.parse(JSON.stringify(e.lineSpan(d))); };
    var a = { time: 1000, price: 1 }, left = { time: 400, price: 2 }, right = { time: 1600, price: 2 };
    assert.deepStrictEqual(span({ type: 'ray', a: a, b: right }), { from: 1000000, to: 0 });   // from a, through b, on to the right
    assert.deepStrictEqual(span({ type: 'ray', a: a, b: left }), { from: 0, to: 1000000 });    // a ray drawn to the left ends at a
    assert.deepStrictEqual(span({ type: 'ray', a: a, b: { time: 1000, price: 2 } }), { from: 0, to: 0 });
    assert.deepStrictEqual(span({ type: 'hray', a: a }), { from: 1000000, to: 0 });            // right of its point
    assert.deepStrictEqual(span({ type: 'hline', a: a }), { from: 0, to: 0 });
    assert.deepStrictEqual(span({ type: 'trend', a: a, b: left }), { from: 0, to: 0 });         // trend lines: no ends (as before)
});

test('a moved ray carries the part that is drawn', function () {
    var e = edit(), r = w({ t1: 1000, p1: 100, t2: 5000, p2: 110, log: false });
    var l = { t1: 1000, p1: 100, t2: 5000, p2: 110, log: false, from: 0, to: 0 };
    assert.ok(!e.lineMove(r, l));                                                  // an old rule without the fields: no ends
    assert.ok(e.lineMove(r, Object.assign({}, l, { from: 1000 })));
    assert.strictEqual(r.from, 1000);
    assert.ok(e.lineMove(r, Object.assign({}, l, { to: 1000 })));                  // turned to the left
    assert.deepStrictEqual([r.from, r.to], [0, 1000]);
});
