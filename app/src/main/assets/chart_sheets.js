// Bottom sheets, generic schema settings, per-indicator templates, indicator catalog, search & profiles.
// Loaded synchronously right after chart.js (strict ES5).
(function () {
'use strict';
var CF = window.CF;
if (!CF || !CF._) return;
var _ = CF._, $ = _.$;
var LS = CF.LS, S = CF.S, setCfg = CF.setCfg, ind = CF.ind, toast = CF.toast, backState = CF.backState;
var INTERVALS = _.INTERVALS, SCHEMA = _.SCHEMA, HELP = _.HELP, PALETTE = _.PALETTE, HEX = _.HEX, MAX_LINES = _.MAX_LINES;
var THEMES = _.THEMES, customTheme = _.customTheme, themeOf = _.themeOf, numValue = _.numValue, escHtml = _.escHtml;

// ---- shared row builders (also used by chart_drsheet.js) ------------------------------------------------------------
function fldRow(label, right) {
    var el = document.createElement('div'); el.className = 'fld';
    el.innerHTML = '<div class="top"><span>' + labelHtml(label) + '</span></div>';
    if (right) el.querySelector('.top').appendChild(right);
    return el;
}
function swRow(label, on, set, re) {
    var el = fldRow(label), sw = document.createElement('span'); sw.className = 'switch' + (on ? ' on' : '');
    el.setAttribute('role', 'button'); el.tabIndex = 0; el.setAttribute('aria-pressed', on ? 'true' : 'false');
    el.querySelector('.top').appendChild(sw);
    el.onclick = function () { set(!on); if (re) re(); else if (CF._drsheet) CF._drsheet.changed(); };
    return el;
}
function sectionTitle(t) { var d = document.createElement('div'); d.className = 'sec'; d.textContent = t; return d; }
function noteRow(t) { var d = document.createElement('div'); d.className = 'note'; d.textContent = t; return d; }
function navRow(title, value, onClick) {
    var b = document.createElement('div'); b.className = 'row-opt nav'; b.setAttribute('role', 'button'); b.tabIndex = 0;
    b.innerHTML = '<span class="rt"></span><span class="rv"></span><span class="chev" aria-hidden="true"></span>';
    b.querySelector('.rt').textContent = title; b.querySelector('.rv').textContent = value || '';
    b.onclick = onClick;
    return b;
}

// ---- interval picker: every interval one tap away (▾ on the bar), and which of them the bar shows ----------------------
var IV_FAV = LS.get('ivFav', null);                                  // intervals shown in the bar (null = all)
if (!Array.isArray(IV_FAV)) IV_FAV = null;
function openIntervalPicker() {
    var f = document.createElement('div'), g = document.createElement('div'); g.className = 'seg grid'; g.setAttribute('data-cols', '5'); g.style.setProperty('--cols', 5);
    f.className = 'fld';
    INTERVALS.forEach(function (it) {
        var b = document.createElement('button'), on = it[0] === CF.interval(); b.textContent = it[1]; b.className = on ? 'on' : '';
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.onclick = function () { closeSheet(); CF.changeInterval(it[0]); };
        g.appendChild(b);
    });
    f.appendChild(g);
    openSheet('봉 주기', [f, navRow('위쪽 줄에 보일 봉 주기', '', openIntervalBar)]);
}
function openIntervalBar() {
    var rows = [];
    INTERVALS.forEach(function (it) {
        rows.push(swRow(it[1], !IV_FAV || IV_FAV.indexOf(it[0]) >= 0, function (on) {
            var cur = IV_FAV ? IV_FAV.slice() : INTERVALS.map(function (x) { return x[0]; });
            if (on && cur.indexOf(it[0]) < 0) cur.push(it[0]); if (!on) cur = cur.filter(function (x) { return x !== it[0]; });
            IV_FAV = cur.length === INTERVALS.length ? null : cur; LS.set('ivFav', IV_FAV); _.buildIntervals();
        }, function () { var y = $('sheet').scrollTop; openIntervalBar(); $('sheet').scrollTop = y; }));
    });
    openSheet('위쪽 줄에 보일 봉 주기', rows, null, openIntervalPicker);
}

// ---- sheets shell, drag resize & scroll anchor stability ------------------------------------------------------------
var settingsKey = null, settingsBack = null, helpTab = {}, advOpen = {}, thMore = false, sheetOnClose = null, setsOpen = false;
var applySheetH = function () {};
// How the sheet moves. Everything reads the end state at once (.show, sizes, scroll); the moves are only transforms the
// browser runs by itself, so nothing is laid out again per frame:
//  open: up from the bottom edge; close: back down; another height: glides there; another page: its rows fade in
var mo = { open: false, h: 0, title: '', busy: 0, runs: [] };
var EASE_IN = 'cubic-bezier(.2, 0, 0, 1)', EASE_OUT = 'cubic-bezier(.4, 0, 1, 1)';
function moStop() { mo.runs.forEach(function (a) { a.onfinish = null; a.cancel(); }); mo.runs = []; $('sheet').style.boxShadow = ''; }
// how far the sheet is from its place right now, in the middle of a move
function moShift() {
    if (!mo.runs.length) return 0;
    var m = /^matrix\((?:[^,]+,){5}([^)]+)\)/.exec(getComputedStyle($('sheet')).transform);
    return m ? parseFloat(m[1]) || 0 : 0;
}
function moSlide(from, to, ms, ease, done) {
    moStop();
    if (CF.reducedMotion() || !$('sheet').animate) { if (done) done(); return; }
    mo.runs = [$('sheet_grip'), $('sheet')].map(function (el) {
        return el.animate([{ transform: 'translateY(' + from + 'px)' }, { transform: 'translateY(' + to + 'px)' }], { duration: ms, easing: ease, fill: done ? 'forwards' : 'none' });
    });
    mo.runs[1].onfinish = function () { moStop(); if (done) done(); };
}
function moDim(out, ms) {
    var bg = $('sheet_bg'), c; if (CF.reducedMotion() || !bg.animate) return;
    c = getComputedStyle(bg).backgroundColor; if (c === 'transparent' || c === 'rgba(0, 0, 0, 0)') return;
    mo.runs.push(bg.animate(out ? [{ backgroundColor: c }, { backgroundColor: 'rgba(0, 0, 0, 0)' }] : [{ backgroundColor: 'rgba(0, 0, 0, 0)' }, { backgroundColor: c }], { duration: ms || 200, easing: EASE_IN, fill: out ? 'forwards' : 'none' }));
}
function sheetHeight() { return $('sheet_grip').offsetHeight + $('sheet').offsetHeight; }
// after any change to the sheet, before it is painted (called by the observers below)
function sheetMotion() {
    var bg = $('sheet_bg'), s = $('sheet'), open = bg.classList.contains('show'); if (!open) return;
    var was = mo.open, h0 = mo.h, h3 = s.querySelector(':scope > h3 > span'), title = h3 ? h3.textContent : '', left = moShift(), back = bg.classList.contains('closing');
    if (back) bg.classList.remove('closing', 'c-live', 'c-find');         // only then: writing the class wakes the observer that called this
    if (back && was) { moStop(); left = 0; }
    var h = mo.h = sheetHeight(), page = was && title !== mo.title, now = Date.now();
    mo.open = true; mo.title = title;
    if (!was) { mo.busy = now + 260; s.classList.remove('page-in'); moSlide(back ? Math.min(left, h) : h, 0, 260, EASE_IN); moDim(false); return; }
    if (page) { s.classList.remove('page-in'); void s.offsetWidth; s.classList.add('page-in'); clearTimeout(mo.pt); mo.pt = setTimeout(function () { s.classList.remove('page-in'); }, 220); }
    if (Math.abs(h - h0) < 3 || now < mo.busy || bg.classList.contains('find') || $('sheet_grip').classList.contains('drag')) return;
    moSlide(h - h0 + left, 0, 200, EASE_IN);
    if (h < h0 && mo.runs.length) s.style.boxShadow = '0 ' + (h0 - h) + 'px 0 var(--sheet)';       // no gap under a sheet still coming down
}
// closeSheet() calls it with .show still on: keep the picture as it is and let it slide out after everything else is closed
function sheetOut(vy, startY) {
    var bg = $('sheet_bg'), s = $('sheet'), g = $('sheet_grip'), h = sheetHeight(), live = bg.classList.contains('live'), find = bg.classList.contains('find');
    if (g) g.style.transform = '';
    s.style.transform = '';
    bg.style.backgroundColor = '';
    if (!bg.classList.contains('show') || !h || CF.reducedMotion() || !s.animate) { mo.open = false; return; }
    var left = (typeof startY === 'number' && startY > 0) ? startY : moShift();
    var flick = typeof vy === 'number' && vy > 0.5;
    var ms = flick ? Math.max(115, Math.min(200, Math.round(220 - vy * 55))) : 200;
    s.style.height = s.offsetHeight + 'px'; s.style.maxHeight = 'none';
    bg.classList.add('closing'); bg.classList.toggle('c-live', live); bg.classList.toggle('c-find', find);
    moSlide(left, h, ms, flick ? EASE_IN : EASE_OUT, function () { bg.classList.remove('closing', 'c-live', 'c-find'); s.style.height = ''; s.style.maxHeight = ''; });
    moDim(true, ms);
    // a sheet opened in the same turn takes this one's place: that is a new page, not a close and an open
    setTimeout(function () { if (!bg.classList.contains('show')) mo.open = false; }, 0);
}
function syncSheetOpen() {
    var open = $('sheet_bg').classList.contains('show');
    document.body.classList.toggle('sheet-open', open);
    $('chart').style.pointerEvents = open ? 'none' : '';
    var axGrip = _.axGrip();
    if (axGrip) axGrip.style.pointerEvents = open ? 'none' : '';
    var pr = $('pane_resizers'); if (pr) pr.style.pointerEvents = open ? 'none' : '';
    if (open && _.activePane()) _.setActivePane(0);
}
// Every sheet opened from another one has a ‹ (also Android's Back, the browser's Back and Esc: cfBack presses it). It returns to
// the sheet it came from, scrolled where it was left.
var sheetY = {}, goingBack = false;
function sheetTitle() { var t = $('sheet').querySelector(':scope > h3 span'); return t ? t.textContent : ''; }
function keepY() { if ($('sheet_bg').classList.contains('show')) sheetY[sheetTitle()] = $('sheet').scrollTop; }
function addBack(fn) {
    var h = $('sheet').querySelector(':scope > h3'); if (typeof fn !== 'function' || !h) return;
    var b = document.createElement('button'); b.className = 'back'; b.textContent = '‹'; b.setAttribute('aria-label', '뒤로');
    b.onclick = function () { goingBack = true; try { fn(); } finally { goingBack = false; } };
    h.insertBefore(b, h.firstChild);
}
// A sheet that saves when it closes (a drawing's settings, a note) and is replaced by another without a close first (the
// app's header, a late reply) is finished as a close: its edits are saved and become a ↶ step, once.
function endSheet() { var cb = sheetOnClose; sheetOnClose = null; if (cb) cb(); }
// back: where ‹ leads (none: the sheet was opened from the chart itself, and only closes)
function openSheet(title, rows, footer, back) {
    endSheet(); keepY(); settingsKey = null;
    var bg = $('sheet_bg'), s = $('sheet');
    var wasOpen = bg.classList.contains('show');
    var prevTitle = sheetTitle(), keep = s.scrollTop;
    s.innerHTML = '<h3><span>' + title + '</span><button class="x" aria-label="닫기">✕</button></h3>';
    s.querySelector('.x').onclick = closeSheet;
    addBack(back);
    rows.forEach(function (r) { s.appendChild(r); });
    if (footer) s.appendChild(footer);
    bg.classList.remove('live', 'find', 'cfg');
    if (!wasOpen) bg.classList.add('show');
    applySheetH();
    if (goingBack) s.scrollTop = sheetY[sheetTitle()] || 0;
    else s.scrollTop = (wasOpen && prevTitle === sheetTitle()) ? keep : 0;
    s.classList.toggle('scrolled', s.scrollTop > 2);
    syncSheetOpen();
    backState();
}
(function () {
    var g = $('sheet_grip'), sh = $('sheet'), bg = $('sheet_bg'); if (!g) return;
    $('chart').style.isolation = 'isolate'; $('chart').style.zIndex = '0'; bg.style.zIndex = '100';
    function kbInset() {
        var vv = window.visualViewport;
        if (!vv) return 0;
        var kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
        return kb > 80 ? kb : 0;
    }
    function applyH() {
        var kb = bg.classList.contains('show') ? kbInset() : 0;
        bg.style.paddingBottom = kb ? kb + 'px' : '';
        var avail = Math.max(120, bg.clientHeight - kb);
        var f = LS.get('sheetH', 0);
        if (bg.classList.contains('find') || !(f > 0)) {
            sh.style.height = '';
            sh.style.maxHeight = kb ? Math.max(120, avail - 28) + 'px' : '';
            return;
        }
        var maxH = Math.max(120, avail - 28), minH = Math.min(280, maxH);
        sh.style.maxHeight = 'none'; sh.style.height = Math.max(minH, Math.min(Math.round(f * avail), maxH)) + 'px';
    }
    applySheetH = applyH;
    var onViewportResize = function () { if (bg.classList.contains('show')) applyH(); };
    window.addEventListener('resize', onViewportResize);
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', onViewportResize);
        window.visualViewport.addEventListener('scroll', onViewportResize);
    }
    if (window.MutationObserver) new MutationObserver(function () { syncSheetOpen(); if (bg.classList.contains('show')) { applyH(); sheetMotion(); } }).observe(bg, { attributes: true, attributeFilter: ['class'] });
    if (window.ResizeObserver) new ResizeObserver(function () { if (mo.open && bg.classList.contains('show')) mo.h = sheetHeight(); }).observe(sh);
    var y0 = 0, h0 = 0, pid = null, capEl = null, cur = 0, dragDy = 0, ly = 0, lt = 0, vy = 0;
    function clearDragStyle() { g.style.transform = ''; sh.style.transform = ''; bg.style.backgroundColor = ''; }
    function startDrag(target, e) {
        if (!e.isPrimary || e.button > 0 || pid != null || bg.classList.contains('find')) return;
        moStop(); pid = e.pointerId; capEl = target; y0 = ly = e.clientY; lt = e.timeStamp; vy = 0; dragDy = 0;
        h0 = sh.getBoundingClientRect().height; cur = h0;
        g.classList.add('drag'); try { target.setPointerCapture(pid); } catch (er) { /* old */ } e.preventDefault();
    }
    function moveDrag(e) {
        if (pid == null || e.pointerId !== pid) return;
        if (e.timeStamp > lt) { vy = vy * 0.4 + (e.clientY - ly) / (e.timeStamp - lt) * 0.6; ly = e.clientY; lt = e.timeStamp; }
        var H = bg.clientHeight - kbInset(), maxH = Math.max(120, H - 30), minH = Math.min(280, maxH);
        cur = Math.max(40, Math.min(maxH, h0 + (y0 - e.clientY)));
        sh.style.maxHeight = 'none';
        if (cur < minH) {
            dragDy = Math.round(minH - cur);
            sh.style.height = Math.round(minH) + 'px';
            g.style.transform = sh.style.transform = 'translateY(' + dragDy + 'px)';
            if (!bg.classList.contains('live')) {
                var baseA = document.documentElement.classList.contains('light') ? 0.28 : 0.5;
                var fade = Math.max(0, 1 - dragDy / Math.max(140, minH));
                bg.style.backgroundColor = 'rgba(0, 0, 0, ' + (baseA * fade).toFixed(3) + ')';
            }
        } else {
            if (dragDy) { dragDy = 0; clearDragStyle(); }
            sh.style.height = Math.round(cur) + 'px';
        }
    }
    function end(e) {
        if (pid == null || e.pointerId !== pid) return;
        var dy = dragDy, vel = vy;
        pid = null; capEl = null; dragDy = 0; g.classList.remove('drag');
        // let go near the bottom, or flicked down: it leaves from where the finger left it
        if (cur < h0 && (cur < 110 || (h0 - cur > 40 && vel > 0.6 && e.timeStamp - lt < 80))) { closeSheet(vel, dy); return; }
        clearDragStyle();
        if (Math.abs(cur - h0) < 1) { applyH(); return; }                              // not a resize: the height it had
        var avail = Math.max(120, bg.clientHeight - kbInset());
        var saveH = dy > 0 ? Math.min(280, Math.max(120, avail - 30)) : cur;
        LS.set('sheetH', Math.round(saveH / avail * 1000) / 1000);
        mo.h = sheetHeight(); applyH();
        if (dy > 0) moSlide(dy, 0, 200, EASE_IN); else sheetMotion();                  // below the smallest height it glides back up to it
    }
    function cancel(e) {
        if (pid == null || e.pointerId !== pid) return;
        pid = null; capEl = null; dragDy = 0; g.classList.remove('drag');
        clearDragStyle(); applyH();
    }
    g.addEventListener('pointerdown', function (e) { startDrag(g, e); });
    g.addEventListener('pointermove', moveDrag);
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', cancel);
    g.addEventListener('click', function (e) { e.stopPropagation(); });
    // also let the non-button header strip drag the sheet, keeping #sheet_grip's geometry unchanged
    if (sh && sh.addEventListener) {
        sh.addEventListener('pointerdown', function (e) {
            if (!e.target || !e.target.closest) return;
            var h3 = e.target.closest('h3');
            if (!h3 || h3.parentNode !== sh || e.target.closest('button')) return;
            startDrag(sh, e);
        });
        sh.addEventListener('pointermove', function (e) { if (capEl === sh) moveDrag(e); });
        sh.addEventListener('pointerup', function (e) { if (capEl === sh) end(e); });
        sh.addEventListener('pointercancel', function (e) { if (capEl === sh) cancel(e); });
        // scrub-peek: dragging a slider in a live-preview sheet lets the user see the chart right behind it
        var scrubRow = null, clearScrub = function () {
            if (scrubRow) { scrubRow.classList.remove('scrub-row'); scrubRow = null; }
            bg.classList.remove('scrubbing');
        };
        sh.addEventListener('pointerdown', function (e) {
            if (!bg.classList.contains('live') || !e.target || e.target.type !== 'range') return;
            clearScrub();
            scrubRow = e.target.closest ? e.target.closest('.fld') : null;
            if (scrubRow) scrubRow.classList.add('scrub-row');
            bg.classList.add('scrubbing');
        });
        sh.addEventListener('pointerup', clearScrub);
        sh.addEventListener('pointercancel', clearScrub);
        window.addEventListener('pointerup', clearScrub);
        window.addEventListener('pointercancel', clearScrub);
    }
    if (sh && sh.addEventListener) sh.addEventListener('keydown', function (e) {
        if ((e.key !== 'Enter' && e.key !== ' ') || !e.target || e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        if (e.target.getAttribute && e.target.getAttribute('role') === 'button') { e.preventDefault(); e.target.click(); }
    });
})();
function closeSheet(vy, startY) {
    var ae = document.activeElement;
    if (ae && $('sheet').contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && typeof ae.blur === 'function') ae.blur();
    var sr = $('sheet').querySelector && $('sheet').querySelector('.scrub-row'); if (sr) sr.classList.remove('scrub-row');
    $('sheet_bg').classList.remove('scrubbing');
    sheetOut(vy, startY);
    $('sheet_bg').style.paddingBottom = '';
    $('sheet_bg').classList.remove('show', 'live', 'find', 'cfg', 'scrubbing'); settingsKey = null;
    tplOpenKey = null; setsOpen = false; advOpen = {}; helpTab = {}; thMore = false; tapAnchor = null; sheetY = {};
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

var tapAnchor = null, holdAnchorAt = 0, inHoldAnchor = false, ANCHOR_ROWS = '.fld, .row-opt, .tplrow, .drow, .li';
function rowHead(r) {
    var t = r.querySelector('.top span') || r.querySelector('span') || r;
    return (t.textContent || '').trim().slice(0, 40);
}
function anchorOf(el) {
    var sh = $('sheet'), r = el.closest(ANCHOR_ROWS) || el; if (!sh.contains(r)) return null;
    var head = rowHead(r), same = Array.prototype.filter.call(sh.querySelectorAll(ANCHOR_ROWS), function (x) { return rowHead(x) === head; });
    var h3 = sh.querySelector(':scope > h3');
    var sw = r.querySelector('.switch');
    return { sw: sw ? sw.classList.contains('on') : null, head: head, nth: Math.max(0, same.indexOf(r)), top: r.getBoundingClientRect().top - moShift(), title: h3 ? h3.textContent : '', t: Date.now() };
}
function switchLook(sw) { return [{ transform: getComputedStyle(sw, '::after').transform }, { backgroundColor: getComputedStyle(sw).backgroundColor }]; }
function slideSwitch(sw, on) {
    if (CF.reducedMotion() || !sw.animate) return;
    sw.classList.add('still'); sw.classList.toggle('on', !on); var a = switchLook(sw);
    sw.classList.toggle('on', on); var b = switchLook(sw); sw.classList.remove('still');
    sw.animate([a[1], b[1]], { duration: 200, easing: EASE_IN });
    try { sw.animate([a[0], b[0]], { duration: 200, easing: EASE_IN, pseudoElement: '::after' }); } catch (e) { /* an old WebView: only the colour moves */ }
}
function holdAnchor() {
    if (inHoldAnchor) return;
    var a = tapAnchor, sh = $('sheet'); if (!a || Date.now() - a.t > 1500 || !$('sheet_bg').classList.contains('show')) return;
    var h3 = sh.querySelector(':scope > h3'); if ((h3 ? h3.textContent : '') !== a.title) { tapAnchor = null; return; }
    var same = Array.prototype.filter.call(sh.querySelectorAll(ANCHOR_ROWS), function (x) { return rowHead(x) === a.head; }), r = same[a.nth];
    if (!r) return;
    // the rows were built again with the switch already over: slide it there from its old side
    var sw = a.sw == null ? null : r.querySelector('.switch'), on = sw && sw.classList.contains('on');
    if (sw && on !== a.sw) { a.sw = on; slideSwitch(sw, on); }
    var d = r.getBoundingClientRect().top - moShift() - a.top; if (Math.abs(d) < 1) return;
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
    var sh = $('sheet');
    sh.classList.toggle('scrolled', sh.scrollTop > 2);
    if (inHoldAnchor || Date.now() - holdAnchorAt < 250) return;
    var pad = sh.querySelector(':scope > .anchor-pad'); if (!pad) return;
    var curH = parseFloat(pad.style.height) || 0;
    var naturalRoom = Math.max(0, (sh.scrollHeight - curH) - sh.clientHeight);
    var needed = Math.max(0, Math.ceil(sh.scrollTop - naturalRoom));
    if (needed <= 0) pad.remove();
    else if (needed < curH) pad.style.height = needed + 'px';
}, { passive: true });
$('sheet').addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button, input, label, .top, .switch');
    tapAnchor = b && !b.closest('#sheet > h3, .dtabs, .ind-tabs, .dfoot, .tplb, .advb, .thmore, .disc-btn, .chip-dot') ? anchorOf(b) : null;
}, true);
$('sheet').addEventListener('click', function () { if (tapAnchor) requestAnimationFrame(holdAnchor); });

