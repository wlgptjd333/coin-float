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
        n: '기본 (BTC)',
        d: 'BTC 7개 · 5분 거래량(3배·0.4%) · 15분 저점 소진 · 4시간/일봉 스윙 5종 ',
        rules: [
            { interval: '5m', kind: 'vol', mult: 3, vlen: 20, minBody: 0.4, up: true, down: true },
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
function applyAlertProfile(prof, syms, silent) {
    if (prof.allCoins && Array.isArray(prof.rules)) {
        data.rules = prof.rules.map(function (r) { return Object.assign({}, JSON.parse(JSON.stringify(r)), { id: uid() }); });
    } else {
        var targets = Array.isArray(syms) && syms.length ? syms : [CF.symbol()];
        // Keep other coins' rules and any drawn-line rules on the target coin
        var kept = data.rules.filter(function (r) { return targets.indexOf(r.symbol) < 0 || !!r.drawing; });
        var added = [];
        targets.forEach(function (s) {
            (prof.rules || []).forEach(function (tpl) { added.push(makeRule(s, tpl)); });
        });
        data.rules = kept.concat(added).slice(0, 100);
    }
    curAlertProfile = prof.n; LS.set('curAlertProfile', curAlertProfile);
    store(); refreshMarkers();
    if (!silent) CF.toast('"' + prof.n + '" 알람 프로필을 적용했어요');
}
var VALID_KINDS = { vol: 1, sc: 1, exh: 1, div: 1, ind: 1, brk: 1, line: 1 };
function sanitizeRule(r) {
    if (!r || typeof r !== 'object' || !r.symbol || !VALID_KINDS[r.kind]) return null;
    if (IVS.indexOf(r.interval) < 0) r.interval = '15m';
    if (!r.id || typeof r.id !== 'string') r.id = uid();
    ['mult', 'vlen', 'minBody', 'len', 'right', 'volMult', 'range', 'wick', 'lvl', 'len2', 'bbm', 't1', 'p1', 't2', 'p2'].forEach(function (k) {
        if (r[k] != null && !isFinite(+r[k])) delete r[k];
    });
    return r;
}
// the stored rules and history as they are now: the app may have switched a one-shot alert off, or another browser tab
// changed something, since this page last looked. Read before every change, so that an old copy never overwrites it.
function readStore() {
    try { data = hasBridge ? JSON.parse(B.alertsGet('')) || data : Object.assign({ notif: true }, LS.get('alertsDev', null) || { rules: [], history: [] }); }
    catch (e) { /* keep what we had */ }
    data.rules = Array.isArray(data.rules) ? data.rules.map(sanitizeRule).filter(Boolean) : [];
    data.history = Array.isArray(data.history) ? data.history : [];
    if (!hasBridge) {
        if (!data.seen || typeof data.seen !== 'object') data.seen = {};
        if (!Array.isArray(data.fired)) data.fired = [];
    }
}
function ruleById(id) { return data.rules.filter(function (r) { return r.id === id; })[0]; }
function load() {
    readStore();
    if (!LS.get('alertProfileInitV129', false)) {
        LS.set('alertProfileInitV129', true);
        if (data.rules.length) {
            var isAlreadyDefault = data.rules.length > 0 && data.rules.every(function (r) { return String(r.id || '').indexOf('def-') === 0; });
            if (!isAlreadyDefault && !ALERT_PROFILES.some(function (p) { return p.n === '이전 내 알람 (백업)'; })) {
                ALERT_PROFILES.unshift({
                    n: '이전 내 알람 (백업)',
                    d: '업데이트 전 설정해 둔 알람 (' + data.rules.length + '개 · 전체 코인 복원)',
                    allCoins: true,
                    rules: JSON.parse(JSON.stringify(data.rules))
                });
                LS.set('alertProfiles', ALERT_PROFILES);
            }
            var syms = [];
            data.rules.forEach(function (r) { if (r.symbol && syms.indexOf(r.symbol) < 0 && syms.length < 3) syms.push(r.symbol); });
            if (!syms.length) syms = [CF.symbol() || 'BTCUSDT'];
            if (!isAlreadyDefault) applyAlertProfile(BUILTIN_ALERT_PROFILES[0], syms, true);
        } else {
            applyAlertProfile(BUILTIN_ALERT_PROFILES[0], ['BTCUSDT'], true);
            LS.set('alertDefaultsV165', true);
            LS.set('alertLeanV191', true);
            LS.set('alertMinimalV196', true);
        }
    }
    // 1.39.0 added a 3m exhaustion rule to old setups once; the 3m rule left the defaults in 1.91.0, so only the flag remains
    if (!LS.get('alertFast139', false)) LS.set('alertFast139', true);
    // 1.65.1: replace previous alert set with the unified defaults (preserving drawn lines + backup)
    if (!LS.get('alertDefaultsV165', false)) {
        LS.set('alertDefaultsV165', true);
        LS.set('alertMinimalV196', true);
        var hasMajorsV165 = data.rules.some(function (r) { return r.symbol === 'BTCUSDT' && r.kind === 'ind' && r.cond === 'bbsq'; }) &&
            data.rules.some(function (r) { return r.symbol === 'BTCUSDT' && r.interval === '1d' && r.kind === 'brk' && !!r.emaFilter; });
        if (!hasMajorsV165) {
            var pureDef = data.rules.length > 0 && data.rules.every(function (r) { return String(r.id || '').indexOf('def-') === 0; });
            if (data.rules.length && !pureDef && !ALERT_PROFILES.some(function (p) { return p.n === '이전 알람 (백업)'; })) {
                ALERT_PROFILES.unshift({
                    n: '이전 알람 (백업)',
                    d: '업데이트 전 알람 (' + data.rules.length + '개 · 전체 복원)',
                    allCoins: true,
                    rules: JSON.parse(JSON.stringify(data.rules))
                });
                LS.set('alertProfiles', ALERT_PROFILES);
            }
            var hadNonDef = data.rules.length > 0;
            data.rules = data.rules.filter(function (r) { return !!r.drawing; });
            applyAlertProfile(BUILTIN_ALERT_PROFILES[0], ['BTCUSDT'], true);
            if (CF.markSyncDirty) CF.markSyncDirty();
            if (hadNonDef) setTimeout(function () { CF.toast('BTC 기본 알람으로 정리했어요'); }, 2200);
        }
    }
    var wasV191 = LS.get('alertLeanV191', false);
    if (!wasV191) {
        LS.set('alertLeanV191', true);
        var changed = 0, maj = function (r) { return !r.drawing && (r.symbol === 'BTCUSDT' || r.symbol === 'ETHUSDT'); };
        data.rules.forEach(function (r) {
            if (!r.on || !maj(r)) return;
            if (r.kind === 'vol' && r.interval === '5m' && +r.mult === 4 && +r.minBody === 0.2 && !!r.live) {
                r.mult = 3; r.minBody = 0.4; r.live = false; changed++;
            } else if (r.kind === 'exh' && r.interval === '3m' && +r.mult === 2 && +r.range === 1.2) { r.on = false; changed++; }
        });
        if (changed) {
            store();
            if (CF.markSyncDirty) CF.markSyncDirty();
            setTimeout(function () { CF.toast('기본 알람을 정리했어요'); }, 2600);
        }
    }
    // 1.96.0: BTC-only minimalist alerts (62-75% overlap with ETH, ETH-alone rules were net negative in 183d test).
    // Only migrates existing upgraded devices (wasV191=true); keeps drawn-line alerts & backs up prior rules.
    if (!LS.get('alertMinimalV196', false)) {
        LS.set('alertMinimalV196', true);
        var hadEth = wasV191 && data.rules.some(function (r) { return !r.drawing && r.symbol === 'ETHUSDT'; });
        var hasBtc = wasV191 && data.rules.some(function (r) { return !r.drawing && r.symbol === 'BTCUSDT'; });
        // only the doubles go: an ETH rule whose twin watches BTC. ETH rules of one's own stay.
        var SAME = ['interval', 'kind', 'cond', 'src', 'mult', 'vlen', 'minBody', 'len', 'len2', 'ma', 'lvl', 'bbm', 'right', 'volMult', 'range', 'wick',
            'up', 'down', 'reg', 'hid', 'emaFilter', 'rsiFilter', 'deltaFilter'];
        var twins = data.rules.filter(function (r) { return !r.drawing && r.symbol === 'BTCUSDT'; });
        var left = !(hadEth && hasBtc) ? data.rules : data.rules.filter(function (r) {
            return !!r.drawing || r.symbol !== 'ETHUSDT' || !twins.some(function (b) { return SAME.every(function (k) { return (r[k] || 0) === (b[k] || 0); }); });
        });
        if (left.length < data.rules.length) {
            // its own name: a device that went through 1.65.1 already holds '이전 알람 (백업)', and reusing that name
            // skipped this backup, so the ETH rules were dropped with nothing to restore them from
            if (!ALERT_PROFILES.some(function (p) { return p.n === '이전 알람 (v1.96 백업)'; })) {
                ALERT_PROFILES.unshift({
                    n: '이전 알람 (v1.96 백업)',
                    d: '정리 전 알람 (' + data.rules.length + '개 · 전체 복원)',
                    allCoins: true,
                    rules: JSON.parse(JSON.stringify(data.rules))
                });
                LS.set('alertProfiles', ALERT_PROFILES);
            }
            data.rules = left;
            curAlertProfile = left.some(function (r) { return !r.drawing && r.symbol === 'ETHUSDT'; }) ? '내 알람' : BUILTIN_ALERT_PROFILES[0].n;
            LS.set('curAlertProfile', curAlertProfile);
            store();
            if (CF.markSyncDirty) CF.markSyncDirty();
            setTimeout(function () { CF.toast('BTC와 겹치는 ETH 알람을 정리했어요'); }, 2400);
        }
    }
    if (!BUILTIN_ALERT_PROFILES.concat(ALERT_PROFILES).some(function (p) { return p.n === curAlertProfile; }) && curAlertProfile !== '내 알람') {
        curAlertProfile = (curAlertProfile.indexOf('⚡ 기본') === 0 || curAlertProfile.indexOf('기본') === 0) ? BUILTIN_ALERT_PROFILES[0].n : '내 알람';
        LS.set('curAlertProfile', curAlertProfile);
    }
    refreshBadge(); refreshMarkers();
}
function store() {
    if (hasBridge) { try { B.alertsPut(JSON.stringify(data.rules)); } catch (e) { CF.toast('알람을 저장하지 못했어요'); } }
    else {
        webSyncBaseline(Date.now());
        // seen: the newest candle checked per rule; fired: signals already sent. Kept, so a reopened tab goes on from there
        LS.set('alertsDev', { rules: data.rules, history: data.history, enabled: data.enabled !== false, seen: data.seen, fired: data.fired });
        webLiveSync();
    }
    refreshBadge();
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
function base(sym) { return String(sym).replace(/USDT$/, '').replace(/^(HL|VAR)-(.*-)?/, ''); }
function curIv() { var i = CF.interval(); return IVS.indexOf(i) >= 0 ? i : '15m'; }

// ---- describing a rule ---------------------------------------------------------------------------------------------------
function dirText(r, a, b) { return r.up && r.down ? a + '·' + b : r.up ? a : b; }
// Variational publishes no candles, so nothing can be checked there
function noCandles(sym) { return /^VAR-/.test(sym || ''); }
// real-time: checked on the forming candle and notified the moment the condition is met (divergences wait for pivots)
function canLive(r) { return !noCandles(r.symbol) && r.kind !== 'div' && r.kind !== 'exh' && r.kind !== 'sc'; }
function isLive(r) { return !!r.live && canLive(r); }
function describe(r) { return (isLive(r) ? '[실시간] ' : '') + describeCond(r); }
function describeCond(r) {
    if (r.kind === 'vol') return '거래량 급증 · 직전 ' + (r.vlen || 20) + '봉 평균의 ' + r.mult + '배 이상' + (r.up && r.down ? '' : r.up ? ' · 양봉만' : ' · 음봉만') + (r.minBody > 0 ? ' · 몸통 ' + r.minBody + '%↑' : '');
    if (r.kind === 'div') return SRC_LABEL[r.src] + ' 다이버전스 · ' + [r.reg ? '일반' : '', r.hid ? '히든' : ''].filter(Boolean).join('·') + ' · ' + dirText(r, '상승', '하락');
    if (r.kind === 'brk') return r.len + '봉 ' + dirText(r, '고점 돌파', '저점 이탈') + (r.volMult ? ' · 거래량 ' + r.volMult + '배' : '') + (r.deltaFilter ? ' · 델타 극단' : '') + (r.emaFilter ? ' · EMA200' : '');
    if (r.kind === 'line') return (r.label || CF.fmtPrice(r.p1)) + ' ' + dirText(r, '상향 돌파', '하향 이탈') + (r.emaFilter ? ' · EMA200' : '');
    if (r.kind === 'exh') return dirText(r, '고점', '저점') + ' 소진 · 거래량 ' + r.mult + '배 · 캔들 ' + (r.range || 0.4) + '%↑ · 꼬리 ' + Math.round((r.wick || 0.4) * 100) + '% 회복' + (r.rsiFilter ? ' · RSI 극단' : '');
    if (r.kind === 'sc') return dirText(r, '매수 폭발', '투매') + ' · 델타 극단 · 거래량 ' + r.mult + '배' + (r.rsiFilter ? ' · RSI 극단' : '') + (r.emaFilter ? ' · EMA200' : '');
    if (r.kind === 'ind') {
        var ma = r.ma === 'sma' ? 'SMA' : 'EMA';
        if (r.cond === 'bbsq') return '볼린저 스퀴즈(' + r.len + ', ' + r.bbm + ') ' + dirText(r, '상단 돌파', '하단 이탈');
        if (r.cond === 'rsi') return 'RSI(' + r.len + ') ' + r.lvl + ' ' + dirText(r, '상향 돌파', '하향 이탈');
        if (r.cond === 'pma') return '가격 × ' + ma + r.len + ' ' + dirText(r, '돌파', '이탈');
        if (r.cond === 'mama') return ma + r.len + ' × ' + ma + r.len2 + ' ' + dirText(r, '골든', '데드') + ' 크로스';
        if (r.cond === 'macd') return 'MACD × 시그널 ' + dirText(r, '상향', '하향');
        if (r.cond === 'macd0') return 'MACD × 0선 ' + dirText(r, '상향', '하향');
        if (r.cond === 'bb') return '볼린저(' + r.len + ', ' + r.bbm + ') ' + dirText(r, '상단 돌파', '하단 이탈');
    }
    return r.kind;
}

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
CF.onData(function (kind) { if (kind === 'all') { refreshMarkers(); refreshBadge(); if (goEvent) setTimeout(jumpToEvent, 0); } });

// ---- the sheet --------------------------------------------------------------------------------------------------------------
function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function fmtTime(ms) {                                  // in the chart's time zone (phone or UTC), like the time axis
    var d = new Date(ms), utc = CF.S('chart').tz === 'utc';
    return (utc ? d.getUTCMonth() + 1 : d.getMonth() + 1) + '/' + (utc ? d.getUTCDate() : d.getDate()) + ' ' + CF.pad2(utc ? d.getUTCHours() : d.getHours()) + ':' + CF.pad2(utc ? d.getUTCMinutes() : d.getMinutes());
}
// from the history list: take the chart to the candle an alert fired on, so the bell and the notification can be compared
// (another coin or interval is loaded first; the jump follows once its candles are there)
var goEvent = null, goUntil = 0;
function jumpToEvent() {
    var e = goEvent;
    if (!e || Date.now() > goUntil) { goEvent = null; return; }
    if (e.symbol !== CF.symbol() || e.interval !== CF.interval() || !CF.candles().length) return;
    var i = CF.indexOfTime(Math.floor(e.t / 1000));
    goEvent = null;
    if (i < 0) { CF.toast('차트를 더 과거로 옮겨 주세요'); return; }
    try { CF.chart.timeScale().setVisibleLogicalRange({ from: i - 40, to: i + 12 }); } catch (err) { /* ignore */ }
}
function showEvent(e) {
    CF.closeSheet();
    goEvent = e; goUntil = Date.now() + 15000;
    if (e.symbol === CF.symbol() && e.interval === CF.interval()) { jumpToEvent(); return; }
    if (e.interval !== CF.interval()) CF.changeInterval(e.interval);
    if (e.symbol !== CF.symbol()) {
        // in the app the header above the chart has to follow, so the app does the switch
        if (B && typeof B.pickSymbol === 'function') B.pickSymbol(e.symbol);
        else window.loadSymbol(e.symbol);
    }
}
// the one line a notification shows; events from before 1.92.0 have only the long detail
function briefOf(e) {
    return e.brief || String(e.detail || '').split('\n')[0].replace(/\s*\([^()]*\)$/, '').split(' · ').slice(0, 2).join(' · ');
}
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
        r.querySelector('.ap').title = prof.d || '';
        r.querySelector('.ap').onclick = function () { alertProfOpen = false; applyAlertProfile(prof, [sym]); openSettings(); };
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
        var mine = data.rules.filter(function (r) { return r.symbol === sym && !r.drawing; });
        if (!mine.length) { CF.toast('저장할 알람 규칙이 없어요'); return; }
        var name = inp.value.trim() || ('내 알람 ' + (ALERT_PROFILES.length + 1));
        var cleanRules = mine.map(function (r) {
            var cp = JSON.parse(JSON.stringify(r));
            delete cp.id; delete cp.symbol;
            return cp;
        });
        var prof = { n: name, d: cleanRules.map(function (r) { return (IV_LABEL[r.interval] || r.interval) + ' ' + describe(r).split(' · ')[0]; }).join(' · '), rules: cleanRules }, at = -1;
        ALERT_PROFILES.forEach(function (x, j) { if (x.n === name) at = j; });
        if (at >= 0) ALERT_PROFILES[at] = prof; else ALERT_PROFILES.push(prof);
        if (ALERT_PROFILES.length > 20) ALERT_PROFILES.shift();
        curAlertProfile = name; LS.set('curAlertProfile', curAlertProfile);
        LS.set('alertProfiles', ALERT_PROFILES); CF.toast('"' + name + '" 알람 프로필 저장'); openSettings();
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
function ivName(r) { return IV_LABEL[r.interval] || r.interval; }
// a few words that tell the alerts apart in the list; the full condition shows when the row is opened
function shortName(r) {
    var n;
    if (r.kind === 'vol') n = '거래량 ' + r.mult + '배';
    else if (r.kind === 'exh') n = dirText(r, '고점', '저점') + ' 소진';
    else if (r.kind === 'sc') n = dirText(r, '매수 폭발', '투매');
    else if (r.kind === 'div') n = (SRC_LABEL[r.src] || '') + ' ' + (r.hid && !r.reg ? '히든 ' : '') + '다이버전스';
    else if (r.kind === 'brk') n = r.len + '봉 ' + dirText(r, '고점', '저점') + (r.up && r.down ? '' : r.up ? ' 돌파' : ' 이탈');
    else if (r.kind === 'line') n = r.label || CF.fmtPrice(r.p1);
    else if (r.kind === 'ind') {
        var ma = r.ma === 'sma' ? 'SMA' : 'EMA';
        n = ({ bbsq: '볼린저 스퀴즈', bb: '볼린저 밴드', rsi: 'RSI ' + r.lvl, pma: '가격 × ' + ma + r.len, mama: ma + r.len + ' × ' + ma + r.len2, macd: 'MACD 교차', macd0: 'MACD 0선' })[r.cond] || '지표';
    }
    else n = r.kind;
    return (isLive(r) ? '[실시간] ' : '') + ivName(r) + ' ' + n;
}
function ruleRow(r) {
    var row = el('div', 'row-opt');
    row.setAttribute('role', 'button');
    row.innerHTML = '<span style="flex:1;min-width:0">' + esc(shortName(r)) + '</span><span class="switch' + (r.on ? ' on' : '') + '"></span>';
    row.querySelector('.switch').onclick = function (e) {
        e.stopPropagation();
        var want = !r.on;
        readStore();
        var cur = ruleById(r.id);
        if (cur) { cur.on = want; if (want) webRebase(cur.id); store(); }
        openList();
    };
    row.onclick = function () { openForm(r); };
    return row;
}
// a row that folds a group open and shut
function foldRow(title, value, open, onClick) {
    var row = CF.navRow(title, value, onClick);
    row.querySelector('.chev').style.transform = open ? 'rotate(135deg)' : '';
    return row;
}
function openList() {
    var sb = document.getElementById('sheet_bg');
    if (!sb || !sb.classList.contains('show')) { alertProfOpen = false; openCoin = null; histAll = false; }
    load();
    var sym = CF.symbol(), rows = [], anyLive = data.rules.some(function (r) { return r.on && isLive(r); });
    // the one switch for every alert first; off, nothing else shows (like a phone's own notification settings)
    var master = el('div', 'row-opt', '<span style="flex:1;min-width:0">알람</span><span class="switch' + (allOn() ? ' on' : '') + '"></span>');
    master.setAttribute('role', 'button');
    master.onclick = function () { setAllOn(!allOn()); openList(); };
    rows.push(master);
    if (!allOn()) { rows.push(CF.noteRow('모든 알람이 꺼져 있어요')); CF.openSheet('알람', rows); return; }
    // only what is wrong shows above the list
    if (!data.notif) rows.push(warnRow('알림 꺼짐', '켜기', 'notif'));
    var nPerm = hasBridge ? 'app' : typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
    if (nPerm === 'default') {
        var wr = el('div', 'row-opt', '<span style="flex:1;min-width:0">브라우저 알림</span><button class="tag" style="color:var(--accent);white-space:nowrap">허용</button>');
        wr.querySelector('button').onclick = function () {
            try {
                Notification.requestPermission().then(function (p) {
                    CF.toast(p === 'granted' ? '브라우저 알림을 켰어요' : '브라우저 알림이 허용되지 않았어요');
                    openList();
                });
            } catch (e) { openList(); }
        };
        rows.push(wr);
    } else if (nPerm === 'denied') rows.push(CF.noteRow('브라우저 알림이 꺼져 있어요'));
    if (hasBridge && data.liveOk === false && anyLive)
        rows.push(CF.noteRow('시세창이 꺼져 있어 실시간 알람도 봉이 마감할 때 울려요'));

    rows.push(CF.sectionTitle(base(sym) + ' 알람'));
    var mine = data.rules.filter(function (r) { return r.symbol === sym; });
    mine.forEach(function (r) { rows.push(ruleRow(r)); });
    if (noCandles(sym)) rows.push(CF.noteRow('이 종목은 알람을 쓸 수 없어요'));
    else {
        if (!mine.length) rows.push(CF.noteRow('알람이 없어요'));
        var add = el('button', 'reset', '＋ 알람 추가'); add.onclick = function () { openForm(null); }; rows.push(add);
    }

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
            var hr = el('div', 'row-opt', '<span style="flex:1;min-width:0">' + (e.live ? '<span style="color:' + gold() + '">[실시간] </span>' : '') + '<b>' + esc(base(e.symbol)) + '</b> ' + esc(IV_LABEL[e.interval] || e.interval) + ' · ' + esc(e.title) +
                '<small>' + fmtTime(e.t) + (e.live ? ' 봉 진행 중' : ' 봉 마감') + (briefOf(e) ? ' · ' + esc(briefOf(e)) : '') + '</small></span>');
            hr.onclick = function () { showEvent(e); };
            rows.push(hr);
        });
        if (!histAll && data.history.length > 3) {
            var more = el('button', 'reset', '더 보기 (' + Math.min(15, data.history.length) + ')'); more.onclick = function () { histAll = true; openList(); }; rows.push(more);
        } else {
            var clr = el('button', 'reset', '기록 지우기'); clr.onclick = function () { action('clear'); data.history = []; histAll = false; if (!hasBridge) store(); refreshMarkers(); openList(); };
            rows.push(clr);
        }
    }

    // settings: a page of their own (like a phone's settings), so a tap shows them at once with nothing to scroll
    rows.push(el('div', 'sec gap'));
    rows.push(CF.navRow('알람 설정', '', openSettings));
    CF.openSheet('알람', rows);
}
function openSettings() {
    load();
    var rows = [], so = data.liveScreenOff === true, anyLive = data.rules.some(function (r) { return r.on && isLive(r); });
    var nPerm = hasBridge ? 'app' : typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
    // without the battery exemption Android picks the moment of a check (minutes late) and Doze cuts the network
    if (hasBridge && data.battOk === false) {
        var br = el('div', 'row-opt', '<span style="flex:1;min-width:0">배터리 제한 풀기<small>폰을 가만히 두어도 바로 울려요</small></span><button class="tag" style="color:var(--accent);white-space:nowrap">설정 열기</button>');
        br.onclick = function () { action('battery'); };
        rows.push(br);
    }
    if (hasBridge && data.rules.some(function (r) { return r.on && ivMin(r.interval) < BATCH_MAX; })) rows.push(batchBox());
    if (hasBridge && anyLive) {
        var lr = el('div', 'row-opt', '<span style="flex:1;min-width:0">화면이 꺼져도 실시간으로 확인<small>끄면 봉이 마감할 때만 확인해요</small></span><span class="switch' + (so ? ' on' : '') + '"></span>');
        lr.onclick = function () { data.liveScreenOff = !so; action('liveScreenOff:' + (so ? '0' : '1')); openSettings(); };
        rows.push(lr);
    }
    if (nPerm === 'granted') {
        var gr = el('div', 'row-opt', '<span style="flex:1;min-width:0">웹 알람 테스트<small>탭을 닫으면 웹 알람도 멈춰요</small></span><button class="tag" style="color:var(--accent);white-space:nowrap">테스트</button>');
        gr.querySelector('button').onclick = function () { webTestNotify(); };
        rows.push(gr);
    }
    rows.push(alertProfilesBox());
    rows.push(CF.noteRow('투자 조언이 아니에요.'));
    CF.openSheet('알람 설정', rows);
    var h = document.querySelector('#sheet h3');
    if (h && !h.querySelector('.back')) {
        var bk = el('button', 'back', '‹'); bk.setAttribute('aria-label', '뒤로');
        bk.onclick = function () { openList(); };
        h.insertBefore(bk, h.firstChild);
    }
}
// Screen off: alerts on candles shorter than this many minutes are checked together once per period (0 = every close).
// The app keeps the value; the presets and the custom field match the floating window's refresh interval setting.
var BATCH_PRESETS = [10, 15, 30, 60], BATCH_MIN = 10, BATCH_MAX = 240, batchCustom = false;
function ivMin(iv) { var m = /^(\d+)([mhdw])$/.exec(iv || ''); return m ? +m[1] * ({ m: 1, h: 60, d: 1440, w: 10080 })[m[2]] : 0; }
function batchLabel(n) { return n >= 60 && n % 60 === 0 ? (n / 60) + '시간' : n + '분'; }
function batchNote(n) {
    return n ? batchLabel(n) + '마다 모아서 확인해요' : '봉이 마감될 때마다 확인해요';
}
function batchBox() {
    var cur = data.batchMin == null ? 15 : +data.batchMin;
    var custom = batchCustom || (cur > 0 && BATCH_PRESETS.indexOf(cur) < 0);
    var set = function (n) { data.batchMin = n; action('batch:' + n); };
    var opts = [[0, '봉마다']].concat(BATCH_PRESETS.map(function (n) { return [n, batchLabel(n)]; })).concat([['c', '직접']]);
    var box = el('div', '', '');
    box.appendChild(seg('화면 꺼졌을 때 알람 확인', opts, custom ? 'c' : cur, function (v) {
        if (v === 'c') { batchCustom = true; if (cur <= 0) set(20); openSettings(); return; }
        batchCustom = false; set(v); openSettings();
    }));
    if (custom) {
        var f = el('div', 'fld', '<div class="top"><span>분 (' + BATCH_MIN + ' ~ ' + BATCH_MAX + ')</span><input type="number" inputmode="numeric" step="1" min="' + BATCH_MIN + '" max="' + BATCH_MAX + '" value="' + (cur > 0 ? cur : 20) + '"></div>');
        var inp = f.querySelector('input');
        inp.onchange = function () {
            var n = Math.round(parseFloat(inp.value));
            if (!isFinite(n)) { inp.value = cur > 0 ? cur : 20; return; }
            n = Math.max(BATCH_MIN, Math.min(BATCH_MAX, n));
            inp.value = n; set(n); var nt = box.querySelector('.note'); if (nt) nt.textContent = batchNote(n);
        };
        box.appendChild(f);
    }
    box.appendChild(CF.noteRow(batchNote(cur)));
    return box;
}
// yellow text: the darker gold on light themes (plain #F0B90B is barely readable on white)
function gold() { return (CF.C && CF.C.goldInk) || '#F0B90B'; }
function warnRow(text, btn, act) {
    var r = el('div', 'row-opt', '<span style="flex:1;color:' + gold() + '">' + esc(text) + '</span><button class="tag" style="color:var(--accent)">' + esc(btn) + '</button>');
    r.querySelector('button').onclick = function () { action(act); };
    return r;
}

