// Google sign-in and automatic settings sync, the same code in the app and on the web. Firebase Authentication keeps the
// sign-in, Firestore keeps one small document per kind of settings (users/<uid>/sync/chart and /app), both over their
// REST APIs so neither side carries an SDK. The Google ID token comes from Android's account sheet in the app
// (AndroidBridge.googleSignIn) and from Google's button on the web. All values below are public identifiers: what
// protects the data are the Firestore rules (firestore.rules), which let a signed-in user reach only their own documents.
(function () {
'use strict';
var CF = window.CF, B = window.AndroidBridge, SD = CF && CF.syncData;
if (!SD) return;
var API_KEY = 'AIzaSyBzDU7R3JyPdctau4NULMQdPypSQwnd3dY', PROJECT = 'coin-float';
var WEB_CLIENT_ID = '534312997200-8e38s404douiq73396bgisbgjf16khpg.apps.googleusercontent.com';
var AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts:', TOKEN = 'https://securetoken.googleapis.com/v1/token?key=' + API_KEY;
var STORE = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/users/';
// kept outside the "cf." prefix: those keys are what the settings file and the sync carry, and this must never travel
var SESSION_KEY = 'cfauth', STATE_KEY = 'cfsync';
var MAX_BYTES = 1000000, POLL_MS = 30000, RECHECK_HIDDEN_MS = 30000, NET_MS = 20000;
var isApp = !!(B && typeof B.googleSignIn === 'function');
var hasNativeAuth = !!(isApp && typeof B.authSessionGet === 'function' && typeof B.authSessionSave === 'function' && typeof B.authRefresh === 'function');

function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full */ } }
function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }

// ---- session -----------------------------------------------------------------------------------------------------
var session = null, idToken = null, idExpires = 0, pollTimer = 0;
function loadSession() {
    if (!hasNativeAuth) return lsGet(SESSION_KEY);
    // One-time seamless migration from legacy WebView localStorage into Android Keystore
    var legacy = lsGet(SESSION_KEY);
    if (legacy && legacy.uid && legacy.refresh) {
        try {
            if (B.authSessionSave(JSON.stringify({ uid: legacy.uid, email: legacy.email || '', refresh: legacy.refresh })) === '1') {
                lsSet(SESSION_KEY, null);
            }
        } catch (e) { /* keep reading keystore below */ }
    }
    var raw = '';
    try { raw = B.authSessionGet('') || ''; } catch (e) { raw = ''; }
    if (raw) {
        try {
            var p = JSON.parse(raw);
            if (p && p.uid) {
                lsSet(SESSION_KEY, null);
                return { uid: p.uid, email: p.email || '' };
            }
        } catch (e) { /* malformed */ }
    }
    return null;
}
session = loadSession();
function saveSession() {
    if (hasNativeAuth) { lsSet(SESSION_KEY, null); return; }
    lsSet(SESSION_KEY, session);
}
// Every request has a time limit (the chart's CF.fetch, 20 s). One that hung on a connection that died without saying so
// (a switch between Wi-Fi and mobile data) kept the sync "busy" for as long as it hung, minutes, and no edit went up meanwhile.
function net(url, opt) { return CF.fetch ? CF.fetch(url, opt, null, NET_MS) : fetch(url, opt); }
function json(url, body) {
    return net(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
            if (!r.ok) { var e = new Error((j.error && j.error.message) || ('HTTP ' + r.status)); e.status = r.status; throw e; }
            return j;
        });
    });
}
function signInWithGoogleToken(googleIdToken) {
    return json(AUTH + 'signInWithIdp?key=' + API_KEY, {
        postBody: 'id_token=' + encodeURIComponent(googleIdToken) + '&providerId=google.com',
        requestUri: 'http://localhost', returnSecureToken: true
    }).then(function (j) {
        if (hasNativeAuth) {
            var saved = '';
            try { saved = B.authSessionSave(JSON.stringify({ uid: j.localId, email: j.email || '', refresh: j.refreshToken })) || ''; } catch (e) { saved = ''; }
            if (saved !== '1') throw new Error('보안 저장소에 로그인 정보를 저장하지 못했어요');
            session = { uid: j.localId, email: j.email || '' };
            lsSet(SESSION_KEY, null);
        } else {
            session = { uid: j.localId, email: j.email || '', refresh: j.refreshToken };
            saveSession();
        }
        idToken = j.idToken; idExpires = Date.now() + (+j.expiresIn || 3600) * 1000;
        pollOn();
    });
}
var refreshPending = {}, refreshSeq = 0;
window.__authRefreshDone = function (id, ok, text) { var cb = refreshPending[id]; delete refreshPending[id]; if (cb) cb(ok, text); };
function nativeRefresh() {
    return new Promise(function (res, rej) {
        var id = 'r' + (++refreshSeq);
        refreshPending[id] = function (ok, text) {
            var j = {}; try { j = JSON.parse(text || '{}'); } catch (e) { j = {}; }
            if (!ok) {
                if (j && j.invalid) forget();
                rej(new Error('로그인을 확인하지 못했어요'));
                return;
            }
            idToken = j.id_token; idExpires = Date.now() + (+j.expires_in || 3600) * 1000;
            res(idToken);
        };
        try { B.authRefresh(id); } catch (e) { delete refreshPending[id]; rej(new Error('로그인을 확인하지 못했어요')); }
    });
}
// One refresh at a time: the flush when the page hides syncs every changed document at once, and each used to ask for its
// own new token (two refresh calls, two native round trips in the app).
var tokenPending = null;
function token() {
    if (!session) return Promise.reject(new Error('로그인이 필요해요'));
    if (idToken && Date.now() < idExpires - 60000) return Promise.resolve(idToken);
    if (!tokenPending) {
        var p = tokenPending = refreshToken();
        var done = function () { if (tokenPending === p) tokenPending = null; };
        p.then(done, done);
    }
    return tokenPending;
}
function refreshToken() {
    if (hasNativeAuth) return nativeRefresh();
    return net(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(session.refresh) }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
            if (!r.ok) {
                // only the server saying the sign-in is gone ends it; a network failure must not sign anyone out
                var m = (j.error && j.error.message) || '';
                if (r.status === 400 && /TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND/.test(m)) forget();
                throw new Error('로그인을 확인하지 못했어요');
            }
            idToken = j.id_token; idExpires = Date.now() + (+j.expires_in || 3600) * 1000;
            if (j.refresh_token && session) { session.refresh = j.refresh_token; saveSession(); }
            return idToken;
        });
    });
}
// this page's hold on the sign-in, let go of; what is still on its way for that account is left to finish unheard (see epoch)
function drop() {
    epoch++; busy = false; choosing = false; lastError = ''; lastDone = 0;
    session = null; idToken = null; idExpires = 0; state = null; afterSignIn = null; tokenPending = null;
    clearInterval(pollTimer); pollTimer = 0;
}
function forget() {
    drop();
    lsSet(SESSION_KEY, null); lsSet(STATE_KEY, null);
    if (hasNativeAuth && typeof B.authSessionClear === 'function') { try { B.authSessionClear(''); } catch (e) { /* ignore */ } }
}

