// Chart page in a real (headless) browser with fake market data. Run: node --test tools/e2e/
// Needs Playwright with Chromium (CI: the chart-e2e job installs it).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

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
      if (sg.classList.contains('grid')) {
        // reading order from the left: all one width, every row starts at the same edge, only the last may be short
        const box = bs.map(b => b.getBoundingClientRect()), byRow = new Map();
        box.forEach(r => { const k = Math.round(r.top); byRow.set(k, (byRow.get(k) || []).concat(r)); });
        const rs = [...byRow.values()], n = rs[0].length;
        const even = widths === 1 && rs.length > 1 && rs.every((r, i) => Math.round(r[0].left) === Math.round(rs[0][0].left) && (i < rs.length - 1 ? r.length === n : r.length <= n));
        if (!even) out.push(tag + ': uneven segment grid: ' + bs.map(b => b.innerText).join('/'));
        return;
      }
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
      const adv = await page.$('#sheet .advb');                 // the 세부 설정 fold is checked opened
      if (adv) { await click(adv); await page.waitForTimeout(150); }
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
      const adv = await page.$('#sheet .advb'); if (adv) { await click(adv); await page.waitForTimeout(150); }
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

test('merging panes while one is maximized restarts the feeds it hid; a removed indicator left on does not light the button', async () => {
  // 1.98.3: Bitfinex long/short was removed, but a saved "on" kept the indicator button lit
  // an existing install (every one-time migration done), so the saved indicators are used as they are
  const done = {};
  ['indProfileInitV129'].forEach(k => { done['cf.' + k] = 'true'; });
  const o = await open({ app: true, storage: Object.assign(done, { 'cf.ind': JSON.stringify({ oi: true, bfx: true }), 'cf.paneLay': JSON.stringify({ groups: [['rsi'], ['oi']], main: [], h: {}, col: {}, mainH: 1, max: null, auto: true }) }) });
  try {
    const { page } = o;
    await page.waitForTimeout(800);
    assert.strictEqual(await page.evaluate(() => 'bfx' in window.__cf.ind), false);
    const running = () => page.evaluate(() => !!(window.__cf.features.oi && window.__cf.features.oi.running));
    const state = () => page.evaluate(() => JSON.stringify({ oi: window.__cf.ind.oi, lay: window.__cf.paneLay, n: window.__cf.candles.length, fresh: window.__cf.fresh, f: Object.keys(window.__cf.features) }));
    await page.waitForFunction(() => window.__cf.features.oi && window.__cf.features.oi.running, null, { timeout: 8000 }).catch(() => {});
    assert.ok(await running(), 'OI runs while its pane shows: ' + await state());
    await page.evaluate(() => window.__cf.paneAct('rsi', 'max')); await page.waitForTimeout(300);
    assert.ok(!(await running()), 'OI pauses behind the maximized RSI pane');
    // the "merge lower panes" setting clears the maximized pane: OI shows again and has to run again
    await page.evaluate(() => window.__cf.mergePanes(true)); await page.waitForTimeout(300);
    assert.ok(await running(), 'OI runs again after the merge');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a folded lower pane still shows the OI number, without opening the spot stream', async () => {
  const o = await open({ app: true });                                // a fresh install: CVD · OI · RSI share one folded pane
  try {
    const { page } = o;
    const oiTag = () => page.$eval('#pane_tags .pname[data-k="oi"]', e => e.innerText);
    await page.waitForFunction(() => /\d/.test((document.querySelector('#pane_tags .pname[data-k="oi"]') || {}).innerText || ''), null, { timeout: 8000 }).catch(() => {});
    assert.match(await oiTag(), /OI [\d.]+/, 'the folded line reads a number, not a bare name');
    assert.strictEqual(await page.evaluate(() => window.__cf.features.cvdspot.running), false, 'the spot stream stays closed while folded');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a lower pane indicator is hidden and shown again with the eye in its name row', async () => {
  const o = await open({ app: true, storage: { 'cf.indProfileInitV129': 'true', 'cf.ind': JSON.stringify({ cvd: true, oi: true, rsi: true }),
    'cf.paneLay': JSON.stringify({ groups: [['cvd', 'oi', 'rsi']], main: [], h: {}, col: {}, mainH: 1, max: null, auto: true }) } });
  try {
    const { page } = o;
    const tap = (k, a) => page.evaluate(([k, a]) => document.querySelector(`#pane_tags [data-k="${k}"][data-a="${a}"]`).click(), [k, a]);
    const st = () => page.evaluate(() => ({ live: Object.keys(window.__cf.live).sort().join(), tags: Array.from(document.querySelectorAll('#pane_tags .pname')).map(e => e.getAttribute('data-k')).join(),
      off: document.querySelectorAll('#pane_tags .ptag.off').length, oi: window.__cf.features.oi.running }));
    await tap('oi', 'name'); await tap('oi', 'eye'); await page.waitForTimeout(400);
    assert.deepStrictEqual(await st(), { live: 'cvd,rsi', tags: 'cvd,oi,rsi', off: 1, oi: false });
    await tap('oi', 'eye'); await page.waitForTimeout(400);
    assert.deepStrictEqual(await st(), { live: 'cvd,oi,rsi', tags: 'cvd,oi,rsi', off: 0, oi: true });
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('로그 and 퍼센트 are for the price only: the lower panes stay on a plain scale with their own margins', async () => {
  // the engine passes the price pane's mode and margins on: CVD on a log scale lay flat on top and fell to the floor below zero
  const o = await open({ app: true, storage: { 'cf.indProfileInitV129': 'true', 'cf.ind': JSON.stringify({ cvd: true, oi: true, rsi: true }), 'cf.cfg': JSON.stringify({ chart: { scale: 'log' } }),
    'cf.paneLay': JSON.stringify({ groups: [['cvd', 'oi', 'rsi']], main: [], h: {}, col: {}, mainH: 1, max: null, auto: true }) } });
  try {
    const { page } = o;
    const st = () => page.evaluate(() => { const c = window.__cf.chart; return c.panes().map((_, i) => { const x = c.priceScale('right', i).options(); return [x.mode, i ? x.scaleMargins.bottom : 0]; }); });
    assert.deepStrictEqual(await st(), [[1, 0], [0, 0.06]], 'opened with 로그 on');
    await page.evaluate(() => window.__cf.paneAct('rsi', 'split'));
    assert.deepStrictEqual(await st(), [[1, 0], [0, 0.06], [0, 0.06]], 'a new pane');
    await page.evaluate(() => document.getElementById('log_btn').click()); await page.waitForTimeout(200);
    assert.deepStrictEqual((await st()).map(x => x[0]), [0, 0, 0], 'L off');
    await page.evaluate(() => document.getElementById('log_btn').click()); await page.waitForTimeout(200);
    assert.deepStrictEqual(await st(), [[1, 0], [0, 0.06], [0, 0.06]], 'L on again');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('an existing install keeps the indicators and settings it has', async () => {
  const done = {};
  ['indProfileInitV129'].forEach(k => { done['cf.' + k] = 'true'; });
  const seed = (ind, prof) => Object.assign({}, done, { 'cf.ind': JSON.stringify(ind), 'cf.curIndProfile': JSON.stringify(prof),
    'cf.cfg': JSON.stringify({ rsi: { period: 9 } }), 'cf.paneLay': JSON.stringify({ groups: [['rsi']], main: [], h: {}, col: {}, mainH: 1, max: null, auto: true }) });
  const read = page => page.evaluate(() => ({ ind: Object.keys(window.__cf.ind).filter(k => window.__cf.ind[k]).sort(),
    rsi: window.CF.S('rsi').period, sets: JSON.parse(localStorage['cf.indSets'] || '[]') }));
  const o = await open({ app: true, storage: seed({ auto: true, heat: true, rsi: true }, '내 설정') });
  try {
    const r = await read(o.page);
    assert.ok(r.ind.includes('auto') && r.ind.includes('heat'), r.ind.join());
    assert.strictEqual(r.rsi, 9);
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('기본 is the settings\' own defaults', async () => {
  const o = await open({ app: true });
  try {
    const r = await o.page.evaluate(() => { const b = CF._sheets.BUILTIN_SETS; return { cfg: b[0].cfg, stored: Object.keys(CF._.getCFGS()).filter(k => k !== 'chart' && k !== 'watch'), mode: CF.S('liqmap').mode, n: CF.S('liqmap').count, vp: CF.S('vp').opacity }; });
    assert.deepStrictEqual(r, { cfg: {}, stored: [], mode: 'top', n: 12, vp: 14 });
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

test('실시간 청산 합산: Bitget liquidations of this coin add up (side, dollars), other coins are left out', async () => {
  const socks = [], subs = [];
  const o = await open({ viewport: PHONE, app: true, ws: ws => { if (/bitget/.test(ws.url())) { socks.push(ws); ws.onMessage(m => subs.push(String(m))); } } });
  try {
    const { page } = o;
    await page.evaluate(() => { window.CF.setCfg('liq', 'xex', true); window.CF.setInd('liq', true); }); await page.waitForTimeout(1000);
    assert.ok(socks.length === 1, 'one Bitget socket');
    assert.ok(subs.some(m => /"topic":"liquidation"/.test(m) && /usdt-futures/.test(m)), 'subscribed: ' + subs.join(' '));
    const px = await page.evaluate(() => window.CF.candles().slice(-1)[0].close), T = Date.now();
    const send = data => socks.forEach(ws => ws.send(JSON.stringify({ arg: { instType: 'usdt-futures', topic: 'liquidation' }, action: 'update', data })));
    send([{ symbol: 'BTCUSDT', side: 'buy', price: String(px), amount: '250000', ts: String(T) },
          { symbol: 'BTCUSDT', side: 'sell', price: String(px), amount: '40000', ts: String(T) },
          { symbol: 'ETHUSDT', side: 'buy', price: '3000', amount: '999999', ts: String(T) }]);
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => { const f = window.__flow, m = f.liq.min, k = Object.keys(m); let L = 0, S = 0, x = 0; k.forEach(i => { L += m[i].L; S += m[i].S; x += m[i].x || 0; }); return { L, S, x, st: f.liq.st.bg }; });
    assert.deepStrictEqual(r, { L: 250000, S: 40000, x: 290000, st: 'live' });
    // off again: the socket closes
    await page.evaluate(() => window.CF.setCfg('liq', 'xex', false)); await page.waitForTimeout(500);
    assert.strictEqual(await page.evaluate(() => Object.keys(window.__flow.liq.x).length), 0);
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
    // the ring is one element the browser animates (no chart repaint per frame), gone when it ends
    await page.waitForTimeout(1500); send('SELL', 150000, ts[11] + 4000); await page.waitForTimeout(500);
    assert.strictEqual(await page.evaluate(() => !!(window.__flow.liq.ring && window.__flow.liq.ring.isConnected)), true, 'ring showing');
    await page.waitForTimeout(1500);
    assert.strictEqual(await page.evaluate(() => window.__flow.liq.ring), null, 'ring removed');
    // back to one bubble per liquidation: the 150K ones show on their own
    await page.evaluate(() => window.CF.setCfg('liq', 'group', 'off')); await page.waitForTimeout(400);
    assert.strictEqual(await page.evaluate(() => window.__flow.liq.list.filter(e => e.usd >= 100000).length), 4);
    // the totals wait for the next write (30 s), but leaving the app stores them at once
    const saved = () => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('cf.liq.m.BTCUSDT') || '{}')).reduce((a, m) => a + m.L, 0));
    send('SELL', 150000, Date.now()); await page.waitForTimeout(300);
    assert.strictEqual(await saved(), 0, 'not written on every liquidation');
    await page.evaluate(() => window.setActive(false));
    assert.ok(Math.abs(await saved() - 150000) < 1, 'saved when hidden');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a tap in a settings sheet never moves the tapped row: theme cards, choices that hide rows below', async () => {
  for (const app of [false, true]) {
    const o = await open({ viewport: PHONE, app });
    try {
      const { page } = o, bad = [];
      await page.evaluate(() => window.__cf.openSettings('chart')); await page.waitForTimeout(300);
      await page.evaluate(() => { const sh = document.getElementById('sheet'); sh.scrollTop += sh.querySelector('.thgrid').getBoundingClientRect().top - sh.getBoundingClientRect().top - 80; });
      for (let i = 0; i < 6; i++) {
        const c = await page.$$('#sheet .thcard'); const b0 = await c[i % 5].boundingBox();
        await c[i % 5].click(); await page.waitForTimeout(250);
        const b1 = await (await page.$$('#sheet .thcard'))[i % 5].boundingBox();
        if (Math.abs(b1.y - b0.y) > 1) bad.push((app ? 'app' : 'web') + ' theme ' + i + ': ' + Math.round(b0.y) + ' -> ' + Math.round(b1.y));
      }
      // a choice that hides the rows under it (호가 벽 › 오른쪽 이어 그리기 "없음") must not snap the sheet back
      await page.evaluate(() => window.__cf.openSettings('depth')); await page.waitForTimeout(300);
      const nb = await page.$$eval('#sheet .seg button', bs => bs.length);
      for (let j = 0; j < nb; j++) {
        {
          const b = (await page.$$('#sheet .seg button'))[j]; if (!b) break;
          await b.evaluate(e => e.scrollIntoView({ block: 'center' }));
          const bb = await b.boundingBox(); if (!bb) continue;
          const y0 = bb.y, txt = await b.innerText();
          await b.click(); await page.waitForTimeout(250);
          const again = await page.$$('#sheet .seg button');
          const same = [];
          for (const x of again) { const xb = await x.boundingBox(); if (xb && (await x.innerText()) === txt) same.push(xb.y); }
          if (same.length && !same.some(y => Math.abs(y - y0) <= 1)) bad.push((app ? 'app' : 'web') + ' depth "' + txt + '" ' + Math.round(y0) + ' -> ' + same.map(Math.round).join('/'));
        }
      }
      assert.deepStrictEqual(bad, []);
      assert.deepStrictEqual(o.errors, []);
    } finally { await o.browser.close(); }
  }
});

test('a tap on an indicator line selects it like its legend name; a second tap opens its settings', async () => {
  for (const mobile of [false, true]) {
    const o = await open({ viewport: PHONE, app: true, mobile });
    try {
      const { page } = o;
      const pt = await page.evaluate(() => {
        const cf = window.__cf, c = cf.chart, i = cf.candles.length - 25, s = c.panes()[0].getSeries()[0];
        const r = document.getElementById('chart').getBoundingClientRect();
        return { x: r.left + c.timeScale().timeToCoordinate(cf.candles[i].time), y: r.top + s.priceToCoordinate(cf.D.ema[2][i]) + 4 };
      });
      const tap = async (x, y) => { if (mobile) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y); await page.waitForTimeout(700); };
      const rows = () => page.$$eval('#lg_rows .row', rs => rs.map(r => r.className + ' ' + r.innerText.replace(/\s+/g, ' ').trim()));
      const widths = () => page.evaluate(() => window.__cf.chart.panes()[0].getSeries().map(s => s.options().lineWidth).filter(w => w != null).join(','));
      const w0 = await widths();
      await tap(pt.x, pt.y);
      const r1 = await rows();
      assert.ok(r1.length === 1 && /\bsel\b/.test(r1[0]) && /EMA/.test(r1[0]), 'EMA row shown and selected while the legend is folded: ' + r1);
      assert.notStrictEqual(await widths(), w0, 'its lines drawn thicker');
      await tap(pt.x, pt.y);
      assert.ok(/지수이동평균선/.test(await page.$eval('#sheet h3', e => e.innerText)), 'second tap opens EMA settings');
      assert.strictEqual(await widths(), w0, 'line widths back');
      await page.$eval('#sheet h3 .x', e => e.click()); await page.waitForTimeout(300);
      await tap(pt.x, pt.y); await tap(pt.x, pt.y - 150);
      assert.deepStrictEqual(await rows(), [], 'a tap elsewhere lets go');
      assert.strictEqual(await widths(), w0);
      assert.deepStrictEqual(o.errors, []);
    } finally { await o.browser.close(); }
  }
});

test('the price axis is as wide as its numbers, per coin (no empty column)', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    const w = () => page.evaluate(() => window.__cf.chart.priceScale('right', 0).width());
    const need = () => page.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d'), f = window.__cf.chart.options().layout.fontSize;
      c.font = f + 'px sans-serif'; const cs = window.__cf.candles; return c.measureText(cs[cs.length - 1].close.toFixed(2).replace(/\d/g, '8') + ',').width;
    });
    const btc = await w(), btcNeed = await need();
    assert.ok(btc - btcNeed < 34, 'BTC axis ' + btc + ' for text ' + Math.round(btcNeed));
    await page.evaluate(() => window.loadSymbol('SOLUSDT', '15m', '')); await page.waitForTimeout(1500);
    const sol = await w();
    assert.ok(sol < btc - 8, 'SOL axis narrower than BTC (' + btc + ' → ' + sol + ')');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('interval picker (▾): always in reach, one tap changes the interval; its second page picks which the bar shows', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    const more = await page.evaluate(() => { const b = document.querySelector('#intervals .chip.more').getBoundingClientRect(), r = document.getElementById('intervals').getBoundingClientRect(); return { right: b.right, box: r.right, hit: document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2).className }; });
    assert.ok(Math.abs(more.right - more.box) < 1.5 && /more/.test(more.hit), 'pinned at the right edge: ' + JSON.stringify(more));
    await page.click('#intervals .chip.more'); await page.waitForTimeout(300);
    assert.strictEqual(await page.$$eval('#sheet .seg.grid button.on', b => b.map(x => x.innerText).join()), '15분');
    await page.locator('#sheet .seg.grid button', { hasText: /^1일$/ }).click(); await page.waitForTimeout(500);
    assert.strictEqual(await page.evaluate(() => window.CF.interval()), '1d');
    assert.ok(!(await page.evaluate(() => document.getElementById('sheet_bg').classList.contains('show'))), 'the sheet closes');
    const act = await page.evaluate(() => { const a = document.querySelector('#intervals .chip.active').getBoundingClientRect(), m = document.querySelector('#intervals .chip.more').getBoundingClientRect(); return { r: a.right, m: m.left, l: a.left, box: document.getElementById('intervals').getBoundingClientRect().left }; });
    assert.ok(act.l >= act.box - 1 && act.r <= act.m, 'the chosen chip is in view, clear of ▾: ' + JSON.stringify(act));
    const chips = () => page.$$eval('#intervals .chip', b => b.map(x => x.innerText).join(' '));
    const before = await chips();
    await page.click('#intervals .chip.more'); await page.waitForTimeout(300);
    await page.locator('#sheet .row-opt.nav').click(); await page.waitForTimeout(300);
    const row = () => page.locator('#sheet .fld', { hasText: '3분' });
    await row().click(); await page.waitForTimeout(300);
    assert.ok(!(await row().locator('.switch.on').count()), 'switch shows off');
    assert.ok(!/(^| )3분( |$)/.test(await chips()), '3분 chip gone');
    await row().click(); await page.waitForTimeout(300);
    assert.ok(await row().locator('.switch.on').count(), 'switch back on');
    assert.strictEqual(await chips(), before);
    await page.evaluate(() => window.cfBack()); await page.waitForTimeout(300);
    assert.strictEqual(await page.locator('#sheet .seg.grid button').count(), 15, 'Back returns to the picker');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('an axis number partly under a level badge (PDH ...) is left out whole, the others stay', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    // light (digit-coloured) pixels in the right half of the axis, past the badge's own name, at a price
    const digits = p => o.page.evaluate(p => {
      const cf = window.__cf, s = cf.chart.panes()[0].getSeries()[0], r = document.getElementById('chart').getBoundingClientRect(), x0 = r.left + cf.chart.paneSize(0).width, w = cf.chart.priceScale('right', 0).width();
      const cv = document.elementsFromPoint(x0 + w / 2, r.top + 200).filter(e => e.tagName === 'CANVAS').pop(), k = cv.width / cv.getBoundingClientRect().width, y = s.priceToCoordinate(p);
      const d = cv.getContext('2d').getImageData(Math.round(w * 0.5 * k), Math.round((y - 5) * k), Math.round((w * 0.5 - 1) * k), Math.round(10 * k)).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 105) n++; return n;
    }, p);
    const show = async on => { await o.page.evaluate(v => window.CF.setInd('levels', v), on); await o.page.waitForTimeout(600); };
    await show(false);
    assert.ok(await digits(97600) > 0, 'without the badge the number is drawn');
    await show(true);
    assert.ok(await digits(97200) > 0, 'a number away from the badges stays');
    const scraps = await digits(97600);
    assert.strictEqual(scraps, 0, 'no digits beside the PDH badge');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('the crosshair price label is never covered by the current-price badge', async () => {
  const o = await open({ viewport: { width: 800, height: 600 }, app: false });
  try {
    const { page } = o;
    const p = await page.evaluate(() => {
      const cf = window.__cf, c = cf.chart, s = c.panes()[0].getSeries()[0], r = document.getElementById('chart').getBoundingClientRect();
      return { x: r.left + 300, y: r.top + s.priceToCoordinate(cf.candles[cf.candles.length - 1].close), ax: r.left + c.paneSize(0).width + 3 };
    });
    // the badge's green, read from every canvas under a spot on the axis
    const green = () => page.evaluate(([x, y]) => {
      const up = getComputedStyle(document.documentElement).getPropertyValue('--up').trim(), n = parseInt(up.slice(1), 16), want = [n >> 16 & 255, n >> 8 & 255, n & 255];
      // what is seen there: the topmost canvas with an opaque pixel
      for (const cv of document.elementsFromPoint(x, y).filter(e => e.tagName === 'CANVAS')) {
        const b = cv.getBoundingClientRect(), k = cv.width / b.width, d = cv.getContext('2d').getImageData(Math.round((x - b.left) * k), Math.round((y - b.top) * k), 1, 1).data;
        if (d[3] > 200) return Math.abs(d[0] - want[0]) + Math.abs(d[1] - want[1]) + Math.abs(d[2] - want[2]) < 40;
      }
      return false;
    }, [p.ax, p.y]);
    await page.mouse.move(p.x, p.y - 200); await page.waitForTimeout(300);
    assert.ok(await green(), 'current-price badge drawn when the crosshair is elsewhere');
    await page.mouse.move(p.x, p.y + 2); await page.waitForTimeout(300);
    assert.ok(!(await green()), 'badge steps aside under the crosshair label');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('세부 설정: looks fields sit one tap deeper, open and close again, and a change there sticks', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.click('#ind_btn'); await page.waitForTimeout(300);
    await click(await page.$('#sheet .row-opt:has-text("실시간 청산") .gear')); await page.waitForTimeout(250);
    const labels = () => page.$$eval('#sheet .fld .top > span:first-child', a => a.map(e => e.textContent));
    let l = await labels();
    assert.ok(l.some(t => t.includes('금액 표시 개수')), 'essentials visible: ' + l);
    assert.ok(!l.some(t => t.includes('채우기 진하기')), 'looks folded: ' + l);
    await click(await page.$('#sheet .advb')); await page.waitForTimeout(150);
    l = await labels();
    assert.ok(l.some(t => t.includes('채우기 진하기')), 'looks shown after 세부 설정: ' + l);
    const before = await page.evaluate(() => window.CF.S('liq').shape);
    await click(await page.$('#sheet .fld:has-text("다이아몬드") .seg button:not(.on)')); await page.waitForTimeout(150);
    assert.notStrictEqual(await page.evaluate(() => window.CF.S('liq').shape), before, 'a change inside the fold applies');
    assert.ok(await page.$('#sheet .advb.on'), 'the fold stays open after the change re-renders the sheet');
    await click(await page.$('#sheet .advb')); await page.waitForTimeout(150);
    l = await labels();
    assert.ok(!l.some(t => t.includes('채우기 진하기')), 'folds again');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('zoomed far out (thousands of candles): indicator lines catch up with every tick and keep the closed candle final', async () => {
  const socks = [];
  const o = await open({ viewport: PHONE, app: true, ws: ws => { if (/fstream|market/.test(ws.url())) socks.push(ws); },
    storage: { 'cf.indProfileInitV129': 'true', 'cf.ind': JSON.stringify({ vol: true, ema: true, rsi: true }) } });
  try {
    const { page } = o;
    for (let k = 0; k < 6 && await page.evaluate(() => window.__cf.candles.length) < 4500; k++) {
      await page.evaluate(() => window.__cf.chart.timeScale().setVisibleLogicalRange({ from: -50, to: 150 })); await page.waitForTimeout(700);
    }
    const n0 = await page.evaluate(() => window.__cf.candles.length);
    assert.ok(n0 > 4000, 'history loaded: ' + n0);
    await page.evaluate(() => window.__cf.chart.timeScale().scrollToRealTime());
    const last = await page.evaluate(() => { const a = window.__cf.candles; const x = a[a.length - 1]; return { t: x.time, c: x.close }; });
    const send = (t, c) => { const p = c.toFixed(2), k = { t: t * 1000, T: t * 1000 + 899999, s: 'BTCUSDT', i: '15m', o: p, h: p, l: p, c: p, v: '10', x: false, q: '1000', V: '5', Q: '500', n: 10 };
      const m = JSON.stringify({ stream: 'btcusdt@kline_15m', data: { e: 'kline', s: 'BTCUSDT', k } }); socks.forEach(ws => { try { ws.send(m); } catch (e) { /* closed */ } }); };
    const lineVsD = () => page.evaluate(() => {
      const L = window.__cf.live.rsi.line.data(), D = window.__cf.D, n = window.__cf.candles.length, a = L[L.length - 1], b = L[L.length - 2];
      return { lastT: a.time, t: window.__cf.candles[n - 1].time, last: a.value, d: D.rsi[n - 1], prev: b.value, dPrev: D.rsi[n - 2] };
    });
    for (let j = 1; j <= 6; j++) { send(last.t, last.c * (1 + j * 0.002)); await page.waitForTimeout(450); }
    await page.waitForTimeout(2300);                       // longer than the slowest catch-up (2 s)
    let r = await lineVsD();
    assert.ok(Math.abs(r.last - r.d) < 1e-9, 'the RSI line reached the last tick: ' + JSON.stringify(r));
    // a tick then at once a new candle: the closing candle keeps its final value on the line
    send(last.t, last.c * 0.99); await page.waitForTimeout(450);
    send(last.t + 900, last.c * 0.99); await page.waitForTimeout(300);
    r = await lineVsD();
    assert.strictEqual(r.lastT, r.t, 'the new candle is on the line at once');
    assert.ok(Math.abs(r.prev - r.dPrev) < 1e-9, 'closed candle final on the line: ' + JSON.stringify(r));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('market briefing: my predictions are judged by the 24-hour direction, finished records included', async () => {
  const rec = (id, dir, r24h, hit) => ({ id, sym: 'BTCUSDT', iv: '15m', dir, px: 100000, atr: 250, at: Date.now() - 864e5 * 2, rsi: 40, fund: 0.01, r1h: -0.3, r4h: 0.5, r24h, hit, done: true });
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.evaluate(l => localStorage.setItem('cf.theses', JSON.stringify(l)), [rec('a', 'long', 2.9, -1), rec('b', 'short', -1.2, 1)]);
    await page.evaluate(() => window.CF.openBrief(true));
    await page.waitForSelector('#sheet .bf-card.edge', { timeout: 8000 });
    await page.evaluate(() => [...document.querySelectorAll('#sheet .dtabs button')].find(b => b.textContent === '내 예측').click());
    assert.deepStrictEqual(await page.$$eval('#sheet .bf-badge', b => b.map(x => x.textContent)), ['적중', '빗나감']);
    assert.ok(/50% 적중/.test(await page.$eval('#sheet .bf-head', h => h.innerText)));
    assert.deepStrictEqual(await sheetProblems(page, '내 예측'), []);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.evaluate(() => [...document.querySelectorAll('#sheet .bf-pills button')][0].click());
    assert.deepStrictEqual(await page.$$eval('#sheet .bf-badge', b => b.map(x => x.textContent)), ['진행 중', '적중', '빗나감']);
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('market briefing: the 7-year edge card sits on top and the AI snapshot copies through the app bridge', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.evaluate(() => window.CF.openBrief(true));
    await page.waitForSelector('#sheet .bf-card.edge', { timeout: 8000 });
    const first = await page.evaluate(() => { const c = document.querySelector('#sheet .dtabs').nextElementSibling; return c.className + ' | ' + c.innerText; });
    assert.ok(/bf-card edge/.test(first), 'edge card right under the tabs: ' + first);
    assert.deepStrictEqual(await sheetProblems(page, '브리핑'), []);
    await click(await page.$('#brief_ai'));
    const copied = await page.evaluate(() => (window.__bridgeCalls.filter(c => c[0] === 'copyText').pop() || [])[1] || '');
    assert.ok(copied.indexOf('[CoinFloat 시장 스냅샷] BTCUSDT') === 0, copied.slice(0, 80));
    for (const part of ['## 1. 실시간 수치', '## 2. 7년 실측 신호', '## 3. 진입 금지 경고', '## 4. 계산된 기준 가격', '## 5. 답변 규칙']) assert.ok(copied.indexOf(part) > 0, 'missing ' + part);
    assert.ok(!/undefined|NaN/.test(copied), 'no undefined / NaN in the snapshot');
    // with a live signal: the card shows it, and the snapshot still copies
    const live = await page.evaluate(async () => {
      const E = window.CF_EDGE, evaluate = E.evaluate;
      E.evaluate = function () {
        const r = evaluate.apply(this, arguments), px = window.CF.candles().slice(-1)[0].close;
        if (r) r.hits = [{ tf: '12h', k: 'exh', fam: 'x', dir: 1, done: null, name: '저점 소진', barsAgo: 0, t: 0, close: px, tp: px * 1.01, sl: px * 0.99, wick: { lo: px * 0.98, c: px },
          s: { a: 61, w: 58, m: 0.4, n: 120, d: 60, a1: 60, a2: 62 }, conds: [{ n: '거래량 3배', ok: true, v: '3.4배' }] }];
        return r;
      };
      window.CF.openBrief(true);
      await new Promise(r => setTimeout(r, 1500));
      const card = document.querySelector('#sheet .bf-card.edge').innerText;
      document.getElementById('brief_ai').click();
      return { card: card, copied: (window.__bridgeCalls.filter(c => c[0] === 'copyText').pop() || [])[1] };
    });
    assert.ok(/61%/.test(live.card), live.card);
    assert.ok(/\[확정\] 롱 · 12시간봉 저점 소진/.test(live.copied), live.copied);
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});
test('coin compare: the base holds while the screen moves and settles on the first visible candle once it is still', async () => {
  const o = await open({ viewport: PHONE, app: true, storage: { 'cf.compare': JSON.stringify(['ETHUSDT']) } });
  try {
    const { page } = o;
    await page.waitForFunction(() => window.__cf.cmp.painted > 0, null, { timeout: 5000 });
    // move the screen; wait two frames, or until the base has settled (CMP_SETTLE + CMP_GLIDE and some), then read
    const at = (from, to, wait) => page.evaluate(([from, to, wait]) => new Promise(res => {
      const cf = window.__cf, c = cf.candles, n = c.length;
      cf.chart.timeScale().setVisibleLogicalRange({ from: n - from, to: n - to });
      const read = () => {
        const m = cf.cmp, b = m.i0, e = m.data.ETHUSDT, vis = Math.ceil(n - from);
        res({ n, vis, lo: Math.max(0, Math.floor(n - from) - 1), hi: Math.min(n - 1, Math.ceil(n - to) + 1), base: b,
          close: c[b].close, eth: e.map.get(c[b].time), f: e.f, painted: m.painted, span: m.span, ys: m.ys,
          gliding: !!m.glide, waiting: !!m.st, series: cf.chart.panes()[0].getSeries().length });
      };
      if (wait) setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(read)), wait);
      else requestAnimationFrame(() => requestAnimationFrame(read));
    }), [from, to, wait]);
    const onScreen = (r, what) => {
      assert.deepStrictEqual(r.span, [r.lo, r.hi], what + ': painted from one candle before the left edge to one past the right');
      assert.ok(r.painted >= r.hi - r.lo - 1 && r.painted <= r.hi - r.lo + 1, what + ': only the screen is painted: ' + r.painted);
      assert.ok(r.ys && r.ys[0] >= 0 && r.ys[1] <= r.ys[2], what + ': the lines are inside the pane (in the price axis range): ' + r.ys);
    };
    const settled = r => {
      assert.ok(r.n >= 400, 'candles: ' + r.n);
      assert.strictEqual(r.base, r.vis, 'base is the first fully visible candle');
      assert.ok(!r.gliding && !r.waiting, 'nothing left to do');
      assert.ok(Math.abs(r.eth * r.f / r.close - 1) < 1e-9, 'the line meets the candle at the base');
      onScreen(r, 'settled');
    };
    let prev = await at(80.4, -5, 600);
    settled(prev);
    const series = prev.series;
    for (const [from, to] of [[300.6, 220], [150.2, 60], [170.7, 80]]) {
      const moving = await at(from, to, 0);
      assert.strictEqual(moving.base, prev.base, 'the base holds while the screen moves');
      assert.ok(moving.waiting, 'the rebase waits for the screen to be still');
      assert.strictEqual(moving.f, prev.f, 'same scale as before the move');
      onScreen(moving, 'moving');
      prev = await at(from, to, 600);
      settled(prev);
      assert.strictEqual(prev.series, series, 'no chart series are added or removed for the lines');
    }
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('코인 비교: each coin keeps its colour (line, legend and sheet dot) when another is removed or added', async () => {
  const o = await open({ viewport: PHONE, app: true, storage: { 'cf.compare': JSON.stringify(['ETHUSDT', 'SOLUSDT']) } });
  try {
    const { page } = o;
    const state = () => page.evaluate(() => {
      const cmp = window.__cf.cmp, out = {};
      Object.keys(cmp.inks).forEach(s => { out[s] = { line: cmp.inks[s] }; });   // the colour each line was painted in
      document.querySelectorAll('span').forEach(e => {
        const m = /^(ETH|SOL|BNB) [+-]/.exec(e.textContent || ''); if (m && e.style.color && out[m[1] + 'USDT']) out[m[1] + 'USDT'].legend = e.style.color;
      });
      return out;
    });
    await page.waitForTimeout(500);
    const before = await state();
    assert.ok(before.ETHUSDT && before.SOLUSDT, 'both compare lines drawn');
    assert.notStrictEqual(before.ETHUSDT.line, before.SOLUSDT.line, 'two coins, two colours');
    // remove ETH from the sheet: SOL keeps its colour (it used to take ETH's, the list position decided the colour)
    await page.evaluate(() => window.__cf.openCompare()); await page.waitForTimeout(200);
    const dots = () => page.evaluate(() => [...document.querySelectorAll('#sheet .row-opt')].map(r => [r.innerText.replace(/[●✕\s]/g, ''), r.querySelector('span span').style.color]));
    const d0 = await dots();
    await page.evaluate(() => { [...document.querySelectorAll('#sheet .row-opt')].find(r => /ETHUSDT/.test(r.innerText)).querySelector('button').click(); });
    await page.waitForTimeout(500);
    const after = await state();
    assert.ok(!after.ETHUSDT, 'ETH line removed');
    assert.strictEqual(after.SOLUSDT.line, before.SOLUSDT.line, 'SOL keeps its line colour');
    // a new coin takes the freed colour, not SOL's
    await page.evaluate(() => { [...document.querySelectorAll('#sheet .seg.acts button')].find(b => b.textContent === 'BNB').click(); });
    await page.waitForTimeout(800);
    const added = await state();
    assert.strictEqual(added.SOLUSDT.line, before.SOLUSDT.line, 'SOL still keeps its colour');
    assert.strictEqual(added.BNBUSDT.line, before.ETHUSDT.line, 'BNB gets the colour ETH left');
    if (before.SOLUSDT.legend && added.SOLUSDT.legend) assert.strictEqual(added.SOLUSDT.legend, before.SOLUSDT.legend, 'SOL keeps its legend colour');
    const d1 = await dots();
    assert.strictEqual(d1.find(r => r[0] === 'SOLUSDT')[1], d0.find(r => r[0] === 'SOLUSDT')[1], 'SOL dot unchanged');
    assert.deepStrictEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('cf.compareCol'))), { SOLUSDT: 1, BNBUSDT: 0 });
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('coin compare: zoomed far out, switching to a compared coin, another interval and a narrower screen all keep the lines right', async () => {
  const o = await open({ viewport: PHONE, app: true, storage: { 'cf.compare': JSON.stringify(['ETHUSDT', 'SOLUSDT']) } });
  try {
    const { page } = o;
    await page.waitForFunction(() => window.__cf.cmp.painted > 0, null, { timeout: 5000 });
    const read = () => page.evaluate(() => new Promise(res => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      const cf = window.__cf, m = cf.cmp, w = cf.chart.panes()[0].getHTMLElement().getBoundingClientRect().width;
      res({ painted: m.painted, ys: m.ys, inks: Object.keys(m.inks).sort(), span: m.span, n: cf.candles.length, w,
        series: cf.chart.panes()[0].getSeries().length, sym: window.CF.symbol ? window.CF.symbol() : null });
    })), 600)));
    const inside = (r, what) => assert.ok(r.ys && r.ys[0] >= 0 && r.ys[1] <= r.ys[2], what + ': the lines are inside the pane: ' + r.ys);
    // every candle on screen: several per pixel, so the path keeps at most four points per pixel column per coin
    await page.evaluate(() => { const ts = window.__cf.chart.timeScale(); ts.applyOptions({ minBarSpacing: 0.01 }); ts.setVisibleLogicalRange({ from: 0, to: window.__cf.candles.length }); });
    let r = await read();
    assert.ok(r.n / r.w > 1.2, 'several candles per pixel: ' + r.n + ' on ' + r.w);
    assert.deepStrictEqual(r.inks, ['ETHUSDT', 'SOLUSDT']);
    assert.ok(r.painted > 0 && r.painted <= 2 * 4 * (Math.ceil(r.w) + 2), 'at most four points per column: ' + r.painted);
    inside(r, 'zoomed out');
    const series = r.series;
    // the main chart becomes ETH: ETH's own line goes, SOL stays; back to BTC: both again
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '', '')); await page.waitForTimeout(1200);
    r = await read();
    assert.deepStrictEqual(r.inks, ['SOLUSDT'], 'no line for the coin on the chart itself');
    inside(r, 'on ETH');
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '', '')); await page.waitForTimeout(1200);
    r = await read();
    assert.deepStrictEqual(r.inks, ['ETHUSDT', 'SOLUSDT']);
    // another interval: the lines come back for the new candles
    await page.evaluate(() => window.CF.changeInterval('1h'));
    await page.waitForFunction(() => window.__cf.cmp.painted > 0 && Object.keys(window.__cf.cmp.inks).length === 2, null, { timeout: 5000 });
    r = await read();
    inside(r, '1h');
    // a narrower screen (rotation, split screen): still inside the pane, still no extra series
    await page.setViewportSize({ width: 300, height: 640 }); await page.waitForTimeout(400);
    r = await read();
    inside(r, 'narrow');
    assert.strictEqual(r.series, series, 'no chart series are added for the lines');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('Delete key removes the selected drawing (with the undo toast), and does nothing with no selection', async () => {
  const o = await open({ viewport: PHONE, app: false });
  try {
    const { page } = o;
    await page.evaluate(() => {
      const DR = window.__cf.DR, t = window.__cf.candles[window.__cf.candles.length - 1].time;
      DR.list.push({ id: DR.nextId++, type: 'hline', a: { time: t, price: window.__cf.candles[window.__cf.candles.length - 1].close } });
      DR.sel = DR.list[DR.list.length - 1].id; DR.save(); DR.redraw();
    });
    const before = await page.evaluate(() => window.__cf.DR.list.length);
    await page.keyboard.press('Delete'); await page.waitForTimeout(200);
    assert.strictEqual(await page.evaluate(() => window.__cf.DR.list.length), before - 1, 'selected drawing deleted');
    assert.strictEqual(await page.evaluate(() => window.__cf.DR.sel), null, 'selection cleared');
    // no selection: Delete must not arm the delete-all trash
    await page.keyboard.press('Delete'); await page.waitForTimeout(200);
    assert.strictEqual(await page.evaluate(() => window.__cf.DR.list.length), before - 1, 'nothing else deleted');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('indicator lines: a tick under a pixel is held back, and the closing candle still gets its exact values', async () => {
  const socks = [];
  const o = await open({ viewport: PHONE, app: true, ws: ws => { if (/fstream|market/.test(ws.url())) socks.push(ws); } });
  try {
    const { page } = o;
    await page.waitForFunction(() => window.__cf.candles.length > 50 && window.__cf.emaS.length > 0, null, { timeout: 15000 });
    const last = await page.evaluate(() => { const a = window.__cf.candles; const x = a[a.length - 1]; return { t: x.time, c: x.close }; });
    const send = (t, c) => { const p = c.toFixed(2), k = { t: t * 1000, T: t * 1000 + 899999, s: 'BTCUSDT', i: '15m', o: p, h: p, l: p, c: p, v: '10', x: false, q: '1000', V: '5', Q: '500', n: 10 };
      const m = JSON.stringify({ stream: 'btcusdt@kline_15m', data: { e: 'kline', s: 'BTCUSDT', k } }); socks.forEach(ws => { try { ws.send(m); } catch (e) { /* closed */ } }); };
    // ticks a cent apart: the averages move far less than a pixel
    for (let j = 1; j <= 4; j++) { send(last.t, last.c + j * 0.01); await page.waitForTimeout(600); }
    assert.ok(await page.evaluate(() => window.__cf.gate.held) > 0, 'some points were held back');
    send(last.t + 900, last.c + 0.05); await page.waitForTimeout(400);
    const r = await page.evaluate(t => {
      const cf = window.__cf, i = cf.candles.findIndex(c => c.time === t), out = [];
      cf.emaS.forEach((s, k) => {
        if (!cf.P || !s.options().visible) return;
        const d = s.data().find(x => x.time === t);
        if (d && cf.D.ema[k][i] != null) out.push([d.value, cf.D.ema[k][i]]);
      });
      return out;
    }, last.t);
    assert.ok(r.length > 0, 'an EMA line is on');
    r.forEach(([drawn, want]) => assert.strictEqual(drawn, want, 'the closed candle shows its final value'));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('volume bar: growth under a pixel is held back, and the closing candle still gets its exact volume', async () => {
  const socks = [];
  const o = await open({ viewport: PHONE, app: true, ws: ws => { if (/fstream|market/.test(ws.url())) socks.push(ws); } });
  try {
    const { page } = o;
    await page.waitForFunction(() => window.__cf.candles.length > 50 && window.__cf.ind.vol, null, { timeout: 15000 });
    const last = await page.evaluate(() => { const a = window.__cf.candles; const x = a[a.length - 1]; return { t: x.time, c: x.close, v: x.volume }; });
    const send = (t, v) => { const p = last.c.toFixed(2), k = { t: t * 1000, T: t * 1000 + 899999, s: 'BTCUSDT', i: '15m', o: p, h: p, l: p, c: p, v: v.toFixed(4), x: false, q: '1000', V: (v / 2).toFixed(4), Q: '500', n: 10 };
      const m = JSON.stringify({ stream: 'btcusdt@kline_15m', data: { e: 'kline', s: 'BTCUSDT', k } }); socks.forEach(ws => { try { ws.send(m); } catch (e) { /* closed */ } }); };
    const held0 = await page.evaluate(() => window.__cf.gate.held);
    // a trade or two a tick: the bar grows by a hair
    for (let j = 1; j <= 4; j++) { send(last.t, last.v + j * 0.001); await page.waitForTimeout(600); }
    assert.ok(await page.evaluate(() => window.__cf.gate.held) > held0, 'some volume updates were held back');
    send(last.t + 900, 1); await page.waitForTimeout(400);
    const r = await page.evaluate(t => {
      const cf = window.__cf, c = cf.candles.find(x => x.time === t), d = cf.vol.data().find(x => x.time === t);
      return { drawn: d && d.value, want: c && c.volume, n: cf.vol.data().length, len: cf.candles.length };
    }, last.t);
    assert.strictEqual(r.drawn, r.want, 'the closed candle shows its final volume');
    assert.strictEqual(r.n, r.len, 'the new candle has its bar');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('차트 설정 › 갱신 간격: the forming candle is drawn at most once per interval, a new candle at once', async () => {
  const socks = [];
  const o = await open({ viewport: PHONE, app: true, ws: ws => { if (/fstream|market/.test(ws.url())) socks.push(ws); },
    storage: { 'cf.cfg': JSON.stringify({ chart: { live: 2000 } }) } });
  try {
    const { page } = o;
    await page.waitForFunction(() => window.__cf.candles.length > 50, null, { timeout: 15000 });
    const last = await page.evaluate(() => { const a = window.__cf.candles; const x = a[a.length - 1]; return { t: x.time, c: x.close }; });
    const send = (t, c) => { const p = c.toFixed(2), k = { t: t * 1000, T: t * 1000 + 899999, s: 'BTCUSDT', i: '15m', o: p, h: p, l: p, c: p, v: '10', x: false, q: '1000', V: '5', Q: '500', n: 10 };
      const m = JSON.stringify({ stream: 'btcusdt@kline_15m', data: { e: 'kline', s: 'BTCUSDT', k } }); socks.forEach(ws => { try { ws.send(m); } catch (e) { /* closed */ } }); };
    const close = () => page.evaluate(() => { const a = window.__cf.candles; return { t: a[a.length - 1].time, c: a[a.length - 1].close }; });
    const p = j => +(last.c * (1 + j * 0.001)).toFixed(2);
    send(last.t, p(1)); await page.waitForTimeout(250);
    assert.strictEqual((await close()).c, p(1), 'the first tick draws at once');
    for (let j = 2; j <= 4; j++) { send(last.t, p(j)); await page.waitForTimeout(250); }
    assert.strictEqual((await close()).c, p(1), 'within 2 s the next ticks wait');
    await page.waitForTimeout(1800);
    assert.strictEqual((await close()).c, p(4), 'then the newest one is drawn');
    send(last.t + 900, p(5)); await page.waitForTimeout(250);
    assert.deepStrictEqual(await close(), { t: last.t + 900, c: p(5) }, 'a new candle is drawn at once');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('측정: a finished measurement says who moved the price (futures or spot, open interest, volume)', async () => {
  const o = await open({ viewport: PHONE, app: true, buy: u => /fapi/.test(u.host) ? 0.7 : /api\.binance/.test(u.host) ? 0.55 : null });
  try {
    const { page } = o;
    await page.waitForFunction(() => window.__cf.candles.length > 120, null, { timeout: 15000 });
    await page.evaluate(() => {
      const cf = window.__cf, a = cf.candles, n = a.length, x = a[n - 40], y = a[n - 10];
      const d = { type: 'measure', a: { time: x.time, price: x.close }, b: { time: y.time, price: y.close * 1.02 } };
      cf.DR.measure = d; cf.moveRead(d); window.__m = d;
    });
    await page.waitForFunction(() => window.__m.mv && window.__m.mv.sd != null && window.__m.mv.doi != null, null, { timeout: 10000 });
    const r = await page.evaluate(() => { const m = window.__m.mv; return { m, lines: window.__cf.moveLines(m, true) }; });
    assert.ok(Math.abs(r.m.pp - 0.4) < 1e-6, 'futures imbalance 2 x 0.7 - 1: ' + r.m.pp);
    assert.ok(Math.abs(r.m.sp - 0.1) < 1e-6, 'spot imbalance 2 x 0.55 - 1: ' + r.m.sp);
    assert.ok(r.m.vr > 0.2 && r.m.vr < 5, 'volume against the candles before: ' + r.m.vr);
    assert.ok(/^선물 주도 매수/.test(r.lines[0]), r.lines[0]);
    assert.ok(/선물 \+\$.* · 현물 \+\$.* · 미결제 [+-][\d.]+% · 거래량 [\d.]+배/.test(r.lines[1]), r.lines[1]);
    // the words, case by case
    const w = (pp, sp, doi, up) => page.evaluate(a => window.__cf.moveLines({ pp: a[0], sp: a[1], pd: 1, sd: a[1] == null ? null : 1, doi: a[2], vr: 1 }, a[3])[0], [pp, sp, doi, up]);
    assert.strictEqual(await w(0.05, 0.2, 1, true), '현물 주도 매수 · 새 롱 유입');
    assert.strictEqual(await w(-0.1, -0.1, -1, false), '현물 · 선물 함께 매도 · 롱 정리');
    assert.strictEqual(await w(-0.1, 0.1, 0.1, true), '현물 매수 · 선물 매도');
    assert.strictEqual(await w(0.01, null, -2, true), '매수 · 매도 비슷 · 숏 정리');
    assert.strictEqual(await w(0.3, 0.01, 2, false), '선물 매수 우위 · 새 숏 유입');
    // another interval: the measurement is read again from that interval's candles
    await page.evaluate(() => window.CF.changeInterval('1h'));
    await page.waitForFunction(() => window.__cf.interval === '1h' && window.__m.mvKey === 'BTCUSDT|1h' && window.__m.mv && window.__m.mv.pp != null, null, { timeout: 15000 });
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('big channel: one daily fetch per closed day, weekly on a daily chart', async () => {
  const done = {};
  ['indProfileInitV129'].forEach(k => { done['cf.' + k] = 'true'; });
  const o = await open({ app: true, storage: Object.assign(done, { 'cf.ind': JSON.stringify({ auto: true }), 'cf.cfg': JSON.stringify({ auto: { bigCh: true, bigChExt: true } }) }) });
  try {
    const { page } = o;
    // bch.seq counts the big channel's own fetches (other features ask for daily candles too, e.g. the one-step-up levels)
    await page.waitForFunction(() => window.__auto && window.__auto.bigCh().step > 0, null, { timeout: 8000 });
    const seq0 = await page.evaluate(() => window.__auto.bigCh().seq);
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '1h', '1h')); await page.waitForTimeout(900);
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '4h', '4h')); await page.waitForTimeout(900);
    assert.strictEqual(await page.evaluate(() => window.__auto.bigCh().seq), seq0, 'a new interval of the same coin keeps the daily channel');
    assert.strictEqual(await page.evaluate(() => window.__auto.bigCh().step), 86400);
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '1d', '1d')); await page.waitForTimeout(1200);
    assert.strictEqual(await page.evaluate(() => window.__auto.bigCh().seq), seq0 + 1, 'weekly candles fetched once on a daily chart');
    assert.strictEqual(await page.evaluate(() => window.__auto.bigCh().step), 604800);
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('back in the app, a lower pane stretched by hand earlier fits its new data again (CVD zigzag on opening)', async () => {
  const done = {};
  ['indProfileInitV129'].forEach(k => { done['cf.' + k] = 'true'; });
  const o = await open({ app: true, storage: Object.assign(done, { 'cf.ind': JSON.stringify({ vol: true, cvd: true }), 'cf.paneLay': JSON.stringify({ groups: [['cvd']], main: [], h: {}, col: {}, mainH: 1, max: null, auto: true }) }) });
  try {
    const { page } = o;
    await page.waitForTimeout(1500);
    // the pane's range from before: far from where CVD is now
    await page.evaluate(() => { const ps = window.__cf.chart.priceScale('right', 1); ps.setVisibleRange({ from: 1e12, to: 1e12 + 10 }); });
    assert.strictEqual(await page.evaluate(() => window.__cf.chart.priceScale('right', 1).options().autoScale), false);
    await page.evaluate(() => window.setActive(false)); await page.waitForTimeout(300);
    await page.evaluate(() => window.setActive(true)); await page.waitForTimeout(1500);
    const r = await page.evaluate(() => {
      const ps = window.__cf.chart.priceScale('right', 1), v = ps.getVisibleRange(), d = window.__cf.D.cvd, last = d[d.length - 1];
      return { auto: ps.options().autoScale, from: v && v.from, to: v && v.to, last };
    });
    assert.ok(r.auto, 'the CVD pane fits itself again: ' + JSON.stringify(r));
    assert.ok(r.last >= r.from && r.last <= r.to, 'the last CVD value is inside the pane: ' + JSON.stringify(r));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

// a set-up phone with these indicators on and this pane layout, past every one-time migration
function paneStorage(ind, groups) {
  const s = { 'cf.ind': JSON.stringify(ind), 'cf.paneLay': JSON.stringify({ groups, main: [], h: {}, col: {}, mainH: 1, max: null, auto: true }) };
  ['indProfileInitV129'].forEach(k => { s['cf.' + k] = 'true'; });
  return s;
}

test('a lower pane stretched on its price axis fits itself again once the chart is scrolled (CVD shot from top to bottom)', async () => {
  // buyers win on every candle: CVD climbs far beyond one screen
  const o = await open({ app: true, storage: paneStorage({ vol: true, cvd: true }, [['cvd']]), buy: u => /fapi/.test(u.hostname) ? 0.7 : 0.55 });
  try {
    const { page } = o;
    const at = await page.evaluate(() => {
      const c = window.__cf.chart, b = document.getElementById('chart').getBoundingClientRect(), h = c.panes().map(p => p.getHeight());
      return { x: b.left + c.paneSize(0).width + 25, y: b.top + h[0] + h[1] / 2, top: b.top + 200 };
    });
    const auto = () => page.evaluate(() => window.__cf.chart.priceScale('right', 1).options().autoScale);
    await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x, at.y - 30, { steps: 5 }); await page.mouse.up();
    await page.waitForTimeout(200);
    assert.strictEqual(await auto(), false, 'the drag stretches the pane and it stays while the chart is still');
    await page.mouse.move(40, at.top); await page.mouse.down(); await page.mouse.move(300, at.top, { steps: 8 }); await page.mouse.up();
    await page.waitForTimeout(400);
    assert.strictEqual(await auto(), true, 'fits itself on the new candles');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('the last coin\'s spot CVD is not drawn under a coin without a spot market', async () => {
  const o = await open({ app: true, storage: Object.assign(paneStorage({ vol: true, cvd: true }, [['cvd']]), { 'cf.noSpot': '{"SOLUSDT":1}' }) });
  try {
    const { page } = o;
    const n = () => page.evaluate(() => window.CF.subSeries('cvd').spot.data().length);
    assert.ok(await n() > 100, 'BTC has a spot CVD line');
    await page.evaluate(() => window.loadSymbol('SOLUSDT', '15m', '')); await page.waitForTimeout(1500);
    assert.strictEqual(await n(), 0);
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '15m', '')); await page.waitForTimeout(1500);
    assert.ok(await n() > 100, 'and it is back on BTC');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('quiet indicators are not blown up to the whole pane', async () => {
  const o = await open({ app: true, storage: paneStorage({ vol: true, cvd: true, oi: true, rsi: true }, [['cvd'], ['oi'], ['rsi']]) });
  try {
    const r = await o.page.evaluate(() => {
      const c = window.__cf.chart, cs = window.CF.candles(), v = k => window.CF.subSeries(k), rg = s => s.priceScale().getVisibleRange();
      c.timeScale().setVisibleLogicalRange({ from: cs.length - 6, to: cs.length });
      return new Promise(res => setTimeout(() => { const oi = rg(v('oi').line), rsi = rg(v('rsi').line), d = rg(v('cvd').delta); res({ oi: (oi.to - oi.from) / oi.to, rsi: [rsi.from, rsi.to], zero: d.from + d.to }); }, 300));
    });
    assert.ok(r.oi >= 0.0095, 'OI pane covers at least about 1 %: ' + r.oi);
    assert.ok(r.rsi[0] <= 30 && r.rsi[1] >= 70, 'RSI keeps 30-70 in view: ' + r.rsi);
    assert.ok(Math.abs(r.zero) < 1e-6, 'delta bars: the zero line is in the middle');
  } finally { await o.browser.close(); }
});

test('motion: the loading spinner stops once hidden, and the phone\'s "remove animations" setting turns slides off', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.waitForFunction(() => document.getElementById('loading').className === 'hide', null, { timeout: 8000 });
    await page.waitForTimeout(400);
    assert.strictEqual(await page.$eval('#loading .spinner', e => getComputedStyle(e).animationName), 'none', 'no endless spin under the faded layer');
    assert.strictEqual(await page.$eval('#loading', e => getComputedStyle(e).visibility), 'hidden');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.strictEqual(await page.evaluate(() => window.CF.reducedMotion()), true);
    await page.click('#ind_btn'); await page.waitForTimeout(50);
    const d = await page.$eval('#sheet', e => parseFloat(getComputedStyle(e).animationDuration));
    assert.ok(d < 0.01, 'the sheet does not slide: ' + d);
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('the wiki opens from the chart settings (⚙) and its back button returns there', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.evaluate(() => window.__cf.openSettings('chart')); await page.waitForTimeout(300);
    const row = await page.$('#sheet .row-opt:has-text("위키")');
    assert.ok(row, 'a 위키 row in the chart settings');
    await row.click(); await page.waitForTimeout(400);
    const txt = await page.$eval('#sheet', e => e.textContent);
    for (const name of ['기본 용어', '거래량', '예상 청산맵', '라이선스']) assert.ok(txt.includes(name), name + ' on the front page');
    // an article and back to the front page
    await page.click('#sheet .row-opt:has-text("매물대")'); await page.waitForTimeout(200);
    assert.strictEqual(await page.$eval('#sheet .h-title', e => e.textContent), '매물대');
    await page.click('#sheet h3 .back'); await page.waitForTimeout(200);
    await page.fill('#sheet .isearch input', '청산'); await page.waitForTimeout(100);
    assert.ok(/청산/.test(await page.$eval('#sheet .row-opt .rt', e => e.textContent)), 'the search finds titles first');
    await page.click('#sheet h3 .back'); await page.waitForTimeout(300);
    assert.ok(/차트 설정|차트/.test(await page.$eval('#sheet h3', e => e.textContent)), 'back to the chart settings');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('every sheet opened from another one has a ‹ that returns there, at the same place', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    const title = () => page.$eval('#sheet h3 span', e => e.textContent), shown = () => page.$eval('#sheet_bg', e => e.classList.contains('show'));
    const row = async t => { await page.evaluate(t => [...document.querySelectorAll('#sheet .row-opt')].find(r => r.offsetParent && (r.querySelector('.rt') || r).textContent.indexOf(t) === 0).click(), t); await page.waitForTimeout(300); };
    const back = async () => { await page.evaluate(() => window.cfBack()); await page.waitForTimeout(200); };
    await page.click('#ind_btn'); await page.waitForTimeout(300);
    const y = await page.evaluate(() => (document.getElementById('sheet').scrollTop = 90, document.getElementById('sheet').scrollTop));
    assert.ok(y > 0);
    for (const name of ['시장 브리핑', '코인 비교', '위키']) {
      await row(name);
      assert.ok((await title()).startsWith(name), name);
      assert.ok(await page.$('#sheet h3 .back'), name + ' has a ‹');
      if (name === '코인 비교') {                                        // adding a coin redraws the sheet: ‹ stays
        await page.click('#sheet .seg.acts button'); await page.waitForTimeout(200);
        assert.ok(await page.$('#sheet h3 .back'), '‹ after adding a coin');
      }
      if (name === '시장 브리핑') await page.waitForTimeout(1200);          // and once the briefing has loaded
      await page.click('#sheet h3 .back'); await page.waitForTimeout(200);
      assert.strictEqual(await title(), '지표', 'back from ' + name);
      assert.ok(Math.abs(await page.$eval('#sheet', e => e.scrollTop) - y) < 3, 'same place after ' + name);
    }
    // a search is still there on the way back, and not the next time
    await page.fill('#sheet .isearch input', '코인 비교'); await row('코인 비교'); await back();
    assert.strictEqual(await page.$eval('#sheet .isearch input', e => e.value), '코인 비교');
    await back(); assert.ok(!(await shown()), 'back from 지표 closes');
    await page.click('#ind_btn'); await page.waitForTimeout(200);
    assert.strictEqual(await page.$eval('#sheet .isearch input', e => e.value), '');
    await back();
    // start over: back to the account sheet
    await page.evaluate(() => CF.openSync()); await row('새로 시작'); await back();
    assert.strictEqual(await title(), '계정 · 설정 동기화'); await back();
    // an alert opened from the chart closes; one from the list goes back to the list
    await page.evaluate(() => CF.alertAt(90000)); assert.ok(!(await page.$('#sheet h3 .back')));
    await page.click('#sheet .cancel'); assert.ok(!(await shown()), 'cancel closes an alert made from the chart');
    // opened by the app's 홈 or 설정: back leaves the chart tab
    for (const js of ['CF.openBrief(false, CF.leaveChart)', 'CF.openSync(CF.leaveChart)', "openChartSettingsAt('theme', CF.leaveChart)"]) {
      const n = await page.evaluate(js => { eval(js); return window.__bridgeCalls.filter(c => c[0] === 'leaveChart').length; }, js);
      await page.waitForTimeout(200); await back();
      assert.ok(!(await shown()), js);
      assert.strictEqual(await page.evaluate(() => window.__bridgeCalls.filter(c => c[0] === 'leaveChart').length), n + 1, js);
    }
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test("web: the browser's Back closes what is open one step at a time and leaves no extra step behind", async () => {
  const o = await open({ viewport: PHONE });
  try {
    const { page } = o;
    const w = () => page.waitForTimeout(300), len = () => page.evaluate(() => !!(history.state && history.state.cfOpen));
    const title = () => page.evaluate(() => document.getElementById('sheet_bg').classList.contains('show') ? document.querySelector('#sheet h3 span').textContent : '');
    await page.click('#ind_btn'); await w();
    await page.evaluate(() => [...document.querySelectorAll('#sheet .row-opt')].find(r => /^코인 비교/.test(r.textContent)).click()); await w();
    assert.strictEqual(await title(), '코인 비교');
    await page.evaluate(() => history.back()); await w();
    assert.strictEqual(await title(), '지표');
    await page.evaluate(() => history.back()); await w();
    assert.strictEqual(await title(), ''); assert.ok(!(await len()));
    // closed with ✕: the entry goes too, and a coin picked meanwhile stays in the address
    await page.click('#ind_btn'); await w(); assert.ok(await len());
    await page.evaluate(() => { document.querySelector('#sheet h3 .x').click(); window.loadSymbol('ETHUSDT'); }); await page.waitForTimeout(900);
    assert.ok(!(await len())); assert.ok(/s=ETHUSDT/.test(page.url()), page.url());
    assert.strictEqual(await page.evaluate(() => CF.symbol()), 'ETHUSDT');
    // reloaded with a sheet open
    await page.click('#ind_btn'); await w(); await page.reload(); await page.waitForTimeout(1500);
    assert.ok(!(await len())); assert.strictEqual(await title(), '');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a tap above an open settings sheet closes it; a drag there leaves it open and the chart untouched', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    const shown = () => page.$eval('#sheet_bg', e => e.classList.contains('show'));
    await page.click('#cfg_btn'); await page.waitForTimeout(400);
    assert.ok(await shown(), 'chart settings open');
    const top = await page.$eval('#sheet_grip', e => e.getBoundingClientRect().top);
    const y = Math.max(60, top - 120), range0 = await page.evaluate(() => JSON.stringify(window.__cf.chart.timeScale().getVisibleLogicalRange()));
    // a drag over the chart: the sheet stays, the chart does not scroll
    await page.mouse.move(180, y); await page.mouse.down(); await page.mouse.move(120, y + 40, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(200);
    assert.ok(await shown(), 'a drag keeps the sheet open');
    assert.strictEqual(await page.evaluate(() => JSON.stringify(window.__cf.chart.timeScale().getVisibleLogicalRange())), range0, 'the chart did not move');
    // a tap closes it, like every other sheet
    await page.mouse.click(180, y); await page.waitForTimeout(250);
    assert.ok(!(await shown()), 'a tap above closes the chart settings');
    await page.click('#ind_btn'); await page.waitForTimeout(400);
    await page.mouse.click(180, 70); await page.waitForTimeout(250);
    assert.ok(!(await shown()), 'and the indicator sheet');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('chart settings open straight on the settings (no 설명 tab); the chart engine notice is in the wiki', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.click('#cfg_btn'); await page.waitForTimeout(400);
    assert.strictEqual(await page.$('#sheet > .dtabs'), null, 'no 설정 / 설명 tabs');
    assert.ok(!/Lightweight Charts/.test(await page.$eval('#sheet', e => e.textContent)));
    await page.click('#sheet .row-opt:has-text("위키")'); await page.waitForTimeout(400);
    await page.click('#sheet .row-opt:has-text("라이선스")'); await page.waitForTimeout(200);
    const lic = await page.$eval('#sheet .help', e => e.textContent);
    assert.ok(/TradingView Lightweight Charts™ \(Apache-2\.0\)/.test(lic) && lic.includes('https://www.tradingview.com'), 'the notice is in the wiki');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('wiki and help pages: a title, one sentence and a few rows, no advice or figures', async () => {
  const o = await open({ viewport: PHONE, app: true });
  try {
    const { page } = o;
    await page.evaluate(() => window.CF.openGuide(null, 'levels')); await page.waitForTimeout(300);
    assert.ok(await page.$('#sheet .isearch'), 'an old link to a removed page opens the front page');
    await page.evaluate(() => window.CF.openGuide(null, 'levels', 'h:vwap')); await page.waitForTimeout(300);
    const vw = await page.evaluate(() => { const h = document.querySelector('#sheet .help'); return [h.querySelector('.h-title').textContent, h.querySelector('.h-sub').textContent]; });
    assert.deepStrictEqual(vw, ['VWAP', '거래량 가중 평균가'], 'a "(…)" after the title becomes its subtitle');
    // every indicator in the list has an article, and it stays short
    const bad = await page.evaluate(() => {
      const keys = ['vol', 'ma', 'ema', 'boll', 'vwap', 'st', 'vp', 'rsi', 'macd', 'levels', 'exh', 'auto', 'cvd', 'whale', 'fp', 'depth', 'heat', 'dom', 'xex', 'oi', 'fund', 'lsr', 'liq', 'liqmap', 'cbp', 'dvol'];
      return keys.filter(k => { const t = window.CF.helpTextOf(k), b = window.CF.helpBox(t);
        return !b.querySelector('.h-lead') || t.length > 130 || /니다|하세요|백테스트|좋아요/.test(t) || /•/.test(b.textContent); });
    });
    assert.deepStrictEqual(bad, []);
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a page opened in a background tab keeps its live feeds closed until it is looked at', async () => {
  // web.js keeps one light price stream for the tab title while hidden (by design); the chart's own candle and market
  // subscriptions must wait for the first look
  const sent = [];
  const init = () => {
    window.__hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__hidden ? 'hidden' : 'visible') });
  };
  const o = await open({ init, ws: ws => { ws.onMessage(m => sent.push(String(m))); } });
  try {
    const { page } = o;
    await page.waitForTimeout(1500);
    assert.strictEqual(await page.evaluate(() => window.CF.active()), false, 'boot saw the hidden tab');
    assert.ok(await page.evaluate(() => window.__cf.candles.length > 0), 'the candles still load, ready for the first look');
    const chartSubs = () => sent.filter(m => /@kline|@aggTrade|@depth|@forceOrder/.test(m));
    assert.deepStrictEqual(chartSubs(), [], 'no chart subscription while nobody has looked');
    await page.evaluate(() => { window.__hidden = false; document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForTimeout(1200);
    assert.strictEqual(await page.evaluate(() => window.CF.active()), true);
    assert.ok(chartSubs().some(m => /@kline/.test(m)), 'live once shown: ' + sent.join(' | ').slice(0, 300));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('coin compare: a gap the exchange fails to fill is not asked again at every live candle push', async () => {
  const socks = [], asks = [];
  const o = await open({ viewport: PHONE, app: true, storage: { 'cf.compare': JSON.stringify(['ETHUSDT']) },
    fail: u => /ETHUSDT/.test(u) && /startTime=/.test(u) && /klines/.test(u),
    ws: ws => { if (/fstream|market/.test(ws.url())) socks.push(ws); } });
  try {
    const { page } = o;
    o.ctx.on('request', r => { const u = r.url(); if (/ETHUSDT/.test(u) && /startTime=/.test(u) && /klines/.test(u)) asks.push(u); });
    await page.waitForFunction(() => window.__cf.cmp.painted > 0, null, { timeout: 5000 });
    const iv = await page.evaluate(() => window.CF.interval());
    // the comparison's last known candle three candles back: a gap opens
    const t = await page.evaluate(() => { const c = window.CF.candles(), d = window.__cf.cmp.data.ETHUSDT; d.last = c[c.length - 4].time; return c[c.length - 1].time; });
    const push = () => { const m = JSON.stringify({ stream: 'ethusdt@kline_' + iv, data: { e: 'kline', s: 'ETHUSDT', k: { t: t * 1000, o: '3000', h: '3010', l: '2990', c: '3005', v: '1', x: false } } }); socks.forEach(ws => { try { ws.send(m); } catch (e) { /* closed */ } }); };
    for (let i = 0; i < 12; i++) { push(); await page.waitForTimeout(250); }
    assert.ok(asks.length >= 1, 'the gap was asked for');
    assert.ok(asks.length <= 2, 'asked once, then waits: ' + asks.length);
  } finally { await o.browser.close(); }
});
