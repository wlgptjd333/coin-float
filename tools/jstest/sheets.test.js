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

test('the MACD row in the 지표 list shows the periods the chart computes with', function () {
    // S() keeps slow above fast (order.test.js), and the engine reads S() as is: the row shows the same numbers
    var cfg = { macd: { fast: 12, slow: 26, signal: 9 }, boll: { period: 20, mult: 2 }, rsi: { period: 14 }, vwap: { anchor: 'day' },
        st: { period: 10, factor: 3 }, ma: { lines: [] }, ema: { lines: [] } };
    var s = run(cut(load.read('chart_sheets.js'), 'function indSpecs(', 'var indQ = '), { S: function (k) { return cfg[k]; }, Math: Math, String: String });
    assert.match(load.read('chart.js'), /P\.fast = m\.fast; P\.slow = m\.slow;/);
    assert.equal(s.indSpecs().basic.filter(function (x) { return x[2] === 'macd'; })[0][1], '12 · 26 · 9');
    cfg.macd = { fast: 30, slow: 31, signal: 9 };
    assert.equal(s.indSpecs().basic.filter(function (x) { return x[2] === 'macd'; })[0][1], '30 · 31 · 9');
});

// chart_drsheet.js on a fake page: elements keep their children's handlers by selector, openSheet keeps the rows it got
function fakeEl(tag) {
    var parts = {};
    return {
        tagName: tag, className: '', style: {}, innerHTML: '', textContent: '', children: [], scrollTop: 0,
        classList: { add: function () {}, remove: function () {}, contains: function () { return false; } },
        appendChild: function (c) { this.children.push(c); return c; },
        querySelector: function (q) { return parts[q] || (parts[q] = fakeEl('part')); },
        querySelectorAll: function (q) {               // the ◀ ▶ time steppers of a 좌표 row
            if (q !== '[data-dt]' || this.innerHTML.indexOf('data-dt') < 0) return [];
            return this._dt || (this._dt = [-1, 1].map(function (v) { var b = fakeEl('button'); b.getAttribute = function () { return String(v); }; return b; }));
        }
    };
}
function drSheet(list, iv, extra) {
    var calls = { rail: 0, bar: 0, closed: 0, saves: [] }, opened = [];
    var DR = { list: list, sel: null, save: function () { calls.saves.push(JSON.stringify(DR.list)); }, redraw: function () {} };
    var ivGroup = function () { var u = iv.slice(-1); return u === 'm' ? 'm' : u === 'h' ? 'h' : u === 'd' ? 'd' : 'w'; };
    var CF = {
        C: { down: '#f00' }, LS: { get: function (k, d) { return d; }, set: function () {} },
        fmtPrice: String, logicalOfTime: Number, precision: function () { return 2; }, symbol: function () { return 'BTCUSDT'; },
        openSheet: function (t, rows) { opened.push(rows); }, closeSheet: function () { calls.closed++; },
        sectionTitle: fakeEl, noteRow: fakeEl, colorStrip: fakeEl, toast: function () {}, backState: function () {},
        _sheets: { fldRow: fakeEl, swRow: fakeEl, labelHtml: function (t) { return t; }, syncSheetOpen: function () {}, setOnClose: function (fn) { calls.onClose = fn; },
            endSheet: function () { var f = calls.onClose; calls.onClose = null; if (f) f(); } },
        _: {
            $: fakeEl, DR: DR, DR_TPL: {}, STYLE_KEYS: [], FIB_PRESETS: [], isFib: function () { return false; },
            drawingColor: function () { return '#fff'; }, escHtml: String, crosshairTimeFmt: String, TOOL_NAME: {},
            drawingVisible: function (d) { return !d.hide && (!d.vis || d.vis[ivGroup()] !== false); },
            refreshDrBar: function () { calls.bar++; }, refreshRail: function () { calls.rail++; }
        }
    };
    Object.keys(extra || {}).forEach(function (k) { if (k === '_') Object.assign(CF._, extra._); else CF[k] = extra[k]; });
    run(load.read('chart_drsheet.js'), { window: { CF: CF }, document: { createElement: fakeEl }, JSON: JSON, Math: Math, String: String, Object: Object, isFinite: isFinite, setTimeout: setTimeout, requestAnimationFrame: function () {} });
    return { DR: DR, calls: calls, editing: function () { return CF._drsheet.editing(); }, open: function () { CF._drsheet.list(); return opened[opened.length - 1]; }, settings: function (d, tab) { CF._drsheet.open(d, tab); }, text: function (d, isNew) { CF._drsheet.text(d, isNew); } };
}
function hl(id, extra) { return Object.assign({ id: id, type: 'hline', a: { time: 1700000000, price: 100 } }, extra || {}); }

