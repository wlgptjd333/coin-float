// Chart rendering: what the paint layers read about the page stays in step with it.
// Run: node --test --test-concurrency=1 tools/e2e/render.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

// For a grid of label-sized boxes over the top of the chart: does CF.legendHit (labels drawn on the chart keep off the
// legend) agree with where the legend's lines really are now?
function legendAgrees(page) {
  return page.evaluate(() => {
    const base = document.getElementById('chart').getBoundingClientRect(), bad = [];
    const rows = [...document.querySelectorAll('#legend .row')].filter(e => e.offsetParent !== null).map(e => e.getBoundingClientRect())
      .filter(r => r.width && r.height).map(r => ({ x0: r.left - base.left - 2, y0: r.top - base.top - 2, x1: r.right - base.left + 2, y1: r.bottom - base.top + 2 }));
    for (let y = 0; y < 60; y += 4) for (let x = 0; x < base.width - 80; x += 8) {
      const real = rows.some(r => x < r.x1 && x + 6 > r.x0 && y < r.y1 && y + 6 > r.y0);
      if (window.CF.legendHit(x, y, x + 6, y + 6) !== real) bad.push(x + ',' + y);
    }
    return { bad: bad.length, h: rows.reduce((m, r) => Math.max(m, r.y1), 0) };
  });
}

test('labels keep off the legend where it is after the drawing rail opens or closes (its lines wrap again)', async () => {
  const { browser, page, errors } = await open({ app: true, viewport: { width: 330, height: 740 }, iv: '15m' });
  try {
    const rail = async on => {
      const now = await page.evaluate(() => !document.getElementById('app').classList.contains('rail-closed'));
      if (now !== on) { await page.evaluate(() => document.getElementById('rail_toggle').click()); await page.waitForTimeout(400); }   // past legendHit's 120 ms reuse
    };
    // a phone width at which closing the rail puts the legend on fewer lines (else nothing here would be tested)
    let found = null;
    for (let w = 300; w <= 460 && !found; w += 10) {
      await page.setViewportSize({ width: w, height: 740 }); await rail(true); await page.waitForTimeout(300);
      const a = await legendAgrees(page);
      assert.strictEqual(a.bad, 0, 'rail open at ' + w + ' px');
      await rail(false);
      const b = await legendAgrees(page);
      if (a.h !== b.h) found = { w, b };
    }
    assert.ok(found, 'some width wraps the legend differently with and without the rail');
    assert.strictEqual(found.b.bad, 0, 'rail closed at ' + found.w + ' px: the old, taller legend area no longer hides labels');
    await rail(true);
    assert.strictEqual((await legendAgrees(page)).bad, 0, 'rail open again: no label goes under the wrapped line');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});
