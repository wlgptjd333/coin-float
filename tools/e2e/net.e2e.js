// The chart's network side in the browser: what coming back to the chart asks the exchanges for.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open, NOW, klines } = require('./harness');

const PHONE = { width: 360, height: 780 };
// the CVD pane on (with its spot line, the default), past every first-run migration
function paneStorage(ind, groups) {
  const s = { 'cf.ind': JSON.stringify(ind), 'cf.paneLay': JSON.stringify({ groups, main: [], h: {}, col: {}, mainH: 1, max: null, auto: true }) };
  ['indProfileInitV129'].forEach(k => { s['cf.' + k] = 'true'; });
  return s;
}
const CVD = paneStorage({ vol: true, cvd: true }, [['cvd']]);

test('back on the chart: the spot CVD asks only for the spot candles it missed, not 1,000 again', async () => {
  const o = await open({ viewport: PHONE, app: true, clock: NOW, storage: CVD });
  try {
    const { page } = o, spot = [];
    page.on('request', r => { if (/api\.binance\.com\/api\/v3\/klines/.test(r.url())) spot.push(new URL(r.url()).searchParams); });
    await page.clock.runFor(3000); await page.waitForTimeout(300);
    const first = await page.evaluate(() => { const s = window.CF._.spot; return { n: s.map.size, key: s.key }; });
    assert.ok(first.n >= 1000 && first.key === 'BTCUSDT|15m', 'the spot CVD loaded: ' + JSON.stringify(first));
    spot.length = 0;
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.setActive(false));
      await page.clock.fastForward(20 * 60000);                             // 20 minutes in another app
      await page.evaluate(() => window.setActive(true));
      for (let k = 0; k < 6; k++) { await page.clock.runFor(500); await page.waitForTimeout(80); }
    }
    assert.strictEqual(spot.length, 3, 'one request per return: ' + spot.map(String).join(' | '));
    spot.forEach(q => {
      assert.ok(q.get('startTime') && +q.get('limit') <= 10, 'only the missed candles: ' + q);
    });
    const after = await page.evaluate(() => { const s = window.CF._.spot, n = window.__cf.candles.length; return { n: s.map.size, last: s.vals && s.vals[n - 1] != null, t: window.__cf.candles[n - 1].time, sl: s.last }; });
    assert.ok(after.n >= first.n && after.last, 'the kept candles stay, the line reaches the last candle: ' + JSON.stringify(after));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('away longer than a page of spot candles: the spot CVD starts over', async () => {
  const o = await open({ viewport: PHONE, app: true, clock: NOW, storage: CVD });
  try {
    const { page } = o, spot = [];
    page.on('request', r => { if (/api\.binance\.com\/api\/v3\/klines/.test(r.url())) spot.push(new URL(r.url()).searchParams); });
    await page.clock.runFor(3000); await page.waitForTimeout(300);
    spot.length = 0;
    await page.evaluate(() => window.setActive(false));
    await page.clock.fastForward(12 * 86400000);                            // 12 days: over 1,000 15m candles
    await page.evaluate(() => window.setActive(true));
    for (let k = 0; k < 10; k++) { await page.clock.runFor(500); await page.waitForTimeout(80); }
    assert.ok(spot.length >= 1 && !spot[0].get('startTime'), 'a full page again: ' + spot.map(String).join(' | '));
  } finally { await o.browser.close(); }
});

// ---- a coin seen before: its cached candles are completed, not downloaded again ------------------------------------------
async function cycle(page, ms) {
  for (let k = 0; k < Math.ceil(ms / 500); k++) { await page.clock.runFor(500); await page.waitForTimeout(60); }
}
test('back to a coin seen minutes ago: only its missed candles are asked for, and they continue the copy', async () => {
  let t = NOW - 3 * 3600000;                                          // the fake exchange's "now" follows the page's clock
  const o = await open({ viewport: PHONE, app: true, clock: t, klines: (q, base) => klines(Object.assign({}, q, { endTime: q.endTime || String(t) }), base) });
  try {
    const { page } = o, kl = [];
    await page.evaluate(() => { window.__cf.pf.MAX = 0; });           // no prefetch: only what the switches ask
    page.on('request', r => { const u = new URL(r.url()); if (/fapi\/v1\/klines/.test(u.pathname) && u.searchParams.get('interval') === '15m') kl.push(u.searchParams); });
    await cycle(page, 3000);                                          // BTC 15m loaded and saved
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '', '')); await cycle(page, 3000);
    kl.length = 0;
    await page.clock.fastForward(50 * 60000); t += 50 * 60000 + 6000;  // 50 minutes later: 3-4 new candles
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '', '')); await page.waitForTimeout(250); await cycle(page, 3000);   // the store answers in real time
    const btc = kl.filter(q => q.get('symbol') === 'BTCUSDT');
    assert.strictEqual(btc.length, 1, 'one request: ' + btc.map(String).join(' | '));
    assert.ok(+btc[0].get('limit') <= 10, 'a short one: ' + btc[0]);
    const s = await page.evaluate(() => {
      const a = window.__cf.candles, gaps = a.filter((c, i) => i && c.time - a[i - 1].time !== 900).length;
      return { n: a.length, last: a[a.length - 1].time, gaps, fresh: window.__cf.fresh, kline: Object.keys(window.CF.streams.market.subs).some(k => /btcusdt@kline_15m/.test(k)) };
    });
    assert.ok(s.fresh && s.kline, 'live again: ' + JSON.stringify(s));
    assert.strictEqual(s.gaps, 0, 'no candle missing');
    assert.ok(s.n > 1500 && s.n <= 1506, 'the copy and the new candles: ' + s.n);
    const expect = await page.evaluate(() => Math.floor(Date.now() / 1000 / 900) * 900);
    assert.strictEqual(s.last, expect, 'up to the candle forming now');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a copy whose closed candles the exchange no longer agrees with is replaced by a full page', async () => {
  let shift = 0;
  const o = await open({ viewport: PHONE, app: true, clock: NOW, klines: (q, base) => klines(q, base * (1 + shift)) });
  try {
    const { page } = o, kl = [];
    await page.evaluate(() => { window.__cf.pf.MAX = 0; });
    page.on('request', r => { const u = new URL(r.url()); if (/fapi\/v1\/klines/.test(u.pathname) && u.searchParams.get('symbol') === 'BTCUSDT' && u.searchParams.get('interval') === '15m') kl.push(u.searchParams); });
    await cycle(page, 3000);
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '', '')); await cycle(page, 3000);
    kl.length = 0; shift = 0.001;                                     // the exchange's past candles differ from the copy now
    await page.clock.fastForward(50 * 60000);
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '', '')); await page.waitForTimeout(250); await cycle(page, 3000);   // the store answers in real time
    assert.strictEqual(kl.length, 2, 'the short request, then the full page: ' + kl.map(String).join(' | '));
    assert.strictEqual(+kl[1].get('limit'), 1500);
    const s = await page.evaluate(() => ({ n: window.__cf.candles.length, fresh: window.__cf.fresh }));
    assert.ok(s.fresh && s.n === 1500, JSON.stringify(s));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('Sell Climax on a 1h chart takes the chart\'s own hours: the 1,500 hours are downloaded once, for the chart', async () => {
  let t = NOW - 3 * 3600000;
  const o = await open({ viewport: PHONE, app: true, clock: t, iv: '1h', storage: paneStorage({ vol: true, exh: true }, []),
    klines: (q, base) => klines(Object.assign({}, q, { endTime: q.endTime || String(t) }), base) });
  try {
    const { page } = o, big = [];
    await page.evaluate(() => { window.__cf.pf.MAX = 0; });
    page.on('request', r => { const u = new URL(r.url()); if (/fapi\/v1\/klines/.test(u.pathname) && u.searchParams.get('interval') === '1h' && +u.searchParams.get('limit') >= 1500) big.push(u.searchParams.get('symbol')); });
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '1h', '')); await page.waitForTimeout(250); await cycle(page, 3000);
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '1h', '')); await page.waitForTimeout(250); await cycle(page, 3000);
    await page.clock.fastForward(20 * 60000); t += 20 * 60000 + 8000;
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '1h', '')); await page.waitForTimeout(250); await cycle(page, 3000);
    const sc = await page.evaluate(() => window.__sig.sc.hours.length);
    assert.strictEqual(sc, 1499, 'the Sell Climax hours are there');
    assert.deepStrictEqual(big, ['ETHUSDT'], 'only ETH\'s first chart load: ' + big.join(','));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('Sell Climax on a 1h chart back to a coin an hour later: its cached copy is completed and the hours come from it', async () => {
  let t = NOW - 3 * 3600000;
  const o = await open({ viewport: PHONE, app: true, clock: t, iv: '1h', storage: paneStorage({ vol: true, exh: true }, []),
    klines: (q, base) => klines(Object.assign({}, q, { endTime: q.endTime || String(t) }), base) });
  try {
    const { page } = o, big = [];
    await page.evaluate(() => { window.__cf.pf.MAX = 0; });
    page.on('request', r => { const u = new URL(r.url()); if (/fapi\/v1\/klines/.test(u.pathname) && u.searchParams.get('interval') === '1h' && +u.searchParams.get('limit') >= 1500) big.push(u.searchParams.get('symbol')); });
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '1h', '')); await page.waitForTimeout(250); await cycle(page, 3000);
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '1h', '')); await page.waitForTimeout(250); await cycle(page, 3000);
    await page.clock.fastForward(70 * 60000); t += 70 * 60000 + 8000;   // the copy of ETH now ends an hour before the one forming
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '1h', '')); await page.waitForTimeout(250); await cycle(page, 3000);
    const s = await page.evaluate(() => ({ hours: window.__sig.sc.hours.length, last: window.__sig.sc.hours[window.__sig.sc.hours.length - 1].t, fresh: window.__cf.fresh, top: window.__cf.candles[window.__cf.candles.length - 1].time }));
    assert.ok(s.fresh, 'the chart is live again');
    assert.strictEqual(s.hours, 1499, 'the Sell Climax hours are there');
    assert.strictEqual(s.last, s.top - 3600, 'up to the last closed hour');
    // (BTC's own hours may be asked again while it sat there through the clock jump: its candles were not kept live)
    assert.deepStrictEqual(big.filter(x => x === 'ETHUSDT'), ['ETHUSDT'], 'only ETH\'s first chart load: ' + big.join(','));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