// ---- Firestore ---------------------------------------------------------------------------------------------------
function docUrl(name) { return STORE + encodeURIComponent(session.uid) + '/sync/' + name; }
// A 401 means Firestore no longer takes this ID token (revoked, or the clock was off when it was handed out): it used to be
// reused until its hour was up, so every sync failed until then. It is dropped and the request goes once more with a new one.
function api(url, opt, again) {
    return token().then(function (t) {
        var o = Object.assign({}, opt || {});
        o.headers = Object.assign({ Authorization: 'Bearer ' + t }, (opt && opt.headers) || {});
        return net(url, o).then(function (r) {
            if (r.status !== 401 || again || !session) return r;
            if (idToken === t) { idToken = null; idExpires = 0; }
            return api(url, opt, true);
        });
    });
}
function readDoc(name, metaOnly) {
    return api(docUrl(name) + (metaOnly ? '?mask.fieldPaths=at&mask.fieldPaths=hash' : '')).then(function (r) {
        if (r.status === 404) return null;
        if (!r.ok) throw new Error('동기화 오류 (' + r.status + ')');
        return r.json().then(function (d) {
            var f = d.fields || {};
            return { at: +(f.at && f.at.integerValue) || 0, hash: f.hash && f.hash.stringValue || '', json: f.json && f.json.stringValue || null };
        });
    });
}
// "at" is when a document was saved, and the newer of two edits wins by it, so all devices must mean the same clock by it.
// It was each device's own clock: one set a few minutes fast won every conflict in that time, and one set slow lost
// edits made after another device's. Firestore says when it saved each write (updateTime): the gap between that and
// this device's clock (skew, kept between visits) is added to the times this device writes and compares.
// The answer to a write used to be the whole document again (up to 1 MB, the text just sent); it is now asked for
// with "at" only (mask), which still carries updateTime.
var SKEW_KEY = 'cfsync.skew', skew = +lsGet(SKEW_KEY) || 0;
function noteSkew(sent, got, updated) {
    var srv = Date.parse(updated || '');
    if (!isFinite(srv) || got - sent > 10000) return;              // a slow answer says too little about when it was saved
    var s = Math.round(srv - (sent + got) / 2);
    if (Math.abs(s - skew) > 1000) { skew = s; lsSet(SKEW_KEY, s); }
}
function now() { return Date.now() + skew; }
function writeDoc(name, text, hash, keepalive) {
    var at = now(), from = isApp ? 'app' : 'web', sent = Date.now();
    return api(docUrl(name) + '?mask.fieldPaths=at', {
        method: 'PATCH', keepalive: !!keepalive, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { json: { stringValue: text }, hash: { stringValue: hash }, at: { integerValue: String(at) }, from: { stringValue: from } } })
    }).then(function (r) {
        if (!r.ok) throw new Error('동기화 오류 (' + r.status + ')');
        var got = Date.now();
        return r.json().then(function (d) { noteSkew(sent, got, d && d.updateTime); }, function () { /* saved all the same */ }).then(function () { return at; });
    });
}

