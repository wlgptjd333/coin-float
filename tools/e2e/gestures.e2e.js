// Every drag and resize on the chart, with live prices ticking in, as a pre-release gate.
// Run: node --test --test-concurrency=1 tools/e2e/  (the user found these one by one on the phone; they stay found)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const PHONE = { width: 360, height: 780 };
const IND = (o) => JSON.stringify(Object.assign({ vol: true }, o));

// live ticks: a kline update for the current candle every 150 ms on every market socket
function ticker() {
  const socks = [];
  return {
    ws: ws => { if (/fstream|market/.test(ws.url())) socks.push(ws); },
    start(page) {
      let n = 0;
      const iv = setInterval(async () => {
        let c; try { c = await page.evaluate(() => { const a = window.__cf.candles; const x = a[a.length - 1]; return x && { t: x.time, c: x.close }; }); } catch (e) { return; }
        if (!c) return;
        const p = (c.c * (1 + Math.sin(++n) * 0.0005)).toFixed(2);
        const k = { t: c.t * 1000, T: c.t * 1000 + 899999, s: 'BTCUSDT', i: '15m', o: p, h: p, l: p, c: p, v: '10', x: false, q: '1000', V: '5', Q: '500', n: 10 };
        const msg = JSON.stringify({ stream: 'btcusdt@kline_15m', data: { e: 'kline', s: 'BTCUSDT', k } });
        socks.forEach(ws => { try { ws.send(msg); } catch (e) { /* closed */ } });
      }, 150);
      return () => clearInterval(iv);
    }
  };
}
const heights = page => page.evaluate(() => window.__cf.chart.panes().map(p => Math.round(p.getHeight())));
async function drag(page, x, y, dx, dy) { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(400); }
async function sepY(page, i) {   // the y of the border under pane i
  return page.evaluate(i => { const r = window.__cf.chart.panes()[i].getHTMLElement().getBoundingClientRect(); return r.bottom; }, i);
}

test('settings sheet: the grey bar resizes it, the height is kept, a pull to the bottom closes it', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.evaluate(() => window.__cf.openSettings('chart')); await page.waitForTimeout(400);
    const g = await page.$eval('#sheet_grip', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const h0 = await page.$eval('#sheet', e => e.getBoundingClientRect().height);
    await drag(page, g.x, g.y, 0, -150);
    const h1 = await page.$eval('#sheet', e => e.getBoundingClientRect().height);
    assert.ok(h1 > h0 + 120, 'taller after dragging the bar up (' + h0 + ' → ' + h1 + ')');
    await page.click('#sheet .x'); await page.waitForTimeout(200);
    await page.evaluate(() => window.__cf.openSettings('vol')); await page.waitForTimeout(400);
    assert.ok(Math.abs(await page.$eval('#sheet', e => e.getBoundingClientRect().height) - h1) < 4, 'the next sheet opens at the same height');
    const g2 = await page.$eval('#sheet_grip', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await drag(page, g2.x, g2.y, 0, 760 - g2.y);
    assert.ok(!(await page.$eval('#sheet_bg', e => e.classList.contains('show'))), 'pulled down: closed');
  } finally { await o.browser.close(); }
});

test('with a settings sheet open nothing behind it can be dragged: pane borders, panel edge, axis edge', async () => {
  const t = ticker();
  const o = await open({ viewport: PHONE, app: true, ws: t.ws, storage: { 'cf.indProfileInitV129': 'true', 'cf.indDefaultsV165': 'true', 'cf.ind': IND({ rsi: true, cvd: true, dom: true }) } });
  const stop = t.start(o.page);
  try {
    const { page } = o;
    await page.waitForTimeout(600);
    await page.evaluate(() => window.__cf.openSettings('rsi')); await page.waitForTimeout(400);
    const before = await heights(page), y = await sepY(page, 0);
    const sheetTop = await page.$eval('#sheet_grip', e => e.getBoundingClientRect().top);
    if (y < sheetTop - 4) await drag(page, 100, y, 0, 60);
    assert.deepStrictEqual(await heights(page), before, 'pane heights unchanged');
    const hit = await page.evaluate(() => { const e = document.elementFromPoint(150, 150); return e && e.id; });
    assert.strictEqual(hit, 'sheet_bg', 'the chart behind gets no touches');
    assert.ok(await page.$eval('#sheet_bg', e => e.classList.contains('show')), 'a tap above the sheet keeps it open');
  } finally { stop(); await o.browser.close(); }
});

