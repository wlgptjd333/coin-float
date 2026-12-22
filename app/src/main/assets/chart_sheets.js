// Bottom sheets, generic schema settings, per-indicator templates, indicator catalog, search & profiles.
// Loaded synchronously right after chart.js (strict ES5).
(function () {
'use strict';
var CF = window.CF;
if (!CF || !CF._) return;
var _ = CF._, $ = _.$;
var LS = CF.LS, S = CF.S, setCfg = CF.setCfg, C = CF.C, ind = CF.ind, toast = CF.toast, backState = CF.backState;
var INTERVALS = _.INTERVALS, SCHEMA = _.SCHEMA, HELP = _.HELP, PALETTE = _.PALETTE, HEX = _.HEX, MAX_LINES = _.MAX_LINES;
var THEMES = _.THEMES, customTheme = _.customTheme, themeOf = _.themeOf, clampN = _.clampN, escHtml = _.escHtml;

// ---- shared row builders (also used by chart_drsheet.js) ------------------------------------------------------------
function fldRow(label, right) {
    var el = document.createElement('div'); el.className = 'fld';
    el.innerHTML = '<div class="top"><span>' + label + '</span></div>';
    if (right) el.querySelector('.top').appendChild(right);
    return el;
}
function swRow(label, on, set, re) {
    var el = fldRow(label), sw = document.createElement('span'); sw.className = 'switch' + (on ? ' on' : '');
    el.querySelector('.top').appendChild(sw);
    el.onclick = function () { set(!on); if (re) re(); else if (CF._drsheet) CF._drsheet.changed(); };
    return el;
}
function sectionTitle(t) { var d = document.createElement('div'); d.className = 'sec'; d.textContent = t; return d; }
function noteRow(t) { var d = document.createElement('div'); d.className = 'note'; d.textContent = t; return d; }
function navRow(title, value, onClick) {
    var b = document.createElement('div'); b.className = 'row-opt nav'; b.setAttribute('role', 'button');
    b.innerHTML = '<span class="rt"></span><span class="rv"></span><span class="chev" aria-hidden="true"></span>';
    b.querySelector('.rt').textContent = title; b.querySelector('.rv').textContent = value || '';
    b.onclick = onClick;
    return b;
}

// ---- interval picker ------------------------------------------------------------------------------------------------
var IV_FAV = LS.get('ivFav', null);                                  // intervals shown in the bar (null = all)
function openIntervalPicker() {
    var rows = [noteRow('위쪽 줄에 보일 시간봉을 고르세요. 지금 보고 있는 시간봉은 항상 보입니다.')];
    INTERVALS.forEach(function (it) {
        rows.push(swRow(it[1], !IV_FAV || IV_FAV.indexOf(it[0]) >= 0, function (on) {
            var cur = IV_FAV ? IV_FAV.slice() : INTERVALS.map(function (x) { return x[0]; });
            if (on && cur.indexOf(it[0]) < 0) cur.push(it[0]); if (!on) cur = cur.filter(function (x) { return x !== it[0]; });
            IV_FAV = cur.length === INTERVALS.length ? null : cur; LS.set('ivFav', IV_FAV); _.buildIntervals();
        }, function () { var y = $('sheet').scrollTop; openIntervalPicker(); $('sheet').scrollTop = y; }));
    });
    openSheet('시간봉 고르기', rows);
}

// ---- sheets shell, drag resize & scroll anchor stability ------------------------------------------------------------
var settingsKey = null, helpTab = {}, advOpen = {}, thMore = false, sheetOnClose = null, setsOpen = false;
var applySheetH = function () {};
function syncSheetOpen() {
    var open = $('sheet_bg').classList.contains('show');
    document.body.classList.toggle('sheet-open', open);
    $('chart').style.pointerEvents = open ? 'none' : '';
    var axGrip = _.axGrip();
    if (axGrip) axGrip.style.pointerEvents = open ? 'none' : '';
    var pr = $('pane_resizers'); if (pr) pr.style.pointerEvents = open ? 'none' : '';
    if (open && _.activePane()) _.setActivePane(0);
}
function openSheet(title, rows, footer) {
    settingsKey = null; sheetOnClose = null;
    var bg = $('sheet_bg'), s = $('sheet');
    var wasOpen = bg.classList.contains('show');
    var prevTitle = (s.querySelector(':scope > h3 span') || {}).textContent || '';
    s.innerHTML = '<h3><span>' + title + '</span><button class="x" aria-label="닫기">✕</button></h3>';
    s.querySelector('.x').onclick = closeSheet;
    rows.forEach(function (r) { s.appendChild(r); });
    if (footer) s.appendChild(footer);
    bg.classList.remove('live', 'find', 'cfg');
    if (!wasOpen) bg.classList.add('show');
    if (!wasOpen || prevTitle !== title) s.scrollTop = 0;
    applySheetH();
    syncSheetOpen();
    backState();
}
(function () {
    var g = $('sheet_grip'), sh = $('sheet'), bg = $('sheet_bg'); if (!g) return;
    $('chart').style.isolation = 'isolate'; $('chart').style.zIndex = '0'; bg.style.zIndex = '100';
    function applyH() {
        var f = LS.get('sheetH', 0);
        if (bg.classList.contains('find') || !(f > 0)) { sh.style.height = ''; sh.style.maxHeight = ''; return; }
        var maxH = Math.max(120, bg.clientHeight - 28), minH = Math.min(280, maxH);
        sh.style.maxHeight = 'none'; sh.style.height = Math.max(minH, Math.min(Math.round(f * bg.clientHeight), maxH)) + 'px';
    }
    applySheetH = applyH;
    var onViewportResize = function () { if (bg.classList.contains('show')) applyH(); };
    window.addEventListener('resize', onViewportResize);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', onViewportResize);
    if (window.MutationObserver) new MutationObserver(function () { syncSheetOpen(); if (bg.classList.contains('show')) applyH(); }).observe(bg, { attributes: true, attributeFilter: ['class'] });
    var y0 = 0, h0 = 0, on = false, cur = 0;
    g.addEventListener('pointerdown', function (e) { on = true; y0 = e.clientY; h0 = sh.getBoundingClientRect().height; cur = h0; g.classList.add('drag'); try { g.setPointerCapture(e.pointerId); } catch (er) { /* old */ } e.preventDefault(); });
    g.addEventListener('pointermove', function (e) {
        if (!on) return;
        var H = bg.clientHeight; cur = Math.max(40, Math.min(H - 30, h0 + (y0 - e.clientY)));
        sh.style.maxHeight = 'none'; sh.style.height = Math.round(cur) + 'px';
    });
    function end() {
        if (!on) return; on = false; g.classList.remove('drag');
        if (cur < 110 && cur < h0) { applyH(); closeSheet(); return; }
        LS.set('sheetH', Math.round(cur / bg.clientHeight * 1000) / 1000);
    }
    function cancel() {
        if (!on) return; on = false; g.classList.remove('drag');
        applyH();
    }
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', cancel);
    g.addEventListener('click', function (e) { e.stopPropagation(); });
})();
function closeSheet() {
    var ae = document.activeElement;
    if (ae && $('sheet').contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && typeof ae.blur === 'function') ae.blur();
    $('sheet_bg').classList.remove('show', 'live', 'find', 'cfg'); settingsKey = null;
    tplOpenKey = null; setsOpen = false; advOpen = {}; helpTab = {}; thMore = false; tapAnchor = null;
    var pad = $('sheet').querySelector(':scope > .anchor-pad'); if (pad) pad.remove();
    syncSheetOpen();
    var cb = sheetOnClose; sheetOnClose = null; if (cb) cb();
    backState();
}
// A tap on the free space above any sheet closes it, a settings sheet too (only ✕ closed those, user 2026-12-22). A drag there
// (a finger meant for the chart or the sheet's height) does nothing: the chart stays locked under an open sheet, as before.
var bgTap = null;
$('sheet_bg').addEventListener('pointerdown', function (e) { bgTap = e.target === $('sheet_bg') ? { x: e.clientX, y: e.clientY, t: Date.now() } : null; });
$('sheet_bg').addEventListener('pointercancel', function () { bgTap = null; });
$('sheet_bg').addEventListener('pointerup', function (e) {
    var t = bgTap; bgTap = null;
    if (!t || e.target !== $('sheet_bg')) return;
    if (Math.abs(e.clientX - t.x) > 10 || Math.abs(e.clientY - t.y) > 10 || Date.now() - t.t > 450) return;
    closeSheet();
});

var tapAnchor = null, holdAnchorAt = 0, inHoldAnchor = false, ANCHOR_ROWS = '.fld, .row-opt, .ma-row, .tplrow, .drow, .li, .dr-row';
function rowHead(r) {
    var t = r.querySelector('.top span') || r.querySelector('span') || r;
    return (t.textContent || '').trim().slice(0, 40);
}
function anchorOf(el) {
    var sh = $('sheet'), r = el.closest(ANCHOR_ROWS) || el; if (!sh.contains(r)) return null;
    var head = rowHead(r), same = Array.prototype.filter.call(sh.querySelectorAll(ANCHOR_ROWS), function (x) { return rowHead(x) === head; });
    var h3 = sh.querySelector(':scope > h3');
    return { head: head, nth: Math.max(0, same.indexOf(r)), top: r.getBoundingClientRect().top, title: h3 ? h3.textContent : '', t: Date.now() };
}
function holdAnchor() {
    if (inHoldAnchor) return;
    var a = tapAnchor, sh = $('sheet'); if (!a || Date.now() - a.t > 1500 || !$('sheet_bg').classList.contains('show')) return;
    var h3 = sh.querySelector(':scope > h3'); if ((h3 ? h3.textContent : '') !== a.title) { tapAnchor = null; return; }
    var same = Array.prototype.filter.call(sh.querySelectorAll(ANCHOR_ROWS), function (x) { return rowHead(x) === a.head; }), r = same[a.nth];
    if (!r) return;
    var d = r.getBoundingClientRect().top - a.top; if (Math.abs(d) < 1) return;
    inHoldAnchor = true;
    try {
        var want = sh.scrollTop + d, room = sh.scrollHeight - sh.clientHeight;
        if (want > room) {
            var pad = sh.querySelector(':scope > .anchor-pad');
            if (!pad) {
                pad = document.createElement('div'); pad.className = 'anchor-pad';
                var ft = sh.querySelector(':scope > .dfoot');
                sh.insertBefore(pad, ft || null);
            }
            pad.style.height = ((parseFloat(pad.style.height) || 0) + Math.ceil(want - room)) + 'px';
        }
        holdAnchorAt = Date.now();
        sh.scrollTop = want;
    } finally {
        inHoldAnchor = false;
    }
}
$('sheet').addEventListener('scroll', function () {
    if (inHoldAnchor || Date.now() - holdAnchorAt < 250) return;
    var sh = $('sheet'), pad = sh.querySelector(':scope > .anchor-pad'); if (!pad) return;
    var curH = parseFloat(pad.style.height) || 0;
    var naturalRoom = Math.max(0, (sh.scrollHeight - curH) - sh.clientHeight);
    var needed = Math.max(0, Math.ceil(sh.scrollTop - naturalRoom));
    if (needed <= 0) pad.remove();
    else if (needed < curH) pad.style.height = needed + 'px';
}, { passive: true });
$('sheet').addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button, input, label, .top');
    tapAnchor = b && !b.closest('#sheet > h3, .dtabs, .ind-tabs, .op-tabs, .dfoot, .tplb, .advb, .thmore, .disc-btn, .chip-dot') ? anchorOf(b) : null;
}, true);
$('sheet').addEventListener('click', function () { if (tapAnchor) requestAnimationFrame(holdAnchor); });

