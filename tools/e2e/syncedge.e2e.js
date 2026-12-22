// Settings sync and the web page at their edges: requests that never answer, a sign-out while the cloud copy is on its way,
// settings too big for the cloud, a first upload that failed, a device clock that is off, settings from another version,
// two tabs, and the keyboard. Run: node --test --test-concurrency=1 tools/e2e/syncedge.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const T0 = Date.UTC(2026, 11, 5, 9, 0, 0);
const SIGNED_IN = { cfauth: JSON.stringify({ uid: 'u1', email: 'a@b.c', refresh: 'r' }) };

// A fake Firestore. net.hold(route) returning true keeps a request unanswered (held.push); net.patchFail counts down
// refused writes; net.serverSkew is how far the server's clock is ahead of the page's (it answers writes with updateTime).
async function device(net, extra) {
  const cloud = {}; net.calls = []; net.held = []; net.patchUrls = [];
  const o = await open(Object.assign({ viewport: { width: 384, height: 800 }, clock: T0 }, extra, { storage: Object.assign({}, SIGNED_IN, extra && extra.storage) }));
  const { page } = o;
  await page.route(/securetoken|firestore/, async r => {
    const url = r.request().url(), method = r.request().method();
    if (/securetoken/.test(url)) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id_token: 't', expires_in: '3600' }) });
    net.calls.push(method + ' ' + url.replace(/^.*sync\//, ''));
    if (net.hold && net.hold(method, url)) { net.held.push(() => answer(r, url, method)); return; }
    return answer(r, url, method);
  });
  const answer = async (r, url, method) => {
    const name = url.match(/sync\/(\w+)/)[1];
    if (method === 'PATCH') {
      net.patchUrls.push(url);
      if (net.patchFail > 0) { net.patchFail--; return r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }); }
      const f = JSON.parse(r.request().postData()).fields;
      cloud[name] = { at: +f.at.integerValue, hash: f.hash.stringValue, json: f.json.stringValue };
      const now = await page.evaluate(() => Date.now());
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ fields: { at: f.at }, updateTime: new Date(now + (net.serverSkew || 0)).toISOString() }) });
    }
    const d = cloud[name];
    if (!d) return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ fields: { at: { integerValue: String(d.at) }, hash: { stringValue: d.hash }, json: { stringValue: d.json } } }) });
  };
  const run = async ms => { for (let t = 0; t < ms; t += 5000) { await page.clock.runFor(5000); await page.waitForTimeout(60); } };
  return { o, page, cloud, run };
}
const flipBoll = page => page.evaluate(() => window.CF.setInd('boll', !window.CF.ind.boll));
const cloudBoll = cloud => JSON.parse(cloud.chart.json).ls.ind.boll;
const status = page => page.evaluate(() => { const rows = window.CF_CLOUD.rows(() => {}); const b = rows[1]; return b && b.querySelector('small') ? b.querySelector('small').textContent : ''; });

test('a sync request that never answers does not hold up every later sync', async () => {
  const net = {};
  const d = await device(net);
  try {
    await d.run(15000);
    assert.ok(d.cloud.chart, 'first sync');
    net.hold = () => true;                              // the connection died without a word
    await flipBoll(d.page);
    await d.run(35000);                                 // the poll asks, and hears nothing
    assert.ok(net.held.length >= 1, 'a request went out and hangs');
    net.hold = null;                                    // the connection is back
    const mine = await d.page.evaluate(() => window.CF.ind.boll);
    await d.run(90000);
    assert.strictEqual(cloudBoll(d.cloud), mine, 'the edit went up once the hung request had run out of time');
    assert.deepStrictEqual(d.o.errors.filter(e => !/Failed to load resource|sync/.test(e)), []);
  } finally { await d.o.browser.close(); }
});

test('signed out while the cloud copy was on its way: it is not applied to this device', async () => {
  const net = {};
  const d = await device(net);
  try {
    await d.run(15000);
    const o2 = JSON.parse(d.cloud.chart.json); o2.ls.theme = 'nord';
    d.cloud.chart = { at: await d.page.evaluate(() => Date.now()), hash: 'other', json: JSON.stringify(o2) };
    net.hold = (m, url) => m === 'GET' && !/mask/.test(url);   // the full copy is slow to come
    await d.page.evaluate(() => { window.__cloud.syncAll(); });
    await d.run(5000);
    assert.strictEqual(net.held.length, 1, 'the cloud copy was asked for');
    await d.page.evaluate(() => { const rows = window.CF_CLOUD.rows(() => {}); rows.filter(r => /로그아웃/.test(r.textContent))[0].onclick(); });
    net.hold = null;
    const reload = d.page.waitForEvent('framenavigated', { timeout: 3000 }).then(() => true, () => false);
    await Promise.all(net.held.map(f => f().catch(() => {})));
    await d.run(5000);
    assert.strictEqual(await reload, false, 'no reload with the other account\'s settings');
    assert.notStrictEqual(await d.page.evaluate(() => localStorage.getItem('cf.theme')), JSON.stringify('nord'));
    assert.strictEqual(await d.page.evaluate(() => window.CF_CLOUD.signedIn()), false);
  } finally { await d.o.browser.close(); }
});

