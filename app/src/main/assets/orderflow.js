// Order flow built from individual trades: a trade engine (every Binance USDⓈ-M aggTrade, live and back-filled, binned
// per minute and price tick, kept on the phone in IndexedDB) and the footprint chart drawn from it. Binance aggTrade
// ids are consecutive, so the engine knows exactly which trades it has: a reconnect gap or the hours before the app
// was opened are fetched again and nothing is counted twice.
(function () {
'use strict';
var CF = window.CF, FL = window.__flow;
if (!CF || !FL) return;
var chart = CF.chart, streams = CF.streams, LS = CF.LS;
var FAPI = 'https://fapi.binance.com';
function UP() { return CF.C.up; }
function DOWN() { return CF.C.down; }
var CLEAR = 'rgba(0,0,0,0)';
var NICE = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000];

// =====================================================================================================
// Trade engine
// =====================================================================================================
var REQ_GAP_MS = 1200;           // history requests: one per 1.2 s = 1,000 of the 2,400 weight Binance allows per minute
var KEEP_DB_H = 48;              // minutes kept on the phone
var SAVE_MS = 20000;
var E = {
    users: 0, sym: null, tick: 0, gen: 0,
    min: new Map(),              // minute start (s) -> { ver, src: { bn: { b: Map(tickIdx -> qty), s: Map, bq, sq } } }
    lo: Infinity, hi: -Infinity, // the first and last minute held
    ver: 0,
    cov: [],                     // Binance aggTrade id ranges we hold completely: { a0, a1, t0, t1 (ms) }
    liveFirst: 0, liveLast: 0,
    dirty: new Set(), saveT: 0, handler: null,
    bf: { q: [], busy: false, timer: 0, done: 0, total: 0, pauseUntil: 0 },
    listeners: []                // fn(trade) for live consumers (tape, signals)
};
function minuteOf(T) { return Math.floor(T / 60000) * 60; }
// The engine holds a few hours of minutes (E.lo .. E.hi, minute starts in s). The per-candle walks below went over every
// minute of the candle: on a daily, weekly or monthly chart zoomed in far enough for the footprint, 1,440 to 43,200
// lookups per candle on screen, twice per repaint, and a footprint repaints with every trade. They now walk only the
// minutes the engine can hold.
function minNew(mt) { var m = { ver: 0, src: {} }; E.min.set(mt, m); if (mt < E.lo) E.lo = mt; if (mt > E.hi) E.hi = mt; return m; }
function minFrom(t0) { return Math.max(t0 - (t0 % 60), E.lo); }
function minTo(t1) { return Math.min(t1, E.hi + 60); }
// ---- order sizes: who is trading, not only how much ----------------------------------------------------------------------
// One market order that walks the book arrives as several aggTrades with the same timestamp and side; they are put back
// together and the order's dollar size picks its class. Per minute and class: taker buys and sells in dollars
// (m.sz[2 * class] = buys, [2 * class + 1] = sells). Binance only: the other exchanges' trades carry other id schemes.
var SIZE_EDGES = [1e3, 1e4, 1e5, 1e6];           // < $1K | $1K-10K | $10K-100K | $100K-1M | $1M+
var sizeChan = {}, sizeT = null;                 // 'l' live, 'h' history: the order being put together
function sizeClass(usd) { for (var i = 0; i < SIZE_EDGES.length; i++) if (usd < SIZE_EDGES[i]) return i; return SIZE_EDGES.length; }
function sizeFlush(chan) {
    var p = sizeChan[chan]; if (!p) return;
    sizeChan[chan] = null;
    var mt = minuteOf(p.T), m = E.min.get(mt) || minNew(mt);
    if (!m.sz) m.sz = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    m.sz[2 * sizeClass(p.usd) + (p.buy ? 0 : 1)] += p.usd;
    m.ver++; E.szVer = (E.szVer || 0) + 1; E.dirty.add(mt);
    if (chan === 'l' && typeof saveSoon === 'function' && (!E.bf || !E.bf.busy)) saveSoon();
}
function sizeFeed(chan, T, price, qty, buy) {
    var p = sizeChan[chan];
    if (p && p.T === T && p.buy === buy) { p.usd += price * qty; return; }
    if (p) sizeFlush(chan);
    sizeChan[chan] = { T: T, buy: buy, usd: price * qty };
    if (chan === 'l') (sizeT || (sizeT = CF.orderTimer(500, function () { sizeFlush('l'); }))).begin();   // the last order closes 0.5 s on
}
// dollars per class over [t0, t1) seconds: [buy0, sell0, buy1, sell1 ...], or null when no minute of it is held
function sizes(t0, t1) {
    var out = null;
    for (var mt = minFrom(t0), end = minTo(t1); mt < end; mt += 60) {
        var m = E.min.get(mt); if (!m || !m.sz) continue;
        if (!out) out = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        for (var i = 0; i < 10; i++) out[i] += m.sz[i];
    }
    return out;
}
function addTrade(src, T, price, qty, buy) {
    var mt = minuteOf(T), m = E.min.get(mt) || minNew(mt);
    var s = m.src[src] || (m.src[src] = { b: new Map(), s: new Map(), bq: 0, sq: 0 });
    var k = Math.round(price / E.tick), map = buy ? s.b : s.s;
    map.set(k, (map.get(k) || 0) + qty);
    if (buy) s.bq += qty; else s.sq += qty;
    m.ver++; E.ver++;
    E.dirty.add(mt);
    if (typeof saveSoon === 'function' && (!E.bf || !E.bf.busy)) saveSoon();
    if (fp.active) fp.touch.add(mt);       // the footprint re-checks only these minutes' candles
}
// id ranges: merge a new complete range into the sorted list
function addCov(a0, a1, t0, t1) {
    var list = E.cov.concat([{ a0: a0, a1: a1, t0: t0, t1: t1 }]).sort(function (x, y) { return x.a0 - y.a0; }), out = [];
    list.forEach(function (r) {
        var p = out[out.length - 1];
        if (p && r.a0 <= p.a1 + 1) { if (r.a1 > p.a1) { p.a1 = r.a1; p.t1 = Math.max(p.t1, r.t1); } p.t0 = Math.min(p.t0, r.t0); }
        else out.push({ a0: r.a0, a1: r.a1, t0: r.t0, t1: r.t1 });
    });
    E.cov = out;
    E.liveR = null;
    if (E.liveLast) out.forEach(function (r) { if (r.a0 <= E.liveLast && r.a1 >= E.liveLast) E.liveR = r; });
}
function isCovered(id) {
    for (var i = 0; i < E.cov.length; i++) {
        var r = E.cov[i];
        if (id >= r.a0 && id <= r.a1) return true;
        if (r.a0 > id) break;
    }
    return false;
}
// share of [t0, t1) (ms) that the held ranges cover; the live range runs up to now
function coverOf(t0, t1) {
    var now = Date.now(), end = Math.min(t1, now), floor = memFrom() * 1000, got = 0;
    if (end <= t0) return 1;
    E.cov.forEach(function (r) {
        var r1 = r.a1 === E.liveLast && E.liveLast ? now : r.t1;
        var a = Math.max(t0, r.t0, floor), b = Math.min(end, r1);
        if (b > a) got += b - a;
    });
    return Math.min(1, got / (end - t0));
}

// ---- live ------------------------------------------------------------------------------------------------------------
function onAgg(d) {
    if (!d || d.s !== E.sym) return;
    var id = d.a, T = d.T, price = +d.p, qty = +d.q, buy = !d.m;      // m = buyer is the maker → a sell
    if (E.liveLast && id <= E.liveLast) return;
    if (!E.liveFirst) { E.liveFirst = id; if (E.histUsers) startHistory(id); }
    else if (id !== E.liveLast + 1 && E.histUsers !== 0) {               // a gap (reconnect, dropped frames): fetch it again
        queueIds(E.liveLast + 1, id - 1);
    }
    addTrade('bn', T, price, qty, buy); sizeFeed('l', T, price, qty, buy);
    if (E.liveR && E.liveR.a1 === id - 1) { E.liveR.a1 = id; E.liveR.t1 = T; }       // the usual case: extend the live range
    else { E.liveLast = id; addCov(id, id, T, T); }
    E.liveLast = id;
    for (var i = 0; i < E.listeners.length; i++) { try { E.listeners[i]({ src: 'bn', T: T, p: price, q: qty, buy: buy }); } catch (e) { console.error(e); } }
    // the chart pane shows trades only as footprint cells (zoomed in) and in the volume profile (when trades is on): with
    // the engine running for the DOM ladder, whale CVD or zoomed-out footprint, avoid repainting the pane 4x/s for nothing
    if (fp.active) CF.redraw();
    else if (CF.ind.vp && CF.S('vp').trades) {
        var nowVp = Date.now();
        if (!E.vpRedrawAt || nowVp - E.vpRedrawAt >= 1500) { E.vpRedrawAt = nowVp; CF.redraw(); }
    }
}

// ---- history (newest first, throttled) ---------------------------------------------------------------------------------
function queueIds(a, b) {
    if (b < a) return;
    E.bf.total += b - a + 1;
    for (var x = b; x >= a; x -= 1000) E.bf.q.push({ from: Math.max(a, x - 999), to: x });
    E.bf.q.sort(function (p, q) { return q.to - p.to; });
    pump();
}
function getJson(url) {
    return CF.fetch(url, null, function (r) {
        var w = +r.headers.get('x-mbx-used-weight-1m');
        if (w > 1800) E.bf.pauseUntil = Date.now() + 15000;               // leave room for the chart's own requests
        if (r.status === 429 || r.status === 418) { E.bf.pauseUntil = Date.now() + 60000; var re = new Error('rate ' + r.status); re.status = r.status; throw re; }
        if (!r.ok) { var he = new Error('HTTP ' + r.status); he.status = r.status; throw he; }
        return r.json();
    });
}
function pump() {
    var bf = E.bf;
    if (bf.busy || bf.timer || !bf.q.length || !E.users || E.histUsers === 0) return;
    var wait = Math.max(0, (bf.last || 0) + REQ_GAP_MS - Date.now(), bf.pauseUntil - Date.now(), CF.netWait(FAPI));   // Binance's ban (429/418) first
    bf.timer = setTimeout(function () {
        bf.timer = 0;
        if (!E.users || E.histUsers === 0) return;
        var job = bf.q.shift(); if (!job) return;
        bf.busy = true; bf.cur = job; bf.last = Date.now();
        var gen = E.gen, hgen = E.histGen || 0, sym = E.sym;
        getJson(FAPI + '/fapi/v1/aggTrades?symbol=' + sym + '&fromId=' + job.from + '&limit=' + Math.min(1000, job.to - job.from + 1)).then(function (rows) {
            if (gen !== E.gen || hgen !== (E.histGen || 0) || E.histUsers === 0 || !Array.isArray(rows)) return;
            var t0 = Infinity, t1 = -Infinity, n = 0;
            rows.forEach(function (d) {
                if (d.a < job.from || d.a > job.to || isCovered(d.a)) return;
                addTrade('bn', d.T, +d.p, +d.q, !d.m); sizeFeed('h', d.T, +d.p, +d.q, !d.m); n++;
                if (d.T < t0) t0 = d.T; if (d.T > t1) t1 = d.T;
            });
            sizeFlush('h');
            if (n) addCov(job.from, job.to, t0, t1);
            bf.done += job.to - job.from + 1;
            // this answer already reaches back past the history window: every older job holds only trades that prune()
            // drops at once. A gap of hours (the chart left open in the background, then shown again) used to queue
            // all of it, thousands of requests over most of an hour, newest first, for trades thrown away.
            if (rows.length && +rows[0].T < histFloor()) dropOlder(job.from);
            CF.redraw(); CF.scheduleLegend();
        }).catch(function (err) {
            if (gen === E.gen && hgen === (E.histGen || 0) && E.histUsers !== 0) {
                if (err && err.status === 451) { bf.q = []; bf.done = bf.total = 0; return; }
                if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                    bf.q.push(job); bf.q.sort(function (p, q) { return q.to - p.to; });
                    bf.pauseUntil = Math.max(bf.pauseUntil, Date.now() + 30000);
                    return;
                }
                job.tries = (job.tries || 0) + 1;
                if (job.tries <= 5) {
                    bf.q.push(job); bf.q.sort(function (p, q) { return q.to - p.to; });
                    bf.pauseUntil = Math.max(bf.pauseUntil, Date.now() + 5000 * Math.min(4, job.tries));
                } else {
                    bf.done += job.to - job.from + 1;
                }
            }
        }).then(function () {
            if (gen !== E.gen || hgen !== (E.histGen || 0)) return;
            bf.busy = false; bf.cur = null;
            if (E.histUsers !== 0) { if (!bf.q.length) { bf.done = bf.total = 0; saveSoon(); CF.scheduleLegend(); } pump(); }
        });
    }, wait);
}
function histHours() { return +CF.S('fp').hist || 4; }
// the oldest trade time (ms) worth fetching: the footprint's history window (memFrom keeps an hour more for slack)
function histFloor() { return Date.now() - histHours() * 3600000; }
// forget the queued history jobs that end before id `below` (ids rise with time: they are all older)
function dropOlder(below) {
    var bf = E.bf, keep = [];
    for (var i = 0; i < bf.q.length; i++) { var j = bf.q[i]; if (j.to < below) bf.done += j.to - j.from + 1; else keep.push(j); }
    bf.q = keep;
}
// what is missing between the start of the history window and the first live trade, minus what the phone already has or already queued
function startHistory(firstLive) {
    if (E.histInFlight || E.histUsers === 0 || CF.secs() >= 14400 || Date.now() < (E.histRetryAt || 0)) return;
    E.histStarted = true;
    E.histInFlight = true;
    var gen = E.gen, hgen = E.histGen || 0, from = histFloor();
    getJson(FAPI + '/fapi/v1/aggTrades?symbol=' + E.sym + '&startTime=' + from + '&limit=1').then(function (r) {
        if (gen === E.gen && hgen === (E.histGen || 0)) E.histInFlight = false;
        if (gen !== E.gen || hgen !== (E.histGen || 0) || E.histUsers === 0 || !Array.isArray(r) || !r.length) return;
        var cur = r[0].a, end = (E.liveLast || firstLive) - 1;
        var busy = E.cov.map(function (rg) { return { a0: rg.a0, a1: rg.a1 }; });
        for (var qi = 0; qi < E.bf.q.length; qi++) busy.push({ a0: E.bf.q[qi].from, a1: E.bf.q[qi].to });
        if (E.bf.cur) busy.push({ a0: E.bf.cur.from, a1: E.bf.cur.to });
        busy.sort(function (x, y) { return x.a0 - y.a0; });
        busy.forEach(function (rg) {
            if (rg.a1 < cur || rg.a0 > end) return;
            if (rg.a0 > cur) queueIds(cur, Math.min(end, rg.a0 - 1));
            cur = Math.max(cur, rg.a1 + 1);
        });
        if (cur <= end) queueIds(cur, end);
    }).catch(function () { if (gen === E.gen && hgen === (E.histGen || 0)) { E.histInFlight = false; E.histStarted = false; E.histRetryAt = Date.now() + 30000; } /* transient failure: retry later */ });
}

