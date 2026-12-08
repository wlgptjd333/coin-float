// Chart page in a real (headless) browser with fake market data. Run: node --test tools/e2e/
// Needs Playwright with Chromium (CI: the chart-e2e job installs it).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open, NOW } = require('./harness');

const PHONE = { width: 360, height: 780 };          // a narrow phone: what the user's S23+ is in CSS px, minus a little

// pane heights, price-scale mode and chart height: what "back to how it was" means after toggling something
function layout(page) {
  return page.evaluate(() => {
    const c = window.__cf.chart;
    return JSON.stringify({ panes: c.panes().map(p => p.getHeight()), mode: c.priceScale('right').options().mode });
  });
}
const click = h => h.evaluate(e => e.click());
async function sheetProblems(page, tag) {
  return page.evaluate(tag => {
    const out = [], root = document.getElementById('sheet'), sr = root.getBoundingClientRect();
    for (const e of root.querySelectorAll('*')) {
      const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = e.getBoundingClientRect(); if (!r.width) continue;
      const txt = (e.value || e.innerText || '').trim().slice(0, 30);
      if (e.tagName === 'INPUT' && !/range|checkbox/.test(e.type) && e.scrollWidth > e.clientWidth + 1) out.push(tag + ': number box too narrow for "' + txt + '"');
      if (r.right > sr.right + 1 || r.left < sr.left - 1) out.push(tag + ': sticks out of the sheet: ' + e.tagName + ' "' + txt + '"');
    }
    // segmented controls: equal parts on one row, or a stacked list; never ragged wrapped rows or cut labels
    root.querySelectorAll('.seg').forEach(sg => {
      const bs = [...sg.querySelectorAll(':scope > button')]; if (!sg.querySelector(':scope > button.on')) return;
      if (bs.some(b => b.scrollWidth > b.clientWidth + 1)) out.push(tag + ': segment label cut: ' + bs.map(b => b.innerText).join('/'));
      const rows = new Set(bs.map(b => Math.round(b.getBoundingClientRect().top))).size;
      const widths = new Set(bs.map(b => Math.round(b.getBoundingClientRect().width))).size;
      if (sg.classList.contains('stack')) return;
      if (sg.classList.contains('grid')) { if (widths > 1 || bs.length < 5 && bs.length % rows) out.push(tag + ': uneven segment grid: ' + bs.map(b => b.innerText).join('/')); return; }
      if (rows > 1) out.push(tag + ': segments wrapped: ' + bs.map(b => b.innerText).join('/'));
    });
    const rows = [...root.children].filter(c => /row-opt|fld|ma-row/.test(c.className) && c.getBoundingClientRect().width);
    const mx = Math.max(0, ...rows.map(c => c.getBoundingClientRect().width));
    rows.forEach(c => { if (c.getBoundingClientRect().width < mx - 2) out.push(tag + ': row narrower than the others: "' + c.innerText.trim().slice(0, 20) + '"'); });
    return out;
  }, tag);
}

test('loads in the app and on the web without script errors', async () => {
  for (const app of [true, false]) {
    const o = await open({ viewport: PHONE, app });
    try {
      assert.ok(await o.page.evaluate(() => window.__cf.candles.length > 100), 'candles drawn');
      assert.deepStrictEqual(o.errors, []);
    } finally { await o.browser.close(); }
  }
});

