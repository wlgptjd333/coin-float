// Answers that are already on the phone are used again instead of being downloaded again: one request for two features
// asking the same thing at once (chart.js netShared), the chart's own candles when they are the ones a feature needs
// (chart.js liveBars: Sell Climax's 1,500 hours, the liquidation map's 500), and the funding history until the next
// funding is settled (flow.js).
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm'), fs = require('fs'), path = require('path');
var load = require('./load');

function slice(file, start, end) {
    var src = load.read(file), a = src.indexOf(start), b = src.indexOf(end, a + 1);
    if (a < 0 || b < 0) throw new Error('marker not found in ' + file + ': ' + (a < 0 ? start : end));
    return src.slice(a, b);
}
function tick() { return new Promise(function (r) { setImmediate(r); }); }

// ---- chart.js: shared requests and the chart's own candles ------------------------------------------------------------
function core(fakeFetch, now) {
    var ctx = { fetch: fakeFetch, AbortController: AbortController, setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, Object: Object, Error: Error,
                Date: { now: function () { return now.t; } }, Math: Math };
    vm.createContext(ctx);
    vm.runInContext(slice('chart.js', '// ---- REST requests', '// ---- Hyperliquid') +
        '\nvar candles = [], symbol = "BTCUSDT", interval = "1h", SEC = { "1m": 60, "1h": 3600, "1w": 604800 }, provisional = false, replay = false, loadedKey = "", freshAt = 0;' +
        '\nfunction rpActive() { return replay; }' +
        '\nthis.netShared = netShared; this.liveBars = liveBars; this.set = function (o) { Object.keys(o).forEach(function (k) { eval(k + " = o[k]"); }); };', ctx);
    return ctx;
}
function ok(v) { return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(v); } }); }

test('two features asking the same thing at the same moment share one request', async function () {
    var calls = 0, now = { t: 1e12 };
    var n = core(function () { calls++; return ok([{ a: 1 }]); }, now);
    var p1 = n.netShared('https://fapi.binance.com/oi', 5000), p2 = n.netShared('https://fapi.binance.com/oi', 5000);
    var r = await Promise.all([p1, p2]);
    assert.equal(calls, 1);
    assert.equal(r[0], r[1]);
    now.t += 3000; await n.netShared('https://fapi.binance.com/oi', 5000);
    assert.equal(calls, 1, 'right after: the same answer');
    now.t += 3000; await n.netShared('https://fapi.binance.com/oi', 5000);
    assert.equal(calls, 2, 'later: asked again');
    await n.netShared('https://fapi.binance.com/other', 5000);
    assert.equal(calls, 3, 'another request is its own');
});

test('a failed shared request is not kept: the next asker tries again', async function () {
    var calls = 0, now = { t: 1e12 };
    var n = core(function () { calls++; return calls === 1 ? Promise.resolve({ ok: false, status: 500 }) : ok([]); }, now);
    await assert.rejects(n.netShared('https://x/a', 5000), /500/);
    assert.deepEqual(await n.netShared('https://x/a', 5000), []);
    assert.equal(calls, 2);
});

