// Loads pieces of the chart scripts into a Node sandbox, so their pure parts can be tested without a browser.
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var ASSETS = path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets');

function read(name) { return fs.readFileSync(path.join(ASSETS, name), 'utf8').replace(/\r\n/g, '\n'); }

// the source between two markers of chart.js (start included, end excluded); fails loudly when a marker moves
function slice(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found in chart.js: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}

// chart.js's indicator engine (newD, stepInd, VWAP, Supertrend) with the settings given in `settings`
function indicators(settings) {
    var code = slice(read('chart.js'), 'var P = {};', 'function pts(');
    var ctx = {
        S: function (k) { if (!settings[k]) throw new Error('no test setting for ' + k); return settings[k]; },
        ind: { xex: false }, maS: [], emaS: [], chart: { removeSeries: function () {} },
        overlayLine: function () { return {}; }, nextOpen: function (t) { return t + 60; }, curSec: function () { return ctx.sec; }, sec: 900,
        candles: [], Math: Math, Date: Date
    };
    vm.createContext(ctx);
    vm.runInContext(code + '\nthis.__get = function () { return { D: D, P: P }; };' +
        '\nthis.__run = function (rows) { candles = rows; D = newD(); computeAllInd(); return D; };' +
        '\nthis.__step = function (i) { stepInd(i); return D; };', ctx);
    return {
        run: function (rows) { return ctx.__run(rows); },
        step: function (i) { return ctx.__step(i); },
        set sec(v) { ctx.sec = v; },                                  // the candle length in seconds (15 minutes unless set)
        get candles() { return ctx.candles; }
    };
}

// sync.js on top of a fake localStorage; returns CF.syncData and the store
function sync(initial) {
    var store = {};
    Object.keys(initial || {}).forEach(function (k) { store[k] = initial[k]; });
    var localStorage = {
        get length() { return Object.keys(store).length; },
        key: function (i) { return Object.keys(store)[i]; },
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
        setItem: function (k, v) { store[k] = String(v); },
        removeItem: function (k) { delete store[k]; }
    };
    var CF = { LS: { get: function (k, d) { var v = localStorage.getItem('cf.' + k); return v == null ? d : JSON.parse(v); },
                     set: function (k, v) { localStorage.setItem('cf.' + k, JSON.stringify(v)); } },
               pad2: function (n) { return (n < 10 ? '0' : '') + n; }, toast: function () {} };
    var reloads = 0;
    var ctx = { window: { CF: CF, confirm: function () { return true; } }, localStorage: localStorage, location: { reload: function () { reloads++; } }, JSON: JSON, Date: Date };
    vm.createContext(ctx);
    vm.runInContext(read('sync.js'), ctx);
    return { api: CF.syncData, store: store, get reloads() { return reloads; } };
}

// flow.js keepBox (CF.keepBox): what a feature kept for its last few coins
function keepBox(max) {
    var src = read('flow.js'), a = src.indexOf('function keepBox('), b = src.indexOf('\n}\n', a) + 3, ctx = {};
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.keepBox = keepBox;', ctx);
    return ctx.keepBox(max);
}

module.exports = { read: read, ASSETS: ASSETS, indicators: indicators, sync: sync, keepBox: keepBox };
