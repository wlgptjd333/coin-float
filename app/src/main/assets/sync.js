// Settings backup: everything the chart page keeps (indicators, their settings, profiles, drawings, pane layout)
// plus the alert rules, as one JSON file. The same file moves settings between the app and the web version
// (and between phones). Import replaces this device's chart settings.
(function () {
'use strict';
var CF = window.CF, B = window.AndroidBridge;
var PREFIX = 'cf.', KIND = 'coinfloat-settings', VERSION = 1, MAX_BYTES = 5000000;
var isApp = !!(B && typeof B.alertsGet === 'function');
function lsObj() { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } }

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
    var ls = {}, st = lsObj();
    if (st) {
        try {
            for (var i = 0; i < st.length; i++) {
                var k = st.key(i);
                if (!k || k.indexOf(PREFIX) !== 0) continue;
                var name = k.slice(PREFIX.length);
                if (name === 'alertsDev' || isCacheKey(name)) continue;  // web's alert store (carried as "alerts") & runtime caches
                try { ls[name] = JSON.parse(st.getItem(k)); } catch (e) { /* not ours */ }
            }
        } catch (e) { /* storage blocked */ }
    }
    return { kind: KIND, v: VERSION, at: new Date().toISOString(), from: isApp ? 'app' : 'web', ls: ls, alerts: alertRules() };
}

// The automatic sync leaves out what belongs to this device or changes all the time, so that switching the interval on one
// device neither reloads nor overwrites another; keys in a stable order, so "unchanged" compares equal.
// "liq.<coin>" is not a setting at all but the recent liquidations, rewritten every few seconds: synced, it made the devices
// overwrite each other non-stop.
var CACHE_KEYS = { ofBin: 1, ofTicks: 1, heatIdx: 1, noSpot: 1, indPrev: 1 };
function isCacheKey(name) { return !!CACHE_KEYS[name] || name.indexOf('liq.') === 0; }
var DEVICE_KEYS = { indPrev: 1, indTab: 1, interval: 1, barSpacing: 1, priceView: 1, railCur: 1, rail: 1, legendOpen: 1, sheetH: 1, domTab: 1, domShut: 1, ofBin: 1, ofTicks: 1, heatIdx: 1, 'web.last': 1, 'web.sort': 1, noSpot: 1 };
function isDeviceKey(name) { return !!DEVICE_KEYS[name] || name.indexOf('liq.') === 0; }
function collectSync() {
    var all = collect(), ls = {};
    Object.keys(all.ls).sort().forEach(function (name) { if (!isDeviceKey(name)) ls[name] = all.ls[name]; });
    return { kind: KIND, v: VERSION, ls: ls, alerts: all.alerts };
}

function validate(o) {
    if (!o || o.kind !== KIND || typeof o.ls !== 'object' || !o.ls || Array.isArray(o.ls)) throw new Error('CoinFloat 설정 형식이 아니에요');
    if (typeof o.v !== 'number' || !isFinite(o.v) || o.v < 1) throw new Error('CoinFloat 설정 형식이 아니에요');
    if (o.v > VERSION) throw new Error(isApp ? '더 새 버전에서 만든 설정이에요. 앱을 업데이트해 주세요' : '더 새 버전에서 만든 설정이에요. 페이지를 새로고침해 주세요');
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
    var st = lsObj(), drop = [];
    if (st) {
        try {
            for (var i = 0; i < st.length; i++) {
                var k = st.key(i);
                if (!k || k.indexOf(PREFIX) !== 0) continue;
                var n = k.slice(PREFIX.length);
                if (n === 'indPrev' || (!isDeviceKey(n) && n !== 'web.fav' && n !== 'alertsDev')) drop.push(k);
            }
            drop.forEach(function (k) { st.removeItem(k); });
        } catch (e) { /* storage blocked */ }
    }
    if (CF.alertsStartOver) CF.alertsStartOver();
    // the default alerts are in place already: the page must not add them again
    CF.LS.set('alertProfileInitV129', true);
    CF.LS.set('resetAt', Date.now());
    if (window.CF_CLOUD && window.CF_CLOUD.overwrite) window.CF_CLOUD.overwrite();
    location.reload();                 // a page without settings starts with the 기본 profile
}
function confirmStartOver() {
    var signedIn = !!(window.CF_CLOUD && window.CF_CLOUD.signedIn && window.CF_CLOUD.signedIn());
    var go = row('새로 시작', '', startOver); go.classList.add('down');
    var ch = go.querySelector('.chev'); if (ch) ch.remove();
    CF.openSheet('새로 시작할까요?', [
        CF.sectionTitle('지워요'),
        CF.noteRow('지표 · 차트 설정, 저장한 프로필, 그린 선, 알람과 기록' + (signedIn ? '. 클라우드 설정도 지워요.' : '.')),
        CF.sectionTitle('그대로 둬요'),
        CF.noteRow(['관심 종목'].concat(isApp ? ['플로팅 창'] : [], signedIn ? ['로그인'] : []).join(', ')),
        CF.sectionTitle('되돌릴 수 없어요'),
        go,
        row('취소', '', function () { CF.openSync(syncBack); })
    ], null, function () { CF.openSync(syncBack); });
}

