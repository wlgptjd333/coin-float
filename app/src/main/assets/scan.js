(function () {
'use strict';
// =====================================================================================================
// Coin scanner: which of the most traded Binance USD-M coins show one of the 7-year measured signals right now.
// It runs edge.js (the briefing's edge meter: only rules with n >= 30 whose mean stayed positive after a 0.10 %
// round-trip fee in both halves, 2020-2023 and 2023-2026, on 8 large coins) over each coin's 4h / 12h / 1d candles.
// Nothing else is listed: chart patterns, divergences, funding or long/short extremes showed no edge in the backtests
// (tools/backtest/results-*.txt), so they are not offered as "signals".
// Cost: only while its sheet is open, never in the background. The first scan of a coin takes 498 closed candles per
// timeframe (about 30 KB compressed each), kept in IndexedDB (cf_scan, never synced); every later scan asks only for
// the candles since then (usually 1-2), so a rescan of 50 coins is about 150 tiny requests. Results stay for 3 minutes.
// =====================================================================================================
var CF = window.CF, E = window.CF_EDGE;
if (!CF || !E) return;
var FAPI = 'https://fapi.binance.com', H = 3600000;
var KEEP = 498;                       // closed candles kept per coin and timeframe (q + EMA200 warm-up; limit 499 = weight 2)
var FRESH = 3 * 60000;                // a scan younger than this is shown again without asking the exchange
var UNI_TTL = 60 * 60000;             // the coin list (24h turnover ranking) is asked once an hour at most
var STEP = { '4h': 4 * H, '12h': 12 * H, '1d': 24 * H };
var VERIFIED = { BTC: 1, ETH: 1, SOL: 1, BNB: 1, XRP: 1, DOGE: 1, ADA: 1, LINK: 1 };      // the backtest's 8 coins
var STABLE = /^(USDC|FDUSD|BUSD|TUSD|USDP|DAI|USDE|PYUSD|EUR|USD1|XUSD|BFUSD)USDT$/;
var TITLE = '코인 스캐너';

CF.defineSettings('scan', {
    title: '코인 스캐너 설정', onChange: function () { SC.at = 0; SC.uniAt = 0; },   // the next opening scans again
    fields: [
        { k: 'n', t: 'sel', label: '훑을 코인', def: '50', opts: [['30', '거래대금 상위 30'], ['50', '상위 50'], ['100', '상위 100']] },
        { k: 'form', t: 'bool', label: '마감 전 봉도 보기 (조건이 다 맞고 봉이 절반 넘게 지남)', def: true },
        { t: 'note', label: '열어 둔 동안에만 받아요. 코인마다 처음 한 번은 4시간봉 · 12시간봉 · 일봉 498개씩(코인당 약 100 KB), 그다음부터는 새로 닫힌 봉만 받아요. 받은 캔들은 이 기기에만 보관해요(코인 100개면 약 8 MB).' }
    ]
});
function cfg() { return CF.S('scan'); }

var SC = { gen: 0, running: false, at: 0, done: 0, total: 0, hits: [], forming: [], failed: 0, uni: null, uniAt: 0, err: '', bytes: 0, reqs: 0, timer: 0 };

function getJson(url) {
    SC.reqs++;
    return new Promise(function (res, rej) {
        var t = setTimeout(function () { rej(new Error('timeout')); }, 20000);
        fetch(url).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.text();
        }).then(function (s) { clearTimeout(t); SC.bytes += s.length; res(JSON.parse(s)); }, function (e) { clearTimeout(t); rej(e); });
    });
}

