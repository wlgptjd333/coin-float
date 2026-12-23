// Settings sync (cloud.js) against a fake Firestore, with the page clock under test control. Run: node --test tools/e2e/
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const T0 = Date.UTC(2026, 11, 5, 9, 0, 0);

// one device signed in; `cloud` is the Firestore of the account. Returns helpers to drive time and the network.
async function device(extra) {
  const cloud = {}, net = { online: true, patches: [] };
  const o = await open(Object.assign({ viewport: { width: 384, height: 800 }, clock: T0 }, extra, { storage: Object.assign({ cfauth: JSON.stringify({ uid: 'u1', email: 'a@b.c', refresh: 'r' }) }, extra && extra.storage) }));
  const { page } = o;
  await page.route(/securetoken|firestore/, r => {
    const url = r.request().url();
    if (!net.online) return r.fulfill({ status: 503, body: '' });
    if (/securetoken/.test(url)) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id_token: 't', expires_in: '3600' }) });
    const name = url.match(/sync\/(\w+)/)[1];
    if (r.request().method() === 'PATCH') {
      const f = JSON.parse(r.request().postData()).fields;
      cloud[name] = { at: +f.at.integerValue, hash: f.hash.stringValue, json: f.json.stringValue };
      net.patches.push(name);
      return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    const d = cloud[name];
    if (!d) return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ fields: { at: { integerValue: String(d.at) }, hash: { stringValue: d.hash }, json: { stringValue: d.json } } }) });
  });
  const run = async ms => { for (let t = 0; t < ms; t += 5000) { await page.clock.runFor(5000); await page.waitForTimeout(60); } };
  // another device saves the chart settings with theme = `theme`, now
  const otherEdit = async theme => {
    const o2 = JSON.parse(cloud.chart.json); o2.ls.theme = theme;
    cloud.chart = { at: await page.evaluate(() => Date.now()), hash: 'other-' + theme, json: JSON.stringify(o2) };
  };
  await run(15000);                                     // the first sync puts this device's settings in the cloud
  assert.ok(cloud.chart, 'first sync uploaded');
  return { o, page, cloud, net, run, otherEdit };
}
const flipBoll = page => page.evaluate(() => window.CF.setInd('boll', !window.CF.ind.boll));
const cloudBoll = cloud => JSON.parse(cloud.chart.json).ls.ind.boll;

test('an old offline edit does not overwrite a newer change from another device, and is not lost to it', async () => {
  const d = await device();
  try {
    d.net.online = false;
    await flipBoll(d.page);                             // edited here while offline
    const mine = await d.page.evaluate(() => window.CF.ind.boll);
    await d.run(240000);                                // polls keep failing for 4 minutes
    await d.otherEdit('nord');                          // then the other device changes something
    await d.run(30000);
    d.net.online = true; d.net.patches.length = 0;
    await d.run(90000);
    assert.strictEqual(JSON.parse(d.cloud.chart.json).ls.theme, 'nord', 'the newer cloud edit stays');
    // a different setting: nothing to decide between, so the offline edit is kept next to it (the whole newer copy used to
    // replace it); the same setting edited on both is in syncmerge.e2e.js
    assert.strictEqual(cloudBoll(d.cloud), mine, 'the older offline edit of another setting kept');
  } finally { await d.o.browser.close(); }
});

test('an offline edit newer than the cloud is uploaded once back online', async () => {
  const d = await device();
  try {
    await d.otherEdit('nord');                          // the other device first
    await d.run(5000);
    d.net.online = false;
    await d.run(5000);
    await flipBoll(d.page);                             // then this device, offline
    const mine = await d.page.evaluate(() => window.CF.ind.boll);
    await d.run(120000);
    d.net.online = true;
    await d.run(90000);
    assert.strictEqual(cloudBoll(d.cloud), mine, 'the newer offline edit reached the cloud');
  } finally { await d.o.browser.close(); }
});

