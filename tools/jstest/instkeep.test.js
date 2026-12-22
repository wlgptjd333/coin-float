// The Coinbase premium and DVOL panes (inst.js) on a return to the chart with the same coin and interval: what was
// loaded stays and only what came since is asked for; another coin or interval never shows the last one's figures.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function tick() { return new Promise(function (r) { setImmediate(r); }); }
function instCtx() {
    var now = { t: Date.UTC(2026, 11, 22, 9, 30) }, gets = [], sym = 'BTCUSDT', iv = '15m', feats = {}, H = 3600, cs = [];
    var polls = [];
    var secs = function () { return iv === '15m' ? 900 : 3600; };
    for (var i = 0; i < 1500; i++) cs.push({ time: Math.floor(now.t / 1000 / 900) * 900 - (1499 - i) * 900 });
    function answer(u) {
        gets.push(u);
        var q = new URL(u), p = q.pathname, n = Math.floor(now.t / 1000);
        if (/candles$/.test(p)) {                                         // Coinbase: newest first
            var g = +q.searchParams.get('granularity'), st = Date.parse(q.searchParams.get('start')) / 1000, en = Date.parse(q.searchParams.get('end')) / 1000, out = [];
            for (var t = Math.floor(en / g) * g; t >= st; t -= g) out.push([t, 1, 1, 1, 101, 1]);
            return out;
        }
        if (/klines$/.test(p)) {
            var s2 = q.searchParams.get('startTime'), lim = +q.searchParams.get('limit'), step = secs(), top = Math.floor(n / step) * step, rows = [];
            var first = s2 ? Math.ceil(+s2 / 1000 / step) * step : top - (lim - 1) * step;
            for (var t2 = first; t2 <= top && rows.length < lim; t2 += step) rows.push([t2 * 1000, '100', '100', '100', '100']);
            return rows;
        }
        if (/volatility/.test(p)) {
            var a = +q.searchParams.get('start_timestamp'), b = +q.searchParams.get('end_timestamp'), r = +q.searchParams.get('resolution') * 1000 || 3600000, data = [];
            for (var t3 = Math.ceil(a / r) * r; t3 <= b; t3 += r) data.push([t3, 50, 50, 50, 50]);
            return { result: { data: data, continuation: null } };
        }
        return [];
    }
    var noop = function () {};
    var CF = {
        LW: {}, chart: {}, C: { muted: '#888', up: '#0f0', down: '#f00', inkDim: '#999' },
        json: function (u) { return Promise.resolve(answer(u)); },
        defineSettings: noop, registerSub: noop, registerFeature: function (k, d) { feats[k] = d; },
        symbol: function () { return sym; }, interval: function () { return iv; }, secs: secs, candles: function () { return cs; },
        nextOpen: function (t) { return t + secs(); }, active: function () { return true; }, refreshSub: noop, scheduleLegend: noop, S: function () { return { ma: '0' }; }, hexA: function (c) { return c; }, legCol: function (c) { return c; }
    };
    var ctx = { window: { CF: CF }, Math: Math, JSON: JSON, Promise: Promise, Object: Object, Array: Array, Error: Error, URL: URL,
                Date: Object.assign(function (t) { return new Date(t); }, { now: function () { return now.t; }, parse: Date.parse, UTC: Date.UTC }),
                setInterval: function (fn) { polls.push(fn); return 1; }, clearInterval: noop, setTimeout: setTimeout, clearTimeout: clearTimeout, document: { hidden: false } };
    vm.createContext(ctx);
    vm.runInContext(load.read('inst.js'), ctx);
    return { feats: feats, gets: gets, now: now, cs: cs, polls: polls, I: ctx.window.__inst, CF: CF, set: function (o) { if (o.sym) sym = o.sym; if (o.iv) iv = o.iv; } };
}
function count(gets, re) { return gets.filter(function (u) { return re.test(u); }).length; }

test('Coinbase premium: back on the chart, only the buckets since then are asked for', async function () {
    var m = instCtx(), f = m.feats.cbp;
    f.start(); await tick(); await tick();
    var full = m.gets.length;
    assert.ok(full >= 3, 'loaded in full: ' + full);
    assert.equal(m.I.cbp.state, 'ok');
    var nCb = m.I.cbp.cb.length;
    f.stop(); m.now.t += 20 * 60000; f.start();
    assert.equal(m.I.cbp.state, 'ok', 'the kept premium is drawn at once');
    await tick(); await tick();
    assert.equal(m.gets.length, full + 2, 'one request on each side');
    var tail = m.gets.slice(full);
    assert.ok(tail.some(function (u) { return /candles/.test(u) && /start=/.test(u); }));
    assert.ok(tail.some(function (u) { return /klines/.test(u) && /startTime=/.test(u) && +new URL(u).searchParams.get('limit') <= 5; }), tail.join(' | '));
    assert.ok(m.I.cbp.cb.length > nCb, 'the new buckets were added');
});

test('Coinbase premium: another coin or interval loads its own, never the last one\'s', async function () {
    var m = instCtx(), f = m.feats.cbp;
    f.start(); await tick(); await tick();
    var full = m.gets.length;
    f.stop(); m.set({ sym: 'ETHUSDT' }); f.start(); await tick(); await tick();       // the chart moved on before stop
    assert.equal(m.gets.length, full * 2, 'ETH in full');
    assert.ok(m.gets.slice(full).every(function (u) { return /ETH/.test(u); }));
    var was = m.gets.length;
    f.stop(); m.set({ iv: '1h' }); f.start(); await tick(); await tick();
    var mine = m.gets.slice(was);
    assert.ok(mine.some(function (u) { return /granularity=3600/.test(u); }) && mine.some(function (u) { return /interval=1h/.test(u); }), 'another interval: its own buckets');
});

