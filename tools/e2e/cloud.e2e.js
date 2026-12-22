// cloud.js network behaviour against a fake Firebase: a refused ID token, parallel token refreshes, and the words shown
// when there is no connection. Run: node --test --test-concurrency=1 tools/e2e/cloud.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const T0 = Date.UTC(2026, 11, 5, 9, 0, 0);
const SIGNED_IN = { cfauth: JSON.stringify({ uid: 'u1', email: 'a@b.c', refresh: 'r' }) };

// net.tokens: ID tokens securetoken hands out, in turn (the last one repeats); net.refused: tokens Firestore answers 401 to
async function device(net, extra) {
  const cloud = {};
  net.refreshes = 0; net.calls = [];
  const o = await open(Object.assign({ viewport: { width: 384, height: 800 }, clock: T0 }, extra, { storage: Object.assign({}, SIGNED_IN, extra && extra.storage) }));
  const { page } = o;
  await page.route(/securetoken|firestore/, r => {
    const url = r.request().url();
    if (net.down) return r.abort('internetdisconnected');
    if (/securetoken/.test(url)) {
      const t = net.tokens[Math.min(net.refreshes++, net.tokens.length - 1)];
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id_token: t, expires_in: String(net.expiresIn || 3600) }) });
    }
    const auth = (r.request().headers().authorization || '').replace('Bearer ', '');
    net.calls.push(r.request().method() + ' ' + auth);
    if (net.status) return r.fulfill({ status: net.status, contentType: 'application/json', body: '{}' });
    if ((net.refused || []).indexOf(auth) >= 0) return r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":{"code":401}}' });
    const name = url.match(/sync\/(\w+)/)[1];
    if (r.request().method() === 'PATCH') {
      const f = JSON.parse(r.request().postData()).fields;
      cloud[name] = { at: +f.at.integerValue, hash: f.hash.stringValue, json: f.json.stringValue };
      return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    const d = cloud[name];
    if (!d) return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ fields: { at: { integerValue: String(d.at) }, hash: { stringValue: d.hash }, json: { stringValue: d.json } } }) });
  });
  const run = async ms => { for (let t = 0; t < ms; t += 5000) { await page.clock.runFor(5000); await page.waitForTimeout(60); } };
  return { o, page, cloud, run };
}
const status = page => page.evaluate(() => { const rows = window.CF_CLOUD.rows(() => {}); const b = rows[1]; return b && b.querySelector('small') ? b.querySelector('small').textContent : ''; });

