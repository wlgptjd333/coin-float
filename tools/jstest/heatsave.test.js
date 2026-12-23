// The heatmap's saved maps (flow.js heatSave): the list of kept maps (cf.heatIdx) follows what the store really holds,
// so a write that fails (the storage full) does not leave maps in the store that no later save deletes.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

// an IndexedDB with one store; full: a transaction that writes a map is aborted (QuotaExceededError), deletes go through
function fakeIdb(store, opts) {
    function tx() {
        var ops = [], t = { objectStore: function () { return { put: function (v, k) { ops.push(['put', k, v]); }, delete: function (k) { ops.push(['del', k]); } }; } };
        setTimeout(function () {
            if (opts.full && ops.some(function (o) { return o[0] === 'put'; })) { if (t.onabort) t.onabort(); return; }
            ops.forEach(function (o) { if (o[0] === 'put') store.set(o[1], o[2]); else store.delete(o[1]); });
            if (t.oncomplete) t.oncomplete();
        }, 0);
        return t;
    }
    var db = { transaction: tx };
    return { open: function () { var r = { result: db }; setTimeout(function () { r.onsuccess(); }, 0); return r; } };
}
function setup(store, opts) {
    var ls = {};
    var ctx = {
        Math: Math, Date: Date, Promise: Promise, Object: Object, Uint8Array: Uint8Array, setTimeout: setTimeout,
        window: { indexedDB: fakeIdb(store, opts) },
        Heat: { key: '', cv: {}, buf: [new Uint8Array(4)], cols: 1, t0: 0, ROWS: 4, dt: 10, low: 1, step: 1, med: 1 },
        CF: { LS: { get: function (k, d) { return k in ls ? JSON.parse(ls[k]) : d; }, set: function (k, v) { ls[k] = JSON.stringify(v); } }, symbol: function () { return 'BTCUSDT'; }, S: function () { return { range: 'mid' }; } }
    };
    ctx.indexedDB = ctx.window.indexedDB;
    vm.createContext(ctx);
    var src = load.read('flow.js'), a = src.indexOf('var HEAT_KEEP_MS'), b = src.indexOf('function heatLoad(', a);
    vm.runInContext(src.slice(a, b) + '\nthis.heatSave = heatSave;', ctx);
    return {
        // a save runs over a few chained timers (open, transaction, complete): 5 ms was sometimes shorter than that
        // on a busy CI machine, and the next save read the list before the last one had written it
        save: function (key) { ctx.Heat.key = key; ctx.Heat.t0++; ctx.heatSave(); return new Promise(function (r) { setTimeout(r, 40); }); },
        idx: function () { return ctx.CF.LS.get('heatIdx', {}); },
        set full(v) { opts.full = v; }
    };
}

test('a map that could not be written leaves the list as the store is, and the old maps are still deleted', async function () {
    var store = new Map(), opts = { full: false }, h = setup(store, opts), i;
    for (i = 0; i < 6; i++) await h.save('C' + i + '|10|mid');
    assert.equal(store.size, 6);
    assert.deepEqual(Object.keys(h.idx()).sort(), Array.from(store.keys()).sort());
    h.full = true;                                                   // the storage is full: writing a map fails
    await h.save('N|10|mid');
    assert.ok(!store.has('N|10|mid'));
    assert.deepEqual(Object.keys(h.idx()).sort(), Array.from(store.keys()).sort(), 'every map in the store is on the list');
    assert.equal(store.size, 5, 'the oldest map went all the same (room for the next one)');
    h.full = false;
    for (i = 0; i < 6; i++) await h.save('D' + i + '|10|mid');      // later saves still delete every old map
    assert.equal(store.size, 6);
    assert.deepEqual(Object.keys(h.idx()).sort(), Array.from(store.keys()).sort());
});

test('two saves that overlap are both on the list', async function () {
    var store = new Map(), h = setup(store, { full: false });
    h.save('A|10|mid'); await h.save('B|10|mid');
    assert.deepEqual(Object.keys(h.idx()).sort(), ['A|10|mid', 'B|10|mid']);
    assert.equal(store.size, 2);
});
