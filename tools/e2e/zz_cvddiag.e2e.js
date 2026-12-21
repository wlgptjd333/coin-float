// TEMP diagnostic: is anything left visible in a folded CVD strip?
'use strict';
const test = require('node:test');
const { open } = require('./harness');
test('DIAG cvd fold visibility', async () => {
  const done = {};
  ['indProfileInitV129', 'indDefaultsV165', 'bubbleTidyV165', 'styleTidyV165', 'bubbleV166', 'tidyV167', 'bstatJoinV1671', 'liqPaneV174', 'lvRankV169',
    'indMinimalV196', 'proStyleV1982', 'defaultsV1691', 'xexOptV181', 'depthXexOptV181'].forEach(k => { done['cf.' + k] = 'true'; });
  const o = await open({ app: true, storage: done, latency: 600 });
  try {
    const { page } = o;
    const probe = (tag) => page.evaluate((tag) => {
      const c = window.__cf, out = { col: JSON.stringify(c.paneLay.col), max: c.paneLay.max, panesH: c.chart.panes().map(p => Math.round(p.getHeight())) };
      ['cvd', 'liq', 'rsi'].forEach(k => { const L = c.live[k]; if (!L) return; out[k] = Object.keys(L).filter(n => L[n] && L[n].options).map(n => n + ':' + (L[n].options().visible ? 'V' : '-') + L[n].data().length); });
      return tag + ' ' + JSON.stringify(out);
    }, tag);
    const step = async (tag, fn, wait) => { if (fn) await page.evaluate(fn); await page.waitForTimeout(wait || 400); console.log('DIAG ' + await probe(tag)); };
    await step('first', null, 3000);
    await page.reload();
    for (const t of [100, 300, 700, 1500, 3000]) await step('reopen' + t, null, t === 100 ? 100 : 400);
    await step('bg', () => window.setActive(false), 300);
    await step('fg', () => window.setActive(true), 1500);
    await step('immersiveOn', () => window.setImmersive && window.setImmersive(true), 600);
    await step('immersiveOff', () => window.setImmersive && window.setImmersive(false), 600);
    await step('same', () => window.loadSymbol('BTCUSDT', '15m', ''), 1500);
    await step('eth', () => window.loadSymbol('ETHUSDT', '15m', ''), 1500);
    await step('resize', null, 1);
    await page.setViewportSize({ width: 412, height: 500 }); await step('small', null, 800);
    await page.setViewportSize({ width: 412, height: 860 }); await step('big', null, 800);
    console.log('DIAG errors ' + JSON.stringify(o.errors));
  } finally { await o.browser.close(); }
});
