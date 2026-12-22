// Settings sync: joining this device's copy and the cloud's when both changed since the last sync (cloud.js). Each item
// (a chart setting, an alert rule by id, a field of the app document) comes from the side that changed it; only an item
// both changed goes to the newer edit.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var vm = require('vm');
var load = require('./load');

function merger() {
    var src = load.read('cloud.js');
    var a = src.indexOf('// ---- joining two copies'), b = src.indexOf('function upload(', a);
    var h = src.indexOf('function cyrb53('), he = src.indexOf('\n}\n', h) + 3;
    assert.ok(a > 0 && b > a && h > 0, 'the merge code is where the test expects it');
    var ctx = {};
    vm.createContext(ctx);
    vm.runInContext(src.slice(h, he) + src.slice(a, b) + '\nthis.m = { mergeDocs: mergeDocs, baseOf: baseOf, joinBase: joinBase };', ctx);
    return ctx.m;
}
var M = merger();
function chart(ls, alerts) { return { kind: 'coinfloat-settings', v: 1, ls: ls, alerts: alerts || [] }; }
function plain(o) { return JSON.parse(JSON.stringify(o)); }

test('each side keeps what only it changed; settings come out in the order collectSync writes them', function () {
    var base = chart({ ind: { boll: false }, theme: 'a', dr: 1 }, [{ id: 'r1', mult: 3 }, { id: 'r2', mult: 4 }]);
    var mine = chart({ ind: { boll: true }, theme: 'a', dr: 1 }, [{ id: 'r1', mult: 3 }, { id: 'r2', mult: 9 }]);
    var theirs = chart({ ind: { boll: false }, theme: 'b', dr: 1, zz: 1 }, [{ id: 'r1', mult: 7 }, { id: 'r2', mult: 4 }]);
    [true, false].forEach(function (wins) {
        var out = plain(M.mergeDocs('chart', mine, theirs, M.baseOf('chart', base), wins));
        assert.deepEqual(out.ls, { dr: 1, ind: { boll: true }, theme: 'b', zz: 1 });
        assert.deepEqual(Object.keys(out.ls), ['dr', 'ind', 'theme', 'zz']);
        assert.deepEqual(out.alerts, [{ id: 'r1', mult: 7 }, { id: 'r2', mult: 9 }]);
    });
});

test('removed on one side is removed; the same item changed on both goes to the newer side', function () {
    var base = chart({ a: 1, b: 1, c: 1 }, [{ id: 'r1', mult: 3 }, { id: 'r2', mult: 4 }]);
    var mine = chart({ b: 1, c: 2 }, [{ id: 'r1', mult: 5 }]);                       // a removed, c and r1 edited, r2 deleted
    var theirs = chart({ a: 1, b: 1, c: 3 }, [{ id: 'r1', mult: 8 }, { id: 'r2', mult: 6 }]);   // c, r1 and r2 edited
    var b = M.baseOf('chart', base);
    var win = plain(M.mergeDocs('chart', mine, theirs, b, true)), lose = plain(M.mergeDocs('chart', mine, theirs, b, false));
    assert.deepEqual(win.ls, { b: 1, c: 2 });
    assert.deepEqual(win.alerts, [{ id: 'r1', mult: 5 }], 'deleted here and edited there: the newer side (here) decides');
    assert.deepEqual(lose.ls, { b: 1, c: 3 }, 'a stays removed: only this side touched it');
    assert.deepEqual(lose.alerts, [{ id: 'r1', mult: 8 }, { id: 'r2', mult: 6 }], 'the newer side (there) decides');
});

test('an item added on both sides with the same value is not a conflict; the field order of a rule does not matter', function () {
    var base = chart({}, [{ id: 'r1', symbol: 'BTCUSDT', mult: 3 }]);
    var mine = chart({ n: [1, 2] }, [{ mult: 3, symbol: 'BTCUSDT', id: 'r1' }]);    // the app writes the fields in its own order
    var theirs = chart({ n: [1, 2] }, [{ id: 'r1', symbol: 'BTCUSDT', mult: 6 }]);
    var out = plain(M.mergeDocs('chart', mine, theirs, M.baseOf('chart', base), true));
    assert.deepEqual(out.ls, { n: [1, 2] });
    assert.equal(out.alerts[0].mult, 6, 'only the other side changed the rule, though this device wins conflicts');
});

