// TEMP: after screenshots of the chart settings and the wiki
'use strict';
const test = require('node:test');
const { open } = require('./harness');
test('SHOTS chart settings', async () => {
  const o = await open({ viewport: { width: 412, height: 860 }, dsf: 2, app: true });
  try {
    const { page } = o;
    await page.waitForTimeout(1500);
    const shot = async (name) => { const b = await page.screenshot({ type: 'jpeg', quality: 55 }); const s = b.toString('base64'); for (let i = 0; i < s.length; i += 4000) console.log('SHOTPART ' + name + ' ' + (i / 4000) + ' ' + s.slice(i, i + 4000)); };
    await page.click('#cfg_btn'); await page.waitForTimeout(500); await shot('chart-settings-after');
    await page.click('#sheet .row-opt:has-text("위키")'); await page.waitForTimeout(400);
    await page.$eval('#sheet', e => { e.scrollTop = e.scrollHeight; }); await page.waitForTimeout(200); await shot('wiki-bottom-after');
  } finally { await o.browser.close(); }
});