// ---- what is synced ----------------------------------------------------------------------------------------------
var DOCS = [];
// the floating window's look and the watchlist live in the app, so this one exists there only; it goes first because applying
// the chart settings reloads the page
if (isApp && typeof B.appSettingsGet === 'function') DOCS.push({
    name: 'app',
    get: function () { return B.appSettingsGet(''); },
    set: function (text) { B.appSettingsPut(text); }
});
// 관심 종목: the app's home list and the web's ★ favourites are one list. It travels as cf.web.fav in the chart doc (the web
// never reads the app doc); FAV_SEEN is the list both sides last agreed on, so whichever side changed since wins.
var FAV_KEY = 'cf.web.fav', FAV_SEEN = 'cfsync.fav', favPushedAt = 0, hasAppList = isApp && typeof B.appSettingsGet === 'function';
function syms(a) { return Array.isArray(a) ? a.filter(function (s) { return typeof s === 'string' && /^[A-Z0-9][A-Z0-9-]{1,39}$/.test(s); }) : []; }
function appSyms() { try { return syms(JSON.parse(B.appSettingsGet('')).symbols); } catch (e) { return []; } }
// coins new to the app join its list hidden from the floating window (it stays small; the user ticks what to show there)
function favToApp(list) {
    if (!list.length) return;
    var cur = {}; try { cur = JSON.parse(B.appSettingsGet('')) || {}; } catch (e) { /* none */ }
    var had = syms(cur.symbols), hidden = syms(cur.hidden).concat(list.filter(function (s) { return had.indexOf(s) < 0; }));
    hidden = list.filter(function (s) { return hidden.indexOf(s) >= 0; });
    if (hidden.length === list.length) hidden = hidden.slice(1);     // at least one coin stays on the window
    favPushedAt = Date.now();
    B.appSettingsPut(JSON.stringify({ symbols: list, hidden: hidden }));
}
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function mirrorFav() {
    if (!hasAppList || Date.now() - favPushedAt < 5000) return;     // the app is still saving the list it was just sent
    var app = appSyms(); if (!app.length) return;
    var seen = lsGet(FAV_SEEN), fav = syms(lsGet(FAV_KEY)), next = app;
    if (!Array.isArray(seen)) {                                     // first time on this phone: keep both lists
        next = app.concat(fav.filter(function (s) { return app.indexOf(s) < 0; }));
        if (!same(next, app)) favToApp(next);
    } else if (same(app, seen) && fav.length && !same(fav, seen)) { next = fav; favToApp(fav); }
    if (!same(fav, next)) lsSet(FAV_KEY, next);
    if (!same(seen, next)) lsSet(FAV_SEEN, next);
}
// The chart document is every synced cf. key read, parsed and written out again, then hashed: the poll did that every 30 s
// while the page was open, also when nothing had been written (tens of ms a time on a phone with many profiles and
// drawings). It is rebuilt only after a write to a key it holds (in this page, or in another tab: the storage event), or
// when the app's alert rules, which are kept outside the page, changed.
var lsGen = 0, chartMemo = null, alertsApp = !!(B && typeof B.alertsGet === 'function');
(function () {
    var SP = window.Storage && Storage.prototype;
    if (!SP || typeof SD.inSync !== 'function') { lsGen = NaN; return; }      // NaN equals nothing: rebuilt every time
    ['setItem', 'removeItem', 'clear'].forEach(function (m) {
        var f = SP[m]; if (typeof f !== 'function') return;
        SP[m] = function (k) { if (m === 'clear' || SD.inSync(k)) lsGen++; return f.apply(this, arguments); };
    });
    window.addEventListener('storage', function (e) { if (e.key == null || SD.inSync(e.key)) lsGen++; });
})();
function alertsRaw() { if (!alertsApp) return ''; try { return String(B.alertsGet('')); } catch (e) { return null; } }
DOCS.push({
    name: 'chart',
    get: function () {
        mirrorFav();
        var gen = lsGen, al = alertsRaw();
        if (chartMemo && chartMemo.gen === gen && al !== null && chartMemo.al === al) return chartMemo.text;
        var text = JSON.stringify(SD.collectSync());
        chartMemo = { gen: gen, al: al, text: text };
        return text;
    },
    set: function (text) {
        var o = JSON.parse(text);
        if (hasAppList) {                                           // a change made on the web: the app's list follows
            var fav = syms(o && o.ls && o.ls['web.fav']);
            if (fav.length) { if (!same(fav, appSyms())) favToApp(fav); lsSet(FAV_SEEN, fav); }
        }
        lsSet(STATE_KEY, state); SD.applySync(o);
    }
});
function sheetOpen() { var bg = document.getElementById('sheet_bg'); return !!(bg && bg.classList.contains('show')); }
// the last two texts hashed (the chart and the app document): the same text again is not hashed again
var hashMemo = [];
function hashOf(s) {
    for (var i = 0; i < hashMemo.length; i++) if (hashMemo[i].s === s) return hashMemo[i].h;
    var h = cyrb53(s);
    hashMemo.unshift({ s: s, h: h }); hashMemo.length = Math.min(hashMemo.length, 2);
    return h;
}
function cyrb53(s) {                   // only tells "changed" from "unchanged"
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}
function bytes(s) { return window.TextEncoder ? new TextEncoder().encode(s).length : s.length * 3; }

