// Exhaustion markers (signals.js): the Sell Climax marks from 1h candles.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), vm = require('vm');

var T0 = 1700000000 - 1400 * 3600;
function load(secs, cs, env) {
    var noop = function () {};
    env = env || {};
    var CF = {
        C: {}, ind: {}, defineSettings: noop, onData: noop, legendItems: noop, scheduleLegend: noop, redrawNow: noop,
        S: function () { return { sc: env.sc !== false, len: 20, auto: true, low: true, high: false }; },
        candles: function () { return cs; }, secs: function () { return secs; }, interval: function () { return secs === 900 ? '15m' : '1h'; },
        symbol: function () { return 'BTCUSDT'; }, shown: env.shown, venue: function () { return 'bn'; }, nextOpen: function (t) { return t + secs; }
    };
    var ctx = { window: { CF: CF }, setInterval: noop, fetch: env.fetch || function () { return new Promise(function () {}); }, Math: Math, JSON: JSON,
                Date: env.Date || Date, document: { hidden: false } };
    CF.keepBox = require('./load').keepBox;
    Object.keys(env.cf || {}).forEach(function (k) { CF[k] = env.cf[k]; });
    // the chart's request helpers (CF.fetch / CF.json, chart.js) go through the context's fetch here
    CF.fetch = function (u, o, read) { return ctx.fetch(u, o).then(function (r) { return read ? read(r) : r; }); };
    CF.json = function (u, o) { return CF.fetch(u, o, function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }); };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'signals.js'), 'utf8'), ctx);
    return ctx.window.__sig;
}
// 1,499 closed hours; every 23rd one makes a new low on five times the volume with taker selling
function hours() {
    var hs = [];
    for (var i = 0; i < 1499; i++) {
        var v = 10 + (i * 7) % 13, big = i % 23 === 0;
        hs.push({ t: T0 + i * 3600, h: 101, l: big ? 90 - i * 0.01 : 99 + 3 * Math.sin(i / 9), v: big ? v * 5 : v, b: big ? v * 0.5 : v * ((i * 13) % 10) / 10, q: v * 100 });
    }
    return hs;
}
function candles(n, secs) {
    var cs = [];
    for (var i = 0; i < n; i++) { var p = 100 + 5 * Math.sin(i / 30); cs.push({ time: T0 + i * secs, open: p, high: p + 1, low: p - 1 - (i % 17 === 0 ? 3 : 0), close: p, volume: 10 }); }
    return cs;
}

test('a candle opening does not work out the qualifying hours again, and the marks stay the same', function () {
    var cs = candles(5000, 900), S = load(900, cs), sc = S.sc;
    sc.hours = hours(); sc.sym = 'BTCUSDT';
    S.scCompute();
    var hits = sc.hits, before = JSON.stringify(sc.list);
    assert.ok(sc.list.length > 10, 'marks found: ' + sc.list.length);
    sc.list.forEach(function (m) {
        // on 15m candles the mark sits on the candle with the hour's lowest low
        var inHour = cs.filter(function (c) { return c.time >= m.hour && c.time < m.hour + 3600; });
        var low = Math.min.apply(null, inHour.map(function (c) { return c.low; }));
        assert.equal(cs[m.i].low, low);
    });
    cs.push({ time: cs[cs.length - 1].time + 900, open: 100, high: 101, low: 99, close: 100, volume: 10 });
    S.scCompute();
    assert.equal(sc.hits, hits, 'the hours were not scanned again');
    assert.equal(JSON.stringify(sc.list), before);
    // new hours (the next fetch) are scanned again
    sc.hours = hours().slice(0, 1400);
    S.scCompute();
    assert.notEqual(sc.hits, hits);
    assert.ok(sc.list.every(function (m) { return m.hour < T0 + 1400 * 3600; }));
});

test('on 1h candles each mark sits on its own hour', function () {
    var hs = hours(), cs = candles(1500, 3600), S = load(3600, cs);
    S.sc.hours = hs; S.sc.sym = 'BTCUSDT'; S.scCompute();
    assert.ok(S.sc.list.length > 10);
    S.sc.list.forEach(function (m) { assert.equal(cs[m.i].time, m.hour); });
});

test('the 1h candles are fetched again once a new hour has closed, not every 5 minutes in between', async function () {
    var clock = Date.UTC(2026, 0, 5, 10, 10) , calls = 0;
    function rows() {                                                     // 1,500 hours, the last one still forming
        var out = [], cur = Math.floor(clock / 3600000) * 3600000;
        for (var i = 1499; i >= 0; i--) out.push([cur - i * 3600000, '100', '101', '99', '100', '10', 0, '1000', 0, '5']);
        return out;
    }
    var env = {
        Date: { now: function () { return clock; } },
        fetch: function () { calls++; var r = rows(); return Promise.resolve({ ok: true, json: function () { return r; } }); }
    };
    var S = load(60, candles(100, 60), env), tick = function () { return new Promise(function (r) { setImmediate(r); }); };
    S.scLoad(); await tick();
    assert.equal(calls, 1);
    assert.equal(S.sc.hours.length, 1499, 'closed hours only');
    for (var m = 1; m <= 10; m++) { clock += 5 * 60000; S.scLoad(); await tick(); }   // 10:15 ... 11:00: candles open, no hour closed yet
    assert.equal(calls, 1, 'no download while no new hour closed');
    clock = Date.UTC(2026, 0, 5, 11, 1); S.scLoad(); await tick();               // the 10:00 hour closed at 11:00
    assert.equal(calls, 2);
    assert.equal(S.sc.hours[S.sc.hours.length - 1].t, Date.UTC(2026, 0, 5, 10) / 1000);
});