function fits(bs) { for (var j = 0; j < bs.length; j++) if (bs[j].scrollWidth > bs[j].clientWidth + 1) return false; return true; }
function fitSegs() {
    var h3 = $('sheet').querySelector(':scope > h3');
    if (h3) $('sheet').style.setProperty('--h3h', h3.offsetHeight + 'px');
    var segs = $('sheet').querySelectorAll('.seg');
    for (var i = 0; i < segs.length; i++) {
        var sg = segs[i]; if (sg.classList.contains('acts')) continue;
        sg.classList.remove('stack', 'grid'); sg.style.removeProperty('--cols');
        var bs = sg.querySelectorAll(':scope > button');
        if (bs.length) bs[0].style.removeProperty('grid-column');
        sg.classList.add('probe');
        var ok = fits(bs);
        if (ok) { sg.classList.remove('probe'); continue; }
        sg.classList.add('grid');
        for (var cols = Math.min(4, bs.length - 1); cols >= 2; cols--) {
            if (bs.length % cols && bs.length <= cols * 2) continue;
            sg.style.setProperty('--cols', cols); if (fits(bs)) break;
        }
        if (cols < 2) { sg.classList.remove('grid'); sg.style.removeProperty('--cols'); sg.classList.add('stack'); }
        else if (bs.length % cols) bs[0].style.gridColumn = 'span ' + (cols - bs.length % cols + 1);
        sg.classList.remove('probe');
    }
}
var fitSegsQ = 0;
function queueFitSegs() { if (!fitSegsQ) fitSegsQ = requestAnimationFrame(function () { fitSegsQ = 0; fitSegs(); }); }
function rangeFill(r) { var lo = +r.min || 0, hi = r.max === '' ? 100 : +r.max, v = +r.value; r.style.setProperty('--v', (hi > lo ? (v - lo) / (hi - lo) * 100 : 0) + '%'); }
function fillRanges() { $('sheet').querySelectorAll('input[type=range]').forEach(rangeFill); }
document.addEventListener('input', function (e) { if (e.target && e.target.type === 'range') rangeFill(e.target); }, true);
if (window.MutationObserver) new MutationObserver(function () { fitSegs(); fillRanges(); holdAnchor(); }).observe($('sheet'), { childList: true, subtree: true });
window.addEventListener('resize', queueFitSegs);

