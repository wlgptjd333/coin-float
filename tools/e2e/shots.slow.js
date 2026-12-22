// Screenshots of the settings sheets on a phone-sized page, saved to tools/e2e/shots/ (CI keeps them as an artifact),
// so how the settings look can be checked by eye after a change. Not a pass/fail gate beyond "no page errors".
// Run: node --test --test-concurrency=1 tools/e2e/shots.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { open } = require('./harness');

const OUT = path.join(__dirname, 'shots');
const PHONE = { width: 412, height: 860 };

test('settings screenshots (phone size, light and dark)', async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const scheme of ['dark', 'light']) {
    const { browser, page, errors } = await open({ app: true, iv: '15m', viewport: PHONE, dsf: 2, mobile: true,
      storage: { 'cf.cfg': JSON.stringify({ chart: { theme: scheme === 'dark' ? 'soft' : 'paper' } }) } });
    try {
      const shot = async name => {
        await page.waitForTimeout(350); await page.screenshot({ path: path.join(OUT, scheme + '-' + name + '.png') });
        // in CI also a small JPEG in the log (base64, in lines), for reviewers who can read the log but not the artifact
        if (process.env.CI) {
          const b = (await page.screenshot({ type: 'jpeg', quality: 70, scale: 'css' })).toString('base64'), n = Math.ceil(b.length / 16000);
          for (let i = 0; i < n; i++) console.log('SHOTB64 ' + scheme + '-' + name + ' ' + (i + 1) + '/' + n + ' ' + b.slice(i * 16000, (i + 1) * 16000));
        }
      };
      const sheet = async (key, name) => {
        await page.evaluate(k => window.__cf.openSettings(k), key); await shot(name);
        // the rest of a long sheet, a screen at a time (up to 4 more)
        for (let i = 1; i <= 4; i++) {
          const moved = await page.evaluate(() => { const b = document.querySelector('#sheet'); if (!b) return false; const t = b.scrollTop; b.scrollTop = t + b.clientHeight * 0.85; return b.scrollTop > t; });
          if (!moved) break;
          await shot(name + '-' + i);
        }
        await page.evaluate(() => window.cfBack()); await page.waitForTimeout(200);
      };
      await shot('00-chart');
      await sheet('chart', '01-chart-settings');
      await sheet('trades', '02-big-trades');
      await sheet('dom', '03-dom');
      await sheet('vwap', '04-vwap');
      await page.evaluate(() => {
        const st = { rules: window.__alerts.data().rules.slice(), notif: true, exact: true, liveOk: true, battOk: true, batchMin: 15, liveScreenOff: false, history: [] };
        window.AndroidBridge.alertsGet = () => JSON.stringify(st);
        window.AndroidBridge.alertsPut = a => { st.rules = JSON.parse(a); return 'ok'; };
        window.AndroidBridge.alertsAction = a => { if (/^enabled:/.test(a)) st.enabled = a === 'enabled:1'; };
        window.__alerts.openList();
      });
      await shot('10-alerts');
      // the settings row opens a page of its own
      await page.evaluate(() => { const r = Array.from(document.querySelectorAll('#sheet .row-opt')).find(e => /알람 설정/.test(e.innerText)); if (r) r.click(); });
      await shot('11-alerts-settings');
      // every alert off with the switch at the top, then on again
      await page.evaluate(() => { window.__alerts.openList(); document.querySelector('#sheet > .row-opt').click(); });
      await shot('12-alerts-off');
      await page.evaluate(() => document.querySelector('#sheet > .row-opt').click());
      await page.evaluate(() => { window.__alerts.openList(); Array.from(document.querySelectorAll('#sheet button')).find(b => /알람 추가/.test(b.innerText)).click(); });
      await shot('13-alert-kinds');
      const kinds = [['vol', { interval: '5m', mult: 3, minBody: 0.4 }], ['exh', { interval: '15m', mult: 3, range: 0.8, wick: 0.4 }], ['sc', { interval: '12h' }],
        ['brk', { interval: '4h', len: 50 }], ['div', { interval: '1d' }], ['ind', { interval: '4h', cond: 'bbsq' }]];
      for (const [kind, extra] of kinds) {
        await page.evaluate(([k, x]) => { window.cfBack(); window.__alerts.openForm(null, Object.assign({ kind: k }, x)); }, [kind, extra]);
        await shot('2' + kinds.findIndex(e => e[0] === kind) + '-alert-' + kind);
        await page.evaluate(() => { const f = document.querySelector('#sheet'); if (f) f.scrollTop = f.scrollHeight; });
        await shot('2' + kinds.findIndex(e => e[0] === kind) + '-alert-' + kind + '-bottom');
      }
      assert.deepStrictEqual(errors, []);
    } finally { await browser.close(); }
  }
});
