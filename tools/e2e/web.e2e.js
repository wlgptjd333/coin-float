// The web version (web.js) and the chart's start: what is fetched before the first candles, the address bar, the tab
// title and the browser's Back. Run: node --test --test-concurrency=1 tools/e2e/web.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open, NOW } = require('./harness');

// exchange requests (method, path and the symbol asked for) from the page's start
function recorder(ctx) {
  const reqs = [];
  ctx.on('request', r => {
    const u = r.url(); if (/127\.0\.0\.1/.test(u) || !/^https?:/.test(u)) return;
    const m = /[?&](?:symbol|coin)=([A-Z0-9-]+)/.exec(u);
    reqs.push({ url: u, sym: m ? m[1] : '' });
  });
  return reqs;
}

test('start on another coin: nothing is fetched for the built-in BTCUSDT before the chosen coin loads (web)', async () => {
  const o = await open({ wait: 50 });
  try {
    const base = o.page.url().split('?')[0]; await o.page.close();
    const reqs = recorder(o.ctx);
    const page = await o.ctx.newPage();
    await page.goto(base + '?s=ETHUSDT&i=1h');
    await page.waitForFunction(() => window.__cf && window.__cf.candles.length > 3 && window.CF.symbol() === 'ETHUSDT', null, { timeout: 10000 });
    await page.waitForTimeout(1500);
    const btc = reqs.filter(r => r.sym === 'BTCUSDT').map(r => r.url);
    assert.deepStrictEqual(btc, [], 'BTCUSDT requests');
    assert.ok(reqs.some(r => r.sym === 'ETHUSDT' && /klines/.test(r.url)), 'ETH candles were fetched');
  } finally { await o.browser.close(); }
});

test('start on another coin: nothing is fetched for BTCUSDT before the app hands over the coin (app)', async () => {
  const o = await open({ app: true, sym: 'SOLUSDT', wait: 1500 });
  try {
    // the harness has already loaded the page; load it again with the recorder on from the start
    const reqs = recorder(o.ctx);
    await o.page.reload();
    await o.page.waitForTimeout(400);                       // the app calls loadSymbol once the page has loaded
    await o.page.evaluate(() => window.loadSymbol('SOLUSDT', '15m', ''));
    await o.page.waitForFunction(() => window.__cf.candles.length > 3 && window.CF.symbol() === 'SOLUSDT', null, { timeout: 10000 });
    await o.page.waitForTimeout(1500);
    assert.deepStrictEqual(reqs.filter(r => r.sym === 'BTCUSDT').map(r => r.url), [], 'BTCUSDT requests');
  } finally { await o.browser.close(); }
});

