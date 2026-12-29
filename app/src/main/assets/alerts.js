// Chart alerts: the 🔔 sheet lists, adds and edits the rules; the app stores them and checks them at every candle close
// (AlarmManager, also while the app is closed) and posts a notification. Fired alerts are marked on the chart.
// Kinds: volume spike, divergence (RSI / MACD / CVD / volume, regular / hidden), N-candle high / low breakout,
// price level or a drawn line crossed.
(function () {
'use strict';
var CF = window.CF; if (!CF) return;
var LS = CF.LS;
var IVS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '1w'];
var IV_LABEL = { '1m': '1분', '3m': '3분', '5m': '5분', '15m': '15분', '30m': '30분', '1h': '1시간', '2h': '2시간', '4h': '4시간', '6h': '6시간', '8h': '8시간', '12h': '12시간', '1d': '일봉', '1w': '주봉' };
var SRC_LABEL = { rsi: 'RSI', macd: 'MACD', cvd: 'CVD', vol: '거래량' };
// ---- storage: the app (bridge); in a desktop browser a local copy so the page can be tried out -------------------------
var B = window.AndroidBridge;
var hasBridge = !!(B && typeof B.alertsGet === 'function');
var data = { rules: [], history: [], notif: true, seen: {}, fired: [] };
var ALERT_PROFILES = LS.get('alertProfiles', []); if (!Array.isArray(ALERT_PROFILES)) ALERT_PROFILES = [];
// One built-in profile: the essentials. Earlier builds offered four, but people keep using one (the user's call, 1.91.0).
// Saved profiles of your own stay. Backtests: tools/backtest/results-2026-12-17-overlap.txt and -vola.txt.
var BUILTIN_ALERT_PROFILES = [
    {
        n: '기본',
        d: '기본 알람 8개',
        rules: [
            { interval: '5m', kind: 'vol', mult: 3, vlen: 20, minBody: 0.4, up: true, down: true },
            { interval: '15m', kind: 'move', minBody: 1, up: true, down: true },
            { interval: '15m', kind: 'exh', mult: 3, vlen: 20, range: 0.8, wick: 0.4, up: false, down: true },
            { interval: '4h', kind: 'brk', len: 50, volMult: 1.5, up: true, down: true, emaFilter: true },
            { interval: '4h', kind: 'ind', cond: 'bbsq', len: 20, bbm: 2, up: true, down: true },
            { interval: '4h', kind: 'vol', mult: 4, vlen: 20, minBody: 0.2, up: true, down: true },
            { interval: '1d', kind: 'brk', len: 20, volMult: 0, up: true, down: true, emaFilter: true },
            { interval: '1d', kind: 'div', src: 'rsi', reg: false, hid: true, right: 3, up: true, down: true }
        ]
    }
];
var alertProfOpen = false;
var curAlertProfile = LS.get('curAlertProfile', BUILTIN_ALERT_PROFILES[0].n);
function makeRule(sym, tpl) {
    return Object.assign({
        id: uid(), symbol: sym, interval: '15m', kind: 'vol', on: true, once: false, live: false,
        mult: 4, vlen: 20, minBody: 0.2, src: 'rsi', reg: false, hid: true,
        up: true, down: true, len: 20, right: 3, volMult: 1.5, emaFilter: false, rsiFilter: false, deltaFilter: false,
        cond: 'bbsq', ma: 'ema', len2: 200, lvl: 70, bbm: 2,
        t1: 0, p1: 0, t2: 0, p2: 0, label: '', drawing: ''
    }, JSON.parse(JSON.stringify(tpl)), { id: uid(), symbol: tpl.symbol && tpl.allCoins ? tpl.symbol : sym, on: tpl.on !== false });
}
// false (and nothing changes) when the result would not fit the app's 100 rules: it would drop the rest without a word
function applyAlertProfile(prof, syms, silent) {
    var next;
    if (prof.allCoins && Array.isArray(prof.rules)) {
        next = prof.rules.map(function (r) { return Object.assign({}, JSON.parse(JSON.stringify(r)), { id: uid() }); });
    } else {
        var targets = Array.isArray(syms) && syms.length ? syms : [CF.symbol()];
        // Keep other coins' rules and the target coin's line alerts (drawn lines and prices): a profile has none of them
        var kept = data.rules.filter(function (r) { return targets.indexOf(r.symbol) < 0 || r.kind === 'line'; });
        var added = [];
        targets.forEach(function (s) {
            var isHl = /^HL-/.test(s);
            (prof.rules || []).forEach(function (tpl) {
                if (isHl && (tpl.kind === 'sc' || tpl.interval === '6h')) return;
                added.push(makeRule(s, tpl));
            });
        });
        next = kept.concat(added);
    }
    if (next.length > 100) { CF.toast('알람은 100개까지 만들 수 있어요'); return false; }
    data.rules = next;
    curAlertProfile = prof.n; LS.set('curAlertProfile', curAlertProfile);
    store(); refreshMarkers();
    if (!silent) CF.toast('"' + prof.n + '" 알람 프로필을 적용했어요');
    return true;
}
var VALID_KINDS = { vol: 1, move: 1, sc: 1, exh: 1, div: 1, ind: 1, brk: 1, line: 1 };
var VALID_SOURCES = { rsi: 1, macd: 1, cvd: 1, vol: 1 };
var VALID_CONDS = { rsi: 1, pma: 1, mama: 1, macd: 1, macd0: 1, bb: 1, bbsq: 1 };
function sanitizeRule(r) {
    // what the app drops (AlertRule.fromJson) goes here too, or the browser would check a rule the app never does
    if (!r || typeof r !== 'object' || r.symbol == null || IVS.indexOf(r.interval) < 0 || !VALID_KINDS[r.kind]) return null;
    r.symbol = String(r.symbol).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9-]{1,39}$/.test(r.symbol)) return null;
    r.id = typeof r.id === 'string' || typeof r.id === 'number' ? String(r.id).replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) : '';
    if (!r.id) r.id = uid();
    r.on = r.on !== false;
    r.once = !!r.once;
    r.src = VALID_SOURCES[r.src] ? r.src : 'rsi';
    r.reg = r.reg !== false;
    r.hid = !!r.hid;
    r.up = r.up !== false;
    r.down = r.down !== false;
    r.cond = VALID_CONDS[r.cond] ? r.cond : 'rsi';
    r.ma = r.ma === 'sma' ? 'sma' : 'ema';
    r.log = !!r.log && r.kind === 'line';
    r.live = !!r.live && r.kind !== 'div' && r.kind !== 'exh' && r.kind !== 'sc';
    // numbers as the app reads them (AlertRule.fromJson): a number or a numeric string, else its default; clamped, and
    // whole where the app reads an Int (cut toward zero, like optInt). The browser then checks what the app checks.
    var mp = ruleNum(r.minBody);                                       // "move": its own default (1 %) and floor (0.1 %)
    Object.keys(RULE_NUM).forEach(function (k) {
        var d = RULE_NUM[k], n = ruleNum(r[k]);
        n = isFinite(n) ? Math.max(d[1], Math.min(d[2], d[3] ? (n < 0 ? Math.ceil(n) : Math.floor(n)) : n)) : d[0];
        r[k] = n;
    });
    if (r.kind === 'move') r.minBody = isFinite(mp) ? Math.max(0.1, Math.min(10, mp)) : 1;
    ['t1', 't2'].forEach(function (k) { var n = ruleNum(r[k]); r[k] = isFinite(n) ? (n < 0 ? Math.ceil(n) : Math.floor(n)) : 0; });
    ['from', 'to'].forEach(function (k) { var n = ruleNum(r[k]); r[k] = r.kind === 'line' && isFinite(n) && n > 0 ? Math.floor(n) : 0; });
    var p1 = ruleNum(r.p1), p2 = ruleNum(r.p2);
    r.p1 = isFinite(p1) ? p1 : 0;
    r.p2 = isFinite(p2) ? p2 : r.p1;
    if (r.kind === 'line' && !(r.p1 > 0 && r.p2 > 0)) return null;      // a price line with no price
    r.emaFilter = !!r.emaFilter && (r.kind === 'brk' || r.kind === 'sc' || (r.kind === 'line' && r.p1 !== r.p2 && r.t1 !== r.t2));
    r.rsiFilter = !!r.rsiFilter && (r.kind === 'exh' || r.kind === 'sc');
    r.deltaFilter = !!r.deltaFilter && r.kind === 'brk';
    return r;
}
// key: [default, min, max, whole number]: AlertRule.fromJson's
var RULE_NUM = {
    mult: [3, 1.2, 50], len: [20, 2, 400, 1], right: [3, 1, 10, 1], volMult: [0, 0, 20], lvl: [70, 0, 100],
    len2: [50, 2, 400, 1], bbm: [2, 0.5, 5], vlen: [20, 5, 200, 1], minBody: [0, 0, 10], range: [0.4, 0.1, 20], wick: [0.4, 0.1, 0.9]
};
// a number, or a string the app's JSON reader takes as one; anything else (null, true, "", "abc") is NaN
function ruleNum(v) { return typeof v === 'number' ? v : typeof v === 'string' && /\S/.test(v) ? +v : NaN; }
// the stored rules and history as they are now: the app may have switched a one-shot alert off, or another browser tab
// changed something, since this page last looked. Read before every change, so that an old copy never overwrites it.
var storeFailed = false;           // the last write did not fit (storage full): what is in memory is newer than the copy
function readStore() {
    var mem = data;
    try { data = hasBridge ? JSON.parse(B.alertsGet('')) || data : Object.assign({ notif: true }, LS.get('alertsDev', null) || { rules: [], history: [] }); }
    catch (e) { /* keep what we had */ }
    data.rules = Array.isArray(data.rules) ? data.rules.map(sanitizeRule).filter(Boolean) : [];
    data.history = Array.isArray(data.history) ? data.history : [];
    if (!hasBridge) {
        if (!data.seen || typeof data.seen !== 'object') data.seen = {};
        if (!Array.isArray(data.fired)) data.fired = [];
        // the stored copy is older than this page: the newest candle seen and the signals sent stay, or the same alert
        // rang again at every check
        if (storeFailed && mem !== data) {
            Object.keys(mem.seen || {}).forEach(function (id) { if (!(data.seen[id] >= mem.seen[id])) data.seen[id] = mem.seen[id]; });
            (mem.fired || []).forEach(function (k) { if (data.fired.indexOf(k) < 0) data.fired.push(k); });
        }
    }
}
function ruleById(id) { return data.rules.filter(function (r) { return r.id === id; })[0]; }
function load() {
    readStore();
    if (!LS.get('alertProfileInitV129', false)) {      // first run (an old name, but every device that ran the chart has it)
        LS.set('alertProfileInitV129', true);
        // the app puts its own defaults in when it has no list: an empty one there is the user's (every alert deleted, then
        // restored onto a new phone without this page's storage), and stays empty
        if (!hasBridge && !data.rules.length) applyAlertProfile(BUILTIN_ALERT_PROFILES[0], ['BTCUSDT'], true);
    }
    if (!BUILTIN_ALERT_PROFILES.concat(ALERT_PROFILES).some(function (p) { return p.n === curAlertProfile; }) && curAlertProfile !== '내 알람') {
        curAlertProfile = (curAlertProfile.indexOf('⚡ 기본') === 0 || curAlertProfile.indexOf('기본') === 0) ? BUILTIN_ALERT_PROFILES[0].n : '내 알람';
        LS.set('curAlertProfile', curAlertProfile);
    }
    refreshBadge(); refreshMarkers();
}
function store() {
    data.rules = data.rules.map(sanitizeRule).filter(Boolean);   // kept in the form readStore gives them, so a re-read changes nothing
    if (hasBridge) { try { B.alertsPut(JSON.stringify(data.rules)); } catch (e) { CF.toast('알람을 저장하지 못했어요'); } }
    else {
        webSyncBaseline(Date.now());
        // seen: the newest candle checked per rule; fired: signals already sent. Kept, so a reopened tab goes on from there
        // a full storage: tried once more with a shorter history, and remembered when even that does not fit
        storeFailed = !webWrite() && !(data.history.length > 30 && (data.history.length = 30) && webWrite());
        webLiveSync();
    }
    refreshBadge();
}
function webWrite() {
    try { localStorage.setItem('cf.alertsDev', JSON.stringify({ rules: data.rules, history: data.history, enabled: data.enabled !== false, seen: data.seen, fired: data.fired })); return true; }
    catch (e) { return false; }
}
function action(a) { if (hasBridge && typeof B.alertsAction === 'function') { try { B.alertsAction(a); } catch (e) { /* ignore */ } } }
// the one switch for every alert (1.92.0): off, the app schedules nothing and opens no socket; each alert keeps its own switch
function allOn() { return data.enabled !== false; }
function setAllOn(on) {
    readStore();
    data.enabled = !!on;
    if (hasBridge) action('enabled:' + (on ? '1' : '0'));
    else { if (on) data.seen = {}; store(); }
    refreshBadge();
}
function uid() { return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function base(sym) { return String(sym).replace(/USDT$/, '').replace(/^HL-(.*-)?/, ''); }
function curIv() { var i = CF.interval(); return IVS.indexOf(i) >= 0 ? i : '15m'; }

// ---- describing a rule ---------------------------------------------------------------------------------------------------
function dirText(r, a, b) { return r.up && r.down ? a + '·' + b : r.up ? a : b; }
// real-time: checked on the forming candle and notified the moment the condition is met (divergences wait for pivots)
function canLive(r) { return r.kind !== 'div' && r.kind !== 'exh' && r.kind !== 'sc'; }
function isLive(r) { return !!r.live && canLive(r); }

// ---- toolbar badge and chart markers -------------------------------------------------------------------------------------
function refreshBadge() {
    var btn = document.getElementById('alert_btn'); if (!btn) return;
    btn.classList.toggle('has', allOn() && data.rules.some(function (r) { return r.on && r.symbol === CF.symbol(); }));
    btn.classList.toggle('off', !allOn());                        // every alert off: the bell is crossed out
}
var markers = null, markersOn = null, markersSig = null;
function refreshMarkers() {
    var ms = CF.mainSeries(), sym = CF.symbol(), iv = CF.interval();
    if (markers && markersOn !== ms) { try { markers.detach(); } catch (e) { /* gone */ } markers = null; }
    // the bell sits on the candle the alert was about (the one that closed when the notification came): green below for a
    // bullish signal, red above for a bearish one, amber for the rest
    // a small faint dot per alert, no words: a bell and a word on every candle covered the candles, and even the newest
    // one's word (V×4.0, 소진) sat on the level names at the right edge. The alert list says what each dot was. The chart setting "차트 위 숫자 · 알람 표시 진하기" sets how faint.
    var a = Math.min(1, (+(CF.S('chart').markA) || 60) / 100);
    var hist = data.history.filter(function (e) { return e.symbol === sym && e.interval === iv; }).sort(function (x, y) { return x.t - y.t; });
    var list = hist.map(function (e) {
        var d = e.dir || 0, col = d > 0 ? CF.C.up : d < 0 ? CF.C.down : gold();
        return { time: Math.floor(e.t / 1000), position: d > 0 ? 'belowBar' : 'aboveBar', shape: 'circle', color: CF.hexA(col, a), size: 0.4,
            text: '' };
    });
    if (!list.length && !markers) return;
    if (!markers) { markers = CF.LW.createSeriesMarkers(ms, []); markersOn = ms; markersSig = null; }
    // load() runs every minute and on every data change; most times nothing about the dots changed, and setMarkers makes
    // the chart lay its markers out and redraw. Only hand it a list that differs from the one it has.
    var sig = list.map(function (m) { return m.time + m.position + m.color; }).join();
    if (sig === markersSig) return;
    markersSig = sig; markers.setMarkers(list);
}
CF.onData(function (kind) {
    if (kind === 'all') { refreshMarkers(); refreshBadge(); }
    if (goEvent && (kind === 'all' || kind === 'new')) setTimeout(jumpToEvent, 0);
});

// ---- the sheet --------------------------------------------------------------------------------------------------------------
function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
// when an alert rang, in the chart's time zone (phone or UTC): the clock today, the date before that
function fmtAt(ms) {
    var d = new Date(ms), n = new Date(), utc = CF.S('chart').tz === 'utc';
    var day = function (x) { return utc ? (x.getUTCMonth() + 1) + '/' + x.getUTCDate() : (x.getMonth() + 1) + '/' + x.getDate(); };
    var year = function (x) { return utc ? x.getUTCFullYear() : x.getFullYear(); };
    // the same date a year before is a date too, not today's clock
    if (day(d) !== day(n) || year(d) !== year(n)) return day(d);
    return CF.pad2(utc ? d.getUTCHours() : d.getHours()) + ':' + CF.pad2(utc ? d.getUTCMinutes() : d.getMinutes());
}
// from the history list: take the chart to the candle an alert fired on, so the bell and the notification can be compared
// (another coin or interval is loaded first; the jump follows once its candles are there)
var goEvent = null, goUntil = 0;
function jumpToEvent() {
    var e = goEvent;
    if (!e || Date.now() > goUntil) { goEvent = null; return; }
    if (e.symbol !== CF.symbol() || e.interval !== CF.interval() || !CF.candles().length) return;
    var i = CF.indexOfTime(Math.floor(e.t / 1000));
    if (i < 0 && CF._ && CF._.provisional && CF._.provisional()) return;
    goEvent = null;
    if (i < 0) { CF.toast('차트를 더 과거로 옮겨 주세요'); return; }
    try { CF.chart.timeScale().setVisibleLogicalRange({ from: i - 40, to: i + 12 }); } catch (err) { /* ignore */ }
}
function showEvent(e) {
    CF.closeSheet();
    goEvent = e; goUntil = Date.now() + 15000;
    if (e.symbol === CF.symbol() && e.interval === CF.interval()) { jumpToEvent(); return; }
    if (e.symbol !== CF.symbol()) {
        // in the app the header above the chart has to follow, so the app does the switch
        if (B && typeof B.pickSymbol === 'function') {
            if (e.interval !== CF.interval()) CF.changeInterval(e.interval);
            B.pickSymbol(e.symbol);
        } else {
            window.loadSymbol(e.symbol, null, e.interval !== CF.interval() ? e.interval : '');
        }
        return;
    }
    if (e.interval !== CF.interval()) CF.changeInterval(e.interval);
}
// a notification: "BTC 5분 · 거래량 4.5배" over "+0.52% · 96,821.2", "마감 전 · " first on a candle still forming
// (the app's AlertNotifier.contentTitle / contentText write the same)
function eventTitle(e) { return base(e.symbol) + ' ' + (IV_LABEL[e.interval] || e.interval) + ' · ' + e.title; }
function eventText(e) { return [e.live ? '마감 전' : '', briefOf(e)].filter(Boolean).join(' · '); }
// the one line a notification shows
function briefOf(e) { return e.brief || ''; }
function alertProfilesBox() {
    var box = el('div', 'tplbox'), sym = CF.symbol();
    var bar = el('div', 'drow', '<button class="tplb">알람 프로필 · ' + esc(curAlertProfile) + ' ' + (alertProfOpen ? '▴' : '▾') + '</button><span style="flex:1"></span>');
    bar.querySelector('.tplb').onclick = function () { alertProfOpen = !alertProfOpen; openSettings(); };
    box.appendChild(bar);
    if (!alertProfOpen) return box;
    var menu = el('div', 'tplmenu');
    BUILTIN_ALERT_PROFILES.concat(ALERT_PROFILES).forEach(function (prof, i) {
        var mine = i >= BUILTIN_ALERT_PROFILES.length, r = el('div', 'tplrow');
        var isCur = curAlertProfile === prof.n;
        r.innerHTML = '<button class="ap"></button>' + (mine ? '<button class="rm" aria-label="삭제">✕</button>' : '');
        r.querySelector('.ap').innerHTML = (isCur ? '<span style="color:' + gold() + '">● </span>' : '') + esc(prof.n);
        // read first: a one-shot alert the app switched off while the menu was open stays off
        r.querySelector('.ap').onclick = function () { alertProfOpen = false; readStore(); applyAlertProfile(prof, [sym]); openSettings(); };
        if (mine) r.querySelector('.rm').onclick = function () {
            ALERT_PROFILES.splice(i - BUILTIN_ALERT_PROFILES.length, 1);
            if (curAlertProfile === prof.n) { curAlertProfile = '내 알람'; LS.set('curAlertProfile', curAlertProfile); }
            LS.set('alertProfiles', ALERT_PROFILES); openSettings();
        };
        menu.appendChild(r);
    });
    var add = el('div', 'tplrow', '<input type="text" maxlength="24" placeholder="새 알람 프로필 이름"><button class="sv">저장</button>');
    var inp = add.querySelector('input');
    var saveProf = function () {
        var mine = data.rules.filter(function (r) { return r.symbol === sym && r.kind !== 'line'; });   // a price is this coin's own
        if (!mine.length) { CF.toast('저장할 알람 규칙이 없어요'); return; }
        var used = {}; ALERT_PROFILES.forEach(function (x) { if (x && x.n) used[x.n] = 1; });
        var defName = '내 알람 ' + (ALERT_PROFILES.length + 1);
        for (var nk = 1; nk <= 99; nk++) if (!used['내 알람 ' + nk]) { defName = '내 알람 ' + nk; break; }
        var name = inp.value.trim() || defName;
        if (BUILTIN_ALERT_PROFILES.some(function (p) { return p.n === name; })) { CF.toast('기본 프로필 이름은 쓸 수 없어요'); return; }
        var cleanRules = mine.map(function (r) {
            var cp = JSON.parse(JSON.stringify(r));
            delete cp.id; delete cp.symbol;
            return cp;
        });
        var prof = { n: name, d: cleanRules.map(function (r) { return ivBar(r.interval) + ' ' + shortName(r); }).join(' · '), rules: cleanRules }, at = -1;
        ALERT_PROFILES.forEach(function (x, j) { if (x.n === name) at = j; });
        if (at >= 0) ALERT_PROFILES[at] = prof; else ALERT_PROFILES.push(prof);
        if (ALERT_PROFILES.length > 20) ALERT_PROFILES.shift();
        curAlertProfile = name; LS.set('curAlertProfile', curAlertProfile);
        LS.set('alertProfiles', ALERT_PROFILES); CF.toast('"' + name + '" 저장했어요'); openSettings();
    };
    inp.onclick = function (e) { e.stopPropagation(); };
    inp.onkeydown = function (e) { if (e.key === 'Enter') saveProf(); };
    add.querySelector('.sv').onclick = saveProf;
    menu.appendChild(add);
    box.appendChild(menu);
    return box;
}
// ---- the list: one line per alert (short name + switch); details, settings and older history open on tap -----------------
var openCoin = null, histAll = false;
// what it watches; the interval and 실시간 stand under it, the whole condition is a sentence in its form
function shortName(r) {
    var ma = r.ma === 'sma' ? 'SMA' : 'EMA';
    if (r.kind === 'vol') return '거래량 ' + r.mult + '배';
    if (r.kind === 'move') return '가격 ' + r.minBody + '% ' + (r.up && r.down ? '변동' : r.up ? '상승' : '하락');
    if (r.kind === 'exh') return dirText(r, '고점', '저점') + ' 소진';
    if (r.kind === 'sc') return dirText(r, '매수 폭발', '투매');
    if (r.kind === 'div') return SRC_LABEL[r.src] + ' ' + (r.hid && !r.reg ? '히든 ' : '') + '다이버전스';
    if (r.kind === 'brk') return r.len + '봉 ' + dirText(r, '최고가', '최저가');
    if (r.kind === 'line') return r.p1 === r.p2 || r.t1 === r.t2 ? wFmtP(r.p1) : r.label || '추세선';
    return ({ bbsq: '볼린저 스퀴즈', bb: '볼린저 밴드', rsi: 'RSI ' + r.lvl, pma: ma + r.len, mama: ma + r.len + ' · ' + ma + r.len2 + ' 교차', macd: 'MACD 시그널', macd0: 'MACD 0선' })[r.cond] || '지표';
}
function ruleRow(r) {
    var row = el('div', 'row-opt');
    if (row.setAttribute) row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.innerHTML = '<span style="flex:1;min-width:0">' + esc(shortName(r)) + '<small>' + ivBar(r.interval) + (isLive(r) ? ' · 실시간' : '') + '</small></span><span class="switch' + (r.on ? ' on' : '') + '"></span>';
    var sw = row.querySelector('.switch');
    if (sw) {
        if (sw.setAttribute) { sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', r.on ? 'true' : 'false'); sw.setAttribute('aria-label', shortName(r) + ' 켜기'); }
        sw.tabIndex = 0;
        sw.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); sw.click(); } };
        sw.onclick = function (e) {
            e.stopPropagation();
            var want = !r.on;
            readStore();
            var cur = ruleById(r.id);
            if (cur) { cur.on = want; if (want) webRebase(cur.id); store(); }
            openList();
        };
    }
    row.onclick = function () { openForm(r, null, null, openList); };
    return row;
}
// a row that folds a group open and shut
function foldRow(title, value, open, onClick) {
    var row = CF.navRow(title, value, onClick);
    row.querySelector('.chev').style.transform = open ? 'rotate(135deg)' : '';
    return row;
}
// the alert page on the sheet (the list or the settings) and the heading it drew: a return from the phone's settings draws
// it again, so a warning the user has just fixed goes away. Any other sheet draws a new heading, and is left alone.
var alertPage = null;
function shownPage(fn) { var sh = document.getElementById('sheet'); alertPage = { fn: fn, h: sh && sh.querySelector(':scope > h3') }; }
function redrawAlertPage() {
    var sb = document.getElementById('sheet_bg'), sh = document.getElementById('sheet');
    if (!alertPage || !sb || !sb.classList.contains('show') || !sh || sh.querySelector(':scope > h3') !== alertPage.h) return false;
    alertPage.fn();
    return true;
}
function openList() {
    var sb = document.getElementById('sheet_bg');
    if (!sb || !sb.classList.contains('show')) { alertProfOpen = false; openCoin = null; histAll = false; batchCustom = false; }
    load();
    var sym = CF.symbol(), rows = [];
    // the one switch for every alert first; off, nothing else shows (like a phone's own notification settings)
    var master = el('div', 'row-opt', '<span style="flex:1;min-width:0">알람</span><span class="switch' + (allOn() ? ' on' : '') + '"></span>');
    if (master.setAttribute) { master.setAttribute('role', 'button'); master.setAttribute('aria-pressed', allOn() ? 'true' : 'false'); }
    master.tabIndex = 0;
    master.onclick = function () { setAllOn(!allOn()); openList(); };
    rows.push(master);
    if (!allOn()) { CF.openSheet('알람', rows); shownPage(openList); return; }
    // only what is wrong shows above the list
    if (!data.notif) rows.push(warnRow('알림 꺼짐', '켜기', 'notif'));
    var nPerm = hasBridge ? 'app' : webNotifyPerm();
    if (nPerm === 'default') {
        var wr = el('div', 'row-opt', '<span style="flex:1;min-width:0">브라우저 알림</span><button class="tag" style="color:var(--accent);white-space:nowrap">허용</button>');
        wr.onclick = function () {
            try {
                Notification.requestPermission().then(function (p) {
                    CF.toast(p === 'granted' ? '브라우저 알림을 켰어요' : '브라우저 알림이 허용되지 않았어요');
                    openList();
                });
            } catch (e) { openList(); }
        };
        rows.push(wr);
    } else if (nPerm === 'denied') rows.push(CF.noteRow('브라우저 알림이 꺼져 있어요'));

    rows.push(CF.sectionTitle(base(sym) + ' 알람'));
    var mine = data.rules.filter(function (r) { return r.symbol === sym; });
    mine.forEach(function (r) { rows.push(ruleRow(r)); });
    if (!mine.length) rows.push(CF.noteRow('알람이 없어요'));
    var add = el('button', 'reset', '＋ 알람 추가'); add.onclick = openKinds; rows.push(add);

    // other coins: one line each, their alerts open under it
    var coins = [];
    data.rules.forEach(function (r) { if (r.symbol !== sym && coins.indexOf(r.symbol) < 0) coins.push(r.symbol); });
    if (coins.length) {
        rows.push(CF.sectionTitle('다른 코인'));
        coins.forEach(function (c) {
            var list = data.rules.filter(function (r) { return r.symbol === c; });
            var on = list.filter(function (r) { return r.on; }).length;
            rows.push(foldRow(base(c), on + ' / ' + list.length + '개 켜짐', openCoin === c, function () { openCoin = openCoin === c ? null : c; openList(); }));
            if (openCoin === c) list.forEach(function (r) { rows.push(ruleRow(r)); });
        });
    }

    if (data.history.length) {
        rows.push(CF.sectionTitle('최근 울린 알람'));
        data.history.slice(0, histAll ? 15 : 3).forEach(function (e) {
            var hr = el('div', 'row-opt al-hist', '<span style="flex:1;min-width:0">' + esc(eventTitle(e)) + '<small>' + esc(eventText(e)) + '</small></span><time>' + fmtAt(e.at || e.t) + '</time>');
            if (hr.setAttribute) hr.setAttribute('role', 'button');
            hr.tabIndex = 0;
            hr.onclick = function () { showEvent(e); };
            rows.push(hr);
        });
        if (!histAll && data.history.length > 3) {
            var more = el('button', 'reset', '더 보기 · ' + Math.min(15, data.history.length) + '개'); more.onclick = function () { histAll = true; openList(); }; rows.push(more);
        } else {
            var clr = el('button', 'reset', '기록 지우기'); clr.onclick = function () { action('clear'); data.history = []; histAll = false; if (!hasBridge) store(); refreshMarkers(); openList(); };
            rows.push(clr);
        }
    }

    // settings: a page of their own (like a phone's settings), so a tap shows them at once with nothing to scroll
    rows.push(el('div', 'sec gap'));
    rows.push(CF.navRow('알람 설정', '', openSettings));
    CF.openSheet('알람', rows);
    shownPage(openList);
}
function openSettings() {
    load();
    var rows = [], so = data.liveScreenOff === true, anyLive = data.rules.some(function (r) { return r.on && isLive(r); });
    var nPerm = hasBridge ? 'app' : webNotifyPerm();
    // without the battery exemption Android picks the moment of a check (minutes late) and Doze cuts the network
    if (hasBridge && data.battOk === false) {
        var br = el('div', 'row-opt', '<span style="flex:1;min-width:0">배터리 제한 풀기</span><button class="tag" style="color:var(--accent);white-space:nowrap">설정 열기</button>');
        br.onclick = function () { action('battery'); };
        rows.push(br);
    }
    var bo = hasBridge && batchOffer(data.rules);
    if (bo) rows.push(batchBox(bo));
    if (hasBridge && anyLive) {
        var lr = el('div', 'row-opt', '<span style="flex:1;min-width:0">화면 꺼져도 실시간 확인</span><span class="switch' + (so ? ' on' : '') + '"></span>');
        if (lr.setAttribute) { lr.setAttribute('role', 'button'); lr.setAttribute('aria-pressed', so ? 'true' : 'false'); }
        lr.tabIndex = 0;
        lr.onclick = function () { data.liveScreenOff = !so; action('liveScreenOff:' + (so ? '0' : '1')); openSettings(); };
        rows.push(lr);
    }
    if (hasBridge) {
        var cm = data.checkMuted === true;
        var mr = el('div', 'row-opt', '<span style="flex:1;min-width:0">알림이 꺼져도 확인</span><span class="switch' + (cm ? ' on' : '') + '"></span>');
        if (mr.setAttribute) { mr.setAttribute('role', 'button'); mr.setAttribute('aria-pressed', cm ? 'true' : 'false'); }
        mr.tabIndex = 0;
        mr.onclick = function () { data.checkMuted = !cm; action('checkMuted:' + (cm ? '0' : '1')); openSettings(); };
        rows.push(mr);
    }
    if (nPerm === 'granted') {
        var gr = el('div', 'row-opt', '<span style="flex:1;min-width:0">웹 알람 테스트</span><button class="tag" style="color:var(--accent);white-space:nowrap">테스트</button>');
        gr.onclick = function () { webTestNotify(); };
        rows.push(gr);
    }
    rows.push(alertProfilesBox());
    rows.push(CF.noteRow('투자 조언이 아니에요'));
    CF.openSheet('알람 설정', rows, null, openList);
    shownPage(openSettings);
}
// Screen off: alerts on candles shorter than this many minutes are checked together once per period (0 = every close).
// The app keeps the value; the presets and the custom field match the floating window's refresh interval setting.
var BATCH_PRESETS = [10, 15, 30, 60], BATCH_MIN = 10, BATCH_MAX = 240, batchCustom = false;
function ivMin(iv) { var m = /^(\d+)([mhdw])$/.exec(iv || ''); return m ? +m[1] * ({ m: 1, h: 60, d: 1440, w: 10080 })[m[2]] : 0; }
function batchLabel(n) { return n >= 60 && n % 60 === 0 ? (n / 60) + '시간' : n + '분'; }
// The app batches a rule only when its candles are shorter than the period (AlertBatch.batched): a period up to the
// shortest switched-on rule's candle changes nothing, so it is not offered. Null: no period up to the most would batch any.
function batchOffer(rules) {
    var lo = Infinity;
    rules.forEach(function (r) { var m = r.on ? ivMin(r.interval) : 0; if (m > 0 && m < lo) lo = m; });
    if (!(lo < BATCH_MAX)) return null;
    return { shortest: lo, presets: BATCH_PRESETS.filter(function (n) { return n > lo; }), min: Math.max(BATCH_MIN, lo + 1) };
}
function batchBox(bo) {
    var stored = data.batchMin == null ? 15 : +data.batchMin;
    var cur = stored > bo.shortest ? stored : 0;           // what the app does with it now; the stored value stays
    var custom = batchCustom || (cur > 0 && bo.presets.indexOf(cur) < 0);
    var start = Math.max(20, bo.min);
    var set = function (n) { data.batchMin = n; action('batch:' + n); };
    var opts = [[0, '봉마다']].concat(bo.presets.map(function (n) { return [n, batchLabel(n)]; })).concat([['c', '직접']]);
    var box = el('div', 'card-wrap', '');
    box.appendChild(seg('화면 꺼졌을 때 알람 확인', opts, custom ? 'c' : cur, function (v) {
        if (v === 'c') { batchCustom = true; if (cur <= 0) set(start); openSettings(); return; }
        batchCustom = false; set(v); openSettings();
    }));
    if (custom) {
        var lbl = (CF._sheets && CF._sheets.labelHtml) ? CF._sheets.labelHtml('간격 (' + bo.min + '~' + BATCH_MAX + '분)') : ('분 · ' + bo.min + '~' + BATCH_MAX);
        var f = el('div', 'fld', '<div class="top"><span>' + lbl + '</span><input type="number" inputmode="numeric" step="1" min="' + bo.min + '" max="' + BATCH_MAX + '" value="' + (cur > 0 ? cur : start) + '"></div>');
        var inp = f.querySelector('input');
        inp.onchange = function () {
            var n = Math.round(parseFloat(inp.value));
            if (!isFinite(n)) { inp.value = cur > 0 ? cur : start; return; }
            n = Math.max(bo.min, Math.min(BATCH_MAX, n));
            inp.value = n; set(n);
        };
        box.appendChild(f);
    }
    return box;
}
// yellow text: the darker gold on light themes (plain #F0B90B is barely readable on white)
function gold() { return (CF.C && CF.C.goldInk) || '#F0B90B'; }
function warnRow(text, btn, act) {
    var r = el('div', 'row-opt', '<span style="flex:1;color:' + gold() + '">' + esc(text) + '</span><button class="tag" style="color:var(--accent)">' + esc(btn) + '</button>');
    r.onclick = function () { action(act); };
    return r;
}

