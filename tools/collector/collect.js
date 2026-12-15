// CoinFloat collector (prototype). Records public exchange streams around the clock so the chart has history it cannot
// get from the exchanges: order-book liquidity per price cell (heatmap), taker buys/sells per minute and order size
// (CVD) and liquidations per minute from Binance, Bybit and OKX. Serves what it recorded over HTTP for the chart page.
//
//   deno run --allow-net --allow-read --allow-write tools/collector/collect.js --sym BTCUSDT --out tools/collector/data
//
// Options: --sym BTCUSDT,ETHUSDT  --out <dir>  --port 8766  --every 5 (seconds per book sample)  --range 10 (+/- % of price)
// Files: <out>/<SYM>/<YYYY-MM-DD>.book.ndjson (one line per sample) and .flow.ndjson (one line per minute), UTC days.
// See docs/collector.md for the format and the plan.

var args = parseArgs(Deno.args);
var SYMS = String(args.sym || 'BTCUSDT').toUpperCase().split(',');
var OUT = args.out || 'tools/collector/data';
var PORT = +(args.port || 8766);
var EVERY = Math.max(1, +(args.every || 5));
var RANGE = Math.max(0.5, +(args.range || 10)) / 100;   // multi-day charts span +/-10 % and more
var SIZE_EDGES = [1e3, 1e4, 1e5, 1e6];        // same order-size classes as orderflow.js
var FAPI = 'https://fapi.binance.com';

function parseArgs(a) {
    var o = {};
    for (var i = 0; i < a.length; i++) if (a[i].indexOf('--') === 0) { o[a[i].slice(2)] = a[i + 1] && a[i + 1].indexOf('--') !== 0 ? a[++i] : true; }
    return o;
}
function log() { console.log.apply(console, [new Date().toISOString().slice(11, 19)].concat([].slice.call(arguments))); }
function day(sec) { return new Date(sec * 1000).toISOString().slice(0, 10); }
function niceCell(x) {                          // 1, 2, 2.5, 5 x 10^k closest below x
    var e = Math.pow(10, Math.floor(Math.log10(x))), m = x / e;
    return (m >= 5 ? 5 : m >= 2.5 ? 2.5 : m >= 2 ? 2 : 1) * e;
}
function sizeClass(usd) { for (var i = 0; i < SIZE_EDGES.length; i++) if (usd < SIZE_EDGES[i]) return i; return SIZE_EDGES.length; }
function getJson(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error(r.status + ' ' + url); return r.json(); }); }

// ---- files ---------------------------------------------------------------------------------------------------------------
var files = {};                                 // path -> open file
async function append(sym, kind, sec, obj) {
    var dir = OUT + '/' + sym, path = dir + '/' + day(sec) + '.' + kind + '.ndjson';
    if (!files[path]) {
        await Deno.mkdir(dir, { recursive: true });
        Object.keys(files).forEach(function (p) { if (p.indexOf(dir + '/') === 0 && p.slice(-kind.length - 7) === kind + '.ndjson' && p !== path) { files[p].close(); delete files[p]; } });
        files[path] = await Deno.open(path, { create: true, append: true });
    }
    await files[path].write(new TextEncoder().encode(JSON.stringify(obj) + '\n'));
}

// ---- websocket with reconnect ---------------------------------------------------------------------------------------------
function socket(name, url, onOpen, onMsg, ping, pingMs) {
    var s = { ws: null, delay: 1000, timer: null, pinger: null, onReopen: null };
    function open() {
        var ws; try { ws = new WebSocket(url); } catch (e) { retry(); return; }
        s.ws = ws;
        ws.onopen = function () { s.delay = 1000; log(name, 'open'); onOpen(ws); if (ping) s.pinger = setInterval(function () { try { ws.send(ping); } catch (e) { /* closing */ } }, pingMs); };
        ws.onmessage = function (e) { var m; try { m = JSON.parse(e.data); } catch (x) { return; } onMsg(m); };
        ws.onclose = function () { clearInterval(s.pinger); log(name, 'closed, retry in', s.delay / 1000, 's'); retry(); };
        ws.onerror = function () { /* onclose follows */ };
    }
    function retry() { clearTimeout(s.timer); s.timer = setTimeout(open, s.delay); s.delay = Math.min(s.delay * 2, 60000); }
    open();
    return s;
}

