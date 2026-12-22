// Settings sync when two devices both changed the settings since they last synced: an alert edited on one device and an
// unrelated setting changed on the other must both survive, whichever came later. The fake Firestore keeps each document's
// updateTime and honours write preconditions (currentDocument.updateTime / exists) the way Firestore does.
// Run: node --test --test-concurrency=1 tools/e2e/syncmerge.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const T0 = Date.UTC(2026, 11, 5, 9, 0, 0);
const J = JSON.stringify;
const RULES = [
  { id: 'r1', symbol: 'BTCUSDT', interval: '15m', kind: 'vol', mult: 3, on: true },
  { id: 'r2', symbol: 'ETHUSDT', interval: '1h', kind: 'vol', mult: 4, on: true }
];
const STORAGE = {
  cfauth: J({ uid: 'u1', email: 'a@b.c', refresh: 'r' }),
  'cf.alertProfileInitV129': 'true',
  'cf.alertsDev': J({ rules: RULES, history: [] })
};

// Firestore's updateTime: the server's clock (here the page's), with a counter in the microseconds so each write differs
let utSeq = 0;
const stamp = ms => new Date(ms).toISOString().replace('Z', String(++utSeq % 1000).padStart(3, '0') + 'Z');

async function device(extra) {
  const cloud = {}, net = { patches: [], refusedWrites: 0, gets: 0, writes: 0 };
  const o = await open(Object.assign({ viewport: { width: 384, height: 800 }, clock: T0 }, extra, { storage: Object.assign({}, STORAGE, extra && extra.storage) }));
  const { page } = o;
  const answer = async (r, url, method) => {
    const name = url.match(/sync\/(\w+)/)[1], q = new URL(url).searchParams, d = cloud[name];
    if (method === 'PATCH') {
      const ut = q.get('currentDocument.updateTime'), ex = q.get('currentDocument.exists');
      net.writes++;
      (net.patchUrls = net.patchUrls || []).push(url);
      // net.plain400: conditional writes answered with a plain 400 (a number: that many; true: all of them)
      if ((ut || ex) && net.plain400) {
        if (typeof net.plain400 === 'number') net.plain400--;
        return r.fulfill({ status: 400, contentType: 'application/json', body: J({ error: { code: 400, status: 'INVALID_ARGUMENT' } }) });
      }
      // net.refuseAll: another device always saves just before this one (every condition fails)
      if ((ut && (!d || d.ut !== ut || net.refuseAll)) || (ex === 'false' && d)) {
        net.refusedWrites++;
        return r.fulfill({ status: d ? 400 : 404, contentType: 'application/json', body: J({ error: { code: 400, status: d ? 'FAILED_PRECONDITION' : 'NOT_FOUND' } }) });
      }
      const f = JSON.parse(r.request().postData()).fields;
      cloud[name] = { at: +f.at.integerValue, hash: f.hash.stringValue, json: f.json.stringValue, ut: stamp(await page.evaluate(() => Date.now())) };
      net.patches.push(name);
      return r.fulfill({ status: 200, contentType: 'application/json', body: J({ fields: { at: f.at }, updateTime: cloud[name].ut }) });
    }
    if (method === 'DELETE') { delete cloud[name]; return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); }
    net.gets++;
    if (net.failGet === name) return r.fulfill({ status: 403, contentType: 'application/json', body: J({ error: { code: 403, status: 'PERMISSION_DENIED' } }) });
    if (!q.has('mask.fieldPaths')) net.fullGets = (net.fullGets || 0) + 1;
    if (!d) return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: J({ fields: { at: { integerValue: String(d.at) }, hash: { stringValue: d.hash }, json: { stringValue: d.json } }, updateTime: d.ut }) });
  };
  await page.route(/securetoken|firestore/, async r => {
    const url = r.request().url(), method = r.request().method();
    if (net.down) return r.fulfill({ status: 503, body: '' });
    if (/securetoken/.test(url)) return r.fulfill({ status: 200, contentType: 'application/json', body: J({ id_token: 't', expires_in: '3600' }) });
    if (net.hold && net.hold(method, url)) { (net.held = net.held || []).push(() => answer(r, url, method)); return; }
    // net.late: the request reaches the cloud now, its answer comes back later (net.lateAnswers)
    if (net.late && net.late(method, url)) {
      const later = { request: () => r.request(), fulfill: x => { (net.lateAnswers = net.lateAnswers || []).push(() => r.fulfill(x)); } };
      return answer(later, url, method);
    }
    return answer(r, url, method);
  });
  const run = async ms => { for (let t = 0; t < ms; t += 5000) { await page.clock.runFor(5000); await page.waitForTimeout(60); } };
  // another device saves the chart settings, changed by fn, now
  const other = async (fn, name) => {
    name = name || 'chart';
    const o2 = JSON.parse(cloud[name].json); fn(o2);
    const at = await page.evaluate(() => Date.now());
    cloud[name] = { at, hash: 'other-' + (++utSeq), json: J(o2), ut: stamp(at) };
  };
  await run(15000);
  assert.ok(cloud.chart, 'first sync uploaded');
  return { o, page, cloud, net, run, other };
}
const flipBoll = page => page.evaluate(() => window.CF.setInd('boll', !window.CF.ind.boll));
const chartDoc = cloud => JSON.parse(cloud.chart.json);
const rule = (doc, id) => doc.alerts.filter(r => r.id === id)[0];
const vis = (page, hidden) => page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
// the web alert screen saves its rules (whole list) where it keeps them
const editRuleHere = (page, id, patch) => page.evaluate(([id, patch]) => {
  const a = JSON.parse(localStorage.getItem('cf.alertsDev'));
  a.rules = a.rules.map(r => r.id === id ? Object.assign({}, r, patch) : r);
  localStorage.setItem('cf.alertsDev', JSON.stringify(a));
}, [id, patch]);
const localRule = (page, id) => page.evaluate(id => JSON.parse(localStorage.getItem('cf.alertsDev')).rules.filter(r => r.id === id)[0], id);
const noErrors = d => assert.deepStrictEqual(d.o.errors.filter(e => !/Failed to load resource|sync/.test(e)), []);

