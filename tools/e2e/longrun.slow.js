// Long-run probe: the chart page left open for six simulated hours with the data features on. The page's clock is
// Playwright's fake clock, moved STEP_MS at a time (every timer due in between fires, as on a phone that stays awake);
// the exchange answers with data that moves with that clock, and every socket hears from its server each step (the
// silent-socket probe never fires on a live socket). Each hour has the same schedule: the app hidden and shown again,
// a coin switch and an interval switch (three coins and three intervals: hours 3 and 6 end in the same state).
// At the end of each hour it records what holds memory (Maps, Sets, arrays and objects reachable from the modules'
// exported state, IndexedDB rows, localStorage bytes, JS heap after GC), the running timers and open sockets, and the
// requests made in that hour by endpoint. Growth between hour 3 and hour 6 is a leak or a store with no bound;
// requests in hours 4-6 are the steady-state cost of leaving the chart open.
// Run: node --test --test-concurrency=1 tools/e2e/longrun.slow.js   (LONGRUN_HOURS=2 for a shorter run; LONGRUN_WEB=1
// for the web page, hidden as a background tab is: the page's own visibilitychange, and the tab title's price socket)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open, NOW, klines } = require('./harness');

const HOURS = +(process.env.LONGRUN_HOURS || 6), STEP_MS = 10000, H = 36e5, WEB = !!process.env.LONGRUN_WEB;
const BASE = { BTCUSDT: 92000, ETHUSDT: 3100, SOLUSDT: 140 };
const COINS = ['ETHUSDT', 'SOLUSDT', 'BTCUSDT'], IVS = ['1h', '5m', '15m'];
const ON = ['oi', 'liq', 'liqmap', 'fund', 'lsr', 'depth', 'heat', 'fp', 'dom', 'bidask', 'trades', 'whale', 'cvd', 'vp', 'levels'];

// after the fake clock: timers the page has pending (timeouts) and running (intervals), sockets open and ever opened
const COUNT = () => {
  // the web page hides as a tab does (document.hidden and its event); the app is told by setActive
  window.__hid = false;
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => window.__hid });
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (window.__hid ? 'hidden' : 'visible') });
  const pend = new Set(), iv = new Set(), st = window.setTimeout, ct = window.clearTimeout, si = window.setInterval, ci = window.clearInterval;
  window.setTimeout = function (fn, ms) { const a = [].slice.call(arguments, 2); const id = st(function () { pend.delete(id); if (typeof fn === 'function') fn.apply(this, a); }, ms); pend.add(id); return id; };
  window.clearTimeout = function (id) { pend.delete(id); return ct(id); };
  window.setInterval = function () { const id = si.apply(window, arguments); iv.add(id); return id; };
  window.clearInterval = function (id) { iv.delete(id); return ci(id); };
  const W = window.WebSocket, socks = new Set(); let made = 0;
  window.WebSocket = function (u, p) { const s = p ? new W(u, p) : new W(u); made++; socks.add(s); s.addEventListener('close', () => socks.delete(s)); return s; };
  window.WebSocket.prototype = W.prototype; ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(k => { window.WebSocket[k] = W[k]; });
  window.__probe = () => ({ timeouts: pend.size, intervals: iv.size, sockets: [...socks].filter(s => s.readyState < 2).length, socketsMade: made, socketUrls: [...socks].filter(s => s.readyState < 2).map(s => s.url.replace(/\?.*/, '')) });
};

