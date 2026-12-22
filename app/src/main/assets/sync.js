// Settings backup: everything the chart page keeps (indicators, their settings, profiles, drawings, pane layout)
// plus the alert rules, as one JSON file. The same file moves settings between the app and the web version
// (and between phones). Import replaces this device's chart settings.
(function () {
'use strict';
var CF = window.CF, B = window.AndroidBridge;
var PREFIX = 'cf.', KIND = 'coinfloat-settings', VERSION = 1, MAX_BYTES = 5000000;
var isApp = !!(B && typeof B.alertsGet === 'function');

function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function stamp() { var d = new Date(); return d.getFullYear() + CF.pad2(d.getMonth() + 1) + CF.pad2(d.getDate()) + '-' + CF.pad2(d.getHours()) + CF.pad2(d.getMinutes()); }

// read from where the rules are kept: the alert screen's copy is empty until that screen has loaded, and an empty list here
// would erase the rules on the other side
function alertRules() {
    try {
        var a = isApp ? JSON.parse(B.alertsGet('')) : CF.LS.get('alertsDev', null);
        return a && Array.isArray(a.rules) ? a.rules : [];
    } catch (e) { return []; }
}

function collect() {
    var ls = {};
    for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf(PREFIX) !== 0) continue;
        var name = k.slice(PREFIX.length);
        if (name === 'alertsDev' || isCacheKey(name)) continue;  // web's alert store (carried as "alerts") & runtime caches
        try { ls[name] = JSON.parse(localStorage.getItem(k)); } catch (e) { /* not ours */ }
    }
    return { kind: KIND, v: VERSION, at: new Date().toISOString(), from: isApp ? 'app' : 'web', ls: ls, alerts: alertRules() };
}

// The automatic sync leaves out what belongs to this device or changes all the time, so that switching the interval on one
// device neither reloads nor overwrites another; keys in a stable order, so "unchanged" compares equal.
// "liq.<coin>" is not a setting at all but the recent liquidations, rewritten every few seconds: synced, it made the devices
// overwrite each other non-stop.
var CACHE_KEYS = { ofBin: 1, heatIdx: 1, noSpot: 1, indPrev: 1 };
function isCacheKey(name) { return !!CACHE_KEYS[name] || name.indexOf('liq.') === 0; }
var DEVICE_KEYS = { indPrev: 1, indTab: 1, interval: 1, barSpacing: 1, railCur: 1, rail: 1, legendOpen: 1, sheetH: 1, domTab: 1, domShut: 1, ofBin: 1, heatIdx: 1, 'web.last': 1, 'web.sort': 1, noSpot: 1 };
function isDeviceKey(name) { return !!DEVICE_KEYS[name] || name.indexOf('liq.') === 0; }
function collectSync() {
    var all = collect(), ls = {};
    Object.keys(all.ls).sort().forEach(function (name) { if (!isDeviceKey(name)) ls[name] = all.ls[name]; });
    return { kind: KIND, v: VERSION, ls: ls, alerts: all.alerts };
}

function validate(o) {
    if (!o || o.kind !== KIND || typeof o.ls !== 'object' || !o.ls || Array.isArray(o.ls)) throw new Error('CoinFloat 설정 파일이 아니에요');
    if (typeof o.v !== 'number' || !isFinite(o.v) || o.v < 1) throw new Error('CoinFloat 설정 파일이 아니에요');
    if (o.v > VERSION) throw new Error('더 새 버전에서 만든 파일이에요. 앱을 업데이트해 주세요');
    return o;
}

// "새로 시작": this account began again from the defaults at resetAt. Newer than ours means another device did it, so what
// only this device still holds of the time before goes too: the "직전 설정" copy and the list of fired alerts.
function resetAtOf(ls) { var v = ls && ls.resetAt; return typeof v === 'number' && isFinite(v) ? v : 0; }
function startedOverSince(ls) { return resetAtOf(ls) > resetAtOf({ resetAt: CF.LS.get('resetAt', 0) }); }