test('an alert edited on another device survives an unrelated setting changed here a little later', async () => {
  const d = await device();
  try {
    await d.other(o => { rule(o, 'r1').mult = 7; });   // the other device edits an alert
    await d.run(5000);
    await flipBoll(d.page);                             // this device changes an indicator a few seconds later
    const mine = await d.page.evaluate(() => window.CF.ind.boll);
    await d.run(60000);
    const c = chartDoc(d.cloud);
    assert.strictEqual(rule(c, 'r1').mult, 7, 'the other device\'s alert edit is still in the cloud');
    assert.strictEqual(c.ls.ind.boll, mine, 'and this device\'s indicator change went up with it');
    assert.strictEqual((await localRule(d.page, 'r1')).mult, 7, 'this device took the alert edit');
    assert.strictEqual(await d.page.evaluate(() => window.CF.ind.boll), mine, 'and kept its own change');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('an alert edited here survives an unrelated setting changed on another device a little later', async () => {
  const d = await device();
  try {
    await editRuleHere(d.page, 'r2', { mult: 9 });
    await d.run(5000);
    await d.other(o => { o.ls.zzOther = 1; });         // the other device saves something unrelated, later
    await d.run(60000);
    const c = chartDoc(d.cloud);
    assert.strictEqual(rule(c, 'r2').mult, 9, 'this device\'s alert edit reached the cloud');
    assert.strictEqual(c.ls.zzOther, 1, 'next to the other device\'s change');
    assert.strictEqual(await d.page.evaluate(() => localStorage.getItem('cf.zzOther')), '1', 'which this device took');
    assert.strictEqual((await localRule(d.page, 'r2')).mult, 9);
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('the upload when the page hides does not overwrite a cloud copy it has not seen', async () => {
  const d = await device();
  try {
    await d.run(30000);                                 // a poll in between: this device is in step
    await d.other(o => { rule(o, 'r1').mult = 7; });   // the other device edits an alert
    await flipBoll(d.page);                             // this device changes an indicator and leaves at once
    const mine = await d.page.evaluate(() => window.CF.ind.boll);
    await vis(d.page, true);
    await d.run(5000);
    assert.strictEqual(rule(chartDoc(d.cloud), 'r1').mult, 7, 'the alert edit was not overwritten by the flush');
    await d.run(35000);
    const back = d.page.waitForEvent('load', { timeout: 10000 }).then(() => true, () => false);
    await vis(d.page, false);                           // back after more than 30 s: the sync joins the two
    await d.run(10000);
    await back;
    await d.run(15000);
    const c = chartDoc(d.cloud);
    assert.strictEqual(rule(c, 'r1').mult, 7);
    assert.strictEqual(c.ls.ind.boll, mine, 'this device\'s change went up once it was back');
    assert.strictEqual(await d.page.evaluate(() => window.CF.ind.boll), mine);
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('the same setting changed on both: the newer edit wins; a value nobody saw being written here is the older one', async () => {
  const d = await device();
  try {
    // edited here while offline (the poll saw it, the upload failed), then the other device changes the same alert later
    d.net.down = true;
    await editRuleHere(d.page, 'r1', { mult: 5 });
    await d.run(35000);
    await d.other(o => { rule(o, 'r1').mult = 8; rule(o, 'r2').mult = 6; });
    d.net.down = false;
    await d.run(60000);
    let c = chartDoc(d.cloud);
    assert.strictEqual(rule(c, 'r1').mult, 8, 'the later edit of the same alert wins');
    assert.strictEqual(rule(c, 'r2').mult, 6);
    assert.strictEqual((await localRule(d.page, 'r1')).mult, 8);
    // a value written here at start-up, before the first check (no sync saw when), then the other device's edit of the
    // same setting: the other device's edit is not overwritten by it
    const reload = d.page.waitForEvent('load', { timeout: 10000 });
    await d.page.reload();
    await reload;
    await d.page.evaluate(() => localStorage.setItem('cf.zzSame', JSON.stringify('mine')));
    await d.other(o => { o.ls.zzSame = 'theirs'; });
    await d.run(30000);
    assert.strictEqual(chartDoc(d.cloud).ls.zzSame, 'theirs', 'the other device\'s edit stays');
    assert.strictEqual(await d.page.evaluate(() => JSON.parse(localStorage.getItem('cf.zzSame'))), 'theirs');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('an edit made here while the cloud copy is on its way is not wiped by applying it', async () => {
  const d = await device();
  try {
    await d.other(o => { o.ls.zzOther = 2; });
    d.net.hold = (m, url) => m === 'GET' && !/mask/.test(url);   // the full copy is slow to come
    await d.page.evaluate(() => { window.__cloud.syncAll(); });
    await d.run(5000);
    assert.strictEqual(d.net.held.length, 1, 'the cloud copy was asked for');
    await flipBoll(d.page);                             // edited here meanwhile
    const mine = await d.page.evaluate(() => window.CF.ind.boll);
    d.net.hold = null;
    await Promise.all(d.net.held.map(f => f().catch(() => {})));
    await d.run(5000);
    assert.strictEqual(await d.page.evaluate(() => window.CF.ind.boll), mine, 'the edit is still here');
    await d.run(60000);
    const c = chartDoc(d.cloud);
    assert.strictEqual(c.ls.ind.boll, mine, 'and went up');
    assert.strictEqual(c.ls.zzOther, 2, 'next to the other device\'s change');
    assert.strictEqual(await d.page.evaluate(() => window.CF.ind.boll), mine);
    assert.strictEqual(await d.page.evaluate(() => localStorage.getItem('cf.zzOther')), '2');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

// the app keeps the alert rules and the floating window's settings outside the page
const appBridge = () => {
  const B = window.AndroidBridge;
  B.alertsGet = () => JSON.stringify({ rules: JSON.parse(localStorage.getItem('__rules') || '[]'), history: [], enabled: true });
  B.alertsPut = a => { localStorage.setItem('__rules', a); return String(JSON.parse(a).length); };
};
test('app: an alert edited on another device and one edited here both survive; the app\'s store gets both', async () => {
  const d = await device({ app: true, appBridge, storage: { __rules: J(RULES), __app: J({ symbols: ['BTCUSDT'], font: 12 }) } });
  const storeRule = id => d.page.evaluate(id => JSON.parse(localStorage.getItem('__rules')).filter(r => r.id === id)[0], id);
  try {
    assert.strictEqual(rule(chartDoc(d.cloud), 'r1').mult, 3, 'the app\'s rules are in the cloud');
    await d.other(o => { rule(o, 'r1').mult = 7; });
    await d.run(5000);
    // edited in the app's alert store a little later
    await d.page.evaluate(() => { const r = JSON.parse(localStorage.getItem('__rules')); r[1].mult = 9; localStorage.setItem('__rules', JSON.stringify(r)); });
    await d.run(60000);
    const c = chartDoc(d.cloud);
    assert.strictEqual(rule(c, 'r1').mult, 7, 'the other device\'s edit');
    assert.strictEqual(rule(c, 'r2').mult, 9, 'and this one');
    assert.strictEqual((await storeRule('r1')).mult, 7, 'the app store took the other device\'s edit');
    assert.strictEqual((await storeRule('r2')).mult, 9, 'and kept its own');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('app: a floating-window change made after another phone\'s change was taken in is still uploaded', async () => {
  const d = await device({ app: true, appBridge, storage: { __rules: J(RULES), __app: J({ symbols: ['BTCUSDT'], font: 12, textColor: '#FFFFFF' }) } });
  const app = () => JSON.parse(d.cloud.app.json);
  try {
    assert.ok(d.cloud.app, 'the app document is in the cloud');
    await d.other(o => { o.font = 20; }, 'app');       // the other phone changes the text size
    await vis(d.page, true); await d.run(35000); await vis(d.page, false);
    await d.run(10000);
    assert.strictEqual(await d.page.evaluate(() => JSON.parse(localStorage.getItem('__app')).font), 20, 'taken in here');
    // then the colour is changed on this phone
    await d.page.evaluate(() => { const a = JSON.parse(localStorage.getItem('__app')); a.textColor = '#FF0000'; localStorage.setItem('__app', JSON.stringify(a)); });
    await d.run(65000);
    assert.strictEqual(app().textColor, '#FF0000', 'the change made here reached the cloud');
    assert.strictEqual(app().font, 20);
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

// ---- edge cases of the join and of the conditional writes ----------------------------------------------------------
const cloudState = page => page.evaluate(() => JSON.parse(JSON.stringify(window.__cloud.state)));
const deleteRuleHere = (page, id) => page.evaluate(id => {
  const a = JSON.parse(localStorage.getItem('cf.alertsDev'));
  a.rules = a.rules.filter(r => r.id !== id);
  localStorage.setItem('cf.alertsDev', JSON.stringify(a));
}, id);

test('a sync state from before conditional writes: the upload when the page hides still does not overwrite another device\'s edit', async () => {
  const d = await device();
  try {
    await d.run(30000);
    // what 1.99.82 and older kept: no version of the cloud copy
    await d.page.evaluate(() => { const st = window.__cloud.state; delete st.docs.chart.ut; delete st.docs.chart.base; localStorage.setItem('cfsync', JSON.stringify(st)); });
    await d.page.evaluate(() => window.__cloud.syncAll());   // the start-up sync: nothing moved on either side
    await d.run(5000);
    assert.ok((await cloudState(d.page)).docs.chart.ut, 'the cloud copy\'s version is known now');
    await d.other(o => { rule(o, 'r1').mult = 7; });        // the other device edits an alert
    await flipBoll(d.page);                                   // this device changes an indicator and leaves at once
    await vis(d.page, true);
    await d.run(5000);
    assert.strictEqual(rule(chartDoc(d.cloud), 'r1').mult, 7, 'the other device\'s edit was not overwritten by the flush');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('a cloud copy this device could not take (storage full) is taken at the next sync, and the next edit here does not overwrite it', async () => {
  const d = await device();
  try {
    await d.run(30000);
    await d.other(o => { o.ls.zzOther = 2; });
    await d.page.evaluate(() => {
      const f = Storage.prototype.setItem;
      window.__full = true;
      Storage.prototype.setItem = function (k) { if (window.__full && k === 'cf.zzOther') throw new DOMException('full', 'QuotaExceededError'); return f.apply(this, arguments); };
    });
    await d.page.evaluate(() => window.__cloud.syncAll());
    await d.run(5000);
    assert.strictEqual(await d.page.evaluate(() => localStorage.getItem('cf.zzOther')), null, 'not taken: the storage is full');
    const st = await d.page.evaluate(() => window.CF_CLOUD.rows(() => {})[1].querySelector('small').textContent);
    assert.match(st, /저장 공간/, 'the status says why, in Korean');
    // still full, and edited here: one more try, not a whole download at every poll
    const f0 = d.net.fullGets || 0;
    await editRuleHere(d.page, 'r2', { mult: 9 });
    await d.run(130000);
    assert.ok((d.net.fullGets || 0) - f0 <= 1, 'downloads while the storage stays full: ' + ((d.net.fullGets || 0) - f0));
    assert.strictEqual(await d.page.evaluate(() => localStorage.getItem('cf.zzOther')), null);
    await d.page.evaluate(() => { window.__full = false; });  // room again (the user deleted some drawings)
    await flipBoll(d.page);
    const mine = await d.page.evaluate(() => window.CF.ind.boll);
    const back = d.page.waitForEvent('load', { timeout: 15000 }).then(() => true, () => false);
    await d.run(35000);
    assert.ok(await back, 'the joined copy was applied');
    await d.run(10000);
    const c = chartDoc(d.cloud);
    assert.strictEqual(c.ls.zzOther, 2, 'the other device\'s change is still in the cloud');
    assert.strictEqual(c.ls.ind.boll, mine, 'next to this device\'s edit');
    assert.strictEqual(await d.page.evaluate(() => localStorage.getItem('cf.zzOther')), '2', 'and was taken here');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('back on the page while the upload made when it hid is still on its way: the cloud is looked at once it ends', async () => {
  const d = await device();
  try {
    await d.run(30000);
    await flipBoll(d.page);
    d.net.late = m => m === 'PATCH';                            // the upload goes through, its answer is slow to come back
    await vis(d.page, true);
    await d.page.waitForTimeout(300);
    assert.ok((d.net.lateAnswers || []).length === 1, 'the upload when the page hid went out');
    d.net.late = null;
    await d.other(o => { o.ls.zzOther = 3; });                 // another device saves while this one is away
    // a phone pauses the page in the background: its clock moves on, its timers do not
    await d.page.clock.setSystemTime(await d.page.evaluate(() => Date.now()) + 40000);
    await vis(d.page, false);                                   // back after 40 s: the sync finds the upload still busy
    await d.page.waitForTimeout(200);
    const load = d.page.waitForEvent('load', { timeout: 15000 }).then(() => true, () => false);
    await Promise.all(d.net.lateAnswers.map(f => f()));
    await d.run(10000);
    assert.ok(await load, 'the other device\'s copy was applied');
    await d.run(5000);
    assert.strictEqual(await d.page.evaluate(() => localStorage.getItem('cf.zzOther')), '3');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('an alert deleted here and edited on another device: the later of the two decides, both ways', async () => {
  const d = await device();
  try {
    // edited there first, deleted here later: it stays deleted
    d.net.down = true;
    await d.other(o => { rule(o, 'r1').mult = 7; });
    await d.run(5000);
    await deleteRuleHere(d.page, 'r1');
    await d.run(35000);                                         // the poll saw the deletion; the upload failed
    d.net.down = false;
    await d.run(60000);
    assert.strictEqual(rule(chartDoc(d.cloud), 'r1'), undefined, 'the later deletion wins');
    assert.strictEqual(await localRule(d.page, 'r1'), undefined);
    assert.ok(rule(chartDoc(d.cloud), 'r2'), 'the other rule is untouched');
    // deleted here first (while offline), edited there later: the edit wins, the rule comes back
    d.net.down = true;
    await deleteRuleHere(d.page, 'r2');
    await d.run(35000);
    await d.other(o => { rule(o, 'r2').mult = 11; });
    d.net.down = false;
    await d.run(60000);
    assert.strictEqual(rule(chartDoc(d.cloud), 'r2').mult, 11, 'the later edit wins');
    assert.strictEqual((await localRule(d.page, 'r2')).mult, 11, 'and is back here');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('another device saves between this one\'s look and its write (an old version writing without conditions): both edits survive', async () => {
  const d = await device();
  try {
    await d.run(30000);
    await editRuleHere(d.page, 'r2', { mult: 9 });
    d.net.hold = m => m === 'PATCH';                           // this device's upload is on its way
    await d.run(35000);
    assert.strictEqual(d.net.held.length, 1);
    d.net.hold = null;
    await d.other(o => { rule(o, 'r1').mult = 7; });          // the other device's whole document lands first
    await Promise.all(d.net.held.map(f => f()));
    await d.run(60000);
    const c = chartDoc(d.cloud);
    assert.ok(d.net.refusedWrites >= 1, 'the write based on the older copy was refused');
    assert.strictEqual(rule(c, 'r1').mult, 7, 'the other device\'s edit');
    assert.strictEqual(rule(c, 'r2').mult, 9, 'and this one');
    assert.strictEqual((await localRule(d.page, 'r1')).mult, 7);
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('writes refused again and again: a few tries a poll, never a loop', async () => {
  const d = await device();
  try {
    await d.run(30000);
    d.net.refuseAll = true;
    const w0 = d.net.writes, g0 = d.net.gets;
    await editRuleHere(d.page, 'r2', { mult: 9 });
    await d.run(150000);                                        // five polls
    const writes = d.net.writes - w0, gets = d.net.gets - g0;
    assert.ok(writes >= 2, 'it kept trying: ' + writes);
    assert.ok(writes <= 10 && gets <= 20, 'at most two writes a poll: ' + writes + ' writes, ' + gets + ' reads');
    d.net.refuseAll = false;
    await d.run(35000);
    assert.strictEqual(rule(chartDoc(d.cloud), 'r2').mult, 9, 'and the edit goes up once the cloud takes it');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('a sync state whose agreed copy is unreadable: the join still keeps an edit from each side', async () => {
  const d = await device();
  try {
    await d.run(30000);
    await d.page.evaluate(() => { const st = window.__cloud.state; st.docs.chart.base = 'garbage'; localStorage.setItem('cfsync', JSON.stringify(st)); });
    await d.other(o => { o.ls.zzOther = 4; });
    await flipBoll(d.page);
    const mine = await d.page.evaluate(() => window.CF.ind.boll);
    await d.run(60000);
    const c = chartDoc(d.cloud);
    assert.strictEqual(c.ls.zzOther, 4);
    assert.strictEqual(c.ls.ind.boll, mine);
    assert.strictEqual(await d.page.evaluate(() => window.CF.ind.boll), mine);
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('"지금 동기화" while another sync is on its way waits for its own sync before saying it is done', async () => {
  const d = await device();
  try {
    await d.run(30000);
    await editRuleHere(d.page, 'r2', { mult: 9 });
    d.net.late = m => m === 'PATCH';
    await d.page.evaluate(() => { window.__cloud.syncAll(); });   // starts; its upload is slow to answer
    await d.page.waitForTimeout(500);
    assert.strictEqual((d.net.lateAnswers || []).length, 1, 'its upload went out');
    d.net.late = null;
    await d.page.evaluate(() => { window.__done = false; window.__cloud.syncAll().then(() => { window.__done = true; }); });
    await d.page.waitForTimeout(300);
    assert.strictEqual(await d.page.evaluate(() => window.__done), false, 'not done while the first is still going');
    const gets = d.net.gets;
    await Promise.all(d.net.lateAnswers.map(f => f()));
    await d.page.waitForFunction(() => window.__done === true, null, { timeout: 5000 });
    assert.ok(d.net.gets > gets, 'its own sync looked at the cloud');
    assert.strictEqual(rule(chartDoc(d.cloud), 'r2').mult, 9);
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

// ---- round 6: interaction bugs ------------------------------------------------------------------------------------
test('a write refused once with a plain 400 goes up all the same, and later writes still name the version they were based on', async () => {
  const d = await device();
  try {
    await d.run(30000);
    d.net.plain400 = 1;                                         // one passing refusal of a conditional write
    await editRuleHere(d.page, 'r2', { mult: 9 });
    await d.run(35000);
    assert.strictEqual(rule(chartDoc(d.cloud), 'r2').mult, 9, 'the edit went up');
    d.net.patchUrls = [];
    await d.other(o => { rule(o, 'r1').mult = 7; });          // another device saves
    await editRuleHere(d.page, 'r2', { mult: 10 });             // this device edits and leaves at once
    await vis(d.page, true);
    await d.run(5000);
    assert.ok(d.net.patchUrls.length >= 1 && d.net.patchUrls.every(u => /currentDocument/.test(u)), 'every write still carries its condition');
    assert.strictEqual(rule(chartDoc(d.cloud), 'r1').mult, 7, 'so the other device\'s edit was not overwritten');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('a server that refuses every write condition with a plain 400: edits still go up', async () => {
  const d = await device();
  try {
    await d.run(30000);
    d.net.plain400 = true;
    await editRuleHere(d.page, 'r2', { mult: 9 });
    await d.run(35000);
    assert.strictEqual(rule(chartDoc(d.cloud), 'r2').mult, 9);
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('app: a document that keeps failing does not stop the chart settings from being synced', async () => {
  const d = await device({ app: true, appBridge, storage: { __rules: J(RULES), __app: J({ symbols: ['BTCUSDT'], font: 12 }) } });
  try {
    assert.ok(d.cloud.app);
    d.net.failGet = 'app';                                      // the floating window's document is refused (403)
    await d.other(o => { o.ls.zzOther = 5; });                 // another device changes a chart setting
    await vis(d.page, true); await d.run(35000);
    const load = d.page.waitForEvent('load', { timeout: 15000 }).then(() => true, () => false);
    await vis(d.page, false);                                   // back after 35 s: the full sync
    await d.run(10000);
    assert.ok(await load, 'the chart settings were taken in');
    await d.run(5000);
    assert.strictEqual(await d.page.evaluate(() => localStorage.getItem('cf.zzOther')), '5');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('an edit made while a sync is on its way, and the page left at once: it goes up once that sync ends', async () => {
  const d = await device();
  try {
    await d.run(30000);
    await editRuleHere(d.page, 'r2', { mult: 9 });
    d.net.hold = m => m === 'PATCH';                           // the poll's upload is slow
    await d.run(15000);                                         // the poll at 60 s (and not the 20 s time limit after it)
    assert.strictEqual((d.net.held || []).length, 1, 'the poll is uploading the first edit');
    d.net.hold = null;
    await editRuleHere(d.page, 'r2', { mult: 11 });             // edited again, and the page hides at once
    await vis(d.page, true);
    await Promise.all(d.net.held.map(f => f()));
    await d.page.waitForTimeout(800);
    assert.strictEqual(rule(chartDoc(d.cloud), 'r2').mult, 11, 'the second edit went up while the page was still hidden');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('a watchlist coin added here and another added on another device before they synced: both stay', async () => {
  const d = await device({ storage: { 'cf.web.fav': J(['BTCUSDT', 'ETHUSDT']) } });
  try {
    await d.run(30000);
    await d.other(o => { o.ls['web.fav'] = ['BTCUSDT', 'ETHUSDT', 'DOGEUSDT']; });   // ★ added there
    await d.page.evaluate(() => localStorage.setItem('cf.web.fav', JSON.stringify(['BTCUSDT', 'ETHUSDT', 'XRPUSDT'])));   // and here, a little later
    const load = d.page.waitForEvent('load', { timeout: 40000 }).then(() => true, () => false);
    await d.run(35000);
    assert.ok(await load, 'the joined copy was applied');
    await d.run(10000);
    assert.deepStrictEqual(chartDoc(d.cloud).ls['web.fav'], ['BTCUSDT', 'ETHUSDT', 'XRPUSDT', 'DOGEUSDT']);
    assert.deepStrictEqual(await d.page.evaluate(() => JSON.parse(localStorage.getItem('cf.web.fav'))), ['BTCUSDT', 'ETHUSDT', 'XRPUSDT', 'DOGEUSDT']);
    noErrors(d);
  } finally { await d.o.browser.close(); }
});

test('a sync on its way while the account is deleted does not write its document back into the emptied account', async () => {
  const d = await device();
  try {
    await d.run(30000);
    await editRuleHere(d.page, 'r2', { mult: 9 });
    d.net.hold = (m, url) => m === 'GET' && /mask/.test(url);   // the poll's look at the cloud is slow to come back
    await d.run(15000);
    assert.strictEqual((d.net.held || []).length, 1, 'the poll is looking at the cloud');
    d.net.hold = null;
    const authDelete = [];
    await d.page.route(/identitytoolkit/, r => { authDelete.push(() => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' })); });
    await d.page.evaluate(() => {
      const tap = t => Array.from(document.querySelectorAll('#sheet .row-opt')).filter(x => x.innerText.indexOf(t) === 0)[0].click();
      window.CF.openSync(); tap('계정 삭제'); tap('계정 삭제');
    });
    await d.page.waitForTimeout(500);
    assert.strictEqual(authDelete.length, 1, 'the documents are deleted and the sign-in is next');
    assert.ok(!d.cloud.chart, 'the chart document is gone');
    await Promise.all(d.net.held.map(f => f()));               // the poll's answer comes back now
    await d.page.waitForTimeout(500);
    await Promise.all(authDelete.map(f => f()));
    await d.page.waitForTimeout(300);
    assert.ok(!d.cloud.chart, 'nothing was written back');
    assert.strictEqual(await d.page.evaluate(() => !!window.__cloud.session), false, 'signed out');
    noErrors(d);
  } finally { await d.o.browser.close(); }
});