test("the chart's own candles stand in for a request only when they are the exchange's, complete and current", function () {
    var H = 3600, now = { t: Date.UTC(2026, 11, 22, 9, 30) }, cur = Date.UTC(2026, 11, 22, 9) / 1000, cs = [];
    for (var i = 0; i < 1600; i++) cs.push({ time: cur - (1599 - i) * H });
    var n = core(function () { throw new Error('no request expected'); }, now);
    n.set({ candles: cs, loadedKey: 'BTCUSDT|1h', freshAt: now.t - 1000 });
    var got = n.liveBars('BTCUSDT', '1h', 1500);
    assert.equal(got.length, 1500);
    assert.equal(got[1499].time, cur, 'the last one is the hour forming now');
    assert.equal(n.liveBars('ETHUSDT', '1h', 1500), null, 'another coin');
    assert.equal(n.liveBars('BTCUSDT', '1m', 1500), null, 'another interval');
    assert.equal(n.liveBars('BTCUSDT', '1h', 1700), null, 'fewer loaded than needed');
    n.set({ provisional: true }); assert.equal(n.liveBars('BTCUSDT', '1h', 1500), null, 'the cached copy');
    assert.equal(n.liveBars('BTCUSDT', '1h', 1500, true).length, 1500, 'its closed candles are final: they serve'); n.set({ provisional: false });
    n.set({ replay: true }); assert.equal(n.liveBars('BTCUSDT', '1h', 1500), null, 'a replay'); assert.equal(n.liveBars('BTCUSDT', '1h', 1500, true), null); n.set({ replay: false });
    n.set({ freshAt: now.t - 120000 }); assert.equal(n.liveBars('BTCUSDT', '1h', 1500), null, 'not brought up to date lately (back from the background)');
    assert.equal(n.liveBars('BTCUSDT', '1h', 1500, true).length, 1500, 'closed candles only: still the same');
    n.set({ freshAt: now.t - 1000 });
    now.t = Date.UTC(2026, 11, 22, 10, 0, 5);
    assert.equal(n.liveBars('BTCUSDT', '1h', 1500), null, 'the new hour has not come in yet');
    assert.equal(n.liveBars('BTCUSDT', '1h', 1500, true), null, 'nor for the closed ones (the 9:00 hour may not be final)');
    now.t = Date.UTC(2026, 11, 22, 9, 30);
    var gap = cs.slice(); gap.splice(1000, 1); n.set({ candles: gap });
    assert.equal(n.liveBars('BTCUSDT', '1h', 1500), null, 'an hour missing');
});

// ---- signals.js: Sell Climax from the chart's hours --------------------------------------------------------------------
test('Sell Climax on a 1h chart reads the chart\'s own 1,500 hours and downloads nothing', async function () {
    var calls = 0, clock = Date.UTC(2026, 0, 5, 10, 10), H = 3600, cur = Date.UTC(2026, 0, 5, 10) / 1000, cs = [], own = null;
    for (var i = 0; i < 1500; i++) cs.push({ time: cur - (1499 - i) * H, open: 100, high: 101, low: 99, close: 100, volume: 10, buy: 5, qv: 1000 });
    var noop = function () {};
    var CF = {
        C: {}, ind: {}, defineSettings: noop, onData: noop, legendItems: noop, scheduleLegend: noop, redrawNow: noop,
        S: function () { return { sc: true, len: 20, auto: true, low: true, high: false }; },
        candles: function () { return cs; }, secs: function () { return 3600; }, interval: function () { return '1h'; },
        symbol: function () { return 'BTCUSDT'; }, venue: function () { return 'bn'; }, nextOpen: function (t) { return t + 3600; },
        liveBars: function (s, iv, n) { return own && s === 'BTCUSDT' && iv === '1h' && n === 1500 ? own : null; },
        json: function () { calls++; return new Promise(function () {}); }
    };
    var ctx = { window: { CF: CF }, setInterval: noop, Math: Math, JSON: JSON, Date: { now: function () { return clock; } }, document: { hidden: false } };
    vm.createContext(ctx);
    CF.keepBox = load.keepBox;
    vm.runInContext(fs.readFileSync(path.join(load.ASSETS, 'signals.js'), 'utf8'), ctx);
    var S = ctx.window.__sig;
    own = cs;
    S.scLoad(); await tick();
    assert.equal(calls, 0);
    assert.equal(S.sc.hours.length, 1499, 'closed hours only');
    assert.deepEqual(JSON.parse(JSON.stringify(S.sc.hours[0])), { t: cs[0].time, h: 101, l: 99, v: 10, b: 5, q: 1000 });
    own = null; clock = Date.UTC(2026, 0, 5, 11, 1); S.scLoad(); await tick();   // the chart on another interval: downloaded
    assert.equal(calls, 1);
});