test('a drawing switched off for this interval cannot be selected from the drawing list', function () {
    // the list shows the newest first
    var s = drSheet([hl(1, { vis: { m: false } }), hl(2)], '15m'), rows = s.open();
    rows[1].onclick();
    assert.equal(s.DR.sel, null, 'off on 1분 ~ 30분: tapping its row selects nothing (its handles would be invisible)');
    assert.equal(s.calls.closed, 0);
    rows[0].onclick();
    assert.equal(s.DR.sel, 2);
    var t = drSheet([hl(1, { vis: { m: false } })], '1h');
    t.open()[0].onclick();
    assert.equal(t.DR.sel, 1, 'on 1h the same drawing is on screen and is selected');
    var u = drSheet([hl(1, { hide: true })], '1h');
    u.open()[0].onclick();
    assert.equal(u.DR.sel, null, 'a hidden one still cannot be selected');
});

test('hiding the selected drawing from the list, or switching it off for this interval, drops its selection bar', function () {
    var d = hl(1), s = drSheet([d], '15m');
    s.DR.sel = 1;
    var rail = s.calls.rail;
    s.open()[0].querySelector('.ey').onclick({ stopPropagation: function () {} });
    assert.equal(d.hide, true);
    assert.equal(s.DR.sel, null, 'the bar\'s 삭제 · colours would act on a drawing no one sees');
    assert.ok(s.calls.rail > rail, 'the rail and the bar are drawn again');
    s.open()[0].querySelector('.ey').onclick({ stopPropagation: function () {} });
    assert.equal(d.hide, undefined);
    // a hidden drawing that is not the selected one leaves the selection alone
    var e = hl(2), f = hl(3), t = drSheet([e, f], '15m');
    t.DR.sel = 3;
    t.open()[1].querySelector('.ey').onclick({ stopPropagation: function () {} });
    assert.equal(t.DR.sel, 3);
    // 보임 tab: off for 1분 ~ 30분 while on 15m, then the sheet closes
    var g = hl(4), u = drSheet([g], '15m');
    u.DR.sel = 4; u.settings(g, 'vis'); g.vis = { m: false }; u.calls.onClose();
    assert.equal(u.DR.sel, null);
    var v = drSheet([hl(5)], '15m'), h5 = v.DR.list[0];
    v.DR.sel = 5; v.settings(h5, 'vis'); h5.vis = { h: false }; v.calls.onClose();
    assert.equal(v.DR.sel, 5, 'off only for hours: still on screen on 15m, still selected');
});

test('locking from the drawing list redraws the selection bar, so its lock shows the new state', function () {
    var d = hl(1), s = drSheet([d], '15m');
    s.DR.sel = 1;
    var rail = s.calls.rail;
    s.open()[0].querySelector('.lk').onclick({ stopPropagation: function () {} });
    assert.equal(d.lock, true);
    assert.ok(s.calls.rail > rail);
});