// ---- the sync ----------------------------------------------------------------------------------------------------
// state: { uid, docs: { name: { rev (the "at" last seen in the cloud), hash (this device's settings then), settle } } }
var state = lsGet(STATE_KEY), busy = false, lastError = '', lastDone = 0, hiddenAt = 0;
// Sign-out (or a sign-in lost) while a sync was on its way: its answers used to land as if nothing had happened. The cloud
// copy it was fetching was applied to the page after the sign-out ("이 기기의 설정은 그대로예요"), and "busy" stayed on until
// it ended, so a sign-in with another account made no first sync until the poll came round. Each sign-in session has its
// own epoch; work begun under an older one changes nothing when it comes back.
var epoch = 0;
function begin() { busy = true; return epoch; }
function end(my) { if (my === epoch) busy = false; }
function freshState() { state = { uid: session.uid, docs: {} }; lsSet(STATE_KEY, state); }
function saveState() { lsSet(STATE_KEY, state); }
// fetch() rejects with a TypeError ("Failed to fetch", "Load failed", "NetworkError ...") when there is no connection:
// the browser's English words were shown as the sync status and in the toast
// A request that ran out of time (CF.fetch's "timeout") is the same thing to the user.
function offline(e) { return (e instanceof TypeError && /fetch|network|load failed/i.test(e.message || '')) || !!(e && e.message === 'timeout'); }
function errText(e) { return offline(e) ? '인터넷에 연결되지 않아 동기화하지 못했어요' : (e && e.message) || '동기화하지 못했어요'; }
function fail(e) { lastError = errText(e); console.warn('sync', lastError); refreshRow(); }