// ---- the spot CVD's own socket (Binance spot klines) -------------------------------------------------------------------
async function spotSocket(extra) {
  const socks = [];
  const o = await open(Object.assign({ viewport: PHONE, app: true, clock: NOW, storage: CVD, ws: ws => {
    if (!/\/\/stream\.binance\.com/.test(ws.url())) return;
    const s = { ws, sent: [] }; socks.push(s); ws.onMessage(m => s.sent.push(String(m)));
  } }, extra || {}));
  const spot = [];
  o.page.on('request', r => { if (/api\.binance\.com\/api\/v3\/klines/.test(r.url())) spot.push(new URL(r.url()).searchParams); });
  await o.page.clock.runFor(3000); await o.page.waitForTimeout(300);
  return { o, page: o.page, socks, spot };
}
test('spot CVD: a dropped spot socket comes back and asks for the spot candles that closed meanwhile', async () => {
  const x = await spotSocket();
  try {
    assert.strictEqual(x.socks.length, 1, 'the spot kline socket is open');
    x.spot.length = 0;
    await x.socks[0].ws.close();                                          // dropped by the server (the 24-hour cut-off)
    await x.page.clock.fastForward(5 * 60000);                              // 5 minutes: the next socket opens after the back-off
    await cycle(x.page, 3000);
    assert.ok(x.socks.length >= 2, 'opened again');
    assert.strictEqual(x.spot.length, 1, 'the missed spot candles asked for: ' + x.spot.map(String).join(' | '));
    assert.ok(x.spot[0].get('startTime') && +x.spot[0].get('limit') <= 10, 'only those: ' + x.spot[0]);
    assert.deepStrictEqual(x.o.errors, []);
  } finally { await x.o.browser.close(); }
});
test('spot CVD: a spot socket that went silent is asked once, then replaced', async () => {
  const x = await spotSocket();
  try {
    assert.strictEqual(x.socks.length, 1);
    await cycle(x.page, 31000);                                             // 30 s without a word
    assert.ok(x.socks[0].sent.some(m => /LIST_SUBSCRIPTIONS/.test(m)), 'asked: ' + x.socks[0].sent.join(' '));
    assert.strictEqual(x.socks.length, 1, 'not replaced yet');
    await cycle(x.page, 12000);                                             // no answer
    assert.strictEqual(x.socks.length, 2, 'replaced after no answer');
    // an answering socket stays
    x.socks[1].ws.onMessage(m => { if (/LIST_SUBSCRIPTIONS/.test(String(m))) x.socks[1].ws.send('{"result":[],"id":3}'); });
    await cycle(x.page, 45000);
    assert.strictEqual(x.socks.length, 2, 'an answering socket is kept');
    assert.deepStrictEqual(x.o.errors, []);
  } finally { await x.o.browser.close(); }
});