// ---- flow.js: the funding history ---------------------------------------------------------------------------------------
function fundCtx() {
    var now = { t: Date.UTC(2026, 11, 22, 3) }, H = 3600000, next = Date.UTC(2026, 11, 22, 8), gets = [], intervals = [], sym = 'BTCUSDT';
    var ctx = {
        Math: Math, Promise: Promise, Array: Array, Object: Object, Date: { now: function () { return now.t; } }, document: { hidden: false },
        setInterval: function (fn) { intervals.push(fn); return intervals.length; }, clearInterval: function () {},
        FAPI: 'https://fapi.binance.com', UP: function () { return '#0f0'; }, DOWN: function () { return '#f00'; }, candleStartOf: function (t) { return t; },
        getJson: function (url) {
            gets.push(url);
            if (/premiumIndex/.test(url)) return Promise.resolve({ lastFundingRate: '0.0001', nextFundingTime: next });
            var rows = []; for (var i = 999; i >= 0; i--) rows.push({ fundingTime: next - (i + 1) * 8 * H, fundingRate: '0.0001' });
            return Promise.resolve(rows);
        },
        CF: { symbol: function () { return sym; }, active: function () { return true; }, toast: function () {}, refreshSub: function () {}, subSeries: function () { return null; },
              styleSubs: function () {}, scheduleLegend: function () {}, defineSettings: function () {}, registerSub: function () {},
              registerFeature: function (k, d) { if (k === 'fund') ctx.feat = d; }, candles: function () { return []; }, interval: function () { return '1h'; }, hexA: function (c) { return c; } }
    };
    vm.createContext(ctx);
    vm.runInContext(slice('flow.js', 'function keepBox(', '\nfunction fmtUsd') + '\n' + slice('flow.js', '// Funding rate: past fundings', '// Long / short ratios'), ctx);
    return { ctx: ctx, now: now, gets: gets, set: function (o) { if (o.next) next = o.next; if (o.sym) sym = o.sym; } };
}
function hist(gets) { return gets.filter(function (u) { return /fundingRate/.test(u); }).length; }

test('back to the app before the next funding: the funding history is not downloaded again', async function () {
    var f = fundCtx(), feat = f.ctx.feat;
    feat.start(); await tick();
    assert.equal(hist(f.gets), 1);
    assert.equal(f.ctx.fund.list.length, 1000);
    for (var i = 0; i < 3; i++) { feat.stop(); f.now.t += 30 * 60000; feat.start(); await tick(); }
    assert.equal(hist(f.gets), 1, 'three returns, no new download');
    assert.equal(f.ctx.fund.list.length, 1000, 'the kept history is drawn');
    assert.ok(f.gets.filter(function (u) { return /premiumIndex/.test(u); }).length >= 4, 'the predicted rate is still read each time');
    feat.stop(); f.now.t = Date.UTC(2026, 11, 22, 8, 0, 30); f.set({ next: Date.UTC(2026, 11, 22, 16) }); feat.start(); await tick();
    assert.equal(hist(f.gets), 2, 'a funding was settled meanwhile: downloaded again');
    feat.stop(); f.set({ sym: 'ETHUSDT' }); feat.start(); await tick();
    assert.equal(hist(f.gets), 3, 'another coin');
});

test('a funding settled while the chart is open is still taken into the history', async function () {
    var f = fundCtx(), feat = f.ctx.feat;
    feat.start(); await tick();
    f.set({ next: Date.UTC(2026, 11, 22, 16) }); f.now.t = Date.UTC(2026, 11, 22, 8, 0, 10);
    f.ctx.fundPred(); await tick(); await tick();
    assert.equal(hist(f.gets), 2);
    // and a quick return right after takes the new history, not the one from before the settlement
    feat.stop(); f.now.t += 60000; feat.start(); await tick();
    assert.equal(hist(f.gets), 2);
    assert.equal(f.ctx.fund.next, Date.UTC(2026, 11, 22, 16));
});

test('funding: back and forth between coins finds each one\'s history again', async function () {
    var f = fundCtx(), feat = f.ctx.feat;
    feat.start(); await tick();                                       // BTC
    feat.stop(); f.set({ sym: 'ETHUSDT' }); feat.start(); await tick();
    assert.equal(hist(f.gets), 2);
    for (var i = 0; i < 3; i++) {
        feat.stop(); f.set({ sym: 'BTCUSDT' }); feat.start(); await tick();
        feat.stop(); f.set({ sym: 'ETHUSDT' }); feat.start(); await tick();
    }
    assert.equal(hist(f.gets), 2, 'six switches, no new download');
});

