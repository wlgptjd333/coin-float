// orderflow.js sweepKept (clean-up of old stored minutes): off screen it waits for the chart to come back instead of
// waking the page every 10 minutes to look.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

test('the stored-minutes clean-up waits off screen for the chart, then runs once it is back', async function () {
    var src = load.read('orderflow.js');
    var a = src.indexOf('var sweepWait = false;'), b = src.indexOf('function xcChanged()', a);
    if (a < 0 || b < 0) throw new Error('marker not found in orderflow.js');
    var timers = [], hooks = [], opened = 0, active = true;
    var ctx = {
        Promise: Promise, KEEP_DB_H: 48, E: { users: 1 }, document: { hidden: false },
        setTimeout: function (fn, ms) { timers.push({ fn: fn, ms: ms }); return timers.length; },
        window: {}, db: function () { opened++; return Promise.resolve(null); }, xdb: function () { return Promise.resolve(null); },
        sweepOld: function (open) { open(); },
        CF: { active: function () { return active; }, ind: {}, onActive: function (fn) { hooks.push(fn); } }
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b), ctx);
    assert.equal(timers.length, 1); assert.equal(timers[0].ms, 30000);
    active = false; ctx.document.hidden = true;
    timers.shift().fn();                                              // 30 s in, the app is in the background
    await new Promise(function (r) { setImmediate(r); });
    assert.equal(timers.length, 0, 'no timer left running off screen');
    assert.equal(opened, 0);
    hooks.forEach(function (h) { h(true); });                         // back on screen
    hooks.forEach(function (h) { h(true); });                         // (a second report of it asks nothing more)
    assert.equal(timers.length, 1);
    active = true; ctx.document.hidden = false;
    timers.shift().fn();
    await new Promise(function (r) { setImmediate(r); });
    assert.equal(opened, 1, 'swept once on screen');
    hooks.forEach(function (h) { h(true); });
    assert.equal(timers.length, 0, 'only once per session');
});