// ---- IndexedDB -------------------------------------------------------------------------------------------------------
var dbP = null;
function db() {
    if (dbP) return dbP;
    dbP = new Promise(function (res) {
        try {
            // v2: minutes carry the order-size classes. Minutes stored by v1 have none and their id ranges count as held,
            // so they would never be fetched again: both stores start over (at most 48 hours, refilled from the exchange).
            var r = indexedDB.open('cf_orderflow', 2);
            r.onupgradeneeded = function () {
                var d = r.result;
                ['min', 'cov'].forEach(function (n) { if (d.objectStoreNames.contains(n)) r.transaction.objectStore(n).clear(); else d.createObjectStore(n); });
            };
            r.onsuccess = function () { var d = r.result; d.onversionchange = function () { d.close(); dbP = null; }; res(d); };
            r.onerror = r.onblocked = function () { dbP = null; res(null); };
        } catch (e) { dbP = null; res(null); }
    });
    return dbP;
}
function keyOf(sym, mt) { return sym + '|' + mt; }
function enc(s) { var o = { bq: s.bq, sq: s.sq, b: [], s: [] }; s.b.forEach(function (q, k) { o.b.push(k, q); }); s.s.forEach(function (q, k) { o.s.push(k, q); }); return o; }
function dec(o) {
    var s = { b: new Map(), s: new Map(), bq: o.bq || 0, sq: o.sq || 0 }, i;
    for (i = 0; i + 1 < o.b.length; i += 2) s.b.set(o.b[i], o.b[i + 1]);
    for (i = 0; i + 1 < o.s.length; i += 2) s.s.set(o.s[i], o.s[i + 1]);
    return s;
}
function saveSoon() { if (!E.saveT) E.saveT = setTimeout(function () { E.saveT = 0; save(); }, SAVE_MS); }
function save() {
    clearTimeout(E.saveT); E.saveT = 0;
    if (!E.sym || !E.dirty.size) return Promise.resolve();
    var sym = E.sym, tick = E.tick, rows = [], cov = E.cov.map(function (r) { return { a0: r.a0, a1: r.a1, t0: r.t0, t1: r.t1 }; });
    E.dirty.forEach(function (mt) {
        var m = E.min.get(mt); if (!m) return;
        var v = { tick: tick, src: {} }; Object.keys(m.src).forEach(function (k) { v.src[k] = enc(m.src[k]); });
        if (m.sz) v.sz = m.sz.slice();
        rows.push([keyOf(sym, mt), v]);
    });
    E.dirty.clear();
    return db().then(function (d) {
        if (!d) return;
        try {
            var tx = d.transaction(['min', 'cov'], 'readwrite');
            rows.forEach(function (r) { tx.objectStore('min').put(r[1], r[0]); });
            tx.objectStore('cov').put({ tick: tick, cov: cov }, sym);
        } catch (e) { /* storage full or gone: the live data still works */ }
    });
}
function memFrom() { return Math.floor(Date.now() / 1000) - (histHours() + 1) * 3600; }
function prune() {
    var from = memFrom(), fromMs = from * 1000;
    E.lo = Infinity; E.hi = -Infinity;
    E.min.forEach(function (m, mt) { if (mt < from) { E.min.delete(mt); E.dirty.delete(mt); } else { if (mt < E.lo) E.lo = mt; if (mt > E.hi) E.hi = mt; } });
    E.cov = E.cov.filter(function (r) { return r.t1 >= fromMs || (r.a1 === E.liveLast && E.liveLast); });
}
function load(sym, tick) {
    var from = Math.floor(Date.now() / 1000) - KEEP_DB_H * 3600, mem = memFrom();
    return db().then(function (d) {
        if (!d) return null;
        return new Promise(function (res) {
            try {
                var tx = d.transaction(['min', 'cov'], 'readwrite'), out = { min: [], cov: null };
                var range = IDBKeyRange.bound(keyOf(sym, '0000000000'), keyOf(sym, '9999999999'));
                tx.objectStore('min').openCursor(range).onsuccess = function (e) {
                    var c = e.target.result; if (!c) return;
                    var mt = +String(c.key).split('|')[1];
                    if (mt < from || !c.value || c.value.tick !== tick) c.delete();     // old, or binned with another tick size
                    else if (mt >= mem) out.min.push([mt, c.value]);
                    c.continue();
                };
                tx.objectStore('cov').get(sym).onsuccess = function (e) { var v = e.target.result; if (v && v.tick === tick) out.cov = v.cov; };
                tx.oncomplete = function () { res(out); };
                tx.onerror = function () { res(null); };
            } catch (e) { res(null); }
        });
    });
}

// ---- lifecycle ---------------------------------------------------------------------------------------------------------
// Trades are binned by a fixed price step per symbol: the exchange tick, or a nice multiple of it near 0.002 % of the
// price (BTC: $2), so a day of a busy market stays a few MB. Footprint rows are multiples of this step.
// A failed exchangeInfo used the chart's price precision as the tick and stored the step made from it for good: that coin
// never asked again, and its footprint rows stayed on a guessed step. The guess is used for this session only (asked
// again after TICK_RETRY_MS); a step made from the exchange tick is stored as before.
// Futures exchangeInfo takes no symbol (the ?symbol= was ignored): every new coin downloaded the whole ~1.1 MB list for
// one number. The ticks of all contracts are now kept as a small {symbol: tick} map on this device ('ofTicks', ~20 KB)
// and the list is asked for at most once a day, one request shared by every caller. A coin the map lacks (listed since)
// asks again once the map is TICK_RETRY_MS old.
// In the app the ticks are already on the phone (the app's own contract list, also kept for a day): they are asked from
// there and the list is not downloaded at all. The app answers '' for a contract it does not list; then as on the web,
// but the downloaded map is kept for the session only.
var TICK_RETRY_MS = 10 * 60000, TICKS_MAX_AGE = 24 * 3600000, tickGuess = {}, ticksAsk = null, ticksMem = null;
var IN_APP = !!(window.AndroidBridge && typeof window.AndroidBridge.binanceTick === 'function');
function appTick(sym) {
    if (!IN_APP) return 0;
    try { var t = +window.AndroidBridge.binanceTick(sym); return t > 0 ? t : 0; } catch (e) { return 0; }
}
function keptTicks() { return IN_APP ? ticksMem : LS.get('ofTicks', null); }
function exchangeTick(sym) {
    var a = appTick(sym);
    if (a) return Promise.resolve(a);
    var c = keptTicks(), m = c && c.m, age = c ? Date.now() - (+c.at || 0) : Infinity;
    if (m && age >= 0 && age < TICKS_MAX_AGE && (m[sym] || age < TICK_RETRY_MS)) {
        var t0 = +m[sym];
        return t0 > 0 ? Promise.resolve(t0) : Promise.reject(new Error('no tick'));
    }
    if (!ticksAsk) {
        ticksAsk = getJson(FAPI + '/fapi/v1/exchangeInfo').then(function (info) {
            var map = {};
            (info && info.symbols || []).forEach(function (x) {
                var f = (x.filters || []).filter(function (y) { return y.filterType === 'PRICE_FILTER'; })[0];
                if (x.symbol && f && +f.tickSize > 0) map[x.symbol] = f.tickSize;
            });
            if (!Object.keys(map).length) throw new Error('no ticks');
            if (IN_APP) ticksMem = { at: Date.now(), m: map }; else LS.set('ofTicks', { at: Date.now(), m: map });
            ticksAsk = null;
            return map;
        }, function (e) { ticksAsk = null; throw e; });
    }
    return ticksAsk.then(function (map) {
        var t = +map[sym];
        if (!(t > 0)) throw new Error('no tick');
        return t;
    });
}
function tickFor(sym) {
    var cache = LS.get('ofBin', {}) || {}, g = tickGuess[sym];
    if (cache[sym]) return Promise.resolve(cache[sym]);
    if (g && Date.now() - g.at < TICK_RETRY_MS) return Promise.resolve(g.bin);
    var cs0 = CF.candles(), p0 = cs0.length ? cs0[cs0.length - 1].close : 0, prec0 = CF.precision(), real = true;
    return exchangeTick(sym).catch(function () { real = false; return Math.pow(10, -prec0); }).then(function (t) {
        var want = p0 * 0.00002, m = 1;
        for (var i = 0; i < NICE.length && t * NICE[i] < want; i++) m = NICE[Math.min(i + 1, NICE.length - 1)];
        var bin = +(t * m).toPrecision(6);
        if (real && p0 > 0) { delete tickGuess[sym]; cache = LS.get('ofBin', {}) || {}; cache[sym] = bin; LS.set('ofBin', cache); }
        else if (!g || Date.now() - g.at >= TICK_RETRY_MS) tickGuess[sym] = { bin: g ? g.bin : bin, at: Date.now() };   // the same guess all session
        return bin;
    });
}
var visHook = null;
// history: the footprint wants the hours before the app was opened; the tape and the ladder only need what comes next
function engineUse(history) {
    if (E.histUsers == null) E.histUsers = 0;
    if (history) {
        E.histUsers = (E.histUsers || 0) + 1;
        if (E.users && E.liveFirst && !E.histStarted) startHistory(E.liveFirst);
    }
    if (++E.users > 1) return;
    E.histStarted = false;
    var sym = CF.symbol(), gen = ++E.gen;
    E.sym = sym; E.tick = 0; E.min = new Map(); E.lo = Infinity; E.hi = -Infinity; E.cov = []; E.liveR = null; E.ver++; E.szVer = (E.szVer || 0) + 1; E.liveFirst = E.liveLast = 0; E.dirty = new Set(); sizeChan = {};
    E.bf = { q: [], cur: null, busy: false, timer: 0, done: 0, total: 0, pauseUntil: 0 };
    tickFor(sym).then(function (tick) {
        if (gen !== E.gen) return;
        E.tick = tick;
        return load(sym, tick).then(function (st) {
            if (gen !== E.gen) return;
            if (st) {
                st.min.forEach(function (r) {
                    var m = { ver: 1, src: {} }; Object.keys(r[1].src || {}).forEach(function (k) { m.src[k] = dec(r[1].src[k]); });
                    if (Array.isArray(r[1].sz) && r[1].sz.length === 10) m.sz = r[1].sz.slice();
                    E.min.set(r[0], m); if (r[0] < E.lo) E.lo = r[0]; if (r[0] > E.hi) E.hi = r[0];
                });
                var covFloor = memFrom() * 1000;
                (st.cov || []).forEach(function (r) { if (r.t1 >= covFloor) addCov(r.a0, r.a1, r.t0, r.t1); });
                E.ver++;
            }
            E.pruneT = setInterval(prune, 5 * 60000);
            E.handler = onAgg;
            xStart();
            streams.market.sub(sym.toLowerCase() + '@aggTrade', E.handler);
            CF.redraw();
        });
    });
    if (!visHook) {
        visHook = function () { if (document.hidden && E.users) save(); };
        document.addEventListener('visibilitychange', visHook);
    }
}
function engineRelease(history) {
    if (history) {
        E.histUsers = Math.max(0, (E.histUsers || 0) - 1);
        if (E.histUsers === 0) {
            E.histGen = (E.histGen || 0) + 1;
            clearTimeout(E.bf.timer); E.bf.timer = 0; E.bf.busy = false; E.bf.q = []; E.bf.cur = null; E.bf.done = E.bf.total = 0;
            E.histStarted = false; E.histInFlight = false;
            CF.scheduleLegend();
        }
    }
    if (E.users === 0 || --E.users > 0) return;
    if (E.handler) streams.market.unsub(E.sym.toLowerCase() + '@aggTrade', E.handler);
    E.handler = null;
    xSync();                                                              // the CVD may still want the other exchanges
    clearInterval(E.pruneT); E.pruneT = 0;
    clearTimeout(E.bf.timer); E.bf.timer = 0; E.bf.q = []; E.bf.cur = null;
    sizeFlush('l'); if (sizeT) sizeT.cancel();
    save();
    E.tick = 0; E.sym = null;
    E.liveR = null;
    E.histInFlight = false;
    E.gen++;
}
// trades of [t0, t1) seconds summed over the minutes, per tick: Map(tickIdx -> [buy, sell]); cached per candle
var cellCache = new Map();
function cells(t0, t1, srcs) {
    var vs = 0, mt, m, any = false;
    var mFrom = minFrom(t0), mTo = minTo(t1);
    for (mt = mFrom; mt < mTo; mt += 60) { m = E.min.get(mt); if (m) { vs += m.ver * 31 + mt; any = true; } }
    if (!any) return null;
    var key = t1 + '|' + srcs + '|' + vs + '|' + E.gen, hit = cellCache.get(t0);
    if (hit && hit.key === key) return hit.res;
    var rows = new Map(), bq = 0, sq = 0, srcList = srcs.split(',');
    for (mt = mFrom; mt < mTo; mt += 60) {
        m = E.min.get(mt); if (!m) continue;
        for (var si = 0; si < srcList.length; si++) {
            var s = m.src[srcList[si]]; if (!s) continue;
            s.b.forEach(function (q, k) { var r = rows.get(k); if (!r) rows.set(k, r = [0, 0]); r[0] += q; });
            s.s.forEach(function (q, k) { var r = rows.get(k); if (!r) rows.set(k, r = [0, 0]); r[1] += q; });
            bq += s.bq; sq += s.sq;
        }
    }
    var res = { rows: rows, bq: bq, sq: sq, cover: coverOf(t0 * 1000, t1 * 1000), bins: {} };
    if (cellCache.size > 3000) cellCache.clear();
    cellCache.set(t0, { key: key, res: res });
    return res;
}
// the same cells binned into rows of k ticks: Map(bin -> [buy, sell])
function binned(c, k) {
    var b = c.bins[k]; if (b) return b;
    b = new Map();
    c.rows.forEach(function (v, tk) { var j = Math.floor(tk / k), r = b.get(j); if (!r) b.set(j, r = [0, 0]); r[0] += v[0]; r[1] += v[1]; });
    return (c.bins[k] = b);
}
function candleEnd(i) { var cs = CF.candles(); return i + 1 < cs.length ? cs[i + 1].time : CF.nextOpen(cs[i].time); }

