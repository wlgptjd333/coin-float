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

test('pane names: ⠿ drag reorders / merges / lays over the candles, the same ⋯ menu on the chart, ✕ can be undone', async () => {
  const o = await open({ viewport: PHONE, app: true, storage: { 'cf.indProfileInitV129': 'true', 'cf.indDefaultsV165': 'true', 'cf.ind': IND({ rsi: true, cvd: true, oi: true }) } });
  try {
    const { page } = o;
    await page.waitForTimeout(500);
    const lay = () => page.evaluate(() => ({ m: window.__cf.paneLay.main.slice(), g: window.__cf.paneLay.groups.map(g => g.join('+')) }));
    const paneBox = i => page.evaluate(i => { const r = window.__cf.chart.panes()[i].getHTMLElement().getBoundingClientRect(); return { top: r.top, bottom: r.bottom, mid: (r.top + r.bottom) / 2 }; }, i);
    async function dragGrip(sel, y) {
      const g = await page.$eval(sel, e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      await page.mouse.move(g.x, g.y); await page.mouse.down();
      await page.mouse.move(g.x, y, { steps: 12 });
      const mark = await page.$eval('#pdrag_mark', e => e.style.display !== 'none' && e.getAttribute('data-l')).catch(() => null);
      await page.mouse.up(); await page.waitForTimeout(450);
      return mark;
    }
    const l0 = await lay();
    const first = l0.g[0].split('+')[0];
    assert.ok(!(await page.$('.pbtn.mv')), 'no ▲▼ buttons any more');
    // 1) drag the first pane's indicator under the last pane: it becomes the last pane
    await page.click('.pname[data-k="' + first + '"]'); await page.waitForTimeout(200);
    const n = (await page.evaluate(() => window.__cf.chart.panes().length));
    const last = await paneBox(n - 1);
    assert.strictEqual(await dragGrip('.pbtn.grip[data-k="' + first + '"]', last.bottom - 3), '여기로 이동', 'a line says where it lands');
    let l1 = await lay();
    assert.strictEqual(l1.g[l1.g.length - 1], first, 'moved to the end: ' + JSON.stringify(l1));
    assert.strictEqual(l1.g.length, l0.g.length, 'same number of panes');
    // 2) drag it onto the middle of the first pane: merged into it
    await page.click('.pname[data-k="' + first + '"]'); await page.waitForTimeout(200);
    const p1 = await paneBox(1);
    assert.strictEqual(await dragGrip('.pbtn.grip[data-k="' + first + '"]', p1.mid), '이 창과 합치기');
    let l2 = await lay();
    assert.ok(l2.g[0].split('+').indexOf(first) >= 0 && l2.g.length === l0.g.length - 1, 'merged: ' + JSON.stringify(l2));
    // 3) drag it onto the candles: laid over the chart, listed in the legend with ⠿ ⚙ ⋯ ✕
    await page.click('.pname[data-k="' + first + '"]'); await page.waitForTimeout(200);
    const p0 = await paneBox(0);
    assert.strictEqual(await dragGrip('.pbtn.grip[data-k="' + first + '"]', p0.top + 120), '메인 차트에 겹치기');
    assert.ok((await lay()).m.indexOf(first) >= 0, 'on the main chart');
    if (!(await page.$('#legend .li-n[data-k="' + first + '"]'))) { await page.click('#lg_t'); await page.waitForTimeout(200); }
    await page.click('#legend .li-n[data-k="' + first + '"]'); await page.waitForTimeout(200);
    for (const a of ['grip', 'cfg', 'menu', 'x']) assert.ok(await page.$('#legend [data-k="' + first + '"][data-a="' + a + '"]'), 'legend row has ' + a);
    // the ⋯ menu on the chart offers the pane moves too
    await page.click('#legend [data-k="' + first + '"][data-a="menu"]'); await page.waitForTimeout(300);
    const items = await page.$$eval('#sheet .row-opt', bs => bs.map(b => b.textContent));
    assert.ok(items.indexOf('아래 창과 합치기') >= 0 && items.indexOf('새 창으로 분리') >= 0, 'menu: ' + items.join(','));
    await page.click('#sheet .row-opt[data-act="split"]'); await page.waitForTimeout(450);
    let l3 = await lay();
    assert.ok(l3.m.indexOf(first) < 0 && l3.g[0] === first, 'back in its own pane, first: ' + JSON.stringify(l3));
    // 4) the pane ⋯ menu has no duplicates of ⚙ / ✕ / drag
    await page.click('.pname[data-k="' + first + '"]'); await page.waitForTimeout(200);
    await page.click('.pbtn[data-k="' + first + '"][data-a="menu"]'); await page.waitForTimeout(300);
    const items2 = await page.$$eval('#sheet .row-opt', bs => bs.map(b => b.textContent));
    assert.ok(!items2.some(t => /설정|끄기|이동/.test(t)), 'menu: ' + items2.join(','));
    assert.strictEqual(new Set(items2).size, items2.length, 'no item twice');
    await page.click('#sheet .x'); await page.waitForTimeout(300);
    // 5) ✕ then 되돌리기: back in the same place
    const before = await lay();
    await page.click('.pname[data-k="' + first + '"]'); await page.waitForTimeout(200);
    await page.click('.pbtn[data-k="' + first + '"][data-a="x"]'); await page.waitForTimeout(400);
    assert.ok(await page.evaluate(k => !window.__cf.ind[k], first), 'off');
    assert.ok(await page.$eval('#toast', e => e.classList.contains('show') && /되돌리기/.test(e.textContent)), 'undo offered');
    await page.click('#toast_btn'); await page.waitForTimeout(450);
    assert.deepStrictEqual(await lay(), before, 'undo puts it back where it was');
    // 6) a tap (no drag) on ⠿ moves nothing
    await page.click('.pname[data-k="' + first + '"]'); await page.waitForTimeout(200);
    await page.click('.pbtn.grip[data-k="' + first + '"]'); await page.waitForTimeout(300);
    assert.deepStrictEqual(await lay(), before, 'a tap is not a move');
    // 7) a long press on a name picks it up without the handle; held and let go in place changes nothing
    await page.click('#app', { position: { x: 5, y: 5 } }).catch(() => {});
    const nm = await page.$eval('.pname[data-k="' + first + '"]', e => { const r = e.getBoundingClientRect(); return { x: r.x + 8, y: r.y + r.height / 2 }; });
    await page.mouse.move(nm.x, nm.y); await page.mouse.down(); await page.waitForTimeout(650);
    assert.ok(await page.$('#pdrag_ghost'), 'picked up by a long press');
    await page.mouse.up(); await page.waitForTimeout(300);
    assert.deepStrictEqual(await lay(), before, 'held in place: no move');
    const endY = (await paneBox((await page.evaluate(() => window.__cf.chart.panes().length)) - 1)).bottom - 3;
    await page.mouse.move(nm.x, nm.y); await page.mouse.down(); await page.waitForTimeout(650);
    await page.mouse.move(nm.x, endY, { steps: 12 }); await page.mouse.up(); await page.waitForTimeout(450);
    const l7 = await lay();
    assert.strictEqual(l7.g[l7.g.length - 1], first, 'long press + drag moved it: ' + JSON.stringify(l7));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a tap on a line in a lower pane selects that indicator (thicker line, its buttons); a tap elsewhere lets go', async () => {
  const o = await open({ viewport: PHONE, app: true, storage: { 'cf.indProfileInitV129': 'true', 'cf.indDefaultsV165': 'true', 'cf.ind': IND({ rsi: true }) } });
  try {
    const { page } = o;
    await page.waitForTimeout(500);
    const pt = await page.evaluate(() => {
      const cf = window.__cf, ps = cf.chart.panes(), p = cf.paneLay.groups.findIndex(g => g.indexOf('rsi') >= 0) + 1;
      const s = cf.live.rsi.line, d = s.data(), v = d[d.length - 20], x = cf.chart.timeScale().timeToCoordinate(v.time), y = s.priceToCoordinate(v.value);
      const r = ps[p].getHTMLElement().getBoundingClientRect(), c = document.getElementById('chart').getBoundingClientRect();
      return { x: c.left + x, y: r.top + y, w0: s.options().lineWidth };
    });
    await page.mouse.click(pt.x, pt.y); await page.waitForTimeout(300);
    assert.ok(await page.$('.ptag.open .pbtn[data-k="rsi"][data-a="cfg"]'), 'RSI buttons shown');
    assert.ok(await page.evaluate(() => window.__cf.live.rsi.line.options().lineWidth) > pt.w0, 'line thicker');
    await page.mouse.click(pt.x, pt.y - 60 > 0 ? pt.y - 300 : 10); await page.waitForTimeout(300);
    assert.ok(!(await page.$('.ptag.open')), 'let go');
    assert.strictEqual(await page.evaluate(() => window.__cf.live.rsi.line.options().lineWidth), pt.w0, 'width back');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});


test('liquidation bars stay at the bottom of a shared pane whatever the order; merging into a folded pane opens it', async () => {
  const lay = { main: [], groups: [['liq', 'cvd'], ['oi']], h: {}, col: { liq: true, cvd: true }, auto: true };
  const o = await open({ viewport: PHONE, app: true, storage: { 'cf.indProfileInitV129': 'true', 'cf.indDefaultsV165': 'true', 'cf.liqPaneV174': 'true', 'cf.ind': IND({ cvd: true, liq: true, oi: true }), 'cf.paneLay': JSON.stringify(lay) } });
  try {
    const { page } = o;
    await page.waitForTimeout(500);
    const m = await page.evaluate(() => { const s = window.__cf.live.liq.L; return { id: s.options().priceScaleId, top: s.priceScale().options().scaleMargins.top }; });
    assert.ok(m.id && m.top >= 0.5, 'liq on its own scale in the bottom band: ' + JSON.stringify(m));
    await page.evaluate(() => window.__cf.paneAct('oi', 'joinUp')); await page.waitForTimeout(400);
    const st = await page.evaluate(() => ({ g: window.__cf.paneLay.groups.map(g => g.join('+')), col: Object.keys(window.__cf.paneLay.col) }));
    assert.ok(st.g.some(g => g.split('+').indexOf('oi') >= 0 && g.indexOf('cvd') >= 0), 'merged: ' + JSON.stringify(st));
    assert.deepStrictEqual(st.col, [], 'the folded pane opened');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('tapping a lower pane shows its selection frame and enlarged resize handle; dragging resizes smoothly and saves', async () => {
  const o = await open({ viewport: PHONE, app: true, storage: { 'cf.indProfileInitV129': 'true', 'cf.indDefaultsV165': 'true', 'cf.ind': IND({ rsi: true, cvd: true }) } });
  try {
    const { page } = o;
    await page.waitForTimeout(500);
    const p1 = await page.evaluate(() => {
      const r = window.__cf.chart.panes()[1].getHTMLElement().getBoundingClientRect();
      return { x: Math.round(r.left + r.width * 0.45), y: Math.round(r.top + r.height * 0.6) };
    });
    // 1) tap inside pane 1 -> selection border + 36px enlarged resize handles on both its top and bottom edges
    await page.mouse.click(p1.x, p1.y); await page.waitForTimeout(250);
    const selVis = await page.$eval('.pane-sel-box', e => getComputedStyle(e).display !== 'none');
    assert.ok(selVis, 'selection frame visible');
    const activeGrips = await page.$$eval('.pane-grip.active', gs => gs.map(g => Math.round(g.getBoundingClientRect().height)));
    assert.strictEqual(activeGrips.length, 2, 'top and bottom handles active for middle pane: ' + activeGrips);
    assert.ok(activeGrips.every(h => h >= 40), 'enlarged touch target >= 40px: ' + activeGrips);
    // 2) drag the top handle up by 60px -> pane 1 grows, main pane shrinks, pane 2 stays steady, auto=false
    const hBefore = await heights(page);
    const topGrip = await page.$eval('.pane-grip.active', g => { const r = g.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await drag(page, topGrip.x, topGrip.y, 0, -60);
    const hAfter = await heights(page);
    assert.ok(hAfter[1] > hBefore[1] + 40, 'pane 1 grew (' + hBefore[1] + ' → ' + hAfter[1] + ')');
    assert.ok(hAfter[0] < hBefore[0] - 40, 'main pane shrank (' + hBefore[0] + ' → ' + hAfter[0] + ')');
    assert.ok(Math.abs(hAfter[2] - hBefore[2]) <= 3, 'pane 2 untouched (' + hBefore[2] + ' → ' + hAfter[2] + ')');
    assert.strictEqual(await page.evaluate(() => window.__cf.paneLay.auto), false, 'manual heights saved');
    // 3) dragging vertically directly on the pane's indicator tag row also resizes immediately (no missed thumb touches)
    const hTagBefore = await heights(page);
    const tagPt = await page.$eval('.ptag-row .pname', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await drag(page, tagPt.x, tagPt.y, 0, 50);
    const hTagAfter = await heights(page);
    assert.ok(hTagAfter[1] < hTagBefore[1] - 30, 'vertical drag on tag row resized pane 1 (' + hTagBefore[1] + ' → ' + hTagAfter[1] + ')');
    // 4) tap main chart -> selection border & enlarged handles dismiss cleanly
    const p0 = await page.evaluate(() => {
      const r = window.__cf.chart.panes()[0].getHTMLElement().getBoundingClientRect();
      return { x: Math.round(r.left + r.width * 0.5), y: Math.round(r.top + r.height * 0.5) };
    });
    await page.mouse.click(p0.x, p0.y); await page.waitForTimeout(250);
    assert.strictEqual(await page.$eval('.pane-sel-box', e => getComputedStyle(e).display), 'none', 'selection dismissed on main chart tap');
    assert.strictEqual((await page.$$('.pane-grip.active')).length, 0, 'no active grips when idle');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('indicator horizontal tabs, star favorites, template active name, and search-to-settings flow', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.waitForTimeout(400);
    await page.click('#ind_btn'); await page.waitForTimeout(250);
    // 1) all 6 horizontal tabs fit inside narrow 360px sheet with zero overflow
    const tabOverflow = await page.evaluate(() => {
      const sr = document.getElementById('sheet').getBoundingClientRect();
      return [...document.querySelectorAll('.ind-tabs button')].filter(b => b.getBoundingClientRect().right > sr.right + 1).length;
    });
    assert.strictEqual(tabOverflow, 0, 'all horizontal tabs fit 360px sheet');
    // 2) star RSI, switch to ★ 즐겨찾기 tab -> RSI appears there; cross-tab search still finds MACD
    await page.$eval('#sheet .row-opt[data-kw^="rsi "] .star', e => e.click()); await page.waitForTimeout(150);
    await page.click('.ind-tabs button[data-tab="fav"]'); await page.waitForTimeout(200);
    assert.ok(await page.$('#sheet .row-opt[data-kw^="rsi "]'), 'starred RSI visible in fav tab');
    await page.fill('#sheet .isearch input', 'macd'); await page.waitForTimeout(200);
    assert.ok(await page.$('#sheet .row-opt[data-kw^="macd "]'), 'cross-tab search finds MACD from fav tab');
    // 3) tapping ⚙ from search clears .find so settings sheet is NOT trapped at 100% fullscreen
    await page.$eval('#sheet .row-opt[data-kw^="macd "] .gear', e => e.click()); await page.waitForTimeout(250);
    assert.strictEqual(await page.$eval('#sheet_bg', e => e.classList.contains('find')), false, '.find cleared on openSettings');
    // 4) settings template box immediately updates displayed template name when saved/switched
    await page.$eval('#sheet .tplbox .tplb', e => e.click()); await page.waitForTimeout(150);
    await page.fill('#sheet .tplbox input', '단타');
    await page.$eval('#sheet .tplbox .sv', e => e.click()); await page.waitForTimeout(150);
    assert.ok((await page.$eval('#sheet .tplbox .tplb', e => e.textContent)).includes('단타'), 'saved template name shown');
    await page.fill('#sheet .tplbox input', '스윙');
    await page.$eval('#sheet .tplbox .sv', e => e.click()); await page.waitForTimeout(150);
    assert.ok((await page.$eval('#sheet .tplbox .tplb', e => e.textContent)).includes('스윙'), 'second template name shown');
    await page.$eval('#sheet .tplbox .tplrow .ap', e => e.click()); await page.waitForTimeout(150);
    assert.ok((await page.$eval('#sheet .tplbox .tplb', e => e.textContent)).includes('단타'), 'switched template name immediately updated');
    // 5) sticky template footer stays on one line and opening/closing it leaves zero phantom .anchor-pad space
    await page.evaluate(() => window.__cf.openSettings('bstat')); await page.waitForTimeout(250);
    const hIdle = await page.$eval('#sheet', e => e.scrollHeight);
    await page.$eval('#sheet', e => { e.scrollTop = e.scrollHeight; }); await page.waitForTimeout(100);
    await page.$eval('#sheet .tplbox .tplb', e => e.click()); await page.waitForTimeout(150);
    const sameRow = await page.evaluate(() => {
      const a = document.querySelector('#sheet .tplbox .tplb').getBoundingClientRect();
      const b = document.querySelector('#sheet .tplbox .tplreset').getBoundingClientRect();
      return Math.abs(a.top - b.top) < 8;
    });
    assert.ok(sameRow, 'template button and reset stay on one row on 360px');
    await page.$eval('#sheet .tplbox .tplb', e => e.click()); await page.waitForTimeout(150);
    assert.strictEqual(await page.$('#sheet .anchor-pad'), null, 'no phantom anchor-pad left after closing template');
    assert.ok(Math.abs((await page.$eval('#sheet', e => e.scrollHeight)) - hIdle) <= 2, 'scrollHeight restored with zero empty void');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});
