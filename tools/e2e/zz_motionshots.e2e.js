// TEMP: frames of the sheet and toast opening, for the before / after comparison
'use strict';
const test = require('node:test');
const { open } = require('./harness');
test('SHOTS motion frames', async () => {
  const o = await open({ viewport: { width: 360, height: 640 }, app: true });
  try {
    const { page } = o;
    await page.waitForTimeout(1500);
    const shot = async (name) => { const b = await page.screenshot({ type: 'jpeg', quality: 45 }); const s = b.toString('base64'); for (let i = 0; i < s.length; i += 4000) console.log('SHOTPART ' + name + ' ' + (i / 4000) + ' ' + s.slice(i, i + 4000)); console.log('SHOTEND ' + name); };
    await page.click('#ind_btn'); await page.waitForTimeout(40); await shot('sheet-40ms'); await page.waitForTimeout(300); await shot('sheet-340ms');
    await page.evaluate(() => window.CF.closeSheet()); await page.waitForTimeout(300);
    await page.evaluate(() => window.CF.toast('선 3개를 그림으로 고정했어요')); await page.waitForTimeout(40); await shot('toast-40ms'); await page.waitForTimeout(250); await shot('toast-290ms');
  } finally { await o.browser.close(); }
});