// ---- IndexedDB: closed candles per coin and timeframe, as one Float64Array of t, o, h, l, c, v, takerBuy -----------
var F = 7, dbP = null;
function db() {
    if (dbP) return dbP;
    dbP = new Promise(function (res, rej) {
        if (!window.indexedDB) { rej(new Error('no indexedDB')); return; }
        var r = indexedDB.open('cf_scan', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('k'); };
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error); };
    });
    return dbP;
}
function dbGet(key) {
    return db().then(function (d) {
        return new Promise(function (res) {
            var q = d.transaction('k').objectStore('k').get(key);
            q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); };
        });
    }).catch(function () { return null; });
}
function dbPut(key, val) { db().then(function (d) { d.transaction('k', 'readwrite').objectStore('k').put(val, key); }).catch(function () { /* no storage */ }); }
// drop the candles of coins that left the list (the store never grows past the coins scanned last)
function dbPrune(keep) {
    db().then(function (d) {
        var st = d.transaction('k', 'readwrite').objectStore('k'), q = st.openKeyCursor();
        q.onsuccess = function () {
            var c = q.result; if (!c) return;
            var sym = String(c.key).split('|')[0];
            if (sym.charAt(0) !== '_' && !keep[sym]) st.delete(c.key);
            c.continue();
        };
    }).catch(function () { /* no storage */ });
}
function pack(rows) {
    var a = new Float64Array(rows.length * F);
    for (var i = 0, o = 0; i < rows.length; i++, o += F) { var r = rows[i]; a[o] = r[0]; a[o + 1] = r[1]; a[o + 2] = r[2]; a[o + 3] = r[3]; a[o + 4] = r[4]; a[o + 5] = r[5]; a[o + 6] = r[6]; }
    return a;
}
function unpack(a) {
    var out = new Array(a.length / F);
    for (var i = 0, o = 0; i < out.length; i++, o += F) out[i] = [a[o], a[o + 1], a[o + 2], a[o + 3], a[o + 4], a[o + 5], a[o + 6]];
    return out;
}
// an exchange row -> [t, o, h, l, c, v, takerBuy] and its close time
function parse(k) { return [+k[0], +k[1], +k[2], +k[3], +k[4], +k[5], +k[9]]; }
// cached closed rows + the exchange's newest rows -> closed rows (at most KEEP) and the forming one, or null on a gap
function merge(cached, raw, now, step) {
    var closed = [], forming = null, i;
    for (i = 0; i < raw.length; i++) {
        if (+raw[i][6] >= now) { forming = parse(raw[i]); break; }
        closed.push(parse(raw[i]));
    }
    var base = cached || [];
    if (closed.length && base.length) {
        var first = closed[0][0], keep = [];
        for (i = 0; i < base.length && base[i][0] < first; i++) keep.push(base[i]);
        if (keep.length && keep[keep.length - 1][0] + step !== first) return null;      // a hole: ask for everything again
        base = keep.concat(closed);
    } else if (closed.length) base = closed;
    if (base.length > KEEP) base = base.slice(base.length - KEEP);
    return { closed: base, forming: forming };
}
// rows as edge.js reads them (Binance kline layout: openTime, o, h, l, c, v, closeTime, -, -, takerBuy)
function asKlines(m, step) {
    var out = m.closed.map(function (r) { return [r[0], r[1], r[2], r[3], r[4], r[5], r[0] + step - 1, 0, 0, r[6]]; });
    if (m.forming) { var f = m.forming; out.push([f[0], f[1], f[2], f[3], f[4], f[5], f[0] + step - 1, 0, 0, f[6]]); }
    return out;
}
// one coin and timeframe: the stored candles topped up with what is new (a full 499 only the first time or after a gap)
function candles(sym, tf, now) {
    var step = STEP[tf], key = sym + '|' + tf;
    return dbGet(key).then(function (rec) {
        var cached = rec && rec.a ? unpack(rec.a) : null, last = cached && cached.length ? cached[cached.length - 1][0] : 0;
        var need = last ? Math.floor((now - last) / step) + 1 : 0;
        var full = !last || need > 400 || (cached.length < KEEP - 5 && !rec.whole);   // whole: a young coin's entire history
        var url = FAPI + '/fapi/v1/klines?symbol=' + sym + '&interval=' + tf + '&limit=' + (full ? KEEP + 1 : Math.max(2, need + 1));
        return getJson(url).then(function (raw) {
            if (!Array.isArray(raw)) throw new Error('bad answer');
            var m = merge(full ? null : cached, raw, now, step);
            if (!m && !full) return getJson(FAPI + '/fapi/v1/klines?symbol=' + sym + '&interval=' + tf + '&limit=' + (KEEP + 1)).then(function (raw2) {
                var m2 = merge(null, raw2, now, step); dbPut(key, { a: pack(m2.closed) }); return asKlines(m2, step);
            });
            var lastNew = m.closed.length ? m.closed[m.closed.length - 1][0] : 0;
            var whole = full ? raw.length < KEEP + 1 : !!(rec && rec.whole);
            if (lastNew !== last || full) dbPut(key, { a: pack(m.closed), whole: whole && m.closed.length < KEEP });
            return asKlines(m, step);
        });
    });
}

// ---- the coin list: the most traded USDT perpetuals over 24 h ------------------------------------------------------
function universe(n, now) {
    if (SC.uni && now - SC.uniAt < UNI_TTL && SC.uni.length >= n) return Promise.resolve(SC.uni.slice(0, n));
    return getJson(FAPI + '/fapi/v1/ticker/24hr').then(function (rows) {
        var list = (Array.isArray(rows) ? rows : []).filter(function (r) {
            return /^[A-Z0-9]+USDT$/.test(r.symbol) && !STABLE.test(r.symbol) && +r.quoteVolume > 0 && (!r.closeTime || +r.closeTime > now - 2 * H);
        }).sort(function (a, b) { return +b.quoteVolume - +a.quoteVolume; }).map(function (r) {
            return { sym: r.symbol, chg: +r.priceChangePercent, qv: +r.quoteVolume };
        });
        SC.uni = list.slice(0, 100); SC.uniAt = now;
        return SC.uni.slice(0, n);
    });
}