// Settings over the document limit cannot go up until they change: the poll used to find them "changed" every 30 s and ask
// the cloud for its copy (a request, and the whole text measured again) only for the upload to refuse them once more.
var BIG_MSG = '설정이 너무 커서 자동 동기화하지 못해요 (파일로 옮겨 주세요)', tooBig = {};
function upload(doc, text, hash, keepalive) {
    if (bytes(text) >= MAX_BYTES) { tooBig[doc.name] = hash; return Promise.reject(new Error(BIG_MSG)); }
    var my = epoch;
    return writeDoc(doc.name, text, hash, keepalive).then(function (at) {
        if (my !== epoch) return;
        if (state && state.docs) { state.docs[doc.name] = { rev: at, hash: hash }; saveState(); }
        lastDone = Date.now(); lastError = '';
    });
}
// one document: the cloud or this device moved since the last sync, whichever did goes to the other; if both did, the newer wins
function syncDoc(doc) {
    if (!state || !state.docs) return Promise.resolve();
    var text = doc.get(), hash = hashOf(text), st = state.docs[doc.name];
    if (st && st.settle) {             // the page just came back from applying the cloud copy: what it holds now is "in sync"
        if (doc.name === 'chart' && CF._syncDirty) {
            // Local v1.65+ default upgrade replaced a pulled pre-v1.65 cloud setup: upload it instead of settling old data
            CF._syncDirty = false;
            st = state.docs[doc.name] = { rev: st.rev, hash: '' };
            saveState();
        } else {
            state.docs[doc.name] = { rev: st.rev, hash: hash }; saveState();
            lastDone = Date.now(); lastError = '';
            return Promise.resolve();
        }
    }
    if (st && st.force) return upload(doc, text, hash);        // "새로 시작" here: whatever the cloud holds is from before
    var my = epoch;
    return readDoc(doc.name, true).then(function (meta) {
        if (my !== epoch || !state || !state.docs) return null;
        if (!st) {                     // a kind of settings this device has not synced yet (added by an update)
            if (!meta) return upload(doc, text, hash);
            state.docs[doc.name] = { rev: meta.at, hash: hash }; saveState();
            return null;
        }
        var cloudMoved = !!meta && meta.at !== st.rev, localMoved = hash !== st.hash;
        // the cloud already holds exactly this (another tab of this browser uploaded the same settings, or an upload whose
        // answer was lost went through): nothing to send. Both moving used to upload the same text once more.
        if (cloudMoved && meta.hash === hash) { state.docs[doc.name] = { rev: meta.at, hash: hash }; saveState(); lastDone = Date.now(); lastError = ''; return null; }
        // a change not seen by the poll yet was made just now
        if (!meta || (localMoved && !cloudMoved)) return upload(doc, text, hash);
        if (localMoved && cloudMoved && (st.changed || Date.now()) + skew >= meta.at) {
            if (doc.name !== 'chart') return upload(doc, text, hash);
            // a page left open from before another device's "새로 시작" must not bring the old settings back
            return readDoc(doc.name).then(function (full) {
                if (my !== epoch) return null;
                var ls = null; try { ls = JSON.parse(full.json).ls; } catch (e) { /* unreadable: ours goes up */ }
                if (!SD.startedOverSince(ls)) return upload(doc, text, hash);
                return sheetOpen() ? null : applyCloud(doc, full);
            });
        }
        // applying the chart settings reloads the page: never while a settings sheet is open (it closed under the finger,
        // one tap at a time). The next sync after the sheet closes picks it up.
        if (cloudMoved && doc.name === 'chart' && sheetOpen()) return null;
        if (cloudMoved) return readDoc(doc.name).then(function (full) { return my === epoch ? applyCloud(doc, full) : null; });
        lastDone = Date.now(); lastError = '';
        return null;
    });
}
function applyCloud(doc, full) {
    if (!full || !full.json) return null;
    if (state && state.docs) { state.docs[doc.name] = { rev: full.at, settle: true }; saveState(); }
    lastDone = Date.now(); lastError = '';
    doc.set(full.json);                // the chart settings reload the page here
    return null;
}
var deleting = false;
function syncAll() {
    if (!session || busy || deleting) return Promise.resolve();
    if (!state || state.uid !== session.uid) return firstSync();
    var my = begin();
    var p = Promise.resolve();
    DOCS.forEach(function (d) { p = p.then(function () { return syncDoc(d); }); });
    return p.catch(function (e) { if (my === epoch) fail(e); }).then(function () { end(my); refreshRow(); });
}
// The first time this account meets this device: nothing in the cloud means upload; otherwise the user chooses, because either
// copy could be the one they care about (a fresh install must not overwrite years of settings, nor the reverse).
function firstSync() {
    var my = begin();
    var metas = [];
    var p = Promise.resolve();
    DOCS.forEach(function (d) { p = p.then(function () { return readDoc(d.name, true).then(function (m) { metas.push({ doc: d, meta: m }); }); }); });
    return p.then(function () {
        if (my !== epoch) return;
        freshState();
        var differs = metas.filter(function (x) { return x.meta && x.meta.hash !== hashOf(x.doc.get()); });
        if (!differs.length) {
            var up = Promise.resolve();
            metas.forEach(function (x) {
                var text = x.doc.get(), hash = hashOf(text);
                if (x.meta) state.docs[x.doc.name] = { rev: x.meta.at, hash: hash }; else up = up.then(function () { return upload(x.doc, text, hash); });
            });
            return up.then(function () { if (my !== epoch) return; saveState(); lastDone = Date.now(); lastError = ''; end(my); refreshRow(); });
        }
        end(my);
        lsSet(STATE_KEY, null); state = null;
        chooseCopy(metas);
    }).catch(function (e) { if (my !== epoch) return; end(my); fail(e); });
}
var choosing = false;
function chooseCopy(metas) {
    choosing = true;
    var newest = metas.reduce(function (a, x) { return Math.max(a, x.meta ? x.meta.at : 0); }, 0);
    var when = newest ? new Date(newest - skew).toLocaleString() : '';    // on this device's clock
    CF.openSheet('이 계정에 저장된 설정이 있어요', [
        CF.noteRow('클라우드 설정은 ' + esc(when) + '에 저장됐어요. 어느 쪽을 쓸까요? 고르지 않은 쪽은 덮어써져요.'),
        row('클라우드 설정 쓰기', '이 기기의 설정을 클라우드 내용으로 바꿔요', function () {
            if (busy || !session) return;
            choosing = false; var my = begin();
            freshState();
            var p = Promise.resolve();
            metas.forEach(function (x) { p = p.then(function () { return x.meta ? readDoc(x.doc.name).then(function (f) { return my === epoch ? applyCloud(x.doc, f) : null; }) : upload(x.doc, x.doc.get(), hashOf(x.doc.get())); }); });
            p.then(function () { if (my !== epoch) return; end(my); CF.closeSheet(); CF.toast('클라우드 설정으로 바꿨어요'); }, function (e) { if (my !== epoch) return; end(my); fail(e); });
        }),
        row('이 기기 설정 쓰기', '클라우드를 이 기기의 설정으로 덮어써요', function () {
            if (busy || !session) return;
            choosing = false; var my = begin();
            freshState();
            var p = Promise.resolve();
            metas.forEach(function (x) { p = p.then(function () { var text = x.doc.get(); return upload(x.doc, text, hashOf(text)); }); });
            p.then(function () { if (my !== epoch) return; end(my); CF.closeSheet(); CF.toast('이 기기 설정을 클라우드에 저장했어요'); refreshRow(); }, function (e) { if (my !== epoch) return; end(my); fail(e); });
        })
    ]);
}
// A change on this device only needs to compare locally; the network is used when something actually changed.
function poll(flush) {
    if (!session || busy || deleting) return;
    var away = document.hidden || (window.CF && !window.CF.active());
    if (!state || state.uid !== session.uid) {
        // the first sync with this account did not go through (no connection at sign-in or at start): nothing tried it again
        // until the page was reloaded, so no edit was synced. Not while the choice between the two copies is on screen, nor
        // over another sheet (the choice opens one).
        if (!flush && !away && !choosing && !sheetOpen()) syncAll();
        return;
    }
    if (away && !flush) return;
    // a first sync whose upload failed (the connection went between its two steps) left that document out of the state, and
    // the poll skipped documents it had no state for: nothing from this device reached the cloud until the page was reloaded
    if (!flush && DOCS.some(function (d) { return !state.docs[d.name] && tooBig[d.name] !== hashOf(d.get()); })) { syncAll(); return; }
    var changed = [];
    DOCS.forEach(function (d) {
        var st = state.docs[d.name]; if (!st || st.settle) return;
        var text = d.get(), hash = hashOf(text);
        if (hash === st.hash) return;
        if (tooBig[d.name] === hash) { if (!flush && lastError !== BIG_MSG) { lastError = BIG_MSG; refreshRow(); } return; }
        // the time of the edit, not of this poll: while uploads fail (offline) the poll runs every 30 s, and stamping each
        // run made an edit from hours ago look newer than another device's later change
        if (st.pend !== hash) { st.pend = hash; st.changed = Date.now(); saveState(); }
        changed.push({ d: d, st: st, text: text, hash: hash });
    });
    if (!changed.length) return;
    var my = begin();
    var failed = function (c) { return function (e) { if (my !== epoch) return; if (state && state.docs && state.docs[c.d.name] === c.st) { c.st.failed = true; saveState(); } fail(e); }; };
    if (flush) {
        Promise.all(changed.map(function (c) {
            var job = c.st.failed ? syncDoc(c.d) : upload(c.d, c.text, c.hash, bytes(c.text) < 40000);
            return job.then(refreshRow, failed(c));
        })).then(function () { end(my); refreshRow(); }, function () { end(my); });
        return;
    }
    // Compare cloud metadata before uploading so edits on another device are never blindly overwritten
    var p = Promise.resolve();
    changed.forEach(function (c) {
        p = p.then(function () { return syncDoc(c.d).catch(failed(c)); });
    });
    p.then(function () { end(my); refreshRow(); }, function () { end(my); });
}
// the poll runs only while signed in: signed out, it woke the page every 30 s to do nothing
function pollOn() { if (session && !pollTimer) pollTimer = setInterval(poll, POLL_MS); }
pollOn();
// Tabs of the web version share one sign-in (cfauth). Signed out, or the account deleted, in one tab, another tab stayed
// signed in in its memory: it went on sending this browser's settings to the account, put the sign-in back at its next
// token refresh (signed in again at the next visit), and after a deletion wrote documents into the account just emptied.
// A tab now follows the others: signed out there, signed out here; another account there, that account here.
if (!hasNativeAuth && typeof window.addEventListener === 'function') window.addEventListener('storage', function (e) {
    if (e.storageArea !== localStorage || (e.key != null && e.key !== SESSION_KEY)) return;
    var next = lsGet(SESSION_KEY);
    if (!(next && next.uid && next.refresh)) next = null;
    if (next && session && next.uid === session.uid) { session.refresh = next.refresh; session.email = next.email || session.email; return; }
    if (!next && !session) return;
    var shown = !!(statusRow && statusRow.isConnected) || (!session && sheetOpen() && !!document.querySelector('#sheet .gbtn'));
    drop();                                                            // the other tab has written cfauth and cfsync already
    if (next) { session = next; state = lsGet(STATE_KEY); pollOn(); }
    if (shown) reopen();
});
document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); poll(true); return; }
    if (hiddenAt && Date.now() - hiddenAt > RECHECK_HIDDEN_MS) syncAll();
});
setTimeout(function () { if (session) syncAll(); }, 5000);     // once the page has settled: booting may rewrite its own settings

