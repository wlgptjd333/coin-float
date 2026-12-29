// The heatmap's columns after a pause (flow.js heatSample): the columns missed since the last sample are left empty, and a
// sample that is only a little late (timers fire a few ms after they are due) adds none, however long the map has run.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function setup(cols, lastAgoMs, behindS) {
    var now = Date.now(), dt = 10, rows = 4, buf = [];
    for (var i = 0; i < cols; i++) buf.push(new Uint8Array(rows));
    var noop = function () {};
    var ctx = {
        Math: Math, Date: Date, Float64Array: Float64Array, Uint8Array: Uint8Array,
        Book: { has: true, mid: function () { return 100; } },
        Heat: {
            COLS: 50, ROWS: rows, cv: {}, cx: { createImageData: function () { return { data: new Uint8Array(rows * 4) }; }, putImageData: noop, drawImage: noop },
            low: 90, high: 110, step: 5, dt: dt, cols: cols, buf: buf, med: 1,
            // t0 + cols * dt lies behindS seconds before now: what late timers add up to over a long session
            t0: now / 1000 - behindS - cols * dt, last: now - lastAgoMs
        },
        CF: { S: function () { return {}; }, redraw: noop },
        heatInit: function () { throw new Error('no restart expected'); }, heatRecenter: noop, heatRecolor: noop,
        eachLevel: noop, heatLut: function () { return new Uint8Array(256 * 4); }
    };
    vm.createContext(ctx);
    var src = load.read('flow.js'), a = src.indexOf('function heatSample('), b = src.indexOf('\nfunction ', a + 1);
    vm.runInContext(src.slice(a, b) + '\nthis.heatSample = heatSample;', ctx);
    return ctx;
}

test('a sample a little late adds no empty column, even with t0 drifted a whole column behind', function () {
    var ctx = setup(5, 10050, 15);
    assert.equal(ctx.heatSample(), true);
    assert.equal(ctx.Heat.cols, 6);
});

test('a pause leaves the missed columns empty', function () {
    var ctx = setup(5, 35000, 25);
    assert.equal(ctx.heatSample(), true);
    assert.equal(ctx.Heat.cols, 8, 'two empty columns, then the sample');
});
