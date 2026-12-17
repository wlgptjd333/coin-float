// Compare lines (chart.js): the MinMax range structure and the M4 path against plain answers on random data.
'use strict';
var test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');
var SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'chart.js'), 'utf8');
function part(a, b) { var i = SRC.indexOf(a), j = SRC.indexOf(b, i + 1); if (i < 0 || j < 0) throw new Error('marker moved: ' + a); return SRC.slice(i, j); }
function load() {
    var ctx = { Math: Math, Float64Array: Float64Array, Infinity: Infinity, NaN: NaN };
    vm.createContext(ctx);
    vm.runInContext(part('var MM_B = 32;', '// ---- end MinMax') + part('function cmpPath(', 'layers.top.unshift') +
        '\nthis.MinMax = MinMax; this.cmpPath = cmpPath; this.cmpPathM4 = cmpPathM4;', ctx);
    return ctx;
}
// a seeded random walk with gaps
function walk(n, seed, gaps) {
    var v = new Float64Array(n), x = 100, s = seed;
    function r() { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }
    for (var i = 0; i < n; i++) { x *= 1 + (r() - 0.5) * 0.02; v[i] = gaps && r() < gaps ? NaN : x; }
    return v;
}
function brute(v, a, b) {
    var mn = Infinity, mx = -Infinity;
    for (var i = Math.max(0, a); i <= Math.min(v.length - 1, b); i++) { if (v[i] < mn) mn = v[i]; if (v[i] > mx) mx = v[i]; }
    return [mn, mx];
}

test('MinMax: every query matches a plain scan, gaps and edges included', function () {
    var M = load().MinMax, out = [0, 0];
    [1, 5, 31, 32, 33, 64, 65, 1000, 4097].forEach(function (n) {
        var v = walk(n, n, 0.05), mm = new M(v), s = 7;
        for (var k = 0; k < 400; k++) {
            s = (s * 69069 + 1) >>> 0; var a = s % (n + 4) - 2; s = (s * 69069 + 1) >>> 0; var b = a + s % (n + 4);
            mm.q(a, b, out);
            assert.deepStrictEqual([out[0], out[1]], brute(v, a, b), 'n=' + n + ' ' + a + '..' + b);
        }
    });
});

test('MinMax: the last block is read live, so a changed last value needs no rebuild', function () {
    var M = load().MinMax, v = walk(100, 3, 0), mm = new M(v), out = [0, 0];
    v[99] = 1e9; mm.q(0, 99, out); assert.strictEqual(out[1], 1e9);
    v[99] = -1; mm.q(50, 99, out); assert.strictEqual(out[0], -1);
});

test('MinMax: memory stays near the values themselves', function () {
    var M = load().MinMax, n = 20000, mm = new M(walk(n, 1, 0)), cells = 0;
    mm.lo.forEach(function (a) { cells += a.length; });
    assert.ok(cells * 2 < n, 'table cells ' + cells * 2);
});

// a fake canvas that records the path
function rec() {
    var pts = [], segs = 0;
    return { pts: pts, get segs() { return segs; },
        moveTo: function (x, y) { pts.push([x, y, 'm']); segs++; }, lineTo: function (x, y) { pts.push([x, y, 'l']); } };
}
function ymap(p) { return 1000 - p * 3; }

test('M4: per pixel column the path covers the same lowest and highest point as the full line', function () {
    var L = load(), v = walk(8000, 11, 0), bs = 0.137, x0 = 5;
    var full = rec(), m4 = rec(), e1 = [Infinity, -Infinity], e2 = [Infinity, -Infinity];
    L.cmpPath(full, v, 0, v.length - 1, x0, bs, 1, ymap, e1);
    var k = L.cmpPathM4(m4, v, 0, v.length - 1, x0, bs, 1, ymap, e2);
    function cols(pts) {
        var c = {};
        pts.forEach(function (p) { var x = Math.floor(p[0]); if (!c[x]) c[x] = [Infinity, -Infinity]; c[x][0] = Math.min(c[x][0], p[1]); c[x][1] = Math.max(c[x][1], p[1]); });
        return c;
    }
    var a = cols(full.pts), b = cols(m4.pts);
    Object.keys(a).forEach(function (x) { assert.deepStrictEqual(b[x], a[x], 'column ' + x); });
    assert.ok(m4.pts.length < full.pts.length / 1.7, m4.pts.length + ' vs ' + full.pts.length);
    assert.ok(k <= 4 * Object.keys(a).length);
    assert.deepStrictEqual(e2, e1);
});

test('M4: a gap in the data stays a gap', function () {
    var L = load(), v = walk(2000, 5, 0), c = rec();
    for (var i = 1000; i < 1100; i++) v[i] = NaN;
    L.cmpPathM4(c, v, 0, v.length - 1, 0, 0.25, 1, ymap, [Infinity, -Infinity]);
    assert.strictEqual(c.segs, 2);
    c.pts.forEach(function (p) { assert.ok(p[0] < 250 || p[0] >= 275, 'drawn inside the gap at x=' + p[0]); });
});

test('full path: one point per candle, a gap starts a new stroke', function () {
    var L = load(), v = walk(50, 2, 0), c = rec();
    v[20] = NaN;
    assert.strictEqual(L.cmpPath(c, v, 0, 49, 0, 4, 1, ymap, [Infinity, -Infinity]), 49);
    assert.strictEqual(c.segs, 2);
});