// ---- sign-in ----------------------------------------------------------------------------------------------------
var pending = {}, seq = 0;
window.__authDone = function (id, ok, text) { var cb = pending[id]; delete pending[id]; if (cb) cb(ok, text); };
function appGoogleToken() {
    return new Promise(function (res, rej) {
        var id = 'g' + (++seq);
        pending[id] = function (ok, text) { if (ok) res(text); else rej(new Error(text)); };
        try { B.googleSignIn(id); } catch (e) { delete pending[id]; rej(new Error('Google 로그인을 열 수 없어요')); }
    });
}
// The Google sign-in library, one copy. Each opening of the account sheet while it was still loading, or after it had failed,
// added one more copy to the page (a failed one stayed there). An answer that is no sign-in library (a content blocker's
// empty stand-in) ended in the toast "google is not defined", and a load that never ended left an empty space where the
// button goes. Now a failed or empty load is removed and counts as failed after GIS_WAIT at the latest, so the next try
// loads it afresh, and the button's place offers that try.
var gisP = null, gisInit = false, GIS_WAIT = 20000;
function gisReady() { return !!(window.google && google.accounts && google.accounts.id); }
function loadGis() {
    if (gisReady()) return Promise.resolve();
    if (gisP) return gisP;
    gisP = new Promise(function (res, rej) {
        var s = document.createElement('script'), t = 0;
        function fail() {
            clearTimeout(t); s.onload = s.onerror = null;
            if (s.parentNode) s.parentNode.removeChild(s);
            gisP = null; rej(new Error('Google 로그인을 불러오지 못했어요'));
        }
        s.src = 'https://accounts.google.com/gsi/client';
        s.onload = function () { if (!gisReady()) { fail(); return; } clearTimeout(t); gisP = null; res(); };
        s.onerror = fail;
        t = setTimeout(fail, GIS_WAIT);
        document.head.appendChild(s);
    });
    return gisP;
}
var afterSignIn = null;
function signedIn() {
    choosing = false;
    var then = afterSignIn; afterSignIn = null;
    if (then) {
        if (!then.uid || (session && session.uid === then.uid)) { then.fn(); return; }
        deleting = false;
    }
    CF.toast((session.email ? esc(session.email) + ' · ' : '') + '로그인했어요');
    // the sheet shows the signed-in rows whether or not the first sync worked (they show its error); only the choice of copy stays up
    syncAll().then(function () { if (!choosing) reopen(); });
}
function signInFailed(e) {
    afterSignIn = null; deleting = false;
    if (offline(e)) { CF.toast('인터넷에 연결되지 않아 로그인하지 못했어요'); return; }
    var m = e && e.message || '';
    CF.toast(/^[A-Z_ :]+/.test(m) ? 'Google 로그인에 실패했어요 (' + esc(m) + ')' : (m || 'Google 로그인에 실패했어요'));
}
function appSignIn() { appGoogleToken().then(signInWithGoogleToken).then(signedIn, signInFailed); }
function webButton() {
    var box = el('div', 'gbtn');
    (function fill() {
        loadGis().then(function () {
            // once per page: Google's library asks for one initialize (the callback reads what is waiting, afterSignIn, when it runs)
            if (!gisInit) {
                google.accounts.id.initialize({
                    client_id: WEB_CLIENT_ID,
                    callback: function (r) { signInWithGoogleToken(r.credential).then(signedIn, signInFailed); }
                });
                gisInit = true;
            }
            google.accounts.id.renderButton(box, { theme: document.documentElement.classList.contains('light') ? 'outline' : 'filled_black', size: 'large', text: 'continue_with', shape: 'pill', locale: 'ko', width: 260 });
        }).catch(function (e) {
            // not a failed sign-in: what is waiting for one (finishing an account deletion) still waits for the next try
            if (!box.isConnected) return;                                // the sheet was closed meanwhile
            CF.toast(navigator.onLine === false ? '인터넷에 연결되지 않아 Google 로그인을 불러오지 못했어요' : 'Google 로그인을 불러오지 못했어요');
            box.innerHTML = '';
            var again = el('button', 'reset', '다시 시도');
            again.type = 'button';
            again.onclick = function () { box.innerHTML = ''; fill(); };
            box.appendChild(again);
        });
    })();
    return box;
}
function signOut() {
    forget();
    if (isApp && typeof B.googleSignOut === 'function') { try { B.googleSignOut(''); } catch (e) { /* signed out here anyway */ } }
    CF.toast('로그아웃했어요 · 이 기기의 설정은 그대로예요');
    reopen();
}