test('Sell Climax switched off and on again shows its marks at once', async function () {
    var clock = Date.UTC(2026, 0, 5, 10, 10), calls = 0, H = 3600000;
    var env = {
        Date: { now: function () { return clock; } },
        fetch: function () {
            calls++;
            var out = [], cur = Math.floor(clock / H) * H;
            for (var i = 1499; i >= 0; i--) out.push([cur - i * H, '100', '101', '99', '100', '10', 0, '1000', 0, '5']);
            return Promise.resolve({ ok: true, json: function () { return out; } });
        }
    };
    var S = load(60, candles(100, 60), env), tick = function () { return new Promise(function (r) { setImmediate(r); }); };
    S.scLoad(); await tick();
    assert.equal(S.sc.hours.length, 1499);
    env.sc = false; clock += 60000; S.scLoad(); await tick();
    assert.equal(S.sc.hours.length, 0, 'off: nothing kept');
    env.sc = true; clock += 60000; S.scLoad(); await tick();
    assert.equal(calls, 2, 'fetched again right away');
    assert.equal(S.sc.hours.length, 1499);
});

test('the qualifying hours are the same as sorting each trailing window (the window is kept sorted as it slides)', function () {
    // the former way, kept here as the reference
    function reference(hs) {
        var out = [], dp = hs.map(function (x) { return x.v > 0 ? (2 * x.b - x.v) / x.v : 0; });
        for (var i = 30; i < hs.length; i++) {
            if (dp[i] >= 0) continue;
            var win = dp.slice(Math.max(0, i - 300), i).sort(function (a, b) { return a - b; });
            var lo10 = win[Math.floor((win.length - 1) * 0.1)], hi90 = win[Math.floor((win.length - 1) * 0.9)];
            if (hi90 <= lo10 + 1e-6 || dp[i] > lo10) continue;
            var minL = Infinity, vs = 0;
            for (var j = i - 20; j < i; j++) { if (hs[j].l < minL) minL = hs[j].l; vs += hs[j].v; }
            var vr = vs > 0 ? hs[i].v / (vs / 20) : 0;
            if (!(hs[i].l < minL && vr >= 2)) continue;
            out.push({ t: hs[i].t, dp: dp[i], vr: vr });
        }
        return out;
    }
    var S = load(3600, []), seed = 7;
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    [hours(), hours().slice(0, 299), hours().slice(0, 302)].concat([0, 1, 2].map(function (k) {
        var hs = [], p = 100;
        for (var i = 0; i < 1499; i++) {
            p *= 1 + (rnd() - 0.5) * 0.02;
            var v = rnd() < 0.05 ? 50 + rnd() * 100 : 5 + rnd() * 20, b = k === 2 ? Math.round(rnd() * 4) / 4 * v : rnd() * v;   // k 2: many equal values
            hs.push({ t: T0 + i * 3600, h: p * 1.01, l: rnd() < 0.05 ? p * 0.95 : p * 0.99, v: k === 1 && i % 50 === 0 ? 0 : v, b: b, q: v * p });
        }
        return hs;
    })).forEach(function (hs, n) {
        var got = S.scHits(hs).map(function (x) { return { t: x.h.t, dp: x.dp, vr: x.vr }; });
        var want = reference(hs);
        assert.equal(JSON.stringify(got), JSON.stringify(want), 'set ' + n + ': ' + got.length + ' vs ' + want.length);
        if (n >= 3) assert.ok(got.length > 0, 'set ' + n + ' has marks');
    });
});

test('on a 1h chart whose candles are still on their way, the same 1,500 hours are not downloaded alongside them', async function () {
    var calls = 0, loaded = false;
    var env = { shown: function () { return loaded; }, fetch: function () { calls++; return new Promise(function () {}); } };
    var S = load(3600, [], env);
    S.scLoad();
    assert.equal(calls, 0, 'waits for the chart');
    loaded = true; S.scLoad();                                            // on screen but not live: asked as before
    assert.equal(calls, 1);
});