// ---- a slow switch: the last coin's candles are still on screen while the new coin's are on their way -------------------
test('a slow coin switch: the app coming back or the network returning meanwhile puts none of the new coin on the old candles', async () => {
  const slow = url => /fapi\/v1\/klines/.test(url) && /symbol=ETHUSDT/.test(url) && /limit=1500/.test(url) ? 2500 : 0;
  const o = await open({ viewport: PHONE, app: true, clock: NOW, latency: slow, storage: paneStorage({ vol: true, oi: true }, [['oi']]) });
  try {
    const { page } = o, eth = [];
    await page.evaluate(() => { window.__cf.pf.MAX = 0; });
    page.on('request', r => { const u = r.url(); if (/ETHUSDT/.test(u)) eth.push(u); });
    await cycle(page, 2000);
    const btc = await page.evaluate(() => window.__cf.candles.length);
    assert.ok(btc > 1000, 'BTC loaded');
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '', ''));
    await page.clock.runFor(200); await page.waitForTimeout(100);
    await page.evaluate(() => { window.setActive(false); window.setActive(true); window.dispatchEvent(new Event('online')); });
    await page.clock.runFor(500); await page.waitForTimeout(600);
    const mid = await page.evaluate(() => ({
      cs: window.__cf.candles.filter(c => c.close < 10000).length,
      kline: Object.keys(window.CF.streams.market.subs).filter(k => /ethusdt@kline/.test(k)),
      feats: Object.keys(window.__cf.features).filter(k => window.__cf.features[k].running)
    }));
    assert.strictEqual(mid.cs, 0, 'no ETH candle on the BTC candles');
    assert.strictEqual(mid.kline.length, 1, 'its live stream is already on, held back until its candles come');
    assert.deepStrictEqual(mid.feats, [], 'no feature started on the BTC candles');
    assert.deepStrictEqual(eth.filter(u => /klines/.test(u) && !/limit=1500/.test(u)), [], 'no resync of ETH onto BTC: ' + eth.join(' | '));
    await page.waitForTimeout(2600); await cycle(page, 2000);
    const end = await page.evaluate(() => { const a = window.__cf.candles; return { n: a.length, btc: a.filter(c => c.close > 10000).length, gaps: a.filter((c, i) => i && c.time - a[i - 1].time !== 900).length, fresh: window.__cf.fresh,
      kline: Object.keys(window.CF.streams.market.subs).some(k => /ethusdt@kline_15m/.test(k)), oi: window.__cf.features.oi.running }; });
    assert.ok(end.n > 1000 && end.btc === 0 && end.gaps === 0 && end.fresh && end.kline && end.oi, JSON.stringify(end));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a slow switch away from a cached copy: leaving the app meanwhile does not store the old copy as fresh', async () => {
  let slowBtc = false;
  const slow = url => (/symbol=SOLUSDT/.test(url) && /limit=1500/.test(url)) || (slowBtc && /symbol=BTCUSDT/.test(url) && /fapi\/v1\/klines/.test(url)) ? 2500 : 0;
  const o = await open({ viewport: PHONE, app: true, clock: NOW, latency: slow });
  try {
    const { page } = o;
    await page.evaluate(() => { window.__cf.pf.MAX = 0; });
    await cycle(page, 3000);                                          // BTC 15m loaded and stored
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '', '')); await cycle(page, 3000);
    const stamp = () => page.evaluate(() => new Promise(res => { const r = indexedDB.open('cf_bars', 1); r.onsuccess = () => { const q = r.result.transaction('b').objectStore('b').get('BTCUSDT|15m'); q.onsuccess = () => res(q.result ? q.result.t : 0); }; }));
    const before = await stamp();
    assert.ok(before > 0, 'BTC stored');
    await page.clock.fastForward(40 * 60000);
    slowBtc = true;
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '', '')); await page.waitForTimeout(250);   // the copy goes on screen
    await page.clock.runFor(100); await page.waitForTimeout(100);
    assert.strictEqual(await page.evaluate(() => window.__cf.fresh), false, 'BTC drawn from its copy');
    await page.evaluate(() => window.loadSymbol('SOLUSDT', '', ''));  // on to SOL before BTC's candles came
    await page.clock.runFor(100); await page.waitForTimeout(100);
    await page.evaluate(() => window.setActive(false));               // and to another app
    await page.clock.runFor(500); await page.waitForTimeout(300);
    assert.strictEqual(await stamp(), before, 'the BTC copy keeps its own age');
    await page.evaluate(() => window.setActive(true));
    await page.waitForTimeout(2700); await cycle(page, 2000);
    const end = await page.evaluate(() => { const a = window.__cf.candles; return { n: a.length, sol: a.every(c => c.close < 1000), fresh: window.__cf.fresh }; });
    assert.ok(end.n > 1000 && end.sol && end.fresh, JSON.stringify(end));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('predicted liquidation map on a 1h chart: open interest and 5-minute candles only, and the account ratio is the long / short pane\'s alone', async () => {
  const o = await open({ viewport: PHONE, app: true, clock: NOW, iv: '1h', storage: paneStorage({ vol: true, lsr: true, liqmap: true }, [['lsr']]) });
  try {
    const { page } = o, asks = [], map = [];
    page.on('request', r => { const u = r.url(); if (/globalLongShortAccountRatio/.test(u)) asks.push(u); if (/ETHUSDT/.test(u) && (/openInterestHist/.test(u) || /klines.*interval=5m/.test(u))) map.push(u); });
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '', '')); await cycle(page, 3000);
    const st = await page.evaluate(() => ({ lsr: window.__cf.features.lsr.running, lm: window.__cf.features.liqmap.running, n: window.__flow.lsr.acc.length, lv: window.__flow.lmap.levels.length > 0 }));
    assert.ok(st.lsr && st.lm && st.n > 0 && st.lv, JSON.stringify(st));
    assert.strictEqual(asks.filter(u => /ETHUSDT/.test(u) && /period=1h&limit=500/.test(u)).length, 1, asks.join(' | '));
    assert.strictEqual(map.length, 3, map.join(' | '));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('back on the chart after a few periods: the OI pane asks only for the samples since its newest', async () => {
  const o = await open({ viewport: PHONE, app: true, clock: NOW, iv: '5m', storage: paneStorage({ vol: true, oi: true }, [['oi']]) });
  try {
    const { page } = o, hist = [];
    page.on('request', r => { if (/openInterestHist/.test(r.url())) hist.push(new URL(r.url()).searchParams); });
    await cycle(page, 2000);
    const first = await page.evaluate(() => ({ n: window.__flow.oi.pts.length, newest: window.__flow.oi.newest }));
    assert.ok(first.n >= 500 && first.newest > 0, JSON.stringify(first));
    hist.length = 0;
    await page.evaluate(() => window.setActive(false));
    await page.clock.fastForward(20 * 60000);                         // 4 periods of 5 minutes
    await page.evaluate(() => window.setActive(true));
    await cycle(page, 3000);
    assert.strictEqual(hist.length, 1, hist.map(String).join(' | '));
    assert.ok(hist[0].get('startTime') && +hist[0].get('limit') <= 10, String(hist[0]));
    const after = await page.evaluate(() => ({ n: window.__flow.oi.pts.length, run: window.__cf.features.oi.running, last: window.__flow.oi.pts[window.__flow.oi.pts.length - 1].time, newest: window.__flow.oi.newest }));
    assert.ok(after.run && after.n >= first.n && after.last === after.newest, JSON.stringify(after));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a slow coin switch: scrolling back meanwhile asks for no older candles of the new coin before the old one\'s', async () => {
  const LIST = NOW - 16 * 86400000;                                   // ETH "listed" 16 days ago: a little before its first page
  const slow = url => /fapi\/v1\/klines/.test(url) && /symbol=ETHUSDT/.test(url) && /limit=1500/.test(url) && !/endTime/.test(url) ? 2500 : 0;
  const o = await open({ viewport: PHONE, app: true, clock: NOW, latency: slow,
    klines: (q, base) => klines(q, base).filter(r => q.symbol !== 'ETHUSDT' || r[0] >= LIST) });
  try {
    const { page } = o, older = [];
    await page.evaluate(() => { window.__cf.pf.MAX = 0; });
    page.on('request', r => { const u = r.url(); if (/symbol=ETHUSDT/.test(u) && /endTime=/.test(u)) older.push(u); });
    await cycle(page, 2000);
    // BTC's chart scrolled back to its first candles: the next scroll would ask for older ones
    await page.evaluate(() => window.loadSymbol('ETHUSDT', '', ''));
    await page.clock.runFor(200); await page.waitForTimeout(100);
    await page.evaluate(() => { const ts = window.__cf.chart.timeScale(); ts.setVisibleLogicalRange({ from: -20, to: 40 }); });
    await page.clock.runFor(500); await page.waitForTimeout(600);
    assert.deepStrictEqual(older, [], 'nothing asked on the BTC candles');
    assert.strictEqual(await page.evaluate(() => window.__cf.candles.filter(c => c.close < 10000).length), 0, 'no ETH candle on BTC\'s');
    await page.waitForTimeout(2600); await cycle(page, 2000);
    const eth = await page.evaluate(() => ({ n: window.__cf.candles.length, all: window.__cf.candles.every(c => c.close < 10000) }));
    assert.ok(eth.n >= 1500 && eth.all, JSON.stringify(eth));
    // ETH's own older candles (the 0.4 day before its first page) are still found
    await page.evaluate(() => { const ts = window.__cf.chart.timeScale(); ts.setVisibleLogicalRange({ from: -20, to: 40 }); });
    await cycle(page, 2000);
    const after = await page.evaluate(() => { const a = window.__cf.candles; return { n: a.length, gaps: a.filter((c, i) => i && c.time - a[i - 1].time !== 900).length }; });
    assert.ok(older.length >= 1, 'asked for ETH\'s older candles');
    assert.ok(after.n > 1500 && after.gaps === 0, JSON.stringify(after));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('in the app the footprint takes its tick from the app: no exchangeInfo download', async () => {
  const asked = [];
  const o = await open({ viewport: PHONE, app: true, wait: 300,
    appBridge: () => { window.AndroidBridge.binanceTick = s => { (window.__ticks = window.__ticks || []).push(s); return s === 'BTCUSDT' ? '0.10' : ''; }; } });
  try {
    const { page } = o;
    page.on('request', r => { if (/exchangeInfo/.test(r.url())) asked.push(r.url()); });
    await page.evaluate(() => { localStorage.removeItem('cf.ofBin'); localStorage.removeItem('cf.ofTicks'); window.CF.setInd('fp', true); });
    await page.waitForFunction(() => window.__of.E.tick > 0, null, { timeout: 8000 });
    const got = await page.evaluate(() => ({ tick: window.__of.E.tick, asked: window.__ticks }));
    assert.ok(got.asked && got.asked.indexOf('BTCUSDT') >= 0, 'asked the app: ' + JSON.stringify(got));
    assert.ok(got.tick > 0 && Math.abs(got.tick / 0.1 - Math.round(got.tick / 0.1)) < 1e-6, 'a multiple of the 0.10 tick: ' + got.tick);
    assert.deepStrictEqual(asked, [], 'no exchangeInfo request');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('a first load that failed while the app was open tries again when the chart comes back', async () => {
  const net = { down: true };
  const o = await open({ viewport: PHONE, app: true, fail: url => net.down && /klines/.test(url), wait: 1500 });
  try {
    const { page } = o;
    assert.strictEqual(await page.$eval('#load_err', e => e.className), 'show', 'the failure is shown');
    await page.evaluate(() => window.setActive(false));
    net.down = false;                                                     // the network came back while the app was away
    await page.evaluate(() => window.setActive(true));
    await page.waitForFunction(() => window.__cf.candles.length > 100 && window.__cf.fresh, null, { timeout: 8000 });
    assert.strictEqual(await page.$eval('#load_err', e => e.className), '', 'the message is gone');
    assert.deepStrictEqual(o.errors.filter(e => !/503|Failed to load/.test(e)), []);
  } finally { await o.browser.close(); }
});

// ---- "다시 연결하는 중" must not outlast the network trouble --------------------------------------------------------
// sockets made while window.__hang is set never open, never fail and never close by themselves
const hangSockets = () => {
  const Real = window.WebSocket; window.__socks = [];
  const W = function (url) {
    window.__socks.push({ url: String(url), hung: !!window.__hang });
    if (!window.__hang) return new Real(url);
    return { readyState: 0, send() { throw new Error('connecting'); }, close() { this.readyState = 3; } };
  };
  W.prototype = Real.prototype; W.CONNECTING = 0; W.OPEN = 1; W.CLOSING = 2; W.CLOSED = 3;
  window.WebSocket = W;
};
const marketSocks = page => page.evaluate(() => window.__socks.filter(s => /market\/stream/.test(s.url)).length);
const pillShown = page => page.evaluate(() => document.getElementById('conn').className === 'show');

test('a connection attempt that hangs is dropped and made again, and the pill goes', async () => {
  let down = false;                                   // REST too: with it the chart goes on and needs no pill (below)
  const o = await open({ app: true, clock: Date.UTC(2026, 11, 5, 9, 0, 0), init: hangSockets, fail: () => down });
  const run = async ms => { for (let t = 0; t < ms; t += 1000) { await o.page.clock.runFor(1000); await o.page.waitForTimeout(15); } };
  try {
    down = true;
    await o.page.evaluate(() => { window.setActive(false); window.__hang = true; window.setActive(true); });
    const n = await marketSocks(o.page);
    await run(2000);
    assert.strictEqual(await marketSocks(o.page), n, 'the attempt gets its time');
    await run(3900);
    assert.ok(await pillShown(o.page), 'the pill says it is reconnecting');
    down = false; await o.page.evaluate(() => { window.__hang = false; });
    await run(11000);
    assert.ok(await marketSocks(o.page) > n, 'a new attempt was made');
    assert.ok(!await pillShown(o.page), 'connected: no pill');
    // back online during a hung attempt: a new one at once
    await o.page.evaluate(() => { window.setActive(false); window.__hang = true; window.setActive(true); window.__hang = false; });
    const m = await marketSocks(o.page);
    await o.page.evaluate(() => window.dispatchEvent(new Event('online')));
    assert.ok(await marketSocks(o.page) > m, 'online: tried again without waiting');
    assert.deepStrictEqual(o.errors.filter(e => !/503/.test(e)), []);
  } finally { await o.browser.close(); }
});

test('candles that failed to load over the cached copy are asked for again by themselves', async () => {
  let down = false;
  const o = await open({ app: true, clock: Date.UTC(2026, 11, 5, 9, 0, 0), fail: u => down && /klines/.test(u) });
  const run = async ms => { for (let t = 0; t < ms; t += 1000) { await o.page.clock.runFor(1000); await o.page.waitForTimeout(25); } };
  try {
    await run(4000);                                                  // the cached copy is stored
    await o.page.evaluate(() => window.loadSymbol('ETHUSDT', '15m', ''));
    await run(4000);
    down = true;
    await o.page.evaluate(() => window.loadSymbol('BTCUSDT', '15m', ''));
    await run(12000);
    assert.ok(await o.page.evaluate(() => window.__cf.candles.length > 100), 'the cached copy is on screen');
    assert.ok(await pillShown(o.page), 'and the pill is up');
    down = false;
    await run(16000);
    assert.ok(await o.page.evaluate(() => window.__cf.fresh), 'the exchange candles came without a tap');
    assert.ok(!await pillShown(o.page), 'no pill');
  } finally { await o.browser.close(); }
});

// The candles' request stuck on a connection that died while the app was in the background (Chromium notices after 10 s).
const stuckKlines = () => {
  const f = window.fetch; window.__via = [];
  window.fetch = function (u) { return window.__stuck && /\/klines/.test(String(u)) ? new Promise(() => {}) : f.apply(this, arguments); };
  window.addEventListener('DOMContentLoaded', () => {
    window.AndroidBridge.pubGet = a => {
      const id = a.slice(0, a.indexOf('|')), url = a.slice(a.indexOf('|') + 1);
      window.__via.push(url);
      const go = () => { if (window.__holdVia) { setTimeout(go, 100); return; } f(url).then(r => r.text().then(t => window.__pubDone(id, r.status, t))); };
      go();
    };
  });
};
test('in the app, candles stuck on a dead connection come through the app within seconds; a healthy request is not doubled', async () => {
  const o = await open({ app: true, clock: Date.UTC(2026, 11, 5, 9, 0, 0), init: stuckKlines });
  const run = async ms => { for (let t = 0; t < ms; t += 500) { await o.page.clock.runFor(500); await o.page.waitForTimeout(25); } };
  try {
    await run(4000);
    assert.deepStrictEqual(await o.page.evaluate(() => window.__via), [], 'nothing asked twice while all is well');
    await o.page.evaluate(() => { window.__stuck = true; window.loadSymbol('ETHUSDT', '15m', ''); });
    await run(3500);
    const r = await o.page.evaluate(() => ({ via: window.__via, fresh: window.__cf.fresh, n: window.__cf.candles.length, sym: window.CF.symbol() }));
    assert.ok(r.via.some(u => /^https:\/\/fapi\.binance\.com\/fapi\/v1\/klines\?symbol=ETHUSDT&interval=15m&limit=\d+$/.test(u)), JSON.stringify(r.via));
    assert.ok(r.fresh && r.n > 100, 'the chart is up');
    assert.ok(!await pillShown(o.page));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('the live candles are subscribed while the candles still load, and go in when they arrive', async () => {
  const T = Date.UTC(2026, 11, 5, 9, 0, 0), IV = 9e5, open0 = Math.floor(T / IV) * IV, subs = [];
  const k = (sym, t, c, v) => JSON.stringify({ stream: sym.toLowerCase() + '@kline_15m', data: { e: 'kline', s: sym, k: { t, T: t + IV - 1, s: sym, i: '15m', o: c, h: c, l: c, c, v, V: v, q: v, Q: v, n: 9, x: false } } });
  const o = await open({ app: true, clock: T, init: stuckKlines, now: () => T, ws: ws => ws.onMessage(m => {
    const j = JSON.parse(String(m)); if (j.method === 'SUBSCRIBE') { subs.push(...j.params); if (j.params.includes('ethusdt@kline_15m')) { ws.send(k('ETHUSDT', open0, '4321', '99999999')); } }
  }) });
  const run = async ms => { for (let t = 0; t < ms; t += 250) { await o.page.clock.runFor(250); await o.page.waitForTimeout(25); } };
  try {
    await run(1000);
    await o.page.evaluate(() => { window.__stuck = window.__holdVia = true; window.loadSymbol('ETHUSDT', '15m', ''); });
    await run(700);
    assert.ok(subs.includes('ethusdt@kline_15m'), 'subscribed before any candle came');
    // ETH was prefetched: its cached copy is on screen, marked as one, and its forming candle already moves
    assert.deepStrictEqual(await o.page.evaluate(() => [window.__cf.fresh, window.__cf.candles.slice(-1)[0].close]), [false, 4321]);
    await o.page.evaluate(() => { window.__holdVia = false; });
    await run(4000);
    const r = await o.page.evaluate(() => { const c = window.__cf.candles.slice(-2); return { last: c[1].close, t: c[1].time * 1000, step: c[1].time - c[0].time }; });
    assert.deepStrictEqual(r, { last: 4321, t: open0, step: 900 });
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('another network: the open sockets are replaced at once', async () => {
  const o = await open({ app: true, clock: Date.UTC(2026, 11, 5, 9, 0, 0), init: hangSockets });
  try {
    const n = await marketSocks(o.page);
    await o.page.evaluate(() => window.netChanged());
    assert.strictEqual(await marketSocks(o.page), n + 1);
    await o.page.clock.runFor(6000); await o.page.waitForTimeout(100);
    assert.ok(!await pillShown(o.page)); assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

// ---- the market socket does not deliver: the chart goes on over REST ------------------------------------------------------
test('no market socket: candles and the price row go on over REST, no pill, and the polling ends with the socket', async () => {
  let now = NOW + 1000, block = true; const socks = [];
  const o = await open({ app: true, clock: now, now: () => now, storage: { 'cf.cfg': JSON.stringify({ watch: { mode: 'fav' } }) },
    init: hangSockets });
  const run = async ms => { for (let t = 0; t < ms; t += 1000) { now += 1000; await o.page.clock.runFor(1000); await o.page.waitForTimeout(25); } };
  try {
    const polls = []; o.page.on('request', r => { const u = new URL(r.url()); if (/fapi\/v1\/klines/.test(u.pathname) && u.searchParams.get('limit') === '3') polls.push(now); });
    await o.page.evaluate(() => { window.setActive(false); window.__hang = true; window.setActive(true); });
    now = NOW + 15 * 60000 - 20000; await o.page.clock.setSystemTime(now);
    const first = await o.page.evaluate(() => window.__cf.candles[window.__cf.candles.length - 1].time);
    let pill = false;
    for (let i = 0; i < 30; i++) { await run(1000); pill = pill || await pillShown(o.page); }
    const last = await o.page.evaluate(() => window.__cf.candles[window.__cf.candles.length - 1].time);
    assert.strictEqual(last - first, 900, 'the next candle came without a socket');
    assert.ok(!pill, 'no pill while the chart moves');
    const row = await o.page.evaluate(() => [...document.querySelectorAll('#wstrip .wi')].map(b => b.textContent));
    assert.ok(row.length > 1 && row.every(t => !/—/.test(t)), 'the price row is filled: ' + row);
    assert.ok(polls.length >= 8 && polls.length <= 16, 'about one small request every 2 s: ' + polls.length);
    await o.page.evaluate(() => { window.__hang = false; });
    await run(32000);
    const n = polls.length; await run(4000);
    assert.ok(polls.length - n <= 1, 'the socket is back: no steady polling');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('the price zoom survives a retry of the same chart and a page loaded again; a new coin fits itself', async () => {
  const o = await open({ app: true, viewport: PHONE });
  const view = () => o.page.evaluate(() => { const s = window.__cf.chart.priceScale('right', 0); const r = s.getVisibleRange(); return { auto: s.options().autoScale, lo: Math.round(r.from), hi: Math.round(r.to) }; });
  try {
    await o.page.evaluate(() => { const s = window.__cf.chart.priceScale('right', 0), c = window.__cf.candles[window.__cf.candles.length - 1].close; s.setVisibleRange({ from: c * 0.9, to: c * 1.1 }); });
    await o.page.waitForTimeout(1300);
    const set = await view(); assert.strictEqual(set.auto, false);
    await o.page.evaluate(() => window.CF._.reload(false)); await o.page.waitForTimeout(700);
    assert.deepStrictEqual(await view(), set, 'the same chart asked for again');
    await o.page.reload(); await o.page.evaluate(() => window.loadSymbol('BTCUSDT', '15m', '')); await o.page.waitForTimeout(1500);
    assert.deepStrictEqual(await view(), set, 'the page loaded again');
    await o.page.evaluate(() => window.loadSymbol('ETHUSDT', '15m', '')); await o.page.waitForTimeout(1500);
    assert.strictEqual((await view()).auto, true, 'another coin fits itself');
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

test('what the REST stand-in costs: nothing off screen, next to nothing for a coin that does not trade, a slower pace when REST fails too', async () => {
  let now = NOW + 1000, data = now, down = false;
  const o = await open({ app: true, clock: now, now: () => data, init: hangSockets, fail: () => down });
  const polls = { n: 0 }; o.page.on('request', r => { const u = new URL(r.url()); if (/fapi\/v1\/klines/.test(u.pathname) && u.searchParams.get('limit') === '3') polls.n++; });
  const run = async (s, live) => { const a = polls.n; for (let i = 0; i < s; i++) { now += 1000; if (live) data = now; await o.page.clock.runFor(1000); await o.page.waitForTimeout(8); } return polls.n - a; };
  const got = {};
  try {
    got.quiet = await run(180);                                            // an open socket, no trades
    await o.page.evaluate(() => { window.setActive(false); window.__hang = true; });
    got.hidden = await run(60);
    await o.page.evaluate(() => window.setActive(true));
    got.blocked = await run(60, true);
    down = true; got.allDown = await run(60);
    await o.page.evaluate(() => window.setActive(false));
    got.hiddenBlocked = await run(30);
    console.log('REQUESTS ' + JSON.stringify(got));
    assert.ok(got.quiet >= 1 && got.quiet <= 12, 'quiet coin, 3 min, its socket (which answers nothing here) replaced on the way: ' + got.quiet);
    assert.strictEqual(got.hidden, 0); assert.strictEqual(got.hiddenBlocked, 0);
    assert.ok(got.blocked >= 15 && got.blocked <= 30, 'blocked, 1 min: ' + got.blocked);
    assert.ok(got.allDown <= 10, 'REST down too, 1 min: ' + got.allDown);
    assert.deepStrictEqual(o.errors.filter(e => !/503/.test(e)), []);
  } finally { await o.browser.close(); }
});