// ---- indicator search keywords & favorites --------------------------------------------------------------------------
var IND_KW = {
    vol: 'volume 볼륨', ma: 'sma moving average 이평 이동평균', ema: 'exponential moving average 이평', boll: 'bollinger bands bb 볼밴',
    vwap: 'volume weighted average price', st: 'supertrend 슈퍼트랜드', vp: 'volume profile poc 매물대 볼륨 프로파일 vpvr', rsi: 'relative strength index 변곡 과매수 과매도',
    macd: 'moving average convergence divergence', cvd: 'cumulative volume delta 델타', oi: 'open interest 미결제', fund: 'funding rate 펀딩',
    lsr: 'long short ratio 롱숏', cbp: 'coinbase premium index 코인베이스 프리미엄 기관 미국 etf 현물 수요',
    dvol: 'dvol deribit implied volatility iv vix 데리빗 내재 변동성 옵션 공포', liq: 'liquidation 청산', fp: 'footprint 풋프린트',
    dom: 'depth of market order book ladder 호가', xex: 'bybit okx hyperliquid exchange 거래소', depth: 'order book wall 호가벽', heat: 'heatmap 히트맵',
    liqmap: 'liquidation map heatmap 청산맵 추정', whale: 'whale cvd order size 고래 큰손 개미 크기 firecharts material indicators',
    exh: 'sc sell climax exh exhaustion capitulation reversal 반전 투매 바닥 고점 신호 마커 소진 변곡 전환',
    auto: 'auto analysis support resistance trendline trend line fractal swing 자동 분석 지지 저항 추세선 프랙탈 피보나치 fib 변곡',
    levels: 'key levels pdh pdl pwh pwl previous day week high low open 전일 전주 고가 저가 시가 레벨'
};
function backToIndicators() {
    var y = $('sheet').scrollTop;
    return function () { openIndicators(); $('sheet').scrollTop = y; };
}
var IND_FAV = LS.get('indFav', null); if (IND_FAV && !Array.isArray(IND_FAV)) IND_FAV = null;
var indTab = LS.get('indTab', 'all');
if (['all', 'fav', 'basic', 'flow', 'tools'].indexOf(indTab) < 0) indTab = 'all';
function isIndFav(k) { return Array.isArray(IND_FAV) && IND_FAV.indexOf(k) >= 0; }
function toggleIndFav(k) {
    if (!Array.isArray(IND_FAV)) IND_FAV = [];
    var idx = IND_FAV.indexOf(k);
    if (idx >= 0) IND_FAV.splice(idx, 1); else IND_FAV.push(k);
    LS.set('indFav', IND_FAV);
    return idx < 0;
}
function switchRow(text, sub, key, gear, showStar) {
    var hasGear = gear && SCHEMA[key], fav = showStar && isIndFav(key);
    var b = document.createElement('div'); b.className = 'row-opt'; b.setAttribute('role', 'button');
    b.setAttribute('data-kw', key + ' ' + (IND_KW[key] || ''));
    b.innerHTML = (showStar ? '<button class="star' + (fav ? ' on' : '') + '" aria-label="즐겨찾기">' + (fav ? '★' : '☆') + '</button>' : '') +
        '<span style="flex:1">' + text + (sub ? '<small>' + sub + '</small>' : '') + '</span>' +
        (hasGear ? '<button class="gear" aria-label="설정">⚙</button>' : '') + '<span class="switch' + (ind[key] ? ' on' : '') + '"></span>';
    b.onclick = function (e) {
        var sb = showStar && e.target.closest && e.target.closest('.star');
        if (sb) {
            e.stopPropagation();
            var on = toggleIndFav(key);
            sb.classList.toggle('on', on); sb.textContent = on ? '★' : '☆';
            if (indTab === 'fav') { var sy = $('sheet').scrollTop; openIndicators(); $('sheet').scrollTop = sy; }
            return;
        }
        if (hasGear && e.target.closest('.gear')) { openSettings(key, backToIndicators()); return; }
        ind[key] = !ind[key]; LS.set('ind', ind);
        _.clearHiddenKey(key);
        b.querySelector('.switch').classList.toggle('on', ind[key]);
        if (key === 'xex' && ind.xex && !ind.fp && !ind.dom && !(ind.cvd && S('cvd').xex)) toast('합산은 CVD · 풋프린트 · 호가 · 체결 패널에 더해져요', 'CVD 켜기', function () { ind.cvd = true; LS.set('ind', ind); _.applyIndicators(); });
        _.applyIndicators();
    };
    return b;
}

