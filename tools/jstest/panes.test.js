// The lower panes of chart.js (layout, heights, folding) on a fake chart engine that adds and drops panes like
// Lightweight Charts v5: a pane goes when its last series is removed, and a new one starts with default scale options.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function cut(src, start, end) {
    var a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found in chart.js: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
function fakeChart(H) {
    var panes = [], seq = 0;
    function newPane() { return { series: [], sf: 1, scales: {} }; }
    panes.push(newPane());
    function scaleApi(pn, id) {
        var o = function () { return pn.scales[id] || (pn.scales[id] = { autoScale: true, scaleMargins: { top: 0.2, bottom: 0.1 }, visible: id === 'right' }); };
        return { options: function () { return o(); }, applyOptions: function (x) { Object.assign(o(), x); }, setAutoScale: function (a) { o().autoScale = a; },
            getVisibleRange: function () { return o().range || { from: 0, to: 1 }; }, setVisibleRange: function (r) { o().autoScale = false; o().range = r; } };
    }
    return {
        _panes: panes,
        addSeries: function (type, opts, p) {
            p = p || 0;
            while (panes.length <= p) panes.push(newPane());
            var pn = panes[p], se = { id: ++seq, type: type, opts: Object.assign({ priceScaleId: 'right', visible: true, lastValueVisible: true }, opts), pane: pn };
            se.options = function () { return se.opts; };
            se.applyOptions = function (x) { Object.assign(se.opts, x); };
            se.priceScale = function () { return scaleApi(se.pane, se.opts.priceScaleId); };
            se.setData = se.update = se.attachPrimitive = se.removePriceLine = function () {};
            se.createPriceLine = function () { return {}; };
            pn.series.push(se);
            return se;
        },
        removeSeries: function (se) {
            var pn = se.pane, i = pn.series.indexOf(se); if (i < 0) throw new Error('removed twice');
            pn.series.splice(i, 1);
            var pi = panes.indexOf(pn);
            if (pi > 0 && !pn.series.length) panes.splice(pi, 1);
        },
        panes: function () {
            var tot = panes.reduce(function (s, p) { return s + p.sf; }, 0);
            return panes.map(function (pn) {
                return { getStretchFactor: function () { return pn.sf; }, setStretchFactor: function (f) { pn.sf = f; },
                    getHTMLElement: function () { return { getBoundingClientRect: function () { return { top: 0, height: H * pn.sf / tot }; } }; } };
            });
        },
        priceScale: function (id, p) { return scaleApi(panes[p || 0], id); },
        timeScale: function () { return { getVisibleLogicalRange: function () { return { from: 0, to: 100 }; } }; }
    };
}
// chart.js from the lower panes to the CVD pane (RSI, MACD and CVD are the real ones; OI and liquidations are one line
// each), plus the pane border drag's end. ind: the indicators that are on.
function panes(ind, store) {
    var H = 700, chart = fakeChart(H), noop = function () {};
    store = store || {};
    var cfg = { chart: { merge: false }, vol: { height: 18 },
        rsi: { period: 14, color: '#A78BFA', width: 1, maOn: true, maColor: '#F7C548', levels: true, ob: 70, os: 30, mid: true, band: true },
        macd: { cMacd: '#2962FF', cSig: '#FF9800', width: 1, hist: true, hist4: true },
        cvd: { color: '#26C6DA', width: 2, delta: true, unit: 'usd', reset: 'none', spot: true, spotColor: '#CBD5E1', spotAxis: 'own', xex: true } };
    var el = function () { return { getBoundingClientRect: function () { return { height: H, top: 0 }; } }; };
    var ctx = {
        chart: chart, LW: { LineSeries: 'line', HistogramSeries: 'hist', PriceScaleMode: { Normal: 0 } }, console: console, Math: Math, JSON: JSON, Object: Object, Date: Date, cfg: cfg,
        S: function (k) { return cfg[k] || {}; },
        LS: { get: function (k, d) { return k in store ? JSON.parse(store[k]) : d; }, set: function (k, v) { store[k] = JSON.stringify(v); } },
        candles: [{ time: 1 }], ind: Object.assign({}, ind), hiddenInd: {}, saveHidden: noop, $: el,
        openSettings: noop, SCHEMA: {}, ungate: noop, scheduleTags: noop, scheduleLegend: noop, redrawLayers: noop, applyAxisW: noop, syncFeatures: noop,
        closeSheet: noop, openSheet: noop, paneTagColor: function () { return '#fff'; }, hexA: function () { return 'rgba(0,0,0,.5)'; }, fmtVol: String, C: { text: '#888' },
        setTimeout: function () { return 0; }, clearTimeout: noop, cancelAnimationFrame: noop, toast: noop, setActivePane: noop,
        document: { body: { classList: { add: noop, remove: noop } } },
        precision: 2, D: { rsi: [], rsiMa: [], macd: [], sig: [], hist: [], cvd: [], delta: [], cvdX: [] }, P: { cvdReset: 'none' },
        pts: function () { return []; }, ptAt: function () { return null; }, liveUpd: noop, histPts: function () { return []; },
        legCol: String, lineInk: String, spot: { vals: null }, spotOn: function () { return true; }, spotCvd: function () { return []; },
        spotMine: function () { return false; }, cvdPeriod: function () { return 0; },
        paneResize: null, paneResizeEndT: 0, paneDragEndT: 0, paneGripTap: { sep: 0, t: 0 },
        paneRowEls: [], chartEl: { clientHeight: H }, fitPaneOverflow: noop, fillPaneValues: noop, lastLegendI: -1
    };
    ctx.applyIndicators = function () { ctx.applySubs(); };
    vm.createContext(ctx);
    var src = load.read('chart.js');
    vm.runInContext(cut(src, '// ---- bottom panes', '// ---- spot CVD') + cut(src, 'function finishPaneResize', 'function makePaneGrip') +
        cut(src, 'var paneTagRoom = {}', 'var openTag = null') +
        '\nthis.__x = { get lay() { return paneLay; }, get vis() { return visGroups; } };', ctx);
    ['oi', 'liq'].forEach(function (k) {
        ctx.SUBS[k] = { create: function (pane, sid) { return { line: chart.addSeries('line', sid ? { priceScaleId: sid } : {}, pane) }; }, style: noop, setData: noop };
    });
    ctx.relayout();
    return {
        ctx: ctx, chart: chart, x: ctx.__x, store: store,
        sf: function () { return chart._panes.map(function (p) { return +p.sf.toFixed(3); }); },
        // a pane border dragged by the user: the engine sets the stretch factors of the two panes on either side of it
        drag: function (top, a, b) { chart._panes[top].sf = a; chart._panes[top + 1].sf = b; }
    };
}