// =====================================================================================================
// Footprint
// =====================================================================================================
CF.defineSettings('fp', {
    title: '풋프린트', onChange: function (c, k) { if ((k == null || k === 'hist') && fp.on && E.users && E.histUsers > 0 && E.liveFirst) startHistory(E.liveFirst); fpSync(true); CF.redraw(); },
    fields: [
        { t: 'sec', label: '데이터' },
        { k: 'hist', t: 'sel', label: '켤 때 불러올 과거 체결', def: '4', opts: [['1', '1시간'], ['2', '2시간'], ['4', '4시간'], ['8', '8시간'], ['12', '12시간']] },
        { t: 'sec', label: '표시' },
        { k: 'minW', adv: true, t: 'range', label: '풋프린트로 바뀌는 봉 너비', def: 30, min: 16, max: 90, step: 1, unit: 'px' },
        { k: 'mode', t: 'sel', label: '칸 숫자', def: 'split', opts: [['split', '매도 × 매수'], ['delta', '델타'], ['vol', '거래량']] },
        { k: 'row', adv: true, t: 'sel', label: '칸 가격 간격', def: 'auto', opts: [['auto', '자동'], ['1', '최소'], ['2', '×2'], ['5', '×5'], ['10', '×10'], ['25', '×25'], ['50', '×50']] },
        { k: 'rowPx', adv: true, t: 'range', label: '자동일 때 칸 높이', def: 15, min: 10, max: 30, step: 1, unit: 'px', showIf: function (c) { return c.row === 'auto'; } },
        { k: 'heat', adv: true, t: 'range', label: '칸 배경 진하기', def: 40, min: 0, max: 100, step: 1, unit: '%' },
        { t: 'sec', label: '강조' },
        { k: 'imb', t: 'bool', label: '불균형 칸 강조', def: true },
        { k: 'ratio', adv: true, t: 'range', label: '불균형 기준', def: 300, min: 150, max: 800, step: 10, unit: '%', showIf: function (c) { return c.imb; } },
        { k: 'stack', t: 'bool', label: '연속 불균형 표시', def: true, showIf: function (c) { return c.imb; } },
        { k: 'poc', t: 'bool', label: '봉별 POC 테두리', def: true },
        { k: 'sum', t: 'bool', label: '봉 아래 델타 · 거래량', def: true }
    ]
});
var fp = { on: false, active: false, k: 1, tintKey: '', lastVer: -1, lastVis: '', tc: null, touch: new Set() };
function rowTicks(cfg) {
    if (cfg.row !== 'auto') return +cfg.row || 1;
    var cs = CF.candles(); if (!cs.length || !E.tick) return 1;
    var p = cs[cs.length - 1].close, y0 = CF.yOf(p), y1 = CF.yOf(p + 100 * E.tick);
    if (y0 == null || y1 == null || y0 === y1) return fp.k || 1;
    var pxPerTick = Math.abs(y0 - y1) / 100;
    for (var i = 0; i < NICE.length; i++) if (NICE[i] * pxPerTick >= cfg.rowPx) return NICE[i];
    return NICE[NICE.length - 1];
}
// at most 4 characters: 0 · .04 · 3.2 · 41 · 960 · 12K · 1.4M
function fmtQ(v) {
    var a = Math.abs(v), sg = v < 0 ? '-' : '';
    if (a >= 1e6) return sg + (a / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
    if (a >= 1e3) return sg + (a / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K';
    if (a >= 10) return sg + a.toFixed(0);
    if (a >= 1) return sg + a.toFixed(1);
    if (a < 0.005) return '0';
    return sg + a.toFixed(2).replace(/^0/, '');
}
function visibleIdx() {
    var r = chart.timeScale().getVisibleLogicalRange(), n = CF.candles().length; if (!r || !n) return null;
    return { a: Math.max(0, Math.floor(r.from)), z: Math.min(n - 1, Math.ceil(r.to)) };
}
function fpIsActive() {
    var t = CF.chartType(); if (t !== 'candle' && t !== 'ha') return false;
    var bs = CF.barSpacing(); return bs != null && bs >= CF.S('fp').minW;
}
// zero-allocation check: does [t0, t1) hold any trades in srcList?
function hasTrades(t0, t1, srcList) {
    for (var mt = minFrom(t0), end = minTo(t1); mt < end; mt += 60) {
        var m = E.min.get(mt); if (!m) continue;
        for (var si = 0; si < srcList.length; si++) {
            var s = m.src[srcList[si]];
            if (s && (s.bq > 0 || s.sq > 0)) return true;
        }
    }
    return false;
}
// candles with trades lose their fill and wick (the cells show the range); the rest stay ordinary candles. Every candle
// the engine holds trades for, on screen or not: a set that followed the view changed on each candle a pan moved, and
// each change sent every candle to the chart again.
// The set is kept between syncs (fp.tc, candle indices). Walking all of it on every new trade (up to 13 hours of
// 1-minute candles: ~1.4 ms on a desktop, every 2.5 s and on each frame of a pan while trades come in) is now done only
// when the base changes: another coin, interval or exchange list, older candles loaded, minutes pruned. Otherwise only
// the candles of minutes that got trades since the last sync (fp.touch), candles added at the end and candles older than
// the oldest minute held before (history coming in) are looked at. Candles only gain trades until one of those changes.
function fpTint(c) { return { color: CLEAR, wickColor: CLEAR, borderColor: c.close >= c.open ? UP() : DOWN() }; }
// the candle holding second t, or -1
function fpIdxOf(cs, t) {
    var a = 0, z = cs.length - 1;
    if (z < 0 || t < cs[0].time || t >= candleEnd(z)) return -1;
    while (a < z) { var m = (a + z + 1) >> 1; if (cs[m].time <= t) a = m; else z = m - 1; }
    return a;
}
function fpCheck(tc, cs, i, srcList) {
    if (!tc.on[i] && hasTrades(cs[i].time, candleEnd(i), srcList)) { tc.on[i] = true; tc.n++; tc.grew = true; }
}
// brings fp.tc up to date; true when the set may have changed (none kept, a full walk, or a candle added)
function fpScan() {
    var cs = CF.candles(), src = srcKey(), srcList = src.split(','), touch = fp.touch || (fp.touch = new Set());
    if (!fp.active || !cs.length) { touch.clear(); fp.tc = null; return true; }     // nothing see-through: the key check sends it once
    var base = CF.symbol() + '|' + CF.interval() + '|' + src + '|' + cs[0].time, tc = fp.tc, i, t0 = Infinity;
    var full = !tc || tc.base !== base || tc.min !== E.min || E.lo > tc.lo || cs.length < tc.len || cs[tc.len - 1].time !== tc.last;
    if (full) {
        tc = fp.tc = { base: base, min: E.min, on: {}, n: 0, grew: true };
        E.min.forEach(function (m, mt) { if (mt < t0) t0 = mt; });
        for (i = cs.length - 1; i >= 0 && candleEnd(i) > t0; i--) fpCheck(tc, cs, i, srcList);
    } else {
        tc.grew = false;
        var j0 = E.lo < cs[0].time ? 0 : fpIdxOf(cs, E.lo);
        if (E.lo < tc.lo && j0 >= 0) for (i = j0; i < cs.length && cs[i].time < tc.lo; i++) fpCheck(tc, cs, i, srcList);
        for (i = tc.len - 1; i < cs.length; i++) fpCheck(tc, cs, i, srcList);     // new candles, and the one before them (its end moved)
        touch.forEach(function (mt) { var j = fpIdxOf(cs, mt); if (j >= 0) fpCheck(tc, cs, j, srcList); });
    }
    touch.clear();
    tc.lo = E.lo; tc.len = cs.length; tc.last = cs[cs.length - 1].time;
    return full || tc.grew;
}
// time -> tint for every see-through candle, colored by the candles as they are now
function fpTints() {
    var cs = CF.candles(), map = {}, tc = fp.tc;
    if (tc) for (var k in tc.on) { var c = cs[+k]; if (c) map[c.time] = fpTint(c); }
    return map;
}
function fpSync(force) {
    if (fp.on && E.liveFirst && !E.histStarted && CF.secs() < 14400) startHistory(E.liveFirst);
    var act = fp.on && fpIsActive(), changed = act !== fp.active, pal = UP() + '|' + DOWN(), palChanged = act && fp.pal !== pal;
    if (changed || force || palChanged) {
        fp.active = act; fp.pal = act ? pal : '';
        fp.lastVer = -1; fp.tc = null;
        CF.candleOverride(act ? { borderVisible: true, borderUpColor: UP(), borderDownColor: DOWN() } : null);
    }
    if (!force && !act && !changed && !fp.tintKey) return;
    var cs = CF.candles(), lastUp = cs.length ? (cs[cs.length - 1].close >= cs[cs.length - 1].open ? 1 : 0) : -1;
    var signFlipped = act && lastUp !== fp.lastUp && !!(fp.tc && fp.tc.on[cs.length - 1]);
    if (act && !force && !palChanged) {
        var vk = cs.length + ':' + (cs.length ? cs[cs.length - 1].time : 0) + ':' + lastUp + ':' + CF.symbol() + ':' + CF.interval() + ':' + pal;
        if (E.ver === fp.lastVer && vk === fp.lastVis) { lastLabel(); return; }
        fp.lastVer = E.ver; fp.lastVis = vk;
    }
    if (fpScan() || force || palChanged || signFlipped) {
        fp.lastUp = lastUp;
        var tints = fpTints(), ks = Object.keys(tints), key = ks.length ? pal + '|' + lastUp + '|' + ks.join(',') : '';
        if (key !== fp.tintKey || force || palChanged) { fp.tintKey = key; CF.barTint('fp', tints, CF.symbol() + '|' + CF.interval()); }
    }
    lastLabel();
}
// the last-price label takes the newest bar's color, which is see-through in footprint mode: give it the candle's color
function lastLabel() {
    var ms = CF.mainSeries(), cs = CF.candles(), c = cs[cs.length - 1], col = fp.active && c ? (c.close >= c.open ? UP() : DOWN()) : '';
    if (fp.plcSeries && fp.plcSeries !== ms) {
        try { fp.plcSeries.applyOptions({ priceLineColor: '' }); } catch (e) { /* gone */ }
        fp.plcSeries = null; fp.plc = '';
    }
    if (col !== fp.plc) { fp.plc = col; fp.plcSeries = col ? ms : null; ms.applyOptions({ priceLineColor: col }); }
}
CF.onData(function (kind) {
    if (kind === 'all') {
        if (fp.on) fpSync(false);
        else if (E.histUsers > 0 && E.liveFirst && !E.histStarted && CF.secs() < 14400) startHistory(E.liveLast || E.liveFirst);
    } else if (fp.active) {
        var cs = CF.candles(), c = cs[cs.length - 1], lu = c ? (c.close >= c.open ? 1 : 0) : -1;
        if (lu !== fp.lastUp && fp.tc && fp.tc.on[cs.length - 1]) fpSync(false);
        else lastLabel();
    }
});
function srcKey() { return liveSources().join(','); }
function paintFpCells(ctx, w, h) {
    if (!fp.active) return;
    var cfg = CF.S('fp'), vis = visibleIdx(); if (!vis || !E.tick) return;
    var cs = CF.candles(), ts = chart.timeScale(), bw = CF.barSpacing(), cw = Math.max(4, bw * 0.86), k = fp.k = rowTicks(cfg), step = k * E.tick, srcs = srcKey();
    var heat = cfg.heat / 100;
    for (var i = vis.a; i <= vis.z; i++) {
        var c = cs[i], cl = cells(c.time, candleEnd(i), srcs); if (!cl || !cl.rows.size) continue;
        var x = ts.logicalToCoordinate(i); if (x == null || x < -cw || x > w + cw) continue;
        var bins = binned(cl, k), max = 0;
        bins.forEach(function (v) { if (v[0] + v[1] > max) max = v[0] + v[1]; });
        if (!max || !heat) continue;
        bins.forEach(function (v, j) {
            var yT = CF.yOf((j + 1) * step), yB = CF.yOf(j * step); if (yT == null || yB == null || yB < 0 || yT > h) return;
            var tot = v[0] + v[1];
            ctx.fillStyle = CF.hexA(v[0] >= v[1] ? UP() : DOWN(), heat * (0.08 + 0.42 * tot / max));
            ctx.fillRect(x - cw / 2, yT, cw, Math.max(1, yB - yT - 1));
        });
    }
}
function paintFpText(ctx, w, h) {
    if (!fp.active) return;
    var cfg = CF.S('fp'), vis = visibleIdx(); if (!vis || !E.tick) return;
    var cs = CF.candles(), ts = chart.timeScale(), bw = CF.barSpacing(), cw = Math.max(4, bw * 0.86), k = fp.k, step = k * E.tick, srcs = srcKey();
    var refP = (cs[vis.z] || cs[cs.length - 1]).close, y0 = CF.yOf(refP), y1 = CF.yOf(refP + step);
    var ratio = cfg.ratio / 100, rh0 = (y0 != null && y1 != null) ? Math.abs(y0 - y1) : cfg.rowPx;
    // the font is the largest that fits the row height and, for "sell × buy", four characters in half the cell
    var fs = Math.min(11, rh0 - 3), room = cfg.mode === 'split' ? cw / 2 - 4 : cw - 6;
    ctx.font = '10px ui-monospace, monospace';
    var w10 = ctx.measureText('8888').width;                             // width of four digits at 10px
    fs = Math.floor(Math.min(fs, 10 * room / w10));
    var numbers = fs >= 7;
    var upTxt = CF.legCol ? CF.legCol(UP()) : UP(), dnTxt = CF.legCol ? CF.legCol(DOWN()) : DOWN();
    ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (var i = vis.a; i <= vis.z; i++) {
        var c = cs[i], cl = cells(c.time, candleEnd(i), srcs); if (!cl || !cl.rows.size) continue;
        var x = ts.logicalToCoordinate(i); if (x == null || x < -cw || x > w + cw) continue;
        var bins = binned(cl, k), max = 0, poc = null, lo = Infinity, hi = -Infinity;
        bins.forEach(function (v, j) { var t = v[0] + v[1]; if (t > max) { max = t; poc = j; } if (j < lo) lo = j; if (j > hi) hi = j; });
        var floorQ = max * 0.03, run = { buy: 0, sell: 0 }, stacks = [], curBuy = null, curSell = null, ZERO = [0, 0];
        for (var j = lo; j <= hi; j++) {
            var v = bins.get(j) || ZERO, below = bins.get(j - 1) || ZERO, above = bins.get(j + 1) || ZERO;
            var bImb = cfg.imb && v[0] > floorQ && v[0] >= ratio * Math.max(below[1], floorQ * 0.5);
            var sImb = cfg.imb && v[1] > floorQ && v[1] >= ratio * Math.max(above[0], floorQ * 0.5);
            run.buy = bImb ? run.buy + 1 : 0; run.sell = sImb ? run.sell + 1 : 0;
            if (!run.buy) curBuy = null;
            if (!run.sell) curSell = null;
            if (cfg.stack && run.buy === 3) { curBuy = { j0: j - 2, buy: true }; stacks.push(curBuy); } else if (cfg.stack && run.buy > 3 && curBuy) curBuy.j1 = j;
            if (cfg.stack && run.sell === 3) { curSell = { j0: j - 2, buy: false }; stacks.push(curSell); } else if (cfg.stack && run.sell > 3 && curSell) curSell.j1 = j;
            if (!numbers || (!v[0] && !v[1])) continue;
            var y = CF.yOf((j + 0.5) * step); if (y == null || y < -10 || y > h + 10) continue;
            if (cfg.mode === 'split') {
                ctx.textAlign = 'right'; ctx.font = (sImb ? '700 ' : '') + fs + 'px ui-monospace, monospace';
                ctx.fillStyle = sImb ? dnTxt : CF.hexA(CF.C.ink, 0.82); ctx.fillText(fmtQ(v[1]), x - 2, y);
                ctx.textAlign = 'left'; ctx.font = (bImb ? '700 ' : '') + fs + 'px ui-monospace, monospace';
                ctx.fillStyle = bImb ? upTxt : CF.hexA(CF.C.ink, 0.82); ctx.fillText(fmtQ(v[0]), x + 2, y);
            } else {
                var val = cfg.mode === 'delta' ? v[0] - v[1] : v[0] + v[1];
                ctx.textAlign = 'center'; ctx.font = ((bImb || sImb) ? '700 ' : '') + fs + 'px ui-monospace, monospace';
                ctx.fillStyle = cfg.mode === 'delta' ? (val >= 0 ? upTxt : dnTxt) : CF.hexA(CF.C.ink, 0.85);
                ctx.fillText((cfg.mode === 'delta' && val > 0 ? '+' : '') + fmtQ(val), x, y);
            }
        }
        if (cfg.poc && poc != null) {
            var pT = CF.yOf((poc + 1) * step), pB = CF.yOf(poc * step);
            if (pT != null && pB != null) { ctx.strokeStyle = CF.hexA(CF.C.goldInk || '#F0B90B', 0.9); ctx.lineWidth = 1; ctx.strokeRect(x - cw / 2 + 0.5, pT + 0.5, cw - 1, Math.max(1, pB - pT - 1)); }
        }
        stacks.forEach(function (s) {                      // a bar on the side of the candle along the stacked rows
            var yA = CF.yOf(((s.j1 || s.j0 + 2) + 1) * step), yB = CF.yOf(s.j0 * step); if (yA == null || yB == null) return;
            ctx.fillStyle = s.buy ? UP() : DOWN();
            ctx.fillRect(s.buy ? x + cw / 2 + 1 : x - cw / 2 - 3, yA, 2, yB - yA);
        });
        if (cfg.sum && cw >= 30) {
            var yl = CF.yOf(Math.min(c.low, lo * step)); if (yl == null || yl > h - 12) continue;
            var d = cl.bq - cl.sq, sumFs = Math.max(8, Math.min(10, Math.floor(10 * (cw - 4) / w10)));
            ctx.font = '600 ' + sumFs + 'px ui-monospace, monospace'; ctx.textAlign = 'center';
            ctx.lineWidth = 3; ctx.strokeStyle = CF.C.halo;
            var t1 = (d >= 0 ? '+' : '') + fmtQ(d), t2 = fmtQ(cl.bq + cl.sq);
            ctx.strokeText(t1, x, yl + 9); ctx.fillStyle = d >= 0 ? upTxt : dnTxt; ctx.fillText(t1, x, yl + 9);
            ctx.strokeText(t2, x, yl + 20); ctx.fillStyle = CF.hexA(CF.C.inkDim, 0.9); ctx.fillText(t2, x, yl + 20);
            if (cl.cover < 0.98) { ctx.strokeText('일부', x, yl + 31); ctx.fillStyle = CF.C.goldInk; ctx.fillText('일부', x, yl + 31); }
        }
    }
    ctx.textAlign = 'start';
}
var fpOff = null, fpTimer = 0;
// Double-tap a candle (footprint on): its trades per price in a sheet, so the footprint can be read without zooming in
function fpInspect(param) {
    if (!param || param.time == null || !param.point || CF.drawingBusy()) return;
    var i = CF.indexOfTime(param.time); if (i < 0) return;
    var cs = CF.candles(), c = cs[i], cl = cells(c.time, candleEnd(i), srcKey());
    if (!cl || !cl.rows.size) { CF.toast('이 봉은 체결 기록이 없어요'); return; }
    var lo = Infinity, hi = -Infinity; cl.rows.forEach(function (v, k) { if (k < lo) lo = k; if (k > hi) hi = k; });
    var k = 1; for (var n = 0; n < NICE.length && (hi - lo) / NICE[n] > 36; n++) k = NICE[Math.min(n + 1, NICE.length - 1)];
    var bins = binned(cl, k), keys = Array.from(bins.keys()).sort(function (a, b) { return b - a; }), max = 0, poc = null, tot = 0;
    bins.forEach(function (v, j) { var t = v[0] + v[1]; tot += t; if (t > max) { max = t; poc = j; } });
    // value area: 70 % of the volume around the POC
    var asc = keys.slice().sort(function (a, b) { return a - b; }), pi = asc.indexOf(poc), a = pi, z = pi, acc = max;
    while (acc < tot * 0.7 && (a > 0 || z < asc.length - 1)) {
        var upv = z < asc.length - 1 ? sum(bins.get(asc[z + 1])) : -1, dnv = a > 0 ? sum(bins.get(asc[a - 1])) : -1;
        if (upv >= dnv) { z++; acc += upv; } else { a--; acc += dnv; }
    }
    function sum(v) { return v ? v[0] + v[1] : 0; }
    var step = k * E.tick, up = CF.C.up, dn = CF.C.down, d = cl.bq - cl.sq, gold = CF.C.goldInk || '#F0B90B';
    var html = '<div class="fpi-sum"><span>거래량 <b>' + fmtQ(cl.bq + cl.sq) + '</b></span><span>델타 <b style="color:' + (d >= 0 ? up : dn) + '">' + (d >= 0 ? '+' : '') + fmtQ(d) + '</b></span>' +
        '<span>매수 <b style="color:' + up + '">' + Math.round(cl.bq / Math.max(1e-12, cl.bq + cl.sq) * 100) + '%</b></span><span>POC <b style="color:' + gold + '">' + CF.fmtPrice(poc * step) + '</b></span>' +
        '<span>가치 영역 <b>' + CF.fmtPrice(asc[a] * step) + ' – ' + CF.fmtPrice((asc[z] + 1) * step) + '</b></span>' + (cl.cover < 0.98 ? '<span style="color:' + gold + '">일부 구간만 있음</span>' : '') + '</div>' +
        '<div class="fpi"><div class="fpi-h"><span>가격</span><span>매도</span><span>매수</span><span>델타</span></div>';
    keys.forEach(function (j) {
        var v = bins.get(j), dd = v[0] - v[1], inVa = j >= asc[a] && j <= asc[z];
        html += '<div class="fpi-r' + (j === poc ? ' poc' : '') + (inVa ? ' va' : '') + '"><span>' + CF.fmtPrice(j * step) + '</span>' +
            '<span style="color:' + dn + '"><i style="width:' + (v[1] / max * 100).toFixed(0) + '%;background:' + CF.hexA(dn, 0.25) + '"></i><em>' + fmtQ(v[1]) + '</em></span>' +
            '<span style="color:' + up + '"><i style="width:' + (v[0] / max * 100).toFixed(0) + '%;background:' + CF.hexA(up, 0.25) + '"></i><em>' + fmtQ(v[0]) + '</em></span>' +
            '<span style="color:' + (dd >= 0 ? up : dn) + '">' + (dd > 0 ? '+' : '') + fmtQ(dd) + '</span></div>';
    });
    html += '</div>';
    var body = document.createElement('div'); body.innerHTML = html;
    var dt = new Date(c.time * 1000);
    CF.openSheet('풋프린트 · ' + (dt.getMonth() + 1) + '/' + dt.getDate() + ' ' + CF.pad2(dt.getHours()) + ':' + CF.pad2(dt.getMinutes()) + ' · 칸 ' + CF.fmtPrice(step), [body]);
}
function onRange() { fpSync(false); }
CF.registerFeature('fp', {
    legend: function () {
        var bf = E.bf, parts = '';
        if (bf.total) parts = '체결 불러오는 중 ' + Math.floor(bf.done / bf.total * 100) + '%';
        else if (CF.secs() >= 14400 && !fp.active) parts = '4시간봉 이상 · 실시간만';
        else if (!fp.active) parts = '확대하면 표시';
        else parts = '칸 ' + CF.fmtPrice(fp.k * E.tick);
        return '<span style="color:' + CF.C.inkDim + '">' + parts + '</span>';
    },
    start: function () {
        fp.on = true; engineUse(true);
        var offA = CF.layer('bottom', paintFpCells), offB = CF.layer('top', paintFpText);
        fpOff = function () { offA(); offB(); };
        chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
        chart.subscribeDblClick(fpInspect);
        fpTimer = setInterval(function () { if (document.hidden || !CF.active()) return; fpSync(false); }, 2500);   // new data turns more candles into footprints
        fpSync(true);
        if (!fp.active) CF.toast('확대하면 가격별 체결량이 보여요');
    },
    stop: function () {
        fp.on = false; fp.lastVer = -1; fp.lastVis = '';
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
        chart.unsubscribeDblClick(fpInspect);
        clearInterval(fpTimer); fpTimer = 0;
        if (fpOff) { fpOff(); fpOff = null; }
        fpSync(true);
        engineRelease(true);
    }
});

// ---- the volume profile uses real trade prices where the engine holds every trade of a candle ---------------------------
CF.vpTrades(function (i) {
    if (!E.users || !E.tick) return i < 0 ? 0 : null;
    if (i < 0) return E.ver;
    var cs = CF.candles(), c = cs[i]; if (!c) return null;
    var cl = cells(c.time, candleEnd(i), 'bn');
    if (!cl || cl.cover < 0.98) return null;
    return { rows: cl.rows, tick: E.tick, ver: E.ver };
});

// =====================================================================================================
// DOM ladder and time & sales: a panel on the right of the chart (the chart gets narrower, nothing is covered)
// =====================================================================================================
CF.defineSettings('dom', {
    title: '호가 · 체결 패널', onChange: function (c, k) { if ((k == null || k === 'fast') && dom.on) domFast(); if ((k == null || k === 'traded') && dom.on) domSyncStream(); domLayout(); domDraw(true); },
    fields: [
        { k: 'width', t: 'range', label: '패널 너비', sub: '패널 왼쪽 가장자리를 끌어도 돼요', def: 38, min: 5, max: 60, step: 1, unit: '%' },
        { t: 'sec', label: '호가' },
        { k: 'step', t: 'sel', label: '가격 묶음', def: 'auto', opts: [['auto', '자동'], ['1', '최소'], ['5', '×5'], ['10', '×10'], ['50', '×50'], ['100', '×100']] },
        { k: 'cum', t: 'bool', label: '누적 잔량으로 막대 표시', def: false },
        { k: 'traded', t: 'bool', label: '가격별 최근 5분 체결량', def: true },
        { k: 'chg', t: 'bool', label: '잔량 변화 표시', def: true },
        { k: 'fast', t: 'bool', label: '빠른 갱신', def: false },
        { t: 'sec', label: '체결' },
        { k: 'min', t: 'sel', label: '표시할 최소 금액', def: '1000', opts: [['0', '전체'], ['1000', '$1K'], ['10000', '$10K'], ['50000', '$50K'], ['100000', '$100K']] },
        { k: 'big', t: 'sel', label: '강조할 금액', def: '100000', opts: [['50000', '$50K'], ['100000', '$100K'], ['250000', '$250K'], ['1000000', '$1M']] }
    ]
});
var dom = { on: false, el: null, cv: null, list: null, tab: LS.get('domTab', 'book'), shut: LS.get('domShut', false), orders: [], pend: null, ver: -1, tver: 0, over: 0, tapeDrawn: -1, w: 0, h: 0, sizeDirty: true, timer: 0, timerMs: 0, fastOn: false, trCache: null };
var STEP_NICE = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2500, 5000, 10000];
function domStep() {
    var c = CF.S('dom'), q = FL.Book.quotes(), t = (E.sym === CF.symbol() && E.tick) ? E.tick : Math.pow(10, -CF.precision());
    if (c.step !== 'auto') return t * (+c.step || 1);
    var p = q ? q.bid : 0, want = p * 0.00005;                          // about 0.005 % of the price per row (BTC: $5)
    for (var i = 0; i < STEP_NICE.length; i++) if (t * STEP_NICE[i] >= want) return +(t * STEP_NICE[i]).toPrecision(6);
    return t * STEP_NICE[STEP_NICE.length - 1];
}
function syncDomBtn() {
    var b = document.getElementById('dom_btn');
    if (!b) return;
    b.style.display = dom.on ? '' : 'none';
    b.classList.toggle('on', dom.on && !dom.shut);
    b.setAttribute('aria-pressed', dom.on && !dom.shut ? 'true' : 'false');
}
function toggleDomShut() {
    dom.shut = !dom.shut;
    LS.set('domShut', dom.shut);
    if (!dom.shut) { domFast(); domSyncStream(); } else { domSyncStream(); domFast(); }
    domLayout(); domDraw(true);
}
function domBuild() {
    var wrap = document.getElementById('main'); if (!wrap || dom.el) return;
    var p = document.createElement('div'); p.id = 'flowpanel';
    p.innerHTML = '<div class="fp-head"><button class="fp-shut" aria-label="패널 접기">▸</button><button class="fp-tab" data-t="book">호가</button><button class="fp-tab" data-t="tape">체결</button>' +
        '<button class="fp-cfg" aria-label="설정">⚙</button></div><div class="fp-body"><canvas></canvas><div class="fp-tape"></div></div>';
    wrap.appendChild(p); domGrip(p);
    dom.el = p; dom.cv = p.querySelector('canvas'); dom.list = p.querySelector('.fp-tape');
    p.querySelector('.fp-shut').onclick = toggleDomShut;
    var tb = document.getElementById('dom_btn'); if (tb) tb.onclick = toggleDomShut;
    p.querySelector('.fp-cfg').onclick = function () { CF.openSettings('dom'); };
    dom.cv.addEventListener('click', domTap);
    Array.prototype.forEach.call(p.querySelectorAll('.fp-tab'), function (b) {
        b.onclick = function () { dom.tab = b.getAttribute('data-t'); LS.set('domTab', dom.tab); if (dom.shut) { dom.shut = false; LS.set('domShut', false); } domFast(); domSyncStream(); domLayout(); domDraw(true); };
    });
    domLayout();
}
// the panel's width in px for a setting in %: no fixed upper cap (15 % of a wide screen was still too wide for some), and
// never narrower than the narrow layout can show
function domWidthPx(pct) { return Math.round(Math.max(82, Math.min(window.innerWidth * 0.6, window.innerWidth * pct / 100))); }
// drag the panel's left edge to resize it (mouse or finger); the width is saved like the setting
function domGrip(p) {
    var g = document.createElement('div'); g.className = 'fp-grip'; p.appendChild(g);
    var x0 = 0, w0 = 0, pid = null;
    g.addEventListener('pointerdown', function (e) {
        if (dom.shut || !e.isPrimary || e.button > 0 || pid != null) return;
        pid = e.pointerId; x0 = e.clientX; w0 = p.getBoundingClientRect().width;
        try { g.setPointerCapture(pid); } catch (er) { /* old */ }
        e.preventDefault();
    });
    g.addEventListener('pointermove', function (e) {
        if (pid == null || e.pointerId !== pid) return;
        var px = Math.max(82, Math.min(window.innerWidth * 0.6, w0 + (x0 - e.clientX)));
        p.style.width = Math.round(px) + 'px'; p.classList.toggle('narrow', px < 130); dom.sizeDirty = true; domDraw(true);
    });
    function end(e) {
        if (pid == null || e.pointerId !== pid) return;
        pid = null;
        var pct = Math.max(5, Math.min(60, Math.round(p.getBoundingClientRect().width / window.innerWidth * 100)));
        CF.setCfg('dom', 'width', pct);
    }
    function cancel(e) {
        if (pid == null || e.pointerId !== pid) return;
        pid = null; domLayout(); domDraw(true);
    }
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', cancel);
}
function domLayout() {
    if (!dom.el) { syncDomBtn(); return; }
    dom.sizeDirty = true;
    var w = dom.shut ? 0 : domWidthPx(CF.S('dom').width);
    dom.el.style.width = w ? w + 'px' : '';
    dom.el.classList.toggle('shut', dom.shut);
    dom.el.classList.toggle('narrow', !dom.shut && w < 130);
    Array.prototype.forEach.call(dom.el.querySelectorAll('.fp-tab'), function (b) { b.classList.toggle('on', b.getAttribute('data-t') === dom.tab); });
    dom.el.querySelector('.fp-shut').textContent = dom.shut ? '◂' : '▸';
    dom.cv.style.display = dom.tab === 'book' && !dom.shut ? 'block' : 'none';
    dom.list.style.display = dom.tab === 'tape' && !dom.shut ? 'block' : 'none';
    syncDomBtn();
}
function domSyncTimer() {
    if (!dom.on || dom.shut) { clearInterval(dom.timer); dom.timer = 0; dom.timerMs = 0; return; }
    // the ladder's book comes twice a second (빠른 갱신: ten times); drawn 5 times a second it cost more than the whole chart
    var ms = dom.fastOn ? 100 : dom.tab === 'book' ? 400 : 200;
    if (dom.timer && dom.timerMs === ms) return;
    clearInterval(dom.timer); dom.timerMs = ms;
    dom.timer = setInterval(function () {
        if (document.hidden || !CF.active()) return;
        if (dom.pend && Date.now() - dom.pend.T > 300) { domOrder(dom.pend); dom.pend = null; dom.tver++; }
        domDraw(false);
    }, ms);
}
function domFast() {                                    // 100 ms book only while the ladder is on screen and asked for
    var want = dom.on && !dom.shut && dom.tab === 'book' && !!CF.S('dom').fast;
    if (want !== dom.fastOn) { dom.fastOn = want; FL.Book.setFast(want); }
    domSyncTimer();
}
// trades for the tape (the 5-minute traded-at-price column reads E.min directly, eliminating the 20,000-trade buffer)
function domTrade(t) {
    var o = dom.pend;
    if (o && o.T === t.T && o.buy === t.buy && o.src === t.src) { o.q += t.q; o.pq += t.p * t.q; }
    else {
        if (o) domOrder(o);
        dom.pend = { T: t.T, buy: t.buy, q: t.q, pq: t.p * t.q, src: t.src };
    }
    dom.tver++;
}
var TAPE_KEEP = 400;
function domOrder(o) {
    o.p = o.pq / o.q; o.usd = o.pq;
    // newest last, the newest TAPE_KEEP read: an unshift moved the whole list for every order (50 a second when busy)
    dom.orders.push(o); if (dom.orders.length > 2 * TAPE_KEEP) dom.orders.splice(0, dom.orders.length - TAPE_KEEP);
    dom.over++;
}
var XLETTER = { by: 'Y', ok: 'O', hl: 'H' };
function fmtTime(ms) { var d = new Date(ms); return CF.pad2(d.getMinutes()) + ':' + CF.pad2(d.getSeconds()); }   // mm:ss fits a narrow panel
function fmtUsdShort(v) { return v >= 1e6 ? '$' + (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(v >= 1e4 ? 0 : 1) + 'K' : '$' + v.toFixed(0); }
// toLocaleString() with options builds a new formatter on every call: it was the panel's biggest cost per frame (measured,
// one call per row per redraw), so one formatter per number of decimals is kept
var numFmts = {};
function numFmt(dec) { return numFmts[dec] || (numFmts[dec] = new Intl.NumberFormat('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })); }
function domDraw(force) {
    if (!dom.on || !dom.el || dom.shut || document.hidden || !CF.active()) return;
    var tk = CF.C.bg + '|' + CF.C.up + '|' + CF.C.down + '|' + CF.C.inkHi;
    if (dom.themeKey !== tk) { dom.themeKey = tk; force = true; }
    if (dom.tab === 'tape') { tapeDraw(force); return; }
    var B = FL.Book;
    if (!B.has) return;
    if (!force && !dom.sizeDirty && B.ver === dom.ver && dom.tver === dom.tverDrawn) return;
    dom.ver = B.ver; dom.tverDrawn = dom.tver;
    var cv = dom.cv, dpr = window.devicePixelRatio || 1;
    if (dom.sizeDirty || !dom.w || !dom.h) {
        var r = cv.parentNode.getBoundingClientRect();
        dom.w = Math.floor(r.width); dom.h = Math.floor(r.height);
        dom.sizeDirty = false;
    }
    var W = dom.w, H = dom.h;
    if (W < 20 || H < 40) return;
    var cw = Math.round(W * dpr), ch = Math.round(H * dpr);
    if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; cv.style.width = W + 'px'; cv.style.height = H + 'px'; }
    var ctx = cv.getContext('2d'); ctx.setTransform(cw / W, 0, 0, ch / H, 0, 0); ctx.clearRect(0, 0, W, H);
    var cfg = CF.S('dom'), q = B.quotes(); if (!q) return;
    var step = domStep(), rowH = 17, midH = 30, GH = 18, n = Math.max(3, Math.floor((H - midH - GH) / 2 / rowH));
    var a0 = Math.ceil(q.ask / step - 1e-9), b0 = Math.floor(q.bid / step + 1e-9);
    // the rows' resting size: the whole book is walked only when it changed. The ladder redraws 5 times a second for the
    // trades (last price, traded column) while the 500 ms book changes twice, and the walk is over every level held
    // (thousands on a busy coin, far more than the rows on screen).
    var asks, bids, med, sumA, sumB, max, i, bk = B.ver + '|' + step + '|' + a0 + '|' + b0 + '|' + n + '|' + (cfg.cum ? 1 : 0), bc = dom.bkCache;
    if (bc && bc.k === bk) { asks = bc.asks; bids = bc.bids; med = bc.med; sumA = bc.sumA; sumB = bc.sumB; max = bc.max; }
    else {
        asks = new Float64Array(n); bids = new Float64Array(n);
        B.asks.forEach(function (qty, p) { var k = Math.ceil(p / step - 1e-9) - a0; if (k >= 0 && k < n) asks[k] += qty; });
        B.bids.forEach(function (qty, p) { var k = b0 - Math.floor(p / step + 1e-9); if (k >= 0 && k < n) bids[k] += qty; });
        var single = Array.prototype.slice.call(asks).concat(Array.prototype.slice.call(bids)).filter(function (v) { return v > 0; }).sort(function (x, y) { return x - y; });
        med = single.length ? single[Math.floor(single.length / 2)] : 0;
        sumA = 0; sumB = 0; for (i = 0; i < n; i++) { sumA += asks[i]; sumB += bids[i]; }
        if (cfg.cum) { for (i = 1; i < n; i++) { asks[i] += asks[i - 1]; bids[i] += bids[i - 1]; } }
        max = 0; for (i = 0; i < n; i++) max = Math.max(max, asks[i], bids[i]); if (!max) max = 1;
        dom.bkCache = { k: bk, asks: asks, bids: bids, med: med, sumA: sumA, sumB: sumB, max: max };
    }
    // liquidity a second or two ago, per row, to show what was added or pulled since
    var nowMs = Date.now(), ref = null;
    dom.snaps = dom.snaps || [];
    var needSnap = !dom.snaps.length || nowMs - dom.snaps[dom.snaps.length - 1].t >= 700, cur = needSnap ? new Map() : null;
    for (i = 0; i < dom.snaps.length; i++) if (dom.snaps[i].step === step && nowMs - dom.snaps[i].t >= 1500) ref = dom.snaps[i];
    // traded in the last 5 minutes, per row: cached per trade version & grid so 100ms book diffs don't rescan E.min
    var tBuy = null, tSell = null, tmax = 0;
    if (cfg.traded && E.tick > 0) {
        var nowSec = Math.floor(nowMs / 1000), minBucket = nowSec - (nowSec % 60), sKey = srcKey(), mid = (q.bid + q.ask) / 2;
        var trk = E.ver + '|' + minBucket + '|' + step + '|' + a0 + '|' + b0 + '|' + Math.round(mid / step * 10) + '|' + n + '|' + sKey;
        if (dom.trCache && dom.trCache.k === trk) {
            tBuy = dom.trCache.b; tSell = dom.trCache.s; tmax = dom.trCache.m;
        } else {
            tBuy = new Float64Array(n * 2); tSell = new Float64Array(n * 2);
            var mt0 = minBucket - 240, srcList = sKey.split(','), tk = E.tick;
            for (var mt = mt0; mt <= nowSec; mt += 60) {
                var mm = E.min.get(mt); if (!mm) continue;
                for (var si = 0; si < srcList.length; si++) {
                    var srcObj = mm.src[srcList[si]]; if (!srcObj) continue;
                    srcObj.b.forEach(function (q, kTick) {
                        var p = kTick * tk, ka = Math.ceil(p / step - 1e-9) - a0, kb = b0 - Math.floor(p / step + 1e-9);
                        var idx = p >= mid ? (ka >= 0 && ka < n ? ka : -1) : (kb >= 0 && kb < n ? n + kb : -1);
                        if (idx < 0) return;
                        tBuy[idx] += q; var tot = tBuy[idx] + tSell[idx]; if (tot > tmax) tmax = tot;
                    });
                    srcObj.s.forEach(function (q, kTick) {
                        var p = kTick * tk, ka = Math.ceil(p / step - 1e-9) - a0, kb = b0 - Math.floor(p / step + 1e-9);
                        var idx = p >= mid ? (ka >= 0 && ka < n ? ka : -1) : (kb >= 0 && kb < n ? n + kb : -1);
                        if (idx < 0) return;
                        tSell[idx] += q; var tot = tBuy[idx] + tSell[idx]; if (tot > tmax) tmax = tot;
                    });
                }
            }
            dom.trCache = { k: trk, b: tBuy, s: tSell, m: tmax };
        }
    }
    var stepStr = step.toFixed(10).replace(/0+$/, ''), stepDot = stepStr.indexOf('.');
    var up = CF.C.up, dn = CF.C.down, dec = stepDot < 0 ? 0 : stepStr.length - stepDot - 1, TW = cfg.traded ? (W < 120 ? 8 : 16) : 2;
    // price and size must never touch: shrink the digits until the widest price and size fit with a gap, and in a very
    // narrow panel drop the price's leading digits (the middle row keeps the full price)
    var pxW = function (px, f) { ctx.font = '700 ' + f + 'px ui-monospace, monospace'; return ctx.measureText(px).width; };
    var hiP = (a0 + n) * step, nf = numFmt(dec), pfull = function (v) { return nf.format(v); };
    var cut = 0, FS = W < 100 ? 9 : W < 130 ? 10 : 11;
    function ptxt(v) { var t = pfull(v); if (!cut) return t; t = t.replace(/,/g, ''); var ip = t.split('.')[0]; return ip.length > cut ? t.slice(ip.length - cut) : t; }
    var fitKey = W + '|' + step + '|' + a0 + '|' + n + '|' + TW;
    if (dom.fitCache && dom.fitCache.k === fitKey) {
        FS = dom.fitCache.FS; cut = dom.fitCache.cut;
    } else {
        var fits = function () { return TW + 2 + pxW(ptxt(hiP), FS) + 6 + pxW('9.99K', FS) + 4 <= W; };
        while (!fits() && FS > 8) FS--;
        if (!fits()) { var il = String(Math.floor(hiP)).length; for (cut = il; cut > 2 && !fits(); cut--) { /* fewer leading digits */ } }
        dom.fitCache = { k: fitKey, FS: FS, cut: cut };
    }
    ctx.textBaseline = 'middle';
    dom.geo = [];
    function row(y, price, qty, single, isAsk, idx) {
        var big = med > 0 && single >= med * 3, key = Math.round(price / step);
        if (cur) cur.set(key, single); dom.geo.push({ y0: y, y1: y + rowH, price: price });
        var bw = qty / max * (W - 4);
        ctx.fillStyle = CF.hexA(isAsk ? dn : up, big ? 0.4 : 0.17); ctx.fillRect(W - bw, y + 1, bw, rowH - 2);
        if (cfg.traded && tmax > 0 && tBuy && tSell) {                    // own column on the left: buys on top, sells below
            ctx.fillStyle = CF.hexA(up, 0.85); ctx.fillRect(2, y + 3, tBuy[idx] / tmax * (TW - 4), (rowH - 7) / 2);
            ctx.fillStyle = CF.hexA(dn, 0.85); ctx.fillRect(2, y + 4 + (rowH - 7) / 2, tSell[idx] / tmax * (TW - 4), (rowH - 7) / 2);
        }
        ctx.textAlign = 'left'; ctx.fillStyle = isAsk ? dn : up; ctx.font = (big ? '700 ' : '') + FS + 'px ui-monospace, monospace';
        var pStr = ptxt(price), pRight = TW + 2 + ctx.measureText(pStr).width;
        ctx.fillText(pStr, TW + 2, y + rowH / 2);
        var qStr = qty > 0 ? fmtQ(qty) : '', qW = qStr ? ctx.measureText(qStr).width : 0;
        ctx.textAlign = 'right'; ctx.fillStyle = big ? CF.C.inkHi : CF.hexA(CF.C.ink, 0.85);
        if (qStr) ctx.fillText(qStr, W - 4, y + rowH / 2);
        if (!ref || !cfg.chg) return;
        var was = ref.m.get(key) || 0, d = single - was;
        if (!d || Math.abs(d) < med * 0.5 || Math.abs(d) < 0.3 * Math.max(single, was)) return;
        var col = d > 0 ? (isAsk ? dn : up) : (CF.C.goldInk || '#F0B90B');   // added: the side's color, pulled: amber (darker on light themes)
        if (W >= 150) {
            ctx.font = '600 ' + (FS - 1) + 'px ui-monospace, monospace'; ctx.fillStyle = col;
            var dStr = (d > 0 ? '+' : '−') + fmtQ(Math.abs(d)), dX = W - 8 - qW - 4;
            if (dX - ctx.measureText(dStr).width > pRight + 4) ctx.fillText(dStr, dX, y + rowH / 2);
        }
        ctx.fillStyle = col; ctx.fillRect(W - 3, y + 2, 3, rowH - 4);
    }
    var top = Math.floor(GH + (H - GH) / 2 - midH / 2), ra = cfg.cum ? null : asks, rb = cfg.cum ? null : bids;
    // buy / sell share of the resting size on screen
    var tot = sumA + sumB, sb = tot ? sumB / tot : 0.5;
    ctx.fillStyle = CF.hexA(up, 0.3); ctx.fillRect(0, 0, W * sb, GH - 2);
    ctx.fillStyle = CF.hexA(dn, 0.3); ctx.fillRect(W * sb, 0, W * (1 - sb), GH - 2);
    ctx.font = '600 10px ui-monospace, monospace'; ctx.textBaseline = 'middle';
    ctx.textAlign = 'left'; ctx.fillStyle = up; ctx.fillText((W >= 130 ? '매수 ' : '') + Math.round(sb * 100) + '%', 4, GH / 2 - 1);
    ctx.textAlign = 'right'; ctx.fillStyle = dn; ctx.fillText(Math.round((1 - sb) * 100) + '%' + (W >= 130 ? ' 매도' : ''), W - 4, GH / 2 - 1);
    for (var k = 0; k < n; k++) row(top - (k + 1) * rowH, (a0 + k) * step, asks[k], ra ? ra[k] : asks[k] - (k ? asks[k - 1] : 0), true, k);
    for (k = 0; k < n; k++) row(top + midH + k * rowH, (b0 - k) * step, bids[k], rb ? rb[k] : bids[k] - (k ? bids[k - 1] : 0), false, n + k);
    // middle: last trade price and the row step
    var last = dom.orders[dom.orders.length - 1] || dom.pend, lp = last ? (last.p || last.pq / last.q) : (q.bid + q.ask) / 2;
    ctx.fillStyle = CF.hexA(CF.C.ink, 0.06); ctx.fillRect(0, top, W, midH);
    var mf = FS + 3, mt = CF.fmtPrice(lp), stTxt = W >= 130 ? ('±' + CF.fmtPrice(step)) : '';
    ctx.font = '10px ui-monospace, monospace';
    var stW = stTxt ? ctx.measureText(stTxt).width + 8 : 0;
    while (mf > 8 && pxW(mt, mf) > W - 8 - (mf > 9 ? stW : 0)) mf--;      // the full last price always fits the panel
    ctx.textAlign = 'left'; ctx.font = '700 ' + mf + 'px ui-monospace, monospace'; ctx.fillStyle = last ? (last.buy ? up : dn) : CF.C.ink;
    ctx.fillText(mt, 4, top + midH / 2);
    if (stTxt && 4 + ctx.measureText(mt).width + 6 + stW - 8 <= W - 4) { ctx.textAlign = 'right'; ctx.font = '10px ui-monospace, monospace'; ctx.fillStyle = CF.hexA(CF.C.inkDim, 0.9); ctx.fillText(stTxt, W - 4, top + midH / 2); }
    if (cur) {
        dom.snaps.push({ t: nowMs, step: step, m: cur });
        while (dom.snaps.length && nowMs - dom.snaps[0].t > 3500) dom.snaps.shift();
    }
}
// a tap on a ladder row: draw a line there or set an alert at that price
function domTap(e) {
    var r = dom.cv.getBoundingClientRect(), y = e.clientY - r.top, hit = null;
    (dom.geo || []).forEach(function (g) { if (y >= g.y0 && y < g.y1) hit = g; });
    if (!hit) return;
    var p = hit.price, rows = [];
    var line = document.createElement('button'); line.className = 'row-opt'; line.innerHTML = '<span>수평선 그리기<small>' + CF.fmtPrice(p) + '에 선을 그어요</small></span>';
    line.onclick = function () { CF.closeSheet(); CF.addHline(p); };
    rows.push(line);
    if (CF.alertAt) {
        var al = document.createElement('button'); al.className = 'row-opt'; al.innerHTML = '<span>이 가격 알람<small>' + CF.fmtPrice(p) + ' 돌파 · 이탈 시 알림</small></span>';
        al.onclick = function () { CF.alertAt(p); };
        rows.push(al);
    }
    CF.openSheet(CF.fmtPrice(p), rows);
}
function tapePoolInit() {
    if (dom.tapePool) return;
    dom.list.textContent = '';
    var emp = document.createElement('div'); emp.className = 'tp-empty'; emp.textContent = '체결을 기다리는 중…';
    dom.list.appendChild(emp);
    dom.tapeEmpty = emp;
    dom.tapePool = [];
}
function tapeRowAt(idx) {
    var row = dom.tapePool[idx];
    if (row) return row;
    var el = document.createElement('div'); el.className = 'tp';
    var st = document.createElement('span'); st.className = 't';
    var sx = document.createElement('span'); sx.className = 'x';
    var sp = document.createElement('span'); sp.className = 'p';
    var sv = document.createElement('span'); sv.className = 'v';
    el.appendChild(st); el.appendChild(sx); el.appendChild(sp); el.appendChild(sv);
    dom.list.appendChild(el);
    row = { el: el, t: st, x: sx, p: sp, v: sv };
    dom.tapePool[idx] = row;
    return row;
}
function tapeDraw(force) {
    if (!force && dom.over === dom.tapeDrawn) return;
    dom.tapeDrawn = dom.over;
    tapePoolInit();
    var cfg = CF.S('dom'), min = +cfg.min, big = +cfg.big, shown = 0;
    for (var i = dom.orders.length - 1; i >= Math.max(0, dom.orders.length - TAPE_KEEP) && shown < 120; i--) {
        var o = dom.orders[i]; if (o.usd < min) continue;
        var row = tapeRowAt(shown++), col = o.buy ? CF.C.up : CF.C.down, hi = o.usd >= big;
        row.el.style.display = '';
        row.el.className = hi ? 'tp big' : 'tp';
        row.el.style.background = hi ? CF.hexA(col, 0.22) : '';
        row.t.textContent = fmtTime(o.T);
        if (o.src && o.src !== 'bn') { row.x.style.display = ''; row.x.textContent = XLETTER[o.src] || ''; }
        else row.x.style.display = 'none';
        row.p.style.color = col; row.p.textContent = CF.fmtPrice(o.p);
        row.v.style.color = hi ? CF.C.inkHi : col; row.v.textContent = fmtUsdShort(o.usd);
    }
    for (var j = shown; j < dom.tapePool.length; j++) dom.tapePool[j].el.style.display = 'none';
    dom.tapeEmpty.style.display = shown ? 'none' : '';
}
var domHandler = null;
function domSyncStream() {
    var open = dom.on && !dom.shut;
    var wantBook = open && dom.tab === 'book';
    var wantEng = open && (dom.tab === 'tape' || !!CF.S('dom').traded);
    if (wantBook !== !!dom.bookOn) {
        dom.bookOn = wantBook;
        if (wantBook) FL.Book.start(); else FL.Book.stop();
    }
    if (wantEng !== !!dom.engOn) {
        dom.engOn = wantEng;
        if (wantEng) {
            engineUse(false);
            E.listeners.push(domHandler = domTrade);
        } else {
            var i = E.listeners.indexOf(domHandler); if (i >= 0) E.listeners.splice(i, 1);
            domHandler = null;
            engineRelease(false);
        }
    }
}
CF.registerFeature('dom', {
    start: function () {
        dom.on = true; dom.orders = []; dom.snaps = []; dom.geo = []; dom.pend = null; dom.ver = -1; dom.over = 0; dom.tapeDrawn = -1; dom.sizeDirty = true; dom.trCache = null; dom.bkCache = null;
        domBuild(); dom.el.style.display = '';
        if (dom.cv && dom.cv.width) dom.cv.getContext('2d').clearRect(0, 0, dom.cv.width, dom.cv.height);
        if (dom.tab === 'tape' && !dom.shut) tapeDraw(true);
        domFast(); domSyncStream(); domLayout();
        window.addEventListener('resize', domLayout);
    },
    stop: function () {
        dom.on = false; dom.orders = []; dom.pend = null; dom.snaps = []; dom.geo = []; dom.trCache = null; dom.bkCache = null;
        clearInterval(dom.timer); dom.timer = 0; dom.timerMs = 0;
        domSyncStream();
        if (dom.fastOn) { dom.fastOn = false; FL.Book.setFast(false); }
        if (dom.el) dom.el.style.display = 'none';
        syncDomBtn();
        window.removeEventListener('resize', domLayout);
    }
});

// =====================================================================================================
// Other exchanges: live trades of the same perpetual from Bybit, OKX and Hyperliquid, converted to the
// Binance contract's price and size units, added to the engine as their own sources (footprint, tape, ladder volume).
// Bybit & OKX share the multiplexed WebSocket hub in flow.js (FL.xHub) instead of opening duplicate sockets.
// =====================================================================================================
CF.defineSettings('xex', {
    title: '거래소 합산', onChange: function () { xApply(); CF.redraw(); xcChanged(); },
    fields: [
        { k: 'by', t: 'bool', label: 'Bybit', def: true },
        { k: 'ok', t: 'bool', label: 'OKX', def: true },
        { k: 'hl', t: 'bool', label: 'Hyperliquid', def: true }
    ]
});
var X = { want: false, conns: {}, status: {}, sym: null };
var XNAME = { bn: 'Binance', by: 'Bybit', ok: 'OKX', hl: 'Hyperliquid' };
// "1000PEPEUSDT" -> { base: 'PEPE', mult: 1000 }
function splitSym(sym) {
    var m = /^(1000000|10000|1000|100|1M)?([A-Z0-9]+?)USDT$/.exec(sym); if (!m) return null;
    var mult = { '1000000': 1e6, '10000': 1e4, '1000': 1e3, '100': 100, '1M': 1e6 }[m[1]] || 1;
    return { base: m[2], mult: mult };
}
function refPrice() { var cs = CF.candles(); return cs.length ? cs[cs.length - 1].close : 0; }
function xTrade(src, T, p, q, buy, sym) {
    var st = X.status[src];
    if (!st || st.state === 'mismatch' || (sym && sym !== X.sym)) return;
    var ref = refPrice();
    if (ref && Math.abs(p / ref - 1) > 0.01) {                         // wrong pairing (another coin, other units): drop it
        if (++st.bad > 5) { st.state = 'mismatch'; var c = X.conns[src]; if (c) c.close(); CF.scheduleLegend(); }
        return;
    }
    var prevState = st.state;
    st.bad = 0; st.state = 'live'; st.n++;
    if (prevState !== 'live') CF.scheduleLegend();
    xcAdd(src, T, p, q, buy);
    if (!E.users || !E.tick || E.sym !== X.sym) return;                  // the CVD alone: no footprint or tape to feed
    addTrade(src, T, p, q, buy);
    for (var i = 0; i < E.listeners.length; i++) { try { E.listeners[i]({ src: src, T: T, p: p, q: q, buy: buy }); } catch (e) { console.error(e); } }
}
function xStateSet(src, st) {
    if (!X.status[src] || X.status[src].state === 'mismatch' || X.status[src].state === st) return;
    X.status[src].state = st;
    CF.scheduleLegend();
}
var XS = {
    by: function (sym) {
        var sub = FL.xHub.by.sub('publicTrade.' + sym, function (m) {
            if (!Array.isArray(m.data)) return;
            m.data.forEach(function (t) { xTrade('by', +t.T, +t.p, +t.v, t.S === 'Buy', sym); });
        }, function (st) { xStateSet('by', st); }, function () {
            if (X.status.by) X.status.by.state = 'none';
            sub.close(); CF.scheduleLegend();
        });
        return sub;
    },
    ok: function (sym) {
        var sp = splitSym(sym); if (!sp) return null;
        var inst = sp.base + '-USDT-SWAP', sub = null, dead = false;
        FL.okxCt(inst).then(function (ct) {
            if (dead || !X.status.ok || X.status.ok.sym !== sym) return;           // stopped meanwhile
            if (!(ct > 0)) { X.status.ok.state = 'none'; CF.scheduleLegend(); return; }
            sub = FL.xHub.ok.sub({ channel: 'trades', instId: inst }, function (m) {
                if (!Array.isArray(m.data)) return;
                m.data.forEach(function (t) { xTrade('ok', +t.ts, +t.px * sp.mult, +t.sz * ct / sp.mult, t.side === 'buy', sym); });
            }, function (st) { xStateSet('ok', st); }, function () {
                if (X.status.ok) X.status.ok.state = 'none';
                if (sub) sub.close(); CF.scheduleLegend();
            });
        });
        return { close: function () { dead = true; if (sub) sub.close(); } };
    },
    hl: function (sym) {
        var sp = splitSym(sym); if (!sp || (sp.mult !== 1 && sp.mult !== 1000)) return null;
        var coin = (sp.mult === 1000 ? 'k' : '') + sp.base;                      // Hyperliquid lists 1000x coins as kPEPE, kSHIB ...
        return FL.xSock('wss://api.hyperliquid.xyz/ws', function (ws) {
            ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: coin } }));
        }, function (m) {
            if (m.channel === 'error') { if (X.status.hl) X.status.hl.state = 'none'; X.conns.hl && X.conns.hl.close(); CF.scheduleLegend(); return; }
            if (m.channel !== 'trades' || !Array.isArray(m.data)) return;
            m.data.forEach(function (t) { if (t.coin === coin) xTrade('hl', +t.time, +t.px, +t.sz, t.side === 'B', sym); });   // side = the taker's side
        }, JSON.stringify({ method: 'ping' }), 50000, function (st) { xStateSet('hl', st); });
    }
};
// the streams run while something adds them up: the footprint / DOM engine, or the CVD
function cvdUses() { return !!(CF.ind.cvd && CF.S('cvd').xex); }
function xNeeded() { return X.want && (E.users > 0 || cvdUses()); }
function xSync() { if (xNeeded()) xStart(); else if (Object.keys(X.conns).length) xStop(); }
function xStart() {
    if (!xNeeded()) return;
    var cfg = CF.S('xex'), sym = CF.symbol();
    if (X.sym !== sym) { xStop(); X.sym = sym; }
    xcOpen(sym);
    Object.keys(XS).forEach(function (id) {
        if (!cfg[id] || X.conns[id]) return;
        X.status[id] = { state: 'wait', bad: 0, n: 0, sym: sym };
        var c = XS[id](sym);
        if (!c) { X.status[id].state = 'none'; return; }
        X.conns[id] = c;
    });
}
function xStop() {
    Object.keys(X.conns).forEach(function (id) { try { X.conns[id].close(); } catch (e) { /* ignore */ } });
    X.conns = {}; X.status = {};
    xcSave();
}
// an exchange switched on or off in the settings: open or close that one only (the others keep their sockets)
function xApply() {
    if (!X.want) return;
    var cfg = CF.S('xex');
    Object.keys(X.status).forEach(function (id) {
        if (cfg[id]) return;
        var c = X.conns[id];
        if (c) { try { c.close(); } catch (e) { /* ignore */ } }
        delete X.conns[id]; delete X.status[id];
    });
    xStart();
}