test('on a 1h chart showing a cached copy from an hour before, the hours wait for the exchange\'s candles that complete it', function () {
    var calls = 0, now = Date.UTC(2026, 0, 5, 10, 10), H = 3600, prov = true, own = null;
    var cur = Math.floor(now / 1000 / H) * H, cs = [];
    for (var i = 0; i < 1500; i++) cs.push({ time: cur - (1500 - i) * H, open: 100, high: 101, low: 99, close: 100, volume: 10, buy: 5, qv: 1000 });   // ends at 9:00
    var env = {
        Date: { now: function () { return now; } }, shown: function () { return true; },
        fetch: function () { calls++; return new Promise(function () {}); },
        cf: { _: { provisional: function () { return prov; } }, liveBars: function () { return own; } }
    };
    var S = load(3600, cs, env);
    S.scLoad();
    assert.equal(calls, 0, 'the copy ends before this hour: its update is on its way');
    // the exchange's candles came: the chart now holds the 1,500 hours up to the one forming
    cs.shift(); cs.push({ time: cur, open: 100, high: 101, low: 99, close: 100, volume: 10, buy: 5, qv: 1000 }); own = cs.slice();
    S.scLoad();
    assert.equal(calls, 0, 'taken from the chart');
    assert.equal(S.sc.hours.length, 1499);
});

test('a cached copy that already reaches the hour now forming but holds fewer hours is no reason to wait', function () {
    var calls = 0, now = Date.UTC(2026, 0, 5, 10, 10), H = 3600, cs = [];
    var cur = Math.floor(now / 1000 / H) * H;
    for (var i = 0; i < 300; i++) cs.push({ time: cur - (299 - i) * H, open: 100, high: 101, low: 99, close: 100, volume: 10 });
    var env = {
        Date: { now: function () { return now; } }, shown: function () { return true; },
        fetch: function () { calls++; return new Promise(function () {}); },
        cf: { _: { provisional: function () { return true; } }, liveBars: function () { return null; } }
    };
    var S = load(3600, cs, env);
    S.scLoad();
    assert.equal(calls, 1, 'asked as before');
});

test('a failed download of the hours is asked again after a short wait, not at every candle open', async function () {
    var calls = 0, fail = true, clock = Date.UTC(2026, 0, 5, 10, 10);
    var env = {
        Date: { now: function () { return clock; } },
        fetch: function () {
            calls++;
            if (fail) return Promise.resolve({ ok: false, status: 503, json: function () { return null; } });
            var out = [], cur = Math.floor(clock / 3600000) * 3600000;
            for (var i = 1499; i >= 0; i--) out.push([cur - i * 3600000, '100', '101', '99', '100', '10', 0, '1000', 0, '5']);
            return Promise.resolve({ ok: true, json: function () { return out; } });
        }
    };
    var S = load(60, candles(100, 60), env), tick = function () { return new Promise(function (r) { setImmediate(r); }); };
    S.scLoad(); await tick(); await tick();
    assert.equal(calls, 1);
    clock += 60000; S.scLoad(); await tick();                                // the next 1m candle opens
    assert.equal(calls, 1, 'not asked again a minute later');
    clock += 31000; fail = false; S.scLoad(); await tick(); await tick();
    assert.equal(calls, 2, 'asked again after the wait');
    assert.equal(S.sc.hours.length, 1499);
});

test('a new closed hour asks only for the hours since the last kept one, and the hours are the full answer\'s', async function () {
    var clock = Date.UTC(2026, 0, 5, 10, 10), H = 3600000, urls = [];
    function answer(url) {                                                // Binance: the forming hour last, from startTime on when given
        var q = new URL(url).searchParams, limit = +q.get('limit'), cur = Math.floor(clock / H) * H, out = [];
        var from = q.get('startTime') ? +q.get('startTime') : cur - (limit - 1) * H;
        for (var t = from; t <= cur && out.length < limit; t += H) { var k = t / H; out.push([t, '100', String(101 + k % 5), String(99 - k % 7), '100', String(10 + k % 11), 0, String(1000 + k % 13), 0, String(5 + k % 3)]); }
        return out;
    }
    var env = { Date: { now: function () { return clock; } }, fetch: function (u) { urls.push(u); var r = answer(u); return Promise.resolve({ ok: true, json: function () { return r; } }); } };
    var S = load(60, candles(100, 60), env), tick = function () { return new Promise(function (r) { setImmediate(r); }); };
    S.scLoad(); await tick();
    assert.equal(urls.length, 1); assert.match(urls[0], /limit=1500$/);
    for (var h = 1; h <= 3; h++) {                                        // three more hours close, one at a time
        clock += H; S.scLoad(); await tick();
        assert.equal(urls.length, 1 + h);
        assert.match(urls[h], /startTime=\d+&limit=[23]$/, urls[h]);
    }
    var full = answer('https://x/?limit=1500').slice(0, -1).map(function (k) { return { t: k[0] / 1000, h: +k[2], l: +k[3], v: +k[5], b: +k[9], q: +k[7] }; });
    assert.equal(S.sc.hours.length, 1499);
    assert.deepEqual(JSON.parse(JSON.stringify(S.sc.hours)), full);
    // away from the coin long enough that a page would not cover it: downloaded whole
    clock += 1450 * H; S.scLoad(); await tick();
    assert.match(urls[urls.length - 1], /limit=1500$/);
});