// Everything the user made or changed on the chart, gone for good: no copy is kept. What stays: the sign-in, the watchlist,
// the floating window, this device's screen layout keys and the market data caches.
function startOver() {
    if (CF._ && CF._.clearCfgSaveT) CF._.clearCfgSaveT();
    var drop = [];
    for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf(PREFIX) !== 0) continue;
        var n = k.slice(PREFIX.length);
        if (n === 'indPrev' || (!isDeviceKey(n) && n !== 'web.fav' && n !== 'alertsDev')) drop.push(k);
    }
    drop.forEach(function (k) { localStorage.removeItem(k); });
    if (CF.alertsStartOver) CF.alertsStartOver();
    // the default alerts are in place already: the page must not take them for old ones to convert
    ALERT_FLAGS.forEach(function (f) { CF.LS.set(f, true); });
    CF.LS.set('resetAt', Date.now());
    if (window.CF_CLOUD && window.CF_CLOUD.overwrite) window.CF_CLOUD.overwrite();
    location.reload();                 // a page without settings starts with the 기본 profile
}
var ALERT_FLAGS = ['alertProfileInitV129', 'alertFast139', 'alertDefaultsV165', 'alertLeanV191', 'alertMinimalV196'];
function confirmStartOver() {
    var signedIn = !!(window.CF_CLOUD && window.CF_CLOUD.signedIn && window.CF_CLOUD.signedIn());
    CF.openSheet('새로 시작할까요?', [
        CF.sectionTitle('지워요'),
        CF.noteRow('저장한 프로필과 백업, 지표와 차트 설정, 그린 선, 알람과 울린 기록' + (signedIn ? '. 클라우드에 저장된 것도 지워요.' : '')),
        CF.sectionTitle('그대로 둬요'),
        CF.noteRow(['관심 종목'].concat(isApp ? ['플로팅 시세창'] : [], signedIn ? ['로그인'] : []).join(', ')),
        CF.sectionTitle('되돌릴 수 없어요'),
        row('새로 시작', '', startOver),
        row('취소', '', function () { CF.openSync(syncBack); })
    ]);
}

function apply(o, keepDeviceKeys) {
    var fresh = !!keepDeviceKeys && startedOverSince(o.ls);
    var drop = [], backup = {}, written = [];
    for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf(PREFIX) !== 0 || k === PREFIX + 'alertsDev') continue;
        var nm = k.slice(PREFIX.length);
        if (isCacheKey(nm)) continue;
        if (keepDeviceKeys && isDeviceKey(nm)) continue;
        drop.push(k);
        backup[k] = localStorage.getItem(k);
    }
    try {
        drop.forEach(function (k) { localStorage.removeItem(k); });
        Object.keys(o.ls).forEach(function (name) {
            if (!name || name === '__proto__' || name === 'constructor' || name === 'prototype') return;
            if (isCacheKey(name) || (keepDeviceKeys && isDeviceKey(name))) return;
            if (o.ls[name] === undefined) return;
            var full = PREFIX + name;
            localStorage.setItem(full, JSON.stringify(o.ls[name]));
            written.push(full);
        });
    } catch (err) {
        written.forEach(function (k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } });
        Object.keys(backup).forEach(function (k) { try { if (backup[k] != null) localStorage.setItem(k, backup[k]); } catch (e) { /* ignore */ } });
        CF.toast('저장 공간이 부족해 설정을 적용하지 못했어요');
        if (keepDeviceKeys) throw err;
        return;
    }
    if (fresh) {
        localStorage.removeItem(PREFIX + 'indPrev');
        if (isApp) { try { B.alertsAction('clear'); } catch (e) { /* older app */ } }
    }
    if (Array.isArray(o.alerts)) {
        var rules = o.alerts;
        if (isApp) { try { B.alertsPut(JSON.stringify(rules)); } catch (e) { /* kept the chart settings at least */ } }
        else {
            // only the rules are replaced: the history, the all-alerts switch and what was already checked belong to this browser
            var cur = CF.LS.get('alertsDev', null) || {};
            cur.rules = rules;
            if (fresh || !Array.isArray(cur.history)) cur.history = [];
            CF.LS.set('alertsDev', cur);
        }
    }
    // the alert profiles' one-time migration must not run again on top of manually imported rules;
    // when pulling from cloud (keepDeviceKeys), legacy v1.64 exports without *DefaultsV165 still upgrade once and push back
    localStorage.setItem(PREFIX + 'alertProfileInitV129', 'true');
    if (!keepDeviceKeys) {
        localStorage.setItem(PREFIX + 'indProfileInitV129', 'true');
        localStorage.setItem(PREFIX + 'alertFast139', 'true');
        localStorage.setItem(PREFIX + 'alertDefaultsV165', 'true');
        localStorage.setItem(PREFIX + 'indDefaultsV165', 'true');
        localStorage.setItem(PREFIX + 'bubbleTidyV165', 'true');
        localStorage.setItem(PREFIX + 'styleTidyV165', 'true');
        localStorage.setItem(PREFIX + 'bubbleV166', 'true');
        localStorage.setItem(PREFIX + 'tidyV167', 'true');
        localStorage.setItem(PREFIX + 'liqPaneV174', 'true');
        localStorage.setItem(PREFIX + 'lvRankV169', 'true');
        localStorage.setItem(PREFIX + 'defaultsV1691', 'true');
        localStorage.setItem(PREFIX + 'sideMig1', 'true');
        localStorage.setItem(PREFIX + 'sideMig2', 'true');
        localStorage.setItem(PREFIX + 'xexOptV181', 'true');
        localStorage.setItem(PREFIX + 'depthXexOptV181', 'true');
        localStorage.setItem(PREFIX + 'liqCountV200', 'true');
        localStorage.setItem(PREFIX + 'defaultsV200', 'true');
        localStorage.setItem(PREFIX + 'alertLeanV191', 'true');
        localStorage.setItem(PREFIX + 'alertMinimalV196', 'true');
        localStorage.setItem(PREFIX + 'indMinimalV196', 'true');
        localStorage.setItem(PREFIX + 'proStyleV1982', 'true');
    }
    location.reload();
}

