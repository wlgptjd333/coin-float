// The chart's work per live message with the order-flow features on (footprint, heatmap, depth walls, DOM ladder) and a
// busy market's feed (tools/e2e/feedsim.js): how many timers the page sets and how many times it repaints the chart
// pane. Counted, not timed, so the numbers do not depend on the machine. The CPU it adds up to: tools/e2e/feed.slow.js.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');
const { feed, klinesNow } = require('./feedsim');

// counters wrapped around the page's timers before any page script runs
const COUNT = () => {
  const c = window.__fc = { timeouts: 0, byName: {} }, st = window.setTimeout;
  window.setTimeout = function (fn, ms) { c.timeouts++; const n = (fn && fn.name) || ''; if (n) c.byName[n] = (c.byName[n] || 0) + 1; return st.apply(this, arguments); };
};

test('live feed: no timer per trade, the indicator points go with their candle, no repaint of the same picture', async () => {
  const f = feed();
  const o = await open({ app: true, iv: '1m', ws: f.ws, klines: klinesNow, init: COUNT });
  try {
    const { page } = o;
    await page.evaluate(() => ['fp', 'heat', 'depth', 'dom'].forEach(k => window.CF.setInd(k, true)));
    await page.waitForTimeout(500);
    const base = await page.evaluate(() => { const a = window.__cf.candles; return a[a.length - 1].close; });
    f.start(base);
    await page.waitForTimeout(3000);                                  // book synced, footprint running
    await page.evaluate(() => {
      const c = window.__fc; c.timeouts = 0; c.byName = {}; c.paints = 0;
      window.CF.layer('top', () => { c.paints++; });
    });
    const c0 = Object.assign({}, f.counts);
    await page.waitForTimeout(5000);
    const r = await page.evaluate(() => window.__fc);
    const sent = { trade: f.counts.trade - c0.trade, kline: f.counts.kline - c0.kline };
    console.log('FEED counts ' + JSON.stringify({ sent, timeouts: r.timeouts, paints: r.paints, flushInd: r.byName.flushInd || 0 }));
    assert.ok(sent.trade > 150, 'the feed ran: ' + sent.trade);
    // before: one clearTimeout + setTimeout per trade (trade sizes), ~280 timers in 5 s
    assert.ok(r.timeouts < sent.trade / 2, 'timers ' + r.timeouts + ' for ' + sent.trade + ' trades');
    // before: the candle's indicator points went out alone a few ms after every live candle (a second repaint)
    assert.ok((r.byName.flushInd || 0) <= 2, 'indicator points sent apart from their candle: ' + r.byName.flushInd);
    // the live candle repaints 2.5 times a second (0.4 s 캔들 갱신 간격) and the data layers ask for 4: before ~60 in 5 s
    assert.ok(r.paints <= 48, 'repaints in 5 s: ' + r.paints);
    // at phone speed (CPU 4x slower) the work for one candle takes long enough to matter: the gap is counted from the
    // candle, not from after its points were computed (before: 9 separate flushes in 10 s, every one feeding the next)
    const cdp = await o.ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.evaluate(() => { window.__fc.byName = {}; });
    await page.waitForTimeout(10000);
    const slow = await page.evaluate(() => window.__fc.byName.flushInd || 0);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    console.log('FEED phone speed flushInd/10s ' + slow);
    assert.ok(slow <= 4, 'indicator points sent apart from their candle at phone speed: ' + slow);
    assert.deepStrictEqual(o.errors, []);
  } finally { f.stop(); await o.browser.close(); }
});

test('DOM ladder: the book is walked only when it changed; the tape lists the newest order first', async () => {
  const f = feed();
  const o = await open({ app: true, iv: '1m', ws: f.ws, klines: klinesNow });
  try {
    const { page } = o;
    await page.evaluate(() => window.CF.setInd('dom', true));
    await page.waitForTimeout(500);
    const base = await page.evaluate(() => { const a = window.__cf.candles; return a[a.length - 1].close; });
    f.start(base);
    await page.waitForFunction(() => window.__flow.Book.has, null, { timeout: 8000 });
    await page.waitForTimeout(1500);
    // the book stands still, trades keep coming: the ladder still redraws (last price, traded column)
    f.depthOn = false;
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      const B = window.__flow.Book, c = window.__walk = { asks: 0, draws: 0 }, fe = B.asks.forEach;
      B.asks.forEach = function () { c.asks++; return fe.apply(this, arguments); };
      const ctx = window.__of.dom.cv.getContext('2d'), cr = ctx.clearRect;
      ctx.clearRect = function () { c.draws++; return cr.apply(this, arguments); };
    });
    await page.waitForTimeout(3000);
    const w = await page.evaluate(() => window.__walk);
    console.log('FEED dom ' + JSON.stringify(w));
    assert.ok(w.draws >= 8, 'the ladder kept drawing: ' + w.draws);
    assert.ok(w.asks <= 1, 'book walked ' + w.asks + ' times for ' + w.draws + ' draws of an unchanged book');
    // the tape: newest order first
    await page.evaluate(() => document.querySelector('#flowpanel .fp-tab[data-t="tape"]').click());
    await page.waitForTimeout(800);
    f.stop();
    await page.waitForTimeout(800);                                    // the last order closes (300 ms) and is drawn
    const rows = await page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('#flowpanel .tp'), r => r.style.display !== 'none').map(r => r.querySelector('.p').textContent));
    const want = await page.evaluate(ps => ps.map(p => window.CF.fmtPrice(+p)), f.lastTrades.slice(-3).reverse());
    assert.ok(rows.length > 10 && rows.length <= 120, 'rows ' + rows.length);
    assert.deepStrictEqual(rows.slice(0, 3), want, 'newest first');
    assert.deepStrictEqual(o.errors, []);
  } finally { f.stop(); await o.browser.close(); }
});