test('both forms of an applied item count as agreed (the cloud\'s text and this device\'s tidied copy)', function () {
    var cloudCopy = chart({}, [{ id: 'r1', mult: 3 }]);
    var tidied = chart({}, [{ id: 'r1', mult: 3, once: false, live: false }]);
    var base = M.joinBase(M.baseOf('chart', cloudCopy), M.baseOf('chart', tidied));
    var theirs = chart({}, [{ id: 'r1', mult: 3, label: 'x' }]);
    var out = plain(M.mergeDocs('chart', tidied, theirs, base, true));
    assert.deepEqual(out.alerts, [{ id: 'r1', mult: 3, label: 'x' }], 'the tidied copy is no edit of its own');
});

test('the app document merges field by field', function () {
    var base = { symbols: ['BTCUSDT'], font: 12, textColor: '#FFFFFF' };
    var mine = { symbols: ['BTCUSDT'], font: 12, textColor: '#FF0000' }, theirs = { symbols: ['BTCUSDT', 'ETHUSDT'], font: 20, textColor: '#FFFFFF' };
    var out = plain(M.mergeDocs('app', mine, theirs, M.baseOf('app', base), false));
    assert.deepEqual(out, { symbols: ['BTCUSDT', 'ETHUSDT'], font: 20, textColor: '#FF0000' });
});

test('a watchlist changed on both sides keeps the coins each side added and drops the ones each removed', function () {
    var base = chart({ 'web.fav': ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] });
    var mine = chart({ 'web.fav': ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT'] });       // added XRP here
    var theirs = chart({ 'web.fav': ['DOGEUSDT', 'BTCUSDT', 'ETHUSDT'] });              // added DOGE first, removed SOL there
    var b = M.baseOf('chart', base);
    assert.deepEqual(plain(M.mergeDocs('chart', mine, theirs, b, true)).ls['web.fav'], ['BTCUSDT', 'ETHUSDT', 'XRPUSDT', 'DOGEUSDT'], 'newer here: its order, then theirs added');
    assert.deepEqual(plain(M.mergeDocs('chart', mine, theirs, b, false)).ls['web.fav'], ['DOGEUSDT', 'BTCUSDT', 'ETHUSDT', 'XRPUSDT'], 'newer there: its order, then ours added');
    // a base kept by an older version holds no list: the newer list, whole, as before
    var old = M.baseOf('chart', base); delete old['#lweb.fav'];
    assert.deepEqual(plain(M.mergeDocs('chart', mine, theirs, old, false)).ls['web.fav'], ['DOGEUSDT', 'BTCUSDT', 'ETHUSDT']);
    // changed on one side only: that side's list, untouched
    assert.deepEqual(plain(M.mergeDocs('chart', base, theirs, b, true)).ls['web.fav'], ['DOGEUSDT', 'BTCUSDT', 'ETHUSDT']);
});

test('the app document\'s coin list and floating-window list join the same way; both agreed forms count as the base', function () {
    var cloudCopy = { symbols: ['BTCUSDT', 'ETHUSDT', 'bad coin'], hidden: ['ETHUSDT'] };
    var tidied = { symbols: ['BTCUSDT', 'ETHUSDT'], hidden: ['ETHUSDT'] };
    var base = M.joinBase(M.baseOf('app', cloudCopy), M.baseOf('app', tidied));
    var mine = { symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'], hidden: ['ETHUSDT', 'SOLUSDT'] };
    var theirs = { symbols: ['BTCUSDT', 'ETHUSDT', 'TRXUSDT'], hidden: ['ETHUSDT', 'TRXUSDT'] };
    var out = plain(M.mergeDocs('app', mine, theirs, base, true));
    assert.deepEqual(out.symbols, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'TRXUSDT']);
    assert.deepEqual(out.hidden, ['ETHUSDT', 'SOLUSDT', 'TRXUSDT']);
    // a value that is no list of symbols is not joined
    var odd = plain(M.mergeDocs('app', { symbols: 'x' }, theirs, base, true));
    assert.equal(odd.symbols, 'x');
});