// ---- the add / edit form -------------------------------------------------------------------------------------------------
function seg(label, opts, cur, set) {
    var f = el('div', 'fld', '<div class="top"><span>' + esc(label) + '</span></div><div class="seg"></div>'), s = f.querySelector('.seg');
    opts.forEach(function (o) { var b = el('button', o[0] === cur ? 'on' : '', esc(o[1])); b.onclick = function () { set(o[0]); }; s.appendChild(b); });
    return f;
}
// the editor's explanations, folded behind one row so the form shows only its controls
function toggle(label, on, set, sub) {
    var f = el('div', 'fld', '<div class="top"><span>' + esc(label) + (sub ? '<small>' + esc(sub) + '</small>' : '') +
        '</span><span class="switch' + (on ? ' on' : '') + '"></span></div>');
    f.onclick = function () { set(!on); };
    return f;
}
function numField(label, v, set) {
    var sv = isFinite(+v) ? +v : '';
    var f = el('div', 'fld', '<div class="top"><span>' + esc(label) + '</span><input type="number" inputmode="decimal" step="any" value="' + sv + '"></div>');
    var inp = f.querySelector('input');
    var apply = function () { var n = parseFloat(inp.value); if (isFinite(n) && n > 0) set(n); };
    inp.oninput = apply;
    inp.onchange = apply;
    return f;
}
var draft = null;
// sensible starting values per condition
function indDefaults(r, c) {
    r.cond = c; r.up = true; r.down = true;
    if (c === 'rsi') { r.len = 14; r.lvl = 70; r.down = false; }
    if (c === 'pma') { r.len = 200; r.ma = 'ema'; }
    if (c === 'mama') { r.len = 50; r.len2 = 200; r.ma = 'ema'; }
    if (c === 'bb' || c === 'bbsq') { r.len = 20; r.bbm = 2; }
}
function lastClose() { var cs = CF.candles(); return cs.length ? cs[cs.length - 1].close : 0; }
function openForm(rule, preset) {
    if (!rule && noCandles(CF.symbol())) { CF.toast('이 종목은 알람을 쓸 수 없어요'); return; }
    if (rule) { draft = { orig: rule, r: JSON.parse(JSON.stringify(rule)) }; if (draft.r.vlen == null) draft.r.vlen = 20; if (draft.r.minBody == null) draft.r.minBody = 0; }
    else {
        var p = lastClose();
        draft = { orig: null, r: Object.assign({ id: uid(), symbol: CF.symbol(), interval: curIv(), kind: 'vol', on: true, once: false, live: true, mult: 4, vlen: 20, minBody: 0.2, src: 'rsi', reg: false, hid: true,
            up: true, down: true, len: 20, right: 3, volMult: 1.5, emaFilter: false, rsiFilter: false, deltaFilter: false, cond: 'bbsq', bbm: 2, t1: 0, p1: +CF.fmtPrice(p).replace(/,/g, '') || p, t2: 0, p2: 0, label: '', drawing: '' }, preset || {}) };
    }
    renderForm();
}
function renderForm() {
    var r = draft.r, rows = [], info = [], rr = function () { renderForm(); };
    var fromLine = !!r.drawing;
    var isHl = /^HL-/.test(r.symbol || '');                           // no buy / sell split there: delta conditions could never fire
    if (!fromLine) rows.push(seg('종류', [['vol', '거래량 급증'], ['sc', '매수 폭발·투매'], ['exh', '소진'], ['div', '다이버전스'], ['ind', '지표 조건'], ['brk', '고점·저점 돌파'], ['line', '가격 돌파']].filter(function (o) { return !isHl || o[0] !== 'sc' || r.kind === 'sc'; }), r.kind, function (k) {
        r.kind = k;
        r.emaFilter = false; r.rsiFilter = false; r.deltaFilter = false; r.once = false;
        if (k === 'vol') { r.up = true; r.down = true; }
        if (k === 'sc') { r.live = false; r.interval = '12h'; r.mult = 2; r.vlen = 20; r.up = true; r.down = false; r.rsiFilter = true; }
        if (k === 'exh') { r.live = false; r.interval = '12h'; r.mult = 3; r.range = 3; r.wick = 0.4; r.up = false; r.down = true; r.rsiFilter = true; }
        if (k === 'brk') { r.interval = '4h'; r.len = 50; r.volMult = 1.5; r.emaFilter = true; r.live = false; r.up = true; r.down = true; }
        if (k === 'div') { r.src = 'rsi'; r.reg = false; r.hid = true; r.interval = '1d'; r.up = true; r.down = true; }
        if (k === 'line') { r.once = true; if (!(r.p1 > 0)) r.p1 = lastClose(); r.p2 = r.p1; r.t1 = r.t2 = 0; }
        if (k === 'ind') { indDefaults(r, (r.cond && ['bbsq', 'bb', 'pma', 'mama'].indexOf(r.cond) >= 0) ? r.cond : 'bbsq'); if (r.cond === 'bbsq' || r.cond === 'bb') r.interval = '4h'; }
        rr();
    }));
    var ivList = isHl ? IVS.filter(function (i) { return i !== '6h' || i === r.interval; }) : IVS;
    rows.push(seg('확인할 봉', ivList.map(function (i) { return [i, IV_LABEL[i]]; }), r.interval, function (i) { r.interval = i; rr(); }));
    if (r.kind === 'vol') {
        var multOpts = [[2, '2배'], [3, '3배'], [4, '4배'], [5, '5배'], [10, '10배']];
        var multSeg = seg('평균의 몇 배 이상', multOpts, r.mult, function (m) { r.mult = m; rr(); });
        rows.push(multSeg);
        rows.push(numField('직접 입력', r.mult, function (n) {
            r.mult = Math.max(1.2, Math.min(50, n));
            var bs = multSeg.querySelectorAll('.seg button');
            for (var bi = 0; bi < bs.length; bi++) bs[bi].className = multOpts[bi][0] === r.mult ? 'on' : '';
        }));
        rows.push(seg('평균을 낼 직전 봉 수', [[10, '10'], [20, '20'], [50, '50'], [100, '100']], r.vlen, function (n) { r.vlen = n; rr(); }));
        rows.push(toggle('양봉일 때', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }, '오르는 쪽 거래량 폭발'));
        rows.push(toggle('음봉일 때', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }, '내리는 쪽 거래량 폭발'));
        rows.push(seg('캔들 몸통이 최소', [[0, '제한 없음'], [0.1, '0.1%'], [0.2, '0.2%'], [0.4, '0.4%'], [0.5, '0.5%']], r.minBody, function (v) { r.minBody = v; rr(); }));
    } else if (r.kind === 'sc') {
        var scPre = r.interval === '12h' && r.up && !r.down && !!r.rsiFilter ? '12h_buy'
            : r.interval === '4h' && r.up && !r.down && !r.rsiFilter ? '4h_buy'
            : r.interval === '12h' && !r.up && r.down && !!r.rsiFilter ? '12h_sell' : '';
        rows.push(seg('프리셋', [
            ['12h_buy', '12시간 매수 폭발'],
            ['4h_buy', '4시간 매수 폭발'],
            ['12h_sell', '12시간 투매']
        ], scPre, function (v) {
            r.mult = 2; r.vlen = 20; r.emaFilter = false;
            if (v === '12h_buy') { r.interval = '12h'; r.up = true; r.down = false; r.rsiFilter = true; }
            else if (v === '4h_buy') { r.interval = '4h'; r.up = true; r.down = false; r.rsiFilter = false; }
            else { r.interval = '12h'; r.up = false; r.down = true; r.rsiFilter = true; }
            rr();
        }));
        rows.push(seg('거래량이 평균의 몇 배 이상', [[1.5, '1.5배'], [2, '2배'], [2.5, '2.5배'], [3, '3배']], r.mult, function (m) { r.mult = m; rr(); }));
        rows.push(toggle('매수 폭발', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }, '20봉 신고가 · 델타 상위 10%'));
        rows.push(toggle('투매', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }, '20봉 신저가 · 델타 하위 10%'));
        rows.push(toggle('RSI 극단 필터', !!r.rsiFilter, function (v) { r.rsiFilter = v; rr(); }, '매수 폭발은 RSI 70 초과, 투매는 30 미만'));
        rows.push(toggle('EMA 200 위에서만', !!r.emaFilter, function (v) { r.emaFilter = v; rr(); }));
        info.push('새 고가나 저가를 거래량과 함께 만들면 울려요.');

    } else if (r.kind === 'exh') {
        var exhPre = r.interval === '3m' && r.range >= 1.2 ? '3m'
            : r.interval === '15m' && r.range === 0.8 && r.mult === 3 ? '15m'
            : r.interval === '12h' && r.range === 3 && !!r.rsiFilter ? '12h'
            : r.interval === '1d' && r.range === 4 && !!r.rsiFilter ? '1d' : '';
        rows.push(seg('프리셋', [
            ['3m', '3분봉 급소진'],
            ['15m', '15분봉'],
            ['12h', '12시간봉'],
            ['1d', '일봉']
        ], exhPre, function (v) {
            if (v === '3m') { r.interval = '3m'; r.mult = 2; r.range = 1.2; r.wick = 0.4; r.rsiFilter = false; }
            else if (v === '15m') { r.interval = '15m'; r.mult = 3; r.range = 0.8; r.wick = 0.4; r.rsiFilter = false; }
            else if (v === '12h') { r.interval = '12h'; r.mult = 3; r.range = 3; r.wick = 0.4; r.rsiFilter = true; }
            else { r.interval = '1d'; r.mult = 3; r.range = 4; r.wick = 0.4; r.rsiFilter = true; }
            rr();
        }));
        rows.push(seg('거래량이 평균의 몇 배 이상', [[2, '2배'], [2.5, '2.5배'], [3, '3배'], [4, '4배'], [6, '6배'], [8, '8배']], r.mult, function (m) { r.mult = m; rr(); }));
        rows.push(seg('캔들 높이 최소', [[0.6, '0.6%'], [0.8, '0.8%'], [1.2, '1.2%'], [2, '2%'], [3, '3%'], [4, '4%'], [6, '6%']], r.range, function (v) { r.range = v; rr(); }));
        rows.push(seg('극단에서 되돌린 꼬리', [[0.3, '30%'], [0.4, '40%'], [0.5, '50%']], r.wick, function (v) { r.wick = v; rr(); }));
        rows.push(toggle('저점 소진', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }));
        rows.push(toggle('고점 소진', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }));
        rows.push(toggle('RSI 극단 필터', !!r.rsiFilter, function (v) { r.rsiFilter = v; rr(); }, '저점은 RSI 35 미만, 고점은 65 초과'));
        info.push('급하게 움직인 가격이 되돌아오며 봉이 마감하면 울려요.');

    } else if (r.kind === 'div') {
        var divOpts = [['rsi', 'RSI']];
        if (r.src && r.src !== 'rsi') divOpts.push([r.src, SRC_LABEL[r.src] || r.src]);
        if (divOpts.length > 1) rows.push(seg('지표', divOpts, r.src, function (s) { r.src = s; if (s === 'vol') { r.reg = true; r.hid = false; } rr(); }));
        else rows.push(CF.noteRow('RSI 다이버전스'));
        if (r.src !== 'vol') rows.push(toggle('히든 다이버전스', r.hid, function (v) { r.hid = v; if (!v && !r.reg) r.reg = true; rr(); }, '추세가 이어질 때 · 일봉'));
        rows.push(toggle('일반 다이버전스', r.reg, function (v) { r.reg = v; if (!v && !r.hid) r.hid = true; rr(); }));
        rows.push(toggle('상승 다이버전스', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }));
        rows.push(toggle('하락 다이버전스', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }));
        rows.push(seg('고점·저점 확인에 필요한 봉 수', [[2, '2'], [3, '3'], [5, '5']], r.right, function (n) { r.right = n; rr(); }));
        info.push('가격과 RSI가 서로 다르게 움직이면 울려요.');

    } else if (r.kind === 'ind') {
        var indOpts = [['bbsq', '스퀴즈 돌파'], ['bb', '볼린저 돌파'], ['pma', '가격 × 이평'], ['mama', '이평 교차']];
        var legacyNames = { rsi: 'RSI 레벨(구)', macd: 'MACD 교차(구)', macd0: 'MACD 0선(구)' };
        if (legacyNames[r.cond]) indOpts.push([r.cond, legacyNames[r.cond]]);
        rows.push(seg('조건', indOpts, r.cond, function (c) { indDefaults(r, c); rr(); }));
        if (r.cond === 'rsi') {
            rows.push(numField('RSI 기간', r.len, function (n) { r.len = Math.round(Math.max(2, Math.min(100, n))); }));
            rows.push(seg('기준선', [[70, '70'], [50, '50'], [30, '30'], [80, '80'], [20, '20']], r.lvl, function (v) { r.lvl = v; rr(); }));
            rows.push(toggle('위로 넘을 때', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }));
            rows.push(toggle('아래로 넘을 때', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }));
        } else if (r.cond === 'pma' || r.cond === 'mama') {
            rows.push(seg('이동평균', [['ema', 'EMA'], ['sma', 'SMA']], r.ma, function (v) { r.ma = v; rr(); }));
            rows.push(seg(r.cond === 'mama' ? '빠른 이평' : '기간', [[9, '9'], [20, '20'], [50, '50'], [100, '100'], [200, '200']], r.len, function (v) { r.len = v; rr(); }));
            if (r.cond === 'mama') rows.push(seg('느린 이평', [[21, '21'], [50, '50'], [100, '100'], [200, '200']], r.len2, function (v) { r.len2 = v; rr(); }));
            rows.push(toggle(r.cond === 'mama' ? '골든 크로스' : '가격이 위로 돌파', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }));
            rows.push(toggle(r.cond === 'mama' ? '데드 크로스' : '가격이 아래로 이탈', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }));
        } else if (r.cond === 'bb' || r.cond === 'bbsq') {
            rows.push(numField('기간', r.len, function (n) { r.len = Math.round(Math.max(2, Math.min(200, n))); }));
            rows.push(seg('표준편차 배수', [[1.5, '1.5'], [2, '2'], [2.5, '2.5'], [3, '3']], r.bbm, function (v) { r.bbm = v; rr(); }));
            rows.push(toggle('상단 위로 마감', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }));
            rows.push(toggle('하단 아래로 마감', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }));
            if (r.cond === 'bbsq') info.push('좁아진 밴드를 거래량과 함께 뚫으면 울려요.');
        } else {
            rows.push(toggle('상향 교차', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }));
            rows.push(toggle('하향 교차', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }));
        }
    } else if (r.kind === 'brk') {
        rows.push(seg('기준 기간', [[20, '20봉'], [50, '50봉'], [100, '100봉'], [200, '200봉']], r.len, function (n) { r.len = n; rr(); }));
        rows.push(toggle('고점 돌파', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }, '직전 최고가 위로 마감'));
        rows.push(toggle('저점 이탈', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }, '직전 최저가 아래로 마감'));
        rows.push(seg('거래량 확인', [[0, '사용 안 함'], [1.5, '1.5배 이상'], [2, '2배 이상']], r.volMult || 0, function (v) { r.volMult = v; rr(); }));
        rows.push(toggle('EMA 200 추세 방향만', !!r.emaFilter, function (v) { r.emaFilter = v; rr(); }));
        if (!isHl || r.deltaFilter) rows.push(toggle('델타 극단 확인', !!r.deltaFilter, function (v) { r.deltaFilter = v; rr(); }, '돌파 봉의 델타가 상위 · 하위 10%일 때만'));

    } else if (r.kind === 'line') {
        var sloped = !(r.t1 === r.t2 || r.p1 === r.p2);
        if (fromLine) rows.push(CF.noteRow((sloped ? '추세선 (' + (r.log ? '로그 스케일' : '일반 스케일') + ' · 오른쪽 연장)' : '수평선 ' + CF.fmtPrice(r.p1)) + ' · 선을 옮기면 알람도 따라가요'));
        else rows.push(numField('가격', r.p1, function (n) { r.p1 = r.p2 = n; r.label = ''; }));
        if (sloped) rows.push(toggle('로그 스케일 기준', !!r.log, function (v) { r.log = v; rr(); }, '로그 차트(L)에서 그린 추세선이면 켜세요'));
        rows.push(toggle('위로 돌파', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }, '선 위에서 마감'));
        rows.push(toggle('아래로 이탈', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }, '선 아래에서 마감'));
        if (sloped) {
            rows.push(toggle('EMA 200 추세 방향만', !!r.emaFilter, function (v) { r.emaFilter = v; rr(); }));
        }
    }
    if (canLive(r)) {
        rows.push(toggle('실시간', !!r.live, function (v) { r.live = v; rr(); }, hasBridge ? '시세창이 켜져 있을 때 바로 울려요' : '이 탭이 열려 있을 때 바로 울려요'));
    }
    rows.push(toggle('한 번 울리면 끄기', r.once, function (v) { r.once = v; rr(); }));
    var foot = el('div', 'dfoot', '<div class="drow"><button class="cancel">취소</button><span style="flex:1"></span><button class="ok">' + (draft.orig ? '저장' : '알람 켜기') + '</button></div>');
    foot.querySelector('.cancel').onclick = function () { draft = null; openList(); };
    foot.querySelector('.ok').onclick = function () {
        var rule = draft.r; rule.on = true;
        if (rule.kind === 'line' && (rule.t1 === rule.t2 || rule.p1 === rule.p2)) rule.emaFilter = false;
        readStore();
        if (ruleById(rule.id)) data.rules = data.rules.map(function (x) { return x.id === rule.id ? rule : x; });
        else if (data.rules.length >= 100) { CF.toast('알람은 100개까지 만들 수 있어요'); return; }
        else data.rules.push(rule);
        webRebase(rule.id);
        store(); draft = null; openList();
        CF.toast(base(rule.symbol) + ' ' + (IV_LABEL[rule.interval] || rule.interval) + ' 알람을 켰어요 · ' + (isLive(rule) ? '지금부터 실시간 확인' : '다음 봉 마감부터 확인'));
    };
    if (info.length) rows.push(CF.noteRow(info.join(' ')));
    if (draft.orig) {
        var del = el('button', 'reset', '이 알람 삭제'), armed = false;
        del.style.color = (CF.C && CF.C.down) || '#F6465D';
        del.onclick = function () {
            if (!armed) { armed = true; del.textContent = '한 번 더 누르면 삭제'; return; }
            var id = draft.orig.id; readStore(); data.rules = data.rules.filter(function (x) { return x.id !== id; });
            store(); draft = null; openList(); CF.toast('알람을 삭제했어요');
        };
        rows.push(del);
    }
    CF.openSheet(draft.orig ? '알람 수정' : '알람 추가 · ' + base(r.symbol), rows, foot);
    if (!fromLine) {
        var h = document.querySelector('#sheet h3');
        if (h && !h.querySelector('.back')) {
            var bk = el('button', 'back', '‹'); bk.setAttribute('aria-label', '뒤로');
            bk.onclick = function () { draft = null; openList(); };
            h.insertBefore(bk, h.firstChild);
        }
    }
}