test('a token Firestore refuses (401) is replaced at once, not reused for the rest of its hour', async () => {
  const net = { tokens: ['old', 'new'], refused: ['old'] };
  const d = await device(net);
  try {
    await d.run(15000);                                   // the first sync: refused with "old", then again with a new token
    assert.ok(d.cloud.chart, 'the first sync reached the cloud with the new token');
    assert.strictEqual(net.refreshes, 2, 'one more token after the 401');
    assert.deepStrictEqual(net.calls.filter(c => / old$/.test(c)).length, 1, 'the refused token is not sent again');
    assert.deepStrictEqual(d.o.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await d.o.browser.close(); }
});

test('documents synced together share one token refresh', async () => {
  // a token that is always about to expire: every sync needs a new one
  const net = { tokens: ['t'], expiresIn: 30 };
  const d = await device(net, { app: true, storage: { __app: JSON.stringify({ symbols: ['BTCUSDT'] }) } });
  try {
    await d.run(15000);
    assert.ok(d.cloud.chart && d.cloud.app, 'both documents synced');
    // both change, then the page hides: the flush uploads the two at once
    await d.page.evaluate(() => { window.CF.setInd('boll', !window.CF.ind.boll); window.AndroidBridge.appSettingsPut(JSON.stringify({ symbols: ['ETHUSDT'] })); });
    const before = net.refreshes;
    await d.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    await d.run(5000);
    assert.strictEqual(net.refreshes - before, 1, 'one refresh for the two uploads');
    assert.ok(JSON.parse(d.cloud.app.json).symbols[0] === 'ETHUSDT', 'the app document went up');
    assert.deepStrictEqual(d.o.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await d.o.browser.close(); }
});

test('no connection: the sync status says so in Korean, not the browser\'s "Failed to fetch"', async () => {
  const net = { tokens: ['t'], down: true };
  const d = await device(net);
  try {
    await d.run(15000);                                   // the first sync fails: no network at all
    const s = await status(d.page);
    assert.ok(!/fetch|network|load failed/i.test(s), 'no browser wording: ' + s);
    assert.match(s, /인터넷/);
    net.down = false;
    await d.page.evaluate(() => window.__cloud.syncAll());
    await d.run(5000);
    assert.ok(d.cloud.chart, 'synced once the connection is back');
    assert.match(await status(d.page), /마지막 동기화/);
  } finally { await d.o.browser.close(); }
});

test('a server error: the sync status is one plain sentence, with no status code in brackets', async () => {
  const net = { tokens: ['t'], status: 503 };
  const d = await device(net);
  try {
    await d.run(15000);
    assert.strictEqual(await status(d.page), '동기화하지 못했어요');
  } finally { await d.o.browser.close(); }
});

test('web sign-in refused by the server: a Korean sentence, not its English code', async () => {
  const o = await open({ wait: 1500 });
  const { page } = o;
  try {
    await page.route(/accounts\.google\.com\/gsi/, r => r.fulfill({ status: 200, contentType: 'text/javascript',
      body: 'window.google = { accounts: { id: { initialize: function (c) { window.__gcb = c.callback; }, renderButton: function () {} } } };' }));
    await page.route(/identitytoolkit/, r => r.fulfill({ status: 400, contentType: 'application/json', body: '{"error":{"message":"INVALID_IDP_RESPONSE : The supplied auth credential is malformed"}}' }));
    await page.evaluate(() => window.CF.openSync());
    await page.waitForFunction(() => !!window.__gcb);
    await page.evaluate(() => window.__gcb({ credential: 'x' }));
    await page.waitForTimeout(300);
    assert.strictEqual(await page.$eval('#toast_msg', e => e.textContent), 'Google 로그인에 실패했어요');
  } finally { await o.browser.close(); }
});

test('a first sync that failed (no connection at sign-in) is tried again by the poll', async () => {
  const net = { tokens: ['t'], down: true };
  const d = await device(net);
  try {
    await d.run(15000);                                   // the first sync at start fails
    assert.ok(!d.cloud.chart);
    net.down = false;
    await d.run(35000);                                   // one poll later, with nobody touching anything
    assert.ok(d.cloud.chart, 'the first sync went through');
    assert.match(await status(d.page), /마지막 동기화/);
  } finally { await d.o.browser.close(); }
});

test('the poll does not rebuild the chart settings while nothing was written, and does after an edit', async () => {
  const net = { tokens: ['t'] };
  const d = await device(net);
  try {
    await d.run(15000);                                   // the first sync
    assert.ok(d.cloud.chart);
    await d.page.evaluate(() => { const SD = window.CF.syncData, f = SD.collectSync; window.__collects = 0; SD.collectSync = function () { window.__collects++; return f.apply(this, arguments); }; });
    // a write to a key the sync leaves out (this device's interval, a market-data cache) is no reason either
    await d.page.evaluate(() => { localStorage.setItem('cf.barSpacing', '7'); localStorage.setItem('cf.liq.m.BTCUSDT', '{}'); });
    await d.run(65000);                                   // two polls
    assert.strictEqual(await d.page.evaluate(() => window.__collects), 0, 'nothing rebuilt');
    const before = d.cloud.chart.at;
    await d.page.evaluate(() => window.CF.setInd('boll', !window.CF.ind.boll));
    await d.run(35000);
    assert.ok(await d.page.evaluate(() => window.__collects) >= 1, 'rebuilt after the edit');
    assert.ok(d.cloud.chart.at > before, 'and the edit went up');
    assert.deepStrictEqual(d.o.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await d.o.browser.close(); }
});

test('signed out, no 30 s sync timer runs', async () => {
  const o = await open({ wait: 1500, init: () => {
    window.__polls = 0;
    const si = window.setInterval;
    window.setInterval = function (f, ms) { if (ms === 30000) window.__polls++; return si.apply(this, arguments); };
  } });
  try {
    const polls = await o.page.evaluate(() => window.__polls);
    // 30 s timers of other parts of the page are counted too: signing in adds exactly one more
    await o.page.evaluate(() => { localStorage.setItem('cfauth', JSON.stringify({ uid: 'u1', email: 'a@b.c', refresh: 'r' })); });
    await o.page.reload(); await o.page.waitForTimeout(1500);
    assert.strictEqual(await o.page.evaluate(() => window.__polls), polls + 1, 'one timer more once signed in');
  } finally { await o.browser.close(); }
});

test('settings the cloud already holds (another tab uploaded them) are not uploaded once more', async () => {
  const net = { tokens: ['t'] };
  const d = await device(net);
  try {
    await d.run(15000);
    assert.ok(d.cloud.chart);
    // another tab of this browser changes a setting (the shared storage) and uploads it first
    const doc = await d.page.evaluate(() => {
      const ind = JSON.parse(localStorage.getItem('cf.ind') || '{}'); ind.boll = !ind.boll;
      localStorage.setItem('cf.ind', JSON.stringify(ind));
      const json = JSON.stringify(window.CF.syncData.collectSync());
      return { json, hash: window.__cloud.hashOf(json), now: Date.now() };
    });
    d.cloud.chart = { at: doc.now, hash: doc.hash, json: doc.json };
    const patches = () => net.calls.filter(c => /^PATCH/.test(c)).length, before = patches();
    await d.run(35000);                                   // this tab's poll sees the change
    assert.strictEqual(patches(), before, 'no second upload of the same settings');
    assert.strictEqual(await d.page.evaluate(() => window.__cloud.state.docs.chart.rev), d.cloud.chart.at, 'in step with the cloud');
    assert.deepStrictEqual(d.o.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await d.o.browser.close(); }
});

test('web sign-in: Google\'s library blocked or empty, then loading: one copy, a Korean message, a try again in the button\'s place', async () => {
  const o = await open({ wait: 1500 });
  const { page } = o;
  try {
    let mode = 'empty', loads = 0;
    await page.route(/accounts\.google\.com\/gsi/, r => {
      loads++;
      if (mode === 'blocked') return r.abort('blockedbyclient');
      // a content blocker's stand-in (an empty script), then the real library (a fake that records its calls)
      const body = mode === 'empty' ? '' : 'window.__gis = { init: 0, render: 0 }; window.google = { accounts: { id: { initialize: function () { __gis.init++; }, renderButton: function (el) { __gis.render++; var d = document.createElement("div"); d.className = "gisbtn"; d.textContent = "G"; el.appendChild(d); } } } };';
      return r.fulfill({ status: 200, contentType: 'text/javascript', body });
    });
    const state = () => page.evaluate(() => ({
      scripts: document.querySelectorAll('script[src*="accounts.google.com/gsi"]').length,
      retry: !!document.querySelector('#sheet .gbtn button.reset'), btn: document.querySelectorAll('#sheet .gbtn .gisbtn').length,
      toast: document.getElementById('toast_msg').textContent, gis: window.__gis || null }));
    await page.evaluate(() => window.CF.openSync());
    await page.waitForTimeout(500);
    let s = await state();
    assert.strictEqual(s.retry, true, 'a try again where the button goes');
    assert.strictEqual(s.scripts, 0, 'the empty copy is taken out');
    assert.strictEqual(s.toast, 'Google 로그인을 불러오지 못했어요');
    // opening the sheet twice while the library is blocked: still no copies left over, and no English error
    mode = 'blocked';
    await page.evaluate(() => { window.CF.openSync(); window.CF.openSync(); });
    await page.waitForTimeout(500);
    s = await state();
    assert.strictEqual(s.scripts, 0); assert.strictEqual(s.retry, true);
    assert.strictEqual(loads, 2, 'two openings at once ask for it once');
    mode = 'ok';
    await page.click('#sheet .gbtn button.reset');
    await page.waitForTimeout(500);
    s = await state();
    assert.deepStrictEqual([s.scripts, s.retry, s.btn], [1, false, 1], 'the button');
    await page.evaluate(() => window.CF.openSync());
    await page.waitForTimeout(300);
    s = await state();
    assert.deepStrictEqual(s.gis, { init: 1, render: 2 }, 'set up once, a button for each opening');
    assert.strictEqual(s.scripts, 1);
    assert.deepStrictEqual(o.errors.filter(e => !/ERR_BLOCKED_BY_CLIENT|Failed to load resource/.test(e)), []);
  } finally { await o.browser.close(); }
});

test('two tabs: signed out in one, the other stops syncing and does not sign this browser in again; another account follows too', async () => {
  const o = await open({ wait: 1500, storage: SIGNED_IN });
  const net = [];
  await o.ctx.route(/securetoken|firestore/, r => {
    net.push({ url: r.request().url(), method: r.request().method() });
    // a refresh hands out the refresh token again, as Firebase does: the page stores it
    if (/securetoken/.test(r.request().url())) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id_token: 't', expires_in: '3600', refresh_token: 'r' }) });
    return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
  });
  try {
    const a = o.page, b = await o.ctx.newPage();
    await b.goto(a.url()); await b.waitForTimeout(1500);
    assert.strictEqual(await b.evaluate(() => window.__cloud.session && window.__cloud.session.uid), 'u1');
    await a.evaluate(() => window.CF_CLOUD.rows(() => {})[2].click());           // 로그아웃 in the first tab
    await b.waitForTimeout(300);
    const n = net.length;
    const r = await b.evaluate(() => window.__cloud.syncAll().then(() => 0, () => 0).then(() => ({ session: window.__cloud.session, auth: localStorage.getItem('cfauth') })));
    assert.strictEqual(r.session, null, 'the other tab is signed out too');
    assert.strictEqual(r.auth, null, 'the sign-in is not written back');
    assert.strictEqual(net.length, n, 'no more requests to the account');
    // signed in with another account in the first tab: the other tab uses it
    await a.evaluate(() => localStorage.setItem('cfauth', JSON.stringify({ uid: 'u2', email: 'x@y.z', refresh: 'r2' })));
    await b.waitForTimeout(300);
    assert.strictEqual(await b.evaluate(() => window.__cloud.session && window.__cloud.session.uid), 'u2');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a token refresh still on its way when another tab signs in with another account: its answer is not used for that account', async () => {
  const o = await open({ viewport: { width: 384, height: 800 }, clock: T0, storage: SIGNED_IN });
  const { page } = o;
  const REFRESH = { u1: 'r', u2: 'r2' }, held = [], net = { wrongToken: 0, ok: 0 };
  await page.route(/securetoken|firestore/, r => {
    const url = r.request().url();
    if (/securetoken/.test(url)) {
      const rt = new URLSearchParams(r.request().postData()).get('refresh_token');
      const reply = x => r.fulfill(Object.assign({ contentType: 'application/json' }, x));
      // tokens of the new account run out at once (every sync asks for one); the old account's would last an hour
      if (net.hold === rt) { held.push(reply); return; }
      return reply({ status: 200, body: JSON.stringify({ id_token: 'tok-' + rt, expires_in: '30' }) });
    }
    const uid = decodeURIComponent(url.match(/users\/([^/]+)\//)[1]);
    if ((r.request().headers().authorization || '') !== 'Bearer tok-' + REFRESH[uid]) { net.wrongToken++; return r.fulfill({ status: 403, contentType: 'application/json', body: '{"error":{"code":403}}' }); }
    net.ok++;
    if (r.request().method() === 'PATCH') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ updateTime: new Date(T0).toISOString() }) });
    return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
  });
  const run = async ms => { for (let t = 0; t < ms; t += 5000) { await page.clock.runFor(5000); await page.waitForTimeout(60); } };
  const otherTab = auth => page.evaluate(v => {
    if (v == null) localStorage.removeItem('cfauth'); else localStorage.setItem('cfauth', v);
    window.dispatchEvent(new StorageEvent('storage', { key: 'cfauth', newValue: v, storageArea: localStorage }));
  }, auth);
  try {
    await run(15000);
    assert.ok(net.ok > 0, 'the first sync with the first account');
    for (const answer of [
      { status: 200, body: JSON.stringify({ id_token: 'tok-r', expires_in: '3600' }) },              // a token for the old account
      { status: 400, body: JSON.stringify({ error: { message: 'INVALID_REFRESH_TOKEN' } }) }          // the old account's sign-in is gone
    ]) {
      await otherTab(JSON.stringify({ uid: 'u1', email: 'a@b.c', refresh: 'r' }));
      await page.evaluate(() => window.__cloud.syncAll());
      await run(5000);
      net.hold = 'r';
      page.evaluate(() => window.__cloud.syncAll());              // asks the old account for a new token
      await page.waitForTimeout(300);
      assert.strictEqual(held.length, 1, 'the refresh is on its way');
      await otherTab(JSON.stringify({ uid: 'u2', email: 'x@y.z', refresh: 'r2' }));   // the other tab signs in as u2
      net.hold = null;
      await page.evaluate(() => window.__cloud.syncAll());
      await run(5000);
      held.shift()(answer);                                         // the old account's answer comes back late
      await page.waitForTimeout(300);
      net.wrongToken = 0;
      await page.evaluate(() => { localStorage.setItem('cf.zzEdit', String(Date.now())); return window.__cloud.syncAll(); });
      await run(5000);
      const s = await page.evaluate(() => ({ session: window.__cloud.session, auth: JSON.parse(localStorage.getItem('cfauth')) }));
      assert.strictEqual(s.session && s.session.uid, 'u2', 'still signed in as u2 (' + answer.status + ')');
      assert.strictEqual(s.auth && s.auth.uid, 'u2', 'and so is the browser');
      assert.strictEqual(net.wrongToken, 0, 'no request for u2 with the old account\'s token');
    }
    assert.deepStrictEqual(o.errors.filter(e => !/Failed to load resource|sync/.test(e)), []);
  } finally { await o.browser.close(); }
});