test('picking a drawing from the list while every drawing is hidden (숨기기) shows them again, so the selection is on screen', function () {
    var s = drSheet([hl(1)], '15m');
    s.DR.hidden = true;
    s.open()[0].onclick();
    assert.equal(s.DR.sel, 1);
    assert.equal(s.DR.hidden, false, 'a selection bar for a drawing no one sees is gone: the drawings are shown again');
});

test('the wiki search left empty gives the sheet its own height and grip back (it stayed full screen)', function () {
    var cls = {}, opened = [];
    var bg = { classList: { add: function (c) { cls[c] = true; }, remove: function (c) { delete cls[c]; }, contains: function (c) { return !!cls[c]; } } };
    var CF = { HELP: {}, openSheet: function (t, rows) { opened.push(rows); }, navRow: fakeEl, noteRow: fakeEl, sectionTitle: fakeEl,
        helpBox: fakeEl, helpTextOf: function (k) { return CF.HELP[k]; } };
    var doc = { createElement: fakeEl, activeElement: null, getElementById: function (id) { return id === 'sheet_bg' ? bg : fakeEl('div'); } };
    run(load.read('help.js'), { window: { CF: CF }, document: doc, String: String, setTimeout: function (fn) { fn(); } });
    CF.openGuide();
    var inp = opened[0][0].querySelector('input');
    inp.value = ''; inp.onfocus();
    assert.equal(bg.classList.contains('find'), true);
    inp.onblur();
    assert.equal(bg.classList.contains('find'), false);
    inp.onfocus(); inp.value = 'rsi'; inp.onblur();
    assert.equal(bg.classList.contains('find'), true, 'with words in it the results keep the full height');
    inp.value = ''; doc.activeElement = inp; inp.onblur();
    assert.equal(bg.classList.contains('find'), true, 'focus came straight back (the box tapped again): stays');
});

test('the 좌표 tab\'s ◀ ▶ step a point to the previous / next candle, also from inside a candle', function () {
    var T = 1700006400, els = {};
    function page(id) { return els[id] || (els[id] = fakeEl(id)); }
    var d = { id: 1, type: 'vline', a: { time: T + 3 * 3600 + 45 * 60, price: 100 } };    // 03:45 (drawn on 15m) on hourly candles
    var s = drSheet([d], '1h', { logicalOfTime: function (t) { return (t - T) / 3600; },
        _: { $: page, timeOfLogical: function (l) { return Math.round(T + l * 3600); } } });
    s.settings(d, 'coords');
    var row = page('sheet').children.filter(function (c) { return c.innerHTML.indexOf('data-dt') >= 0; })[0];
    var steps = row.querySelectorAll('[data-dt]');
    steps[1].onclick();
    assert.equal(d.a.time, T + 4 * 3600, '▶ from 03:45 is 04:00 (it went to 05:00)');
    steps[1].onclick();
    assert.equal(d.a.time, T + 5 * 3600);
    d.a.time = T + 3 * 3600 + 45 * 60; steps[0].onclick();
    assert.equal(d.a.time, T + 3 * 3600, '◀ from 03:45 is 03:00');
    steps[0].onclick();
    assert.equal(d.a.time, T + 2 * 3600);
});

test('the 좌표 tab\'s ▶ never steps an anchored VWAP past the newest candle, where it was drawn nowhere', function () {
    var T = 1700006400, els = {};
    function page(id) { return els[id] || (els[id] = fakeEl(id)); }
    var d = { id: 1, type: 'avwap', a: { time: T + 8 * 3600, price: 100 } };                // on the newest of 9 hourly candles
    var s = drSheet([d], '1h', { logicalOfTime: function (t) { return (t - T) / 3600; }, candles: function () { return new Array(9); },
        _: { $: page, clampN: function (v, a, b) { return Math.max(a, Math.min(b, v)); }, timeOfLogical: function (l) { return Math.round(T + l * 3600); } } });
    s.settings(d, 'coords');
    var steps = page('sheet').children.filter(function (c) { return c.innerHTML.indexOf('data-dt') >= 0; })[0].querySelectorAll('[data-dt]');
    steps[1].onclick();
    assert.equal(d.a.time, T + 8 * 3600, 'stays on the newest candle');
    d.a.time = T; steps[0].onclick();
    assert.equal(d.a.time, T, 'and on the first one going back');
    steps[1].onclick();
    assert.equal(d.a.time, T + 3600);
});