// ---- signals.js: Sell Climax hours of the last few coins --------------------------------------------------------------
test('Sell Climax: back to a coin before another hour closed downloads nothing; after it, the coin is downloaded again', async function () {
    var calls = [], clock = Date.UTC(2026, 0, 5, 10, 10), H = 3600000, sym = 'BTCUSDT', noop = function () {};
    var CF = {
        C: {}, ind: {}, defineSettings: noop, onData: noop, legendItems: noop, scheduleLegend: noop, redrawNow: noop,
        S: function () { return { sc: true, len: 20, auto: true, low: true, high: false }; },
        candles: function () { return []; }, secs: function () { return 900; }, interval: function () { return '15m'; },
        symbol: function () { return sym; }, venue: function () { return 'bn'; }, nextOpen: function (t) { return t + 900; },
        json: function (u) {
            calls.push(u);
            var out = [], cur = Math.floor(clock / H) * H;
            for (var i = 1499; i >= 0; i--) out.push([cur - i * H, '100', '101', '99', '100', '10', 0, '1000', 0, '5']);
            return Promise.resolve(out);
        }
    };
    var ctx = { window: { CF: CF }, setInterval: noop, Math: Math, JSON: JSON, Date: { now: function () { return clock; } }, document: { hidden: false } };
    vm.createContext(ctx);
    CF.keepBox = load.keepBox;
    vm.runInContext(fs.readFileSync(path.join(load.ASSETS, 'signals.js'), 'utf8'), ctx);
    var S = ctx.window.__sig;
    S.scLoad(); await tick();
    sym = 'ETHUSDT'; S.scLoad(); await tick();
    assert.equal(calls.length, 2);
    for (var i = 0; i < 4; i++) { clock += 60000; sym = i % 2 ? 'ETHUSDT' : 'BTCUSDT'; S.scLoad(); await tick(); }
    assert.equal(calls.length, 2, 'four switches within the hour: nothing downloaded');
    assert.equal(S.sc.sym, 'ETHUSDT');
    assert.equal(S.sc.hours.length, 1499);
    clock = Date.UTC(2026, 0, 5, 11, 1); sym = 'BTCUSDT'; S.scLoad(); await tick();
    assert.equal(calls.length, 3, 'an hour closed meanwhile');
    assert.ok(/BTCUSDT/.test(calls[2]));
});

// ---- flow.js: the open-interest history -----------------------------------------------------------------------------------
function oiCtx() {
    var now = { t: Date.UTC(2026, 11, 22, 9, 20) }, gets = [], sym = 'BTCUSDT', iv = '1h', cs = [], H = 3600;
    for (var i = 0; i < 300; i++) cs.push({ time: Math.floor(now.t / 1000 / H) * H - (299 - i) * H, close: 100 });
    var ctx = {
        Math: Math, Promise: Promise, Array: Array, Object: Object, Date: { now: function () { return now.t; } }, document: { hidden: false },
        setInterval: function () { return 1; }, clearInterval: function () {}, FAPI: 'https://fapi.binance.com',
        UP: function () { return '#0f0'; }, DOWN: function () { return '#f00'; }, candleStartOf: function (t) { return t; }, lastPrice: function () { return 100; },
        getJson: function (u) { gets.push(u); return Promise.resolve({ result: { list: [] } }); },
        sharedJson: function (u) {
            gets.push(u);
            var per = /period=1h/.test(u) ? H : 900, newest = Math.floor(now.t / 1000 / per) * per, rows = [];
            for (var i = 199; i >= 0; i--) rows.push({ timestamp: (newest - i * per) * 1000, sumOpenInterest: '10', sumOpenInterestValue: '1000' });
            return Promise.resolve(rows);
        },
        CF: { symbol: function () { return sym; }, interval: function () { return iv; }, venue: function () { return 'bn'; }, candles: function () { return cs; },
              secs: function () { return iv === '1h' ? 3600 : 900; }, active: function () { return true; }, toast: function () {}, refreshSub: function () {}, subSeries: function () { return null; },
              S: function () { return { mode: 'line', unit: 'usd' }; }, hexA: function (c) { return c; }, scheduleLegend: function () {}, defineSettings: function () {}, registerSub: function () {},
              registerFeature: function (k, d) { if (k === 'oi') ctx.feat = d; } }
    };
    vm.createContext(ctx);
    vm.runInContext(slice('flow.js', 'function keepBox(', '\nfunction fmtUsd') + '\n' + slice('flow.js', 'var OI_PERIOD =', '// Live liquidations: bubbles'), ctx);
    return { ctx: ctx, now: now, gets: gets, set: function (o) { if (o.sym) sym = o.sym; if (o.iv) iv = o.iv; } };
}
function oiHist(gets) { return gets.filter(function (u) { return /openInterestHist/.test(u); }).length; }

