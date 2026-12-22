// The chart's network layer (chart.js "Data" section): request time limits, the websocket stream's batched
// subscriptions, its reconnect back-off and its watchdog. Pieces of chart.js run in a sandbox with fake fetch / sockets.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function slice(start, end) {
    var src = load.read('chart.js'), a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found in chart.js: ' + (a < 0 ? start : end));
    return src.slice(a, b);
}

// ---- request time limits ------------------------------------------------------------------------------------------
function net(fakeFetch) {
    var ctx = { fetch: fakeFetch, AbortController: AbortController, setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, Object: Object, Error: Error };
    vm.createContext(ctx);
    vm.runInContext(slice('// ---- REST requests', '// ---- Hyperliquid') + '\nthis.netFetch = netFetch; this.netJson = netJson;', ctx);
    return ctx;
}
function never() { return new Promise(function () {}); }

test('a request that never answers fails after its time limit and is aborted', async function () {
    var signal = null;
    var n = net(function (url, o) { signal = o.signal; return never(); });
    await assert.rejects(n.netJson('https://x/a', null, 30), /timeout/);
    assert.equal(signal.aborted, true);
});

test('a body that never finishes downloading fails too (the limit covers reading it)', async function () {
    var n = net(function () { return Promise.resolve({ ok: true, status: 200, json: never }); });
    await assert.rejects(n.netJson('https://x/a', null, 30), /timeout/);
});

test('answers pass through; a refusal keeps its status for the callers', async function () {
    var n = net(function (url) { return Promise.resolve(/bad/.test(url) ? { ok: false, status: 451 } : { ok: true, status: 200, json: function () { return Promise.resolve([1, 2]); } }); });
    assert.deepEqual(await n.netJson('https://x/good', null, 1000), [1, 2]);
    await assert.rejects(n.netJson('https://x/bad', null, 1000), function (e) { return e.status === 451 && /451/.test(e.message); });
    var opt = { method: 'POST', body: '{}' }, seen = null;
    var m = net(function (url, o) { seen = o; return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({}); } }); });
    await m.netJson('https://x/p', opt, 1000);
    assert.equal(seen.method, 'POST'); assert.equal(seen.body, '{}'); assert.ok(seen.signal);
    assert.equal(opt.signal, undefined);                              // the caller's options are not changed
});

// ---- Binance's rate limit -----------------------------------------------------------------------------------------
test('after a 418 from Binance its host is not asked again until Retry-After has passed; other hosts still are', async function () {
    var calls = [], status = 418;
    var n = net(function (url) {
        calls.push(url);
        return Promise.resolve({ ok: status === 200, status: status, headers: { get: function (h) { return h === 'retry-after' ? '120' : null; } }, json: function () { return Promise.resolve([]); } });
    });
    await assert.rejects(n.netJson('https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT', null, 1000), /418/);
    status = 200;
    await assert.rejects(n.netJson('https://fapi.binance.com/fapi/v1/depth?symbol=BTCUSDT', null, 1000), function (e) { return e.status === 429; });
    assert.equal(calls.length, 1);                                    // the second never left the phone
    var w = vm.runInContext('netWait("https://fapi.binance.com/x")', n);
    assert.ok(w > 118000 && w <= 120000, String(w));
    assert.deepEqual(await n.netJson('https://api.binance.com/api/v3/klines', null, 1000), []);    // spot has its own limit
    assert.deepEqual(await n.netJson('https://www.okx.com/api/v5/x', null, 1000), []);
    vm.runInContext('NET.until["fapi.binance.com"] = Date.now() - 1', n);                          // the wait is over
    assert.deepEqual(await n.netJson('https://fapi.binance.com/fapi/v1/depth?symbol=BTCUSDT', null, 1000), []);
});