// sizes of the containers reachable from the modules' exported state, by path (chart internals and DOM left out)
function sizes() {
  const out = {}, seen = new WeakSet();
  const skip = k => /^(chart|LW|series|line|bars|o|ctx|canvas|el|DR|pf|bc)$/.test(k);
  function walk(v, path, depth) {
    if (!v || typeof v !== 'object' || seen.has(v) || depth > 4) return;
    if (typeof Node !== 'undefined' && v instanceof Node) return;
    seen.add(v);
    if (v instanceof Map || v instanceof Set) { out[path] = v.size; if (v instanceof Map) { let i = 0; v.forEach((x, k) => { if (i++ < 3) walk(x, path + '{}', depth + 1); }); } return; }
    if (Array.isArray(v)) { out[path] = v.length; for (let i = 0; i < Math.min(3, v.length); i++) walk(v[i], path + '[]', depth + 1); return; }
    const keys = Object.keys(v); out[path] = keys.length;
    keys.forEach(k => { if (skip(k)) return; let x; try { x = v[k]; } catch (e) { return; } if (typeof x === 'object') walk(x, path + '.' + k, depth + 1); });
  }
  [['flow', window.__flow], ['of', window.__of], ['cf', window.__cf], ['inst', window.__inst], ['pro', window.__pro], ['sig', window.__sig], ['auto', window.__auto], ['alerts', window.__alerts]].forEach(r => walk(r[1], r[0], 0));
  let ls = 0; const lsTop = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), n = (localStorage.getItem(k) || '').length; ls += n; lsTop.push([k, n]); }
  return { sizes: out, lsBytes: ls, lsTop: lsTop.sort((a, b) => b[1] - a[1]).slice(0, 8) };
}
async function idbRows(page) {
  return page.evaluate(async () => {
    const out = {};
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    for (const d of dbs) {
      const db = await new Promise(r => { const q = indexedDB.open(d.name); q.onsuccess = () => r(q.result); q.onerror = () => r(null); });
      if (!db) continue;
      for (const s of [...db.objectStoreNames]) out[d.name + '/' + s] = await new Promise(r => { try { const q = db.transaction(s).objectStore(s).count(); q.onsuccess = () => r(q.result); q.onerror = () => r(-1); } catch (e) { r(-1); } });
      db.close();
    }
    return out;
  });
}

