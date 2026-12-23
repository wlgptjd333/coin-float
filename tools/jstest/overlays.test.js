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

// 최우선 호가선 (flow.js paintBidAsk) with chart.js sideBars as it is: the x of each price label drawn in the chart. Each
// side bar set on drew its full width on the last paint, unless `drawn` says what it drew.
function bidAskXs(label, ind, cfg, drawn) {
    var xs = [], sbx = { ind: ind, S: function (k) { return cfg[k]; } };
    vm.createContext(sbx);
    vm.runInContext(cut(load.read('chart.js'), '// The strips the side bars take', 'function legendHit('), sbx);
    ['depth', 'liqmap', 'vp'].forEach(function (k) {
        var full = cfg[k] ? 400 * (k === 'vp' ? cfg[k].width : cfg[k].barW) / 100 : 0;
        sbx.sideDrew(k, drawn ? drawn[k] || 0 : full);
    });
    var ctx = {
        ba: { bid: 100, ask: 101, bq: 1, aq: 1 }, UP: function () { return '#0ECB81'; }, DOWN: function () { return '#F6465D'; },
        tag: function (c, text, x) { xs.push(x); },
        CF: {
            ind: ind, yOf: function (p) { return 300 - p; }, fmtPrice: String, fmtVol: String, hexA: function () { return 'x'; }, sideBars: sbx.sideBars,
            S: function (k) { return k === 'bidask' ? { label: label, lines: false, font: 10, textA: 80, qty: false, style: 'dotted' } : cfg[k]; }
        }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('flow.js'), 'function paintBidAsk(', '// share of resting bid liquidity') + '\nthis.paint = paintBidAsk;', ctx);
    var fake = { setLineDash: function () {}, beginPath: function () {}, moveTo: function () {}, lineTo: function () {}, stroke: function () {} };
    ctx.paint(fake, 400, 300);
    return xs;
}

test('최우선 호가선: labels in the chart keep clear of the side bars drawn on their own side only', function () {
    var on = { depth: true }, left = { depth: { bars: true, side: 'left', barW: 15 } }, right = { depth: { bars: true, side: 'right', barW: 15 } };
    assert.deepEqual(bidAskXs('right', on, right), [332, 332], 'right labels inside the right bars (400 - 60 - 8)');
    assert.deepEqual(bidAskXs('right', on, left), [394, 394], 'bars on the left do not push the right labels in');
    assert.deepEqual(bidAskXs('left', on, left), [68, 68], 'left labels sit past the left bars, not on them');
    assert.deepEqual(bidAskXs('left', on, right), [6, 6]);
    assert.deepEqual(bidAskXs('left', on, { depth: { bars: false, side: 'left', barW: 15 } }, {}), [6, 6], 'no bars, no walls drawn: at the edge');
    assert.deepEqual(bidAskXs('left', on, { depth: { bars: false, side: 'left', barW: 15 } }), [68, 68], 'the bars off, the walls drawn: past the walls');
    assert.deepEqual(bidAskXs('right', {}, right), [394, 394], 'depth off');
    assert.deepEqual(bidAskXs('right', on, right, {}), [394, 394], 'on, but no bar drawn yet: at the edge');
    var both = { depth: { bars: true, side: 'right', barW: 15 }, liqmap: { side: 'right', barW: 25 }, vp: { side: 'left', width: 20 } };
    var all = { depth: true, liqmap: true, vp: true };
    assert.deepEqual(bidAskXs('right', all, both), [292, 292], 'the widest bars on that side: 예상 청산맵 (400 - 100 - 8)');
    assert.deepEqual(bidAskXs('left', all, both), [88, 88], '매물대 on the left (80 + 8)');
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

// chart.js sideBars with the indicators and settings given; each bar set on drew its full width on the last paint,
// unless `drawn` says what it drew
function sideBars(ind, cfg, w, drawn) {
    var ctx = { ind: ind, S: function (k) { return cfg[k]; } };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('chart.js'), '// The strips the side bars take', 'function legendHit(') + '\nthis.sb = sideBars;', ctx);
    ['depth', 'liqmap', 'vp'].forEach(function (k) {
        var full = cfg[k] ? w * (k === 'vp' ? cfg[k].width : cfg[k].barW) / 100 : 0;
        ctx.sideDrew(k, drawn ? drawn[k] || 0 : full);
    });
    return JSON.parse(JSON.stringify(ctx.sb(w)));
}