test('web: the page\'s top bar, coin name and tab title are in place before the chart is laid out (no jump at load)', async () => {
  const o = await open({ wait: 50, init: () => {
    window.__shift = 0;
    try { new PerformanceObserver(l => l.getEntries().forEach(e => { window.__shift += e.value; })).observe({ type: 'layout-shift', buffered: true }); } catch (e) { /* none */ }
    // registered before any page script: runs before chart.js's boot and before web.js's 'load'
    document.addEventListener('DOMContentLoaded', () => {
      const app = document.getElementById('app');
      window.__dcl = { cls: app.className, name: document.getElementById('sym_name').textContent, title: document.title };
    });
  } });
  try {
    const base = o.page.url().split('?')[0];
    await o.page.goto(base + '?s=HL-XYZ-TSLA&i=1h');
    await o.page.waitForTimeout(2500);
    const r = await o.page.evaluate(() => ({ dcl: window.__dcl, shift: window.__shift }));
    assert.match(r.dcl.cls, /\bimmersive\b/, 'the page\'s own bar from the start');
    assert.strictEqual(r.dcl.name, 'xyz:TSLA · HL');
    assert.strictEqual(r.dcl.title, 'xyz:TSLA · CoinFloat');
    assert.ok(r.shift < 0.03, 'layout shift ' + r.shift.toFixed(4));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('web: a paint while web.js is still on its way already shows the page\'s own bar (slow phone, busy computer)', async () => {
  // The page used to get its bar only when web.js ran: a paint before that (the scripts still downloading) showed the app's
  // bar and the built-in BTCUSDT, and then the buttons, the chart and the name jumped. Here web.js comes 1.5 s late.
  const o = await open({ wait: 50, init: () => {
    window.__shift = 0;
    try { new PerformanceObserver(l => l.getEntries().forEach(e => { window.__shift += e.value; })).observe({ type: 'layout-shift', buffered: true }); } catch (e) { /* none */ }
  } });
  try {
    const base = o.page.url().split('?')[0];
    await o.page.route(/\/web\.js/, async route => { await new Promise(r => setTimeout(r, 1500)); route.continue(); });
    const nav = o.page.goto(base + '?s=ETHUSDT&i=1h');
    await o.page.waitForFunction(() => document.getElementById('sheet_bg'), null, { timeout: 5000 });
    await o.page.waitForTimeout(600);
    const early = await o.page.evaluate(() => ({ ran: !!window.AndroidBridge, cls: document.getElementById('app').className, name: document.getElementById('sym_name').textContent,
      exit: getComputedStyle(document.getElementById('exit_btn')).display, sym: getComputedStyle(document.getElementById('sym_btn')).display }));
    assert.strictEqual(early.ran, false, 'web.js has not run yet');
    assert.match(early.cls, /\bweb\b/); assert.match(early.cls, /\bimmersive\b/);
    assert.strictEqual(early.sym, 'flex', 'the coin button is there');
    assert.strictEqual(early.exit, 'none', 'no app ✕');
    assert.notStrictEqual(early.name, 'BTCUSDT', 'not the built-in coin');
    await nav;
    await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length > 3 && window.CF.symbol() === 'ETHUSDT', null, { timeout: 10000 });
    await o.page.waitForTimeout(800);
    const r = await o.page.evaluate(() => ({ shift: window.__shift, name: document.getElementById('sym_name').textContent }));
    assert.strictEqual(r.name, 'ETHUSDT');
    assert.ok(r.shift < 0.03, 'layout shift ' + r.shift.toFixed(4));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('web: a link to a coin that does not load is not remembered for the next visit', async () => {
  const o = await open({ wait: 50, fail: url => /symbol=FOOUSDT/.test(url) });
  try {
    const base = o.page.url().split('?')[0];
    await o.page.goto(base + '?s=ETHUSDT&i=1h');
    await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length > 3 && window.CF.symbol() === 'ETHUSDT', null, { timeout: 10000 });
    await o.page.waitForTimeout(300);
    await o.page.goto(base + '?s=FOOUSDT&i=1h');             // a typo in a shared link: the exchange has no such coin
    await o.page.waitForTimeout(2500);
    assert.strictEqual(await o.page.evaluate(() => window.CF.symbol()), 'FOOUSDT');
    await o.page.goto(base);                                  // the bare address next time
    await o.page.waitForTimeout(2500);
    const r = await o.page.evaluate(() => ({ sym: window.CF.symbol(), iv: window.CF.interval(), url: location.search }));
    assert.strictEqual(r.sym, 'ETHUSDT', 'the last coin that loaded');
    assert.strictEqual(r.iv, '1h');
    assert.match(r.url, /s=ETHUSDT/);
  } finally { await o.browser.close(); }
});

test('web: a coin typed into the address by hand (?s=eth) or a broken one opens a real coin', async () => {
  const o = await open({ wait: 50 });
  try {
    // the first page (BTCUSDT) loads before anything is recorded: its candle request answered late, after the
    // recorder started, and was counted as a request for a coin that cannot exist (2 failures on main)
    await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length > 3, null, { timeout: 10000 });
    await o.page.waitForTimeout(300);
    const base = o.page.url().split('?')[0], reqs = recorder(o.ctx);
    const go = async (q) => {
      await o.page.goto(base + q);
      await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length > 3, null, { timeout: 10000 });
      await o.page.waitForTimeout(300);
      return o.page.evaluate(() => ({ sym: window.CF.symbol(), url: new URLSearchParams(location.search).get('s'), name: document.getElementById('sym_name').textContent }));
    };
    assert.deepStrictEqual(await go('?s=eth&i=1h'), { sym: 'ETHUSDT', url: 'ETHUSDT', name: 'ETHUSDT' }, 'a bare name is the coin against USDT');
    assert.deepStrictEqual(await go('?s=solusdt&i=1h'), { sym: 'SOLUSDT', url: 'SOLUSDT', name: 'SOLUSDT' }, 'lower case');
    assert.strictEqual((await go('?s=BTCUSDC&i=1h')).sym, 'BTCUSDC', 'a USDC market stays');
    // stray characters only: the coin from before, not an empty chart under a broken name
    for (const q of ['?s=-', '?s=HL-', '?s=HL--X', '?s=%3C%3E', '?s=' + 'A'.repeat(60)]) assert.strictEqual((await go(q + '&i=1h')).sym, 'BTCUSDC', q);
    assert.deepStrictEqual(reqs.filter(r => /klines/.test(r.url) && !/^(ETHUSDT|SOLUSDT|BTCUSDC)$/.test(r.sym)).map(r => r.url), [], 'no request for a coin that cannot exist');
    // this browser's memory of the last coin, from an older or broken copy
    await o.page.evaluate(() => localStorage.setItem('cf.web.last', JSON.stringify({ s: 5, i: 7 })));
    assert.strictEqual((await go('')).sym, 'BTCUSDT');
    await o.page.evaluate(() => localStorage.setItem('cf.web.last', JSON.stringify({ s: 'eth', i: '1h' })));
    assert.strictEqual((await go('')).sym, 'ETHUSDT');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('web: a return visit does not download the first 1,500 candles that the chart\'s saved copy replaces', async () => {
  // the full page takes a phone's round trip; the saved copy is read from this browser at once
  const now = Math.floor(Date.now() / 36e5) * 36e5;
  const o = await open({ wait: 50, now: () => now, latency: url => /limit=1500/.test(url) ? 400 : 0 });
  try {
    const base = o.page.url().split('?')[0], ev = [];
    const mine = u => /klines\?symbol=ETHUSDT&interval=1h&limit=1500$/.test(u);  // web.js's request (no time bounds)
    o.ctx.on('requestfinished', r => { if (mine(r.url())) ev.push('done'); });
    o.ctx.on('requestfailed', r => { if (mine(r.url())) ev.push('off ' + r.failure().errorText); });
    const visit = async (q) => {
      ev.length = 0;
      await o.page.goto(base + q);
      await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length >= 1500 && window.__cf.fresh, null, { timeout: 10000 });
      await o.page.waitForTimeout(1200);
      return o.page.evaluate(() => ({ left: !!window.__cfEarly, last: window.__cf.candles[window.__cf.candles.length - 1].time }));
    };
    const first = await visit('?s=ETHUSDT&i=1h');
    assert.ok(ev[0] === 'done', 'the first visit uses it: ' + ev);
    await o.page.waitForTimeout(1500);                       // the chart saves its copy 2 s after a load
    const again = await visit('?s=ETHUSDT&i=1h');
    assert.strictEqual(ev[0], 'off net::ERR_ABORTED', 'called off on the return visit: ' + ev);
    assert.strictEqual(again.left, false);
    assert.strictEqual(again.last, first.last, 'the same candles, up to date');
    // another interval has no saved copy: asked for as before
    await visit('?s=ETHUSDT&i=4h');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('web: with the site\'s storage blocked (reading indexedDB or localStorage throws), the chart still loads', async () => {
  const o = await open({ wait: 50, init: () => {
    for (const k of ['indexedDB', 'localStorage', 'sessionStorage']) Object.defineProperty(window, k, { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });
  } });
  try {
    await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length >= 1500 && window.__cf.fresh, null, { timeout: 10000 });
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('web: an IndexedDB that never answers, or fails to open, still lets the chart load without its saved copy', async () => {
  for (const init of [() => { indexedDB.open = function () { return {}; }; },
    () => { indexedDB.open = function () { const r = {}; setTimeout(() => { r.error = new DOMException('denied', 'InvalidStateError'); if (r.onerror) r.onerror({ target: r, preventDefault() {} }); }, 5); return r; }; }]) {
    const o = await open({ wait: 50, init });
    try {
      await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length >= 1500 && window.__cf.fresh, null, { timeout: 10000 });
      assert.deepStrictEqual(o.errors, []);
    } finally { await o.browser.close(); }
  }
});

test('web: coin search shows Binance\'s coins when Hyperliquid does not answer', async () => {
  // Hyperliquid answers only after 25 s (a stalled connection); Binance at once
  const o = await open({ wait: 50, latency: url => /hyperliquid/.test(url) ? 25000 : 0 });
  try {
    const base = o.page.url().split('?')[0];
    await o.page.goto(base + '?s=BTCUSDT&i=1h'); await o.page.waitForTimeout(1500);
    await o.page.click('#sym_btn');
    await o.page.waitForFunction(() => document.querySelectorAll('#sheet .row-opt').length >= 3, null, { timeout: 14000 });
    const names = await o.page.$$eval('#sheet .row-opt b', bs => bs.map(b => b.textContent));
    assert.deepStrictEqual(names.slice(0, 3), ['BTC', 'ETH', 'SOL']);
  } finally { await o.browser.close(); }
});

test('the connection for the first candles is opened while the scripts load (preconnect, before the first script)', async () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'chart.html'), 'utf8');
  const link = html.search(/<link rel="preconnect" href="https:\/\/fapi\.binance\.com" crossorigin>/), script = html.indexOf('<script');
  assert.ok(link > 0 && link < script, 'preconnect to fapi.binance.com (anonymous, like fetch) ahead of the first script');
});

test('app: a late loadSymbol from the app (busy phone) does not first load BTCUSDT', async () => {
  const o = await open({ app: true, sym: 'SOLUSDT', wait: 1500 });
  try {
    const reqs = recorder(o.ctx);
    await o.page.reload();
    await o.page.waitForTimeout(1500);                      // the app's call comes 1.5 s after the page loaded
    await o.page.evaluate(() => window.loadSymbol('SOLUSDT', '15m', ''));
    await o.page.waitForFunction(() => window.__cf.candles.length > 3 && window.CF.symbol() === 'SOLUSDT', null, { timeout: 10000 });
    await o.page.waitForTimeout(1000);
    assert.deepStrictEqual(reqs.filter(r => r.sym === 'BTCUSDT').map(r => r.url), [], 'BTCUSDT requests');
  } finally { await o.browser.close(); }
});

// fetch() calls for candles from the page's own scripts, with the time each was made (before any page script runs)
const fetchLog = () => {
  window.__kl = [];
  const f = window.fetch;
  window.fetch = function (u) { if (/\/klines\?/.test(String(u))) window.__kl.push({ url: String(u), at: performance.now() }); return f.apply(this, arguments); };
  document.addEventListener('DOMContentLoaded', () => { window.__dcl = performance.now(); });
};

test('web: the first candles are asked for while the scripts load, once, and the chart uses that answer', async () => {
  const o = await open({ wait: 50, init: fetchLog, latency: url => /klines/.test(url) ? 300 : 0 });
  try {
    const base = o.page.url().split('?')[0];
    // the page's clock on the fake candles' time: the Sell Climax marks then read the chart's own hours (the same address)
    await o.page.clock.setFixedTime(NOW + 60000);
    await o.page.goto(base + '?s=ETHUSDT&i=1h');
    await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length > 3 && window.__cf.fresh && window.CF.symbol() === 'ETHUSDT', null, { timeout: 10000 });
    const r = await o.page.evaluate(() => ({ kl: window.__kl, dcl: window.__dcl, iv: window.CF.interval(), early: window.__cfEarly }));
    const first = r.kl.filter(k => /symbol=ETHUSDT&interval=1h&limit=1500$/.test(k.url));
    assert.strictEqual(first.length, 1, 'one request for the first page: ' + JSON.stringify(r.kl.map(k => k.url)));
    assert.ok(first[0].at < r.dcl, 'asked for before chart.js ran (' + first[0].at.toFixed(0) + ' ms, DOMContentLoaded ' + r.dcl.toFixed(0) + ' ms)');
    assert.strictEqual(r.iv, '1h');
    assert.strictEqual(r.early, null, 'taken by the chart');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('web: an early request that fails on the way is asked again by the chart, which loads as usual', async () => {
  const o = await open({ wait: 50, init: fetchLog });
  try {
    let dropped = 0;
    await o.page.route(/klines\?symbol=SOLUSDT&interval=4h&limit=1500$/, r => dropped++ ? r.fallback() : r.abort('connectionreset'));
    const base = o.page.url().split('?')[0];
    await o.page.goto(base + '?s=SOLUSDT&i=4h');
    await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length > 3 && window.__cf.fresh && window.CF.symbol() === 'SOLUSDT', null, { timeout: 10000 });
    const kl = await o.page.evaluate(() => window.__kl.map(k => k.url).filter(u => /symbol=SOLUSDT&interval=4h&limit=1500$/.test(u)));
    assert.strictEqual(dropped, 2, 'the early request was dropped, the second went through');
    assert.strictEqual(kl.length, 2, 'asked once more');
    assert.strictEqual(await o.page.evaluate(() => document.getElementById('load_err').textContent), '');
  } finally { await o.browser.close(); }
});

test('web: an early request whose body stops coming is given up after the time limit and asked again', async () => {
  // the first answer's headers come, then its body stalls for good (a connection that died mid-download)
  const stall = () => {
    window.__kl = [];
    const f = window.fetch;
    window.fetch = function (u, opt) {
      const url = String(u);
      if (/\/klines\?/.test(url)) window.__kl.push({ url, at: performance.now() });
      if (/symbol=SOLUSDT&interval=4h&limit=1500$/.test(url) && !window.__stalled) {
        window.__stalled = 1;
        const body = new ReadableStream({ start(c) {
          c.enqueue(new TextEncoder().encode('[['));
          if (opt && opt.signal) opt.signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
        } });
        return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }));
      }
      return f.apply(this, arguments);
    };
  };
  const o = await open({ wait: 50, init: stall });
  try {
    const base = o.page.url().split('?')[0];
    await o.page.goto(base + '?s=SOLUSDT&i=4h');
    await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length > 3 && window.__cf.fresh && window.CF.symbol() === 'SOLUSDT', null, { timeout: 35000 });
    const r = await o.page.evaluate(() => ({ kl: window.__kl.filter(k => /symbol=SOLUSDT&interval=4h&limit=1500$/.test(k.url)).length, err: document.getElementById('load_err').textContent, n: window.__cf.candles.length }));
    assert.strictEqual(r.kl, 2, 'asked once more after the stalled one');
    assert.strictEqual(r.err, '');
    assert.strictEqual(r.n, 1500);
  } finally { await o.browser.close(); }
});

test('web: a stored interval is what the early request asks for when the address has none', async () => {
  const o = await open({ wait: 50, init: fetchLog, storage: { 'cf.interval': '"4h"' } });
  try {
    const base = o.page.url().split('?')[0];
    await o.page.goto(base + '?s=ETHUSDT');
    await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length > 3 && window.__cf.fresh, null, { timeout: 10000 });
    const r = await o.page.evaluate(() => ({ iv: window.CF.interval(), kl: window.__kl.map(k => k.url).filter(u => /symbol=ETHUSDT&interval=\w+&limit=1500$/.test(u)) }));
    assert.strictEqual(r.iv, '4h');
    assert.deepStrictEqual(r.kl.map(u => /interval=(\w+)/.exec(u)[1]).filter(i => i === '4h'), ['4h'], 'one request for the stored interval');
    assert.strictEqual(/interval=(\w+)/.exec(r.kl[0])[1], '4h', 'and it was the first');
  } finally { await o.browser.close(); }
});

// ---- the price in the tab's title while the tab is in the background (its own small socket) ------------------------
const hide = page => page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
// title sockets: the market stream opened while the page is hidden (the chart's own sockets are closed then)
function titleSockets(mode) {
  const list = [];
  return { list, ws: ws => {
    const rec = { url: ws.url(), msgs: [], closed: false, ws };
    list.push(rec);
    ws.onClose(() => { rec.closed = true; });
    ws.onMessage(m => {
      rec.msgs.push(String(m));
      const j = JSON.parse(String(m));
      if (j.method === 'SUBSCRIBE' && mode.answer !== false) ws.send(JSON.stringify({ result: null, id: j.id }));
      if (j.method === 'SUBSCRIBE' && mode.drop) setTimeout(() => ws.close(), 50);       // takes the connection, then drops it
    });
  } };
}
// the title's socket asks for the coin's mini ticker and nothing else (the chart's own ask for candles too)
// (the chart's socket can also open on the mini ticker alone, its candles following in the next batch)
const isTitle = r => r.msgs.length && /^\{"method":"SUBSCRIBE","params":\["\w+@miniTicker"\]/.test(r.msgs[0]) && !r.msgs.some(m => /@kline_/.test(m));
const T0 = Date.UTC(2026, 11, 5, 9, 0, 0);
async function runFor(page, ms) { for (let t = 0; t < ms; t += 1000) { await page.clock.runFor(1000); await page.waitForTimeout(15); } }

test('web: a background title socket that went silent is replaced', async () => {
  const mode = { answer: true }, s = titleSockets(mode);
  const o = await open({ clock: T0, ws: s.ws });
  try {
    await hide(o.page);
    await runFor(o.page, 4000);
    const title = () => s.list.filter(isTitle);
    assert.strictEqual(title().filter(r => !r.closed).length, 1, 'one title socket while hidden');
    mode.answer = false;                                   // the connection dies without a close: nothing answers any more
    await runFor(o.page, 95000);
    const t = title();
    assert.ok(t[0].msgs.some(m => /LIST_SUBSCRIPTIONS/.test(m)), 'the quiet socket was asked');
    assert.ok(t[0].closed, 'and dropped when no answer came: ' + JSON.stringify(t.map(r => [r.closed, r.msgs])));
    assert.strictEqual(t.filter(r => !r.closed).length, 1, 'a new one in its place');
  } finally { await o.browser.close(); }
});

test('web: a server that takes the title socket and drops it at once is not asked every second', async () => {
  const s = titleSockets({ drop: true });
  const o = await open({ clock: T0, ws: s.ws });
  try {
    await hide(o.page);
    await runFor(o.page, 64000);
    const n = s.list.filter(isTitle).length;
    assert.ok(n <= 8, n + ' connections in a minute');
  } finally { await o.browser.close(); }
});

test('web: back online in the background, the title socket reconnects without waiting out its retry', async () => {
  const s = titleSockets({ drop: true });
  const o = await open({ clock: T0, ws: s.ws });
  try {
    await hide(o.page);
    await runFor(o.page, 40000);                           // several failures: the next try is many seconds away
    const n = s.list.filter(isTitle).length;
    await o.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await runFor(o.page, 1000);
    assert.strictEqual(s.list.filter(isTitle).length, n + 1, 'connected again at once');
  } finally { await o.browser.close(); }
});

test('web: while Binance has asked this browser to wait (418), the coin search does not ask it for the list', async () => {
  const o = await open({ wait: 50 });
  try {
    const reqs = recorder(o.ctx);
    await o.page.route(/fapi\/v1\/klines\?symbol=ETHUSDT&interval=1h&limit=1500$/, r => r.fulfill({ status: 418, headers: { 'retry-after': '120', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'retry-after' }, body: '{}' }));
    const base = o.page.url().split('?')[0];
    await o.page.goto(base + '?s=ETHUSDT&i=1h'); await o.page.waitForTimeout(1500);
    assert.ok(await o.page.evaluate(() => window.CF.netWait('https://fapi.binance.com/fapi/v1/ticker/24hr') > 60000), 'the wait was noted');
    await o.page.click('#sym_btn'); await o.page.waitForTimeout(1500);
    assert.deepStrictEqual(reqs.filter(r => /ticker\/24hr/.test(r.url)).map(r => r.url), [], 'no list request to Binance during the wait');
  } finally { await o.browser.close(); }
});

test('시세 줄 ranking: settings changes and a quick return reuse the last list; the next one comes after a minute', async () => {
  const o = await open({ clock: T0 });
  try {
    const reqs = recorder(o.ctx), n = async () => reqs.filter(r => /fapi\/v1\/ticker\/24hr/.test(r.url)).length;
    await o.page.evaluate(() => window.CF.setCfg('watch', 'mode', 'vol'));
    await runFor(o.page, 2000);
    assert.strictEqual(await n(), 1, 'the ranking asked once');
    // the slider dragged (each step is a change), the display and layout changed: the same list, resorted and cut
    await o.page.evaluate(() => { for (let k = 9; k <= 20; k++) window.CF.setCfg('watch', 'n', k); window.CF.setCfg('watch', 'show', 'chg'); window.CF.setCfg('watch', 'mode', 'up'); });
    await runFor(o.page, 2000);
    assert.strictEqual(await n(), 1, 'no new download for a change of how it is shown');
    await hide(o.page); await runFor(o.page, 5000);
    await o.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
    await runFor(o.page, 2000);
    assert.strictEqual(await n(), 1, 'a quick return uses the list it has');
    await runFor(o.page, 52000);
    assert.strictEqual(await n(), 2, 'refreshed when the minute is up');
    await runFor(o.page, 61000);
    assert.strictEqual(await n(), 3, 'and every minute after');
  } finally { await o.browser.close(); }
});

test('web: the coin search opened again while its list is on the way waits for the same download', async () => {
  const o = await open({ wait: 50, latency: u => (/ticker\/24hr|hyperliquid/.test(u) ? 1500 : 0) });
  try {
    await o.page.waitForTimeout(1500);
    const reqs = recorder(o.ctx), n = () => reqs.filter(r => /fapi\/v1\/ticker\/24hr/.test(r.url)).length;
    await o.page.click('#sym_btn'); await o.page.waitForTimeout(200);
    await o.page.evaluate(() => window.CF.closeSheet()); await o.page.waitForTimeout(200);
    await o.page.click('#sym_btn');
    await o.page.waitForFunction(() => document.querySelectorAll('#sheet .row-opt[role="button"]').length > 0, null, { timeout: 10000 });
    assert.strictEqual(n(), 1, 'one list download');
  } finally { await o.browser.close(); }
});

// ---- Hyperliquid on the web: a coin whose name is not the address's upper case (kPEPE) ---------------------------------
// Hyperliquid's info answers: the main market's list (meta) fails while metaUp() is false; candles for the listed names only
function hlInfo(metaUp) {
  return async route => {
    let b = {}; try { b = JSON.parse(route.request().postData() || '{}'); } catch (e) { /* none */ }
    const ok = body => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (b.type === 'meta') return metaUp() ? ok({ universe: [{ name: 'BTC' }, { name: 'kPEPE' }] }) : route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, body: 'busy' });
    if (b.type === 'candleSnapshot' && /^(BTC|kPEPE)$/.test(b.req.coin)) {
      const out = [], iv = 36e5;
      for (let t = Math.ceil(b.req.startTime / iv) * iv; t <= Math.min(b.req.endTime, NOW); t += iv) out.push({ t, T: t + iv - 1, s: b.req.coin, i: b.req.interval, o: '1', c: '1.01', h: '1.02', l: '0.99', v: '100', n: 10 });
      return ok(out);
    }
    return ok(b.type === 'candleSnapshot' ? [] : {});
  };
}
test('web: a Hyperliquid coin\'s own name (kPEPE) is in the tab title and in the background title socket once its market list comes', async () => {
  let up = true;
  const socks = [];
  const o = await open({ wait: 50, ws: ws => { const r = { url: ws.url(), msgs: [], closed: false, ws }; socks.push(r); ws.onMessage(m => r.msgs.push(String(m))); ws.onClose(() => { r.closed = true; }); } });
  try {
    await o.ctx.route(/api\.hyperliquid\.xyz\/info/, hlInfo(() => up));
    const base = o.page.url().split('?')[0];
    await o.page.goto(base + '?s=HL-KPEPE&i=1h');
    await o.page.waitForFunction(() => window.__cf && window.__cf.candles.length > 100 && window.__cf.fresh, null, { timeout: 10000 });
    await o.page.waitForFunction(() => /kPEPE/.test(document.title), null, { timeout: 5000 });
    // another visit with the market list down: the title socket in the background can only guess (KPEPE) ...
    up = false; socks.length = 0;
    await o.page.goto(base + '?s=HL-KPEPE&i=1h');
    await o.page.waitForTimeout(1500);
    await hide(o.page);
    const title = () => socks.filter(r => /hyperliquid/.test(r.url) && r.msgs.length && r.msgs.every(m => /activeAssetCtx|"ping"/.test(m)));
    for (let i = 0; i < 40 && !title().length; i++) await o.page.waitForTimeout(250);
    assert.ok(title().length, 'a title socket while hidden');
    assert.match(title()[0].msgs[0], /"coin":"KPEPE"/);
    // ... the list is back and the socket drops: the next one asks for the coin by its own name
    up = true;
    title()[0].ws.close();
    for (let i = 0; i < 40 && title().length < 2; i++) await o.page.waitForTimeout(250);
    const t = title();
    assert.ok(t.length >= 2, 'reconnected');
    assert.match(t[t.length - 1].msgs[0], /"coin":"kPEPE"/, t.map(r => r.msgs[0]).join(' '));
  } finally { await o.browser.close(); }
});

