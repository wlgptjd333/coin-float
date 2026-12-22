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
// how often "volume >= N x the average of the 20 candles before" fires (Binance USD-M, BTC / ETH / SOL / DOGE, 78 days of 15m and
// 312 days of 1h candles), so the threshold can be picked by how many alerts a day is bearable
var VOL_GUIDE = '하루에 몇 번 울리나 (실측, BTC · ETH 기준 / 알트는 20% 정도 적음)\n' +
    '· 15분봉: 2배 약 10번 · 3배 4~5번 · 4배 2~3번 · 5배 1~1.5번\n' +
    '· 1시간봉: 2배 약 3번 · 3배 1.3번 · 4배 0.7번 · 5배 0.4번\n' +
    '· 5분봉 (몸통 0.2%↑): 3배 약 5~7번 · 4배 3~5번 · 5배 2~4번\n' +
    '· 1분봉 (몸통 0.2%↑): 4배 3~6번 · 6배 2~5번 · 8배 2~4번 (몸통 조건 없으면 6배도 하루 20번 넘게)\n' +
    '추천: 1분봉 6배 · 5분봉 4배(둘 다 몸통 0.2%), 15분봉은 4~5배, 1시간봉은 3배. 3배 신호의 약 3분의 1이 미국 장 시작 무렵(UTC 12~14시)에 몰립니다.';
var SRC_LABEL = { rsi: 'RSI', macd: 'MACD', cvd: 'CVD', vol: '거래량' };
// filled in from the backtest (see the profile below)
var EXH_NOTE = '패닉 매도가 끝난 흔적(신저가 + 거래량 폭발 + 40%↑ 되돌린 꼬리)이 봉 마감으로 확정될 때만 울립니다(실시간 없음).\n' +
    '· 일봉 저점 소진 + RSI<35 (3배·4%↑): 7년 8코인 실측 5일 +5.31%, +1 ATR 선도달 64.0% (전·후반기 모두 통과).\n' +
    '· 12시간봉 저점 소진 + RSI<35 (3배·3%↑): 2일 +1.40%, +1 ATR 선도달 58.8% (전·후반기 통과).\n' +
    '· 15분봉 저점 소진: BTC(+0.43%)·ETH(+0.35%)·SOL(+0.26%) 1~4시간 반등 참고. 3분봉(2배·1.2%)은 반응이 빠르지만 흔들림이 큽니다.\n' +
    '· 고점(과열) 소진 숏은 강세장에서 손실 폭이 커서 기본 해제했습니다.\n' +
    '· 참고: 과거 통계이며 미래 수익을 보장하지 않습니다. 꼬리 끝이 절반 가까이 다시 깨질 수 있어 되돌림 구간을 함께 확인하세요.';
var SC_NOTE = '20봉 신고가/신저가 + 거래량 2배↑ + 바이낸스 테이커 델타% 극단(상위·하위 10%)을 봉 마감 시 확인합니다(하이퍼리퀴드 미지원).\n' +
    '· 매수 폭발 돌파 · 롱 (숏 추격 주의 구간): 12h + RSI>70 기준 7년 8코인 실측 +1 ATR 선도달 66.7%, 4h BTC·ETH +1 ATR 선도달 65.9%.\n' +
    '· SC 투매 반등 · 롱: 12h + RSI<30 기준 7년 실측 +1 ATR 선도달 54.3%.\n' +
    '· 주의: 1시간봉 단독 SC 투매는 7년 실측 마이너스(-0.09%)였으므로 4시간봉·12시간봉 이상을 참고하세요. 과거 통계이며 투자 조언이 아닙니다.';