// ---- one coin ---------------------------------------------------------------------------------------------------------
function Coin(sym) {
    this.sym = sym; this.base = sym.replace(/USDT$/, '');
    this.bids = new Map(); this.asks = new Map(); this.has = false; this.syncing = true; this.buf = []; this.lastU = 0; this.first = false;
    this.snapAt = 0; this.cell = 0;
    this.min = {};                              // minute (s) -> bucket being filled
    this.order = null;                          // Binance aggTrades of one taker order being put back together
    this.okCt = 0;
    this.stat = { samples: 0, minutes: 0, resyncs: 0, trades: { bn: 0, by: 0, ok: 0 }, liqs: { bn: 0, by: 0, ok: 0 } };
}
Coin.prototype.bucket = function (ms) {
    var m = Math.floor(ms / 60000) * 60;
    return this.min[m] || (this.min[m] = { t: m, o: 0, h: 0, l: 0, c: 0, tr: { bn: [0, 0], by: [0, 0], ok: [0, 0] }, sz: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], liq: { bn: [0, 0], by: [0, 0], ok: [0, 0] } });
};
Coin.prototype.trade = function (ex, ms, p, q, buy) {
    if (!(Date.now() - ms < 90000)) { this.stat.late = (this.stat.late || 0) + 1; return; }
    var b = this.bucket(ms), usd = p * q;
    b.tr[ex][buy ? 0 : 1] += usd; this.stat.trades[ex]++;
    if (ex === 'bn') {
        if (!b.o) b.o = b.h = b.l = p;
        if (p > b.h) b.h = p; if (p < b.l) b.l = p; b.c = p;
    }
};
// OKX's liquidation channel also replays events hours old; a minute already written is not reopened
Coin.prototype.liq = function (ex, ms, longLiq, usd) {
    if (!(Date.now() - ms < 90000)) { this.stat.late = (this.stat.late || 0) + 1; return; }
    this.bucket(ms).liq[ex][longLiq ? 0 : 1] += usd; this.stat.liqs[ex]++;
};
// Binance: one market order walking the book arrives as several aggTrades with the same time and side
Coin.prototype.sizeFeed = function (T, usd, buy) {
    var o = this.order;
    if (o && o.T === T && o.buy === buy) { o.usd += usd; return; }
    if (o) this.bucket(o.T).sz[2 * sizeClass(o.usd) + (o.buy ? 0 : 1)] += o.usd;
    this.order = { T: T, buy: buy, usd: usd };
};
Coin.prototype.flushMinutes = function () {
    var now = Date.now() / 1000, self = this;
    Object.keys(this.min).forEach(function (k) {
        if (+k + 60 + 3 > now) return;          // a few seconds of grace for late prints
        var b = self.min[k]; delete self.min[k];
        var r = function (a) { return [Math.round(a[0]), Math.round(a[1])]; };
        append(self.sym, 'flow', b.t, { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c,
            tr: { bn: r(b.tr.bn), by: r(b.tr.by), ok: r(b.tr.ok) }, sz: b.sz.map(Math.round),
            liq: { bn: r(b.liq.bn), by: r(b.liq.by), ok: r(b.liq.ok) } }).catch(function (e) { log('write', e.message); });
        self.stat.minutes++;
    });
};

