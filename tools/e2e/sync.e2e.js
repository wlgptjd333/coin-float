// Settings sync (cloud.js) against a fake Firestore, with the page clock under test control. Run: node --test tools/e2e/
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const T0 = Date.UTC(2026, 11, 5, 9, 0, 0);

// one device signed in; `cloud` is the Firestore of the account. Returns helpers to drive time and the network.
async function device() {
  const cloud = {}, net = { online: true, patches: [] };
  const o = await open({ viewport: { width: 384, height: 800 }, clock: T0, storage: { cfauth: JSON.stringify({ uid: 'u1', email: 'a@b.c', refresh: 'r' }) } });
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

test('an old offline edit does not overwrite a newer change from another device', async () => {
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
    assert.notStrictEqual(cloudBoll(d.cloud), mine, 'the older offline edit lost');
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