test('side bars: the strips the depth, liquidation-map and volume-profile bars take, on the edge each is set to', function () {
    var cfg = { depth: { bars: true, side: 'left', barW: 15 }, liqmap: { side: 'right', barW: 14 }, vp: { side: 'left', width: 20 } };
    assert.deepEqual(sideBars({ depth: true, liqmap: true, vp: true }, cfg, 400), { l: 88, r: 64 });
    assert.deepEqual(sideBars({ depth: true }, { depth: { bars: false, side: 'left', barW: 15 } }, 400), { l: 68, r: 0 }, 'walls only: the strip the walls drew');
    assert.deepEqual(sideBars({ depth: true }, { depth: { bars: false, side: 'left', barW: 15 } }, 400, {}), { l: 0, r: 0 }, 'no wall drawn: none');
    assert.deepEqual(sideBars({ depth: true, liqmap: true, vp: true }, cfg, 400, { liqmap: 56, depth: 60, vp: 80 }).l, 88);
    assert.deepEqual(sideBars({ vp: true }, { vp: { side: 'left', width: 14 } }, 400), { l: 64, r: 0 }, '매물대 on its default left');
    assert.deepEqual(sideBars({}, cfg, 400), { l: 0, r: 0 });
    assert.deepEqual(sideBars({ depth: true, liqmap: true, vp: true }, cfg, 400, {}), { l: 0, r: 0 }, 'on, but no bar drawn yet: no strip');
    assert.deepEqual(sideBars({ depth: true, liqmap: true, vp: true }, cfg, 400, { liqmap: 56 }), { l: 0, r: 64 }, 'only the drawn one');
});

// 주요 레벨 (signals.js lvPaint) names in the chart: the x of each name drawn, with the side bars given
function levelXs(pos, sb) {
    var xs = [], cfg = { day: true, week: false, dopen: false, wopen: false, labels: true, lpos: pos, style: 'dashed', cDay: '#8FA3BF', cWeek: '#D4A853' };
    var ctx = {
        lv: { d: { prev: { h: 110, l: 90, t: 0 }, cur: { o: 100, t: 0 } } },
        CF: {
            S: function () { return cfg; }, yOf: function (p) { return 300 - p * 2; }, xOf: function () { return 0; }, hexA: function () { return 'x'; },
            C: { halo: 'h', light: false }, sideBars: function () { return sb; }
        }
    };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('signals.js'), 'function lvList(', 'function lvLegend(') + '\nthis.paint = lvPaint;', ctx);
    var nop = function () {};
    ctx.paint({ createLinearGradient: function () { return { addColorStop: nop }; }, setLineDash: nop, beginPath: nop, moveTo: nop, lineTo: nop, stroke: nop,
        strokeText: nop, measureText: function (t) { return { width: t.length * 6 }; }, fillText: function (t, x) { xs.push(x); } }, 400, 300);
    return xs;
}

test('주요 레벨: names in the chart keep clear of the side bars on whichever edge they are', function () {
    assert.deepEqual(levelXs('left', { l: 0, r: 0 }), [6, 6], 'no bars: at the left edge');
    assert.deepEqual(levelXs('left', { l: 64, r: 0 }), [68, 68], '매물대 on the left: past its bars, not on them');
    assert.deepEqual(levelXs('right', { l: 0, r: 64 }), [318, 318], 'right bars: inside them (400 - 64 - 18)');
    assert.deepEqual(levelXs('right', { l: 64, r: 0 }), [376, 376], 'left bars do not push the right names in (400 - 6 - 18)');
});

test('자동 분석: labels slide only within the part the side bars leave free, on either edge', function () {
    var ctx = { CF: { onCandle: function () { return false; } } };
    vm.createContext(ctx);
    vm.runInContext(cut(load.read('analysis.js'), '// Reuse chart.js frame-cached candle', 'function word(') + '\nthis.spot = spot; this.setFree = function (f) { free = f; };', ctx);
    assert.equal(ctx.spot(20, 100, 0, 400, 'left', 400), 4, 'no bars');
    ctx.setFree({ l: 64, r: 400 });
    assert.equal(ctx.spot(20, 100, 0, 400, 'left', 400), 66, 'past the left bars');
    ctx.setFree({ l: 0, r: 336 });
    assert.equal(ctx.spot(20, 100, 0, 400, 'right', 400), 314, 'inside the right bars');
    assert.equal(ctx.spot(20, 100, 330, 400, 'right', 400), null, 'no room left beside the bars: left out');
});

