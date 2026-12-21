// TEMP diagnostic: CVD on the second app open (cached copy first, then the exchange's candles)
'use strict';
const test = require('node:test');
const { open } = require('./harness');
test('DIAG cvd second open', async () => {
  const done = {};
  ['indProfileInitV129', 'indDefaultsV165', 'bubbleTidyV165', 'styleTidyV165', 'bubbleV166', 'tidyV167', 'bstatJoinV1671', 'liqPaneV174', 'lvRankV169',
    'indMinimalV196', 'proStyleV1982', 'defaultsV1691', 'xexOptV181', 'depthXexOptV181'].forEach(k => { done['cf.' + k] = 'true'; });
  for (const lat of [0, 900]) {
    const o = await open({ app: true, storage: done, latency: lat });
    try {
      const { page } = o;
      await page.waitForTimeout(3500);
      const probe = () => page.evaluate(() => {
        const c = window.__cf, L = c.live.cvd, out = { fresh: c.fresh, n: c.candles.length, ind: c.ind.cvd };
        if (!L) return out;
        const d = L.line.data(), v = d.map(p => p.value);
        out.line = { n: v.length, nan: v.filter(x => !isFinite(x)).length, min: Math.min.apply(null, v.filter(isFinite)), max: Math.max.apply(null, v.filter(isFinite)), last5: v.slice(-5) };
        const dd = L.delta.data().map(p => p.value);
        out.delta = { n: dd.length, nan: dd.filter(x => !isFinite(x)).length, last3: dd.slice(-3) };
        try { out.dm = L.delta.priceScale().options().scaleMargins; out.did = L.delta.options().priceScaleId; } catch (e) { out.dm = String(e); }
        try { out.lm = L.line.priceScale().options().scaleMargins; out.lr = L.line.priceScale().getVisibleRange(); out.lauto = L.line.priceScale().options().autoScale; out.lid = L.line.options().priceScaleId; } catch (e) { out.lm = String(e); }
        try { const s = L.spot; const sd = s.data().map(p => p.value); out.spot = { vis: s.options().visible, n: sd.length, nan: sd.filter(x => !isFinite(x)).length, id: s.options().priceScaleId, m: s.priceScale().options().scaleMargins }; } catch (e) { out.spot = String(e); }
        out.lay = JSON.stringify(c.paneLay.groups);
        out.panesH = c.chart.panes().map(p => Math.round(p.getHeight ? p.getHeight() : -1));
        return out;
      });
      console.log('DIAG first lat=' + lat + ' ' + JSON.stringify(await probe()));
      await page.reload();
      for (const t of [150, 400, 900, 1500, 3000]) {
        await page.waitForTimeout(t === 150 ? 150 : t - [150, 400, 900, 1500, 3000][[150, 400, 900, 1500, 3000].indexOf(t) - 1]);
        console.log('DIAG reopen lat=' + lat + ' t=' + t + ' ' + JSON.stringify(await probe().catch(e => String(e))));
      }
      const shot = await page.screenshot();
      console.log('SHOTB64 cvd-reopen-' + lat + ' ' + shot.toString('base64'));
      console.log('DIAG errors ' + JSON.stringify(o.errors));
    } finally { await o.browser.close(); }
  }
});