test('관심 종목: the app\'s list and the web\'s ★ favourites are one list across devices', async () => {
  const d = await device({ app: true, storage: { __app: JSON.stringify({ symbols: ['BTCUSDT', 'ETHUSDT'] }), 'cf.web.fav': JSON.stringify(['ETHUSDT', 'HL-XYZ-TSLA']) } });
  const fav = () => JSON.parse(d.cloud.chart.json).ls['web.fav'];
  const app = () => d.page.evaluate(() => JSON.parse(localStorage.getItem('__app')).symbols);
  try {
    await d.run(15000);
    assert.deepStrictEqual(fav(), ['BTCUSDT', 'ETHUSDT', 'HL-XYZ-TSLA'], 'first time: both lists kept, in the cloud');
    assert.deepStrictEqual(await app(), ['BTCUSDT', 'ETHUSDT', 'HL-XYZ-TSLA'], 'and in the app');
    assert.deepStrictEqual(await d.page.evaluate(() => JSON.parse(localStorage.getItem('__app')).hidden), ['HL-XYZ-TSLA']);
    // ★ changed on the web
    const o2 = JSON.parse(d.cloud.chart.json); o2.ls['web.fav'] = ['SOLUSDT', 'BTCUSDT'];
    d.cloud.chart = { at: await d.page.evaluate(() => Date.now()), hash: 'web-fav', json: JSON.stringify(o2) };
    // the phone picks up other devices' changes when the app comes back to the front
    const vis = hidden => d.page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
    await vis(true); await d.run(35000); await vis(false);
    await d.run(30000);
    assert.deepStrictEqual(await app(), ['SOLUSDT', 'BTCUSDT'], 'the app list follows the web');
    assert.deepStrictEqual(await d.page.evaluate(() => JSON.parse(localStorage.getItem('__app')).hidden), ['SOLUSDT'], 'a coin new to the app stays off the floating window');
    // the app's list edited on the phone
    await d.page.evaluate(() => localStorage.setItem('__app', JSON.stringify({ symbols: ['XRPUSDT', 'SOLUSDT'] })));
    await d.run(60000);
    assert.deepStrictEqual(fav(), ['XRPUSDT', 'SOLUSDT'], 'the web favourites follow the app');
  } finally { await d.o.browser.close(); }
});

test('Android Keystore auth migrates legacy cfauth, wipes localStorage, and refreshes natively', async () => {
  const d = await device({
    app: true,
    appBridge: () => {
      let keystore = null;
      window.__ks = { get: () => keystore, refreshes: 0, failInvalid: false, cleared: 0 };
      window.AndroidBridge.authSessionGet = () => keystore ? JSON.stringify({ uid: keystore.uid, email: keystore.email }) : '';
      window.AndroidBridge.authSessionSave = json => {
        const o = JSON.parse(json);
        if (!o.uid || !o.refresh) return '';
        keystore = o;
        return '1';
      };
      window.AndroidBridge.authSessionClear = () => { keystore = null; window.__ks.cleared++; };
      window.AndroidBridge.authRefresh = id => {
        window.__ks.refreshes++;
        Promise.resolve().then(() => {
          if (window.__ks.failInvalid || !keystore) {
            keystore = null;
            window.__authRefreshDone && window.__authRefreshDone(id, false, JSON.stringify({ invalid: true }));
          } else {
            window.__authRefreshDone && window.__authRefreshDone(id, true, JSON.stringify({ id_token: 'native-id-tok', expires_in: 3600 }));
          }
        });
      };
    }
  });
  try {
    const state = await d.page.evaluate(() => ({
      lsCfauth: localStorage.getItem('cfauth'),
      session: window.__cloud.session,
      ks: window.__ks.get(),
      refreshes: window.__ks.refreshes
    }));
    assert.strictEqual(state.lsCfauth, null, 'legacy cfauth must be wiped from localStorage after migration');
    assert.deepStrictEqual(state.session, { uid: 'u1', email: 'a@b.c' }, 'JS session keeps only uid and email');
    assert.strictEqual(state.ks.refresh, 'r', 'refresh token moved into native Keystore');
    assert.ok(state.refreshes >= 1, 'token refresh went through native AndroidBridge.authRefresh');

    // Expire token and simulate revoked refresh token -> must clear Keystore and sign out
    await d.page.evaluate(() => { window.__ks.failInvalid = true; });
    await d.page.clock.fastForward(3600 * 1000);
    await flipBoll(d.page);
    await d.run(35000);
    const after = await d.page.evaluate(() => ({
      session: window.__cloud.session,
      ks: window.__ks.get(),
      cleared: window.__ks.cleared
    }));
    assert.strictEqual(after.session, null, 'invalid native refresh signs out cleanly');
    assert.strictEqual(after.ks, null, 'Keystore cleared on invalid refresh');
    assert.ok(after.cleared >= 1, 'authSessionClear called on forget()');
  } finally { await d.o.browser.close(); }
});