// ---- the other exchanges' CVD: taker buys and sells per minute and exchange (coins and dollars), kept 48 hours -----------
var XC = { sym: null, gen: 0, min: new Map(), dirty: new Set(), saveT: 0, lo: Infinity, hi: -Infinity, loading: false };
var xdbP = null;
function xdb() {
    if (xdbP) return xdbP;
    xdbP = new Promise(function (res) {
        try {
            var r = indexedDB.open('cf_xcvd', 1);
            r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains('min')) r.result.createObjectStore('min'); };
            r.onsuccess = function () { var d = r.result; d.onversionchange = function () { d.close(); xdbP = null; }; d.onclose = function () { xdbP = null; }; res(d); };
            r.onerror = r.onblocked = function () { xdbP = null; res(null); };
        } catch (e) { xdbP = null; res(null); }
    });
    return xdbP;
}
function xcCut() { return Math.floor(Date.now() / 1000) - KEEP_DB_H * 3600; }
function xcSpan(mt) { if (mt < XC.lo) XC.lo = mt; if (mt > XC.hi) XC.hi = mt; }
function xcOpen(sym) {
    if (XC.sym === sym) return;
    xcSave();
    var gen = ++XC.gen;
    XC.sym = sym; XC.min = new Map(); XC.dirty = new Set(); XC.lo = Infinity; XC.hi = -Infinity; XC.loading = true;
    var cut = xcCut();
    xdb().then(function (d) {
        if (!d || XC.gen !== gen) { if (XC.gen === gen) XC.loading = false; return; }
        try {
            var tx = d.transaction('min', 'readwrite'), got = 0;
            tx.objectStore('min').openCursor(IDBKeyRange.bound(keyOf(sym, '0000000000'), keyOf(sym, '9999999999'))).onsuccess = function (e) {
                var c = e.target.result; if (!c) return;
                var mt = +String(c.key).split('|')[1];
                if (mt < cut) c.delete();
                else if (XC.gen === gen && c.value) {
                    // a minute that is also live again (left and came back within it): the two halves add up
                    var m = XC.min.get(mt), v = c.value;
                    if (!m) { XC.min.set(mt, v); xcSpan(mt); }
                    else Object.keys(v).forEach(function (id) { var a = m[id] || (m[id] = [0, 0, 0, 0]); for (var k = 0; k < 4; k++) a[k] += v[id][k]; });
                    got++;
                }
                c.continue();
            };
            tx.oncomplete = function () {
                if (XC.gen !== gen) return;
                XC.loading = false;
                if (got) xcChanged();
                if (XC.dirty.size && !XC.saveT) XC.saveT = setTimeout(xcSave, 30000);
            };
            tx.onerror = function () { if (XC.gen === gen) XC.loading = false; };
        } catch (e) { if (XC.gen === gen) XC.loading = false; /* storage gone: live trades still add up */ }
    });
}
function xcAdd(src, T, p, q, buy) {
    if (!XC.sym || XC.sym !== X.sym) return;
    var mt = minuteOf(T), m = XC.min.get(mt);
    if (!m) { m = {}; XC.min.set(mt, m); xcSpan(mt); }
    var a = m[src] || (m[src] = [0, 0, 0, 0]);
    if (buy) { a[0] += q; a[2] += p * q; } else { a[1] += q; a[3] += p * q; }
    XC.dirty.add(mt);
    if (!XC.saveT) XC.saveT = setTimeout(xcSave, 30000);
}
function xcSave() {
    clearTimeout(XC.saveT); XC.saveT = 0;
    if (!XC.sym || !XC.dirty.size || XC.loading) return;
    var sym = XC.sym, cut = xcCut(), rows = [];
    XC.dirty.forEach(function (mt) { var m = XC.min.get(mt); if (m && mt >= cut) rows.push([keyOf(sym, mt), m]); });
    XC.dirty.clear();
    XC.lo = Infinity;
    XC.min.forEach(function (m, mt) { if (mt < cut) XC.min.delete(mt); else xcSpan(mt); });
    xdb().then(function (d) {
        if (!d) return;
        try { var st = d.transaction('min', 'readwrite').objectStore('min'); rows.forEach(function (r) { st.put(r[1], r[0]); }); }
        catch (e) { /* storage full or gone */ }
    });
}
// the other exchanges' delta of the candle [t0, t1) (s), from the exchanges chosen in the settings; null where none was recorded
function xcDelta(t0, t1, usd) {
    if (XC.sym !== CF.symbol() || t1 <= XC.lo || t0 > XC.hi) return null;
    var cfg = CF.S('xex'), d = 0, any = false, end = Math.min(t1, XC.hi + 60);
    for (var mt = Math.max(t0 - (t0 % 60), XC.lo); mt < end; mt += 60) {
        var m = XC.min.get(mt); if (!m) continue;
        for (var id in m) { if (!cfg[id]) continue; var v = m[id]; d += usd ? v[2] - v[3] : v[0] - v[1]; any = true; }
    }
    return any ? d : null;
}
// a coin that is never opened again never reaches the clean-up in load() and xcOpen(): once per session, drop what is past the keep window for every coin
function sweepOld(open) {
    var cut = Math.floor(Date.now() / 1000) - KEEP_DB_H * 3600;
    open().then(function (d) {
        if (!d) return;
        try {
            var st = d.transaction('min', 'readwrite').objectStore('min');
            st.openKeyCursor().onsuccess = function (e) {
                var c = e.target.result; if (!c) return;
                if (+String(c.key).split('|')[1] < cut) st.delete(c.primaryKey);
                c.continue();
            };
        } catch (e) { /* the next session tries again */ }
    });
}
// It used to run only while the footprint (or the other exchanges' CVD) was on at that moment, so the minutes of a
// feature turned off for good, or simply off at that moment, stayed on the phone forever (megabytes per coin and day).
// Now it runs for each store the phone holds, used or not, once the chart is on screen; a store never created is not
// created for it (that would be an empty database on every phone).
// Off screen it waits for the chart to come back (it woke the page every 10 minutes to look).
var sweepWait = false;
function sweepKept() {
    if (document.hidden || !CF.active()) { sweepWait = true; return; }
    var has = window.indexedDB && typeof indexedDB.databases === 'function'
        ? indexedDB.databases().then(function (l) { var n = {}; (l || []).forEach(function (x) { n[x.name] = 1; }); return n; }, function () { return null; })
        : Promise.resolve(null);
    has.then(function (n) {
        if (n ? n.cf_orderflow : E.users) sweepOld(db);
        if (n ? n.cf_xcvd : CF.ind.xex) sweepOld(xdb);
    });
}
setTimeout(sweepKept, 30000);
CF.onActive(function (on) { if (on && sweepWait) { sweepWait = false; setTimeout(sweepKept, 30000); } });
function xcChanged() { if (CF.ind.cvd) CF.scheduleRefresh(true); }
CF.cvdExtra(xcDelta);
CF.onData(function (kind) { if (kind === 'all') xSync(); });
document.addEventListener('visibilitychange', function () { if (document.hidden) xcSave(); });
// sources the footprint adds up: Binance and every other exchange that delivered trades for this coin
function liveSources() {
    var ids = ['bn'];
    Object.keys(X.status).forEach(function (id) { var st = X.status[id]; if (st && st.n > 0 && st.state !== 'mismatch') ids.push(id); });
    return ids;
}
function xLegend() {
    if (!X.want) return '';
    // it adds to the CVD, the footprint and the DOM's tape; with none of them on there is nothing to add to
    if (!E.users && !cvdUses()) return '<span style="color:' + (CF.C.goldInk || '#F0B90B') + '">CVD, 풋프린트, 호가 · 체결 패널 중 하나를 켜 주세요</span>';
    var parts = [];
    Object.keys(X.status).forEach(function (id) {
        var st = X.status[id], txt = st.state === 'live' ? '✓' : st.state === 'none' ? '없음' : st.state === 'mismatch' ? '제외' : '연결 중';
        parts.push(XNAME[id] + ' ' + txt);
    });
    return parts.length ? '<span style="color:' + CF.C.inkDim + '">' + parts.join(' · ') + '</span>' : '';
}
CF.registerFeature('xex', {
    legend: xLegend,
    start: function () { X.want = true; xStart(); xcChanged(); },
    stop: function () { X.want = false; xStop(); xcChanged(); }
});

window.__of = { E: E, X: X, XC: XC, cells: cells, fp: fp, dom: dom, fpInspect: fpInspect, save: save, coverOf: coverOf,
    // for pro.js (order-size CVD, briefing)
    use: engineUse, release: engineRelease, sizes: sizes, histHours: histHours };
})();