// ---- the add / edit form -------------------------------------------------------------------------------------------------
function seg(label, opts, cur, set) {
    var f = el('div', 'fld', '<div class="top"><span>' + esc(label) + '</span></div><div class="seg"></div>'), s = f.querySelector('.seg');
    opts.forEach(function (o) { var b = el('button', o[0] === cur ? 'on' : '', esc(o[1])); b.onclick = function () { set(o[0]); }; s.appendChild(b); });
    return f;
}
// a switch with its name only, like a phone's settings
function toggle(label, on, set) {
    var f = el('div', 'fld', '<div class="top"><span>' + esc(label) + '</span><span class="switch' + (on ? ' on' : '') + '"></span></div>');
    if (f.setAttribute) { f.setAttribute('role', 'button'); f.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    f.tabIndex = 0;
    f.onclick = function () { set(!on); };
    return f;
}
// set gets the typed number and returns the value it keeps (clamped, rounded). Typing applies it at once; when the box is
// left (change), it shows the kept value, and redraw (optional) updates what shows it elsewhere, such as a preset row.
function numField(label, v, set, redraw) {
    var last = isFinite(+v) ? +v : '';
    var f = el('div', 'fld', '<div class="top"><span>' + esc(label) + '</span><input type="number" inputmode="decimal" step="any" value="' + last + '"></div>');
    var inp = f.querySelector('input');
    var apply = function () { var n = parseFloat(inp.value); if (isFinite(n) && n > 0) last = set(n); };
    inp.oninput = apply;
    inp.onchange = function () { apply(); inp.value = last; if (redraw) redraw(); };
    return f;
}
var draft = null, formAdv = false, ivMore = false;
// the kinds, most used first: name and what it watches
var KINDS = [
    ['line', '가격', '정한 가격을 넘으면'],
    ['vol', '거래량', '거래가 평소보다 많아지면'],
    ['move', '가격 변동', '봉 하나에 크게 움직이면'],
    ['brk', '최고가 · 최저가', '최근 최고가나 최저가를 넘으면'],
    ['ind', '이동평균 · 볼린저', '가격이 지표 선을 넘으면'],
    ['div', '다이버전스', '가격과 RSI가 다르게 움직이면'],
    ['exh', '소진', '급하게 움직였다가 되돌아오면'],
    ['sc', '매수 폭발 · 투매', '한쪽 거래가 몰리며 최고가나 최저가를 넘으면']
];
function kindName(k) { return KINDS.filter(function (x) { return x[0] === k; })[0][1]; }
function lastClose() { var cs = CF.candles(); return cs.length ? cs[cs.length - 1].close : 0; }
// starting values: a new alert is usable as it is
function indDefaults(r, c) {
    r.cond = c; r.up = true; r.down = true;
    if (c === 'pma') { r.len = 200; r.ma = 'ema'; }
    if (c === 'mama') { r.len = 50; r.len2 = 200; r.ma = 'ema'; }
    if (c === 'bb' || c === 'bbsq') { r.len = 20; r.bbm = 2; }
}
// the backtested candle size and volume per interval (signals.js EXH_AUTO uses the same)
var EXH_AT = { '3m': [2, 1.2], '4h': [3, 2], '12h': [3, 3], '1d': [3, 4] };
function exhAt(iv) { return EXH_AT[iv] || [3, 0.8]; }
function kindDefaults(r, k) {
    r.kind = k;
    if (k === 'move') Object.assign(r, { live: false, interval: '15m', minBody: 1 });
    if (k === 'sc') Object.assign(r, { live: false, interval: '12h', mult: 2, up: true, down: false, rsiFilter: true });
    if (k === 'exh') Object.assign(r, { live: false, interval: '15m', mult: 3, range: 0.8, wick: 0.4, up: false, down: true });
    if (k === 'brk') Object.assign(r, { live: false, interval: '4h', len: 50, volMult: 1.5, emaFilter: true });
    if (k === 'div') Object.assign(r, { live: false, interval: '1d', src: 'rsi', reg: false, hid: true });
    if (k === 'line') { var p = lastClose(); r.once = true; r.p1 = r.p2 = +CF.fmtPrice(p).replace(/,/g, '') || p; }
    if (k === 'ind') { indDefaults(r, 'bbsq'); r.interval = '4h'; }
    return r;
}
function newRule(k) {
    return kindDefaults({ id: uid(), symbol: CF.symbol(), interval: curIv(), on: true, once: false, live: true, mult: 4, vlen: 20, minBody: 0.2, src: 'rsi', reg: false, hid: true,
        up: true, down: true, len: 20, right: 3, volMult: 1.5, emaFilter: false, rsiFilter: false, deltaFilter: false, cond: 'bbsq', bbm: 2, t1: 0, p1: 0, t2: 0, p2: 0, label: '', drawing: '' }, k);
}
function openKinds() {
    var hl = /^HL-/.test(CF.symbol());                                 // no buy / sell split there: that kind could never fire
    CF.openSheet('알람 추가', KINDS.filter(function (k) { return !hl || k[0] !== 'sc'; }).map(function (k) {
        var row = el('div', 'row-opt nav', '<span class="rt">' + esc(k[1]) + '<small>' + esc(k[2]) + '</small></span><span class="chev" aria-hidden="true"></span>');
        if (row.setAttribute) row.setAttribute('role', 'button');
        row.tabIndex = 0;
        row.onclick = function () { openForm(null, null, k[0], openKinds); };
        return row;
    }), null, openList);
}
// back: the sheet it was opened from (none: opened from the chart, by a drawn line or a price)
function openForm(rule, preset, kind, back) {
    formAdv = false; ivMore = false;
    if (rule) {
        draft = { orig: rule, r: JSON.parse(JSON.stringify(rule)) };
        if (draft.r.vlen == null) draft.r.vlen = 20;
        if (draft.r.minBody == null) draft.r.minBody = 0;
    } else draft = { orig: null, r: Object.assign(newRule(kind || (preset && preset.kind) || 'vol'), preset || {}) };
    draft.back = back ? function () { draft = null; back(); } : null;
    renderForm();
}
// ---- the alert in one sentence, on top of its form ------------------------------------------------------------------------
function ivBar(iv) { return /^1[dw]$/.test(iv) ? IV_LABEL[iv] : IV_LABEL[iv] + '봉'; }
function pick(r, both, up, down) { return r.up && r.down ? both : r.up ? up : down; }
function sentence(r) {
    var over = function (what) { return what + pick(r, ' 위나 아래로 넘어가면', ' 위로 올라서면', ' 아래로 내려가면'); }, ma = r.ma === 'sma' ? 'SMA' : 'EMA', s;
    if (r.kind === 'vol') s = pick(r, '', '오르는 봉의 ', '내리는 봉의 ') + '거래량이 평소의 ' + r.mult + '배를 넘으면';
    else if (r.kind === 'move') s = r.minBody + '% 넘게 ' + pick(r, '오르거나 내리면', '오르면', '내리면');
    else if (r.kind === 'sc') s = pick(r, '최고가나 최저가를 새로 쓰며 거래가 한쪽으로 몰리면', '최고가를 새로 쓰며 매수가 몰리면', '최저가를 새로 쓰며 매도가 몰리면');
    else if (r.kind === 'exh') s = pick(r, '급하게 움직였다가 되돌아오면', '급하게 올랐다가 되돌아오면', '급하게 내렸다가 되돌아오면');
    else if (r.kind === 'div') s = '가격과 ' + SRC_LABEL[r.src] + pick(r, '의 방향이 서로 다르면', '의 상승 다이버전스가 나오면', '의 하락 다이버전스가 나오면');
    else if (r.kind === 'brk') s = '최근 ' + r.len + '봉의 ' + pick(r, '최고가나 최저가를 넘으면', '최고가를 넘으면', '최저가 아래로 내려가면');
    else if (r.kind === 'line') s = '가격이 ' + over(r.p1 === r.p2 || r.t1 === r.t2 ? wFmtP(r.p1) : r.label || '추세선');
    else if (r.cond === 'bbsq') s = '좁아진 볼린저 밴드' + pick(r, '를 위나 아래로 벗어나면', '를 위로 벗어나면', '를 아래로 벗어나면');
    else if (r.cond === 'bb') s = '볼린저 밴드' + pick(r, '를 위나 아래로 벗어나면', '를 위로 벗어나면', '를 아래로 벗어나면');
    else if (r.cond === 'mama') s = ma + r.len + ' 선이 ' + over(ma + r.len2 + ' 선');
    else if (r.cond === 'pma') s = '가격이 ' + over(ma + r.len + ' 선');
    else if (r.cond === 'rsi') s = 'RSI가 ' + over(String(r.lvl));
    else s = 'MACD가 ' + over(r.cond === 'macd' ? '시그널 선' : '0선');
    return base(r.symbol) + ' ' + ivBar(r.interval) + '에서 ' + s + ' 울려요';
}
function renderForm() {
    var r = draft.r, rows = [], adv = [], rr = renderForm;
    var fromLine = !!r.drawing, isHl = /^HL-/.test(r.symbol || ''), sloped = r.kind === 'line' && !(r.t1 === r.t2 || r.p1 === r.p2);
    var dir = function (label, both, up, down) {
        return seg(label, [['b', both], ['u', up], ['d', down]], r.up && r.down ? 'b' : r.up ? 'u' : 'd', function (v) { r.up = v !== 'd'; r.down = v !== 'u'; rr(); });
    };
    var opt = function (key, label) { return toggle(label, !!r[key], function (v) { r[key] = v; rr(); }); };
    var redo = {};          // key: draws its preset row again in place (a number typed in for the same key)
    var choice = function (key, label, opts) {
        var given = opts.slice();
        if (!opts.some(function (o) { return o[0] === r[key]; })) opts.push([r[key], String(r[key])]);      // a value typed in or from an older version
        var f = seg(label, opts, r[key], function (v) { r[key] = v; rr(); });
        redo[key] = function () { var g = choice(key, label, given.slice()); if (f.parentNode) f.parentNode.replaceChild(g, f); f = g; };
        return f;
    };
    var times = function (n) { return [n, n + '배']; }, bars = function (n) { return [n, n + '봉']; }, pct = function (n) { return [n, n + '%']; };
    var say = el('div', 'al-say'); say.textContent = sentence(r); rows.push(say);

    if (r.kind === 'line' && !fromLine) rows.push(numField('가격', r.p1, function (n) { r.p1 = r.p2 = n; r.label = ''; say.textContent = sentence(r); return r.p1; }));
    if (r.kind === 'ind') {
        var old = { rsi: 'RSI', macd: 'MACD 시그널', macd0: 'MACD 0선' }, inds = [['bbsq', '볼린저 스퀴즈'], ['bb', '볼린저 밴드'], ['pma', '가격과 이동평균'], ['mama', '이동평균끼리']];
        if (old[r.cond]) inds.push([r.cond, old[r.cond]]);
        rows.push(seg('지표', inds, r.cond, function (c) { if (c !== r.cond) indDefaults(r, c); rr(); }));
    }
    // the five usual intervals; the rest behind 더 보기
    var all = isHl ? IVS.filter(function (i) { return i !== '6h' || i === r.interval; }) : IVS;
    var ivs = ivMore ? all : all.filter(function (i) { return /^(5m|15m|1h|4h|1d)$/.test(i) || i === r.interval; });
    rows.push(seg('봉', ivs.map(function (i) { return [i, IV_LABEL[i]]; }).concat(ivMore ? [] : [['more', '더 보기']]), r.interval, function (i) {
        if (i === 'more') { ivMore = true; rr(); return; }
        if (r.kind === 'exh') {
            var was = exhAt(r.interval), to = exhAt(i);
            if (r.mult === was[0] && r.range === was[1]) { r.mult = to[0]; r.range = to[1]; }           // untouched values follow the interval
        }
        r.interval = i; rr();
    }));

    if (r.kind === 'vol') {
        rows.push(choice('mult', '평소 거래량의', [2, 3, 4, 5, 10].map(times)));
        rows.push(dir('봉 방향', '모두', '오르는 봉', '내리는 봉'));
        adv.push(numField('배수 직접 입력', r.mult, function (n) { r.mult = Math.max(1.2, Math.min(50, n)); say.textContent = sentence(r); return r.mult; }, function () { redo.mult(); }));
        adv.push(choice('vlen', '비교할 이전 봉', [10, 20, 50, 100].map(bars)));
        adv.push(choice('minBody', '봉 몸통 최소', [[0, '제한 없음']].concat([0.1, 0.2, 0.4, 0.5].map(pct))));
    } else if (r.kind === 'move') {
        rows.push(choice('minBody', '움직임', [0.5, 1, 1.5, 2, 3, 5].map(pct)));
        rows.push(dir('방향', '둘 다', '상승', '하락'));
    } else if (r.kind === 'sc') {
        rows.push(dir('조건', '둘 다', '매수 폭발', '투매'));
        adv.push(choice('mult', '평소 거래량의', [1.5, 2, 2.5, 3].map(times)));
        adv.push(opt('rsiFilter', 'RSI도 확인'));
        adv.push(opt('emaFilter', 'EMA200 위에서만'));
    } else if (r.kind === 'exh') {
        rows.push(dir('위치', '둘 다', '고점', '저점'));
        adv.push(choice('mult', '평소 거래량의', [2, 2.5, 3, 4, 6, 8].map(times)));
        adv.push(choice('range', '봉 높이 최소', [0.6, 0.8, 1.2, 2, 3, 4, 6].map(pct)));
        adv.push(seg('되돌아온 정도', [[0.3, '30%'], [0.4, '40%'], [0.5, '50%']], r.wick, function (v) { r.wick = v; rr(); }));
        adv.push(opt('rsiFilter', 'RSI도 확인'));
    } else if (r.kind === 'div') {
        rows.push(dir('방향', '둘 다', '상승', '하락'));
        if (r.src !== 'vol') adv.push(seg('종류', [['b', '둘 다'], ['h', '히든'], ['r', '일반']], r.reg && r.hid ? 'b' : r.hid ? 'h' : 'r', function (v) { r.hid = v !== 'r'; r.reg = v !== 'h'; rr(); }));
        adv.push(choice('right', '고점 · 저점 확인', [2, 3, 5].map(bars)));
    } else if (r.kind === 'ind') {
        if (r.cond === 'mama') rows.push(dir('방향', '둘 다', '골든 크로스', '데드 크로스'));
        else rows.push(dir('방향', '둘 다', '위로', '아래로'));
        if (r.cond === 'rsi') {
            rows.push(choice('lvl', '기준', [20, 30, 50, 70, 80].map(function (n) { return [n, String(n)]; })));
            adv.push(numField('기간', r.len, function (n) { r.len = Math.round(Math.max(2, Math.min(100, n))); return r.len; }));
        } else if (r.cond === 'pma' || r.cond === 'mama') {
            var lens = [9, 20, 21, 50, 100, 200];
            if (r.cond === 'mama') {
                var fastOpts = lens.filter(function (n) { return n < 200; }).map(function (n) { return [n, String(n)]; });
                rows.push(seg('빠른 선', fastOpts, r.len, function (v) {
                    r.len = v;
                    if (!(r.len2 > r.len)) {
                        var nxt = lens.filter(function (n) { return n > r.len; })[0];
                        r.len2 = nxt || 200;
                    }
                    rr();
                }));
                var slowOpts = lens.filter(function (n) { return n > r.len; }).map(function (n) { return [n, String(n)]; });
                rows.push(choice('len2', '느린 선', slowOpts));
            } else {
                rows.push(choice('len', '기간', lens.map(function (n) { return [n, String(n)]; })));
            }
            adv.push(choice('ma', '이동평균 종류', [['ema', 'EMA'], ['sma', 'SMA']]));
        } else if (r.cond === 'bb' || r.cond === 'bbsq') {
            adv.push(numField('기간', r.len, function (n) { r.len = Math.round(Math.max(2, Math.min(200, n))); return r.len; }));
            adv.push(choice('bbm', '밴드 폭', [1.5, 2, 2.5, 3].map(times)));
        }
    } else if (r.kind === 'brk') {
        rows.push(choice('len', '기간', [20, 50, 100, 200].map(bars)));
        rows.push(dir('조건', '둘 다', '최고가', '최저가'));
        adv.push(seg('거래량도 확인', [[0, '끄기'], [1.5, '1.5배'], [2, '2배']], r.volMult || 0, function (v) { r.volMult = v; rr(); }));
        adv.push(opt('emaFilter', 'EMA200 방향만'));
        if (!isHl || r.deltaFilter) adv.push(opt('deltaFilter', '델타도 확인'));
    } else if (r.kind === 'line') {
        rows.push(dir('방향', '둘 다', '위로', '아래로'));
        if (sloped) {
            adv.push(opt('log', '로그 눈금'));
            adv.push(opt('emaFilter', 'EMA200 방향만'));
        }
    }
    if (canLive(r)) rows.push(opt('live', '실시간'));
    rows.push(opt('once', '한 번만 울리기'));
    if (adv.length) {
        var ab = el('button', 'advb' + (formAdv ? ' on' : ''), '세부 설정 ' + (formAdv ? '▴' : '▾'));
        ab.onclick = function () {
            formAdv = !formAdv; rr();
            if (formAdv) requestAnimationFrame(function () {
                var sh = document.getElementById('sheet'), b = sh && sh.querySelector('.advb');
                if (b && b.scrollIntoView) b.scrollIntoView({ block: 'start', behavior: 'smooth' });
            });
        };
        rows.push(ab);
        if (formAdv) rows = rows.concat(adv);
    }
    var foot = el('div', 'dfoot', '<div class="drow"><button class="cancel">취소</button><span style="flex:1"></span><button class="ok">' + (draft.orig ? '저장' : '알람 켜기') + '</button></div>');
    foot.querySelector('.cancel').onclick = function () { if (draft.back) openList(); else CF.closeSheet(); draft = null; };
    foot.querySelector('.ok').onclick = function () {
        var rule = draft.r, edited = !!draft.orig; rule.on = true;
        if (rule.kind === 'line' && !(rule.p1 > 0)) { CF.toast('가격을 입력해 주세요'); return; }
        if (rule.kind === 'ind' && rule.cond === 'mama' && !(rule.len2 > rule.len)) { CF.toast('느린 선은 빠른 선보다 길어야 해요'); return; }
        if (rule.kind === 'line' && (rule.t1 === rule.t2 || rule.p1 === rule.p2)) rule.emaFilter = false;
        readStore();
        var before = ruleById(rule.id);
        if (!hasBridge && webRuleMoved(before, rule)) data.fired = webUnfire(data.fired, rule.id);
        if (before) data.rules = data.rules.map(function (x) { return x.id === rule.id ? rule : x; });
        else if (data.rules.length >= 100) { CF.toast('알람은 100개까지 만들 수 있어요'); return; }
        else data.rules.push(rule);
        webRebase(rule.id);
        var goList = !!draft.back;
        store(); draft = null;
        if (goList) openList(); else CF.closeSheet();
        CF.toast(edited ? '저장했어요' : '알람을 켰어요');
    };
    if (draft.orig) {
        var del = el('button', 'reset down', '이 알람 삭제'), armed = false;
        del.onclick = function () {
            if (!armed) { armed = true; del.textContent = '한 번 더 누르면 삭제'; return; }
            var id = draft.orig.id; readStore(); data.rules = data.rules.filter(function (x) { return x.id !== id; });
            store(); draft = null; openList(); CF.toast('알람을 삭제했어요');
        };
        rows.push(del);
    }
    CF.openSheet(kindName(r.kind) + ' 알람', rows, foot, draft.back);
}

// ---- lines drawn on the chart --------------------------------------------------------------------------------------------
function lineOf(d) {
    var a = d.a, b = d.b || d.a;
    var horiz = d.type === 'hline' || d.type === 'hray';
    var span = lineSpan(d);
    return { t1: horiz ? 0 : Math.round(a.time * 1000), p1: a.price, t2: horiz ? 0 : Math.round(b.time * 1000), p2: horiz ? a.price : b.price,
        log: !horiz && !!(CF.S && CF.S('chart') && CF.S('chart').scale === 'log'), from: span.from, to: span.to,
        label: horiz ? (d.type === 'hray' ? '수평 레이' : '수평선') : (d.type === 'ray' ? '연장선' : '추세선') };
}
CF.onDrawingAlert(function (d) {
    readStore();
    var existing = data.rules.filter(function (r) { return r.symbol === CF.symbol() && r.drawing === String(d.id); })[0];
    if (existing) { openForm(existing); return; }
    openForm(null, Object.assign({ kind: 'line', once: true, drawing: String(d.id) }, lineOf(d)));
});
// moving a line moves its alert; deleting it deletes the alert
CF.onDrawingsSaved(function (sym, list) {
    if (!data.rules.some(function (r) { return r.symbol === sym && r.drawing; })) return;
    readStore();
    var changed = false;
    data.rules = data.rules.filter(function (r) {
        if (r.symbol !== sym || !r.drawing) return true;
        var d = list.filter(function (x) { return String(x.id) === r.drawing; })[0];
        if (!d) { changed = true; return false; }
        var l = lineOf(d);
        if (lineMove(r, l)) {
            if (!hasBridge && r.kind === 'line') data.fired = webUnfire(data.fired, r.id);      // the moved line rings again
            if (!r.label || /^(수평선|수평 레이|추세선|연장선)( |$)/.test(r.label)) r.label = l.label;
            changed = true;
        }
        return true;
    });
    if (changed) store();
});

// ---- top news-briefing style alert & Do-Not-Trade ticker bar --------------------------------------------------------------
var tickerSlots = { alert: null, guard: null }, tickerDismissed = {}, tickerCur = null, tickerExpire = 0;
function renderTicker() {
    var box = document.getElementById('alert_ticker'), body = document.getElementById('at_body'), close = document.getElementById('at_close');
    if (!box || !body) return;
    var pick = null;
    if (tickerSlots.alert && !tickerDismissed[tickerSlots.alert.id]) pick = tickerSlots.alert;
    else if (tickerSlots.guard && !tickerDismissed[tickerSlots.guard.id]) pick = tickerSlots.guard;
    tickerCur = pick;
    if (!pick) { box.className = ''; return; }
    box.className = 'show ' + (pick.tone || 'info');
    body.innerHTML = '<span class="at-tag">' + esc(pick.tag || '알람') + '</span><span class="at-msg">' + esc(pick.text || '') + '</span>' +
        (pick.cta ? '<span class="at-cta">' + esc(pick.cta) + '</span>' : '');
    body.onclick = function () { if (tickerCur && tickerCur.onClick) tickerCur.onClick(); };
    if (close) close.onclick = function (e) {
        e.stopPropagation();
        if (!tickerCur) return;
        tickerDismissed[tickerCur.id] = 1;
        if (tickerSlots.alert && tickerSlots.alert.id === tickerCur.id) tickerSlots.alert = null;
        renderTicker();
    };
}
CF.showTicker = function (item, slot) {
    if (!item || !item.id || tickerDismissed[item.id]) return;
    var s = slot === 'guard' ? 'guard' : 'alert';
    var same = s === 'alert' && tickerSlots.alert && tickerSlots.alert.id === item.id;
    tickerSlots[s] = item;
    // the same alert shown again (the app's recent check runs every minute) keeps its first 2 minutes, not 2 more
    if (s === 'alert' && !same) {
        clearTimeout(tickerExpire);
        // expired counts as closed: the recent check (it looks back 3 minutes) would show it again with 2 fresh minutes
        tickerExpire = setTimeout(function () {
            if (tickerSlots.alert && tickerSlots.alert.id === item.id) { tickerDismissed[item.id] = 1; tickerSlots.alert = null; renderTicker(); }
        }, 120000);
    }
    renderTicker();
};
CF.clearTicker = function (slot) {
    if (slot === 'guard') tickerSlots.guard = null;
    else if (slot === 'alert') tickerSlots.alert = null;
    else { tickerSlots.alert = null; tickerSlots.guard = null; }
    renderTicker();
};
function showEventTicker(e) {
    if (!e) return;
    var tone = e.dir > 0 ? 'up' : e.dir < 0 ? 'dn' : 'info';
    CF.showTicker({
        id: 'ev-' + e.ruleId + '-' + e.t,
        tone: tone,
        tag: '알람',
        text: eventTitle(e),
        cta: '보기 ›',
        onClick: function () { showEvent(e); }
    }, 'alert');
}

// ---- website background alert watcher + desktop notifications (active while browser tab stays open) ----------------------
var IV_MS = { '1m': 60000, '3m': 180000, '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000, '2h': 7200000, '4h': 14400000, '6h': 21600000, '8h': 28800000, '12h': 43200000, '1d': 86400000, '1w': 604800000 };
var MON_MS = 4 * 86400000;
// Binance's weekly candles open on Mondays, Hyperliquid's on Thursdays (weeks counted from 1970-01-01)
function webCurOpen(iv, now, sym) {
    var len = IV_MS[iv] || 60000;
    return iv === '1w' && !/^HL-/.test(sym || '') ? Math.floor((now - MON_MS) / len) * len + MON_MS : Math.floor(now / len) * len;
}
function webLastClosed(iv, now, sym) { return webCurOpen(iv, now, sym) - (IV_MS[iv] || 60000); }
function wSma(src, len) {
    var out = [], sum = 0, i;
    for (i = 0; i < src.length; i++) {
        sum += src[i];
        if (i >= len) sum -= src[i - len];
        out.push(i >= len - 1 ? sum / len : NaN);
    }
    return out;
}
function wEma(src, len) {
    var out = [], a = 2 / (len + 1), started = false, sum = 0, cnt = 0, i;
    for (i = 0; i < src.length; i++) {
        var v = src[i];
        if (isNaN(v)) { out.push(NaN); continue; }
        if (!started) {
            sum += v; cnt++;
            if (cnt === len) { out.push(sum / len); started = true; } else out.push(NaN);
        } else out.push(out[i - 1] + a * (v - out[i - 1]));
    }
    return out;
}
function wRsi(close, len) {
    var out = [NaN], g = 0, l = 0, i;
    for (i = 1; i < close.length; i++) {
        var ch = close[i] - close[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
        if (i <= len) { g += up; l += dn; if (i === len) { g /= len; l /= len; } }
        else { g = (g * (len - 1) + up) / len; l = (l * (len - 1) + dn) / len; }
        out.push(i >= len ? (l === 0 ? 100 : g === 0 ? 0 : 100 - 100 / (1 + g / l)) : NaN);
    }
    return out;
}
function wDeltaQ(bars, iv) {
    var win = iv === '1d' ? 150 : iv === '12h' ? 200 : 300;
    var end = bars.length - 1, start = Math.max(0, end - win), count = end - start;
    if (count < 30) return null;
    var arr = [], i;
    for (i = start; i < end; i++) arr.push(bars[i].v > 0 ? (2 * bars[i].tb - bars[i].v) / bars[i].v : 0);
    arr.sort(function (a, b) { return a - b; });
    var lo10 = arr[Math.floor((count - 1) * 0.10)], hi90 = arr[Math.floor((count - 1) * 0.90)];
    return hi90 > lo10 + 1e-6 ? [lo10, hi90] : null;
}
function wCrossUp(a0, a1, b0, b1) { return !isNaN(a0) && !isNaN(a1) && !isNaN(b0) && !isNaN(b1) && a0 <= b0 && a1 > b1; }
function wCrossDn(a0, a1, b0, b1) { return !isNaN(a0) && !isNaN(a1) && !isNaN(b0) && !isNaN(b1) && a0 >= b0 && a1 < b1; }
function wMacd(close) {
    var f = wEma(close, 12), s = wEma(close, 26), line = [], i;
    for (i = 0; i < close.length; i++) line.push(isNaN(f[i]) || isNaN(s[i]) ? NaN : f[i] - s[i]);
    return [line, wEma(line, 9)];
}
// AlertEngine.isPivot: any NaN in the window (indicator warm-up) means no pivot, not one judged from fewer bars
function wIsPivot(src, p, left, right, high) {
    if (p - left < 0 || p + right >= src.length) return false;
    var v = src[p], i;
    for (i = p - left; i <= p + right; i++) if (isNaN(src[i])) return false;
    for (i = p - left; i <= p + right; i++) {
        if (i === p) continue;
        if (high) { if (i < p ? src[i] > v : src[i] >= v) return false; }
        else { if (i < p ? src[i] < v : src[i] <= v) return false; }
    }
    return true;
}
// AlertEngine.fmtP: not CF.fmtPrice, whose decimals belong to the coin on the chart (an alert can be about another one)
function wFmtP(v) {
    var a = Math.abs(v), p = v.toFixed(a >= 1000 ? 1 : a >= 1 ? 3 : a >= 0.01 ? 5 : 8).replace(/0+$/, '').replace(/\.$/, '').split('.');
    return p[0].replace(/\B(?=(\d{3})+$)/g, ',') + (p[1] ? '.' + p[1] : '');
}
// A drawn line's name in its alert title, as AlertEngine.lineName: the automatic label of a horizontal line used to carry
// its price ("수평선 60,600"), which the text already shows, so that price is dropped; a name the user gave is kept whole.
// Unnamed: "가격" or "추세선".
function lineName(label, flat) {
    var l = flat ? String(label || '').replace(/^(수평선|수평 레이) [\d.,]+$/, '$1') : String(label || '');
    return l || (flat ? '가격' : '추세선');
}
// The same conditions, titles and one-line texts as the app's AlertEngine.kt; tools/jstest/alertparity.test.js and
// AlertParityTest.kt hold both to one expected list.
function webEvalRule(r, bars) {
    var n = bars.length; if (n < 2) return null;
    var last = bars[n - 1], prev = bars[n - 2], i, sum, hi, lo, avg, ratio, closes, trend, r14, dp, dq;
    if (r.kind === 'vol') {
        var vl = r.vlen || 20; if (n < vl + 1) return null;
        for (sum = 0, i = n - 1 - vl; i < n - 1; i++) sum += bars[i].v;
        avg = sum / vl; if (!(avg > 0) || last.v < r.mult * avg) return null;
        var gr = last.c >= last.o; if ((gr && !r.up) || (!gr && !r.down)) return null;
        var body = last.o > 0 ? Math.abs(last.c - last.o) / last.o * 100 : 0;
        if (r.minBody > 0 && body < r.minBody) return null;
        ratio = last.v / avg;
        return { t: last.t, key: 'vol-' + last.t, title: '거래량 ' + ratio.toFixed(1) + '배',
            brief: (gr ? '+' : '-') + body.toFixed(2) + '% · ' + wFmtP(last.c), dir: gr ? 1 : -1 };
    }
    if (r.kind === 'move') {
        if (!(r.minBody > 0) || !(last.o > 0)) return null;
        var mg = last.c >= last.o; if ((mg && !r.up) || (!mg && !r.down)) return null;
        var mv = Math.abs(last.c - last.o) / last.o * 100; if (mv < r.minBody) return null;
        return { t: last.t, key: 'move-' + last.t, title: mv.toFixed(2) + '% ' + (mg ? '상승' : '하락'),
            brief: wFmtP(last.o) + ' → ' + wFmtP(last.c), dir: mg ? 1 : -1 };
    }
    if (r.kind === 'sc') {
        var sl = r.vlen || 20; if (n < Math.max(sl + 1, 31)) return null;
        dq = wDeltaQ(bars, r.interval); if (!dq) return null;
        for (sum = 0, hi = -Infinity, lo = Infinity, i = n - 1 - sl; i < n - 1; i++) { sum += bars[i].v; if (bars[i].h > hi) hi = bars[i].h; if (bars[i].l < lo) lo = bars[i].l; }
        avg = sum / sl; if (!(avg > 0) || last.v < r.mult * avg) return null;
        dp = last.v > 0 ? (2 * last.tb - last.v) / last.v : 0;
        ratio = last.v / avg;
        closes = bars.map(function (b) { return b.c; });
        r14 = r.rsiFilter ? wRsi(closes, 14)[n - 1] : NaN;
        if (r.emaFilter) {
            if (n < 200) return null;
            trend = wEma(closes, 200)[n - 1];
            if (isNaN(trend) || last.c <= trend) return null;
        }
        if (r.up && last.h > hi && dp > 0 && dp >= dq[1]) {
            if (r.rsiFilter && (isNaN(r14) || r14 <= 70)) return null;
            return { t: last.t, key: 'sc-buy-' + last.t, title: '매수 폭발',
                brief: '신고가 ' + wFmtP(last.h) + ' · 거래량 ' + ratio.toFixed(1) + '배', dir: 1 };
        }
        if (r.down && last.l < lo && dp < 0 && dp <= dq[0]) {
            if (r.rsiFilter && (isNaN(r14) || r14 >= 30)) return null;
            return { t: last.t, key: 'sc-sell-' + last.t, title: '투매',
                brief: '신저가 ' + wFmtP(last.l) + ' · 거래량 ' + ratio.toFixed(1) + '배', dir: 1 };
        }
        return null;
    }
    if (r.kind === 'exh') {
        var elen = r.vlen || 20; if (n < elen + 1) return null;
        for (sum = 0, hi = -Infinity, lo = Infinity, i = n - 1 - elen; i < n - 1; i++) { sum += bars[i].v; if (bars[i].h > hi) hi = bars[i].h; if (bars[i].l < lo) lo = bars[i].l; }
        avg = sum / elen; var rng = last.h - last.l;
        if (!(avg > 0) || !(rng > 0) || last.v < r.mult * avg || !(last.o > 0) || rng / last.o * 100 < (r.range || 0.4)) return null;
        closes = r.rsiFilter ? bars.map(function (b) { return b.c; }) : null;
        r14 = closes ? wRsi(closes, 14)[n - 1] : NaN;
        ratio = last.v / avg;
        var back = r.down ? (last.c - last.l) / rng : 0;
        // with both sides on, a low that fails the RSI check still leaves the high side to look at
        if (r.down && last.l < lo && back >= (r.wick || 0.4) && (!r.rsiFilter || (!isNaN(r14) && r14 < 35))) {
            return { t: last.t, key: 'exh-low-' + last.t, title: '저점 소진',
                brief: wFmtP(last.l) + ' 찍고 ' + Math.round(back * 100) + '% 반등', dir: 1 };
        }
        var dn = r.up ? (last.h - last.c) / rng : 0;
        if (r.up && last.h > hi && dn >= (r.wick || 0.4)) {
            if (r.rsiFilter && (isNaN(r14) || r14 <= 65)) return null;
            return { t: last.t, key: 'exh-high-' + last.t, title: '고점 소진',
                brief: wFmtP(last.h) + ' 찍고 ' + Math.round(dn * 100) + '% 반락', dir: -1 };
        }
        return null;
    }
    if (r.kind === 'brk') {
        var bl = r.len || 20; if (n < bl + 2) return null;
        for (hi = -Infinity, lo = Infinity, i = n - 1 - bl; i < n - 1; i++) { if (bars[i].h > hi) hi = bars[i].h; if (bars[i].l < lo) lo = bars[i].l; }
        if (r.volMult > 0) {
            var vbl = Math.min(20, n - 1);
            for (sum = 0, i = n - 1 - vbl; i < n - 1; i++) sum += bars[i].v;
            avg = sum / vbl;
            if (!(avg > 0) || last.v < r.volMult * avg) return null;
        }
        trend = NaN;
        if (r.emaFilter) {
            if (n < 200) return null;
            trend = wEma(bars.map(function (b) { return b.c; }), 200)[n - 1];
            if (isNaN(trend)) return null;
        }
        dq = r.deltaFilter ? wDeltaQ(bars, r.interval) : null;
        if (r.deltaFilter && !dq) return null;
        dp = last.v > 0 ? (2 * last.tb - last.v) / last.v : 0;
        var hiP = -Infinity, loP = Infinity;
        for (i = Math.max(0, n - 2 - bl); i < n - 2; i++) { if (bars[i].h > hiP) hiP = bars[i].h; if (bars[i].l < loP) loP = bars[i].l; }
        if (r.up && last.c > hi && prev.c <= hiP && (isNaN(trend) || last.c > trend)) {
            if (dq && !(dp > 0 && dp >= dq[1])) return null;
            return { t: last.t, key: 'brk-up-' + last.t, title: bl + '봉 최고가 돌파',
                brief: wFmtP(hi) + ' 위에서 마감', dir: 1 };
        }
        if (r.down && last.c < lo && prev.c >= loP && (isNaN(trend) || last.c < trend)) {
            if (dq && !(dp < 0 && dp <= dq[0])) return null;
            return { t: last.t, key: 'brk-dn-' + last.t, title: bl + '봉 최저가 이탈',
                brief: wFmtP(lo) + ' 아래에서 마감', dir: -1 };
        }
        return null;
    }
    if (r.kind === 'line' && r.p1 > 0) {
        if (r.from > 0 && prev.t < r.from) return null;           // only the part that is drawn: both candles inside
        if (r.to > 0 && last.t > r.to) return null;
        var p2 = r.p2 > 0 ? r.p2 : r.p1;
        var lineAt = function (t) {
            if (r.t1 === r.t2 || r.p1 === p2) return r.p1;
            if (r.log && r.p1 > 0 && p2 > 0) return r.p1 * Math.pow(p2 / r.p1, (t - r.t1) / (r.t2 - r.t1));
            return r.p1 + (p2 - r.p1) * (t - r.t1) / (r.t2 - r.t1);
        };
        var lNow = lineAt(last.t), lPrev = lineAt(prev.t);
        if (!isFinite(lNow) || !isFinite(lPrev)) return null;
        trend = NaN;
        if (r.emaFilter && r.t1 !== r.t2 && r.p1 !== p2) {
            if (n < 200) return null;
            trend = wEma(bars.map(function (b) { return b.c; }), 200)[n - 1];
            if (isNaN(trend)) return null;
        }
        var nm = lineName(r.label, r.p1 === p2);
        if (r.up && prev.c <= lPrev && last.c > lNow && (isNaN(trend) || last.c > trend)) {
            return { t: last.t, key: 'line-up-' + last.t, title: nm + ' 돌파', brief: wFmtP(lNow) + ' 위에서 마감', dir: 1 };
        }
        if (r.down && prev.c >= lPrev && last.c < lNow && (isNaN(trend) || last.c < trend)) {
            return { t: last.t, key: 'line-dn-' + last.t, title: nm + ' 이탈', brief: wFmtP(lNow) + ' 아래에서 마감', dir: -1 };
        }
        return null;
    }
    if (r.kind === 'ind') {
        closes = bars.map(function (b) { return b.c; });
        var a = n - 2, z = n - 1, useEma = r.ma !== 'sma', maN = useEma ? 'EMA' : 'SMA';
        if (r.cond === 'rsi') {
            var rv = wRsi(closes, r.len || 14);
            if (r.up && wCrossUp(rv[a], rv[z], r.lvl, r.lvl)) return { t: last.t, key: 'rsi-up-' + last.t, title: 'RSI ' + wFmtP(r.lvl) + ' 돌파', brief: rv[a].toFixed(1) + ' → ' + rv[z].toFixed(1), dir: 1 };
            if (r.down && wCrossDn(rv[a], rv[z], r.lvl, r.lvl)) return { t: last.t, key: 'rsi-dn-' + last.t, title: 'RSI ' + wFmtP(r.lvl) + ' 이탈', brief: rv[a].toFixed(1) + ' → ' + rv[z].toFixed(1), dir: -1 };
        } else if (r.cond === 'pma') {
            var mv = useEma ? wEma(closes, r.len || 200) : wSma(closes, r.len || 200);
            if (r.up && wCrossUp(closes[a], closes[z], mv[a], mv[z])) return { t: last.t, key: 'pma-up-' + last.t, title: maN + r.len + ' 돌파', brief: wFmtP(mv[z]) + ' 위에서 마감', dir: 1 };
            if (r.down && wCrossDn(closes[a], closes[z], mv[a], mv[z])) return { t: last.t, key: 'pma-dn-' + last.t, title: maN + r.len + ' 이탈', brief: wFmtP(mv[z]) + ' 아래에서 마감', dir: -1 };
        } else if (r.cond === 'mama') {
            var fa = useEma ? wEma(closes, r.len || 50) : wSma(closes, r.len || 50), sa = useEma ? wEma(closes, r.len2 || 200) : wSma(closes, r.len2 || 200);
            if (r.up && wCrossUp(fa[a], fa[z], sa[a], sa[z])) return { t: last.t, key: 'mama-up-' + last.t, title: '골든 크로스', brief: maN + r.len + ' · ' + maN + r.len2 + ' · ' + wFmtP(fa[z]), dir: 1 };
            if (r.down && wCrossDn(fa[a], fa[z], sa[a], sa[z])) return { t: last.t, key: 'mama-dn-' + last.t, title: '데드 크로스', brief: maN + r.len + ' · ' + maN + r.len2 + ' · ' + wFmtP(fa[z]), dir: -1 };
        } else if (r.cond === 'bb' || r.cond === 'bbsq') {
            // the deviation only where it is read: a and z, and for bbsq the 100 widths up to a (same sums, same order)
            var bLen = r.len || 20, bM = r.bbm || 2, mid = wSma(closes, bLen), upB = [], loB = [], j;
            if (r.cond === 'bbsq' && (n < Math.max(bLen, 100) + 2 || isNaN(mid[a]) || !(mid[a] > 0))) return null;
            for (i = r.cond === 'bbsq' ? Math.max(0, a - 99) : a; i < n; i++) {
                if (isNaN(mid[i])) { upB[i] = NaN; loB[i] = NaN; continue; }
                var sq = 0; for (j = i - bLen + 1; j <= i; j++) { var df = closes[j] - mid[i]; sq += df * df; }
                var sd = Math.sqrt(sq / bLen); upB[i] = mid[i] + bM * sd; loB[i] = mid[i] - bM * sd;
            }
            if (r.cond === 'bbsq') {
                var cw = (upB[a] - loB[a]) / mid[a], bel = 0, val = 0;
                for (i = Math.max(0, a - 99); i <= a; i++) if (!isNaN(mid[i]) && mid[i] > 0 && !isNaN(upB[i])) { val++; if ((upB[i] - loB[i]) / mid[i] <= cw) bel++; }
                if (val < 50 || bel / val > 0.25) return null;
                for (sum = 0, i = Math.max(0, z - 20); i < z; i++) sum += bars[i].v;
                if (!(sum > 0) || last.v < 1.5 * (sum / Math.min(20, z))) return null;
            }
            var lbl = r.cond === 'bbsq' ? '볼린저 스퀴즈' : '볼린저 밴드';
            if (r.up && wCrossUp(closes[a], closes[z], upB[a], upB[z])) return { t: last.t, key: r.cond + '-up-' + last.t, title: lbl + ' 돌파', brief: '상단 ' + wFmtP(upB[z]) + ' 위에서 마감', dir: 1 };
            if (r.down && wCrossDn(closes[a], closes[z], loB[a], loB[z])) return { t: last.t, key: r.cond + '-dn-' + last.t, title: lbl + ' 이탈', brief: '하단 ' + wFmtP(loB[z]) + ' 아래에서 마감', dir: -1 };
        } else if (r.cond === 'macd' || r.cond === 'macd0') {
            var mc = wMacd(closes), ml = mc[0], ms = r.cond === 'macd' ? mc[1] : null;
            var rA = ms ? ms[a] : 0, rZ = ms ? ms[z] : 0, what = ms ? '시그널' : '0선';
            if (r.up && wCrossUp(ml[a], ml[z], rA, rZ)) return { t: last.t, key: r.cond + '-up-' + last.t, title: 'MACD ' + what + ' 돌파', brief: 'MACD ' + wFmtP(ml[z]), dir: 1 };
            if (r.down && wCrossDn(ml[a], ml[z], rA, rZ)) return { t: last.t, key: r.cond + '-dn-' + last.t, title: 'MACD ' + what + ' 이탈', brief: 'MACD ' + wFmtP(ml[z]), dir: -1 };
        }
    }
    if (r.kind === 'div') {
        var left = 5, right = r.right || 3, minGap = 5, maxGap = 60, p = n - 1 - right;
        if (p - left < 1) return null;
        closes = bars.map(function (b) { return b.c; });
        var lows = bars.map(function (b) { return b.l; }), highs = bars.map(function (b) { return b.h; });
        var osc;
        if (r.src === 'macd') osc = wMacd(closes)[0];
        else if (r.src === 'cvd') { var acc = 0; osc = bars.map(function (b) { acc += 2 * b.tb - b.v; return acc; }); }
        else if (r.src === 'vol') osc = bars.map(function (b) { return b.v; });
        else osc = wRsi(closes, 14);
        var nm = SRC_LABEL[r.src] || 'RSI', pLo = r.src === 'vol' ? lows : osc, pHi = r.src === 'vol' ? highs : osc, q;
        var findPrev = function (src, isHi) {
            for (var qi = p - minGap; qi >= Math.max(left, p - maxGap); qi--) if (wIsPivot(src, qi, left, right, isHi)) return qi;
            return -1;
        };
        if (r.up && wIsPivot(pLo, p, left, right, false)) {
            q = findPrev(pLo, false);
            if (q >= 0) {
                var pLL = lows[p] < lows[q], oHL = osc[p] > osc[q];
                var hitB = r.src === 'vol' ? (r.reg && pLL && osc[p] < osc[q] ? '일반' : null)
                    : (r.reg && pLL && oHL ? '일반' : r.hid && !pLL && lows[p] > lows[q] && osc[p] < osc[q] ? '히든' : null);
                if (hitB) return { t: last.t, key: 'div-bull-' + bars[q].t + '-' + bars[p].t, title: nm + (hitB === '히든' ? ' 히든' : '') + ' 상승 다이버전스',
                    brief: r.src === 'vol' ? '가격 저점 하락 · 거래량 감소' : '가격 저점 ' + (pLL ? '하락' : '상승') + ' · ' + nm + ' 저점 ' + (oHL ? '상승' : '하락'), dir: 1 };
            }
        }
        if (r.down && wIsPivot(pHi, p, left, right, true)) {
            q = findPrev(pHi, true);
            if (q >= 0) {
                var pHH = highs[p] > highs[q], oLH = osc[p] < osc[q];
                var hitS = r.src === 'vol' ? (r.reg && pHH && oLH ? '일반' : null)
                    : (r.reg && pHH && oLH ? '일반' : r.hid && !pHH && highs[p] < highs[q] && osc[p] > osc[q] ? '히든' : null);
                if (hitS) return { t: last.t, key: 'div-bear-' + bars[q].t + '-' + bars[p].t, title: nm + (hitS === '히든' ? ' 히든' : '') + ' 하락 다이버전스',
                    brief: r.src === 'vol' ? '가격 고점 상승 · 거래량 감소' : '가격 고점 ' + (pHH ? '상승' : '하락') + ' · ' + nm + ' 고점 ' + (oLH ? '하락' : '상승'), dir: -1 };
            }
        }
    }
    return null;
}
// whether a closed candle at t may follow the newest kept one (last): only the next candle, any later one for a weekly
// feed (Hyperliquid's weeks open on Thursdays), or the candle after a gap whose download succeeded (gapOk: the market
// was closed). After a failed download the candles are still old, and appending would leave a hole the check no longer sees.
function webFollows(last, t, ivMs, weekly, gapOk) {
    return last != null && t > last && (t - last === ivMs || weekly || t === gapOk);
}
// whether an edit makes a rule watch something else (a coin, an interval, a kind, or a line alert's line): the signals it
// sent no longer apply, or the first one for the new settings on the same candle was taken as already sent
function webRuleMoved(a, b) {
    if (!a || !b) return false;
    if (a.symbol !== b.symbol || a.interval !== b.interval || a.kind !== b.kind) return true;
    if (b.kind === 'line') return a.t1 !== b.t1 || a.p1 !== b.p1 || a.t2 !== b.t2 || a.p2 !== b.p2 || !!a.log !== !!b.log || (a.from || 0) !== (b.from || 0) || (a.to || 0) !== (b.to || 0);
    var keys = ({
        vol: ['mult', 'vlen', 'minBody', 'up', 'down'],
        move: ['minBody', 'up', 'down'],
        brk: ['len', 'volMult', 'emaFilter', 'deltaFilter', 'up', 'down'],
        ind: ['cond', 'len', 'len2', 'ma', 'lvl', 'bbm', 'up', 'down'],
        div: ['src', 'reg', 'hid', 'right', 'up', 'down'],
        exh: ['mult', 'range', 'wick', 'rsiFilter', 'up', 'down'],
        sc: ['mult', 'rsiFilter', 'up', 'down']
    })[b.kind];
    if (!keys) return false;
    for (var i = 0; i < keys.length; i++) if (a[keys[i]] !== b[keys[i]]) return true;
    return false;
}
// the part of a drawing a line alert watches, ms (0 = no end), as chart.js draws it (rayEnd): a ray starts at a and runs
// through b on to the edge, a horizontal ray runs right from its point. Lines and trend lines: no ends.
function lineSpan(d) {
    var ta = d.a ? Math.round(d.a.time * 1000) : 0, tb = d.b ? Math.round(d.b.time * 1000) : ta;
    if (d.type === 'hray') return { from: ta, to: 0 };
    if (d.type === 'ray' && tb > ta) return { from: ta, to: 0 };
    if (d.type === 'ray' && tb < ta) return { from: 0, to: ta };
    return { from: 0, to: 0 };
}
// a drawn line's alert follows the line (l: lineOf the drawing): its points, whether it was drawn on a log scale and the
// part that is drawn. Whether anything changed (the moved line then rings again).
function lineMove(r, l) {
    if (l.t1 === r.t1 && l.p1 === r.p1 && l.t2 === r.t2 && l.p2 === r.p2 && !!l.log === !!r.log &&
        (l.from || 0) === (r.from || 0) && (l.to || 0) === (r.to || 0)) return false;
    r.t1 = l.t1; r.p1 = l.p1; r.t2 = l.t2; r.p2 = l.p2; r.log = !!l.log; r.from = l.from || 0; r.to = l.to || 0;
    return true;
}
// the signals sent (id|key) without those of one rule
function webUnfire(fired, id) {
    return (fired || []).filter(function (k) { return k.indexOf(id + '|') !== 0; });
}
function webChime() {
    try {
        var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
        var ctx = new AC(), o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.setValueAtTime(880, ctx.currentTime); o.frequency.setValueAtTime(1174, ctx.currentTime + 0.08);
        g.gain.setValueAtTime(0.06, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
        o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.24);
        setTimeout(function () { try { ctx.close(); } catch (e) {} }, 350);
    } catch (e) { /* autoplay policy */ }
}
// Chrome on Android has Notification but its constructor throws (a service worker is needed there): remembered, and then
// treated like a browser without notifications. Kept outside the synced "cf." keys: it is about this browser only.
function webNotifyNo(set) { try { if (set) localStorage.setItem('webNotifyNo', '1'); return localStorage.getItem('webNotifyNo') === '1'; } catch (e) { return false; } }
function webNotifyPerm() { return typeof Notification !== 'undefined' && !webNotifyNo() ? Notification.permission : 'unsupported'; }
function webDesktopNotify(e) {
    if (webNotifyPerm() !== 'granted') return false;
    try {
        var n = new Notification(eventTitle(e), {
            body: eventText(e), icon: 'icon.svg', tag: e.ruleId + '-' + e.t
        });
        n.onclick = function () {
            try { window.focus(); } catch (err) {}
            showEvent(e);
            n.close();
        };
        return true;
    } catch (err) { if (err instanceof TypeError) webNotifyNo(true); return false; }
}
function webTestNotify() {
    var sym = CF.symbol() || 'BTCUSDT';
    // on the newest candle: "보기" on the ticker or the notification goes to a candle the chart has
    var cs = CF.candles(), lastT = cs.length ? cs[cs.length - 1].time * 1000 : Date.now();
    var iv0 = CF.interval(), sampleIv = IV_LABEL[iv0] ? iv0 : curIv();
    var sample = { ruleId: 'test', symbol: sym, interval: sampleIv, t: lastT, at: Date.now(),
        title: '테스트 알림', brief: '알림이 잘 작동하고 있어요', dir: 0, live: false };
    showEventTicker(sample);
    var ok = webDesktopNotify(sample);
    webChime();
    CF.toast(ok ? '테스트 알림을 보냈어요' : '이 브라우저는 알림을 지원하지 않아요');
    if (!ok) openSettings();
}
// A request that never answers (a network change, a laptop waking up) gives up after WEB_FETCH_MS: until it settled, the
// check stayed busy and no alert of the tab was checked again.
var WEB_FETCH_MS = 8000;
function webTimeout(p) {
    return new Promise(function (res) {
        var t = setTimeout(function () { res(null); }, WEB_FETCH_MS);
        p.then(function (v) { clearTimeout(t); res(v); }, function () { clearTimeout(t); res(null); });
    });
}
// A market the exchange refuses (delisted, a wrong name: HTTP 4xx but the rate limits 418 / 429) is not asked again for an hour
var webBad = {};
function webRefused(sym, iv, status) {
    if (status >= 400 && status < 500 && status !== 418 && status !== 429) webBad[sym + '|' + iv] = Date.now();
}
function webFetchBars(sym, iv, now) {
    if (/^HL-/.test(sym) && CF.hlCoin && CF.hlPost) {
        var span = (IV_MS[iv] || 60000) * 501;      // as the app (AlertService): 500 closed candles and the forming one
        return webTimeout(CF.hlCoin(sym).then(function (coin) {
            return CF.hlPost({ type: 'candleSnapshot', req: { coin: coin, interval: iv, startTime: now - span, endTime: now } });
        }).then(function (rows) {
            if (!Array.isArray(rows)) return null;
            var cur = webCurOpen(iv, now, sym);
            return rows.filter(function (k) { return +k.t < cur; }).map(function (k) {
                var v = +k.v || 0;
                return { t: +k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: v, tb: v / 2 };
            });
        }, function (err) { webRefused(sym, iv, err && err.status); return null; }));
    }
    if (!/USD[TC]$/.test(sym)) return Promise.resolve(null);
    var url = 'https://fapi.binance.com/fapi/v1/klines?symbol=' + sym + '&interval=' + iv + '&limit=501';
    var req = CF.json ? CF.json(url, null, WEB_FETCH_MS) : webTimeout(fetch(url)
        .then(function (r) { if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; throw e; } return r.json(); }));
    return req.then(function (rows) {
            if (!Array.isArray(rows)) return null;
            var cur = webCurOpen(iv, now, sym);
            // Binance's last row is the candle still forming by the exchange's clock: dropped, so a computer clock that
            // runs fast never has a candle checked (and marked seen) before it has closed
            return rows.slice(0, -1).filter(function (k) { return +k[0] < cur; }).map(function (k) {
                return { t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], tb: +k[9] };
            });
        }, function (err) { if (err && err.status) webRefused(sym, iv, err.status); return null; });
}
// The newest candle each rule has seen (data.seen) is kept: a rule that is new, edited or switched on again starts at the
// newest closed candle, a reopened tab goes on where it stopped.
function webRebase(id) { if (data.seen) delete data.seen[id]; }
function webSyncBaseline(now) {
    var next = {};
    data.rules.forEach(function (r) { if (r.on) next[r.id] = data.seen[r.id] || webLastClosed(r.interval, now, r.symbol); });
    data.seen = next;
}
// books a signal once (history, one-shot rules); null when this or another tab already did
function webFire(r, sig, live, at) {
    var fk = r.id + '|' + sig.key;
    if (data.fired.indexOf(fk) >= 0) return null;
    data.fired.push(fk);
    if (data.fired.length > 200) data.fired = data.fired.slice(-200);
    var ev = { ruleId: r.id, symbol: r.symbol, interval: r.interval, t: sig.t, at: at, title: sig.title,
        brief: live ? sig.brief.split('에서 마감').join('에서 거래 중') : sig.brief, dir: sig.dir, live: live };
    data.history.push(ev);
    data.history.sort(function (a, b) { return b.at - a.at; });
    if (data.history.length > 100) data.history.length = 100;
    if (r.once) r.on = false;
    return ev;
}
function webNotify(events) {
    if (!events.length) return;
    showEventTicker(events[events.length - 1]);
    events.slice(-3).forEach(webDesktopNotify);
    webChime();
}
var webBusy = false, webMiss = {};
// With several tabs open only one watches (the holder of a Web Lock; the next tab takes over when it closes): each tab
// used to open its own sockets and check on its own, and the same signal reached two tabs within milliseconds, before
// either saw the other's booking, so it rang twice. Browsers without Web Locks keep every tab watching.
var webLeader = !(window.navigator && navigator.locks && navigator.locks.request);
var WEB_SETTLE = 2500, WEB_CATCHUP = 48;               // the exchange needs a moment after the close to serve the final candle
// A cursor from a clock that was ahead of reality would silence the rule until real time caught up (mirrors AlertCursor.seen).
function webSeen(s, iv, now, sym) { return s > webCurOpen(iv, now, sym) ? webLastClosed(iv, now, sym) : s; }
function webCheckAlerts() {
    if (hasBridge || !allOn() || !webLeader) return;
    webLiveWatch();                                     // revives silent sockets even while a download is still out
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (webBusy) return;
    var now = Date.now(), groups = {};
    data.rules.forEach(function (r) {
        var last = webLastClosed(r.interval, now - WEB_SETTLE, r.symbol), k = r.symbol + '|' + r.interval;
        var seen = data.seen[r.id] != null ? webSeen(data.seen[r.id], r.interval, now, r.symbol) : 0;
        if (!r.on || last <= seen) return;
        // a market without trades has no newer candle to give: ask three times per close, not every 20 seconds
        if (webMiss[k] && webMiss[k].t === last && webMiss[k].n >= 3) return;
        if (now - (webBad[k] || 0) < 3600000) return;
        groups[k] = last;
    });
    var keys = Object.keys(groups);
    if (!keys.length) return;
    webBusy = true;
    Promise.all(keys.map(function (k) {
        var p = k.split('|');
        return webFetchBars(p[0], p[1], now).then(function (bars) { return { k: k, bars: bars }; });
    })).then(function (res) {
        webBusy = false;
        readStore();                                   // rules may have changed while the candles were on their way
        if (!allOn()) return;
        var loud = [], any = false, saved = false;
        res.forEach(function (g) {
            var bars = g.bars, last = groups[g.k], none = !bars || !bars.length, newest = none ? 0 : bars[bars.length - 1].t;
            // (a failed request may be the connection: that one is tried for ten minutes)
            if (newest < last) webMiss[g.k] = { t: last, n: (webMiss[g.k] && webMiss[g.k].t === last ? webMiss[g.k].n : 0) + (none ? 0.1 : 1) };
            else delete webMiss[g.k];
            if (none) return;
            data.rules.forEach(function (r) {
                if (!r.on || r.symbol + '|' + r.interval !== g.k) return;
                var raw = data.seen[r.id];
                if (raw == null) { data.seen[r.id] = newest; saved = true; return; }
                var from = webSeen(raw, r.interval, now, r.symbol);
                if (newest <= from) { if (from !== raw) { data.seen[r.id] = from; saved = true; } return; }
                data.seen[r.id] = newest; saved = true;
                for (var i = Math.max(1, bars.length - WEB_CATCHUP); i < bars.length && r.on; i++) {
                    if (bars[i].t <= from) continue;
                    var sig = webEvalRule(r, i === bars.length - 1 ? bars : bars.slice(0, i + 1));
                    if (!sig) continue;
                    // only the candle that just closed makes a sound; what happened while the tab was closed goes to the list.
                    // The newest closed candle counts even when it is newer than `last` (a check in the first seconds after a
                    // close, inside WEB_SETTLE, already gets that candle from the exchange)
                    var fresh = i === bars.length - 1 && bars[i].t >= last, ev = webFire(r, sig, false, fresh ? now : bars[i].t + IV_MS[r.interval]);
                    if (ev) { any = true; if (fresh) loud.push(ev); }
                }
            });
        });
        if (saved) store();
        if (any) refreshMarkers();
        webNotify(loud);
    }, function () { webBusy = false; });
}

// ---- real-time rules in the browser: the forming candle over a socket, like the app's LiveAlertMonitor -------------------
// One Binance and one Hyperliquid socket for every (symbol, interval) a real-time rule uses; none without such a rule.
// Each exchange keeps its own socket, generation, timer and wait: one that cannot be reached is retried on its own and
// never tears down the other's socket (or its forming candles).
var wl = { key: '', feeds: {}, v: { bn: { gen: 0, sock: null, timer: 0, wait: 3000, ping: 0 }, hl: { gen: 0, sock: null, timer: 0, wait: 3000, ping: 0 } } };
function webVenue(sym) { return /^HL-/.test(sym) ? 'hl' : 'bn'; }
function webLiveClose(name) {
    var v = wl.v[name];
    v.gen++;
    clearTimeout(v.timer); clearInterval(v.ping);
    if (v.sock) { try { v.sock.close(); } catch (e) { /* closing */ } }
    v.sock = null;
}
function webLiveSync() {
    var want = {};
    if (allOn() && webLeader) data.rules.forEach(function (r) { if (r.on && isLive(r)) want[r.symbol + '|' + r.interval] = 1; });
    var keys = Object.keys(want).sort(), key = keys.join();
    if (key === wl.key) return;
    wl.key = key; wl.v.bn.wait = wl.v.hl.wait = 3000; wl.feeds = {};
    keys.forEach(function (k) { var p = k.split('|'); wl.feeds[k] = { sym: p[0], iv: p[1], bars: null, forming: null, evalAt: 0 }; });
    webLiveOpen('bn'); webLiveOpen('hl');
}
function webLiveOpen(name) {
    webLiveClose(name);
    var v = wl.v[name], gen = v.gen, all = Object.keys(wl.feeds).map(function (k) { return wl.feeds[k]; }).filter(function (f) { return webVenue(f.sym) === name; });
    // a reconnect keeps the candles it has; a gap since then is loaded once the next candle shows it (webLiveCandle)
    all.forEach(function (f) { f.forming = null; if (!f.bars) webLiveHistory(f); });
    if (!all.length) return;
    if (name === 'bn') webLiveSocket(name, gen, 'wss://fstream.binance.com/market/stream?streams=' + all.map(function (f) { return f.sym.toLowerCase() + '@kline_' + f.iv; }).join('/'), null, function (m) {
        var k = m && m.data && m.data.k, f = k && wl.feeds[m.data.s + '|' + k.i];
        if (f) webLiveCandle(f, { t: +k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, tb: +k.V }, !!k.x);
    });
    else Promise.all(all.map(function (f) { return CF.hlCoin(f.sym).then(function (c) { f.coin = c; }); })).then(function () {
        if (gen !== v.gen) return;
        webLiveSocket(name, gen, 'wss://api.hyperliquid.xyz/ws', function (ws) {
            all.forEach(function (f) { ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'candle', coin: f.coin, interval: f.iv } })); });
            v.ping = setInterval(function () { try { ws.send('{"method":"ping"}'); } catch (e) { /* closing */ } }, 30000);
        }, function (m) {
            var d = m && m.channel === 'candle' && m.data; if (!d) return;
            all.forEach(function (f) { if (f.coin === d.s && f.iv === d.i) webLiveCandle(f, { t: +d.t, o: +d.o, h: +d.h, l: +d.l, c: +d.c, v: +d.v || 0, tb: (+d.v || 0) / 2 }, false); });
        });
    }, function () { if (gen === v.gen) webLiveRetry(name); });
}
function webLiveSocket(name, gen, url, onOpen, onMsg) {
    var v = wl.v[name], ws; try { ws = new WebSocket(url); } catch (e) { webLiveRetry(name); return; }
    ws.cfAt = Date.now(); v.sock = ws;
    ws.onopen = function () { ws.cfOpen = Date.now(); if (gen === v.gen && onOpen) onOpen(ws); };
    ws.onmessage = function (e) {
        if (gen !== v.gen) return;
        ws.cfAt = Date.now();
        v.quiet = v.lastMsg ? ws.cfAt - v.lastMsg : 0;
        if (v.quiet > 10000) v.wokeAt = ws.cfAt;
        v.lastMsg = ws.cfAt;      // a long quiet: the computer slept
        var m; try { m = JSON.parse(e.data); } catch (err) { return; }
        onMsg(m);
    };
    // the wait between reconnects starts over only after a socket that lasted (a server that takes a frame and closes
    // the socket again used to be reconnected every 3 s, each time with a history download per coin)
    ws.onclose = function () {
        if (gen !== v.gen) return;
        clearInterval(v.ping); v.ping = 0;
        if (v.sock === ws) v.sock = null;
        if (ws.cfOpen && Date.now() - ws.cfOpen > 60000) v.wait = 3000;
        webLiveRetry(name);
    };
}
function webLiveRetry(name) {
    var v = wl.v[name];
    clearTimeout(v.timer);
    v.timer = setTimeout(function () { webLiveOpen(name); }, v.wait);
    v.wait = Math.min(v.wait * 2, 60000);
}
// a socket can stay open but silent after the computer slept
function webLiveWatch() {
    ['bn', 'hl'].forEach(function (name) { var s = wl.v[name].sock; if (s && Date.now() - s.cfAt > 120000) webLiveOpen(name); });
}
// gap: the forming candle after missing candles; it counts as handled (gapOk) only once candles arrive
function webLiveHistory(f, gap) {
    if (f.loading) return;
    f.loading = true; f.loadAt = Date.now();
    webFetchBars(f.sym, f.iv, Date.now()).then(function (bars) {
        f.loading = false;
        // nothing came: asked again 5 s later, then 10, 20 ... 5 min, so an exchange that is down is not asked every 5 s
        if (!bars || !bars.length) { f.loadWait = f.loadWait ? Math.min(f.loadWait * 2, 300000) : 5000; return; }
        f.loadWait = 5000;
        // candles that closed while the download was on its way stay (the download ends before them), without a hole
        var lt = bars[bars.length - 1].t;
        (f.bars || []).concat(f.pend || []).forEach(function (b) { if (webFollows(lt, b.t, IV_MS[f.iv], f.iv === '1w', gap)) { bars.push(b); lt = b.t; } });
        f.bars = bars.slice(-500); f.pend = null;
        if (gap !== undefined) f.gapOk = gap;
    });
}
function webLiveClosed(f, bar) {
    // kept until the first history arrives (it may fail for a long time): the last 500, like the history itself
    if (!f.bars) { (f.pend = f.pend || []).push(bar); if (f.pend.length > 500) f.pend.shift(); return; }
    var last = f.bars[f.bars.length - 1].t;
    if (bar.t <= last) return;
    // a hole (the download for the gap failed or is on its way): kept aside until the history comes, not appended
    if (!webFollows(last, bar.t, IV_MS[f.iv], f.iv === '1w', f.gapOk)) { f.pend = (f.pend || []).concat(bar).slice(-500); return; }
    f.bars.push(bar); if (f.bars.length > 500) f.bars.shift();
}
function webLiveCandle(f, bar, closed) {
    if (f.forming && bar.t > f.forming.t) {
        // after a sleep the last update of the old candle may be minutes before its close: not a closed candle to keep
        // (the close frame was missed). The history is asked for instead; until it comes, nothing is checked.
        var v = wl.v[webVenue(f.sym)];
        if (v.quiet > 10000 || (v.wokeAt && f.formingAt < v.wokeAt)) { f.forming = null; webLiveHistory(f); }
        else webLiveClosed(f, f.forming);
    }
    if (closed) { webLiveClosed(f, bar); f.forming = null; return; }      // the check at the close covers it
    f.forming = bar; f.formingAt = Date.now();
    var now = Date.now(), n = f.bars ? f.bars.length : 0;
    if (now - f.evalAt < 700) return;
    f.evalAt = now;
    if (!n) { if (now - f.loadAt > (f.loadWait || 5000)) webLiveHistory(f); return; }
    if (f.loading) return;                              // after sleep or a reconnect the old candles are no measure
    var last = f.bars[n - 1].t;
    if (last >= bar.t) return;
    // candles missing in between (or a market that was closed): ask for the history once per gap
    // (at once for a new gap; after a failed download the same gap again only after the backoff, nothing checked meanwhile)
    if (bar.t - last !== IV_MS[f.iv] && f.iv !== '1w' && f.gapOk !== bar.t) {
        if (f.gap !== bar.t) { f.gap = bar.t; webLiveHistory(f, bar.t); }
        else if (now - f.loadAt > (f.loadWait || 5000)) webLiveHistory(f, bar.t);
        return;
    }
    var bars = f.bars.concat(bar), hits = [];
    data.rules.forEach(function (r) {
        if (!r.on || !isLive(r) || r.symbol !== f.sym || r.interval !== f.iv) return;
        var sig = webEvalRule(r, bars);
        if (sig && data.fired.indexOf(r.id + '|' + sig.key) < 0) hits.push({ id: r.id, sig: sig });
    });
    if (!hits.length) return;
    readStore();
    var out = [];
    hits.forEach(function (h) { var r = ruleById(h.id), ev = r && r.on && allOn() ? webFire(r, h.sig, true, now) : null; if (ev) out.push(ev); });
    if (!out.length) return;
    store(); refreshMarkers(); webNotify(out);
}

