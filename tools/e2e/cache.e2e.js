// Candle cache: a coin or interval seen before draws from the device's copy at once, the exchange's candles replace
// it, and nothing live (streams, older history, order-flow features) starts on the copy.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const PHONE = { width: 360, height: 780 };
const state = page => page.evaluate(() => {
  const a = window.__cf.candles, tp = document.getElementById('top_price');
  return { n: a.length, close: a.length ? a[a.length - 1].close : 0, step: a.length > 1 ? a[1].time - a[0].time : 0, fresh: window.__cf.fresh,
    stale: tp.classList.contains('stale'), loading: document.getElementById('loading').className !== 'hide', kline: Object.keys(window.CF.streams.market.subs).some(k => /@kline_/.test(k) && window.CF.streams.market.subs[k].length),
    toast: document.getElementById('toast').className === 'show' };
});

test('candle cache: seen coin and interval draw at once, the network replaces them, nothing live starts on the copy', async () => {
  let slow = 0, down = false;
  const o = await open({ viewport: PHONE, app: true, latency: url => /\/klines/.test(url) ? slow : 0, fail: url => down && /\/klines/.test(url) });
  try {
    const { page } = o;
    await page.evaluate(() => { window.__cf.pf.MAX = 0; });           // no prefetch here: its own test below
    const older = []; page.on('request', r => { if (/\/klines/.test(r.url()) && /endTime=/.test(r.url())) older.push(r.url()); });
    await page.waitForTimeout(2600);                                   // BTC 15m saved 2 s after it loaded
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '', '')); await page.waitForTimeout(2600);
    await page.evaluate(() => window.CF.changeInterval('1h')); await page.waitForTimeout(2600);
    await page.evaluate(() => window.CF.changeInterval('15m')); await page.waitForTimeout(2600);
    const idx = await page.evaluate(() => new Promise(res => { const r = indexedDB.open('cf_bars'); r.onsuccess = () => { const q = r.result.transaction('b').objectStore('b').get('_idx'); q.onsuccess = () => res(q.result); }; }));
    assert.deepStrictEqual(idx, ['ETHUSDT|15m', 'ETHUSDT|1h', 'BTCUSDT|15m'], 'newest first, one entry per coin and interval');

    // the network is slow now: BTC (seen) must be on screen long before its answer
    slow = 2500; older.length = 0;
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '', '')); await page.waitForTimeout(400);
    let s = await state(page);
    assert.ok(!s.loading && s.n === 1500 && s.close > 80000 && s.step === 900, 'the cached BTC 15m candles show at once: ' + JSON.stringify(s));
    assert.ok(s.fresh === false && s.stale, 'marked as a copy, price dimmed: ' + JSON.stringify(s));
    assert.ok(!s.kline, 'no live candle stream on the copy');
    await page.evaluate(() => window.__cf.chart.timeScale().setVisibleLogicalRange({ from: -40, to: 60 })); await page.waitForTimeout(300);
    assert.strictEqual(older.length, 0, 'no older history is asked for the copy');
    await page.waitForFunction(() => window.__cf.fresh === true, null, { timeout: 6000 });
    s = await state(page);
    assert.ok(!s.stale && s.n >= 1500 && s.close > 80000, 'the exchange candles replaced it: ' + JSON.stringify(s));
    await page.waitForTimeout(500);
    assert.ok((await state(page)).kline, 'the live stream starts with the real candles');
    // the user scrolled into the past while the copy was up: the real candles keep the scroll (no jump back)
    await page.evaluate(() => window.__cf.chart.timeScale().scrollToRealTime());

    // a coin never seen: the usual wait, no copy
    slow = 800;
    await page.evaluate(() => window.loadSymbol('SOLUSDT', '', '')); await page.waitForTimeout(300);
    s = await state(page);
    assert.ok(s.loading, 'no copy of SOL: the loading screen as before');
    await page.waitForFunction(() => document.getElementById('loading').className === 'hide', null, { timeout: 5000 });

    // the network fails while a copy is up: the copy stays, dimmed, with a retry; coming back to the app asks again
    slow = 300; down = true;
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '', '')); await page.waitForTimeout(1200);
    s = await state(page);
    assert.ok(s.n === 1500 && s.close > 2500 && s.close < 3800 && s.fresh === false && s.stale && s.toast, 'copy kept with a retry: ' + JSON.stringify(s));
    down = false; slow = 1500;
    await page.evaluate(() => { window.setActive(false); window.setActive(true); }); await page.waitForTimeout(400);
    s = await state(page);
    assert.ok(!s.loading && s.stale && s.fresh === false && s.n === 1500, 'while it asks again the copy stays up, dimmed, with no loading screen: ' + JSON.stringify(s));
    await page.waitForFunction(() => window.__cf.fresh === true, null, { timeout: 5000 });
    s = await state(page);
    assert.ok(!s.stale && s.close > 2500 && s.close < 3800, 'fresh after the retry: ' + JSON.stringify(s));
    // the two 503s are the failures this test made on purpose
    assert.deepStrictEqual(o.errors.filter(e => !/status of 503/.test(e)), []);
  } finally { await o.browser.close(); }
});