test('the question which copy to keep, still on screen when another tab signs in with another account: it goes, and writes nothing there', async () => {
  const o = await open({ viewport: { width: 384, height: 800 }, clock: T0, storage: SIGNED_IN });
  const { page } = o;
  const docs = { u1: { at: T0 - 864e5, hash: 'other', json: JSON.stringify({ kind: 'coinfloat-settings', v: 1, ls: { zz: 1 }, alerts: [] }) },
    u2: { at: T0 - 864e5, hash: 'other2', json: JSON.stringify({ kind: 'coinfloat-settings', v: 1, ls: { zz: 2 }, alerts: [] }) } };
  const writes = [];
  await page.route(/securetoken|firestore/, r => {
    const url = r.request().url();
    if (/securetoken/.test(url)) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id_token: 't', expires_in: '3600' }) });
    const uid = decodeURIComponent(url.match(/users\/([^/]+)\//)[1]), d = docs[uid];
    if (r.request().method() === 'PATCH') { writes.push(uid); return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); }
    if (!/sync\/chart/.test(url) || !d) return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ fields: { at: { integerValue: String(d.at) }, hash: { stringValue: d.hash }, json: { stringValue: d.json } } }) });
  });
  const run = async ms => { for (let t = 0; t < ms; t += 5000) { await page.clock.runFor(5000); await page.waitForTimeout(60); } };
  const sheet = () => page.evaluate(() => document.getElementById('sheet_bg').classList.contains('show') ? document.getElementById('sheet').innerText : '');
  try {
    await run(10000);
    assert.match(await sheet(), /이 기기 설정 쓰기/, 'the first sync asks which copy to keep');
    const keepMine = await page.evaluate(() => { const b = Array.from(document.querySelectorAll('#sheet .row-opt')).filter(x => /이 기기 설정 쓰기/.test(x.innerText))[0]; window.__keepMine = b; return !!b; });
    assert.ok(keepMine);
    await page.evaluate(v => {                                         // another tab signs in as u2
      localStorage.setItem('cfauth', v);
      window.dispatchEvent(new StorageEvent('storage', { key: 'cfauth', newValue: v, storageArea: localStorage }));
    }, JSON.stringify({ uid: 'u2', email: 'x@y.z', refresh: 'r2' }));
    await page.waitForTimeout(200);
    assert.doesNotMatch(await sheet(), /이 기기 설정 쓰기/, 'the question for the first account is gone');
    await page.evaluate(() => window.__keepMine.click());             // a tap that was on its way
    await run(5000);
    assert.deepStrictEqual(writes, [], 'nothing was written over either account without its own question');
    assert.deepStrictEqual(o.errors.filter(e => !/Failed to load resource|sync/.test(e)), []);
  } finally { await o.browser.close(); }
});