function apply(o, keepDeviceKeys) {
    if (CF._ && CF._.clearCfgSaveT) CF._.clearCfgSaveT();
    var st = lsObj();
    if (!st) { CF.toast('저장 공간이 부족해 설정을 적용하지 못했어요'); return; }
    var fresh = !!keepDeviceKeys && startedOverSince(o.ls);
    var drop = [], backup = {}, written = [];
    try {
        for (var i = 0; i < st.length; i++) {
            var k = st.key(i);
            if (!k || k.indexOf(PREFIX) !== 0 || k === PREFIX + 'alertsDev') continue;
            var nm = k.slice(PREFIX.length);
            if (isCacheKey(nm)) continue;
            if (keepDeviceKeys && isDeviceKey(nm)) continue;
            drop.push(k);
            backup[k] = st.getItem(k);
        }
        if (!isApp && Array.isArray(o.alerts)) {
            var ak = PREFIX + 'alertsDev', av = st.getItem(ak);
            if (av != null) backup[ak] = av;
        }
        ['alertProfileInitV129', 'indProfileInitV129'].forEach(function (nm) {
            var ik = PREFIX + nm, iv = st.getItem(ik);
            if (iv != null && !(ik in backup)) backup[ik] = iv;
        });
        drop.forEach(function (k) { st.removeItem(k); });
        Object.keys(o.ls).forEach(function (name) {
            if (!name || name === 'alertsDev' || name === '__proto__' || name === 'constructor' || name === 'prototype') return;
            if (isCacheKey(name) || (keepDeviceKeys && isDeviceKey(name))) return;
            if (o.ls[name] === undefined) return;
            var full = PREFIX + name;
            st.setItem(full, JSON.stringify(o.ls[name]));
            written.push(full);
        });
        if (!isApp && Array.isArray(o.alerts)) {
            // only the rules are replaced: the history, the all-alerts switch and what was already checked belong to this browser
            var cur = CF.LS.get('alertsDev', null) || {};
            var prevById = {};
            if (Array.isArray(cur.rules)) cur.rules.forEach(function (r) { if (r && r.id != null) prevById[r.id] = JSON.stringify(r); });
            cur.rules = o.alerts;
            if (fresh || !Array.isArray(cur.history)) cur.history = [];
            if (fresh) {
                if (Array.isArray(cur.fired)) cur.fired = [];
                if (cur.seen && typeof cur.seen === 'object') cur.seen = {};
            } else if (Array.isArray(cur.fired) || (cur.seen && typeof cur.seen === 'object')) {
                var changedIds = {};
                o.alerts.forEach(function (r) {
                    if (r && r.id != null && prevById[r.id] && prevById[r.id] !== JSON.stringify(r)) changedIds[r.id] = 1;
                });
                if (Object.keys(changedIds).length) {
                    if (Array.isArray(cur.fired)) cur.fired = cur.fired.filter(function (k) { var p = String(k).indexOf('|'); return p < 0 || !changedIds[String(k).slice(0, p)]; });
                    if (cur.seen && typeof cur.seen === 'object') Object.keys(changedIds).forEach(function (id) { delete cur.seen[id]; });
                }
            }
            st.setItem(PREFIX + 'alertsDev', JSON.stringify(cur));
            written.push(PREFIX + 'alertsDev');
        }
        // imported settings are not a first run: no default profile or alerts on top of them. A changed default is another
        // matter: its flag (DEFAULT_CHANGES in chart.js) travels in the file, so a file made before the change gets it at the next
        // start, the way that device would have on updating, and a newer file keeps what was chosen after it. Setting those
        // flags here kept an old file's old defaults (6 liquidation map bars, ...) for good, in the profiles too.
        st.setItem(PREFIX + 'alertProfileInitV129', 'true');
        written.push(PREFIX + 'alertProfileInitV129');
        if (!keepDeviceKeys) { st.setItem(PREFIX + 'indProfileInitV129', 'true'); written.push(PREFIX + 'indProfileInitV129'); }
    } catch (err) {
        written.forEach(function (k) { try { st.removeItem(k); } catch (e) { /* ignore */ } });
        Object.keys(backup).forEach(function (k) { try { if (backup[k] != null) st.setItem(k, backup[k]); } catch (e) { /* ignore */ } });
        CF.toast('저장 공간이 부족해 설정을 적용하지 못했어요');
        if (keepDeviceKeys) throw err;
        return;
    }
    if (fresh) {
        try { st.removeItem(PREFIX + 'indPrev'); } catch (e) { /* ignore */ }
        if (isApp) { try { B.alertsAction('clear'); } catch (e) { /* older app */ } }
    }
    if (isApp && Array.isArray(o.alerts)) {
        try { B.alertsPut(JSON.stringify(o.alerts)); } catch (e) { /* kept the chart settings at least */ }
    }
    location.reload();
}

