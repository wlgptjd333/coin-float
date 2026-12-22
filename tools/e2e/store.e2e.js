// What the chart keeps on the phone: the trade minutes of a coin whose footprint was turned off are still cleared once
// they are past the 48-hour keep window (they used to stay forever unless the footprint was on at that very moment).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open, NOW } = require('./harness');

function seed(name) {
  return async page => page.evaluate(([name, now]) => new Promise((res, rej) => {
    const r = indexedDB.open(name, name === 'cf_orderflow' ? 2 : 1);
    r.onupgradeneeded = () => { const d = r.result; (name === 'cf_orderflow' ? ['min', 'cov'] : ['min']).forEach(n => { if (!d.objectStoreNames.contains(n)) d.createObjectStore(n); }); };
    r.onsuccess = () => {
      const d = r.result, tx = d.transaction('min', 'readwrite'), st = tx.objectStore('min'), s = Math.floor(now / 1000);
      st.put({ tick: 1, src: {} }, 'SOLUSDT|' + String(s - 72 * 3600));          // three days old
      st.put({ tick: 1, src: {} }, 'SOLUSDT|' + String(s - 3600));               // an hour old
      tx.oncomplete = () => { d.close(); res(); }; tx.onerror = () => rej(tx.error);
    };
    r.onerror = () => rej(r.error);
  }), [name, NOW]);
}
function keys(page, name) {
  return page.evaluate(name => new Promise(res => {
    const r = indexedDB.open(name);
    r.onsuccess = () => { const d = r.result; if (!d.objectStoreNames.contains('min')) { d.close(); return res([]); } const q = d.transaction('min').objectStore('min').getAllKeys(); q.onsuccess = () => { d.close(); res(q.result); }; };
  }), name);
}

test('old trade minutes are cleared even with the footprint and the other exchanges\' CVD off', async () => {
  const o = await open({ app: true, clock: NOW });
  try {
    const { page } = o;
    await seed('cf_orderflow')(page); await seed('cf_xcvd')(page);
    await page.reload();
    await page.waitForTimeout(300);
    await page.evaluate(() => { window.loadSymbol('BTCUSDT', '15m', ''); });
    const on = await page.evaluate(() => ({ fp: !!window.CF.ind.fp, xex: !!window.CF.ind.xex }));
    assert.deepStrictEqual(on, { fp: false, xex: false }, 'both off');
    for (let i = 0; i < 8; i++) { await page.clock.runFor(5000); await page.waitForTimeout(100); }
    const s = Math.floor(NOW / 1000);
    for (const name of ['cf_orderflow', 'cf_xcvd']) {
      const k = await keys(page, name);
      assert.deepStrictEqual(k, ['SOLUSDT|' + String(s - 3600)], name + ': only the fresh minute stays: ' + JSON.stringify(k));
    }
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a phone that never used them gets no trade-minute databases', async () => {
  const o = await open({ app: true, clock: NOW });
  try {
    const { page } = o;
    for (let i = 0; i < 8; i++) { await page.clock.runFor(5000); await page.waitForTimeout(100); }
    const names = await page.evaluate(() => indexedDB.databases().then(l => l.map(x => x.name)));
    assert.ok(!names.includes('cf_orderflow') && !names.includes('cf_xcvd'), JSON.stringify(names));
  } finally { await o.browser.close(); }
});