test('DVOL: back on the chart, only the rows since then; away too long, in full', async function () {
    var m = instCtx(), f = m.feats.dvol;
    f.start(); await tick(); await tick();
    var full = count(m.gets, /volatility/);
    assert.equal(m.I.dv.state, 'ok');
    f.stop(); m.now.t += 20 * 60000; f.start(); await tick();
    assert.equal(count(m.gets, /volatility/), full + 1);
    f.stop(); m.now.t += 20 * 86400000; f.start(); await tick(); await tick();
    assert.ok(count(m.gets, /volatility/) >= full * 2 + 1, 'twenty days away: in full');
    f.stop(); m.set({ sym: 'SOLUSDT' }); f.start(); await tick();
    assert.equal(m.I.dv.state, 'none', 'no DVOL for SOL, the kept BTC rows are not shown');
});

test('a pane left on keeps only the rows the candles on the chart can read', async function () {
    var m = instCtx();
    m.feats.cbp.start(); m.feats.dvol.start(); await tick(); await tick();
    var cbp = m.I.cbp, dv = m.I.dv;
    var before = {}; m.I.cbpPoints().forEach(function (p) { before[p.time] = p.value; });
    m.cs.splice(0, 1200);                                    // the chart trimmed its oldest candles (or loaded fewer again)
    m.now.t += 60000;
    m.polls.forEach(function (fn) { fn(); }); await tick(); await tick();
    var first = m.cs[0].time;
    assert.ok(cbp.cb[0][0] >= first - 900 && cbp.bn[0][0] >= first - 900, 'Coinbase / Binance rows start at the first candle');
    assert.ok(dv.rows[0][0] >= first - Math.max(dv.step, 900), 'DVOL rows start at the first candle');
    var pts = m.I.cbpPoints();
    assert.ok(pts.length > 0 && pts[0].time === first, 'the first candle still has its premium');
    pts.forEach(function (p) { if (p.time in before) assert.equal(p.value, before[p.time]); });
    assert.equal(m.I.trimRows([], 900).length, 0);
});

test('a pane whose first load failed tries again from the minute poll, waiting longer after each failure', async function () {
    var m = instCtx(), real = m.CF.json, down = true;
    m.CF.json = function (u) { if (down) { m.gets.push(u); var e = new Error('HTTP 503'); e.status = 503; return Promise.reject(e); } return real(u); };
    ['cbp', 'dvol'].forEach(function (k) { m.feats[k].start(); });
    await tick(); await tick();
    assert.equal(m.I.cbp.state, 'fail'); assert.equal(m.I.dv.state, 'fail');
    var poll = function () { m.polls.forEach(function (fn) { fn(); }); };
    var n = m.gets.length;
    m.now.t += 30000; poll(); await tick();
    assert.equal(m.gets.length, n, 'not within the first minute');
    m.now.t += 31000; poll(); await tick(); await tick();
    assert.ok(m.gets.length > n, 'tried again a minute later');
    assert.equal(m.I.cbp.state, 'fail', 'still down');
    n = m.gets.length;
    m.now.t += 61000; poll(); await tick();
    assert.equal(m.gets.length, n, 'the second wait is longer (2 minutes)');
    down = false; m.now.t += 60000; poll(); await tick(); await tick(); await tick();
    assert.equal(m.I.cbp.state, 'ok', 'the premium is there once the network is back');
    assert.equal(m.I.dv.state, 'ok', 'DVOL too');
});

test('missed polls (failed, or the computer asleep with the page open) leave no hole in the premium or DVOL panes', async function () {
    var m = instCtx();
    m.feats.cbp.start(); m.feats.dvol.start(); await tick(); await tick(); await tick();
    assert.equal(m.I.cbp.state, 'ok'); assert.equal(m.I.dv.state, 'ok');
    // a poll a minute later asks for what it always asked for
    m.now.t += 60000; var was = m.gets.length;
    m.polls.forEach(function (p) { p(); }); await tick(); await tick();
    var first = m.gets.slice(was), n = Math.floor(m.now.t / 1000);
    assert.ok(first.some(function (u) { return /klines/.test(u) && /limit=2$/.test(u); }), first.join(' | '));
    assert.ok(first.some(function (u) { return /candles/.test(u) && Date.parse(new URL(u).searchParams.get('start')) / 1000 === n - 3 * 900; }), first.join(' | '));
    // two hours with no poll, then one: every bucket since the last kept one comes
    m.now.t += 2 * 3600000; was = m.gets.length;
    for (var i = 0; i < m.cs.length; i++) m.cs[i] = { time: m.cs[i].time + 8 * 900 };
    m.polls.forEach(function (p) { p(); }); await tick(); await tick();
    var top = Math.floor(m.now.t / 1000 / 900) * 900;
    for (var t = top - 9 * 900; t <= top; t += 900) {
        assert.ok(m.I.cbp.bn.some(function (r) { return r[0] === t; }), 'Binance bucket ' + t);
        assert.ok(m.I.cbp.cb.some(function (r) { return r[0] === t; }), 'Coinbase bucket ' + t);
    }
    var dvTop = Math.floor(m.now.t / 3600000) * 3600;
    for (var h = dvTop - 2 * 3600; h <= dvTop; h += 3600) assert.ok(m.I.dv.rows.some(function (r) { return r[0] === h; }), 'DVOL hour ' + h);
    assert.equal(m.gets.length - was, 3, 'still one request a side');
});