test('a new text note is not put on another coin that came on screen while its sheet was open', function () {
    var sym = 'BTCUSDT', opened = [];
    var s = drSheet([], '1h', { symbol: function () { return sym; }, openSheet: function (t, rows, foot) { opened.push({ rows: rows, foot: foot }); } });
    function write(d, words) {
        s.text(d, true);
        var o = opened[opened.length - 1];
        o.rows[0].querySelector('textarea').value = words;
        return o.foot.querySelector('.ok');
    }
    var ok = write({ id: 7, type: 'text', a: { time: 1, price: 90000 } }, 'BTC memo');
    sym = 'ETHUSDT';
    ok.onclick();
    assert.deepEqual(s.DR.list, [], 'the BTC note (at a BTC price) was added to ETH\'s drawings');
    write({ id: 8, type: 'text', a: { time: 1, price: 3000 } }, 'ETH memo').onclick();
    assert.deepEqual(s.DR.list.map(function (d) { return d.text; }), ['ETH memo'], 'a note on the coin it was made on still goes in');
});

test('an edited text note is saved on its own coin when another coin came on screen while its sheet was open', function () {
    var sym = 'BTCUSDT', opened = [], store = { 'dr.BTCUSDT': [{ id: 3, type: 'text', text: 'old', a: { time: 1, price: 90000 } }] };
    var LS = { get: function (k, d) { return k in store ? JSON.parse(JSON.stringify(store[k])) : d; }, set: function (k, v) { store[k] = JSON.parse(JSON.stringify(v)); },
        list: function (k) { var v = LS.get(k, null); return Array.isArray(v) ? v : []; } };
    var btc = LS.list('dr.BTCUSDT'), s = drSheet(btc, '1h', { LS: LS, symbol: function () { return sym; }, openSheet: function (t, rows, foot) { opened.push({ rows: rows, foot: foot }); } });
    function edit(d, words) {
        s.text(d, false);
        var o = opened[opened.length - 1];
        o.rows[0].querySelector('textarea').value = words;
        return o.foot.querySelector('.ok');
    }
    var ok = edit(btc[0], 'new');
    sym = 'ETHUSDT'; s.DR.list = [{ id: 3, type: 'text', text: 'eth note', a: { time: 1, price: 3000 } }];   // DR.load() of ETH
    var saves = s.calls.saves.length;
    ok.onclick();
    assert.equal(s.DR.list[0].text, 'eth note', 'ETH\'s note of the same id is untouched');
    assert.equal(s.calls.saves.length, saves, 'ETH\'s list is not saved for a BTC edit');
    assert.equal(store['dr.BTCUSDT'][0].text, 'new', 'the edit is on the BTC note');
    // away and back on BTC before confirming: the list was read again, so the note on screen is another object
    sym = 'BTCUSDT'; btc = s.DR.list = LS.list('dr.BTCUSDT');
    ok = edit(btc[0], 'newer');
    sym = 'ETHUSDT'; s.DR.list = [];
    sym = 'BTCUSDT'; s.DR.list = LS.list('dr.BTCUSDT');
    ok.onclick();
    assert.equal(s.DR.list[0].text, 'newer', 'the note on screen shows the edit');
    assert.equal(JSON.parse(s.calls.saves[s.calls.saves.length - 1])[0].text, 'newer', 'and it is saved');
});

