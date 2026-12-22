// Order-book walls (flow.js updateWalls): which price zones count as walls, on a fixed book. The zone keys became numbers
// (a string was built for every book level on every update); the walls found must be exactly the same.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
// a book around 100: thin levels every 0.01, a few big resting orders, and two far lone orders past the covered run
function book() {
    var bids = new Map(), asks = new Map(), i;
    for (i = 1; i <= 400; i++) { bids.set(+(100 - i * 0.01).toFixed(2), 1 + (i * 7) % 5); asks.set(+(100 + i * 0.01).toFixed(2), 1 + (i * 3) % 5); }
    [[99.5, 400], [99.21, 250], [98.73, 900]].forEach(function (x) { bids.set(x[0], x[1]); });
    [[100.3, 500], [100.77, 300], [101.5, 120]].forEach(function (x) { asks.set(x[0], x[1]); });
    bids.set(95, 2000); asks.set(106, 2500);                            // far away, alone
    return { bids: bids, asks: asks };
}
function sandbox(b) {
    var clock = { now: 1e12 };
    var ctx = {
        clock: clock, Date: { now: function () { return clock.now; } }, Math: Math,
        Book: { quotes: function () { return { bid: 99.99, ask: 100.01 }; } },
        bookVer: function () { return String(clock.now); },
        eachLevel: function (fn) { b.bids.forEach(function (q, p) { fn(p, q, true); }); b.asks.forEach(function (q, p) { fn(p, q, false); }); }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('flow.js'), 'var walls = { map: new Map()', '// 0: left out, 1: competes') + '\nthis.walls = walls; this.updateWalls = updateWalls;', ctx);
    return ctx;
}
function found(ctx) {
    var out = [];
    ctx.walls.map.forEach(function (st) { out.push((st.bid ? 'b' : 'a') + st.p + ':' + Math.round(st.v)); });
    return out.sort();
}

test('the walls found on a fixed book, zone grid and tick grid', function () {
    var b = book(), s = sandbox(b), cfg = { group: 'auto', minWall: 1000 };
    s.updateWalls(cfg);
    assert.deepEqual(found(s), ['a100.3:51654', 'a100.77:31642', 'a101.5:13703', 'a106:265000', 'b95:190000', 'b98.73:89844', 'b99.21:25894', 'b99.5:41293']);
    // the next update a moment later keeps them (same keys: nothing is born again)
    var born = []; s.walls.map.forEach(function (st) { born.push(st.born); });
    s.clock.now += 2000; s.updateWalls(cfg);
    var again = []; s.walls.map.forEach(function (st) { again.push(st.born); });
    assert.deepEqual(again, born);
    // one order taken away: its wall fades, the rest stay
    b.asks.set(100.3, 1); s.clock.now += 2000; s.updateWalls(cfg); s.clock.now += 2000; s.updateWalls(cfg);
    assert.ok(found(s).every(function (w) { return w.indexOf('a100.3:') !== 0; }), 'the removed order is no wall');
    assert.deepEqual(found(s), ['a100.77:31642', 'a101.5:13703', 'a106:265000', 'b95:190000', 'b98.73:89844', 'b99.21:25894', 'b99.5:41293']);
    // the tick grid: one zone per price, the top of the zones (the step is 0.05 on the zone grid: those were zone sums)
    var t = sandbox(book());
    t.updateWalls({ group: 'tick', minWall: 1000 });
    assert.deepEqual(found(t), ['a100.3:50150', 'a100.77:30231', 'a106:265000', 'b95:190000', 'b98.73:88857', 'b99.21:24803', 'b99.5:39800']);
});

test('a buy zone and a sell zone at the same price stay apart', function () {
    // crossed for a moment (two exchanges merged): a bid and an ask level at the same price must not add up
    var b = book(); b.bids.set(100, 3000); b.asks.set(100, 2000);
    var s = sandbox(b);
    s.Book.quotes = function () { return { bid: 100, ask: 100 }; };
    s.updateWalls({ group: 'tick', minWall: 1000 });
    var w = found(s);
    assert.ok(w.indexOf('b100:300000') >= 0 && w.indexOf('a100:200000') >= 0, w.join(' '));
});