// a fake exchange side for every socket the page opens: Binance answers its control messages and sends the candle
// (and a few trades) of each subscribed stream each step; Hyperliquid answers its pings
function sockets(simNow) {
  const list = [];
  let lastU = 10, aId = 1000;
  const api = {
    lastU: () => lastU,
    ws: ws => {
      const s = { ws, url: ws.url(), names: new Set(), hl: /hyperliquid/.test(ws.url()) };
      list.push(s);
      ws.onMessage(m => {
        let j; try { j = JSON.parse(String(m)); } catch (e) { return; }
        if (s.hl) { if (j.method === 'ping') ws.send('{"channel":"pong"}'); return; }
        if (j.method === 'SUBSCRIBE') (j.params || []).forEach(x => s.names.add(x));
        if (j.method === 'UNSUBSCRIBE') (j.params || []).forEach(x => s.names.delete(x));
        if (/^stream\.binance\.com/.test(s.url.replace(/^wss?:\/\//, '')) && !j.method) return;
        if (j.id != null) ws.send(JSON.stringify({ result: j.method === 'LIST_SUBSCRIPTIONS' ? [...s.names] : null, id: j.id }));
      });
      // (a handler here takes over the close: the page's socket only closes when the route closes it)
      ws.onClose((code, reason) => { const i = list.indexOf(s); if (i >= 0) list.splice(i, 1); try { ws.close({ code, reason }); } catch (e) { /* gone */ } });
    },
    step() {
      const now = simNow();
      const dU = lastU + 1, du = lastU + 3, dpu = lastU; lastU = du;          // one diff a step, the same on every depth stream
      list.forEach(s => {
        const send = o => { try { s.ws.send(JSON.stringify(o)); } catch (e) { /* closed */ } };
        if (s.hl) { send({ channel: 'pong' }); return; }
        let said = false;
        // spot single-stream URLs carry the name in the path
        const names = s.names.size ? [...s.names] : ((/\/ws\/([^?]+)/.exec(s.url) || [])[1] || '').split('/').filter(Boolean);
        names.forEach(n => {
          const sym = n.split('@')[0].toUpperCase(), base = BASE[sym] || 50, km = /@kline_(\w+)$/.exec(n);
          const wrap = d => send(s.names.size ? { stream: n, data: d } : d);
          if (km) {
            const r = klines({ interval: km[1], limit: '1' }, base, now)[0];
            wrap({ e: 'kline', E: now, s: sym, k: { t: r[0], T: r[6], s: sym, i: km[1], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5], n: 10, x: false, q: r[7], V: r[9], Q: r[10] } }); said = true;
          } else if (/@aggTrade$/.test(n)) {
            const p = +klines({ interval: '1m', limit: '1' }, base, now)[0][4];
            for (let i = 2; i >= 0; i--) { const a = aId++; wrap({ e: 'aggTrade', E: now, s: sym, a, p: p.toFixed(2), q: '0.5', f: a, l: a, T: now - i * 100, m: i % 2 === 0 }); }
            said = true;
          } else if (/@depth/.test(n)) {
            const p = +klines({ interval: '1m', limit: '1' }, base, now)[0][4];
            wrap({ e: 'depthUpdate', E: now, T: now, s: sym, U: dU, u: du, pu: dpu, b: [[(p * 0.999).toFixed(2), '1.5']], a: [[(p * 1.001).toFixed(2), '1.2']] });
            said = true;
          }
        });
        if (!said) send({ result: null, id: 99 });                  // any word keeps a socket from reading as silent
      });
    },
    count: () => list.length
  };
  return api;
}

test('long run: six hours open with hiding, coin and interval switches: bounded memory, timers, sockets and requests', { timeout: 60 * 60000 }, async () => {
  let simNow = NOW;
  const reqs = new Map(), away = new Map(), key = u => { const x = new URL(u); return x.host + x.pathname; };
  let hidden = false;
  const sk = sockets(() => simNow);
  const o = await open({
    app: !WEB, iv: '15m', clock: NOW, now: () => simNow, ws: sk.ws, initAfterClock: COUNT,
    // (on the web, the alert watcher's candle checks run in a background tab by design: alerts.js, limit=501)
    fail: url => { const k = (hidden && WEB && /\/klines\?.*limit=501/.test(url) ? 'alerts ' : '') + key(url), m = hidden ? away : reqs; m.set(k, (m.get(k) || 0) + 1); return false; }
  });
  const { page, ctx } = o;
  try {
    // the order book snapshot continues the sequence the socket sends
    await ctx.route(/\/fapi\/v1\/depth/, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: (() => {
      const q = new URL(r.request().url()).searchParams, base = BASE[q.get('symbol')] || 50, m = +klines({ interval: '1m', limit: '1' }, base, simNow)[0][4], b = [], a = [];
      for (let i = 1; i <= 200; i++) { b.push([(m - i * m * 1e-4).toFixed(2), '2.000']); a.push([(m + i * m * 1e-4).toFixed(2), '2.000']); }
      reqs.set('fapi.binance.com/fapi/v1/depth', (reqs.get('fapi.binance.com/fapi/v1/depth') || 0) + 1);
      return JSON.stringify({ lastUpdateId: sk.lastU(), E: simNow, T: simNow, bids: b, asks: a });
    })() }));
    const cdp = await ctx.newCDPSession(page);
    simNow = await page.evaluate(() => Date.now());
    await page.evaluate(on => on.forEach(k => window.CF.setInd(k, true)), ON);
    const hours = [];
    const show = on => page.evaluate(([on, web]) => { if (web) { window.__hid = !on; document.dispatchEvent(new Event('visibilitychange')); } else window.setActive(on); }, [on, WEB]);
    if (WEB) await page.evaluate(() => window.CF.changeInterval('15m'));
    const advance = async ms => { await page.clock.runFor(ms); simNow = await page.evaluate(() => Date.now()); sk.step(); await page.waitForTimeout(40); };
    for (let h = 0; h < HOURS; h++) {
      reqs.clear();
      for (let m = 0; m < H; m += STEP_MS) {
        const min = Math.floor(m / 6e4);
        // the hour's schedule (each action once, at the first step of its minute)
        if (m % 6e4 === 0) {
          if (min === 5) await page.evaluate(c => window.loadSymbol(c, '', ''), COINS[h % 3]);
          if (min === 20) { await show(false); await page.waitForTimeout(100); hidden = true; }   // what was asked just before may still land
          if (min === 27) { hidden = false; await show(true); }
          if (min === 40) await page.evaluate(iv => window.CF.changeInterval(iv), IVS[h % 3]);
          if (min === 50) { await show(false); await page.waitForTimeout(20); await show(true); }   // a quick look away
        }
        await advance(STEP_MS);
      }
      await cdp.send('HeapProfiler.collectGarbage');
      const snap = await page.evaluate(sizes);
      // containers that fill up to a fixed size by design: the heatmap's columns, the footprint's minutes of its window
      snap.bound = await page.evaluate(() => ({ 'flow.Heat.buf': window.__flow.Heat.COLS, 'of.E.min': ((+window.CF.S('fp').hist || 4) + 1) * 60 + 2 }));
      const st = await page.evaluate(() => Object.assign(window.__probe(), { sym: window.CF.symbol(), iv: window.CF.interval() }));
      st.heapMB = +((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576).toFixed(1);
      const idb = await idbRows(page);
      const r = Object.fromEntries([...reqs.entries()].sort((a, b) => b[1] - a[1]));
      hours.push({ h: h + 1, st, idb, snap, reqs: r, total: [...reqs.values()].reduce((a, b) => a + b, 0) });
      console.log('LONGRUN h' + (h + 1) + ' ' + JSON.stringify({ state: st, idb, lsBytes: snap.lsBytes, requests: r.total, total: hours[h].total }));
      console.log('LONGRUN h' + (h + 1) + ' requests ' + JSON.stringify(r));
    }
    console.log('LONGRUN requests while hidden (' + HOURS * 7 + ' minutes) ' + JSON.stringify(Object.fromEntries(away)));
    // growth between two hours that end in the same coin and interval
    const a = hours[Math.max(0, HOURS - 4)], b = hours[HOURS - 1];
    // (a path that is new by the later hour is a new entry of a container: that container's own size says if it grew)
    const grew = Object.keys(b.snap.sizes).filter(k => a.snap.sizes[k] > 0 && b.snap.sizes[k] > a.snap.sizes[k] + 20 && b.snap.sizes[k] > 1.5 * a.snap.sizes[k] && !(b.snap.sizes[k] <= b.snap.bound[k]))
      .map(k => k + ' ' + (a.snap.sizes[k] || 0) + ' -> ' + b.snap.sizes[k]);
    console.log('LONGRUN grew h' + a.h + '->h' + b.h + ' ' + JSON.stringify(grew));
    console.log('LONGRUN localStorage h' + a.h + ' ' + a.snap.lsBytes + ' -> h' + b.h + ' ' + b.snap.lsBytes + ' top ' + JSON.stringify(b.snap.lsTop));
    console.log('LONGRUN idb h' + a.h + ' ' + JSON.stringify(a.idb) + ' -> h' + b.h + ' ' + JSON.stringify(b.idb));
    assert.deepStrictEqual(o.errors, []);
    assert.deepStrictEqual(Object.fromEntries([...away].filter(e => !/^alerts /.test(e[0]))), {}, 'requests while the app was hidden');
    assert.ok(b.st.intervals <= a.st.intervals, 'intervals left running: ' + a.st.intervals + ' -> ' + b.st.intervals);
    assert.ok(b.st.timeouts <= a.st.timeouts + 5, 'timeouts piling up: ' + a.st.timeouts + ' -> ' + b.st.timeouts);
    assert.ok(b.st.sockets <= 4, 'sockets open: ' + JSON.stringify(b.st.socketUrls));
    assert.ok(b.total <= a.total * 1.25 + 10, 'requests per hour growing: ' + a.total + ' -> ' + b.total);
    assert.ok(b.snap.lsBytes <= a.snap.lsBytes * 1.2 + 20000, 'localStorage growing: ' + a.snap.lsBytes + ' -> ' + b.snap.lsBytes);
    assert.deepStrictEqual(grew, [], 'containers growing hour on hour');
  } finally { await o.browser.close(); }
});