test('prefetch: a few seconds after a load, the watchlist coins at this interval are cached, so the first switch is instant', async () => {
  let slow = 0; const asked = [];
  const o = await open({ viewport: PHONE, app: true, latency: url => /\/klines/.test(url) ? slow : 0 });
  try {
    const { page } = o;
    page.on('request', r => { if (/\/klines/.test(r.url())) asked.push(new URL(r.url()).searchParams.get('symbol') + '|' + new URL(r.url()).searchParams.get('interval')); });
    // read from here, never by opening the database first (that would make an empty one before the page does)
    const readIdx = () => page.evaluate(() => new Promise(res => { indexedDB.databases().then(ds => { if (!ds.some(d => d.name === 'cf_bars')) return res([]); const r = indexedDB.open('cf_bars'); r.onsuccess = () => { try { const q = r.result.transaction('b').objectStore('b').get('_idx'); q.onsuccess = () => { res(q.result || []); r.result.close(); }; } catch (e) { res([]); } }; }); }));
    let idx = [];
    for (let t = 0; t < 24 && idx.length < 5; t++) { await page.waitForTimeout(500); idx = await readIdx(); }
    assert.deepStrictEqual([...idx].sort(), ['BTCUSDT|15m', 'ETHUSDT|15m', 'SOLUSDT|15m', 'SOXLUSDT|15m', 'XRPUSDT|15m'], 'the shown coin plus four from the watchlist');
    const before = asked.length;
    // another load right away does not fetch them again (once in 10 minutes)
    await page.evaluate(() => window.CF.changeInterval('1h')); await page.waitForTimeout(300);
    await page.evaluate(() => window.CF.changeInterval('15m')); await page.waitForTimeout(6000);
    assert.deepStrictEqual(asked.slice(before).filter(k => /15m$/.test(k) && !/^BTC/.test(k)), [], 'no second prefetch of the same coins');
    // ten minutes later (the per-coin wait forgotten): the coins already in the cache are still not asked again
    await page.evaluate(() => { window.__cf.pf.at = {}; });
    const before2 = asked.length;
    await page.evaluate(() => window.CF.changeInterval('1h')); await page.waitForTimeout(300);
    await page.evaluate(() => window.CF.changeInterval('15m')); await page.waitForTimeout(6000);
    assert.deepStrictEqual(asked.slice(before2).filter(k => /15m$/.test(k) && !/^BTC/.test(k)), [], 'cached coins are not prefetched again');
    slow = 2500;
    await page.evaluate(() => window.loadSymbol('SOLUSDT', '', '')); await page.waitForTimeout(400);
    const s = await page.evaluate(() => { const a = window.__cf.candles; return { n: a.length, close: a[a.length - 1].close, loading: document.getElementById('loading').className !== 'hide' }; });
    assert.ok(!s.loading && s.n === 1500 && s.close > 100 && s.close < 180, 'SOL never opened, shown at once from the prefetch: ' + JSON.stringify(s));
    await page.waitForFunction(() => window.__cf.fresh === true, null, { timeout: 6000 });
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('prefetch: none while the battery is low and not charging', async () => {
  const asked = [];
  const o = await open({ viewport: PHONE, app: true, init: () => { navigator.getBattery = () => Promise.resolve({ charging: false, level: 0.15 }); } });
  try {
    const { page } = o;
    page.on('request', r => { if (/\/klines/.test(r.url())) asked.push(new URL(r.url()).searchParams.get('symbol')); });
    await page.waitForTimeout(8000);                                  // the prefetch would have run 4 s after the load
    assert.deepStrictEqual(asked.filter(x => x !== 'BTCUSDT'), [], 'only the coin on screen: ' + JSON.stringify(asked));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});