test('the first border drag keeps the panes it did not touch at the height they showed (not the old saved one)', function () {
    var s = panes({ rsi: true, cvd: true, liq: true, macd: true, oi: true });
    assert.deepEqual(s.sf(), [1, 0.3, 0.05, 0.3, 0.3], 'auto heights: RSI, the folded CVD strip, MACD, OI');
    s.drag(3, 0.4, 0.2);                                   // MACD taller, OI shorter
    s.ctx.readPaneHeights();
    s.ctx.ind.macd = false; s.ctx.applySubs();            // anything that rebuilds the panes
    s.ctx.ind.macd = true; s.ctx.applySubs();
    assert.equal(s.x.lay.auto, false);
    assert.equal(s.sf()[1], 0.3, 'RSI was 0.18 (the first layout\'s saved height) after the rebuild');
    assert.equal(s.sf()[3], 0.4); assert.equal(s.sf()[4], 0.2);
});

test('the same through the app\'s own border handle', function () {
    var s = panes({ rsi: true, cvd: true, liq: true, macd: true, oi: true });
    s.ctx.paneResize = { id: 1, topIdx: 3, botIdx: 4, moved: true, raf: 0, g: null, focus: 3 };
    s.drag(3, 0.4, 0.2);
    s.ctx.finishPaneResize({ pointerId: 1 });
    s.ctx.relayout();
    assert.deepEqual(s.sf(), [1, 0.3, 0.05, 0.4, 0.2]);
});

