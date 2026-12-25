// The browser's alert conditions (alerts.js webEvalRule) against the list the app's AlertEngine is held to as well
// (AlertParityTest.kt): the same candles and rules must fire at the same candle with the same title and text.
// After a wanted change: UPDATE=1 node --test tools/jstest/alertparity.test.js, then CI checks the Kotlin side.
'use strict';
var test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');
var load = require('./load');
var DIR = path.join(__dirname, 'fixtures');

function engine() {
    var src = load.read('alerts.js'), a = src.indexOf('function wSma('), b = src.indexOf('function webChime()');
    assert.ok(a > 0 && b > a, 'markers in alerts.js');
    var ctx = { SRC_LABEL: { rsi: 'RSI', macd: 'MACD', cvd: 'CVD', vol: '거래량' } };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.run = webEvalRule; this.fmt = wFmtP; this.isPivot = wIsPivot;', ctx);
    return ctx;
}
// the same candles as AlertParityTest.kt: + - * and a 31-bit generator only, so both languages get identical numbers
function candles(seed, start, step) {
    var x = seed, out = [], p = start;
    var rnd = function () { x = (x * 48271) % 2147483647; return x / 2147483647; };
    for (var i = 0; i < 420; i++) {
        var calm = i % 90 < 55, amp = start * step * (calm ? 0.25 : 1.6), o = p;
        var c = o + (rnd() - 0.5) * 2 * amp + (i % 180 < 90 ? 1 : -1) * amp * 0.12;
        var h = Math.max(o, c) + rnd() * amp * 0.6, l = Math.min(o, c) - rnd() * amp * 0.6;
        if (rnd() < 0.06) { if (rnd() < 0.5) l = l - amp * 4; else h = h + amp * 4; }
        var v = 100 + rnd() * 100; if (rnd() < 0.12) v = v * (2 + rnd() * 5);
        out.push({ t: i * 3600000, o: o, h: h, l: l, c: c, v: v, tb: v * (0.3 + rnd() * 0.4) });
        p = c;
    }
    return out;
}
var SERIES = [[11, 60000, 0.004], [222, 3.2, 0.006], [3333, 0.0123, 0.008], [44444, 0.00000812, 0.01]];

test('alerts fire like in the app: same candle, title and text', function () {
    var e = engine(), out = [];
    var rules = JSON.parse(fs.readFileSync(path.join(DIR, 'alert-rules.json'), 'utf8'));
    SERIES.forEach(function (s, si) {
        var bars = candles(s[0], s[1], s[2]);
        rules.forEach(function (r, ri) {
            if (r.kind === 'line') { r = Object.assign({}, r); r.p1 = s[1] * r.p1; r.p2 = s[1] * r.p2; }
            for (var n = 2; n <= bars.length; n++) {
                var g = e.run(r, bars.slice(0, n));
                if (g) out.push([si, ri, n - 1, g.key, g.title, g.brief, g.dir].join('|'));
            }
        });
    });
    var text = out.join('\n') + '\n', file = path.join(DIR, 'alert-signals.txt');
    if (process.env.UPDATE) fs.writeFileSync(file, text);
    assert.strictEqual(text, fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
    rules.forEach(function (r, ri) { assert.ok(out.some(function (l) { return l.split('|')[1] === String(ri); }), 'rule never fires: ' + JSON.stringify(r)); });
});

test('exh with both sides and rsiFilter keeps the high when the low fails RSI (AlertEngineTest.exhaustionWithBothSidesKeepsTheHighWhenTheLowFailsRsi)', function () {
    var e = engine(), h = 3600000, bars = [];
    for (var i = 0; i < 40; i++) bars.push({ t: i * h, o: 99 + i, h: 100 + i + 0.1, l: 99 + i - 0.1, c: 100 + i, v: 10, tb: 5 });
    bars.push({ t: 40 * h, o: 140, h: 150, l: 110, c: 135, v: 100, tb: 50 });
    var g = e.run({ kind: 'exh', interval: '1h', mult: 3, vlen: 20, range: 0.8, wick: 0.3, up: true, down: true, rsiFilter: true }, bars);
    assert.ok(g, 'a signal');
    assert.strictEqual(g.key, 'exh-high-' + 40 * h);
    assert.strictEqual(g.dir, -1);
});

test('a line alert stays on the part that is drawn (AlertEngineTest.lineCrossStaysOnThePartThatIsDrawn)', function () {
    var e = engine(), m = 60000, bars = [100, 101, 102, 104].map(function (c, i, cs) {
        var o = i ? cs[i - 1] : c; return { t: i * m, o: o, h: Math.max(o, c) + 0.1, l: Math.min(o, c) - 0.1, c: c, v: 10, tb: 5 };
    });
    var cross = function (from, to) { return !!e.run({ kind: 'line', interval: '1m', t1: 0, p1: 103, t2: 0, p2: 103, up: true, down: true, from: from, to: to }, bars); };
    assert.deepStrictEqual([cross(0, 0), cross(2 * m, 0), cross(3 * m, 0), cross(10 * m, 0), cross(0, 3 * m), cross(0, 2 * m)],
        [true, true, false, false, true, false]);
    assert.strictEqual(!!e.run({ kind: 'line', interval: '1m', t1: 0, p1: 103, t2: 0, p2: 103, up: true, down: true }, bars), true);
});

test('prices in alert texts do not depend on the coin on the chart', function () {
    var e = engine();
    assert.deepStrictEqual([96821.25, 3261.8, 100, 1.5, 0.01234, 0.00000812].map(e.fmt), ['96,821.3', '3,261.8', '100', '1.5', '0.01234', '0.00000812']);
});

test('no pivot while the window still has warm-up NaN (AlertEngineTest.noPivotWhileTheWindowStillHasWarmUpNaN)', function () {
    var e = engine(), n = NaN, s = [n, n, 4, 1, 2, 3, 4];
    assert.strictEqual(e.isPivot([5, 4, 3, 1, 2, 3, 4], 3, 3, 3, false), true);
    assert.strictEqual(e.isPivot(s, 3, 3, 3, false), false);
    assert.strictEqual(e.isPivot([1, 2, 3, 9, 3, n, 1], 3, 3, 3, true), false);
    assert.strictEqual(e.isPivot(s, 3, 1, 3, false), true);
});
