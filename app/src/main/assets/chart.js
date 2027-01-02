(function () {
'use strict';

// =====================================================================================================
// Constants & small helpers
// =====================================================================================================
var C = { up: '#0ECB81', down: '#F6465D', bg: '#131722', grid: '#1E222D', text: '#848E9C', border: '#2A2E39', accent: '#2962FF', gold: '#F0B90B' };
var INTERVALS = [
    // labels in plain Korean (design principle 5): 15분 reads at a glance where 15m needs a trader's habit
    ['1m', '1분', 60], ['3m', '3분', 180], ['5m', '5분', 300], ['15m', '15분', 900], ['30m', '30분', 1800],
    ['1h', '1시간', 3600], ['2h', '2시간', 7200], ['4h', '4시간', 14400], ['6h', '6시간', 21600], ['8h', '8시간', 28800], ['12h', '12시간', 43200],
    ['1d', '1일', 86400], ['3d', '3일', 259200], ['1w', '1주', 604800], ['1M', '1달', 2592000]
];
var SEC = {}; INTERVALS.forEach(function (i) { SEC[i[0]] = i[2]; });
function intervalLabel(iv) { for (var i = 0; i < INTERVALS.length; i++) if (INTERVALS[i][0] === iv) return INTERVALS[i][1] + '봉'; return iv; }
var REST = 'https://fapi.binance.com/fapi/v1/klines';
// Hyperliquid symbols carry a prefix: "HL-BTC", "HL-XYZ-TSLA" (incl. its stock and commodity markets). The order-flow
// features read Binance only.
var HL_INFO = 'https://api.hyperliquid.xyz/info', HL_WS = 'wss://api.hyperliquid.xyz/ws';
var HL_IV = { '1m': 1, '3m': 1, '5m': 1, '15m': 1, '30m': 1, '1h': 1, '2h': 1, '4h': 1, '8h': 1, '12h': 1, '1d': 1, '3d': 1, '1w': 1, '1M': 1 };
function venueOf(sym) { return /^HL-/.test(sym) ? 'hl' : 'bn'; }
var MAX_BARS = 20000;                // history kept in memory: zooming out keeps loading older pages up to this
var PAGE = 1500;                     // candles per history request (the exchange maximum)
// candle width limits in px. 0.08 is ~5,000 candles per phone screen; beyond that every frame gets slow (measured),
// a higher interval shows the same span far cheaper.
var MIN_BAR_SPACING = 0.08, MAX_BAR_SPACING = 50;
// Multiple moving averages: periods are in candles of the current interval. Colors: red, yellow, green, blue, white, purple.
var MA_DEFAULT = [[5, '#F6465D'], [10, '#F0B90B'], [50, '#0ECB81'], [100, '#00BCD4'], [200, '#FFFFFF'], [400, '#B388FF']];
var EMA_DEFAULT = [[20, '#FF9800', true, 1], [50, '#2962FF', true, 1], [200, '#FFFFFF', true, 2]];
var PALETTE = ['#F6465D', '#FF7043', '#F0B90B', '#FFEB3B', '#0ECB81', '#00BCD4', '#2962FF', '#B388FF', '#E040FB', '#FFFFFF', '#B2B5BE', '#787B86'];
var LS = {
    get: function (k, d) { try { var v = localStorage.getItem('cf.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    // a stored list, or [] when what is stored is not one: a settings file or a synced copy from another version can hold
    // anything, and a list read as one (.filter) stopped the whole page at every start
    list: function (k) { var v = LS.get(k, null); return Array.isArray(v) ? v : []; },
    set: function (k, v) { try { localStorage.setItem('cf.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } }
};
function $(id) { return document.getElementById(id); }
function bridge(name, arg) {
    try { if (window.AndroidBridge && typeof window.AndroidBridge[name] === 'function') window.AndroidBridge[name](arg == null ? '' : String(arg)); } catch (e) { /* ignore */ }
}
function pad2(n) { return (n < 10 ? '0' : '') + n; }
// the phone's "remove animations" setting (Android accessibility / prefers-reduced-motion): drawn animations skip to the end
var RM = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
function reducedMotion() { return !!(RM && RM.matches); }

// =====================================================================================================
// Settings store: every indicator (and the chart itself) declares a schema; the same renderer builds each settings
// sheet from it, and only values the user changed are persisted.
// =====================================================================================================
// the price axis digit size is kept per kind of screen (phone vs PC / tablet): settings sync between them, and a size
// picked on a monitor was far too big on a phone
var AXK = window.innerWidth >= 900 ? 'axisFontW' : 'axisFont';
var CFGS = LS.get('cfg', {}); if (!CFGS || typeof CFGS !== 'object') CFGS = {};
var SCHEMA = {}, cfgCache = {}, cfgSaveT = null, HEX = /^#[0-9a-fA-F]{6}$/;
function defineSettings(key, def) { SCHEMA[key] = def; delete cfgCache[key]; }
var HELP = {};                          // key -> explanation shown on the last tab ("설명") of the settings sheet (help.js)
function clampN(v, a, b) { return v < a ? a : v > b ? b : v; }
// a number field's value as it is used: inside its range, and whole where its step is whole (a typed 20.5 as a period
// indexed candles[0.5] and stopped every indicator)
function numValue(f, v) {
    var n = clampN(v, f.min, f.max), st = f.step || 1;
    return st % 1 === 0 ? clampN(Math.round(n), f.min, f.max) : n;
}
var MAX_LINES = 10;
function fixLines(f, v) {
    var src = Array.isArray(v) && v.length ? v.slice(0, MAX_LINES) : f.def;
    return src.map(function (s, i) {
        var d = f.def[i] || { on: true, p: 20, c: PALETTE[i % PALETTE.length], w: 1, t: f.def[0].t };
        s = s || {};
        return {
            on: typeof s.on === 'boolean' ? s.on : d.on !== false,
            p: typeof s.p === 'number' && s.p >= 1 ? Math.min(2000, Math.floor(s.p)) : d.p,
            c: typeof s.c === 'string' && HEX.test(s.c) ? s.c : d.c,
            w: typeof s.w === 'number' ? clampN(Math.round(s.w), 1, 4) : (d.w || 1),
            t: s.t === 'ema' || s.t === 'sma' ? s.t : d.t
        };
    });
}
function fieldValue(f, v) {
    switch (f.t) {
        case 'color': return typeof v === 'string' && HEX.test(v) ? v : f.def;
        case 'bool': return typeof v === 'boolean' ? v : f.def;
        case 'num': case 'range': return typeof v === 'number' && isFinite(v) ? numValue(f, v) : f.def;
        case 'sel': case 'themes': return f.opts.some(function (o) { return o[0] === v; }) ? v : f.def;
        case 'lines': return fixLines(f, v);
    }
    return f.def;
}
function S(key) {
    var c = cfgCache[key]; if (c) return c;
    var saved = CFGS[key] || {}, o = {};
    SCHEMA[key].fields.forEach(function (f) { if (f.k) o[f.k] = fieldValue(f, saved[f.k]); });
    keepOrder(SCHEMA[key].fields, o);
    return (cfgCache[key] = o);
}
// Number fields that must stay above (gt) or below (lt) another field of the same sheet: MACD's slow period above the
// fast one, RSI's oversold level below the overbought one, VWAP's band 2 outside band 1. A value on the wrong side is
// moved just past the other one, so what the sheet shows is what is computed (the MACD engine silently used fast + 1).
// A rule only holds while the other field is shown (band 2 alone may be any width). Band 1 is held below band 2 too, so
// band 1 at its largest still leaves band 2 a value inside its range.
function relBounds(fields, o, f) {
    var lo = f.min, hi = f.max, st = f.step || 1;
    [['gt', 1], ['lt', -1]].forEach(function (r) {
        var other = f[r[0]] && fields.filter(function (g) { return g.k === f[r[0]]; })[0];
        if (!other || (other.showIf && !other.showIf(o)) || typeof o[other.k] !== 'number') return;
        var b = Math.round((o[other.k] + r[1] * st) * 1e6) / 1e6;
        if (r[1] > 0) lo = Math.max(lo, b); else hi = Math.min(hi, b);
    });
    lo = Math.min(lo, f.max); hi = Math.max(hi, f.min);
    return [lo, Math.max(lo, hi)];
}
function keepOrder(fields, o) {
    fields.forEach(function (f) {
        if (!f.gt && !f.lt) return;
        var b = relBounds(fields, o, f); o[f.k] = clampN(o[f.k], b[0], b[1]);
    });
}
function saveCfg() { clearTimeout(cfgSaveT); cfgSaveT = setTimeout(function () { cfgSaveT = null; LS.set('cfg', CFGS); }, 250); }
function flushCfg() { if (cfgSaveT) { clearTimeout(cfgSaveT); cfgSaveT = null; LS.set('cfg', CFGS); } }
function setCfg(key, k, v) {
    var o = CFGS[key] || (CFGS[key] = {}); o[k] = v; delete cfgCache[key]; saveCfg();
    if (CF._sheets) CF._sheets.clearCurTpl(key);
    var d = SCHEMA[key]; if (d.onChange) d.onChange(S(key), k);
}
function resetCfg(key) {
    delete CFGS[key]; delete cfgCache[key]; saveCfg();
    if (CF._sheets) CF._sheets.clearCurTpl(key);
    var d = SCHEMA[key]; if (d.onChange) d.onChange(S(key), null);
}

function lineDef(arr, type, width) { return arr.map(function (d) { return { p: d[0], c: d[1], w: d[3] || width || 1, t: type, on: d[2] !== false }; }); }
// the fields newD() reads: only these change the computed values. A colour, width or opacity (a slider dragged) only
// restyles, instead of computing every indicator again over every loaded candle on each frame of the drag
var CALC_FIELDS = { lines: 1, period: 1, mult: 1, fast: 1, slow: 1, signal: 1, oscType: 1, sigType: 1, reset: 1, unit: 1, xex: 1, maOn: 1, maLen: 1, maType: 1, anchor: 1, m1: 1, m2: 1, factor: 1 };
// A switch can still move what the engine reads: a number kept above or below another (keepOrder) follows that other one
// only while it is shown, so 밴드 2 switched on pulls 밴드 1's width under its own. The values the engine reads are
// compared too, or the band stayed at the old width while the sheet showed the new one.
var calcSigLast = '';
function calcSig() {
    return CORE_CALC_KEYS.map(function (key) {
        var c = S(key); return Object.keys(CALC_FIELDS).map(function (f) { return f in c ? JSON.stringify(c[f]) : ''; }).join(',');
    }).join('|');
}
var calcChanged = function (c, k) {
    var sig = calcSig(), calc = k == null || CALC_FIELDS[k] === 1 || sig !== calcSigLast;
    calcSigLast = sig; scheduleRefresh(calc);
};

defineSettings('chart', {
    title: '차트 설정', onChange: function (c, k) { scheduleChartCfg(); if (k == null || k === 'tz') chart.applyOptions({ timeScale: { tickMarkFormatter: tickFmt } }); if (k === 'stats' || k == null) syncStrip(); },
    fields: [
        { t: 'sec', label: '캔들' },
        { k: 'palette', t: 'sel', label: '상승 / 하락 색', def: 'theme', opts: [['theme', '테마 색'], ['gr', '초록 / 빨강'], ['kr', '빨강 / 파랑'], ['cb', '파랑 / 주황'], ['mono', '모노'], ['custom', '직접 지정']] },
        { k: 'up', t: 'color', label: '상승 색', def: '#0ECB81', showIf: function (c) { return c.palette === 'custom'; } },
        { k: 'down', t: 'color', label: '하락 색', def: '#F6465D', showIf: function (c) { return c.palette === 'custom'; } },
        // the line, area and baseline charts draw no candle bodies, and the bar chart draws no hollow ones
        { k: 'hollow', t: 'bool', label: '상승 캔들 속 비우기', def: false, showIf: function () { return chartType === 'candle' || chartType === 'ha'; } },
        { k: 'live', t: 'sel', label: '캔들 갱신 간격', def: 400, opts: [[250, '0.25초'], [400, '0.4초'], [1000, '1초'], [2000, '2초']] },
        { t: 'sec', label: '가격 축 · 이동' },
        { k: 'scale', t: 'sel', label: '스케일', def: 'normal', opts: [['normal', '일반'], ['log', '로그'], ['pct', '퍼센트']] },
        { k: 'vdrag', adv: true, t: 'bool', label: '차트를 위아래로 끌어 가격 이동', def: true },
        { k: 'top', adv: true, t: 'range', label: '위쪽 여백', def: 8, min: 0, max: 40, step: 1, unit: '%' },
        { k: 'bottom', adv: true, t: 'range', label: '아래쪽 여백', def: 20, min: 0, max: 50, step: 1, unit: '%' },
        { k: 'lastLine', t: 'bool', label: '현재가 선 · 라벨', def: true },
        { k: AXK, t: 'range', label: '가격 축 숫자 크기', sub: '축 왼쪽 가장자리를 끌어도 돼요', def: AXK === 'axisFontW' ? 11 : 9, min: 8, max: 16, step: 1, unit: 'px' },
        { t: 'sec', label: '화면' },
        { k: 'theme', t: 'themes', label: '테마', def: 'soft', main: 5, opts: [['auto', 'Auto'], ['soft', 'Soft Dark'], ['paper', 'Paper'], ['night', 'Night'], ['day', 'Daylight'], ['dark', 'Vivid Dark'], ['tokyo', 'Tokyo Night'], ['mocha', 'Catppuccin Mocha'], ['latte', 'Catppuccin Latte'], ['everforest', 'Everforest'], ['kanagawa', 'Kanagawa'], ['black', 'Black'], ['nord', 'Nord'], ['onedark', 'One Dark'], ['gruvbox', 'Gruvbox Dark'], ['dracula', 'Dracula'], ['nightowl', 'Night Owl'], ['ayu', 'Ayu Dark'], ['mirage', 'Ayu Mirage'], ['rosepine', 'Rosé Pine'], ['github', 'GitHub Dark'], ['solarized', 'Solarized Dark'], ['monokai', 'Monokai'],
            ['light', '라이트'], ['ghlight', 'GitHub Light'], ['ayulight', 'Ayu Light'], ['sollight', 'Solarized Light'], ['custom', '직접 지정']] },
        { k: 'tBg', t: 'color', label: '배경 색', def: '#16161E', showIf: function (c) { return c.theme === 'custom'; } },
        { k: 'tAccent', t: 'color', label: '강조 색', def: '#7AA2F7', showIf: function (c) { return c.theme === 'custom'; } },
        { k: 'grid', t: 'sel', label: '격자', def: 'both', opts: [['both', '가로·세로'], ['horz', '가로만'], ['none', '없음']] },
        { k: 'cross', t: 'sel', label: '십자선', def: 'free', opts: [['free', '자유'], ['magnet', '캔들에 붙이기']] },
        { k: 'tz', t: 'sel', label: '시간대', def: 'local', opts: [['local', '휴대폰 시간'], ['utc', 'UTC']] },
        // the separators mark day and week starts, which every candle of 1w and longer already is (not drawn there)
        { k: 'sep', adv: true, t: 'bool', label: '날짜 구분선', def: false, showIf: function () { return curSec() < 604800; } },
        // marked on the highs and lows of the bars, which the line, area and baseline charts do not draw
        { k: 'hilo', t: 'bool', label: '화면 최고가 · 최저가 표시', def: true, showIf: function () { return !isValueType(); } },
        { k: 'markA', adv: true, t: 'range', label: '차트 위 표시 진하기', def: 60, min: 20, max: 100, step: 5, unit: '%' },
        { k: 'stats', t: 'bool', label: '정보 줄 (펀딩비 · 미결제약정 · 거래대금)', def: true },
        { k: 'legend', t: 'sel', label: '상단 수치 표시', def: 'full', opts: [['full', '시세 + 지표'], ['ohlc', '시세만'], ['off', '숨김']] },
        { k: 'legendFold', adv: true, t: 'sel', label: '수치를 접었을 때', def: 'all', opts: [['all', '지표 줄까지 모두 숨김'], ['values', '지표 이름은 남기고 수치만 숨김']], showIf: function (c) { return c.legend === 'full'; } },
        { k: 'lgBack', adv: true, t: 'bool', label: '수치 뒤 어두운 배경', def: true, showIf: function (c) { return c.legend !== 'off'; } },
        { t: 'sec', label: '하단 지표 창' },
        { k: 'merge', t: 'bool', label: '하단 지표를 한 창에 합치기', def: false },
        { k: 'paneNames', t: 'sel', label: '하단 지표 이름', def: 'full', opts: [['full', '이름 + 값'], ['dot', '점만']] }
    ]
});
defineSettings('vol', {
    title: '거래량', onChange: calcChanged,
    fields: [
        { k: 'follow', t: 'bool', label: '캔들 색상 따르기', def: true },
        { k: 'up', t: 'color', label: '상승 거래량 색', def: '#0ECB81', showIf: function (c) { return !c.follow; } },
        { k: 'down', t: 'color', label: '하락 거래량 색', def: '#F6465D', showIf: function (c) { return !c.follow; } },
        { k: 'opacity', t: 'range', label: '진하기', def: 28, min: 10, max: 100, step: 1, unit: '%' },
        { k: 'height', t: 'range', label: '차지하는 높이', def: 13, min: 8, max: 50, step: 1, unit: '%' },
        { t: 'sec', label: '거래량 이동평균' },
        { k: 'maOn', t: 'bool', label: '거래량 이동평균선', def: true },
        { k: 'maLen', t: 'num', label: '기간', def: 20, min: 2, max: 200, step: 1, showIf: function (c) { return c.maOn; } },
        { k: 'maColor', t: 'color', label: '선 색', def: '#2962FF', showIf: function (c) { return c.maOn; } }
    ]
});
defineSettings('ma', {
    title: '이동평균선', onChange: calcChanged,
    fields: [
        { k: 'lines', t: 'lines', def: lineDef(MA_DEFAULT, 'sma'), types: true },
        { k: 'labels', t: 'bool', label: '가격 축에 현재 값 표시', def: false }
    ]
});
defineSettings('ema', {
    title: '지수이동평균선', onChange: calcChanged,
    fields: [{ k: 'lines', t: 'lines', def: lineDef(EMA_DEFAULT, 'ema'), types: false }]
});
defineSettings('boll', {
    title: '볼린저 밴드', onChange: calcChanged,
    fields: [
        { t: 'sec', label: '계산' },
        { k: 'period', t: 'num', label: '기간', def: 20, min: 2, max: 200, step: 1 },
        { k: 'mult', t: 'num', label: '표준편차 배수', def: 2, min: 0.5, max: 5, step: 0.1 },
        { t: 'sec', label: '스타일' },
        { k: 'cBand', t: 'color', label: '상단 · 하단 밴드 색', def: '#2962FF' },
        { k: 'midOn', t: 'bool', label: '중심선 표시', def: true },
        { k: 'cMid', t: 'color', label: '중심선 색', def: '#FF9800', showIf: function (c) { return c.midOn; } },
        { k: 'width', t: 'range', label: '선 두께', def: 1, min: 1, max: 4, step: 1, unit: 'px' },
        { k: 'fill', t: 'bool', label: '밴드 안쪽 채우기', def: true },
        { k: 'fillA', t: 'range', label: '채우기 진하기', def: 10, min: 2, max: 40, step: 1, unit: '%', showIf: function (c) { return c.fill; } }
    ]
});
defineSettings('vp', {
    title: '매물대', onChange: function (c, k) {
        if (k == null || k === 'range' || k === 'rows' || k === 'trades') { vpCache.key = ''; vpCache.base = ''; vpCache.res = null; }
        DR.redraw(); scheduleLegend();
    },
    fields: [
        { k: 'range', t: 'sel', label: '계산 구간', def: 'visible', opts: [['visible', '화면에 보이는 봉'], ['all', '불러온 전체 봉']] },
        { k: 'rows', adv: true, t: 'range', label: '가격 구간 수', def: 48, min: 16, max: 120, step: 4 },
        { k: 'side', t: 'sel', label: '위치', def: 'left', opts: [['left', '왼쪽'], ['right', '오른쪽']] },
        { k: 'width', t: 'range', label: '막대 최대 길이', def: 14, min: 10, max: 50, step: 1, unit: '%' },
        { k: 'opacity', t: 'range', label: '진하기', def: 24, min: 10, max: 80, step: 1, unit: '%' },
        { k: 'split', t: 'bool', label: '매수 · 매도 나눠 보기', def: false },
        { k: 'color', t: 'color', label: '막대 색', def: '#848E9C', showIf: function (c) { return !c.split; } },
        { k: 'va', t: 'bool', label: '가치 영역 강조', def: true },
        { k: 'poc', t: 'bool', label: 'POC 선', def: true },
        { k: 'trades', adv: true, t: 'bool', label: '실제 체결 가격 사용', def: true }
    ]
});
defineSettings('rsi', {
    title: 'RSI', onChange: calcChanged,
    fields: [
        { k: 'period', t: 'num', label: '기간', def: 14, min: 2, max: 100, step: 1 },
        { k: 'color', t: 'color', label: '선 색', def: '#A78BFA' },
        { k: 'width', t: 'range', label: '선 두께', def: 1, min: 1, max: 4, step: 1, unit: 'px' },
        { k: 'levels', t: 'bool', label: '과매수 · 과매도 선', def: true },
        { k: 'ob', t: 'num', label: '과매수 기준', def: 70, min: 50, max: 99, step: 1, showIf: function (c) { return c.levels; } },
        { k: 'os', t: 'num', label: '과매도 기준', def: 30, min: 1, max: 50, step: 1, lt: 'ob', showIf: function (c) { return c.levels; } },
        { k: 'band', t: 'bool', label: '과매수 ~ 과매도 구간 배경', def: true, showIf: function (c) { return c.levels; } },
        { k: 'mid', t: 'bool', label: '50 중심선', def: false },
        { t: 'sec', label: 'RSI 이동평균' },
        { k: 'maOn', t: 'bool', label: 'RSI 이동평균선', def: false },
        { k: 'maType', t: 'sel', label: '종류', def: 'sma', opts: [['sma', 'SMA'], ['ema', 'EMA']], showIf: function (c) { return c.maOn; } },
        { k: 'maLen', t: 'num', label: '기간', def: 14, min: 2, max: 100, step: 1, showIf: function (c) { return c.maOn; } },
        { k: 'maColor', t: 'color', label: '선 색', def: '#F7C548', showIf: function (c) { return c.maOn; } }
    ]
});
defineSettings('macd', {
    title: 'MACD', onChange: calcChanged,
    fields: [
        { t: 'sec', label: '계산' },
        { k: 'fast', t: 'num', label: '단기 EMA', def: 12, min: 2, max: 100, step: 1 },
        { k: 'slow', t: 'num', label: '장기 EMA', def: 26, min: 3, max: 200, step: 1, gt: 'fast' },
        { k: 'signal', t: 'num', label: '시그널', def: 9, min: 2, max: 100, step: 1 },
        { k: 'oscType', t: 'sel', label: 'MACD 이평 종류', def: 'ema', opts: [['ema', 'EMA'], ['sma', 'SMA']] },
        { k: 'sigType', t: 'sel', label: '시그널 이평 종류', def: 'ema', opts: [['ema', 'EMA'], ['sma', 'SMA']] },
        { t: 'sec', label: '스타일' },
        { k: 'cMacd', t: 'color', label: 'MACD 선 색', def: '#2962FF' },
        { k: 'cSig', t: 'color', label: '시그널 선 색', def: '#FF9800' },
        { k: 'width', t: 'range', label: '선 두께', def: 1, min: 1, max: 4, step: 1, unit: 'px' },
        { k: 'hist', t: 'bool', label: '히스토그램 표시', def: true },
        { k: 'hist4', t: 'bool', label: '히스토그램 4색', def: true, showIf: function (c) { return c.hist; } }
    ]
});
defineSettings('vwap', {
    title: 'VWAP', onChange: calcChanged,
    fields: [
        { k: 'anchor', t: 'sel', label: '초기화 기준', def: 'day', opts: [['day', '매일'], ['week', '매주'], ['month', '매월']], optOk: vwResetOk },
        { k: 'color', t: 'color', label: '선 색', def: '#E879F9' },          // soft fuchsia: distinct from blue EMA 50 and cyan Liq Map
        { k: 'width', t: 'range', label: '선 두께', def: 1, min: 1, max: 4, step: 1, unit: 'px' },
        { t: 'sec', label: '표준편차 밴드' },
        { k: 'b1', t: 'bool', label: '밴드 1', def: false },
        { k: 'm1', t: 'num', label: '밴드 1 배수', def: 1, min: 0.1, max: 5, step: 0.1, lt: 'm2', showIf: function (c) { return c.b1; } },
        { k: 'b2', t: 'bool', label: '밴드 2', def: false },
        { k: 'm2', t: 'num', label: '밴드 2 배수', def: 2, min: 0.1, max: 5, step: 0.1, gt: 'm1', showIf: function (c) { return c.b2; } },
        { k: 'bandColor', t: 'color', label: '밴드 색', def: '#4CAF50', showIf: function (c) { return c.b1 || c.b2; } }
    ]
});
defineSettings('st', {
    title: '슈퍼트렌드', onChange: calcChanged,
    fields: [
        { k: 'period', t: 'num', label: 'ATR 기간', def: 10, min: 1, max: 100, step: 1 },
        { k: 'factor', t: 'num', label: '배수', def: 3, min: 0.5, max: 10, step: 0.1 },
        { k: 'up', t: 'color', label: '상승 추세 색', def: '#0ECB81' },
        { k: 'down', t: 'color', label: '하락 추세 색', def: '#F6465D' },
        { k: 'width', t: 'range', label: '선 두께', def: 2, min: 1, max: 4, step: 1, unit: 'px' }
    ]
});
defineSettings('cvd', {
    title: 'CVD · 델타', onChange: calcChanged,
    fields: [
        { k: 'color', t: 'color', label: 'CVD 선 색', def: '#26C6DA' },
        { k: 'width', t: 'range', label: '선 두께', def: 2, min: 1, max: 4, step: 1, unit: 'px' },
        { k: 'delta', t: 'bool', label: '봉별 델타 막대', def: true },
        { k: 'unit', t: 'sel', label: '단위', def: 'usd', opts: [['usd', '금액'], ['coin', '수량']] },
        { k: 'reset', t: 'sel', label: '누적 초기화', def: 'none', opts: [['none', '안 함'], ['day', '매일'], ['week', '매주'], ['month', '매월']], optOk: cvdResetOk },
        { t: 'sec', label: '현물 CVD 비교' },
        { k: 'spot', t: 'bool', label: '바이낸스 현물 CVD 함께 보기', def: true, showIf: function (c) { return c.unit === 'usd'; } },
        { k: 'spotColor', t: 'color', label: '현물 CVD 선 색', def: '#CBD5E1', showIf: function (c) { return c.unit === 'usd' && c.spot; } },
        { k: 'spotAxis', t: 'sel', label: '현물 CVD 세로축', def: 'own', opts: [['own', '따로'], ['shared', '선물과 같은 축']], showIf: function (c) { return c.unit === 'usd' && c.spot; } },
        // the one switch for 합산 is the 거래소 합산 indicator; here only whether CVD takes part, once it is on
        { t: 'sec', label: '거래소 합산', showIf: function () { return !!ind.xex; } },
        { k: 'xex', t: 'bool', label: 'CVD에도 다른 거래소 체결 더하기', def: true, showIf: function () { return !!ind.xex; } }
    ]
});

// =====================================================================================================
// State
// =====================================================================================================
var symbol = 'BTCUSDT';
var interval = normInterval(LS.get('interval', '15m'));
var chartType = LS.get('type', 'candle');                       // candle | ha | line | area
var DEFAULT_IND = {
    vol: true, ma: false, ema: true, boll: false, rsi: true, macd: false,
    cvd: true, oi: false, liq: true, depth: false, heat: false, liqmap: false, vp: false,
    vwap: true, st: false, fp: false, dom: false, xex: false, fund: false, lsr: false, whale: false, cbp: false, dvol: false,
    exh: true, levels: false, auto: false
};
var ind = Object.assign({}, DEFAULT_IND, LS.get('ind', {}));
// indicators that no longer exist (Bitfinex long/short, removed in 1.98) stay out: a stale "on" lit the indicator button
Object.keys(ind).forEach(function (k) { if (!(k in DEFAULT_IND)) delete ind[k]; });
// indicators hidden with the eye in their chart legend row: off, but their row stays (dimmed) to bring them back
var hiddenInd = LS.get('indHidden', {}); if (!hiddenInd || typeof hiddenInd !== 'object') hiddenInd = {};
function saveHidden() { LS.set('indHidden', hiddenInd); }
var railOpen = LS.get('rail', false);
var active = true, immersive = false, started = false;
var precision = 2;

var candles = [];            // { time(sec), open, high, low, close, volume, buy(taker-buy volume) }
var haBars = [];             // heikin-ashi view of candles (same indexes)
var loadSeq = 0, loadingOlder = false, noMoreOlder = false;
var loadedKey = '';         // symbol|interval the candles on screen belong to ('' = none)
var freshAt = 0;            // when the candles were last brought up to date by the exchange (a full answer, a resync, a live candle)
var provisional = false;    // the candles on screen came from the candle cache: the exchange's answer is still on its way

function normInterval(v) { v = String(v || '').trim(); if (SEC[v]) return v; v = v.toLowerCase(); return SEC[v] ? v : '15m'; }
// open time of the candle after the one opening at t (months have different lengths)
function nextOpen(t) {
    if (interval !== '1M') return t + curSec();
    var d = new Date(t * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000;
}
function curSec() { return SEC[interval] || 900; }

// =====================================================================================================
// Formatting
// =====================================================================================================
// The engine calls the price formatter for every axis label, every frame. toLocaleString() with options builds a new
// formatter on each call and was the single biggest cost of a frame (measured), so one formatter per precision is kept.
// Even a kept formatter costs about a microsecond a call, and a frame asks for the same few axis and legend prices over and
// over (the axis ticks stay put while the chart scrolls), so the strings are kept too: the same number gives the same
// text, so the output is exactly what the formatter says. Bounded: cleared at 1,500 strings or a new precision.
var priceFmts = {}, priceMemo = new Map(), priceMemoP = -1;
function fmtPrice(p) {
    if (p == null || isNaN(p)) return '—';
    if (priceMemoP !== precision || priceMemo.size > 1500) { priceMemo.clear(); priceMemoP = precision; }
    var t = p === 0 ? undefined : priceMemo.get(p); if (t !== undefined) return t;   // 0 and -0 share a Map key
    var f = priceFmts[precision] || (priceFmts[precision] = new Intl.NumberFormat('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision }));
    t = f.format(p); if (p !== 0) priceMemo.set(p, t); return t;
}
function fmtVol(v) {
    if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return v.toFixed(2);
}
// date parts in the chosen time zone: the phone's, or UTC (Binance's daily candles open at 00:00 UTC)
function tz(time) {
    var d = new Date(time * 1000), u = S('chart').tz === 'utc';
    return u ? { Y: d.getUTCFullYear(), M: d.getUTCMonth(), D: d.getUTCDate(), h: d.getUTCHours(), m: d.getUTCMinutes(), wd: d.getUTCDay() }
             : { Y: d.getFullYear(), M: d.getMonth(), D: d.getDate(), h: d.getHours(), m: d.getMinutes(), wd: d.getDay() };
}
function tickFmt(time, type) {
    var d = tz(time);
    switch (type) {
        case 0: return String(d.Y);
        case 1: return (d.M + 1) + '월';
        case 2: return d.D + '일' + (d.h || d.m ? ' ' + pad2(d.h) + ':' + pad2(d.m) : '');   // the engine marks days at 00:00 UTC: say when that is locally
        default: return pad2(d.h) + ':' + pad2(d.m);
    }
}
function crosshairTimeFmt(time) {
    var d = tz(time), date = (d.M + 1) + '/' + d.D;
    return curSec() >= 86400 ? d.Y + '/' + date : date + ' ' + pad2(d.h) + ':' + pad2(d.m);
}

// =====================================================================================================
// Chart
// =====================================================================================================
var LW = window.LightweightCharts;
// One visual hierarchy for everything drawn over the candles, so no indicator shouts louder than another: the candles
// at full strength, key lines near the price (trend lines, channels) a step back, context lines (levels, Fibonacci,
// POC, boxes) two steps back, and every label on them one size (600 10px) at one strength.
var TIER = { key: 0.72, ctx: 0.42, label: 0.82 };
// Themes: the page's own dark look plus dark themes built from well-known open palettes (Catppuccin, Tokyo Night, Nord,
// One Dark, Gruvbox, Dracula, Night Owl, Ayu, Rosé Pine, Kanagawa, Everforest, GitHub, Solarized, Monokai: open palettes). Each sets the chart, the panels and sheets (CSS variables) and offers its
// own rising / falling colours. Light themes (light: true) turn the labels drawn on the chart into dark text with a light
// halo: every canvas label takes its colours from C.ink / C.inkDim / C.halo, set in computeColors().
var THEMES = {
    dark: { bg: '#131722', panel: '#1E222D', sheet: '#1C2029', line: '#2A2E39', grid: '#1E222D', text: '#D1D4DC', muted: '#848E9C', accent: '#2962FF', up: '#0ECB81', down: '#F6465D' },
    // softer dark for long sessions: a lifted, slightly warm slate instead of near-black, off-white text and calmer
    // rising / falling colours (less glare than the neon defaults on deep navy)
    // 1.71.1: every value below was chosen by measurement (docs/color-research.md): text APCA Lc ~83, price-axis digits
    // Lc >= 60 (11px numbers), candles Lc 45-55 with equal-ish lightness, the most red-green colour-blind separation the
    // green / red family allows (CIEDE2000 ~15, Blue / Orange ~57) and >= 15 away from the cyan VWAP line
    soft: { bg: '#1A1E26', panel: '#232831', sheet: '#1F232B', line: '#30363F', grid: '#1F242C', text: '#D6DBE3', muted: '#AFB5BC', accent: '#6E8FEF', up: '#27B892', down: '#F57050' },
    // dark room: the least light of all (a near-black neutral grey, not pure black), text kept clearly readable (higher
    // text contrast tired eyes less at night, IEEE Access 2021) and candles a step dimmer. Neutral, not amber: a warm tint
    // only looked like a blue-light filter, shifted every indicator colour, and brings no sleep benefit (Duraccio 2021)
    night: { bg: '#121417', panel: '#1C1F23', sheet: '#171A1D', line: '#2A2E33', grid: '#181B1F', axisLc: 55, textLc: 72, text: '#C7CBD0', muted: '#A9ADB1', accent: '#7F95CC', up: '#05AB86', down: '#E76444' },
    black: { bg: '#000000', panel: '#1E222D', sheet: '#1C2029', line: '#2A2E39', grid: '#171b24', text: '#D1D4DC', muted: '#848E9C', accent: '#2962FF', up: '#0ECB81', down: '#F6465D' },
    mocha: { bg: '#1E1E2E', panel: '#313244', sheet: '#262637', line: '#45475A', grid: '#28283A', text: '#CDD6F4', muted: '#9399B2', accent: '#89B4FA', up: '#A6E3A1', down: '#F38BA8' },
    tokyo: { bg: '#1A1B26', panel: '#24283B', sheet: '#1F2130', line: '#3B4261', grid: '#1F2232', text: '#C0CAF5', muted: '#737AA2', accent: '#7AA2F7', up: '#9ECE6A', down: '#F7768E' },
    nord: { bg: '#2E3440', panel: '#3B4252', sheet: '#343A47', line: '#4C566A', grid: '#353B49', text: '#E5E9F0', muted: '#9AA5B8', accent: '#88C0D0', up: '#A3BE8C', down: '#BF616A' },
    onedark: { bg: '#282C34', panel: '#2F343E', sheet: '#2C313A', line: '#3E4451', grid: '#2E333C', text: '#ABB2BF', muted: '#7F848E', accent: '#61AFEF', up: '#98C379', down: '#E06C75' },
    gruvbox: { bg: '#282828', panel: '#3C3836', sheet: '#32302F', line: '#504945', grid: '#302E2D', text: '#EBDBB2', muted: '#A89984', accent: '#83A598', up: '#B8BB26', down: '#FB4934' },
    dracula: { bg: '#282A36', panel: '#343746', sheet: '#2E303E', line: '#44475A', grid: '#2D2F3C', text: '#F8F8F2', muted: '#8B93B8', accent: '#BD93F9', up: '#50FA7B', down: '#FF5555' },
    nightowl: { bg: '#011627', panel: '#0B2942', sheet: '#071F34', line: '#1D3B53', grid: '#06192B', text: '#D6DEEB', muted: '#7E97AC', accent: '#82AAFF', up: '#22DA6E', down: '#EF5350' },
    ayu: { bg: '#0B0E14', panel: '#131721', sheet: '#0F131A', line: '#1E222A', grid: '#10141B', text: '#BFBDB6', muted: '#6C7380', accent: '#E6B450', up: '#AAD94C', down: '#F07178' },
    mirage: { bg: '#1F2430', panel: '#272D38', sheet: '#232834', line: '#363C4A', grid: '#232835', text: '#CCCAC2', muted: '#8A919E', accent: '#FFCC66', up: '#87D96C', down: '#F28779' },
    rosepine: { bg: '#191724', panel: '#1F1D2E', sheet: '#1C1A29', line: '#26233A', grid: '#1D1B2A', text: '#E0DEF4', muted: '#908CAA', accent: '#C4A7E7', up: '#9CCFD8', down: '#EB6F92' },
    kanagawa: { bg: '#1F1F28', panel: '#2A2A37', sheet: '#252530', line: '#363646', grid: '#24242E', text: '#DCD7BA', muted: '#8A8980', accent: '#7E9CD8', up: '#98BB6C', down: '#E46876' },
    everforest: { bg: '#2D353B', panel: '#343F44', sheet: '#313A3F', line: '#475258', grid: '#323A40', text: '#D3C6AA', muted: '#9DA9A0', accent: '#7FBBB3', up: '#A7C080', down: '#E67E80' },
    github: { bg: '#0D1117', panel: '#161B22', sheet: '#12161D', line: '#30363D', grid: '#141920', text: '#E6EDF3', muted: '#8B949E', accent: '#58A6FF', up: '#3FB950', down: '#F85149' },
    solarized: { bg: '#002B36', panel: '#073642', sheet: '#04313C', line: '#18505E', grid: '#03303B', text: '#93A1A1', muted: '#7A9198', accent: '#268BD2', up: '#859900', down: '#DC322F' },
    monokai: { bg: '#272822', panel: '#3E3D32', sheet: '#33332A', line: '#49483E', grid: '#2E2F28', text: '#F8F8F2', muted: '#9A9785', accent: '#66D9EF', up: '#A6E22E', down: '#F92672' },
    // light without the glare of pure white: an off-white paper tone with ink-like text
    // bright room / daytime: dark text on light wins for small text when the room is lit (Piepenbrock et al. 2013-14);
    // off-white paper instead of pure white keeps the total light (and glare) down
    paper: { light: true, bg: '#F4F1EA', panel: '#EAE6DE', sheet: '#EFECE5', line: '#D6D1C6', grid: '#E8E4DC', text: '#1C1F25', muted: '#575B62', accent: '#2F64CC', up: '#258E6A', down: '#C44323' },
    // outdoors in sunlight: reflections wash out a dark screen, so pure white with the strongest text and candles
    day: { light: true, bg: '#FFFFFF', panel: '#F2F3F5', sheet: '#F7F8FA', line: '#D3D7DE', grid: '#EDEFF2', text: '#0D1015', muted: '#3E4450', accent: '#1F5FD1', up: '#1B8864', down: '#BD3D1B' },
    latte: { light: true, bg: '#EFF1F5', panel: '#E6E9EF', sheet: '#E9ECF1', line: '#CCD0DA', grid: '#E1E4EB', text: '#4C4F69', muted: '#6C6F85', accent: '#1E66F5', up: '#40A02B', down: '#D20F39' },
    light: { light: true, bg: '#FFFFFF', panel: '#F3F4F7', sheet: '#F7F8FA', line: '#E0E3EB', grid: '#F0F3FA', text: '#131722', muted: '#6A6D78', accent: '#2962FF', up: '#089981', down: '#F23645' },
    ghlight: { light: true, bg: '#FFFFFF', panel: '#F6F8FA', sheet: '#F9FAFB', line: '#D0D7DE', grid: '#F2F4F7', text: '#1F2328', muted: '#656D76', accent: '#0969DA', up: '#1A7F37', down: '#CF222E' },
    ayulight: { light: true, bg: '#FCFCFC', panel: '#F0F1F2', sheet: '#F6F7F8', line: '#E2E5E8', grid: '#F2F3F4', text: '#5C6166', muted: '#7D848C', accent: '#FA8D3E', up: '#6CA300', down: '#E65050' },
    sollight: { light: true, bg: '#FDF6E3', panel: '#EEE8D5', sheet: '#F6EFDC', line: '#DDD6C1', grid: '#F3ECD8', text: '#586E75', muted: '#738A90', accent: '#268BD2', up: '#859900', down: '#DC322F' }
};
function mixHex(a, b, t) {
    var p = function (h, i) { return parseInt(h.slice(1 + i * 2, 3 + i * 2), 16); }, out = '#';
    for (var i = 0; i < 3; i++) { var v = Math.round(p(a, i) + (p(b, i) - p(a, i)) * t); out += (v < 16 ? '0' : '') + v.toString(16); }
    return out;
}
function lum(h) { var p = function (i) { return parseInt(h.slice(1 + i * 2, 3 + i * 2), 16) / 255; }; return 0.2126 * p(0) + 0.7152 * p(1) + 0.0722 * p(2); }
function hexOk(h) { return typeof h === 'string' && /^#[0-9a-f]{6}$/i.test(h); }
// "직접 지정": panels, lines and text made from the chosen background. A dark colour gives a dark theme, a light one a
// light theme; a middle grey is pushed to whichever side it is nearer, so the text stays readable
function customTheme(bg, accent) {
    bg = hexOk(bg) ? bg : '#16161E'; accent = hexOk(accent) ? accent : '#7AA2F7';
    var L = lum(bg);
    if (L > 0.36) {
        if (L < 0.62) bg = mixHex(bg, '#FFFFFF', (0.62 - L) / (1 - L));
        return { light: true, bg: bg, panel: mixHex(bg, '#000000', 0.035), sheet: mixHex(bg, '#000000', 0.02), line: mixHex(bg, '#000000', 0.12), grid: mixHex(bg, '#000000', 0.045),
            text: '#1F232C', muted: '#666B78', accent: accent, up: '#089981', down: '#F23645' };
    }
    if (L > 0.22) bg = mixHex(bg, '#000000', 1 - 0.22 / L);
    return { bg: bg, panel: mixHex(bg, '#FFFFFF', 0.07), sheet: mixHex(bg, '#FFFFFF', 0.045), line: mixHex(bg, '#FFFFFF', 0.13), grid: mixHex(bg, '#FFFFFF', 0.045),
        text: '#D1D4DC', muted: '#8C93A1', accent: accent, up: '#0ECB81', down: '#F6465D' };
}
// the theme's display name ("Ayu Dark"), sent to the app with its colours for the app's own theme row
function themeLabel(k) {
    var n = '';
    Object.keys(SCHEMA).forEach(function (s) {
        (SCHEMA[s].fields || []).forEach(function (f) { if (f.t === 'themes') f.opts.forEach(function (o) { if (o[0] === k) n = o[1]; }); });
    });
    return n;
}
// "Auto" follows the phone's dark mode (the app asks Android: its WebView always reports dark), on the web the system's
// colour scheme: dark gives Soft Dark, light gives Paper. Which polarity reads better depends on the room's light.
function sysDark() {
    try { if (window.AndroidBridge && typeof window.AndroidBridge.sysDark === 'function') return window.AndroidBridge.sysDark('') !== '0'; } catch (e) { /* ignore */ }
    try { if (window.matchMedia) return !window.matchMedia('(prefers-color-scheme: light)').matches; } catch (e) { /* ignore */ }
    return true;
}
function themeKey(c) { return c.theme === 'auto' ? (sysDark() ? 'soft' : 'paper') : c.theme; }
function themeOf(c) { return c.theme === 'custom' ? customTheme(c.tBg, c.tAccent) : THEMES[themeKey(c)] || THEMES.dark; }
// colour-blind safe rising / falling: blue and orange stay apart for every kind of colour blindness (simulated dE ~100);
// a darker pair on light themes so both stay readable on white
function cbUp(light) { return light ? '#537BD9' : '#709AFB'; }
function cbDown(light) { return light ? '#CF630D' : '#F3821D'; }
function rgbOf(h) { var n = parseInt(h.slice(1), 16); return (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255); }
// On a light theme a white line (the default EMA 200, a white drawing) would vanish: draw it in the theme's text colour
// and on a dark one it takes the theme's off-white text colour: a pure white EMA 200 was the brightest thing on the chart
function ink(c) { return typeof c === 'string' && /^#(fff|ffffff|e7eaee|e6edf3)$/i.test(c) ? C.ink : lineInk(c); }
// APCA 0.0.98G lightness contrast (|Lc|, 0-106) of a colour on another
function apcaLc(t, b) {
    var y = function (h) { var n = parseInt(h.slice(1), 16), f = function (v) { return Math.pow(v / 255, 2.4); }; return 0.2126729 * f(n >> 16 & 255) + 0.7151522 * f(n >> 8 & 255) + 0.0721750 * f(n & 255); };
    var yt = y(t), yb = y(b); if (yt < 0.022) yt += Math.pow(0.022 - yt, 1.414); if (yb < 0.022) yb += Math.pow(0.022 - yb, 1.414);
    var s = yb > yt ? (Math.pow(yb, 0.56) - Math.pow(yt, 0.57)) * 1.14 : (Math.pow(yb, 0.65) - Math.pow(yt, 0.62)) * 1.14;
    return Math.abs(s) < 0.1 ? 0 : (Math.abs(s) - 0.027) * 100;
}
// A line colour that would sink into the background (the default blue EMA on dark themes measured Lc 27, the yellow MA
// on Paper 25) is lifted, toward white on dark themes and toward black on light ones, just until it reaches Lc 45 (a 1px anti-aliased line reads fainter than its flat colour)
var liftCache = {}, liftBg = '';
// a: the alpha it will be drawn with, so the colour as seen (blended over the background) is what reaches Lc
function liftTo(c, lc, bg, light, a) {
    if (!hexOk(c) || !hexOk(bg)) return c;
    a = a > 0 && a < 1 ? Math.round(a * 100) / 100 : 1;
    var k = c + bg + lc + a, v = liftCache[k]; if (v) return v;
    v = c;
    for (var t = 0.04; t < 0.99 && apcaLc(a < 1 ? mixHex(bg, v, a) : v, bg) < lc; t += 0.04) v = mixHex(c, light ? '#000000' : '#FFFFFF', t);
    return (liftCache[k] = v);
}
function lineInk(c) { return liftTo(c, 45, C.bg, C.light); }
// coloured text drawn on the chart (amounts, level names, legend values): at least Lc 60, the size-11 reading minimum
function txtCol(c, a) { return liftTo(c, 60, C.bg, C.light, a); }
// darken bright accent colours on light themes so small chart tags stay legible over cream / white
function legCol(c) { return txtCol(c); }
// text on a coloured tag: dark on light colours, white on dark ones
function fgOn(c) { return hexOk(c) && apcaLc('#FFFFFF', c) >= apcaLc('#1a1a1a', c) ? '#FFFFFF' : '#1a1a1a'; }
// matches lightweight-charts' price-axis badge contrast (0.199*R + 0.687*G + 0.114*B > 160 -> black, else white)
function contrastFg(c) {
    if (!hexOk(c)) return '#FFFFFF';
    var n = parseInt(c.slice(1), 16), y = 0.199 * (n >> 16 & 255) + 0.687 * (n >> 8 & 255) + 0.114 * (n & 255);
    return y > 160 ? '#000000' : '#FFFFFF';
}
function computeColors() {
    var c = S('chart'), th0 = themeOf(c), light = !!th0.light, th = {};
    if (th0.bg !== liftBg) { liftCache = {}; liftBg = th0.bg; }
    // main text at least Lc 75 on the panels (One Dark's text measured 54, Solarized 44); the palettes stay as published
    for (var tk in th0) th[tk] = th0[tk];
    th.text = liftTo(th0.text, th0.textLc || 75, th0.panel, light);
    C.up = c.palette === 'kr' ? '#F6465D' : c.palette === 'cb' ? cbUp(light) : c.palette === 'mono' ? (light ? '#334155' : '#D8DEE9') : c.palette === 'custom' ? c.up : c.palette === 'theme' ? th.up : '#0ECB81';
    C.down = c.palette === 'kr' ? '#3B82F6' : c.palette === 'cb' ? cbDown(light) : c.palette === 'mono' ? (light ? '#94A3B8' : '#5A6577') : c.palette === 'custom' ? c.down : c.palette === 'theme' ? th.down : '#F6465D';
    C.bg = th.bg; C.grid = th.grid; C.border = th.line;
    C.accent = th.accent;
    C.text = liftTo(th.muted, th.axisLc || 60, th.bg, light);           // price / time axis digits (11px): at least Lc 60 on every theme
    // label colours for everything drawn on the canvases (here and in the add-on files, through CF.C)
    C.light = light; C.panel = th.panel; C.muted = th.muted;
    C.ink = th.text;                                                     // label text
    C.inkDim = mixHex(th.text, th.muted, 0.45);                          // secondary label text (was #B2B5BE)
    C.inkHi = light ? mixHex(th.text, '#000000', 0.35) : '#FFFFFF';       // emphasised text (was white)
    C.halo = hexA(th.bg, 0.9);                                           // outline behind label text, so it reads over candles
    C.tag = hexA(th.panel, 0.92);                                        // background of boxed labels
    C.crossBg = light ? th.text : th.line;                               // crosshair price / time tags
    C.goldInk = liftTo(light ? '#A87A00' : '#F0B90B', 60, th.bg, light);                           // gold text (POC): yellow is too faint on white
    // secondary text in sheets and in the app (on the panel colour, the lightest surface it sits on): Lc 60 as well
    var uiMuted = liftTo(th.muted, 60, th.panel, light);
    var st = document.documentElement.style;
    [['--bg', th.bg], ['--panel', th.panel], ['--sheet', th.sheet], ['--line', th.line], ['--text', th.text], ['--muted', uiMuted], ['--accent', th.accent], ['--up', C.up], ['--down', C.down],
        ['--strong', C.inkHi], ['--dim', C.inkDim], ['--faint', light ? mixHex(th.muted, th.bg, 0.25) : '#5d6574'],
        ['--field', light ? mixHex(th.bg, '#FFFFFF', 0.7) : mixHex(th.bg, '#000000', 0.12)], ['--track', light ? mixHex(th.bg, th.text, 0.22) : '#3A3F4B'],
        ['--fg-rgb', light ? rgbOf(th.text) : '255,255,255'], ['--panel-rgb', rgbOf(th.panel)], ['--line-rgb', rgbOf(th.line)],
        ['--accent-rgb', rgbOf(th.accent)], ['--accent-fg', fgOn(th.accent)], ['--gold', C.goldInk], ['--gold-fg', fgOn(C.goldInk)], ['--up-fg', fgOn(C.up)], ['--down-fg', fgOn(C.down)],
        ['--up-rgb', rgbOf(C.up)], ['--down-rgb', rgbOf(C.down)]]
        .forEach(function (p) { st.setProperty(p[0], p[1]); });
    document.documentElement.classList.toggle('light', light);
    st.colorScheme = light ? 'light' : 'dark';
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', th.bg);
    // the app paints its own header, status bar and tab bar in the same colours
    var tj = JSON.stringify({ bg: th.bg, panel: th.panel, line: th.line, text: th.text, muted: uiMuted, accent: th.accent, strong: C.inkHi, light: light, name: c.theme === 'auto' ? 'Auto · ' + themeLabel(themeKey(c)) : themeLabel(c.theme), pal: c.palette, palName: PAL_NAMES[c.palette] || '', up: C.up, down: C.down });
    if (tj !== sentTheme) { sentTheme = tj; bridge('themeColors', tj); }
}
var sentTheme = '', PAL_NAMES = { theme: '테마 색', gr: '초록 / 빨강', kr: '빨강 / 파랑', cb: '파랑 / 주황', mono: '모노', custom: '직접 지정' };
// (window.openChartSettingsAt is defined in chart_sheets.js)
// the app's 설정 › 상승 · 하락 색 (home, floating window) and this page's candle colours are one choice: the app sends
// its pick here, and this page reports its own in themeColors (pal) so the app follows a change made in the chart
// The price axis is as wide as its widest number: smaller digits, and ticks with only the decimals their step needs
// (97,600 not 97,600.00; the live price label keeps its full precision)
var lastAxisW = '', axisHighW = 0, appliedAxisT = 0, lastUserAxisPx = 0, axDragging = false, curAxisFont = 11;
var lastGripLeft = '', lastGripH = '', lastInsetAw = 0;
var tickSets = [];                       // the prices last numbered on the axes, newest first (see tidyTicks)
function stepDec(st, cap) {
    if (st > 0 && st < 0.5 * Math.pow(10, -cap)) return cap;
    var s = st.toFixed(cap).replace(/0+$/, ''), dot = s.indexOf('.');
    return dot < 0 ? 0 : s.length - dot - 1;
}
function tickNums(ps) {
    if (!ps.length) return ps;
    tickSets.unshift(Array.prototype.slice.call(ps)); if (tickSets.length > 12) tickSets.length = 12;
    var m = 0, st = Infinity;
    for (var i = 0; i < ps.length; i++) { m = Math.max(m, Math.abs(ps[i])); if (i) { var d = Math.abs(ps[i] - ps[i - 1]); if (d > 0) st = Math.min(st, d); } }
    if (m >= 1e6) return ps.map(function (v) { return (v < 0 ? '-' : '') + fmtVol(Math.abs(v)); });
    var dec = isFinite(st) ? stepDec(st, 8) : precision, eps = 0.5 * Math.pow(10, -dec);
    var f = priceFmts[dec] || (priceFmts[dec] = new Intl.NumberFormat('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }));
    return ps.map(function (v) { return f.format(Math.abs(v) < eps ? 0 : v); });
}
// The axis is exactly as wide as its numbers (no empty column on the right): the user picks the digit size (setting or a
// drag on the axis edge) and the width follows it, per coin
var axisCtx = null, AX_FONT = "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif";
function axisNeed(f, pct) {
    axisCtx = axisCtx || document.createElement('canvas').getContext('2d');
    // the percentage scale shows "-12.34%", whatever the coin costs (a 0.00001234 coin left an empty column there)
    var t = pct ? '-00.00%' : candles && candles.length ? fmtPrice(candles[candles.length - 1].close) : '00,000.00';
    // Measure worst-case digit width ('8') plus the engine's own label padding, so proportional digit flicker cannot resize the axis
    var sample = t.replace(/\d/g, '8');
    axisCtx.font = f + 'px ' + AX_FONT;
    return Math.ceil(axisCtx.measureText(sample).width + f * 0.9 + 12);
}
function pctFmt(v) { var d = Math.abs(v) >= 100 ? 1 : 2; if (Math.abs(v) < 0.5 * Math.pow(10, -d)) v = 0; return (v < 0 ? '-' : '') + Math.abs(v).toFixed(d) + '%'; }
function axisFontOf(c) { var f = Math.round(+(c || S('chart'))[AXK]); return isFinite(f) ? Math.max(8, Math.min(16, f)) : 9; }
function applyAxisW(c, live) {
    var f = live || axisFontOf(c), pct = (c || S('chart')).scale === 'pct', mk = f + (pct ? 'p' : '');
    if (!live && mk !== lastUserAxisPx) { axisHighW = 0; lastUserAxisPx = mk; }
    var T = Math.max(axisNeed(f, pct), live ? 0 : axisHighW);
    var k = f + '|' + T;
    if (k === lastAxisW) return; lastAxisW = k; appliedAxisT = T; curAxisFont = f;
    // the percentage scale's own labels and crosshair took the coin's price precision ("1.9400000000%" for a 0.0000123
    // coin), which the engine reserved room for: two decimals are what a percentage needs
    chart.applyOptions({ layout: { fontSize: f }, localization: { tickmarksPriceFormatter: tickNums, percentageFormatter: pctFmt } });
    try { chart.panes().forEach(function (p, i) { chart.priceScale('right', i).applyOptions({ minimumWidth: T }); }); } catch (e) { /* older engine */ }
    requestAnimationFrame(placeAxisGrip);
}
// Ratchet minimumWidth up monotonically if any pane briefly demands a wider axis, preventing 60Hz width/range oscillation
function guardAxisWidth() {
    if (axDragging) return;
    try {
        var aw = chart.priceScale('right', 0).width();
        if (aw > 0 && aw > appliedAxisT) {
            var next = Math.min(180, Math.ceil(aw / 4) * 4);
            if (next > axisHighW) { axisHighW = next; applyAxisW(); }
        }
    } catch (e) { /* older engine */ }
}
function syncRightInset() {
    try {
        guardAxisWidth();
        var aw = chart.priceScale('right', 0).width();
        if (aw > 0 && aw !== lastInsetAw) {
            lastInsetAw = aw;
            var box = $('pane_tags'); if (box) box.style.right = (aw + 2) + 'px';
            var pr = $('pane_resizers'); if (pr) pr.style.setProperty('--ax-r', (aw + 6) + 'px');
            var lg = $('legend'); if (lg) { lg.style.right = (aw + 4) + 'px'; lgDirty = true; }   // narrower: its lines wrap differently
            var tl = $('to_latest'); if (tl) tl.style.right = (aw + 8) + 'px';
            var cw = $('chart_wrap'); if (cw) cw.style.setProperty('--ax-r', (aw + 8) + 'px');
        }
    } catch (e) { /* older engine */ }
}
// a grip on the axis's left edge: drag it (mouse or finger) like the order book panel's edge
var axGrip = null;
function placeAxisGrip() {
    if (!axGrip) {
        axGrip = document.createElement('div'); axGrip.id = 'ax_grip'; $('chart').appendChild(axGrip);
        // dragging left makes the digits (and so the axis) bigger, right smaller: one size step per 6 px
        var x0 = 0, f0 = 10, pid = null, cur = 10;
        axGrip.addEventListener('pointerdown', function (e) {
            if (!e.isPrimary || e.button > 0 || pid != null) return;
            pid = e.pointerId; axDragging = true; axisHighW = 0; x0 = e.clientX; f0 = cur = axisFontOf();
            axGrip.classList.add('drag'); axGrip.setAttribute('data-sz', cur + 'px');
            try { axGrip.setPointerCapture(pid); } catch (er) { /* old */ }
            e.preventDefault(); e.stopPropagation();
        });
        axGrip.addEventListener('pointermove', function (e) {
            if (pid == null || e.pointerId !== pid) return;
            var n = Math.max(8, Math.min(16, f0 + Math.round((x0 - e.clientX) / 6)));
            if (n !== cur) { cur = n; axGrip.setAttribute('data-sz', cur + 'px'); applyAxisW(null, cur); }
        });
        var clearGrip = function () { axGrip.classList.remove('drag'); axGrip.removeAttribute('data-sz'); };
        var end = function (e) { if (pid == null || e.pointerId !== pid) return; pid = null; axDragging = false; clearGrip(); lastAxisW = ''; setCfg('chart', AXK, cur); applyAxisW(); };
        var cancel = function (e) { if (pid == null || e.pointerId !== pid) return; pid = null; axDragging = false; clearGrip(); lastAxisW = ''; applyAxisW(); };
        axGrip.addEventListener('pointerup', end); axGrip.addEventListener('pointercancel', cancel);
    }
    try {
        var pw = chart.paneSize(0).width, th = chart.timeScale().height(), H = $('chart').getBoundingClientRect().height;
        var leftVal = (pw - 12) + 'px', hVal = Math.max(0, H - th) + 'px';
        if (leftVal !== lastGripLeft) { lastGripLeft = leftVal; axGrip.style.left = leftVal; }
        if (hVal !== lastGripH) { lastGripH = hVal; axGrip.style.height = hVal; }
        syncRightInset();
    } catch (e) { /* not laid out yet */ }
}
window.setUpDown = function (k) { if ((k === 'gr' || k === 'kr') && S('chart').palette !== k) setCfg('chart', 'palette', k); };
computeColors();
try {   // web: the system switched light / dark while the page is open
    var schemeMq = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)'), onScheme = function () { if (S('chart').theme === 'auto') scheduleChartCfg(); };
    if (schemeMq) { if (schemeMq.addEventListener) schemeMq.addEventListener('change', onScheme); else if (schemeMq.addListener) schemeMq.addListener(onScheme); }
} catch (e) { /* ignore */ }
var chart = LW.createChart($('chart'), {
    autoSize: true,
    layout: { background: { type: 'solid', color: C.bg }, textColor: C.text, fontSize: 11, attributionLogo: false, panes: { separatorColor: C.border, separatorHoverColor: 'rgba(41,98,255,.35)' } },
    grid: { vertLines: { color: C.grid, visible: S('chart').grid === 'both' }, horzLines: { color: C.grid, visible: S('chart').grid !== 'none' } },
    crosshair: { mode: S('chart').cross === 'magnet' ? LW.CrosshairMode.Magnet : LW.CrosshairMode.Normal, vertLine: { labelBackgroundColor: C.crossBg }, horzLine: { labelBackgroundColor: C.crossBg } },
    rightPriceScale: { borderColor: C.border, scaleMargins: { top: S('chart').top / 100, bottom: S('chart').bottom / 100 } },
    timeScale: { borderColor: C.border, timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: 8, minBarSpacing: MIN_BAR_SPACING, maxBarSpacing: MAX_BAR_SPACING, tickMarkFormatter: tickFmt },
    localization: { timeFormatter: crosshairTimeFmt },
    kineticScroll: { touch: true, mouse: false },
    // touch, like TradingView: a long press shows the crosshair, dragging moves it (instead of the chart), it stays
    // after the finger lifts so the values can be read, and the next tap hides it
    trackingMode: { exitMode: LW.TrackingModeExitMode.OnNextTap },
    handleScale: { axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true }, mouseWheel: true, pinch: true },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: S('chart').vdrag }
});

var PRICE_FMT = { type: 'custom', minMove: 0.01, formatter: fmtPrice };
var candleSeries = chart.addSeries(LW.CandlestickSeries, { upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down, priceFormat: PRICE_FMT });
var lineSeries = chart.addSeries(LW.LineSeries, { color: C.accent, lineWidth: 2, visible: false, priceFormat: PRICE_FMT });
var areaSeries = chart.addSeries(LW.AreaSeries, { lineColor: C.accent, topColor: 'rgba(41,98,255,.35)', bottomColor: 'rgba(41,98,255,0)', lineWidth: 2, visible: false, priceFormat: PRICE_FMT });
var barSeries = chart.addSeries(LW.BarSeries, { upColor: C.up, downColor: C.down, visible: false, priceFormat: PRICE_FMT });
var baseSeries = chart.addSeries(LW.BaselineSeries, { baseValue: { type: 'price', price: 0 }, lineWidth: 2, visible: false, priceFormat: PRICE_FMT });
function isValueType() { return chartType === 'line' || chartType === 'area' || chartType === 'baseline'; }
var volSeries = chart.addSeries(LW.HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: '', lastValueVisible: false, priceLineVisible: false });
volSeries.priceScale().applyOptions({ scaleMargins: { top: 1 - S('vol').height / 100, bottom: 0 } });

// Long averages (200/400) sit far from price; keeping them out of auto-scaling stops them squashing the candles.
function overlayLine(color, width, noScale) {
    return chart.addSeries(LW.LineSeries, {
        color: color, lineWidth: width || 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, visible: false,
        autoscaleInfoProvider: noScale ? function () { return null; } : undefined
    });
}
var maS = MA_DEFAULT.map(function (d) { return overlayLine(d[1], 1, true); });
var emaS = EMA_DEFAULT.map(function (d) { return overlayLine(d[1], 1, true); });
var bUpS = overlayLine('rgba(41,98,255,.9)'), bMidS = overlayLine('rgba(255,152,0,.9)'), bLoS = overlayLine('rgba(41,98,255,.9)');
var vwS = overlayLine('#2962FF', 2, true), vwU1 = overlayLine('#4CAF50', 1, true), vwL1 = overlayLine('#4CAF50', 1, true), vwU2 = overlayLine('#4CAF50', 1, true), vwL2 = overlayLine('#4CAF50', 1, true);
var stS = overlayLine('#0ECB81', 2, true);
var stDrawn = { i: -1, dir: 0 }, vwDrawn = -1;
var volMaS = chart.addSeries(LW.LineSeries, { color: '#2962FF', lineWidth: 1, priceScaleId: '', lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, visible: false, priceFormat: { type: 'volume' } });

function mainSeries() { return chartType === 'line' ? lineSeries : chartType === 'area' ? areaSeries : chartType === 'bar' ? barSeries : chartType === 'baseline' ? baseSeries : candleSeries; }
function barOf(c) { return { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close }; }
// the two bar colors are worked out once per call site, not once per candle (a full rebuild covers up to 20,000)
function volCols() { var v = S('vol'); return [hexA(v.follow ? C.up : v.up, v.opacity / 100), hexA(v.follow ? C.down : v.down, v.opacity / 100)]; }
function volOf(c, k) { var cl = k && k.length === 2 ? k : volCols(); return { time: c.time, value: c.volume, color: c.close >= c.open ? cl[0] : cl[1] }; }

// =====================================================================================================
// Indicators
// =====================================================================================================
var P = {};                                   // calculation parameters, refreshed together with D
var cvdExtra = null;                          // fn(t0, t1, usd) -> other exchanges' delta of [t0, t1), or null where none was recorded
// the line series follow the number of average lines in the settings
function fitPool(pool, n) {
    while (pool.length < n) pool.push(overlayLine('#FFFFFF', 1, true));
    while (pool.length > n) { var se = pool.pop(); try { chart.removeSeries(se); } catch (e) { /* gone */ } }
}
var CVD_RESET_SEC = { day: 86400, week: 604800, month: 28 * 86400 };   // the shortest each period can be
// a reset period no longer than one candle does nothing on this interval, so the sheet does not offer it there
function cvdResetOk(o) { return o[0] === 'none' || CVD_RESET_SEC[o[0]] > curSec(); }
// VWAP the same way: a reset on every candle made the line each candle's own typical price. It has no 안 함, so 매월 stays
// on monthly candles (the longest there is), and a stored period that is too short runs as the next one that is offered.
function vwResetOk(o) { return CVD_RESET_SEC[o[0]] > curSec() || o[0] === 'month'; }
function vwReset(a) { return vwResetOk([a]) ? a : CVD_RESET_SEC.week > curSec() ? 'week' : 'month'; }
function newD() {
    P.ma = S('ma').lines; P.ema = S('ema').lines;
    fitPool(maS, P.ma.length); fitPool(emaS, P.ema.length);
    var b = S('boll'); P.bp = b.period; P.bm = b.mult;
    P.rsi = S('rsi').period;
    var m = S('macd'); P.fast = m.fast; P.slow = m.slow; P.sig = m.signal;
    // A reset that comes on every candle (매일 on daily candles or longer, 매주 on weekly ones) left no running sum: the
    // line was each candle's own delta, swinging from the top of the pane to the bottom. Those candles keep adding up.
    var cv = S('cvd'); P.cvdReset = cvdResetOk([cv.reset]) ? cv.reset : 'none'; P.cvdUsd = cv.unit === 'usd'; P.cvdX = cv.xex && ind.xex && !!cvdExtra;
    var r = S('rsi'); P.rsiMa = r.maOn ? r.maLen : 0; P.rsiMaE = r.maType === 'ema';
    P.oscS = m.oscType === 'sma'; P.sigS = m.sigType === 'sma';
    var vo = S('vol'); P.volMa = vo.maOn ? vo.maLen : 0;
    var vw = S('vwap'); P.vwA = vwReset(vw.anchor); P.vwM1 = vw.m1; P.vwM2 = vw.m2;
    var st = S('st'); P.stLen = st.period; P.stF = st.factor;
    return { cs: [], ma: P.ma.map(function () { return []; }), ema: P.ema.map(function () { return []; }), bMid: [], bUp: [], bLo: [], rsi: [], rsiG: [], rsiL: [], e12: [], e26: [], macd: [], sig: [], hist: [], cvd: [], delta: [], cvdX: [],
        rsiCs: [], rsiMa: [], mcs: [], vcs: [], volMa: [], vwPV: [], vwV: [], vwPV2: [], vw: [], vwU1: [], vwL1: [], vwU2: [], vwL2: [],
        tr: [], atr: [], stFl: [], stFu: [], stDir: [], stUp: [], stDn: [] };
}
var D = newD();

// simple or exponential average of the closes ending at bar i (simple ones use the running sum)
function avgAt(arr, i, p, type) {
    if (i < p - 1) return null;
    if (type === 'ema' && i > 0 && arr[i - 1] != null) return arr[i - 1] + (2 / (p + 1)) * (candles[i].close - arr[i - 1]);
    return (D.cs[i] - (i >= p ? D.cs[i - p] : 0)) / p;
}
var CORE_CALC_KEYS = ['ma', 'ema', 'cvd', 'boll', 'rsi', 'macd', 'vol', 'vwap', 'st'];
function stepInd(i) {
    var close = candles[i].close, k, j;
    D.cs[i] = (i > 0 ? D.cs[i - 1] : 0) + close;
    if (ind.ma !== false) {
        for (k = 0; k < P.ma.length; k++) D.ma[k][i] = P.ma[k].on ? avgAt(D.ma[k], i, P.ma[k].p, P.ma[k].t) : null;
    }
    if (ind.ema !== false) {
        for (k = 0; k < P.ema.length; k++) D.ema[k][i] = P.ema[k].on ? avgAt(D.ema[k], i, P.ema[k].p, P.ema[k].t) : null;
    }
    if (ind.cvd !== false) {
        // order flow: the candle's taker-buy volume against the rest is the bar's delta; its running sum is CVD
        var kc = candles[i];
        D.delta[i] = P.cvdUsd && kc.qv != null ? 2 * kc.qb - kc.qv : 2 * kc.buy - kc.volume;
        // the other exchanges' trades of the same candle (orderflow.js), where they were recorded
        var xd = P.cvdX ? cvdExtra(kc.time, i + 1 < candles.length ? candles[i + 1].time : nextOpen(kc.time), P.cvdUsd) : null;
        D.cvdX[i] = xd != null;
        if (xd != null) D.delta[i] += xd;
        var fresh = i > 0 && P.cvdReset !== 'none' && cvdPeriod(kc.time) !== cvdPeriod(candles[i - 1].time);
        D.cvd[i] = (i > 0 && !fresh ? D.cvd[i - 1] : 0) + D.delta[i];
    }
    if (ind.boll !== false) {
        var bp = P.bp;
        if (i >= bp - 1) {
            var mean = (D.cs[i] - (i >= bp ? D.cs[i - bp] : 0)) / bp, sq = 0;
            for (j = i - bp + 1; j <= i; j++) { var df = candles[j].close - mean; sq += df * df; }
            var sd = Math.sqrt(sq / bp);
            D.bMid[i] = mean; D.bUp[i] = mean + P.bm * sd; D.bLo[i] = mean - P.bm * sd;
        } else { D.bMid[i] = D.bUp[i] = D.bLo[i] = null; }
    }
    if (ind.rsi !== false) {
        var RP = P.rsi;
        if (i === 0) { D.rsiG[0] = 0; D.rsiL[0] = 0; D.rsi[0] = null; }
        else {
            var ch = close - candles[i - 1].close, g = ch > 0 ? ch : 0, l = ch < 0 ? -ch : 0;
            if (i <= RP) { D.rsiG[i] = (D.rsiG[i - 1] * (i - 1) + g) / i; D.rsiL[i] = (D.rsiL[i - 1] * (i - 1) + l) / i; }
            else { D.rsiG[i] = (D.rsiG[i - 1] * (RP - 1) + g) / RP; D.rsiL[i] = (D.rsiL[i - 1] * (RP - 1) + l) / RP; }
            D.rsi[i] = i >= RP ? (D.rsiL[i] === 0 ? 100 : 100 - 100 / (1 + D.rsiG[i] / D.rsiL[i])) : null;
        }
        // RSI-based moving average (TradingView's RSI shows one by default)
        D.rsiCs[i] = (i > 0 ? D.rsiCs[i - 1] : 0) + (D.rsi[i] == null ? 0 : D.rsi[i]);
        var rl = P.rsiMa;
        if (!rl || D.rsi[i] == null || i < RP + rl - 1) D.rsiMa[i] = null;
        else if (P.rsiMaE && D.rsiMa[i - 1] != null) D.rsiMa[i] = D.rsiMa[i - 1] + (2 / (rl + 1)) * (D.rsi[i] - D.rsiMa[i - 1]);
        else D.rsiMa[i] = (D.rsiCs[i] - D.rsiCs[i - rl]) / rl;
    }
    if (ind.macd !== false) {
        var ag = 2 / (P.sig + 1);
        // fast / slow averages like ta.ema (and the EMA lines, the alerts): the first value is the SMA of the first
        // `length` closes. Seeded with the very first close, the line was off for the first ~130 candles loaded (81% at
        // its first point) and its signal crosses fell on other candles than TradingView's.
        var fastV = D.e12[i] = avgAt(D.e12, i, P.fast, P.oscS ? 'sma' : 'ema');
        var slowV = D.e26[i] = avgAt(D.e26, i, P.slow, P.oscS ? 'sma' : 'ema');
        D.macd[i] = i >= P.slow - 1 && fastV != null && slowV != null ? fastV - slowV : null;
        D.mcs[i] = (i > 0 ? D.mcs[i - 1] : 0) + (D.macd[i] == null ? 0 : D.macd[i]);
        if (D.macd[i] == null) { D.sig[i] = null; D.hist[i] = null; }
        else {
            var ps = D.sig[i - 1];
            if (P.sigS) D.sig[i] = i >= P.slow - 1 + P.sig - 1 ? (D.mcs[i] - D.mcs[i - P.sig]) / P.sig : null;
            else D.sig[i] = ps != null ? ps + ag * (D.macd[i] - ps) : i >= P.slow - 1 + P.sig - 1 ? (D.mcs[i] - D.mcs[i - P.sig]) / P.sig : null;
            D.hist[i] = D.sig[i] == null ? null : D.macd[i] - D.sig[i];
        }
    }
    if (ind.vol !== false) {
        // volume moving average
        D.vcs[i] = (i > 0 ? D.vcs[i - 1] : 0) + candles[i].volume;
        var vl = P.volMa; D.volMa[i] = vl && i >= vl - 1 ? (D.vcs[i] - (i >= vl ? D.vcs[i - vl] : 0)) / vl : null;
    }
    if (ind.vwap !== false) stepVwap(i);
    if (ind.st !== false) stepSupertrend(i);
}
function cvdPeriod(t) {
    if (P.cvdReset === 'month') { var d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }
    if (P.cvdReset === 'week') return Math.floor((t / 86400 + 3) / 7);
    return Math.floor(t / 86400);
}
// VWAP anchored to the start of each day / week / month (UTC), with standard-deviation bands
function vwapPeriod(t) {
    if (P.vwA === 'month') { var d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }
    if (P.vwA === 'week') return Math.floor((t / 86400 + 3) / 7);           // weeks start on Monday (1970-01-01 was a Thursday)
    return Math.floor(t / 86400);
}
function stepVwap(i) {
    var k = candles[i], tp = (k.high + k.low + k.close) / 3, v = k.volume;
    var fresh = i === 0 || vwapPeriod(k.time) !== vwapPeriod(candles[i - 1].time);
    D.vwPV[i] = (fresh ? 0 : D.vwPV[i - 1]) + tp * v;
    D.vwV[i] = (fresh ? 0 : D.vwV[i - 1]) + v;
    D.vwPV2[i] = (fresh ? 0 : D.vwPV2[i - 1]) + tp * tp * v;
    var vw = D.vwV[i] > 0 ? D.vwPV[i] / D.vwV[i] : tp, sd = D.vwV[i] > 0 ? Math.sqrt(Math.max(0, D.vwPV2[i] / D.vwV[i] - vw * vw)) : 0;
    D.vw[i] = vw;
    D.vwU1[i] = vw + P.vwM1 * sd; D.vwL1[i] = vw - P.vwM1 * sd;
    D.vwU2[i] = vw + P.vwM2 * sd; D.vwL2[i] = vw - P.vwM2 * sd;
}
// Supertrend (as TradingView's ta.supertrend): ATR by Wilder's smoothing, bands at hl2 ± factor·ATR that only tighten,
// trend flips when the close crosses the active band
function stepSupertrend(i) {
    var k = candles[i], len = P.stLen, pc = i > 0 ? candles[i - 1].close : k.close;
    D.tr[i] = i === 0 ? k.high - k.low : Math.max(k.high - k.low, Math.abs(k.high - pc), Math.abs(k.low - pc));
    if (i < len - 1) D.atr[i] = null;
    else if (i === len - 1 || D.atr[i - 1] == null) { var sum = 0; for (var j = i - len + 1; j <= i; j++) sum += D.tr[j]; D.atr[i] = sum / len; }
    else D.atr[i] = (D.atr[i - 1] * (len - 1) + D.tr[i]) / len;
    if (D.atr[i] == null) { D.stFl[i] = D.stFu[i] = D.stDir[i] = D.stUp[i] = D.stDn[i] = null; return; }
    var hl2 = (k.high + k.low) / 2, up = hl2 + P.stF * D.atr[i], lo = hl2 - P.stF * D.atr[i];
    var pFl = D.stFl[i - 1], pFu = D.stFu[i - 1], pDir = D.stDir[i - 1];
    D.stFl[i] = pFl == null || lo > pFl || pc < pFl ? lo : pFl;
    D.stFu[i] = pFu == null || up < pFu || pc > pFu ? up : pFu;
    // the first bar with an ATR starts in a downtrend (upper band), like TradingView
    var dir = pDir == null ? -1 : pDir === 1 ? (k.close < D.stFl[i] ? -1 : 1) : (k.close > D.stFu[i] ? 1 : -1);
    D.stDir[i] = dir;
    D.stUp[i] = dir === 1 ? D.stFl[i] : null; D.stDn[i] = dir === -1 ? D.stFu[i] : null;
}
function computeAllInd() {
    D.done = {};
    for (var k = 0; k < CORE_CALC_KEYS.length; k++) D.done[CORE_CALC_KEYS[k]] = ind[CORE_CALC_KEYS[k]] !== false;
    for (var i = 0; i < candles.length; i++) stepInd(i);
}
function pts(arr, from) {
    var out = [];
    for (var i = from || 0; i < candles.length; i++) if (arr[i] != null) out.push({ time: candles[i].time, value: arr[i] });
    return out;
}
function ptAt(arr, i) { return arr[i] == null ? null : { time: candles[i].time, value: arr[i] }; }

function toHA() {
    haBars = [];
    for (var i = 0; i < candles.length; i++) haBars.push(haAt(i));
}
function haAt(i) {
    var c = candles[i], close = (c.open + c.high + c.low + c.close) / 4;
    var open = i === 0 ? (c.open + c.close) / 2 : (haBars[i - 1].open + haBars[i - 1].close) / 2;
    return { time: c.time, open: open, close: close, high: Math.max(c.high, open, close), low: Math.min(c.low, open, close) };
}
function mainBar(i) { return tinted(chartType === 'ha' ? haBars[i] : barOf(candles[i])); }
function mainData() {
    if (isValueType()) return candles.map(function (c) { return { time: c.time, value: c.close }; });
    if (chartType === 'ha') return haBars.map(tinted);
    return candles.map(function (c) { return tinted(barOf(c)); });
}
// Candle colors set by add-ons (the footprint): owner -> { time: color }, for one symbol and interval
var barTints = {}, barTint = null;
function tinted(b) {
    var t = barTint && barTint.map[b.time];
    if (!t || barTint.key !== symbol + '|' + interval) return b;
    return Object.assign({}, b, typeof t === 'string' ? { color: t, wickColor: t, borderColor: t } : t);
}
function setBarTint(owner, map, key) {
    var had = !!barTints[owner];
    if (map && Object.keys(map).length) barTints[owner] = { map: map, key: key }; else if (had) delete barTints[owner]; else return;
    var curKey = key || (symbol + '|' + interval);
    var prev = barTint && barTint.map || {}, merged = {}, owners = Object.keys(barTints);
    owners.forEach(function (o) { if (barTints[o].key === curKey) Object.assign(merged, barTints[o].map); });
    barTint = owners.length ? { map: merged, key: curKey } : null;
    if (chartType !== 'candle' && chartType !== 'ha' && chartType !== 'bar') return;
    // a live run usually changes only the forming candle: update it instead of resending every candle;
    // when any tint is removed (e.g. zooming out of footprint), rebuild so clear per-bar colors do not linger
    var last = candles.length ? candles[candles.length - 1].time : null, other = false, removed = false;
    Object.keys(prev).forEach(function (t) { if (!(t in merged)) removed = true; });
    Object.keys(prev).concat(Object.keys(merged)).some(function (t) { if (JSON.stringify(prev[t]) !== JSON.stringify(merged[t]) && +t !== last) other = true; return other; });
    if (other || removed) mainSeries().setData(mainData()); else if (last != null) mainSeries().update(mainBar(candles.length - 1));
}

// push the complete data set into every series (initial load, type/indicator change, older history)
// dataVer: bumped whenever a new candle array comes in (a load, a resync, older history, a trim). A resync can correct
// closed candles without changing their count or times, so caches keyed by count and times alone (auto analysis, the
// volume profile) also read this.
var dataVer = 0, dataArr = null;
function setAllData(skipSubs) {
    if (candles !== dataArr) { dataArr = candles; dataVer++; }
    indReset();
    lastAxisW = ''; setTimeout(function () { applyAxisW(); }, 0);   // another coin: another price width
    candleSeries.setData(chartType === 'candle' || chartType === 'ha' ? mainData() : []);
    lineSeries.setData(chartType === 'line' ? mainData() : []);
    areaSeries.setData(chartType === 'area' ? mainData() : []);
    barSeries.setData(chartType === 'bar' ? mainData() : []);
    baseSeries.setData(chartType === 'baseline' ? mainData() : []);
    if (chartType === 'baseline') baselineFit(true);
    if (ind.vol) { var vcl = volCols(); volSeries.setData(candles.map(function (c) { return volOf(c, vcl); })); } else volSeries.setData([]);
    maS.forEach(function (s, k) { s.setData(ind.ma && P.ma[k].on ? pts(D.ma[k]) : []); });
    emaS.forEach(function (s, k) { s.setData(ind.ema && P.ema[k].on ? pts(D.ema[k]) : []); });
    var mid = ind.boll && S('boll').midOn;
    bUpS.setData(ind.boll ? pts(D.bUp) : []); bMidS.setData(mid ? pts(D.bMid) : []); bLoS.setData(ind.boll ? pts(D.bLo) : []);
    volMaS.setData(ind.vol && P.volMa ? pts(D.volMa) : []);
    setVwapData();
    setStData();
    if (!skipSubs) subsSetData();
    reportClose();
    if (features.cvdspot && features.cvdspot.running) spotFill();
    if (DR.measure && DR.measure.mvKey && DR.measure.mvKey !== symbol + '|' + interval) moveRead(DR.measure);
    if (cmp.list.length) cmpSync();
    emitData('all');
}
// Add-on modules follow the data: 'all' (new data set), 'new' (a candle opened), 'last' (forming candle moved)
var dataHooks = [], lastPushTime = 0;
function emitData(kind) {
    if (kind === 'all') lastPushTime = candles.length ? candles[candles.length - 1].time : 0;
    // Before the first loadSymbol no coin is chosen yet: `symbol` is still the built-in BTCUSDT, so a module following the
    // data (signals.js: 1,500 hourly candles and the day / week levels) fetched BTC for nothing at every start on another
    // coin. Every module hears 'all' again when the chosen coin's candles arrive.
    if (!started) return;
    dataHooks.forEach(function (h) { try { h(kind); } catch (e) { console.error(e); } });
}
// The engine joins a line across whitespace, and a segment takes the color of the point it starts at; so a break
// (VWAP reset, Supertrend flip) is a transparent point right before it.
var CLEAR = 'rgba(0,0,0,0)';
function vwapPts(arr, color) {
    var out = [], n = candles.length;
    for (var i = 0; i < n; i++) {
        var brk = i + 1 < n && vwapPeriod(candles[i + 1].time) !== vwapPeriod(candles[i].time);
        out.push({ time: candles[i].time, value: arr[i], color: brk ? CLEAR : color });
    }
    return out;
}
// A rebuild of one indicator's lines (a new VWAP period, a Supertrend flip) forgets only those lines' held-back points:
// ungate() made every other line on the chart send its next point too, a full rebuild of each in the engine.
function regate(list) { list.forEach(function (s) { s.__g = null; }); }
function setVwapData() {
    regate([vwS, vwU1, vwL1, vwU2, vwL2]);
    var vw = S('vwap'), on = ind.vwap, bc = typeof ink === 'function' ? ink(vw.bandColor) : vw.bandColor, b1 = hexA(bc, 0.85), b2 = hexA(bc, 0.6);
    vwS.setData(on ? vwapPts(D.vw, typeof ink === 'function' ? ink(vw.color) : vw.color) : []);
    vwU1.setData(on && vw.b1 ? vwapPts(D.vwU1, b1) : []); vwL1.setData(on && vw.b1 ? vwapPts(D.vwL1, b1) : []);
    vwU2.setData(on && vw.b2 ? vwapPts(D.vwU2, b2) : []); vwL2.setData(on && vw.b2 ? vwapPts(D.vwL2, b2) : []);
    vwDrawn = candles.length - 1;
}
function stPoint(i, last) {
    var c = S('st'), dir = D.stDir[i], flip = !last && D.stDir[i + 1] != null && D.stDir[i + 1] !== dir;
    var raw = dir === 1 ? c.up : c.down;
    return { time: candles[i].time, value: dir === 1 ? D.stUp[i] : D.stDn[i], color: flip ? CLEAR : (typeof ink === 'function' ? ink(raw) : raw) };
}
function setStData() {
    regate([stS]);
    var out = [], n = candles.length;
    if (ind.st) for (var i = 0; i < n; i++) if (D.stDir[i] != null) out.push(stPoint(i, i === n - 1));
    stS.setData(out);
    stDrawn = { i: n - 1, dir: D.stDir[n - 1] };
}
function histPts() {
    var out = [];
    for (var i = 0; i < candles.length; i++) if (D.hist[i] != null) out.push({ time: candles[i].time, value: D.hist[i], color: histColor(D.hist[i], D.hist[i - 1]) });
    return out;
}
// incremental update of the last (forming) bar or a freshly appended bar
// The engine rebuilds every point of a line it was handed an update for on its next frame, so one tick costs about
// (indicator lines) x (loaded candles): measured 33 ms with 1,500 candles and 140 ms with 20,000 (20 lines, desktop).
// The candle, its volume bar and the price follow every tick; the indicator lines and panes follow at most every
// indGap() ms, which only grows past the tick rate once thousands of older candles are loaded (zoomed far out). Their
// values (D) are always current, so the legend reads the same numbers; a candle that opens always draws at once.
var indLast = 0, indPend = -1, indTimer = 0, indPendAt = 0;
var FRAME_MS = 17;
function indGap() { return Math.max(klineMinMs(), Math.min(2000, candles.length / 10)); }
function indReset() { clearTimeout(indTimer); indTimer = 0; indPend = -1; indLast = 0; ungate(); }
// A forming candle's indicator point (and its volume, CVD delta and MACD bar) goes to the chart only when it moves its line or bar by a screen pixel or more: every
// update makes the library rebuild that line's whole drawing list (one entry per loaded candle), and a long average
// moves far less than a pixel per tick. What is held back is sent when the candle closes (pushLast) and as soon as the
// line has drifted a pixel from what is drawn. Lines whose value shows on the price axis are always sent.
var gate = { on: true, gen: 0, held: 0 };
function ungate() { gate.gen++; gate.held = 0; }
// whether a line shows its value on the price axis, read once: options() deep-copies every option of the series (about
// 2 us each, plus garbage) and was asked on every held tick of every line. Any applyOptions on the series reads it again.
function lastShown(s) {
    if (s.__lv == null) {
        if (!s.__lvW && s.applyOptions) {
            var ap = s.applyOptions; s.__lvW = true;
            s.applyOptions = function () { s.__lv = null; return ap.apply(s, arguments); };
        }
        s.__lv = !!s.options().lastValueVisible;
    }
    return s.__lv;
}
function liveUpd(s, p) {
    if (!p) return;
    var g = s.__g;
    if (gate.on && g && g.gen === gate.gen && g.t === p.time && g.c === p.color) {
        var a = s.priceToCoordinate(g.v), b = s.priceToCoordinate(p.value);
        if (a != null && b != null && Math.abs(a - b) < 1 / (window.devicePixelRatio || 1) && !lastShown(s)) { gate.held++; return; }
    }
    s.update(p); s.__g = { gen: gate.gen, t: p.time, v: p.value, c: p.color };
}
function flushInd() {
    indTimer = 0;
    var i = indPend; indPend = -1;
    // the gap counts from the candle that was held, not from this late send: counted from here, every later candle
    // came a little "too early" and was held too, so one held point kept the chart on two repaints per candle
    if (i >= 0 && i === candles.length - 1) { indLast = indPendAt; pushInd(i); }
}
function pushLast() {
    var i = candles.length - 1, c = candles[i], now = Date.now();      // before the work below: the gap counts from the candle
    stepInd(i);
    if (chartType === 'ha') haBars[i] = haAt(i);
    if (isValueType()) mainSeries().update({ time: c.time, value: c.close });
    else mainSeries().update(mainBar(i));
    var isNew = c.time !== lastPushTime; lastPushTime = c.time;
    if (ind.vol) {
        // the volume bar grows by far less than a pixel per trade: held back like the indicator lines, and the closing
        // candle's exact bar goes first when the next one opens (an older bar cannot be updated after a newer one)
        var vg = volSeries.__g;
        if (isNew && i > 0 && vg && vg.gen === gate.gen && vg.t === candles[i - 1].time) {
            var pv = volOf(candles[i - 1]);
            if (pv.value !== vg.v || pv.color !== vg.c) volSeries.update(pv);
        }
        liveUpd(volSeries, volOf(c));
    }
    if (isNew) {
        // the closing candle's last values first (a held-back update, or points under a pixel), then the new one
        if (i > 0 && (indPend === i - 1 || gate.held)) { var on = gate.on; gate.on = false; pushInd(i - 1); gate.on = on; }
        gate.held = 0;
        clearTimeout(indTimer); indTimer = 0; indPend = -1;
        pushInd(i); indLast = now;
    } else if (now - indLast >= indGap() - FRAME_MS) {
        // due within a frame: sent with this candle. The candle comes every 차트 설정 › 캔들 갱신 간격 counted from
        // before this point was computed, so the gap measured here fell a few ms short every time and each point went
        // out alone a moment later: a second full repaint of the chart for every live candle.
        clearTimeout(indTimer); indTimer = 0; indPend = -1;
        pushInd(i); indLast = now;
    } else {
        indPend = i; indPendAt = now;
        if (!indTimer) indTimer = setTimeout(flushInd, Math.max(0, indGap() - (now - indLast)));
    }
    emitData(isNew ? 'new' : 'last');
}
function pushInd(i) {
    var c = candles[i];
    if (ind.ma) maS.forEach(function (s, k) { var p = P.ma[k].on ? ptAt(D.ma[k], i) : null; if (p) liveUpd(s, p); });
    if (ind.ema) emaS.forEach(function (s, k) { var p = P.ema[k].on ? ptAt(D.ema[k], i) : null; if (p) liveUpd(s, p); });
    if (ind.boll) { var u = ptAt(D.bUp, i); if (u) { liveUpd(bUpS, u); if (S('boll').midOn) liveUpd(bMidS, ptAt(D.bMid, i)); liveUpd(bLoS, ptAt(D.bLo, i)); } }
    if (ind.vol && P.volMa) { var vm = ptAt(D.volMa, i); if (vm) liveUpd(volMaS, vm); }
    if (ind.vwap) {
        // the first candle of a new period clears the previous point: rebuild once, otherwise just move the last point
        if (i > vwDrawn && i > 0 && vwapPeriod(c.time) !== vwapPeriod(candles[i - 1].time)) setVwapData();
        else {
            var vc = S('vwap'), bc = typeof ink === 'function' ? ink(vc.bandColor) : vc.bandColor, b1 = hexA(bc, 0.85), b2 = hexA(bc, 0.6);
            liveUpd(vwS, { time: c.time, value: D.vw[i], color: typeof ink === 'function' ? ink(vc.color) : vc.color });
            if (vc.b1) { liveUpd(vwU1, { time: c.time, value: D.vwU1[i], color: b1 }); liveUpd(vwL1, { time: c.time, value: D.vwL1[i], color: b1 }); }
            if (vc.b2) { liveUpd(vwU2, { time: c.time, value: D.vwU2[i], color: b2 }); liveUpd(vwL2, { time: c.time, value: D.vwL2[i], color: b2 }); }
            vwDrawn = i;
        }
    }
    if (ind.st && D.stDir[i] != null) {
        // a flip on the forming candle recolors the candle before it (the break): rebuild then; it is rare
        var same = (i === stDrawn.i && D.stDir[i] === stDrawn.dir) || (i === stDrawn.i + 1 && D.stDir[i] === D.stDir[i - 1]);
        if (same) { liveUpd(stS, stPoint(i, true)); stDrawn = { i: i, dir: D.stDir[i] }; } else setStData();
    }
    subsUpdate(i);
}

// ---- bottom panes (RSI, MACD, CVD, OI, liquidations ...) -----------------------------------------------------
var SUBS = {}, subLive = {};
function eachSeries(o, fn) { Object.keys(o).forEach(function (k) { if (k !== 'pl' && o[k] && o[k].priceScale) fn(o[k], k); }); }
function sidOpt(sid) { return sid ? { priceScaleId: sid } : {}; }
// Lower panes, TradingView-style. Every indicator with its own scale (RSI, MACD, CVD, OI, liquidations
// that are not overlays) is a pane member. Members sit in groups: one group is one pane under the chart, its first member
// on the pane's right scale and the others on their own overlay scales; members can also be laid over the main chart.
// Panes can be reordered, merged, split, maximized or collapsed, and the layout (order, grouping, heights) is kept.
// A member that is switched off keeps its place, so switching it back on puts it where it was.
var subMembers = {}, mounted = [], visGroups = [];
var DEFAULT_PANE_LAY = { groups: [['rsi'], ['cvd', 'liq']], main: [], h: { rsi: 0.18, cvd: 0.16, liq: 0.16 }, col: { cvd: true, liq: true }, mainH: 1, max: null, auto: true };
var paneLay = (function () {
    var l = LS.get('paneLay', null) || DEFAULT_PANE_LAY, arr = function (a) { return Array.isArray(a) ? a.filter(function (k) { return typeof k === 'string'; }) : []; };
    return { groups: (Array.isArray(l.groups) ? l.groups : []).map(arr).filter(function (g) { return g.length; }), main: arr(l.main),
        h: l.h && typeof l.h === 'object' ? l.h : {}, col: l.col && typeof l.col === 'object' ? l.col : {}, mainH: +l.mainH || 1,
        max: typeof l.max === 'string' ? l.max : null,
        // layouts saved before auto heights keep the heights the user dragged (auto only when none were set)
        auto: l.auto === undefined ? !(l.h && Object.keys(l.h).length && l !== DEFAULT_PANE_LAY) : l.auto !== false };
})();
function savePaneLay() { LS.set('paneLay', paneLay); }
function subMember(key) {
    var sb = SUBS[key];
    if (sb && !sb.__band) {
        sb.__band = true;
        ['setData', 'style'].forEach(function (fn) { var f = sb[fn]; if (f) sb[fn] = function (o) { var r = f.apply(this, arguments); if (fn === 'style') axisOwnOnly(o); if (subLive[key] === o) bandMain(key); return r; }; });
    }
    return subMembers[key] || (subMembers[key] = {
        name: function () { return SUBS[key].name || PANE_NAME[key] || key; },
        color: function () { return SUBS[key].color ? SUBS[key].color() : paneTagColor(key); },
        legend: function (i, open) { return SUBS[key].legend ? SUBS[key].legend(i, candles[i], open) : ''; },
        settings: function () { if (SCHEMA[key]) openSettings(key); },
        close: function () { ind[key] = false; if (hiddenInd[key]) { delete hiddenInd[key]; saveHidden(); } LS.set('ind', ind); applyIndicators(); },
        mount: function (pane, sid) {
            var o = subLive[key] = SUBS[key].create(pane, sid);
            // how each series came out, before folding hides it: unfold() puts it back (see there)
            eachSeries(o, function (se) { try { var op = se.options(); se.__base = { visible: op.visible !== false, lastValueVisible: !!op.lastValueVisible }; } catch (e) { /* older engine */ } });
            if (sid && pane) eachSeries(o, function (se) { try { se.priceScale().applyOptions({ scaleMargins: PANE_MARGINS }); } catch (e) { /* ignore */ } });
            if (SUBS[key].style) SUBS[key].style(o);
            if (candles.length) { ungate(); SUBS[key].setData(o); }
            bandMain(key);
        },
        unmount: function () { if (subLive[key]) { removeSubSeries(subLive[key]); delete subLive[key]; } }
    });
}
// The numbers on the axis belong to the scale they are drawn on: OI's 7.57B sat between CVD's 0 and 400M, at a height that
// means nothing there. A line on a scale of its own shows its value in the name row only.
function axisOwnOnly(o) {
    eachSeries(o, function (se) { try { var id = se.options().priceScaleId; if (id && id !== 'right') se.applyOptions({ lastValueVisible: false }); } catch (e) { /* gone */ } });
}
// Hidden with the eye in its name row: off like ✕ (no drawing, no data asked for), but its dimmed name keeps its place
function isHid(k) { return !ind[k] && !!hiddenInd[k]; }
function setHid(k, h) { ind[k] = !h; if (h) hiddenInd[k] = true; else delete hiddenInd[k]; saveHidden(); LS.set('ind', ind); applyIndicators(); }
// Several indicators in one pane: their lines are drawn thinner (2 px, the default, becomes 1.25)
var sharedPane = {};
function subWidth(k, w) { return sharedPane[k] ? Math.max(1, 0.25 + w / 2) : w; }
function memberOf(k) { return SUBS[k] ? subMember(k) : null; }
// the pane's name line is laid over the top of the graph (no row kept for it): vertical space matters most on a phone
var PANE_MARGINS = { top: 0.06, bottom: 0.06 };
// an indicator laid over the price chart (RSI, CVD ...) takes the volume's strip at the bottom, small like the volume,
// not a third of the chart over the candles
function mainBand() { var h = Math.max(8, Math.min(50, +S('vol').height || 18)) / 100; return { top: 1 - h, bottom: 0.01 }; }
function bandMain(key) {
    if (paneLay.main.indexOf(key) < 0 || !subLive[key]) return;
    eachSeries(subLive[key], function (se) { try { se.priceScale().applyOptions({ scaleMargins: mainBand() }); } catch (e) { /* gone */ } });
}
// ---- 3b. indicators merged into a pane follow its axis: drag the pane's price axis and every indicator in it stretches
// the same way; back to auto-fit (A, or a double tap on the axis) and they all are
function memberSeries(k) {
    var out = [];
    if (SUBS[k]) { if (subLive[k]) eachSeries(subLive[k], function (se) { out.push(se); }); }
    return out;
}
// the scales of a pane other than its right axis (in the main pane: only the indicators laid over it, not the volume)
function memberScales(p) {
    var keys = p === 0 ? paneLay.main.filter(function (k) { return mounted.indexOf(k) >= 0; }) : (visGroups.filter(function (v) { return v.pane === p; })[0] || { keys: [] }).keys;
    var seen = {}, out = [];
    keys.forEach(function (k) {
        memberSeries(k).forEach(function (se) {
            var id = se.options().priceScaleId;
            if (!id || id === 'right' || seen[id]) return;
            seen[id] = 1; out.push(se.priceScale());
        });
    });
    return out;
}
// A lower pane stretched by hand keeps that range only for the candles it was set on: CVD (a running sum) and OI are at
// quite other values a screen further on, so after a small drag on the price axis (easily done with the thumb) the line
// ran out of the pane and shot from its top to its bottom. Once the view has moved by a quarter of a screen, was zoomed
// that much, or older candles came in, the lower panes fit themselves again. The price pane keeps the user's zoom.
var stretchView = null;        // the candles on screen when a lower pane was stretched; null while every one fits itself
function lowerStretched() {
    for (var p = 1, n = chart.panes().length; p < n; p++) { try { if (!chart.priceScale('right', p).options().autoScale) return true; } catch (e) { /* pane gone */ } }
    return false;
}
function noteStretch() {
    if (!lowerStretched()) stretchView = null;
    else if (!stretchView) stretchView = chart.timeScale().getVisibleLogicalRange();
}
function stretchMoved(r) {
    var v = stretchView; if (!v || !r) return;
    var w = v.to - v.from;
    if (Math.abs(r.to - v.to) < w / 4 && Math.abs(r.from - v.from) < w / 4) return;
    stretchView = null; refitLowerPanes();
}
// a touch the phone took over (the back gesture from the right edge starts on the price axis) leaves the panes that
// fitted themselves before it as they were
var downAuto = [];
function snapAuto() {
    downAuto = chart.panes().map(function (_, p) { try { return !!chart.priceScale('right', p).options().autoScale; } catch (e) { return false; } });
}
function undoStretch() {
    downAuto.forEach(function (a, p) { try { var s = chart.priceScale('right', p); if (a && !s.options().autoScale) s.applyOptions({ autoScale: true }); } catch (e) { /* pane gone */ } });
}
var scaleBase = {};            // pane -> { axis: its auto-fit range, sc: [[scale, auto-fit range]] } taken while still auto
function snapPaneScales() {
    var n = chart.panes().length;
    for (var p = 0; p < n; p++) {
        var rs = chart.priceScale('right', p);
        if (!p || !rs.options().autoScale) continue;                 // keep the auto-fit range from before the first drag (main-chart strip: never)
        var r = rs.getVisibleRange(); if (!r) continue;
        scaleBase[p] = { axis: r, sc: memberScales(p).map(function (sc) { return [sc, sc.getVisibleRange()]; }).filter(function (x) { return x[1]; }) };
    }
}
function syncPaneScales() {
    var n = chart.panes().length;
    noteStretch();
    for (var p = 0; p < n; p++) {
        var rs = chart.priceScale('right', p), b = scaleBase[p];
        // indicators laid over the price chart sit in their own strip like the volume: a zoom of the price leaves them be
        if (p === 0) { memberScales(0).forEach(function (sc) { if (!sc.options().autoScale) sc.setAutoScale(true); try { sc.applyOptions({ scaleMargins: mainBand() }); } catch (e) { /* gone */ } }); continue; }
        if (rs.options().autoScale) { memberScales(p).forEach(function (sc) { if (!sc.options().autoScale) sc.setAutoScale(true); }); continue; }
        var r = rs.getVisibleRange(); if (!b || !r) continue;
        var span = b.axis.to - b.axis.from; if (!(span > 0)) continue;
        var lo = (r.from - b.axis.from) / span, hi = (r.to - b.axis.from) / span;
        b.sc.forEach(function (x) { var a = x[1], s = a.to - a.from; try { x[0].setVisibleRange({ from: a.from + lo * s, to: a.from + hi * s }); } catch (e) { /* gone */ } });
    }
}
function activeKeys() { return Object.keys(SUBS).filter(function (k) { return (ind[k] || isHid(k)) && (!SUBS[k].paneOn || SUBS[k].paneOn()); }); }
function paneSig() { return activeKeys().sort().map(function (k) { return (isHid(k) ? '-' : '') + k; }).join(); }
function placeOf(k) {                                   // { main: true } | { gi: index in paneLay.groups } | null
    if (paneLay.main.indexOf(k) >= 0) return { main: true };
    for (var gi = 0; gi < paneLay.groups.length; gi++) if (paneLay.groups[gi].indexOf(k) >= 0) return { gi: gi };
    return null;
}
// Auto heights (the default, and again after "높이 자동 정렬"): the lower panes share about half of the chart evenly, so
// adding a fourth indicator shrinks the others instead of squeezing the candles. Dragging a pane border switches to the
// heights the user set, kept per indicator.
function autoH(g) {
    var n = visGroups.filter(function (v) { return !isStrip(v.g); }).length;
    var low = $('chart').getBoundingClientRect().height < 500;          // landscape phone: the candles keep about 60 %
    return Math.min(low ? 0.25 : 0.3, (low ? 0.6 : 0.9) / (n || 1));
}
// a folded pane is one tag row tall (about 24 px) whatever the screen: a fixed share was 10 px on a phone, so its name sat
// on the pane above, and a tall slab on a tablet
function colH() {
    var H = $('chart').getBoundingClientRect().height, sum = paneLay.auto ? 1 : paneLay.mainH || 1;
    visGroups.forEach(function (v) { if (!isStrip(v.g)) sum += groupH(v.g); });
    return H > 120 ? Math.max(0.01, 18 * sum / (H - 18 * visGroups.filter(function (v) { return isStrip(v.g); }).length)) : 0.05;
}
function groupH(g) {
    if (paneLay.auto) return autoH(g);
    for (var i = 0; i < g.length; i++) if (paneLay.h[g[i]] > 0) return paneLay.h[g[i]];   // a saved height
    return autoH(g);
}
function isCol(g) { return g.some(function (k) { return paneLay.col[k]; }); }
// folded, or everything in it hidden with the eye: only the name row stays and the chart gets the room
function isStrip(g) {
    if (isCol(g)) return true;
    var v = visGroups.filter(function (x) { return x.g === g; })[0];
    return !!v && v.keys.length > 0 && v.keys.every(isHid);
}
function isMax(g) { return !!paneLay.max && g.indexOf(paneLay.max) >= 0; }
var appliedH = [];                                      // the stretch factors last set, to tell a drag from no change
// The first drag of a pane border ends auto heights. The heights saved before then (the first layout's, a profile's) were
// never on screen: a pane the drag did not touch jumped to one of them on the next rebuild (RSI from a third of the
// chart to 0.18 after an indicator was switched on). They go, so the other panes keep the auto height they showed.
function leaveAuto() { if (!paneLay.auto) return; paneLay.auto = false; paneLay.h = {}; paneLay.mainH = 1; }
function readPaneHeights() {                            // the heights the user dragged, before panes are rebuilt
    if (paneLay.max || !visGroups.length) return;
    var ps = chart.panes();
    try {
        if (paneLay.auto) {
            var moved = false;
            for (var j = 0; j < ps.length && j < appliedH.length; j++) {
                var a = appliedH[j], f0 = ps[j].getStretchFactor ? ps[j].getStretchFactor() : a;
                if (a > 0 && Math.abs(f0 - a) / a > 0.03) moved = true;
            }
            if (!moved) return;
            leaveAuto();
        }
        // only what was dragged: a height the app set itself (a pane's minimum, worked out for a short landscape screen)
        // must not be saved as the user's, or bar stats came back huge after turning the phone back upright
        var ch = function (j) { var a = appliedH[j], f = ps[j].getStretchFactor(); return !(a > 0) || Math.abs(f - a) / a > 0.03; };
        if (ps[0] && ps[0].getStretchFactor && ch(0)) paneLay.mainH = ps[0].getStretchFactor();
        visGroups.forEach(function (v) {
            var p = ps[v.pane]; if (!p || isStrip(v.g) || !ch(v.pane)) return;
            var f = p.getStretchFactor(); v.g.forEach(function (k) { paneLay.h[k] = f; });
        });
    } catch (e) { /* older engine */ }
}
var paneHT = 0;
function paneHeightsSoon() { clearTimeout(paneHT); paneHT = setTimeout(function () { if (visGroups.length) { readPaneHeights(); savePaneLay(); } }, 400); }
function applyPaneHeights() {
    var ps = chart.panes(), maxV = null;
    visGroups.forEach(function (v) { if (isMax(v.g)) maxV = v; });
    // a maximized pane that is gone: the others show again, so their paused feeds restart (after this call: this also
    // runs while the page starts, before the features exist)
    if (paneLay.max && !maxV) { paneLay.max = null; setTimeout(syncFeatures, 0); }
    try {
        if (ps[0]) ps[0].setStretchFactor(maxV ? 0.001 : (paneLay.auto ? 1 : paneLay.mainH || 1));
        visGroups.forEach(function (v) {
            var p = ps[v.pane]; if (!p) return;
            p.setStretchFactor(maxV ? (v === maxV ? 1 : 0.001) : isStrip(v.g) ? colH() : groupH(v.g));
        });
        appliedH = ps.map(function (p) { return p.getStretchFactor ? p.getStretchFactor() : 0; });
    } catch (e) { /* older engine */ }
    foldLabels();
}
// A folded pane is a thin strip: on a phone its axis labels (0.00) sat on the pane above. They are made transparent;
// hiding that pane's scale instead breaks the engine's layout (panes of height 0). The engine keeps a pane's scale
// options when panes are rebuilt, so every pane is set each time, and again when the theme's text color changes.
function foldLabels() {
    var ps = chart.panes(), maxed = visGroups.some(function (v) { return isMax(v.g); });
    visGroups.forEach(function (v) {
        if (!ps[v.pane]) return;
        try { chart.priceScale('right', v.pane).applyOptions({ textColor: isStrip(v.g) && !maxed ? 'rgba(0,0,0,0)' : C.text }); } catch (e) { /* older engine */ }
        // folded: the name and value are the whole pane; its lines squeezed into the strip ran through the text
        if (isCol(v.g) && !maxed) v.keys.forEach(function (k) { memberSeries(k).forEach(function (se) { try { se.applyOptions({ visible: false, lastValueVisible: false }); } catch (e) { /* gone */ } }); });
    });
}
var paneHolders = [], mountedSig = '';                  // an unseen line keeps a pane open when all its indicators are hidden
// The engine hands the price pane's mode and margins to the lower panes as well. With 로그 on, CVD was drawn on a log
// scale: every positive value lay flat along the top and the candles where it was below zero dropped to the floor
// (user, 2026-12-24). 로그 and 퍼센트 are for prices: the lower panes are always plain, with margins of their own.
function plainLowerScales() {
    var n = chart.panes().length;
    for (var i = 1; i < n; i++) {
        try { chart.priceScale('right', i).applyOptions({ mode: LW.PriceScaleMode.Normal, scaleMargins: PANE_MARGINS }); } catch (e) { /* older engine */ }
    }
    paneTagRoom = {};
}
// tear every member down and build the panes again from the layout (cheap: a handful of series)
function relayout(keepHeights) {
    if (!keepHeights) readPaneHeights();
    hiSaved = []; hiDim = []; hiKey = null;
    mounted.forEach(function (k) { var m = memberOf(k); if (m) { try { m.unmount(); } catch (e) { console.error(e); } } });
    paneHolders.forEach(function (se) { try { chart.removeSeries(se); } catch (e) { /* gone */ } });
    mounted = []; visGroups = []; paneHolders = []; sharedPane = {};
    var live = {}, fresh = [];
    activeKeys().forEach(function (k) { live[k] = true; if (!placeOf(k)) fresh.push(k); });
    fresh.forEach(function (k) {                        // new members: their own pane, or the last pane when merging
        var host = null;
        if (S('chart').merge) paneLay.groups.forEach(function (g) { if (g.some(function (x) { return live[x]; })) host = g; });
        // into a folded pane (the 기본 profile's one pane is folded) it opens, or the indicator just switched on is unseen
        if (host) { host.push(k); unfold(host); } else paneLay.groups.push([k]);
    });
    function mountKey(k, pane, sid) { if (isHid(k)) { mounted.push(k); return; } try { memberOf(k).mount(pane, sid); mounted.push(k); } catch (e) { console.error(e); } }
    paneLay.main.forEach(function (k) { if (live[k]) mountKey(k, 0, 'm_' + k); });
    var pane = 1;
    paneLay.groups.forEach(function (g) {
        var ks = g.filter(function (k) { return live[k]; }); if (!ks.length) return;
        // the liquidation bars keep to the bottom of a shared pane on a scale of their own: never the pane's main scale
        // (its margins are the pane's), as they would be when a line was dragged in after them ([liq, cvd])
        if (ks.length > 1 && ks[0] === 'liq') ks = ks.slice(1).concat('liq');
        // the axis goes to the first one that is seen: with CVD hidden it reads OI's or RSI's numbers instead of nothing
        var seen = ks.filter(function (k) { return !isHid(k); });
        if (seen.length > 1) seen.forEach(function (k) { sharedPane[k] = true; });
        if (seen[0] === 'liq' && seen.length > 1) seen = seen.slice(1).concat('liq');
        seen.forEach(function (k, j) { mountKey(k, pane, j ? 'm_' + k : null); });
        ks.forEach(function (k) { if (isHid(k)) mountKey(k); });
        if (!seen.length) paneHolders.push(chart.addSeries(LW.LineSeries, { visible: false, lastValueVisible: false, priceLineVisible: false }, pane));
        visGroups.push({ g: g, pane: pane, keys: ks }); pane++;
    });
    mountedSig = paneSig();
    applyPaneHeights();
    plainLowerScales();
    scaleBase = {};
    savePaneLay(); scheduleTags(); scheduleLegend(); redrawLayers();
    axisHighW = 0; lastAxisW = ''; lastInsetAw = 0; applyAxisW();   // new panes take a fresh axis width
}
function applySubs() {
    if (paneSig() !== mountedSig) { relayout(); return true; }
    restyleSubs();
    return false;
}
// Styles set their own margins (the spot CVD's own scale: 0.1 at the top) and fitPaneTags, which brings the top to the
// name row's 0.06, ran again only after a rebuild: a ⚙ change or a coin load moved the spot line until then.
function restyleSubs() {
    Object.keys(subLive).forEach(function (key) { if (SUBS[key].style) SUBS[key].style(subLive[key]); });
    foldLabels();                                       // styles turn lines back on; folded panes keep them off
    paneTagRoom = {}; fitPaneTags();
}
function mergeAllPanes(on) {
    readPaneHeights();
    var keys = []; paneLay.groups.forEach(function (g) { keys = keys.concat(g); });
    // one folded pane folds the merged one: RSI and the rest went into the CVD strip and out of sight. Like a merge from
    // the menu, the merged pane is open unless every pane that was showing was folded.
    if (on && visGroups.some(function (v) { return !isCol(v.g); })) unfold(keys);
    paneLay.groups = on ? (keys.length ? [keys] : []) : keys.map(function (k) { return [k]; });
    paneLay.max = null;
    relayout(true);
    syncFeatures();                                     // panes that were hidden behind a maximized one show again: their feeds restart
}
function paneAct(k, act) {
    var pl = placeOf(k); if (!pl) return;
    readPaneHeights();
    var g = pl.main ? null : paneLay.groups[pl.gi], vi = -1;
    if (!g && act !== 'split' && act !== 'even' && act !== 'joinDown') return;   // on the main chart: own pane, or into the first pane
    visGroups.forEach(function (v, i) { if (v.g === g) vi = i; });
    // out of its pane (onto the candles or into a pane of its own) it leaves the fold behind: the flag stayed, so it came
    // back folded later, or opened a new pane as a strip
    function take() { var a = pl.main ? paneLay.main : g; a.splice(a.indexOf(k), 1); if (act === 'split' || act === 'main' || act === 'joinUp') delete paneLay.col[k]; }
    if (act === 'up' || act === 'down') {               // the whole pane trades places with its neighbour
        var ni = vi + (act === 'up' ? -1 : 1); if (vi < 0 || ni < 0 || ni >= visGroups.length) return;
        var b = paneLay.groups.indexOf(visGroups[ni].g);
        paneLay.groups[pl.gi] = paneLay.groups[b]; paneLay.groups[b] = g;
    } else if (act === 'joinUp' || act === 'joinDown') {
        var nj = vi + (act === 'joinUp' ? -1 : 1);     // on the main chart vi is -1: "down" is the first pane
        if (nj < 0 && act === 'joinUp' && vi === 0) { take(); paneLay.main.push(k); }   // above the first pane is the chart
        else if ((vi < 0 && !pl.main) || nj < 0 || nj >= visGroups.length) return;
        else { take(); visGroups[nj].g.push(k); unfold(visGroups[nj].g); }
    } else if (act === 'split') { take(); paneLay.groups.splice(pl.main ? 0 : pl.gi + 1, 0, [k]); }
    else if (act === 'main') { take(); paneLay.main.push(k); }
    else if (act === 'max') paneLay.max = isMax(g) ? null : g[0];
    else if (act === 'col') { var c = !isCol(g); g.forEach(function (x) { if (c) paneLay.col[x] = true; else delete paneLay.col[x]; }); }
    else if (act === 'even') { paneLay.h = {}; paneLay.col = {}; paneLay.mainH = 1; paneLay.max = null; paneLay.auto = true; }
    paneLay.groups = paneLay.groups.filter(function (x) { return x.length; });
    relayout(true);
    syncFeatures();
}
// merging into a folded pane opens it: the indicator just put there would otherwise vanish into the fold.
// Folding hid each line; a pane dragged open by its border is not rebuilt, and the styles (which run next) set only
// the lines that a setting can hide, so the CVD, RSI and MACD lines and their last values stayed hidden in the open pane.
// Every line goes back to how it was made, and the styles then apply the settings, as on a rebuild.
function unfold(g) {
    g.forEach(function (x) {
        delete paneLay.col[x];
        memberSeries(x).forEach(function (se) { if (se.__base) { try { se.applyOptions(se.__base); } catch (e) { /* gone */ } } });
    });
}
// a drop from the drag handle: t = { main: true } (over the candles) | { join: visible pane index } | { gap: insert before
// visible pane index (= count: at the end) }. One indicator moves, like dragging a legend in TradingView.
function paneMoveTo(k, t) {
    var pl = placeOf(k); if (!pl || !t) return;
    readPaneHeights();
    var src = pl.main ? paneLay.main : paneLay.groups[pl.gi];
    var ref = t.gap != null && t.gap < visGroups.length ? visGroups[t.gap].g : null, host = t.join != null && visGroups[t.join] ? visGroups[t.join].g : null;
    if (t.join != null && !host) return;
    src.splice(src.indexOf(k), 1);
    if (!host) delete paneLay.col[k];                   // onto the candles or into a new pane: not folded (see paneAct)
    if (t.main) paneLay.main.push(k);
    else if (host) { host.push(k); unfold(host); }
    else { var at = ref ? paneLay.groups.indexOf(ref) : paneLay.groups.length; paneLay.groups.splice(at < 0 ? paneLay.groups.length : at, 0, [k]); }
    if (paneLay.max && !paneLay.groups.some(function (x) { return x.indexOf(paneLay.max) >= 0; })) paneLay.max = null;
    paneLay.groups = paneLay.groups.filter(function (x) { return x.length; });
    relayout(true);
    syncFeatures();
}
// The ⋯ menu is the same wherever the indicator sits (its own pane, merged, or laid over the candles): where it can go
// and how its pane looks. Settings and off are the ⚙ and ✕ next to it, so they are not repeated here; order by drag (⠿).
function openPaneMenu(k) {
    var m = memberOf(k), pl = placeOf(k); if (!m || !pl) return;
    var g = pl.main ? null : paneLay.groups[pl.gi], vi = -1;
    visGroups.forEach(function (v, i) { if (v.g === g) vi = i; });
    var n = visGroups.length, items = [], noMain = false;
    if (pl.main) {
        if (n) items.push(['joinDown', '아래 창과 합치기']);
        items.push(['split', '새 창으로 분리']);
    } else {
        if (vi === 0 && !noMain) items.push(['joinUp', '메인 차트에 겹치기']);
        if (vi > 0) items.push(['joinUp', '위 창과 합치기']);
        if (vi < n - 1) items.push(['joinDown', '아래 창과 합치기']);
        if (visGroups[vi] && visGroups[vi].keys.length > 1) items.push(['split', '새 창으로 분리']);
        if (vi > 0 && !noMain) items.push(['main', '메인 차트에 겹치기']);
        items.push(['max', isMax(g) ? '최대화 해제' : '창 최대화']);
        items.push(['col', isCol(g) ? '창 펼치기' : '창 접기']);
    }
    items.push(['even', '높이 자동 정렬']);
    var rows = items.map(function (it) {
        var b = document.createElement('button'); b.className = 'row-opt'; b.setAttribute('data-act', it[0]);
        b.innerHTML = '<span>' + it[1] + '</span>';
        b.onclick = function () { closeSheet(); paneAct(k, it[0]); };
        return b;
    });
    openSheet(escHtml(m.name()), rows);
}
function escHtml(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function removeSubSeries(o) { eachSeries(o, function (se) { try { chart.removeSeries(se); } catch (e) { /* ignore */ } }); }
function subsSetData() { ungate(); Object.keys(subLive).forEach(function (key) { SUBS[key].setData(subLive[key]); }); }
// One pane rebuilt on its own (a liquidation arriving, an OI poll, whale CVD every 2 s) forgets only its own series'
// held-back points. A global ungate() made every line on the chart (averages, bands, VWAP, RSI, MACD ...) send its next
// point, so each liquidation had the engine rebuild every indicator line on the following tick.
function refreshSub(key) {
    var o = subLive[key];
    if (o) { eachSeries(o, function (se) { se.__g = null; }); SUBS[key].setData(o); }
    scheduleLegend();
}
function subsUpdate(i) { Object.keys(subLive).forEach(function (key) { if (SUBS[key].update) SUBS[key].update(subLive[key], i); }); }
function lineOpts(color, last, sid) { return Object.assign({ color: color, lineWidth: 1, priceLineVisible: false, lastValueVisible: !!last, crosshairMarkerVisible: false }, sidOpt(sid)); }
function signedVol(v) { return (v < 0 ? '-' : '+') + fmtVol(Math.abs(v)); }
// axis labels of the volume-like panes: 7.63B instead of 7,625,082,330.90 (the chart-wide formatter is for prices)
var OSC_FMT = { type: 'custom', minMove: 0.1, formatter: function (v) { return Math.abs(v - Math.round(v)) < 1e-6 ? String(Math.round(v)) : v.toFixed(1); } };
var COMPACT = { type: 'custom', minMove: 0.01, formatter: function (v) { return (v < 0 ? '-' : '') + fmtVol(Math.abs(v)); } };
// MACD histogram: TradingView's four shades - strong when the bar grows away from zero, light when it shrinks back
function histColor(v, prev) {
    if (!S('macd').hist4 || prev == null) return v >= 0 ? hexA(C.up, 0.6) : hexA(C.down, 0.6);
    return v >= 0 ? hexA(C.up, v >= prev ? 0.75 : 0.32) : hexA(C.down, v <= prev ? 0.75 : 0.32);
}
// fills the band between two values of a series' price scale (RSI 30-70 background), drawn under the lines
function bandPrimitive(series, getBand) {
    var prim = { _req: null, attached: function (p) { prim._req = p.requestUpdate; }, detached: function () { prim._req = null; }, updateAllViews: function () {},
        paneViews: function () { return [view]; } };
    var view = { zOrder: function () { return 'bottom'; }, renderer: function () { return renderer; } };
    var renderer = { draw: function (target) {
        var b = getBand(); if (!b) return;
        var y1 = series.priceToCoordinate(b.hi), y2 = series.priceToCoordinate(b.lo); if (y1 == null || y2 == null) return;
        target.useBitmapCoordinateSpace(function (sc) {
            sc.context.fillStyle = b.color;
            sc.context.fillRect(0, Math.round(Math.min(y1, y2) * sc.verticalPixelRatio), sc.bitmapSize.width, Math.round(Math.abs(y2 - y1) * sc.verticalPixelRatio));
        });
    } };
    series.attachPrimitive(prim);
    return prim;
}
// Auto-fit with a smallest range. The engine stretches whatever is on screen over the whole pane, so a quiet stretch
// (CVD that hardly moved, OI within 0.1 %) was drawn as wild swings from top to bottom. fn(lo, hi) -> [lo, hi] widens it.
function fitProvider(fn) {
    return function (orig) {
        var r = orig(); if (!r || !r.priceRange) return r;
        var x = fn(r.priceRange.minValue, r.priceRange.maxValue);
        return Object.assign({}, r, { priceRange: { minValue: Math.min(x[0], r.priceRange.minValue), maxValue: Math.max(x[1], r.priceRange.maxValue) } });
    };
}
// at least `span` tall, around the middle of what is shown
function atLeast(span) { return fitProvider(function (lo, hi) { var m = (lo + hi) / 2, h = (typeof span === 'function' ? span(lo, hi) : span) / 2; return [m - h, m + h]; }); }
// bars around zero: the zero line stays in the middle, so up and down bars of one size look the same size
function aroundZero(least) { return fitProvider(function (lo, hi) { var m = Math.max(Math.abs(lo), Math.abs(hi), typeof least === 'function' ? least() : least || 0); return [-m, m]; }); }
// the usual (median) step per candle of a running sum over its last 200 candles, worked out again only when a candle opens
function usualStep(o, arr) {
    if (!arr) return 0;
    if (o.arr === arr && o.n === arr.length) return o.v;
    var st = [];
    for (var i = Math.max(1, arr.length - 200); i < arr.length; i++) if (arr[i] != null && arr[i - 1] != null) st.push(Math.abs(arr[i] - arr[i - 1]));
    st.sort(function (a, b) { return a - b; });
    o.arr = arr; o.n = arr.length; o.v = st.length ? st[st.length >> 1] : 0;
    return o.v;
}
var CVD_STEPS = 10, cvdStep = {}, spotStep = {};
SUBS.rsi = {
    create: function (pane, sid) {
        // 0-100 needs no 2 decimals: the axis reads 80 / 70 / 30 and the live value 58.6 (was 80.00 and 58.56)
        var merged = !!(sid && sid.indexOf('m_') === 0);
        var o = { line: chart.addSeries(LW.LineSeries, Object.assign(lineOpts('#A78BFA', !merged, sid), { priceFormat: OSC_FMT, autoscaleInfoProvider: fitProvider(function (lo, hi) {
            var c = S('rsi'); if (!merged) return [Math.min(c.os, c.ob), Math.max(c.os, c.ob)];
            // among other lines there is no axis to read it by: 50 is always the middle of the pane, so its height says high or low
            var d = Math.max(50 - lo, hi - 50, 50 - Math.min(c.os, c.ob), Math.max(c.os, c.ob) - 50, 25); return [50 - d, 50 + d];
        }) }), pane), pl: [], merged: merged };
        o.ma = chart.addSeries(LW.LineSeries, Object.assign(lineOpts('#F7C548', false, sid), { priceFormat: OSC_FMT }), pane);
        o.band = bandPrimitive(o.line, function () { var c = S('rsi'); return !o.merged && c.levels && c.band ? { hi: c.ob, lo: c.os, color: hexA(c.color, 0.08) } : null; });
        return o;
    },
    style: function (o) {
        var c = S('rsi');
        o.line.applyOptions({ color: lineInk(c.color), lineWidth: subWidth('rsi', c.width) });
        o.ma.applyOptions({ color: lineInk(c.maColor), lineWidth: 1, visible: c.maOn });
        o.pl.forEach(function (l) { try { o.line.removePriceLine(l); } catch (e) { /* gone */ } }); o.pl = [];
        if (c.levels) [c.ob, c.os].forEach(function (v) { o.pl.push(o.line.createPriceLine({ price: v, color: o.merged ? 'rgba(167,139,250,.22)' : 'rgba(132,142,156,.55)', lineWidth: 1, lineStyle: o.merged ? 1 : 2, axisLabelVisible: false })); });
        if (c.mid && !o.merged) o.pl.push(o.line.createPriceLine({ price: 50, color: 'rgba(132,142,156,.3)', lineWidth: 1, lineStyle: 1, axisLabelVisible: false }));
        if (o.band._req) o.band._req();
    },
    setData: function (o) { o.line.setData(pts(D.rsi)); o.ma.setData(S('rsi').maOn ? pts(D.rsiMa) : []); },
    update: function (o, i) { var r = ptAt(D.rsi, i); if (r) liveUpd(o.line, r); var m = S('rsi').maOn && ptAt(D.rsiMa, i); if (m) liveUpd(o.ma, m); },
    legend: function (i) {
        var c = S('rsi'); if (D.rsi[i] == null) return '';
        return '<span style="color:' + legCol(c.color) + '">RSI ' + c.period + ' ' + D.rsi[i].toFixed(1) + '</span>' +
            (c.maOn && D.rsiMa[i] != null ? ' <span style="color:' + legCol(c.maColor) + '">' + D.rsiMa[i].toFixed(1) + '</span>' : '');
    }
};
// MACD's digits: one more than the price, on the pane's axis and in its legend alike (the legend showed one fewer)
function macdDec() { return Math.min(8, precision + 1); }
SUBS.macd = {
    create: function (pane, sid) {
        return {
            hist: chart.addSeries(LW.HistogramSeries, Object.assign({ priceLineVisible: false, lastValueVisible: false }, sidOpt(sid)), pane),
            macd: chart.addSeries(LW.LineSeries, lineOpts('#2962FF', false, sid), pane),
            sig: chart.addSeries(LW.LineSeries, lineOpts('#FF9800', false, sid), pane)
        };
    },
    style: function (o) {
        var c = S('macd');
        var dec = macdDec(), pf = { type: 'custom', minMove: Math.pow(10, -dec), formatter: function (v) { return v.toFixed(dec); } };
        o.macd.applyOptions({ color: lineInk(c.cMacd), lineWidth: subWidth('macd', c.width), priceFormat: pf }); o.sig.applyOptions({ color: lineInk(c.cSig), lineWidth: subWidth('macd', c.width), priceFormat: pf });
        o.hist.applyOptions({ visible: c.hist, priceFormat: pf });
    },
    setData: function (o) { o.macd.setData(pts(D.macd)); o.sig.setData(pts(D.sig)); o.hist.setData(histPts()); },
    update: function (o, i) {
        var m = ptAt(D.macd, i);
        if (m) { liveUpd(o.macd, m); var sg = ptAt(D.sig, i); if (sg) liveUpd(o.sig, sg); if (D.hist[i] != null) liveUpd(o.hist, { time: candles[i].time, value: D.hist[i], color: histColor(D.hist[i], D.hist[i - 1]) }); }
    },
    legend: function (i) {
        var c = S('macd'), dec = macdDec();
        return D.macd[i] != null ? '<span style="color:' + legCol(c.cMacd) + '">MACD ' + D.macd[i].toFixed(dec) + '</span>' + (D.sig[i] != null ? ' <span style="color:' + legCol(c.cSig) + '">' + D.sig[i].toFixed(dec) + '</span>' : '') : '';
    }
};
// per-candle delta bars: fainter and lower where other lines share the pane
function deltaCol(v) { return hexA(v >= 0 ? C.up : C.down, sharedPane.cvd ? 0.22 : 0.30); }
SUBS.cvd = {
    create: function (pane, sid) {
        return {
            delta: chart.addSeries(LW.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: COMPACT, priceScaleId: sid ? sid + '_d' : '', autoscaleInfoProvider: aroundZero(function () { return 3 * usualStep(cvdStep, D.cvd); }) }, pane),
            spot: chart.addSeries(LW.LineSeries, Object.assign({ color: '#CBD5E1', lineWidth: 1, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false, priceFormat: COMPACT, autoscaleInfoProvider: atLeast(function () { return CVD_STEPS * usualStep(spotStep, spot.vals); }) }, sidOpt(sid)), pane),
            line: chart.addSeries(LW.LineSeries, Object.assign({ color: '#26C6DA', lineWidth: 2, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false, priceFormat: COMPACT, autoscaleInfoProvider: atLeast(function () { return CVD_STEPS * usualStep(cvdStep, D.cvd); }) }, sidOpt(sid)), pane),
            sid: sid || ''
        };
    },
    style: function (o) {
        var c = S('cvd');
        o.line.applyOptions({ color: lineInk(c.color), lineWidth: subWidth('cvd', c.width) }); o.delta.applyOptions({ visible: c.delta });
        // On one axis the spot line (a few hundred million) and the futures line (billions) squeezed each other flat; by
        // default the spot line gets a scale of its own, so both use the pane's height and their shapes can be compared.
        var own = c.spotAxis !== 'shared', sidS = own ? (o.sid || 'cvd') + '_spot' : (o.sid || 'right');
        o.spot.applyOptions({ color: lineInk(c.spotColor), lineWidth: 1, visible: spotOn(), priceScaleId: sidS, lastValueVisible: !own });
        if (own) { try { o.spot.priceScale().applyOptions({ visible: false, scaleMargins: PANE_MARGINS }); } catch (e) { /* older engine */ } }
    },
    setData: function (o) {
        o.delta.priceScale().applyOptions({ scaleMargins: { top: sharedPane.cvd ? 0.76 : 0.65, bottom: 0 } });
        o.line.setData(pts(D.cvd));
        o.spot.setData(spotOn() ? spotCvd() : []);
        var uf = deltaCol(1), df = deltaCol(-1);
        o.delta.setData(candles.map(function (c, i) { return { time: c.time, value: D.delta[i], color: D.delta[i] >= 0 ? uf : df }; }));
    },
    update: function (o, i) {
        o.line.update({ time: candles[i].time, value: D.cvd[i] });
        liveUpd(o.delta, { time: candles[i].time, value: D.delta[i], color: deltaCol(D.delta[i]) });
        if (spotOn() && spot.vals && spotMine()) {
            if (spot.vals[i] == null) {
                var sk = spot.map.get(candles[i].time);
                if (sk) {
                    var prev = null, fresh = i > 0 && P.cvdReset !== 'none' && cvdPeriod(candles[i].time) !== cvdPeriod(candles[i - 1].time);
                    if (!fresh) {
                        for (var pi = i - 1; pi >= 0; pi--) {
                            if (P.cvdReset !== 'none' && cvdPeriod(candles[i].time) !== cvdPeriod(candles[pi].time)) break;
                            if (spot.vals[pi] != null) { prev = spot.vals[pi]; break; }
                        }
                    }
                    spot.vals[i] = (prev == null ? 0 : prev) + 2 * sk.qb - sk.qv;
                }
            }
            if (spot.vals[i] != null) o.spot.update({ time: candles[i].time, value: spot.vals[i] });
        }
    },
    legend: function (i) {
        if (D.cvd[i] == null) return '';
        var h = '<span style="color:' + legCol(S('cvd').color) + '">CVD ' + signedVol(D.cvd[i]) + '</span>' + (D.cvdX[i] ? ' <span style="color:' + C.inkDim + '">합산</span>' : '');
        if (spotOn()) h += spot.none ? ' <span style="color:' + C.muted + '">현물 없음</span>' : spot.vals && spot.vals[i] != null ? ' <span style="color:' + legCol(S('cvd').spotColor) + '">현물 ' + signedVol(spot.vals[i]) + '</span>' : '';
        return h + (S('cvd').delta ? ' <span class="' + (D.delta[i] >= 0 ? 'up' : 'down') + '">Δ ' + signedVol(D.delta[i]) + '</span>' : '');
    }
};
// ---- spot CVD: Binance spot candles of the same coin (taker buy quote volume), live while the CVD pane is on ------------
var spot = { sym: null, iv: null, key: '', map: new Map(), from: 0, last: 0, none: false, busy: false, ws: null, wsT: 0, bo: { delay: 1000, upAt: 0 }, updT: 0, updLast: 0, vals: null, seq: 0, lastMsg: 0, probeAt: 0, reopen: false };
function spotOn() { var c = S('cvd'); return c.unit === 'usd' && c.spot; }
function spotSymbol() { var m = /^(1000000|10000|1000|100|1M)?([A-Z0-9]+?)USDT$/.exec(symbol); return m ? m[2] + 'USDT' : null; }
// the kept spot candles belong to the chart's coin and interval: they outlive a switch, and the last coin's spot CVD was
// drawn under the next one (for good on a coin without a spot market)
function spotMine() { return !spot.none && spot.key === symbol + '|' + interval; }
// the spot CVD on the chart's candles, reset like the perp one
function spotCvd() {
    var out = [], acc = 0, have = false;
    spot.vals = new Array(candles.length);
    if (!spotMine()) return out;
    for (var i = 0; i < candles.length; i++) {
        var c = candles[i], k = spot.map.get(c.time);
        if (i > 0 && P.cvdReset !== 'none' && cvdPeriod(c.time) !== cvdPeriod(candles[i - 1].time)) acc = 0;
        if (k) { acc += 2 * k.qb - k.qv; have = true; }
        if (have) { spot.vals[i] = acc; out.push({ time: c.time, value: acc }); }
    }
    return out;
}
// coins found without a Binance spot market, kept on this device so the failing request is made once, not on every load
function noSpot() { var o = LS.get('noSpot', {}); return o && typeof o === 'object' ? o : {}; }
function markNoSpot(sym) { var o = noSpot(); if (o[sym] !== 1) { o[sym] = 1; LS.set('noSpot', o); } }
// The kept spot candles outlived the chart's: a new one every candle from the socket for as long as the page lived (the
// whole app session), and older pages after the chart went back to its latest 1,500. Only the loaded candles' times are
// ever read, so the ones before the first loaded candle go once there are a good many more than candles (scrolling back
// asks for them again, as for any older page).
function spotTrim() {
    var n = candles.length; if (!n || spot.map.size <= n + 1100) return;
    var first = candles[0].time;
    spot.map.forEach(function (v, t) { if (t < first) spot.map.delete(t); });
    if (spot.from && spot.from < first) spot.from = first;
}
// a page of spot candles came in: only the spot line changes (the whole pane was rebuilt for each of up to 20 pages)
function spotRefresh() { clearTimeout(spot.updT); spot.updT = 0; spotTrim(); var o = subLive.cvd; if (o) { o.spot.setData(spotOn() ? spotCvd() : []); scheduleLegend(); } }
// a candle of a REST answer; one the socket carried further while the request was on its way stays
function spotPut(k) {
    var t = Math.floor(k[0] / 1000), had = spot.map.get(t);
    if (!had || !(had.qv > +k[7])) spot.map.set(t, { qv: +k[7], qb: +k[10] });
    return t;
}
// fetch what the loaded candles need (older pages too), 1,000 spot candles a request
function spotFill() {
    if (!ind.cvd || !spotOn() || !candles.length || !active) return;
    // no spot name to read (a coin named in other letters): the kept candles are let go too, or back on the last coin they
    // were taken for its own with none set, and its spot CVD read 현물 없음 until the interval changed
    var sym = spotSymbol(); if (!sym) { spot.sym = null; spot.none = true; spotRefresh(); return; }
    if (spot.sym !== sym || spot.iv !== interval) { spot.sym = sym; spot.iv = interval; spot.map = new Map(); spot.from = 0; spot.last = 0; spot.none = noSpot()[sym] === 1; spot.seq++; spot.busy = false; }
    // two futures coins on one spot coin (a 1000-unit contract next to the plain one): the same kept spot candles serve both, but the
    // owner was only set on a reset, so after a switch between them the spot CVD stayed empty until the interval changed
    spot.key = symbol + '|' + interval;
    if (spot.none) { spotRefresh(); return; }
    if (spot.busy) return;
    var first = candles[0].time;
    if (spot.from && spot.from <= first) return;
    var end = spot.from ? spot.from * 1000 - 1 : Date.now(), seq = spot.seq, fetched = false;
    spot.busy = true;
    netFetch('https://api.binance.com/api/v3/klines?symbol=' + sym + '&interval=' + interval + '&endTime=' + end + '&limit=1000', null, function (r) {
        if (r.status === 400) { spot.none = true; markNoSpot(sym); spotLive(false); return null; }   // no spot market for this coin (stocks, commodities ...)
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
    }).then(function (rows) {
        if (seq !== spot.seq || !rows) return;
        fetched = true;
        rows.forEach(spotPut);
        if (rows.length) spot.last = Math.max(spot.last || 0, Math.floor(rows[rows.length - 1][0] / 1000));
        spot.from = rows.length ? Math.floor(rows[0][0] / 1000) : first;
        if (rows.length < 1000) spot.from = Math.min(spot.from, first);       // listed later than our first candle
    }).catch(function () { /* the perp CVD still works */ }).then(function () {
        // an answer for a coin or interval left meanwhile is not the one in flight now: clearing busy for it let the next
        // full repaint ask for the new page a second time while the first was still on its way
        if (seq !== spot.seq) return;
        spot.busy = false;
        spotRefresh();
        if (fetched && !spot.none && spot.from > first) spotFill();
    });
}
function spotLive(on) {
    var sym = spotSymbol();
    if (spot.ws && (!on || spot.wsKey !== sym + interval)) { try { spot.ws.close(); } catch (e) { /* ignore */ } spot.ws = null; }
    clearTimeout(spot.wsT); spot.wsT = 0;
    clearTimeout(spot.updT); spot.updT = 0;
    if (!on) { spot.bo = { delay: 1000, upAt: 0 }; spot.reopen = false; }
    if (!on || !sym || spot.none || spot.ws) return;
    var key = sym + interval, ws; spot.tryAt = Date.now();
    try { ws = new WebSocket('wss://stream.binance.com:9443/ws/' + sym.toLowerCase() + '@kline_' + interval); } catch (e) { return; }
    spot.ws = ws; spot.wsKey = key;
    ws.onopen = function () {
        if (spot.ws !== ws) return;
        spot.bo.hung = 0; sockPace.note(Date.now() - spot.tryAt);
        spot.bo.upAt = spot.lastMsg = Date.now(); spot.probeAt = 0;
        // opened again (a dropped connection, Binance's 24-hour cut-off): the spot candles that closed meanwhile were never
        // sent, and the spot CVD skipped them for good (its line drifted from then on). They are asked for, as on a return.
        if (spot.reopen && !spot.busy && spotMine() && spot.last) spotTail(spotFill);
        spot.reopen = true;
    };
    ws.onmessage = function (e) {
        if (spot.ws === ws) spot.lastMsg = Date.now();
        var m; try { m = JSON.parse(e.data); } catch (err) { return; }
        var k = m && m.k; if (!k || spot.wsKey !== key) return;
        var t = Math.floor(k.t / 1000); spot.map.set(t, { qv: +k.q, qb: +k.Q }); if (t > (spot.last || 0)) { spot.last = t; spotTrim(); }
        var n = candles.length; if (!n || !subLive.cvd || !spot.vals) return;
        // A spot candle's closing update (sent every 2 s) can come after the futures candle after it has opened: it was
        // dropped here, so the closed candle kept a running sum a few seconds short and every later value was summed from
        // it (the line drifted from what a reload draws). The line is summed again from the kept candles, once per candle.
        if (n > 1 && candles[n - 2].time === t) { spotRefresh(); return; }
        if (candles[n - 1].time !== t) return;
        var prev = null, fresh = n > 1 && P.cvdReset !== 'none' && cvdPeriod(t) !== cvdPeriod(candles[n - 2].time);
        if (!fresh) {
            for (var pi = n - 2; pi >= 0; pi--) {
                if (P.cvdReset !== 'none' && cvdPeriod(t) !== cvdPeriod(candles[pi].time)) break;
                if (spot.vals[pi] != null) { prev = spot.vals[pi]; break; }
            }
        }
        var val = (prev == null ? 0 : prev) + 2 * +k.Q - +k.q;
        spot.vals[n - 1] = val;
        var now = Date.now(), gap = indGap();
        if (now - spot.updLast >= gap) {
            clearTimeout(spot.updT); spot.updT = 0; spot.updLast = now;
            subLive.cvd.spot.update({ time: t, value: val });
        } else if (!spot.updT) {
            spot.updT = setTimeout(function () {
                spot.updT = 0; spot.updLast = Date.now();
                var m2 = candles.length;
                if (active && m2 && subLive.cvd && spot.vals && spot.vals[m2 - 1] != null) {
                    subLive.cvd.spot.update({ time: candles[m2 - 1].time, value: spot.vals[m2 - 1] });
                }
            }, Math.max(0, gap - (now - spot.updLast)));
        }
    };
    ws.onclose = function () { if (spot.ws === ws) { spot.ws = null; spotRetry(); } };
}
function spotRetry() {
    clearTimeout(spot.wsT);
    spot.wsT = setTimeout(function () { spot.wsT = 0; if (CVDSPOT.running) spotLive(ind.cvd && active && spotOn()); }, nextDelay(spot.bo, 15000));
}
// The spot socket had no watch of its own: one that died without a close (Wi-Fi to mobile data) left the spot CVD
// frozen while the futures side reconnected within 40 s. Silent for QUIET_MS, it is asked a question; no word within
// ANSWER_MS more and it is replaced (the reopen fills in the candles missed). From the 1-second clock: no extra wakeup.
function spotWatch(now) {
    var ws = spot.ws; if (!ws) return;
    if (ws.readyState === 0 && now - spot.tryAt >= connectMs(spot.bo)) { spot.bo.hung = (spot.bo.hung || 0) + 1; spot.ws = null; try { ws.close(); } catch (e) { /* gone */ } spotRetry(); return; }
    if (ws.readyState !== 1) return;
    if (now - spot.lastMsg < QUIET_MS) { spot.probeAt = 0; return; }
    if (!spot.probeAt) { spot.probeAt = now; try { ws.send('{"method":"LIST_SUBSCRIPTIONS","id":3}'); } catch (e) { /* closing */ } }
    else if (now - spot.probeAt >= ANSWER_MS) { spot.probeAt = 0; spot.ws = null; try { ws.close(); } catch (e) { /* gone */ } spotRetry(); }
}
// Back on the chart (the app or the tab was away, the pane shown again) with the same coin and interval: the spot candles
// kept stay, and only the ones missed meanwhile are asked for. The kept ones used to be thrown away on every stop, so
// each return downloaded the first 1,000 spot candles again (and every older page the chart had scrolled back to), where
// the futures candles were already only resynced. Away for longer than a page, or a failed request: starts over.
function spotTail(done) {
    var missed = Math.ceil((Date.now() / 1000 - spot.last) / curSec()), seq = spot.seq, ok = false;
    if (!(missed >= 0) || missed > 990) { spot.sym = null; done(); return; }
    spot.busy = true;
    netJson('https://api.binance.com/api/v3/klines?symbol=' + spot.sym + '&interval=' + interval + '&startTime=' + spot.last * 1000 + '&limit=' + Math.min(1000, missed + 2)).then(function (rows) {
        if (seq !== spot.seq || !Array.isArray(rows)) return;
        rows.forEach(function (k) { var t = spotPut(k); if (t > spot.last) spot.last = t; });
        ok = true;
    }).catch(function () { /* start over below */ }).then(function () {
        if (seq !== spot.seq) return;
        spot.busy = false;
        if (!ok) spot.sym = null;
        spotRefresh(); done();
    });
}
var CVDSPOT = {
    byInterval: true,
    start: function () {
        if (spotMine() && spot.sym === spotSymbol() && spot.last && spot.map.size && ind.cvd && spotOn() && active) spotTail(spotFill);
        else spotFill();
        spotLive(true);
    },
    stop: function () { spotLive(false); spot.seq++; spot.busy = false; }
};

// ---- features: self-contained data feeds/overlays (order book, liquidations ...) -----------------------------------
var features = { cvdspot: CVDSPOT }; CVDSPOT.running = false;
var FEATURE_IND = { cvdspot: function () { return ind.cvd && spotOn(); } };
// Sub-pane-only features pause while their pane is hidden behind a maximized pane (max) or folded (col, see FOLD_KEEPS).
var PANE_FEATURE = { cvdspot: 'cvd', oi: 'oi', fund: 'fund', lsr: 'lsr', cbp: 'cbp', dvol: 'dvol', whale: 'whale' };
// A folded pane still shows each indicator's number on its one line: the ones that only ask now and then (REST) keep
// going for it, the ones that hold a socket open stop.
var FOLD_KEEPS = { oi: 1, fund: 1, lsr: 1, cbp: 1, dvol: 1 };
function paneVisible(k) {
    if (paneLay.main.indexOf(k) >= 0) return !paneLay.max;
    for (var gi = 0; gi < paneLay.groups.length; gi++) {
        var g = paneLay.groups[gi];
        if (g.indexOf(k) >= 0) {
            if (paneLay.max) return isMax(g);
            return !!FOLD_KEEPS[k] || !isCol(g);
        }
    }
    return !paneLay.max;
}
var featureNote = '';
function syncFeatures() {
    // the order-flow features (order book, liquidations, OI, funding ...) read Binance's own data only
    var binance = venueOf(symbol) === 'bn';
    Object.keys(features).forEach(function (key) {
        var f = features[key], on = !!(FEATURE_IND[key] ? FEATURE_IND[key]() : ind[key]);
        if (on && !binance && active && candles.length && featureNote !== symbol) { featureNote = symbol; toast('이 지표는 바이낸스 종목에서만 나와요'); }
        var shown = !PANE_FEATURE[key] || paneVisible(PANE_FEATURE[key]);
        var want = on && shown && binance && active && candles.length > 0 && !provisional && !rpActive() && loadedKey === symbol + '|' + interval;
        if (want && !f.running) { f.running = true; try { f.start(); } catch (e) { console.error(e); } }
        else if (!want && f.running) { f.running = false; try { f.stop(); } catch (e) { console.error(e); } }
    });
}
// all=true: symbol changed (everything restarts); otherwise only interval-dependent features restart
function stopFeatures(all) {
    Object.keys(features).forEach(function (key) {
        var f = features[key];
        if (f.running && (all || f.byInterval)) { f.running = false; try { f.stop(); } catch (e) { console.error(e); } }
    });
}

function applyType() {
    candleSeries.applyOptions({ visible: chartType === 'candle' || chartType === 'ha' });
    lineSeries.applyOptions({ visible: chartType === 'line' });
    areaSeries.applyOptions({ visible: chartType === 'area' });
    barSeries.applyOptions({ visible: chartType === 'bar' });
    baseSeries.applyOptions({ visible: chartType === 'baseline' });
    if (chartType === 'ha') toHA();
    DR.attachTo(mainSeries());
    setAllData();
    if (CF._rp && CF._rp.hasMarks()) CF._rp.marks();
}
// Each lower pane gets a small tag row (name, ⚙, ✕) like pro charting apps; merged indicators share one row.
var PANE_NAME = { rsi: 'RSI', macd: 'MACD', cvd: 'CVD', oi: 'OI', liq: 'Liquidations' };
function paneTagColor(key) {
    try {
        if (key === 'rsi') return S('rsi').color;
        if (key === 'macd') return S('macd').cMacd;
        if (key === 'cvd') return S('cvd').color;
        if (key === 'oi') return S('oi').color;
        if (key === 'liq') return C.down;
    } catch (e) { /* schema not registered yet */ }
    return C.inkDim;
}
var tagsRaf = 0, paneRowEls = [], paneTagEls = [];
function scheduleTags() { if (tagsRaf) return; tagsRaf = requestAnimationFrame(function () { tagsRaf = 0; layoutPaneTags(); }); }
function layoutPaneTags() {
    var box = $('pane_tags'), ps = chart.panes();
    if (!box) return;
    // the rows end where the price axis starts (it is wider than 60 px for values like -4.65B or 0.00001234)
    syncRightInset();
    var base = chartEl.getBoundingClientRect().top;
    // name (replaced by the live values), and on tap: settings, pane menu, off
    function tagHtml(k) {
        var m = memberOf(k); if (!m) return '';
        var ek = escHtml(k), ec = escHtml(legCol(m.color()));
        return '<span class="ptag' + (openTag === k ? ' open' : '') + (isHid(k) ? ' off' : '') + '" style="color:' + ec + '"><button class="pname" data-k="' + ek + '" data-a="name">' + escHtml(m.name()) + '</button><span class="pbtns">' +
            '<button class="pbtn grip" data-k="' + ek + '" data-a="grip" aria-label="끌어서 옮기기">' + GRIP + '</button>' + eyeBtn(k, isHid(k), 'pbtn') +
            '<button class="pbtn" data-k="' + ek + '" data-a="cfg" aria-label="설정">⚙</button><button class="pbtn" data-k="' + ek + '" data-a="menu" aria-label="창 메뉴">⋯</button>' +
            '<button class="pbtn" data-k="' + ek + '" data-a="x" aria-label="끄기">✕</button></span></span>';
    }
    // a maximized pane hides the others: their tags and the chart legend go too
    var maxed = visGroups.some(function (v) { return isMax(v.g); });
    document.body.classList.toggle('pane-max', maxed);
    var tops = [], structParts = [];
    visGroups.forEach(function (v) {
        var el = ps[v.pane] && ps[v.pane].getHTMLElement && ps[v.pane].getHTMLElement();
        if (!el || (maxed && !isMax(v.g))) return;
        var top = Math.round(el.getBoundingClientRect().top - base + 3);
        var state = isMax(v.g) ? ['max', '최대화 해제'] : isCol(v.g) ? ['col', '펼치기'] : null;
        tops.push(top);
        structParts.push('<div class="ptag-row"' + (state ? '' : ' data-pane="' + v.pane + '"') + '>' + v.keys.map(tagHtml).join('') +
            (state ? '<span class="ptag"><button class="pname" data-k="' + escHtml(v.keys[0]) + '" data-a="' + state[0] + '">' + state[1] + '</button></span>' : '') + '</div>');
    });
    var structSig = structParts.join('');
    if (box.__struct !== structSig) {
        // preserve horizontal scroll of any row the user swiped before rebuilding DOM structure
        var keep = {};
        for (var ki = 0; ki < paneRowEls.length; ki++) {
            var kr = paneRowEls[ki], kt = kr.querySelector('.pname');
            if (kt && kr.scrollLeft) keep[kt.getAttribute('data-k')] = kr.scrollLeft;
        }
        box.innerHTML = structSig;
        box.__struct = structSig;
        paneRowEls = Array.prototype.slice.call(box.querySelectorAll('.ptag-row'));
        paneTagEls = Array.prototype.slice.call(box.querySelectorAll('.pname[data-a="name"]'));
        for (var ri = 0; ri < paneRowEls.length; ri++) {
            paneRowEls[ri].style.top = tops[ri] + 'px';
        }
        fillPaneValues(lastLegendI);
        for (var ri2 = 0; ri2 < paneRowEls.length; ri2++) {
            var rowEl = paneRowEls[ri2], rt = rowEl.querySelector('.pname'), rk = rt && rt.getAttribute('data-k');
            if (rk && keep[rk] && !rowEl.scrollLeft) rowEl.scrollLeft = keep[rk];
        }
    } else {
        for (var ti = 0; ti < paneRowEls.length; ti++) {
            var topStr = tops[ti] + 'px';
            if (paneRowEls[ti].style.top !== topStr) paneRowEls[ti].style.top = topStr;
        }
    }
    fitPaneTags();
    layoutPaneResizers();
}
// each pane shows its indicators' values at the crosshair candle (or the newest), like TradingView's pane legends
var lastLegendI = -1;
function fillPaneValues(i) {
    lastLegendI = i;
    if (!paneTagEls.length) return;
    if (!candles.length) {                              // no data (a failed load): the names only, never the last coin's values
        for (var ei = 0; ei < paneTagEls.length; ei++) {
            var eb = paneTagEls[ei], em = memberOf(eb.getAttribute('data-k')), eh = em ? escHtml(em.name()) : '';
            if (eb.__h !== eh) { eb.__h = eh; eb.innerHTML = eh; }
        }
        return;
    }
    if (i < 0 || i >= candles.length) i = candles.length - 1;
    var dotMode = S('chart').paneNames === 'dot';
    for (var bi = 0; bi < paneTagEls.length; bi++) {
        var b = paneTagEls[bi], k = b.getAttribute('data-k'), m = memberOf(k); if (!m) continue;
        // a tapped tag (open) may say more than fits next to the others
        var h = ''; try { h = isHid(k) ? '' : m.legend(i, openTag === k) || ''; } catch (e) { /* member gone */ }
        h = h || escHtml(m.name());
        // a thin pane (landscape, many panes) shows a dot like the '점만' option: its names lay on the lines
        var row = b.closest && b.closest('.ptag-row'), thin = row && thinPane[row.getAttribute('data-pane')];
        if ((dotMode || thin) && openTag !== k) h = '●';
        if (b.__h !== h) {
            b.__h = h; b.innerHTML = h;
            // A ticking value keeps its length and so its width (give or take a few px of digit shapes): the row is
            // measured again (a layout read) only when the text got longer or shorter, or the row was close to full.
            var len = h.replace(/<[^>]*>/g, '').length;
            if (b.__len !== len || !(row && Math.abs(row.__room) > 12)) fitSoon();
            b.__len = len;
        }
    }
}
var fitT = 0;
function fitSoon() { if (fitT) return; fitT = setTimeout(function () { fitT = 0; fitPaneOverflow(); }, 400); }
function fitPaneOverflow() {
    for (var i = 0; i < paneRowEls.length; i++) {
        var row = paneRowEls[i];
        var room = row.__room = row.clientWidth + 2 - row.scrollWidth, more = room < 0;
        if (row.classList.contains('more') !== more) row.classList.toggle('more', more);
    }
}
// The tag row sits at the top of its pane like TradingView's pane legends: one line (more indicators scroll sideways).
// It used to wrap, and the scales made room for every wrapped line, so a few merged indicators ate half of a small pane.
var paneTagRoom = {}, thinPane = {};
function fitPaneTags() {
    // where several indicators share a tall enough pane, the name row is kept clear above the lines, so a yellow OI or
    // cyan CVD line does not run through the numbers; other panes keep their whole height and the row lies over it
    if (!paneRowEls.length) return;
    fitPaneOverflow();
    var ps = chart.panes(), chartH = chartEl.clientHeight;
    for (var i = 0; i < paneRowEls.length; i++) {
        var row = paneRowEls[i], dp = row.getAttribute('data-pane');
        if (!dp) continue;
        var p = +dp, el = ps[p] && ps[p].getHTMLElement && ps[p].getHTMLElement(); if (!el) continue;
        var h = el.getBoundingClientRect().height; if (!(h > 0)) continue;
        var thin = h < 56 && chartH < 500;   // landscape phone only: upright keeps the names
        if (!!thinPane[p] !== thin) { thinPane[p] = thin; setTimeout(function () { fillPaneValues(lastLegendI); }, 0); }
        var many = visGroups.some(function (v) { return v.pane === p && v.keys.some(function (k) { return sharedPane[k]; }); });
        var top = many && h >= 100 ? 20 / h : PANE_MARGINS.top, key = Math.round(top * 100);
        if (paneTagRoom[p] === key) continue;
        paneTagRoom[p] = key;
        try { chart.priceScale('right', p).applyOptions({ scaleMargins: { top: top, bottom: PANE_MARGINS.bottom } }); } catch (e) { /* older engine */ }
        memberScales(p).forEach(function (sc) { try { var o = sc.options().scaleMargins; if (o && o.top <= 0.5) sc.applyOptions({ scaleMargins: { top: top, bottom: PANE_MARGINS.bottom } }); } catch (e) { /* gone */ } });
    }
}
var openTag = null, openTagT = 0;
// TradingView-style mobile pane selection & border resize: crisp 1px accent frame, generous invisible touch strip
// (plus vertical drag pass-through from .ptag-row) so thumbs resize effortlessly on the first drag without bulky handles.
var activePane = 0, activePaneT = 0, paneSelBox = null, paneGrips = [], paneResize = null, paneResizeEndT = 0, paneGripTap = { sep: 0, t: 0 };
function paneOfKey(k) {
    for (var i = 0; i < visGroups.length; i++) if (visGroups[i].keys.indexOf(k) >= 0) return visGroups[i].pane;
    return 0;
}
function setActivePane(p, ms) {
    clearTimeout(activePaneT); activePaneT = 0;
    var maxed = visGroups.some(function (v) { return isMax(v.g); });
    if (maxed || !visGroups.length || !(p >= 1 && p <= visGroups.length)) p = 0;
    activePane = p;
    if (activePane && !paneResize) {
        activePaneT = setTimeout(function () { if (!paneResize) setActivePane(0); }, ms || 8000);
    }
    layoutPaneResizers();
}
function startPaneResize(sep, pointerId, clientY, captureEl) {
    if (paneLay.max || DR.tool || paneDrag || document.body.classList.contains('sheet-open')) return false;
    var topIdx = sep - 1, botIdx = sep, ps = chart.panes();
    if (!(sep >= 1 && sep < ps.length) || !ps[topIdx] || !ps[botIdx]) return false;
    var h0 = [], sf0 = [], totalH = 0;
    for (var i = 0; i < ps.length; i++) {
        var el = ps[i].getHTMLElement && ps[i].getHTMLElement();
        var ph = el ? el.getBoundingClientRect().height : (ps[i].getHeight ? ps[i].getHeight() : 0);
        h0.push(ph); totalH += ph;
        sf0.push(ps[i].getStretchFactor ? ps[i].getStretchFactor() : 1);
    }
    var pairH = h0[topIdx] + h0[botIdx], pairSF = sf0[topIdx] + sf0[botIdx];
    if (!(pairH > 20) || !(pairSF > 0)) return false;
    var g = null;
    for (var gi = 0; gi < paneGrips.length; gi++) if (paneGrips[gi]._sep === sep) { g = paneGrips[gi]; break; }
    var focus = activePane === topIdx && topIdx > 0 ? topIdx : botIdx;
    paneResize = { g: g, id: pointerId, sep: sep, topIdx: topIdx, botIdx: botIdx, focus: focus, y0: clientY, h0: h0, totalH: totalH, pairH: pairH, pairSF: pairSF, moved: false, unfolded: false, raf: 0, lastY: clientY };
    if (captureEl) { try { captureEl.setPointerCapture(pointerId); } catch (er) { /* old */ } }
    setActivePane(focus);
    return true;
}
function applyPaneResize(y) {
    var r = paneResize; if (!r) return;
    var dy = y - r.y0;
    if (!r.moved && Math.abs(dy) >= 2) {
        r.moved = true;
        if (r.g) r.g.classList.add('drag');
        document.body.classList.add('pane-resizing');
        try { if (navigator.vibrate) navigator.vibrate(6); } catch (er) { /* not allowed */ }
    }
    if (!r.moved) return;
    var topV = r.topIdx > 0 ? visGroups[r.topIdx - 1] : null, botV = visGroups[r.botIdx - 1];
    var baseMin = Math.min(36, Math.floor(r.pairH / 2));
    var minBot = botV && isStrip(botV.g) ? Math.min(baseMin, r.h0[r.botIdx]) : baseMin;
    var minTop = r.topIdx === 0
        ? Math.min(Math.max(80, Math.round(r.totalH * 0.2)), Math.max(baseMin, r.pairH - minBot))
        : (topV && isStrip(topV.g) ? Math.min(baseMin, r.h0[r.topIdx]) : baseMin);
    var nhTop = clampN(r.h0[r.topIdx] + dy, minTop, Math.max(minTop, r.pairH - minBot));
    var nhBot = r.pairH - nhTop;
    var ps = chart.panes();
    if (!ps[r.topIdx] || !ps[r.botIdx]) return;
    // Dragging a collapsed pane open automatically unfolds it so its lines and axis reappear immediately
    if (topV && isCol(topV.g) && nhTop > 34) { unfold(topV.g); applySubs(); syncFeatures(); }
    if (botV && isCol(botV.g) && nhBot > 34) { unfold(botV.g); applySubs(); syncFeatures(); }
    var sfTop = Math.max(0.01, r.pairSF * (nhTop / r.pairH));
    var sfBot = Math.max(0.01, r.pairSF * (nhBot / r.pairH));
    try {
        ps[r.topIdx].setStretchFactor(sfTop);
        ps[r.botIdx].setStretchFactor(sfBot);
    } catch (er) { /* older engine */ }
    layoutPaneTags();
    redrawLayers();
}
function finishPaneResize(e, cancel) {
    var r = paneResize; if (!r || (e && e.pointerId !== r.id)) return;
    if (r.raf) { cancelAnimationFrame(r.raf); r.raf = 0; if (!cancel) applyPaneResize(r.lastY); }
    paneResize = null;
    if (r.g) r.g.classList.remove('drag');
    document.body.classList.remove('pane-resizing');
    if (r.moved && !cancel) {
        paneResizeEndT = Date.now();
        paneDragEndT = paneResizeEndT;
        var ps = chart.panes();
        leaveAuto();
        try {
            if (r.topIdx === 0 && ps[0] && ps[0].getStretchFactor) paneLay.mainH = ps[0].getStretchFactor();
            [r.topIdx, r.botIdx].forEach(function (idx) {
                if (idx <= 0 || !ps[idx] || !ps[idx].getStretchFactor) return;
                var v = visGroups[idx - 1]; if (!v || isStrip(v.g)) return;
                var f = ps[idx].getStretchFactor();
                v.g.forEach(function (k) { paneLay.h[k] = f; });
            });
            appliedH = ps.map(function (p) { return p.getStretchFactor ? p.getStretchFactor() : 0; });
        } catch (er) { /* older engine */ }
        savePaneLay();
        if (visGroups.some(function (v) { return isStrip(v.g); })) applyPaneHeights();   // a strip goes back to one row
        scheduleTags();
        setActivePane(r.focus, 4500);
    } else if (!r.moved && !cancel) {
        var now = Date.now();
        if (paneGripTap.sep === r.sep && now - paneGripTap.t < 320) {
            paneGripTap.sep = 0; paneGripTap.t = 0;
            var v0 = visGroups[r.botIdx - 1];
            if (v0 && v0.keys.length) {
                setActivePane(0);
                paneAct(v0.keys[0], 'even');
                toast('지표 창 높이를 자동 정렬했어요');
            }
        } else {
            paneGripTap.sep = r.sep; paneGripTap.t = now;
            setActivePane(r.focus, 8000);
        }
    } else {
        setActivePane(r.focus, 4500);
    }
}
function makePaneGrip(box) {
    var g = document.createElement('div');
    g.className = 'pane-grip';
    g.setAttribute('aria-label', '지표 창 높이 조절');
    g._sep = 0;
    g.addEventListener('pointerdown', function (e) {
        if (!e.isPrimary) return;
        if (!startPaneResize(g._sep, e.pointerId, e.clientY, g)) return;
        e.preventDefault(); e.stopPropagation();
    });
    box.appendChild(g);
    return g;
}
window.addEventListener('pointermove', function (e) {
    if (!paneResize || e.pointerId !== paneResize.id) return;
    paneResize.lastY = e.clientY;
    if (!paneResize.raf) {
        paneResize.raf = requestAnimationFrame(function () {
            if (!paneResize) return;
            paneResize.raf = 0;
            applyPaneResize(paneResize.lastY);
        });
    }
    if (e.cancelable) e.preventDefault();
}, { passive: false });
window.addEventListener('pointerup', function (e) { if (paneResize) finishPaneResize(e, false); });
window.addEventListener('pointercancel', function (e) { if (paneResize) finishPaneResize(e, true); });
function layoutPaneResizers() {
    var box = $('pane_resizers'); if (!box) return;
    var maxed = visGroups.some(function (v) { return isMax(v.g); });
    if (!visGroups.length || maxed) {
        if (paneSelBox) paneSelBox.style.display = 'none';
        for (var k = 0; k < paneGrips.length; k++) paneGrips[k].style.display = 'none';
        if (activePane) { activePane = 0; clearTimeout(activePaneT); activePaneT = 0; }
        return;
    }
    if (!paneSelBox) {
        paneSelBox = document.createElement('div');
        paneSelBox.className = 'pane-sel-box';
        paneSelBox.style.display = 'none';
        box.appendChild(paneSelBox);
    }
    var ps = chart.panes(), base = chartEl.getBoundingClientRect().top, matchedSel = false;
    for (var i = 0; i < visGroups.length; i++) {
        var v = visGroups[i], el = ps[v.pane] && ps[v.pane].getHTMLElement && ps[v.pane].getHTMLElement();
        var g = paneGrips[i] || (paneGrips[i] = makePaneGrip(box));
        if (!el) { g.style.display = 'none'; continue; }
        var rect = el.getBoundingClientRect(), top = Math.round(rect.top - base), h = Math.round(rect.height);
        g._sep = v.pane;
        g.style.display = '';
        g.style.top = top + 'px';
        var isAct = activePane > 0 && (v.pane === activePane || v.pane === activePane + 1);
        g.classList.toggle('active', isAct);
        if (v.pane === activePane) {
            matchedSel = true;
            paneSelBox.style.display = '';
            paneSelBox.style.top = top + 'px';
            paneSelBox.style.height = Math.max(0, h) + 'px';
        }
    }
    for (var j = visGroups.length; j < paneGrips.length; j++) paneGrips[j].style.display = 'none';
    if (!matchedSel) {
        paneSelBox.style.display = 'none';
        if (activePane && !paneResize) { activePane = 0; clearTimeout(activePaneT); activePaneT = 0; }
    }
}
// a tapped pane name (or a tapped line in its pane) shows the buttons and thickens the lines, like a selected legend row
function setOpenTag(k) {
    clearTimeout(openTagT);
    openTag = k || null;
    if (openTag) { if (legendSel) { legendSel = null; clearTimeout(legendSelT); scheduleLegend(); } openTagT = setTimeout(function () { setOpenTag(null); }, 6000); }
    highlightLines(openTag || legendSel);
    layoutPaneTags();
    // in a merged pane the name line scrolls sideways: bring the opened name and all its buttons into view
    var t = openTag && $('pane_tags').querySelector('.ptag.open'), row = t && t.parentNode;
    if (t && row) {
        var l = t.offsetLeft, r = l + t.offsetWidth;
        if (r > row.scrollLeft + row.clientWidth) row.scrollLeft = r - row.clientWidth;
        if (l < row.scrollLeft) row.scrollLeft = l;
    }
}
$('pane_tags').addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button'); if (!b) return;
    var k = b.getAttribute('data-k'), act = b.getAttribute('data-a'), m = memberOf(k);
    if (act === 'name') { var next = openTag === k ? null : k; setOpenTag(next); setActivePane(next ? paneOfKey(next) : 0); return; }
    if (act === 'grip') { gripHint(); setOpenTag(k); setActivePane(paneOfKey(k)); return; }   // a tap (no drag) on the handle: say how it works, stay open
    setOpenTag(null);
    setActivePane(0);
    if (!m) return;
    if (act === 'cfg') m.settings();
    else if (act === 'eye') { setHid(k, !isHid(k)); setOpenTag(k); return; }
    else if (act === 'menu') openPaneMenu(k);
    else if (act === 'x') closeWithUndo(k);
    else if (act === 'max' || act === 'col') { paneAct(k, act); return; }
    layoutPaneTags();
});
// a turn of the phone changes the height: auto heights and folded strips are worked out again for it
var resizeHT = 0;
if (window.ResizeObserver) new ResizeObserver(function () {
    lgDirty = true;                                                  // the legend's lines wrap again at the new width
    requestAnimationFrame(placeAxisGrip);
    scheduleTags();
    clearTimeout(resizeHT); resizeHT = setTimeout(function () { if (visGroups.length) { readPaneHeights(); applyPaneHeights(); scheduleTags(); } setTimeout(scheduleLegend, 60); }, 250);   // the legend's height cap follows the new price pane
}).observe($('chart'));

function applyIndicators() {
    if (hiKey) { clearTimeout(legendSelT); legendSel = null; clearTimeout(openTagT); openTag = null; highlightLines(null); }
    if (D.done) {
        for (var di = 0; di < CORE_CALC_KEYS.length; di++) {
            var dk = CORE_CALC_KEYS[di];
            if (!ind[dk]) D.done[dk] = false;
        }
    }
    if (candles.length) {
        var need = maS.length !== S('ma').lines.length || emaS.length !== S('ema').lines.length;
        for (var ci = 0; !need && ci < CORE_CALC_KEYS.length; ci++) {
            var ck = CORE_CALC_KEYS[ci];
            if (ind[ck] && (!D.done || !D.done[ck])) { need = true; break; }
        }
        if (need) { D = newD(); computeAllInd(); }
    }
    var vis = function (s, on) { s.applyOptions({ visible: !!on }); };
    vis(volSeries, ind.vol); maS.forEach(function (s, k) { vis(s, ind.ma && P.ma[k] && P.ma[k].on); }); emaS.forEach(function (s, k) { vis(s, ind.ema && P.ema[k] && P.ema[k].on); });
    vis(bUpS, ind.boll); vis(bMidS, ind.boll && S('boll').midOn); vis(bLoS, ind.boll);
    var vwc = S('vwap'); vis(volMaS, ind.vol && S('vol').maOn);
    vis(vwS, ind.vwap); vis(vwU1, ind.vwap && vwc.b1); vis(vwL1, ind.vwap && vwc.b1); vis(vwU2, ind.vwap && vwc.b2); vis(vwL2, ind.vwap && vwc.b2);
    vis(stS, ind.st);
    applyStyles();
    var relaid = applySubs();
    setAllData(relaid);
    scheduleTags();
    var extra = Object.keys(ind).some(function (k) { return k !== 'vol' && ind[k]; });
    $('ind_btn').className = 'tb-btn' + (extra ? ' on' : '');
    syncFeatures();
    scheduleLegend();
}

// ---- styling driven by the settings schemas ------------------------------------------------------------------------
function applyStyles() {
    volSeries.priceScale().applyOptions({ scaleMargins: { top: 1 - S('vol').height / 100, bottom: 0 } });
    var m = S('ma'), e = S('ema'), b = S('boll');
    fitPool(maS, m.lines.length); fitPool(emaS, e.lines.length);
    maS.forEach(function (s, k) { var l = m.lines[k]; if (l) s.applyOptions({ color: ink(l.c), lineWidth: l.w, lastValueVisible: m.labels }); });
    emaS.forEach(function (s, k) { var l = e.lines[k]; if (l) s.applyOptions({ color: ink(l.c), lineWidth: l.w }); });
    bUpS.applyOptions({ color: ink(b.cBand), lineWidth: b.width }); bLoS.applyOptions({ color: ink(b.cBand), lineWidth: b.width });
    bMidS.applyOptions({ color: ink(b.cMid), lineWidth: b.width });
    volMaS.applyOptions({ color: ink(S('vol').maColor) });
    var vw = S('vwap'), st = S('st');
    vwS.applyOptions({ color: ink(vw.color), lineWidth: vw.width });
    [vwU1, vwL1].forEach(function (x) { x.applyOptions({ lineWidth: 1 }); });
    [vwU2, vwL2].forEach(function (x) { x.applyOptions({ lineWidth: 1, lineStyle: 2 }); });
    stS.applyOptions({ lineWidth: st.width });
}
var refreshRaf = 0, refreshCalc = false;
function scheduleRefresh(calc) {                  // slider drags fire many changes: coalesce into one repaint per frame
    if (calc) refreshCalc = true;
    if (refreshRaf) return;
    refreshRaf = requestAnimationFrame(function () {
        refreshRaf = 0;
        if (refreshCalc) { refreshCalc = false; D = newD(); computeAllInd(); if (chartType === 'ha') toHA(); }
        applyIndicators();
        DR.redraw();
    });
}
var chartCfgRaf = 0;
function scheduleChartCfg() { if (chartCfgRaf) return; chartCfgRaf = requestAnimationFrame(function () { chartCfgRaf = 0; applyChartCfg(); }); }
var lastMerge = null, candleOv = null;
function applyChartCfg() {
    if (hiKey || legendSel || openTag) {
        clearTimeout(legendSelT); legendSel = null;
        clearTimeout(openTagT); openTag = null;
        highlightLines(null);
    }
    computeColors();
    document.body.classList.toggle('lg-plain', S('chart').lgBack === false);   // legend: soft strip (default) or bare text
    var c = S('chart');
    if (lastMerge !== null && !!c.merge !== lastMerge) mergeAllPanes(!!c.merge);
    lastMerge = !!c.merge;
    document.documentElement.style.setProperty('--bg', C.bg);
    chart.applyOptions({
        layout: { background: { type: 'solid', color: C.bg }, textColor: C.text, panes: { separatorColor: C.border, separatorHoverColor: hexA(C.accent, 0.35) } },
        rightPriceScale: { borderColor: C.border }, timeScale: { borderColor: C.border },
        grid: { vertLines: { color: C.grid, visible: c.grid === 'both' }, horzLines: { color: C.grid, visible: c.grid !== 'none' } },
        crosshair: { mode: c.cross === 'magnet' ? LW.CrosshairMode.Magnet : LW.CrosshairMode.Normal, vertLine: { labelBackgroundColor: C.crossBg }, horzLine: { labelBackgroundColor: C.crossBg } },
        handleScroll: { vertTouchDrag: c.vdrag }
    });
    applyAxisW(c);
    if (visGroups) foldLabels();                                       // the panes' own label color follows the theme
    chart.priceScale('right', 0).applyOptions({
        mode: c.scale === 'log' ? LW.PriceScaleMode.Logarithmic : c.scale === 'pct' ? LW.PriceScaleMode.Percentage : LW.PriceScaleMode.Normal,
        scaleMargins: { top: c.top / 100, bottom: c.bottom / 100 }
    });
    plainLowerScales(); fitPaneTags();
    candleSeries.applyOptions({
        upColor: c.hollow ? 'rgba(0,0,0,0)' : C.up, downColor: C.down, borderVisible: !!c.hollow, borderUpColor: C.up, borderDownColor: C.down,
        wickUpColor: C.up, wickDownColor: C.down, priceLineVisible: c.lastLine, lastValueVisible: c.lastLine, wickVisible: true
    });
    if (candleOv) candleSeries.applyOptions(candleOv);
    if (CF._rp && CF._rp.hasMarks()) CF._rp.marks();             // replay trade marks take the new up / down colours
    [lineSeries, areaSeries, barSeries, baseSeries].forEach(function (x) { x.applyOptions({ priceLineVisible: c.lastLine, lastValueVisible: c.lastLine }); });
    barSeries.applyOptions({ upColor: C.up, downColor: C.down });
    lineSeries.applyOptions({ color: C.accent });
    areaSeries.applyOptions({ lineColor: C.accent, topColor: hexA(C.accent, 0.35), bottomColor: hexA(C.accent, 0) });
    baseSeries.applyOptions({ topLineColor: C.up, bottomLineColor: C.down, topFillColor1: hexA(C.up, 0.28), topFillColor2: hexA(C.up, 0.04), bottomFillColor1: hexA(C.down, 0.04), bottomFillColor2: hexA(C.down, 0.28) });
    syncScaleBtns();
    scheduleRefresh(false);                       // volume colors, indicator styles
    scheduleLegend();
}
// Compact "L" (log) and "A" (auto-fit) buttons sit in the corner under the price axis, like other chart apps.
// A is lit only while every pane (and every indicator scale in it) fits itself: a lower pane stretched by a drag used to
// stay stretched with A still lit, and a tap on A then switched the candles' auto-fit off instead of fixing that pane.
function allAuto() {
    var n = chart.panes().length;
    for (var p = 0; p < n; p++) {
        try { if (!chart.priceScale('right', p).options().autoScale) return false; } catch (e) { /* pane gone */ }
        var sc = memberScales(p);
        for (var j = 0; j < sc.length; j++) { try { if (!sc[j].options().autoScale) return false; } catch (e) { /* gone */ } }
    }
    return true;
}
function syncScaleBtns() {
    var ps = chart.priceScale('right', 0), o = ps.options(), box = $('scale_btns');
    $('auto_btn').classList.toggle('on', allAuto());
    $('log_btn').classList.toggle('on', o.mode === LW.PriceScaleMode.Logarithmic);
    var w = ps.width(), th = chart.timeScale().height();
    if (w > 0) box.style.width = w + 'px';
    if (th > 0) box.style.height = th + 'px';
}
// A: everything back to auto-fit, every pane at once (it no longer switches auto-fit off; dragging an axis does that)
$('auto_btn').onclick = function () { autoFitAll(); };
// every pane's own axis and the indicators laid on it back to auto-fit
// Back in the app after a while: the lower panes fit their new data again. A range stretched by hand earlier stayed
// where it was while CVD (a running sum) moved on, so on opening the app its line ran out of the strip and zigzagged
// from the top edge to the bottom one until the indicator settings or the interval were touched (user, 2026-12-21).
// The price pane keeps the user's zoom.
function refitLowerPanes() {
    var n = chart.panes().length, any = false;
    for (var p = 1; p < n; p++) {
        try { var rs = chart.priceScale('right', p); if (!rs.options().autoScale) { rs.applyOptions({ autoScale: true }); any = true; } } catch (e) { /* pane gone */ }
        memberScales(p).forEach(function (sc) { try { if (!sc.options().autoScale) { sc.setAutoScale(true); any = true; } } catch (e) { /* gone */ } });
        delete scaleBase[p];
    }
    if (any) syncScaleBtns();
}
function autoFitAll() {
    var n = chart.panes().length;
    for (var p = 0; p < n; p++) {
        try { chart.priceScale('right', p).applyOptions({ autoScale: true }); } catch (e) { /* pane gone */ }
        memberScales(p).forEach(function (sc) { try { sc.setAutoScale(true); } catch (e) { /* gone */ } });
    }
    scaleBase = {};
    syncScaleBtns();
}
// L: log scale for the candles only; the candles refit (a range zoomed in one mode means nothing in the other)
$('log_btn').onclick = function () {
    setCfg('chart', 'scale', S('chart').scale === 'log' ? 'normal' : 'log');
    try { chart.priceScale('right', 0).applyOptions({ autoScale: true }); } catch (e) { /* older engine */ }
    if (scaleBase[0]) delete scaleBase[0];
    syncScaleBtns();
};

// =====================================================================================================
// Time <-> logical-index mapping (drawings are anchored to real time + price)
// =====================================================================================================
function logicalOfTime(t) {
    var n = candles.length; if (!n) return 0;
    var first = candles[0].time, last = candles[n - 1].time, sec = curSec();
    if (t >= last) return (n - 1) + (t - last) / sec;
    if (t <= first) return (t - first) / sec;
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (candles[mid].time <= t) lo = mid; else hi = mid; }
    var a = candles[lo].time, b = candles[hi].time;
    return lo + (t - a) / (b - a);
}
function timeOfLogical(l) {
    var n = candles.length; if (!n) return 0;
    var sec = curSec();
    if (l >= n - 1) return Math.round(candles[n - 1].time + (l - (n - 1)) * sec);
    if (l <= 0) return Math.round(candles[0].time + l * sec);
    var i = Math.floor(l), f = l - i;
    return Math.round(candles[i].time + f * (candles[i + 1].time - candles[i].time));
}
// the candle whose period holds time t: a point anchored on a finer interval falls in its candle on a coarser one (a
// 15m candle at 10:15 is in the 10:00 hourly candle, not the 11:00 one). Before the first loaded candle: the first
// one; after the forming candle's period (in the future): -1.
function candleIndexAt(t) {
    var n = candles.length; if (!n || !isFinite(t)) return -1;
    if (t < candles[0].time) return 0;
    if (t >= nextOpen(candles[n - 1].time)) return -1;
    var lo = 0, hi = n - 1;
    while (lo < hi) { var m = (lo + hi + 1) >> 1; if (candles[m].time <= t) lo = m; else hi = m - 1; }
    return lo;
}
// The library's logical<->coordinate conversions only accept/return whole bar indexes (fractions collapse to 0 or are
// rounded), so fractional positions are interpolated from the bar spacing.
function barSpacingPx() {
    var ts = chart.timeScale(), a = ts.logicalToCoordinate(0), b = ts.logicalToCoordinate(1);
    return (a == null || b == null || b === a) ? null : b - a;
}
function logicalToX(l) {
    var i = Math.round(l), x = chart.timeScale().logicalToCoordinate(i);
    if (x == null) return null;
    if (l === i) return x;
    var bs = barSpacingPx();
    return bs == null ? null : x + (l - i) * bs;
}
function xToLogical(x) {
    var ts = chart.timeScale(), i = ts.coordinateToLogical(x); if (i == null) return null;
    var xi = ts.logicalToCoordinate(i), bs = barSpacingPx();
    return (xi == null || bs == null) ? null : i + (x - xi) / bs;
}
function xOf(time) { return logicalToX(logicalOfTime(time)); }
function yOf(price) { return mainSeries().priceToCoordinate(price); }
// does a box (pane pixels) touch a candle's wick? Labels drawn on the chart keep off the candles.
// The candles' y-bounds are read once per paint frame (dropped on the next microtask), and only for the candles a label is
// tested against: zoomed far out (thousands of candles on screen) a paint used to map every visible high and low (two
// engine calls a candle) and allocate two screen-wide arrays as soon as one label was placed. The buffers are reused.
var ocFrame = null, ocBuf = { len: 0, yh: null, yl: null, st: null }, ocGen = 0;
function onCandle(x0, x1, y0, y1) {
    var f = ocFrame;
    if (!f) {
        var n = candles.length, bs = barSpacingPx(), xl = logicalToX(n - 1);
        if (!n || xl == null || !(bs > 0)) return false;
        var vr = chart.timeScale().getVisibleLogicalRange();
        var a = vr ? Math.max(0, Math.floor(vr.from) - 2) : 0;
        var z = vr ? Math.min(n - 1, Math.ceil(vr.to) + 2) : n - 1;
        var len = Math.max(0, z - a + 1);
        if (ocBuf.len < len) { var cap = Math.max(len, 256); ocBuf = { len: cap, yh: new Float32Array(cap), yl: new Float32Array(cap), st: new Uint32Array(cap) }; }
        ocGen = ocGen >= 4294967295 ? 1 : ocGen + 1;
        f = ocFrame = { n: n, bs: bs, xl: xl, a: a, z: z, g: ocGen, b: ocBuf };
        Promise.resolve().then(function () { ocFrame = null; });
    }
    var i0 = Math.max(f.a, Math.floor(f.n - 1 + (x0 - 2 - f.xl) / f.bs - 0.5));
    var i1 = Math.min(f.z, Math.ceil(f.n - 1 + (x1 + 2 - f.xl) / f.bs + 0.5));
    var yh = f.b.yh, yl = f.b.yl, st = f.b.st, g = f.g;
    for (var i = i0; i <= i1; i++) {
        var idx = i - f.a;
        if (st[idx] !== g) {
            var ck = candles[i], h = yOf(ck.high), l = yOf(ck.low);
            yh[idx] = h == null ? NaN : h; yl[idx] = l == null ? NaN : l; st[idx] = g;
        }
        var h2 = yh[idx], l2 = yl[idx];
        if (h2 === h2 && l2 === l2 && h2 - 2 < y1 && l2 + 2 > y0) return true;
    }
    return false;
}

// =====================================================================================================
// Drawings
// =====================================================================================================
// Fibonacci retracement: 24 level slots like TradingView (value, color, on/off), level 1 at the first point and 0 at the
// second. Presets fill the slots; a user can save any drawing's style as the default for new ones.
var FIB_SLOTS = [
    [0, '#787B86'], [0.236, '#F23645'], [0.382, '#FF9800'], [0.5, '#4CAF50'], [0.618, '#089981'], [0.786, '#00BCD4'],
    [1, '#787B86'], [1.618, '#2962FF'], [2.618, '#F23645'], [3.618, '#9C27B0'], [4.236, '#E91E63'], [1.272, '#FF9800'],
    [1.414, '#F23645'], [2.272, '#FF9800'], [2.414, '#4CAF50'], [2, '#089981'], [3, '#00BCD4'], [3.272, '#787B86'],
    [3.414, '#2962FF'], [4, '#F23645'], [4.272, '#9C27B0'], [0.886, '#FF9800'], [0.705, '#089981'], [1.13, '#E91E63']
];
// [id, name, description, enabled values]; values no slot holds (0.62, -0.27 ...) take slots that are off
var FIB_PRESETS = [
    ['core', '핵심 되돌림', '0.236 ~ 0.786 + 목표 1.618', [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618]],
    ['tv', '트레이딩뷰 기본', '0 ~ 1 + 확장 1.618 · 2.618 · 3.618 · 4.236', [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236]],
    ['ote', 'ICT OTE', '진입 0.62 ~ 0.79 · 중심 0.705, 목표 −0.27 · −0.62', [0, 0.5, 0.62, 0.705, 0.79, 1, -0.27, -0.62]],
    ['harmonic', '하모닉', '0.382 ~ 0.886, 1.13 · 1.272 · 1.618', [0.382, 0.5, 0.618, 0.786, 0.886, 1, 1.13, 1.272, 1.618]],
    ['ext', '확장 목표', '1 · 1.272 · 1.414 · 1.618 · 2 · 2.618', [0, 0.5, 1, 1.272, 1.414, 1.618, 2, 2.618]]
];
function fibBase() {
    return { levels: FIB_SLOTS.map(function (l) { return { v: l[0], c: l[1], on: false }; }), trend: true, tc: '#787B86', w: 1, ds: 0,
        ext: 'none', one: false, oc: '#2962FF', bg: true, bga: 8, lvl: 'val', price: true, lpos: 'left', rev: false, log: false };
}
function fibPreset(id, f) {
    var pr = FIB_PRESETS.filter(function (p) { return p[0] === id; })[0] || FIB_PRESETS[0];
    var want = pr[3], used = {};
    f.levels = fibBase().levels;                                   // a preset starts from the standard 24 slots
    f.levels.forEach(function (l) { l.on = want.indexOf(l.v) >= 0; if (l.on) used[l.v] = 1; });
    want.forEach(function (v) {
        if (used[v]) return;
        for (var i = f.levels.length - 1; i >= 0; i--) if (!f.levels[i].on) { f.levels[i] = { v: v, c: f.levels[i].c, on: true }; used[v] = 1; return; }
    });
    return f;
}
function fixFib(f) {                                             // stored settings -> complete, valid object
    var b = fibBase(); f = f && typeof f === 'object' ? f : {};
    var lv = Array.isArray(f.levels) ? f.levels : null;
    b.levels = b.levels.map(function (d, i) {
        var s = lv && lv[i] || null;
        return s ? { v: typeof s.v === 'number' && isFinite(s.v) ? clampN(s.v, -10, 10) : d.v, c: typeof s.c === 'string' && HEX.test(s.c) ? s.c : d.c, on: !!s.on } : d;
    });
    ['trend', 'one', 'bg', 'price', 'rev', 'log'].forEach(function (k) { if (typeof f[k] === 'boolean') b[k] = f[k]; });
    ['tc', 'oc'].forEach(function (k) { if (typeof f[k] === 'string' && HEX.test(f[k])) b[k] = f[k]; });
    if (typeof f.w === 'number') b.w = clampN(Math.round(f.w), 1, 4);
    if (f.ds === 0 || f.ds === 1 || f.ds === 2) b.ds = f.ds;
    if (typeof f.bga === 'number') b.bga = clampN(f.bga, 0, 40);
    if (['none', 'left', 'right', 'both'].indexOf(f.ext) >= 0) b.ext = f.ext;
    if (['val', 'pct', 'off'].indexOf(f.lvl) >= 0) b.lvl = f.lvl;
    if (f.lpos === 'left' || f.lpos === 'right') b.lpos = f.lpos;
    if (!lv) b = fibPreset('core', b);
    return b;
}
var DR_TPL = LS.get('drTpl', {}); if (!DR_TPL || typeof DR_TPL !== 'object') DR_TPL = {};
var STYLE_KEYS = ['col', 'w', 'ds', 'ext', 'lbl', 'lpos', 'stats', 'fill', 'fc', 'fa', 'fib', 'mid', 'fs', 'tbg', 'acc', 'risk', 'qty', 'bands', 'rows', 'pw'];
var fibDefCache = null;
// a drawing's fib settings (its own, or the default for new ones), validated once per object
var fibExtDefCache = null;
function fibOf(d) {
    if (d.fib) { if (!d.fib.__ok) { d.fib = fixFib(d.fib); Object.defineProperty(d.fib, '__ok', { value: true }); } return d.fib; }
    if (d.type === 'fibext') {
        if (fibExtDefCache) return fibExtDefCache;
        var t = DR_TPL.fibext && DR_TPL.fibext.fib;
        fibExtDefCache = t ? fixFib(t) : fibPreset('ext', fixFib(null));
        if (!t) { fibExtDefCache.trend = true; fibExtDefCache.bg = false; }
        return fibExtDefCache;
    }
    return fibDefCache || (fibDefCache = fixFib(DR_TPL.fib && DR_TPL.fib.fib));
}
function applyTemplate(d) {
    var t = DR_TPL[d.type];
    if (t) STYLE_KEYS.forEach(function (k) { if (t[k] !== undefined) d[k] = JSON.parse(JSON.stringify(t[k])); });
    if (isFib(d) && !d.fib) d.fib = JSON.parse(JSON.stringify(fibOf(d)));
}
// which group of intervals the chart is on, for the per-drawing "show on" switches (minutes / hours / days / weeks+months)
function ivGroup() { var u = interval.slice(-1); return u === 'm' ? 'm' : u === 'h' ? 'h' : u === 'd' ? 'd' : 'w'; }
function drawingVisible(d) { return !d.hide && (!d.vis || d.vis[ivGroup()] !== false); }
// after an interval change: a selected drawing switched off for this interval (보임 tab) is not on screen, so it is no
// longer selected (its bar stayed, and its invisible handles could still be dragged)
function dropHiddenSel() {
    if (DR.sel == null) return;
    var d = DR.list.filter(function (x) { return x.id === DR.sel; })[0];
    if (d && drawingVisible(d)) return;
    DR.sel = null; refreshRail(); DR.redraw();
}
function undoDrawing(redo) {
    var h = DR.hist, from = redo ? h.future : h.past, to = redo ? h.past : h.future;
    if (!from.length) { toast(redo ? '다시 할 것이 없어요' : '되돌릴 것이 없어요'); return; }
    to.push(h.snap); h.snap = from.pop();
    DR.list = JSON.parse(h.snap); DR.sel = null;
    DR.save(true);
    // a drawing half made goes, and its tool asks for the first point again (the end point's hint stayed, over no point)
    if (DR.tool) setTool(DR.tool); else { DR.draft = null; DR.redraw(); refreshRail(); }
}
function refreshUndo() {
    var u = $('undo'), r = $('redo');
    if (u) u.classList.toggle('dim', !DR.hist.past.length);
    if (r) r.classList.toggle('dim', !DR.hist.future.length);
}
var MAGNET = LS.get('magnet', 'weak');                               // off | weak (near OHLC) | strong (always the nearest OHLC)
function openDrawingList() { if (CF._drsheet) CF._drsheet.list(); }
function dashOf(ds) { return ds === 1 ? [7, 5] : ds === 2 ? [2, 4] : []; }
function fibPrice(f, d, lv) {
    if (d.type === 'fibext' && d.c) {                                   // trend-based extension: C + (B - A) x level
        if (f.log && d.a.price > 0 && d.b.price > 0 && d.c.price > 0) return d.c.price * Math.pow(d.b.price / d.a.price, lv);
        return d.c.price + (d.b.price - d.a.price) * lv;
    }
    var A = f.rev ? d.b.price : d.a.price, B = f.rev ? d.a.price : d.b.price;
    if (f.log && A > 0 && B > 0) return Math.exp(Math.log(B) - (Math.log(B) - Math.log(A)) * lv);
    return B - (B - A) * lv;
}
// the enabled levels with their y, top to bottom, and the x range the lines span
function fibRows(d, a, b, w) {
    var f = fibOf(d), x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x);
    if (d.type === 'fibext' && d.c) { var cx = xOf(d.c.time); if (cx != null) { var span = Math.abs(b.x - a.x); x1 = cx; x2 = cx + Math.max(60, span); } }
    if (x2 - x1 < 60) x2 = x1 + 60;
    if (f.ext === 'left' || f.ext === 'both') x1 = 0;
    if (f.ext === 'right' || f.ext === 'both') x2 = w;
    var rows = [];
    f.levels.forEach(function (l) {
        if (!l.on) return;
        var price = fibPrice(f, d, l.v), y = yOf(price);
        if (y != null) rows.push({ v: l.v, c: f.one ? f.oc : l.c, price: price, y: y });
    });
    rows.sort(function (p, q) { return p.y - q.y; });
    return { f: f, x1: x1, x2: x2, rows: rows };
}
var DR = {
    list: [], sel: null, tool: null, draft: null, measure: null, nextId: 1, hidden: LS.get('drHidden', false),
    attachTo: function (s) { attachLayers(s); },
    redraw: function () { redrawLayers(); },
    hist: { past: [], future: [], snap: '[]' },
    load: function () {
        var okTypes = { fibext: 1, avwap: 1, frvp: 1, trend: 1, ray: 1, hline: 1, vline: 1, fib: 1, rect: 1, hray: 1, arrow: 1, channel: 1, text: 1, long: 1, short: 1 };
        this.list = LS.list('dr.' + symbol).filter(function (d) {
            return d && okTypes[d.type] && d.a && isFinite(d.a.time) && isFinite(d.a.price);
        }).map(function (d) {
            if (d.col != null && !HEX.test(String(d.col))) delete d.col;
            if (d.fc != null && !HEX.test(String(d.fc))) delete d.fc;
            ['fa', 'pw', 'acc', 'risk', 'w', 'fs', 'rows'].forEach(function (k) {
                if (d[k] !== undefined && !isFinite(+d[k])) delete d[k];
            });
            return d;
        });
        this.hist = { past: [], future: [], snap: JSON.stringify(this.list) };
        this.nextId = this.list.reduce(function (m, d) { return Math.max(m, d.id || 0); }, 0) + 1;
        this.sel = null; this.draft = null; this.measure = null;
        // the last coin's selection bar, armed delete-all and half-done gesture belong to drawings that are gone now
        gesture = null;
        if (trashArmed) { clearTimeout(trashArmed); trashArmed = null; }
        if (this.tool) setTool(this.tool); else refreshRail();
        this.redraw();
    },
    save: function (noHist) {
        // every change becomes a step that ↶ can take back (50 per coin)
        var now = JSON.stringify(this.list);
        if (!noHist && now !== this.hist.snap) { this.hist.past.push(this.hist.snap); if (this.hist.past.length > 50) this.hist.past.shift(); this.hist.future = []; this.hist.snap = now; refreshUndo(); }
        LS.set('dr.' + symbol, this.list.slice(-100));
        var sym = symbol, list = this.list;
        drSaveHooks.forEach(function (fn) { try { fn(sym, list); } catch (e) { console.error(e); } });   // alerts follow their line
    }
};
var drSaveHooks = [], drAlertHook = null;

// ---- paint layers ---------------------------------------------------------------------------------
// Everything that is drawn on top of / behind the candles (drawings, heatmap, bubbles, profiles) renders
// inside the chart's own canvas through two series primitives, so it always stays in sync with pan/zoom.
var layers = { bottom: [], top: [] };
var layerPrims = [], layerSeries = null, layerErr = false;
function makeLayerPrimitive(z) {
    var cachedAx = [], cachedFut = [];
    var lastPriceAxisView = { zOrder: function () { return 'top'; }, renderer: function () { return lastPriceAxisRenderer; } };
    var lastPriceAxisRenderer = { draw: function (target) { drawLastPriceAxis(target); } };
    var tidyView = { zOrder: function () { return 'normal'; }, renderer: function () { return tidyRenderer; } };
    var tidyRenderer = { draw: function (target) { tidyTicks(target); } };
    var axisPaneViews = z === 'top' ? [tidyView, lastPriceAxisView] : [];
    var prim = {
        _req: null,
        attached: function (p) { prim._req = p.requestUpdate; },
        detached: function () { prim._req = null; },
        updateAllViews: function () { if (z === 'top') { cachedAx = axisViews(); cachedFut = futureTimeViews(); } },
        autoscaleInfo: function (a, b) { return z === 'top' ? cmpAutoscale(a, b) : null; },   // the compare lines are in the price axis range
        paneViews: function () { return [view]; },
        priceAxisViews: function () { return z === 'top' ? cachedAx : []; },
        priceAxisPaneViews: function () { return axisPaneViews; },
        timeAxisViews: function () { return z === 'top' ? cachedFut : []; }
    };
    var view = { zOrder: function () { return z; }, renderer: function () { return renderer; } };
    var renderer = {
        draw: function (target) {
            layerPainted(z);
            target.useBitmapCoordinateSpace(function (scope) {
                if (!candles.length || !layers[z].length) return;
                var ctx = scope.context, w = scope.mediaSize.width, h = scope.mediaSize.height;
                layers[z].forEach(function (fn) {
                    ctx.save(); ctx.scale(scope.horizontalPixelRatio, scope.verticalPixelRatio);
                    try { fn(ctx, w, h); } catch (e) { if (!layerErr) { layerErr = true; console.error('layer', e); } }   // a broken layer must not take the chart down
                    ctx.restore();
                });
            });
        }
    };
    return prim;
}
// Dates and times in the empty space right of the last candle. The engine only labels times it has bars for, so the
// future part of the axis was blank; these labels continue its ticks there (same steps and wording as tickFmt), for
// reading when a funding time or a drawn line's end falls.
var FUT_STEPS = [60, 300, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 604800];
function futureTimeViews() {
    var n = candles.length; if (!n) return [];
    var ts = chart.timeScale(), w = ts.width(), bs = barSpacingPx(), sec = curSec(), last = candles[n - 1].time;
    var lastX = xOf(last); if (lastX == null || !bs || lastX > w - 50) return [];
    var step = 0;
    for (var i = 0; i < FUT_STEPS.length; i++) if (FUT_STEPS[i] >= sec && FUT_STEPS[i] / sec * bs >= 90) { step = FUT_STEPS[i]; break; }
    var month = !step;                                                  // zoomed far out: month starts
    var off = S('chart').tz === 'utc' ? 0 : -new Date(last * 1000).getTimezoneOffset() * 60;    // local time = UTC + off
    var out = [], t, guard = 0;
    if (month) { var d0 = tz(last); t = (S('chart').tz === 'utc' ? Date.UTC(d0.Y, d0.M + 1, 1) : new Date(d0.Y, d0.M + 1, 1).getTime()) / 1000; }
    else if (step === 604800) t = Math.ceil((last + off - 345600) / step) * step - off + 345600;     // Mondays (1970-01-05 was one)
    else t = Math.ceil((last + off + 1) / step) * step - off;
    while (guard++ < 60) {
        var x = xOf(t); if (x == null || x > w - 30) break;
        if (x > lastX + 45) {                                           // clear of the engine's own label near the last candle
            var d = tz(t), mid = !d.h && !d.m;
            var text = mid ? (d.D === 1 ? (d.M === 0 ? String(d.Y) : (d.M + 1) + '월') : d.D + '일') : pad2(d.h) + ':' + pad2(d.m);
            out.push({ x: x, text: text });
        }
        if (month) { var dm = tz(t); t = (S('chart').tz === 'utc' ? Date.UTC(dm.Y, dm.M + 1, 1) : new Date(dm.Y, dm.M + 1, 1).getTime()) / 1000; }
        else t += step;
    }
    return out.map(function (l) {
        return {
            coordinate: function () { return l.x; }, text: function () { return l.text; },
            textColor: function () { return C.text; }, backColor: function () { return C.bg; },
            visible: function () { return true; }, tickVisible: function () { return false; }
        };
    });
}
var axisHooks = [];
// The price under the mouse / finger is what the user is reading: its axis label is never covered. Labels it touches
// (the current price, levels, auto-analysis S/R) step aside while the crosshair is on them, like TradingView.
var crossY = null, axisBadgeYs = [], lastPriceAxisY = null;
function underCross(y) {
    if (crossY == null || y == null) return false;
    return Math.abs(y - crossY) < curAxisFont * 1.45 + 1;
}
function nearAxisBadge(cy) {
    if (cy == null) return false;
    var band = curAxisFont * 1.45 + 1;
    if (lastPriceAxisY != null && Math.abs(cy - lastPriceAxisY) < band) return true;
    for (var i = 0; i < axisBadgeYs.length; i++) if (Math.abs(cy - axisBadgeYs[i]) < band) return true;
    return false;
}
function axisViews() {
    var out = [], ys = [];
    axisHooks.forEach(function (fn) {
        var ls; try { ls = fn() || []; } catch (e) { ls = []; }
        ls.forEach(function (l) {
            var cy = l.y != null ? l.y : (layerSeries ? layerSeries.priceToCoordinate(l.price) : null);
            if (cy != null && isFinite(cy)) ys.push(cy);
            out.push({
                coordinate: function () { var y = l.y != null ? l.y : layerSeries ? layerSeries.priceToCoordinate(l.price) : null; return y == null ? -999 : y; },
                text: function () { return l.text; }, textColor: function () { return l.fg || contrastFg(l.bg); }, backColor: function () { return l.bg; },
                visible: function () { return !underCross(this.coordinate()); }, tickVisible: function () { return false; }
            });
        });
    });
    axisBadgeYs = ys;
    return out;
}
// The main pane's axis numbers: the newest set that lies inside the pane and reaches both its ends. The other panes (RSI,
// OI) and an earlier zoom are numbered through the same formatter, and their prices do not fit this pane like that.
function mainTickYs(h) {
    for (var i = 0; i < tickSets.length; i++) {
        var ys = tickSets[i].map(function (p) { return layerSeries.priceToCoordinate(p); });
        if (ys.length < 2 || ys.some(function (y) { return y == null || !isFinite(y) || y < -2 || y > h + 2; })) continue;
        ys.sort(function (a, b) { return a - b; });
        var gap = 0; for (var k = 1; k < ys.length; k++) gap = Math.max(gap, ys[k] - ys[k - 1]);
        if (ys[0] <= gap * 1.5 && ys[ys.length - 1] >= h - gap * 1.5) return ys;
    }
    return [];
}
function lastPriceInfo() {
    if (!S('chart').lastLine || !candles.length) return null;
    var ms = mainSeries(); if (!ms || ms !== layerSeries) return null;
    var src = chartType === 'ha' && haBars.length ? haBars : candles, n = src.length; if (!n) return null;
    var vr = chart.timeScale().getVisibleLogicalRange();
    var idx = vr ? Math.min(n - 1, Math.floor(vr.to)) : n - 1;
    if (idx < 0) return null;
    var bar = src[idx]; if (!bar) return null;
    var y = ms.priceToCoordinate(bar.close);
    if (y == null || !isFinite(y)) return null;
    return { ms: ms, src: src, n: n, vr: vr, bar: bar, y: y };
}
// An axis number partly under a badge read as scraps of digits beside or above it ("PDH 0"): such a number is left out
// whole. Drawn between the numbers and the badges.
function tidyTicks(target) {
    if (!layerSeries || S('chart').scale === 'pct') return;
    var lp = lastPriceInfo();
    lastPriceAxisY = lp ? lp.y : null;
    var ys = axisBadgeYs.concat(lastPriceAxisY == null ? [] : [lastPriceAxisY]).filter(function (y) { return !underCross(y); });
    if (!ys.length) return;
    target.useMediaCoordinateSpace(function (sc) {
        var ctx = sc.context, w = sc.mediaSize.width, h = sc.mediaSize.height, half = curAxisFont * 0.6 + 1, near = half + curAxisFont * 0.7;
        ctx.fillStyle = C.bg;
        mainTickYs(h).forEach(function (t) {
            if (ys.some(function (y) { return Math.abs(y - t) < near; })) ctx.fillRect(2, t - half, w - 2, half * 2);
        });
    });
}
// Paint the main series' last-price badge on the price axis's top pane layer so it stays above all indicator axis labels
// (MA, auto-analysis S/R, etc.) while remaining below the crosshair badge.
function drawLastPriceAxis(target) {
    var lp = lastPriceInfo();
    if (!lp) { lastPriceAxisY = null; return; }
    var ms = lp.ms, src = lp.src, n = lp.n, vr = lp.vr, bar = lp.bar, y = lp.y;
    lastPriceAxisY = y;
    if (underCross(y)) return;
    var txt;
    if (S('chart').scale === 'pct') {
        var i0 = vr ? Math.max(0, Math.min(n - 1, Math.ceil(vr.from))) : 0, base = src[i0] && src[i0].close;
        if (!base) return;
        txt = pctFmt((bar.close - base) / Math.abs(base) * 100);
    } else {
        txt = fmtPrice(bar.close);
    }
    var plc = ms.options && ms.options().priceLineColor;
    var bg = plc || (chartType === 'line' || chartType === 'area' ? C.accent : chartType === 'baseline' ? (bar.close >= (baseLevel || 0) ? C.up : C.down) : (bar.close >= bar.open ? C.up : C.down));
    var fg = contrastFg(bg);
    var P = curAxisFont;
    var font = P + 'px ' + AX_FONT;
    var padV = 2.5 / 12 * P, padH = 5 / 12 * P, tickSp = 5;
    var boxH = P + padV * 2, half = Math.floor(boxH / 2);
    axisCtx = axisCtx || document.createElement('canvas').getContext('2d');
    axisCtx.font = font;
    var tw = Math.ceil(axisCtx.measureText(txt).width);
    var drawn = false, topPx = 0, shPx = 0, vrUsed = 1;
    target.useBitmapCoordinateSpace(function (sc) {
        var ctx = sc.context, hr = sc.horizontalPixelRatio, vr2 = sc.verticalPixelRatio;
        var mh = sc.mediaSize.height, mw = sc.mediaSize.width;
        if (y <= -half || y >= mh + half) return;
        var cy = y < half ? half : y > mh - half ? mh - half : y;
        var b = Math.max(1, Math.floor(vr2));
        var sh = Math.round(boxH * vr2); if (sh % 2 !== b % 2) sh += 1;
        var ky = Math.round(cy * vr2) - Math.floor(0.5 * vr2);
        topPx = Math.floor(ky + b / 2 - sh / 2);
        shPx = sh;
        vrUsed = vr2;
        var boxW = Math.min(mw, Math.ceil(1 + tickSp + padH * 2 + tw));
        var bw = Math.min(sc.bitmapSize.width, Math.round(boxW * hr));
        var rad = 2 * hr;
        ctx.fillStyle = bg;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(0, topPx, bw, sh, [0, rad, rad, 0]);
        else {
            ctx.moveTo(0, topPx); ctx.lineTo(bw - rad, topPx);
            ctx.quadraticCurveTo(bw, topPx, bw, topPx + rad);
            ctx.lineTo(bw, topPx + sh - rad);
            ctx.quadraticCurveTo(bw, topPx + sh, bw - rad, topPx + sh);
            ctx.lineTo(0, topPx + sh); ctx.closePath();
        }
        ctx.fill();
        drawn = true;
    });
    if (drawn) {
        target.useMediaCoordinateSpace(function (sc) {
            var ctx = sc.context;
            ctx.font = font; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = fg;
            ctx.fillText(txt, tickSp + padH, (topPx + shPx / 2) / vrUsed);
        });
    }
}
function attachLayers(series) {
    if (layerSeries === series) return;
    if (layerSeries) layerPrims.forEach(function (p) { try { layerSeries.detachPrimitive(p); } catch (e) { /* already gone */ } });
    layerSeries = series; layerPrims = [makeLayerPrimitive('bottom'), makeLayerPrimitive('top')];
    layerPrims.forEach(function (p) { series.attachPrimitive(p); });
}
function redrawLayers() { layerPrims.forEach(function (p) { if (p._req) p._req(); }); }
// Feeds (order book, heatmap, bubbles) only need a few frames per second; each repaint redraws the whole pane, so
// their requests are merged into at most one repaint every DATA_REDRAW_MS, and none while the chart is hidden.
var DATA_REDRAW_MS = 250, dataRedrawT = 0, lastDataRedraw = 0, dataPainted = 0;
function requestDataRedraw() {
    if (dataRedrawT || !active) return;
    dataPainted = 0;
    // while the live candle flows, its next repaint (every 캔들 갱신 간격) shows the new data anyway: asked again after
    // 250 ms, the pane was drawn once more between every two candles. The timer then only covers a candle that stays away.
    var now = Date.now(), live = klineMinMs(), gap = now - klineLast < Math.max(1500, live + 500) ? Math.max(DATA_REDRAW_MS, Math.min(1100, live + 100)) : DATA_REDRAW_MS;
    var wait = Math.max(0, Math.min(gap, gap - (now - lastDataRedraw)));   // capped: a clock set back must not hold it for hours
    dataRedrawT = setTimeout(function () { dataRedrawT = 0; lastDataRedraw = Date.now(); redrawLayers(); }, wait);
}
// A repaint for any other reason (the live candle, several times a second; a pan; the clock) draws every layer from the
// feeds' latest data, so the data repaint still waiting for its turn would draw the same picture once more: with the
// order-flow features on, every second repaint of the pane was such a copy. It is dropped once both layers have been
// drawn since it was asked for; anything that changes after that asks again, and the 250 ms spacing counts from the
// repaint that did the work.
function layerPainted(z) {
    dataPainted |= z === 'top' ? 1 : 2;
    if (dataPainted !== 3) return;
    dataPainted = 0; lastDataRedraw = Date.now();                       // also with nothing waiting: data right after it can wait too
    clearTimeout(dataRedrawT); dataRedrawT = 0;
}
function addLayer(z, fn) { layers[z].push(fn); redrawLayers(); return function () { var i = layers[z].indexOf(fn); if (i >= 0) layers[z].splice(i, 1); redrawLayers(); }; }

function px(a) { var x = xOf(a.time), y = yOf(a.price); return (x == null || y == null) ? null : { x: x, y: y }; }

function label(ctx, text, x, y, bg, fg, align) {
    ctx.font = '600 10.5px -apple-system, Roboto, sans-serif';
    var w = ctx.measureText(text).width + 10, h = 17;
    var lx = align === 'right' ? x - w : x;
    ctx.fillStyle = bg; ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(lx, y - h / 2, w, h, 4); else ctx.rect(lx, y - h / 2, w, h);
    ctx.fill();
    ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.fillText(text, lx + 5, y + 0.5);
}
function handle(ctx, p) {
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(p.x, p.y, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.accent; ctx.stroke();
}

function paint(ctx, d, selected, w, h) {
    var a = px(d.a), b = d.b ? px(d.b) : null;
    if (!a) return;
    var col = drawingColor(d), dash = dashOf(d.ds);
    ctx.lineWidth = (d.w || 1.6) + (selected ? 0.6 : 0); ctx.setLineDash(dash);
    if (d.type === 'hline') {
        ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(0, a.y); ctx.lineTo(w, a.y); ctx.stroke();
        if (d.lbl !== false) {
            ctx.setLineDash([]);
            var ly = a.y < 22 ? a.y + 11 : a.y - 11;
            if (d.lpos === 'left') label(ctx, fmtPrice(d.a.price), 4, ly, col, fgOn(col)); else label(ctx, fmtPrice(d.a.price), w - 4, ly, col, fgOn(col), 'right');
        }
        if (selected) handle(ctx, { x: Math.min(40, w / 3), y: a.y });
    } else if (d.type === 'vline') {
        ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(a.x, 0); ctx.lineTo(a.x, h); ctx.stroke();
        if (d.lbl !== false) {
            ctx.setLineDash([]);
            if (a.x > w - 90) label(ctx, crosshairTimeFmt(d.a.time), a.x - 4, h - 12, col, fgOn(col), 'right');
            else label(ctx, crosshairTimeFmt(d.a.time), a.x + 4, h - 12, col, fgOn(col));
        }
        if (selected) handle(ctx, { x: a.x, y: Math.max(20, h - 40) });
    } else if (d.type === 'trend' && b) {
        var tp = trendEnds(d, a, b, w, h);
        ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(tp[0].x, tp[0].y); ctx.lineTo(tp[1].x, tp[1].y); ctx.stroke();
        if (d.stats && Math.max(a.x, b.x) >= 0 && Math.min(a.x, b.x) <= w && Math.max(a.y, b.y) >= 0 && Math.min(a.y, b.y) <= h) {
            ctx.setLineDash([]);
            var st = moveText(d); ctx.font = '600 10.5px -apple-system, Roboto, sans-serif';
            var sw = ctx.measureText(st).width + 10, sy = b.y + (d.b.price >= d.a.price ? -14 : 14);
            label(ctx, st, Math.max(2, Math.min(w - sw - 2, b.x + 6)), Math.max(11, Math.min(h - 11, sy)), hexA(col, 0.9), fgOn(col));
        }
        if (selected) { handle(ctx, a); handle(ctx, b); }
    } else if (d.type === 'ray' && b) {
        var e = rayEnd(a, b, w, h);
        ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(e.x, e.y); ctx.stroke();
        if (selected) { handle(ctx, a); handle(ctx, b); }
    } else if (d.type === 'rect' && b) {
        var x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), rw = Math.abs(a.x - b.x), rh = Math.abs(a.y - b.y);
        if (d.fill !== false) { ctx.fillStyle = hexA(d.fc || col, (d.fa != null ? d.fa : 14) / 100); ctx.fillRect(x, y, rw, rh); }
        ctx.strokeStyle = col; ctx.strokeRect(x, y, rw, rh);
        if (selected) { handle(ctx, a); handle(ctx, b); }
    } else if (d.type === 'avwap') {
        paintAvwap(ctx, d, selected, w);
    } else if (d.type === 'frvp' && b) {
        paintFrvp(ctx, d, selected);
    } else if (isFib(d) && b) {
        var fr = fibRows(d, a, b, w), f = fr.f, rows = fr.rows, i;
        if (f.bg && f.bga > 0) for (i = 1; i < rows.length; i++) {
            ctx.fillStyle = hexA(rows[i].c, f.bga / 100); ctx.fillRect(fr.x1, rows[i - 1].y, fr.x2 - fr.x1, rows[i].y - rows[i - 1].y);
        }
        ctx.lineWidth = f.w + (selected ? 0.4 : 0); ctx.setLineDash(dashOf(f.ds));
        rows.forEach(function (r) { ctx.strokeStyle = r.c.toUpperCase() === '#787B86' ? C.inkDim : ink(r.c); ctx.beginPath(); ctx.moveTo(fr.x1, r.y); ctx.lineTo(fr.x2, r.y); ctx.stroke(); });
        ctx.setLineDash([]);
        if ((f.lvl !== 'off' || f.price) && fr.x2 >= 0 && fr.x1 <= w) rows.forEach(function (r) {
            var lt = f.lvl === 'val' ? fmtLevel(r.v) : f.lvl === 'pct' ? fmtLevel(r.v * 100) + '%' : '';
            var t = lt + (f.price ? (lt ? '(' + fmtPrice(r.price) + ')' : fmtPrice(r.price)) : '');
            var fg = txtCol(r.c.toUpperCase() === '#787B86' ? C.inkDim : ink(r.c));
            var fy = r.y < 20 ? r.y + 10 : r.y - 10;
            // labels stay on screen when the drawing starts left of it / ends right of it
            if (f.lpos === 'right') label(ctx, t, Math.min(fr.x2, w) - 2, fy, C.halo, fg, 'right'); else label(ctx, t, Math.max(fr.x1, 0) + 2, fy, C.halo, fg);
        });
        var cpt = d.type === 'fibext' && d.c ? px(d.c) : null;
        if (f.trend) {
            ctx.strokeStyle = hexA(ink(f.tc), 0.85); ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); if (cpt) ctx.lineTo(cpt.x, cpt.y); ctx.stroke(); ctx.setLineDash([]);
        }
        if (selected) { handle(ctx, a); handle(ctx, b); if (cpt) handle(ctx, cpt); }
    } else if (d.type === 'hray') {
        if (a.x <= w) {
            ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(w, a.y); ctx.stroke();
            if (d.lbl !== false) { ctx.setLineDash([]); label(ctx, fmtPrice(d.a.price), w - 4, a.y < 22 ? a.y + 11 : a.y - 11, col, fgOn(col), 'right'); }
            if (selected) handle(ctx, a);
        }
    } else if (d.type === 'arrow' && b) {
        ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        var ang = Math.atan2(b.y - a.y, b.x - a.x), hl = 10 + (d.w || 1.6) * 2;
        ctx.setLineDash([]); ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - hl * Math.cos(ang - 0.42), b.y - hl * Math.sin(ang - 0.42));
        ctx.lineTo(b.x - hl * Math.cos(ang + 0.42), b.y - hl * Math.sin(ang + 0.42)); ctx.closePath(); ctx.fill();
        if (selected) { handle(ctx, a); handle(ctx, b); }
    } else if (d.type === 'channel' && b) {
        var ch = channelLines(d, w, h); if (!ch) return;
        if (d.fill !== false) {
            ctx.fillStyle = hexA(d.fc || col, (d.fa != null ? d.fa : 10) / 100);
            ctx.beginPath(); ctx.moveTo(ch.base[0].x, ch.base[0].y); ctx.lineTo(ch.base[1].x, ch.base[1].y); ctx.lineTo(ch.par[1].x, ch.par[1].y); ctx.lineTo(ch.par[0].x, ch.par[0].y); ctx.closePath(); ctx.fill();
        }
        ctx.strokeStyle = col;
        [ch.base, ch.par].forEach(function (l) { ctx.beginPath(); ctx.moveTo(l[0].x, l[0].y); ctx.lineTo(l[1].x, l[1].y); ctx.stroke(); });
        if (d.mid !== false) { ctx.setLineDash([4, 4]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(ch.mid[0].x, ch.mid[0].y); ctx.lineTo(ch.mid[1].x, ch.mid[1].y); ctx.stroke(); }
        if (selected) { handle(ctx, a); handle(ctx, b); handle(ctx, ch.c); }
    } else if (d.type === 'text') {
        var bb = textBox(ctx, d, a);
        if (d.tbg) { ctx.fillStyle = hexA(col, 0.18); ctx.fillRect(bb.x - 4, bb.y - 3, bb.w + 8, bb.h + 6); }
        ctx.setLineDash([]); ctx.fillStyle = col; ctx.textBaseline = 'top';
        bb.lines.forEach(function (ln, i) { ctx.fillText(ln, bb.x, bb.y + i * bb.lh); });
        if (selected) { ctx.strokeStyle = hexA(C.accent, 0.8); ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.strokeRect(bb.x - 4, bb.y - 3, bb.w + 8, bb.h + 6); ctx.setLineDash([]); handle(ctx, a); }
    } else if ((d.type === 'long' || d.type === 'short') && b && d.c) {
        paintPosition(ctx, d, selected, w, h);
    } else if (d.type === 'measure' && b) {
        var up = d.b.price >= d.a.price, col = up ? C.up : C.down;
        var mx = Math.min(a.x, b.x), my = Math.min(a.y, b.y), mw = Math.abs(a.x - b.x), mh = Math.abs(a.y - b.y);
        ctx.fillStyle = hexA(col, 0.12); ctx.fillRect(mx, my, mw, mh);
        ctx.strokeStyle = col; ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]); ctx.strokeRect(mx, my, mw, mh); ctx.setLineDash([]);
        var diff = d.b.price - d.a.price, pct = d.a.price ? diff / d.a.price * 100 : 0;
        var bars = Math.round(logicalOfTime(d.b.time) - logicalOfTime(d.a.time));
        var secs = Math.abs(d.b.time - d.a.time), dur = secs >= 86400 ? (secs / 86400).toFixed(1) + '일' : secs >= 3600 ? (secs / 3600).toFixed(1) + '시간' : Math.round(secs / 60) + '분';
        var txt = (diff >= 0 ? '+' : '') + fmtPrice(diff) + ' (' + (diff >= 0 ? '+' : '') + pct.toFixed(2) + '%)  ' + Math.abs(bars) + '봉 · ' + dur;
        var cx = mx + mw / 2, cy = up ? my - 14 : my + mh + 14;
        ctx.font = '600 10.5px -apple-system, Roboto, sans-serif';
        var tw = ctx.measureText(txt).width + 12, lx = Math.max(2, Math.min(w - tw - 2, cx - tw / 2));
        var ly = Math.max(11, Math.min(h - 11, cy));
        label(ctx, txt, lx, ly, col, fgOn(col));
        var mv = d.mv && moveLines(d.mv, d.b.price >= d.a.price);              // who moved it (moveRead), under the label
        if (mv) {
            ctx.font = '500 10.5px -apple-system, Roboto, sans-serif';
            var dy = up ? -19 : 19, bg = hexA(C.panel || C.bg, 0.92);
            if (up && ly - 19 * mv.length < 11) dy = 19;                   // no room above: under the box instead
            else if (!up && ly + 19 * mv.length > h - 9) dy = -19;         // no room below: above the box instead
            mv.forEach(function (ln, k) {
                var y2 = ly + dy * (k + 1), w2 = ctx.measureText(ln).width + 10;
                if (y2 < 9 || y2 > h - 9) return;
                label(ctx, ln, Math.max(2, Math.min(w - w2 - 2, cx - w2 / 2)), y2, bg, C.ink);
            });
        }
    }
}
// ---- move reading ("explain this move") -> moved to chart_replay.js -------------------------------------------------
function moveLines(mv, up) { return CF._rp ? CF._rp.moveLines(mv, up) : null; }
function moveRead(d) { if (CF._rp) CF._rp.moveRead(d); }
// ---- volume profile -----------------------------------------------------------------------------------------
var vpCache = { key: '', base: '', at: 0, res: null }, vpTradeHook = null, vpHL = { k: '', lo: 0, hi: 0 };
// The forming candle's profile (and a fixed range profile over it) is worked out again at most every 1.5 s. A change that
// came inside that window showed only on the next repaint, which never comes once ticks stop: one timer repaints when
// the window ends, if the profile drawn is still the held one. While ticks flow, the next tick has already rebuilt it.
var vpTrailT = 0, vpHeld = [];                                        // [fixed range drawing or null, its held cache entry]
function vpLate(d, e) {
    if (!e.late) { e.late = true; vpHeld.push([d, e]); }
    if (!vpTrailT) vpTrailT = setTimeout(vpTrailFire, Math.max(0, e.at + 1500 - Date.now()) + 250);
}
function vpTrailFire() {
    vpTrailT = 0;
    var due = vpHeld.some(function (p) { return p[0] ? frvpCache.get(p[0]) === p[1] : vpCache === p[1]; });
    vpHeld = [];
    if (due && active && !document.hidden) redrawLayers();
}
function vpTrailStop() { clearTimeout(vpTrailT); vpTrailT = 0; vpHeld = []; }
// low and high of the profile's candles before the forming one z (they stay the same while it forms)
function vpRangeHL(a, z) {
    var k = symbol + '|' + interval + '|' + dataVer + '|' + a + '|' + z + '|' + candles[a].time + '|' + candles[z].time;
    if (vpHL.k === k) return vpHL;
    var lo = Infinity, hi = -Infinity;
    for (var i = a; i < z; i++) { if (candles[i].low < lo) lo = candles[i].low; if (candles[i].high > hi) hi = candles[i].high; }
    vpHL = { k: k, lo: lo, hi: hi };
    return vpHL;
}
function vpTradeVer() { var v = vpTradeHook(-1); if (typeof v === 'number') return v; var t = vpTradeHook(candles.length - 1); return t ? t.ver : 0; }
function vpCompute() {
    var c = S('vp'), n = candles.length; if (!n) return null;
    var a = 0, z = n - 1;
    if (c.range === 'visible') {
        var r = chart.timeScale().getVisibleLogicalRange(); if (!r) return null;
        a = Math.max(0, Math.floor(r.from)); z = Math.min(n - 1, Math.ceil(r.to));
        if (z - a < 2) return null;
    }
    var touchesLive = z === n - 1, last = candles[n - 1], tver = vpTradeHook && c.trades ? vpTradeVer() : 0;
    // The forming candle rebuilds the profile at once only when it widens the profile's price range (its rows move);
    // a new high or low inside the range only shares its volume differently, so it waits like a volume change.
    var hl = touchesLive ? vpRangeHL(a, z) : null;
    var base = symbol + '|' + interval + '|' + dataVer + '|' + candles[a].time + '|' + candles[z].time + '|' + (c.trades ? 1 : 0) + '|' + a + '|' + z + '|' + c.rows +
        (touchesLive ? ('|' + Math.min(hl.lo, last.low) + '|' + Math.max(hl.hi, last.high)) : '');
    var key = (touchesLive ? (base + '|' + last.high + '|' + last.low + '|' + last.volume) : base) + '|' + tver;
    if (vpCache.key === key) return vpCache.res;
    // the trade version moves with every live trade: a past range waits like the forming candle does (backfilled trades
    // still show within 1.5 s) instead of being worked out again on every repaint
    if (vpCache.res && vpCache.base === base && Date.now() - vpCache.at < 1500) { vpLate(null, vpCache); return vpCache.res; }
    var lo = Infinity, hi = -Infinity, i, j;
    for (i = a; i <= z; i++) { if (candles[i].low < lo) lo = candles[i].low; if (candles[i].high > hi) hi = candles[i].high; }
    if (!(hi > lo)) return null;
    var rows = c.rows, step = (hi - lo) / rows, buy = new Float64Array(rows), sell = new Float64Array(rows);
    for (i = a; i <= z; i++) {
        var k = candles[i], span = k.high - k.low, b0 = Math.min(rows - 1, Math.floor((k.low - lo) / step)), b1 = Math.min(rows - 1, Math.floor((k.high - lo) / step));
        var bv = k.buy, sv = Math.max(0, k.volume - k.buy);
        var tr = vpTradeHook && c.trades ? vpTradeHook(i) : null;
        if (tr) {                                                        // every trade of this candle is known: use its real price
            tr.rows.forEach(function (q, tk) { var jj = clampN(Math.floor((tk * tr.tick - lo) / step), 0, rows - 1); buy[jj] += q[0]; sell[jj] += q[1]; });
            continue;
        }
        if (!(span > 0) || b0 === b1) { buy[b0] += bv; sell[b0] += sv; continue; }
        for (j = b0; j <= b1; j++) {                                     // share of the candle's range inside this row
            var top = Math.min(k.high, lo + (j + 1) * step), bot = Math.max(k.low, lo + j * step), f = Math.max(0, top - bot) / span;
            buy[j] += bv * f; sell[j] += sv * f;
        }
    }
    var tot = 0, poc = 0, max = 0;
    for (j = 0; j < rows; j++) { var v = buy[j] + sell[j]; tot += v; if (v > max) { max = v; poc = j; } }
    // value area: grow from the POC towards the heavier neighbour until 70 % of the volume is inside
    var vaLo = poc, vaHi = poc, acc = buy[poc] + sell[poc];
    while (acc < tot * 0.7 && (vaLo > 0 || vaHi < rows - 1)) {
        var up = vaHi < rows - 1 ? buy[vaHi + 1] + sell[vaHi + 1] : -1, dn = vaLo > 0 ? buy[vaLo - 1] + sell[vaLo - 1] : -1;
        if (up >= dn) { vaHi++; acc += up; } else { vaLo--; acc += dn; }
    }
    var res = { lo: lo, step: step, rows: rows, buy: buy, sell: sell, max: max, poc: poc, vaLo: vaLo, vaHi: vaHi };
    vpCache = { key: key, base: base, at: Date.now(), res: res };
    return res;
}
addLayer('bottom', function (ctx, w, h) {
    CF.pocY = null;                                                       // where the POC tag sits, so other tags keep clear of it
    sideDrawn.vp = 0;
    if (!ind.vp) return;
    var c = S('vp'), vp = vpCompute(); if (!vp || !vp.max) return;
    var maxW = w * c.width / 100, right = c.side === 'right', base = c.opacity / 100;
    var rawCol = c.color || C.inkDim;
    var barCol = C.light && typeof lineInk === 'function' ? lineInk(rawCol) : rawCol;
    var capCol = c.split ? C.inkDim : barCol;
    var outMul = C.light ? 0.55 : 0.45, alIn = base, alOut = base * outMul;
    // Hoist fillStyle strings outside the row loop (0 per-row hexA churn)
    var fIn = c.split ? null : hexA(barCol, alIn.toFixed(3)), fOut = c.split ? null : hexA(barCol, alOut.toFixed(3));
    var fInL = c.split ? null : hexA(barCol, (alIn * 0.25).toFixed(3)), fOutL = c.split ? null : hexA(barCol, (alOut * 0.25).toFixed(3));
    var fUpIn = c.split ? hexA(C.up, alIn.toFixed(3)) : null, fDnIn = c.split ? hexA(C.down, alIn.toFixed(3)) : null;
    var fUpOut = c.split ? hexA(C.up, alOut.toFixed(3)) : null, fDnOut = c.split ? hexA(C.down, alOut.toFixed(3)) : null;
    var fUpInL = c.split ? hexA(C.up, (alIn * 0.25).toFixed(3)) : null, fDnInL = c.split ? hexA(C.down, (alIn * 0.25).toFixed(3)) : null;
    var fUpOutL = c.split ? hexA(C.up, (alOut * 0.25).toFixed(3)) : null, fDnOutL = c.split ? hexA(C.down, (alOut * 0.25).toFixed(3)) : null;
    var cIn = hexA(capCol, Math.min(0.9, alIn * 2.5).toFixed(3)), cOut = hexA(capCol, Math.min(0.9, alOut * 2.5).toFixed(3));
    var cInL = hexA(capCol, Math.min(0.9, alIn * 0.625).toFixed(3)), cOutL = hexA(capCol, Math.min(0.9, alOut * 0.625).toFixed(3));
    var pocGold = C.goldInk || C.inkDim, pocCap = hexA(pocGold, Math.min(0.95, Math.max(0.7, alIn * 2.8)).toFixed(3));
    var pocTint = hexA(pocGold, (C.light ? 0.14 : 0.12).toFixed(3));
    var prevY = yOf(vp.lo);
    for (var j = 0; j < vp.rows; j++) {
        var yBot = prevY, yTop = yOf(vp.lo + (j + 1) * vp.step);
        prevY = yTop;
        var v = vp.buy[j] + vp.sell[j]; if (!v) continue;
        if (yTop == null || yBot == null || yBot < 0 || yTop > h) continue;
        sideDrawn.vp = maxW;
        var rTop = Math.round(yTop), rBot = Math.round(yBot), hh = Math.max(1, rBot - rTop - 1);
        var len = v / vp.max * maxW, inVa = !c.va || (j >= vp.vaLo && j <= vp.vaHi);
        var hitL = !right && legendHit(0, rTop, len, rTop + hh);
        if (c.split) {
            var lb = vp.buy[j] / v * len, ls = len - lb;
            ctx.fillStyle = inVa ? (hitL ? fUpInL : fUpIn) : (hitL ? fUpOutL : fUpOut);
            ctx.fillRect(right ? w - lb : 0, rTop, lb, hh);
            ctx.fillStyle = inVa ? (hitL ? fDnInL : fDnIn) : (hitL ? fDnOutL : fDnOut);
            ctx.fillRect(right ? w - len : lb, rTop, ls, hh);
        } else {
            ctx.fillStyle = inVa ? (hitL ? fInL : fIn) : (hitL ? fOutL : fOut);
            ctx.fillRect(right ? w - len : 0, rTop, len, hh);
        }
        // Highlight POC row subtly and anchor with a gold end-cap; other bars keep crisp neutral end-cap
        if (j === vp.poc && c.poc) {
            ctx.fillStyle = pocTint; ctx.fillRect(right ? w - len : 0, rTop, len, hh);
            ctx.fillStyle = pocCap; ctx.fillRect(right ? w - len : Math.max(0, len - 2), rTop, Math.min(len, 2), hh);
        } else {
            ctx.fillStyle = inVa ? (hitL ? cInL : cIn) : (hitL ? cOutL : cOut);
            ctx.fillRect(right ? w - len : Math.max(0, len - 1.5), rTop, Math.min(len, 1.5), hh);
        }
    }
    if (c.va && sideDrawn.vp > 0 && vp.vaHi >= vp.vaLo) {
        var tickCol = hexA(barCol, (C.light ? 0.42 : 0.34).toFixed(3)), tickW = Math.max(6, Math.round(maxW * 0.65));
        var yVah = yOf(vp.lo + (vp.vaHi + 1) * vp.step), yVal = yOf(vp.lo + vp.vaLo * vp.step);
        ctx.fillStyle = tickCol;
        if (yVah != null && yVah >= 0 && yVah <= h) ctx.fillRect(right ? w - tickW : 0, Math.round(yVah), tickW, 1);
        if (yVal != null && yVal >= 0 && yVal <= h) ctx.fillRect(right ? w - tickW : 0, Math.round(yVal), tickW, 1);
    }
    if (c.poc) {
        var py = yOf(vp.lo + (vp.poc + 0.5) * vp.step);
        if (py != null && py >= 0 && py <= h) {
            var pySnap = Math.round(py) + 0.5;
            ctx.strokeStyle = hexA(C.goldInk, TIER.ctx + 0.1); ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
            ctx.beginPath(); ctx.moveTo(0, pySnap); ctx.lineTo(w, pySnap); ctx.stroke(); ctx.setLineDash([]);
            ctx.font = '600 10px -apple-system, Roboto, sans-serif'; ctx.textBaseline = 'middle';
            ctx.lineWidth = 3; ctx.strokeStyle = C.halo; ctx.textAlign = right ? 'right' : 'left';
            // past this profile's bars and past the depth / liq map bars on the same edge (they can be the wider ones)
            var oth = sideBars(w, 'vp'), edge = Math.max(maxW + 6, right ? oth.r : oth.l), tx = right ? w - edge : edge;
            var pocLy = py < 18 ? py + 8 : py - 8;
            var bx0 = right ? tx - 26 : tx, bx1 = right ? tx : tx + 26;
            if (edge + 26 <= w && !legendHit(bx0, pocLy - 6, bx1, pocLy + 6) && !onCandle(bx0 + 1, bx1 - 1, pocLy - 5, pocLy + 5) && claimBox(bx0, pocLy - 6, bx1, pocLy + 6, 'vp')) {
                ctx.strokeText('POC', tx, pocLy); ctx.fillStyle = C.goldInk; ctx.fillText('POC', tx, pocLy);
                CF.pocY = pocLy;
            }
            ctx.textAlign = 'start';
        }
    }
});
// a ray starts at a, goes through b and runs on to the edge of the pane
function rayEnd(a, b, w, h) {
    var dx = b.x - a.x, dy = b.y - a.y;
    if (!dx && !dy) return b;
    var tx = dx > 0 ? (w + 100 - a.x) / dx : dx < 0 ? (-100 - a.x) / dx : Infinity;
    var ty = dy > 0 ? (h + 100 - a.y) / dy : dy < 0 ? (-100 - a.y) / dy : Infinity;
    var k = Math.max(1, Math.min(tx, ty));
    return { x: a.x + dx * k, y: a.y + dy * k };
}
function drawingColor(d) { return ink(d.col) || (d.type === 'hline' || d.type === 'hray' ? C.goldInk : d.type === 'avwap' ? ink('#E040FB') : C.accent); }
// ---- tools added in 1.23: trend-based Fibonacci extension, anchored VWAP, fixed range volume profile -----------------
function isFib(d) { return d.type === 'fib' || d.type === 'fibext'; }
// anchored VWAP from the anchor candle on: (high + low + close) / 3 weighted by volume, with a one-sigma band
var avwapCache = new WeakMap();
function avwapOf(d) {
    var n = candles.length; if (!n) return null;
    // anchored before the first loaded candle (made on 15m days ago, seen on 1m): summed from candle 0 it showed a wrong
    // line and label. It is drawn once older history holds its candle.
    if (d.a.time < candles[0].time) return null;
    var i0 = candleIndexAt(d.a.time);
    if (i0 < 0) return null;
    var last = candles[n - 1], t0 = candles[0].time, hit = avwapCache.get(d);
    if (hit && hit.candles === candles && hit.sym === symbol && hit.iv === interval && hit.t0 === t0 && hit.i0 === i0) {
        if (hit.n === n && hit.lastC === last.close && hit.lastH === last.high && hit.lastL === last.low && hit.lastV === last.volume) return hit;
        if (hit.n === n) {
            var tpL = (last.high + last.low + last.close) / 3;
            var pvL = hit.basePv + tpL * last.volume, vL = hit.baseV + last.volume, pv2L = hit.basePv2 + tpL * tpL * last.volume;
            hit.vw[n - 1] = vL > 0 ? pvL / vL : tpL;
            hit.sd[n - 1] = vL > 0 ? Math.sqrt(Math.max(0, pv2L / vL - hit.vw[n - 1] * hit.vw[n - 1])) : 0;
            hit.lastC = last.close; hit.lastH = last.high; hit.lastL = last.low; hit.lastV = last.volume;
            return hit;
        }
        if (hit.n + 1 === n && n <= hit.cap) {
            var cPrev = candles[n - 2], tpP = (cPrev.high + cPrev.low + cPrev.close) / 3;
            hit.basePv += tpP * cPrev.volume; hit.baseV += cPrev.volume; hit.basePv2 += tpP * tpP * cPrev.volume;
            hit.vw[n - 2] = hit.baseV > 0 ? hit.basePv / hit.baseV : tpP;
            hit.sd[n - 2] = hit.baseV > 0 ? Math.sqrt(Math.max(0, hit.basePv2 / hit.baseV - hit.vw[n - 2] * hit.vw[n - 2])) : 0;
            var tpN = (last.high + last.low + last.close) / 3;
            var pvN = hit.basePv + tpN * last.volume, vN = hit.baseV + last.volume, pv2N = hit.basePv2 + tpN * tpN * last.volume;
            hit.vw[n - 1] = vN > 0 ? pvN / vN : tpN;
            hit.sd[n - 1] = vN > 0 ? Math.sqrt(Math.max(0, pv2N / vN - hit.vw[n - 1] * hit.vw[n - 1])) : 0;
            hit.n = n; hit.lastC = last.close; hit.lastH = last.high; hit.lastL = last.low; hit.lastV = last.volume;
            return hit;
        }
    }
    var cap = n + 256, pv = 0, v = 0, pv2 = 0, basePv = 0, baseV = 0, basePv2 = 0;
    var vw = new Float64Array(cap), sd = new Float64Array(cap);
    for (var i = i0; i < n; i++) {
        var c = candles[i], tp = (c.high + c.low + c.close) / 3;
        pv += tp * c.volume; v += c.volume; pv2 += tp * tp * c.volume;
        vw[i] = v > 0 ? pv / v : tp; sd[i] = v > 0 ? Math.sqrt(Math.max(0, pv2 / v - vw[i] * vw[i])) : 0;
        if (i === n - 2) { basePv = pv; baseV = v; basePv2 = pv2; }
    }
    var res = { candles: candles, sym: symbol, iv: interval, t0: t0, i0: i0, n: n, cap: cap, basePv: basePv, baseV: baseV, basePv2: basePv2, lastC: last.close, lastH: last.high, lastL: last.low, lastV: last.volume, vw: vw, sd: sd };
    avwapCache.set(d, res);
    return res;
}
function paintAvwap(ctx, d, selected, w) {
    var r = avwapOf(d); if (!r) return;
    var ts = chart.timeScale(), vr = ts.getVisibleLogicalRange(); if (!vr) return;
    var a = Math.max(r.i0, Math.floor(vr.from) - 1), z = Math.min(candles.length - 1, Math.ceil(vr.to) + 1), st = Math.max(1, Math.ceil((z - a) / 500));
    var col = drawingColor(d);
    function line(k, alpha, dash) {
        ctx.strokeStyle = hexA(col, alpha); ctx.setLineDash(dash); ctx.beginPath(); var on = false;
        for (var i = a; i <= z; i += st) {
            var x = ts.logicalToCoordinate(i), y = yOf(r.vw[i] + k * r.sd[i]); if (x == null || y == null) continue;
            if (!on) { ctx.moveTo(x, y); on = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.lineWidth = d.w || 1.6; line(0, 1, dashOf(d.ds));
    if (d.bands) { ctx.lineWidth = 1; line(1, 0.55, [4, 3]); line(-1, 0.55, [4, 3]); }
    var lx = ts.logicalToCoordinate(candles.length - 1), ly = yOf(r.vw[candles.length - 1]);
    if (lx != null && ly != null && d.lbl !== false && r.i0 <= vr.to) label(ctx, 'AVWAP ' + fmtPrice(r.vw[candles.length - 1]), Math.min(w - 4, lx + 6) , ly, col, fgOn(col), lx + 120 > w ? 'right' : undefined);
    if (selected) { var ax = ts.logicalToCoordinate(r.i0), ay = yOf(r.vw[r.i0]); if (ax != null && ay != null) handle(ctx, { x: ax, y: ay }); }
}
// volume per price over candles a..z, with the real trade prices where every trade of a candle is held
function profileOver(a, z, rows) {
    var lo = Infinity, hi = -Infinity, i, j;
    for (i = a; i <= z; i++) { if (candles[i].low < lo) lo = candles[i].low; if (candles[i].high > hi) hi = candles[i].high; }
    if (!(hi > lo)) return null;
    var step = (hi - lo) / rows, buy = new Float64Array(rows), sell = new Float64Array(rows);
    for (i = a; i <= z; i++) {
        var k = candles[i], tr = vpTradeHook ? vpTradeHook(i) : null;
        if (tr) { tr.rows.forEach(function (q, tk) { var jj = clampN(Math.floor((tk * tr.tick - lo) / step), 0, rows - 1); buy[jj] += q[0]; sell[jj] += q[1]; }); continue; }
        var span = k.high - k.low, b0 = Math.min(rows - 1, Math.floor((k.low - lo) / step)), b1 = Math.min(rows - 1, Math.floor((k.high - lo) / step));
        var bv = k.buy, sv = Math.max(0, k.volume - k.buy);
        if (!(span > 0) || b0 === b1) { buy[b0] += bv; sell[b0] += sv; continue; }
        for (j = b0; j <= b1; j++) { var top = Math.min(k.high, lo + (j + 1) * step), bot = Math.max(k.low, lo + j * step), f = Math.max(0, top - bot) / span; buy[j] += bv * f; sell[j] += sv * f; }
    }
    var tot = 0, poc = 0, max = 0;
    for (j = 0; j < rows; j++) { var v = buy[j] + sell[j]; tot += v; if (v > max) { max = v; poc = j; } }
    var vaLo = poc, vaHi = poc, acc = buy[poc] + sell[poc];
    while (acc < tot * 0.7 && (vaLo > 0 || vaHi < rows - 1)) {
        var up = vaHi < rows - 1 ? buy[vaHi + 1] + sell[vaHi + 1] : -1, dn = vaLo > 0 ? buy[vaLo - 1] + sell[vaLo - 1] : -1;
        if (up >= dn) { vaHi++; acc += up; } else { vaLo--; acc += dn; }
    }
    return { lo: lo, step: step, rows: rows, buy: buy, sell: sell, max: max, poc: poc, vaLo: vaLo, vaHi: vaHi };
}
var frvpCache = new WeakMap();
function frvpOf(d) {
    var n = candles.length; if (!n) return null;
    var ia = Math.round(logicalOfTime(Math.min(d.a.time, d.b.time))), iz = Math.round(logicalOfTime(Math.max(d.a.time, d.b.time)));
    ia = clampN(ia, 0, n - 1); iz = clampN(iz, 0, n - 1); if (iz <= ia) return null;
    var rows = d.rows || 40, last = candles[iz], touchesLive = iz === n - 1;
    var tver = vpTradeHook ? vpTradeVer() : 0;
    var base = symbol + '|' + interval + '|' + dataVer + '|' + ia + '|' + iz + '|' + candles[ia].time + '|' + candles[iz].time + '|' + rows;
    var key = (touchesLive ? (base + '|' + last.volume + '|' + last.close) : base) + '|' + tver;
    var hit = frvpCache.get(d);
    if (hit && hit.key === key) return hit.res;
    if (hit && hit.base === base && Date.now() - hit.at < 1500) { vpLate(d, hit); return hit.res; }
    var res = profileOver(ia, iz, rows); frvpCache.set(d, { key: key, base: base, at: Date.now(), res: res });
    return res;
}
function paintFrvp(ctx, d, selected) {
    var a = px(d.a), b = px(d.b), vp = frvpOf(d);
    if (!a || !b) return;
    if (!vp) { if (selected) { handle(ctx, a); handle(ctx, b); } return; }
    var x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), maxW = (x2 - x1) * (d.pw || 40) / 100, up = C.up, dn = C.down;
    var yTop = yOf(vp.lo + vp.rows * vp.step), yBot = yOf(vp.lo);
    if (yTop != null && yBot != null) { ctx.fillStyle = hexA(C.accent, 0.05); ctx.fillRect(x1, yTop, x2 - x1, yBot - yTop); ctx.strokeStyle = hexA(C.accent, 0.35); ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.strokeRect(x1, yTop, x2 - x1, yBot - yTop); ctx.setLineDash([]); }
    for (var j = 0; j < vp.rows; j++) {
        var v = vp.buy[j] + vp.sell[j]; if (!v) continue;
        var y1 = yOf(vp.lo + (j + 1) * vp.step), y2 = yOf(vp.lo + j * vp.step); if (y1 == null || y2 == null) continue;
        var hh = Math.max(1, y2 - y1 - 1), len = v / vp.max * maxW, inVa = j >= vp.vaLo && j <= vp.vaHi, al = inVa ? 0.55 : 0.25, lb = vp.buy[j] / v * len;
        ctx.fillStyle = hexA(up, al); ctx.fillRect(x1, y1, lb, hh);
        ctx.fillStyle = hexA(dn, al); ctx.fillRect(x1 + lb, y1, len - lb, hh);
    }
    var py = yOf(vp.lo + (vp.poc + 0.5) * vp.step);
    if (py != null) {
        ctx.strokeStyle = hexA(C.goldInk, 0.9); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x1, py); ctx.lineTo(x2, py); ctx.stroke();
        var pt = 'POC ' + fmtPrice(vp.lo + (vp.poc + 0.5) * vp.step), pw = chart.paneSize(0).width; ctx.font = '600 10.5px -apple-system, Roboto, sans-serif';
        var tw = ctx.measureText(pt).width + 10;                     // right of the range, or inside it when the edge is near
        label(ctx, pt, x2 + 4 + tw < pw ? x2 + 4 : Math.max(2, x2 - tw - 2), py - (x2 + 4 + tw < pw ? 0 : 12), hexA(C.goldInk, 0.9), fgOn(C.goldInk));
    }
    if (selected) { handle(ctx, a); handle(ctx, b); }
}

// ---- tools added in 1.22: parallel channel, horizontal ray, arrow, text, long / short position ----------------------
var ONE_POINT = { hline: 1, vline: 1, hray: 1, text: 1, long: 1, short: 1, avwap: 1 };
// the channel: the base line a-b, a parallel line `off` (price) or `offR` (ratio in log mode) away, and the middle line; extended like a trend line
function channelLines(d, w, h) {
    var isLog = S('chart').scale === 'log' && d.a.price > 0 && d.b.price > 0;
    var pA2, pB2;
    if (isLog) {
        var midP = Math.sqrt(d.a.price * d.b.price);
        var k = typeof d.offR === 'number' && d.offR > 0 ? d.offR : (midP > 0 ? Math.max(1e-6, (midP + (d.off || 0)) / midP) : 1);
        pA2 = d.a.price * k;
        pB2 = d.b.price * k;
    } else {
        pA2 = d.a.price + d.off;
        pB2 = d.b.price + d.off;
    }
    var a = px(d.a), b = px(d.b), a2 = px({ time: d.a.time, price: pA2 }), b2 = px({ time: d.b.time, price: pB2 });
    if (!a || !b || !a2 || !b2) return null;
    var am = { x: (a.x + a2.x) / 2, y: (a.y + a2.y) / 2 }, bm = { x: (b.x + b2.x) / 2, y: (b.y + b2.y) / 2 };
    return { base: trendEnds(d, a, b, w, h), par: trendEnds(d, a2, b2, w, h), mid: trendEnds(d, am, bm, w, h), c: { x: (a2.x + b2.x) / 2, y: (a2.y + b2.y) / 2 } };
}
var measureCtx = null;
function textBox(ctx, d, a) {
    var c = ctx || measureCtx || (measureCtx = document.createElement('canvas').getContext('2d'));
    var fs = d.fs || 14, lines = String(d.text || '').split('\n'), lh = Math.round(fs * 1.3), mw = 0;
    c.font = '600 ' + fs + 'px -apple-system, Roboto, sans-serif';
    lines.forEach(function (l) { mw = Math.max(mw, c.measureText(l).width); });
    return { x: a.x, y: a.y, w: mw, h: lines.length * lh, lh: lh, lines: lines };
}
// first touch of target or stop after the entry candle (a candle that touches both counts as the stop: the safe reading)
var posCache = new WeakMap();
function positionOutcome(d) {
    var n = candles.length; if (!n) return null;
    var last = candles[n - 1];
    var key = symbol + '|' + interval + '|' + dataVer + '|' + d.type + '|' + d.a.time + '|' + d.a.price + '|' + d.b.time + '|' + d.b.price + '|' + d.c.price + '|' + n + '|' + last.high + '|' + last.low + '|' + last.close + '|' + candles[0].time;
    var hit = posCache.get(d);
    if (hit && hit.key === key) return hit.res;
    // entered before the first loaded candle (drawn on 15m days ago, seen on 1m): a stop or target hit in the candles not
    // loaded yet was missed, so it read 진행 or 목표 도달 when it had been stopped out. No outcome until they are loaded.
    var long = d.type === 'long', i0 = d.a.time < candles[0].time ? -1 : candleIndexAt(d.a.time), res = null;
    if (i0 >= 0) {
        for (var i = i0 + 1; i < n && candles[i].time <= d.b.time; i++) {
            var c = candles[i], hitS = long ? c.low <= d.c.price : c.high >= d.c.price, hitT = long ? c.high >= d.b.price : c.low <= d.b.price;
            if (hitS) { res = { kind: 'stop', i: i }; break; }
            if (hitT) { res = { kind: 'target', i: i }; break; }
        }
        if (!res) res = { kind: last.time > d.b.time ? 'expired' : 'open', price: last.time > d.b.time ? candles[Math.min(n - 1, i - 1)].close : last.close };
    }
    posCache.set(d, { key: key, res: res });
    return res;
}
function paintPosition(ctx, d, selected, w, h) {
    var long = d.type === 'long', a = px(d.a), xe = xOf(d.b.time), yt = yOf(d.b.price), ys = yOf(d.c.price);
    if (!a || xe == null || yt == null || ys == null) return;
    var x1 = Math.min(a.x, xe), x2 = Math.max(a.x, xe), up = C.up, dn = C.down;
    if (x2 < 0 || x1 > w) return;
    ctx.setLineDash([]);
    ctx.fillStyle = hexA(up, 0.16); ctx.fillRect(x1, Math.min(a.y, yt), x2 - x1, Math.abs(yt - a.y));
    ctx.fillStyle = hexA(dn, 0.16); ctx.fillRect(x1, Math.min(a.y, ys), x2 - x1, Math.abs(ys - a.y));
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = C.inkDim; ctx.beginPath(); ctx.moveTo(x1, a.y); ctx.lineTo(x2, a.y); ctx.stroke();
    ctx.strokeStyle = hexA(up, 0.9); ctx.beginPath(); ctx.moveTo(x1, yt); ctx.lineTo(x2, yt); ctx.stroke();
    ctx.strokeStyle = hexA(dn, 0.9); ctx.beginPath(); ctx.moveTo(x1, ys); ctx.lineTo(x2, ys); ctx.stroke();
    var e = d.a.price, tpPct = e > 0 ? (d.b.price - e) / e * 100 * (long ? 1 : -1) : 0, slPct = e > 0 ? (d.c.price - e) / e * 100 * (long ? -1 : 1) : 0;
    if (Math.abs(tpPct) < 0.005) tpPct = 0;
    var rr = Math.abs(d.b.price - e) / Math.max(1e-12, Math.abs(d.c.price - e));
    var acc = d.acc || 1000, risk = d.risk != null ? d.risk : 1, qty = acc * risk / 100 / Math.max(1e-12, Math.abs(e - d.c.price));
    // labels sit inside their boxes and never run off the right edge
    function lab(t, y, bg, fg) { ctx.font = '600 10.5px -apple-system, Roboto, sans-serif'; var tw = ctx.measureText(t).width + 10; label(ctx, t, Math.max(2, Math.min(x1 + 2, w - tw - 2)), y, bg, fg); }
    var inT = long ? -1 : 1;                                       // direction from the entry line into the target box
    lab('목표 ' + fmtPrice(d.b.price) + '  ' + (tpPct >= 0 ? '+' : '') + tpPct.toFixed(2) + '%', yt - inT * 11, hexA(up, 0.9), fgOn(up));
    lab('손절 ' + fmtPrice(d.c.price) + '  −' + Math.abs(slPct).toFixed(2) + '%', ys + inT * 11, hexA(dn, 0.9), fgOn(dn));
    var o = positionOutcome(d), st = '';
    if (o) {
        if (o.kind === 'target') st = '목표 도달 +' + Math.abs(tpPct).toFixed(2) + '%';
        else if (o.kind === 'stop') st = '손절 −' + Math.abs(slPct).toFixed(2) + '%';
        else { var pl = e > 0 ? (o.price - e) / e * 100 * (long ? 1 : -1) : 0; if (Math.abs(pl) < 0.005) pl = 0; st = (o.kind === 'open' ? '진행 ' : '종료 ') + (pl >= 0 ? '+' : '') + pl.toFixed(2) + '%'; }
    }
    var info = (long ? '롱' : '숏') + ' · 손익비 ' + rr.toFixed(2) + (st ? ' · ' + st : '');
    lab(info, a.y + inT * 11, C.tag, C.ink);
    if (d.qty !== false) lab('수량 ' + (qty >= 100 ? qty.toFixed(0) : qty >= 1 ? qty.toFixed(2) : qty.toPrecision(3)) + ' · 위험 $' + (acc * risk / 100).toFixed(0), a.y + inT * 29, C.tag, C.inkDim);
    if (selected) { handle(ctx, a); handle(ctx, { x: a.x, y: yt }); handle(ctx, { x: a.x, y: ys }); handle(ctx, { x: xe, y: a.y }); }
}
// new drawings start with sensible geometry: a channel 6 % of the visible range wide, a position 1 : 2 with the stop
// 5 % of the visible range away and 30 candles long
function initDrawing(d) {
    var hgt = chart.paneSize(0).height, top = mainSeries().coordinateToPrice(0), bot = mainSeries().coordinateToPrice(hgt);
    var span = top != null && bot != null ? Math.abs(top - bot) : d.a.price * 0.05;
    if (d.type === 'channel' && d.off == null) {
        if (S('chart').scale === 'log' && top > 0 && bot > 0) {
            d.offR = Math.pow(bot / top, 0.06);
            d.off = d.a.price * (d.offR - 1);
        } else {
            d.off = -span * 0.06;
            if (d.a.price > 0) d.offR = Math.max(1e-6, (d.a.price + d.off) / d.a.price);
        }
    }
    if (d.type === 'long' || d.type === 'short') {
        var sgn = d.type === 'long' ? 1 : -1, l = logicalOfTime(d.a.time);
        var tEnd = timeOfLogical((l == null ? candles.length - 1 : l) + 30);
        if (S('chart').scale === 'log' && top > 0 && bot > 0 && d.a.price > 0) {
            var k = Math.pow(top / bot, 0.05);
            d.b = { time: tEnd, price: sgn > 0 ? d.a.price * k * k : d.a.price / (k * k) };
            d.c = { time: d.a.time, price: sgn > 0 ? d.a.price / k : d.a.price * k };
        } else {
            var r = span * 0.05, floor = d.a.price > 0 ? d.a.price * 0.01 : -Infinity;
            d.b = { time: tEnd, price: Math.max(floor, d.a.price + sgn * 2 * r) };
            d.c = { time: d.a.time, price: Math.max(floor, d.a.price - sgn * r) };
        }
    }
    if (d.type === 'text' && !d.col) d.col = '#E7EAEE';
    if (d.type === 'fibext' && !d.c && d.b) {                          // the retracement point starts halfway back, half the leg later
        var la = logicalOfTime(d.a.time), lb = logicalOfTime(d.b.time);
        d.c = { time: timeOfLogical(lb + Math.max(3, Math.abs(lb - la) / 2)), price: d.b.price - (d.b.price - d.a.price) * 0.5 };
    }
    if (d.type === 'avwap') avwapAnchor(d.a);
}
// an anchored VWAP starts on the candle under its anchor point: one tapped right of the newest candle starts on the
// newest (it was kept in the future, where no candle holds it: drawn nowhere and impossible to tap), and a drag lands
// on the candle under the finger, not the next one when the finger is left of that candle's middle
function avwapAnchor(a) {
    var n = candles.length; if (!n) return a;
    a.time = candles[clampN(Math.round(logicalOfTime(a.time)), 0, n - 1)].time;
    return a;
}
// writing / editing a text drawing -> moved to chart_drsheet.js
function openTextSheet(d, isNew) { if (CF._drsheet) CF._drsheet.text(d, isNew); }

function fmtLevel(v) { return String(Math.round(v * 1000) / 1000); }
// a trend line extended to the pane edge on the chosen side(s)
function trendEnds(d, a, b, w, h) {
    var L = a.x <= b.x ? a : b, R = a.x <= b.x ? b : a, p = L, q = R;
    if (d.ext === 'right' || d.ext === 'both') q = rayEnd(L, R, w, h);
    if (d.ext === 'left' || d.ext === 'both') p = rayEnd(R, L, w, h);
    return [p, q];
}
// "+1,234.5 (+1.52%) · 23봉" for the trend line's stats label
function moveText(d) {
    var diff = d.b.price - d.a.price, pct = d.a.price ? diff / d.a.price * 100 : 0;
    var bars = Math.round(logicalOfTime(d.b.time) - logicalOfTime(d.a.time));
    return (diff >= 0 ? '+' : '') + fmtPrice(diff) + ' (' + (diff >= 0 ? '+' : '') + pct.toFixed(2) + '%) · ' + Math.abs(bars) + '봉';
}
var hexRgbCache = hexRgbCache || {};
function hexA(hex, a) {
    if (!hexRgbCache) hexRgbCache = {};
    var rgb = hexRgbCache[hex];
    if (!rgb) {
        var n = parseInt(hex.slice(1), 16);
        rgb = hexRgbCache[hex] = (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',';
    }
    return 'rgba(' + rgb + a + ')';
}

addLayer('bottom', function (ctx) {
    if (!ind.boll) return;
    var b = S('boll'); if (!b.fill || !D.bUp.length) return;
    var ts = chart.timeScale(), r = ts.getVisibleLogicalRange(); if (!r) return;
    var a = Math.max(0, Math.floor(r.from) - 1), z = Math.min(candles.length - 1, Math.ceil(r.to) + 1), st = Math.max(1, Math.ceil((z - a) / 400));
    var up = [], lo = [];
    for (var i = a; i <= z; i += st) {
        if (D.bUp[i] == null) continue;
        var x = ts.logicalToCoordinate(i), yu = yOf(D.bUp[i]), yl = yOf(D.bLo[i]);
        if (x == null || yu == null || yl == null) continue;
        up.push(x, yu); lo.push(x, yl);
    }
    if (up.length < 4) return;
    ctx.beginPath(); ctx.moveTo(up[0], up[1]);
    for (var j = 2; j < up.length; j += 2) ctx.lineTo(up[j], up[j + 1]);
    for (var k = lo.length - 2; k >= 0; k -= 2) ctx.lineTo(lo[k], lo[k + 1]);
    ctx.closePath(); ctx.fillStyle = hexA(b.cBand, b.fillA / 100); ctx.fill();
});
addLayer('top', function (ctx, w, h) {
    if (!DR.hidden) DR.list.forEach(function (d) { if (drawingVisible(d)) paint(ctx, d, d.id === DR.sel, w, h); });
    if (DR.draft) paint(ctx, DR.draft, false, w, h);
    if (DR.measure) paint(ctx, DR.measure, false, w, h);
});


// ---- MinMax: min and max of any index range of a series, in about constant time ------------------------------------------
// For the compare lines' price axis range on every frame and on every zoom level up to MAX_BARS candles. Values are kept in
// blocks of MM_B; a sparse table over the block minima / maxima answers any run of whole blocks with two lookups, and at
// most two partial blocks are read directly, so a query reads at most 2 * MM_B values whatever its length. Memory is the
// values plus 2 * (n / MM_B) * log2(n / MM_B) numbers (about 7 KB for 20,000 candles), not the n * log2(n) of a plain
// sparse table (about 5 MB). The last block is never in the table: it is the one live prices change, and it is read
// directly, so a live tick costs nothing here. NaN = no value (skipped).
var MM_B = 32;
function MinMax(v) {
    var n = v.length, nb = Math.max(0, Math.floor((n - 1) / MM_B)), lo = [], hi = [], L0 = new Float64Array(nb), H0 = new Float64Array(nb);
    for (var b = 0; b < nb; b++) {
        var mn = Infinity, mx = -Infinity;
        for (var i = b * MM_B, e = i + MM_B; i < e; i++) { var x = v[i]; if (x < mn) mn = x; if (x > mx) mx = x; }   // NaN fails both
        L0[b] = mn; H0[b] = mx;
    }
    lo.push(L0); hi.push(H0);
    for (var k = 1; (1 << k) <= nb; k++) {
        var h = 1 << (k - 1), m = nb - (1 << k) + 1, pl = lo[k - 1], ph = hi[k - 1], L = new Float64Array(m), H = new Float64Array(m);
        for (var j = 0; j < m; j++) { L[j] = pl[j] < pl[j + h] ? pl[j] : pl[j + h]; H[j] = ph[j] > ph[j + h] ? ph[j] : ph[j + h]; }
        lo.push(L); hi.push(H);
    }
    this.v = v; this.nb = nb; this.lo = lo; this.hi = hi;
}
// min and max of v[a..b] (inclusive, clamped) into out[0], out[1]; Infinity / -Infinity when there is no value
MinMax.prototype.q = function (a, b, out) {
    var v = this.v, mn = Infinity, mx = -Infinity, i, x;
    if (a < 0) a = 0; if (b > v.length - 1) b = v.length - 1;
    var ba = Math.ceil(a / MM_B), bb = Math.min(this.nb, Math.floor((b + 1) / MM_B)) - 1;      // whole blocks inside a..b in the table
    if (ba <= bb) {
        var k = 31 - Math.clz32(bb - ba + 1), j = bb - (1 << k) + 1, L = this.lo[k], H = this.hi[k];
        mn = L[ba] < L[j] ? L[ba] : L[j]; mx = H[ba] > H[j] ? H[ba] : H[j];
        for (i = a; i < ba * MM_B; i++) { x = v[i]; if (x < mn) mn = x; if (x > mx) mx = x; }
        for (i = (bb + 1) * MM_B; i <= b; i++) { x = v[i]; if (x < mn) mn = x; if (x > mx) mx = x; }
    } else for (i = a; i <= b; i++) { x = v[i]; if (x < mn) mn = x; if (x > mx) mx = x; }
    out[0] = mn; out[1] = mx; return out;
};
// ---- end MinMax

// ---- compare: up to three other coins, rebased to this chart's first visible candle (their % moves on one axis) -------
// Like TradingView's compare, the base is the first visible candle: at the base every line meets this chart's close, and
// each line then shows how far its coin moved from there. Two choices of ours:
// - The base holds while the screen moves and moves once the screen has been still for CMP_SETTLE ms, gliding there in
//   CMP_GLIDE ms. Rebasing on every frame of a scroll (as TradingView does) also moved the price axis here, since the
//   lines are in its range, and the whole chart shook.
// - The lines are painted by the chart's top paint layer from the closes we keep, only for the candles on screen, and
//   are not chart series. Series data goes through the engine's merged timeline of every series (all loaded candles,
//   up to MAX_BARS), so each rebase used to cost a pass over that timeline per coin; now a rebase or a glide frame is a
//   repaint of the visible points. The lines still count in the price axis range (the layer's autoscale).
// Like TradingView's Compare, each coin keeps the colour it was given when added (cf.compareCol: coin -> slot), so
// removing another coin, reordering or opening a chart of one of them never repaints the rest, and the sheet's dot, the
// dashed line and the legend always show the same colour. The slots avoid the colours on the main pane by default
// (EMA 20 orange, EMA 50 blue, EMA 200 / text, VWAP cyan, rising / falling candles: the old orange, cyan and pink were
// each mistaken for one of those) and go through lineInk / legCol like every other line, so they stay visible on light themes.
var CMP_COLORS = ['#E040FB', '#FFD600', '#CE93D8'];               // magenta, yellow, orchid
var CMP_SETTLE = 150, CMP_GLIDE = 120;
// i0/t0: the base candle (index, time; -1/null: none yet), raf: the scroll check this frame, st: the rebase waiting for the
// screen to be still, glide: { from, e, raf } while gliding (e: progress 0..1 of the scale from `from` to each coin's f)
var cmp = { list: LS.list('compare').filter(function (x) { return /^[A-Z0-9]{2,30}$/.test(x); }).slice(0, 3), col: {}, data: {}, subs: {}, i0: -1, t0: null, raf: 0, st: 0, glide: null, painted: 0, span: null, ys: null, inks: {} };
(function () {
    var saved = LS.get('compareCol', {}) || {}, used = {};
    // keep each listed coin's saved slot (first one wins a clash), then give the others the free slots in list order
    cmp.list.forEach(function (s) { var k = saved[s]; if (k === 0 || k === 1 || k === 2) { if (!used[k]) { cmp.col[s] = k; used[k] = 1; } } });
    cmp.list.forEach(function (s) { if (cmp.col[s] == null) for (var k = 0; k < 3; k++) if (!used[k]) { cmp.col[s] = k; used[k] = 1; break; } });
})();
function cmpSaveCol() {
    var out = {}; cmp.list.forEach(function (s) { if (cmp.col[s] != null) out[s] = cmp.col[s]; });
    cmp.col = out; LS.set('compareCol', out);
}
function cmpAdd(sym) {
    var used = {}; cmp.list.forEach(function (s) { used[cmp.col[s]] = 1; });
    for (var k = 0; k < 3; k++) if (!used[k]) break;
    cmp.list.push(sym); cmp.col[sym] = k % 3; LS.set('compare', cmp.list); cmpSaveCol();
}
function cmpRemove(sym) {
    var k = cmp.list.indexOf(sym); if (k < 0) return;
    cmp.list.splice(k, 1); LS.set('compare', cmp.list); cmpSaveCol();
}
function cmpBase0(sym) { return CMP_COLORS[(cmp.col[sym] || 0) % 3]; }
function cmpLine(sym) { return lineInk(cmpBase0(sym)); }          // the dashed line (at least Lc 45, like indicator lines)
function cmpText(sym) { return legCol(cmpBase0(sym)); }           // legend values and the sheet's dot (at least Lc 60)
function cmpSyms() { return cmp.list.filter(function (s) { return s !== symbol; }); }
// fetch the other coin's closes for the loaded candles (older pages too), then draw
function cmpFill(sym) {
    if (rpActive()) return;
    var d = cmp.data[sym];
    if (!d || d.iv !== interval) d = cmp.data[sym] = { iv: interval, map: new Map(), from: 0, last: 0, busy: false, bad: false, seq: (d ? d.seq : 0) + 1 };
    if (d.busy || d.bad || !candles.length || Date.now() < (d.retryAt || 0)) return;
    var needOld = !(d.from && d.from <= candles[0].time);
    var needTail = !needOld && d.last > 0 && candles[candles.length - 1].time >= nextOpen(d.last);
    if (!needOld && !needTail) return;
    var seq = d.seq, fetched = false;
    var url = needTail
        ? REST + '?symbol=' + sym + '&interval=' + interval + '&startTime=' + (d.last * 1000) + '&limit=1500'
        : REST + '?symbol=' + sym + '&interval=' + interval + '&endTime=' + (d.from ? d.from * 1000 - 1 : Date.now()) + '&limit=1500';
    d.busy = true;
    netFetch(url, null, function (r) {
        if (r.status === 400) { d.bad = true; toast(sym + ' 차트를 찾지 못했어요'); return null; }
        if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
    }).then(function (rows) {
        if (!rows || !candles.length || cmp.data[sym] !== d || seq !== d.seq) return;
        fetched = true;
        rows.forEach(function (k) {
            var t = Math.floor(k[0] / 1000);
            d.map.set(t, +k[4]);
            if (t > d.last) d.last = t;
        });
        if (!needTail) {
            d.from = rows.length ? Math.floor(rows[0][0] / 1000) : candles[0].time;
            if (rows.length < 1500) d.from = Math.min(d.from, candles[0].time);
        } else if (rows.length < 1500) {
            d.last = Math.max(d.last, candles[candles.length - 1].time);
        }
        d.ser = null;
    }).catch(function () {
        // the live candles call this on every push (a few times a second) while a gap is open: a failing exchange (503)
        // was asked again at each one
        d.retryAt = Date.now() + 15000;
    }).then(function () {
        d.busy = false; cmpDraw();
        if (fetched && candles.length && !rpActive() && cmp.data[sym] === d && seq === d.seq && active && !d.bad &&
            (d.from > candles[0].time || (d.last > 0 && candles[candles.length - 1].time >= nextOpen(d.last)))) cmpFill(sym);
    });
}
// base = the first candle fully on screen; hi = one past the right edge
function cmpWin() {
    var n = candles.length, r = chart.timeScale().getVisibleLogicalRange();
    if (!r) return { i0: 0, hi: n - 1 };
    var i0 = clampN(Math.ceil(r.from), 0, n - 1);
    return { i0: i0, hi: clampN(Math.ceil(r.to) + 1, i0, n - 1) };
}
// base each coin on the first candle in w (a coin listed later: its own first candle on screen)
function cmpRebase(w) {
    var i0 = w.i0, hi = w.hi;
    cmp.i0 = i0; cmp.t0 = candles[i0].time;
    cmpSyms().forEach(function (sym) {
        var d = cmp.data[sym]; if (!d || d.iv !== interval) { if (d) { d.j = null; d.f = 0; } return; }
        var j = i0; while (j <= hi && !d.map.has(candles[j].time)) j++;
        if (j > hi) { d.j = null; d.f = 0; return; }
        d.f = candles[j].close / d.map.get(candles[j].time); d.j = j; d.tj = candles[j].time;
    });
}
// while a rebase waits, a redraw keeps the base: found again by time, since older history shifts the indices
function cmpKeep() {
    var i0 = cmp.t0 == null ? -1 : indexOfTime(cmp.t0), ok = i0 >= 0;
    if (ok) cmpSyms().forEach(function (sym) {
        var d = cmp.data[sym]; if (!d || !d.f || d.iv !== interval) { if (d) { d.j = null; d.f = 0; } return; }
        var j = indexOfTime(d.tj); if (j < 0) ok = false; else d.j = j;
    });
    if (ok) cmp.i0 = i0;
    return ok;
}
function cmpGlideEnd() { if (cmp.glide) { cancelAnimationFrame(cmp.glide.raf); cmp.glide = null; } }
function cmpStop() { clearTimeout(cmp.st); cmp.st = 0; cmpGlideEnd(); }
// coin data, coin list, candles or interval changed: rebase to the screen now (or keep the base while one is waiting)
function cmpDraw() {
    var syms = cmpSyms();
    Object.keys(cmp.data).forEach(function (s) { if (syms.indexOf(s) < 0) delete cmp.data[s]; });
    cmpGlideEnd();
    if (!candles.length) { cmpStop(); cmp.i0 = -1; cmp.t0 = null; }
    else if (!(cmp.st && cmpKeep())) { cmpStop(); cmpRebase(cmpWin()); }
    redrawLayers(); scheduleLegend();
}
// the screen has been still: move the base to its first candle, gliding from the old scales unless now is set
function cmpSettle(now) {
    cmp.st = 0; if (!candles.length || !cmpSyms().length) return;
    var w = cmpWin(); if (w.i0 === cmp.i0) return;
    var from = {}, glide = false;
    cmpSyms().forEach(function (s) { var d = cmp.data[s]; from[s] = d && d.f || 0; });
    cmpRebase(w);
    cmpSyms().forEach(function (s) { var d = cmp.data[s], f = d && d.f || 0; if (from[s] && f && from[s] !== f) glide = true; });
    cmpGlideEnd();
    if (glide && !now && !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
        var g = cmp.glide = { from: from, e: 0, raf: 0 }, t0 = 0;
        var step = function (ts) {
            if (cmp.glide !== g) return;
            if (!t0) t0 = ts;
            var p = Math.min(1, (ts - t0) / CMP_GLIDE);
            g.e = 1 - (1 - p) * (1 - p) * (1 - p);                       // ease out
            if (p >= 1) cmp.glide = null; else g.raf = requestAnimationFrame(step);
            redrawLayers();
        };
        g.raf = requestAnimationFrame(step);
    }
    redrawLayers(); scheduleLegend();
}
// the scale each coin is painted at now: its f, or on the way there during a glide (scales multiply: glide in ratio)
function cmpScale(sym, d) {
    var f = d && d.iv === interval ? d.f : 0, g = cmp.glide;
    if (!f || !g || !g.from[sym]) return f;
    return g.e >= 1 ? f : g.from[sym] * Math.pow(f / g.from[sym], g.e);
}
// The visible candles as [lo, hi] (one beyond each edge, so the lines reach both), or null
function cmpVisible(a, b) {
    var n = candles.length; if (!n) return null;
    var lo = Math.max(0, Math.floor(a) - 1), hi = Math.min(n - 1, Math.ceil(b) + 1);
    return lo > hi ? null : [lo, hi];
}
// A coin's closes as an array aligned to this chart's candles (NaN where it has none) with its MinMax: a paint or an
// autoscale reads array slots instead of looking each candle's time up in the coin's map. Rebuilt when the candles or the
// coin's data change (a new candle, older history, another interval: once per candle at most); a live price on the last
// candle is written in place (cmpTick).
function cmpSer(d) {
    var n = candles.length, s = d.ser;
    if (s && s.c === candles && s.n === n && s.t0 === candles[0].time && s.size === d.map.size && s.tl === candles[n - 1].time) return s;
    var v = new Float64Array(n), map = d.map;
    for (var i = 0; i < n; i++) { var c = map.get(candles[i].time); v[i] = c == null ? NaN : c; }
    return (d.ser = { c: candles, n: n, t0: candles[0].time, tl: candles[n - 1].time, size: map.size, v: v, mm: new MinMax(v) });
}
// price -> y for the main price axis: two engine calls a paint, then a straight line (in log space on a log axis; a %
// axis is a straight line in price too), instead of an engine call for every point
function cmpYMap(ms, p0) {
    var p1 = p0 * 1.25, y0 = ms.priceToCoordinate(p0), y1 = ms.priceToCoordinate(p1);
    if (y0 == null || y1 == null || y0 === y1) return null;
    if (S('chart').scale === 'log') { var l0 = Math.log(p0), k = (y1 - y0) / (Math.log(p1) - l0); return function (p) { return p > 0 ? y0 + (Math.log(p) - l0) * k : null; }; }
    var s = (y1 - y0) / (p1 - p0); return function (p) { return y0 + (p - p0) * s; };
}
addLayer('top', function (ctx, w, h) {
    var syms = cmpSyms(), n = candles.length, ext = [Infinity, -Infinity]; cmp.painted = 0; cmp.span = cmp.ys = null; cmp.inks = {};
    if (rpActive() || !syms.length || !n || cmp.i0 < 0) return;
    var ts = chart.timeScale(), r = ts.getVisibleLogicalRange(), vis = r && cmpVisible(r.from, r.to); if (!vis) return;
    var lo = vis[0], hi = vis[1], x0 = ts.logicalToCoordinate(lo), bs = barSpacingPx(), ms = mainSeries();
    if (x0 == null || !bs) return;
    cmp.span = [lo, hi];
    var y = cmpYMap(ms, candles[Math.min(n - 1, Math.max(0, cmp.i0))].close); if (!y) return;
    ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]); ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
    syms.forEach(function (sym) {
        var d = cmp.data[sym], f = cmpScale(sym, d); if (!f) return;
        ctx.beginPath();
        cmp.painted += bs >= 1 ? cmpPath(ctx, cmpSer(d).v, lo, hi, x0, bs, f, y, ext) : cmpPathM4(ctx, cmpSer(d).v, lo, hi, x0, bs, f, y, ext);
        ctx.strokeStyle = cmp.inks[sym] = cmpLine(sym); ctx.stroke();
    });
    ctx.setLineDash([]);
    if (ext[0] <= ext[1]) cmp.ys = [ext[0], ext[1], h];                     // for the tests: the lines' extent on screen
});
// one point per candle (a candle is a pixel wide or more); a missing close leaves a gap. ext gets the y extent of the
// candles themselves (not the two edge extras). Returns the points drawn.
function cmpPath(ctx, v, lo, hi, x0, bs, f, y, ext) {
    var pen = false, k = 0;
    for (var i = lo; i <= hi; i++) {
        var c = v[i]; if (c !== c) { pen = false; continue; }
        var yy = y(c * f); if (yy == null) { pen = false; continue; }
        var xx = x0 + (i - lo) * bs;
        if (pen) ctx.lineTo(xx, yy); else { ctx.moveTo(xx, yy); pen = true; }
        k++; if (i > lo && i < hi) { if (yy < ext[0]) ext[0] = yy; if (yy > ext[1]) ext[1] = yy; }
    }
    return k;
}
// Zoomed out, many candles share a pixel column. M4 (Jugel et al., VLDB 2014): per column the first, lowest, highest and
// last value draw exactly the pixels the full line would, so the path holds at most four points per column (about 1,500 on
// a phone) instead of one per candle (up to MAX_BARS). The scan is one pass over a typed array; y is mapped only for the
// four kept values.
function cmpPathM4(ctx, v, lo, hi, x0, bs, f, y, ext) {
    var pen = false, k = 0, col = NaN, first = NaN, last = NaN, mn = Infinity, mx = -Infinity, cx = 0, inner = false;
    function flush() {
        if (first !== first) return;
        var y1 = y(first * f), y2 = y(mn * f), y3 = y(mx * f), y4 = y(last * f);
        if (y1 == null || y2 == null || y3 == null || y4 == null) { pen = false; return; }
        if (pen) ctx.lineTo(cx, y1); else { ctx.moveTo(cx, y1); pen = true; }
        if (y2 !== y1) ctx.lineTo(cx, y2);
        if (y3 !== y2) ctx.lineTo(cx, y3);
        if (y4 !== y3) ctx.lineTo(cx, y4);
        k += 4;
        if (inner) { var a = y2 < y3 ? y2 : y3, b = y2 < y3 ? y3 : y2; if (a < ext[0]) ext[0] = a; if (b > ext[1]) ext[1] = b; }
    }
    for (var i = lo; i <= hi; i++) {
        var xx = x0 + (i - lo) * bs, c2 = Math.floor(xx);
        if (c2 !== col) { flush(); col = c2; cx = xx; first = NaN; mn = Infinity; mx = -Infinity; inner = false; }
        var c = v[i];
        if (c !== c) { flush(); first = NaN; mn = Infinity; mx = -Infinity; pen = false; continue; }   // a gap stays a gap
        if (first !== first) { first = c; cx = xx; }
        last = c; if (c < mn) mn = c; if (c > mx) mx = c;
        if (i > lo && i < hi) inner = true;
    }
    flush();
    return k;
}
layers.top.unshift(layers.top.pop());                                  // under the drawings, like the series it replaced
// the lines' price range on candles a..b (logical), for the price axis: the top layer's autoscale
var cmpQ = [0, 0];
function cmpAutoscale(a, b) {
    if (rpActive()) return null;
    var syms = cmpSyms(); if (!syms.length || cmp.i0 < 0) return null;
    var n = candles.length; if (!n) return null;
    var qa = Math.max(0, Math.floor(a)), qb = Math.min(n - 1, Math.ceil(b));
    if (qa > qb) return null;
    var lo = Infinity, hi = -Infinity;
    for (var s = 0; s < syms.length; s++) {
        var d = cmp.data[syms[s]], f = cmpScale(syms[s], d); if (!f) continue;
        cmpSer(d).mm.q(qa, qb, cmpQ);
        if (cmpQ[0] * f < lo) lo = cmpQ[0] * f; if (cmpQ[1] * f > hi) hi = cmpQ[1] * f;
    }
    return lo <= hi ? { priceRange: { minValue: lo, maxValue: hi } } : null;
}
function cmpSync() {
    if (rpActive()) {
        Object.keys(cmp.subs).forEach(function (s) { streams.market.unsub(cmp.subs[s].name, cmp.subs[s].fn); delete cmp.subs[s]; });
        cmpStop();
        return;
    }
    var syms = cmpSyms();
    syms.forEach(function (sym) {
        cmpFill(sym);
        var name = sym.toLowerCase() + '@kline_' + interval;
        if (!cmp.subs[sym] || cmp.subs[sym].name !== name) {
            if (cmp.subs[sym]) streams.market.unsub(cmp.subs[sym].name, cmp.subs[sym].fn);
            var fn = function (m) {
                var k = m && m.k, d = cmp.data[sym]; if (!k || !d || d.iv !== interval) return;
                var t = Math.floor(k.t / 1000), c = +k.c, had = d.map.has(t); d.map.set(t, c);
                if (!d.last || (t > d.last && t <= nextOpen(d.last))) d.last = t;
                else if (d.last && t > nextOpen(d.last)) cmpFill(sym);
                // the last candle's slot is written in place (it is outside the MinMax table); anything else rebuilds
                var sr = d.ser, n0 = candles.length;
                if (sr && had && n0 && sr.n === n0 && t === candles[n0 - 1].time) sr.v[n0 - 1] = c;
                else if (sr && had) d.ser = null;
                // on screen: a repaint (merged with the other feeds, a few a second at most)
                var n = candles.length; if (n && d.f && t >= candles[0].time && cmpLastVisible()) requestDataRedraw();
            };
            cmp.subs[sym] = { name: name, fn: fn }; streams.market.sub(name, fn);
        }
    });
    Object.keys(cmp.subs).forEach(function (s) { if (syms.indexOf(s) < 0) { streams.market.unsub(cmp.subs[s].name, cmp.subs[s].fn); delete cmp.subs[s]; } });
    cmpDraw();
}
function cmpLastVisible() { var r = chart.timeScale().getVisibleLogicalRange(); return !!r && r.to >= candles.length - 1; }
// once per frame at most: a moved base waits for the screen to be still (the lines follow the screen by themselves)
chart.timeScale().subscribeVisibleLogicalRangeChange(function () {
    if (!cmpSyms().length || cmp.raf) return;
    cmp.raf = requestAnimationFrame(function () {
        cmp.raf = 0; if (!candles.length) return;
        if (cmp.i0 < 0 || cmp.i0 >= candles.length) { cmpDraw(); return; }
        if (cmp.glide) { cmpGlideEnd(); redrawLayers(); }                // moved again mid-glide: at the target now
        var w = cmpWin();
        if (w.i0 !== cmp.i0) { clearTimeout(cmp.st); cmp.st = setTimeout(cmpSettle, CMP_SETTLE); }
        else if (cmp.st) { clearTimeout(cmp.st); cmp.st = 0; }
    });
});
function cmpLegend(i) {
    if (rpActive()) return '';
    var syms = cmpSyms(); if (!syms.length || !candles.length) return '';
    var i0 = cmp.i0 >= 0 && cmp.i0 < candles.length ? cmp.i0 : cmpWin().i0, parts = [], c0 = candles[i0], c = candles[i];   // the lines' base
    if (c0 && c) { var pm = (c.close / c0.close - 1) * 100; if (Math.abs(pm) < 0.005) pm = 0; parts.push('<span style="color:' + C.ink + '">' + symbol.replace(/USDT$/, '') + ' ' + (pm >= 0 ? '+' : '') + pm.toFixed(2) + '%</span>'); }
    syms.forEach(function (sym) {
        var d = cmp.data[sym]; if (!d || !d.map.size || d.j == null || !candles[d.j] || !c) return;
        var a = d.map.get(candles[d.j].time), b = d.map.get(c.time); if (a == null || b == null) return;
        var p = (b / a - 1) * 100; if (Math.abs(p) < 0.005) p = 0; parts.push('<span style="color:' + cmpText(sym) + '">' + sym.replace(/USDT$/, '') + ' ' + (p >= 0 ? '+' : '') + p.toFixed(2) + '%</span>');
    });
    return parts.join(' ');
}
function openCompare(back) {
    var rows = [noteRow('다른 코인을 3개까지 겹쳐서 볼 수 있어요.')];
    cmp.list.forEach(function (sym) {
        var r = document.createElement('div'); r.className = 'row-opt';
        r.innerHTML = '<span style="flex:1"><span style="color:' + cmpText(sym) + '">●</span> ' + sym + '</span><button class="tag down" aria-label="빼기">✕</button>';
        r.querySelector('button').onclick = function () { cmpRemove(sym); cmpSync(); openCompare(back); };
        rows.push(r);
    });
    if (cmp.list.length < 3) {
        var add = document.createElement('div'); add.className = 'tplbox';
        add.innerHTML = '<div class="tplmenu"><div class="tplrow"><input type="text" maxlength="20" placeholder="예: ETH, SOL" autocapitalize="characters"><button class="sv">추가</button></div></div><div class="seg acts" style="padding:8px 0 0"></div>';
        var inp = add.querySelector('input'), seg = add.querySelector('.seg');
        inp.onclick = function (e) { e.stopPropagation(); };
        inp.onkeydown = function (e) { if (e.key === 'Enter') addSym(inp.value); };
        function addSym(v) {
            v = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (!v) return;
            if (!/USDT$/.test(v)) v += 'USDT';
            if (v === symbol || cmp.list.indexOf(v) >= 0) { toast('이미 보고 있는 코인이에요'); return; }
            cmpAdd(v); cmpSync(); openCompare(back);
        }
        add.querySelector('.sv').onclick = function () { addSym(inp.value); };
        ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT'].filter(function (s) { return s !== symbol && cmp.list.indexOf(s) < 0; }).forEach(function (s) {
            var b = document.createElement('button'); b.textContent = s.replace(/USDT$/, ''); b.onclick = function () { addSym(s); }; seg.appendChild(b);
        });
        rows.push(add);
    }
    openSheet('코인 비교', rows, null, back);
}


// ---- Bar replay, paper trading & share chart -> moved to chart_replay.js --------------------------------------------
function rpAny() { return !!(CF._rp && CF._rp.any()); }
function rpActive() { return !!(CF._rp && CF._rp.active()); }
function rpPicking() { return !!(CF._rp && CF._rp.picking()); }
function replayEnd(silent, skipReload) { if (CF._rp) CF._rp.end(silent, skipReload); }
// Another coin or interval is about to load: end a replay without first reloading the one we leave (that was a full
// history request whose answer was thrown away), and without keeping the replay's cut-off candles as its cached copy.
function leaveReplay() {
    if (!rpAny()) return;
    var cut = rpActive();
    replayEnd(true, true);
    if (cut) loadedKey = '';
}

// ---- day / week separators and the visible high and low --------------------------------------------------------
function periodKey(t) { var d = tz(t); return curSec() >= 86400 ? Math.floor((Date.UTC(d.Y, d.M, d.D) / 86400000 + 3) / 7) : d.Y * 400 + d.M * 32 + d.D; }
// A candle's period never changes, so its key is worked out once: the paint below reads every candle on screen (up to
// 400 days of them, thousands on 1m-15m) and made a Date for each on every frame, that is on every price tick.
var sepKeys = { c: null, mode: '', k: [] };
function sepKeyAt(i) {
    var mode = curSec() + '|' + S('chart').tz;
    if (sepKeys.c !== candles || sepKeys.mode !== mode) sepKeys = { c: candles, mode: mode, k: [] };
    var v = sepKeys.k[i];
    return v === undefined ? (sepKeys.k[i] = periodKey(candles[i].time)) : v;
}
addLayer('bottom', function (ctx, w, h) {
    if (!S('chart').sep || curSec() >= 604800 || !candles.length) return;
    var ts = chart.timeScale(), r = ts.getVisibleLogicalRange(); if (!r) return;
    var a = Math.max(1, Math.floor(r.from)), z = Math.min(candles.length - 1, Math.ceil(r.to)), bw = barSpacingPx() || 6;
    if ((z - a) * (curSec() >= 86400 ? 1 / 7 : curSec() / 86400) > 400) return;          // too many to read: skip
    ctx.strokeStyle = hexA(C.muted, 0.28); ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
    var prev = sepKeyAt(a - 1);
    ctx.beginPath();
    for (var i = a; i <= z; i++) {
        var cur = sepKeyAt(i);
        if (cur === prev) continue;
        prev = cur;
        var x = ts.logicalToCoordinate(i); if (x == null) continue;
        x = Math.round(x - bw / 2) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, h);
    }
    ctx.stroke();
    ctx.setLineDash([]);
});
addLayer('top', function (ctx, w, h) {
    if (!S('chart').hilo || !candles.length || isValueType()) return;
    var ts = chart.timeScale(), r = ts.getVisibleLogicalRange(); if (!r) return;
    var a = Math.max(0, Math.ceil(r.from)), z = Math.min(candles.length - 1, Math.floor(r.to)); if (z - a < 2) return;
    var hi = a, lo = a, src = chartType === 'ha' && haBars.length ? haBars : candles;
    for (var i = a; i <= z; i++) { if (src[i].high > src[hi].high) hi = i; if (src[i].low < src[lo].low) lo = i; }
    function mark(i, price, above) {
        var x = ts.logicalToCoordinate(i), y = yOf(price); if (x == null || y == null) return;
        var left = x > w * 0.6, txt = fmtPrice(price), tx = left ? x - 22 : x + 22, ty = Math.max(8, Math.min(h - 8, y + (above ? -1 : 1) * 2));
        ctx.font = '600 10.5px -apple-system, Roboto, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = left ? 'right' : 'left';
        var tw = ctx.measureText(txt).width, bx0 = left ? x - tw - 28 : x, bx1 = left ? x : x + tw + 28;
        if (legendHit(bx0, ty - 7, bx1, ty + 7)) { ctx.textAlign = 'start'; return; }
        ctx.strokeStyle = hexA(C.ink, 0.6); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x + (left ? -3 : 3), ty); ctx.lineTo(tx, ty); ctx.stroke();
        claimBox(bx0, ty - 7, bx1, ty + 7, 'hilo', 3);
        ctx.lineWidth = 3; ctx.strokeStyle = C.halo; ctx.strokeText(txt, tx + (left ? -3 : 3), ty);
        ctx.fillStyle = C.ink; ctx.fillText(txt, tx + (left ? -3 : 3), ty); ctx.textAlign = 'start';
    }
    mark(hi, src[hi].high, true); mark(lo, src[lo].low, false);
});
// the baseline chart splits at the middle of what is on screen, like TradingView's 50 % level
var baseLevel = null;
function baselineFit(force) {
    if (chartType !== 'baseline' || !candles.length) return;
    var r = chart.timeScale().getVisibleLogicalRange(); if (!r) return;
    var a = Math.max(0, Math.ceil(r.from)), z = Math.min(candles.length - 1, Math.floor(r.to)), hi = -Infinity, lo = Infinity;
    for (var i = a; i <= z; i++) { hi = Math.max(hi, candles[i].close); lo = Math.min(lo, candles[i].close); }
    if (!isFinite(hi)) return;
    var mid = (hi + lo) / 2;
    if (force || baseLevel == null || Math.abs(mid - baseLevel) > (hi - lo) * 0.02) { baseLevel = mid; baseSeries.applyOptions({ baseValue: { type: 'price', price: mid } }); }
}
chart.timeScale().subscribeVisibleLogicalRangeChange(function () { if (chartType === 'baseline') baselineFit(false); });

// ---- hit testing ----------------------------------------------------------------------------------
function segDist(p, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    var t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
function distTo(d, p) {
    var a = px(d.a), b = d.b ? px(d.b) : null;
    if (!a) return Infinity;
    if (d.type === 'hline') return Math.abs(p.y - a.y);
    if (d.type === 'vline') return Math.abs(p.x - a.x);
    if (d.type === 'hray') return p.x >= a.x - 10 ? Math.abs(p.y - a.y) : Infinity;
    if (d.type === 'avwap') {
        var av = avwapOf(d), li = Math.round(xToLogical(p.x)); if (!av || li < av.i0 || li >= candles.length) return Infinity;
        var vy = yOf(av.vw[li]); return vy == null ? Infinity : Math.abs(vy - p.y);
    }
    if (d.type === 'text') { var bb = textBox(null, d, a); return p.x >= bb.x - 6 && p.x <= bb.x + bb.w + 6 && p.y >= bb.y - 5 && p.y <= bb.y + bb.h + 5 ? AREA_HIT : Infinity; }
    if (!b) return Infinity;
    if (d.type === 'arrow') return segDist(p, a, b);
    if (d.type === 'channel') {
        var pc = chart.paneSize(0), cl = channelLines(d, pc.width, pc.height); if (!cl) return Infinity;
        return Math.min(segDist(p, cl.base[0], cl.base[1]), segDist(p, cl.par[0], cl.par[1]), segDist(p, cl.mid[0], cl.mid[1]));
    }
    if ((d.type === 'long' || d.type === 'short') && d.c) {
        var xe = xOf(d.b.time), yt = yOf(d.b.price), ys = yOf(d.c.price); if (xe == null || yt == null || ys == null) return Infinity;
        var lx = Math.min(a.x, xe), rx = Math.max(a.x, xe), ty = Math.min(yt, ys), by = Math.max(yt, ys);
        return p.x >= lx && p.x <= rx && p.y >= ty && p.y <= by ? AREA_HIT : Infinity;
    }
    if (d.type === 'trend') { var ps1 = chart.paneSize(0), te = trendEnds(d, a, b, ps1.width, ps1.height); return segDist(p, te[0], te[1]); }
    if (d.type === 'ray') { var ps0 = chart.paneSize(0); return segDist(p, a, rayEnd(a, b, ps0.width, ps0.height)); }
    if (d.type === 'rect') {
        var x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
        return Math.min(segDist(p, { x: x1, y: y1 }, { x: x2, y: y1 }), segDist(p, { x: x2, y: y1 }, { x: x2, y: y2 }),
                        segDist(p, { x: x2, y: y2 }, { x: x1, y: y2 }), segDist(p, { x: x1, y: y2 }, { x: x1, y: y1 }));
    }
    if (d.type === 'frvp') { var fx1 = Math.min(a.x, b.x), fx2 = Math.max(a.x, b.x), fv = frvpOf(d); if (!fv) return Infinity;
        var ft = yOf(fv.lo + fv.rows * fv.step), fb = yOf(fv.lo); return p.x >= fx1 && p.x <= fx2 && ft != null && fb != null && p.y >= ft && p.y <= fb ? AREA_HIT : Infinity; }
    if (isFib(d)) {
        var fr = fibRows(d, a, b, chart.paneSize(0).width), best = segDist(p, a, b);
        if (d.type === 'fibext' && d.c) { var cp = px(d.c); if (cp) best = Math.min(best, segDist(p, b, cp)); }
        fr.rows.forEach(function (r) { best = Math.min(best, segDist(p, { x: fr.x1, y: r.y }, { x: fr.x2, y: r.y })); });
        return best;
    }
    return Infinity;
}
function handlesOf(d) {
    var a = px(d.a), b = d.b ? px(d.b) : null, ps = chart.paneSize(0);
    if (d.type === 'hline') return a ? [{ k: 'a', x: Math.min(40, ps.width / 3), y: a.y }] : [];
    if (d.type === 'vline') return a ? [{ k: 'a', x: a.x, y: Math.max(20, ps.height - 40) }] : [];
    if (d.type === 'hray' || d.type === 'text') return a ? [{ k: 'a', x: a.x, y: a.y }] : [];
    if (d.type === 'avwap') { var av = avwapOf(d); if (!av) return []; var hx = chart.timeScale().logicalToCoordinate(av.i0), hy = yOf(av.vw[av.i0]); return hx != null && hy != null ? [{ k: 'a', x: hx, y: hy }] : []; }
    if (d.type === 'fibext' && d.c) { var cpt = px(d.c); return [a && { k: 'a', x: a.x, y: a.y }, b && { k: 'b', x: b.x, y: b.y }, cpt && { k: 'c', x: cpt.x, y: cpt.y }].filter(Boolean); }
    if (d.type === 'channel') { var cl = channelLines(d, ps.width, ps.height); return [a && { k: 'a', x: a.x, y: a.y }, b && { k: 'b', x: b.x, y: b.y }, cl && { k: 'c', x: cl.c.x, y: cl.c.y }].filter(Boolean); }
    if ((d.type === 'long' || d.type === 'short') && d.c && a) {
        var xe = xOf(d.b.time), yt = yOf(d.b.price), ys = yOf(d.c.price);
        return [{ k: 'a', x: a.x, y: a.y }, yt != null && { k: 'tp', x: a.x, y: yt }, ys != null && { k: 'sl', x: a.x, y: ys }, xe != null && { k: 'e', x: xe, y: a.y }].filter(Boolean);
    }
    return [a && { k: 'a', x: a.x, y: a.y }, b && { k: 'b', x: b.x, y: b.y }].filter(Boolean);
}
var HIT_PX = 18;
// a tap inside a text, position box or range profile counts as this far from it, so a line drawn over one is still
// picked where the finger is near the line (an area that read as 0 px away always won, and a line inside a position
// box could not be selected at all); between equals the one drawn last, which is on top, wins
var AREA_HIT = HIT_PX / 2;
function hitHandle(d, p) {
    if (!d) return null;
    var hs = handlesOf(d);
    for (var i = 0; i < hs.length; i++) if (Math.hypot(p.x - hs[i].x, p.y - hs[i].y) <= HIT_PX + 4) return hs[i].k;
    return null;
}
function hitDrawing(p) {
    var best = null, bd = HIT_PX;
    DR.list.forEach(function (d) { if (!drawingVisible(d)) return; var dd = distTo(d, p); if (dd < bd || (best && dd === bd)) { bd = dd; best = d; } });
    return best;
}

// ---- pointer -> anchor (with a light magnet to OHLC) -----------------------------------------------------
function anchorAt(p, snap) {
    var l = xToLogical(p.x), price = mainSeries().coordinateToPrice(p.y);
    if (l == null || price == null) return null;
    var time = timeOfLogical(l), strong = MAGNET === 'strong';
    if (snap && MAGNET !== 'off') {
        var i = Math.round(l);
        if (i >= 0 && i < candles.length) {
            var bx = xOf(candles[i].time);
            if (bx != null && (strong || Math.abs(bx - p.x) < 12)) {
                time = candles[i].time;
                var c = candles[i], bestP = null, bestD = strong ? Infinity : 11;
                [c.open, c.high, c.low, c.close].forEach(function (v) { var vy = yOf(v); if (vy != null && Math.abs(vy - p.y) < bestD) { bestD = Math.abs(vy - p.y); bestP = v; } });
                if (bestP != null) price = bestP;
            }
        }
    }
    return { time: time, price: price };
}

// ---- interaction ---------------------------------------------------------------------------------------------
var wrap = $('chart_wrap'), chartEl = $('chart');
var gesture = null;               // { mode, d, startP, orig, moved, pointerId }
var swallowUntil = 0;
// A locked drawing does not hold the finger: a drag that starts on it pans the chart as if it were not there (it was
// swallowed, so a locked box was a patch of chart that could not be moved). A tap still selects it, once the chart's own
// click has run (that click clears the selection), and a second tap opens its settings.
var lockTap = null, lockTapped = null, lockTapAt = 0;

function local(e) { var r = chartEl.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
function inMain(p) { var ps = chart.paneSize(0); return p.x >= 0 && p.y >= 0 && p.x <= ps.width && p.y <= ps.height; }
function cloneA(a) { return { time: a.time, price: a.price }; }

function setTool(t) {
    if (t && DR.hidden) { DR.hidden = false; LS.set('drHidden', false); }
    DR.tool = t; DR.draft = null;
    document.body.classList.toggle('dr-tool', !!t);
    if (t && activePane) setActivePane(0);
    var hints = { trend: '시작점을 눌러 주세요', ray: '시작점을 눌러 주세요', vline: '시간 위치를 눌러 주세요', hline: '가격 위치를 눌러 주세요', fib: '시작점을 눌러 주세요', rect: '한쪽 모서리를 눌러 주세요', measure: '시작점을 눌러 주세요',
        hray: '가격 위치를 눌러 주세요', arrow: '시작점을 눌러 주세요', channel: '추세선 시작점을 눌러 주세요 · 그린 뒤 가운데 손잡이로 폭을 조절해요', text: '글을 쓸 위치를 눌러 주세요',
        fibext: '추세 시작점을 눌러 주세요 · 되돌림점은 손잡이로 조절해요', avwap: '기준이 될 봉을 눌러 주세요', frvp: '범위 시작 봉을 눌러 주세요',
        long: '진입 가격을 눌러 주세요 · 목표 · 손절은 손잡이로 조절해요', short: '진입 가격을 눌러 주세요 · 목표 · 손절은 손잡이로 조절해요' };
    showHint(t ? hints[t] : '');
    refreshRail(); DR.redraw();
}
function showHint(msg) { var h = $('hint'); if (msg) h.textContent = msg; h.className = msg ? 'show' : ''; }

function onDown(e) {
    lockTap = null;
    if (rpPicking()) return;
    if (e.target.closest && e.target.closest('button, .pane-grip, #ax_grip, #replay_bar, #dr_bar, #legend, #pane_tags, #load_err, #toast')) { swallowUntil = 0; return; }
    if (gesture) { cancelGesture(); return; }                       // second finger: let the chart pinch
    if (!e.isPrimary) return;
    var p = local(e);
    if (!inMain(p) || !candles.length) return;
    if (DR.tool) {
        var a = anchorAt(p, true); if (!a) return;
        if (DR.draft && DR.draft.awaiting) { DR.draft.b = a; DR.draft.awaiting = false; gesture = { mode: 'create', startP: p, moved: true, second: true }; }
        else if (ONE_POINT[DR.tool]) { DR.draft = { id: 0, type: DR.tool, a: a }; gesture = { mode: 'create', startP: p, moved: true }; }
        else { DR.draft = { id: 0, type: DR.tool, a: a, b: cloneA(a) }; gesture = { mode: 'create', startP: p, moved: false }; }
    } else {
        if (DR.hidden) return;
        var sel = DR.list.filter(function (d) { return d.id === DR.sel; })[0];
        var hk = sel && !sel.lock && drawingVisible(sel) ? hitHandle(sel, p) : null;
        if (hk) gesture = { mode: 'handle', d: sel, which: hk, startP: p, moved: false, snap: JSON.stringify(sel) };
        else {
            var d = hitDrawing(p);
            if (!d) { return; }
            if (d.lock) { lockTap = { d: d, startP: p, id: e.pointerId, moved: false }; return; }
            DR.sel = d.id; refreshRail();
            gesture = { mode: 'move', d: d, startP: p, moved: false, snap: JSON.stringify(d), orig: { a: px(d.a), b: d.b ? px(d.b) : null, c: d.c ? px(d.c) : null } };
        }
    }
    gesture.id = e.pointerId;
    try { wrap.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.stopPropagation(); e.preventDefault();
    DR.redraw();
}
function onMove(e) {
    var p = local(e);
    if (!gesture) {
        if (lockTap && e.pointerId === lockTap.id && Math.hypot(p.x - lockTap.startP.x, p.y - lockTap.startP.y) > 8) lockTap.moved = true;
        if (DR.tool && DR.draft && DR.draft.awaiting && inMain(p)) { var h = anchorAt(p, true); if (h) { DR.draft.b = h; DR.redraw(); } }   // mouse hover preview
        return;
    }
    if (e.pointerId !== gesture.id) return;
    e.stopPropagation(); e.preventDefault();
    if (!gesture.moved && Math.hypot(p.x - gesture.startP.x, p.y - gesture.startP.y) > 8) gesture.moved = true;
    if (gesture.mode === 'create') {
        var a = anchorAt(p, true); if (!a) return;
        if (ONE_POINT[DR.draft.type]) DR.draft.a = a; else if (gesture.moved) DR.draft.b = a;
    } else if (gesture.mode === 'handle' && gesture.moved) {
        var ah = anchorAt(p, true); if (!ah) return;
        var gd = gesture.d, wk = gesture.which;
        if (gd.type === 'hline') gd.a.price = ah.price;
        else if (gd.type === 'vline') gd.a.time = ah.time;
        else if (gd.type === 'channel' && wk === 'c') {                     // the width: price under the finger minus the base line at ah.time
            var la = logicalOfTime(gd.a.time), lb = logicalOfTime(gd.b.time), lh = logicalOfTime(ah.time);
            var u = (la != null && lb != null && lh != null && lb !== la) ? (lh - la) / (lb - la) : 0.5;
            if (S('chart').scale === 'log' && gd.a.price > 0 && gd.b.price > 0 && ah.price > 0) {
                var gBase = gd.a.price * Math.pow(gd.b.price / gd.a.price, u);
                gd.offR = ah.price / gBase;
                gd.off = ah.price - gBase;
            } else {
                var base = gd.a.price + (gd.b.price - gd.a.price) * u;
                gd.off = ah.price - base;
                if (base > 0 && ah.price > 0) gd.offR = ah.price / base;
            }
        } else if ((gd.type === 'long' || gd.type === 'short') && gd.c) {
            var isLong = gd.type === 'long';
            if (wk === 'a') {
                var dl = (logicalOfTime(ah.time) || 0) - (logicalOfTime(gd.a.time) || 0);
                var bp, cp;
                if (S('chart').scale === 'log' && gd.a.price > 0 && ah.price > 0) {
                    var ratio = ah.price / gd.a.price;
                    bp = gd.b.price * ratio; cp = gd.c.price * ratio;
                } else {
                    var dp = ah.price - gd.a.price;
                    bp = gd.b.price + dp; cp = gd.c.price + dp;
                }
                if (ah.price > 0 && bp > 0 && cp > 0) {
                    gd.b = { time: timeOfLogical((logicalOfTime(gd.b.time) || 0) + dl), price: bp };
                    gd.c = { time: ah.time, price: cp };
                    gd.a = ah;
                }
            }
            else if (wk === 'tp' && ah.price > 0 && (isLong ? ah.price > gd.a.price : ah.price < gd.a.price)) gd.b = { time: gd.b.time, price: ah.price };
            else if (wk === 'sl' && ah.price > 0 && (isLong ? ah.price < gd.a.price : ah.price > gd.a.price)) gd.c = { time: gd.c.time, price: ah.price };
            else if (wk === 'e' && ah.time > gd.a.time) gd.b = { time: ah.time, price: gd.b.price };
        } else gd[wk] = ah;
    } else if (gesture.mode === 'move' && gesture.moved) {
        var dx = p.x - gesture.startP.x, dy = p.y - gesture.startP.y, d = gesture.d;
        var na = anchorAt({ x: gesture.orig.a.x + dx, y: gesture.orig.a.y + dy }, false);
        if (d.type === 'hline') { if (na) d.a.price = na.price; }
        else if (d.type === 'vline') { if (na) d.a.time = na.time; }
        else if (!d.b) { if (na) d.a = na; }                                 // one-point tools (horizontal ray, text)
        else if (na && gesture.orig.b) {
            var nb = anchorAt({ x: gesture.orig.b.x + dx, y: gesture.orig.b.y + dy }, false);
            var nc = gesture.orig.c ? anchorAt({ x: gesture.orig.c.x + dx, y: gesture.orig.c.y + dy }, false) : null;
            if (nb && (!gesture.orig.c || nc) && ((d.type !== 'long' && d.type !== 'short') || (na.price > 0 && nb.price > 0 && (!nc || nc.price > 0)))) {
                d.a = na; d.b = nb; if (nc) d.c = nc;
                if (d.type === 'channel' && na.price > 0 && nb.price > 0) {
                    var midP = Math.sqrt(na.price * nb.price);
                    if (S('chart').scale === 'log' && d.offR > 0) d.off = midP * (d.offR - 1);
                    else if (d.off != null && midP + d.off > 0) d.offR = (midP + d.off) / midP;
                }
            }
        }
    }
    if (gesture.d && gesture.d.type === 'avwap' && gesture.moved) avwapAnchor(gesture.d.a);
    DR.redraw();
}
var lastTap = { id: null, t: 0 };
function onUp(e) {
    if (lockTap && e.pointerId === lockTap.id) { if (!lockTap.moved) lockTapped = { d: lockTap.d, t: Date.now() }; lockTap = null; }
    if (!gesture || e.pointerId !== gesture.id) return;
    e.stopPropagation(); e.preventDefault();
    var g = gesture; gesture = null; swallowUntil = Date.now() + 350;
    if (g.mode === 'create') {
        var dr = DR.draft;
        if (!ONE_POINT[dr.type] && !g.moved) { dr.awaiting = true; showHint('끝점을 눌러 주세요'); DR.redraw(); return; }       // tap-tap flow
        DR.draft = null;
        if (dr.type === 'measure') { DR.measure = dr; setTool(null); moveRead(dr); return; }
        dr.id = DR.nextId++; delete dr.awaiting; applyTemplate(dr); initDrawing(dr);
        if (dr.type === 'text') { setTool(null); openTextSheet(dr, true); return; }
        DR.list.push(dr); DR.sel = dr.id; DR.save(); setTool(null);
    } else if (g.moved) { DR.save(); }
    else if (g.d) {                                                   // double tap on a drawing opens its settings, like TradingView
        var now = Date.now();
        if (lastTap.id === g.d.id && now - lastTap.t < 420) { lastTap.id = null; DR.redraw(); if (g.d.type === 'text') openTextSheet(g.d, false); else openDrawingSettings(g.d); return; }
        lastTap.id = g.d.id; lastTap.t = now;
    }
    DR.redraw();
}
// A drag that does not finish (a second finger for a pinch, the system taking the touch) puts the drawing back where
// it was: it was moved on screen only, never saved, so it jumped back on the next start and its line alert stayed behind.
// A second finger while the end point of a tap-tap drawing goes down (to zoom before placing it) keeps the first point
// and its hint; any other drawing being made starts again from its first point, with that hint.
function cancelGesture() {
    var g = gesture; gesture = null;
    if (g && g.d && g.moved && g.snap) {
        var d = g.d, o = JSON.parse(g.snap);
        Object.keys(d).forEach(function (k) { if (!(k in o)) delete d[k]; });
        Object.keys(o).forEach(function (k) { d[k] = o[k]; });
    }
    if (g && g.mode === 'create' && g.second && DR.draft && DR.tool) { DR.draft.awaiting = true; showHint('끝점을 눌러 주세요'); DR.redraw(); return; }
    DR.draft = null;
    if (g && g.mode === 'create' && DR.tool) { setTool(DR.tool); return; }
    showHint(''); DR.redraw();
}
function swallow(e) {
    if (gesture || Date.now() < swallowUntil) { e.stopPropagation(); if (e.cancelable) e.preventDefault(); }
}
// A finger on the price axis always scales it (vertical drag); on the chart body vertical drags move the price only when
// the "drag chart up/down" option is on. The engine reads the option while the gesture runs, so it is set on touch start.
wrap.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse') return;
    var want = local(e).x > chart.paneSize(0).width || S('chart').vdrag;
    if (chart.options().handleScroll.vertTouchDrag !== want) chart.applyOptions({ handleScroll: { vertTouchDrag: want } });
}, true);
var interactT = 0;
['pointerup', 'pointercancel', 'wheel', 'dblclick'].forEach(function (t) {
    wrap.addEventListener(t, function () {
        if (!interactT) interactT = setTimeout(function () { interactT = 0; syncScaleBtns(); syncPaneScales(); scheduleTags(); }, 60);
        if (!paneResize && Date.now() - paneResizeEndT > 500) paneHeightsSoon();
    }, { capture: true, passive: true });
});
wrap.addEventListener('pointerdown', function () { snapAuto(); snapPaneScales(); }, true);
wrap.addEventListener('pointerdown', onDown, true);
wrap.addEventListener('pointermove', onMove, true);
wrap.addEventListener('pointerup', onUp, true);
wrap.addEventListener('pointercancel', function () { undoStretch(); lockTap = null; if (gesture) cancelGesture(); }, true);
['touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'contextmenu'].forEach(function (t) {
    wrap.addEventListener(t, swallow, { capture: true, passive: false });
});

// Pinch zoom. The engine changes the candle width by only half of the change in finger distance per event (pinching
// the fingers to half their distance zooms out ~22%), so going from days to months took a dozen pinches. Here, as in
// TradingView, the candle width follows the fingers exactly (half the distance = twice as many candles) and the candle
// under the fingers stays under them, so two fingers also pan. The empty space right of the newest candle never grows
// past what it was (zooming out around the middle would otherwise push the newest candle to the middle of the screen
// and leave the right half empty), so at the live edge the zoom keeps the newest candle in place. These listeners run after the engine's own on the same
// event (it is a descendant of #chart and never stops propagation), so its result is simply replaced.
var pinch = null;
function touchMidX(t) { return (t[0].clientX + t[1].clientX) / 2 - chartEl.getBoundingClientRect().left; }
function touchDist(t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); }
chartEl.addEventListener('touchstart', function (e) {
    pinch = null;
    if (e.touches.length !== 2 || !candles.length || paneResize || paneDrag || axDragging || !chartEl.contains(e.touches[0].target) || !chartEl.contains(e.touches[1].target)) return;
    var ts = chart.timeScale(), r = ts.getVisibleLogicalRange(), w = ts.width(), x = touchMidX(e.touches), d = touchDist(e.touches);
    if (!r || !w || r.to <= r.from || d < 20 || x > w) return;          // fingers on the price axis: the engine scales the price
    var bs = w / (r.to - r.from);
    // the anchor is kept as a distance from the candle that was newest at the start: older history arriving (or the
    // series being trimmed) mid-gesture shifts every index, a candle opening after it shifts none
    pinch = { d: d, bs: bs, fromEnd: candles.length - (r.from + x / bs), last: candles[candles.length - 1].time,
        blank: Math.max(0, (r.to - (candles.length - 1)) * bs) };      // px of empty space right of the newest candle
}, { passive: true });
chartEl.addEventListener('touchmove', function (e) {
    if (!pinch || e.touches.length !== 2) return;
    var ts = chart.timeScale(), w = ts.width(), x = touchMidX(e.touches);
    var bs = clampN(pinch.bs * touchDist(e.touches) / pinch.d, MIN_BAR_SPACING, MAX_BAR_SPACING);
    var end = candles.length; while (end > 1 && candles[end - 1].time > pinch.last) end--;
    var from = end - pinch.fromEnd - x / bs, to = from + w / bs;
    var over = to - (candles.length - 1 + pinch.blank / bs);
    if (over > 0) { from -= over; to -= over; }
    ts.setVisibleLogicalRange({ from: from, to: to });
}, { passive: true });
chartEl.addEventListener('touchend', function (e) { if (e.touches.length !== 2) pinch = null; }, { passive: true });
chartEl.addEventListener('touchcancel', function () { pinch = null; }, { passive: true });
// the chart's click after a tap on a locked drawing (see lockTap): select it, or open its settings on the second tap
function takeLockedTap() {
    var lt = lockTapped; lockTapped = null;
    if (!lt || Date.now() - lt.t > 600 || DR.list.indexOf(lt.d) < 0) return false;
    var now = Date.now(); lockTapAt = now;
    if (lastTap.id === lt.d.id && now - lastTap.t < 420) { lastTap.id = null; openDrawingSettings(lt.d); }
    else { lastTap.id = lt.d.id; lastTap.t = now; }
    DR.sel = lt.d.id; refreshRail(); DR.redraw();
    return true;
}
chart.subscribeClick(function (param) {                            // tap on empty chart: clear selection / measurement
    if (takeLockedTap()) return;
    var changed = false;
    if (DR.sel != null) { DR.sel = null; changed = true; }
    if (DR.measure) { DR.measure = null; changed = true; }
    var hit = !changed && !DR.tool && !rpPicking() ? lineAt(param) : null;
    if (param && param.paneIndex) {                                  // a lower pane: tap selects pane (enlarged resize handles) or indicator line
        var pi = param.paneIndex, canSel = !DR.tool && !rpPicking();
        if (hit && hit === openTag) { setOpenTag(null); setActivePane(0); var pm = memberOf(hit); if (pm) pm.settings(); }
        else if (hit) { setOpenTag(hit); if (canSel) setActivePane(pi); }
        else if (openTag) { setOpenTag(null); if (canSel) setActivePane(activePane === pi ? 0 : pi); }
        else if (canSel) { setActivePane(activePane === pi ? 0 : pi); }
        if (legendSel) setLegendSel(null);
        if (changed) { refreshRail(); DR.redraw(); }
        return;
    }
    if (openTag) setOpenTag(null);
    if (activePane) setActivePane(0);
    if (hit && hit === legendSel) {                                  // the second tap on a selected line: its settings
        var it = legendItems(candles.length - 1).filter(function (x) { return x.k === hit; })[0];
        setLegendSel(null);
        if (it && it.settings) it.settings();
    } else if (hit || legendSel) setLegendSel(hit);
    if (changed) { refreshRail(); DR.redraw(); }
});
chart.subscribeDblClick(function (param) {                         // a double tap on a line: its settings, like TradingView
    if (DR.tool || rpPicking() || Date.now() - lockTapAt < 500) return;   // a double tap on a locked drawing opened its own
    var hit = lineAt(param); if (!hit) return;
    if (param.paneIndex) return;                                    // lower panes: the second tap already opened it
    var it = legendItems(candles.length - 1).filter(function (x) { return x.k === hit; })[0];
    setLegendSel(null);
    if (it && it.settings) it.settings();
});

// =====================================================================================================
// Rail (drawing tools) & toolbar
// =====================================================================================================
var ICON = {
    cursor: '<svg viewBox="0 0 24 24"><path d="M5 3l14 8-6 2 4 7-3 1-4-7-5 4z"/></svg>',
    trend: '<svg viewBox="0 0 24 24"><path d="M5 19L19 5"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/></svg>',
    hline: '<svg viewBox="0 0 24 24"><path d="M3 12h18"/><circle cx="7" cy="12" r="2"/></svg>',
    ray: '<svg viewBox="0 0 24 24"><path d="M5 19L21 3" stroke-dasharray="0"/><circle cx="5" cy="19" r="2"/><circle cx="12" cy="12" r="2"/></svg>',
    vline: '<svg viewBox="0 0 24 24"><path d="M12 3v18"/><circle cx="12" cy="8" r="2"/></svg>',
    fib: '<svg viewBox="0 0 24 24"><path d="M4 5h16M4 10h16M4 14h16M4 19h16"/></svg>',
    rect: '<svg viewBox="0 0 24 24"><rect x="5" y="7" width="14" height="10" rx="1"/></svg>',
    measure: '<svg viewBox="0 0 24 24"><path d="M4 16l12-12 4 4L8 20z"/><path d="M8 12l2 2M11 9l2 2M14 6l2 2"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6"/></svg>',
    eye: '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    candle: '<svg viewBox="0 0 24 24"><path d="M7 4v3M7 17v3M17 7v3M17 20v-3"/><rect x="5" y="7" width="4" height="10" rx=".5"/><rect x="15" y="10" width="4" height="7" rx=".5"/></svg>',
    ha: '<svg viewBox="0 0 24 24"><path d="M7 3v3M7 18v3M17 6v3M17 21v-3"/><rect x="5" y="6" width="4" height="12" rx=".5"/><rect x="15" y="9" width="4" height="9" rx=".5"/></svg>',
    line: '<svg viewBox="0 0 24 24"><path d="M3 17l5-6 4 4 8-10"/></svg>',
    area: '<svg viewBox="0 0 24 24"><path d="M3 17l5-6 4 4 8-10v12H3z"/></svg>',
    bar: '<svg viewBox="0 0 24 24"><path d="M7 4v14M4 8h3M7 15h3M17 7v14M14 18h3M17 10h3"/></svg>',
    baseline: '<svg viewBox="0 0 24 24"><path d="M3 12h18" stroke-dasharray="2 2"/><path d="M3 15l4-6 4 3 4-7 6 9"/></svg>',
    hray: '<svg viewBox="0 0 24 24"><path d="M7 12h14"/><circle cx="7" cy="12" r="2"/></svg>',
    arrow: '<svg viewBox="0 0 24 24"><path d="M5 19L18 6"/><path d="M11 6h7v7"/></svg>',
    channel: '<svg viewBox="0 0 24 24"><path d="M3 15L15 5M9 19L21 9"/><path d="M6 17L18 7" stroke-dasharray="2 2"/></svg>',
    text: '<svg viewBox="0 0 24 24"><path d="M5 6V4h14v2M12 4v16M9 20h6"/></svg>',
    long: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="8" rx="1"/><rect x="4" y="12" width="16" height="6" rx="1" stroke-dasharray="2 2"/><path d="M4 12h16"/></svg>',
    short: '<svg viewBox="0 0 24 24"><rect x="4" y="6" width="16" height="6" rx="1" stroke-dasharray="2 2"/><rect x="4" y="12" width="16" height="8" rx="1"/><path d="M4 12h16"/></svg>',
    fibext: '<svg viewBox="0 0 24 24"><path d="M3 19l6-10 4 5"/><path d="M13 4h8M13 8h8M13 12h8" stroke-dasharray="2 2"/></svg>',
    avwap: '<svg viewBox="0 0 24 24"><path d="M5 18c4-1 5-6 9-8s5-3 6-5"/><path d="M5 22v-8"/><circle cx="5" cy="18" r="2"/></svg>',
    frvp: '<svg viewBox="0 0 24 24"><path d="M4 4v16M20 4v16"/><path d="M4 7h7M4 10h12M4 13h9M4 16h5"/></svg>',
    undo: '<svg viewBox="0 0 24 24"><path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 0 12h-3" transform="translate(0 -6)"/></svg>',
    redo: '<svg viewBox="0 0 24 24"><path d="M15 7l5 5-5 5"/><path d="M20 12H10a6 6 0 0 0 0 12h3" transform="translate(0 -6)"/></svg>',
    magnet: '<svg viewBox="0 0 24 24"><path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z"/></svg>',
    list: '<svg viewBox="0 0 24 24"><path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>'
};
var TOOLS = [['cursor', '선택'], ['trend', '추세선'], ['ray', '연장선'], ['hray', '수평 레이'], ['hline', '수평선'], ['vline', '수직선'], ['arrow', '화살표'], ['channel', '평행 채널'],
    ['fib', '피보나치 되돌림'], ['fibext', '피보나치 확장'], ['rect', '사각형'], ['avwap', '앵커드 VWAP'], ['frvp', '고정 범위 매물대'], ['text', '텍스트'], ['long', '롱 포지션'], ['short', '숏 포지션'], ['measure', '측정']];
var TOOL_NAME = {}; TOOLS.forEach(function (t) { TOOL_NAME[t[0]] = t[1]; });
var RAIL_NAME = { long: '롱', short: '숏', hray: '수평레이', channel: '채널', fib: '피보나치', fibext: '피보확장', avwap: 'AVWAP', frvp: '매물대' };   // what fits the narrow rail
var TOOL_GROUPS = [
    { id: 'cursor', tools: ['cursor'] },
    { id: 'lines', tools: ['trend', 'ray', 'hray', 'hline', 'vline', 'arrow', 'channel'] },
    { id: 'fibs', tools: ['fib', 'fibext'] },
    { id: 'shapes', tools: ['rect', 'text'] },
    { id: 'pos', tools: ['long', 'short', 'measure'] },
    { id: 'vol', tools: ['avwap', 'frvp'] }
];
var railCur = LS.get('railCur', {}) || {};
function groupTool(g) { var t = railCur[g.id]; return g.tools.indexOf(t) >= 0 ? t : g.tools[0]; }
function closeFly() { var f = $('rail_fly'); if (f) { f.remove(); backState(); } }
function openFly(g, btn) {
    closeFly();
    var f = document.createElement('div'); f.id = 'rail_fly'; f.setAttribute('data-group', g.id);
    g.tools.forEach(function (t) {
        var b = document.createElement('button'); b.className = 'fly-item' + (DR.tool === t ? ' on' : '');
        b.innerHTML = ICON[t] + '<span>' + TOOL_NAME[t] + '</span>';
        b.onclick = function (e) { e.stopPropagation(); railCur[g.id] = t; LS.set('railCur', railCur); closeFly(); setTool(t); };
        f.appendChild(b);
    });
    $('main').appendChild(f);
    var r = btn.getBoundingClientRect(), m = $('main').getBoundingClientRect();
    f.style.top = Math.max(4, Math.min(m.height - f.offsetHeight - 4, r.top - m.top)) + 'px';
    backState();
}
document.addEventListener('pointerdown', function (e) { var f = $('rail_fly'); if (f && !f.contains(e.target) && !(e.target.closest && e.target.closest('#rail'))) closeFly(); }, true);
var trashArmed = null;

function buildRail() {
    var r = $('rail'); r.innerHTML = '';
    TOOL_GROUPS.forEach(function (g) {
        var b = document.createElement('button'); b.className = 'tool'; b.setAttribute('data-group', g.id);
        b.onclick = function () {
            if (g.id === 'cursor') { closeFly(); setTool(null); return; }
            if (g.tools.indexOf(DR.tool) >= 0) { closeFly(); setTool(null); return; }      // the group's tool is on: off again
            if (g.tools.length === 1) { closeFly(); setTool(g.tools[0]); return; }
            var fly = $('rail_fly');
            if (fly && fly.getAttribute('data-group') === g.id) { closeFly(); return; }
            openFly(g, b);
        };
        r.appendChild(b);
    });
    var sep = document.createElement('div'); sep.className = 'rail-sep'; r.appendChild(sep);
    function railBtn(id, icon, text, fn) { var b = document.createElement('button'); b.className = 'tool'; b.id = id; b.innerHTML = ICON[icon] + '<span>' + text + '</span>'; b.onclick = function () { closeFly(); fn(); }; r.appendChild(b); return b; }
    railBtn('undo', 'undo', '되돌리기', function () { undoDrawing(false); });
    railBtn('redo', 'redo', '다시', function () { undoDrawing(true); });
    railBtn('magnet', 'magnet', '자석', function () {
        MAGNET = MAGNET === 'weak' ? 'strong' : MAGNET === 'strong' ? 'off' : 'weak'; LS.set('magnet', MAGNET); refreshRail();
        toast({ weak: '자석 약하게: 봉 가까이에서만 시가·고가·저가·종가에 붙어요', strong: '자석 강하게: 항상 가장 가까운 시가·고가·저가·종가에 붙어요', off: '자석 꺼짐: 누른 곳 그대로 그려요' }[MAGNET]);
    });
    railBtn('drlist', 'list', '목록', openDrawingList);
    var sep2 = document.createElement('div'); sep2.className = 'rail-sep'; r.appendChild(sep2);
    var ey = document.createElement('button'); ey.className = 'tool'; ey.id = 'eye'; ey.innerHTML = ICON.eye + '<span>숨기기</span>';
    ey.onclick = function () { closeFly(); setDrawingsHidden(!DR.hidden); };
    r.appendChild(ey);
    var tr = document.createElement('button'); tr.className = 'tool danger'; tr.id = 'trash'; tr.innerHTML = ICON.trash + '<span>삭제</span>';
    tr.onclick = function () { closeFly(); onTrash(); }; r.appendChild(tr);
    refreshRail();
}
function refreshRail() {
    var btns = document.querySelectorAll('#rail .tool[data-group]');
    for (var i = 0; i < btns.length; i++) {
        var g = TOOL_GROUPS.filter(function (x) { return x.id === btns[i].getAttribute('data-group'); })[0];
        var on = g.id === 'cursor' ? !DR.tool : g.tools.indexOf(DR.tool) >= 0, t = on && g.id !== 'cursor' ? DR.tool : groupTool(g);
        btns[i].className = 'tool' + (on ? ' active' : '') + (g.tools.length > 1 ? ' grp' : '');
        var html = ICON[t] + '<span>' + (RAIL_NAME[t] || TOOL_NAME[t]) + '</span>';
        if (btns[i].innerHTML !== html) btns[i].innerHTML = html;
    }
    var mg = $('magnet'); if (mg) { mg.className = 'tool' + (MAGNET === 'off' ? ' dim' : MAGNET === 'strong' ? ' active' : ''); mg.querySelector('span').textContent = MAGNET === 'strong' ? '자석 강' : MAGNET === 'off' ? '자석 끔' : '자석 약'; }
    refreshUndo();
    var ey = $('eye'); if (ey) { ey.className = 'tool' + (DR.hidden ? ' active' : ''); ey.querySelector('span').textContent = DR.hidden ? '보이기' : '숨기기'; }
    var tr = $('trash'); if (tr) { tr.className = 'tool danger' + (trashArmed ? ' armed' : ''); tr.querySelector('span').textContent = trashArmed ? '전체삭제?' : (DR.sel != null ? '선택삭제' : '삭제'); }
    refreshDrBar();
    backState();
}
// Android's Back button first closes whatever is open inside the page; the app is told whether there is something to close.
var lastBack = false;
function backState() {
    var v = $('sheet_bg').classList.contains('show') || !!$('rail_fly') || !!DR.tool || DR.sel != null || rpAny();
    if (v !== lastBack) { lastBack = v; bridge('backState', v ? '1' : '0'); }
}
window.cfBack = function () {
    var ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && typeof ae.blur === 'function') ae.blur();
    if ($('sheet_bg').classList.contains('show')) {
        var bk = $('sheet').querySelector(':scope > h3 .back');
        if (bk) bk.click(); else closeSheet();
    }
    else if ($('rail_fly')) closeFly();
    else if (DR.tool) setTool(null);
    else if (DR.sel != null) { DR.sel = null; refreshRail(); DR.redraw(); }
    else if (rpAny()) replayEnd(false);
    backState();
    return true;
};
// Desktop keyboard shortcuts: Escape closes active sheet/tool/selection; '/' opens symbol search;
// Delete/Backspace removes the selected drawing (same undo toast as the trash button)
document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var el = document.activeElement, tag = el && el.tagName;
    if (e.key === 'Escape') {
        if ($('sheet_bg').classList.contains('show') || $('rail_fly') || DR.tool || DR.sel != null || rpAny()) {
            window.cfBack();
            e.preventDefault();
        }
        return;
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el && el.isContentEditable)) return;
    if (e.key === '/' && !$('sheet_bg').classList.contains('show') && window.AndroidBridge && typeof window.AndroidBridge.openSymbolSearch === 'function') {
        bridge('openSymbolSearch');
        e.preventDefault();
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && DR.sel != null && !$('sheet_bg').classList.contains('show')) {
        onTrash();
        e.preventDefault();
    }
});
// floating style bar for the selected drawing: color, thickness, dash, delete
var DR_COLORS = ['#2962FF', '#F0B90B', '#F6465D', '#0ECB81', '#FFFFFF', '#B388FF'];
function refreshDrBar() {
    var bar = $('dr_bar'), d = DR.list.filter(function (x) { return x.id === DR.sel; })[0];
    if (!d || DR.tool) { bar.className = ''; return; }
    var cur = String(d.col || (d.type === 'hline' || d.type === 'hray' ? C.gold : d.type === 'avwap' ? '#E040FB' : C.accent)).toLowerCase(), html = '';
    var plain = !isFib(d) && d.type !== 'long' && d.type !== 'short' && d.type !== 'frvp';     // positions and fibs have their own colors
    if (plain) {
        // the swatch shows the colour the line is drawn in: white is the theme's ink (dark on a light theme)
        DR_COLORS.forEach(function (c) { html += '<button class="sw' + (cur === c.toLowerCase() ? ' on' : '') + '" data-c="' + c + '" style="background:' + ink(c) + '"></button>'; });
        html += '<span class="vsep"></span>';
    }
    if (plain && d.type !== 'text') html += '<button class="tag" data-a="w">' + Math.round(d.w || 1.6) + 'px</button>' +
        '<button class="tag" data-a="s">' + (d.ds === 1 ? '- - -' : d.ds === 2 ? '· · ·' : '───') + '</button><span class="vsep"></span>';
    if (drAlertHook && (d.type === 'hline' || d.type === 'hray' || d.type === 'trend' || d.type === 'ray')) html += '<button class="tag" data-a="alert" aria-label="알람">🔔 알람</button><span class="vsep"></span>';
    html += '<button class="tag" data-a="lock" aria-label="잠금">' + (d.lock ? '🔒' : '🔓') + '</button><button class="tag" data-a="dup" aria-label="복제">복제</button><span class="vsep"></span>';
    html += '<button class="tag" data-a="cfg" aria-label="설정">⚙ 설정</button>' +
        '<span class="vsep"></span><button class="tag down" data-a="x">삭제</button>';
    bar.innerHTML = html; bar.className = 'show';
}
$('dr_bar').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var d = DR.list.filter(function (x) { return x.id === DR.sel; })[0]; if (!d) return;
    if (b.getAttribute('data-c')) d.col = b.getAttribute('data-c');
    else if (b.getAttribute('data-a') === 'w') d.w = Math.round(d.w || 1.6) >= 3 ? 1 : Math.round(d.w || 1.6) + 1;
    else if (b.getAttribute('data-a') === 's') d.ds = ((d.ds || 0) + 1) % 3;
    else if (b.getAttribute('data-a') === 'x') { onTrash(); return; }
    else if (b.getAttribute('data-a') === 'cfg') { openDrawingSettings(d); return; }
    else if (b.getAttribute('data-a') === 'alert') { if (drAlertHook) drAlertHook(d); return; }
    else if (b.getAttribute('data-a') === 'lock') { d.lock = !d.lock || undefined; toast(d.lock ? '잠갔어요 · 움직이지 않아요' : '잠금을 풀었어요'); }
    else if (b.getAttribute('data-a') === 'dup') {                    // a copy a few candles to the right, selected
        var cp = JSON.parse(JSON.stringify(d)), sh = 5 * curSec(); cp.id = DR.nextId++; delete cp.lock;
        ['a', 'b', 'c'].forEach(function (k) { if (cp[k]) cp[k].time += sh; });
        if (cp.type === 'avwap' && cp.a && candles.length) {
            if (cp.a.time >= nextOpen(candles[candles.length - 1].time)) cp.a.time = Math.max(candles[0].time, d.a.time - sh);
            avwapAnchor(cp.a);
        }
        if (cp.type === 'frvp' && cp.a && cp.b && candles.length && Math.min(cp.a.time, cp.b.time) >= candles[candles.length - 1].time) {
            cp.a.time = Math.max(candles[0].time, d.a.time - sh);
            cp.b.time = Math.max(candles[0].time, d.b.time - sh);
        }
        DR.list.push(cp); DR.sel = cp.id;
    }
    DR.save(); DR.redraw(); refreshDrBar();
});

// ---- drawing settings sheet -> moved to chart_drsheet.js ------------------------------------------------------------
function openDrawingSettings(d, tab) { if (CF._drsheet) CF._drsheet.open(d, tab); }
function setDrawingsHidden(on) {
    DR.hidden = !!on; LS.set('drHidden', DR.hidden);
    if (DR.hidden) { DR.sel = null; if (DR.tool) setTool(null); }
    refreshRail(); DR.redraw();
    toast(DR.hidden ? '그린 선을 숨겼어요' : '그린 선을 다시 표시했어요');
}
// The undo on a delete toast puts the drawings back on the coin they were deleted from. The toast stays 8 s, long
// enough to switch coins: putting them into DR.list then gave them to the coin on screen (and "undo delete all"
// replaced that coin's drawings, and so its line alerts, with the old coin's).
function undoDelete(sym, gone, select) {
    var cur = sym === symbol, list = cur ? DR.list : LS.list('dr.' + sym), ids = {}, top = 0;
    if (!gone.length) return;
    list.forEach(function (d) { ids[d.id] = 1; top = Math.max(top, d.id || 0); });
    if (cur) top = Math.max(top, DR.nextId - 1);
    // a drawing made since (after a switch away and back) may have taken a deleted one's number
    var back = gone.map(function (d) { if (ids[d.id]) d.id = ++top; ids[d.id] = 1; return d; });
    if (cur) DR.nextId = Math.max(DR.nextId, top + 1);
    if (!cur) {
        list = list.concat(back); LS.set('dr.' + sym, list.slice(-100));
        drSaveHooks.forEach(function (fn) { try { fn(sym, list); } catch (e) { console.error(e); } });
        toast(symLabel(sym) + ' 그림을 되돌렸어요');
        return;
    }
    DR.list = list.concat(back); if (select) DR.sel = back[0].id;
    DR.save(); DR.redraw(); refreshRail();
}
function onTrash() {
    var sym = symbol;
    if (DR.sel != null) {
        var gone = DR.list.filter(function (d) { return d.id === DR.sel; });
        DR.list = DR.list.filter(function (d) { return d.id !== DR.sel; }); DR.sel = null; DR.save(); DR.redraw(); refreshRail();
        if (gone.length) toast('그림을 지웠어요', '되돌리기', function () { undoDelete(sym, gone, true); });
        return;
    }
    if (!DR.list.length && !DR.measure) { toast('지울 그림이 없어요'); return; }
    if (trashArmed) {
        clearTimeout(trashArmed); trashArmed = null;
        var all = DR.list.slice(); DR.list = []; DR.measure = null; DR.save(); DR.redraw(); refreshRail();
        if (all.length) toast('그림 ' + all.length + '개를 지웠어요', '되돌리기', function () { undoDelete(sym, all, false); });
        return;
    }
    trashArmed = setTimeout(function () { trashArmed = null; refreshRail(); }, 2500);
    refreshRail();
}
function setRail(open) {
    railOpen = open; LS.set('rail', open);
    $('app').classList.toggle('rail-closed', !open);
    if (!open && DR.tool) setTool(null);
}
$('rail_toggle').onclick = function () { setRail(!railOpen); };

function buildIntervals() {
    var box = $('intervals'), ivFav = CF._sheets ? CF._sheets.ivFav() : null;
    box.innerHTML = '';
    INTERVALS.filter(function (it) { return !ivFav || ivFav.indexOf(it[0]) >= 0 || it[0] === interval; }).forEach(function (it) {
        var b = document.createElement('button'); b.className = 'chip'; b.setAttribute('data-i', it[0]); b.textContent = it[1];
        b.onclick = function () { changeInterval(it[0]); };
        box.appendChild(b);
    });
    var more = document.createElement('button'); more.className = 'chip more'; more.textContent = '▾'; more.setAttribute('aria-label', '봉 주기 모두 보기');
    more.onclick = function () { if (CF._sheets) CF._sheets.openIntervalPicker(); }; box.appendChild(more);
    markInterval(true);
}
function markInterval(fromBuild) {
    if (!fromBuild && CF._sheets && CF._sheets.ivFav && CF._sheets.ivFav()) { buildIntervals(); return; }
    var chips = document.querySelectorAll('#intervals .chip');
    for (var i = 0; i < chips.length; i++) {
        var on = chips[i].getAttribute('data-i') === interval;
        chips[i].className = 'chip' + (on ? ' active' : '') + (chips[i].classList.contains('more') ? ' more' : '');
        if (on && chips[i].scrollIntoView) chips[i].scrollIntoView({ inline: 'center', block: 'nearest' });
    }
}
function changeInterval(i) {
    if (i === interval) return;
    leaveReplay();
    interval = i; LS.set('interval', i); markInterval(); dropHiddenSel(); reload(false); settingsFollow();
}
// an open settings sheet offers only what works on this interval and exchange (showIf, optOk): drawn again when they change.
// The chart type needs no call: it is picked on its own sheet, which replaces the settings sheet.
function settingsFollow() { if (CF._sheets) CF._sheets.refreshSettings(); }

// ---- sheets, settings, indicator catalog & profiles -> moved to chart_sheets.js -------------------------------------
var indSearchHooks = [];
function openSheet(title, rows, footer, back) { return CF.openSheet(title, rows, footer, back); }
function closeSheet() { return CF.closeSheet(); }
function openSettings(key, back) { return CF.openSettings(key, back); }
function openIndicators() { return CF.openIndicators(); }
function sectionTitle(t) { return CF.sectionTitle(t); }
function noteRow(t) { return CF.noteRow(t); }
function navRow(t, v, fn) { return CF.navRow(t, v, fn); }
function colorStrip(c, fn) { return CF.colorStrip(c, fn); }
function helpBox(t) { return CF.helpBox(t); }
function helpTextOf(k) { return CF.helpTextOf(k); }
var TYPE_NAMES = [['candle', '캔들'], ['bar', '바'], ['ha', '하이킨 아시'], ['line', '라인'], ['area', '에어리어'], ['baseline', '베이스라인']];
function refreshTypeBtn() { $('type_btn').innerHTML = ICON[chartType]; }
$('type_btn').onclick = function () {
    var rows = TYPE_NAMES.map(function (t) {
        var b = document.createElement('button'); b.className = 'row-opt';
        b.innerHTML = '<span style="display:flex;align-items:center;gap:10px"><span style="width:20px">' + ICON[t[0]].replace('<svg', '<svg width="20" height="20"') + '</span>' + t[1] + '</span><span class="check">' + (chartType === t[0] ? '✓' : '') + '</span>';
        b.onclick = function () { chartType = t[0]; LS.set('type', chartType); refreshTypeBtn(); applyType(); closeSheet(); scheduleLegend(); };
        return b;
    });
    openSheet('차트 종류', rows);
};
$('sym_btn').onclick = function () { bridge('openSymbolSearch'); };
// ✕ leaves full screen. Also on pointerup: a chart gesture handler swallowing the click must never strand the user sideways.
(function () {
    var last = 0;
    function exit() { var t = Date.now(); if (t - last < 600) return; last = t; bridge('exitImmersive'); }
    $('exit_btn').addEventListener('pointerup', function (e) { if (e.pointerType !== 'mouse') exit(); });
    $('exit_btn').onclick = exit;
})();

function toast(msg, btnText, action) {
    var t = $('toast'); $('toast_msg').textContent = msg;
    var b = $('toast_btn'); b.style.display = btnText ? 'inline-block' : 'none'; if (btnText) { b.textContent = btnText; b.onclick = function () { t.className = ''; action && action(); }; }
    t.className = 'show'; clearTimeout(toast._t); toast._t = setTimeout(function () { t.className = ''; }, btnText ? 8000 : 2200);
}

// =====================================================================================================
// Legend, price header, countdown
// =====================================================================================================
var legendPending = false, crossTime = null, prevCrossTime = null;
function scheduleLegend() { if (legendPending) return; legendPending = true; requestAnimationFrame(function () { legendPending = false; renderLegend(); }); }
function indexOfTime(t) {
    var lo = 0, hi = candles.length - 1;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (candles[m].time === t) return m; if (candles[m].time < t) lo = m + 1; else hi = m - 1; }
    return -1;
}
function firstIndexAtOrAfter(t) {
    var lo = 0, hi = candles.length - 1, ans = -1;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (candles[m].time >= t) { ans = m; hi = m - 1; } else lo = m + 1; }
    return ans;
}
function val(arr, i, dig) { return arr[i] == null ? null : (dig == null ? fmtPrice(arr[i]) : arr[i].toFixed(dig)); }
var legendOpen = LS.get('legendOpen', false), legendRowsSig = '', lgBox = null;
// The legend updates with every price tick. Its buttons (▾ and the indicator rows) are kept as the same elements and
// only the numbers in them change: replacing them mid-tap made the tap land on a removed element and do nothing.
function legendBox() {
    if (!lgBox) {
        $('legend').innerHTML = '<div class="row" id="lg_r1"><span id="lg_ohlc"></span><button class="lg-t" id="lg_t" aria-label="지표 값 펼치기"></button></div><div id="lg_l2"></div><div id="lg_rows"></div>';
        lgBox = { r1: $('lg_r1'), ohlc: $('lg_ohlc'), t: $('lg_t'), l2: $('lg_l2'), rows: $('lg_rows'), rowBtns: [], lastR1: '', lastL2: '', lastPaneH: -1, lastMaxH: '', lastL1Len: 0 };
    }
    return lgBox;
}
// The legend's rows in pane coordinates (cached until legend layout or window size changes): labels drawn at the chart's
// left edge skip or move off it, so wall sizes and level names no longer pile up on the O H L C line
var lgHitAt = 0, lgRects = [], lgDirty = true;
window.addEventListener('resize', function () { lgDirty = true; if (lgBox) lgBox.lastPaneH = -1; });
// Text marks drawn on the chart (wall amounts, level names, signal tags) claim their box for the current paint; a mark whose
// box is already taken is left out, so labels never pile on each other at the right edge. Boxes reset with each new paint.
// Labels from different layers keep off each other. Each layer's boxes last until that layer paints again (layers paint
// at different times: clearing every box after each paint let the order-book amounts and the level names take turns,
// which flickered), and a quieter label (prio 1: order-book and liquidation amounts) never pushes a fixed one away.
var claims = {}, claimGen = 0, claimPending = false;
function claimBox(x0, y0, x1, y1, owner, prio) {
    if (!claimPending) { claimPending = true; claimGen++; Promise.resolve().then(function () { claimPending = false; }); }
    owner = owner || 'misc'; prio = prio || 2;
    var now = Date.now(), me = claims[owner];
    if (!me || me.gen !== claimGen) me = claims[owner] = { gen: claimGen, t: now, prio: prio, boxes: [] };
    for (var k in claims) {
        var o = claims[k];
        // stale, or quieter than this one and from an earlier paint (it gives way when its layer paints again). A quieter
        // label drawn earlier in this same paint is already on the canvas: going over it left two labels on top of each
        // other, so only a hovered label (prio 3) may still do that
        if (o !== me && (now - o.t > 3000 || (o.prio < prio && (o.gen !== claimGen || prio >= 3)))) continue;
        for (var i = 0; i < o.boxes.length; i++) { var b = o.boxes[i]; if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return false; }
    }
    me.boxes.push([x0, y0, x1, y1]); return true;
}
// The strips the side bars take at each edge (호가 벽, 예상 청산맵, 매물대), in pane pixels with a little air: labels drawn in
// the chart keep out of them on whichever side the bars are (매물대 sits on the left by default, the others can move there).
// Each painter says how wide a strip its last paint drew (sideDrew: 0 when it drew no bar: no data yet, too few candles,
// nothing in view): a strip was kept for the switch alone and pushed labels in, or hid them, beside nothing.
var sideDrawn = { depth: 0, liqmap: 0, vp: 0 };
function sideDrew(k, px) { sideDrawn[k] = px > 0 ? px : 0; }
// skip: a layer asking for the bars beside its own leaves itself out.
function sideBars(w, skip) {
    var l = 0, r = 0, put = function (left, drawn) { if (!drawn) return; var px = drawn + 8; if (left) l = Math.max(l, px); else r = Math.max(r, px); };
    if (ind.depth && skip !== 'depth') put(S('depth').side === 'left', sideDrawn.depth);          // the depth bars or the wall bars
    if (ind.liqmap && skip !== 'liqmap') put(S('liqmap').side !== 'right', sideDrawn.liqmap);
    if (ind.vp && skip !== 'vp') put(S('vp').side !== 'right', sideDrawn.vp);
    return { l: l, r: r };
}
function legendHit(x0, y0, x1, y1) {
    var now = Date.now();
    if (lgDirty && now - lgHitAt > 120) {
        lgDirty = false; lgHitAt = now; lgRects = [];
        var base = $('chart').getBoundingClientRect();
        Array.prototype.forEach.call(document.querySelectorAll('#legend .row'), function (el) {
            if (el.offsetParent === null) return;
            var r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
            lgRects.push({ x0: r.left - base.left - 2, y0: r.top - base.top - 2, x1: r.right - base.left + 2, y1: r.bottom - base.top + 2 });
        });
    }
    for (var i = 0; i < lgRects.length; i++) { var r = lgRects[i]; if (x0 < r.x1 && x1 > r.x0 && y0 < r.y1 && y1 > r.y0) return true; }
    return false;
}
function setText(el, html) { if (el.__h !== html) { el.__h = html; el.innerHTML = html; } }
function setLegend(ohlc, toggle, l2, rows) {
    var bx = legendBox(), r1Disp = ohlc ? '' : 'none', tDisp = toggle ? '' : 'none', l2s = l2 || '';
    var l1Len = ohlc ? ohlc.replace(/class="(?:up|down)"/g, '').length : 0;
    if (bx.lastR1Disp !== r1Disp) { bx.lastR1Disp = r1Disp; bx.r1.style.display = r1Disp; }
    setText(bx.ohlc, ohlc || '');
    if (bx.lastTDisp !== tDisp) { bx.lastTDisp = tDisp; bx.t.style.display = tDisp; }
    if (toggle) setText(bx.t, toggle);
    setText(bx.l2, l2s);
    rows = rows || [];
    var sig = rows.map(function (r) { return r.shell; }).join('');
    var shellChanged = sig !== legendRowsSig;
    if (shellChanged) { legendRowsSig = sig; bx.rows.innerHTML = sig; bx.rowBtns = bx.rows.querySelectorAll('.li-n'); }
    for (var j = 0; j < rows.length; j++) if (bx.rowBtns[j]) setText(bx.rowBtns[j], rows[j].body);
    // never past the price chart into the panes below (landscape left only a sliver of candles): the rows scroll instead
    try {
        var paneH = chart.paneSize(0).height;
        if (shellChanged || !!bx.lastL2 !== !!l2s || bx.lastR1 !== r1Disp || bx.lastPaneH !== paneH || Math.abs(l1Len - bx.lastL1Len) > 4) {
            bx.lastL2 = !!l2s; bx.lastR1 = r1Disp; bx.lastPaneH = paneH; bx.lastL1Len = l1Len;
            lgDirty = true;
            var room = paneH - bx.rows.offsetTop - 6;
            var mh = rows.length && room > 0 ? Math.max(30, Math.round(room)) + 'px' : '';
            if (bx.lastMaxH !== mh) { bx.lastMaxH = mh; bx.rows.style.maxHeight = mh; }
        }
    } catch (e) { /* not laid out yet */ }
}
function renderLegend() {
    var n = candles.length; if (!n) { setLegend(''); return; }
    var i = crossTime != null ? indexOfTime(crossTime) : -1; if (i < 0) i = n - 1;
    var mode = S('chart').legend;
    if (mode === 'off') { setLegend(''); fillPaneValues(i); return; }
    var c = candles[i], b = chartType === 'ha' && haBars[i] ? haBars[i] : c;
    var cls = c.close >= c.open ? 'up' : 'down', chg = c.open ? (c.close - c.open) / c.open * 100 : 0;
    // folded stays folded: the crosshair (a mouse over the chart, a finger on it) used to unfold the rows for as long as it
    // was there, so they flickered in and out over the candles. Unfolding on the crosshair is now a setting, off by default.
    // only the ▾ / price line opens it: hover-to-open fought the fold (with a mouse it flickered and never stayed folded)
    var open = mode === 'full' && legendOpen;
    // a name and its value never split over two lines (a narrow phone wrapped "Vol" away from its number)
    var l1 = 'O&nbsp;<span class="' + cls + '">' + fmtPrice(b.open) + '</span> H&nbsp;<span class="' + cls + '">' + fmtPrice(b.high) +
        '</span> L&nbsp;<span class="' + cls + '">' + fmtPrice(b.low) + '</span> C&nbsp;<span class="' + cls + '">' + fmtPrice(b.close) + '</span> <span class="' + cls + '">' + (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%</span>';
    if (ind.vol) l1 += ' &nbsp;Vol&nbsp;<b>' + fmtVol(c.volume) + '</b>';
    var toggle = mode === 'full' ? (open ? '▴' : '▾') : '';
    var parts = [];
    if (open) {
        // the indicators themselves are rows of their own (legendRows); this line keeps what is not one
        if (ind.vol && P.volMa && D.volMa[i] != null) parts.push('<span style="color:' + legCol(S('vol').maColor) + '">Vol MA ' + fmtVol(D.volMa[i]) + '</span>');
        var cl = cmpLegend(i); if (cl) parts.push(cl);
    }
    var l2 = parts.length ? '<div class="row">' + parts.join(' &nbsp;') + '</div>' : '';
    // folded (▾) hides the indicator rows too, unless the settings keep their names
    // a selected indicator (its name or its line tapped) shows its row even while folded: hide · settings · remove are one tap away
    var rows = mode !== 'full' ? [] : open || S('chart').legendFold === 'values' ? legendRows(i, open) : legendSel ? legendRows(i, open).filter(function (r) { return r.k === legendSel; }) : [];
    setLegend(l1, toggle, l2, rows);
    fillPaneValues(i);
}
// ---- indicator rows on the chart, TradingView-style: one row per indicator laid over the price (name + values at the
// crosshair candle); a tap on a row shows hide (eye), settings and remove. A hidden indicator keeps its row, dimmed.
var legendSel = null, legendSelT = 0, legendItemHooks = [];
var LEG_NAME = { ma: 'MA', ema: 'EMA', boll: 'BB', vwap: 'VWAP', st: 'Supertrend', vp: 'VP' };
var FEAT_NAME = { fp: 'Footprint', depth: 'Depth', heat: 'Heatmap', liqmap: 'Liq Map', dom: 'DOM',
    xex: 'Multi-Ex', liq: 'Liquidations', fund: 'Funding', lsr: 'L/S Ratio', cbp: 'CB Prem', dvol: 'DVOL', oi: 'OI', cvd: 'CVD' };
var EYE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
var EYE_OFF = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3l18 18M10.6 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1M6.6 6.6A17.4 17.4 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/></svg>';
var GRIP = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><circle cx="9" cy="5" r="1.7"/><circle cx="15" cy="5" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="19" r="1.7"/><circle cx="15" cy="19" r="1.7"/></svg>';
function eyeBtn(k, hid, cls) { return '<button' + (cls ? ' class="' + cls + '"' : '') + ' data-k="' + escHtml(k) + '" data-a="eye" aria-label="' + (hid ? '보이기' : '숨기기') + '">' + (hid ? EYE_OFF : EYE) + '</button>'; }
function gripHint() { toast('⠿를 누른 채 위아래로 끌어 옮겨요'); }
// ✕ on a name: off at once, with a way back (TradingView has undo; a wrong tap here used to lose the indicator's place)
function closeWithUndo(k, it) {
    var m = memberOf(k);
    // the name the indicator list and its settings use (the legend's short English names read "Supertrend 껐어요")
    var name = (SCHEMA[k] && SCHEMA[k].title) || LEG_NAME[k] || FEAT_NAME[k] || (m && m.name()) || (String((it && it.html) || '').match(/^<b[^>]*>(.*?)<\/b>/) || [, k])[1].replace(/<[^>]*>/g, '');
    var reopen = (it && it.reopen) || (m && m.reopen) || (k in ind ? function () { if (wasHid) { setHid(k, true); return; } ind[k] = true; LS.set('ind', ind); applyIndicators(); } : null);
    var wasHid = isHid(k);                              // ↶ brings a hidden one back hidden
    try { if (it) it.close(); else if (m) m.close(); } catch (e) { console.error(e); }
    var gen = CF._sheets ? CF._sheets.indSetGen() : 0; if (CF._sheets) CF._sheets.markUndo();
    if (reopen) toast(name + ' 껐어요', '되돌리기', function () { if (!CF._sheets || gen === CF._sheets.indSetGen()) reopen(); });
}
// ---- dragging a pane indicator by its ⠿ handle: between panes = its own pane there, onto a pane = merged into it, onto
// the candles = laid over the chart. A line or a box shows where it lands; letting go anywhere else changes nothing.
var paneDrag = null;
function dropTarget(k, y) {
    var ps = chart.panes(), base = chartEl.getBoundingClientRect(), pl = placeOf(k); if (!pl) return null;
    var r0 = ps[0] && ps[0].getHTMLElement && ps[0].getHTMLElement().getBoundingClientRect(); if (!r0) return null;
    var vi = -1, own = null; visGroups.forEach(function (v, i) { if (v.keys.indexOf(k) >= 0) { vi = i; own = v; } });
    var alone = own && own.keys.length === 1, t = null;
    function rect(r) { return { top: r.top - base.top, h: r.height }; }
    if (y < r0.top || y > base.bottom) return null;
    if (y < r0.bottom) {                                // the price chart: its lower edge is the gap above the first pane
        if (y > r0.bottom - Math.min(40, r0.height * 0.2)) t = { gap: 0, line: r0.bottom - base.top };
        else t = { main: true, box: rect(r0), label: '메인 차트에 겹치기' };
    } else {
        visGroups.forEach(function (v, i) {
            if (t) return;
            var el = ps[v.pane] && ps[v.pane].getHTMLElement && ps[v.pane].getHTMLElement(); if (!el) return;
            var r = el.getBoundingClientRect(); if (y < r.top || y >= r.bottom) return;
            var edge = Math.min(r.height * 0.3, 30);
            if (y < r.top + edge) t = { gap: i, line: r.top - base.top };
            else if (y > r.bottom - edge) t = { gap: i + 1, line: r.bottom - base.top };
            else t = { join: i, box: rect(r), label: '이 창과 합치기' };
        });
        if (!t && visGroups.length) {                   // under the last pane (the time axis): the end
            var lv = visGroups[visGroups.length - 1], le = ps[lv.pane] && ps[lv.pane].getHTMLElement && ps[lv.pane].getHTMLElement();
            t = { gap: visGroups.length, line: le ? le.getBoundingClientRect().bottom - base.top : base.height - 1 };
        }
    }
    if (!t) return null;
    // landing where it already is: nothing to do
    if (t.main && pl.main) return null;
    if (t.join != null && t.join === vi) return null;
    if (t.gap != null && alone && (t.gap === vi || t.gap === vi + 1)) return null;
    if (t.gap != null) t.label = '여기로 이동';
    return t;
}
function paneDragStart(e, k) {
    var m = memberOf(k); if (!m) return;
    if (activePane) setActivePane(0);
    e.preventDefault(); e.stopPropagation();
    var ghost = document.createElement('div'); ghost.id = 'pdrag_ghost'; ghost.textContent = m.name(); ghost.style.color = legCol(m.color());
    var mark = document.createElement('div'); mark.id = 'pdrag_mark';
    $('chart_wrap').appendChild(mark); document.body.appendChild(ghost);
    paneDrag = { k: k, id: e.pointerId, ghost: ghost, mark: mark, t: null, y0: e.clientY, moved: false };
    document.body.classList.add('pdragging');
    paneDragMove(e);
}
function paneDragMove(e) {
    var d = paneDrag; if (!d || e.pointerId !== d.id) return;
    if (Math.abs(e.clientY - d.y0) > 6) d.moved = true;
    d.ghost.style.left = Math.max(4, e.clientX - 30) + 'px'; d.ghost.style.top = (e.clientY - 30) + 'px';
    d.t = d.moved ? dropTarget(d.k, e.clientY) : null;
    var t = d.t, mk = d.mark;
    if (!t) { mk.style.display = 'none'; return; }
    mk.style.display = 'block';
    mk.className = t.box ? 'box' : 'line';
    if (t.box) { mk.style.top = t.box.top + 'px'; mk.style.height = t.box.h + 'px'; }
    else { mk.style.top = (t.line - 1) + 'px'; mk.style.height = ''; }
    mk.setAttribute('data-l', t.label || '');
}
function paneDragEnd(e, cancel) {
    var d = paneDrag; if (!d || (e && e.pointerId !== d.id)) return;
    paneDrag = null;
    document.body.classList.remove('pdragging');
    try { d.ghost.remove(); d.mark.remove(); } catch (x) { /* gone */ }
    if (d.held) paneDragEndT = Date.now();             // a long press let go: not also a tap on the name
    if (!d.moved) return;                               // a plain tap: the click handler says what the handle does
    d.suppress = true; paneDragEndT = Date.now();
    if (!cancel && d.t) { setOpenTag(null); setLegendSel(null); paneMoveTo(d.k, d.t); }
}
var paneDragEndT = 0, pressT = 0, press = null;
function pressCancel() { clearTimeout(pressT); press = null; }
['pane_tags', 'legend'].forEach(function (id) {
    $(id).addEventListener('pointerdown', function (e) {
        var b = e.target.closest && e.target.closest('[data-a="grip"]');
        if (b) { pressCancel(); paneDragStart(e, b.getAttribute('data-k')); return; }
        var rowEl = id === 'pane_tags' && e.target.closest && e.target.closest('.ptag-row');
        // a long press on a pane indicator's name picks it up too (no need to find the handle first)
        var n = e.target.closest && e.target.closest(id === 'pane_tags' ? '.pname[data-a="name"]' : '.li-n'), k = n && n.getAttribute('data-k');
        var paneIdx = 0;
        if (id === 'pane_tags' && !paneLay.max) {
            var anyBtn = e.target.closest && e.target.closest('button[data-k]');
            paneIdx = (rowEl && +rowEl.getAttribute('data-pane')) || (anyBtn && paneOfKey(anyBtn.getAttribute('data-k'))) || 0;
        }
        var canLong = !!(k && (id === 'pane_tags' || paneLay.main.indexOf(k) >= 0));
        if (!canLong && !(paneIdx >= 1)) return;
        pressCancel();
        press = { k: canLong ? k : null, id: e.pointerId, x: e.clientX, y: e.clientY, pane: paneIdx };
        if (canLong) {
            pressT = setTimeout(function () {
                var p = press; press = null; if (!p || !p.k || paneDrag || paneResize) return;
                try { if (navigator.vibrate) navigator.vibrate(12); } catch (x) { /* not allowed */ }
                paneDragStart({ pointerId: p.id, clientX: p.x, clientY: p.y, preventDefault: function () {}, stopPropagation: function () {} }, p.k);
                if (paneDrag) paneDrag.held = true;
            }, 450);
        }
    });
    $(id).addEventListener('contextmenu', function (e) { if (press || paneDrag) e.preventDefault(); });
    // the click that ends a drag is not a tap on the handle
    $(id).addEventListener('click', function (e) { if (Date.now() - paneDragEndT < 250) { paneDragEndT = 0; e.stopPropagation(); e.preventDefault(); } }, true);
});
window.addEventListener('pointermove', function (e) {
    if (press && e.pointerId === press.id) {
        var dx = Math.abs(e.clientX - press.x), dy = Math.abs(e.clientY - press.y);
        // Pulling vertically up/down even while thumb overlaps the pane's indicator tag row immediately resizes that pane
        if (press.pane >= 1 && !paneDrag && !paneResize && dy >= 8 && dy > dx * 1.35) {
            var pr = press; pressCancel();
            if (startPaneResize(pr.pane, e.pointerId, pr.y, null)) applyPaneResize(e.clientY);
        } else if (dx + dy > 8) pressCancel();   // a horizontal swipe, not a long press
    }
    paneDragMove(e);
}, { passive: true });
window.addEventListener('pointerup', function (e) { pressCancel(); paneDragEnd(e, false); });
window.addEventListener('pointercancel', function (e) { pressCancel(); paneDragEnd(e, true); });
function builtinItem(k, html) {
    return {
        k: k, html: html, hidden: isHid(k),
        settings: SCHEMA[k] ? function () { openSettings(k); } : null,
        hide: function (h) { setHid(k, h); },
        close: function () { ind[k] = false; delete hiddenInd[k]; saveHidden(); LS.set('ind', ind); applyIndicators(); }
    };
}
function legendItems(i) {
    var out = [];
    ['ma', 'ema', 'boll', 'vwap', 'st', 'vp'].forEach(function (k) {
        if (!ind[k] && !hiddenInd[k]) return;
        var name = '<b>' + LEG_NAME[k] + '</b>', v = '';
        if (ind[k]) {
            if (k === 'ma' || k === 'ema') {
                // each period in its line's colour: which line is which can be read even with the values folded
                name = '<b>' + (k === 'ma' ? 'MA' : 'EMA') + ' ' + S(k).lines.filter(function (m) { return m.on; }).map(function (m) { return '<span style="color:' + legCol(m.c) + '">' + m.p + '</span>'; }).join(' ') + '</b>';
                v = S(k).lines.map(function (m, j) { if (!m.on) return ''; var x = val((k === 'ma' ? D.ma : D.ema)[j], i); return x ? '<span style="color:' + legCol(m.c) + '">' + x + '</span>' : ''; }).filter(Boolean).join(' ');
            } else if (k === 'boll' && D.bMid[i] != null) {
                var bc = S('boll'); name = '<b><span style="color:' + legCol(bc.cMid) + '">BB</span> ' + bc.period + ' ' + bc.mult + '</b>';
                v = '<span style="color:' + legCol(bc.cMid) + '">' + fmtPrice(D.bMid[i]) + '</span> <span style="color:' + legCol(bc.cBand) + '">' + fmtPrice(D.bUp[i]) + ' ' + fmtPrice(D.bLo[i]) + '</span>';
            } else if (k === 'vwap' && D.vw[i] != null) { name = '<b><span style="color:' + legCol(S('vwap').color) + '">VWAP</span></b>'; v = '<span style="color:' + legCol(S('vwap').color) + '">' + fmtPrice(D.vw[i]) + '</span>'; }
            else if (k === 'st' && D.stDir[i] != null) v = '<span style="color:' + legCol(D.stDir[i] === 1 ? S('st').up : S('st').down) + '">' + fmtPrice(D.stDir[i] === 1 ? D.stUp[i] : D.stDn[i]) + (D.stDir[i] === 1 ? ' ▲' : ' ▼') + '</span>';
            else if (k === 'vp' && vpCache.res) {
                var vr = vpCache.res, vpCfg = S('vp'), hp = crossY != null ? mainSeries().coordinateToPrice(crossY) : null, hov = '';
                if (hp != null && vr.step > 0 && hp >= vr.lo && hp < vr.lo + vr.rows * vr.step) {
                    var hj = Math.floor((hp - vr.lo) / vr.step), hbv = vr.buy[hj] || 0, hsv = vr.sell[hj] || 0, hv = hbv + hsv;
                    if (hv > 0) hov = vpCfg.split ? ' · <span style="color:' + C.up + '">' + Math.round(hbv / hv * 100) + '%</span>/<span style="color:' + C.down + '">' + Math.round(hsv / hv * 100) + '%</span> ' + fmtVol(hv) : ' · <span style="color:' + C.ink + '">' + fmtVol(hv) + '</span>';
                }
                v = '<span style="color:' + C.goldInk + '">POC ' + fmtPrice(vr.lo + (vr.poc + 0.5) * vr.step) + '</span> <span style="color:' + C.inkDim + '">VA ' + fmtPrice(vr.lo + vr.vaLo * vr.step) + ' – ' + fmtPrice(vr.lo + (vr.vaHi + 1) * vr.step) + '</span>' + hov;
            }
        }
        out.push(builtinItem(k, name + (v ? ' ' + v : '')));
    });
    // order-flow features drawn on the price chart (footprint, heatmap, liquidation map ...), with their own values
    // where they have them; the ones in a pane of their own are handled by that pane's tag
    Object.keys(features).forEach(function (k) {
        var f = features[k]; if (!(k in ind)) return;
        if (SUBS[k] && (!SUBS[k].paneOn || SUBS[k].paneOn())) return;
        if (!ind[k] && !hiddenInd[k]) return;
        var h = ind[k] && f.running && f.legend ? f.legend(i, candles[i]) : '';
        out.push(builtinItem(k, '<b>' + escHtml(FEAT_NAME[k] || k) + '</b>' + (h ? ' ' + h : '')));
    });
    // lower-pane indicators laid over the chart: listed here like the others, with a way back down to a pane of their own
    paneLay.main.forEach(function (k) {
        var m = memberOf(k); if (!m || mounted.indexOf(k) < 0) return;
        var v = ''; try { v = isHid(k) ? '' : m.legend(i, false) || ''; } catch (e) { /* gone */ }
        var nm = m.name(), plain = v.replace(/<[^>]*>/g, '');
        if (plain.indexOf(nm) === 0) v = v.replace(new RegExp('^((?:<[^>]*>)*)' + nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), '$1');   // the name is not said twice
        else {
            var tail = nm.indexOf(' ') >= 0 ? nm.slice(nm.lastIndexOf(' ') + 1) : '';
            if (tail && plain.indexOf(tail + ' ') === 0) v = v.replace(new RegExp('^((?:<[^>]*>)*)' + tail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*'), '$1');
        }
        out.push({ k: k, html: '<b style="color:' + legCol(m.color()) + '">' + escHtml(nm) + '</b>' + (v ? ' ' + v : ''), hidden: isHid(k), hide: function (h) { setHid(k, h); },
            settings: SCHEMA[k] || !SUBS[k] ? function () { m.settings(); } : null, close: function () { m.close(); }, pane: true });
    });
    legendItemHooks.forEach(function (fn) { try { out = out.concat(fn(i) || []); } catch (e) { console.error(e); } });
    return out;
}
// rows as { shell: the row with an empty name button (rebuilt only when a row is added, removed, selected or hidden),
// body: the name and values that go into that button on every tick }
function legendRows(i, open) {
    // collapsed (▾) with "names stay" in the settings: names only, so they can still be tapped
    return legendItems(i).map(function (it) {
        var sel = legendSel === it.k, k = escHtml(it.k);
        return {
            k: it.k,
            body: open || sel ? it.html : (it.html.match(/^<b(?:\s[^>]*)?>.*?<\/b>/) || [it.html])[0],
            shell: '<div class="row li' + (sel ? ' sel' : '') + (it.hidden ? ' off' : '') + '"><button class="li-n" data-k="' + k + '" data-a="sel"></button>' +
                // a lower-pane indicator laid over the candles keeps its pane buttons (drag ⠿, ⋯ menu): the same as in its pane
                '<span class="li-b">' + (it.pane ? '<button class="grip" data-k="' + k + '" data-a="grip" aria-label="끌어서 옮기기">' + GRIP + '</button>' : '') + eyeBtn(it.k, it.hidden) +
                (it.settings ? '<button data-k="' + k + '" data-a="cfg" aria-label="설정">⚙</button>' : '') +
                (it.pane ? '<button data-k="' + k + '" data-a="menu" aria-label="창 메뉴">⋯</button>' : '') +
                '<button data-k="' + k + '" data-a="x" aria-label="삭제">✕</button></span></div>'
        };
    });
}
// ---- selecting an indicator by its line, like TradingView: a tap on a line drawn over the price selects that indicator
// as if its name had been tapped (the line gets thicker, its legend row shows hide · settings · remove); a second tap on
// the same line opens its settings. A tap anywhere else, or 6 s, lets go.
var hiSaved = [], hiDim = [], hiKey = null;
function lineTargets() {
    var out = [], add = function (k, arr) { arr = arr.filter(function (x) { try { return x && x.options().visible !== false; } catch (e) { return false; } }); if (arr.length) out.push({ k: k, s: arr }); };
    if (ind.ma) add('ma', maS); if (ind.ema) add('ema', emaS);
    if (ind.boll) add('boll', [bUpS, bMidS, bLoS]);
    if (ind.vwap) add('vwap', [vwS, vwU1, vwL1, vwU2, vwL2]);
    if (ind.st) add('st', [stS]);
    paneLay.main.forEach(function (k) { if (mounted.indexOf(k) >= 0 && subLive[k]) { var a = []; eachSeries(subLive[k], function (x) { a.push(x); }); add(k, a); } });
    return out;
}
// the indicator whose line passes within a finger's reach of the tap (nearest wins), or null
// the lines of the indicators in lower pane p (their own pane: tapping one selects it like a line on the price chart)
function paneTargets(p) {
    if (!p) return lineTargets();
    var v = visGroups.filter(function (x) { return x.pane === p; })[0]; if (!v || isCol(v.g)) return [];
    return v.keys.map(function (k) {
        return { k: k, s: memberSeries(k).filter(function (x) { try { return x.options().visible !== false; } catch (e) { return false; } }) };
    }).filter(function (t) { return t.s.length; });
}
function lineAt(param) {
    if (!param || !param.point || param.time == null || !param.seriesData) return null;
    var best = null, bd = 14;
    paneTargets(param.paneIndex || 0).forEach(function (t) {
        t.s.forEach(function (x) {
            var d = param.seriesData.get(x); if (!d) return;
            var v = d.value != null ? d.value : d.close; if (v == null || !isFinite(v)) return;
            var y = x.priceToCoordinate(v); if (y == null) return;
            var dist = Math.abs(y - param.point.y); if (dist < bd) { bd = dist; best = t.k; }
        });
    });
    return best;
}
function highlightLines(k) {
    if (k === hiKey) return;
    hiSaved.forEach(function (h) { try { h[0].applyOptions({ lineWidth: h[1] }); } catch (e) { /* removed */ } });
    hiDim.forEach(function (h) { try { h[0].applyOptions({ color: h[1] }); } catch (e) { /* removed */ } });
    hiSaved = []; hiDim = []; hiKey = k;
    if (!k) return;
    var pl = placeOf(k), ts = lineTargets();
    var low = pl && !pl.main;
    if (low) {
        ts = [{ k: k, s: memberSeries(k) }];
        // the other lines in its pane step back meanwhile, so the picked one can be followed through them
        var v = visGroups.filter(function (x) { return x.keys.indexOf(k) >= 0; })[0];
        if (v && !isHid(k)) v.keys.forEach(function (x) {
            if (x !== k) memberSeries(x).forEach(function (se) {
                var op = se.options(); if (op.lineWidth == null || !/^#/.test(op.color || '')) return;
                hiDim.push([se, op.color]); se.applyOptions({ color: hexA(op.color, 0.22) });
            });
        });
    }
    ts.forEach(function (t) {
        if (t.k !== k) return;
        t.s.forEach(function (x) { var w = x.options().lineWidth; if (w == null) return; hiSaved.push([x, w]); x.applyOptions({ lineWidth: Math.min(w + (low ? 1 : 2), 6) }); });
    });
}
function setLegendSel(k) {
    clearTimeout(legendSelT);
    legendSel = k || null;
    if (legendSel && openTag) { openTag = null; clearTimeout(openTagT); scheduleTags(); }
    if (legendSel && activePane) setActivePane(0);
    highlightLines(legendSel);
    if (legendSel) legendSelT = setTimeout(function () { setLegendSel(null); }, 6000);
    scheduleLegend();
}
$('legend').addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('button');
    // the whole price line toggles, not just the ▾; with "시세만" there is no ▾ and nothing to unfold (a tap flipped the
    // hidden fold state, so switching back to "시세 + 지표" came back unfolded or folded at random)
    if (!t && e.target.closest && e.target.closest('#lg_r1') && S('chart').legend === 'full') t = $('lg_t');
    if (!t) return;
    if (t.id === 'lg_t') { legendOpen = !legendOpen; LS.set('legendOpen', legendOpen); setLegendSel(null); renderLegend(); return; }
    var k = t.getAttribute('data-k'), a = t.getAttribute('data-a'); if (!k) return;
    if (a === 'sel') { setLegendSel(legendSel === k ? null : k); renderLegend(); return; }
    var it = legendItems(lastLegendI < 0 ? candles.length - 1 : lastLegendI).filter(function (x) { return x.k === k; })[0];
    setLegendSel(null);
    if (it) {
        if (a === 'eye') { it.hide(!it.hidden); setLegendSel(k); }
        else if (a === 'cfg' && it.settings) it.settings();
        else if (a === 'x') closeWithUndo(k, it);
        else if (a === 'menu') openPaneMenu(k);
        else if (a === 'grip') { gripHint(); setLegendSel(k); }
    }
    renderLegend();
});
chart.subscribeCrosshairMove(function (param) {
    crossTime = param && param.time ? param.time : null;
    var cy = param && param.point && (param.paneIndex || 0) === 0 ? param.point.y : null;
    var needRedraw = false;
    if (cy !== crossY) {
        var prevNear = nearAxisBadge(crossY), nextNear = nearAxisBadge(cy);
        crossY = cy;
        if (prevNear || nextNear) needRedraw = true;
    }
    if (crossTime !== prevCrossTime) {
        var was = prevCrossTime; prevCrossTime = crossTime;
        // a bubble's amount shows while the crosshair is on its candle: repaint only when that candle has one
        if (ind.liq && (!window.CF.bubbleHover || CF.bubbleHover(was) || CF.bubbleHover(crossTime))) needRedraw = true;
    }
    if (needRedraw) redrawLayers();
    scheduleLegend(); futureLabel(param);
});
// Past the newest candle (or before the oldest) the library draws no time under the crosshair: work it out from the bar
// spacing and show it in the same kind of label on the time axis, like TradingView.
var futLbl = null;
function futureLabel(param) {
    var show = param && !param.time && param.point && param.logical != null && candles.length;
    if (!show) { if (futLbl && futLbl.style.display !== 'none') futLbl.style.display = 'none'; return; }
    var n = candles.length, li = Math.round(param.logical), t;
    if (li > n - 1) {
        t = candles[n - 1].time; var k = li - (n - 1);
        if (interval === '1M') { var d = new Date(t * 1000); d.setUTCMonth(d.getUTCMonth() + k); t = Math.floor(d.getTime() / 1000); }
        else t += k * curSec();
    } else if (li < 0) t = candles[0].time + li * curSec();
    else { if (futLbl && futLbl.style.display !== 'none') futLbl.style.display = 'none'; return; }
    if (!futLbl) { futLbl = document.createElement('div'); futLbl.id = 'fut_lbl'; $('chart').appendChild(futLbl); }
    var ch = chartEl.clientHeight, th = 0; try { th = chart.timeScale().height(); } catch (e) { th = 26; }
    var txt = crosshairTimeFmt(t), txtChanged = futLbl.__t !== txt;
    if (txtChanged) { futLbl.__t = txt; futLbl.textContent = txt; }
    if (futLbl.__bg !== C.crossBg) { futLbl.__bg = C.crossBg; futLbl.style.background = C.crossBg; futLbl.style.color = contrastFg(C.crossBg); }
    var fSz = curAxisFont + 'px';
    if (futLbl.style.fontSize !== fSz) { futLbl.style.fontSize = fSz; futLbl.__w = 0; }
    if (futLbl.style.display !== '') futLbl.style.display = '';
    var topStr = (ch - th) + 'px', hStr = th + 'px';
    if (futLbl.style.top !== topStr) futLbl.style.top = topStr;
    if (futLbl.style.height !== hStr) futLbl.style.height = hStr;
    var w = txtChanged || !futLbl.__w ? (futLbl.__w = futLbl.offsetWidth) : futLbl.__w, pw = chart.paneSize(0).width;
    var leftStr = Math.max(0, Math.min(pw - w, Math.round(param.point.x - w / 2))) + 'px';
    if (futLbl.style.left !== leftStr) futLbl.style.left = leftStr;
}

// Time left in the forming candle. It used to sit under the last-price label on the price axis, where it covered the
// axis prices; like exchange apps it is now shown next to the price at the top: by the app's header (told the close
// time over the bridge) or, in full screen, in this page's own top bar.
function fmtLeft(s) {
    if (s < 0) s = 0;
    var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    if (d) return d + '일 ' + pad2(h) + ':' + pad2(m);
    return (h ? h + ':' + pad2(m) : pad2(m)) + ':' + pad2(sec);
}
var closeReported = '';
function reportClose() {
    // a replay's last candle closed long ago: its countdown read 00:00 in the header the whole replay
    var v = candles.length && !rpActive() ? interval + '|' + nextOpen(candles[candles.length - 1].time) * 1000 : '';
    if (v === closeReported) return;
    closeReported = v; bridge('candleClose', v);
}
function updateCountdown() {
    if (!immersive) return;
    var el = $('top_cd'); if (!el) return;
    var txt = candles.length && !rpActive() ? fmtLeft(nextOpen(candles[candles.length - 1].time) - Math.floor(Date.now() / 1000)) : '';
    if (el.textContent !== txt) el.textContent = txt;
}
var cdTimer = null;
var connLostAt = 0;
function checkConn() {
    var pill = $('conn'); if (!pill) return;
    // Only the live socket decides. navigator.onLine is a hint for the wording: an Android WebView can report
    // "offline" long after the network is back (it misses the change while the app is in the background), which kept
    // the banner up although prices were streaming.
    var venue = venueOf(symbol), live = venue === 'hl' ? hl.open : streams.market.open || Date.now() - poll.okAt < 8000;
    var down = active && started && candles.length > 0 && (!live || reloadFails > 0) && !rpActive();
    if (!down) { connLostAt = 0; pill.className = ''; return; }
    if (!connLostAt) connLostAt = Date.now();
    if (Date.now() - connLostAt < 3500) return;                      // short blips are not worth a banner
    pill.textContent = navigator.onLine === false ? '인터넷에 연결되어 있지 않아요' : '다시 연결하는 중…';
    pill.className = 'show';
}
function startTimers() { stopTimers(); connLostAt = 0; netTickAt = 0; poll.from = Date.now(); poll.at = 0; cdTimer = setInterval(function () { if (document.hidden || !active) return; updateCountdown(); checkConn(); stripClock(); netWatch(); }, 1000); }
function stopTimers() { if (cdTimer) { clearInterval(cdTimer); cdTimer = null; } }

var lastPriceTxt = '', lastPriceDir = '';
function showPrice(p, dir) {
    var el = $('top_price'); if (!el) return;
    var txt = fmtPrice(p);
    if (txt !== lastPriceTxt) { lastPriceTxt = txt; el.textContent = txt; }
    // up / down classes (var(--up) / var(--down)): an inline colour stayed the old palette's after a theme switch until
    // the price moved the other way
    if (dir) {
        var cls = dir > 0 ? 'up' : 'down';
        if (cls !== lastPriceDir) { lastPriceDir = cls; el.classList.toggle('up', cls === 'up'); el.classList.toggle('down', cls === 'down'); }
    }
}

// "jump to latest" button
chart.timeScale().subscribeVisibleLogicalRangeChange(stretchMoved);
chart.timeScale().subscribeVisibleLogicalRangeChange(function (r) {
    if (!r || !candles.length) return;
    guardAxisWidth();
    $('to_latest').classList.toggle('show', r.to < candles.length - 4);
    saveZoom();
    if (needOlder(r)) loadOlder();
});
function needOlder(r) { return r.from < Math.max(25, (r.to - r.from) * 0.25); }     // zoomed far out: fetch earlier

// The candle width is one setting for every symbol and interval, like TradingView: zoom out on 15m, switch to 1h and
// the chart stays as zoomed out (and it is still that way the next time the app opens).
var zoomSaveT = 0;
function savedBarSpacing() {
    var v = LS.get('barSpacing', null);
    return typeof v === 'number' && isFinite(v) ? clampN(v, MIN_BAR_SPACING, MAX_BAR_SPACING) : null;
}
function saveZoom() {
    clearTimeout(zoomSaveT);
    zoomSaveT = setTimeout(function () {
        var ts = chart.timeScale(), r = ts.getVisibleLogicalRange(), w = ts.width();
        // hidden: the engine draws (and applies view changes) only on frames, so the range could be stale
        if (document.hidden || !r || !w || !candles.length || r.to <= r.from || $('loading').className !== 'hide') return;
        // the range moves by a candle each time one opens with the same spacing: a storage write only when it changed
        var v = Math.round(w / (r.to - r.from) * 1000) / 1000;
        if (LS.get('barSpacing', null) !== v) LS.set('barSpacing', v);
    }, 500);
}
$('to_latest').onclick = function () { chart.timeScale().scrollToRealTime(); };

// =====================================================================================================
// Data: REST history + live WebSocket
// =====================================================================================================
function parseRows(raw) {
    var out = [];
    for (var i = 0; i < raw.length; i++) {
        var k = raw[i];
        out.push({ time: Math.floor(k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], buy: +k[9], qv: +k[7], qb: +k[10], n: +k[8] });
    }
    return { rows: out, dec: rawDec(raw) };
}
// decimals actually used, sampled from the first 100 candles' OHLC: Binance pads prices to the contract's precision
// ("83043.60" for a 0.1 tick), and keeping the padding widened the price axis and every price label
function rawDec(raw) {
    var dec = 0;
    for (var i = 0; i < raw.length && i < 100; i++) for (var f = 1; f <= 4; f++) { var s = String(raw[i][f]).replace(/0+$/, ''), dot = s.indexOf('.'); if (dot >= 0) dec = Math.max(dec, s.length - dot - 1); }
    return dec;
}
function setPrecision(dec) {
    dec = Math.max(0, Math.min(8, dec));
    if (dec === precision && started) return;
    precision = dec;
    var pf = { type: 'custom', minMove: Math.pow(10, -dec), formatter: fmtPrice };       // thousands separators, fixed decimals
    [candleSeries, lineSeries, areaSeries, barSeries, baseSeries].forEach(function (s) { s.applyOptions({ priceFormat: pf }); });
    restyleSubs();                  // a style turns its lines back on: a folded strip's lines ran through its name (coin load)
}
// ---- REST requests -------------------------------------------------------------------------------------------------
// Every market-data request has a time limit. On a phone a request can hang for minutes on a connection that died
// without saying so (a switch between Wi-Fi and mobile data), and whatever waited for it waited with it: the first
// load's spinner, older history (never asked again while one page was "in flight"), the order book (never rebuilt).
// read(r), when given, reads the body under the same limit.
// Binance answers 429 when an IP asks too much, and 418 when it went on asking after that: the ban then grows, from
// 2 minutes up to 3 days. Every feature asked on its own schedule regardless, so one busy moment could turn into a
// long ban for the whole app. Until the wait Binance gave (Retry-After) has passed, requests to that host now fail
// here at once and never reach Binance.
var NET = { MS: 20000, until: {} };
function netErr(status) { var e = new Error('HTTP ' + status); e.status = status; return e; }
function netHost(url) { var m = /^https?:\/\/([^\/?#:]+)/i.exec(String(url)); return m ? m[1].toLowerCase() : ''; }
function netWait(url) { return Math.max(0, (NET.until[netHost(url)] || 0) - Date.now()); }
function netNote(host, r) {
    if ((r.status !== 429 && r.status !== 418) || !/(^|\.)binance\.com$/.test(host)) return;
    var ra = r.headers && r.headers.get ? +r.headers.get('retry-after') : 0;      // seconds, when the browser may read it
    var ms = ra > 0 ? ra * 1000 : r.status === 418 ? 120000 : 30000;
    NET.until[host] = Math.max(NET.until[host] || 0, Date.now() + Math.min(ms, 3 * 86400000));
}
function netFetch(url, opt, read, ms) {
    var host = netHost(url);
    if (netWait(url) > 0) return Promise.reject(netErr(429));
    var extCtl = opt && opt._ctl, ctl = extCtl || (typeof AbortController === 'function' ? new AbortController() : null), o = Object.assign({}, opt || {});
    delete o._ctl;
    if (ctl) o.signal = ctl.signal;
    return new Promise(function (res, rej) {
        var timer = setTimeout(function () { if (ctl) ctl.abort(); rej(new Error('timeout')); }, ms || NET.MS);
        var done = function (fn) { return function (v) { clearTimeout(timer); fn(v); }; };
        fetch(url, o).then(function (r) { netNote(host, r); return read ? read(r) : r; }).then(done(res), done(rej));
    });
}
// the usual case: a JSON answer, any status but 2xx is an error ('HTTP 451': the message is what callers test)
function netJson(url, opt, ms) {
    return netFetch(url, opt, function (r) { if (!r.ok) throw netErr(r.status); return r.json(); }, ms);
}
// The same GET asked by two features at the same moment shares one request: opening a coin with the OI pane and the
// predicted liquidation map both on asked Binance for the same 500 hours of OI twice. The answer is kept for `keep` ms
// (a few seconds at most) for an asker that comes right after; a failure is not kept. Callers must not change it.
var NET_SHARED = {};
function netShared(url, keep) {
    var now = Date.now(), e = NET_SHARED[url];
    if (e && (!e.at || now - e.at < keep)) return e.p;
    Object.keys(NET_SHARED).forEach(function (k) { var x = NET_SHARED[k]; if (x.at && now - x.at >= 60000) delete NET_SHARED[k]; });
    var ent = { at: 0, p: null };
    ent.p = netJson(url).then(function (v) { ent.at = Date.now(); return v; }, function (err) { if (NET_SHARED[url] === ent) delete NET_SHARED[url]; throw err; });
    NET_SHARED[url] = ent;
    return ent.p;
}
// The chart's own candles of `sym` on `iv`, the last `count` of them, when they are the exchange's live ones (not the
// cached copy, not a replay, brought up to date within the last minute), with none missing and the last one the candle forming now: then they are exactly what a
// request for the last `count` candles would answer, and a feature that needs them (Sell Climax's 1,500 hours, the
// liquidation map's 500) takes these instead of downloading them again. null otherwise.
// closed: only the closed ones will be used. They are final once the candle forming now is among the candles, so the
// cached copy (drawn while the exchange's answer is on its way) serves too.
function liveBars(sym, iv, count, closed) {
    var n = candles.length, sec = SEC[iv], now = Date.now() / 1000;
    if (loadedKey !== sym + '|' + iv || !sec || sec > 86400 || rpActive() || n < count || count < 1) return null;
    if (!closed && (provisional || Date.now() - freshAt > 60000)) return null;
    var last = candles[n - 1];
    if (last.time > now || last.time + sec <= now || last.time - candles[n - count].time !== (count - 1) * sec) return null;
    return candles.slice(n - count);
}
// ---- Hyperliquid: exact coin names ("kPEPE", "xyz:TSLA") behind the upper-case keys, candles, one socket ----------
var hlCoins = {};
function hlKey(coin) { return 'HL-' + String(coin).split(':').map(function (p) { return p.toUpperCase().replace(/[^A-Z0-9]/g, ''); }).join('-'); }
function hlGuess(key) { var p = key.slice(3).split('-'); return p.length > 1 ? p[0].toLowerCase() + ':' + p.slice(1).join('-') : p[0]; }
function hlPost(body) {
    return netJson(HL_INFO, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
// The market's list (meta, tens of KB) is asked once at a time per market: opening a coin needs its name in 3-4 places at
// once (title, candles, 24h figures, summary strip) and each used to post its own request. A coin the list does not
// have is not asked about again for 10 minutes (it was asked on every call).
var hlMeta = {}, hlMiss = {};
function hlCoin(key) {
    if (hlCoins[key]) return Promise.resolve(hlCoins[key]);
    var guess = hlGuess(key), dex = guess.indexOf(':') > 0 ? guess.split(':')[0] : '';
    if (Date.now() - (hlMiss[key] || 0) < 600000) return Promise.resolve(guess);
    var p = hlMeta[dex] || (hlMeta[dex] = hlPost(dex ? { type: 'meta', dex: dex } : { type: 'meta' }).then(function (m) {
        delete hlMeta[dex];
        ((m && m.universe) || []).forEach(function (a) { if (a && a.name) hlCoins[hlKey(a.name)] = a.name; });
        return true;
    }, function () { delete hlMeta[dex]; return false; }));
    return p.then(function (listed) {
        if (hlCoins[key]) return hlCoins[key];
        if (listed) hlMiss[key] = Date.now();
        return guess;
    });
}
function symLabel(sym) {
    var v = venueOf(sym);
    return v === 'hl' ? (hlCoins[sym] || hlGuess(sym)) + ' · HL' : sym;
}
// Candles of any venue, as Binance-shaped rows (parseRows reads them all the same). q: { limit, endTime, startTime }.
// Hyperliquid has no taker-buy volume: half the volume, so delta and CVD read flat rather than wrong.
// Candles from Binance. In the app, the page can be holding a connection that died without a word while the app was in the
// background: the browser sends the request over it, waits exactly 10 s for a sign of life (Chromium's HTTP/2 ping) and
// only then makes a new connection, the chart standing still meanwhile. A request that takes longer than they usually do
// here is therefore asked for a second time through the app, which has its own connections; the first answer counts.
function klJson(url) {
    var at = Date.now(), B = window.AndroidBridge, ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var first = netJson(url, ctl ? { _ctl: ctl } : null);
    if (!(B && typeof B.pubGet === 'function' && CF && CF.viaApp)) {
        return first.then(function (v) { klPace.note(Date.now() - at); return v; });
    }
    return new Promise(function (res, rej) {
        var over = false, err = null, second = false;
        function done(v, fromFirst) {
            if (over) return;
            over = true; clearTimeout(t);
            if (fromFirst) klPace.note(Date.now() - at);
            else if (ctl) try { ctl.abort(); } catch (e) { /* ignore */ }
            res(v);
        }
        var t = setTimeout(function () {
            if (netWait(url) > 0) return;                             // Binance asked to wait
            second = true;
            CF.viaApp(url).then(function (v) { done(v, false); }, function () { second = false; if (err && !over) { over = true; rej(err); } });
        }, klPace.wait(1500, 800, 3000));
        first.then(function (v) { done(v, true); }, function (e) { err = e; if (!second && !over) { over = true; clearTimeout(t); rej(e); } });
    });
}
function getKlines(sym, iv, q) {
    var v = venueOf(sym);
    if (v === 'bn') {
        var url = REST + '?symbol=' + encodeURIComponent(sym) + '&interval=' + iv + '&limit=' + q.limit + (q.endTime ? '&endTime=' + q.endTime : '') + (q.startTime ? '&startTime=' + q.startTime : '');
        // web.js asked for the first page while the scripts were loading: taken once, if it is this same request and recent;
        // if it failed on the way (its body too: web.js's time limit stops a body that stopped coming), this asks again
        // (a short request completing a cached copy goes first on a return visit: it leaves the early answer for the full page)
        var early = window.__cfEarly;
        if (early && early.url === url) window.__cfEarly = null;
        if (early && early.url === url && Date.now() - early.at < 10000) return early.p.then(function (r) { netNote(netHost(url), r); if (!r.ok) throw netErr(r.status); return r.json().catch(function () { return netJson(url); }); }, function () { return netJson(url); });
        return klJson(url);
    }
    if (!HL_IV[iv]) return Promise.reject(new Error('nointerval'));
    var end = q.endTime || Date.now(), start = q.startTime || end - q.limit * SEC[iv] * 1000;
    return hlCoin(sym).then(function (coin) {
        return hlPost({ type: 'candleSnapshot', req: { coin: coin, interval: iv, startTime: start, endTime: end } });
    }).then(function (a) {
        return (Array.isArray(a) ? a : []).map(function (c) { var vol = +c.v, qv = vol * +c.c; return [c.t, c.o, c.h, c.l, c.c, c.v, c.T, qv, c.n, vol / 2, qv / 2]; }).slice(-q.limit);
    });
}
var hl = { ws: null, subs: {}, gen: 0, delay: 1000, upAt: 0, timer: 0, ping: 0, lingerT: 0, open: false, opened: false };
function hlSend(method, s) { try { hl.ws.send(JSON.stringify({ method: method, subscription: s })); } catch (e) { /* socket gone */ } }
function hlSub(s, handler) {
    var k = JSON.stringify(s); hl.subs[k] = { s: s, h: handler };
    clearTimeout(hl.lingerT); hl.lingerT = 0;
    if (hl.open) hlSend('subscribe', s); else hlConnect();
}
// the last subscription gone: the socket stays a moment for the next coin's or interval's (see LINGER_MS)
function hlUnsub(s) {
    var k = JSON.stringify(s); if (!hl.subs[k]) return;
    delete hl.subs[k];
    if (hl.open) hlSend('unsubscribe', s);
    if (Object.keys(hl.subs).length) return;
    if (!hl.ws) { hlShutdown(true); return; }
    if (!hl.lingerT) hl.lingerT = setTimeout(function () { hl.lingerT = 0; if (!Object.keys(hl.subs).length) hlShutdown(true); }, LINGER_MS);
}
function hlConnect() {
    if (hl.ws || !active || !Object.keys(hl.subs).length) return;
    var gen = ++hl.gen, sock; hl.tryAt = Date.now();
    try { sock = new WebSocket(HL_WS); } catch (e) { hlRetry(); return; }
    hl.ws = sock;
    sock.onopen = function () {
        if (gen !== hl.gen) return;
        hl.hung = 0; sockPace.note(Date.now() - hl.tryAt);
        hl.open = true; hl.upAt = hl.lastMsg = Date.now();
        Object.keys(hl.subs).forEach(function (k) { hlSend('subscribe', hl.subs[k].s); });
        clearInterval(hl.ping);
        hl.ping = setInterval(function () { try { sock.send('{"method":"ping"}'); } catch (e) { /* closing */ } }, 30000);   // idle sockets are dropped after a minute
        if (hl.opened) resync(true);                                  // re-opened: fill in what was missed
        hl.opened = true;
    };
    sock.onmessage = function (e) {
        if (gen !== hl.gen) return;
        hl.lastMsg = Date.now();                                      // the pong to our 30 s ping counts
        var m; try { m = JSON.parse(e.data); } catch (err) { return; }
        if (!m || !m.data) return;
        Object.keys(hl.subs).forEach(function (k) { var x = hl.subs[k]; if (x && x.s.type === m.channel) { try { x.h(m.data); } catch (err2) { console.error(err2); } } });
    };
    sock.onclose = function () { if (gen !== hl.gen) return; hl.ws = null; hl.open = false; clearInterval(hl.ping); hlRetry(); };
    sock.onerror = function () { /* onclose follows */ };
}
function hlRetry() {
    clearTimeout(hl.timer);
    if (!active || !Object.keys(hl.subs).length) return;
    hl.timer = setTimeout(hlConnect, nextDelay(hl, 15000));
}
// the Hyperliquid socket answers our ping every 30 s: two missed answers and it is taken as dead (see Stream.watch)
function hlWatch(now) {
    if (hl.ws && !hl.open) { if (now - hl.tryAt >= connectMs(hl)) { hl.hung = (hl.hung || 0) + 1; hlShutdown(false); hlRetry(); } return; }
    if (hl.open && hl.ws && now - hl.lastMsg >= 70000) { hlShutdown(false); hlRetry(); }
}
// A page busy for seconds (a long load on a slow phone) runs this clock before the events that waited meanwhile, and a
// socket that had opened long ago was dropped as hung: time the page could not use does not count against an attempt.
// Nor does the time the book socket spends in the browser's queue: it opens one connection to a server at a time.
var netTickAt = 0;
function netWatch() {
    var now = Date.now(), lost = netTickAt ? now - netTickAt - 1000 : 0; netTickAt = now;
    if (lost > 1500) { streams.market.tryAt += lost; streams.pub.tryAt += lost; hl.tryAt += lost; spot.tryAt += lost; }
    if (streams.market.ws && !streams.market.open && streams.pub.ws && !streams.pub.open) streams.pub.tryAt = now;
    streams.market.watch(now); streams.pub.watch(now); hlWatch(now); spotWatch(now); pollWatch(now); keepPriceView();
}
// The live candles come over the market socket. While it does not deliver (not open yet, or open and silent), the newest
// candles are asked for over REST, which goes to another server: the chart moves on instead of standing still under
// "다시 연결하는 중". One small request (weight 1) every 2 s without a socket. With one open, a silence of 6 s is
// looked into; a quiet coin (the exchange has nothing new either) gets twice as long each time, up to 30 s, and keeps
// it, so a coin that trades now and then costs next to nothing. A socket that missed what REST brought twice in a row is
// replaced.
var POLL_AFTER_MS = 2500, POLL_QUIET_MS = 6000, POLL_MS = 2000;
var poll = { from: 0, heard: 0, at: 0, gap: POLL_MS, quiet: POLL_QUIET_MS, okAt: 0, busy: false, missed: 0 };
function pollReset() { poll.from = Date.now(); poll.heard = 0; poll.at = 0; poll.gap = POLL_MS; poll.quiet = POLL_QUIET_MS; poll.okAt = 0; poll.missed = 0; }
function pollWatch(now) {
    var up = streams.market.open;
    if (!klineName || klineHeld || provisional || !candles.length || rpActive() || loadedKey !== symbol + '|' + interval) return;
    if (up && now - Math.max(poll.heard, poll.from, streams.market.upAt || 0, poll.at) < (poll.missed ? POLL_MS : poll.quiet)) return;
    if (!up && now - Math.max(poll.heard, poll.from) < POLL_AFTER_MS) return;
    if (poll.busy || (!up && now - poll.at < poll.gap)) return;
    poll.busy = true; poll.at = now;
    var seq = loadSeq, my = klineSeq;
    getKlines(symbol, interval, { limit: 3 }).then(function (raw) {
        poll.busy = false;
        if (seq !== loadSeq || my !== klineSeq || !active || rpActive() || !Array.isArray(raw) || !raw.length || !candles.length) return;
        poll.okAt = Date.now();
        if (poll.heard > now) return;                                 // the socket spoke meanwhile: it is newer
        var news = false;
        if (Math.floor(raw[0][0] / 1000) > candles[candles.length - 1].time) { news = true; resync(true); }   // more candles behind than asked for
        else raw.forEach(function (k) {
            var c = candles[candles.length - 1], t = Math.floor(k[0] / 1000);
            if (t < c.time || (t === c.time && +k[5] <= c.volume)) return;
            news = true;
            applyKline({ t: k[0], o: k[1], h: k[2], l: k[3], c: k[4], v: k[5], q: k[7], n: k[8], V: k[9], Q: k[10] });
        });
        poll.gap = POLL_MS;
        if (!streams.market.open) { if (CF._strips) CF._strips.pollPx(); return; }
        if (!news) { poll.missed = 0; poll.quiet = Math.min(30000, poll.quiet * 2); return; }
        poll.quiet = POLL_QUIET_MS;
        if (++poll.missed >= 2) { poll.missed = 0; streams.market.shutdown(false); streams.market.retry(); }
    }, function () { poll.busy = false; poll.gap = Math.min(15000, poll.gap * 2); });
}
// The price range set by hand outlives the page: Android closes the chart's process in the background, and each time it
// was loaded again the zoom was gone.
var priceViewKept;
function keepPriceView() {
    if (!candles.length || rpActive() || document.hidden || loadedKey !== symbol + '|' + interval) return;
    var v = null;
    try {
        var ps = chart.priceScale('right', 0), o = ps.options(), r = o.autoScale ? null : ps.getVisibleRange();
        if (r && r.to > r.from) v = { k: loadedKey, m: o.mode, lo: r.from, hi: r.to };
    } catch (e) { return; }
    var txt = JSON.stringify(v);
    if (txt !== priceViewKept) { priceViewKept = txt; LS.set('priceView', v); }
}
var priceViewTried = false;
function restorePriceView() {
    if (priceViewTried) return; priceViewTried = true;
    var v = LS.get('priceView', null), c = candles.length ? candles[candles.length - 1].close : 0;
    if (!v || v.k !== loadedKey || !(v.lo < c && c < v.hi)) return;     // the price has left it: auto-fit
    try {
        var ps = chart.priceScale('right', 0), log = v.m === LW.PriceScaleMode.Logarithmic;
        if (ps.options().mode !== v.m || v.m === LW.PriceScaleMode.Percentage) return;
        // on a log axis the engine reads a range back in prices but takes it in its own log numbers
        var eng = function (p) { return log ? Math.log(p + 0.0001) / Math.LN10 + 4 : p; };
        ps.setVisibleRange({ from: eng(v.lo), to: eng(v.hi) });
        var r = ps.getVisibleRange(), tol = (v.hi - v.lo) * 0.02;       // not what was asked for: auto-fit
        if (!r || !(Math.abs(r.from - v.lo) <= tol && Math.abs(r.to - v.hi) <= tol)) ps.applyOptions({ autoScale: true });
    } catch (e) { /* older engine */ }
    syncScaleBtns();
}
function hlShutdown(reset) {
    hl.gen++; clearTimeout(hl.timer); clearInterval(hl.ping); clearTimeout(hl.lingerT); hl.lingerT = 0; hl.open = false; if (reset) hl.opened = false;
    if (hl.ws) { try { hl.ws.close(); } catch (e) { /* ignore */ } hl.ws = null; }
}

function showLoading(on) { $('loading').className = on ? '' : 'hide'; }

// ---- Candle cache ----------------------------------------------------------------------------------------------------
// The last candles of each coin and interval seen on this device (IndexedDB cf_bars, never synced), so a coin, an
// interval or the chart opened again draws at once instead of after a round trip to the exchange. The exchange's
// candles always replace them a moment later; until then the header price is dimmed and nothing live (streams,
// order-flow features, older history, replay) starts on the copy.
var BC = { F: 10, ROWS: 1500, MAX: 24, STALE: 1000, p: null, lastKey: '', lastAt: 0 };
function bcDb() {
    if (BC.p) return BC.p;
    BC.p = new Promise(function (res, rej) {
        if (!window.indexedDB) { BC.p = null; rej(new Error('no indexedDB')); return; }
        var r = indexedDB.open('cf_bars', 1);
        r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains('b')) r.result.createObjectStore('b'); };
        r.onsuccess = function () { var d = r.result; d.onversionchange = function () { d.close(); BC.p = null; }; d.onclose = function () { BC.p = null; }; res(d); };
        r.onerror = r.onblocked = function () { BC.p = null; rej(r.error || new Error('blocked')); };
    });
    return BC.p;
}
function bcGet(key) {
    return bcDb().then(function (db) {
        return new Promise(function (res) {
            var q = db.transaction('b').objectStore('b').get(key);
            q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); };
        });
    }).catch(function () { return null; });
}
// rows <-> one Float64Array of time, open, high, low, close, volume, buy, qv, qb, n per candle (copied in a few ms
// and stored without JSON)
function bcPack(rows) {
    var F = BC.F, a = new Float64Array(rows.length * F);
    for (var i = 0, o = 0; i < rows.length; i++, o += F) {
        var c = rows[i];
        a[o] = c.time; a[o + 1] = c.open; a[o + 2] = c.high; a[o + 3] = c.low; a[o + 4] = c.close;
        a[o + 5] = c.volume; a[o + 6] = c.buy; a[o + 7] = c.qv; a[o + 8] = c.qb; a[o + 9] = c.n;
    }
    return a;
}
function bcRows(a) {
    var F = BC.F, out = new Array(a.length / F);
    for (var i = 0, o = 0; i < out.length; i++, o += F) {
        out[i] = { time: a[o], open: a[o + 1], high: a[o + 2], low: a[o + 3], close: a[o + 4], volume: a[o + 5], buy: a[o + 6], qv: a[o + 7], qb: a[o + 8], n: a[o + 9] };
    }
    return out;
}
// the candles on screen, if they are the exchange's (not a copy, not a replay); the newest MAX entries are kept
function bcSave() {
    if (!loadedKey || provisional || rpActive() || candles.length < 30) return;
    // the app going to the background and back again, or a switch right after a load: the copy from seconds ago is
    // enough (one write of about 120 KB less to the phone's storage each time)
    if (loadedKey === BC.lastKey && Date.now() - BC.lastAt < 30000) return;
    BC.lastKey = loadedKey; BC.lastAt = Date.now();
    bcPut(loadedKey, candles.slice(-BC.ROWS), precision);
}
function bcPut(key, rows, dec) { bcWrite(key, { t: Date.now(), dec: dec, a: bcPack(rows) }, false); }
// behind: a prefetched copy. It never pushes out what the user opened: it keeps its place in the order, or takes a
// free place at the end, or is not kept when every place is taken.
function bcWrite(key, rec, behind) {
    bcDb().then(function (db) {
        var tx = db.transaction('b', 'readwrite'), st = tx.objectStore('b'), q = st.get('_idx');
        q.onsuccess = function () {
            var idx = Array.isArray(q.result) ? q.result : [], at = idx.indexOf(key);
            if (behind) {
                if (at < 0) { if (idx.length >= BC.MAX) return; idx.push(key); }
            } else {
                if (at >= 0) idx.splice(at, 1);
                idx.unshift(key);
                idx.splice(BC.MAX).forEach(function (k) { st.delete(k); });
            }
            st.put(rec, key); st.put(idx, '_idx');
        };
    }).catch(function () { /* no storage: nothing to keep */ });
}
// the exchange's answer straight into the stored form, without the candle objects a chart needs (a prefetch only
// stores it): one typed array filled in one pass
function bcPackRaw(raw) {
    var F = BC.F, a = new Float64Array(raw.length * F);
    for (var i = 0, o = 0; i < raw.length; i++, o += F) {
        var k = raw[i];
        a[o] = Math.floor(k[0] / 1000); a[o + 1] = +k[1]; a[o + 2] = +k[2]; a[o + 3] = +k[3]; a[o + 4] = +k[4];
        a[o + 5] = +k[5]; a[o + 6] = +k[9]; a[o + 7] = +k[7]; a[o + 8] = +k[10]; a[o + 9] = +k[8];
    }
    return a;
}
// after a load, once the first frames are drawn
var bcTimer = 0;
function bcSaveSoon(seq) {
    clearTimeout(bcTimer);
    bcTimer = setTimeout(function () { bcTimer = 0; if (seq === loadSeq) bcSave(); }, 2000);
}
// ---- Prefetch: the coins likely to be opened next, at this interval ---------------------------------------------------
// A few seconds after a chart has loaded and nothing else is happening, the coins seen lately and the first ones of the
// watchlist get their candles at the current interval into the cache, one request at a time, so the first switch to them
// is instant too. Only what the cache lacks: a coin with a copy it can still draw is not asked again (the exchange's
// answer replaces any copy on opening anyway), so after the first time a chart opens with no prefetch at all. A coin
// tried at most once in 10 minutes, none when the browser asks to save data or the battery is low and not charging,
// stops on any switch or when the app is hidden. The requests go back to back, about 4 s after the load's own
// request, so the phone's radio is still awake from it and goes to sleep again as soon as they are done.
var PF = { MAX: 4, EVERY: 600000, WAIT: 4000, t: 0, at: {} };
function prefetchSoon(seq) {
    clearTimeout(PF.t);
    PF.t = setTimeout(function () { PF.t = 0; prefetch(seq); }, PF.WAIT);
}
function prefetch(seq) {
    var net = navigator.connection;
    if (net && (net.saveData || /2g/.test(net.effectiveType || ''))) return;
    var iv = interval, live = function () { return seq === loadSeq && active && !document.hidden && !provisional && !rpActive(); };
    if (!live()) return;
    var batt = navigator.getBattery ? navigator.getBattery().catch(function () { return null; }) : Promise.resolve(null);
    batt.then(function (b) {
        if (b && !b.charging && b.level <= 0.2) return false;           // low battery: only what the user opens
        return bcGet('_idx');
    }).then(function (idx) {
        if (idx === false || !live()) return;
        var want = [], seen = {}; seen[symbol] = 1;
        var add = function (s) { if (s && !seen[s] && want.length < PF.MAX) { seen[s] = 1; want.push(s); } };
        (Array.isArray(idx) ? idx : []).forEach(function (k) { add(String(k).split('|')[0]); });
        watchList().forEach(add);
        var i = 0;
        (function next() {
            if (!live() || i >= want.length) return;
            var sym = want[i++], key = sym + '|' + iv;
            if (Date.now() - (PF.at[key] || 0) < PF.EVERY) { next(); return; }
            PF.at[key] = Date.now();
            bcGet(key).then(function (e) {
                // a copy the chart would still draw (half the age limit, so it is not one about to expire)
                if (e && (Date.now() - e.t) / 1000 < curSec() * BC.STALE / 2) return null;
                return getKlines(sym, iv, { limit: PAGE }).then(function (raw) {
                    if (Array.isArray(raw) && raw.length >= 30) bcWrite(key, { t: Date.now(), dec: rawDec(raw), a: bcPackRaw(raw) }, true);
                });
            }).catch(function () { /* the next load tries again */ }).then(next);
        })();
    });
}
function setProvisional(on) {
    if (provisional === on) return;
    provisional = on;
    var tp = $('top_price'); if (tp) tp.classList.toggle('stale', on);
}
// stays on the empty chart (a toast would leave it blank with no reason); empty text hides it
// retry: a "다시 시도" button in the box (the box replaces the toast: both at once said the same thing twice)
var loadRetryable = false;
function showLoadError(text, retry) {
    var e = $('load_err'); loadRetryable = !!(text && retry);
    e.textContent = text || ''; e.className = text ? 'show' : '';
    if (loadRetryable) {
        var b = document.createElement('button'); b.textContent = '다시 시도';
        b.onclick = function () { showLoadError(''); reload(false); };
        e.appendChild(b);
    }
}

// nothing to draw: empty every series (Heikin-Ashi keeps its own bars) and the header price
function clearChart() {
    loadedKey = ''; setProvisional(false);
    lastPriceTxt = ''; lastPriceDir = '';
    try { candles = []; haBars = []; D = newD(); computeAllInd(); setAllData(); DR.redraw(); scheduleLegend(); } catch (err) { console.error(err); }
    var tp = $('top_price'); if (tp) { tp.textContent = ''; tp.classList.remove('up', 'down'); }
}

// Draw a fresh set of candles (a new coin or interval, or the exchange's answer after the cached ones).
// keepView: cached candles of the same coin and interval are already on screen; the user may have zoomed or scrolled
// in the moment between, so their zoom and scroll stay and only a view at the latest candle follows the new ones.
function paintRows(rows, dec, keepView) {
    var ts = chart.timeScale(), r = keepView && ts.getVisibleLogicalRange(), atEdge = !r || r.to >= candles.length - 2 || rows.length - candles.length + r.to < 10;   // scrolled back past the new candles
    candles = rows; setPrecision(dec); loadedKey = symbol + '|' + interval;
    axisHighW = 0; lastInsetAw = 0;
    D = newD();
    computeAllInd(); if (chartType === 'ha') toHA();
    setAllData();
    var n = candles.length;
    if (!keepView) {
        // every pane fits itself again on a new coin or interval: a range stretched by hand on the old one (82,000-85,000
        // for a coin at 0.004, or an OI pane zoomed for 15m data) showed the new data off-screen or blown up
        autoFitAll();
        // the user's zoom; the first time ~64 candles across, like exchange apps
        ts.applyOptions({ barSpacing: savedBarSpacing() || Math.max(3.5, Math.min(10, ts.width() / 64)) });
        restorePriceView();
    }
    showLoading(false);
    if (atEdge) ts.scrollToRealTime();
    scheduleLegend(); DR.redraw();
    showPrice(candles[n - 1].close, 0);
}

// The exchange's candles for the cached copy on screen. A copy from minutes ago differs only in its last few candles:
// those go in the way live ticks do (each indicator moves one point), and the full rebuild, one more 80-130 ms stall on a
// phone right after the first, only happens when more changed. Closed candles that differ (another source) rebuild too.
function mergeTail(rows, dec) {
    var n = candles.length, m = rows.length, k = -1, i;
    if (n < 3 || m < 3 || Math.max(0, Math.min(8, dec)) !== precision || chartType === 'ha') return false;
    var last = candles[n - 1].time;
    for (i = m - 1; i >= m - 6 && i >= 0; i--) if (rows[i].time === last) { k = i; break; }
    if (k < 2) return false;
    for (i = 1; i <= 2; i++) {
        var a = candles[n - 1 - i], b = rows[k - i];
        if (a.time !== b.time || a.open !== b.open || a.high !== b.high || a.low !== b.low || a.close !== b.close || a.volume !== b.volume) return false;
    }
    for (i = k; i < m; i++) {
        if (i === k) candles[n - 1] = rows[i]; else candles.push(rows[i]);
        pushLast();
    }
    showLoading(false); scheduleLegend(); if (m - 1 > k) { reportClose(); updateCountdown(); DR.redraw(); }
    showPrice(candles[candles.length - 1].close, 0);
    return true;
}
// The exchange's latest candles (a short answer) after a cached copy on screen: they continue it when the copy's last
// candle is among them and every closed candle both have is the same; false leaves everything as it was (the full page
// is asked for then). A few new candles go in like live ticks (mergeTail), more in one rebuild that keeps the view.
var TAIL_MAX = 500, TAIL_WAIT_MS = 300;
function joinTail(rows, dec) {
    var n = candles.length, m = rows.length, k = -1, i;
    if (n < 30 || m < 3 || Math.max(0, Math.min(8, dec)) > precision) return false;   // a finer price than the copy's: start over
    var last = candles[n - 1].time;
    for (i = 0; i < m; i++) if (rows[i].time === last) { k = i; break; }
    if (k < 2) return false;
    for (i = 1; i <= k; i++) {
        var a = candles[n - 1 - i], b = rows[k - i];
        if (!a || a.time !== b.time || a.open !== b.open || a.high !== b.high || a.low !== b.low || a.close !== b.close || a.volume !== b.volume) return false;
    }
    if (mergeTail(rows, precision)) return true;
    paintRows(candles.slice(0, n - 1).concat(rows.slice(k)), precision, true);
    return true;
}

// A load that failed with candles on screen (the cached copy, or a gap being filled) left the chart without its live
// candles until the user pressed 다시 시도, under a "다시 연결하는 중" that nothing was working on. It is asked again by itself
// after 3 s, then 6, 12 ... 30 s, for as long as the chart is on screen (off screen, setActive starts over).
var reloadFails = 0, reloadT = 0;
function reloadLater() {
    clearTimeout(reloadT);
    reloadT = setTimeout(function () { reloadT = 0; if (!active || !reloadFails) return; if (rpActive()) reloadLater(); else reload(false); }, Math.min(3000 * Math.pow(2, reloadFails++), 30000));
}
function reload(symbolChanged, refit) {
    clearTimeout(reloadT); reloadT = 0;
    if (symbolChanged !== false || loadedKey !== symbol + '|' + interval) reloadFails = 0;
    var seq = ++loadSeq, key = symbol + '|' + interval, fresh = false;
    showLoadError('');
    // asking again for the copy on screen (back from the background, or 다시 시도 after a failure): it stays dimmed and
    // where it is, with no loading screen over it, until the exchange answers
    var again = (provisional || reloadFails > 0) && loadedKey === key;
    if (loadedKey && loadedKey !== key && !provisional) bcSave();   // the coin we leave, as it is now (live candles included)
    // Another coin's (or interval's) cached copy on screen stays marked as a copy until this one's candles replace it: it
    // was marked live here, and leaving the app in that moment stored the old copy as fresh exchange candles.
    unsubKline(); stopFeatures(symbolChanged !== false); noMoreOlder = false; loadingOlder = false; vpTrailStop();
    if (symbolChanged !== false) { lastPriceTxt = ''; lastPriceDir = ''; var tp = $('top_price'); if (tp) { tp.textContent = ''; tp.classList.remove('up', 'down'); } }
    if (!again) showLoading(true);
    crossTime = null; pinch = null;
    if (closeReported) { closeReported = ''; bridge('candleClose', ''); }     // the header hides it until the data is in
    // seen before: the cached candles go on screen at once (usually long before the network answers) and the
    // exchange's candles replace them when they come. Too old a copy would only jump: it waits for the network.
    // A copy a few hundred candles old or less is completed instead: only the candles since it was saved are asked for
    // (a switch between coins downloaded all 1,500 again each time, about 180 KB, where 10-60 rows were missing).
    // The store gets TAIL_WAIT_MS to answer before the full request goes anyway, as it did before.
    if (active && !rpActive() && (venueOf(symbol) !== 'hl' || HL_IV[interval])) { subscribeKline(); klineHeld = {}; }
    var asked = false;
    function done() {
        reloadFails = 0; freshAt = Date.now();
        setProvisional(false);
        if (active && !klineName && !klineHl) subscribeKline(); else releaseKline();
        syncFeatures();
        bcSaveSoon(seq); prefetchSoon(seq);
    }
    function full() {
        if (asked || seq !== loadSeq) return;
        asked = true;
        loadFull();
    }
    if (loadedKey !== key) {
        var waitT = setTimeout(full, TAIL_WAIT_MS);
        bcGet(key).then(function (e) {
            clearTimeout(waitT);
            if (seq !== loadSeq) return;
            if (fresh || !e || !e.a || e.a.length < BC.F * 30 || (Date.now() - e.t) / 1000 > curSec() * BC.STALE) { full(); return; }
            // marked as the cached copy before it is drawn: the modules that follow the data hear of it while it is drawn
            // (Sell Climax on 1h took a copy from an hour before for the exchange's candles and downloaded the same 1,500
            // hours the tail request below was about to complete)
            setProvisional(true);
            try { paintRows(bcRows(e.a), e.dec, false); } catch (err) { console.error(err); setProvisional(false); full(); return; }
            if (asked) return;
            var missed = Math.ceil((Date.now() / 1000 - candles[candles.length - 1].time) / curSec());
            if (venueOf(symbol) !== 'bn' || interval === '1M' || !(missed >= 0) || missed > TAIL_MAX) { full(); return; }
            asked = true;
            getKlines(symbol, interval, { limit: Math.max(10, missed + 3) }).then(function (raw) {
                if (seq !== loadSeq) return;
                var res = Array.isArray(raw) && raw.length ? parseRows(raw) : null;
                if (!res || !provisional || loadedKey !== key || !joinTail(res.rows, res.dec)) { asked = false; full(); return; }
                fresh = true;
                showLoadError('');
                done();
            }, function () { if (seq === loadSeq) { asked = false; full(); } });
        });
    } else full();
    function loadFull() {
        getKlines(symbol, interval, { limit: PAGE })
            .then(function (raw) {
                if (seq !== loadSeq) return;
                fresh = true;
                if (!Array.isArray(raw) || !raw.length) throw new Error('empty');
                showLoadError('');
                var res = parseRows(raw), keep = loadedKey === key && !refit;
                // the same coin and interval again (a retry, the app back after long): the zoom stays as it was set
                var stale = !provisional;
                if (!(keep && mergeTail(res.rows, res.dec))) paintRows(res.rows, res.dec, keep);
                if (keep && stale) refitLowerPanes();                // CVD and OI moved on meanwhile (see refitLowerPanes)
                done();
            })
            .catch(function (e) {
                if (seq !== loadSeq) return;
                fresh = true;
                showLoading(false);
                var why = e && e.message || '';
                // the candles on screen are another coin's (or interval's): never leave them under this name. A failed retry of
                // the same coin and interval keeps what is there.
                if (loadedKey !== symbol + '|' + interval || why === 'nointerval') clearChart();
                if (!candles.length) unsubKline();
                if (why === 'nointerval') {
                    showLoadError('Hyperliquid는 ' + interval + ' 봉을 제공하지 않아요. 다른 시간 단위를 골라 주세요.');
                    return;
                }
                // the old candles are still on screen (a failed retry of the same coin): a toast is enough
                if (candles.length) {
                    showLoadError('');
                    if (!reloadFails) toast('차트를 불러오지 못했어요', '다시 시도', function () { reload(false); });   // once: the retries are quiet
                    reloadLater(); return;
                }
                if (why === 'empty') { showLoadError('이 종목은 아직 ' + intervalLabel(interval) + ' 차트 데이터가 없어요.', true); return; }
                // a blocked browser may not even see the status (no CORS headers on the refusal), so the plain failure mentions it too
                showLoadError(/451/.test(why) ? '이 지역에서는 Binance 차트를 볼 수 없어요.'
                    : '차트를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.' + (venueOf(symbol) === 'hl' ? '' : ' 미국 등 일부 지역에서는 Binance 차트를 볼 수 없어요.'), true);
            });
    }
}

// Older history for the empty space on the left. Zoomed far out that can be thousands of candles, so the pages it
// takes (consecutive time windows of PAGE candles, up to 4) are requested together and merged in one rebuild, and when
// the view still is not filled the next batch follows at once instead of waiting for the next touch.
function loadOlder() {
    if (rpActive()) return;                                          // replay: the history is fixed
    if (provisional || loadingOlder || noMoreOlder || !candles.length || candles.length >= MAX_BARS) return;
    // the last coin's candles while this one's are on their way: this coin's older pages went before the last coin's
    // first candle (and a coin listed later set noMoreOlder, which then held for this coin's own candles)
    if (loadedKey !== symbol + '|' + interval) return;
    var r = chart.timeScale().getVisibleLogicalRange(); if (!r) return;
    var want = Math.max(1, Math.max(25, (r.to - r.from) * 0.25) - r.from + PAGE / 2);
    var pages = interval === '1M' ? 1 : Math.max(1, Math.min(4, Math.ceil(want / PAGE), Math.ceil((MAX_BARS - candles.length) / PAGE)));
    var seq = loadSeq, first0 = candles[0].time, end = first0 * 1000 - 1, span = PAGE * curSec() * 1000, reqs = [];
    for (var i = 0; i < pages; i++) {
        reqs.push(getKlines(symbol, interval, { limit: PAGE, endTime: end - i * span, startTime: pages > 1 ? end - (i + 1) * span + 1 : 0 }).catch(function () { return null; }));
    }
    loadingOlder = true;
    var more = false;
    Promise.all(reqs)
        .then(function (pagesRaw) {
            // the candles were replaced or trimmed meanwhile: these pages no longer end where they begin
            if (seq !== loadSeq || !candles.length || rpActive() || candles[0].time !== first0) return;
            var chunks = [], rows = [], first = candles[0].time, anyErr = false;
            for (var p = 0; p < pagesRaw.length; p++) {                               // walk contiguously from newest older page so a failed page never splices a gap
                var raw = pagesRaw[p];
                if (raw === null) { anyErr = true; break; }
                if (Array.isArray(raw) && raw.length) {
                    chunks.push(parseRows(raw).rows);
                    if (pages === 1 && raw.length < PAGE) noMoreOlder = true;
                } else {
                    noMoreOlder = true;
                    break;
                }
            }
            for (var ci = chunks.length - 1; ci >= 0; ci--) rows = rows.concat(chunks[ci]);
            rows = rows.filter(function (c, k) { return c.time < first && (k === 0 || c.time > rows[k - 1].time); });
            if (!rows.length) { if (!anyErr) noMoreOlder = true; return; }
            if (rows.length + candles.length > MAX_BARS) rows = rows.slice(rows.length + candles.length - MAX_BARS);
            var added = rows.length, range = chart.timeScale().getVisibleLogicalRange();
            candles = rows.concat(candles);
            D = newD();
            computeAllInd(); if (chartType === 'ha') toHA();
            setAllData();
            if (range) chart.timeScale().setVisibleLogicalRange({ from: range.from + added, to: range.to + added });   // keep the view where it was
            DR.redraw();
            more = true;
        })
        .catch(function () { /* try again on the next scroll */ })
        .then(function () {
            if (seq !== loadSeq) return;
            loadingOlder = false;
            var now = more && chart.timeScale().getVisibleLogicalRange();
            if (now && needOlder(now)) loadOlder();
        });
}

// One websocket per Binance endpoint (market data / public book data). Features subscribe to the streams they need;
// a stream with no subscribers holds no connection, and everything pauses while the chart is not visible.
// Binance closes a connection that sends more than 10 messages a second (and bans an IP that keeps doing it). Each
// subscription used to go as its own message, so the 시세 줄 taking its 8-20 coins at once on an open socket (turned on,
// a new ranking), or a profile turning on several features, went over and lost the socket.
// Changes now wait for the end of the moment (FLUSH_MS apart at most) and go as one UNSUBSCRIBE and one SUBSCRIBE of
// what changed; a stream dropped and taken again meanwhile is not sent at all.
var FLUSH_MS = 250;
// Reconnect back-off. The delay used to start over at 1 s the moment a socket opened, so a server that takes the
// connection and drops it again at once (refusing what was sent, a node being restarted, a captive portal) was
// reconnected to every second, for as long as the chart stayed open. It now starts over only once a connection has
// stayed up for STABLE_MS (Binance's 24-hour cut-off still reconnects after 1 s).
var STABLE_MS = 30000;
function nextDelay(o, cap) {
    if (o.upAt && Date.now() - o.upAt >= STABLE_MS) o.delay = 1000;
    o.upAt = 0;
    var d = o.delay || 1000; o.delay = Math.min(d * 2, cap); return d;
}
// "Close the order being put together ms after it began" (aggTrades of one market order share a time and a side): the
// trade-size counter cleared and set a timer for every new order, so a busy market (50 trades
// a second) cost a clearTimeout and a setTimeout per trade. One timer now stays armed; firing on an order that began
// later, it waits out only what is left of that order's time. begin() when an order starts, cancel() to stop.
function orderTimer(ms, flush) {
    var t = 0, at = 0;
    function fire() { t = 0; var left = at + ms - Date.now(); if (left > 0) t = setTimeout(fire, left); else flush(); }
    return {
        begin: function () { at = Date.now(); if (!t) t = setTimeout(fire, ms); },
        cancel: function () { clearTimeout(t); t = 0; }
    };
}
// A connection attempt can hang too (its packets lost while the phone's network was waking up): the system waits up to
// two minutes, and the browser starts no second one to the same server meanwhile. An attempt is given the time
// connections usually take here (see Pace), at least 2.5 s and 4 s while nothing is known, twice as long after each one
// that did not open, up to 15 s, so a line that is only slow gets through.
function connectMs(o) { return Math.min(15000, sockPace.wait(4000, 2500, 8000) * Math.pow(2, o.hung || 0)); }
// How long something usually takes on this network, and from it how long to wait before it counts as lost: the smoothed
// time plus four times its deviation, TCP's own rule (RFC 6298).
function Pace() { this.s = 0; this.v = 0; }
Pace.prototype.note = function (ms) {
    if (!(ms > 0)) return;
    if (!this.s) { this.s = ms; this.v = ms / 2; } else { this.v = 0.75 * this.v + 0.25 * Math.abs(this.s - ms); this.s = 0.875 * this.s + 0.125 * ms; }
};
Pace.prototype.wait = function (first, min, max) { return this.s ? Math.max(min, Math.min(max, this.s + 4 * this.v)) : first; };
var sockPace = new Pace(), klPace = new Pace();
function Stream(path) { this.path = path; this.ws = null; this.subs = {}; this.gen = 0; this.delay = 1000; this.timer = null; this.open = false; this.opened = false; this.hooks = []; this.live = {}; this.flushT = 0; this.flushAt = 0; this.lingerT = 0; }
Stream.prototype.names = function () { return Object.keys(this.subs); };
Stream.prototype.connect = function () {
    if (this.ws || !active || !this.names().length) return;
    var self = this, gen = ++this.gen, sock; this.tryAt = Date.now();
    try { sock = new WebSocket('wss://fstream.binance.com/' + this.path); } catch (e) { this.retry(); return; }
    this.ws = sock;
    sock.onopen = function () {
        if (gen !== self.gen) return;
        self.hung = 0; sockPace.note(Date.now() - self.tryAt);
        self.open = true; self.upAt = self.lastMsg = Date.now(); self.probeAt = 0;
        self.live = {}; clearTimeout(self.flushT); self.flushT = 0; self.flushAt = Date.now();
        var names = self.names();
        names.forEach(function (n) { self.live[n] = 1; });
        if (names.length) sock.send(JSON.stringify({ method: 'SUBSCRIBE', params: names, id: 1 }));
        if (self.opened) self.hooks.forEach(function (h) { try { h(); } catch (e) { console.error(e); } });   // re-opened: callers re-sync their data
        self.opened = true;
    };
    sock.onmessage = function (e) {
        if (gen !== self.gen) return;
        self.lastMsg = Date.now();
        var m; try { m = JSON.parse(e.data); } catch (err) { return; }
        var hs = m && m.stream && self.subs[m.stream];
        if (hs) for (var i = 0; i < hs.length; i++) { try { hs[i](m.data); } catch (err2) { console.error(err2); } }
    };
    sock.onclose = function () { if (gen !== self.gen) return; self.ws = null; self.open = false; self.retry(); };
    sock.onerror = function () { /* onclose follows */ };
};
Stream.prototype.retry = function () {
    var self = this; clearTimeout(this.timer);
    if (!active || !this.names().length) return;
    this.timer = setTimeout(function () { self.connect(); }, nextDelay(this, 15000));
};
// A connection can die without a close event (the phone moving from Wi-Fi to mobile data, a router forgetting it): the
// chart then sat on its last price, frozen and with no "연결 끊김" pill (the socket still read as open), until the system
// gave up on it many minutes later. A socket silent for QUIET_MS is asked a question (LIST_SUBSCRIPTIONS, any answer
// counts); no word within ANSWER_MS more and it is dropped and reconnected, the reconnect filling in what was missed.
// On a quiet market that costs one small message every 30 s. Checked from the 1-second clock, so it adds no wakeup.
var QUIET_MS = 30000, ANSWER_MS = 10000;
Stream.prototype.watch = function (now) {
    if (!this.ws) return;
    if (!this.open) { if (now - this.tryAt >= connectMs(this)) { this.hung = (this.hung || 0) + 1; this.shutdown(false); this.retry(); } return; }
    if (now - this.lastMsg < QUIET_MS) { this.probeAt = 0; return; }
    if (!this.probeAt) {
        this.probeAt = now;
        try { this.ws.send(JSON.stringify({ method: 'LIST_SUBSCRIPTIONS', id: 3 })); } catch (e) { /* socket gone */ }
    } else if (now - this.probeAt >= ANSWER_MS) {
        this.probeAt = 0; this.shutdown(false); this.retry();
    }
};
Stream.prototype.send = function (method, params) { try { this.ws.send(JSON.stringify({ method: method, params: params, id: 2 })); } catch (e) { /* socket gone */ } };
// what the server has (live) brought in line with what the features want (subs): at most two messages
Stream.prototype.flushSoon = function () {
    if (this.flushT || !this.open) return;
    var self = this;
    this.flushT = setTimeout(function () { self.flushT = 0; self.flush(); }, Math.max(0, this.flushAt + FLUSH_MS - Date.now()));
};
Stream.prototype.flush = function () {
    if (!this.open) return;
    var self = this, add = this.names().filter(function (n) { return !self.live[n]; }), drop = Object.keys(this.live).filter(function (n) { return !self.subs[n]; });
    this.flushAt = Date.now();
    if (drop.length) { this.send('UNSUBSCRIBE', drop); drop.forEach(function (n) { delete self.live[n]; }); }
    if (add.length) { this.send('SUBSCRIBE', add); add.forEach(function (n) { self.live[n] = 1; }); }
};
// several features can listen to one stream (the day change and the watchlist strip both read miniTicker): a handler is removed
// with unsub(name, handler); unsub(name) drops every listener
Stream.prototype.sub = function (name, handler) {
    var list = this.subs[name];
    if (!list) list = this.subs[name] = [];
    if (list.indexOf(handler) < 0) list.push(handler);
    clearTimeout(this.lingerT); this.lingerT = 0;
    if (this.open) this.flushSoon(); else this.connect();
};
// A coin or interval switch drops every stream (the candles' kline, the features') and takes the new ones a moment
// later, once the candles are in. The socket was closed at the first moment and a new one opened at the second: a fresh
// TCP + TLS handshake to Binance for each switch, and live data that much later. With nothing left, the socket now stays
// LINGER_MS (unsubscribed, so silent) for streams that follow, and closes then if none came.
var LINGER_MS = 5000;
Stream.prototype.unsub = function (name, handler) {
    var list = this.subs[name]; if (!list) return;
    if (handler) { var i = list.indexOf(handler); if (i >= 0) list.splice(i, 1); if (list.length) return; }
    delete this.subs[name];
    if (this.names().length) { if (this.open) this.flushSoon(); return; }
    if (!this.ws) { this.shutdown(true); return; }
    if (this.open) this.flushSoon();
    var self = this;
    if (!this.lingerT) this.lingerT = setTimeout(function () { self.lingerT = 0; if (!self.names().length) self.shutdown(true); }, LINGER_MS);
};
Stream.prototype.shutdown = function (reset) {
    this.gen++; clearTimeout(this.timer); clearTimeout(this.flushT); this.flushT = 0; clearTimeout(this.lingerT); this.lingerT = 0; this.live = {}; this.open = false; if (reset) this.opened = false;
    if (this.ws) { try { this.ws.close(); } catch (e) { /* ignore */ } this.ws = null; }
};
var streams = { market: new Stream('market/stream'), pub: new Stream('public/stream') };
// ---- mark price stream: a Binance contract's funding rate, next funding time and mark / index price ---------------------
// The funding pane and the summary strip each polled premiumIndex every minute for these; the market socket pushes them
// every 3 s for one small subscription, and both users share it (one stream, one handler each). markLast gives the latest
// values of a coin to whoever starts after a message came.
var markSubs = {}, markNow = {};
function markSub(user, sym, cb) {
    markUnsub(user);
    if (!sym || venueOf(sym) !== 'bn') return;
    var name = sym.toLowerCase() + '@markPrice', fn = function (d) {
        if (!d || d.s !== sym) return;
        var v = { rate: +d.r, next: +d.T, mark: +d.p, index: +d.i, at: Date.now() };
        if (!isFinite(v.rate) || !(v.next > 0)) return;
        markNow[sym] = v;
        try { cb(v); } catch (e) { console.error(e); }
    };
    markSubs[user] = { name: name, fn: fn };
    streams.market.sub(name, fn);
}
function markUnsub(user) {
    var u = markSubs[user]; if (!u) return;
    delete markSubs[user];
    streams.market.unsub(u.name, u.fn);
}
// the latest values of a coin when younger than maxAge ms (the socket was up and pushing), else null
function markLast(sym, maxAge) { var v = markNow[sym]; return v && Date.now() - v.at < (maxAge || 15000) ? v : null; }
// back online: reconnect at once instead of waiting out the retry back-off, then fill in what was missed
// The app reports another network (Wi-Fi to mobile data): everything open belongs to the old one and is replaced at once.
window.netChanged = function () {
    sockPace = new Pace(); klPace = new Pace();
    if (!active) return;
    streams.market.shutdown(false); streams.pub.shutdown(false); hlShutdown(false);
    if (spot.ws) { try { spot.ws.close(); } catch (e) { /* gone */ } spot.ws = null; spotRetry(); }
    window.dispatchEvent(new Event('cfnet'));
    backOnline();
};
window.addEventListener('online', backOnline);
function backOnline() {
    if (!active) return;
    [streams.market, streams.pub].forEach(function (st) {
        if (st.ws && !st.open) st.shutdown(false);                    // an attempt begun without a network hangs: a new one now
        if (!st.ws && st.names().length) { clearTimeout(st.timer); st.delay = 1000; st.connect(); }
    });
    if (hl.ws && !hl.open) hlShutdown(false);
    if (!hl.ws && Object.keys(hl.subs).length) { clearTimeout(hl.timer); hl.delay = 1000; hlConnect(); }
    if (!spot.ws && spot.wsT && CVDSPOT.running) { clearTimeout(spot.wsT); spot.wsT = 0; spot.bo.delay = 1000; spotLive(ind.cvd && active && spotOn()); }
    if (provisional || (reloadFails && !rpActive())) reload(false);
    else if (candles.length) resync();
    else if (loadRetryable) { showLoadError(''); reload(false); }       // the first load failed offline: try again by itself
}
streams.market.hooks.push(function () { resync(true); });

// While candles load, their live stream is already on (it used to start only after they were in, a second round trip, and
// not at all while the request hung): the last message of each candle is kept (klineHeld) and goes in when they arrive.
// The cached copy's last candle, when it is still the forming one, moves at once.
var klineName = null, klineHl = null, klineSeq = 0, klineHeld = null;
function holdKline(k) {
    klineHeld[k.t] = k;
    var ts = Object.keys(klineHeld); if (ts.length > 3) delete klineHeld[Math.min.apply(null, ts.map(Number))];
    var n = candles.length;
    return n > 0 && loadedKey === symbol + '|' + interval && candles[n - 1].time === Math.floor(k.t / 1000);
}
function releaseKline() {
    clearTimeout(klineTimer); klineTimer = 0; klinePending = null;
    var held = klineHeld; klineHeld = null; if (!held) return;
    Object.keys(held).map(Number).sort(function (a, b) { return a - b; }).forEach(function (t) {
        var k = held[t], c = candles[candles.length - 1];
        if (!c || (c.time === Math.floor(t / 1000) && +k.v < c.volume)) return;      // the answer is newer than this message
        onKline(k);
    });
}
function unsubKline() {
    clearTimeout(klineTimer); klineTimer = 0; klinePending = null; klineSeq++; klineHeld = null;
    if (klineName) { streams.market.unsub(klineName); klineName = null; }
    if (klineHl) { hlUnsub(klineHl); klineHl = null; }
}
function subscribeKline() {
    unsubKline();
    var sym = symbol, intv = interval, venue = venueOf(sym);
    if (venue === 'hl') {
        var my = klineSeq;
        hlCoin(sym).then(function (coin) {
            if (my !== klineSeq) return;
            klineHl = { type: 'candle', coin: coin, interval: intv };
            // shaped like Binance's kline so onKline needs no second path
            hlSub(klineHl, function (c) {
                if (c.s !== coin || c.i !== intv) return;
                var vol = +c.v, qv = vol * +c.c;
                onKline({ t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v, V: vol / 2, q: qv, Q: qv / 2, n: c.n, x: false, s: sym, i: intv });
            });
        });
        return;
    }
    klineName = symbol.toLowerCase() + '@kline_' + interval;
    pollReset();
    streams.market.sub(klineName, function (d) { var k = d && d.k; if (k && k.s === sym && k.i === intv) { poll.heard = Date.now(); poll.missed = 0; onKline(k); } });
}

// The socket goes on while a request is on its way: a candle that moved on, closed or opened meanwhile is newer than the
// answer's. The answer used to replace them all, so around a candle's close the closed one went back to numbers that
// were never final (and stayed there), and the one just opened was gone until its next trade.
function withLive(rows, live) {
    var end = rows[rows.length - 1];
    live.forEach(function (c) {
        if (c.time > end.time) rows.push(c);
        else if (c.time === end.time && c.volume > end.volume) rows[rows.length - 1] = c;
    });
    return rows;
}
// After a pause or a reconnect: every candle missed since the last one we have, so there is never a hole in the series.
// Away longer than a full page of history: start over from the latest candles.
var resyncAt = 0;
function resync(fromHook) {
    if (rpActive()) return;                                          // replay: no live candles
    if (!candles.length || provisional) return;                      // cached candles: the full answer is on its way
    // the last coin's (or interval's) candles, still on screen while this one's are on their way: the missed candles of
    // this coin were spliced onto them (back online, or the app back, during a slow switch)
    if (loadedKey !== symbol + '|' + interval) return;
    var now = Date.now();
    if (fromHook && now - resyncAt < 2500) return;
    resyncAt = now;
    var seq = loadSeq, missed = Math.ceil((Date.now() / 1000 - candles[candles.length - 1].time) / curSec());
    if (missed > 990) { reload(false); return; }
    var limit = Math.max(60, missed + 5);
    return getKlines(symbol, interval, { limit: limit })
        .catch(function () { return []; })
        .then(function (raw) {
            if (seq !== loadSeq || rpActive() || !Array.isArray(raw) || !raw.length || !candles.length) return;
            var rows = parseRows(raw).rows, firstNew = rows[0].time, cut = candles.length;
            if (firstNew > candles[candles.length - 1].time + curSec() * 1.5 && interval !== '1M') { reload(false); return; }   // still a gap: start over
            while (cut > 0 && candles[cut - 1].time >= firstNew) cut--;
            candles = candles.slice(0, cut).concat(withLive(rows, candles.slice(cut)));
            if (candles.length > MAX_BARS + 600) candles = candles.slice(candles.length - MAX_BARS);
            freshAt = Date.now();
            D = newD();
            computeAllInd(); if (chartType === 'ha') toHA();
            setAllData(); if (!fromHook || missed >= 10) refitLowerPanes();         // a short drop leaves a pane stretched by hand alone
            scheduleLegend(); DR.redraw();
        })
        .catch(function () { /* the websocket will keep us going */ });
}
// the forming candle is redrawn at most once per 차트 설정 › 캔들 갱신 간격 (Binance sends it every 250 ms); a new candle
// and a closed one are drawn at once
var klinePending = null, klineTimer = 0, klineLast = 0;
function klineMinMs() { return S('chart').live; }
function onKline(k) {
    if (rpActive()) return;
    if (klineHeld && !holdKline(k)) return;
    var KLINE_MIN_MS = klineMinMs();
    var n = candles.length; if (!n) return;
    var t = Math.floor(k.t / 1000), last = candles[n - 1];
    if (t < last.time) return;
    if (t > last.time && klinePending) flushKline();                 // finish the previous candle before opening the next
    var now = Date.now();
    if (t === last.time && !k.x && now - klineLast < KLINE_MIN_MS) {
        klinePending = k;
        if (!klineTimer) klineTimer = setTimeout(flushKline, KLINE_MIN_MS - (now - klineLast));
        return;
    }
    applyKline(k);
}
function flushKline() {
    clearTimeout(klineTimer); klineTimer = 0;
    var k = klinePending; klinePending = null;
    if (k) applyKline(k);
}
function applyKline(k) {
    // an update still held back is older than this one: its timer put it over the closed candle's final numbers
    clearTimeout(klineTimer); klineTimer = 0; klinePending = null;
    klineLast = freshAt = Date.now();
    var t = Math.floor(k.t / 1000), n = candles.length, last = candles[n - 1];
    var bar = { time: t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v, buy: +k.V, qv: +k.q, qb: +k.Q, n: +k.n };
    if (t === last.time) candles[n - 1] = bar;
    else if (t > last.time) candles.push(bar);
    else return;
    if (candles.length > MAX_BARS + 500) {
        // the page now lives for the whole app session: keep the series bounded (rare full rebuild)
        candles = candles.slice(candles.length - MAX_BARS);
        D = newD(); computeAllInd(); if (chartType === 'ha') toHA();
        setAllData(); DR.redraw();
    } else pushLast();
    showPrice(bar.close, bar.close === last.close ? 0 : (bar.close > last.close ? 1 : -1));
    if (t > last.time) { reportClose(); updateCountdown(); }
    if (crossTime == null) scheduleLegend();
}

// =====================================================================================================
// Native API
// =====================================================================================================
window.loadSymbol = function (sym, defaultInterval, force) {
    var next = String(sym || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (!next) return;
    if (force && SEC[force] && force !== interval) {                    // opened from an alert: show its interval
        leaveReplay();
        interval = force; LS.set('interval', force); markInterval(); dropHiddenSel();
        if (started && next === symbol && candles.length) { reload(false); settingsFollow(); return; }
    }
    if (defaultInterval && !started && !LS.get('interval', null)) { interval = normInterval(defaultInterval); markInterval(); }
    if (started && next === symbol && candles.length) return;
    started = true;
    leaveReplay();
    // a drawing's settings left open belong to this coin's drawing: closed here they are saved with it (later they were
    // made to a drawing no longer in the list, and the close saved the next coin's list without them)
    if (CF._drsheet && CF._drsheet.editing()) closeSheet();
    symbol = next; $('sym_name').textContent = symLabel(next); syncDayTicker(); if (CF._strips) CF._strips.onSymbol();
    if (venueOf(next) === 'hl') hlCoin(next).then(function () { if (symbol === next) $('sym_name').textContent = symLabel(next); });
    DR.load(); reload(true); settingsFollow();
};
// modules that hold something past their features' stop (a book kept a moment for the next user) or wait for the
// chart to be on screen hear each change here, after the features have followed it
var activeHooks = [];
window.setActive = function (on) {
    if (on === active) return;
    active = !!on;
    if (active) {
        if (S('chart').theme === 'auto') scheduleChartCfg();   // the phone may have switched dark mode meanwhile
        startTimers();
        if (provisional || (reloadFails && !rpActive())) reload(false);   // candles whose update never came: ask again
        else if (candles.length) {
            // the last coin's candles while this one's are on their way: no live candles of this one go on them
            if (loadedKey === symbol + '|' + interval) {
                resync();
                if (!klineName && !klineHl && !rpActive()) subscribeKline();
            }
            streams.market.connect(); streams.pub.connect(); hlConnect(); syncFeatures();
        } else if (loadRetryable) { showLoadError(''); reload(false); }   // the first load failed meanwhile (offline): back, it tries again
    } else {
        flushCfg(); bcSave();
        clearTimeout(dataRedrawT); dataRedrawT = 0; vpTrailStop();
        clearTimeout(klineTimer); klineTimer = 0; klinePending = null;
        indReset();
        cancelAnimationFrame(cmp.raf); cmp.raf = 0;
        if (cmp.st) { clearTimeout(cmp.st); cmpSettle(true); }     // no rebase left waiting or half done
        cmpGlideEnd();
        if (CF._rp) CF._rp.pauseIfPlaying();
        stopTimers(); streams.market.shutdown(false); streams.pub.shutdown(false); hlShutdown(false); syncFeatures();
    }
    syncDayTicker(); syncStrip(); watchSync();
    activeHooks.forEach(function (h) { try { h(active); } catch (e) { console.error(e); } });
};
// 24h change next to the price in the full-screen / landscape bar (otherwise the app's header shows it). The 24h
// ticker stream (one message a second) is only subscribed while that bar is on screen.
var dayName = null, dayHl = null, dayFn = null;          // dayFn: this listener only (the 시세 줄 may listen to the same coin)
function syncDayTicker() {
    var want = immersive && active && started ? symbol : null;
    if (want === dayName) return;
    if (dayHl) { hlUnsub(dayHl); dayHl = null; }
    else if (dayName && venueOf(dayName) === 'bn') { streams.market.unsub(dayName.toLowerCase() + '@miniTicker', dayFn); dayFn = null; }
    dayName = want; setDayChange(null);
    if (!want) return;
    var sym = symbol, venue = venueOf(sym);
    if (venue === 'hl') {
        hlCoin(sym).then(function (coin) {
            if (dayName !== sym || dayHl) return;
            dayHl = { type: 'activeAssetCtx', coin: coin };
            hlSub(dayHl, function (d) {
                var c = d && d.ctx, prev = c && +c.prevDayPx, now = c && (+c.midPx || +c.markPx);
                if (d.coin === coin && prev > 0 && now > 0) setDayChange((now - prev) / prev * 100);
                if (d.coin === coin && c) stripHl(c, now);
            });
        });
        return;
    }
    streams.market.sub(sym.toLowerCase() + '@miniTicker', dayFn = function (d) {
        if (d && d.s === sym && +d.o > 0) { setDayChange((+d.c - +d.o) / +d.o * 100); stripDay(+d.l, +d.h, +d.c, +d.q); }
    });
}

// ---- market summary strip & 시세 줄 -> moved to chart_strips.js -----------------------------------------------------
function syncStrip() { if (CF._strips) CF._strips.syncStrip(); }
function stripClock() { if (CF._strips) CF._strips.stripClock(); }
function stripDay(lo, hi, last, quote) { if (CF._strips) CF._strips.stripDay(lo, hi, last, quote); }
function stripHl(c, now) { if (CF._strips) CF._strips.stripHl(c, now); }
function setDayChange(pct) { if (CF._strips) CF._strips.setDayChange(pct); }
function watchList() { return CF._strips ? CF._strips.watchList() : []; }
function watchSync() { if (CF._strips) CF._strips.watchSync(); }

window.setImmersive = function (on) {
    immersive = !!on;
    $('app').classList.toggle('immersive', immersive);
    updateCountdown(); syncDayTicker(); syncStrip();
    scheduleLegend();
};
document.addEventListener('visibilitychange', function () { if (document.hidden) flushCfg(); window.setActive(!document.hidden); });

// =====================================================================================================
// Public hooks for the order-flow feature scripts (flow.js)
// =====================================================================================================
window.CF = {
    LW: LW, chart: chart, C: C, ind: ind, streams: streams, fetch: netFetch, json: netJson, shared: netShared, liveBars: liveBars, markSub: markSub, markUnsub: markUnsub, markLast: markLast, netWait: netWait, nextDelay: nextDelay, orderTimer: orderTimer,
    candles: function () { return candles; }, dataVer: function () { return dataVer; }, crossTime: function () { return crossTime; }, crossPrice: function () { return crossY != null ? mainSeries().coordinateToPrice(crossY) : null; }, symbol: function () { return symbol; }, interval: function () { return interval; },
    secs: curSec, nextOpen: nextOpen, precision: function () { return precision; }, active: function () { return active; }, onActive: function (fn) { activeHooks.push(fn); },
    fmtPrice: fmtPrice, fmtVol: fmtVol, pad2: pad2, LS: LS, mainSeries: mainSeries,
    legendHit: legendHit, claimBox: claimBox, sideBars: sideBars, sideDrew: sideDrew, onCandle: onCandle, TIER: TIER, xOf: xOf, xOfLogical: logicalToX, yOf: yOf, priceAt: function (y) { return mainSeries().coordinateToPrice(y); }, logicalOfTime: logicalOfTime, timeOfLogical: timeOfLogical,
    layer: addLayer, redraw: requestDataRedraw, redrawNow: redrawLayers, toast: toast,
    subWidth: subWidth, registerSub: function (key, def) { SUBS[key] = def; },
    registerFeature: function (key, def) { features[key] = def; def.running = false; },
    subSeries: function (key) { return subLive[key]; },
    compactFormat: COMPACT, atLeast: atLeast, aroundZero: aroundZero,
    refreshSub: refreshSub,
    scheduleLegend: scheduleLegend, hexA: hexA, legCol: legCol, txtCol: txtCol, lineInk: lineInk,
    defineSettings: defineSettings, S: S, setCfg: setCfg, scheduleRefresh: scheduleRefresh,
    styleSubs: function () { applySubs(); scheduleLegend(); },
    // for the add-on modules
    onData: function (fn) { dataHooks.push(fn); },
    legendItems: function (fn) { legendItemHooks.push(fn); }, indicatorSearch: function (fn) { indSearchHooks.push(fn); }, openSheet: openSheet, closeSheet: closeSheet, sectionTitle: sectionTitle,
    noteRow: noteRow, navRow: navRow, colorStrip: colorStrip, openIndicators: function () { openIndicators(); }, bridge: bridge,
    backState: function () { backState(); }, indexOfTime: function (t) { return indexOfTime(t); },
    barTint: setBarTint, openSettings: function (k) { openSettings(k); }, HELP: HELP, helpTextOf: helpTextOf, helpBox: helpBox, builtinItem: builtinItem,
    isHidden: function (k) { return !!hiddenInd[k]; }, venue: function () { return venueOf(symbol); },
    // the candles on screen are this coin's and interval's (the cached copy too; not an old interval's, nor a replay's)
    shown: function () { return !rpActive() && loadedKey === symbol + '|' + interval; }, hlCoin: hlCoin, hlPost: hlPost,
    setInd: function (k, on) { ind[k] = !!on; if (hiddenInd[k]) { delete hiddenInd[k]; saveHidden(); } LS.set('ind', ind); applyIndicators(); },
    drawingBusy: function () { return DR.sel != null || !!DR.tool; },
    addHline: function (p) {
        if (!candles.length) return;
        if (DR.hidden) { DR.hidden = false; LS.set('drHidden', false); }
        DR.list.push({ id: DR.nextId++, type: 'hline', a: { time: candles[candles.length - 1].time, price: p } });
        DR.save(); DR.redraw(); refreshRail(); toast('수평선을 그렸어요. 눌러서 색과 알람을 바꿀 수 있어요');
    },
    onDrawingsSaved: function (fn) { drSaveHooks.push(fn); }, onDrawingAlert: function (fn) { drAlertHook = fn; },
    // auto analysis "선 고정": copies of its lines as ordinary drawings (editable, kept, listed under 그린 것)
    addDrawings: function (arr) {
        if (DR.hidden) { DR.hidden = false; LS.set('drHidden', false); }
        arr.forEach(function (d) { d.id = DR.nextId++; DR.list.push(d); });
        DR.save(); DR.redraw(); refreshRail();
    },
    klines: function (iv, limit) { return getKlines(symbol, iv, { limit: limit }).then(function (raw) { return parseRows(raw).rows; }); }, changeInterval: function (i) { changeInterval(i); },
    chartType: function () { return chartType; }, barSpacing: barSpacingPx,
    candleOverride: function (o) { candleOv = o; candleSeries.applyOptions(o || { borderVisible: !!S('chart').hollow, borderUpColor: C.up, borderDownColor: C.down }); },
    vpTrades: function (fn) { vpTradeHook = fn; vpCache.key = ''; vpCache.base = ''; vpCache.res = null; },
    cvdExtra: function (fn) { cvdExtra = fn; },
    axisLabels: function (fn) { axisHooks.push(fn); return function () { var i = axisHooks.indexOf(fn); if (i >= 0) axisHooks.splice(i, 1); redrawLayers(); }; },
    _syncDirty: false,
    markSyncDirty: function () { CF._syncDirty = true; }, reducedMotion: reducedMotion,
    // Internal core hooks for extracted chart_*.js modules (loaded synchronously before flow.js..cloud.js)
    _: {
        $: $, INTERVALS: INTERVALS, SCHEMA: SCHEMA, HELP: HELP, PALETTE: PALETTE, HEX: HEX, MAX_LINES: MAX_LINES,
        THEMES: THEMES, customTheme: customTheme, themeOf: themeOf, clampN: clampN, numValue: numValue, relBounds: relBounds, escHtml: escHtml,
        getCFGS: function () { return CFGS; },
        setCFGS: function (next) { CFGS = next; cfgCache = {}; },
        clearCfgCache: function (k) { if (k != null) delete cfgCache[k]; else cfgCache = {}; },
        saveCfg: saveCfg, resetCfg: resetCfg,
        clearCfgSaveT: function () { clearTimeout(cfgSaveT); cfgSaveT = null; },
        clearHiddenInd: function () { hiddenInd = {}; saveHidden(); },
        clearHiddenKey: function (k) { if (hiddenInd[k]) { delete hiddenInd[k]; saveHidden(); } },
        applyIndicators: applyIndicators, applyChartCfg: applyChartCfg, relayout: relayout,
        recomputeInd: function () { if (candles.length) { D = newD(); computeAllInd(); } },
        readPaneHeights: readPaneHeights, paneLay: paneLay, savePaneLay: savePaneLay,
        cmpSyms: cmpSyms, openCompare: openCompare,
        axGrip: function () { return axGrip; },
        activePane: function () { return activePane; },
        setActivePane: setActivePane,
        indSearchHooks: indSearchHooks, buildIntervals: buildIntervals,
        DR: DR, DR_TPL: DR_TPL, STYLE_KEYS: STYLE_KEYS, FIB_PRESETS: FIB_PRESETS,
        isFib: isFib, fibOf: fibOf, fibPreset: fibPreset, fixFib: fixFib,
        clearFibCaches: function () { fibDefCache = null; fibExtDefCache = null; },
        drawingColor: drawingColor, fmtLevel: fmtLevel, drawingVisible: drawingVisible,
        crosshairTimeFmt: crosshairTimeFmt, timeOfLogical: timeOfLogical, TOOL_NAME: TOOL_NAME,
        refreshDrBar: refreshDrBar, refreshRail: refreshRail,
        chartEl: chartEl, provisional: function () { return provisional; },
        setTool: setTool, showHint: showHint, unsubKline: unsubKline, stopFeatures: stopFeatures,
        setCandles: function (arr) { candles = arr; },
        bumpLoadSeq: function () { loadSeq++; },
        syncLastMerge: function (v) { lastMerge = !!v; },
        // the price at the top follows the candles on screen: the live price stayed there from the start of a replay until
        // its first step, and the replay's last close stayed after it when the history could not be asked for again (offline)
        rebuildAfterReplay: function () { D = newD(); computeAllInd(); if (chartType === 'ha') toHA(); setAllData(); if (candles.length) showPrice(candles[candles.length - 1].close, 0); },
        pushLast: pushLast, showPrice: showPrice, reload: reload,
        firstIndexAtOrAfter: firstIndexAtOrAfter, spotSymbol: spotSymbol, noSpot: noSpot, markNoSpot: markNoSpot,
        spot: spot, SEC: SEC, venueOf: venueOf, hlCoins: hlCoins, hlGuess: hlGuess,
        started: function () { return started; }, immersive: function () { return immersive; }
    }
};

// =====================================================================================================
// When a default changes, it changes everywhere: in the settings on screen and in every saved profile (the user asked never to
// reset profiles one by one). A stored value equal to the OLD default is taken as "never chosen" and removed, so the new
// default applies; any other value was the user's own choice and stays. One line per change: [flag, settings key, field, old].
var DEFAULT_CHANGES = [
    // [flag, settings key, field, old default]
    ['vpInkV199165', 'vp', 'opacity', 14], ['vpInkAdvV199165', 'vp', 'opacity', 12]      // 매물대 easier to see (12: 고급's own)
];
function applyDefaultChanges() {
    var todo = DEFAULT_CHANGES.filter(function (d) { return !LS.get(d[0], false); });
    if (!todo.length) return;
    var fix = function (cfg) {
        var hit = false;
        todo.forEach(function (d) { var o = cfg && cfg[d[1]]; if (o && o[d[2]] === d[3]) { delete o[d[2]]; hit = true; } });
        return hit;
    };
    if (fix(CFGS)) { cfgCache = {}; LS.set('cfg', CFGS); }
    var sets = CF._sheets ? CF._sheets.IND_SETS : [];
    var any = false; sets.forEach(function (x) { if (fix(x.cfg)) any = true; }); if (any) LS.set('indSets', sets);
    var prev = LS.get('indPrev', null); if (prev && fix(prev.cfg)) LS.set('indPrev', prev);
    // an indicator's own saved templates (템플릿) are saved settings too
    var tpl = CF._sheets ? CF._sheets.cfgTpl() : null, tplHit = false;
    if (tpl) Object.keys(tpl).forEach(function (k) {
        if (Array.isArray(tpl[k])) tpl[k].forEach(function (t) { var o = {}; o[k] = t && t.v; if (fix(o)) tplHit = true; });
    });
    if (tplHit) LS.set('cfgTpl', tpl);
    todo.forEach(function (d) { LS.set(d[0], true); });
    CF.markSyncDirty();
}
// Boot
// =====================================================================================================
function boot() {
    var SH = CF._sheets, BUILTIN_SETS = SH.BUILTIN_SETS;
    buildRail(); buildIntervals(); refreshTypeBtn();
    $('app').classList.toggle('rail-closed', !railOpen);
    document.documentElement.style.setProperty('--bg', C.bg);
    DR.attachTo(mainSeries());
    if (!LS.get('indProfileInitV129', false)) {        // first run (an old name, but every device that ran the chart has it)
        LS.set('indProfileInitV129', true);
        DEFAULT_CHANGES.forEach(function (d) { LS.set(d[0], true); });
        SH.applyIndSet(BUILTIN_SETS[0], true);
    } else {
        applyDefaultChanges();
        applyChartCfg();
        applyType(); applyIndicators();
    }
    syncScaleBtns();
    startTimers();
    // a page opened in a background tab is as good as hidden: visibilitychange only fires on a change, so the live
    // sockets and feeds ran in the background until the tab had been looked at once and left again
    // (web only: in the app the native layer starts and stops the page with the activity. web.js has a bridge of its own,
    // without the app's alert store, so that is what tells the two apart)
    var nativeApp = !!(window.AndroidBridge && typeof window.AndroidBridge.alertsGet === 'function');
    if (document.hidden && !nativeApp) window.setActive(false);
    // The native layer (or web.js) calls loadSymbol() as soon as the page has loaded; standalone, start anyway. With a bridge
    // the wait is long: on a busy phone the app's call can come later than 700 ms, and BTCUSDT was then loaded (1,500
    // candles, drawn for a moment) only to be replaced by the coin the app asked for.
    setTimeout(function () { if (!started) window.loadSymbol(symbol); }, window.AndroidBridge ? 5000 : 700);
}
window.addEventListener('DOMContentLoaded', boot);
window.__cf = { mergePanes: mergeAllPanes, gate: gate, vol: volSeries, moveRead: moveRead, moveLines: moveLines, get emaS() { return emaS; }, chart: chart, DR: DR, get candles() { return candles; }, get interval() { return interval; }, setTool: setTool, ind: ind, get D() { return D; }, features: features, subs: SUBS, get live() { return subLive; }, S: S, P: P, paneAct: paneAct, get paneLay() { return paneLay; }, openPaneMenu: openPaneMenu, openSettings: openSettings, get cmp() { return cmp; }, openCompare: openCompare, get fresh() { return !provisional; }, bc: BC, pf: PF };
})();