// each line of a pane: V visible or h hidden, then L when its last value shows on the axis
function lines(s, p) { return s.chart._panes[p].series.map(function (se) { return (se.opts.visible ? 'V' : 'h') + (se.opts.lastValueVisible ? 'L' : '-'); }).join(' '); }

test('a folded pane dragged open by its border shows its lines again (the CVD line stayed hidden)', function () {
    var s = panes({ rsi: true, cvd: true, liq: true });
    assert.equal(lines(s, 2), 'h- h- h- h-', 'folded: delta bars, spot CVD, CVD, liquidations hidden');
    var fresh = panes({ rsi: true, cvd: true, liq: true });
    fresh.ctx.paneAct('cvd', 'col');                      // opened from the menu: the pane is rebuilt
    var want = lines(fresh, 2);
    assert.equal(want, 'V- V- VL V-');                 // only the axis owner (CVD) puts its value on the axis
    // the border handle (applyPaneResize): unfold, then the styles, no rebuild
    var g = s.x.vis[1].g; s.ctx.unfold(g); s.ctx.applySubs();
    assert.equal(lines(s, 2), want, 'the CVD line and the liquidation bars were left hidden, the CVD value off the axis');
});

test('a setting that hides a line still hides it after the pane is opened', function () {
    var s = panes({ rsi: true, cvd: true, liq: true });
    s.ctx.cfg.cvd.delta = false;
    s.ctx.applySubs();
    s.ctx.unfold(s.x.vis[1].g); s.ctx.applySubs();
    assert.equal(lines(s, 2), 'h- V- VL V-', 'delta bars off by setting');
});

test('merging every pane into one keeps it open when one of them was open', function () {
    var s = panes({ rsi: true, cvd: true, liq: true, macd: true });
    s.ctx.mergeAllPanes(true);
    assert.equal(s.x.vis.length, 1);
    assert.equal(s.ctx.isCol(s.x.vis[0].g), false, 'RSI and MACD went into the folded CVD strip');
    assert.ok(s.sf()[1] > 0.2, 'a pane of its own height, not a 24 px strip');
    assert.match(lines(s, 1), /V/);
    var f = panes({ cvd: true, liq: true });                 // only folded panes: the merged one stays folded
    f.ctx.mergeAllPanes(true);
    assert.equal(f.ctx.isCol(f.x.vis[0].g), true);
});

test('an indicator switched on while the panes are merged opens the folded pane it goes into', function () {
    // the 기본 profile: one merged pane, folded
    var lay = { groups: [['cvd', 'oi', 'rsi']], main: [], h: { cvd: 0.22, oi: 0.22, rsi: 0.22 }, col: { cvd: true, oi: true, rsi: true }, mainH: 1 };
    var s = panes({ cvd: true, rsi: true }, { paneLay: JSON.stringify(lay) });
    s.ctx.cfg.chart.merge = true;
    assert.equal(s.ctx.isCol(s.x.vis[0].g), true);
    s.ctx.ind.macd = true; s.ctx.applySubs();
    assert.deepEqual(s.x.lay.groups[0], ['cvd', 'oi', 'rsi', 'macd']);
    assert.equal(s.ctx.isCol(s.x.vis[0].g), false, 'MACD went into the folded strip, its lines hidden');
    assert.match(lines(s, 1), /V/);
});

test('an indicator taken out of a folded pane does not take the fold along', function () {
    var s = panes({ rsi: true, cvd: true, liq: true });
    assert.equal(s.ctx.isCol(s.x.vis[1].g), true, 'CVD and liquidations start folded');
    s.ctx.paneMoveTo('cvd', { gap: 2 });                  // dragged out below: a pane of its own
    assert.equal(s.x.vis.map(function (v) { return v.keys.join(); }).join(' | '), 'rsi | liq | cvd');
    assert.equal(s.ctx.isCol(s.x.vis[2].g), false, 'the new CVD pane was a folded strip');
    assert.equal(s.ctx.isCol(s.x.vis[1].g), true, 'the pane it left stays folded');
    s.ctx.paneAct('liq', 'main');                         // onto the candles, then back into a pane of its own
    assert.equal(s.x.lay.col.liq, undefined);
    s.ctx.paneAct('liq', 'split');
    assert.equal(s.ctx.isCol(s.x.vis[s.x.vis.length - 1].g), false, 'liquidations came back folded');
});