test('open interest: back within the same period, the kept history is used; once a new period starts it is downloaded', async function () {
    var o = oiCtx(), feat = o.ctx.feat;
    feat.start(); await tick(); await tick();
    assert.equal(oiHist(o.gets), 1);
    assert.equal(o.ctx.oi.pts.length, 200);
    for (var i = 0; i < 3; i++) { feat.stop(); o.now.t += 10 * 60000; feat.start(); await tick(); }   // 9:30, 9:40, 9:50
    assert.equal(oiHist(o.gets), 1, 'three returns within the hour, no download');
    assert.equal(o.ctx.oi.pts.length, 200, 'the kept history is drawn');
    feat.stop(); o.now.t = Date.UTC(2026, 11, 22, 10, 1); feat.start(); await tick();
    assert.equal(oiHist(o.gets), 2, 'the 10:00 sample may be there now');
    feat.stop(); o.set({ iv: '15m' }); feat.start(); await tick();
    assert.equal(oiHist(o.gets), 3, 'another interval: its own history');
    feat.stop(); o.set({ sym: 'ETHUSDT', iv: '1h' }); feat.start(); await tick();
    assert.equal(oiHist(o.gets), 4, 'another coin');
});

test('open interest: a history whose older part never came is not kept', async function () {
    var o = oiCtx(), feat = o.ctx.feat, pending = true;
    o.ctx.CF.candles = function () { var cs = [], H = 3600, top = Math.floor(o.now.t / 1000 / H) * H; for (var i = 0; i < 1000; i++) cs.push({ time: top - (999 - i) * H, close: 100 }); return cs; };
    o.ctx.getJson = function (u) { o.gets.push(u); return pending ? new Promise(function () {}) : Promise.resolve({ result: { list: [] } }); };
    feat.start(); await tick(); await tick();
    assert.ok(o.gets.some(function (u) { return /bybit/.test(u); }), 'Bybit asked for the older part');
    feat.stop(); o.now.t += 60000; feat.start(); await tick();
    assert.equal(oiHist(o.gets), 2, 'started over');
});