function fits(bs) { for (var j = 0; j < bs.length; j++) if (bs[j].scrollWidth > bs[j].clientWidth + 1) return false; return true; }
function fitSegs() {
    var h3 = $('sheet').querySelector(':scope > h3');
    if (h3) $('sheet').style.setProperty('--h3h', h3.offsetHeight + 'px');
    var segs = $('sheet').querySelectorAll('.seg');
    for (var i = 0; i < segs.length; i++) {
        var sg = segs[i]; if (sg.classList.contains('acts')) continue;
        var wantCols = +sg.getAttribute('data-cols') || 0;
        sg.classList.remove('stack', 'grid'); sg.style.removeProperty('--cols');
        var bs = sg.querySelectorAll(':scope > button');
        sg.classList.add('probe');
        if (wantCols >= 2) {
            sg.classList.add('grid'); sg.style.setProperty('--cols', wantCols);
            if (fits(bs)) { sg.classList.remove('probe'); continue; }
            sg.classList.remove('grid'); sg.style.removeProperty('--cols');
        }
        var ok = fits(bs);
        if (ok) { sg.classList.remove('probe'); continue; }
        sg.classList.add('grid');
        for (var cols = Math.min(4, bs.length - 1); cols >= 2; cols--) {
            if (bs.length % cols && bs.length <= cols * 2) continue;
            sg.style.setProperty('--cols', cols); if (fits(bs)) break;
        }
        if (cols < 2) { sg.classList.remove('grid'); sg.style.removeProperty('--cols'); sg.classList.add('stack'); }
        sg.classList.remove('probe');
    }
}
var fitSegsQ = 0;
function queueFitSegs() { if (!fitSegsQ) fitSegsQ = requestAnimationFrame(function () { fitSegsQ = 0; fitSegs(); }); }
function rangeFill(r) { var lo = +r.min || 0, hi = r.max === '' ? 100 : +r.max, v = +r.value; r.style.setProperty('--v', (hi > lo ? (v - lo) / (hi - lo) * 100 : 0) + '%'); }
function fillRanges() { $('sheet').querySelectorAll('input[type=range]').forEach(rangeFill); }
document.addEventListener('input', function (e) { if (e.target && e.target.type === 'range') rangeFill(e.target); }, true);
// A value label's text swapped while a slider moves (or a ★, a time step) changes no row: no layout work for it, every drag frame
function layoutMutation(recs) {
    function textOnly(list) { for (var j = 0; j < list.length; j++) if (list[j].nodeType !== 3) return false; return true; }
    for (var i = 0; i < recs.length; i++) if (!textOnly(recs[i].addedNodes) || !textOnly(recs[i].removedNodes)) return true;
    return false;
}
if (window.MutationObserver) new MutationObserver(function (recs) { if (!layoutMutation(recs)) return; fitSegs(); fillRanges(); holdAnchor(); sheetMotion(); }).observe($('sheet'), { childList: true, subtree: true });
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
    var b = document.createElement('div'); b.className = 'row-opt'; b.setAttribute('role', 'button'); b.tabIndex = 0; b.setAttribute('aria-pressed', ind[key] ? 'true' : 'false');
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
            if (indTab === 'fav' && !indQ.trim()) { var sy = $('sheet').scrollTop; openIndicators(); $('sheet').scrollTop = sy; }
            return;
        }
        if (hasGear && e.target.closest('.gear')) { openSettings(key, openIndicators); return; }
        ind[key] = !ind[key]; LS.set('ind', ind);
        _.clearHiddenKey(key);
        b.setAttribute('aria-pressed', ind[key] ? 'true' : 'false');
        b.querySelector('.switch').classList.toggle('on', ind[key]);
        if (key === 'xex' && ind.xex && !ind.fp && !ind.dom && !(ind.cvd && S('cvd').xex)) {
            toast('CVD, 풋프린트, 호가 · 체결 패널에서 보여요', ind.cvd ? 'CVD 합산 켜기' : 'CVD 켜기', function () {
                ind.cvd = true; LS.set('ind', ind); _.clearHiddenKey('cvd'); setCfg('cvd', 'xex', true); _.applyIndicators();
                if ($('sheet_bg').classList.contains('show') && sheetTitle() === '지표') openIndicators();
            });
        }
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
                '<span class="switch' + (l.on ? ' on' : '') + '" role="button" tabindex="0" aria-pressed="' + (l.on ? 'true' : 'false') + '" aria-label="표시" style="margin-left:auto"></span>' +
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
// "name (detail)": the detail goes on a small line of its own
function labelHtml(t) { var m = /^(.+?)\s*\(([^()]+)\)$/.exec(t); return m ? m[1] + '<small>' + m[2] + '</small>' : t; }
function buildField(key, f, rerender) {
    var cur = S(key);
    if (f.showIf && !f.showIf(cur)) return null;
    var el = document.createElement('div');
    if (f.t === 'sec') { el.className = 'sec'; el.textContent = f.label; return el; }
    if (f.t === 'lines') return buildLines(key, f);
    if (f.t === 'custom') return f.build(key, rerender);
    el.className = 'fld';
    var v = cur[f.k], sub = f.sub ? '<small>' + f.sub + '</small>' : '';
    if (f.t === 'bool') {
        el.setAttribute('role', 'button'); el.tabIndex = 0; el.setAttribute('aria-pressed', v ? 'true' : 'false');
        el.innerHTML = '<div class="top"><span>' + labelHtml(f.label) + sub + '</span><span class="switch' + (v ? ' on' : '') + '"></span></div>';
        el.onclick = function () { setCfg(key, f.k, !S(key)[f.k]); rerender(); };
    } else if (f.t === 'num') {
        // a field kept above or below another (MACD slow > fast) offers only the values on its side
        var rb = _.relBounds(SCHEMA[key].fields, cur, f), tied = SCHEMA[key].fields.some(function (g) { return g.gt === f.k || g.lt === f.k; });
        el.innerHTML = '<div class="top"><span>' + labelHtml(f.label) + '</span>' +
            '<span class="num-step"><button type="button" class="ns-d" aria-label="감소">−</button>' +
            '<input type="number" inputmode="decimal" min="' + rb[0] + '" max="' + rb[1] + '" step="' + (f.step || 1) + '" value="' + v + '">' +
            '<button type="button" class="ns-u" aria-label="증가">＋</button></span></div>';
        var inp = el.querySelector('input');
        function commitNum(raw) {
            var n = parseFloat(raw); if (!isFinite(n)) n = f.def;
            var b = _.relBounds(SCHEMA[key].fields, S(key), f);
            n = _.clampN(numValue(f, n), b[0], b[1]);
            n = Math.round(n * 1e6) / 1e6;
            inp.value = n; setCfg(key, f.k, n);
            if (tied) rerender();          // the field kept on its other side shows its new value and range
        }
        inp.onchange = function () { commitNum(inp.value); };
        var st = f.step || 1, bDec = el.querySelector('.ns-d'), bInc = el.querySelector('.ns-u');
        if (bDec) bDec.onclick = function () { var c = parseFloat(inp.value); commitNum((isFinite(c) ? c : f.def) - st); };
        if (bInc) bInc.onclick = function () { var c = parseFloat(inp.value); commitNum((isFinite(c) ? c : f.def) + st); };
    } else if (f.t === 'range') {
        var fmt = function (n) { return (f.step < 1 ? n.toFixed(1) : String(Math.round(n))) + (f.unit || ''); };
        el.innerHTML = '<div class="top"><span>' + labelHtml(f.label) + sub + '</span><span class="val">' + fmt(v) + '</span></div>' +
            '<input type="range" min="' + f.min + '" max="' + f.max + '" step="' + (f.step || 1) + '" value="' + v + '">';
        var rg = el.querySelector('input'), vl = el.querySelector('.val');
        rg.oninput = function () { var n = parseFloat(rg.value); vl.textContent = fmt(n); setCfg(key, f.k, n); };
    } else if (f.t === 'color') {
        el.innerHTML = '<div class="top disc-btn" role="button" tabindex="0"><span>' + f.label + '</span><span class="chip-dot" style="background:' + v + '"></span></div>';
        var strip = null, dot = el.querySelector('.chip-dot');
        el.querySelector('.top').onclick = function () {
            if (strip) { strip.remove(); strip = null; return; }
            strip = colorStrip(S(key)[f.k], function (c) { dot.style.background = c; setCfg(key, f.k, c); });
            el.appendChild(strip);
            requestAnimationFrame(function () { if (strip && strip.scrollIntoView) strip.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
        };
    } else if (f.t === 'themes') {
        el.innerHTML = '<div class="top"><span>' + labelHtml(f.label) + '</span></div><div class="thgrid"></div>';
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
        el.innerHTML = '<div class="top"><span>' + labelHtml(f.label) + '</span></div><div class="seg"></div>';
        var seg = el.querySelector('.seg');
        // options that do nothing on this chart (optOk) are not offered; a stored one shows as the first that does
        var opts = f.optOk ? f.opts.filter(f.optOk) : f.opts;
        if (!opts.some(function (o) { return o[0] === v; })) v = opts[0][0];
        opts.forEach(function (o) {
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
                rerender(); toast('"' + t.n + '" 적용했어요');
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
            var name = inp.value.trim() || nextFreeName(list, '템플릿 ');
            var v = JSON.parse(JSON.stringify(_.getCFGS()[key] || {})), at = -1;
            list.forEach(function (t, i) { if (t.n === name) at = i; });
            if (at >= 0) list[at].v = v; else list.push({ n: name, v: v });
            if (list.length > 20) list.shift();
            CFG_TPL[key] = list; LS.set('cfgTpl', CFG_TPL);
            CUR_TPL[key] = name; LS.set('cfgTplCur', CUR_TPL);
            rerender(); toast('"' + name + '" 저장했어요');
        };
        inp.onclick = function (e) { e.stopPropagation(); };
        inp.onkeydown = function (e) { if (e.key === 'Enter') doSave(); };
        add.querySelector('.sv').onclick = doSave;
        menu.appendChild(add);
        box.appendChild(menu);
    }
    var bar = document.createElement('div'); bar.className = 'drow';
    bar.innerHTML = '<button class="tplb">템플릿' + (curName ? ' · ' + escHtml(curName) : (list.length ? ' ' + list.length : '')) + ' ' + (tplOpenKey === key ? '▾' : '▴') + '</button><span></span><button class="tplreset">기본값</button>';
    bar.querySelector('.tplb').onclick = function () { tplOpenKey = tplOpenKey === key ? null : key; rerender(); };
    bar.querySelector('.tplreset').onclick = function () { tplOpenKey = null; _.resetCfg(key); rerender(); toast('기본값으로 되돌렸어요'); };
    box.appendChild(bar);
    return box;
}
function nextFreeName(list, prefix) {
    var used = {}; list.forEach(function (x) { if (x && x.n) used[x.n] = 1; });
    for (var k = 1; k <= 99; k++) { var nm = prefix + k; if (!used[nm]) return nm; }
    return prefix + (list.length + 1);
}
// start with "•" are rows of one rounded card, "label: meaning" with the label on the left. A paragraph after a card is a quiet
// side note. U+2028 breaks a line inside a row.
function helpBox(text) {
    var box = document.createElement('div'); box.className = 'help';
    function add(cls, t, to) { var d = document.createElement('div'); d.className = cls; d.textContent = t.replace(/\u2028/g, '\n'); (to || box).appendChild(d); return d; }
    var card = null;
    String(text).split('\n\n').forEach(function (para, i) {
        if (i === 0) {
            var m = /^(.+?)\s*\(([^()]+)\)$/.exec(para);
            add('h-title', m ? m[1] : para); if (m) add('h-sub', m[2]);
            return;
        }
        if (!/^•/.test(para)) { add(card ? 'h-note' : 'h-lead', para); return; }
        card = add('h-card', '');
        para.split('\n').forEach(function (line) {
            var r = add('h-row', '', card), x = /^([^:]+):\s+([\s\S]+)$/.exec(line.replace(/^•\s*/, ''));
            add('h-lab', x[1], r); add('h-txt', x[2], r);
        });
    });
    return box;
}
function helpTextOf(key) { return HELP[key] || ''; }
// a section header whose fields are all hidden in this state (showIf) heads nothing, so it is left out too
function headedRows(rows) { return rows.filter(function (r, i) { return r.className !== 'sec' || (i + 1 < rows.length && rows[i + 1].className !== 'sec'); }); }
// the open settings sheet drawn again for what changed under it (the interval, the coin's exchange): what it offers there
function refreshSettings() { var bg = $('sheet_bg'); if (settingsKey && bg.classList.contains('show') && bg.classList.contains('cfg')) openSettings(settingsKey, settingsBack); }
function openSettings(key, back) {
    var def = SCHEMA[key]; if (!def) return;
    endSheet(); keepY();
    if (settingsKey !== key) tplOpenKey = null;
    var sheet = $('sheet'), keep = settingsKey === key ? sheet.scrollTop : 0;
    settingsKey = key; settingsBack = back; sheet.innerHTML = '';
    var h = document.createElement('h3');
    h.innerHTML = '<span>' + def.title + '</span><button class="x" aria-label="닫기">✕</button>';
    h.querySelector('.x').onclick = closeSheet;
    sheet.appendChild(h);
    addBack(back);
    if (goingBack) keep = sheetY[sheetTitle()] || 0;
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
        ['다른 코인 시세 줄', ({ off: '끔', fav: '관심 종목', vol: '거래대금', up: '상승률', down: '하락률' })[S('watch').mode], function () { openSettings('watch', function () { openSettings('chart', back); }); }],
        ['바 리플레이', '', function () { if (CF._rp) CF._rp.pick(); }],
        ['차트 이미지 공유', '', function () { if (CF._rp) CF._rp.share(); }],
        inApp ? null : ['계정 · 설정 동기화', '', function () { if (CF.openSync) CF.openSync(function () { openSettings('chart', back); }); }]
    ].filter(Boolean).forEach(function (a) {
        sheet.appendChild(navRow(a[0], a[1], a[2]));
    });
    var main = [], adv = [], inAdv = false;
    def.fields.forEach(function (f) {
        if (f.t === 'sec') inAdv = !!f.adv;
        var r = buildField(key, f, rerender); if (!r) return;
        (inAdv || f.adv ? adv : main).push(r);
    });
    main = headedRows(main); adv = headedRows(adv);
    main.forEach(function (r) { sheet.appendChild(r); });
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
// The app opened this sheet from another screen (홈, 설정): ‹ goes back to that screen, not to the chart.
CF.leaveChart = function () { closeSheet(); CF.bridge('leaveChart'); };
window.openChartSettingsAt = function (what, back) {
    helpTab.chart = false;
    openSettings('chart', back);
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
// A built-in profile names only what differs from the settings' own defaults: 기본 IS the defaults, so "모양 초기화", a fresh
// install and the profile can never look different from each other.
var BUILTIN_LAY = { groups: [['cvd', 'oi', 'rsi']], main: [], h: { cvd: 0.22, oi: 0.22, rsi: 0.22 }, col: { cvd: true, oi: true, rsi: true }, mainH: 1 };
var BUILTIN_SETS = [
    {
        n: '기본',
        d: 'EMA · 매물대 · CVD · OI · RSI',
        ind: { vol: true, ema: true, levels: true, vp: true, liqmap: true, exh: true, rsi: true, cvd: true, oi: true },
        cfg: {},
        lay: BUILTIN_LAY
    },
    {
        n: '고급',
        d: 'VWAP · 호가 벽 추가',
        ind: { vol: true, ema: true, vwap: true, levels: true, vp: true, liqmap: true, depth: true, exh: true, rsi: true, cvd: true, oi: true },
        cfg: {
            vol: { opacity: 24, height: 12 },
            levels: { dopen: true },
            vp: { width: 12 },
            liqmap: { side: 'left', barW: 13 },                 // the order book bars take the right side
            depth: { barW: 14, opacity: 24, rowPx: 5 }
        },
        lay: BUILTIN_LAY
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
    applyIndSet(p, true); toast('이전 설정으로 되돌렸어요');
    if ($('sheet_bg').classList.contains('show') && sheetTitle() === '지표') openIndicators();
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
    if (!window.confirm('모든 지표의 색과 모양을 기본값으로 되돌릴까요?\n\n켜 둔 지표와 테마는 그대로예요.')) return;
    var prev = snapshotSet(PREV_NAME); prev.was = curIndProfile; LS.set('indPrev', prev);
    _.clearCfgSaveT();
    var cfgs = _.getCFGS();
    Object.keys(cfgs).forEach(function (k) { if (k !== 'chart' && k !== 'watch') delete cfgs[k]; });
    // on a built-in profile, back to that profile's own look
    BUILTIN_SETS.forEach(function (b) { if (b.n === curIndProfile) Object.assign(cfgs, JSON.parse(JSON.stringify(b.cfg))); });
    _.clearCfgCache();
    LS.set('cfg', cfgs);
    CUR_TPL = {}; LS.set('cfgTplCur', CUR_TPL);
    _.recomputeInd();
    _.applyIndicators();
    Object.keys(SCHEMA).forEach(function (k) { if (k !== 'chart' && k !== 'watch' && SCHEMA[k].onChange) try { SCHEMA[k].onChange(S(k), null); } catch (e) { /* ignore */ } });
    CF.redrawNow();
    CF.scheduleLegend();
    toast('모양을 기본값으로 되돌렸어요', '되돌리기', undoIndSet);
    if ($('sheet_bg').classList.contains('show') && sheetTitle() === '지표') openIndicators();
}
function setsBox() {
    var box = document.createElement('div'); box.className = 'tplbox';
    var bar = document.createElement('div'); bar.className = 'drow';
    bar.innerHTML = '<button class="tplb">지표 프로필 · ' + escHtml(curIndProfile) + ' ' + (setsOpen ? '▴' : '▾') + '</button><span style="flex:1"></span><button class="tplreset">모양 초기화</button>';
    bar.querySelector('.tplb').onclick = function () { setsOpen = !setsOpen; openIndicators(); };
    bar.querySelector('.tplreset').onclick = resetAllIndStyles;
    box.appendChild(bar);
    if (!setsOpen) return box;
    var menu = document.createElement('div'); menu.className = 'tplmenu';
    function row(st, mine, onApply) {
        var r = document.createElement('div'); r.className = 'tplrow';
        var isCur = curIndProfile === st.n;
        r.innerHTML = '<button class="ap"></button>' + (mine ? '<button class="rm" aria-label="삭제">✕</button>' : '');
        r.querySelector('.ap').innerHTML = (isCur ? '<span style="color:var(--gold)">● </span>' : '') + escHtml(st.n) + '<small>' + escHtml(st.d || (Object.keys(st.ind || {}).filter(function (k) { return st.ind[k]; }).length + '개 지표')) + '</small>';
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
    if (prev) row({ n: PREV_NAME, d: (prev.was ? '"' + prev.was + '"에서 쓰던 설정' : '프로필을 바꾸기 전 설정') }, false, function () { undoIndSet(); });
    IND_SETS.forEach(function (st) { row(st, true); });
    BUILTIN_SETS.forEach(function (st) { row(st, false); });
    var add = document.createElement('div'); add.className = 'tplrow';
    add.innerHTML = '<input type="text" maxlength="24" placeholder="지금 화면을 새 이름으로 저장"><button class="sv">저장</button>';
    var inp = add.querySelector('input');
    var saveProf = function () {
        _.readPaneHeights();
        var name = inp.value.trim() || nextFreeName(IND_SETS, '내 프로필 ');
        var st = snapshotSet(name), at = -1;
        IND_SETS.forEach(function (x, j) { if (x.n === name) at = j; });
        if (at >= 0) IND_SETS[at] = st; else IND_SETS.push(st);
        if (IND_SETS.length > 20) IND_SETS.shift();
        curIndProfile = name; LS.set('curIndProfile', curIndProfile);
        LS.set('indSets', IND_SETS); toast('"' + name + '" 프로필을 저장했어요'); openIndicators();
    };
    inp.onclick = function (e) { e.stopPropagation(); };
    inp.onkeydown = function (e) { if (e.key === 'Enter') saveProf(); };
    add.querySelector('.sv').onclick = saveProf;
    menu.appendChild(add);
    box.appendChild(menu);
    return box;
}
var IND_TABS = [['all', '전체'], ['fav', '★'], ['basic', '기본'], ['flow', '체결 · 호가'], ['tools', '도구']];
function indSpecs() {
    // at most three periods, so the row keeps one quiet line
    var periods = function (k) {
        var p = S(k).lines.filter(function (l) { return l.on; }).map(function (l) { return l.p; });
        return p.slice(0, 3).join(' · ') + (p.length > 3 ? ' 외 ' + (p.length - 3) + '개' : '');
    };
    var b = S('boll'), r = S('rsi'), m = S('macd');
    return {
        basic: [
            ['거래량', 'Volume', 'vol'],
            ['이동평균선', 'MA ' + periods('ma'), 'ma'],
            ['지수이동평균선', 'EMA ' + periods('ema'), 'ema'],
            ['매물대', 'Volume Profile', 'vp'],
            ['RSI', String(r.period), 'rsi'],
            ['MACD', m.fast + ' · ' + m.slow + ' · ' + m.signal, 'macd'],
            ['볼린저 밴드', 'BB ' + b.period + ' · ' + b.mult, 'boll'],
            ['VWAP', ({ day: '하루', week: '한 주', month: '한 달' })[S('vwap').anchor], 'vwap'],
            ['슈퍼트렌드', S('st').period + ' · ' + S('st').factor, 'st'],
            ['주요 레벨', 'Key Levels', 'levels']
        ],
        flowCore: [
            ['CVD · 델타', '', 'cvd'],
            ['미결제약정', 'OI', 'oi'],
            ['펀딩비', 'Funding Rate', 'fund'],
            ['실시간 청산', 'Liquidations', 'liq'],
            ['소진 마커', 'Exhaustion', 'exh']
        ],
        flowPro: [
            ['예상 청산맵', 'Liq Map', 'liqmap'],
            ['호가 벽', 'Depth', 'depth'],
            ['호가 히트맵', 'Heatmap', 'heat'],
            ['호가 · 체결 패널', 'DOM', 'dom'],
            ['풋프린트', 'Footprint', 'fp'],
            ['고래 CVD', '', 'whale'],
            ['거래소 합산', 'Multi-Exchange', 'xex'],
            ['롱숏 비율', 'Long/Short', 'lsr'],
            ['코인베이스 프리미엄', '', 'cbp']
        ],
        tools: [
            ['자동 분석', 'Auto S/R', 'auto'],
            ['예상 변동성', 'DVOL', 'dvol']
        ]
    };
}
var indQ = '';                                                       // what the 지표 search holds, kept for the way back
function openIndicators() {
    var q0 = goingBack ? indQ : ''; indQ = '';
    var sp = indSpecs(), flowAll = sp.flowCore.concat(sp.flowPro), allSpecs = sp.basic.concat(flowAll, sp.tools);
    var cmpNames = _.cmpSyms().map(function (s) { return s.replace(/USDT$/, ''); }).join(' · ');
    var toolNavRows = function () {
        var r1 = navRow('시장 브리핑', '', function () { if (CF.openBrief) CF.openBrief(false, openIndicators); }); r1.setAttribute('data-kw', 'brief briefing 브리핑 시장 요약');
        var r2 = navRow('코인 비교', cmpNames, function () { _.openCompare(openIndicators); }); r2.setAttribute('data-kw', 'compare 비교 오버레이');
        var r3 = navRow('위키', '', function () { if (CF.openGuide) CF.openGuide(openIndicators); }); r3.setAttribute('data-kw', 'wiki guide 위키 도움말 설명 용어');
        return [r1, r2, r3];
    };
    var hasOn = function (arr) { return arr.some(function (x) { return !!ind[x[2]]; }); };
    var tabHas = { basic: hasOn(sp.basic), flow: hasOn(flowAll), tools: hasOn(sp.tools) };
    var tabBar = document.createElement('div'); tabBar.className = 'ind-tabs';
    IND_TABS.forEach(function (t) {
        var b = document.createElement('button');
        b.className = (indTab === t[0] ? 'on' : '') + (tabHas[t[0]] ? ' has' : '');
        b.setAttribute('data-tab', t[0]);
        if (t[0] === 'fav') b.setAttribute('aria-label', '즐겨찾기');
        b.textContent = t[1];
        b.onclick = function () {
            if (indTab === t[0]) return;
            indTab = t[0]; LS.set('indTab', indTab);
            openIndicators();
            $('sheet').scrollTop = 0;
        };
        tabBar.appendChild(b);
    });
    var searchRow = indSearchBox('지표 검색', false, function (q) {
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
    });
    searchRow.querySelector('input').addEventListener('input', function () { indQ = this.value; });
    var rows = [searchRow, tabBar, setsBox()];
    if (indTab === 'fav') {
        var favs = allSpecs.filter(function (x) { return isIndFav(x[2]); });
        if (favs.length) {
            rows.push(sectionTitle('즐겨찾기 · ' + favs.length));
            favs.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        } else {
            rows.push(noteRow('☆를 누르면 여기에 모여요'));
        }
        var onNow = allSpecs.filter(function (x) { return ind[x[2]] && !isIndFav(x[2]); });
        if (onNow.length) {
            rows.push(sectionTitle('지금 켜진 지표'));
            onNow.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        }
    } else if (indTab === 'basic') {
        rows.push(sectionTitle('기본'));
        sp.basic.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
    } else if (indTab === 'flow') {
        rows.push(sectionTitle('체결 · 호가'));
        sp.flowCore.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        sp.flowPro.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
    } else if (indTab === 'tools') {
        rows.push(sectionTitle('도구'));
        rows = rows.concat(toolNavRows());
        sp.tools.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
    } else {
        rows.push(sectionTitle('도구'));
        rows = rows.concat(toolNavRows());
        sp.tools.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        rows.push(sectionTitle('기본'));
        sp.basic.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        rows.push(sectionTitle('체결 · 호가'));
        sp.flowCore.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
        sp.flowPro.forEach(function (x) { rows.push(switchRow(x[0], x[1], x[2], true, true)); });
    }
    openSheet('지표', rows);
    if (!q0) return;
    var inp = searchRow.querySelector('input'); inp.value = indQ = q0; inp.oninput();
    $('sheet_bg').classList.add('find'); applySheetH(); $('sheet').scrollTop = sheetY['지표'] || 0;
}
function indSearchBox(placeholder, noHooks, crossTab) {
    var w = document.createElement('div'); w.className = 'isearch';
    w.innerHTML = '<input type="search" placeholder="' + escHtml(placeholder || '지표 검색') + '" autocomplete="off" spellcheck="false">';
    var inp = w.querySelector('input'), extra = document.createElement('div'), hookBox = document.createElement('div'), seq = 0;
    extra.className = 'card-wrap'; hookBox.className = 'card-wrap';
    inp.onfocus = function () { $('sheet_bg').classList.add('find'); $('sheet').scrollTop = 0; };
    inp.onblur = function () {
        setTimeout(function () { if (inp.isConnected !== false && document.activeElement !== inp && !inp.value.trim()) $('sheet_bg').classList.remove('find'); }, 250);
    };
    inp.oninput = function () {
        var q = inp.value.trim().toLowerCase().replace(/\s+/g, ' '), my = ++seq, sheet = $('sheet');
        if (!extra.parentNode) w.parentNode.insertBefore(extra, w.nextSibling);
        if (!hookBox.parentNode) sheet.appendChild(hookBox);
        extra.innerHTML = ''; hookBox.innerHTML = '';
        var useCross = !!(q && crossTab && indTab !== 'all'), shownCount = 0;
        Array.prototype.forEach.call(sheet.children, function (c) {
            if (c === w || c === extra || c === hookBox || c.tagName === 'H3') return;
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
            var hasAny = shownCount > 0 || extra.querySelector('.row-opt') || hookBox.querySelector('.row-opt');
            if (!hasAny && !emptyEl) { emptyEl = noteRow('찾는 지표가 없어요'); extra.appendChild(emptyEl); }
            else if (hasAny && emptyEl) { emptyEl.remove(); emptyEl = null; }
        }
        if (!q || noHooks) { syncEmpty(); return; }
        _.indSearchHooks.forEach(function (h) {
            try { h(q, function (rows) { if (my === seq && rows && rows.length) { rows.forEach(function (r) { hookBox.appendChild(r); shownCount++; }); syncEmpty(); } }); } catch (e) { console.error(e); }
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
CF._sheets = {
    openSheet: openSheet, closeSheet: closeSheet, syncSheetOpen: syncSheetOpen,
    setOnClose: function (fn) { sheetOnClose = fn; },
    endSheet: endSheet,
    settingsKey: function () { return settingsKey; }, refreshSettings: refreshSettings,
    openSettings: openSettings, openIndicators: openIndicators,
    fldRow: fldRow, swRow: swRow, labelHtml: labelHtml, IND_KW: IND_KW,
    openIntervalPicker: openIntervalPicker, ivFav: function () { return IV_FAV; },
    clearCurTpl: function (key) { if (CUR_TPL && CUR_TPL[key]) { delete CUR_TPL[key]; LS.set('cfgTplCur', CUR_TPL); } },
    IND_SETS: IND_SETS, BUILTIN_SETS: BUILTIN_SETS, applyIndSet: applyIndSet, cfgTpl: function () { return CFG_TPL; },
    indSetGen: function () { return indSetGen; },
    markUndo: function () { undoAt = Date.now(); }
};
})();