test('another tab signed in with another account and made the first sync: this tab takes its sync state, and does not ask again', async () => {
  const o = await open({ viewport: { width: 384, height: 800 }, clock: T0, storage: SIGNED_IN });
  const { page } = o;
  const u2 = { at: T0 - 864e5, hash: 'other2', json: JSON.stringify({ kind: 'coinfloat-settings', v: 1, ls: { zz: 2 }, alerts: [] }) };
  const writes = [];
  await page.route(/securetoken|firestore/, r => {
    const url = r.request().url();
    if (/securetoken/.test(url)) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id_token: 't', expires_in: '3600' }) });
    const uid = decodeURIComponent(url.match(/users\/([^/]+)\//)[1]);
    if (r.request().method() === 'PATCH') { writes.push(uid); return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); }
    if (uid !== 'u2' || !/sync\/chart/.test(url)) return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ fields: { at: { integerValue: String(u2.at) }, hash: { stringValue: u2.hash }, json: { stringValue: u2.json } }, updateTime: '2026-12-04T09:00:00.000001Z' }) });
  });
  const run = async ms => { for (let t = 0; t < ms; t += 5000) { await page.clock.runFor(5000); await page.waitForTimeout(60); } };
  try {
    await run(10000);
    assert.deepStrictEqual(writes, ['u1'], 'the first sync with u1');
    // the other tab signs in as u2 (this tab hears of it), is asked which copy to keep, and writes its sync state
    await page.evaluate(([v, at]) => {
      localStorage.setItem('cfauth', v);
      window.dispatchEvent(new StorageEvent('storage', { key: 'cfauth', newValue: v, storageArea: localStorage }));
      const hash = window.__cloud.hashOf(JSON.stringify(window.CF.syncData.collectSync()));
      localStorage.setItem('cfsync', JSON.stringify({ uid: 'u2', docs: { chart: { rev: at, hash: hash, ut: '2026-12-04T09:00:00.000001Z' } } }));
    }, [JSON.stringify({ uid: 'u2', email: 'x@y.z', refresh: 'r2' }), u2.at]);
    await run(35000);
    const shown = await page.evaluate(() => document.getElementById('sheet_bg').classList.contains('show') ? document.getElementById('sheet').innerText : '');
    assert.doesNotMatch(shown, /이 기기 설정 쓰기/, 'no second question for a choice made in the other tab');
    assert.strictEqual(await page.evaluate(() => window.__cloud.state && window.__cloud.state.uid), 'u2');
    assert.deepStrictEqual(writes, ['u1'], 'nothing written to u2');
    assert.deepStrictEqual(o.errors.filter(e => !/Failed to load resource|sync/.test(e)), []);
  } finally { await o.browser.close(); }
});