function fmtLocalAt(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + CF.pad2(d.getMonth() + 1) + '-' + CF.pad2(d.getDate()) + ' ' + CF.pad2(d.getHours()) + ':' + CF.pad2(d.getMinutes());
}
function importText(text, fromClip) {
    if (!text) { CF.toast(fromClip ? '클립보드가 비어 있어요' : '설정을 읽지 못했어요'); return; }
    if (text.length > MAX_BYTES) { CF.toast('설정 데이터가 너무 커요'); return; }
    var o;
    try { o = validate(JSON.parse(text)); } catch (e) { CF.toast(e instanceof SyntaxError ? '설정을 읽지 못했어요' : e.message); return; }
    var n = Object.keys(o.ls).length, when = fmtLocalAt(o.at);
    var aCnt = Array.isArray(o.alerts) ? o.alerts.length : 0;
    var src = (o.from === 'app' ? '앱' : '웹') + '에서' + (when ? ' ' + when : '') + ' 저장';
    if (!window.confirm('이 기기의 차트 설정과 알람을 가져온 내용으로 바꿀까요?\n\n' + src + ' · 항목 ' + n + '개 · 알람 ' + aCnt + '개')) return;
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
    if (isApp && typeof B.readClipboard === 'function') { var t = ''; try { t = B.readClipboard('') || ''; } catch (e) { t = ''; } if (t) importText(t, true); else CF.toast('클립보드가 비어 있어요'); return; }
    if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(function (t) { if (t) importText(t, true); else CF.toast('클립보드가 비어 있어요'); }, function () { CF.toast('클립보드를 읽지 못했어요'); });
    else CF.toast('이 브라우저는 붙여넣기를 지원하지 않아요');
}

function row(title, sub, fn) {
    var b = el('button', 'row-opt nav', '<span class="rt">' + title + (sub ? '<small>' + sub + '</small>' : '') + '</span><span class="chev" aria-hidden="true"></span>');
    b.onclick = fn; return b;
}

var syncBack = null;
CF.openSync = function (backFn) {
    syncBack = backFn;
    var cloud = window.CF_CLOUD ? window.CF_CLOUD.rows(function () { CF.openSync(backFn); }) : [];
    var rows = cloud.concat([
        CF.sectionTitle('내보내기'),
        row('파일로 저장', '', exportFile),
        row('클립보드로 복사', '', copyText),
        CF.sectionTitle('가져오기'),
        row('파일 열기', '', pickFile),
        row('클립보드에서 붙여넣기', '', pasteText),
        CF.noteRow('가져오면 이 기기의 설정이 바뀌어요.'),
        CF.sectionTitle('초기화'),
        (function () { var r = row('새로 시작', '차트와 알람을 처음 상태로', confirmStartOver); r.classList.add('down'); return r; })()
    ]);
    CF.openSheet('계정 · 설정 동기화', rows, null, backFn);
};
// a localStorage key whose value is part of collectSync() (the web's alert store is read into it as "alerts")
function inSync(k) { if (typeof k !== 'string' || k.indexOf(PREFIX) !== 0) return false; var n = k.slice(PREFIX.length); return !isCacheKey(n) && !isDeviceKey(n); }
// Two tabs of the chart in one browser: each holds the settings in memory and writes whole objects back (all indicator
// settings at once, a coin's drawings at once). A tab left in the background kept what it read when it opened, and its
// next edit wrote that old copy over what was changed meanwhile in the other tab (and the sync sent the loss on to the
// other devices). Changed by another tab while this one was away, the settings are read again when it comes back: the page
// reloads, as it does for a change from another device. The web's alert store is left to the alert screen, which reads it
// again by itself.
var otherTab = false;
if (typeof window.addEventListener === 'function') window.addEventListener('storage', function (e) {
    var st = lsObj();
    if (!document.hidden || otherTab || !st || e.storageArea !== st) return;
    if (e.key == null || (inSync(e.key) && e.key !== PREFIX + 'alertsDev')) otherTab = true;
});
if (typeof document === 'object' && document) document.addEventListener('visibilitychange', function () {
    if (document.hidden || !otherTab) return;
    otherTab = false;
    if (CF._ && CF._.clearCfgSaveT) CF._.clearCfgSaveT();
    location.reload();
});
CF.syncData = { inSync: inSync, collect: collect, importText: importText, collectSync: collectSync, applySync: function (o) { apply(validate(o), true); }, startedOverSince: startedOverSince };
})();
