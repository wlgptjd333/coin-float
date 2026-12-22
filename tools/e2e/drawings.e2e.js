// Drawings, replay and switching coin / interval in a real (headless) browser with fake market data.
// Run: node --test --test-concurrency=1 tools/e2e/drawings.e2e.js (needs Playwright with Chromium).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const PHONE = { width: 360, height: 780 };
const lastBack = page => page.evaluate(() => { const b = window.__bridgeCalls.filter(c => c[0] === 'backState'); return b.length ? b[b.length - 1][1] : null; });
// a horizontal line at the last close, selected (its style bar up)
const selectedHline = page => page.evaluate(() => {
  const cf = window.__cf, DR = cf.DR, c = cf.candles[cf.candles.length - 1];
  DR.list.push({ id: DR.nextId++, type: 'hline', a: { time: c.time, price: c.close } });
  DR.sel = DR.list[DR.list.length - 1].id; DR.save(); DR.redraw();
  window.CF._.refreshRail();
});

test('switching coins with a drawing selected takes its style bar down and frees the Back button', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await selectedHline(page);
    assert.strictEqual(await page.$eval('#dr_bar', e => e.className), 'show');
    assert.strictEqual(await lastBack(page), '1');
    await page.evaluate(() => window.loadSymbol('ETHUSDT'));
    await page.waitForTimeout(800);
    assert.strictEqual(await page.$eval('#dr_bar', e => e.className), '', 'no bar for a drawing of the last coin');
    assert.strictEqual(await page.$eval('#trash span', e => e.textContent), '삭제');
    assert.strictEqual(await lastBack(page), '0', 'nothing left open: Back leaves the chart');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('undo on the delete toast after a coin switch gives the drawing back to its own coin', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await selectedHline(page);
    await page.keyboard.press('Delete'); await page.waitForTimeout(100);
    await page.evaluate(() => window.loadSymbol('ETHUSDT'));
    await page.waitForTimeout(800);
    await page.click('#toast_btn');
    const r = await page.evaluate(() => ({ eth: window.__cf.DR.list.length, btc: JSON.parse(localStorage.getItem('cf.dr.BTCUSDT') || '[]').length,
      ethSaved: JSON.parse(localStorage.getItem('cf.dr.ETHUSDT') || '[]').length }));
    assert.deepStrictEqual(r, { eth: 0, btc: 1, ethSaved: 0 });
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a second finger during a drag puts the drawing back where it was', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await selectedHline(page);
    const y0 = await page.evaluate(() => { const d = window.__cf.DR.list[0]; return window.CF.yOf(d.a.price); });
    const box = await page.$eval('#chart', e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top }; });
    const before = await page.evaluate(() => window.__cf.DR.list[0].a.price);
    await page.evaluate(([x, y]) => {
      const w = document.getElementById('chart_wrap'), ev = (t, id, yy, primary) => w.dispatchEvent(new PointerEvent(t, { pointerId: id, isPrimary: primary, clientX: x, clientY: yy, bubbles: true, cancelable: true, pointerType: 'touch' }));
      ev('pointerdown', 1, y, true); ev('pointermove', 1, y + 40, true); ev('pointerdown', 2, y + 80, false);
    }, [box.x + 120, box.y + y0]);
    const after = await page.evaluate(() => ({ price: window.__cf.DR.list[0].a.price, saved: JSON.parse(localStorage.getItem('cf.dr.BTCUSDT'))[0].a.price }));
    assert.strictEqual(after.price, before, 'on screen: back where it was');
    assert.strictEqual(after.saved, before, 'saved: the same place');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('switching interval mid-replay does not fetch the old interval again', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.evaluate(() => window.__rp.start(window.__cf.candles.length - 200));
    await page.waitForTimeout(200);
    const asked = [];
    page.on('request', r => { if (/\/klines/.test(r.url())) asked.push(new URL(r.url()).searchParams.get('interval')); });
    await page.evaluate(() => window.CF.changeInterval('1h'));
    await page.waitForTimeout(1200);
    assert.ok(asked.includes('1h'), 'the new interval loads: ' + asked);
    assert.ok(!asked.includes('15m'), 'no request for the interval left behind: ' + asked);
    assert.strictEqual(await page.evaluate(() => window.__rp.state()), null, 'replay over');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a drawing hidden on the new interval is not left selected', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await selectedHline(page);
    await page.evaluate(() => { window.__cf.DR.list[0].vis = { h: false }; window.__cf.DR.save(); window.CF.changeInterval('1h'); });
    await page.waitForTimeout(800);
    assert.strictEqual(await page.evaluate(() => window.__cf.DR.sel), null);
    assert.strictEqual(await page.$eval('#dr_bar', e => e.className), '');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a drag that starts on a locked line pans the chart; a click on it still selects it', async () => {
  const o = await open({ viewport: { width: 1200, height: 800 } });
  try {
    const { page } = o;
    const at = await page.evaluate(() => {
      const cf = window.__cf, DR = cf.DR, c = cf.candles[cf.candles.length - 30];
      DR.list.push({ id: DR.nextId++, type: 'hline', lock: true, a: { time: c.time, price: c.close } });
      DR.save(); DR.redraw();
      const r = document.getElementById('chart').getBoundingClientRect();
      return { id: DR.list[DR.list.length - 1].id, x: r.left + cf.chart.paneSize(0).width / 2, y: r.top + window.CF.yOf(c.close) };
    });
    const from0 = await page.evaluate(() => window.__cf.chart.timeScale().getVisibleLogicalRange().from);
    await page.mouse.move(at.x, at.y); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(at.x + i * 20, at.y);
    await page.mouse.up(); await page.waitForTimeout(200);
    const r = await page.evaluate(() => ({ from: window.__cf.chart.timeScale().getVisibleLogicalRange().from, sel: window.__cf.DR.sel }));
    assert.ok(r.from < from0 - 3, 'the chart did not pan: ' + from0 + ' -> ' + r.from);
    assert.strictEqual(r.sel, null, 'a pan is no tap');
    const y = await page.evaluate(id => { const d = window.__cf.DR.list.filter(x => x.id === id)[0]; return document.getElementById('chart').getBoundingClientRect().top + window.CF.yOf(d.a.price); }, at.id);
    await page.mouse.click(at.x, y); await page.waitForTimeout(200);
    assert.strictEqual(await page.evaluate(() => window.__cf.DR.sel), at.id, 'a click on the locked line selects it');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});