// ---- the question which copy to keep: closed, and a choice that could not be carried out --------------------------------
async function asked(opts) {
  const o = await open({ viewport: { width: 384, height: 800 }, clock: T0, storage: SIGNED_IN });
  const { page } = o;
  const doc = { at: T0 - 864e5, hash: 'other', json: JSON.stringify({ kind: 'coinfloat-settings', v: 1, ls: { zz: 1 }, alerts: [] }) };
  const net = { writes: [], fullDown: 0 };
  await page.route(/securetoken|firestore/, r => {
    const url = r.request().url();
    if (/securetoken/.test(url)) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id_token: 't', expires_in: '3600' }) });
    if (r.request().method() === 'PATCH') { net.writes.push(r.request().postData()); return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); }
    if (!/sync\/chart/.test(url)) return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    // net.fullDown: that many downloads of the whole copy fail on the way (the connection went)
    if (!/mask/.test(url) && net.fullDown > 0) { net.fullDown--; return r.abort('internetdisconnected'); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ fields: { at: { integerValue: String(doc.at) }, hash: { stringValue: doc.hash }, json: { stringValue: doc.json } }, updateTime: '2026-12-04T09:00:00.000001Z' }) });
  });
  const run = async ms => { for (let t = 0; t < ms; t += 5000) { await page.clock.runFor(5000); await page.waitForTimeout(60); } };
  const sheet = () => page.evaluate(() => document.getElementById('sheet_bg').classList.contains('show') ? document.getElementById('sheet').innerText : '');
  const tap = text => page.evaluate(t => Array.from(document.querySelectorAll('#sheet .row-opt')).filter(x => x.innerText.indexOf(t) >= 0)[0].click(), text);
  await run(10000);
  assert.match(await sheet(), /클라우드 설정 쓰기/, 'the first sync asks which copy to keep');
  return { o, page, net, run, sheet, tap };
}

