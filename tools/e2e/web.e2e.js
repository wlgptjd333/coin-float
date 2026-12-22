// The web version (web.js) and the chart's start: what is fetched before the first candles, the address bar, the tab
// title and the browser's Back. Run: node --test --test-concurrency=1 tools/e2e/web.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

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