test('a 429 without a readable Retry-After waits 30 s; a 429 from another exchange changes nothing', async function () {
    var n = net(function () { return Promise.resolve({ ok: false, status: 429, headers: { get: function () { return null; } } }); });
    await assert.rejects(n.netJson('https://fapi.binance.com/a', null, 1000), /429/);
    var w = vm.runInContext('netWait("https://fapi.binance.com/b")', n);
    assert.ok(w > 29000 && w <= 30000, String(w));
    await assert.rejects(n.netJson('https://api.bybit.com/a', null, 1000), /429/);
    assert.equal(vm.runInContext('netWait("https://api.bybit.com/b")', n), 0);
});

// ---- Binance websocket streams ------------------------------------------------------------------------------------
function FakeWS(url) { this.url = url; this.sent = []; FakeWS.all.push(this); }
FakeWS.prototype.send = function (m) { this.sent.push(JSON.parse(m)); };
FakeWS.prototype.close = function () { this.closed = true; };
FakeWS.all = [];
function streamCtx() {
    FakeWS.all = [];
    var ctx = { WebSocket: FakeWS, active: true, setTimeout: setTimeout, clearTimeout: clearTimeout, JSON: JSON, Date: Date, Math: Math, Object: Object, console: console };
    vm.createContext(ctx);
    vm.runInContext(slice('var FLUSH_MS', 'var streams = {') + '\nFLUSH_MS = 5; LINGER_MS = 30; this.Stream = Stream;', ctx);
    return ctx;
}
function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

test('the 시세 줄 taking 20 coins at once sends one message, a ranking change two (Binance drops a socket over 10 a second)', async function () {
    var st = new (streamCtx().Stream)('market/stream'), h = function () {};
    st.sub('btcusdt@kline_15m', h);
    var ws = FakeWS.all[0]; assert.ok(ws, 'connects on the first subscription');
    ws.onopen();
    assert.deepEqual(ws.sent, [{ method: 'SUBSCRIBE', params: ['btcusdt@kline_15m'], id: 1 }]);
    await wait(20); ws.sent = [];
    var coins = []; for (var i = 0; i < 20; i++) coins.push('c' + i + 'usdt@miniTicker');
    coins.forEach(function (n) { st.sub(n, h); });
    await wait(20);
    assert.equal(ws.sent.length, 1, JSON.stringify(ws.sent));
    assert.equal(ws.sent[0].method, 'SUBSCRIBE'); assert.equal(ws.sent[0].params.length, 20);
    ws.sent = [];
    // the ranking moved: 8 coins out, 8 others in
    coins.slice(0, 8).forEach(function (n) { st.unsub(n, h); });
    for (i = 20; i < 28; i++) st.sub('c' + i + 'usdt@miniTicker', h);
    await wait(20);
    assert.equal(ws.sent.length, 2, JSON.stringify(ws.sent));
    assert.equal(ws.sent[0].method, 'UNSUBSCRIBE'); assert.equal(ws.sent[0].params.length, 8);
    assert.equal(ws.sent[1].method, 'SUBSCRIBE'); assert.equal(ws.sent[1].params.length, 8);
});

test('changes are sent at most every FLUSH_MS', async function () {
    var c = streamCtx(), st = new c.Stream('market/stream'), h = function () {};
    vm.runInContext('FLUSH_MS = 60', c);
    st.sub('a', h); var ws = FakeWS.all[0]; ws.onopen(); ws.sent = [];
    st.sub('b', h); await wait(20);
    assert.equal(ws.sent.length, 0);                                  // the opening SUBSCRIBE went just now
    await wait(70);
    assert.deepEqual(ws.sent, [{ method: 'SUBSCRIBE', params: ['b'], id: 2 }]);
});

