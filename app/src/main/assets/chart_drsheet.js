// Drawing settings sheet (모습 / 좌표 / 보임), drawing list sheet, and text memo sheet.
// Loaded synchronously right after chart_sheets.js (strict ES5).
(function () {
'use strict';
var CF = window.CF;
if (!CF || !CF._ || !CF._sheets) return;
var _ = CF._, SH = CF._sheets, $ = _.$;
var LS = CF.LS, fmtPrice = CF.fmtPrice, logicalOfTime = CF.logicalOfTime;
var openSheet = CF.openSheet, closeSheet = CF.closeSheet, sectionTitle = CF.sectionTitle, noteRow = CF.noteRow, colorStrip = CF.colorStrip;
var toast = CF.toast, backState = CF.backState;
var fldRow = SH.fldRow, swRow = SH.swRow, labelHtml = SH.labelHtml, syncSheetOpen = SH.syncSheetOpen;
var DR = _.DR, DR_TPL = _.DR_TPL, STYLE_KEYS = _.STYLE_KEYS, FIB_PRESETS = _.FIB_PRESETS;
var isFib = _.isFib, fibOf = _.fibOf, fibPreset = _.fibPreset, fixFib = _.fixFib;
var drawingColor = _.drawingColor, drawingVisible = _.drawingVisible, fmtLevel = _.fmtLevel, clampN = _.clampN, escHtml = _.escHtml;
var crosshairTimeFmt = _.crosshairTimeFmt, timeOfLogical = _.timeOfLogical, TOOL_NAME = _.TOOL_NAME;
var refreshDrBar = _.refreshDrBar, refreshRail = _.refreshRail;

var DR_NAMES = { fibext: '피보나치 확장', avwap: '앵커드 VWAP', frvp: '고정 범위 매물대', trend: '추세선', ray: '연장선', hline: '수평선', vline: '수직선', fib: '피보나치 되돌림', rect: '사각형', hray: '수평 레이', arrow: '화살표', channel: '평행 채널', text: '텍스트', long: '롱 포지션', short: '숏 포지션' };
var drEdit = null, drListOpen = false;               // { d, snap, tab, colorFor, tpl }
// a selected drawing taken off the screen (숨김, or off for this interval) is no longer selected: its bar would act on a drawing no one sees
function dropIfHidden(d) { if (DR.sel === d.id && !drawingVisible(d)) DR.sel = null; }

function openDrawingList() {
    var rows = [];
    if (!DR.list.length) rows.push(noteRow('그린 것이 없어요. 왼쪽 도구로 그려 보세요.'));
    DR.list.slice().reverse().forEach(function (d) {
        var r = document.createElement('div'); r.className = 'row-opt'; if (r.setAttribute) r.setAttribute('role', 'button'); r.tabIndex = 0;
        var info = d.type === 'hline' || d.type === 'hray' ? fmtPrice(d.a.price) : d.type === 'text' ? String(d.text || '').split('\n')[0].slice(0, 18) : crosshairTimeFmt(d.a.time);
        r.innerHTML = '<span style="flex:1;min-width:0"><span style="color:' + escHtml(drawingColor(d)) + '">●</span> ' + escHtml(DR_NAMES[d.type] || TOOL_NAME[d.type] || d.type) + '<small>' + escHtml(info) + '</small></span>' +
            '<button class="tag lk" aria-label="잠금">' + (d.lock ? '🔒' : '🔓') + '</button><button class="tag ey" aria-label="보이기">' + (d.hide ? '숨김' : '보임') + '</button><button class="tag rm down" aria-label="삭제">✕</button>';
        r.querySelector('.lk').onclick = function (e) { e.stopPropagation(); d.lock = !d.lock || undefined; DR.save(); refreshRail(); openDrawingList(); };
        r.querySelector('.ey').onclick = function (e) { e.stopPropagation(); d.hide = !d.hide || undefined; dropIfHidden(d); DR.save(); DR.redraw(); refreshRail(); openDrawingList(); };
        r.querySelector('.rm').onclick = function (e) { e.stopPropagation(); DR.list = DR.list.filter(function (x) { return x !== d; }); if (DR.sel === d.id) DR.sel = null; DR.save(); DR.redraw(); refreshRail(); openDrawingList(); };
        // one hidden, or switched off for this interval (보임 tab), is not on screen: nothing to select. With every drawing
        // hidden (rail 숨기기) the row picks it and shows them again, as picking a drawing tool does
        r.onclick = function () {
            if (!drawingVisible(d)) return;
            if (DR.hidden) { DR.hidden = false; LS.set('drHidden', false); }
            DR.sel = d.id; closeSheet(); refreshRail(); DR.redraw();
        };
        rows.push(r);
    });
    if (DR.list.length) {
        var all = document.createElement('button'); all.className = 'reset down'; all.textContent = '모두 지우기';
        all.onclick = function () { DR.list = []; DR.sel = null; DR.save(); DR.redraw(); refreshRail(); openDrawingList(); };
        rows.push(all);
    }
    openSheet('그린 것 · ' + CF.symbol(), rows);
    drListOpen = true;
    SH.setOnClose(function () { drListOpen = false; });
}

// An edited note that is no longer in the chart's list: another coin came on screen while its sheet was open (the app's
// header), or this coin's list was read again. Saving the chart's list then wrote the other coin's drawings and lost the
// edit; it goes to the note of the same id in its own coin's list instead (gone from there: nothing to edit).
function saveAway(sym, id, t) {
    var mine = sym === CF.symbol(), list = mine ? DR.list : LS.list('dr.' + sym), hit = null;
    list.forEach(function (x) { if (x && x.id === id && x.type === 'text') hit = x; });
    if (!hit) return;
    hit.text = t;
    if (mine) DR.save(); else LS.set('dr.' + sym, list);
}
function openTextSheet(d, isNew, back) {
    var box = document.createElement('div'); box.className = 'fld';
    box.innerHTML = '<textarea class="memo" rows="4" maxlength="500" placeholder="메모를 입력해 주세요"></textarea>';
    var ta = box.querySelector('textarea'); ta.value = d.text || '';
    var foot = document.createElement('div'); foot.className = 'dfoot';
    foot.innerHTML = '<div class="drow"><button class="cancel">취소</button><span style="flex:1"></span><button class="ok">확인</button></div>';
    var done = false, sym = CF.symbol();
    function finish(save, ret) {
        if (done) return; done = true;
        var t = ta.value.replace(/\s+$/, '');
        // another coin came on screen while the sheet was open (the app's header): a new note placed at this coin's
        // price and time is not put on that one's chart
        if (isNew && CF.symbol() !== sym) save = false;
        if (save && t && !isNew && DR.list.indexOf(d) < 0) saveAway(sym, d.id, t);
        else if (save && t) { d.text = t; if (isNew) { DR.list.push(d); DR.sel = d.id; } DR.save(); }
        else if (isNew) { /* nothing written: no drawing */ }
        SH.setOnClose(null); closeSheet(); DR.redraw(); refreshRail();
        if (ret && back && CF.symbol() === sym) back();
    }
    foot.querySelector('.cancel').onclick = function () { finish(false, true); };
    foot.querySelector('.ok').onclick = function () { finish(true, true); };
    openSheet(isNew ? '텍스트' : '텍스트 수정', [box], foot, back && function () { finish(false, true); });
    SH.setOnClose(function () { finish(false); });
    setTimeout(function () { try { ta.focus(); } catch (e) { /* ignore */ } }, 50);
}

function openDrawingSettings(d, tab) {
    if (!d) return;
    var same = !!(drEdit && drEdit.d === d);
    if (!same) {
        SH.endSheet();                                  // the sheet it replaces (another drawing's, a note) is finished first
        var snap = JSON.stringify(d);
        if (isFib(d)) { if (!d.fib) d.fib = JSON.parse(JSON.stringify(fibOf(d))); fibOf(d); }
        drEdit = { d: d, snap: snap, tab: 'style', colorFor: null, tpl: false };
    }
    if (tab) drEdit.tab = tab;
    var sheet = $('sheet'), keep = same ? sheet.scrollTop : 0; sheet.innerHTML = '';
    var h = document.createElement('h3');
    h.innerHTML = '<span>' + (DR_NAMES[d.type] || '그림') + '</span><button class="x" aria-label="닫기">✕</button>';
    h.querySelector('.x').onclick = closeSheet;
    sheet.appendChild(h);
    var tabs = document.createElement('div'); tabs.className = 'dtabs';
    [['style', '모습'], ['coords', '좌표'], ['vis', '보임']].forEach(function (t) {
        var b = document.createElement('button'); b.textContent = t[1]; b.className = drEdit.tab === t[0] ? 'on' : '';
        b.onclick = function () { if (!drEdit) return; drEdit.tab = t[0]; drEdit.colorFor = null; drEdit.tpl = false; sheet.scrollTop = 0; openDrawingSettings(d); };
        tabs.appendChild(b);
    });
    sheet.appendChild(tabs);
    var body = drEdit.tab === 'coords' ? drCoords(d) : drEdit.tab === 'vis' ? drVis(d) : isFib(d) ? fibStyle(d) : drStyle(d);
    body.forEach(function (el) { if (el) sheet.appendChild(el); });
    sheet.appendChild(drFooter(d));
    SH.setOnClose(function () { DR.save(); drEdit = null; dropIfHidden(d); refreshRail(); DR.redraw(); });
    $('sheet_bg').classList.remove('cfg', 'find'); $('sheet_bg').classList.add('show', 'live');
    syncSheetOpen();
    sheet.scrollTop = keep;
    backState();
}
function drChanged() { DR.redraw(); }
function rerenderDr() { if (drEdit) openDrawingSettings(drEdit.d); }
function segRow(label, opts, cur, set) {
    var el = document.createElement('div'); el.className = 'fld';
    el.innerHTML = '<div class="top"><span>' + labelHtml(label) + '</span></div><div class="seg"></div>';
    opts.forEach(function (o) {
        var b = document.createElement('button'); b.className = o[0] === cur ? 'on' : ''; b.textContent = o[1];
        b.onclick = function () { set(o[0]); drChanged(); rerenderDr(); };
        el.querySelector('.seg').appendChild(b);
    });
    return el;
}
function colorRow(label, id, cur, set) {
    var dot = document.createElement('span'); dot.className = 'chip-dot'; dot.style.background = cur;
    var el = fldRow(label, dot), top = el.querySelector('.top');
    top.classList.add('disc-btn');
    if (top.setAttribute) top.setAttribute('role', 'button');
    top.tabIndex = 0;
    top.onclick = function () { if (!drEdit) return; drEdit.colorFor = drEdit.colorFor === id ? null : id; rerenderDr(); };
    if (drEdit.colorFor === id) {
        var strip = colorStrip(cur, function (c) { dot.style.background = c; set(c); drChanged(); });
        el.appendChild(strip);
        requestAnimationFrame(function () { if (strip && strip.scrollIntoView) strip.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    }
    return el;
}
function rangeRow(label, min, max, step, unit, cur, set) {
    var cv = isFinite(+cur) ? +cur : min;
    var el = document.createElement('div'); el.className = 'fld';
    el.innerHTML = '<div class="top"><span>' + labelHtml(label) + '</span><span class="val">' + cv + unit + '</span></div>' +
        '<input type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + cv + '">';
    var rg = el.querySelector('input'), vl = el.querySelector('.val');
    rg.oninput = function () { var n = parseFloat(rg.value); vl.textContent = n + unit; set(n); drChanged(); };
    return el;
}
var WIDTHS = [[1, '1px'], [2, '2px'], [3, '3px'], [4, '4px']], DASHES = [[0, '실선 ───'], [1, '파선 - - -'], [2, '점선 · · ·']];
function drStyle(d) {
    var out = [], col = drawingColor(d), t = d.type;
    if (t === 'long' || t === 'short') {
        out.push(numRow('계좌 금액 ($)', d.acc || 1000, 1, 1e9, function (v) { d.acc = v; }));
        out.push(numRow('한 번에 감수할 위험 (%)', d.risk != null ? d.risk : 1, 0.1, 100, function (v) { d.risk = v; }));
        out.push(swRow('수량 · 위험 금액 표시', d.qty !== false, function (v) { d.qty = v; }));
        out.push(noteRow('한 봉에서 목표와 손절에 모두 닿으면 손절로 계산해요.'));
        return out;
    }
    if (t === 'text') {
        out.push(colorRow('글자 색', 'line', col, function (c) { d.col = c; }));
        out.push(segRow('글자 크기', [[11, '작게'], [14, '보통'], [18, '크게'], [24, '아주 크게']], d.fs || 14, function (v) { d.fs = v; }));
        out.push(swRow('배경', !!d.tbg, function (v) { d.tbg = v; }));
        var ed = document.createElement('button'); ed.className = 'reset'; ed.textContent = '내용 고치기';
        ed.onclick = function () { closeSheet(); openTextSheet(d, false, function () { var cur = DR.list.filter(function (x) { return x.id === d.id; })[0]; if (cur) openDrawingSettings(cur); }); };
        out.push(ed);
        return out;
    }
    if (t === 'frvp') {
        return [segRow('가격 구간 수', [[24, '24'], [40, '40'], [60, '60'], [100, '100']], d.rows || 40, function (v) { d.rows = v; }),
            rangeRow('막대 길이 (범위 폭 대비)', 15, 100, 5, '%', d.pw || 40, function (v) { d.pw = v; }),
            noteRow('고른 구간에서 가격별로 거래된 양이에요. 노란 선은 거래가 가장 많았던 가격이에요.')];
    }
    out.push(colorRow(t === 'rect' ? '테두리 색' : '선 색', 'line', col, function (c) { d.col = c; }));
    out.push(segRow('두께', WIDTHS, Math.max(1, Math.round(d.w || 1.6)), function (v) { d.w = v; }));
    out.push(segRow('선 모양', DASHES, d.ds || 0, function (v) { d.ds = v; }));
    if (t === 'channel') {
        out.push(segRow('연장', [['none', '안 함'], ['left', '왼쪽'], ['right', '오른쪽'], ['both', '양쪽']], d.ext || 'none', function (v) { d.ext = v; }));
        out.push(swRow('가운데 선', d.mid !== false, function (v) { d.mid = v; }));
        out.push(swRow('채널 안 채우기', d.fill !== false, function (v) { d.fill = v; }));
        if (d.fill !== false) out.push(rangeRow('채우기 진하기', 0, 40, 1, '%', d.fa != null ? d.fa : 10, function (v) { d.fa = v; }));
    }
    if (t === 'hray') out.push(swRow('가격 라벨', d.lbl !== false, function (v) { d.lbl = v; }));
    if (t === 'avwap') {
        out.push(swRow('표준편차 밴드 (±1σ)', !!d.bands, function (v) { d.bands = v; }));
        out.push(swRow('현재 값 라벨', d.lbl !== false, function (v) { d.lbl = v; }));
        out.push(noteRow('고른 봉부터 거래된 평균 가격이에요. 손잡이로 시작 봉을 옮겨요.'));
    }
    if (t === 'trend') {
        out.push(segRow('연장', [['none', '안 함'], ['left', '왼쪽'], ['right', '오른쪽'], ['both', '양쪽']], d.ext || 'none', function (v) { d.ext = v; }));
        out.push(swRow('통계 표시 (가격 차 · % · 봉 수)', !!d.stats, function (v) { d.stats = v; }));
    }
    if (t === 'hline') {
        out.push(swRow('가격 라벨', d.lbl !== false, function (v) { d.lbl = v; }));
        if (d.lbl !== false) out.push(segRow('라벨 위치', [['right', '오른쪽'], ['left', '왼쪽']], d.lpos || 'right', function (v) { d.lpos = v; }));
    }
    if (t === 'vline') out.push(swRow('시간 라벨', d.lbl !== false, function (v) { d.lbl = v; }));
    if (t === 'rect') {
        out.push(swRow('배경 채우기', d.fill !== false, function (v) { d.fill = v; }));
        if (d.fill !== false) {
            out.push(colorRow('배경 색', 'fill', d.fc || col, function (c) { d.fc = c; }));
            out.push(rangeRow('배경 진하기', 0, 60, 1, '%', d.fa != null ? d.fa : 14, function (v) { d.fa = v; }));
        }
    }
    return out;
}
function fibStyle(d) {
    var f = d.fib, out = [];
    out.push(sectionTitle('레벨'));
    var grid = document.createElement('div'); grid.className = 'fibgrid';
    f.levels.forEach(function (l, i) {
        var cell = document.createElement('div'); cell.className = 'fibcell' + (l.on ? '' : ' off');
        cell.innerHTML = '<button class="cbx' + (l.on ? ' on' : '') + '" aria-label="표시"></button>' +
            '<input type="number" inputmode="decimal" step="any" value="' + fmtLevel(l.v) + '">' +
            '<button class="chip-dot" style="background:' + l.c + '" aria-label="색상"></button>';
        cell.querySelector('.cbx').onclick = function () { l.on = !l.on; drChanged(); rerenderDr(); };
        var inp = cell.querySelector('input');
        inp.onchange = function () { var n = parseFloat(inp.value); if (!isFinite(n)) n = l.v; n = clampN(Math.round(n * 1000) / 1000, -10, 10); inp.value = fmtLevel(n); l.v = n; drChanged(); };
        cell.querySelector('.chip-dot').onclick = function () { if (!drEdit) return; drEdit.colorFor = drEdit.colorFor === 'lv' + i ? null : 'lv' + i; rerenderDr(); };
        grid.appendChild(cell);
    });
    out.push(grid);
    var ci = drEdit.colorFor && drEdit.colorFor.indexOf('lv') === 0 ? +drEdit.colorFor.slice(2) : -1;
    if (ci >= 0 && f.levels[ci]) {
        var pick = document.createElement('div'); pick.className = 'fld';
        pick.innerHTML = '<div class="top"><span>레벨 ' + fmtLevel(f.levels[ci].v) + ' 색</span></div>';
        pick.appendChild(colorStrip(f.levels[ci].c, function (c) {
            f.levels[ci].c = c;
            var dot = grid.children[ci] && grid.children[ci].querySelector('.chip-dot');
            if (dot) dot.style.background = c;
            drChanged();
        }));
        requestAnimationFrame(function () { if (pick && pick.scrollIntoView) pick.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
        out.push(pick);
    }
    out.push(swRow('한 가지 색만 쓰기', f.one, function (v) { f.one = v; }));
    if (f.one) out.push(colorRow('색', 'one', f.oc, function (c) { f.oc = c; }));
    out.push(sectionTitle('선'));
    out.push(segRow('레벨 선 두께', WIDTHS, f.w, function (v) { f.w = v; }));
    out.push(segRow('레벨 선 모양', DASHES, f.ds, function (v) { f.ds = v; }));
    out.push(segRow('연장', [['none', '안 함'], ['left', '왼쪽'], ['right', '오른쪽'], ['both', '양쪽']], f.ext, function (v) { f.ext = v; }));
    out.push(swRow('추세선 (두 점 연결)', f.trend, function (v) { f.trend = v; }));
    if (f.trend) out.push(colorRow('추세선 색', 'trend', f.tc, function (c) { f.tc = c; }));
    out.push(swRow('배경 채우기', f.bg, function (v) { f.bg = v; }));
    if (f.bg) out.push(rangeRow('배경 진하기', 1, 40, 1, '%', f.bga, function (v) { f.bga = v; }));
    out.push(sectionTitle('라벨'));
    out.push(segRow('레벨 표시', [['val', '값 0.618'], ['pct', '퍼센트 61.8%'], ['off', '숨김']], f.lvl, function (v) { f.lvl = v; }));
    out.push(swRow('가격 표시', f.price, function (v) { f.price = v; }));
    out.push(segRow('라벨 위치', [['left', '왼쪽'], ['right', '오른쪽']], f.lpos, function (v) { f.lpos = v; }));
    out.push(sectionTitle('계산'));
    // the trend-based extension measures from its third point and has no 0 / 1 to swap: reversing did nothing there
    if (d.type !== 'fibext') out.push(swRow('뒤집기 (0과 1 바꾸기)', f.rev, function (v) { f.rev = v; }));
    out.push(swRow('로그 스케일 기준', f.log, function (v) { f.log = v; }));
    if (d.type !== 'fibext') out.push(noteRow('1은 첫 번째 점, 0은 두 번째 점이에요.'));
    return out;
}
function anchorRows(d, key, label, withPrice, withTime) {
    var el = document.createElement('div'); el.className = 'fld';
    var pt = d[key], prec = CF.precision(), step = Math.pow(10, -prec);
    el.innerHTML = '<div class="top"><span>' + labelHtml(label) + '</span></div>' +
        (withPrice ? '<div class="top"><span class="lbl2">가격</span><input class="pin" type="number" inputmode="decimal" step="' + step + '" value="' + pt.price.toFixed(prec) + '"></div>' : '') +
        (withTime ? '<div class="top"><span class="lbl2">시간</span><span class="tstep"><button class="tag" data-dt="-1">◀</button><span class="tval">' + crosshairTimeFmt(pt.time) + '</span><button class="tag" data-dt="1">▶</button></span></div>' : '');
    var pin = el.querySelector('.pin');
    if (pin) pin.onchange = function () { var n = parseFloat(pin.value); if (isFinite(n) && n > 0) { pt.price = n; drChanged(); } pin.value = pt.price.toFixed(CF.precision()); };
    [].forEach.call(el.querySelectorAll('[data-dt]'), function (b) {
        b.onclick = function () {
            // to the next / previous candle's open: a point inside a candle (a time between candles, or one drawn on a
            // finer interval) went two candles on when it was past the candle's middle
            var l = logicalOfTime(pt.time);
            if (l == null || !isFinite(l)) return;
            var dt = +b.getAttribute('data-dt'), to = dt > 0 ? Math.floor(l + 1e-6) + 1 : Math.ceil(l - 1e-6) - 1;
            // an anchored VWAP starts on a candle: stepped past the newest one it had none, was drawn nowhere and had no
            // handle left to drag it back
            var n = d.type === 'avwap' && CF.candles ? CF.candles().length : 0;
            if (n) to = clampN(to, 0, n - 1);
            pt.time = timeOfLogical(to);
            if ((d.type === 'long' || d.type === 'short') && key === 'a' && d.b && d.c) {
                var lb = logicalOfTime(d.b.time);
                if (lb != null && isFinite(lb)) d.b.time = timeOfLogical(lb + (to - l));
                d.c.time = pt.time;
            }
            el.querySelector('.tval').textContent = crosshairTimeFmt(pt.time); drChanged();
        };
    });
    return el;
}
function numRow(label, v, min, max, set) {
    var nv = isFinite(+v) ? +v : min;
    var el = document.createElement('div'); el.className = 'fld';
    el.innerHTML = '<div class="top"><span>' + labelHtml(label) + '</span><input type="number" inputmode="decimal" step="any" value="' + nv + '"></div>';
    var inp = el.querySelector('input');
    inp.onchange = function () { var n = parseFloat(inp.value); if (!isFinite(n)) n = nv; n = clampN(n, min, max); inp.value = n; set(n); drChanged(); };
    return el;
}
function drCoords(d) {
    if (d.type === 'long' || d.type === 'short') return [anchorRows(d, 'a', '진입', true, true), anchorRows(d, 'b', '목표가', true, false), anchorRows(d, 'c', '손절가', true, false)];
    if (d.type === 'hray' || d.type === 'text') return [anchorRows(d, 'a', '위치', true, true)];
    if (d.type === 'avwap') return [anchorRows(d, 'a', '기준 봉', false, true)];
    if (d.type === 'fibext') return [anchorRows(d, 'a', '1번 점 (추세 시작)', true, true), anchorRows(d, 'b', '2번 점 (추세 끝)', true, true), anchorRows(d, 'c', '3번 점 (되돌림)', true, true)];
    if (d.type === 'frvp') return [anchorRows(d, 'a', '시작', false, true), anchorRows(d, 'b', '끝', false, true)];
    if (d.type === 'hline') return [anchorRows(d, 'a', '가격', true, false)];
    if (d.type === 'vline') return [anchorRows(d, 'a', '시간', false, true)];
    return [anchorRows(d, 'a', d.type === 'fib' ? '1번 점 (레벨 1)' : '1번 점', true, true), anchorRows(d, 'b', d.type === 'fib' ? '2번 점 (레벨 0)' : '2번 점', true, true)];
}
function drVis(d) {
    var v = d.vis || {}, out = [];
    [['m', '1분 ~ 30분'], ['h', '1시간 ~ 12시간'], ['d', '1일 · 3일'], ['w', '주 · 월']].forEach(function (g) {
        out.push(swRow(g[1], v[g[0]] !== false, function (on) {
            var nv = Object.assign({}, d.vis || {}); nv[g[0]] = on;
            d.vis = (nv.m !== false && nv.h !== false && nv.d !== false && nv.w !== false) ? undefined : nv;
        }));
    });
    out.push(noteRow('끈 시간봉에서는 이 그림이 안 보여요.'));
    return out;
}
function drFooter(d) {
    var ft = document.createElement('div'); ft.className = 'dfoot';
    if (drEdit.tpl) {
        var menu = document.createElement('div'); menu.className = 'tplmenu';
        var items = [];
        if (isFib(d)) FIB_PRESETS.forEach(function (pr) { items.push([pr[1], pr[2], function () { fibPreset(pr[0], d.fib); }]); });
        items.push(['기본값으로 저장', '새로 그리는 ' + (DR_NAMES[d.type] || '그림') + '에 이 모양을 써요', function () {
            var t = {}; STYLE_KEYS.forEach(function (k) { if (d[k] !== undefined) t[k] = JSON.parse(JSON.stringify(d[k])); });
            DR_TPL[d.type] = t; LS.set('drTpl', DR_TPL); _.clearFibCaches(); toast('기본값으로 저장했어요');
        }]);
        items.push(['처음 설정으로', '앱 기본 모양으로 되돌려요', function () {
            STYLE_KEYS.forEach(function (k) { delete d[k]; });
            if (d.type === 'fib') d.fib = fixFib(null);
            if (d.type === 'fibext') { d.fib = fibPreset('ext', fixFib(null)); d.fib.trend = true; d.fib.bg = false; }
        }]);
        items.forEach(function (it) {
            var b = document.createElement('button'); b.innerHTML = it[0] + '<small>' + it[1] + '</small>';
            b.onclick = function () { if (!drEdit) return; it[2](); drEdit.tpl = false; drEdit.colorFor = null; drChanged(); rerenderDr(); };
            menu.appendChild(b);
        });
        ft.appendChild(menu);
    }
    var row = document.createElement('div'); row.className = 'drow';
    row.innerHTML = '<button class="tplb">템플릿 ' + (drEdit.tpl ? '▾' : '▴') + '</button><span style="flex:1"></span><button class="cancel">취소</button><button class="ok">확인</button>';
    row.querySelector('.tplb').onclick = function () { if (!drEdit) return; drEdit.tpl = !drEdit.tpl; rerenderDr(); };
    row.querySelector('.cancel').onclick = function () {
        if (!drEdit) { closeSheet(); return; }
        var orig = JSON.parse(drEdit.snap), i = DR.list.indexOf(drEdit.d);
        if (i >= 0) { DR.list[i] = orig; DR.sel = orig.id; }
        drEdit = null; SH.setOnClose(null); closeSheet(); refreshDrBar(); DR.redraw();
    };
    row.querySelector('.ok').onclick = closeSheet;
    ft.appendChild(row);
    return ft;
}

CF._drsheet = {
    open: openDrawingSettings,
    list: openDrawingList,
    text: openTextSheet,
    changed: function () { drChanged(); rerenderDr(); },
    editing: function () { return !!drEdit || drListOpen; }
};
})();