function importText(text) {
    if (!text) { CF.toast('파일을 읽지 못했어요'); return; }
    if (text.length > MAX_BYTES) { CF.toast('파일이 너무 커요'); return; }
    var o;
    try { o = validate(JSON.parse(text)); } catch (e) { CF.toast(e instanceof SyntaxError ? '파일을 읽지 못했어요' : e.message); return; }
    var n = Object.keys(o.ls).length, when = String(o.at || '').slice(0, 16).replace('T', ' ');
    var aCnt = Array.isArray(o.alerts) ? o.alerts.length : 0;
    if (!window.confirm('이 기기의 차트 설정과 알람을 파일 내용으로 바꿀까요?\n\n' + (o.from === 'app' ? '앱' : '웹') + '에서 ' + when + ' 저장 · 항목 ' + n + '개 · 알람 ' + aCnt + '개')) return;
    apply(o);
}

function exportFile() {
    var json = JSON.stringify(collect()), name = 'coinfloat-settings-' + stamp() + '.json';
    if (isApp && typeof B.saveSettings === 'function') { try { B.saveSettings(name + '|' + json); } catch (e) { CF.toast('파일을 만들지 못했어요'); } return; }
    var a = el('a'); a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    CF.toast('설정 파일을 저장했어요');
}

function pickFile() {
    var inp = el('input'); inp.type = 'file'; inp.accept = 'application/json,.json';
    inp.onchange = function () {
        var f = inp.files && inp.files[0]; if (!f) return;
        if (f.size > MAX_BYTES) { CF.toast('파일이 너무 커요'); return; }
        var r = new FileReader(); r.onload = function () { importText(String(r.result || '')); }; r.onerror = function () { CF.toast('파일을 읽지 못했어요'); };
        r.readAsText(f);
    };
    inp.click();
}

function copyText() {
    var json = JSON.stringify(collect());
    if (isApp && typeof B.copyText === 'function') { try { B.copyText(json); CF.toast('클립보드에 복사했어요'); } catch (e) { CF.toast('복사하지 못했어요'); } return; }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(json).then(function () { CF.toast('클립보드에 복사했어요'); }, function () { CF.toast('복사하지 못했어요'); });
    else CF.toast('이 브라우저는 복사를 지원하지 않아요');
}

function pasteText() {
    if (isApp && typeof B.readClipboard === 'function') { var t = ''; try { t = B.readClipboard('') || ''; } catch (e) { t = ''; } if (t) importText(t); else CF.toast('클립보드가 비어 있어요'); return; }
    if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(function (t) { if (t) importText(t); else CF.toast('클립보드가 비어 있어요'); }, function () { CF.toast('클립보드를 읽지 못했어요'); });
    else CF.toast('이 브라우저는 붙여넣기를 지원하지 않아요');
}

function row(title, sub, fn) {
    var b = el('button', 'row-opt', '<span>' + title + '<small>' + sub + '</small></span><span style="color:var(--muted)">›</span>');
    b.onclick = fn; return b;
}

var syncBack = null;
CF.openSync = function (backFn) {
    syncBack = backFn;
    var cloud = window.CF_CLOUD ? window.CF_CLOUD.rows(function () { CF.openSync(backFn); }) : [];
    var rows = cloud.concat([
        CF.sectionTitle('파일로 옮기기'),
        CF.noteRow('지표 · 프로필 · 작도 · 배치 · 알람을 한 파일로 옮겨요'),
        CF.sectionTitle('내보내기'),
        row('설정 파일로 저장', isApp ? '내 파일 · 드라이브 · 메신저로 내보내기' : 'JSON 파일 다운로드', exportFile),
        row('클립보드에 복사', '메신저나 메모에 붙여 넣어 옮기기', copyText),
        CF.sectionTitle('가져오기 (이 기기 설정 덮어쓰기)'),
        row('설정 파일 열기', '저장해 둔 coinfloat-settings 파일 선택', pickFile),
        row('클립보드에서 가져오기', '복사해 둔 설정 붙여 넣기', pasteText),
        CF.sectionTitle('초기화'),
        row('새로 시작', '차트와 알람을 처음 상태로', confirmStartOver)
    ]);
    CF.openSheet('계정 · 설정 동기화', rows);
    if (backFn) {
        var h = document.querySelector('#sheet h3');
        if (h && !h.querySelector('.back')) {
            var bk = el('button', 'back', '‹'); bk.setAttribute('aria-label', '뒤로'); bk.onclick = backFn;
            h.insertBefore(bk, h.firstChild);
        }
    }
};
CF.syncData = { collect: collect, importText: importText, collectSync: collectSync, applySync: function (o) { apply(validate(o), true); }, startedOverSince: startedOverSince, startOver: startOver };
})();
