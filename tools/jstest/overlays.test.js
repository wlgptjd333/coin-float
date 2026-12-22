// On-chart overlays (flow.js, orderflow.js, signals.js, chart.js): settings that do something only when shown, labels that
// keep clear of the bars on their own side, and colours taken from the theme.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
// one settings schema of flow.js, run on its own
function flowSchema(key, nextKey) {
    var defs = {}, ctx = { CF: { defineSettings: function (k, d) { defs[k] = d; } } };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('flow.js'), "CF.defineSettings('" + key + "'", "CF.defineSettings('" + nextKey + "'"), ctx);
    return defs[key];
}
function shown(def, cfg) {
    var c = {};
    def.fields.forEach(function (f) { if (f.k) c[f.k] = f.def; });
    Object.keys(cfg).forEach(function (k) { c[k] = cfg[k]; });
    return def.fields.filter(function (f) { return f.k && (!f.showIf || f.showIf(c)); }).map(function (f) { return f.k; });
}

test('호가 벽: with no walls to show, the wall settings are not offered (they changed nothing)', function () {
    var def = flowSchema('depth', 'heat');
    var off = shown(def, { walls: 0 });
    ['labels', 'lpos', 'lstyle', 'font', 'lines', 'group', 'minWall'].forEach(function (k) { assert.ok(off.indexOf(k) < 0, k + ' hidden at 0 walls'); });
    assert.ok(off.indexOf('side') >= 0, 'the side still places the depth bars');
    assert.ok(shown(def, { walls: 0, bars: false }).indexOf('side') < 0, 'nothing left for the side to place');
    var on = shown(def, { walls: 6 });
    ['labels', 'lpos', 'lstyle', 'font', 'lines', 'group', 'minWall', 'side'].forEach(function (k) { assert.ok(on.indexOf(k) >= 0, k + ' shown with walls'); });
    assert.ok(shown(def, { walls: 6, labels: false }).indexOf('font') < 0, 'the label size still follows the label switch');
});

// 최우선 호가선 (flow.js paintBidAsk) with the depth settings given: the x of each price label drawn in the chart
function bidAskXs(label, depth) {
    var xs = [], ctx = {
        ba: { bid: 100, ask: 101, bq: 1, aq: 1 }, UP: function () { return '#0ECB81'; }, DOWN: function () { return '#F6465D'; },
        tag: function (c, text, x) { xs.push(x); },
        CF: {
            ind: { depth: !!depth }, yOf: function (p) { return 300 - p; }, fmtPrice: String, fmtVol: String, hexA: function () { return 'x'; },
            S: function (k) { return k === 'depth' ? depth : { label: label, lines: false, font: 10, textA: 80, qty: false, style: 'dotted' }; }
        }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('flow.js'), 'function paintBidAsk(', '// share of resting bid liquidity') + '\nthis.paint = paintBidAsk;', ctx);
    var fake = { setLineDash: function () {}, beginPath: function () {}, moveTo: function () {}, lineTo: function () {}, stroke: function () {} };
    ctx.paint(fake, 400, 300);
    return xs;
}

test('최우선 호가선: labels in the chart keep clear of the depth bars on their own side only', function () {
    var left = { bars: true, side: 'left', barW: 15 }, right = { bars: true, side: 'right', barW: 15 };
    assert.deepEqual(bidAskXs('right', right), [334, 334], 'right labels inside the right bars (400 - 6 - 60)');
    assert.deepEqual(bidAskXs('right', left), [394, 394], 'bars on the left do not push the right labels in');
    assert.deepEqual(bidAskXs('left', left), [66, 66], 'left labels sit past the left bars, not on them');
    assert.deepEqual(bidAskXs('left', right), [6, 6]);
    assert.deepEqual(bidAskXs('left', { bars: false, side: 'left', barW: 15 }), [6, 6], 'no bars: at the edge');
    assert.deepEqual(bidAskXs('right', null), [394, 394], 'depth off');
});

test('풋프린트: the per-candle POC outline is the theme\'s gold, like the volume profile\'s POC (raw yellow is faint on white)', function () {
    var src = cut(load.read('orderflow.js'), 'function paintFpText(', 'var fpOff = null');
    assert.ok(!/rgba\(240,\s*185,\s*11/.test(src), 'no fixed yellow in the footprint paint');
    assert.ok(/if \(cfg\.poc[\s\S]*?strokeStyle = CF\.hexA\(CF\.C\.goldInk/.test(src), 'the POC outline takes C.goldInk');
});

test('고정 범위 매물대: its POC line and tag are the theme\'s gold, like the volume profile\'s POC', function () {
    var src = cut(load.read('chart.js'), 'function paintFrvp(', '// ---- tools added in 1.22');
    assert.ok(!/rgba\(240,\s*185,\s*11/.test(src), 'no fixed yellow');
    assert.ok(!/'#0b0e11'/i.test(src), 'the tag text follows its background (fgOn)');
    assert.equal((src.match(/C\.goldInk/g) || []).length, 3, 'line, tag background and tag text from C.goldInk');
});

test('호가 벽 · 예상 청산맵: the tip of the biggest bar is drawn in the theme\'s strong ink, not fixed white', function () {
    var flow = load.read('flow.js');
    [cut(flow, 'function paintDepth(', '// resting liquidity within'), cut(flow, 'function paintLiqLevels(', '// the chart\'s own last 500 hours')].forEach(function (src, i) {
        assert.ok(!/#fff(fff)?\b/i.test(src), (i ? 'liq map' : 'walls') + ': no fixed white (a gap on light themes)');
        assert.ok(/CF\.hexA\(CF\.C\.inkHi,/.test(src), (i ? 'liq map' : 'walls') + ': tip from C.inkHi (white on dark themes)');
    });
});

test('주요 레벨: the legend\'s level colours go through the legend contrast lift like every other legend', function () {
    var ctx = {
        lv: { d: { prev: { h: 110, l: 90 }, cur: { o: 100 } }, w: { prev: { h: 120, l: 80 }, cur: { o: 99 } } },
        pctS: function (v) { return String(v); }, span: function (c, t) { return '<' + c + '>' + t; }, muted: function (t) { return t; },
        CF: {
            S: function () { return { day: true, week: true, dopen: true, wopen: true, cDay: '#8FA3BF', cWeek: '#D4A853' }; },
            candles: function () { return [{ close: 100 }]; }, fmtPrice: String, legCol: function (c) { return 'lift' + c; }
        }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('signals.js'), 'function lvLegend(', 'function lvAxisLabels(') + '\nthis.legend = lvLegend;', ctx);
    var h = ctx.legend(0), raw = h.match(/<#[0-9A-F]{6}>/gi) || [], lifted = h.match(/<lift#[0-9A-F]{6}>/gi) || [];
    assert.deepEqual(raw, [], 'no raw colour: ' + h);
    assert.equal(lifted.length, 6, 'PWH PWL PDH PDL DO WO');
});

test('투매 is offered only on Binance coins, where its data exists', function () {
    var src = require('./load').read('signals.js');
    assert.match(src, /k: 'sc', t: 'bool'[^\n]*showIf: function \(\) \{ return CF\.venue\(\) === 'bn'; \}/);
});