// ---- one coin through the edge meter -----------------------------------------------------------------------------
function baseOf(sym) { return sym.replace(/USDT$/, ''); }
function famsOf(list) { var seen = {}; return list.filter(function (x) { if (seen[x.fam]) return false; seen[x.fam] = 1; return true; }); }
function readCoin(c, kl, now) {
    var ed = E.evaluate(kl, now), base = baseOf(c.sym), px = null;
    if (kl['4h'] && kl['4h'].length) px = +kl['4h'][kl['4h'].length - 1][4];
    var hits = famsOf(ed.hits.filter(function (h) { return !h.done; })).map(function (h) {
        return { sym: c.sym, base: base, ok: !!VERIFIED[base], tf: h.tf, k: h.k, name: h.name, dir: h.dir, barsAgo: h.barsAgo, t: h.t, close: h.close,
                 since: px && h.close ? (px / h.close - 1) * 100 * h.dir : null, s: h.s, tp: h.tp, sl: h.sl };
    });
    var forming = famsOf(ed.forming.filter(function (f) { return f.met === f.total && f.frac >= 0.5 && f.conf; })).map(function (f) {
        return { sym: c.sym, base: base, ok: !!VERIFIED[base], tf: f.tf, k: f.k, name: f.name, dir: f.dir, frac: f.frac, p: f.conf.p, s: f.s };
    });
    return { hits: hits, forming: forming };
}
function sortAll() {
    SC.hits.sort(function (a, b) { return a.barsAgo - b.barsAgo || b.s.a - a.s.a || (b.ok ? 1 : 0) - (a.ok ? 1 : 0); });
    SC.forming.sort(function (a, b) { return b.p - a.p || b.s.a - a.s.a; });
}

// ---- the scan ------------------------------------------------------------------------------------------------------
function live() { return isOpen() && !document.hidden; }
function run(force) {
    var now = Date.now();
    if (SC.running) return;
    if (!force && SC.at && now - SC.at < FRESH && SC.done === SC.total) { render(); return; }
    var gen = ++SC.gen, n = +cfg().n || 50;
    SC.running = true; SC.err = ''; SC.done = 0; SC.failed = 0; SC.bytes = 0; SC.reqs = 0;
    var hits = [], forming = [];
    render();
    universe(n, now).then(function (coins) {
        if (gen !== SC.gen) return;
        SC.total = coins.length;
        var keep = {}; coins.forEach(function (c) { keep[c.sym] = 1; });
        var i = 0, inFlight = 0, LIMIT = 3;
        return new Promise(function (resolve) {
            function next() {
                if (gen !== SC.gen) { resolve(); return; }
                if (!live()) { if (!inFlight) resolve(); return; }          // closed or hidden: what is stored stays
                while (inFlight < LIMIT && i < coins.length) one(coins[i++]);
                if (!inFlight && i >= coins.length) resolve();
            }
            function one(c) {
                inFlight++;
                var kl = {};
                Promise.all(E.TFS.map(function (tf) {
                    return candles(c.sym, tf, now).then(function (k) { kl[tf] = k; }, function () { kl[tf] = null; });
                })).then(function () {
                    if (gen !== SC.gen) return;
                    if (!kl['4h']) SC.failed++;
                    else { try { var r = readCoin(c, kl, now); hits = hits.concat(r.hits); forming = forming.concat(r.forming); } catch (e) { SC.failed++; } }
                }).then(function () {
                    inFlight--; SC.done++;
                    if (gen === SC.gen) { SC.hits = hits; SC.forming = forming; sortAll(); renderSoon(); }
                    next();
                });
            }
            next();
        }).then(function () {
            if (gen !== SC.gen) return;
            if (SC.done === SC.total) { SC.at = now; dbPrune(keep); }
        });
    }).catch(function (e) { if (gen === SC.gen) SC.err = String(e && e.message || e); }).then(function () {
        if (gen !== SC.gen) return;
        SC.running = false; render();
    });
}