test('a stream dropped and taken again in the same moment sends nothing; the last one gone closes the socket', async function () {
    var st = new (streamCtx().Stream)('public/stream'), h1 = function () {}, h2 = function () {};
    st.sub('btcusdt@depth@500ms', h1); var ws = FakeWS.all[0]; ws.onopen(); ws.sent = [];
    st.unsub('btcusdt@depth@500ms', h1); st.sub('btcusdt@depth@500ms', h2);       // another feature takes it over
    st.sub('btcusdt@bookTicker', h1); st.unsub('btcusdt@bookTicker', h1);          // on and off again before it was sent
    await wait(20);
    assert.deepEqual(ws.sent, []);
    st.unsub('btcusdt@depth@500ms', h2);
    await wait(50);
    assert.equal(ws.closed, true); assert.equal(st.ws, null);
});

test('a coin switch keeps the socket: the old streams go and the new ones come on the same connection', async function () {
    var st = new (streamCtx().Stream)('market/stream'), h = function () {};
    st.sub('btcusdt@kline_1m', h); var ws = FakeWS.all[0]; ws.onopen(); await wait(10); ws.sent = [];
    st.unsub('btcusdt@kline_1m');                                       // the candles of the next coin are on their way
    await wait(10);
    assert.deepEqual(ws.sent, [{ method: 'UNSUBSCRIBE', params: ['btcusdt@kline_1m'], id: 2 }], 'the old stream stops at once');
    assert.notEqual(ws.closed, true, 'the socket waits a moment');
    st.sub('ethusdt@kline_1m', h);
    await wait(60);
    assert.equal(FakeWS.all.length, 1, 'no second connection');
    assert.notEqual(ws.closed, true);
    assert.deepEqual(ws.sent[1], { method: 'SUBSCRIBE', params: ['ethusdt@kline_1m'], id: 2 });
    st.unsub('ethusdt@kline_1m'); await wait(60);
    assert.equal(ws.closed, true, 'nothing came within the moment: closed');
    st.sub('solusdt@kline_1m', h);
    assert.equal(FakeWS.all.length, 2, 'a later stream opens a new one');
});

test('the last stream dropped while still connecting closes nothing early; shut down while lingering, it stays shut', async function () {
    var st = new (streamCtx().Stream)('market/stream'), h = function () {};
    st.sub('a', h); var ws = FakeWS.all[0];
    st.unsub('a', h); st.sub('b', h);                                    // switched before the socket opened
    ws.onopen(); await wait(10);
    assert.deepEqual(ws.sent, [{ method: 'SUBSCRIBE', params: ['b'], id: 1 }]);
    st.unsub('b', h); st.shutdown(false);                               // the app went to the background meanwhile
    await wait(60);
    assert.equal(FakeWS.all.length, 1); assert.equal(st.ws, null);
});

test('subscriptions made while connecting go out once, with the opening SUBSCRIBE', async function () {
    var st = new (streamCtx().Stream)('market/stream'), h = function () {};
    st.sub('a', h); st.sub('b', h); st.sub('c', h); st.unsub('b', h);
    var ws = FakeWS.all[0]; assert.equal(FakeWS.all.length, 1);
    ws.onopen(); await wait(20);
    assert.deepEqual(ws.sent, [{ method: 'SUBSCRIBE', params: ['a', 'c'], id: 1 }]);
});

test('a socket the server drops right after opening is retried with a growing delay, not every second', async function () {
    var c = streamCtx(), delays = [];
    c.setTimeout = function (fn, ms) { delays.push(ms); return 0; };          // record the retry delays, run nothing
    var st = new c.Stream('market/stream');
    st.sub('btcusdt@kline_1m', function () {});
    for (var i = 0; i < 5; i++) {
        var ws = FakeWS.all[FakeWS.all.length - 1];
        ws.onopen(); ws.onclose();                                     // accepted, then dropped at once
        st.connect();                                                 // what the retry timer would do
    }
    assert.deepEqual(delays.filter(function (d) { return d >= 1000; }), [1000, 2000, 4000, 8000, 15000]);
});