test('the trend-based extension\'s settings have no 뒤집기 switch, which did nothing to it', function () {
    var src = load.read('chart.js');
    assert.match(src, /if \(d\.type === 'fibext' && d\.c\) \{[^}]*\n[^}]*return d\.c\.price \+ \(d\.b\.price - d\.a\.price\) \* lv;/, 'fibPrice: the extension never reads f.rev');
    function names(type) {
        var els = {}, page = function (id) { return els[id] || (els[id] = fakeEl(id)); };
        var d = { id: 1, type: type, a: { time: 1, price: 1 }, b: { time: 2, price: 2 }, c: { time: 3, price: 1.5 },
            fib: { levels: [], one: false, w: 1, ds: 0, ext: 'none', trend: false, bg: false, lvl: 'val', price: true, lpos: 'left', rev: false, log: false } };
        var s = drSheet([d], '1h', { _: { $: page, isFib: function () { return true; }, fibOf: function (x) { return x.fib; } } });
        s.settings(d, 'style');
        return page('sheet').children.map(function (c) { return c.tagName; });
    }
    assert.ok(names('fib').indexOf('뒤집기 (0과 1 바꾸기)') >= 0, 'the retracement keeps it');
    assert.equal(names('fibext').indexOf('뒤집기 (0과 1 바꾸기)'), -1);
    assert.equal(names('fibext').indexOf('1은 첫 번째 점, 0은 두 번째 점이에요.'), -1, 'its 0 is the third point, not the second');
    assert.ok(names('fibext').indexOf('로그 스케일 기준') >= 0, 'log still works on it');
});

test('a sheet that saves when it closes is finished, once, when another sheet replaces it without a close', function () {
    var src = load.read('chart_sheets.js');
    var s = run(cut(src, 'function endSheet(', '// back: where'), { sheetOnClose: null });
    var n = 0;
    s.sheetOnClose = function () { n++; };
    s.endSheet(); s.endSheet();
    assert.equal(n, 1, 'runs once, and is gone after it');
    assert.equal(s.sheetOnClose, null);
    // every way a new sheet takes the place (a plain sheet, a settings sheet) goes through it first
    assert.match(cut(src, 'function openSheet(', 'var bg = $'), /^function openSheet\([^)]*\) \{\n\s+endSheet\(\);/);
    assert.match(cut(src, 'function openSettings(', 'if (settingsKey !== key)'), /if \(!def\) return;\n\s+endSheet\(\);/);
    assert.doesNotMatch(src, /sheetOnClose = null; keepY|settingsKey = null; sheetOnClose = null/, 'no handler is dropped unrun');
});

test('a drawing\'s settings replaced by another drawing\'s are saved first (a ↶ step), not lost', function () {
    var a = hl(1), b = hl(2), s = drSheet([a, b], '15m', { _: { $: function () { return fakeEl('sheet'); } } });
    s.settings(a); a.w = 3;
    assert.equal(s.calls.saves.length, 0);
    s.settings(b);
    assert.equal(s.calls.saves.length, 1, 'the first drawing\'s close ran: saved, and a step of the undo history');
    assert.match(s.calls.saves[0], /"w":3/);
    s.settings(b, 'coords');
    assert.equal(s.calls.saves.length, 1, 'the same drawing drawn again (a tab, a change) is not a close');
    s.calls.onClose();
    assert.equal(s.calls.saves.length, 2);
});

test('a coin switch closes an open drawing settings sheet first, so it saves on its own coin', function () {
    var src = load.read('chart.js'), body = cut(src, 'window.loadSymbol = function', 'var activeHooks');
    assert.ok(body.indexOf('CF._drsheet.editing()) closeSheet();') >= 0 && body.indexOf('CF._drsheet.editing()') < body.indexOf('symbol = next') &&
        body.indexOf('symbol = next') < body.indexOf('DR.load()'), 'closed before the symbol and the drawing list change');
    var d = hl(1), s = drSheet([d], '15m', { _: { $: function () { return fakeEl('sheet'); } } });
    assert.equal(s.editing(), false);
    s.settings(d);
    assert.equal(s.editing(), true);
    s.calls.onClose();
    assert.equal(s.editing(), false);
});