test('a pane name line scrolled sideways stays there while prices tick and tags rebuild', async () => {
  const t = ticker();
  const lay = JSON.stringify({ groups: [['rsi', 'macd', 'cvd', 'oi']], main: [], h: {}, col: {}, mainH: 1, auto: true });
  const o = await open({ viewport: PHONE, app: true, ws: t.ws, storage: { 'cf.indProfileInitV129': 'true', 'cf.indDefaultsV165': 'true', 'cf.ind': IND({ rsi: true, macd: true, cvd: true, oi: true }), 'cf.paneLay': lay } });
  const stop = t.start(o.page);
  try {
    const { page } = o;
    await page.waitForTimeout(600);
    const sw = await page.$eval('.ptag-row', r => r.scrollWidth - r.clientWidth);
    assert.ok(sw > 30, 'the line is wider than the pane (' + sw + ')');
    const box = await page.$eval('.ptag-row', r => { const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await page.mouse.move(box.x, box.y); await page.mouse.wheel(Math.min(sw, 80), 0); await page.waitForTimeout(100);
    await page.$eval('.ptag-row', (r, v) => { if (!r.scrollLeft) r.scrollLeft = v; }, Math.min(sw, 80));
    const s0 = await page.$eval('.ptag-row', r => r.scrollLeft);
    assert.ok(s0 > 20, 'scrolled');
    for (let i = 0; i < 6; i++) {                     // crosshair moves, a resize and ticks: every way the tags get rebuilt
      await page.mouse.move(60 + i * 30, 200); await page.waitForTimeout(150);
    }
    await page.setViewportSize({ width: 360, height: 760 }); await page.waitForTimeout(700);
    assert.ok(Math.abs((await page.$eval('.ptag-row', r => r.scrollLeft)) - s0) < 3, 'still scrolled to the same place');
  } finally { stop(); await o.browser.close(); }
});

test('order book edge and price axis edge drag to resize, and the widths are saved', async () => {
  const o = await open({ viewport: PHONE, app: true, storage: { 'cf.indProfileInitV129': 'true', 'cf.indDefaultsV165': 'true', 'cf.ind': IND({ dom: true }) } });
  try {
    const { page } = o;
    await page.waitForTimeout(600);
    const fp = await page.$eval('#flowpanel .fp-grip', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 200 }; });
    const w0 = await page.$eval('#flowpanel', e => e.getBoundingClientRect().width);
    await drag(page, fp.x, fp.y, -40, 0);
    const w1 = await page.$eval('#flowpanel', e => e.getBoundingClientRect().width);
    assert.ok(w1 > w0 + 30, 'order book wider (' + w0 + ' → ' + w1 + ')');
    assert.ok(await page.evaluate(() => window.__cf.S('dom').width) > 0, 'width saved');
    const ax = await page.$eval('#ax_grip', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 150 }; });
    const a0 = await page.evaluate(() => window.__cf.chart.priceScale('right', 0).width());
    await drag(page, ax.x, ax.y, -40, 0);
    const a1 = await page.evaluate(() => window.__cf.chart.priceScale('right', 0).width());
    assert.ok(a1 > a0 + 15, 'bigger digits, axis wider (' + a0 + ' → ' + a1 + ')');
    assert.ok(await page.evaluate(() => window.__cf.S('chart').axisFont) > 10, 'digit size saved');
    const ax2 = await page.$eval('#ax_grip', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 150 }; });
    await drag(page, ax2.x, ax2.y, 200, 0);
    const a2 = await page.evaluate(() => window.__cf.chart.priceScale('right', 0).width());
    assert.ok(a2 >= 40 && a2 < a0, 'smaller digits, narrower again (' + a2 + ')');
    // the width always fits the numbers: a cheaper coin gets a narrower axis, never an empty column
    await page.evaluate(() => window.loadSymbol('SOLUSDT', '15m', '')); await page.waitForTimeout(1500);
    const a3 = await page.evaluate(() => window.__cf.chart.priceScale('right', 0).width());
    assert.ok(a3 < a2, 'SOL axis narrower than BTC at the same digit size (' + a2 + ' → ' + a3 + ')');
  } finally { await o.browser.close(); }
});

test('turning the phone and back keeps every pane height, bar stats included', async () => {
  for (const lay of [null, { groups: [['cvd'], ['bstat']], main: [], h: { cvd: 0.25, bstat: 0.3 }, col: {}, mainH: 1, auto: false }]) {
    const st = { 'cf.indProfileInitV129': 'true', 'cf.indDefaultsV165': 'true', 'cf.ind': IND({ cvd: true, bstat: true }) }; if (lay) st['cf.paneLay'] = JSON.stringify(lay);
    const o = await open({ viewport: PHONE, app: true, storage: st });
    try {
      const { page } = o;
      await page.waitForTimeout(500);
      const p1 = await heights(page);
      for (let i = 0; i < 2; i++) {
        await page.setViewportSize({ width: 780, height: 360 }); await page.waitForTimeout(900);
        await page.setViewportSize(PHONE); await page.waitForTimeout(900);
      }
      const p2 = await heights(page);
      p1.forEach((h, i) => assert.ok(Math.abs(h - p2[i]) <= 2, (lay ? 'manual' : 'auto') + ' heights: ' + p1 + ' → ' + p2));
    } finally { await o.browser.close(); }
  }
});

test('pane ▲▼ move, main-chart overlay is listed in the legend and ⤓ brings it back', async () => {
  const o = await open({ viewport: PHONE, app: true, storage: { 'cf.indProfileInitV129': 'true', 'cf.indDefaultsV165': 'true', 'cf.ind': IND({ rsi: true, cvd: true }) } });
  try {
    const { page } = o;
    await page.waitForTimeout(500);
    const order = () => page.evaluate(() => window.__cf.paneLay.groups.map(g => g.join('+')).join(','));
    const o0 = await order();
    const second = o0.split(',')[1].split('+')[0];
    await page.click('.pname[data-k="' + second + '"]'); await page.waitForTimeout(200);
    await page.click('.pbtn.mv[data-k="' + second + '"][data-a="up"]'); await page.waitForTimeout(400);
    assert.strictEqual((await order()).split(',')[0].split('+')[0], second, 'moved up');
    await page.evaluate(() => window.__cf.paneAct('rsi', 'main')); await page.waitForTimeout(400);
    assert.ok(await page.evaluate(() => window.__cf.paneLay.main.indexOf('rsi') >= 0), 'on the main chart');
    await page.click('#lg_t'); await page.waitForTimeout(200);
    const row = await page.$('#legend .li-n[data-k="rsi"]');
    assert.ok(row, 'RSI listed in the legend');
    await row.click(); await page.waitForTimeout(200);
    await page.click('#legend [data-k="rsi"][data-a="down"]'); await page.waitForTimeout(400);
    assert.ok(await page.evaluate(() => window.__cf.paneLay.main.indexOf('rsi') < 0 && window.__cf.paneLay.groups.some(g => g.indexOf('rsi') >= 0)), 'back in a pane');
  } finally { await o.browser.close(); }
});