// ---- signals.js: the previous day's and week's levels ---------------------------------------------------------------------
test('key levels: not downloaded again until a new day starts, and kept for the last coins', async function () {
    var calls = [], clock = Date.UTC(2026, 0, 7, 3, 0), D = 86400000, sym = 'BTCUSDT', noop = function () {};
    function bars(iv) {
        var day = Math.floor(clock / D) * D, cur = iv === '1w' ? (Math.floor((clock / D + 3) / 7) * 7 - 3) * D : day, step = iv === '1w' ? 7 * D : D;
        return [[cur - step, '1', '3', '0.5', '2'], [cur, '2', '2.5', '1.5', '2']];
    }
    var CF = {
        C: {}, ind: { levels: true }, defineSettings: noop, onData: noop, legendItems: noop, scheduleLegend: noop, redrawNow: noop,
        S: function () { return { sc: false, day: true, week: true }; }, candles: function () { return []; }, secs: function () { return 900; }, interval: function () { return '15m'; },
        symbol: function () { return sym; }, venue: function () { return 'bn'; }, nextOpen: function (t) { return t + 900; },
        json: function (u) { calls.push(u); return Promise.resolve(bars(/interval=1w/.test(u) ? '1w' : '1d')); }
    };
    var ctx = { window: { CF: CF }, setInterval: noop, Math: Math, JSON: JSON, Date: Object.assign(function (t) { return new Date(t); }, { now: function () { return clock; }, UTC: Date.UTC }), document: { hidden: false } };
    vm.createContext(ctx);
    CF.keepBox = load.keepBox;
    vm.runInContext(fs.readFileSync(path.join(load.ASSETS, 'signals.js'), 'utf8'), ctx);
    var S = ctx.window.__sig;
    S.lvLoad(); await tick();
    assert.equal(calls.length, 2);
    assert.equal(S.lv.d.prev.h, 3);
    for (var i = 0; i < 12; i++) { clock += 15 * 60000; S.lvLoad(); await tick(); }         // three hours of candle opens
    assert.equal(calls.length, 2, 'the same day: nothing new to download');
    sym = 'ETHUSDT'; S.lvLoad(); await tick();
    assert.equal(calls.length, 4);
    sym = 'BTCUSDT'; S.lvLoad(); await tick(); sym = 'ETHUSDT'; S.lvLoad(); await tick();
    assert.equal(calls.length, 4, 'back and forth between coins');
    assert.ok(S.lv.d && S.lv.w, 'the kept levels are drawn');
    clock = Date.UTC(2026, 0, 8, 0, 1); S.lvLoad(); await tick();
    assert.equal(calls.length, 6, 'a new day');
    sym = 'BTCUSDT'; S.lvLoad(); await tick();
    assert.equal(calls.length, 8, 'the kept levels of the day before are not used');
});

test('key levels: an answer from before the new day began is asked again 10 minutes later', async function () {
    var calls = 0, clock = Date.UTC(2026, 0, 8, 0, 0, 1), D = 86400000, noop = function () {};
    var CF = {
        C: {}, ind: { levels: true }, defineSettings: noop, onData: noop, legendItems: noop, scheduleLegend: noop, redrawNow: noop,
        S: function () { return { sc: false }; }, candles: function () { return []; }, secs: function () { return 900; }, interval: function () { return '15m'; },
        symbol: function () { return 'BTCUSDT'; }, venue: function () { return 'bn'; }, nextOpen: function (t) { return t + 900; },
        json: function () { calls++; var y = Date.UTC(2026, 0, 7); return Promise.resolve([[y - D, '1', '3', '0.5', '2'], [y, '2', '2.5', '1.5', '2']]); }   // still yesterday's
    };
    var ctx = { window: { CF: CF }, setInterval: noop, Math: Math, JSON: JSON, Date: Object.assign(function (t) { return new Date(t); }, { now: function () { return clock; }, UTC: Date.UTC }), document: { hidden: false } };
    vm.createContext(ctx);
    CF.keepBox = load.keepBox;
    vm.runInContext(fs.readFileSync(path.join(load.ASSETS, 'signals.js'), 'utf8'), ctx);
    var S = ctx.window.__sig;
    S.lvLoad(); await tick();
    clock += 5 * 60000; S.lvLoad(); await tick();
    assert.equal(calls, 2);
    clock += 6 * 60000; S.lvLoad(); await tick();
    assert.equal(calls, 4);
});

