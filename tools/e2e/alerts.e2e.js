// The 🔔 list: one line per alert, details and settings open on tap, delete lives in the edit form.
// Run: node --test --test-concurrency=1 tools/e2e/alerts.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

test('알람 목록: 한 줄씩, 탭하면 조건 · 편집, 다른 코인 · 기록 · 설정은 접힘, 삭제는 편집 화면 안', async () => {
  const { browser, page, errors } = await open({ app: true, iv: '15m' });
  try {
    // the app keeps rules and history together; the stub keeps them in memory so a toggle or a delete reloads correctly
    await page.evaluate(() => {
      const rules = window.__alerts.data().rules.slice(), t0 = Date.now();
      const st = { rules, notif: true, exact: true, liveOk: true, batchMin: 15,
        history: [0, 1, 2, 3, 4, 5].map(i => ({ symbol: i % 2 ? 'ETHUSDT' : 'BTCUSDT', interval: '4h', title: '거래량 급증 ' + i, detail: 'd', t: t0 - i * 6e5 })) };
      window.AndroidBridge.alertsGet = () => JSON.stringify(st);
      window.AndroidBridge.alertsPut = a => { st.rules = JSON.parse(a); return 'ok'; };
      window.__alertSt = st;
      window.__alerts.openList();
    });
    await page.waitForTimeout(300);
    const top = () => page.evaluate(() => Array.from(document.querySelectorAll('#sheet > *')).map(e => ({ c: e.className, t: e.innerText.replace(/\s+/g, ' ').trim() })));
    let rows = await top();
    const btc = await page.evaluate(() => window.__alertSt.rules.filter(r => r.symbol === 'BTCUSDT').length);
    const eth = await page.evaluate(() => window.__alertSt.rules.filter(r => r.symbol === 'ETHUSDT').length);
    assert.ok(btc > 0 && eth > 0, 'default rules for BTC and ETH: ' + btc + ' / ' + eth);
    // folded: BTC rules + add + ETH line + 3 history + more + settings line, plus titles
    const lines = rows.filter(r => /row-opt|reset/.test(r.c)).length;
    assert.strictEqual(lines, btc + 1 + 1 + 3 + 1 + 1, JSON.stringify(rows, null, 1));
    assert.strictEqual(await page.$$eval('#sheet .row-opt small', s => s.length), 3, 'only the history rows carry a second line');
    assert.strictEqual(await page.$$eval('#sheet .row-opt button[aria-label="삭제"]', s => s.length), 0, 'no delete button in the list');
    assert.ok(!rows.some(r => /직전 \d+봉 평균/.test(r.t)), 'conditions stay folded');

    // tap a rule: its condition and an edit button open under the name
    const name0 = await page.evaluate(() => { const r = document.querySelector('#sheet > .sec + .row-opt'); r.click(); return r.innerText.trim(); });
    await page.waitForTimeout(200);
    const opened = await page.evaluate(() => { const r = document.querySelector('#sheet > .sec + .row-opt'); return { small: !!r.querySelector('small'), ed: !!r.querySelector('.ed') }; });
    assert.deepStrictEqual(opened, { small: true, ed: true }, name0);
    // the switch still toggles without opening the editor
    const on0 = await page.evaluate(() => window.__alertSt.rules.filter(r => r.symbol === 'BTCUSDT')[0].on);
    await page.evaluate(() => document.querySelector('#sheet > .sec + .row-opt .switch').click());
    await page.waitForTimeout(150);
    assert.strictEqual(await page.evaluate(() => window.__alertSt.rules.filter(r => r.symbol === 'BTCUSDT')[0].on), !on0);
    assert.strictEqual(await page.$eval('#sheet h3', h => h.innerText.replace(/[‹✕\n]/g, '').trim()), '알람');

    // edit → delete needs two taps, then back to the list with one rule less
    await page.evaluate(() => document.querySelector('#sheet > .sec + .row-opt .ed').click());
    await page.waitForTimeout(200);
    const del = () => page.evaluate(() => { const b = Array.from(document.querySelectorAll('#sheet button.reset')).filter(x => /삭제/.test(x.innerText))[0]; if (b) b.click(); return !!b; });
    assert.ok(await del(), 'delete button in the edit form');
    await page.waitForTimeout(100);
    assert.strictEqual(await page.evaluate(() => window.__alertSt.rules.length), btc + eth, 'first tap only arms');
    assert.ok(await del());
    await page.waitForTimeout(200);
    assert.strictEqual(await page.evaluate(() => window.__alertSt.rules.length), btc + eth - 1);
    assert.strictEqual(await page.$eval('#sheet h3', h => h.innerText.replace(/[‹✕\n]/g, '').trim()), '알람');

    // other coin: one line, its alerts open under it
    const clickText = t => page.evaluate(t => { const e = Array.from(document.querySelectorAll('#sheet > .row-opt, #sheet > button')).filter(x => x.innerText.indexOf(t) === 0)[0]; if (e) e.click(); return !!e; }, t);
    const count = () => page.evaluate(() => document.querySelectorAll('#sheet > .row-opt, #sheet > button.reset').length);
    const n0 = await count();
    assert.ok(await clickText('ETH'));
    await page.waitForTimeout(200);
    assert.strictEqual(await count(), n0 + eth);
    assert.ok(await clickText('ETH'));
    await page.waitForTimeout(200);
    assert.strictEqual(await count(), n0);

    // history: 3, then more
    assert.ok(await clickText('더 보기'));
    await page.waitForTimeout(200);
    rows = await top();
    assert.ok(rows.some(r => /기록 지우기/.test(r.t)), 'clear after more');
    assert.strictEqual(await count(), n0 + 3, 'six history rows, the more button becomes clear');

    // settings: folded behind one row
    assert.ok(!rows.some(r => /알람 프로필/.test(r.t)));
    assert.ok(await clickText('알람 설정'));
    await page.waitForTimeout(200);
    rows = await top();
    assert.ok(rows.some(r => /알람 프로필/.test(r.t)), 'profiles inside settings');
    assert.ok(rows.some(r => /사용 가이드/.test(r.t)), 'guide inside settings');
    const short = await page.evaluate(() => window.__alertSt.rules.some(r => r.on && /^(1|3|5|15|30)m$|^(1|2)h$/.test(r.interval)));
    if (short) assert.ok(rows.some(r => /화면 꺼졌을 때 알람 확인/.test(r.t)), 'screen-off check interval inside settings');
    await page.evaluate(() => document.querySelector('#sheet .tplb').click());
    await page.waitForTimeout(200);
    assert.strictEqual(await page.$$eval('#sheet .tplmenu .ap small', s => s.length), 0, 'profiles one line each');

    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});