test('every indicator settings sheet fits a narrow phone (no cut boxes, ragged rows or wrapped segments)', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o, bad = [];
    await page.click('#ind_btn'); await page.waitForTimeout(300);
    bad.push(...await sheetProblems(page, '지표'));
    const n = (await page.$$('#sheet .gear')).length;
    assert.ok(n > 20, 'indicator gears: ' + n);
    for (let i = 0; i < n; i++) {
      await click((await page.$$('#sheet .gear'))[i]); await page.waitForTimeout(250);
      bad.push(...await sheetProblems(page, await page.$eval('#sheet h3', h => h.innerText.replace(/[‹✕\n]/g, '').trim())));
      await click(await page.$('#sheet button:has-text("‹")')); await page.waitForTimeout(150);
    }
    await click(await page.$('#sheet .x')); await page.waitForTimeout(200);
    await page.click('#alert_btn'); await page.waitForTimeout(300);
    await click(await page.$('#sheet button:has-text("알람 추가")')); await page.waitForTimeout(400);
    bad.push(...await sheetProblems(page, '알람 추가'));
    await click(await page.$('#sheet .x')); await page.waitForTimeout(200);
    for (const id of ['#cfg_btn', '#alert_btn', '#type_btn']) {
      await page.click(id); await page.waitForTimeout(400);
      bad.push(...await sheetProblems(page, id));
      await click(await page.$('#sheet .x')); await page.waitForTimeout(200);
    }
    assert.deepStrictEqual(bad, []);
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('turning any indicator on and off again restores the layout', async () => {
  const o = await open({ viewport: { width: 384, height: 800 }, app: true });
  try {
    const { page } = o, bad = [];
    const toggle = async k => {
      await page.click('#ind_btn'); await page.waitForTimeout(200);
      const row = await page.$('#sheet .row-opt[data-kw^="' + k + ' "]');
      if (row) await row.evaluate(e => e.click());
      await page.waitForTimeout(350);
      await click(await page.$('#sheet .x')); await page.waitForTimeout(300);
      return !!row;
    };
    const keys = await page.evaluate(() => Object.keys(window.__cf.ind));
    for (const k of keys) {
      const before = await layout(page);
      if (!(await toggle(k))) continue;
      await toggle(k);
      const after = await layout(page);
      if (before !== after) bad.push(k + ': ' + before + ' -> ' + after);
    }
    // log scale with a lower pane on (the OI pane used to balloon and stay that way)
    await toggle('oi');
    const a0 = await layout(page);
    await page.click('#log_btn'); await page.waitForTimeout(400);
    await page.click('#log_btn'); await page.waitForTimeout(400);
    const a1 = await layout(page);
    if (a0 !== a1) bad.push('log on/off with OI: ' + a0 + ' -> ' + a1);
    // interval round trip
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '1h', '1h')); await page.waitForTimeout(700);
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '15m', '15m')); await page.waitForTimeout(700);
    const a2 = await layout(page);
    if (a0 !== a2) bad.push('interval 15m -> 1h -> 15m with OI: ' + a0 + ' -> ' + a2);
    assert.deepStrictEqual(bad, []);
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a failed load says it once, offers a retry, and recovers when the network is back', async () => {
  const net = { down: true };
  const o = await open({ viewport: PHONE, app: true, fail: () => net.down, wait: 1500 });
  try {
    const { page } = o;
    assert.strictEqual(await page.$eval('#load_err', e => e.className), 'show');
    assert.ok(await page.isVisible('#load_err button:has-text("다시 시도")'), 'retry button in the message');
    assert.notStrictEqual(await page.$eval('#toast', e => e.className), 'show', 'no second message in a toast');
    net.down = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(1200);
    assert.ok(await page.evaluate(() => window.__cf.candles.length > 100), 'reloaded by itself');
    assert.strictEqual(await page.$eval('#load_err', e => e.className), '');
  } finally { await o.browser.close(); }
});

test('a coin with no candles says so instead of blaming the network', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.route(/klines/, r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]', headers: { 'access-control-allow-origin': '*' } }));
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '15m', '')); await page.waitForTimeout(1200);
    assert.strictEqual(await page.evaluate(() => window.__cf.candles.length), 0, 'old coin cleared');
    assert.match(await page.$eval('#load_err', e => e.innerText), /데이터가 없어요/);
  } finally { await o.browser.close(); }
});

test('no duplicate doors in the app: guide and account live on the 설정 tab, pane merge in chart settings', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.click('#ind_btn'); await page.waitForTimeout(300);
    const ind = await page.$eval('#sheet', e => e.innerText);
    await click(await page.$('#sheet .x')); await page.waitForTimeout(200);
    await page.click('#cfg_btn'); await page.waitForTimeout(300);
    const cfg = await page.$eval('#sheet', e => e.innerText);
    await click(await page.$('#sheet .x')); await page.waitForTimeout(200);
    await page.click('#alert_btn'); await page.waitForTimeout(300);
    const al = await page.$eval('#sheet', e => e.innerText);
    assert.ok(!/설명서/.test(al), 'no 설명서 row in the app alert sheet');
    assert.ok(!/설명서/.test(ind) && !/설명서/.test(cfg), 'no 설명서 row in the app');
    assert.ok(!/계정/.test(cfg), 'no account row in the app chart settings');
    assert.ok(!/한 창에 합치기/.test(ind), 'pane merge only in chart settings');
    assert.ok(/한 창에 합치기/.test(cfg));
  } finally { await o.browser.close(); }
});

