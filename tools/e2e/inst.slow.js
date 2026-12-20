// Coinbase premium and DVOL panes (inst.js) with fake Coinbase / Deribit / Binance spot answers.
// Run: node --test --test-concurrency=1 tools/e2e/inst.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open, NOW } = require('./harness');

test('코인베이스 프리미엄 · DVOL: data, legend, other coins, and off leaves the layout as it was', async () => {
  const urls = [];
  // the page's clock starts at the fake data's NOW: Coinbase pages walk back from Date.now(), so on the real clock
  // the first 298-hour page fell after the fake data's end once more than 298 hours had passed, and read as "not listed"
  const { browser, page, errors } = await open({ app: true, iv: '1h', init: () => {}, clock: NOW });
  const settle = async (n) => { for (let i = 0; i < n; i++) { await page.clock.runFor(300); await page.waitForTimeout(150); } };
  page.on('request', r => urls.push(r.url()));
  try {
    const panes0 = await page.evaluate(() => window.__cf.chart.panes().length);
    await page.evaluate(() => { window.CF.setInd('cbp', true); window.CF.setInd('dvol', true); });
    await settle(10);
    const st = await page.evaluate(() => {
      const I = window.__inst, p = I.cbpPoints(), d = I.dvPoints();
      return { cbp: I.cbp.state, dv: I.dv.state, n: p.length, last: p.length ? p[p.length - 1].value : null, dn: d.length, dlast: d.length ? d[d.length - 1].value : null,
               panes: window.__cf.chart.panes().length, legend: document.getElementById('legend') ? document.getElementById('legend').innerText : '' };
    });
    assert.strictEqual(st.cbp, 'ok');
    assert.strictEqual(st.dv, 'ok');
    assert.ok(st.n > 500, 'premium covers most of the 1h candles: ' + st.n);
    assert.ok(Math.abs(st.last - 0.05) < 0.002, 'premium ≈ +0.05 %: ' + st.last);
    assert.ok(st.dn > 500 && st.dlast > 40 && st.dlast < 60, 'DVOL line: ' + st.dn + ' / ' + st.dlast);
    assert.strictEqual(st.panes, panes0 + 2);
    // Coinbase: at most 6 history requests; Deribit: one page here
    assert.ok(urls.filter(u => /coinbase\.com\/products/.test(u)).length <= 6);
    // SOL: Coinbase lists it (the fake data has it), DVOL is BTC · ETH only
    await page.evaluate(() => window.loadSymbol('SOLUSDT', '1h', ''));
    await settle(10);
    const sol = await page.evaluate(() => ({ cbp: window.__inst.cbp.state, dv: window.__inst.dv.state }));
    assert.strictEqual(sol.cbp, 'ok');
    assert.strictEqual(sol.dv, 'none');
    // a coin Coinbase does not list
    await page.evaluate(() => window.loadSymbol('DOGEUSDT', '1h', ''));
    await settle(10);
    assert.strictEqual(await page.evaluate(() => window.__inst.cbp.state), 'none');
    await page.evaluate(() => { window.CF.setInd('cbp', false); window.CF.setInd('dvol', false); });
    await settle(4);
    assert.strictEqual(await page.evaluate(() => window.__cf.chart.panes().length), panes0);
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('코인베이스 프리미엄 · DVOL: no requests while the chart is hidden', async () => {
  const { browser, page, errors } = await open({ app: true, iv: '15m', clock: NOW });
  try {
    await page.evaluate(() => { window.CF.setInd('cbp', true); window.CF.setInd('dvol', true); });
    for (let i = 0; i < 6; i++) { await page.clock.runFor(300); await page.waitForTimeout(100); }
    const urls = [];
    page.on('request', r => { if (/coinbase|deribit|api\.binance\.com/.test(r.url())) urls.push(r.url()); });
    await page.evaluate(() => window.setActive(false));
    await page.clock.runFor(5 * 60000); await page.waitForTimeout(300);
    assert.deepStrictEqual(urls, [], 'hidden chart asked for: ' + urls.join(', '));
    await page.evaluate(() => window.setActive(true));
    for (let i = 0; i < 6; i++) { await page.clock.runFor(300); await page.waitForTimeout(100); }
    assert.ok(urls.length > 0, 'shown again: fetched again');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});