// ---- generic settings sheet (built from the schema of each indicator) -----------------------------------------------
function colorStrip(cur, onPick) {
    var st = document.createElement('div'); st.className = 'sw-strip';
    var list = PALETTE.slice();
    if (list.map(function (c) { return c.toLowerCase(); }).indexOf(cur.toLowerCase()) < 0) list.unshift(cur);
    var dots = [];
    function mark(c) { dots.forEach(function (d) { d.el.classList.toggle('on', d.c.toLowerCase() === c.toLowerCase()); }); }
    list.forEach(function (c) {
        var b = document.createElement('button'); b.className = 'sw'; b.style.background = c; dots.push({ el: b, c: c });
        b.onclick = function (e) { e.stopPropagation(); mark(c); inp.value = c; onPick(c); };
        st.appendChild(b);
    });
    var inp = document.createElement('input'); inp.className = 'hex'; inp.type = 'text'; inp.value = cur; inp.maxLength = 7; inp.placeholder = '#RRGGBB';
    inp.onclick = function (e) { e.stopPropagation(); };
    inp.onchange = function () {
        var v = inp.value.trim(); if (v[0] !== '#') v = '#' + v;
        if (HEX.test(v)) { inp.value = v; mark(v); onPick(v); } else inp.value = cur;
    };
    mark(cur); st.appendChild(inp);
    return st;
}
function buildLines(key, f) {
    var box = document.createElement('div'), openAt = -1;
    box.className = 'card-wrap';
    function save(i, patch) {
        var arr = S(key)[f.k].map(function (l) { return Object.assign({}, l); });
        Object.assign(arr[i], patch); setCfg(key, f.k, arr);
    }
    function copy() { return S(key)[f.k].map(function (l) { return Object.assign({}, l); }); }
    function draw() {
        box.innerHTML = '';
        var lines = S(key)[f.k];
        lines.forEach(function (l, i) {
            var row = document.createElement('div'); row.className = 'fld';
            row.innerHTML = '<div class="ln"><button class="chip-dot" style="background:' + l.c + '" aria-label="색상"></button>' +
                '<input type="number" inputmode="numeric" min="1" max="2000" value="' + l.p + '">' +
                (f.types ? '<button class="tag t">' + (l.t === 'ema' ? 'EMA' : 'SMA') + '</button>' : '') +
                '<button class="tag w">' + l.w + 'px</button>' +
                '<span class="switch' + (l.on ? ' on' : '') + '" style="margin-left:auto"></span>' +
                (lines.length > 1 ? '<button class="tag del" aria-label="선 삭제">✕</button>' : '') + '</div>';
            var dot = row.querySelector('.chip-dot'), inp = row.querySelector('input'), del = row.querySelector('.del');
            if (del) del.onclick = function () { var arr = copy(); arr.splice(i, 1); openAt = -1; setCfg(key, f.k, arr); draw(); };
            dot.onclick = function () { openAt = openAt === i ? -1 : i; draw(); };
            inp.onchange = function () { var n = Math.max(1, Math.min(2000, Math.floor(+inp.value) || l.p)); inp.value = n; save(i, { p: n }); };
            var tb = row.querySelector('.t'); if (tb) tb.onclick = function () { save(i, { t: l.t === 'ema' ? 'sma' : 'ema' }); draw(); };
            row.querySelector('.w').onclick = function () { save(i, { w: l.w >= 4 ? 1 : l.w + 1 }); draw(); };
            row.querySelector('.switch').onclick = function () { save(i, { on: !l.on }); draw(); };
            if (openAt === i) {
                var strip = colorStrip(l.c, function (c) { dot.style.background = c; save(i, { c: c }); });
                row.appendChild(strip);
                requestAnimationFrame(function () { if (strip && strip.scrollIntoView) strip.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
            }
            box.appendChild(row);
        });
        if (lines.length < MAX_LINES) {
            var add = document.createElement('button'); add.className = 'reset'; add.textContent = '＋ 선 추가';
            add.onclick = function () {
                var arr = copy(), used = arr.map(function (l) { return l.p; }), cols = arr.map(function (l) { return l.c.toUpperCase(); });
                var p = [5, 10, 20, 30, 50, 60, 100, 120, 200, 400].filter(function (x) { return used.indexOf(x) < 0; })[0] || Math.min(2000, Math.max.apply(null, used) * 2);
                var c = PALETTE.filter(function (x) { return cols.indexOf(x.toUpperCase()) < 0; })[0] || PALETTE[arr.length % PALETTE.length];
                arr.push({ on: true, p: p, c: c, w: 1, t: f.def[0].t });
                setCfg(key, f.k, arr); draw();
            };
            box.appendChild(add);
        }
    }
    draw();
    return box;
}
function buildField(key, f, rerender) {
    var cur = S(key);
    if (f.showIf && !f.showIf(cur)) return null;
    var el = document.createElement('div');
    if (f.t === 'sec') { el.className = 'sec'; el.textContent = f.label; return el; }
    if (f.t === 'note') { el.className = 'note'; el.textContent = f.label; return el; }
    if (f.t === 'lines') return buildLines(key, f);
    if (f.t === 'custom') return f.build(key, rerender);
    el.className = 'fld';
    var v = cur[f.k], sub = f.sub ? '<small>' + f.sub + '</small>' : '';
    if (f.t === 'bool') {
        el.innerHTML = '<div class="top"><span>' + f.label + sub + '</span><span class="switch' + (v ? ' on' : '') + '"></span></div>';
        el.onclick = function () { setCfg(key, f.k, !S(key)[f.k]); rerender(); };
    } else if (f.t === 'num') {
        el.innerHTML = '<div class="top"><span>' + f.label + '</span><input type="number" inputmode="decimal" min="' + f.min + '" max="' + f.max + '" step="' + (f.step || 1) + '" value="' + v + '"></div>';
        var inp = el.querySelector('input');
        inp.onchange = function () { var n = parseFloat(inp.value); if (!isFinite(n)) n = f.def; n = clampN(n, f.min, f.max); inp.value = n; setCfg(key, f.k, n); };
    } else if (f.t === 'range') {
        var fmt = function (n) { return (f.step < 1 ? n.toFixed(1) : String(Math.round(n))) + (f.unit || ''); };
        el.innerHTML = '<div class="top"><span>' + f.label + sub + '</span><span class="val">' + fmt(v) + '</span></div>' +
            '<input type="range" min="' + f.min + '" max="' + f.max + '" step="' + (f.step || 1) + '" value="' + v + '">';
        var rg = el.querySelector('input'), vl = el.querySelector('.val');
        rg.oninput = function () { var n = parseFloat(rg.value); vl.textContent = fmt(n); setCfg(key, f.k, n); };
    } else if (f.t === 'color') {
        el.innerHTML = '<div class="top disc-btn"><span>' + f.label + '</span><span class="chip-dot" style="background:' + v + '"></span></div>';
        var strip = null, dot = el.querySelector('.chip-dot');
        el.querySelector('.top').onclick = function () {
            if (strip) { strip.remove(); strip = null; return; }
            strip = colorStrip(S(key)[f.k], function (c) { dot.style.background = c; setCfg(key, f.k, c); });
            el.appendChild(strip);
            requestAnimationFrame(function () { if (strip && strip.scrollIntoView) strip.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
        };
    } else if (f.t === 'themes') {
        el.innerHTML = '<div class="top"><span>' + f.label + '</span></div><div class="thgrid"></div>';
        var grid = el.querySelector('.thgrid'), nMain = f.main || f.opts.length;
        var more = thMore || f.opts.slice(nMain).some(function (o) { return o[0] === v; });
        f.opts.forEach(function (o, i) {
            if (i >= nMain && !more) return;
            var th = o[0] === 'custom' ? customTheme(cur.tBg, cur.tAccent) : o[0] === 'auto' ? themeOf({ theme: 'auto' }) : THEMES[o[0]], b = document.createElement('button');
            b.className = 'thcard' + (o[0] === v ? ' on' : '');
            b.innerHTML = '<span class="thn"></span><span class="thsw">' + (o[0] === 'auto' ? [THEMES.soft.bg, THEMES.paper.bg, th.up, th.down] : [th.bg, th.accent, th.up, th.down]).map(function (x) { return '<i style="background:' + x + '"></i>'; }).join('') + '</span>';
            b.querySelector('.thn').textContent = o[1];
            b.onclick = function () {
                setCfg(key, f.k, o[0]);
                if (o[0] !== 'custom' && S(key).palette !== 'kr' && S(key).palette !== 'cb') setCfg(key, 'palette', 'theme');
                rerender();
            };
            grid.appendChild(b);
        });
        if (nMain < f.opts.length && !(more && !thMore)) {
            var mb = document.createElement('button'); mb.className = 'thmore';
            mb.textContent = thMore ? '접기 ▴' : '테마 더 보기 ▾';
            mb.onclick = function () { thMore = !thMore; rerender(); };
            el.appendChild(mb);
        }
    } else if (f.t === 'sel') {
        el.innerHTML = '<div class="top"><span>' + f.label + '</span></div><div class="seg"></div>';
        var seg = el.querySelector('.seg');
        f.opts.forEach(function (o) {
            var b = document.createElement('button'); b.className = o[0] === v ? 'on' : ''; b.textContent = o[1];
            b.onclick = function () { setCfg(key, f.k, o[0]); rerender(); };
            seg.appendChild(b);
        });
    }
    return el;
}

var CFG_TPL = LS.get('cfgTpl', {}); if (!CFG_TPL || typeof CFG_TPL !== 'object') CFG_TPL = {};
var CUR_TPL = LS.get('cfgTplCur', {}); if (!CUR_TPL || typeof CUR_TPL !== 'object') CUR_TPL = {};
var tplOpenKey = null;
function templateBox(key, rerender) {
    var box = document.createElement('div'); box.className = 'dfoot tplbox';
    var list = Array.isArray(CFG_TPL[key]) ? CFG_TPL[key] : [];
    var curName = CUR_TPL[key] && list.some(function (t) { return t.n === CUR_TPL[key]; }) ? CUR_TPL[key] : '';
    if (tplOpenKey === key) {
        var menu = document.createElement('div'); menu.className = 'tplmenu';
        list.forEach(function (t, i) {
            var r = document.createElement('div'); r.className = 'tplrow';
            var isCur = curName === t.n;
            r.innerHTML = '<button class="ap"></button><button class="rm" aria-label="삭제">✕</button>';
            r.querySelector('.ap').innerHTML = (isCur ? '<span style="color:var(--gold)">● </span>' : '') + escHtml(t.n);
            r.querySelector('.ap').onclick = function () {
                var cfgs = _.getCFGS();
                cfgs[key] = JSON.parse(JSON.stringify(t.v || {})); _.clearCfgCache(key); _.saveCfg();
                CUR_TPL[key] = t.n; LS.set('cfgTplCur', CUR_TPL);
                tplOpenKey = null;
                var d = SCHEMA[key]; if (d.onChange) d.onChange(S(key), null);
                rerender(); toast('"' + t.n + '" 적용');
            };
            r.querySelector('.rm').onclick = function () {
                if (CUR_TPL[key] === t.n) { delete CUR_TPL[key]; LS.set('cfgTplCur', CUR_TPL); }
                list.splice(i, 1); CFG_TPL[key] = list; LS.set('cfgTpl', CFG_TPL); rerender();
            };
            menu.appendChild(r);
        });
        var add = document.createElement('div'); add.className = 'tplrow';
        add.innerHTML = '<input type="text" maxlength="24" placeholder="이 설정만 따로 저장"><button class="sv">저장</button>';
        var inp = add.querySelector('input');
        var doSave = function () {
            var name = inp.value.trim() || ('템플릿 ' + (list.length + 1));
            var v = JSON.parse(JSON.stringify(_.getCFGS()[key] || {})), at = -1;
            list.forEach(function (t, i) { if (t.n === name) at = i; });
            if (at >= 0) list[at].v = v; else list.push({ n: name, v: v });
            if (list.length > 20) list.shift();
            CFG_TPL[key] = list; LS.set('cfgTpl', CFG_TPL);
            CUR_TPL[key] = name; LS.set('cfgTplCur', CUR_TPL);
            rerender(); toast('"' + name + '" 저장');
        };
        inp.onclick = function (e) { e.stopPropagation(); };
        inp.onkeydown = function (e) { if (e.key === 'Enter') doSave(); };
        add.querySelector('.sv').onclick = doSave;
        menu.appendChild(add);
        if (!list.length) menu.appendChild(noteRow('이 항목의 세부 설정만 저장해요 (차트 전체 백업은 지표 › 지표 프로필).'));
        box.appendChild(menu);
    }
    var bar = document.createElement('div'); bar.className = 'drow';
    bar.innerHTML = '<button class="tplb">템플릿' + (curName ? ' · ' + escHtml(curName) : (list.length ? ' ' + list.length : '')) + ' ' + (tplOpenKey === key ? '▾' : '▴') + '</button><span></span><button class="tplreset">기본값</button>';
    bar.querySelector('.tplb').onclick = function () { tplOpenKey = tplOpenKey === key ? null : key; rerender(); };
    bar.querySelector('.tplreset').onclick = function () { tplOpenKey = null; _.resetCfg(key); rerender(); toast('기본값으로 되돌렸어요'); };
    box.appendChild(bar);
    return box;
}
// An explanation laid out like a wiki page: the first paragraph is the title (a "(...)" at its end becomes a subtitle),
// the next one the lead. Lines that start with "•", or read "label: text" with a short label, become rows of one rounded
// card; a strength label (잘 맞음, 조금 맞음, 효과 없음, 반대로 감, 방향 없음) becomes a coloured tag. Paragraphs after a card
// are side notes in smaller, quieter type.
var HELP_TAGS = { '잘 맞음': 'good', '조금 맞음': 'weak', '효과 없음': 'none', '반대로 감': 'bad', '방향 없음': 'info' };
function helpRow(line) {
    var row = document.createElement('div'); row.className = 'h-row';
    var m = /^([^:.,]{1,20}):\s+(.+)$/.exec(line), txt = document.createElement('div'); txt.className = 'h-txt';
    if (m) {
        var lab = m[1].replace(/\s*\((강|약)\)$/, ''), tag = HELP_TAGS[lab];
        var l = document.createElement('span'); l.className = tag ? 'h-tag ' + tag : 'h-lab'; l.textContent = lab;
        if (tag) { row.className += ' tagged'; row.appendChild(l); } else txt.appendChild(l);
        txt.appendChild(document.createTextNode(m[2]));
    } else txt.textContent = line;
    row.appendChild(txt);
    return row;
}
function helpBox(text) {
    var box = document.createElement('div'); box.className = 'help';
    var paras = String(text).split('\n\n'), seenCard = false, seenLead = false;
    paras.forEach(function (para, i) {
        if (i === 0) {
            var m = /^(.+?)\s*\(([^()]+)\)$/.exec(para), t = document.createElement('div'); t.className = 'h-title';
            t.textContent = m ? m[1] : para; box.appendChild(t);
            if (m) { var sub = document.createElement('div'); sub.className = 'h-sub'; sub.textContent = m[2]; box.appendChild(sub); }
            return;
        }
        var card = null;
        para.split('\n').forEach(function (line) {
            line = line.trim(); if (!line) return;
            var bullet = /^•\s*/.test(line); line = line.replace(/^•\s*/, '');
            if (bullet || /^[^:.,]{1,20}:\s/.test(line)) {
                if (!card) { card = document.createElement('div'); card.className = 'h-card'; box.appendChild(card); seenCard = true; }
                card.appendChild(helpRow(line));
                return;
            }
            card = null;
            var p = document.createElement('p'); p.className = !seenLead && !seenCard ? 'h-lead' : seenCard ? 'h-note' : 'h-p';
            p.textContent = line; box.appendChild(p); seenLead = true;
        });
    });
    return box;
}
function helpTextOf(key) {
    var def = SCHEMA[key]; if (!def) return HELP[key] || '';
    var extra = def.fields.filter(function (f) { return f.t === 'note'; }).map(function (f) { return f.label; });
    var help = def.help || HELP[key];
    if (extra.length) help = (help || def.title) + '\n\n' + extra.join('\n\n');
    return help || '';
}
function openSettings(key, back) {
    var def = SCHEMA[key]; if (!def) return;
    sheetOnClose = null;
    if (settingsKey !== key) tplOpenKey = null;
    var sheet = $('sheet'), keep = settingsKey === key ? sheet.scrollTop : 0;
    settingsKey = key; sheet.innerHTML = '';
    var h = document.createElement('h3');
    h.innerHTML = (back ? '<button class="back" aria-label="뒤로">‹</button>' : '') + '<span>' + def.title + '</span><button class="x" aria-label="닫기">✕</button>';
    h.querySelector('.x').onclick = closeSheet;
    if (back) h.querySelector('.back').onclick = back;
    sheet.appendChild(h);
    var rerender = function () { openSettings(key, back); };
    var help = helpTextOf(key);
    if (help) {
        var tabs = document.createElement('div'); tabs.className = 'dtabs';
        [['set', '설정'], ['help', '설명']].forEach(function (t) {
            var b = document.createElement('button'); b.textContent = t[1]; b.className = (helpTab[key] ? 'help' : 'set') === t[0] ? 'on' : '';
            b.onclick = function () { helpTab[key] = t[0] === 'help'; sheet.scrollTop = 0; openSettings(key, back); };
            tabs.appendChild(b);
        });
        sheet.appendChild(tabs);
        if (helpTab[key]) { sheet.appendChild(helpBox(help)); $('sheet_bg').classList.remove('find'); $('sheet_bg').classList.add('show', 'live', 'cfg'); syncSheetOpen(); sheet.scrollTop = 0; backState(); return; }
    }
    var inApp = !!(window.AndroidBridge && typeof window.AndroidBridge.alertsGet === 'function');
    if (key === 'chart') [
        ['위키', '', function () { if (CF.openGuide) CF.openGuide(function () { openSettings('chart', back); }); }],
        ['시세 줄', ({ off: '끔', fav: '내 목록', vol: '거래대금', up: '상승률', down: '하락률' })[S('watch').mode], function () { openSettings('watch', function () { openSettings('chart', back); }); }],
        ['바 리플레이', '', function () { if (CF._rp) CF._rp.pick(); }],
        ['차트 이미지 공유', '', function () { if (CF._rp) CF._rp.share(); }],
        inApp ? null : ['계정 · 동기화', '', function () { if (CF.openSync) CF.openSync(function () { openSettings('chart', back); }); }]
    ].filter(Boolean).forEach(function (a) {
        sheet.appendChild(navRow(a[0], a[1], a[2]));
    });
    var adv = [], inAdv = false;
    def.fields.forEach(function (f) {
        if (f.t === 'sec') inAdv = !!f.adv;
        if (f.t === 'note') return;
        var r = buildField(key, f, rerender); if (!r) return;
        if (inAdv || f.adv) adv.push(r); else sheet.appendChild(r);
    });
    var advFields = adv.filter(function (r) { return r.className !== 'sec'; });
    if (advFields.length) {
        var ab = document.createElement('button'); ab.className = 'advb' + (advOpen[key] ? ' on' : '');
        ab.textContent = '세부 설정 ' + (advOpen[key] ? '▴' : '▾');
        ab.onclick = function () {
            advOpen[key] = !advOpen[key]; rerender();
            if (advOpen[key]) requestAnimationFrame(function () { var x = $('sheet').querySelector('.advb'); if (x && x.scrollIntoView) x.scrollIntoView({ block: 'start', behavior: 'smooth' }); });
        };
        sheet.appendChild(ab);
        if (advOpen[key]) adv.forEach(function (r) { sheet.appendChild(r); });
    }
    sheet.appendChild(templateBox(key, rerender));
    $('sheet_bg').classList.remove('find');
    $('sheet_bg').classList.add('show', 'live', 'cfg');
    syncSheetOpen();
    sheet.scrollTop = keep;
    backState();
}
$('cfg_btn').onclick = function () { openSettings('chart'); };
window.openChartSettingsAt = function (what) {
    helpTab.chart = false;
    openSettings('chart');
    setTimeout(function () {
        if (settingsKey !== 'chart' || !$('sheet_bg').classList.contains('show')) return;
        var sh = $('sheet'), t = null;
        if (what === 'theme') { var g = sh.querySelector('.thgrid'); t = g && (g.closest('.fld') || g); }
        else sh.querySelectorAll('.fld').forEach(function (f) { if (!t && f.textContent.indexOf('상승 / 하락 색') === 0) t = f; });
        if (!t) return;
        var head = sh.querySelector(':scope > .dtabs') || sh.querySelector(':scope > h3');
        sh.scrollTop += t.getBoundingClientRect().top - (head ? head.getBoundingClientRect().bottom : sh.getBoundingClientRect().top) - 8;
    }, 60);
};

// ---- indicator profiles & catalog -----------------------------------------------------------------------------------
var IND_SETS = LS.get('indSets', []); if (!Array.isArray(IND_SETS)) IND_SETS = [];
var BUILTIN_SETS = [
    {
        n: '기본',
        d: 'EMA 20·50·200 · Key Levels · VP(좌) · Liq Map(우) / 하단 1창: CVD·OI·RSI',
        ind: { vol: true, ema: true, levels: true, vp: true, liqmap: true, exh: true, rsi: true, cvd: true, oi: true },
        cfg: {
            vol: { maOn: true, maLen: 20, opacity: 28, height: 13 },
            ema: { lines: [{ p: 20, c: '#FF9800', w: 1, t: 'ema', on: true }, { p: 50, c: '#2962FF', w: 1, t: 'ema', on: true }, { p: 200, c: '#E6EDF3', w: 2, t: 'ema', on: true }] },
            levels: { day: true, week: true, dopen: false, wopen: false, style: 'dashed', labels: true, lpos: 'axis', cDay: '#8FA3BF', cWeek: '#D4A853' },
            vp: { side: 'left', width: 14, opacity: 14 },
            liqmap: { side: 'right', mode: 'all', palette: 'dual', barW: 14, opacity: 32, labels: true, count: 6, lines: 'off' },
            exh: { sc: true, low: true, high: false, tags: false, auto: true, len: 20 },
            rsi: { period: 14, color: '#A78BFA', width: 1, levels: true, ob: 70, os: 30, band: true, mid: false, maOn: false },
            cvd: { color: '#26C6DA', width: 2, delta: true, unit: 'usd', reset: 'none', spot: true, spotColor: '#CBD5E1', xex: false },
            oi: { color: '#F59E0B', width: 2 }
        },
        lay: { groups: [['cvd', 'oi', 'rsi']], main: [], h: { cvd: 0.22, oi: 0.22, rsi: 0.22 }, col: { cvd: true, oi: true, rsi: true }, mainH: 1 }
    },
    {
        n: '고급',
        d: '기본 + VWAP · DO · VP·Liq Map(좌) · Depth(우) / 하단 1창: CVD·OI·RSI',
        ind: { vol: true, ema: true, vwap: true, levels: true, vp: true, liqmap: true, depth: true, exh: true, rsi: true, cvd: true, oi: true },
        cfg: {
            vol: { maOn: true, maLen: 20, opacity: 24, height: 12 },
            ema: { lines: [{ p: 20, c: '#FF9800', w: 1, t: 'ema', on: true }, { p: 50, c: '#2962FF', w: 1, t: 'ema', on: true }, { p: 200, c: '#E6EDF3', w: 2, t: 'ema', on: true }] },
            vwap: { anchor: 'day', color: '#E879F9', width: 1, b1: false, b2: false },
            levels: { day: true, week: true, dopen: true, wopen: false, style: 'dashed', labels: true, lpos: 'axis', cDay: '#8FA3BF', cWeek: '#D4A853' },
            vp: { side: 'left', width: 12, opacity: 12 },
            liqmap: { side: 'left', mode: 'top', palette: 'dual', barW: 13, opacity: 32, labels: true, count: 6, lines: 'off' },
            depth: { xex: false, bars: true, side: 'right', barW: 14, opacity: 24, rowPx: 5, walls: 6, labels: true, lines: 'off' },
            exh: { sc: true, low: true, high: false, tags: false, auto: true, len: 20 },
            rsi: { period: 14, color: '#A78BFA', width: 1, levels: true, ob: 70, os: 30, band: true, mid: false, maOn: false },
            cvd: { color: '#26C6DA', width: 2, delta: true, unit: 'usd', reset: 'none', spot: true, spotColor: '#CBD5E1', xex: false },
            oi: { color: '#F59E0B', width: 2 }
        },
        lay: { groups: [['cvd', 'oi', 'rsi']], main: [], h: { cvd: 0.22, oi: 0.22, rsi: 0.22 }, col: { cvd: true, oi: true, rsi: true }, mainH: 1 }
    }
];
var curIndProfile = LS.get('curIndProfile', BUILTIN_SETS[0].n);
function snapshotSet(name) {
    _.readPaneHeights();
    var on = {}; Object.keys(ind).forEach(function (k) { if (ind[k]) on[k] = true; });
    var cfgCopy = JSON.parse(JSON.stringify(_.getCFGS() || {}));
    delete cfgCopy.chart; delete cfgCopy.watch;
    var paneLay = _.paneLay;
    return {
        n: name, ind: on, cfg: cfgCopy,
        lay: JSON.parse(JSON.stringify({ groups: paneLay.groups, main: paneLay.main, h: paneLay.h, col: paneLay.col, mainH: paneLay.mainH, auto: paneLay.auto }))
    };
}
var PREV_NAME = '직전 설정';
function undoIndSet() {
    var p = LS.get('indPrev', null); if (!p) return;
    applyIndSet(p, true); toast('프로필 적용 전 설정으로 되돌렸어요');
    if ($('sheet_bg').classList.contains('show') && settingsKey == null) openIndicators();
}
var indSetGen = 0, undoAt = 0;
function applyIndSet(set, silent) {
    indSetGen++;
    if (Date.now() - undoAt < 9000) { undoAt = 0; $('toast').className = ''; }
    if (!silent && set.n !== PREV_NAME) { var prev = snapshotSet(PREV_NAME); prev.was = curIndProfile; LS.set('indPrev', prev); }
    Object.keys(ind).forEach(function (k) { ind[k] = !!(set.ind && set.ind[k]); });
    _.clearHiddenInd();
    LS.set('ind', ind);
    if (set.cfg !== undefined) {
        var oldCfgs = _.getCFGS();
        var keepChart = oldCfgs.chart ? JSON.parse(JSON.stringify(oldCfgs.chart)) : {};
        var keepWatch = oldCfgs.watch ? JSON.parse(JSON.stringify(oldCfgs.watch)) : null;
        var nextCfgs = JSON.parse(JSON.stringify(set.cfg || {}));
        nextCfgs.chart = keepChart;
        nextCfgs.chart.merge = false;
        if (_.syncLastMerge) _.syncLastMerge(false);
        if (keepWatch) nextCfgs.watch = keepWatch; else delete nextCfgs.watch;
        _.setCFGS(nextCfgs);
        LS.set('cfg', nextCfgs);
        CUR_TPL = {}; LS.set('cfgTplCur', CUR_TPL);
    }
    if (set.lay) {
        var l = JSON.parse(JSON.stringify(set.lay)), paneLay = _.paneLay;
        paneLay.groups = l.groups || []; paneLay.main = l.main || []; paneLay.h = l.h || {}; paneLay.col = l.col || {}; paneLay.mainH = l.mainH || 1; paneLay.max = null; paneLay.auto = l.auto !== false;
        _.savePaneLay();
    }
    curIndProfile = set.n === PREV_NAME ? (set.was || '내 설정') : set.n; LS.set('curIndProfile', curIndProfile);
    _.applyChartCfg();
    _.relayout(true);
    _.recomputeInd();
    _.applyIndicators();
    Object.keys(SCHEMA).forEach(function (k) { if (k !== 'chart' && k !== 'watch' && SCHEMA[k].onChange) try { SCHEMA[k].onChange(S(k), null); } catch (e) { /* ignore */ } });
    if (!silent) toast('"' + set.n + '" 프로필을 적용했어요', '되돌리기', undoIndSet);
}
function resetAllIndStyles() {
    if (!window.confirm('켜 둔 지표 · 창 배치 · 차트 테마는 그대로 두고,\n모든 지표의 보이는 모습(버블·글자·선·색 등)만 최신 기본값으로 초기화할까요?\n\n(초기화 직후 "되돌리기"로 바로 복구할 수 있어요)')) return;
    var prev = snapshotSet(PREV_NAME); prev.was = curIndProfile; LS.set('indPrev', prev);
    _.clearCfgSaveT();
    var cfgs = _.getCFGS();
    Object.keys(cfgs).forEach(function (k) { if (k !== 'chart' && k !== 'watch') delete cfgs[k]; });
    _.clearCfgCache();
    LS.set('cfg', cfgs);
    CUR_TPL = {}; LS.set('cfgTplCur', CUR_TPL);
    _.recomputeInd();
    _.applyIndicators();
    Object.keys(SCHEMA).forEach(function (k) { if (k !== 'chart' && k !== 'watch' && SCHEMA[k].onChange) try { SCHEMA[k].onChange(S(k), null); } catch (e) { /* ignore */ } });
    CF.redrawNow();
    CF.scheduleLegend();
    toast('모든 지표의 보이는 모습만 최신 기본값으로 초기화했어요', '되돌리기', undoIndSet);
    if ($('sheet_bg').classList.contains('show') && settingsKey == null) openIndicators();
}
function setsBox() {
    var box = document.createElement('div'); box.className = 'tplbox';
    var bar = document.createElement('div'); bar.className = 'drow';
    bar.innerHTML = '<button class="tplb">지표 프로필 · ' + escHtml(curIndProfile) + ' ' + (setsOpen ? '▴' : '▾') + '</button><span style="flex:1"></span><button class="tplreset">모습만 초기화</button>';
    bar.querySelector('.tplb').onclick = function () { setsOpen = !setsOpen; openIndicators(); };
    bar.querySelector('.tplreset').onclick = resetAllIndStyles;
    box.appendChild(bar);
    if (!setsOpen) return box;
    var menu = document.createElement('div'); menu.className = 'tplmenu';
    menu.appendChild(noteRow('지표 · 설정 · 창 배치를 한 번에 저장하고 전환해요.'));
    function row(st, mine, onApply) {
        var r = document.createElement('div'); r.className = 'tplrow';
        var isCur = curIndProfile === st.n;
        r.innerHTML = '<button class="ap"></button>' + (mine ? '<button class="rm" aria-label="삭제">✕</button>' : '');
        r.querySelector('.ap').innerHTML = (isCur ? '<span style="color:var(--gold)">● </span>' : '') + escHtml(st.n) + '<small style="display:block;color:var(--muted);font-size:11px">' + escHtml(st.d || (Object.keys(st.ind || {}).filter(function (k) { return st.ind[k]; }).length + '개 지표 · 세부 설정 포함')) + '</small>';
        r.querySelector('.ap').onclick = onApply || function () { setsOpen = false; applyIndSet(st); openIndicators(); };
        if (mine) r.querySelector('.rm').onclick = function () {
            if (!window.confirm('"' + st.n + '" 프로필을 지울까요?')) return;
            var j = IND_SETS.indexOf(st); if (j >= 0) IND_SETS.splice(j, 1);
            if (curIndProfile === st.n) { curIndProfile = '내 설정'; LS.set('curIndProfile', curIndProfile); }
            LS.set('indSets', IND_SETS); openIndicators();
        };
        menu.appendChild(r);
    }
    var prev = LS.get('indPrev', null);
    if (prev) row({ n: PREV_NAME, d: (prev.was ? '"' + prev.was + '" 때의 지표 · 세부 설정 · 창 배치' : '마지막으로 프로필을 고르기 직전의 설정') }, false, function () { undoIndSet(); });
    if (!IND_SETS.length) { var none = document.createElement('div'); none.className = 'tplrow'; none.innerHTML = '<small style="color:var(--muted);padding:10px 12px">저장한 프로필이 없어요. 아래에서 지금 설정을 저장해 두세요.</small>'; menu.appendChild(none); }
    IND_SETS.forEach(function (st) { row(st, true); });
    BUILTIN_SETS.forEach(function (st) { row(st, false); });
    var add = document.createElement('div'); add.className = 'tplrow';
    add.innerHTML = '<input type="text" maxlength="24" placeholder="예: 내 메인 백업"><button class="sv">저장</button>';
    var inp = add.querySelector('input');
    var saveProf = function () {
        _.readPaneHeights();
        var name = inp.value.trim() || ('내 프로필 ' + (IND_SETS.length + 1));
        var st = snapshotSet(name), at = -1;
        IND_SETS.forEach(function (x, j) { if (x.n === name) at = j; });
        if (at >= 0) IND_SETS[at] = st; else IND_SETS.push(st);
        if (IND_SETS.length > 20) IND_SETS.shift();
        curIndProfile = name; LS.set('curIndProfile', curIndProfile);
        LS.set('indSets', IND_SETS); toast('"' + name + '" 프로필 저장'); openIndicators();
    };
    inp.onclick = function (e) { e.stopPropagation(); };
    inp.onkeydown = function (e) { if (e.key === 'Enter') saveProf(); };
    add.querySelector('.sv').onclick = saveProf;
    menu.appendChild(add);
    box.appendChild(menu);
    return box;
}
var IND_TABS = [['all', '전체'], ['fav', '★ 즐겨찾기'], ['basic', '기본'], ['flow', '오더플로우'], ['tools', '도구']];
function indSpecs() {
    var maLines = S('ma').lines.filter(function (l) { return l.on; }).map(function (l) { return l.p; }).join(' · ');
    var b = S('boll'), r = S('rsi'), m = S('macd');
    return {
        basic: [
            ['Volume', '거래량', 'vol'],
            ['MA', maLines, 'ma'],
            ['EMA', S('ema').lines.filter(function (l) { return l.on; }).map(function (l) { return l.p; }).join(' · '), 'ema'],
            ['VWAP', ({ day: 'Day', week: 'Week', month: 'Month' })[S('vwap').anchor], 'vwap'],
            ['Bollinger Bands', b.period + ', ' + b.mult, 'boll'],
            ['Supertrend', S('st').period + ', ' + S('st').factor, 'st'],
            ['Key Levels', 'PWH · PWL · PDH · PDL · DO', 'levels'],
            ['Volume Profile', 'VP · POC · VA', 'vp'],
            ['RSI', String(r.period), 'rsi'],
            ['MACD', m.fast + ', ' + m.slow + ', ' + m.signal, 'macd']
        ],
        flowCore: [
            ['Exhaustion', 'SC · EXH · 소진', 'exh'],
            ['CVD · Delta', '선물 · 현물', 'cvd'],
            ['Open Interest', 'OI · 미결제약정', 'oi'],
            ['Funding Rate', '펀딩비', 'fund'],
            ['Liquidations', '실시간 청산', 'liq']
        ],
        flowPro: [
            ['Liq Map', '예상 청산맵', 'liqmap'],
            ['Orderbook Depth', '호가 벽', 'depth'],
            ['Heatmap', '호가 히트맵', 'heat'],
            ['DOM · Tape', '호가 · 체결', 'dom'],
            ['Footprint', '풋프린트', 'fp'],
            ['Whale CVD', '크기별 CVD', 'whale'],
            ['Multi-Exchange', '거래소 합산 · 배터리 주의', 'xex'],
            ['L/S Ratio', '롱숏 비율', 'lsr'],
            ['Coinbase Prem', '코인베이스 프리미엄', 'cbp']
        ],
        tools: [
            ['Auto S/R', 'OB · 추세선 · 자동 분석', 'auto'],
            ['DVOL', 'BTC · ETH · 내재변동성', 'dvol']
        ]
    };
}
function openIndicators() {
    settingsKey = null;
    var sp = indSpecs(), flowAll = sp.flowCore.concat(sp.flowPro), allSpecs = sp.basic.concat(flowAll, sp.tools);
    var cmpNames = _.cmpSyms().map(function (s) { return s.replace(/USDT$/, ''); }).join(' · ');
    var toolNavRows = function () {
        return [
            navRow('시장 브리핑', '7년 실측 · 리스크 · AI 복사', function () { if (CF.openBrief) CF.openBrief(); }),
            navRow('코인 비교', cmpNames, _.openCompare),
            navRow('위키', '', function () { if (CF.openGuide) CF.openGuide(openIndicators); })
        ];
    };
    var hasOn = function (arr) { return arr.some(function (x) { return !!ind[x[2]]; }); };
    var tabHas = { basic: hasOn(sp.basic), flow: hasOn(flowAll), tools: hasOn(sp.tools) };
    var tabBar = document.createElement('div'); tabBar.className = 'ind-tabs';
    IND_TABS.forEach(function (t) {
        var b = document.createElement('button');
        b.className = (indTab === t[0] ? 'on' : '') + (tabHas[t[0]] ? ' has' : '');
        b.setAttribute('data-tab', t[0]);
        b.textContent = t[1];
        b.onclick = function () {
            if (indTab === t[0]) return;
            indTab = t[0]; LS.set('indTab', indTab);
            openIndicators();
            $('sheet').scrollTop = 0;
        };
        tabBar.appendChild(b);
    });
    var rows = [
        indSearchBox('지표 검색', false, function (q) {
            if (indTab === 'all') return [];
            var out = [];
            allSpecs.forEach(function (x) {
                var hay = (x[0] + ' ' + x[1] + ' ' + x[2] + ' ' + (IND_KW[x[2]] || '')).toLowerCase();
                if (q.split(' ').every(function (tok) { return hay.indexOf(tok) >= 0; })) out.push(switchRow(x[0], x[1], x[2], true, true));
            });
            toolNavRows().forEach(function (r) {
                if (!r.classList || !r.classList.contains('row-opt')) return;
                var hay = ((r.textContent || '') + ' ' + (r.getAttribute('data-kw') || '')).toLowerCase();
                if (q.split(' ').every(function (tok) { return hay.indexOf(tok) >= 0; })) out.push(r);
            });
            return out;
        }),
        tabBar,
        setsBox()
    ];
    if (indTab === 'fav') {
        var favs = allSpecs.filter(function (x) { return isIndFav(x[2]); });
        if (favs.length) {
            rows.push(sectionTitle('즐겨찾기 (' + favs.length + ')'));
            favs.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        } else {
            rows.push(noteRow('지표 왼쪽의 ☆을 눌러 자주 쓰는 지표만 모아두세요.'));
        }
        var onNow = allSpecs.filter(function (x) { return ind[x[2]] && !isIndFav(x[2]); });
        if (onNow.length) {
            rows.push(sectionTitle('지금 켜진 지표'));
            onNow.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        }
    } else if (indTab === 'basic') {
        rows.push(sectionTitle('기본 · 추세 · 모멘텀'));
        sp.basic.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
    } else if (indTab === 'flow') {
        rows.push(sectionTitle('핵심 수급 · 소진'));
        sp.flowCore.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        rows.push(sectionTitle('고급 오더플로우 · 호가'));
        sp.flowPro.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
    } else if (indTab === 'tools') {
        rows.push(sectionTitle('자동 분석 · 변동성'));
        sp.tools.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        rows.push(sectionTitle('도구'));
        rows = rows.concat(toolNavRows());
    } else {
        rows.push(sectionTitle('도구'));
        rows = rows.concat(toolNavRows());
        rows.push(sectionTitle('기본 · 추세 · 모멘텀'));
        sp.basic.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        rows.push(sectionTitle('핵심 수급 · 소진'));
        sp.flowCore.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        rows.push(sectionTitle('고급 오더플로우 · 호가'));
        sp.flowPro.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        rows.push(sectionTitle('자동 분석 · 변동성'));
        sp.tools.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
    }
    openSheet('지표', rows);
}
function indSearchBox(placeholder, noHooks, crossTab) {
    var w = document.createElement('div'); w.className = 'isearch';
    w.innerHTML = '<input type="search" placeholder="' + escHtml(placeholder || '지표 검색') + '" autocomplete="off" spellcheck="false">';
    var inp = w.querySelector('input'), extra = document.createElement('div'), seq = 0;
    extra.className = 'card-wrap';
    inp.onfocus = function () { $('sheet_bg').classList.add('find'); $('sheet').scrollTop = 0; };
    inp.onblur = function () { if (!inp.value.trim()) $('sheet_bg').classList.remove('find'); };
    inp.oninput = function () {
        var q = inp.value.trim().toLowerCase().replace(/\s+/g, ' '), my = ++seq, sheet = $('sheet');
        if (!extra.parentNode) w.parentNode.insertBefore(extra, w.nextSibling);
        extra.innerHTML = '';
        var useCross = !!(q && crossTab && indTab !== 'all'), shownCount = 0;
        Array.prototype.forEach.call(sheet.children, function (c) {
            if (c === w || c === extra || c.tagName === 'H3') return;
            if (!q) { c.style.display = ''; return; }
            if (useCross) { c.style.display = 'none'; return; }
            var hay = ((c.textContent || '') + ' ' + (c.getAttribute('data-kw') || '')).toLowerCase();
            var hit = c.classList.contains('row-opt') && q.split(' ').every(function (t) { return hay.indexOf(t) >= 0; });
            c.style.display = hit ? '' : 'none';
            if (hit) shownCount++;
        });
        if (useCross) crossTab(q).forEach(function (r) { extra.appendChild(r); shownCount++; });
        var emptyEl = null;
        function syncEmpty() {
            if (!q) { if (emptyEl && emptyEl.parentNode) emptyEl.remove(); emptyEl = null; return; }
            var hasAny = shownCount > 0 || extra.querySelector('.row-opt');
            if (!hasAny && !emptyEl) { emptyEl = noteRow('찾는 지표가 없어요'); extra.appendChild(emptyEl); }
            else if (hasAny && emptyEl) { emptyEl.remove(); emptyEl = null; }
        }
        if (!q || noHooks) { syncEmpty(); return; }
        _.indSearchHooks.forEach(function (h) {
            try { h(q, function (rows) { if (my === seq && rows && rows.length) { rows.forEach(function (r) { extra.appendChild(r); shownCount++; }); syncEmpty(); } }); } catch (e) { console.error(e); }
        });
        syncEmpty();
    };
    return w;
}
$('ind_btn').onclick = openIndicators;

// Publish onto CF and CF._sheets before sibling scripts and DOMContentLoaded run
CF.openSheet = openSheet;
CF.closeSheet = closeSheet;
CF.openSettings = openSettings;
CF.openIndicators = openIndicators;
CF.sectionTitle = sectionTitle;
CF.noteRow = noteRow;
CF.navRow = navRow;
CF.colorStrip = colorStrip;
CF.helpBox = helpBox;
CF.helpTextOf = helpTextOf;
CF.searchBox = function (ph) { return indSearchBox(ph, true); };
CF._sheets = {
    openSheet: openSheet, closeSheet: closeSheet, syncSheetOpen: syncSheetOpen,
    setOnClose: function (fn) { sheetOnClose = fn; },
    settingsKey: function () { return settingsKey; },
    openSettings: openSettings, openIndicators: openIndicators, indSearchBox: indSearchBox,
    fldRow: fldRow, swRow: swRow,
    openIntervalPicker: openIntervalPicker, ivFav: function () { return IV_FAV; },
    clearCurTpl: function (key) { if (CUR_TPL && CUR_TPL[key]) { delete CUR_TPL[key]; LS.set('cfgTplCur', CUR_TPL); } },
    IND_SETS: IND_SETS, BUILTIN_SETS: BUILTIN_SETS, PREV_NAME: PREV_NAME,
    snapshotSet: snapshotSet, applyIndSet: applyIndSet,
    indSetGen: function () { return indSetGen; },
    markUndo: function () { undoAt = Date.now(); },
    getCurProfile: function () { return curIndProfile; },
    setCurProfile: function (n) { curIndProfile = n; LS.set('curIndProfile', curIndProfile); }
};
})();