// ---- deleting the account: the documents, then the sign-in itself ---------------------------------------------------
function deleteAccount() {
    if (!session) return Promise.resolve();
    deleting = true;
    var targetUid = session.uid;
    var p = Promise.resolve();
    // the sign-in goes last: without it nobody could reach documents that failed to delete
    ['app', 'chart'].forEach(function (n) { p = p.then(function () { return api(docUrl(n), { method: 'DELETE' }).then(function (r) { if (!r.ok && r.status !== 404) throw new Error('DOC_DELETE ' + r.status); }); }); });
    return p.then(token).then(function (t) { return json(AUTH + 'delete?key=' + API_KEY, { idToken: t }); }).then(function () {
        deleting = false;
        forget();
        if (isApp && typeof B.googleSignOut === 'function') { try { B.googleSignOut(''); } catch (e) { /* gone anyway */ } }
        CF.toast('계정과 클라우드 설정을 삭제했어요 · 이 기기의 설정은 그대로예요');
        reopen();
    }, function (e) {
        // Google wants a recent sign-in for this. The cloud settings are already gone; sign in once more to finish.
        if (!/CREDENTIAL_TOO_OLD|TOKEN_EXPIRED/.test(e.message || '')) { deleting = false; CF.toast('삭제하지 못했어요. 잠시 후 다시 시도해 주세요'); return; }
        afterSignIn = { uid: targetUid, fn: deleteAccount };
        if (isApp) { CF.toast('본인 확인을 위해 다시 로그인해 주세요'); appSignIn(); return; }
        CF.openSheet('본인 확인이 필요해요', [CF.noteRow('클라우드 설정은 삭제했어요. 계정까지 지우려면 Google로 한 번 더 로그인해 주세요.'), webButton()], null, function () { afterSignIn = null; deleting = false; reopen(); });
        if (CF._sheets && CF._sheets.setOnClose) CF._sheets.setOnClose(function () {
            if (afterSignIn && afterSignIn.fn === deleteAccount) { afterSignIn = null; deleting = false; }
        });
    });
}
function confirmDelete() {
    CF.openSheet('계정을 삭제할까요?', [
        CF.noteRow(esc(session.email) + ' 로그인 정보와 클라우드에 저장된 설정이 영구히 삭제돼요. 되돌릴 수 없어요. 이 기기의 설정은 그대로 남고, 언제든 다시 가입할 수 있어요.'),
        row('계정 삭제', '로그인 정보와 클라우드 설정 삭제', deleteAccount),
        row('취소', '', reopen)
    ], null, reopen);
}