// ---- the sheet -----------------------------------------------------------------------------------------------------
function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function pct(v, d) { return (v >= 0 ? '+' : '') + v.toFixed(d == null ? 1 : d) + '%'; }
function isOpen() {
    var bg = document.getElementById('sheet_bg'), h = document.querySelector('#sheet h3 span');
    return !!(bg && bg.classList.contains('show') && h && h.textContent.indexOf(TITLE) === 0);
}
function statLine(s, tf) {
    var c = E.TF[tf];
    return c.mL + ' 뒤 플러스 ' + Math.round(s.w) + '% · 평균 ' + pct(s.m, 2) + ' · ±1ATR 목표 먼저 ' + Math.round(s.a) + '% · ' + s.n + '건';
}
function pick(sym, tf) {
    CF.closeSheet && CF.closeSheet();
    if (CF.pickSymbol) CF.pickSymbol(sym, tf); else if (window.loadSymbol) window.loadSymbol(sym, null, tf);
}
function hitRow(h) {
    var b = el('div', 'row-opt nav'); b.setAttribute('role', 'button');
    var when = h.barsAgo ? h.barsAgo + '봉 전' : '방금 마감';
    var since = h.since == null ? '' : ' · 신호 뒤 <span class="' + (h.since >= 0 ? 'up' : 'down') + '">' + pct(h.since) + '</span>';
    b.innerHTML = '<span><b>' + esc(h.base) + '</b> · ' + esc(E.TF[h.tf].name + ' ' + h.name) + '<small>' + esc(statLine(h.s, h.tf)) +
        (h.ok ? '' : ' · 검증 밖 코인') + '</small></span><span class="rv">' + (h.dir > 0 ? '롱' : '숏') + ' · ' + when + since + '</span><span class="chev" aria-hidden="true"></span>';
    b.onclick = function () { pick(h.sym, h.tf); };
    return b;
}
function formRow(f) {
    var b = el('div', 'row-opt nav'); b.setAttribute('role', 'button');
    b.innerHTML = '<span><b>' + esc(f.base) + '</b> · ' + esc(E.TF[f.tf].name + ' ' + f.name) + '<small>' + esc('봉 ' + Math.round(f.frac * 100) + '% 지남 · 이대로 마감할 확률 ' + Math.round(f.p) + '% · 마감하면 ' + statLine(f.s, f.tf)) +
        (f.ok ? '' : ' · 검증 밖 코인') + '</small></span><span class="rv">' + (f.dir > 0 ? '롱' : '숏') + '</span><span class="chev" aria-hidden="true"></span>';
    b.onclick = function () { pick(f.sym, f.tf); };
    return b;
}
var rTimer = 0;
function renderSoon() { if (!rTimer) rTimer = setTimeout(function () { rTimer = 0; render(); }, 400); }
function render() {
    if (!isOpen() && SC.gen) return;
    var rows = [], c = cfg();
    var head = SC.running ? '훑는 중 ' + SC.done + ' / ' + (SC.total || '…') + '개' :
        SC.err ? '코인 목록을 받지 못했어요. 네트워크를 확인하고 다시 스캔해 주세요.' :
        SC.at ? '거래대금 상위 ' + SC.total + '개 · ' + new Date(SC.at).toTimeString().slice(0, 5) + '에 훑음' + (SC.failed ? ' · ' + SC.failed + '개는 받지 못함' : '') : '';
    rows.push(el('div', 'note', esc(head)));
    rows.push(el('div', 'note', '7년(2020~2026) 바이낸스 선물 8개 코인에서 수수료를 빼고도 앞 · 뒤 기간 모두 플러스였던 신호만 찾아요. 그 8개(BTC · ETH · SOL · BNB · XRP · DOGE · ADA · LINK) 밖의 코인은 검증 밖이에요. 확률이지 보장이 아니에요.'));
    rows.push(el('div', 'note', '<b>지금 뜬 신호 ' + SC.hits.length + '</b>'));
    if (SC.hits.length) SC.hits.forEach(function (h) { rows.push(hitRow(h)); });
    else if (!SC.running) rows.push(el('div', 'note', '지금 조건에 맞는 코인이 없어요. 신호는 봉이 닫힐 때만 바뀌어요(4시간봉은 하루 6번).'));
    if (c.form) {
        rows.push(el('div', 'note', '<b>봉 마감 전 ' + SC.forming.length + '</b> · 조건이 다 맞았지만 아직 봉이 안 닫힘'));
        SC.forming.forEach(function (f) { rows.push(formRow(f)); });
    }
    var again = el('button', 'reset', SC.running ? '훑는 중…' : '다시 스캔');
    again.onclick = function () { if (!SC.running) run(true); };
    rows.push(again);
    rows.push(CF.navRow('설정', '상위 ' + c.n + '개', function () { CF.openSettings('scan'); }));
    CF.openSheet(TITLE, rows);
}
function open() {
    var net = navigator.connection;
    CF.openSheet(TITLE, [el('div', 'note', '불러오는 중…')]);
    if (net && net.saveData && !SC.at) { CF.toast('데이터 절약 모드예요. 상위 30개만 훑을게요'); if (+cfg().n > 30) CF.setCfg('scan', 'n', '30'); }
    run(false);
}
CF.openScan = open;
window.__scan = { SC: SC, merge: merge, asKlines: asKlines, readCoin: readCoin, universe: universe, run: run, STEP: STEP, KEEP: KEEP };
})();
