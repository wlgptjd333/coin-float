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
            if (saved !== '1') throw new Error('로그인 정보를 저장하지 못했어요');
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
// A new ID token, or word that the sign-in is gone, answers for the sign-in it was asked for. Signed out meanwhile (here, or
// in another tab, which this tab follows), or signed in with another account, the answer used to land all the same: the old
// account's token was then sent with the new account's requests (refused until its hour was up), and the old account's
// refused refresh signed the new one out, in every tab.
function stale(s) { return s !== session; }
var refreshPending = {}, refreshSeq = 0;
window.__authRefreshDone = function (id, ok, text) { var cb = refreshPending[id]; delete refreshPending[id]; if (cb) cb(ok, text); };
function nativeRefresh() {
    return new Promise(function (res, rej) {
        var id = 'r' + (++refreshSeq), s = session;
        refreshPending[id] = function (ok, text) {
            var j = {}; try { j = JSON.parse(text || '{}'); } catch (e) { j = {}; }
            if (stale(s)) { rej(new Error('로그인을 확인하지 못했어요')); return; }
            if (!ok) {
                if (j && j.invalid) forget();
                var e = new Error('로그인을 확인하지 못했어요');
                if (j && j.offline) e.offline = true;          // no connection, the same as the web's own fetch failing
                rej(e);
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
    var s = session;
    return net(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(s.refresh) }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
            if (stale(s)) throw new Error('로그인을 확인하지 못했어요');
            if (!r.ok) {
                // only the server saying the sign-in is gone ends it; a network failure must not sign anyone out
                var m = (j.error && j.error.message) || '';
                if (r.status === 400 && /TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND/.test(m)) forget();
                throw new Error('로그인을 확인하지 못했어요');
            }
            idToken = j.id_token; idExpires = Date.now() + (+j.expires_in || 3600) * 1000;
            if (j.refresh_token) { s.refresh = j.refresh_token; saveSession(); }
            return idToken;
        });
    });
}
// this page's hold on the sign-in, let go of; what is still on its way for that account is left to finish unheard (see epoch)
function drop() {
    epoch++; busy = false; choosing = false; picked = null; flushLater = false; deleting = false; lastError = ''; lastDone = 0;
    session = null; idToken = null; idExpires = 0; state = null; afterSignIn = null; tokenPending = null;
    clearInterval(pollTimer); pollTimer = 0;
    if (wantAll) { wantAll.done(); wantAll = null; }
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
        if (!r.ok) throw new Error('동기화하지 못했어요');
        return r.json().then(function (d) {
            var f = d.fields || {};
            return { at: +(f.at && f.at.integerValue) || 0, hash: f.hash && f.hash.stringValue || '', json: f.json && f.json.stringValue || null, ut: d.updateTime || '' };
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
// A write used to replace the cloud copy whatever it had become since this device last looked: the upload when the page
// hides went up without looking at all, so another device's edit saved in the last half minute (or while this page sat
// unwatched) was overwritten by this device's older copy. A write now names the version it was based on (cond.ut, the
// document's updateTime; cond.none: there was none) and Firestore refuses it when the document has moved on: the sync
// then reads the newer copy and joins the two (merge below).
var NEW_DOC = { none: true }, condOff = false;
// Writes on their way. Deleting the account used to delete the documents while one was still going up (the chart settings,
// up to 1 MB on a slow connection): the server took it after the deletion, and the settings stayed in the cloud with no
// account left to reach them. The deletion now waits for them to end first.
var writing = [];
function tracked(p) {
    writing.push(p);
    var off = function () { var i = writing.indexOf(p); if (i >= 0) writing.splice(i, 1); };
    p.then(off, off);
    return p;
}
function writesDone() { return Promise.all(writing.map(function (p) { return p.catch(function () { /* ended all the same */ }); })); }
function writeDoc(name, text, hash, keepalive, cond, tried) {
    var at = now(), from = isApp ? 'app' : 'web', sent = Date.now();
    var pre = condOff || !cond ? '' : cond.ut ? '&currentDocument.updateTime=' + encodeURIComponent(cond.ut) : cond.none ? '&currentDocument.exists=false' : '';
    return tracked(api(docUrl(name) + '?mask.fieldPaths=at' + pre, {
        method: 'PATCH', keepalive: !!keepalive, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { json: { stringValue: text }, hash: { stringValue: hash }, at: { integerValue: String(at) }, from: { stringValue: from } } })
    }).then(function (r) {
        if (!r.ok) return r.json().catch(function () { return {}; }).then(function (j) {
            var why = (j && j.error && j.error.status) || '';
            if (pre && (r.status === 409 || r.status === 404 || why === 'FAILED_PRECONDITION' || why === 'ALREADY_EXISTS')) {
                var e = new Error('동기화하지 못했어요'); e.conflict = true; throw e;
            }
            // A condition the server would not take at all: write as before rather than never again. Any other refusal of
            // the write (a plain 400 for something else, a document the server found too big, one passing hiccup) used to
            // count as that, and every write for the rest of the session went up without a condition, over other devices'
            // edits. The version is read again and the write tried once more with it (a version this device kept wrongly is
            // a moved cloud copy, joined as usual); conditions are given up only when that is refused the same way and the
            // write without one then goes through.
            if (pre && r.status === 400) {
                if (!tried) return plainRefusal(name, text, hash, keepalive, cond, r.status);
                return writeDoc(name, text, hash, keepalive).then(function (w) { condOff = true; return w; });
            }
            throw new Error('동기화하지 못했어요');
        });
        var got = Date.now();
        return r.json().then(function (d) { noteSkew(sent, got, d && d.updateTime); return { at: at, ut: (d && d.updateTime) || '' }; },
            function () { return { at: at, ut: '' }; });     // saved all the same
    }));
}

function plainRefusal(name, text, hash, keepalive, cond, status) {
    return readDoc(name, true).then(function (m) {
        if (cond.ut ? !m || m.ut !== cond.ut : !!m) { var e = new Error('동기화하지 못했어요'); e.conflict = true; throw e; }
        return writeDoc(name, text, hash, keepalive, cond, true);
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
    name: 'chart', reloads: true,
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
// A full sync (start-up, back after 30 s away, "지금 동기화") asked for while another was on its way was dropped: the return
// to the page found the upload made when it hid still going (a phone pauses the page in the background, so that answer
// often comes only on the way back), and the cloud was not looked at again until the next return. The poll only looks
// when this device changed something, so another device's edits waited for that. It now runs once the other has ended.
// ("지금 동기화" waits for it too: its toast came at once, before anything had been synced.)
var wantAll = null;
// The page hiding while a sync was on its way (the poll uploading the edit before, the sync made on the way back) used to
// skip the upload made when it hides: an edit made in that second and the page left at once stayed on this device until it
// was shown again (on the web: the next visit). It now goes up once the other sync has ended, if the page is still hidden.
var flushLater = false;
function begin() { busy = true; return epoch; }
function end(my) {
    if (my !== epoch) return;
    busy = false;
    if (flushLater) { flushLater = false; if (document.hidden) poll(true); }
    var w = wantAll; if (!w) return;
    wantAll = null;
    setTimeout(function () { (my === epoch && !choosing ? syncAll() : Promise.resolve()).then(w.done, w.done); }, 0);
}
function later() {
    if (!wantAll) { var w = wantAll = {}; w.p = new Promise(function (res) { w.done = function () { res(); }; }); }
    return wantAll.p;
}
function freshState() { state = { uid: session.uid, docs: {} }; lsSet(STATE_KEY, state); }
function saveState() { lsSet(STATE_KEY, state); }
// fetch() rejects with a TypeError ("Failed to fetch", "Load failed", "NetworkError ...") when there is no connection:
// the browser's English words were shown as the sync status and in the toast
// A request that ran out of time (CF.fetch's "timeout") is the same thing to the user.
function offline(e) { return (e instanceof TypeError && /fetch|network|load failed/i.test(e.message || '')) || !!(e && (e.message === 'timeout' || e.offline)); }
// a full storage (the browser's own English words, like a lost connection's)
function quotaFull(e) { return !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22); }
function errText(e) { return offline(e) ? '인터넷에 연결되지 않아 동기화하지 못했어요' : quotaFull(e) ? '저장 공간이 부족해 동기화하지 못했어요' : (e && e.message) || '동기화하지 못했어요'; }
function fail(e) { lastError = errText(e); console.warn('sync', lastError); refreshRow(); }

// Settings over the document limit cannot go up until they change: the poll used to find them "changed" every 30 s and ask
// the cloud for its copy (a request, and the whole text measured again) only for the upload to refuse them once more.
var BIG_MSG = '설정이 너무 커서 자동 동기화하지 못해요. 파일로 옮겨 주세요', tooBig = {};
// ---- joining two copies ----------------------------------------------------------------------------------------------
// When both this device and the cloud had changed a document since the last sync, the newer copy used to replace the other
// whole: an alert edited on one device was lost to an unrelated chart setting changed on the other a minute later (and the
// reverse). A document is now a set of items, a chart setting (one cf. key), an alert rule (by id) or a field of the app
// document, and the sync keeps what the last copy both sides agreed on held of each (its hash: `base`, a few kB). An item
// that only one side changed comes from that side; only an item both changed goes to the newer edit.
function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function canon(v) {                    // the same value written by the app (Kotlin) and the web: the same text
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
    return v === undefined ? 'null' : JSON.stringify(v);
}
function alertKey(r) { return r && typeof r.id === 'string' && r.id ? 'a' + r.id : 'a~' + cyrb53(canon(r)); }
function itemsOf(name, o) {
    var it = {};
    if (!o || typeof o !== 'object') return it;
    if (name !== 'chart') { Object.keys(o).forEach(function (k) { it['f' + k] = o[k]; }); return it; }
    var ls = o.ls && typeof o.ls === 'object' ? o.ls : {};
    Object.keys(ls).forEach(function (k) { it['l' + k] = ls[k]; });
    (Array.isArray(o.alerts) ? o.alerts : []).forEach(function (r) { var k = alertKey(r); if (!has(it, k)) it[k] = r; });
    return it;
}
function parse(text) { try { var o = JSON.parse(text); return o && typeof o === 'object' ? o : null; } catch (e) { return null; } }
// The watchlist is one item too (cf.web.fav; the app document's symbols and the coins kept off the floating window), and
// a coin added on two devices before they synced lost one of them to the newer list. For these lists the agreed copy also
// keeps the list itself (under '#' and the item's key: a few dozen symbols), and two changed lists are joined: the newer
// one, without what the other removed, followed by what the other added.
var LISTS = { chart: ['lweb.fav'], app: ['fsymbols', 'fhidden'] };
function strs(v) { return Array.isArray(v) && v.every(function (s) { return typeof s === 'string'; }); }
function baseOf(name, o) {
    if (typeof o === 'string') o = parse(o);
    if (!o) return null;
    var it = itemsOf(name, o), b = {};
    Object.keys(it).forEach(function (k) { b[k] = cyrb53(canon(it[k])); });
    (LISTS[name] || []).forEach(function (k) { if (has(it, k) && strs(it[k])) b['#' + k] = it[k].slice(); });
    return b;
}
// the agreed list (joinBase puts both agreed forms of it together), or null when none was kept
function baseList(base, k) {
    var l = base && typeof base === 'object' && has(base, '#' + k) ? base['#' + k] : null;
    return Array.isArray(l) ? l.filter(function (s) { return typeof s === 'string' && s; }) : null;
}
function joinList(newer, older, base) {
    var out = newer.filter(function (s) { return base.indexOf(s) < 0 || older.indexOf(s) >= 0; });
    older.forEach(function (s) { if (base.indexOf(s) < 0 && out.indexOf(s) < 0) out.push(s); });
    return out.filter(function (s, i) { return out.indexOf(s) === i; });
}
// '' stands for "not there"; an item may have two agreed forms (the cloud's text and this device's after applying it)
function inBase(base, k, h) { var b = has(base, k) ? base[k] : ''; return Array.isArray(b) ? b.indexOf(h) >= 0 : b === h; }
function joinBase(a, b) {
    var out = {};
    Object.keys(a).concat(Object.keys(b)).forEach(function (k) {
        var x = has(a, k) ? a[k] : '', y = has(b, k) ? b[k] : '';
        out[k] = x === y ? x : [].concat(x, y);
    });
    return out;
}
function mergeDocs(name, mine, theirs, base, mineWins) {
    var a = itemsOf(name, mine), b = itemsOf(name, theirs), pick = {};
    Object.keys(a).concat(Object.keys(b)).forEach(function (k) {
        if (has(pick, k)) return;
        var ha = has(a, k) ? cyrb53(canon(a[k])) : '', hb = has(b, k) ? cyrb53(canon(b[k])) : '';
        var useA = ha === hb ? true : inBase(base, k, ha) ? false : inBase(base, k, hb) ? true : mineWins;
        var src = useA ? a : b, bl = ha !== hb && !inBase(base, k, ha) && !inBase(base, k, hb) && (LISTS[name] || []).indexOf(k) >= 0 ? baseList(base, k) : null;
        if (bl && has(a, k) && has(b, k) && strs(a[k]) && strs(b[k])) { pick[k] = { v: joinList(mineWins ? a[k] : b[k], mineWins ? b[k] : a[k], bl) }; return; }
        pick[k] = has(src, k) ? { v: src[k] } : null;
    });
    var first = mineWins ? mine : theirs, second = mineWins ? theirs : mine;
    var keep = function (k) { return has(pick, k) && pick[k] !== null; };
    if (name !== 'chart') {
        var out = {};
        [first, second].forEach(function (o) { Object.keys(o).forEach(function (k) { if (!has(out, k) && keep('f' + k)) out[k] = pick['f' + k].v; }); });
        return out;
    }
    var ls = {}, alerts = [], seen = {};
    Object.keys(pick).filter(function (k) { return k.charAt(0) === 'l' && keep(k); }).map(function (k) { return k.slice(1); }).sort()
        .forEach(function (n) { ls[n] = pick['l' + n].v; });
    [first, second].forEach(function (o) {
        (Array.isArray(o.alerts) ? o.alerts : []).forEach(function (r) { var k = alertKey(r); if (!seen[k] && keep(k)) { seen[k] = 1; alerts.push(pick[k].v); } });
    });
    return { kind: mine.kind, v: mine.v, ls: ls, alerts: alerts };
}

// A sync on its way when the account is being deleted (its look at the cloud came back after the documents were deleted)
// used to write its document again: "계정과 클라우드 설정을 삭제했어요", and the settings stayed in the cloud with no account
// left to reach them. Nothing is written once the deletion has begun.
function upload(doc, text, hash, keepalive, cond) {
    if (deleting) return Promise.resolve(null);
    if (bytes(text) >= MAX_BYTES) { tooBig[doc.name] = hash; return Promise.reject(new Error(BIG_MSG)); }
    var my = epoch;
    return writeDoc(doc.name, text, hash, keepalive, cond).then(function (w) {
        if (my !== epoch) return null;
        if (state && state.docs) { state.docs[doc.name] = { rev: w.at, hash: hash, ut: w.ut, base: baseOf(doc.name, text) }; saveState(); }
        lastDone = Date.now(); lastError = '';
        return w;
    });
}
// After a cloud copy is applied, what this device then holds counts as "in sync" (the app and the page tidy what they are
// given). The chart settings reload the page and this happens at the next start; the app document is saved by the app in
// the background, so it happens a moment later. It used to wait for the next full sync (start-up, or a return after 30 s
// away): the poll skipped the document meanwhile, and a change to the floating window made in between never went up.
var SETTLE_MS = 3000;
function settled(st) { return !st.settleAt || Date.now() - st.settleAt >= SETTLE_MS; }
function settle(doc, st, text, hash) {
    if (doc.name === 'chart' && CF._syncDirty) {
        // the copy just taken was changed by this page as it started (a default changed since it was saved, DEFAULT_CHANGES
        // in chart.js): this device's result goes up instead of counting as the cloud's
        CF._syncDirty = false;
        var s = state.docs[doc.name] = { rev: st.rev, ut: st.ut, hash: '', base: st.base };
        saveState();
        return s;
    }
    var mineNow = st.base ? baseOf(doc.name, text) : null;
    state.docs[doc.name] = { rev: st.rev, ut: st.ut, hash: hash, base: st.base && mineNow ? joinBase(st.base, mineNow) : null };
    saveState();
    lastDone = Date.now(); lastError = '';
    return null;
}
function settleSoon(doc) {
    var my = epoch;
    setTimeout(function () {
        var st = my === epoch && state && state.docs && state.docs[doc.name];
        if (st && st.settle) { var t = doc.get(); settle(doc, st, t, hashOf(t)); }
    }, SETTLE_MS);
}
// When this device's change was made, on the sync's clock. A change no poll saw being made (a value written at start-up
// before the first check, an alert the app switched off while the page was away) has no known time and counts as older
// than the cloud's: it used to count as made "now", so a phone opened after a week overwrote the week's edits from other
// devices with what it wrote at start-up (a default changed by an update).
function mineAt(st) { return st.changed ? st.changed + skew : 0; }

// one document: the cloud or this device moved since the last sync, whichever did goes to the other; if both did, they are
// joined. `quiet`: the page is hiding, so nothing that reloads it. `again`: a write refused because the cloud moved on
// meanwhile is tried once more with the newer copy.
function syncDoc(doc, quiet, again) {
    if (!state || !state.docs || deleting) return Promise.resolve();
    var text = doc.get(), hash = hashOf(text), st = state.docs[doc.name];
    if (st && st.settle) {             // the cloud copy was just applied: what this device holds now is "in sync"
        if (!settled(st)) return Promise.resolve();
        st = settle(doc, st, text, hash);
        if (!st) return Promise.resolve();
    }
    if (st && st.force) return upload(doc, text, hash);        // "새로 시작" here: whatever the cloud holds is from before
    var my = epoch;
    var retry = function (e) { if (e && e.conflict && !again && my === epoch) return syncDoc(doc, quiet, true); throw e; };
    var holds = function () { return !!doc.reloads && (quiet || sheetOpen()); };
    return readDoc(doc.name, true).then(function (meta) {
        if (my !== epoch || !state || !state.docs || deleting) return null;
        if (!st) {                     // a kind of settings this device has not synced yet (added by an update)
            if (!meta) return upload(doc, text, hash, false, NEW_DOC).catch(retry);
            state.docs[doc.name] = { rev: meta.at, hash: hash, ut: meta.ut }; saveState();
            return null;
        }
        var cloudMoved = !!meta && meta.at !== st.rev, localMoved = hash !== st.hash;
        // The version the upload when the page hides names (see writeDoc). A device whose sync state predates it (an update
        // from 1.99.82 or older), or whose last write came back without it, had none, and only a sync that found something
        // to send learnt it: until then that upload went up without a condition and overwrote other devices' edits.
        if (meta && !cloudMoved) {
            var fix = false;
            if (meta.ut && st.ut !== meta.ut) { st.ut = meta.ut; fix = true; }
            if (!localMoved && !st.base) { st.base = baseOf(doc.name, text); fix = true; }
            if (fix) saveState();
        }
        if (meta && noRoom[doc.name] === meta.at + '|' + hash) { lastError = errText({ name: 'QuotaExceededError' }); return null; }
        // the cloud already holds exactly this (another tab of this browser uploaded the same settings, or an upload whose
        // answer was lost went through): nothing to send. Both moving used to upload the same text once more.
        if (cloudMoved && meta.hash === hash) {
            state.docs[doc.name] = { rev: meta.at, hash: hash, ut: meta.ut, base: baseOf(doc.name, text) }; saveState();
            lastDone = Date.now(); lastError = ''; return null;
        }
        if (!meta) return upload(doc, text, hash, false, NEW_DOC).catch(retry);
        if (localMoved && !cloudMoved) return upload(doc, text, hash, false, { ut: meta.ut }).catch(retry);
        if (!cloudMoved) { lastDone = Date.now(); lastError = ''; return null; }
        // applying the chart settings reloads the page: never while a settings sheet is open (it closed under the finger,
        // one tap at a time), nor while the page hides. A quiet conflict with local edits still merges and uploads without reloading.
        if ((!localMoved || !quiet) && holds()) return null;
        return readDoc(doc.name).then(function (full) {
            if (my !== epoch || !full || !full.json) return null;
            if (!localMoved) return holds() ? null : applyCloud(doc, full, hash);
            return join(doc, st, text, hash, full, holds);
        }).catch(retry);
    });
}
// both moved since the last sync
function join(doc, st, text, hash, full, holds) {
    var my = epoch, mine = parse(text), theirs = parse(full.json);
    // a page left open from before another device's "새로 시작" must not bring the old settings back
    if (doc.name === 'chart' && theirs && SD.startedOverSince(theirs.ls)) return holds() ? null : applyCloud(doc, full, hash);
    var wins = mineAt(st) >= full.at;
    if (!st.base || !mine || !theirs || mine.kind !== theirs.kind || mine.v !== theirs.v) {
        // nothing kept of the last sync (state from an older version) or a copy that cannot be read: the newer one, whole
        return wins ? upload(doc, text, hash, false, { ut: full.ut }) : (holds() ? null : applyCloud(doc, full, hash));
    }
    var merged = JSON.stringify(mergeDocs(doc.name, mine, theirs, st.base, wins));
    if (merged === text) return upload(doc, text, hash, false, { ut: full.ut });
    if (merged === full.json) return holds() ? null : applyCloud(doc, full, hash);
    if (hashOf(doc.get()) !== hash) return null;           // edited here meanwhile: the next sync joins that too
    return upload(doc, merged, hashOf(merged), false, { ut: full.ut }).then(function (w) {
        if (!w || my !== epoch || !state || !state.docs) return null;
        // edited here while the joined copy was going up: applying it now would wipe that edit. The sync joins again from
        // the last agreed copy instead (the cloud has moved on to the joined one, this device has moved on too).
        if (hashOf(doc.get()) !== hash || holds()) { state.docs[doc.name] = st; saveState(); return null; }
        return applied(doc, w.at, w.ut, merged, st);
    });
}
// `was`: the hash of what this device held when the sync began. Changed since (an edit made while the cloud copy was
// downloading), the copy is not applied: it used to replace the whole of this device's settings, the new edit with them.
function applyCloud(doc, full, was) {
    if (!full || !full.json) return null;
    if (was != null && hashOf(doc.get()) !== was) return null;
    return applied(doc, full.at, full.ut, full.json);
}
// The state is written before the copy is handed over, because applying the chart settings reloads the page. A copy that
// could not be taken (storage full: sync.js puts the settings back as they were) used to stay counted as taken: what this
// device held was then "in sync", and its next edit sent that older copy over the other device's changes. The state goes
// back to what it was, so the next sync takes the copy again: once this device's settings or the cloud's have changed
// (noRoom), not at every poll, which would download the whole copy every 30 s while the storage stays full.
// `before`: the state to go back to when it is not the current one (a joined copy: its upload has written the state already).
var noRoom = {};
function applied(doc, at, ut, text, before) {
    var had = before !== undefined ? before : state && state.docs ? state.docs[doc.name] : undefined;
    if (state && state.docs) { state.docs[doc.name] = { rev: at, ut: ut, settle: true, settleAt: Date.now(), base: baseOf(doc.name, text) }; saveState(); }
    try {
        doc.set(text);                 // the chart settings reload the page here
    } catch (e) {
        if (state && state.docs) { if (had) state.docs[doc.name] = had; else delete state.docs[doc.name]; saveState(); }
        if (quotaFull(e)) { try { noRoom[doc.name] = at + '|' + hashOf(doc.get()); } catch (e2) { /* tried again next time */ } }
        throw e;
    }
    lastDone = Date.now(); lastError = '';
    if (!doc.reloads) settleSoon(doc);
    return null;
}
// The sync state another tab of this browser keeps for this account. A tab that took over a sign-in from another tab (see
// the storage listener) read the state before the other tab had made its first sync with that account, so it made a first
// sync of its own and asked again which copy to keep, after the question had been answered in the other tab. It now takes
// the other tab's, as it would on a reload.
function adopt() {
    if (!session || (state && state.uid === session.uid)) return;
    var s = lsGet(STATE_KEY);
    if (s && s.uid === session.uid && s.docs && typeof s.docs === 'object') state = s;
}
var deleting = false;
function syncAll() {
    if (busy && session && !deleting) return later();
    if (!session || busy || deleting) return Promise.resolve();
    adopt();
    if (!state || state.uid !== session.uid) return firstSync();
    var my = begin();
    // A document that failed (the floating window's refused, the chart settings too big to send) used to end the whole sync:
    // the documents after it were not looked at, so another device's chart edits waited for as long as the first one kept
    // failing. Each document is tried; only a lost connection (or a request that ran out of time) stops the rest, which
    // would only fail the same way.
    var p = Promise.resolve(), first = null;
    DOCS.forEach(function (d) {
        p = p.then(function () {
            if (first && offline(first)) return;
            return syncDoc(d).catch(function (e) { if (!first) first = e; });
        });
    });
    return p.then(function () { if (first && my === epoch) fail(first); end(my); refreshRow(); });
}
// The first time this account meets this device: nothing in the cloud means upload; otherwise the user chooses, because either
// copy could be the one they care about (a fresh install must not overwrite years of settings, nor the reverse).
function firstSync() {
    var my = begin();
    choosing = false;                  // asked again below if the two copies still differ (a closed question is "later")
    var metas = [];
    var p = Promise.resolve();
    DOCS.forEach(function (d) { p = p.then(function () { return readDoc(d.name, true).then(function (m) { metas.push({ doc: d, meta: m }); }); }); });
    return p.then(function () {
        if (my !== epoch) return;
        freshState();
        var differs = metas.filter(function (x) { return x.meta && x.meta.hash !== hashOf(x.doc.get()); });
        if (!differs.length) {
            picked = null;
            var up = Promise.resolve();
            metas.forEach(function (x) {
                var text = x.doc.get(), hash = hashOf(text);
                if (x.meta) state.docs[x.doc.name] = { rev: x.meta.at, hash: hash, ut: x.meta.ut, base: baseOf(x.doc.name, text) }; else up = up.then(function () { return upload(x.doc, text, hash); });
            });
            return up.then(function () { if (my !== epoch) return; saveState(); lastDone = Date.now(); lastError = ''; end(my); refreshRow(); });
        }
        end(my);
        lsSet(STATE_KEY, null); state = null;
        if (picked && picked.uid === session.uid) { picked.fn(metas); return; }
        chooseCopy(metas);
    }).catch(function (e) { if (my !== epoch) return; end(my); fail(e); });
}
// choosing: the question was asked and not answered yet (closed, it waits for the next full sync); choiceRow: one of its
// rows, to tell its sheet from another one
var choosing = false, choiceRow = null, picked = null;
function choiceShown() { return !!choiceRow && choiceRow.isConnected && sheetOpen(); }
// The choice, carried out. A step that failed (no connection on the way) used to leave the choice counted as made: the
// state was there, the document not yet synced counted as "in sync" when the next sync met it, so the cloud copy the user
// chose was never taken (and this device's next edit then went up over it), or this device's copy chosen never went up.
// The choice now counts once every step went through; until then this page remembers it (picked) and the next sync
// finishes it without asking again.
function carryOut(metas, fn, done) {
    var uid = session.uid;
    choosing = false; picked = { uid: uid, fn: function (m) { carryOut(m, fn, done); } };
    var my = begin();
    freshState();
    var p = Promise.resolve();
    metas.forEach(function (x) { p = p.then(function () { return my === epoch ? fn(x, my) : null; }); });
    p.then(function () {
        if (my !== epoch) return;
        picked = null; end(my); if (choiceShown()) CF.closeSheet(); CF.toast(done); refreshRow();
    }, function (e) {
        if (my !== epoch) return;
        lsSet(STATE_KEY, null); state = null;
        end(my); fail(e); if (choiceShown()) CF.toast(lastError);       // tapped just now; a retry in the background stays quiet
    });
}
// The choice belongs to the account it was asked for: signed out, or another account taken over from another tab, while it
// was on screen, it stayed up, and a tap on "이 기기 설정 쓰기" then wrote this device's settings over the other account's
// without asking that account's question (the sheet is closed when that happens; the taps check it too).
function chooseCopy(metas) {
    choosing = true;
    var uid = session.uid, mine = function () { return !busy && !!session && session.uid === uid; };
    var newest = metas.reduce(function (a, x) { return Math.max(a, x.meta ? x.meta.at : 0); }, 0);
    var when = newest ? new Date(newest - skew).toLocaleString() : '';    // on this device's clock
    var note = CF.noteRow((when ? '클라우드 설정은 ' + when + '에 저장됐어요. ' : '') + '고르지 않은 쪽은 지워져요.');
    choiceRow = note;
    CF.openSheet('이 계정에 저장된 설정이 있어요', [
        note,
        row('클라우드 설정 쓰기', '이 기기의 설정을 클라우드 내용으로 바꿔요', function () {
            if (!mine()) return;
            carryOut(metas, takeCloud, '클라우드 설정으로 바꿨어요');
        }),
        row('이 기기 설정 쓰기', '클라우드를 이 기기의 설정으로 바꿔요', function () {
            if (!mine()) return;
            carryOut(metas, keepMine, '이 기기 설정을 클라우드에 저장했어요');
        })
    ]);
}
function takeCloud(x, my) {
    if (!x.meta) return upload(x.doc, x.doc.get(), hashOf(x.doc.get()));
    return readDoc(x.doc.name).then(function (f) { return my === epoch ? applyCloud(x.doc, f) : null; });
}
function keepMine(x) { var text = x.doc.get(); return upload(x.doc, text, hashOf(text)); }
// the time of the edit, not of the poll that saw it upload: while uploads fail (offline) the poll runs every 30 s, and
// stamping each run made an edit from hours ago look newer than another device's later change
function noteEdit(st, hash) { if (st.pend !== hash) { st.pend = hash; st.changed = Date.now(); saveState(); } }
// "지금 동기화" right after an edit: that edit was made now (the poll may not have seen it yet)
function noteEdits() {
    if (!state || !state.docs) return;
    DOCS.forEach(function (d) { var st = state.docs[d.name]; if (st && !st.settle) { var h = hashOf(d.get()); if (h !== st.hash) noteEdit(st, h); } });
}
// A change on this device only needs to compare locally; the network is used when something actually changed.
function poll(flush) {
    if (busy && flush) flushLater = true;
    if (!session || busy || deleting) return;
    var away = document.hidden || (window.CF && !window.CF.active());
    adopt();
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
        var st = state.docs[d.name]; if (!st) return;
        var text = d.get(), hash = hashOf(text);
        if (st.settle) { if (!settled(st)) return; st = settle(d, st, text, hash); if (!st) return; }
        if (hash === st.hash) return;
        if (tooBig[d.name] === hash) { if (!flush && lastError !== BIG_MSG) { lastError = BIG_MSG; refreshRow(); } return; }
        noteEdit(st, hash);
        changed.push({ d: d, st: st, text: text, hash: hash });
    });
    if (!changed.length) return;
    var my = begin();
    var failed = function (c) { return function (e) { if (my !== epoch) return; if (state && state.docs && state.docs[c.d.name] === c.st) { c.st.failed = true; saveState(); } fail(e); }; };
    if (flush) {
        // one request, on condition that the cloud is still the copy this device last saw (see writeDoc); if it has moved
        // on, the two are joined, without reloading the hiding page (the rest waits for the next sync)
        Promise.all(changed.map(function (c) {
            var job = c.st.failed || (!c.st.ut && !c.st.force) ? syncDoc(c.d, true) : upload(c.d, c.text, c.hash, bytes(c.text) < 40000, { ut: c.st.ut }).catch(function (e) {
                if (e && e.conflict && my === epoch) return syncDoc(c.d, true, true);
                throw e;
            });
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
    var ls; try { ls = typeof localStorage !== 'undefined' ? localStorage : null; } catch (err) { ls = null; }
    if (!ls || e.storageArea !== ls || (e.key != null && e.key !== SESSION_KEY)) return;
    var next = lsGet(SESSION_KEY);
    if (!(next && next.uid && next.refresh)) next = null;
    if (next && session && next.uid === session.uid) { session.refresh = next.refresh; session.email = next.email || session.email; return; }
    if (!next && !session) return;
    var shown = !!(statusRow && statusRow.isConnected) || (!session && sheetOpen() && !!document.querySelector('#sheet .gbtn'));
    var asked = choiceShown();                                         // the choice of copy, for the account that is going
    var reauth = !!(afterSignIn && afterSignIn.fn === deleteAccount && sheetOpen());
    drop();                                                            // the other tab has written cfauth and cfsync already
    if (next) { session = next; state = lsGet(STATE_KEY); pollOn(); }
    if (shown || reauth) reopen(); else if (asked) CF.closeSheet();
});
document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); poll(true); return; }
    if (hiddenAt && Date.now() - hiddenAt > RECHECK_HIDDEN_MS) syncAll();
});
window.addEventListener('online', function () {
    if (session && !document.hidden && !choosing && !deleting && (lastError || !lastDone || !state || state.uid !== session.uid)) syncAll();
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
    CF.toast((session.email ? session.email + ' · ' : '') + '로그인했어요');
    // the sheet shows the signed-in rows whether or not the first sync worked (they show its error); only the choice of copy stays up
    syncAll().then(function () { if (!choosing) reopen(); });
}
function signInFailed(e) {
    afterSignIn = null; deleting = false;
    if (offline(e)) { CF.toast('인터넷에 연결되지 않아 로그인하지 못했어요'); return; }
    // the app's and our own reasons are Korean; the server's codes (INVALID_IDP_RESPONSE, HTTP 500) mean nothing to a reader
    var m = e && e.message || '';
    if (!/[가-힣]/.test(m)) { console.warn('sign-in', m); m = 'Google 로그인에 실패했어요'; }
    CF.toast(m);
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
            CF.toast(navigator.onLine === false ? '인터넷에 연결되지 않아 로그인하지 못했어요' : 'Google 로그인을 불러오지 못했어요');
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
    CF.toast('로그아웃했어요. 이 기기의 설정은 그대로 남아요');
    reopen();
}

// ---- deleting the account: the documents, then the sign-in itself ---------------------------------------------------
var deleteBusy = false;
function deleteAccount() {
    if (!session || deleteBusy) return Promise.resolve();
    deleting = true; deleteBusy = true;
    var my = epoch, targetUid = session.uid;
    function guard() { if (my !== epoch || !session || session.uid !== targetUid) throw new Error('STALE_DELETE'); }
    var p = writesDone();
    // the sign-in goes last: without it nobody could reach documents that failed to delete
    ['app', 'chart'].forEach(function (n) {
        p = p.then(function () {
            guard();
            return api(docUrl(n), { method: 'DELETE' }).then(function (r) { if (!r.ok && r.status !== 404) throw new Error('DOC_DELETE ' + r.status); });
        });
    });
    return p.then(function () { guard(); return token(); }).then(function (t) {
        guard();
        return json(AUTH + 'delete?key=' + API_KEY, { idToken: t });
    }).then(function () {
        guard();
        deleting = false; deleteBusy = false;
        forget();
        if (isApp && typeof B.googleSignOut === 'function') { try { B.googleSignOut(''); } catch (e) { /* gone anyway */ } }
        CF.toast('계정을 삭제했어요. 이 기기의 설정은 그대로 남아요');
        reopen();
    }, function (e) {
        deleteBusy = false;
        if (my !== epoch || (e && e.message === 'STALE_DELETE')) return;
        // Google wants a recent sign-in for this. The cloud settings are already gone; sign in once more to finish.
        if (!/CREDENTIAL_TOO_OLD|TOKEN_EXPIRED/.test(e.message || '')) { deleting = false; CF.toast('삭제하지 못했어요. 잠시 후 다시 시도해 주세요'); return; }
        var wait = { uid: targetUid, fn: deleteAccount };
        if (isApp) { afterSignIn = wait; CF.toast('본인 확인을 위해 다시 로그인해 주세요'); appSignIn(); return; }
        // opening the sheet finishes the one it replaces (this same sheet, after a second refusal): what waits is set after it
        CF.openSheet('본인 확인이 필요해요', [CF.noteRow('클라우드 설정은 삭제했어요. 계정까지 지우려면 Google로 한 번 더 로그인해 주세요.'), webButton()], null, function () { afterSignIn = null; deleting = false; reopen(); });
        afterSignIn = wait;
        if (CF._sheets && CF._sheets.setOnClose) CF._sheets.setOnClose(function () {
            if (afterSignIn && afterSignIn.fn === deleteAccount) { afterSignIn = null; deleting = false; }
        });
    });
}
function confirmDelete() {
    if (!session) { reopen(); return; }
    var delBtn = row('계정 삭제', '', function () {
        if (deleteBusy) return;
        delBtn.querySelector('.rt').textContent = '삭제 중…';
        deleteAccount().then(function () { if (delBtn.isConnected) delBtn.querySelector('.rt').textContent = '계정 삭제'; });
    });
    delBtn.classList.add('down');
    var ch = delBtn.querySelector('.chev'); if (ch) ch.remove();
    CF.openSheet('계정을 삭제할까요?', [
        CF.noteRow(session.email + ' 계정과 클라우드에 저장된 설정이 영구히 삭제돼요. 이 기기의 설정은 그대로 남아요.'),
        delBtn,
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
        statusRow = row('지금 동기화', statusText(), function () { noteEdits(); syncAll().then(function () { if (!choosing) CF.toast(lastError || '동기화했어요'); }); });
        var delRow = row('계정 삭제', '', confirmDelete); delRow.classList.add('down');
        return [
            CF.sectionTitle('Google 계정 · ' + session.email),
            statusRow,
            row('로그아웃', '', signOut),
            delRow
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