test('펀딩비: the predicted rate follows the mark price stream; premiumIndex is asked only while the stream is silent', async () => {
  const socks = [];
  const o = await open({ app: true, clock: T0, ws: ws => { if (/market\/stream|fstream/.test(ws.url())) socks.push(ws); } });
  try {
    const reqs = recorder(o.ctx), n = () => reqs.filter(r => /premiumIndex/.test(r.url)).length;
    const next = Math.floor(T0 / 288e5) * 288e5 + 288e5;
    const push = r => { const m = JSON.stringify({ stream: 'btcusdt@markPrice', data: { e: 'markPriceUpdate', s: 'BTCUSDT', p: '50000', i: '49990', r: String(r), T: next } }); socks.forEach(ws => { try { ws.send(m); } catch (e) { /* closed */ } }); };
    await o.page.evaluate(() => window.CF.setInd('fund', true));
    await runFor(o.page, 2000);
    const first = n();
    for (let i = 0; i < 50; i++) { push(0.00025); await runFor(o.page, 3000); }
    assert.strictEqual(n(), first, 'no premiumIndex request while the stream speaks');
    assert.strictEqual(await o.page.evaluate(() => window.__flow.fund.pred), 0.00025, 'the stream\'s rate is the one shown');
    await runFor(o.page, 80000);
    assert.ok(n() > first, 'asked again once the stream went quiet');
  } finally { await o.browser.close(); }
});

test('web: the coin search uses the 시세 줄 ranking\'s 24h list when it is fresh (one download for both)', async () => {
  const o = await open({ wait: 50 });
  try {
    const reqs = recorder(o.ctx), n = () => reqs.filter(r => /fapi\/v1\/ticker\/24hr/.test(r.url)).length;
    await o.page.evaluate(() => window.CF.setCfg('watch', 'mode', 'vol'));
    await o.page.waitForTimeout(1500);
    assert.strictEqual(n(), 1, 'the ranking asked once');
    await o.page.click('#sym_btn');
    await o.page.waitForFunction(() => document.querySelectorAll('#sheet .row-opt[role="button"]').length > 0, null, { timeout: 10000 });
    assert.strictEqual(n(), 1, 'the search showed the same list');
  } finally { await o.browser.close(); }
});