test('고정 범위 매물대: the range box is the theme\'s accent, not a fixed blue (other themes have their own accent)', function () {
    var src = cut(load.read('chart.js'), 'function paintFrvp(', '// ---- tools added in 1.22');
    assert.ok(!/rgba\(41,\s*98,\s*255/.test(src), 'no fixed blue');
    assert.ok(/fillStyle = hexA\(C\.accent, 0\.05\)/.test(src) && /strokeStyle = hexA\(C\.accent, 0\.35\)/.test(src), 'box fill and outline from C.accent');
});

test('호가 패널: pulled orders are marked in the theme\'s gold ink (raw yellow is faint on white)', function () {
    var src = load.read('orderflow.js'), at = src.indexOf('// added: the side\'s color, pulled: amber');
    assert.ok(at > 0, 'marker');
    var line = src.slice(src.lastIndexOf('\n', at), at);
    assert.ok(/: \(CF\.C\.goldInk \|\| '#F0B90B'\)/.test(line), line);
});

test('펀딩 · 롱숏 비율: legend colours go through the legend contrast lift (raw yellow was faint on white)', function () {
    var src = cut(load.read('flow.js'), 'function fmtRate(', "name: 'L/S Ratio'");
    var ls = load.read('flow.js'); ls = ls.slice(ls.indexOf("name: 'L/S Ratio'")); ls = ls.slice(0, ls.indexOf('롱숏 비율 · 최근 30일만 있어요'));
    [src, ls].forEach(function (s, i) {
        assert.deepEqual(s.match(/style="color:#[0-9A-F]{6}/gi) || [], [], (i ? 'L/S' : 'funding') + ': no raw legend colour');
    });
    assert.equal((ls.match(/legC\('#/g) || []).length, 3, 'long/short, top traders, takers');
});

test('pane separator: its hover colour follows the theme accent when the theme changes, not the first blue', function () {
    var src = cut(load.read('chart.js'), 'function applyChartCfg(', '// Compact "L" (log)');
    assert.match(src, /separatorHoverColor: hexA\(C\.accent, 0\.35\)/);
});

test('호가 벽: the bar length stays offered with the depth bars off while walls are shown (it sets the walls\' length)', function () {
    var def = flowSchema('depth', 'heat');
    assert.ok(shown(def, { bars: false, walls: 6 }).indexOf('barW') >= 0, 'walls only');
    assert.ok(shown(def, { bars: false, walls: 0 }).indexOf('barW') < 0, 'nothing drawn');
    assert.match(cut(load.read('flow.js'), 'function paintDepth(', '// resting liquidity within'), /len = Math\.max\(6, Math\.min\(1, wl\.v \/ ref\) \* maxW\)/, 'wall length from barW');
});

// one settings schema of signals.js / analysis.js, run on its own
function schemaOf(file, key, end, extra) {
    var defs = {}, ctx = Object.assign({ CF: { defineSettings: function (k, d) { defs[k] = d; }, venue: function () { return 'bn'; } } }, extra || {});
    vm.createContext(ctx);
    vm.runInContext(cut(load.read(file), "CF.defineSettings('" + key + "'", end), ctx);
    return defs[key];
}
function shownAll(def, cfg) {                                           // fields and section headers shown
    var c = {};
    def.fields.forEach(function (f) { if (f.k) c[f.k] = f.def; });
    Object.keys(cfg).forEach(function (k) { c[k] = cfg[k]; });
    return def.fields.filter(function (f) { return !f.showIf || f.showIf(c); }).map(function (f) { return f.k || f.label; });
}

test('소진 마커: the conditions are offered only while 저점 or 고점 소진 is on (투매 does not use them)', function () {
    var def = schemaOf('signals.js', 'exh', 'var exh = {');
    var off = shownAll(def, { low: false, high: false });
    ['조건', 'auto', 'mult', 'range', 'wick', 'len'].forEach(function (k) { assert.ok(off.indexOf(k) < 0, k + ' hidden'); });
    assert.ok(off.indexOf('sc') >= 0 && off.indexOf('tags') >= 0, '투매 and its names stay');
    var on = shownAll(def, { low: true, auto: false });
    ['조건', 'auto', 'mult', 'range', 'wick', 'len'].forEach(function (k) { assert.ok(on.indexOf(k) >= 0, k + ' shown'); });
    assert.ok(shownAll(def, { high: true }).indexOf('mult') < 0, 'the own values only without 자동');
});

test('주요 레벨: the line style and each colour are offered only while a line they change is on', function () {
    var def = schemaOf('signals.js', 'levels', 'var lv = {');
    var opens = shownAll(def, { day: false, week: false, dopen: true, wopen: false });
    assert.ok(opens.indexOf('style') < 0, 'DO and WO are always dotted');
    assert.ok(opens.indexOf('cDay') >= 0 && opens.indexOf('cWeek') < 0, 'DO takes the day colour, nothing the week one');
    var dflt = shownAll(def, {});
    ['style', 'cDay', 'cWeek'].forEach(function (k) { assert.ok(dflt.indexOf(k) >= 0, k + ' with the defaults'); });
    assert.ok(shownAll(def, { day: false, wopen: true }).indexOf('cDay') < 0);
});

test('자동 분석: the name position is offered only while something it places is drawn', function () {
    var def = schemaOf('analysis.js', 'auto', 'var st = {', { CNT: [['0', '끔'], ['1', '1']], STYLE_ONLY_KEYS: {} });
    assert.ok(shownAll(def, { nSR: '0', htf: false, fib: false }).indexOf('pos') < 0, 'only trend lines, blocks and channels: not used');
    assert.ok(shownAll(def, { nSR: '0', htf: false, fib: true }).indexOf('pos') >= 0, 'Fibonacci ratios');
    assert.ok(shownAll(def, { nSR: '0', htf: true, fib: false }).indexOf('pos') >= 0, '큰 흐름 names');
    assert.ok(shownAll(def, {}).indexOf('pos') >= 0, 'defaults');
});
