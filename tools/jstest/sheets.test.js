// Chart settings sheets (chart_sheets.js, chart_drsheet.js): pieces run in a Node sandbox with a fake page.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var vm = require('vm');
var load = require('./load');

// the source between two markers of a chart script (start included, end excluded)
function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
function run(code, ctx) { vm.createContext(ctx); vm.runInContext(code, ctx); return ctx; }

test('a slider\'s value label changing is no layout work for the sheet; rows added or removed are', function () {
    var s = run(cut(load.read('chart_sheets.js'), 'function layoutMutation(', 'if (window.MutationObserver) new MutationObserver(function (recs)'), {});
    var text = { nodeType: 3 }, el = { nodeType: 1 };
    assert.equal(s.layoutMutation([{ addedNodes: [text], removedNodes: [text] }]), false, 'vl.textContent = "12px" on every drag frame');
    assert.equal(s.layoutMutation([{ addedNodes: [text], removedNodes: [] }, { addedNodes: [], removedNodes: [text] }]), false);
    assert.equal(s.layoutMutation([{ addedNodes: [text], removedNodes: [text] }, { addedNodes: [el], removedNodes: [] }]), true, 'a rebuilt row still lays the sheet out');
    assert.equal(s.layoutMutation([{ addedNodes: [], removedNodes: [el] }]), true);
});

test('the MACD row in the 지표 list shows the slow period the chart computes with, not a smaller stored one', function () {
    var cfg = { macd: { fast: 30, slow: 26, signal: 9 }, boll: { period: 20, mult: 2 }, rsi: { period: 14 }, vwap: { anchor: 'day' },
        st: { period: 10, factor: 3 }, ma: { lines: [] }, ema: { lines: [] } };
    var s = run(cut(load.read('chart_sheets.js'), 'function indSpecs(', 'var indQ = '), { S: function (k) { return cfg[k]; }, Math: Math, String: String });
    var row = s.indSpecs().basic.filter(function (x) { return x[2] === 'macd'; })[0];
    // chart.js: P.slow = Math.max(m.slow, m.fast + 1)
    assert.match(load.read('chart.js'), /P\.slow = Math\.max\(m\.slow, m\.fast \+ 1\)/);
    assert.equal(row[1], '30 · 31 · 9');
    cfg.macd = { fast: 12, slow: 26, signal: 9 };
    assert.equal(s.indSpecs().basic.filter(function (x) { return x[2] === 'macd'; })[0][1], '12 · 26 · 9');
});