test('app: a token refresh with no connection reads as offline and is asked for once per sync, not once per document', async () => {
  const d = await device({
    app: true,
    appBridge: () => {
      let keystore = null;
      window.__ks = { refreshes: 0, offline: false };
      window.AndroidBridge.authSessionGet = () => keystore ? JSON.stringify({ uid: keystore.uid, email: keystore.email }) : '';
      window.AndroidBridge.authSessionSave = json => { keystore = JSON.parse(json); return '1'; };
      window.AndroidBridge.authSessionClear = () => { keystore = null; };
      window.AndroidBridge.authRefresh = id => {
        window.__ks.refreshes++;
        Promise.resolve().then(() => window.__authRefreshDone(id, !window.__ks.offline, JSON.stringify(window.__ks.offline
          ? { invalid: false, offline: true, error: 'Unable to resolve host' } : { id_token: 'native-id-tok', expires_in: 3600 })));
      };
    }
  });
  const warnings = [];
  d.page.on('console', m => { if (m.type() === 'warning') warnings.push(m.text()); });
  try {
    await d.page.evaluate(() => { window.__ks.offline = true; });
    await d.page.clock.fastForward(3600 * 1000);          // the ID token has run out
    const before = await d.page.evaluate(() => window.__ks.refreshes);
    await d.page.evaluate(() => window.__cloud.syncAll());
    const asked = await d.page.evaluate(() => window.__ks.refreshes) - before;
    assert.strictEqual(asked, 1, 'one refresh, then the other documents are not tried (each asked again before)');
    assert.ok(warnings.some(w => /인터넷에 연결되지 않아/.test(w)), 'the offline wording, as on the web: ' + warnings.join(' | '));
    assert.ok(await d.page.evaluate(() => !!window.__cloud.session), 'still signed in');
  } finally { await d.o.browser.close(); }
});

