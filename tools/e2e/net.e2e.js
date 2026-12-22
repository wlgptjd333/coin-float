// The chart's network side in the browser: what coming back to the chart asks the exchanges for.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open, NOW } = require('./harness');

const PHONE = { width: 360, height: 780 };
// the CVD pane on (with its spot line, the default), past every first-run migration
function paneStorage(ind, groups) {
  const s = { 'cf.ind': JSON.stringify(ind), 'cf.paneLay': JSON.stringify({ groups, main: [], h: {}, col: {}, mainH: 1, max: null, auto: true }) };
  ['indProfileInitV129', 'indDefaultsV165', 'bubbleTidyV165', 'styleTidyV165', 'bubbleV166', 'tidyV167', 'liqPaneV174', 'lvRankV169',
    'indMinimalV196', 'proStyleV1982', 'defaultsV1691', 'xexOptV181', 'depthXexOptV181', 'liqCountV200'].forEach(k => { s['cf.' + k] = 'true'; });
  return s;
}
const CVD = paneStorage({ vol: true, cvd: true }, [['cvd']]);

test('back on the chart: the spot CVD asks only for the spot candles it missed, not 1,000 again', async () => {
  const o = await open({ viewport: PHONE, app: true, clock: NOW, storage: CVD });
  try {
    const { page } = o, spot = [];
    page.on('request', r => { if (/api\.binance\.com\/api\/v3\/klines/.test(r.url())) spot.push(new URL(r.url()).searchParams); });
    await page.clock.runFor(3000); await page.waitForTimeout(300);
    const first = await page.evaluate(() => { const s = window.CF._.spot; return { n: s.map.size, key: s.key }; });
    assert.ok(first.n >= 1000 && first.key === 'BTCUSDT|15m', 'the spot CVD loaded: ' + JSON.stringify(first));
    spot.length = 0;
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.setActive(false));
      await page.clock.fastForward(20 * 60000);                             // 20 minutes in another app
      await page.evaluate(() => window.setActive(true));
      for (let k = 0; k < 6; k++) { await page.clock.runFor(500); await page.waitForTimeout(80); }
    }
    assert.strictEqual(spot.length, 3, 'one request per return: ' + spot.map(String).join(' | '));
    spot.forEach(q => {
      assert.ok(q.get('startTime') && +q.get('limit') <= 10, 'only the missed candles: ' + q);
    });
    const after = await page.evaluate(() => { const s = window.CF._.spot, n = window.__cf.candles.length; return { n: s.map.size, last: s.vals && s.vals[n - 1] != null, t: window.__cf.candles[n - 1].time, sl: s.last }; });
    assert.ok(after.n >= first.n && after.last, 'the kept candles stay, the line reaches the last candle: ' + JSON.stringify(after));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('away longer than a page of spot candles: the spot CVD starts over', async () => {
  const o = await open({ viewport: PHONE, app: true, clock: NOW, storage: CVD });
  try {
    const { page } = o, spot = [];
    page.on('request', r => { if (/api\.binance\.com\/api\/v3\/klines/.test(r.url())) spot.push(new URL(r.url()).searchParams); });
    await page.clock.runFor(3000); await page.waitForTimeout(300);
    spot.length = 0;
    await page.evaluate(() => window.setActive(false));
    await page.clock.fastForward(12 * 86400000);                            // 12 days: over 1,000 15m candles
    await page.evaluate(() => window.setActive(true));
    for (let k = 0; k < 10; k++) { await page.clock.runFor(500); await page.waitForTimeout(80); }
    assert.ok(spot.length >= 1 && !spot[0].get('startTime'), 'a full page again: ' + spot.map(String).join(' | '));
  } finally { await o.browser.close(); }
});
