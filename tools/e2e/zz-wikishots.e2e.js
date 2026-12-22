// TEMP: wiki screenshots printed to the CI log (removed before merge)
'use strict';
const test = require('node:test');
const { open } = require('./harness');
const PHONE = { width: 390, height: 844 };
test('wiki shots', async () => {
  for (const scheme of ['dark', 'light']) {
    const { browser, page } = await open({ app: true, iv: '15m', viewport: PHONE, dsf: 2, mobile: true,
      storage: { 'cf.cfg': JSON.stringify({ chart: { theme: scheme === 'dark' ? 'soft' : 'paper' } }) } });
    try {
      const shot = async name => {
        await page.waitForTimeout(400);
        const b = (await page.screenshot({ type: 'jpeg', quality: 72 })).toString('base64');
        const n = Math.ceil(b.length / 4000);
        for (let i = 0; i < n; i++) console.log('SHOTPART ' + scheme + '-' + name + ' ' + i + ' ' + n + ' ' + b.slice(i * 4000, (i + 1) * 4000));
      };
      for (const tab of ['levels', 'combos', 'profiles']) {
        await page.evaluate(t => window.CF.openGuide(null, t), tab); await shot('wiki-' + tab);
        await page.evaluate(() => window.cfBack && window.cfBack()); await page.waitForTimeout(200);
      }
      await page.evaluate(() => window.CF.openGuide(null, 'levels', 'h:rsi')); await shot('wiki-rsi');
      await page.evaluate(() => window.cfBack && window.cfBack()); await page.waitForTimeout(200);
      await page.evaluate(() => window.CF.openGuide(null, 'levels')); await page.evaluate(() => { const s = document.querySelector('#sheet'); s.scrollTop = s.scrollHeight; }); await shot('wiki-bottom');
    } finally { await browser.close(); }
  }
});