// ---- Binance order book (same chain rules as Book in flow.js) ---------------------------------------------------------------
function applyDiff(bids, asks, d) {
    var i, l;
    for (i = 0; i < d.b.length; i++) { l = d.b[i]; if (+l[1] === 0) bids.delete(+l[0]); else bids.set(+l[0], +l[1]); }
    for (i = 0; i < d.a.length; i++) { l = d.a[i]; if (+l[1] === 0) asks.delete(+l[0]); else asks.set(+l[0], +l[1]); }
}
Coin.prototype.snapshot = function () {
    var self = this; this.syncing = true; this.buf = []; this.snapAt = Date.now();
    getJson(FAPI + '/fapi/v1/depth?symbol=' + this.sym + '&limit=1000').then(function (snap) {
        var nb = new Map(), na = new Map(), id = snap.lastUpdateId, last = id, ok = true, started = false;
        snap.bids.forEach(function (l) { nb.set(+l[0], +l[1]); });
        snap.asks.forEach(function (l) { na.set(+l[0], +l[1]); });
        self.buf.forEach(function (d) {
            if (!ok || d.u < id) return;
            if (!started) { if (d.U > id + 1) { ok = false; return; } started = true; }
            else if (d.pu !== last) { ok = false; return; }
            applyDiff(nb, na, d); last = d.u;
        });
        if (!ok) { setTimeout(function () { self.snapshot(); }, 1500); return; }
        self.bids = nb; self.asks = na; self.lastU = last; self.first = !started; self.buf = []; self.syncing = false; self.has = true;
    }).catch(function (e) { log(self.sym, 'snapshot', e.message); setTimeout(function () { self.snapshot(); }, 5000); });
};
Coin.prototype.resync = function () {
    if (this.syncing) return;
    this.stat.resyncs++; this.syncing = true; this.buf = [];
    var self = this; setTimeout(function () { self.snapshot(); }, Math.max(0, 3000 - (Date.now() - this.snapAt)));
};
Coin.prototype.onDiff = function (d) {
    if (this.syncing) { this.buf.push(d); if (this.buf.length > 600) this.buf.shift(); return; }
    if (d.u < this.lastU) return;
    if (this.first) { if (d.U > this.lastU + 1) { this.resync(); return; } this.first = false; }
    else if (d.pu !== this.lastU) { this.resync(); return; }
    applyDiff(this.bids, this.asks, d); this.lastU = d.u;
};
Coin.prototype.mid = function () {
    var b = -Infinity, a = Infinity;
    this.bids.forEach(function (q, p) { if (p > b) b = p; });
    this.asks.forEach(function (q, p) { if (p < a) a = p; });
    return isFinite(b) && isFinite(a) && b < a ? (b + a) / 2 : 0;
};
// One sample: dollars resting per price cell from mid-RANGE to mid+RANGE, in $1K, cell index = floor(price / cell).
// Bids and asks share the array (bids sit below the mid, asks above), as the heatmap draws them.
Coin.prototype.sample = function () {
    if (!this.has || this.syncing) return;
    var mid = this.mid(); if (!mid) return;
    if (!this.cell) this.cell = niceCell(mid * 0.00025);                   // ~2.5 bp: BTC $20-25 cells
    var c = this.cell, lo = mid * (1 - RANGE), hi = mid * (1 + RANGE), i0 = Math.floor(lo / c), n = Math.floor(hi / c) - i0 + 1;
    var v = new Float64Array(n), self = this;
    function add(q, p) { if (p >= lo && p <= hi) v[Math.floor(p / c) - i0] += p * q; }
    this.bids.forEach(add); this.asks.forEach(add);
    this.bids.forEach(function (q, p) { if (p < mid * 0.9) self.bids.delete(p); });   // keep the book bounded
    this.asks.forEach(function (q, p) { if (p > mid * 1.1) self.asks.delete(p); });
    var out = new Array(n); for (var i = 0; i < n; i++) out[i] = Math.round(v[i] / 1000);
    while (out.length && out[out.length - 1] === 0) out.pop();
    var t = Math.floor(Date.now() / 1000);
    append(this.sym, 'book', t, { t: t, m: +mid.toPrecision(8), c: c, i0: i0, v: out }).catch(function (e) { log('write', e.message); });
    this.stat.samples++;
};

// ---- streams ---------------------------------------------------------------------------------------------------------------
var coins = SYMS.map(function (s) { return new Coin(s); }), bySym = {};
coins.forEach(function (c) { bySym[c.sym] = c; });

socket('binance depth', 'wss://fstream.binance.com/public/stream?streams=' + SYMS.map(function (s) { return s.toLowerCase() + '@depth@500ms'; }).join('/'),
    function () { coins.forEach(function (c) { c.has = false; c.snapshot(); }); },
    function (m) { var d = m && m.data, c = d && bySym[d.s]; if (c && d.e === 'depthUpdate') c.onDiff(d); });

socket('binance trades', 'wss://fstream.binance.com/market/stream?streams=' + SYMS.map(function (s) { return s.toLowerCase() + '@aggTrade/' + s.toLowerCase() + '@forceOrder'; }).join('/'),
    function () { /* nothing to send */ },
    function (m) {
        var d = m && m.data; if (!d) return;
        if (d.e === 'aggTrade') { var c = bySym[d.s]; if (!c) return; c.trade('bn', d.T, +d.p, +d.q, !d.m); c.sizeFeed(d.T, +d.p * +d.q, !d.m); }
        else if (d.e === 'forceOrder') { var o = d.o, k = o && bySym[o.s]; if (k) k.liq('bn', o.T, o.S === 'SELL', +o.ap * +o.z); }   // a SELL order closes a long
    });

socket('bybit', 'wss://stream.bybit.com/v5/public/linear',
    function (ws) { ws.send(JSON.stringify({ op: 'subscribe', args: [].concat.apply([], SYMS.map(function (s) { return ['publicTrade.' + s, 'allLiquidation.' + s]; })) })); },
    function (m) {
        if (!m.topic || !Array.isArray(m.data)) return;
        var parts = m.topic.split('.'), c = bySym[parts[1]]; if (!c) return;
        if (parts[0] === 'publicTrade') m.data.forEach(function (d) { c.trade('by', +d.T, +d.p, +d.v, d.S === 'Buy'); });
        else if (parts[0] === 'allLiquidation') m.data.forEach(function (d) { c.liq('by', +d.T, d.S === 'Buy', +d.p * +d.v); });   // "Buy" = a long was liquidated
    }, JSON.stringify({ op: 'ping' }), 20000);