test('a CVD setting change leaves the spot line\'s scale where the name row put it', function () {
    var s = panes({ cvd: true });
    s.ctx.paneAct('cvd', 'col');                          // open the pane: it has a name row now
    s.ctx.paneRowEls = [{ getAttribute: function () { return '1'; } }];
    s.ctx.fitPaneTags();                                  // as after the rebuild
    var spot = s.chart._panes[1].scales.cvd_spot;
    assert.equal(spot.scaleMargins.top, 0.06);
    s.ctx.cfg.cvd.width = 3; s.ctx.applySubs();           // the ⚙ sheet
    assert.equal(spot.scaleMargins.top, 0.06, 'the spot line\'s scale went back to 0.1 at the top until the next rebuild');
});

test('the eye hides one indicator of a shared pane: its place stays, the axis goes to the next one', function () {
    var s = panes({ cvd: true, oi: true, rsi: true }, { paneLay: JSON.stringify({ groups: [['cvd', 'oi', 'rsi']], main: [], h: {}, col: {}, mainH: 1, auto: true }) });
    s.ctx.setHid('cvd', true);
    assert.equal(s.ctx.ind.cvd, false, 'off, so nothing is asked for it');
    assert.deepEqual(Array.from(s.x.vis[0].keys), ['cvd', 'oi', 'rsi'], 'the names keep their order');
    assert.ok(!s.ctx.subLive.cvd);
    assert.equal(s.ctx.subLive.oi.line.opts.priceScaleId, 'right');
    s.ctx.setHid('cvd', false);
    assert.equal(s.ctx.subLive.cvd.line.opts.priceScaleId, 'right');
    assert.equal(s.ctx.subLive.oi.line.opts.priceScaleId, 'm_oi');
});

test('with everything in a pane hidden only its name row is left, and it comes back at its height', function () {
    var s = panes({ rsi: true }, { paneLay: JSON.stringify({ groups: [['rsi']], main: [], h: {}, col: {}, mainH: 1, auto: true }) });
    var was = s.sf();
    s.ctx.setHid('rsi', true);
    assert.equal(s.chart._panes.length, 2, 'the pane is still there');
    assert.ok(s.sf()[1] < 0.05, 'one row tall');
    s.ctx.setHid('rsi', false);
    assert.deepEqual(s.sf(), was);
    assert.equal(s.chart._panes[1].series.filter(function (x) { return !x.opts.visible; }).length, 0, 'the unseen line is gone');
});

test('a shared pane: only the axis owner puts its value on the axis, and the futures and spot CVD use one height', function () {
    var s = panes({ cvd: true, oi: true, rsi: true }, { paneLay: JSON.stringify({ groups: [['cvd', 'oi', 'rsi']], main: [], h: {}, col: {}, mainH: 1, auto: true }) });
    var on = s.chart._panes[1].series.filter(function (x) { return x.opts.lastValueVisible; });
    assert.deepEqual(on.map(function (x) { return x.opts.priceScaleId; }), ['right']);
    s.ctx.paneRowEls = [{ getAttribute: function () { return '1'; } }];
    s.ctx.paneTagRoom = {}; s.ctx.fitPaneTags();
    var sc = s.chart._panes[1].scales;
    assert.deepEqual(Object.assign({}, sc.cvd_spot.scaleMargins), Object.assign({}, sc.right.scaleMargins));
    assert.ok(sc.right.scaleMargins.top > 0.06, 'the name row is clear of the lines');
    assert.equal(s.ctx.subLive.cvd.line.opts.lineWidth, 1.25);
});