test('trades the chart pane does not show (DOM ladder only, no footprint or volume profile) do not repaint it', async () => {
  const f = feed();
  const o = await open({ app: true, iv: '1m', ws: f.ws, klines: klinesNow, viewport: { width: 900, height: 800 } });   // room for wide footprint candles
  try {
    const { page } = o;
    await page.evaluate(() => { window.CF.setInd('vp', false); window.CF.setInd('dom', true); });
    await page.waitForTimeout(500);
    const base = await page.evaluate(() => { const a = window.__cf.candles; return a[a.length - 1].close; });
    f.start(base);
    await page.waitForTimeout(2000);
    f.depthOn = false; f.klineOn = false;                                // trades only
    await page.waitForTimeout(500);
    await page.evaluate(() => { window.__tp = 0; window.CF.layer('top', () => { window.__tp++; }); });
    await page.waitForTimeout(3000);
    const paints = await page.evaluate(() => window.__tp);
    console.log('FEED trades-only paints/3s ' + paints);
    assert.ok(f.counts.trade > 100);
    assert.ok(paints <= 4, 'pane repaints for trades it does not show: ' + paints);
    // the footprint on and zoomed in: its cells follow the trades again
    await page.evaluate(() => { window.CF.setInd('fp', true); const n = window.__cf.candles.length; window.__cf.chart.timeScale().setVisibleLogicalRange({ from: n - 5, to: n + 1 }); });
    await page.waitForFunction(() => window.__of.fp.active, null, { timeout: 5000 });
    await page.waitForTimeout(500);
    await page.evaluate(() => { window.__tp = 0; });
    await page.waitForTimeout(2000);
    const p2 = await page.evaluate(() => window.__tp);
    console.log('FEED footprint shown paints/2s ' + p2);
    assert.ok(p2 >= 5, 'footprint shown: the pane follows the trades: ' + p2);
    assert.deepStrictEqual(o.errors, []);
  } finally { f.stop(); await o.browser.close(); }
});

test('heatmap: another price range starts the map over and it goes on sampling', async () => {
  const f = feed();
  const o = await open({ app: true, iv: '1m', ws: f.ws, klines: klinesNow });
  try {
    const { page } = o;
    await page.evaluate(() => window.CF.setInd('heat', true));
    const base = await page.evaluate(() => { const a = window.__cf.candles; return a[a.length - 1].close; });
    f.start(base);
    await page.waitForFunction(() => window.__flow.Heat.cols >= 1, null, { timeout: 8000 });
    await page.evaluate(() => window.CF.setCfg('heat', 'range', '5'));
    assert.strictEqual(await page.evaluate(() => window.__flow.Heat.cols), 0, 'the old grid is gone');
    await page.waitForFunction(() => window.__flow.Heat.cols >= 1 && /\|5$/.test(window.__flow.Heat.key), null, { timeout: 8000 });
    assert.deepStrictEqual(o.errors, []);
  } finally { f.stop(); await o.browser.close(); }
});

test('interval switches with the heatmap on: the order book and the heatmap go on as they are (no new snapshot, no reload)', async () => {
  const f = feed();
  let depth = 0;
  const o = await open({ app: true, iv: '1m', ws: f.ws, klines: klinesNow, latency: u => { if (/\/fapi\/v1\/depth\?/.test(u)) depth++; return 0; } });
  try {
    const { page } = o;
    await page.evaluate(() => window.CF.setInd('heat', true));
    const base = await page.evaluate(() => { const a = window.__cf.candles; return a[a.length - 1].close; });
    f.start(base);
    await page.waitForTimeout(3000);                                  // book synced, the first heat column drawn
    const heat = () => page.evaluate(() => { const H = window.__flow.Heat; return { t0: H.t0, cv: H.cv, has: window.__flow.Book.has }; });
    const h0 = await heat(), d0 = depth;
    assert.ok(h0.has && d0 === 1, 'synced once: ' + d0);
    await page.evaluate(() => { window.__heatCv = window.__flow.Heat.cv; });
    for (const iv of ['5m', '1h', '1m']) { await page.evaluate(iv => window.CF.changeInterval(iv), iv); await page.waitForTimeout(1200); }
    assert.strictEqual(depth, d0, 'no order-book snapshot asked for again (one per switch before)');
    assert.ok(await page.evaluate(() => window.__flow.Heat.cv === window.__heatCv && window.__flow.Book.has), 'the same heatmap goes on (it was saved, read back and rebuilt each switch)');
    await page.evaluate(() => window.loadSymbol('ETHUSDT')); await page.waitForTimeout(1500);
    assert.strictEqual(depth, d0 + 1, 'another coin: its own book');
    assert.strictEqual(await page.evaluate(() => window.__flow.Book.sym), 'ETHUSDT');
    assert.deepStrictEqual(o.errors, []);
  } finally { f.stop(); await o.browser.close(); }
});