test('a connection that held starts the back-off over (the 24-hour cut-off reconnects at once)', function () {
    var c = streamCtx(), delays = [];
    vm.runInContext('STABLE_MS = 0', c);
    c.setTimeout = function (fn, ms) { delays.push(ms); return 0; };
    var st = new c.Stream('market/stream');
    st.sub('btcusdt@kline_1m', function () {});
    st.delay = 15000;                                                  // after an earlier bad stretch
    var ws = FakeWS.all[0]; ws.onopen(); ws.onclose();
    assert.deepEqual(delays.filter(function (d) { return d >= 1000; }), [1000]);
    // a connection that never opened is no proof of anything
    var o = { delay: 4000, upAt: 0 };
    assert.equal(vm.runInContext('nextDelay', c)(o, 15000), 4000); assert.equal(o.delay, 8000);
});

test('a socket gone silent is asked once, then dropped and reconnected if nothing comes back', function () {
    var c = streamCtx(), timers = [];
    c.setTimeout = function (fn, ms) { timers.push({ fn: fn, ms: ms }); return timers.length; };
    var st = new c.Stream('market/stream'), hooks = 0;
    st.hooks.push(function () { hooks++; });
    st.sub('xauusdt@kline_1m', function () {});
    var ws = FakeWS.all[0]; ws.onopen(); ws.sent = [];
    var t0 = st.lastMsg;
    st.watch(t0 + 29000); assert.deepEqual(ws.sent, []);                       // quiet, but not for long
    st.watch(t0 + 31000); assert.deepEqual(ws.sent, [{ method: 'LIST_SUBSCRIPTIONS', id: 3 }]);
    st.watch(t0 + 35000); assert.equal(ws.sent.length, 1);                     // asked once, waiting
    st.watch(t0 + 41500);
    assert.equal(ws.closed, true); assert.equal(st.open, false); assert.equal(st.ws, null);
    var retry = timers.filter(function (t) { return t.ms >= 1000; });
    assert.equal(retry.length, 1, 'one reconnect scheduled');
    retry[0].fn();                                                             // the reconnect
    var ws2 = FakeWS.all[1]; ws2.onopen();
    assert.equal(hooks, 1, 'a re-open: callers fill in what was missed');
    assert.deepEqual(ws2.sent, [{ method: 'SUBSCRIBE', params: ['xauusdt@kline_1m'], id: 1 }]);
});

test('an answer to the question keeps the socket; so does any message', function () {
    var c = streamCtx();
    var st = new c.Stream('market/stream');
    st.sub('a', function () {});
    var ws = FakeWS.all[0]; ws.onopen(); ws.sent = [];
    var t0 = st.lastMsg;
    st.watch(t0 + 31000); assert.equal(ws.sent.length, 1);
    ws.onmessage({ data: '{"result":["a"],"id":3}' });
    st.watch(Date.now() + 5000); st.watch(Date.now() + 9000);
    assert.equal(ws.closed, undefined); assert.equal(st.open, true);
});

test('the Hyperliquid socket is reconnected once two pings went unanswered', function () {
    FakeWS.all = [];
    var timers = [], ctx = { WebSocket: FakeWS, active: true, HL_WS: 'wss://hl', JSON: JSON, Date: Date, Math: Math, Object: Object, console: console,
        setTimeout: function (fn, ms) { timers.push({ fn: fn, ms: ms }); return timers.length; }, clearTimeout: function () {},
        setInterval: function () { return 0; }, clearInterval: function () {}, resync: function () { ctx.resynced = (ctx.resynced || 0) + 1; } };
    vm.createContext(ctx);
    var src = slice('var hl = {', 'function showLoading'), dl = slice('var STABLE_MS', 'function Stream(');
    vm.runInContext(dl + src + '\nthis.hl = hl; this.hlSub = hlSub; this.hlWatch = hlWatch;', ctx);
    ctx.hlSub({ type: 'candle', coin: 'BTC', interval: '1m' }, function () {});
    var ws = FakeWS.all[0]; ws.onopen();
    var t0 = ctx.hl.lastMsg;
    ws.onmessage({ data: '{"channel":"pong"}' });
    ctx.hlWatch(Date.now() + 60000); assert.equal(ctx.hl.open, true);
    ctx.hlWatch(Date.now() + 71000);
    assert.equal(ctx.hl.open, false); assert.equal(ws.closed, true);
    var retry = timers.filter(function (t) { return t.ms >= 1000; });
    assert.equal(retry.length, 1); retry[0].fn();
    FakeWS.all[1].onopen();
    assert.equal(ctx.resynced, 1, 'reopened: the candles missed are fetched');
    assert.ok(t0 > 0);
});

