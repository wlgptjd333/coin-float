// Which bars of the estimated liquidation map are drawn (flow.js lmPick): node --test tools/jstest/*.test.js
'use strict';
var test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
var src = fs.readFileSync(path.join(__dirname, '../../app/src/main/assets/flow.js'), 'utf8');
var a = src.indexOf('function lmPick('), b = src.indexOf('\n}\n', a);
var lmPick = new Function(src.slice(a, b + 2) + ' return lmPick;')();
var yOf = function (p) { return 1000 - p; };
function side(from, vals, k) { return vals.map(function (v, i) { return { price: from + i * 20, L: k === 'L' ? v : 0, S: k === 'S' ? v : 0 }; }).sort(function (x, y) { return y.L + y.S - x.L - x.S; }); }

test('both sides get bars when one side is far bigger', function () {
    var up = side(500, [5, 4, 3, 2, 1, 1], 'S'), dn = side(0, [90, 80, 70, 60, 50, 95, 85, 75, 65, 55, 45, 35], 'L');
    var hot = Array.from(lmPick(up, dn, 12, 10, yOf));
    assert.strictEqual(hot.length, 12);
    assert.strictEqual(hot.filter(function (c) { return c.S; }).length, 4);
    assert.strictEqual(hot[0].L, 95, 'the biggest one first');
});
test('no more than asked, never closer than the gap, and one empty side leaves its places to the other', function () {
    var dn = side(0, [9, 8, 7, 6, 5, 4, 3, 2], 'L');
    assert.strictEqual(lmPick([], dn, 5, 10, yOf).size, 5);
    var ys = Array.from(lmPick([], dn, 8, 30, yOf)).map(function (c) { return yOf(c.price); });
    ys.forEach(function (y, i) { ys.forEach(function (z, j) { if (i !== j) assert.ok(Math.abs(y - z) >= 30); }); });
});
