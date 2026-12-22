// chart.js's header price (showPrice): its up / down colour is a class, so a theme switch recolours it at once.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function priceCtx() {
    var cls = {}, el = { textContent: '', style: {}, classList: {
        toggle: function (c, on) { if (on) cls[c] = true; else delete cls[c]; },
        remove: function () { for (var i = 0; i < arguments.length; i++) delete cls[arguments[i]]; },
        contains: function (c) { return !!cls[c]; } } };
    var ctx = { $: function (id) { return id === 'top_price' ? el : null; }, fmtPrice: String, C: { up: '#0f0', down: '#f00' } };
    vm.createContext(ctx);
    var src = load.read('chart.js'), a = src.indexOf('var lastPriceTxt'), b = src.indexOf('// "jump to latest" button');
    assert.ok(a >= 0 && b > a, 'markers in chart.js');
    vm.runInContext(src.slice(a, b), ctx);
    return { show: ctx.showPrice, el: el, cls: cls };
}

test('the header price takes up / down classes, not an inline palette colour', function () {
    var m = priceCtx();
    m.show(100, 1);
    assert.equal(m.el.textContent, '100');
    assert.ok(m.el.classList.contains('up') && !m.el.classList.contains('down'));
    assert.equal(m.el.style.color, undefined, 'no colour written inline');
    m.show(99, -1);
    assert.ok(m.el.classList.contains('down') && !m.el.classList.contains('up'));
    m.show(99.5, 0);                                   // no move: keeps the last direction
    assert.ok(m.el.classList.contains('down'));
    assert.equal(m.el.textContent, '99.5');
});
