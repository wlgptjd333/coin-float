// The 🔔 list: one line per alert, details and settings open on tap, delete lives in the edit form.
// Run: node --test --test-concurrency=1 tools/e2e/alerts.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

test('알람 목록: 맨 위 전체 스위치, 한 줄씩, 탭하면 바로 수정, 다른 코인 · 기록 · 설정은 접힘, 삭제는 편집 화면 안', async () => {
  const { browser, page, errors } = await open({ app: true, iv: '15m' });
  try {
    // the app keeps rules and history together; the stub keeps them in memory so a toggle or a delete reloads correctly
    await page.evaluate(() => {
      const rules = window.__alerts.data().rules.slice(), t0 = Date.now();
      rules.push({ id: 'test-eth-1', symbol: 'ETHUSDT', interval: '4h', kind: 'vol', mult: 4, vlen: 20, minBody: 0.2, up: true, down: true, on: true });
      const st = { rules, notif: true, exact: true, liveOk: true, batchMin: 15,
        history: [0, 1, 2, 3, 4, 5].map(i => ({ symbol: i % 2 ? 'ETHUSDT' : 'BTCUSDT', interval: '4h', title: '거래량 급증 ' + i, detail: 'd', t: t0 - i * 6e5 })) };
      window.AndroidBridge.alertsGet = () => JSON.stringify(st);
      window.AndroidBridge.alertsPut = a => { st.rules = JSON.parse(a); return 'ok'; };
      window.__actions = [];
      window.AndroidBridge.alertsAction = a => { window.__actions.push(a); if (/^enabled:/.test(a)) st.enabled = a === 'enabled:1'; };
      window.__alertSt = st;
      window.__alerts.openList();
    });
    await page.waitForTimeout(300);
    const top = () => page.evaluate(() => Array.from(document.querySelectorAll('#sheet > *')).map(e => ({ c: e.className, t: e.innerText.replace(/\s+/g, ' ').trim() })));
    let rows = await top();
    const btc = await page.evaluate(() => window.__alertSt.rules.filter(r => r.symbol === 'BTCUSDT').length);
    const eth = await page.evaluate(() => window.__alertSt.rules.filter(r => r.symbol === 'ETHUSDT').length);
    assert.ok(btc > 0 && eth > 0, 'default rules for BTC and ETH: ' + btc + ' / ' + eth);
    // folded: the all-alerts switch + BTC rules + add + ETH line + 3 history + more + settings line, plus titles
    const lines = rows.filter(r => /row-opt|reset/.test(r.c)).length;
    assert.strictEqual(lines, 1 + btc + 1 + 1 + 3 + 1 + 1, JSON.stringify(rows, null, 1));
    assert.strictEqual(rows.filter(r => /row-opt/.test(r.c))[0].t, '알람', 'the all-alerts switch comes first');
    assert.strictEqual(await page.$$eval('#sheet .row-opt small', s => s.length), 3, 'only the history rows carry a second line');
    assert.strictEqual(await page.$$eval('#sheet .row-opt button[aria-label="삭제"]', s => s.length), 0, 'no delete button in the list');
    assert.ok(!rows.some(r => /직전 \d+봉 평균/.test(r.t)), 'conditions stay folded');

    // the switch toggles without opening the editor
    const on0 = await page.evaluate(() => window.__alertSt.rules.filter(r => r.symbol === 'BTCUSDT')[0].on);
    await page.evaluate(() => document.querySelector('#sheet > .sec + .row-opt .switch').click());
    await page.waitForTimeout(150);
    assert.strictEqual(await page.evaluate(() => window.__alertSt.rules.filter(r => r.symbol === 'BTCUSDT')[0].on), !on0);
    assert.strictEqual(await page.$eval('#sheet h3', h => h.innerText.replace(/[‹✕\n]/g, '').trim()), '알람');

    // a tap on a rule opens its editor at once; delete needs two taps, then back to the list with one rule less
    await page.evaluate(() => document.querySelector('#sheet > .sec + .row-opt').click());
    await page.waitForTimeout(200);
    assert.strictEqual(await page.$eval('#sheet h3', h => h.innerText.replace(/[‹✕\n]/g, '').trim()), '알람 수정');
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

    // settings: a page of their own, opened at the top (nothing to scroll to)
    assert.ok(!rows.some(r => /알람 프로필/.test(r.t)));
    await page.evaluate(() => { document.getElementById('sheet').scrollTop = 9999; });
    assert.ok(await clickText('알람 설정'));
    await page.waitForTimeout(200);
    assert.strictEqual(await page.$eval('#sheet h3', h => h.innerText.replace(/[‹✕\n]/g, '').trim()), '알람 설정');
    assert.strictEqual(await page.$eval('#sheet', s => s.scrollTop), 0, 'the settings page opens at its top');
    rows = await top();
    assert.ok(rows.some(r => /알람 프로필/.test(r.t)), 'profiles inside settings');
    assert.ok(rows.some(r => /사용 가이드/.test(r.t)), 'guide inside settings');
    const short = await page.evaluate(() => window.__alertSt.rules.some(r => r.on && /^(1|3|5|15|30)m$|^(1|2)h$/.test(r.interval)));
    if (short) assert.ok(rows.some(r => /화면 꺼졌을 때 알람 확인/.test(r.t)), 'screen-off check interval inside settings');
    await page.evaluate(() => document.querySelector('#sheet .tplb').click());
    await page.waitForTimeout(200);
    assert.strictEqual(await page.$$eval('#sheet .tplmenu .ap small', s => s.length), 0, 'profiles one line each');
    assert.strictEqual(await page.$eval('#sheet h3', h => h.innerText.replace(/[‹✕\n]/g, '').trim()), '알람 설정', 'a change stays on the settings page');
    // back to the list
    await page.evaluate(() => document.querySelector('#sheet h3 .back').click());
    await page.waitForTimeout(200);
    assert.strictEqual(await page.$eval('#sheet h3', h => h.innerText.replace(/[‹✕\n]/g, '').trim()), '알람');

    // the all-alerts switch: off, the app hears it and the list shows nothing else; on again, everything is back
    await page.evaluate(() => document.querySelector('#sheet > .row-opt').click());
    await page.waitForTimeout(200);
    assert.deepStrictEqual(await page.evaluate(() => window.__actions.filter(a => /^enabled:/.test(a))), ['enabled:0']);
    rows = await top();
    assert.strictEqual(rows.filter(r => /row-opt|reset/.test(r.c)).length, 1, JSON.stringify(rows));
    assert.ok(!(await page.$eval('#sheet > .row-opt .switch', s => s.classList.contains('on'))));
    assert.ok(!(await page.evaluate(() => document.getElementById('alert_btn').classList.contains('has'))), 'no badge while all are off');
    assert.ok(await page.evaluate(() => document.getElementById('alert_btn').classList.contains('off')), 'the bell is crossed out while all are off');
    await page.evaluate(() => document.querySelector('#sheet > .row-opt').click());
    await page.waitForTimeout(200);
    assert.deepStrictEqual(await page.evaluate(() => window.__actions.filter(a => /^enabled:/.test(a))), ['enabled:0', 'enabled:1']);
    assert.ok((await top()).filter(r => /row-opt|reset/.test(r.c)).length > 3);
    assert.ok(!(await page.evaluate(() => document.getElementById('alert_btn').classList.contains('off'))));

    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

// 1.91.0: one built-in profile. The old defaults' live 5m volume rule becomes the closed-candle 3x + 0.4 % rule, the old 3m
// flush is switched off (not deleted); rules the user changed, other coins and drawn lines stay as they were.
const OLD = [
  { interval: '5m', kind: 'vol', mult: 4, vlen: 20, minBody: 0.2, up: true, down: true, live: true },
  { interval: '3m', kind: 'exh', mult: 2, vlen: 20, range: 1.2, wick: 0.4, up: false, down: true },
  { interval: '15m', kind: 'exh', mult: 3, vlen: 20, range: 0.8, wick: 0.4, up: false, down: true },
  { interval: '4h', kind: 'brk', len: 50, volMult: 1.5, up: true, down: true, emaFilter: true }
];
function oldRules() {
  const out = [];
  ['BTCUSDT', 'ETHUSDT'].forEach(s => OLD.forEach((r, i) => out.push(Object.assign({ id: s + i, symbol: s, on: true }, r))));
  out.push({ id: 'mine', symbol: 'ETHUSDT', interval: '5m', kind: 'vol', mult: 6, minBody: 0.2, live: true, on: true });
  out.push({ id: 'sol', symbol: 'SOLUSDT', interval: '5m', kind: 'vol', mult: 4, minBody: 0.2, live: true, on: true });
  out.push({ id: 'sol3', symbol: 'SOLUSDT', interval: '3m', kind: 'exh', mult: 2, range: 1.2, on: true });
  return out;
}

test('old default alerts: 5m volume becomes 3x + 0.4 % at the close, 3m flush off, the rest stays', async () => {
  const storage = { 'cf.alertsDev': JSON.stringify({ rules: oldRules(), history: [] }), 'cf.alertProfileInitV129': 'true',
    'cf.alertFast139': 'true', 'cf.alertDefaultsV165': 'true', 'cf.curAlertProfile': JSON.stringify('🔥 7년 검증 고승률 · 델타/소진 (7개)') };
  const { browser, page, errors } = await open({ storage });
  try {
    const st = await page.evaluate(() => {
      const d = window.__alerts.data(), by = {};
      d.rules.forEach(r => { by[r.id] = { on: r.on, mult: r.mult, minBody: r.minBody, live: !!r.live }; });
      return { by, n: d.rules.length, flag: localStorage.getItem('cf.alertLeanV191'), prof: localStorage.getItem('cf.curAlertProfile') };
    });
    assert.strictEqual(st.n, 11, 'nothing deleted');
    assert.strictEqual(st.flag, 'true');
    for (const s of ['BTCUSDT', 'ETHUSDT']) {
      assert.deepStrictEqual(st.by[s + '0'], { on: true, mult: 3, minBody: 0.4, live: false }, s + ' 5m volume');
      assert.strictEqual(st.by[s + '1'].on, false, s + ' 3m flush off');
      assert.strictEqual(st.by[s + '2'].on, true, s + ' 15m flush stays');
      assert.strictEqual(st.by[s + '3'].on, true, s + ' 4h breakout stays');
    }
    assert.deepStrictEqual(st.by.mine, { on: true, mult: 6, minBody: 0.2, live: true }, 'a rule the user changed stays');
    assert.strictEqual(st.by.sol.mult, 4, 'other coins stay');
    assert.strictEqual(st.by.sol3.on, true, 'other coins stay');
    assert.strictEqual(JSON.parse(st.prof), '내 알람', 'a removed built-in profile reads as the user\'s own');
    // runs once: switched back on, it stays on
    await page.evaluate(() => { const d = window.__alerts.data(); d.rules.find(r => r.id === 'BTCUSDT1').on = true; localStorage.setItem('cf.alertsDev', JSON.stringify(d)); window.__alerts.load(); });
    assert.strictEqual(await page.evaluate(() => window.__alerts.data().rules.find(r => r.id === 'BTCUSDT1').on), true);
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('a fresh start gets the one built-in profile: 7 BTC rules, 5m at the close, no ETH or 3m', async () => {
  const { browser, page, errors } = await open({});
  try {
    const rs = await page.evaluate(() => window.__alerts.data().rules.map(r => r.symbol + ' ' + r.interval + ' ' + r.kind + (r.live ? ' live' : '') + (r.kind === 'vol' && r.interval === '5m' ? ' ' + r.mult + '/' + r.minBody : '')));
    assert.strictEqual(rs.length, 7, rs.join(', '));
    assert.ok(rs.includes('BTCUSDT 5m vol 3/0.4'), rs.join(', '));
    assert.ok(rs.includes('BTCUSDT 15m exh'), rs.join(', '));
    assert.ok(!rs.some(r => /ETHUSDT| 3m | live/.test(r)), rs.join(', '));
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('1.96 tidy: only ETH alerts that double a BTC one go (with a backup); an ETH alert of one\'s own stays', async () => {
  const storage = { 'cf.alertsDev': JSON.stringify({ rules: oldRules(), history: [] }), 'cf.alertProfileInitV129': 'true',
    'cf.alertFast139': 'true', 'cf.alertDefaultsV165': 'true', 'cf.alertLeanV191': 'true' };
  const { browser, page, errors } = await open({ storage });
  try {
    const r = await page.evaluate(() => ({ eth: window.__alerts.data().rules.filter(x => x.symbol === 'ETHUSDT').map(x => x.id), n: window.__alerts.data().rules.length,
      back: JSON.parse(localStorage['cf.alertProfiles'])[0].rules.length }));
    assert.deepStrictEqual(r, { eth: ['mine'], n: 7, back: 11 }, JSON.stringify(r));
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});