test('a Hyperliquid coin switch keeps the socket: unsubscribe, then subscribe on the same connection', function () {
    FakeWS.all = [];
    var timers = [], ctx = { WebSocket: FakeWS, active: true, HL_WS: 'wss://hl', LINGER_MS: 5000, JSON: JSON, Date: Date, Math: Math, Object: Object, console: console,
        setTimeout: function (fn, ms) { var t = { fn: fn, ms: ms, id: timers.length + 1 }; timers.push(t); return t.id; },
        clearTimeout: function (id) { timers = timers.filter(function (t) { return t.id !== id; }); },
        setInterval: function () { return 0; }, clearInterval: function () {}, resync: function () {} };
    vm.createContext(ctx);
    vm.runInContext(slice('var STABLE_MS', 'function Stream(') + slice('var hl = {', 'function showLoading') + '\nthis.hl = hl; this.hlSub = hlSub; this.hlUnsub = hlUnsub;', ctx);
    var a = { type: 'candle', coin: 'BTC', interval: '1m' }, b = { type: 'candle', coin: 'ETH', interval: '1m' };
    ctx.hlSub(a, function () {}); var ws = FakeWS.all[0]; ws.onopen(); ws.sent = [];
    ctx.hlUnsub(a);
    assert.deepEqual(ws.sent, [{ method: 'unsubscribe', subscription: a }]);
    assert.notEqual(ws.closed, true, 'kept for a moment');
    ctx.hlSub(b, function () {});
    assert.deepEqual(ws.sent[1], { method: 'subscribe', subscription: b });
    assert.equal(timers.filter(function (t) { return t.ms === 5000; }).length, 0, 'the closing timer is cancelled');
    assert.equal(FakeWS.all.length, 1);
    ctx.hlUnsub(b);
    var close = timers.filter(function (t) { return t.ms === 5000; }); assert.equal(close.length, 1);
    close[0].fn();
    assert.equal(ws.closed, true, 'nothing came: closed');
});

// ---- Hyperliquid coin names ---------------------------------------------------------------------------------------
test('opening a Hyperliquid coin asks for the market list once, however many parts need the name at once', async function () {
    var posts = [];
    var n = net(function (url, o) {
        posts.push(JSON.parse(o.body));
        return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({ universe: [{ name: 'BTC' }, { name: 'kPEPE' }] }); } });
    });
    vm.runInContext('var HL_INFO = "https://api.hyperliquid.xyz/info";' + slice('var hlCoins = {};', 'function symLabel') + '\nthis.hlCoin = hlCoin;', n);
    var names = await Promise.all([n.hlCoin('HL-KPEPE'), n.hlCoin('HL-KPEPE'), n.hlCoin('HL-BTC'), n.hlCoin('HL-KPEPE')]);
    assert.deepEqual(names, ['kPEPE', 'kPEPE', 'BTC', 'kPEPE']);
    assert.equal(posts.length, 1);
    assert.equal(await n.hlCoin('HL-KPEPE'), 'kPEPE'); assert.equal(posts.length, 1);       // known now
    // a coin the list lacks: asked once, not on every call
    assert.equal(await n.hlCoin('HL-GONE'), 'GONE'); assert.equal(await n.hlCoin('HL-GONE'), 'GONE');
    assert.equal(posts.length, 2);
    // another market (HIP-3 dex) has its own list
    await n.hlCoin('HL-XYZ-TSLA'); assert.deepEqual(posts[2], { type: 'meta', dex: 'xyz' });
});