var btn = document.getElementById('alert_btn');
// from elsewhere (a tap on the order book): an alert at a price
CF.alertAt = function (price) { openForm(null, { kind: 'line', once: true, p1: price, p2: price, t1: 0, t2: 0, label: '' }); };
if (btn) btn.onclick = openList;
// "새로 시작" (sync.js): the built-in alerts only, no saved profiles, no history. The all-alerts switch stays as it is.
CF.alertsStartOver = function () {
    readStore();
    ALERT_PROFILES = [];
    data.rules = []; data.history = []; data.seen = {}; data.fired = [];
    action('clear');
    applyAlertProfile(BUILTIN_ALERT_PROFILES[0], ['BTCUSDT'], true);
};
load();
if (!hasBridge) {
    store();
    var webLead = function () { if (webLeader) return; webLeader = true; webLiveSync(); webCheckAlerts(); };
    // a page the browser gives no lock to (file://, an opaque origin) watches on its own, like one without Web Locks
    if (!webLeader) {
        try {
            navigator.locks.request('cf-alert-watcher', function () {
                webLead();
                return new Promise(function () { /* held until the tab closes */ });
            }).then(null, webLead);
        } catch (e) { webLead(); }
    }
    webCheckAlerts();
    setInterval(webCheckAlerts, 20000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) webCheckAlerts(); });
    window.addEventListener('online', function () {
        webMiss = {};
        if (!allOn() || !webLeader) return;
        webCheckAlerts();
        ['bn', 'hl'].forEach(function (n) {
            var v = wl.v[n];
            if (!v.sock && v.timer) { clearTimeout(v.timer); v.timer = 0; v.wait = 3000; webLiveOpen(n); }
        });
    });
    // another tab changed the rules or fired one: a fresh alert shows in this tab's ticker too
    var tickedAt = Date.now();
    window.addEventListener('storage', function (e) {
        if (e.key !== 'cf.alertsDev') return;
        readStore(); webLiveSync(); refreshBadge(); refreshMarkers();
        var h = data.history && data.history[0];
        if (!webLeader && h && h.at > tickedAt && Date.now() - h.at < 180000) { tickedAt = h.at; showEventTicker(h); }
    });
} else {
    // in the Android app: surface a very recent (< 3 min) fired alert on the current symbol in the top ticker bar
    var checkAppRecent = function () {
        var sym = CF.symbol(), now = Date.now();
        var hit = (data.history || []).filter(function (e) { return e.symbol === sym && now - e.at < 180000; })[0];
        if (hit) showEventTicker(hit);
    };
    checkAppRecent();
    setInterval(function () { if (CF.active() && !document.hidden) { load(); checkAppRecent(); } }, 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { load(); checkAppRecent(); redrawAlertPage(); } });
}
window.__alerts = { data: function () { return data; }, openList: openList, openForm: openForm, load: load, webEvalRule: webEvalRule, check: webCheckAlerts, leader: function () { return webLeader; } };
})();