test('the account deletion still waits for the sign-in after its sheet is opened again', function () {
    var src = load.read('cloud.js'), b = cut(src, 'CF.openSheet(\'본인 확인이 필요해요\'', 'function confirmDelete');
    assert.ok(b.indexOf('afterSignIn = wait;') > 0, 'set after the sheet opens: opening it ends the one it replaces, which clears what waits');
});

test('a default change reaches the indicators\' own saved templates too', function () {
    var src = load.read('chart.js'), fn = cut(src, 'function applyDefaultChanges(', '// Boot');
    var store = { cfg: {}, flags: {} }, tpl = { liqmap: [{ n: 'a', v: { count: 6, side: 'left' } }, { n: 'b', v: { count: 9 } }], vol: [{ n: 'c', v: null }] };
    var ctx = run(fn, {
        DEFAULT_CHANGES: [['f1', 'liqmap', 'count', 6]], CFGS: {}, cfgCache: {},
        LS: { get: function (k, d) { return k in store.flags ? store.flags[k] : d; }, set: function (k, v) { store.flags[k] = v; } },
        CF: { _sheets: { IND_SETS: [], cfgTpl: function () { return tpl; } }, markSyncDirty: function () {} }, Object: Object, Array: Array
    });
    ctx.applyDefaultChanges();
    assert.deepEqual(tpl.liqmap[0].v, { side: 'left' }, 'the old default is dropped, so the new one applies');
    assert.deepEqual(tpl.liqmap[1].v, { count: 9 }, 'a value the user picked stays');
    assert.equal(store.flags.cfgTpl, tpl, 'saved');
    assert.equal(store.flags.f1, true);
});

test('numeric field steppers (− / ＋) clamp to bounds and avoid decimal drift', function () {
    var src = load.read('chart_sheets.js');
    var fnSrc = cut(src, 'function labelHtml(', '    } else if (f.t === \'range\') {') + '}\nreturn el;\n}';
    var cfg = { demo: { mult: 0.2 } }, saved = [], rerenders = 0;
    var SCHEMA = { demo: { fields: [{ k: 'mult', t: 'num', label: '배수', min: 0.1, max: 0.4, step: 0.1, def: 0.2 }] } };
    var ctx = run(fnSrc + '\nthis.buildField = buildField;', {
        S: function (k) { return cfg[k]; },
        setCfg: function (k, fk, v) { cfg[k][fk] = v; saved.push(v); },
        SCHEMA: SCHEMA,
        numValue: function (f, n) { return f.step && f.step < 1 ? n : Math.round(n); },
        _: {
            relBounds: function (fs, c, f) { return [f.min, f.max]; },
            clampN: function (v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
        },
        document: { createElement: fakeEl },
        parseFloat: parseFloat, isFinite: isFinite, Math: Math
    });
    var el = ctx.buildField('demo', SCHEMA.demo.fields[0], function () { rerenders++; });
    var inp = el.querySelector('input'); inp.value = '0.2';
    el.querySelector('.ns-u').onclick();
    assert.equal(cfg.demo.mult, 0.3, '0.2 + 0.1 = 0.3 without 0.30000000000000004 drift');
    el.querySelector('.ns-u').onclick();
    el.querySelector('.ns-u').onclick();
    assert.equal(cfg.demo.mult, 0.4, 'clamps at max');
    el.querySelector('.ns-d').onclick();
    el.querySelector('.ns-d').onclick();
    el.querySelector('.ns-d').onclick();
    el.querySelector('.ns-d').onclick();
    assert.equal(cfg.demo.mult, 0.1, 'clamps at min');
    assert.equal(rerenders, 0, 'untied field does not trigger full rerender');
});