// ---- the settings sheet -------------------------------------------------------------------------------------------
function row(title, sub, fn) {
    var b = el('button', 'row-opt nav', '<span class="rt">' + title + (sub ? '<small>' + sub + '</small>' : '') + '</span><span class="chev" aria-hidden="true"></span>');
    b.onclick = fn; return b;
}
var statusRow = null, reopenFn = null;
function statusText() {
    if (lastError) return esc(lastError);
    if (!lastDone) return '자동으로 동기화돼요';
    var d = new Date(lastDone);
    return '마지막 동기화 ' + CF.pad2(d.getHours()) + ':' + CF.pad2(d.getMinutes());
}
function refreshRow() { if (statusRow && statusRow.isConnected) statusRow.querySelector('small').innerHTML = statusText(); }
function reopen() { if (reopenFn) reopenFn(); }
window.CF_CLOUD = {
    signedIn: function () { return !!session; },
    // the chart settings of this device replace the cloud's at the next sync, however new those are
    overwrite: function () {
        if (!session || !state || !state.docs || state.uid !== session.uid) return;
        state.docs.chart = { rev: 0, hash: '', force: true }; saveState();
    },
    rows: function (reopenSheet) {
        reopenFn = reopenSheet;
        if (!session) {
            return [CF.sectionTitle('Google 계정'), CF.noteRow('앱과 웹의 설정을 똑같이 맞춰요.'), isApp ? row('Google로 계속하기', '', appSignIn) : webButton()];
        }
        statusRow = row('지금 동기화', statusText(), function () { syncAll().then(function () { CF.toast(lastError || '동기화했어요'); }); });
        return [
            CF.sectionTitle('Google 계정 · ' + esc(session.email)),
            statusRow,
            row('로그아웃', '', signOut),
            row('계정 삭제', '', confirmDelete)
        ];
    }
};
// the web version's account-deletion link (delete-account.html) opens this sheet
if (/[?&]account=1\b/.test(location.search)) setTimeout(function () {
    try {
        var u = new URLSearchParams(location.search); u.delete('account');
        var qs = u.toString();
        history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    } catch (e) { /* ignore */ }
    if (CF.openSync) CF.openSync();
}, 1500);
window.__cloud = { syncAll: syncAll, get session() { return session ? { uid: session.uid, email: session.email } : null; }, get state() { return state; }, hashOf: hashOf };
})();