test('settings too big for the cloud are not asked about again every 30 s', async () => {
  const net = {};
  const d = await device(net);
  try {
    await d.run(15000);
    assert.ok(d.cloud.chart, 'first sync');
    await d.page.evaluate(() => localStorage.setItem('cf.theses', JSON.stringify('x'.repeat(1100000))));
    net.calls.length = 0;
    await d.run(180000);
    assert.ok(net.calls.length <= 1, 'one look at the cloud, not one per poll: ' + net.calls.length);
    assert.match(await status(d.page), /너무 커서/);
  } finally { await d.o.browser.close(); }
});

test('a first sync whose upload failed is tried again by the poll', async () => {
  const net = { patchFail: 1 };
  const d = await device(net);
  try {
    await d.run(15000);
    assert.strictEqual(net.patchUrls.length, 1, 'the first upload was refused');
    assert.ok(!d.cloud.chart);
    await d.run(35000);
    assert.ok(d.cloud.chart, 'uploaded on a later poll');
  } finally { await d.o.browser.close(); }
});

test('a device clock that is slow: an edit made after another device\'s still wins; the write asks for no copy back', async () => {
  const net = { serverSkew: 600000 };                  // this device's clock is 10 minutes slow
  const d = await device(net);
  try {
    await d.run(15000);
    assert.ok(d.cloud.chart, 'first sync');
    assert.ok(net.patchUrls.every(u => /mask\.fieldPaths=at/.test(u)), 'the answer to a write is "at" only, not the document again');
    // the other device (right clock) saves now
    const o2 = JSON.parse(d.cloud.chart.json); o2.ls.theme = 'nord';
    d.cloud.chart = { at: await d.page.evaluate(() => Date.now()) + 600000, hash: 'other', json: JSON.stringify(o2) };
    await d.run(5000);
    await flipBoll(d.page);                             // this device, seconds later
    const mine = await d.page.evaluate(() => window.CF.ind.boll);
    await d.run(35000);
    assert.strictEqual(cloudBoll(d.cloud), mine, 'the later edit (this one) is in the cloud');
  } finally { await d.o.browser.close(); }
});

test('settings of the wrong shape (another version, a hand-edited file) do not stop the page from starting', async () => {
  const o = await open({ viewport: { width: 384, height: 800 }, storage: { 'cf.compare': '5', 'cf.ivFav': '{}', 'cf.dr.BTCUSDT': '{"a":1}' } });
  try {
    assert.deepStrictEqual(o.errors.filter(e => !/Failed to load resource/.test(e)), []);
    assert.ok(await o.page.evaluate(() => typeof window.CF.defineSettings === 'function' && !!window.CF_CLOUD), 'every script ran');
    assert.ok(await o.page.evaluate(() => document.querySelectorAll('#intervals button').length > 3), 'the interval bar is there');
  } finally { await o.browser.close(); }
});

test('two tabs: a tab in the background reads the settings again when shown after the other tab changed them', async () => {
  const o = await open({ viewport: { width: 900, height: 700 } });
  try {
    const a = o.page, b = await o.ctx.newPage();
    await b.goto(a.url()); await b.waitForTimeout(2500);
    const vis = (p, hidden) => p.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
    await vis(a, true);
    const was = await b.evaluate(() => window.CF.ind.boll);
    await b.evaluate(() => window.CF.setInd('boll', !window.CF.ind.boll));
    await a.waitForTimeout(300);
    const reloaded = a.waitForEvent('load', { timeout: 5000 });
    await vis(a, false);
    await reloaded;
    await a.waitForTimeout(1500);
    assert.strictEqual(await a.evaluate(() => window.CF.ind.boll), !was, 'tab A has tab B\'s change in memory');
    // no change while away: coming back does nothing
    await vis(a, true);
    const again = a.waitForEvent('load', { timeout: 1500 }).then(() => true, () => false);
    await vis(a, false);
    assert.strictEqual(await again, false, 'no reload without a change');
  } finally { await o.browser.close(); }
});

test('web keyboard: ↓ ↑ in the coin search, Tab stays in the sheet, Esc gives the focus back', async () => {
  const o = await open({ viewport: { width: 1200, height: 800 } });
  try {
    const p = o.page;
    await p.focus('#sym_btn');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(400);
    const where = () => p.evaluate(() => { const a = document.activeElement; return a.tagName === 'INPUT' ? 'input' : a.classList.contains('row-opt') ? 'row:' + a.querySelector('b').textContent : a.id || a.tagName; });
    assert.strictEqual(await where(), 'input');
    await p.keyboard.press('ArrowDown');
    const first = await where();
    assert.match(first, /^row:/);
    await p.keyboard.press('ArrowDown');
    const second = await where();
    assert.match(second, /^row:/); assert.notStrictEqual(second, first);
    await p.keyboard.press('ArrowUp'); assert.strictEqual(await where(), first);
    await p.keyboard.press('ArrowUp'); assert.strictEqual(await where(), 'input');
    for (let i = 0; i < 25; i++) {
      await p.keyboard.press(i % 7 === 6 ? 'Shift+Tab' : 'Tab');
      assert.ok(await p.evaluate(() => document.getElementById('sheet').contains(document.activeElement)), 'focus left the sheet at Tab ' + i);
    }
    await p.focus('#sheet input');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(300);
    assert.strictEqual(await p.evaluate(() => document.getElementById('sheet_bg').classList.contains('show')), false, 'closed');
    assert.strictEqual(await where(), 'sym_btn', 'the focus is back on the coin\'s name');
    assert.deepStrictEqual(o.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await o.browser.close(); }
});