test('key levels: a failed download is asked again after a short wait, not at every candle open', async function () {
    var calls = 0, fail = true, clock = Date.UTC(2026, 0, 7, 3, 0), D = 86400000, noop = function () {};
    var CF = {
        C: {}, ind: { levels: true }, defineSettings: noop, onData: noop, legendItems: noop, scheduleLegend: noop, redrawNow: noop,
        S: function () { return { sc: false }; }, candles: function () { return []; }, secs: function () { return 60; }, interval: function () { return '1m'; },
        symbol: function () { return 'BTCUSDT'; }, venue: function () { return 'bn'; }, nextOpen: function (t) { return t + 60; },
        json: function (u) {
            calls++;
            if (fail) return Promise.reject(new Error('HTTP 503'));
            var day = Math.floor(clock / D) * D, wk = (Math.floor((clock / D + 3) / 7) * 7 - 3) * D, cur = /1w/.test(u) ? wk : day, st = /1w/.test(u) ? 7 * D : D;
            return Promise.resolve([[cur - st, '1', '3', '0.5', '2'], [cur, '2', '2.5', '1.5', '2']]);
        }
    };
    var ctx = { window: { CF: CF }, setInterval: noop, Math: Math, JSON: JSON, Date: Object.assign(function (t) { return new Date(t); }, { now: function () { return clock; }, UTC: Date.UTC }), document: { hidden: false } };
    vm.createContext(ctx);
    CF.keepBox = load.keepBox;
    vm.runInContext(fs.readFileSync(path.join(load.ASSETS, 'signals.js'), 'utf8'), ctx);
    var S = ctx.window.__sig;
    S.lvLoad(); await tick();
    assert.equal(calls, 2, 'day and week asked');
    clock += 60000; S.lvLoad(); await tick();                              // the next 1m candle opens
    assert.equal(calls, 2, 'not asked again a minute later');
    clock += 31000; fail = false; S.lvLoad(); await tick();
    assert.equal(calls, 4, 'asked again after the wait');
    assert.ok(S.lv.d && S.lv.w, 'and drawn');
    clock += 60000; S.lvLoad(); await tick();
    assert.equal(calls, 4);
});

test('open interest: a failed history is asked again from the poll, which asks for no live figure it would throw away', async function () {
    var o = oiCtx(), feat = o.ctx.feat, polls = [], down = true, toasts = 0, real = o.ctx.sharedJson;
    o.ctx.setInterval = function (fn) { polls.push(fn); return 1; };
    o.ctx.CF.toast = function () { toasts++; };
    o.ctx.sharedJson = function (u) { if (down) { o.gets.push(u); return Promise.reject(new Error('HTTP 503')); } return real(u); };
    feat.start(); await tick(); await tick();
    assert.equal(oiHist(o.gets), 1); assert.equal(toasts, 1);
    var live = function () { return o.gets.filter(function (u) { return /\/fapi\/v1\/openInterest\?/.test(u); }).length; };
    for (var i = 0; i < 3; i++) { o.now.t += 20000; polls[0](); await tick(); }
    assert.equal(live(), 0, 'no live figure without a history to put it on');
    assert.equal(oiHist(o.gets), 2, 'the history asked again a minute later');
    o.now.t += 60000; polls[0](); await tick(); await tick();
    assert.equal(oiHist(o.gets), 2, 'the next wait is longer');
    assert.equal(toasts, 1, 'the failure is told once');
    down = false; o.now.t += 61000; polls[0](); await tick(); await tick();
    assert.equal(oiHist(o.gets), 3);
    assert.equal(o.ctx.oi.pts.length, 200, 'the history is there');
    polls[0](); await tick();
    assert.equal(live(), 1, 'and the live figure follows it again');
});

test('funding: a failed history is asked again from the minute poll, not only after the next funding', async function () {
    var f = fundCtx(), feat = f.ctx.feat, down = true, real = f.ctx.getJson, toasts = 0, polls = [];
    f.ctx.setInterval = function (fn) { polls.push(fn); return 1; };
    f.ctx.CF.toast = function () { toasts++; };
    f.ctx.getJson = function (u) { if (down && /fundingRate/.test(u)) { f.gets.push(u); return Promise.reject(new Error('HTTP 503')); } return real(u); };
    feat.start(); await tick(); await tick();
    assert.equal(hist(f.gets), 1); assert.equal(toasts, 1);
    f.now.t += 30000; polls[0](); await tick();
    assert.equal(hist(f.gets), 1, 'not within the first minute');
    f.now.t += 31000; polls[0](); await tick(); await tick();
    assert.equal(hist(f.gets), 2, 'asked again');
    f.now.t += 60000; polls[0](); await tick();
    assert.equal(hist(f.gets), 2, 'the next wait is longer');
    down = false; f.now.t += 61000; polls[0](); await tick(); await tick();
    assert.equal(hist(f.gets), 3);
    assert.equal(f.ctx.fund.list.length, 1000, 'the history is there');
    assert.equal(toasts, 1, 'the failure is told once');
    polls[0](); await tick();
    assert.equal(hist(f.gets), 3, 'then only the predicted rate is read');
});