// ---- storage: the app (bridge); in a desktop browser a local copy so the page can be tried out -------------------------
var B = window.AndroidBridge;
var hasBridge = !!(B && typeof B.alertsGet === 'function');
var data = { rules: [], history: [], exact: true, notif: true };
var ALERT_PROFILES = LS.get('alertProfiles', []); if (!Array.isArray(ALERT_PROFILES)) ALERT_PROFILES = [];
// One built-in profile: the essentials. Earlier builds offered four, but people keep using one (the user's call, 1.91.0).
// Saved profiles of your own stay. Backtests: tools/backtest/results-2026-12-17-overlap.txt and -vola.txt.
var BUILTIN_ALERT_PROFILES = [
    {
        n: '기본 (BTC)',
        d: 'BTC 7개 · 5분 거래량(3배·0.4%) · 15분 저점 소진 · 4시간/일봉 스윙 5종 (하루 약 2~3회)',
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
function load() {
    try { var t = hasBridge ? B.alertsGet('') : JSON.stringify(Object.assign({ exact: true, notif: true }, LS.get('alertsDev', { rules: [], history: [] }))); data = JSON.parse(t) || data; }
    catch (e) { /* keep what we had */ }
    data.rules = Array.isArray(data.rules) ? data.rules.map(sanitizeRule).filter(Boolean) : [];
    data.history = Array.isArray(data.history) ? data.history : [];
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
            if (hadNonDef) setTimeout(function () { CF.toast('BTC 기본 알람으로 정리했어요 (이전 알람 백업됨)'); }, 2200);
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
            setTimeout(function () { CF.toast('기본 알람을 정리했어요: 5분 거래량 마감 3배·0.4%, 3분봉 꺼짐'); }, 2600);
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
            setTimeout(function () { CF.toast('BTC와 겹치는 ETH 알람을 정리했어요 (이전 알람 백업됨)'); }, 2400);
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
    else LS.set('alertsDev', { rules: data.rules, history: data.history, enabled: data.enabled !== false });
    refreshBadge();
}
function action(a) { if (hasBridge && typeof B.alertsAction === 'function') { try { B.alertsAction(a); } catch (e) { /* ignore */ } } }
// the one switch for every alert (1.92.0): off, the app schedules nothing and opens no socket; each alert keeps its own switch
function allOn() { return data.enabled !== false; }
function setAllOn(on) {
    data.enabled = !!on;
    if (hasBridge) action('enabled:' + (on ? '1' : '0'));
    else { if (on) webSeen = {}; store(); }
    refreshBadge();
}
function uid() { return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function base(sym) { return String(sym).replace(/USDT$/, ''); }
function curIv() { var i = CF.interval(); return IVS.indexOf(i) >= 0 ? i : '15m'; }

// ---- describing a rule ---------------------------------------------------------------------------------------------------
function dirText(r, a, b) { return r.up && r.down ? a + '·' + b : r.up ? a : b; }
// real-time: checked on the forming candle and notified the moment the condition is met (app only; divergences wait for pivots)
function canLive(r) { return hasBridge && r.kind !== 'div' && r.kind !== 'exh' && r.kind !== 'sc'; }
function isLive(r) { return !!r.live && canLive(r); }
function describe(r) { return (isLive(r) ? '[실시간] ' : '') + describeCond(r); }
function describeCond(r) {
    if (r.kind === 'vol') return '거래량 급증 · 직전 ' + (r.vlen || 20) + '봉 평균의 ' + r.mult + '배 이상' + (r.up && r.down ? '' : r.up ? ' · 양봉만' : ' · 음봉만') + (r.minBody > 0 ? ' · 몸통 ' + r.minBody + '%↑' : '');
    if (r.kind === 'div') return SRC_LABEL[r.src] + ' 다이버전스 · ' + [r.reg ? '일반' : '', r.hid ? '히든' : ''].filter(Boolean).join('·') + ' · ' + dirText(r, '상승', '하락');
    if (r.kind === 'brk') return r.len + '봉 ' + dirText(r, '고점 돌파', '저점 이탈') + (r.volMult ? ' · 거래량 ' + r.volMult + '배' : '') + (r.deltaFilter ? ' · 델타 극단' : '') + (r.emaFilter ? ' · EMA200' : '');
    if (r.kind === 'line') return (r.label || CF.fmtPrice(r.p1)) + ' ' + dirText(r, '상향 돌파', '하향 이탈') + (r.emaFilter ? ' · EMA200' : '');
    if (r.kind === 'exh') return dirText(r, '고점', '저점') + ' 소진 · 거래량 ' + r.mult + '배 · 캔들 ' + (r.range || 0.4) + '%↑ · 꼬리 ' + Math.round((r.wick || 0.4) * 100) + '% 회복' + (r.rsiFilter ? ' · RSI 극단' : '');
    if (r.kind === 'sc') return (r.up && r.down ? '매수 폭발(롱)·SC 투매 반등' : r.up ? '매수 폭발 돌파 (롱 · 숏 추격 주의)' : 'SC 투매 반등 (롱)') + ' · 델타 극단 · 거래량 ' + r.mult + '배' + (r.rsiFilter ? ' · RSI 극단' : '') + (r.emaFilter ? ' · EMA200' : '');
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
CF.onData(function (kind) { if (kind === 'all') { refreshMarkers(); refreshBadge(); } });

// ---- the sheet --------------------------------------------------------------------------------------------------------------
function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function fmtTime(ms) {                                  // in the chart's time zone (phone or UTC), like the time axis
    var d = new Date(ms), utc = CF.S('chart').tz === 'utc';
    return (utc ? d.getUTCMonth() + 1 : d.getMonth() + 1) + '/' + (utc ? d.getUTCDate() : d.getDate()) + ' ' + CF.pad2(utc ? d.getUTCHours() : d.getHours()) + ':' + CF.pad2(utc ? d.getUTCMinutes() : d.getMinutes());
}
// from the history list: take the chart to the candle an alert fired on, so the bell and the notification can be compared
function showEvent(e) {
    if (e.symbol !== CF.symbol()) { CF.toast(base(e.symbol) + ' 차트에서 볼 수 있어요'); return; }
    if (e.interval !== CF.interval()) { CF.changeInterval(e.interval); CF.toast(IV_LABEL[e.interval] + '으로 바꿨어요 · 다시 눌러 위치로 이동'); CF.closeSheet(); return; }
    var i = CF.indexOfTime(Math.floor(e.t / 1000));
    if (i < 0) { CF.toast('차트를 왼쪽으로 밀어 그 봉을 불러와 주세요'); return; }
    CF.closeSheet();
    try { CF.chart.timeScale().setVisibleLogicalRange({ from: i - 40, to: i + 12 }); } catch (err) { /* ignore */ }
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
    else if (r.kind === 'sc') n = r.up && r.down ? '매수 폭발·투매 반등' : r.up ? '매수 폭발' : '투매 반등';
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
        var live = data.rules.filter(function (x) { return x.id === r.id; })[0];
        if (live) { live.on = !live.on; if (live.on) delete webSeen[live.id]; }
        store(); openList();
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
    var so = data.liveScreenOff === true;                              // off by default (1.77.0)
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
        var wr = el('div', 'row-opt', '<span style="flex:1;min-width:0">브라우저 데스크톱 알림<small>탭을 열어 둔 동안 PC 팝업 + 상단 속보 바로 알림</small></span><button class="tag" style="color:var(--accent);white-space:nowrap">허용하기</button>');
        wr.querySelector('button').onclick = function () {
            try {
                Notification.requestPermission().then(function (p) {
                    CF.toast(p === 'granted' ? '브라우저 데스크톱 알림을 켰어요' : '브라우저 알림이 허용되지 않았어요 (상단 속보 바는 계속 표시)');
                    openList();
                });
            } catch (e) { openList(); }
        };
        rows.push(wr);
    } else if (nPerm === 'denied') rows.push(CF.noteRow('브라우저 알림이 꺼져 있어요. 탭을 열어 둔 동안 위쪽 띠로 알려 드려요.'));
    if (hasBridge && data.liveOk === false && anyLive)
        rows.push(CF.noteRow('실시간 알람은 시세창이 켜져 있을 때만 울려요'));
    // Doze cuts the network of every app that is not exempt, foreground service or not: a phone left still for an hour
    // (overnight) loses the candle stream, and the close check comes minutes late
    if (hasBridge && anyLive && so && data.battOk === false) {
        var br = el('div', 'row-opt', '<span style="flex:1;min-width:0">가만히 둔 폰에서도 바로 울리게<small>배터리 최적화 해제 필요</small></span><button class="tag" style="color:var(--accent);white-space:nowrap">설정 열기</button>');
        br.onclick = function () { action('battery'); };
        rows.push(br);
    }

    rows.push(CF.sectionTitle(base(sym) + ' 알람'));
    var mine = data.rules.filter(function (r) { return r.symbol === sym; });
    mine.forEach(function (r) { rows.push(ruleRow(r)); });
    if (!mine.length) rows.push(CF.noteRow('알람이 없어요'));
    var add = el('button', 'reset', '＋ 알람 추가'); add.onclick = function () { openForm(null); }; rows.push(add);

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
                '<small>' + fmtTime(e.t) + (e.live ? ' 봉 진행 중' : ' 봉 마감') + '</small></span>');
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
    rows.push(CF.sectionTitle('설정'));
    rows.push(CF.navRow('알람 설정', '', openSettings));
    CF.openSheet('알람', rows);
}
function openSettings() {
    load();
    var rows = [], so = data.liveScreenOff === true, anyLive = data.rules.some(function (r) { return r.on && isLive(r); });
    var nPerm = hasBridge ? 'app' : typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
    if (hasBridge && data.rules.some(function (r) { return r.on && ivMin(r.interval) < BATCH_MAX; })) rows.push(batchBox());
    if (hasBridge && anyLive) {
        var lr = el('div', 'row-opt', '<span style="flex:1;min-width:0">화면이 꺼져도 실시간 감시<small>끄면 봉 마감 때만 확인</small></span><span class="switch' + (so ? ' on' : '') + '"></span>');
        lr.onclick = function () { data.liveScreenOff = !so; action('liveScreenOff:' + (so ? '0' : '1')); openSettings(); };
        rows.push(lr);
    }
    if (nPerm === 'granted') {
        var gr = el('div', 'row-opt', '<span style="flex:1;min-width:0">웹 알람 테스트<small>탭을 닫으면 웹 알람도 멈춰요</small></span><button class="tag" style="color:var(--accent);white-space:nowrap">테스트</button>');
        gr.querySelector('button').onclick = function () { webTestNotify(); };
        rows.push(gr);
    }
    rows.push(alertProfilesBox());
    rows.push(CF.navRow('알람 신뢰도 · 사용 가이드', '', function () { if (CF.openGuide) CF.openGuide(openSettings, 'alerts'); }));
    rows.push(CF.noteRow('알람과 통계 수치는 과거 데이터 기반 참고 정보이며 투자 조언이 아닙니다.'));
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
    return n ? batchLabel(n) + '마다 모아서 확인, 놓치는 봉 없음' : '봉이 마감될 때마다 확인';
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
function infoRow(paras) {
    var row = el('div', 'row-opt nav disc-btn', '<span class="rt">설명</span><span class="rv"></span><span class="chev"></span>'), box = null;
    row.setAttribute('role', 'button');
    row.onclick = function () {
        if (box) { box.remove(); box = null; row.querySelector('.chev').style.transform = ''; return; }
        box = el('div', 'help', '');
        paras.join('\n\n').split('\n\n').forEach(function (p) { var d = document.createElement('div'); d.className = 'hp'; d.textContent = p; box.appendChild(d); });
        row.parentNode.insertBefore(box, row.nextSibling);
        row.querySelector('.chev').style.transform = 'rotate(135deg)';
        requestAnimationFrame(function () { if (box && box.scrollIntoView) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    };
    return row;
}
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
    if (rule) { draft = { orig: rule, r: JSON.parse(JSON.stringify(rule)) }; if (draft.r.vlen == null) draft.r.vlen = 20; if (draft.r.minBody == null) draft.r.minBody = 0; }
    else {
        var p = lastClose();
        draft = { orig: null, r: Object.assign({ id: uid(), symbol: CF.symbol(), interval: curIv(), kind: 'vol', on: true, once: false, live: hasBridge, mult: 4, vlen: 20, minBody: 0.2, src: 'rsi', reg: false, hid: true,
            up: true, down: true, len: 20, right: 3, volMult: 1.5, emaFilter: false, rsiFilter: false, deltaFilter: false, cond: 'bbsq', bbm: 2, t1: 0, p1: +CF.fmtPrice(p).replace(/,/g, '') || p, t2: 0, p2: 0, label: '', drawing: '' }, preset || {}) };
    }
    renderForm();
}
function renderForm() {
    var r = draft.r, rows = [], info = [], rr = function () { renderForm(); };
    var fromLine = !!r.drawing;
    if (!fromLine) rows.push(seg('종류', [['vol', '거래량 급증'], ['sc', '델타 폭발·주의'], ['exh', '소진'], ['div', '다이버전스'], ['ind', '지표 조건'], ['brk', '고점·저점 돌파'], ['line', '가격 돌파']], r.kind, function (k) {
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
    var isHl = (CF.venue && CF.venue() === 'hl') || /^HL-/.test(r.symbol || '');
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
        info.push(('거래량만 크고 가격이 거의 안 움직인 봉(도지 · 흡수)을 거르려면 몸통 조건을 켜세요. 3배 신호의 약 3분의 1이 몸통 0.2% 미만이었습니다.'));
        info.push((VOL_GUIDE));
    } else if (r.kind === 'sc') {
        var scPre = r.interval === '12h' && r.up && !r.down && !!r.rsiFilter ? '12h_buy'
            : r.interval === '4h' && r.up && !r.down && !r.rsiFilter ? '4h_buy'
            : r.interval === '12h' && !r.up && r.down && !!r.rsiFilter ? '12h_sell' : '';
        rows.push(seg('프리셋', [
            ['12h_buy', '12시간 매수 폭발 롱'],
            ['4h_buy', '4시간 매수 폭발 롱'],
            ['12h_sell', '12시간 투매 반등 롱']
        ], scPre, function (v) {
            r.mult = 2; r.vlen = 20; r.emaFilter = false;
            if (v === '12h_buy') { r.interval = '12h'; r.up = true; r.down = false; r.rsiFilter = true; }
            else if (v === '4h_buy') { r.interval = '4h'; r.up = true; r.down = false; r.rsiFilter = false; }
            else { r.interval = '12h'; r.up = false; r.down = true; r.rsiFilter = true; }
            rr();
        }));
        rows.push(seg('거래량이 평균의 몇 배 이상', [[1.5, '1.5배'], [2, '2배'], [2.5, '2.5배'], [3, '3배']], r.mult, function (m) { r.mult = m; rr(); }));
        rows.push(toggle('매수 폭발 돌파 롱', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }, '신고가 · 델타 상위 10% · 숏 추격 주의'));
        rows.push(toggle('SC 투매 반등 롱', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }, '신저가 · 델타 하위 10%'));
        rows.push(toggle('RSI 극단 필터', !!r.rsiFilter, function (v) { r.rsiFilter = v; rr(); }, '매수 폭발은 RSI 70 초과, 투매는 30 미만'));
        rows.push(toggle('EMA 200 위에서만', !!r.emaFilter, function (v) { r.emaFilter = v; rr(); }));
        info.push('추천: RSI 극단 필터 켜기. 4시간 매수 폭발 롱은 BTC·ETH용이에요. EMA 200 위에서만은 상승장 필터예요.');
        info.push(SC_NOTE);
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
        if (r.rsiFilter) info.push('RSI 극단 필터는 12시간봉 · 일봉에서 추천해요.');
        info.push('캔들 높이는 고가에서 저가까지의 폭이에요.');
        info.push((EXH_NOTE));
    } else if (r.kind === 'div') {
        var divOpts = [['rsi', 'RSI']];
        if (r.src && r.src !== 'rsi') divOpts.push([r.src, SRC_LABEL[r.src] || r.src]);
        if (divOpts.length > 1) rows.push(seg('지표', divOpts, r.src, function (s) { r.src = s; if (s === 'vol') { r.reg = true; r.hid = false; } rr(); }));
        else { rows.push(CF.noteRow('RSI 다이버전스')); info.push('MACD · CVD · 거래량 다이버전스는 7년 검증에서 우위가 없어 새 알람에서 뺐어요.'); }
        if (r.src !== 'vol') rows.push(toggle('히든 다이버전스', r.hid, function (v) { r.hid = v; if (!v && !r.reg) r.reg = true; rr(); }, '추세가 이어질 때 · 일봉'));
        rows.push(toggle('일반 다이버전스', r.reg, function (v) { r.reg = v; if (!v && !r.hid) r.hid = true; rr(); }, '참고용 · 이것만 보고 진입하긴 약해요'));
        rows.push(toggle('상승 다이버전스', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }));
        rows.push(toggle('하락 다이버전스', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }));
        rows.push(seg('고점·저점 확인에 필요한 봉 수', [[2, '2'], [3, '3'], [5, '5']], r.right, function (n) { r.right = n; rr(); }));
        info.push('추천: 히든 다이버전스. 상승은 강세, 하락은 약세 다이버전스예요.');
        info.push(('7년 검증(BTC·ETH): 일봉 RSI 히든 다이버전스는 24일간 +5.34%(전·후반기 모두 플러스)로 유효했던 반면, 15m~4h 일반 다이버전스는 단독 진입 시 수수료 대비 손실이었어요. 자세한 등급은 "알람 신뢰도 · 사용 가이드"를 보세요.'));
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
            if (r.cond === 'bbsq') info.push(('스퀴즈 돌파: 최근 100봉 변동성 하위 25%로 좁아진 뒤 거래량 1.5배 이상으로 밴드를 뚫을 때 울립니다. BTC·ETH·SOL 4시간봉에 적합하고 잡알트에서는 가짜 돌파가 잦아요.'));
        } else {
            rows.push(toggle('상향 교차', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }));
            rows.push(toggle('하향 교차', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }));
        }
        info.push(('봉이 마감된 값으로 판단하고, 조건이 새로 만들어진 봉에서 한 번만 울립니다. 4시간봉 이상에서 신뢰도가 높아요.'));
    } else if (r.kind === 'brk') {
        rows.push(seg('기준 기간', [[20, '20봉'], [50, '50봉'], [100, '100봉'], [200, '200봉']], r.len, function (n) { r.len = n; rr(); }));
        rows.push(toggle('고점 돌파', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }, '직전 최고가 위로 마감'));
        rows.push(toggle('저점 이탈', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }, '직전 최저가 아래로 마감'));
        rows.push(seg('거래량 확인', [[0, '사용 안 함'], [1.5, '1.5배 이상'], [2, '2배 이상']], r.volMult || 0, function (v) { r.volMult = v; rr(); }));
        rows.push(toggle('EMA 200 추세 방향만', !!r.emaFilter, function (v) { r.emaFilter = v; rr(); }));
        rows.push(toggle('델타 극단 확인', !!r.deltaFilter, function (v) { r.deltaFilter = v; rr(); }, '돌파 봉의 델타가 상위 · 하위 10%일 때만'));
        info.push('추천: EMA 200 추세 방향만 켜기.');
        info.push(('7년 실측 참고: 12h 20봉 고점돌파+거래량 2배+EMA200(+1 ATR 59%), 4h 50봉+1.5배+EMA200(+1.10%), 1d 20봉 저점이탈+델타 하위10%+EMA200(하락 추세 참고). 15분봉 돌파는 수수료 대비 손해였어요.'));
    } else if (r.kind === 'line') {
        var sloped = !(r.t1 === r.t2 || r.p1 === r.p2);
        if (fromLine) rows.push(CF.noteRow((sloped ? '추세선 (' + (r.log ? '로그 스케일' : '일반 스케일') + ' · 오른쪽 연장)' : '수평선 ' + CF.fmtPrice(r.p1)) + ' · 선을 옮기면 알람도 따라갑니다'));
        else rows.push(numField('가격', r.p1, function (n) { r.p1 = r.p2 = n; r.label = ''; }));
        if (sloped) rows.push(toggle('로그 스케일 기준', !!r.log, function (v) { r.log = v; rr(); }, '로그 차트(L)에서 그린 추세선이면 켜세요'));
        rows.push(toggle('위로 돌파', r.up, function (v) { r.up = v; if (!v && !r.down) r.down = true; rr(); }, '선 위에서 마감'));
        rows.push(toggle('아래로 이탈', r.down, function (v) { r.down = v; if (!v && !r.up) r.up = true; rr(); }, '선 아래에서 마감'));
        if (sloped) {
            rows.push(toggle('EMA 200 추세 방향만', !!r.emaFilter, function (v) { r.emaFilter = v; rr(); }));
            info.push(('7년 백테스트: 15분봉 추세선 돌파는 페이크아웃이 29.6%로 손실이었어요. 4시간봉·일봉 + 하락 추세선 상향 돌파 위주(+0.74%~+3.60%)가 유리합니다.'));
        }
    }
    if (canLive(r)) {
        rows.push(toggle('실시간', !!r.live, function (v) { r.live = v; rr(); }, '봉 마감 전에 바로 울림'));
        if (r.live) info.push(r.kind === 'vol' ? '실시간: 진행 중인 봉의 거래량이 기준을 넘는 순간 울려요.' :
            r.kind === 'brk' ? '실시간: 가격이 고점·저점을 넘는 순간 울려요.' :
            r.kind === 'line' ? '실시간: 가격이 선을 넘는 순간 울려요.' : '실시간: 진행 중인 봉 값으로 교차하는 순간 울려요.');
        if (r.live && r.kind === 'brk') info.push('실시간 고점·저점 돌파의 거래량 조건은 봉이 마감되기 전, 그때까지 쌓인 거래량으로 판단해요.');
        if (r.live) info.push(('실시간 알람은 빠른 대신, 봉이 마감될 때 조건이 되돌아가 있을 수 있어요(속임 돌파 · 꼬리). 플로팅 시세창이 켜져 있어야 동작하고, 꺼져 있으면 봉 마감 때 확인합니다.'));
    }
    rows.push(toggle('한 번 울리면 끄기', r.once, function (v) { r.once = v; rr(); }));
    var foot = el('div', 'dfoot', '<div class="drow"><button class="cancel">취소</button><span style="flex:1"></span><button class="ok">' + (draft.orig ? '저장' : '알람 켜기') + '</button></div>');
    foot.querySelector('.cancel').onclick = function () { draft = null; openList(); };
    foot.querySelector('.ok').onclick = function () {
        var rule = draft.r; rule.on = true;
        if (rule.kind === 'line' && (rule.t1 === rule.t2 || rule.p1 === rule.p2)) rule.emaFilter = false;
        delete webSeen[rule.id];
        if (draft.orig) data.rules = data.rules.map(function (x) { return x.id === draft.orig.id ? rule : x; });
        else data.rules.push(rule);
        if (data.rules.length > 100) { CF.toast('알람은 100개까지 만들 수 있어요'); data.rules.pop(); return; }
        store(); draft = null; openList();
        CF.toast(base(rule.symbol) + ' ' + (IV_LABEL[rule.interval] || rule.interval) + ' 알람을 켰어요 · ' + (isLive(rule) ? '지금부터 실시간 확인' : '다음 봉 마감부터 확인'));
    };
    if (info.length) rows.push(infoRow(info));
    if (draft.orig) {
        var del = el('button', 'reset', '이 알람 삭제'), armed = false;
        del.style.color = (CF.C && CF.C.down) || '#F6465D';
        del.onclick = function () {
            if (!armed) { armed = true; del.textContent = '한 번 더 누르면 삭제'; return; }
            var id = draft.orig.id; data.rules = data.rules.filter(function (x) { return x.id !== id; });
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
    var isBan = String(e.title || '').indexOf('금지') >= 0 || String(e.detail || '').indexOf('금지') >= 0;
    var tone = isBan ? 'danger' : e.dir > 0 ? 'up' : e.dir < 0 ? 'dn' : 'info';
    var tag = isBan ? '금지' : '알람';
    CF.showTicker({
        id: 'ev-' + e.ruleId + '-' + e.t,
        tone: tone,
        tag: tag,
        text: base(e.symbol) + ' ' + (IV_LABEL[e.interval] || e.interval) + ' · ' + e.title,
        cta: '보기 ›',
        onClick: function () {
            if (e.symbol !== CF.symbol() && window.loadSymbol) {
                window.loadSymbol(e.symbol, e.interval, e.interval);
            } else {
                showEvent(e);
            }
        }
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
        return { t: last.t, key: 'vol-' + last.t, title: '거래량 급증 · 평균의 ' + ratio.toFixed(1) + '배',
            detail: (gr ? '양봉 +' : '음봉 -') + body.toFixed(2) + '% · 직전 ' + vl + '봉 평균 대비 ' + ratio.toFixed(1) + '배', dir: gr ? 1 : -1 };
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
            return { t: last.t, key: 'sc-buy-' + last.t, title: '매수 폭발 돌파 · 숏 추격 주의',
                detail: '델타 상위 10%(+' + Math.round(dp * 100) + '%) · 거래량 ' + ratio.toFixed(1) + '배' + (r.rsiFilter ? ' · RSI ' + Math.round(r14) : ''), dir: 1 };
        }
        if (r.down && last.l < lo && dp < 0 && dp <= dq[0]) {
            if (r.rsiFilter && (isNaN(r14) || r14 >= 30)) return null;
            return { t: last.t, key: 'sc-sell-' + last.t, title: 'SC 투매 과매도 · 추격 숏 주의',
                detail: '델타 하위 10%(' + Math.round(dp * 100) + '%) · 거래량 ' + ratio.toFixed(1) + '배' + (r.rsiFilter ? ' · RSI ' + Math.round(r14) : ''), dir: 1 };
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
            return { t: last.t, key: 'exh-low-' + last.t, title: 'EXH 저점 소진 · 반등 후보',
                detail: '거래량 ' + ratio.toFixed(1) + '배 · 꼬리 ' + Math.round(back * 100) + '% 회복' + (r.rsiFilter ? ' · RSI ' + Math.round(r14) + ' · 추격 숏 주의' : ''), dir: 1 };
        }
        var dn = r.up ? (last.h - last.c) / rng : 0;
        if (r.up && last.h > hi && dn >= (r.wick || 0.4)) {
            if (r.rsiFilter && (isNaN(r14) || r14 <= 65)) return null;
            return { t: last.t, key: 'exh-high-' + last.t, title: 'EXH 고점 소진 · 반락 후보',
                detail: '거래량 ' + ratio.toFixed(1) + '배 · 윗꼬리 ' + Math.round(dn * 100) + '% 밀림' + (r.rsiFilter ? ' · RSI ' + Math.round(r14) : ''), dir: -1 };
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
                detail: '직전 ' + bl + '봉 최고가 ' + CF.fmtPrice(hi) + ' 위에서 마감' + (!isNaN(trend) ? ' · EMA200 순방향' : '') + (dq ? ' · 델타 상위 10%' : ''), dir: 1 };
        }
        if (r.down && last.c < lo && prev.c >= loP && (isNaN(trend) || last.c < trend)) {
            if (dq && !(dp < 0 && dp <= dq[0])) return null;
            var isBanLong = !isNaN(trend) && !!dq;
            return { t: last.t, key: 'brk-dn-' + last.t, title: isBanLong ? bl + '봉 델타 저점 이탈 · 역추세 롱 주의' : bl + '봉 저점 이탈',
                detail: '직전 ' + bl + '봉 최저가 ' + CF.fmtPrice(lo) + ' 아래에서 마감' + (!isNaN(trend) ? ' · EMA200 순방향' : '') + (dq ? ' · 델타 하위 10%' : '') + (isBanLong ? ' · 역추세 롱 주의' : ''), dir: -1 };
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
        var nm = r.label || (r.p1 === p2 ? CF.fmtPrice(r.p1) : '추세선');
        if (r.up && prev.c <= lPrev && last.c > lNow && (isNaN(trend) || last.c > trend)) {
            return { t: last.t, key: 'line-up-' + last.t, title: nm + ' 상향 돌파', detail: CF.fmtPrice(lNow) + ' 위에서 마감', dir: 1 };
        }
        if (r.down && prev.c >= lPrev && last.c < lNow && (isNaN(trend) || last.c < trend)) {
            return { t: last.t, key: 'line-dn-' + last.t, title: nm + ' 하향 이탈', detail: CF.fmtPrice(lNow) + ' 아래에서 마감', dir: -1 };
        }
        return null;
    }
    if (r.kind === 'ind') {
        closes = bars.map(function (b) { return b.c; });
        var a = n - 2, z = n - 1, useEma = r.ma !== 'sma', maN = useEma ? 'EMA' : 'SMA';
        if (r.cond === 'rsi') {
            var rv = wRsi(closes, r.len || 14);
            if (r.up && wCrossUp(rv[a], rv[z], r.lvl, r.lvl)) return { t: last.t, key: 'rsi-up-' + last.t, title: 'RSI(' + r.len + ') ' + r.lvl + ' 상향 돌파', detail: 'RSI ' + rv[a].toFixed(1) + ' → ' + rv[z].toFixed(1), dir: 1 };
            if (r.down && wCrossDn(rv[a], rv[z], r.lvl, r.lvl)) return { t: last.t, key: 'rsi-dn-' + last.t, title: 'RSI(' + r.len + ') ' + r.lvl + ' 하향 이탈', detail: 'RSI ' + rv[a].toFixed(1) + ' → ' + rv[z].toFixed(1), dir: -1 };
        } else if (r.cond === 'pma') {
            var mv = useEma ? wEma(closes, r.len || 200) : wSma(closes, r.len || 200);
            if (r.up && wCrossUp(closes[a], closes[z], mv[a], mv[z])) return { t: last.t, key: 'pma-up-' + last.t, title: '가격이 ' + maN + r.len + ' 위로 돌파', detail: maN + r.len + ' ' + CF.fmtPrice(mv[z]) + ' 위에서 마감', dir: 1 };
            if (r.down && wCrossDn(closes[a], closes[z], mv[a], mv[z])) return { t: last.t, key: 'pma-dn-' + last.t, title: '가격이 ' + maN + r.len + ' 아래로 이탈', detail: maN + r.len + ' ' + CF.fmtPrice(mv[z]) + ' 아래에서 마감', dir: -1 };
        } else if (r.cond === 'mama') {
            var fa = useEma ? wEma(closes, r.len || 50) : wSma(closes, r.len || 50), sa = useEma ? wEma(closes, r.len2 || 200) : wSma(closes, r.len2 || 200);
            if (r.up && wCrossUp(fa[a], fa[z], sa[a], sa[z])) return { t: last.t, key: 'mama-up-' + last.t, title: '골든 크로스 ' + maN + r.len + ' × ' + r.len2, detail: maN + r.len + '이 ' + maN + r.len2 + ' 위로 교차', dir: 1 };
            if (r.down && wCrossDn(fa[a], fa[z], sa[a], sa[z])) return { t: last.t, key: 'mama-dn-' + last.t, title: '데드 크로스 ' + maN + r.len + ' × ' + r.len2, detail: maN + r.len + '이 ' + maN + r.len2 + ' 아래로 교차', dir: -1 };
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
            if (r.up && wCrossUp(closes[a], closes[z], upB[a], upB[z])) return { t: last.t, key: r.cond + '-up-' + last.t, title: lbl + ' 상단 돌파', detail: '상단 ' + CF.fmtPrice(upB[z]) + ' 위에서 마감', dir: 1 };
            if (r.down && wCrossDn(closes[a], closes[z], loB[a], loB[z])) return { t: last.t, key: r.cond + '-dn-' + last.t, title: lbl + ' 하단 이탈', detail: '하단 ' + CF.fmtPrice(loB[z]) + ' 아래에서 마감', dir: -1 };
        } else if (r.cond === 'macd' || r.cond === 'macd0') {
            var mc = wMacd(closes), ml = mc[0], ms = r.cond === 'macd' ? mc[1] : null;
            var rA = ms ? ms[a] : 0, rZ = ms ? ms[z] : 0, what = ms ? '시그널' : '0선';
            if (r.up && wCrossUp(ml[a], ml[z], rA, rZ)) return { t: last.t, key: r.cond + '-up-' + last.t, title: 'MACD ' + what + ' 상향 교차', detail: 'MACD ' + CF.fmtPrice(ml[z]), dir: 1 };
            if (r.down && wCrossDn(ml[a], ml[z], rA, rZ)) return { t: last.t, key: r.cond + '-dn-' + last.t, title: 'MACD ' + what + ' 하향 교차', detail: 'MACD ' + CF.fmtPrice(ml[z]), dir: -1 };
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
                    detail: r.src === 'vol' ? '가격은 저점을 낮췄는데 거래량은 줄었습니다 (매도 소진)' : '가격 저점 ' + (pLL ? '↓' : '↑') + ' · ' + nm + ' 저점 ' + (oHL ? '↑' : '↓') + ' (' + (p - q) + '봉 간격)', dir: 1 };
            }
        }
        if (r.down && wIsPivot(pHi, p, left, right, true)) {
            q = findPrev(pHi, true);
            if (q >= 0) {
                var pHH = highs[p] > highs[q], oLH = osc[p] < osc[q];
                var hitS = r.src === 'vol' ? (r.reg && pHH && oLH ? '일반' : null)
                    : (r.reg && pHH && oLH ? '일반' : r.hid && !pHH && highs[p] < highs[q] && osc[p] > osc[q] ? '히든' : null);
                if (hitS) return { t: last.t, key: 'div-bear-' + bars[q].t + '-' + bars[p].t, title: nm + ' ' + hitS + ' 하락 다이버전스',
                    detail: r.src === 'vol' ? '가격은 고점을 높였는데 거래량은 줄었습니다 (매수 약화)' : '가격 고점 ' + (pHH ? '↑' : '↓') + ' · ' + nm + ' 고점 ' + (oLH ? '↓' : '↑') + ' (' + (p - q) + '봉 간격)', dir: -1 };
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
            body: e.detail, icon: 'icon.svg', tag: e.ruleId + '-' + e.t
        });
        n.onclick = function () {
            try { window.focus(); } catch (err) {}
            if (e.symbol !== CF.symbol() && window.loadSymbol) window.loadSymbol(e.symbol, e.interval, e.interval);
            else showEvent(e);
            n.close();
        };
    } catch (err) { /* ignore */ }
}
function webTestNotify() {
    var sym = CF.symbol() || 'BTCUSDT';
    var sample = { ruleId: 'test', symbol: sym, interval: CF.interval() || '12h', t: Date.now(), at: Date.now(),
        title: '매수 폭발 돌파 · 숏 추격 주의 (테스트)', detail: '웹 상단 속보 바와 데스크톱 알림이 정상 작동 중이에요', dir: 1, live: false };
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
var webSeen = {}, webFired = {}, webBusy = false;
function webSyncBaseline(now) {
    (data.rules || []).forEach(function (r) {
        if (r.on && webSeen[r.id] == null) webSeen[r.id] = webLastClosed(r.interval, now);
    });
}
function webCheckAlerts() {
    if (hasBridge || webBusy || !allOn()) return;
    var now = Date.now(), active = (data.rules || []).filter(function (r) { return r.on && !/^VAR-/.test(r.symbol); });
    if (!active.length) return;
    webSyncBaseline(now);
    var due = active.filter(function (r) { return webLastClosed(r.interval, now) > (webSeen[r.id] || 0); });
    if (!due.length) return;
    webBusy = true;
    var groups = {};
    due.forEach(function (r) { var k = r.symbol + '|' + r.interval; if (!groups[k]) groups[k] = []; groups[k].push(r); });
    var keys = Object.keys(groups);
    Promise.all(keys.map(function (k) {
        var p = k.split('|');
        return webFetchBars(p[0], p[1], now).then(function (bars) { return [k, bars]; });
    })).then(function (res) {
        webBusy = false;
        var changed = false, fired = [];
        res.forEach(function (pair) {
            var bars = pair[1]; if (!bars || !bars.length) return;
            var lastOpen = bars[bars.length - 1].t;
            groups[pair[0]].forEach(function (r) {
                var prevSeen = webSeen[r.id] || 0;
                webSeen[r.id] = lastOpen;
                // Catch up up to 6 missed closed bars (e.g. after browser tab throttle/sleep) in chronological order
                var startIdx = bars.length - 1;
                while (startIdx > Math.max(1, bars.length - 6) && bars[startIdx - 1].t > prevSeen) startIdx--;
                for (var bi = startIdx; bi < bars.length; bi++) {
                    if (bars[bi].t <= prevSeen) continue;
                    var slice = bi === bars.length - 1 ? bars : bars.slice(0, bi + 1);
                    var sig = webEvalRule(r, slice);
                    if (!sig) continue;
                    var fk = r.id + '|' + sig.key;
                    if (webFired[fk]) continue;
                    webFired[fk] = 1;
                    // one key per fired signal: an open tab would keep every one forever. Keep the newest 200.
                    var fks = Object.keys(webFired); if (fks.length > 400) fks.slice(0, fks.length - 200).forEach(function (x) { delete webFired[x]; });
                    var ev = { ruleId: r.id, symbol: r.symbol, interval: r.interval, t: sig.t, at: Date.now(), title: sig.title, detail: sig.detail, marker: '', dir: sig.dir, live: false };
                    data.history.unshift(ev);
                    if (data.history.length > 50) data.history.length = 50;
                    fired.push(ev); changed = true;
                    if (r.once) { r.on = false; break; }
                }
            });
        });
        if (changed) {
            store(); refreshMarkers();
            showEventTicker(fired[fired.length - 1]);
            fired.slice(-3).forEach(function (ev) { webDesktopNotify(ev); });
            webChime();
        }
    }, function () { webBusy = false; });
}

var btn = document.getElementById('alert_btn');
// from elsewhere (a tap on the order book): an alert at a price
CF.alertAt = function (price) { openForm(null, { kind: 'line', once: true, p1: price, p2: price, t1: 0, t2: 0, label: '' }); };
if (btn) btn.onclick = openList;
load();
if (!hasBridge) {
    webSyncBaseline(Date.now());
    setInterval(webCheckAlerts, 20000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) webCheckAlerts(); });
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
window.__alerts = { data: function () { return data; }, openList: openList, openForm: openForm, load: load, webEvalRule: webEvalRule };
})();
