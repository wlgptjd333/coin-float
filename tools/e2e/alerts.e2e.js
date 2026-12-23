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
      window.CF.alertsStartOver();                         // the app starts empty here; the built-in profile, as 새로 시작 puts it in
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
    assert.strictEqual(await page.$$eval('#sheet .row-opt small', s => s.filter(x => /실시간|봉/.test(x.innerText)).length), btc, 'a rule says its interval under its name');
    assert.strictEqual(await page.$$eval('#sheet .al-hist', s => s.filter(x => /^(BTC|ETH) 4시간 · /.test(x.innerText)).length), 3, 'a fired alert says it in its title');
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
    assert.strictEqual(await page.$eval('#sheet h3', h => h.innerText.replace(/[‹✕\n]/g, '').trim().slice(-3)), ' 알람');
    assert.match(await page.$eval('#sheet .al-say', e => e.innerText), /^BTC .+ 울려요$/);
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

test('app: a warning fixed in the phone\'s settings is gone on return, on the list and on the settings page; another sheet is left alone', async () => {
  const { browser, page, errors } = await open({ app: true, iv: '15m' });
  try {
    await page.evaluate(() => {
      const st = { rules: [], history: [], enabled: true, notif: false, battOk: false, exact: true, liveOk: true, batchMin: 15 };
      window.AndroidBridge.alertsGet = () => JSON.stringify(st);
      window.AndroidBridge.alertsPut = a => { st.rules = JSON.parse(a); return 'ok'; };
      window.__alertSt = st;
      window.__alerts.openList();
    });
    await page.waitForTimeout(200);
    const texts = () => page.evaluate(() => Array.from(document.querySelectorAll('#sheet > *')).map(e => e.innerText.replace(/\s+/g, ' ').trim()));
    const title = () => page.$eval('#sheet h3', h => h.innerText.replace(/[‹✕\n]/g, '').trim());
    // back from the system settings: the page shows again (document.hidden is false in a shown page)
    const back = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const clickText = t => page.evaluate(t => { const e = Array.from(document.querySelectorAll('#sheet > .row-opt, #sheet > button')).filter(x => x.innerText.indexOf(t) === 0)[0]; if (e) e.click(); return !!e; }, t);

    assert.ok((await texts()).some(t => /^알림 꺼짐/.test(t)), 'the warning shows while notifications are off');
    await page.evaluate(() => { window.__alertSt.notif = true; });
    await back(); await page.waitForTimeout(200);
    assert.ok(!(await texts()).some(t => /^알림 꺼짐/.test(t)), 'gone once they are on');
    assert.strictEqual(await title(), '알람');

    assert.ok(await clickText('알람 설정'));
    await page.waitForTimeout(200);
    assert.ok((await texts()).some(t => /^배터리 제한 풀기/.test(t)), 'the battery row shows while the app is restricted');
    await page.evaluate(() => { window.__alertSt.battOk = true; });
    await back(); await page.waitForTimeout(200);
    assert.ok(!(await texts()).some(t => /배터리 제한 풀기/.test(t)), 'gone once the restriction is lifted');
    assert.strictEqual(await title(), '알람 설정', 'still on the settings page');

    // another sheet opened from the list stays as it is
    await page.evaluate(() => document.querySelector('#sheet h3 .back').click());
    await page.waitForTimeout(200);
    assert.ok(await clickText('＋ 알람 추가'));
    await page.waitForTimeout(200);
    await page.evaluate(() => { window.__alertSt.notif = false; });
    await back(); await page.waitForTimeout(200);
    assert.strictEqual(await title(), '알람 추가');
    // and a closed sheet is not opened again
    await page.evaluate(() => document.querySelector('#sheet .x').click());
    await page.waitForTimeout(400);
    await back(); await page.waitForTimeout(200);
    assert.ok(!(await page.evaluate(() => document.getElementById('sheet_bg').classList.contains('show'))));
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('saved alerts load as they are; a profile name that no longer exists reads as the user\'s own', async () => {
  const rules = [{ id: 'a', symbol: 'BTCUSDT', interval: '5m', kind: 'vol', mult: 4, minBody: 0.2, live: true, on: true },
    { id: 'b', symbol: 'ETHUSDT', interval: '3m', kind: 'exh', mult: 2, range: 1.2, on: true }];
  const storage = { 'cf.alertsDev': JSON.stringify({ rules, history: [] }), 'cf.alertProfileInitV129': 'true',
    'cf.curAlertProfile': JSON.stringify('🔥 7년 검증 고승률 · 델타/소진 (7개)') };
  const { browser, page, errors } = await open({ storage });
  try {
    const st = await page.evaluate(() => ({ rules: window.__alerts.data().rules, prof: localStorage.getItem('cf.curAlertProfile') }));
    assert.deepStrictEqual(st.rules.map(r => [r.id, r.on, r.mult, !!r.live]), [['a', true, 4, true], ['b', true, 2, false]]);
    assert.strictEqual(JSON.parse(st.prof), '내 알람');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('a fresh start gets the one built-in profile: 8 BTC rules, 5m at the close, no ETH or 3m', async () => {
  const { browser, page, errors } = await open({});
  try {
    const rs = await page.evaluate(() => window.__alerts.data().rules.map(r => r.symbol + ' ' + r.interval + ' ' + r.kind + (r.live ? ' live' : '') + (r.kind === 'vol' && r.interval === '5m' ? ' ' + r.mult + '/' + r.minBody : '')));
    assert.strictEqual(rs.length, 8, rs.join(', '));
    assert.ok(rs.includes('BTCUSDT 5m vol 3/0.4'), rs.join(', '));
    assert.ok(rs.includes('BTCUSDT 15m move'), rs.join(', '));
    assert.ok(rs.includes('BTCUSDT 15m exh'), rs.join(', '));
    assert.ok(!rs.some(r => /ETHUSDT| 3m | live/.test(r)), rs.join(', '));
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('app: an empty list restored onto a new phone (all deleted, no web storage) stays empty', async () => {
  // the harness bridge answers rules [] when it has none, and this page has no alertProfileInitV129
  const { browser, page, errors } = await open({ app: true, iv: '15m' });
  try {
    const st = await page.evaluate(() => ({ puts: window.__bridgeCalls.filter(c => c[0] === 'alertsPut').length, n: window.__alerts.data().rules.length, flag: localStorage.getItem('cf.alertProfileInitV129') }));
    assert.strictEqual(st.puts, 0, 'no defaults written to the app');
    assert.strictEqual(st.n, 0);
    assert.strictEqual(st.flag, 'true', 'the first-run flag is still set');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

// ---- the browser's own watcher -------------------------------------------------------------------------------------------
const FLAGS = { 'cf.alertProfileInitV129': 'true' };
const RULE = { id: 'v', symbol: 'ETHUSDT', interval: '5m', kind: 'vol', mult: 3, vlen: 20, minBody: 0, up: true, down: true, on: true, live: false };
// 5m candles of 10 each up to the real clock; `spikes` (candles back from the newest closed one) trade 80
function spiky(spikes) {
  return (q, base) => {
    const iv = q.interval === '5m' ? 3e5 : 9e5, cur = Math.floor(Date.now() / iv) * iv, out = [];
    for (let i = 500; i >= 0; i--) {
      const t = cur - i * iv, v = q.interval === '5m' && spikes.includes(i - 1) ? 80 : 10;
      out.push([t, String(base), String(base * 1.003), String(base * 0.999), String(base * 1.002), String(v), t + iv - 1, '1', 10, String(v / 2), '1', '0']);
    }
    return out;
  };
}

// A test that would run across a 5-minute close starts after it instead, and past WEB_SETTLE (2.5 s): a check in the
// settle window still takes the candle before as the newest closed one, so nothing rang until the next check (20 s),
// after the test's 5 s wait. One second after the close failed whenever a run started in the last 15 s of a candle.
const AFTER_CLOSE = 4000;
// counts the page's 5-minute ETH candle requests and when each answered (for a failure message)
const KLINE_ASKS = `;(() => { window.__klineAsks = []; const f = window.fetch; window.fetch = function (u) {
  const p = f.apply(this, arguments);
  if (/klines\\?symbol=ETHUSDT&interval=5m/.test(String(u))) { const e = { at: Date.now() }; window.__klineAsks.push(e); p.then(r => { e.ok = r.ok; e.done = Date.now(); }, () => { e.failed = Date.now(); }); }
  return p;
}; })()`;

test('browser: alerts of a closed tab are listed quietly, only the newest candle speaks up; prices fit the coin', async () => {
  const iv = 3e5, cur = Math.floor(Date.now() / iv) * iv;
  if (cur + iv - Date.now() < 15000) await new Promise(r => setTimeout(r, cur + iv - Date.now() + AFTER_CLOSE));     // not across a close
  const now = Math.floor(Date.now() / iv) * iv;
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [RULE], history: [], enabled: true, seen: { v: now - 30 * iv }, fired: [] }) }, FLAGS);
  const { browser, page, errors } = await open({ storage, klines: spiky([0, 22]) });
  try {
    await page.waitForFunction(() => window.__alerts.data().history.length >= 2);
    const st = await page.evaluate(() => ({ h: window.__alerts.data().history, seen: JSON.parse(localStorage['cf.alertsDev']).seen, tick: document.getElementById('at_body').innerText }));
    assert.deepStrictEqual(st.h.map(e => (now - e.t) / iv), [1, 23], 'newest first, each at its own candle');
    assert.strictEqual(st.h[1].at, st.h[1].t + iv, 'a missed one is dated at its close');
    assert.strictEqual(st.h[0].title, '거래량 8.0배');
    assert.strictEqual(st.h[0].brief, '+0.20% · 3,106.2');
    assert.strictEqual(st.seen.v, now - iv);
    assert.match(st.tick, /ETH 5분 · 거래량 8.0배/);
    // a reload does not fire them again
    await page.reload(); await page.waitForTimeout(1500);
    await page.evaluate(() => window.__alerts.check()); await page.waitForTimeout(400);
    assert.strictEqual(await page.evaluate(() => window.__alerts.data().history.length), 2);

    // a tap in the list goes to that coin, interval and candle in one go
    await page.evaluate(() => { window.__alerts.openList(); Array.from(document.querySelectorAll('#sheet .row-opt')).filter(r => /거래량 8.0배/.test(r.innerText))[1].click(); });
    await page.waitForFunction(() => window.CF.symbol() === 'ETHUSDT' && window.CF.interval() === '5m' && window.CF.candles().length > 100);
    await page.waitForTimeout(800);
    const pos = await page.evaluate(t => { const r = window.CF.chart.timeScale().getVisibleLogicalRange(); return { i: window.CF.indexOfTime(t / 1000), from: r.from, to: r.to }; }, now - 23 * iv);
    assert.ok(pos.i > 0 && Math.abs(pos.to - 12 - pos.i) < 1.5, JSON.stringify(pos));
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: a computer clock that runs fast does not check the candle that is still forming', async () => {
  const iv = 3e5;
  // the page's clock is 5 s past the next close; the exchange (the mock) still has that candle forming, with a spike on it
  const real = Date.now(), cur = Math.floor(real / iv) * iv, off = cur + iv + 5000 - real;
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [RULE], history: [], enabled: true, seen: { v: cur - iv }, fired: [] }) }, FLAGS);
  const { browser, page, errors } = await open({ storage, klines: spiky([-1]), init: `(() => { const n = Date.now; Date.now = () => n() + ${off}; })()` });
  try {
    await page.evaluate(() => window.__alerts.check()); await page.waitForTimeout(1500);
    assert.deepStrictEqual(await page.evaluate(() => window.__alerts.data().history), [], 'nothing booked for the forming candle');
    assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage['cf.alertsDev']).seen.v), cur - iv, 'and it is not marked seen');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: a download that never answers does not stop the checks', async () => {
  const iv = 3e5, cur = Math.floor(Date.now() / iv) * iv;
  if (cur + iv - Date.now() < 25000) await new Promise(r => setTimeout(r, cur + iv - Date.now() + 3000));     // not across a close
  const now = Math.floor(Date.now() / iv) * iv;
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [RULE], history: [], enabled: true, seen: { v: now - 3 * iv }, fired: [] }) }, FLAGS);
  let first = true;
  const latency = url => { if (/klines/.test(url) && /ETHUSDT/.test(url) && /interval=5m/.test(url) && first) { first = false; return 20000; } return 0; };
  const { browser, page, errors } = await open({ storage, klines: spiky([0]), latency });
  try {
    await page.waitForTimeout(9000);                                 // the stuck download gives up after 8 s
    await page.evaluate(() => window.__alerts.check());
    await page.waitForFunction(() => window.__alerts.data().history.length >= 1, null, { timeout: 5000 });
    assert.strictEqual(await page.evaluate(() => (Date.now() - window.__alerts.data().history[0].t) < 2 * 3e5), true);
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: with two tabs open only one watches, and the other takes over when it closes', async () => {
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [Object.assign({}, RULE, { live: true })], history: [], enabled: true, seen: {}, fired: [] }) }, FLAGS);
  let socks = 0;
  const { browser, page, errors } = await open({ storage, klines: spiky([]), ws: ws => { if (/ethusdt@kline_5m/.test(ws.url())) socks++; } });
  try {
    const p2 = await page.context().newPage();
    await p2.goto(page.url()); await p2.waitForTimeout(2500);
    assert.deepStrictEqual([await page.evaluate(() => window.__alerts.leader()), await p2.evaluate(() => window.__alerts.leader())], [true, false]);
    assert.strictEqual(socks, 1, 'one real-time socket for both tabs');
    await page.close();
    await p2.waitForFunction(() => window.__alerts.leader(), null, { timeout: 5000 });
    await p2.waitForTimeout(1500);
    assert.strictEqual(socks, 2, 'the tab that took over opened its own');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: after a gap a real-time alert waits for the new history instead of checking against the old one', async () => {
  const iv = 3e5;
  if (iv - Date.now() % iv < 20000) await new Promise(r => setTimeout(r, iv - Date.now() % iv + 1000));
  const cur = Math.floor(Date.now() / iv) * iv; let sock = null, phase = 0;
  // first the history of a computer that slept: quiet candles ending three candles ago; the reload is busy candles, slow
  const klines = (q, base) => {
    const end = phase ? cur : cur - 2 * iv, v = phase ? 100 : 10, out = [];
    for (let t = end - 300 * iv; t <= end; t += iv) out.push([t, String(base), String(base * 1.003), String(base * 0.999), String(base * 1.002), String(v), t + iv - 1, '1', 10, String(v / 2), '1', '0']);
    return out;
  };
  const latency = url => (phase && /klines/.test(url) && /ETHUSDT/.test(url) ? 15000 : 0);
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [Object.assign({}, RULE, { live: true })], history: [], enabled: true, seen: {}, fired: [] }) }, FLAGS);
  const { browser, page, errors } = await open({ storage, klines, latency, ws: ws => { if (/ethusdt@kline_5m/.test(ws.url())) sock = ws; } });
  try {
    phase = 1;
    const send = () => sock.send(JSON.stringify({ stream: 'ethusdt@kline_5m', data: { e: 'kline', s: 'ETHUSDT', k: { t: cur, i: '5m', o: '3100', h: '3115', l: '3099', c: '3110', v: '80', V: '40', x: false } } }));
    for (let i = 0; i < 4; i++) { send(); await page.waitForTimeout(800); }
    assert.strictEqual(await page.evaluate(() => window.__alerts.data().history.length), 0, '8x the old quiet volume is no alert while the new history loads');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: a socket that the server keeps closing is reconnected less and less often', async () => {
  let n = 0;
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [Object.assign({}, RULE, { live: true })], history: [], enabled: true, seen: {}, fired: [] }) }, FLAGS);
  const { browser, page, errors } = await open({ storage, klines: spiky([]), ws: ws => {
    if (!/ethusdt@kline_5m/.test(ws.url())) return;
    n++;
    setTimeout(() => { try { ws.send(JSON.stringify({ stream: 'ethusdt@kline_5m', data: { e: 'kline', s: 'ETHUSDT', k: { t: Math.floor(Date.now() / 3e5) * 3e5, i: '5m', o: '1', h: '1', l: '1', c: '1', v: '1', V: '1', x: false } } })); ws.close(); } catch (e) { /* gone */ } }, 200);
  } });
  try {
    await page.waitForTimeout(20000);
    assert.ok(n <= 4, 'connections in 20 s: ' + n);
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: after a sleep the candle seen before it is not kept as closed; the history is asked for', async () => {
  const iv = 3e5;
  if (iv - Date.now() % iv < 25000) await new Promise(r => setTimeout(r, iv - Date.now() % iv + 1000));
  const cur = Math.floor(Date.now() / iv) * iv; let sock = null, loads = 0;
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [Object.assign({}, RULE, { live: true })], history: [], enabled: true, seen: {}, fired: [] }) }, FLAGS);
  const { browser, page, errors } = await open({ storage, klines: spiky([]), ws: ws => { if (/ethusdt@kline_5m/.test(ws.url())) sock = ws; } });
  page.on('request', r => { if (/klines/.test(r.url()) && /ETHUSDT/.test(r.url()) && /interval=5m/.test(r.url())) loads++; });
  try {
    const frame = t => sock.send(JSON.stringify({ stream: 'ethusdt@kline_5m', data: { e: 'kline', s: 'ETHUSDT', k: { t, i: '5m', o: '3100', h: '3101', l: '3099', c: '3100', v: '1', V: '1', x: false } } }));
    frame(cur); await page.waitForTimeout(11000);                   // then nothing for 11 s: the computer slept
    const before = loads;
    frame(cur + iv); await page.waitForTimeout(1500);               // the next candle, its close frame never seen
    assert.ok(loads > before, 'the history is asked for again');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('알람 추가: 종류를 고르면 문장과 함께 열리고, 고른 대로 문장이 바뀌고, 저장됨', async () => {
  const { browser, page, errors } = await open({ viewport: { width: 360, height: 780 }, storage: Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [], history: [], enabled: true, seen: {}, fired: [] }) }, FLAGS) });
  try {
    const press = t => page.evaluate(t => { const e = [...document.querySelectorAll('#sheet button, #sheet .row-opt')].find(x => x.innerText.trim().indexOf(t) === 0); if (!e) throw new Error('no ' + t); e.click(); }, t);
    const say = () => page.$eval('#sheet .al-say', e => e.innerText);
    await page.evaluate(() => window.__alerts.openList());
    await press('＋ 알람 추가');
    const kinds = await page.$$eval('#sheet .row-opt .rt', r => r.map(e => e.firstChild.textContent));
    assert.strictEqual(kinds.length, 8);
    for (const k of kinds) {
      await press(k);
      assert.strictEqual(await page.$eval('#sheet h3', h => h.innerText.replace(/[‹✕\n]/g, '').trim()), k + ' 알람');
      assert.match(await say(), /^BTC .+ 울려요$/);
      if (await page.$('#sheet .advb')) await press('세부 설정');
      assert.ok(await page.$eval('#sheet', e => e.scrollWidth <= e.clientWidth + 1), k + ' fits the phone');
      assert.ok(!/undefined|NaN/.test(await page.$eval('#sheet', e => e.innerText)), k);
      await page.evaluate(() => document.querySelector('#sheet h3 .back').click());                 // back to the kinds
    }
    await press('가격 변동');
    assert.strictEqual(await say(), 'BTC 15분봉에서 1% 넘게 오르거나 내리면 울려요');
    await press('2%'); await press('하락');
    assert.strictEqual(await say(), 'BTC 15분봉에서 2% 넘게 내리면 울려요');
    await page.evaluate(() => document.querySelector('#sheet h3 .back').click());
    await press('거래량'); await press('더 보기'); await press('30분'); await press('5배'); await press('오르는 봉');
    assert.strictEqual(await say(), 'BTC 30분봉에서 오르는 봉의 거래량이 평소의 5배를 넘으면 울려요');
    await press('알람 켜기');
    const r = await page.evaluate(() => window.__alerts.data().rules);
    assert.deepStrictEqual(r.map(x => [x.kind, x.interval, x.mult, x.up, x.down, x.on]), [['vol', '30m', 5, true, false, true]]);
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('알람 편집: 직접 입력한 값은 칸을 떠나면 저장된 값(범위 안)으로 보이고, 위 단계 버튼도 따라감', async () => {
  const bb = Object.assign({}, RULE, { id: 'b', kind: 'ind', cond: 'bbsq', len: 20, bbm: 2 });
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [RULE, bb], history: [], enabled: true, seen: {}, fired: [] }) }, FLAGS);
  const { browser, page, errors } = await open({ storage });
  try {
    const press = t => page.evaluate(t => { const e = [...document.querySelectorAll('#sheet button, #sheet .row-opt')].find(x => x.innerText.trim().indexOf(t) === 0); if (!e) throw new Error('no ' + t); e.click(); }, t);
    // typing fires input on each key; leaving the box fires change
    const type = (label, v, leave) => page.evaluate(([label, v, leave]) => {
      const f = [...document.querySelectorAll('#sheet .fld')].find(x => x.querySelector('.top span').firstChild.textContent.trim() === label);
      const inp = f.querySelector('input'); inp.value = v; inp.dispatchEvent(new Event('input'));
      if (leave) inp.dispatchEvent(new Event('change'));
      return inp.value;
    }, [label, v, leave]);
    const lit = label => page.evaluate(label => {
      const f = [...document.querySelectorAll('#sheet .fld')].find(x => x.querySelector('.top span').firstChild.textContent.trim() === label);
      const b = f.querySelector('.seg button.on'); return b ? b.innerText : null;
    }, label);

    await page.evaluate(() => window.__alerts.openForm(window.__alerts.data().rules.filter(r => r.id === 'v')[0]));
    await press('세부 설정');
    assert.strictEqual(await lit('평소 거래량의'), '3배');
    assert.strictEqual(await type('배수 직접 입력', '99', false), '99', 'the box is left alone while typing');
    assert.strictEqual(await type('배수 직접 입력', '99', true), '50', 'the kept value, clamped to 50, once the box is left');
    assert.strictEqual(await lit('평소 거래량의'), '50');
    assert.match(await page.$eval('#sheet .al-say', e => e.innerText), /평소의 50배/);
    assert.strictEqual(await type('배수 직접 입력', '4', true), '4');
    assert.strictEqual(await lit('평소 거래량의'), '4배', 'the preset that matches lights up');
    assert.strictEqual(await type('배수 직접 입력', '', true), '4', 'an empty box shows the kept value again');
    assert.strictEqual(await type('배수 직접 입력', '0.5', true), '1.2');
    await type('배수 직접 입력', '5', true);
    assert.strictEqual(await lit('평소 거래량의'), '5배');
    await press('저장');
    assert.strictEqual(await page.evaluate(() => window.__alerts.data().rules.filter(r => r.id === 'v')[0].mult), 5);

    await page.evaluate(() => window.__alerts.openForm(window.__alerts.data().rules.filter(r => r.id === 'b')[0]));
    await press('세부 설정');
    assert.strictEqual(await type('기간', '300', true), '200');
    assert.strictEqual(await type('기간', '2.6', true), '3', 'whole candles');
    await press('저장');
    assert.strictEqual(await page.evaluate(() => window.__alerts.data().rules.filter(r => r.id === 'b')[0].len), 3);
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: a real-time alert rings on the forming candle, once', async () => {
  const iv = 3e5; let sock = null;
  if (iv - Date.now() % iv < 15000) await new Promise(r => setTimeout(r, iv - Date.now() % iv + 1000));
  const cur = Math.floor(Date.now() / iv) * iv;
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [Object.assign({}, RULE, { live: true, once: true })], history: [], enabled: true }) }, FLAGS);
  const { browser, page, errors } = await open({ storage, klines: spiky([]), ws: ws => { if (/ethusdt@kline_5m/.test(ws.url())) sock = ws; } });
  try {
    assert.ok(sock, 'one socket for the real-time rule');
    const send = v => sock.send(JSON.stringify({ stream: 'ethusdt@kline_5m', data: { e: 'kline', s: 'ETHUSDT', k: { t: cur, i: '5m', o: '3100', h: '3115', l: '3099', c: '3110', v: String(v), V: '20', x: false } } }));
    send(12); await page.waitForTimeout(900);
    assert.strictEqual(await page.evaluate(() => window.__alerts.data().history.length), 0, 'not enough volume yet');
    send(45); await page.waitForTimeout(900); send(50); await page.waitForTimeout(900);
    const st = await page.evaluate(() => { const d = window.__alerts.data(); return { h: d.history, on: d.rules[0].on }; });
    assert.strictEqual(st.h.length, 1);
    assert.strictEqual(st.h[0].live, true);
    assert.strictEqual(st.h[0].title, '거래량 4.5배');
    assert.strictEqual(st.on, false, 'a one-shot alert is off afterwards');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: a change made in another tab is not overwritten', async () => {
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [RULE, Object.assign({}, RULE, { id: 'w', interval: '1h' })], history: [], enabled: true }) }, FLAGS);
  const { browser, page, errors } = await open({ storage });
  try {
    const ids = await page.evaluate(() => {
      window.__alerts.openForm(window.__alerts.data().rules[0]);
      const d = JSON.parse(localStorage['cf.alertsDev']); d.rules = d.rules.filter(r => r.id !== 'w'); d.rules.push(Object.assign({}, d.rules[0], { id: 'other', interval: '4h' })); localStorage['cf.alertsDev'] = JSON.stringify(d);
      document.querySelector('#sheet .ok').click();
      return JSON.parse(localStorage['cf.alertsDev']).rules.map(r => r.id);
    });
    assert.deepStrictEqual(ids, ['v', 'other']);
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: an exchange that keeps closing its socket is retried on its own; the other socket stays open', async () => {
  let bn = 0, hl = 0;
  const rules = [Object.assign({}, RULE, { live: true }), Object.assign({}, RULE, { id: 'h', symbol: 'HL-BTC', live: true })];
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules, history: [], enabled: true, seen: {}, fired: [] }) }, FLAGS);
  const { browser, page, errors } = await open({ storage, klines: spiky([]), ws: ws => {
    if (/ethusdt@kline_5m/.test(ws.url())) bn++;
    else if (/hyperliquid/.test(ws.url())) { hl++; setTimeout(() => { try { ws.close(); } catch (e) { /* gone */ } }, 100); }
  } });
  try {
    await page.waitForTimeout(12000);
    assert.ok(hl >= 2, 'the closed Hyperliquid socket is reconnected: ' + hl);
    assert.strictEqual(bn, 1, 'the Binance socket is never opened again');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

// a browser notification that only counts (Chrome on a computer: granted)
const NOTES = `(() => { window.__notes = []; window.Notification = function (t) { window.__notes.push(t); }; window.Notification.permission = 'granted'; window.Notification.requestPermission = () => Promise.resolve('granted'); })()`;

test('browser: with the storage full an alert that rang does not ring again after the stored copy is read', async () => {
  const iv = 3e5, cur = Math.floor(Date.now() / iv) * iv;
  if (cur + iv - Date.now() < 15000) await new Promise(r => setTimeout(r, cur + iv - Date.now() + AFTER_CLOSE));     // not across a close
  const now = Math.floor(Date.now() / iv) * iv;
  const seed = JSON.stringify({ rules: [RULE], history: [], enabled: true, seen: { v: now - 2 * iv }, fired: [] });
  // every write of the alerts fails like a full storage; the first copy is put there before the page runs
  const init = NOTES + `;(() => { const S = Storage.prototype, set = S.setItem;
    if (!sessionStorage.__seed) { sessionStorage.__seed = 1; set.call(localStorage, 'cf.alertsDev', ${JSON.stringify(seed)}); set.call(localStorage, 'cf.alertProfileInitV129', 'true'); }
    S.setItem = function (k) { if (this === localStorage && k === 'cf.alertsDev') throw new DOMException('full', 'QuotaExceededError'); return set.apply(this, arguments); };
  })()`;
  const { browser, page, errors } = await open({ init: init + KLINE_ASKS, klines: spiky([0]) });
  try {
    // a rare miss in CI (no ring in 15 s): the failure says what the page saw, so the cause can be found
    await page.waitForFunction(() => window.__notes.length >= 1, null, { timeout: 15000 }).catch(async e => {
      const st = await page.evaluate(() => ({ leader: window.__alerts.leader(), seen: window.__alerts.data().seen, enabled: window.__alerts.data().enabled,
        history: window.__alerts.data().history.length, asks: window.__klineAsks, at: Date.now() })).catch(() => null);
      throw new Error(e.message + ' ' + JSON.stringify({ st, now, started: cur, errors }));
    });
    await page.evaluate(() => { window.__alerts.load(); window.__alerts.check(); });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { window.__alerts.load(); window.__alerts.check(); });
    await page.waitForTimeout(1500);
    assert.strictEqual(await page.evaluate(() => window.__notes.length), 1, 'rang once');
    assert.strictEqual(await page.evaluate(() => window.__alerts.data().seen.v), now - iv);
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: where a notification cannot be made (Chrome on Android) the test says so and the web rows go away', async () => {
  const init = `(() => { window.Notification = function () { throw new TypeError("Failed to construct 'Notification': Illegal constructor."); }; window.Notification.permission = 'granted'; window.Notification.requestPermission = () => Promise.resolve('granted'); })()`;
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [RULE], history: [], enabled: true, seen: {}, fired: [] }) }, FLAGS);
  const { browser, page, errors } = await open({ init, storage });
  try {
    const clickText = t => page.evaluate(t => { const e = Array.from(document.querySelectorAll('#sheet > .row-opt, #sheet > button')).filter(x => x.innerText.indexOf(t) === 0)[0]; if (e) e.click(); return !!e; }, t);
    const texts = () => page.evaluate(() => Array.from(document.querySelectorAll('#sheet > *')).map(e => e.innerText.replace(/\s+/g, ' ').trim()));
    await page.evaluate(() => window.__alerts.openList());
    assert.ok(await clickText('알람 설정'));
    await page.waitForTimeout(200);
    assert.ok((await texts()).some(t => /웹 알람 테스트/.test(t)), 'offered while it looks granted');
    await page.evaluate(() => Array.from(document.querySelectorAll('#sheet .row-opt')).filter(r => /웹 알람 테스트/.test(r.innerText))[0].querySelector('button').click());
    await page.waitForTimeout(200);
    assert.strictEqual(await page.$eval('#toast_msg', e => e.textContent), '이 브라우저는 알림을 지원하지 않아요');
    assert.strictEqual(await page.evaluate(() => localStorage.getItem('webNotifyNo')), '1');
    assert.ok(!(await texts()).some(t => /웹 알람 테스트/.test(t)), 'the test row is gone');
    // after a reload too, and the list asks for nothing
    await page.reload(); await page.waitForTimeout(1500);
    await page.evaluate(() => window.__alerts.openList());
    assert.ok(!(await texts()).some(t => /브라우저 알림/.test(t)));
    assert.ok(await clickText('알람 설정'));
    await page.waitForTimeout(200);
    assert.ok(!(await texts()).some(t => /웹 알람 테스트/.test(t)));
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: a coin the exchange refuses (HTTP 400) is not asked again at every check', async () => {
  const iv = 3e5, now = Math.floor(Date.now() / iv) * iv;
  const bad = Object.assign({}, RULE, { id: 'x', symbol: 'XYZUSDT' });
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [bad], history: [], enabled: true, seen: { x: now - 3 * iv }, fired: [] }) }, FLAGS);
  // Binance's answer for a delisted or wrong symbol
  const init = `(() => { const f = window.fetch; window.__bad = 0; window.fetch = function (u) {
    if (/klines\\?symbol=XYZUSDT/.test(String(u))) { window.__bad++; return Promise.resolve(new Response('{"code":-1121,"msg":"Invalid symbol."}', { status: 400 })); }
    return f.apply(this, arguments); }; })()`;
  const { browser, page, errors } = await open({ storage, init });
  try {
    assert.strictEqual(await page.evaluate(() => window.__bad), 1, 'asked once at the start');
    for (let i = 0; i < 3; i++) { await page.evaluate(() => window.__alerts.check()); await page.waitForTimeout(400); }
    assert.strictEqual(await page.evaluate(() => window.__bad), 1, 'and not again within the hour');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: a page that is refused a Web Lock (file://) still watches', async () => {
  let socks = 0;
  const init = `Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: function () { return Promise.reject(new DOMException('opaque origin', 'SecurityError')); } } })`;
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [Object.assign({}, RULE, { live: true })], history: [], enabled: true, seen: {}, fired: [] }) }, FLAGS);
  const { browser, page, errors } = await open({ init, storage, klines: spiky([]), ws: ws => { if (/ethusdt@kline_5m/.test(ws.url())) socks++; } });
  try {
    assert.strictEqual(await page.evaluate(() => window.__alerts.leader()), true);
    assert.strictEqual(socks, 1, 'its real-time socket is open');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: a real-time alert whose first history does not load asks again less and less often', async () => {
  const iv = 3e5; let sock = null;
  if (iv - Date.now() % iv < 40000) await new Promise(r => setTimeout(r, iv - Date.now() % iv + 1000));     // not across a close
  const cur = Math.floor(Date.now() / iv) * iv;
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [Object.assign({}, RULE, { live: true })], history: [], enabled: true, seen: {}, fired: [] }) }, FLAGS);
  // the exchange is down for this coin's candles
  const init = `(() => { const f = window.fetch; window.__loads = 0; window.fetch = function (u) {
    if (/klines\\?symbol=ETHUSDT&interval=5m/.test(String(u))) { window.__loads++; return Promise.resolve(new Response('down', { status: 503 })); }
    return f.apply(this, arguments); }; })()`;
  const { browser, page, errors } = await open({ init, storage, ws: ws => { if (/ethusdt@kline_5m/.test(ws.url())) sock = ws; } });
  try {
    assert.ok(sock, 'one socket for the real-time rule');
    const before = await page.evaluate(() => window.__loads);
    assert.ok(before >= 1, 'the first history was asked for');
    // a frame a second for 22 s: before, the history was asked for every 5 s (4 to 5 times); now after 5, 10, 20 s ...
    for (let i = 0; i < 22; i++) {
      sock.send(JSON.stringify({ stream: 'ethusdt@kline_5m', data: { e: 'kline', s: 'ETHUSDT', k: { t: cur, i: '5m', o: '3100', h: '3101', l: '3099', c: '3100', v: '1', V: '1', x: false } } }));
      await page.waitForTimeout(1000);
    }
    const n = await page.evaluate(() => window.__loads) - before;
    assert.ok(n >= 1 && n <= 2, 'asked again ' + n + ' times in 22 s');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: a Hyperliquid alert asks for 501 candles, as the app does', async () => {
  const iv = 36e5, now = Math.floor(Date.now() / iv) * iv;
  const hl = Object.assign({}, RULE, { id: 'h', symbol: 'HL-BTC', interval: '1h' });
  const storage = Object.assign({ 'cf.alertsDev': JSON.stringify({ rules: [hl], history: [], enabled: true, seen: { h: now - 3 * iv }, fired: [] }) }, FLAGS);
  const { browser, page, errors } = await open({ storage });
  try {
    const req = page.waitForRequest(r => /hyperliquid/.test(r.url()) && /candleSnapshot/.test(r.postData() || ''), { timeout: 5000 });
    await page.evaluate(() => window.__alerts.check());
    const q = JSON.parse((await req).postData()).req;
    assert.strictEqual(q.coin, 'BTC');
    assert.strictEqual((q.endTime - q.startTime) / iv, 501);
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('browser: the same alert shown again keeps its first two minutes on the ticker, and does not come back after them', async () => {
  const { browser, page, errors } = await open({ clock: Date.now() });
  try {
    const shown = () => page.evaluate(() => (document.getElementById('alert_ticker') || {}).className || '');
    const item = { id: 'ev-x-1', tone: 'up', tag: '알람', text: 'test' };
    await page.evaluate(it => window.CF.showTicker(it, 'alert'), item);
    await page.clock.runFor(60000);
    await page.evaluate(it => window.CF.showTicker(it, 'alert'), item);      // the app's recent check, a minute later
    await page.clock.runFor(61000);
    assert.ok(!/show/.test(await shown()), 'gone two minutes after it first showed');
    await page.evaluate(it => window.CF.showTicker(it, 'alert'), item);      // the next recent check, still under 3 minutes
    assert.ok(!/show/.test(await shown()), 'an expired alert does not come back');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('app: "알림이 꺼져도 확인" is one plain switch on the settings page, off at first', async () => {
  const { browser, page, errors } = await open({ app: true, iv: '15m' });
  try {
    await page.evaluate(() => {
      const st = { rules: [], history: [], enabled: true, notif: true, battOk: true, exact: true, liveOk: true, batchMin: 15, checkMuted: false };
      window.__actions = [];
      window.AndroidBridge.alertsGet = () => JSON.stringify(st);
      window.AndroidBridge.alertsPut = a => { st.rules = JSON.parse(a); return 'ok'; };
      window.AndroidBridge.alertsAction = a => { window.__actions.push(a); if (/^checkMuted:/.test(a)) st.checkMuted = a === 'checkMuted:1'; };
      window.__alerts.openList();
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => Array.from(document.querySelectorAll('#sheet > .row-opt, #sheet > button')).filter(x => x.innerText.indexOf('알람 설정') === 0)[0].click());
    await page.waitForTimeout(200);
    const row = () => page.evaluate(() => {
      const r = Array.from(document.querySelectorAll('#sheet > .row-opt')).filter(x => x.innerText.indexOf('알림이 꺼져도 확인') === 0)[0];
      return r ? { text: r.innerText.replace(/\s+/g, ' ').trim(), on: !!r.querySelector('.switch.on') } : null;
    });
    assert.deepStrictEqual(await row(), { text: '알림이 꺼져도 확인', on: false }, 'its name alone, switched off');
    await page.evaluate(() => Array.from(document.querySelectorAll('#sheet > .row-opt')).filter(x => x.innerText.indexOf('알림이 꺼져도 확인') === 0)[0].click());
    await page.waitForTimeout(200);
    assert.deepStrictEqual(await page.evaluate(() => window.__actions), ['checkMuted:1']);
    assert.strictEqual((await row()).on, true);
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('app: a saved alert profile leaves the coin\'s price alert out, and applying one keeps it', async () => {
  const { browser, page, errors } = await open({ app: true, iv: '15m' });
  try {
    await page.evaluate(() => {
      const st = { rules: [
        { id: 'v1', symbol: 'BTCUSDT', interval: '5m', kind: 'vol', mult: 4, vlen: 20, minBody: 0.2, up: true, down: true, on: true },
        { id: 'p1', symbol: 'BTCUSDT', interval: '15m', kind: 'line', p1: 90000, p2: 90000, t1: 0, t2: 0, up: true, down: true, once: true, on: true, drawing: '' }
      ], history: [], enabled: true, notif: true, battOk: true, exact: true, liveOk: true, batchMin: 15 };
      window.AndroidBridge.alertsGet = () => JSON.stringify(st);
      window.AndroidBridge.alertsPut = a => { st.rules = JSON.parse(a); return 'ok'; };
      window.__alertSt = st;
      window.__alerts.openList();
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => Array.from(document.querySelectorAll('#sheet > .row-opt, #sheet > button')).filter(x => x.innerText.indexOf('알람 설정') === 0)[0].click());
    await page.waitForTimeout(200);
    await page.$eval('#sheet .tplbox .tplb', e => e.click()); await page.waitForTimeout(150);
    await page.fill('#sheet .tplbox input', '테스트');
    await page.$eval('#sheet .tplbox .sv', e => e.click()); await page.waitForTimeout(150);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cf.alertProfiles')).filter(p => p.n === '테스트')[0]);
    assert.ok(saved, 'the profile is saved');
    assert.deepStrictEqual(saved.rules.map(r => r.kind), ['vol'], 'the price alert is not copied into it');
    // apply it again: the price alert stays, the vol rule is replaced by the profile's copy (the menu stays open after a save)
    if (!(await page.$('#sheet .tplbox .tplrow .ap'))) { await page.$eval('#sheet .tplbox .tplb', e => e.click()); await page.waitForTimeout(150); }
    await page.evaluate(() => Array.from(document.querySelectorAll('#sheet .tplbox .tplrow .ap')).filter(b => /테스트/.test(b.innerText))[0].click());
    await page.waitForTimeout(200);
    const rules = await page.evaluate(() => window.__alertSt.rules.filter(r => r.symbol === 'BTCUSDT').map(r => r.kind + ':' + r.id));
    assert.ok(rules.indexOf('line:p1') >= 0, 'the price alert stays: ' + rules.join(', '));
    assert.strictEqual(rules.filter(r => /^vol:/.test(r)).length, 1, rules.join(', '));
    assert.ok(rules.indexOf('vol:v1') < 0, 'the vol rule is the profile\'s new copy');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('app: "직접" for the screen-off check is forgotten once the sheet closes; a preset value shows as its preset again', async () => {
  const { browser, page, errors } = await open({ app: true, iv: '15m' });
  try {
    await page.evaluate(() => {
      const st = { rules: [{ id: 'v1', symbol: 'BTCUSDT', interval: '5m', kind: 'vol', mult: 4, vlen: 20, minBody: 0.2, up: true, down: true, on: true }],
        history: [], enabled: true, notif: true, battOk: true, exact: true, liveOk: true, batchMin: 30 };
      window.AndroidBridge.alertsGet = () => JSON.stringify(st);
      window.AndroidBridge.alertsPut = a => { st.rules = JSON.parse(a); return 'ok'; };
      window.AndroidBridge.alertsAction = a => { const m = /^batch:(\d+)$/.exec(a); if (m) st.batchMin = +m[1]; };
    });
    const settings = async () => {
      await page.evaluate(() => window.__alerts.openList());
      await page.waitForTimeout(200);
      await page.evaluate(() => Array.from(document.querySelectorAll('#sheet > .row-opt, #sheet > button')).filter(x => x.innerText.indexOf('알람 설정') === 0)[0].click());
      await page.waitForTimeout(200);
    };
    const seg = () => page.evaluate(() => {
      const f = Array.from(document.querySelectorAll('#sheet .fld')).filter(x => x.innerText.indexOf('화면 꺼졌을 때 알람 확인') === 0)[0];
      const b = f && f.querySelector('.seg button.on'); return b ? b.innerText : null;
    });
    await settings();
    assert.strictEqual(await seg(), '30분');
    await page.evaluate(() => Array.from(document.querySelectorAll('#sheet .seg button')).filter(b => b.innerText === '직접')[0].click());
    await page.waitForTimeout(200);
    assert.strictEqual(await seg(), '직접', 'the custom field opens');
    await page.evaluate(() => window.CF.closeSheet());
    await page.waitForTimeout(200);
    await settings();
    assert.strictEqual(await seg(), '30분', 'reopened, the stored 30 shows as its preset');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});