test('up/down colours: the app can set the chart palette and the page reports its own', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.evaluate(() => window.setUpDown('kr')); await page.waitForTimeout(300);
    const last = await page.evaluate(() => window.__bridgeCalls.filter(c => c[0] === 'themeColors').pop()[1]);
    assert.strictEqual(JSON.parse(last).pal, 'kr');
    assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('cf.cfg')).chart.palette), 'kr');
    await page.evaluate(() => window.setUpDown('bogus'));
    assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('cf.cfg')).chart.palette), 'kr');
  } finally { await o.browser.close(); }
});

test('action buttons (Pine paste · clear · apply) are not drawn as a selected segment', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.click('#ind_btn'); await page.waitForTimeout(300);
    await click(await page.$('#sheet .row-opt:has-text("스크립트 붙여넣기")')); await page.waitForTimeout(500);
    const cls = await page.$eval('#sheet button.run', b => b.className + '|' + b.parentElement.className);
    assert.ok(!/\bon\b/.test(cls.split('|')[0]), 'apply is not a selected choice: ' + cls);
    assert.ok(!/stack|grid/.test(cls.split('|')[1]), 'actions stay a row of buttons: ' + cls);
  } finally { await o.browser.close(); }
});

test('sheet header: nothing shows through above or under it, and ‹ returns to the same place in the list', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.click('#ind_btn'); await page.waitForTimeout(300);
    await page.$eval('#sheet', e => { e.scrollTop = 900; }); await page.waitForTimeout(150);
    const leaks = async () => page.evaluate(() => {
      const s = document.getElementById('sheet'), sr = s.getBoundingClientRect();
      const tabs = s.querySelector(':scope > .dtabs'), h3 = s.querySelector(':scope > h3');
      const bottom = (tabs || h3).getBoundingClientRect().bottom, out = [];
      for (let y = sr.top + 1; y < bottom - 1; y += 2) for (const x of [30, 180, 320]) {
        const e = document.elementFromPoint(x, y);
        if (e && e !== s && !(h3 && h3.contains(e)) && !(tabs && tabs.contains(e))) out.push(Math.round(y - sr.top) + 'px: ' + e.tagName + '.' + e.className);
      }
      return out;
    });
    assert.deepStrictEqual(await leaks(), [], 'list rows visible in the header area');
    const y = await page.$eval('#sheet', e => e.scrollTop);
    const gear = await page.evaluateHandle(() => { const s = document.getElementById('sheet'), t = s.getBoundingClientRect().top + 150; return [...s.querySelectorAll('.gear')].find(g => g.getBoundingClientRect().top > t); });
    await click(gear); await page.waitForTimeout(300);
    await page.$eval('#sheet', e => { e.scrollTop = 200; }); await page.waitForTimeout(150);
    assert.deepStrictEqual(await leaks(), [], 'settings rows visible in the header area');
    await click(await page.$('#sheet button:has-text("‹")')); await page.waitForTimeout(300);
    assert.ok(Math.abs((await page.$eval('#sheet', e => e.scrollTop)) - y) < 3, 'back at the same scroll position');
  } finally { await o.browser.close(); }
});

test('the app\'s 테마 and 상승 · 하락 색 rows open chart settings with that row fully below the header', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    const last = await page.evaluate(() => JSON.parse(window.__bridgeCalls.filter(c => c[0] === 'themeColors').pop()[1]));
    assert.match(last.up, /^#[0-9a-fA-F]{6}$/); assert.match(last.down, /^#[0-9a-fA-F]{6}$/);
    assert.ok(last.palName, 'palette name reported');
    for (const what of ['theme', 'updown']) {
      await page.evaluate(w => window.openChartSettingsAt(w), what); await page.waitForTimeout(400);
      const r = await page.evaluate(w => {
        const s = document.getElementById('sheet');
        const head = s.querySelector(':scope > .dtabs') || s.querySelector(':scope > h3');
        let t = null;
        if (w === 'theme') t = s.querySelector('.thgrid');
        else s.querySelectorAll('.fld').forEach(f => { if (!t && f.textContent.indexOf('상승 / 하락 색') === 0) t = f; });
        const tr = t.getBoundingClientRect();
        return { top: tr.top, head: head.getBoundingClientRect().bottom, bottom: s.getBoundingClientRect().bottom };
      }, what);
      assert.ok(r.top >= r.head - 1, what + ' row not under the header: ' + JSON.stringify(r));
      assert.ok(r.top < r.bottom - 40, what + ' row on screen: ' + JSON.stringify(r));
      await page.keyboard.press('Escape'); await page.evaluate(() => window.CF && CF.closeSheet && CF.closeSheet()); await page.waitForTimeout(200);
    }
  } finally { await o.browser.close(); }
});