Promise.all(coins.map(function (c) {
    return getJson('https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=' + c.base + '-USDT-SWAP').then(function (j) {
        var d = j && j.data && j.data[0]; c.okCt = d ? (+d.ctVal || 0) * (+d.ctMult || 1) : 0;
    }).catch(function () { c.okCt = 0; });
})).then(function () {
    var byInst = {}; coins.forEach(function (c) { if (c.okCt > 0) byInst[c.base + '-USDT-SWAP'] = c; });
    socket('okx', 'wss://ws.okx.com:8443/ws/v5/public',
        function (ws) { ws.send(JSON.stringify({ op: 'subscribe', args: Object.keys(byInst).map(function (i) { return { channel: 'trades', instId: i }; }).concat([{ channel: 'liquidation-orders', instType: 'SWAP' }]) })); },
        function (m) {
            if (!m.arg || !Array.isArray(m.data)) return;
            if (m.arg.channel === 'trades') m.data.forEach(function (d) { var c = byInst[d.instId]; if (c) c.trade('ok', +d.ts, +d.px, +d.sz * c.okCt, d.side === 'buy'); });
            else if (m.arg.channel === 'liquidation-orders') m.data.forEach(function (r) {
                var c = byInst[r.instId]; if (!c || !Array.isArray(r.details)) return;
                r.details.forEach(function (d) { c.liq('ok', +d.ts, d.side === 'sell', +d.bkPx * +d.sz * c.okCt); });   // sell = a long
            });
        }, 'ping', 25000);
});

setInterval(function () { coins.forEach(function (c) { c.sample(); }); }, EVERY * 1000);
setInterval(function () { coins.forEach(function (c) { c.flushMinutes(); }); }, 5000);
setInterval(function () { coins.forEach(function (c) { log(c.sym, JSON.stringify(c.stat)); }); }, 300000);

// ---- HTTP: what the chart page reads ----------------------------------------------------------------------------------------
// GET /v1/book?sym=BTCUSDT&from=<s>&to=<s>  -> { sym, rows: [{ t, m, c, i0, v }] }
// GET /v1/flow?sym=BTCUSDT&from=<s>&to=<s>  -> { sym, rows: [{ t, o, h, l, c, tr, sz, liq }] }
// GET /v1/status                            -> counters per coin
async function readRows(sym, kind, from, to) {
    var rows = [];
    for (var d = Math.floor(from / 86400) * 86400; d <= to; d += 86400) {
        var text; try { text = await Deno.readTextFile(OUT + '/' + sym + '/' + day(d) + '.' + kind + '.ndjson'); } catch (e) { continue; }
        text.split('\n').forEach(function (line) {
            if (!line) return; var r; try { r = JSON.parse(line); } catch (e) { return; }   // a line being written
            if (r.t >= from && r.t <= to) rows.push(r);
        });
    }
    return rows;
}
Deno.serve({ port: PORT, hostname: '127.0.0.1', onListen: function () { log('serving on http://127.0.0.1:' + PORT); } }, async function (req) {
    var u = new URL(req.url), h = { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
    var now = Math.floor(Date.now() / 1000), sym = String(u.searchParams.get('sym') || SYMS[0]).toUpperCase();
    var from = +(u.searchParams.get('from') || now - 6 * 3600), to = +(u.searchParams.get('to') || now);
    if (u.pathname === '/v1/status') return new Response(JSON.stringify(coins.map(function (c) { return { sym: c.sym, cell: c.cell, has: c.has, stat: c.stat }; })), { headers: h });
    if (u.pathname === '/v1/book' || u.pathname === '/v1/flow') {
        if (!bySym[sym] || !(to >= from) || to - from > 7 * 86400) return new Response('{"error":"bad request"}', { status: 400, headers: h });
        var rows = await readRows(sym, u.pathname === '/v1/book' ? 'book' : 'flow', from, to);
        return new Response(JSON.stringify({ sym: sym, rows: rows }), { headers: h });
    }
    return new Response('{"error":"not found"}', { status: 404, headers: h });
});
log('collecting', SYMS.join(','), 'every', EVERY, 's, +/-' + RANGE * 100 + '%, into', OUT);