// ---- lines drawn on the chart --------------------------------------------------------------------------------------------
function lineOf(d) {
    var a = d.a, b = d.b || d.a;
    var horiz = d.type === 'hline' || d.type === 'hray';
    return { t1: horiz ? 0 : Math.round(a.time * 1000), p1: a.price, t2: horiz ? 0 : Math.round(b.time * 1000), p2: horiz ? a.price : b.price,
        log: !horiz && !!(CF.S && CF.S('chart') && CF.S('chart').scale === 'log'),
        label: horiz ? (d.type === 'hray' ? '수평 레이 ' : '수평선 ') + CF.fmtPrice(a.price) : (d.type === 'ray' ? '연장선' : '추세선') };
}
CF.onDrawingAlert(function (d) {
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
        if (l.t1 !== r.t1 || l.p1 !== r.p1 || l.t2 !== r.t2 || l.p2 !== r.p2) {
            r.t1 = l.t1; r.p1 = l.p1; r.t2 = l.t2; r.p2 = l.p2;
            if (!r.label || /^(수평선 |수평 레이 |추세선$|연장선$)/.test(r.label)) r.label = l.label;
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
    tickerSlots[s] = item;
    if (s === 'alert') {
        clearTimeout(tickerExpire);
        tickerExpire = setTimeout(function () {
            if (tickerSlots.alert && tickerSlots.alert.id === item.id) { tickerSlots.alert = null; renderTicker(); }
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
        text: base(e.symbol) + ' ' + (IV_LABEL[e.interval] || e.interval) + ' · ' + e.title,
        cta: '보기 ›',
        onClick: function () { showEvent(e); }
    }, 'alert');
}

// ---- website background alert watcher + desktop notifications (active while browser tab stays open) ----------------------
var IV_MS = { '1m': 60000, '3m': 180000, '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000, '2h': 7200000, '4h': 14400000, '6h': 21600000, '8h': 28800000, '12h': 43200000, '1d': 86400000, '1w': 604800000 };
var MON_MS = 4 * 86400000;
function webCurOpen(iv, now) {
    var len = IV_MS[iv] || 60000;
    return iv === '1w' ? Math.floor((now - MON_MS) / len) * len + MON_MS : Math.floor(now / len) * len;
}
function webLastClosed(iv, now) { return webCurOpen(iv, now) - (IV_MS[iv] || 60000); }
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
function wIsPivot(src, p, left, right, high) {
    if (p - left < 0 || p + right >= src.length || isNaN(src[p])) return false;
    var v = src[p], i;
    for (i = p - left; i <= p + right; i++) {
        if (i === p || isNaN(src[i])) continue;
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
            brief: (gr ? '양봉 +' : '음봉 -') + body.toFixed(2) + '% · ' + wFmtP(last.c), dir: gr ? 1 : -1 };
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
                brief: sl + '봉 신고가 ' + wFmtP(last.h) + ' · 거래량 ' + ratio.toFixed(1) + '배', dir: 1 };
        }
        if (r.down && last.l < lo && dp < 0 && dp <= dq[0]) {
            if (r.rsiFilter && (isNaN(r14) || r14 >= 30)) return null;
            return { t: last.t, key: 'sc-sell-' + last.t, title: '투매',
                brief: sl + '봉 신저가 ' + wFmtP(last.l) + ' · 거래량 ' + ratio.toFixed(1) + '배', dir: 1 };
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
        if (r.down && last.l < lo && back >= (r.wick || 0.4)) {
            if (r.rsiFilter && (isNaN(r14) || r14 >= 35)) return null;
            return { t: last.t, key: 'exh-low-' + last.t, title: '저점 소진',
                brief: '신저가 ' + wFmtP(last.l) + ' · 꼬리 ' + Math.round(back * 100) + '% 회복', dir: 1 };
        }
        var dn = r.up ? (last.h - last.c) / rng : 0;
        if (r.up && last.h > hi && dn >= (r.wick || 0.4)) {
            if (r.rsiFilter && (isNaN(r14) || r14 <= 65)) return null;
            return { t: last.t, key: 'exh-high-' + last.t, title: '고점 소진',
                brief: '신고가 ' + wFmtP(last.h) + ' · 꼬리 ' + Math.round(dn * 100) + '% 밀림', dir: -1 };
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
            return { t: last.t, key: 'brk-up-' + last.t, title: bl + '봉 고점 돌파',
                brief: wFmtP(hi) + ' 위에서 마감', dir: 1 };
        }
        if (r.down && last.c < lo && prev.c >= loP && (isNaN(trend) || last.c < trend)) {
            if (dq && !(dp < 0 && dp <= dq[0])) return null;
            return { t: last.t, key: 'brk-dn-' + last.t, title: bl + '봉 저점 이탈',
                brief: wFmtP(lo) + ' 아래에서 마감', dir: -1 };
        }
        return null;
    }
    if (r.kind === 'line' && r.p1 > 0) {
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
        var nm = r.label || (r.p1 === p2 ? wFmtP(r.p1) : '추세선');
        if (r.up && prev.c <= lPrev && last.c > lNow && (isNaN(trend) || last.c > trend)) {
            return { t: last.t, key: 'line-up-' + last.t, title: nm + ' 상향 돌파', brief: wFmtP(lNow) + ' 위에서 마감', dir: 1 };
        }
        if (r.down && prev.c >= lPrev && last.c < lNow && (isNaN(trend) || last.c < trend)) {
            return { t: last.t, key: 'line-dn-' + last.t, title: nm + ' 하향 이탈', brief: wFmtP(lNow) + ' 아래에서 마감', dir: -1 };
        }
        return null;
    }
    if (r.kind === 'ind') {
        closes = bars.map(function (b) { return b.c; });
        var a = n - 2, z = n - 1, useEma = r.ma !== 'sma', maN = useEma ? 'EMA' : 'SMA';
        if (r.cond === 'rsi') {
            var rv = wRsi(closes, r.len || 14);
            if (r.up && wCrossUp(rv[a], rv[z], r.lvl, r.lvl)) return { t: last.t, key: 'rsi-up-' + last.t, title: 'RSI(' + r.len + ') ' + r.lvl + ' 상향 돌파', brief: 'RSI ' + rv[a].toFixed(1) + ' → ' + rv[z].toFixed(1), dir: 1 };
            if (r.down && wCrossDn(rv[a], rv[z], r.lvl, r.lvl)) return { t: last.t, key: 'rsi-dn-' + last.t, title: 'RSI(' + r.len + ') ' + r.lvl + ' 하향 이탈', brief: 'RSI ' + rv[a].toFixed(1) + ' → ' + rv[z].toFixed(1), dir: -1 };
        } else if (r.cond === 'pma') {
            var mv = useEma ? wEma(closes, r.len || 200) : wSma(closes, r.len || 200);
            if (r.up && wCrossUp(closes[a], closes[z], mv[a], mv[z])) return { t: last.t, key: 'pma-up-' + last.t, title: '가격이 ' + maN + r.len + ' 위로 돌파', brief: maN + r.len + ' ' + wFmtP(mv[z]) + ' 위에서 마감', dir: 1 };
            if (r.down && wCrossDn(closes[a], closes[z], mv[a], mv[z])) return { t: last.t, key: 'pma-dn-' + last.t, title: '가격이 ' + maN + r.len + ' 아래로 이탈', brief: maN + r.len + ' ' + wFmtP(mv[z]) + ' 아래에서 마감', dir: -1 };
        } else if (r.cond === 'mama') {
            var fa = useEma ? wEma(closes, r.len || 50) : wSma(closes, r.len || 50), sa = useEma ? wEma(closes, r.len2 || 200) : wSma(closes, r.len2 || 200);
            if (r.up && wCrossUp(fa[a], fa[z], sa[a], sa[z])) return { t: last.t, key: 'mama-up-' + last.t, title: '골든 크로스 ' + maN + r.len + ' × ' + r.len2, brief: maN + r.len + ' ' + wFmtP(fa[z]) + '이 ' + maN + r.len2 + ' ' + wFmtP(sa[z]) + ' 위로', dir: 1 };
            if (r.down && wCrossDn(fa[a], fa[z], sa[a], sa[z])) return { t: last.t, key: 'mama-dn-' + last.t, title: '데드 크로스 ' + maN + r.len + ' × ' + r.len2, brief: maN + r.len + ' ' + wFmtP(fa[z]) + '이 ' + maN + r.len2 + ' ' + wFmtP(sa[z]) + ' 아래로', dir: -1 };
        } else if (r.cond === 'bb' || r.cond === 'bbsq') {
            var bLen = r.len || 20, bM = r.bbm || 2, mid = wSma(closes, bLen), upB = [], loB = [], j;
            for (i = 0; i < n; i++) {
                if (isNaN(mid[i])) { upB.push(NaN); loB.push(NaN); continue; }
                var sq = 0; for (j = i - bLen + 1; j <= i; j++) { var df = closes[j] - mid[i]; sq += df * df; }
                var sd = Math.sqrt(sq / bLen); upB.push(mid[i] + bM * sd); loB.push(mid[i] - bM * sd);
            }
            if (r.cond === 'bbsq') {
                if (n < Math.max(bLen, 100) + 2 || isNaN(mid[a]) || !(mid[a] > 0)) return null;
                var cw = (upB[a] - loB[a]) / mid[a], bel = 0, val = 0;
                for (i = Math.max(0, a - 99); i <= a; i++) if (!isNaN(mid[i]) && mid[i] > 0 && !isNaN(upB[i])) { val++; if ((upB[i] - loB[i]) / mid[i] <= cw) bel++; }
                if (val < 50 || bel / val > 0.25) return null;
                for (sum = 0, i = Math.max(0, z - 20); i < z; i++) sum += bars[i].v;
                if (!(sum > 0) || last.v < 1.5 * (sum / Math.min(20, z))) return null;
            }
            var lbl = r.cond === 'bbsq' ? '볼린저 스퀴즈' : '볼린저';
            if (r.up && wCrossUp(closes[a], closes[z], upB[a], upB[z])) return { t: last.t, key: r.cond + '-up-' + last.t, title: lbl + ' 상단 돌파', brief: '상단 ' + wFmtP(upB[z]) + ' 위에서 마감', dir: 1 };
            if (r.down && wCrossDn(closes[a], closes[z], loB[a], loB[z])) return { t: last.t, key: r.cond + '-dn-' + last.t, title: lbl + ' 하단 이탈', brief: '하단 ' + wFmtP(loB[z]) + ' 아래에서 마감', dir: -1 };
        } else if (r.cond === 'macd' || r.cond === 'macd0') {
            var mc = wMacd(closes), ml = mc[0], ms = r.cond === 'macd' ? mc[1] : null;
            var rA = ms ? ms[a] : 0, rZ = ms ? ms[z] : 0, what = ms ? '시그널' : '0선';
            if (r.up && wCrossUp(ml[a], ml[z], rA, rZ)) return { t: last.t, key: r.cond + '-up-' + last.t, title: 'MACD ' + what + ' 상향 교차', brief: 'MACD ' + wFmtP(ml[z]), dir: 1 };
            if (r.down && wCrossDn(ml[a], ml[z], rA, rZ)) return { t: last.t, key: r.cond + '-dn-' + last.t, title: 'MACD ' + what + ' 하향 교차', brief: 'MACD ' + wFmtP(ml[z]), dir: -1 };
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
                if (hitB) return { t: last.t, key: 'div-bull-' + bars[q].t + '-' + bars[p].t, title: nm + ' ' + hitB + ' 상승 다이버전스',
                    brief: r.src === 'vol' ? '가격은 저점을 낮췄는데 거래량은 줄었어요' : '가격 저점 ' + (pLL ? '↓' : '↑') + ' · ' + nm + ' 저점 ' + (oHL ? '↑' : '↓'), dir: 1 };
            }
        }
        if (r.down && wIsPivot(pHi, p, left, right, true)) {
            q = findPrev(pHi, true);
            if (q >= 0) {
                var pHH = highs[p] > highs[q], oLH = osc[p] < osc[q];
                var hitS = r.src === 'vol' ? (r.reg && pHH && oLH ? '일반' : null)
                    : (r.reg && pHH && oLH ? '일반' : r.hid && !pHH && highs[p] < highs[q] && osc[p] > osc[q] ? '히든' : null);
                if (hitS) return { t: last.t, key: 'div-bear-' + bars[q].t + '-' + bars[p].t, title: nm + ' ' + hitS + ' 하락 다이버전스',
                    brief: r.src === 'vol' ? '가격은 고점을 높였는데 거래량은 줄었어요' : '가격 고점 ' + (pHH ? '↑' : '↓') + ' · ' + nm + ' 고점 ' + (oLH ? '↓' : '↑'), dir: -1 };
            }
        }
    }
    return null;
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
function webDesktopNotify(e) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
        var n = new Notification(base(e.symbol) + ' ' + (IV_LABEL[e.interval] || e.interval) + ' · ' + e.title, {
            body: briefOf(e), icon: 'icon.svg', tag: e.ruleId + '-' + e.t
        });
        n.onclick = function () {
            try { window.focus(); } catch (err) {}
            showEvent(e);
            n.close();
        };
    } catch (err) { /* ignore */ }
}
function webTestNotify() {
    var sym = CF.symbol() || 'BTCUSDT';
    var sample = { ruleId: 'test', symbol: sym, interval: CF.interval() || '12h', t: Date.now(), at: Date.now(),
        title: '테스트 알림', brief: '알림이 잘 작동하고 있어요', dir: 0, live: false };
    showEventTicker(sample);
    webDesktopNotify(sample);
    webChime();
    CF.toast('테스트 알림을 보냈어요');
}
function webFetchBars(sym, iv, now) {
    if (/^VAR-/.test(sym)) return Promise.resolve(null);
    if (/^HL-/.test(sym) && CF.hlCoin && CF.hlPost) {
        var span = (IV_MS[iv] || 60000) * 502;
        return CF.hlCoin(sym).then(function (coin) {
            return CF.hlPost({ type: 'candleSnapshot', req: { coin: coin, interval: iv, startTime: now - span, endTime: now } });
        }).then(function (rows) {
            if (!Array.isArray(rows)) return null;
            var cur = webCurOpen(iv, now);
            return rows.filter(function (k) { return +k.t < cur; }).map(function (k) {
                var v = +k.v || 0;
                return { t: +k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: v, tb: v / 2 };
            });
        }, function () { return null; });
    }
    if (!/USDT$/.test(sym)) return Promise.resolve(null);
    return fetch('https://fapi.binance.com/fapi/v1/klines?symbol=' + sym + '&interval=' + iv + '&limit=501')
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (rows) {
            if (!Array.isArray(rows)) return null;
            var cur = webCurOpen(iv, now);
            return rows.filter(function (k) { return +k[0] < cur; }).map(function (k) {
                return { t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], tb: +k[9] };
            });
        }, function () { return null; });
}
// The newest candle each rule has seen (data.seen) is kept: a rule that is new, edited or switched on again starts at the
// newest closed candle, a reopened tab goes on where it stopped.
function webRebase(id) { if (data.seen) delete data.seen[id]; }
function webSyncBaseline(now) {
    var next = {};
    data.rules.forEach(function (r) { if (r.on) next[r.id] = data.seen[r.id] || webLastClosed(r.interval, now); });
    data.seen = next;
}
// books a signal once (history, one-shot rules); null when this or another tab already did
function webFire(r, sig, live, at) {
    var fk = r.id + '|' + sig.key;
    if (data.fired.indexOf(fk) >= 0) return null;
    data.fired.push(fk);
    if (data.fired.length > 200) data.fired = data.fired.slice(-200);
    var ev = { ruleId: r.id, symbol: r.symbol, interval: r.interval, t: sig.t, at: at, title: sig.title,
        brief: live ? sig.brief.replace('에서 마감', '에서 거래 중') : sig.brief, dir: sig.dir, live: live };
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
var WEB_SETTLE = 2500, WEB_CATCHUP = 48;               // the exchange needs a moment after the close to serve the final candle
function webCheckAlerts() {
    if (hasBridge || webBusy || !allOn()) return;
    webLiveWatch();
    var now = Date.now(), groups = {};
    data.rules.forEach(function (r) {
        var last = webLastClosed(r.interval, now - WEB_SETTLE), k = r.symbol + '|' + r.interval;
        if (!r.on || noCandles(r.symbol) || last <= (data.seen[r.id] || 0)) return;
        // a market without trades has no newer candle to give: ask three times per close, not every 20 seconds
        if (webMiss[k] && webMiss[k].t === last && webMiss[k].n >= 3) return;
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
                var from = data.seen[r.id];
                if (from == null) { data.seen[r.id] = newest; saved = true; return; }
                if (newest <= from) return;
                data.seen[r.id] = newest; saved = true;
                for (var i = Math.max(1, bars.length - WEB_CATCHUP); i < bars.length && r.on; i++) {
                    if (bars[i].t <= from) continue;
                    var sig = webEvalRule(r, i === bars.length - 1 ? bars : bars.slice(0, i + 1));
                    if (!sig) continue;
                    // only the candle that just closed makes a sound; what happened while the tab was closed goes to the list
                    var fresh = bars[i].t === last, ev = webFire(r, sig, false, fresh ? now : bars[i].t + IV_MS[r.interval]);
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
var wl = { key: '', feeds: {}, gen: 0, socks: [], timer: 0, wait: 3000, ping: 0 };
function webLiveClose() {
    wl.gen++;
    clearTimeout(wl.timer); clearInterval(wl.ping);
    wl.socks.forEach(function (s) { try { s.close(); } catch (e) { /* closing */ } });
    wl.socks = [];
}
function webLiveSync() {
    var want = {};
    if (allOn()) data.rules.forEach(function (r) { if (r.on && isLive(r)) want[r.symbol + '|' + r.interval] = 1; });
    var keys = Object.keys(want).sort(), key = keys.join();
    if (key === wl.key) return;
    wl.key = key; wl.wait = 3000; wl.feeds = {};
    keys.forEach(function (k) { var p = k.split('|'); wl.feeds[k] = { sym: p[0], iv: p[1], bars: null, forming: null, evalAt: 0 }; });
    webLiveOpen();
}
function webLiveOpen() {
    webLiveClose();
    var gen = wl.gen, all = Object.keys(wl.feeds).map(function (k) { return wl.feeds[k]; });
    all.forEach(function (f) { f.forming = null; webLiveHistory(f); });
    var bn = all.filter(function (f) { return !/^HL-/.test(f.sym); }), hl = all.filter(function (f) { return /^HL-/.test(f.sym); });
    if (bn.length) webLiveSocket(gen, 'wss://fstream.binance.com/market/stream?streams=' + bn.map(function (f) { return f.sym.toLowerCase() + '@kline_' + f.iv; }).join('/'), null, function (m) {
        var k = m && m.data && m.data.k, f = k && wl.feeds[m.data.s + '|' + k.i];
        if (f) webLiveCandle(f, { t: +k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, tb: +k.V }, !!k.x);
    });
    if (hl.length) Promise.all(hl.map(function (f) { return CF.hlCoin(f.sym).then(function (c) { f.coin = c; }); })).then(function () {
        if (gen !== wl.gen) return;
        webLiveSocket(gen, 'wss://api.hyperliquid.xyz/ws', function (ws) {
            hl.forEach(function (f) { ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'candle', coin: f.coin, interval: f.iv } })); });
            wl.ping = setInterval(function () { try { ws.send('{"method":"ping"}'); } catch (e) { /* closing */ } }, 30000);
        }, function (m) {
            var d = m && m.channel === 'candle' && m.data; if (!d) return;
            hl.forEach(function (f) { if (f.coin === d.s && f.iv === d.i) webLiveCandle(f, { t: +d.t, o: +d.o, h: +d.h, l: +d.l, c: +d.c, v: +d.v || 0, tb: (+d.v || 0) / 2 }, false); });
        });
    }, function () { if (gen === wl.gen) webLiveRetry(); });
}
function webLiveSocket(gen, url, onOpen, onMsg) {
    var ws; try { ws = new WebSocket(url); } catch (e) { webLiveRetry(); return; }
    ws.cfAt = Date.now(); wl.socks.push(ws);
    ws.onopen = function () { if (gen === wl.gen && onOpen) onOpen(ws); };
    ws.onmessage = function (e) {
        if (gen !== wl.gen) return;
        ws.cfAt = Date.now(); wl.wait = 3000;
        var m; try { m = JSON.parse(e.data); } catch (err) { return; }
        onMsg(m);
    };
    ws.onclose = function () { if (gen === wl.gen) webLiveRetry(); };
}
function webLiveRetry() {
    clearTimeout(wl.timer);
    wl.timer = setTimeout(webLiveOpen, wl.wait);
    wl.wait = Math.min(wl.wait * 2, 60000);
}
// a socket can stay open but silent after the computer slept
function webLiveWatch() { if (wl.socks.some(function (s) { return Date.now() - s.cfAt > 120000; })) webLiveOpen(); }
function webLiveHistory(f) {
    if (f.loading) return;
    f.loading = true; f.loadAt = Date.now();
    webFetchBars(f.sym, f.iv, Date.now()).then(function (bars) { f.loading = false; if (bars && bars.length) f.bars = bars; });
}
function webLiveClosed(f, bar) {
    if (!f.bars || bar.t <= f.bars[f.bars.length - 1].t) return;
    f.bars.push(bar); if (f.bars.length > 500) f.bars.shift();
}
function webLiveCandle(f, bar, closed) {
    if (f.forming && bar.t > f.forming.t) webLiveClosed(f, f.forming);
    if (closed) { webLiveClosed(f, bar); f.forming = null; return; }      // the check at the close covers it
    f.forming = bar;
    var now = Date.now(), n = f.bars ? f.bars.length : 0;
    if (now - f.evalAt < 700) return;
    f.evalAt = now;
    if (!n) { if (now - f.loadAt > 5000) webLiveHistory(f); return; }
    var last = f.bars[n - 1].t;
    if (last >= bar.t) return;
    // candles missing in between (or a market that was closed): ask for the history once per gap
    if (bar.t - last !== IV_MS[f.iv] && f.iv !== '1w' && f.gap !== bar.t) { f.gap = bar.t; webLiveHistory(f); return; }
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
    webCheckAlerts();
    setInterval(webCheckAlerts, 20000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) webCheckAlerts(); });
    // another tab changed the rules or fired one
    window.addEventListener('storage', function (e) { if (e.key === 'cf.alertsDev') { readStore(); webLiveSync(); refreshBadge(); refreshMarkers(); } });
} else {
    // in the Android app: surface a very recent (< 3 min) fired alert on the current symbol in the top ticker bar
    var checkAppRecent = function () {
        var sym = CF.symbol(), now = Date.now();
        var hit = (data.history || []).filter(function (e) { return e.symbol === sym && now - e.at < 180000; })[0];
        if (hit) showEventTicker(hit);
    };
    checkAppRecent();
    setInterval(function () { if (CF.active() && !document.hidden) { load(); checkAppRecent(); } }, 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { load(); checkAppRecent(); } });
}
window.__alerts = { data: function () { return data; }, openList: openList, openForm: openForm, load: load, webEvalRule: webEvalRule, check: webCheckAlerts };
})();