test('sliders show how far they are filled, and the filled part follows a change', async () => {
  const o = await open({ viewport: PHONE, app: true, storage: { 'cf.cfg': JSON.stringify({ chart: { theme: 'ayulight' } }) } });
  try {
    const { page } = o;
    await page.evaluate(() => window.openChartSettingsAt('theme')); await page.waitForTimeout(400);
    const r = await page.$('#sheet input[type=range]');
    const before = await r.evaluate(e => e.style.getPropertyValue('--v'));
    assert.ok(/%$/.test(before), 'fill set when the sheet opens: ' + before);
    await r.evaluate(e => { e.value = e.max; e.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.strictEqual(await r.evaluate(e => e.style.getPropertyValue('--v')), '100%');
  } finally { await o.browser.close(); }
});

test('봉 통계 › 청산 fills from the live feed without 실시간 청산 turned on', async () => {
  const socks = [];
  const o = await open({ viewport: PHONE, app: true, ws: ws => { if (/fstream|market/.test(ws.url())) socks.push(ws); } });
  try {
    const { page } = o;
    await page.evaluate(() => window.CF.setInd('bstat', true)); await page.waitForTimeout(800);
    assert.strictEqual(await page.evaluate(() => window.__flow.liq.sym), 'BTCUSDT', 'collecting while only 봉 통계 is on');
    const t = await page.evaluate(() => { const c = window.CF.candles(); return c[c.length - 1].time * 1000 + 1000; });
    const msg = JSON.stringify({ stream: 'btcusdt@forceOrder', data: { o: { s: 'BTCUSDT', S: 'SELL', ap: '50000', z: '2', T: t } } });
    socks.forEach(ws => { try { ws.send(msg); } catch (e) { /* closed */ } });
    await page.waitForTimeout(1500);
    const m = await page.evaluate(() => window.__flow.liq.min);
    assert.ok(Object.values(m).some(e => e.L >= 100000), 'the liquidation was counted: ' + JSON.stringify(m));
    // 실시간 청산 on as well, then 봉 통계 off: the feed keeps running for 실시간 청산
    await page.evaluate(() => window.CF.setInd('liq', true)); await page.waitForTimeout(300);
    await page.evaluate(() => window.CF.setInd('bstat', false)); await page.waitForTimeout(300);
    assert.strictEqual(await page.evaluate(() => window.__flow.liq.sym), 'BTCUSDT');
    await page.evaluate(() => window.CF.setInd('liq', false)); await page.waitForTimeout(300);
    assert.strictEqual(await page.evaluate(() => window.__flow.liq.sym), null, 'stops when nothing needs it');
  } finally { await o.browser.close(); }
});

// klines whose taker split follows the candle body, with a few flushes: the 봉 통계 delta row has something to mark
function flowKlines(q) {
  const iv = 36e5, limit = Math.min(+q.limit || 500, 1500), end = Math.floor((q.endTime ? Math.min(+q.endTime, NOW) : NOW) / iv) * iv, out = [];
  let x = 7;
  const r = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  let p = 90000; const rows = [];
  for (let i = 0; i < 1500; i++) {
    const o = p; p = p * (1 + (r() - 0.5) * 0.012 + (i % 97 === 50 ? -0.03 : 0)); const h = Math.max(o, p) * (1 + r() * 0.002), l = Math.min(o, p) * (1 - r() * 0.002);
    const qv = 1e8 * (0.5 + r()), share = Math.max(0.1, Math.min(0.9, 0.5 + 0.35 * (p - o) / (h - l || 1) + (r() - 0.5) * 0.3));
    rows.push([o, h, l, p, qv, qv * share]);
  }
  for (let i = limit - 1; i >= 0; i--) {
    const t = end - i * iv; if (q.startTime && t < +q.startTime) continue;
    const k = rows[(1499 - i) % 1500];
    out.push([t, k[0].toFixed(2), k[1].toFixed(2), k[2].toFixed(2), k[3].toFixed(2), (k[4] / k[3]).toFixed(3), t + iv - 1, k[4].toFixed(2), 1000, (k[5] / k[3]).toFixed(3), k[5].toFixed(2), '0']);
  }
  return out;
}

test('봉 통계 › 소진 · 흡수 · 찐반 삼각형: off by default, marks closed candles only, tap shows the name, fully reversible', async () => {
  const o = await open({ viewport: PHONE, app: true, iv: '1h', klines: flowKlines });
  try {
    const { page, errors } = o;
    await page.evaluate(() => window.CF.setInd('bstat', true)); await page.waitForTimeout(1200);
    assert.strictEqual(await page.evaluate(() => window.CF.S('bstat').marks), false, 'off by default');
    const pane = await page.evaluate(() => { const r = window.CF.chart.panes().slice(-1)[0].getHTMLElement().getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
    const before = await page.screenshot({ clip: pane });
    await page.evaluate(() => window.CF.setCfg('bstat', 'marks', true)); await page.waitForTimeout(800);
    const info = await page.evaluate(() => { const mk = window.__bstat.marks(), n = window.CF.candles().length, ks = Object.keys(mk).map(Number);
      return { n, count: ks.length, last: Math.max.apply(null, ks), kinds: ks.map(k => mk[k].k).filter((v, i, a) => a.indexOf(v) === i) }; });
    assert.ok(info.count > 5, 'marks found: ' + JSON.stringify(info));
    assert.ok(info.last < info.n - 1, 'the forming candle is never marked');
    assert.ok(!(await page.screenshot({ clip: pane })).equals(before), 'triangles drawn');
    // hover the newest visible mark: the pane's legend names it
    const pick = await page.evaluate(() => { const mk = window.__bstat.marks(), cs = window.CF.candles(); const ks = Object.keys(mk).map(Number).sort((a, b) => b - a);
      for (const k of ks) { const x = window.CF.xOf(cs[k].time); if (x != null && x > 60 && x < 300) return { x, k: mk[k].k }; } return null; });
    assert.ok(pick, 'a mark on screen');
    await page.mouse.move(pick.x, pane.y + pane.height / 2); await page.waitForTimeout(400);
    const word = { exh: '소진', abs: '흡수', cnf: '찐반' }[pick.k];
    assert.ok((await page.evaluate(() => document.body.innerText)).includes(word), 'legend says ' + word);
    await page.mouse.move(5, 5); await page.mouse.click(200, 200); await page.waitForTimeout(300);
    await page.evaluate(() => window.CF.setCfg('bstat', 'marks', false)); await page.waitForTimeout(800);
    await page.mouse.move(400, 5); await page.waitForTimeout(300);
    const after = await page.screenshot({ clip: pane });
    assert.ok(after.equals(before), 'turning it off restores the pane exactly');
    assert.deepStrictEqual(errors, []);
  } finally { await o.browser.close(); }
});

test('실시간 청산 bubbles: one per candle and side, same sum as the bars, own limit per coin, ring on a new one', async () => {
  const socks = [];
  const o = await open({ viewport: PHONE, app: true, ws: ws => { if (/fstream|market/.test(ws.url())) socks.push(ws); } });
  try {
    const { page } = o;
    await page.evaluate(() => window.CF.setInd('liq', true)); await page.waitForTimeout(800);
    const ts = await page.evaluate(() => window.CF.candles().slice(-12).map(c => c.time * 1000));
    const send = (S, usd, T) => { const msg = JSON.stringify({ stream: 'btcusdt@forceOrder', data: { o: { s: 'BTCUSDT', S, ap: '50000', z: String(usd / 50000), T } } }); socks.forEach(ws => { try { ws.send(msg); } catch (e) { /* closed */ } }); };
    // small ones on 10 candles, a cascade (three liquidations) on one
    ts.slice(0, 10).forEach((t, i) => send(i % 2 ? 'SELL' : 'BUY', 8000 + i * 1000, t + 1000));
    [1000, 2000, 3000].forEach(d => send('SELL', 150000, ts[11] + d));
    await page.waitForTimeout(1200);
    const g = await page.evaluate(() => window.__flow.liqGroups(window.CF.S('liq')));
    assert.strictEqual(g.items.length >= 1 && g.items.length <= 3, true, 'only the big candles: ' + JSON.stringify(g));
    const top = g.items.find(e => e.t * 1000 === ts[11] && e.side === 'L');
    assert.ok(top && Math.abs(top.usd - 450000) < 1, 'the cascade is one bubble with its sum: ' + JSON.stringify(g.items));
    assert.ok(g.lim >= 5000 && g.lim < 450000, 'limit from this coin: ' + g.lim);
    assert.ok(await page.evaluate(() => !!(window.__flow.liq.flash && window.__flow.liq.flash.seen)), 'the new bubble rang');
    await page.screenshot({ path: '/tmp/liq-bubbles.png' });
    // back to one bubble per liquidation: the 150K ones show on their own
    await page.evaluate(() => window.CF.setCfg('liq', 'group', 'off')); await page.waitForTimeout(400);
    assert.strictEqual(await page.evaluate(() => window.__flow.liq.list.filter(e => e.usd >= 100000).length), 3);
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});