test('deleting the account waits for an upload on its way, so it cannot bring a deleted document back', async () => {
  const d = await device();
  try {
    // a slow upload: the server takes the chart settings only when the last byte is in, after a DELETE sent meanwhile
    // (an ID token handed out before the deletion is still taken by Firestore until its hour is up)
    let release, gone = false, sending = false;
    const held = new Promise(r => { release = r; });
    await d.page.route(/firestore.*sync\/chart/, async r => {
      if (r.request().method() === 'DELETE') { delete d.cloud.chart; return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); }
      if (r.request().method() !== 'PATCH') return r.fallback();
      sending = true;
      await held;
      d.cloud.chart = { at: 1, hash: 'late', json: r.request().postData() };
      return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await d.page.route(/identitytoolkit.*accounts:delete/, r => { gone = true; return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
    await flipBoll(d.page);
    for (let t = 0; t < 40000 && !sending; t += 5000) await d.run(5000);
    assert.ok(sending, "the poll's upload is on its way");
    await d.page.evaluate(() => window.CF.openSync());
    await d.page.click('#sheet .row-opt:has-text("계정 삭제")');
    await d.page.click('#sheet .row-opt:has-text("계정 삭제")');
    await d.run(3000);
    release();
    await d.run(10000);
    assert.ok(gone, 'the account was deleted');
    assert.strictEqual(d.cloud.chart, undefined, 'no settings left in the cloud');
    assert.strictEqual(await d.page.evaluate(() => window.__cloud.session), null, 'signed out');
  } finally { await d.o.browser.close(); }
});

const J = JSON.stringify;
const OLD = {
  'cf.indProfileInitV129': 'true', 'cf.alertProfileInitV129': 'true',
  'cf.ind': J({ vol: true, macd: true, boll: true }), 'cf.cfg': J({ chart: { theme: 'paper' }, vol: { opacity: 77 } }),
  'cf.indSets': J([{ n: '내 설정 (12/8 저장)', ind: { macd: true }, cfg: {} }, { n: '이전 설정 (백업)', ind: { boll: true }, cfg: {} }]), 'cf.curIndProfile': J('내 설정 (12/8 저장)'),
  'cf.indPrev': J({ n: '직전 설정', ind: { boll: true }, cfg: {} }), 'cf.alertProfiles': J([{ n: '이전 알람 (백업)', allCoins: true, rules: [] }]), 'cf.curAlertProfile': J('내 알람'),
  'cf.dr.BTCUSDT': J([{ id: 1, type: 'hline', a: { time: 1, price: 90000 } }]), 'cf.web.fav': J(['SOLUSDT', 'BTCUSDT']),
  'cf.alertsDev': J({ rules: [{ id: 'x1', symbol: 'ETHUSDT', interval: '1h', kind: 'vol', mult: 9, on: true }], history: [{ ruleId: 'x1', symbol: 'ETHUSDT', interval: '1h', t: 1, at: 1, title: 'old', detail: '' }], enabled: false })
};
const keys = page => page.evaluate(() => { const o = {}; Object.keys(localStorage).forEach(k => { try { o[k] = JSON.parse(localStorage.getItem(k)); } catch (e) { o[k] = localStorage.getItem(k); } }); return o; });

test('새로 시작: profiles, backups, drawings, alerts and their history go, here and in the cloud; watchlist and sign-in stay', async () => {
  const d = await device({ storage: OLD });
  try {
    assert.match(d.cloud.chart.json, /12\/8/, 'the old profile was in the cloud');
    // a newer change from another device must not win over the reset
    await d.otherEdit('nord');
    await d.page.evaluate(() => window.CF.openSync());
    await d.page.click('#sheet .row-opt:has-text("새로 시작")');
    assert.match(await d.page.textContent('#sheet'), /되돌릴 수 없어요/);
    assert.ok((await keys(d.page))['cf.indSets'].length, 'nothing goes before the confirmation');
    await d.page.click('#sheet .row-opt:has-text("새로 시작")');
    await d.page.waitForTimeout(500);
    await d.run(20000);
    const k = await keys(d.page);
    ['cf.indSets', 'cf.indPrev', 'cf.alertProfiles', 'cf.dr.BTCUSDT'].forEach(n => assert.strictEqual(k[n], undefined, n + ' is gone'));
    assert.strictEqual(k['cf.curIndProfile'], '기본');
    assert.ok(!k['cf.ind'].macd && k['cf.ind'].vp && k['cf.ind'].liqmap, 'the indicators of 기본');
    assert.ok(!k['cf.cfg'].vol && !(k['cf.cfg'].chart || {}).theme, 'settings back to the defaults');
    assert.strictEqual(k['cf.alertsDev'].rules.length, 7);
    assert.ok(k['cf.alertsDev'].rules.every(r => r.symbol === 'BTCUSDT'));
    assert.deepStrictEqual(k['cf.alertsDev'].history, []);
    assert.strictEqual(k['cf.alertsDev'].enabled, false, 'all-alerts switch as it was');
    assert.deepStrictEqual(k['cf.web.fav'], ['SOLUSDT', 'BTCUSDT']);
    assert.ok(k.cfauth, 'still signed in');
    assert.doesNotMatch(d.cloud.chart.json, /12\/8|백업|nord|"x1"/, 'the cloud copy was replaced');
    assert.strictEqual(JSON.parse(d.cloud.chart.json).ls.resetAt, k['cf.resetAt']);
  } finally { await d.o.browser.close(); }
});

test('새로 시작 on another device: a page still open here takes it over, even with an edit of its own, and drops its local copies', async () => {
  const d = await device({ storage: OLD });
  try {
    const now = await d.page.evaluate(() => Date.now());
    // what the other device holds after starting over: every one-time conversion done, no saved profiles
    const flags = {}; Object.entries(JSON.parse(d.cloud.chart.json).ls).forEach(([k, v]) => { if (v === true) flags[k] = true; });
    d.cloud.chart = { at: now, hash: 'reset', json: J({ kind: 'coinfloat-settings', v: 1, ls: Object.assign(flags, { resetAt: now, ind: { vol: true, ema: true } }), alerts: [] }) };
    await d.run(5000);
    await flipBoll(d.page);                             // edited here after the reset over there
    await d.run(60000);
    const k = await keys(d.page);
    assert.strictEqual(k['cf.resetAt'], now);
    assert.doesNotMatch(d.cloud.chart.json, /12\/8|백업/, 'the old settings did not come back');
    assert.strictEqual(k['cf.indPrev'], undefined);
    assert.deepStrictEqual(k['cf.alertsDev'].history, []);
  } finally { await d.o.browser.close(); }
});

test('a backup file from an old version: the defaults changed since then reach its settings and profiles at the next start', async () => {
  const o = await open({ wait: 1500 });
  try {
    const file = { kind: 'coinfloat-settings', v: 1, at: '2026-12-01T10:00:00Z', from: 'app', alerts: [],
      ls: { cfg: { liqmap: { count: 6, opacity: 50 }, vol: { opacity: 38 } }, indSets: [{ name: '내 설정', ind: { ma: true }, cfg: { liqmap: { count: 6 }, rsi: { maOn: true } } }] } };
    await Promise.all([o.page.waitForEvent('load'), o.page.evaluate(f => { window.confirm = () => true; window.CF.syncData.importText(JSON.stringify(f)); }, file)]);
    await o.page.waitForTimeout(1500);
    const r = await o.page.evaluate(() => ({ cfg: JSON.parse(localStorage.getItem('cf.cfg')), sets: JSON.parse(localStorage.getItem('cf.indSets')),
      flags: [localStorage.getItem('cf.liqCountV200'), localStorage.getItem('cf.defaultsV200')] }));
    assert.deepStrictEqual(r.cfg.liqmap, { opacity: 50 }, 'the old default count goes (12 now); a value chosen by hand stays');
    assert.ok(!r.cfg.vol || !('opacity' in r.cfg.vol), 'an old default in another setting goes too');
    const mine = r.sets.filter(x => x && x.name === '내 설정')[0];
    assert.ok(mine, 'the profile came in');
    assert.ok(!mine.cfg.liqmap || !('count' in mine.cfg.liqmap), 'in the profile too');
    assert.ok(!mine.cfg.rsi || !('maOn' in mine.cfg.rsi));
    assert.deepStrictEqual(r.flags, ['true', 'true'], 'done once');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});