test('"클라우드 설정 쓰기" whose download failed: the choice is finished later, and this device\'s copy never goes over the cloud\'s', async () => {
  const d = await asked();
  try {
    d.net.fullDown = 1;
    await d.tap('클라우드 설정 쓰기');
    await d.page.waitForTimeout(500);
    assert.match(await d.sheet(), /클라우드 설정 쓰기/, 'not done: the question stays');
    await d.page.evaluate(() => window.CF.closeSheet());                   // left for later
    const load = d.page.waitForEvent('load', { timeout: 15000 }).then(() => true, () => false);
    await d.run(35000);                                                     // the poll finishes what was chosen
    assert.ok(await load, 'the cloud copy was applied');
    await d.run(10000);
    assert.strictEqual(await d.page.evaluate(() => localStorage.getItem('cf.zz')), '1', 'the cloud\'s settings are here');
    assert.deepStrictEqual(d.net.writes.filter(w => !/\\"zz\\":1/.test(w)), [], 'nothing without them was written to the cloud');
    assert.deepStrictEqual(d.o.errors.filter(e => !/Failed to load resource|sync|ERR_INTERNET_DISCONNECTED/.test(e)), []);
  } finally { await d.o.browser.close(); }
});

test('the question closed without an answer: a later sign-out in another tab does not close another sheet opened meanwhile', async () => {
  const d = await asked();
  try {
    await d.page.evaluate(() => window.CF.closeSheet());
    await d.page.evaluate(() => { const n = document.createElement('div'); n.textContent = '다른 시트'; window.CF.openSheet('다른 시트', [n]); });
    await d.page.evaluate(() => {                                           // another tab signs out
      localStorage.removeItem('cfauth');
      window.dispatchEvent(new StorageEvent('storage', { key: 'cfauth', newValue: null, storageArea: localStorage }));
    });
    await d.page.waitForTimeout(200);
    assert.match(await d.sheet(), /다른 시트/, 'the sheet the user opened stays');
    assert.deepStrictEqual(d.net.writes, []);
  } finally { await d.o.browser.close(); }
});
