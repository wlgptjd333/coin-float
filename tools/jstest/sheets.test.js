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
