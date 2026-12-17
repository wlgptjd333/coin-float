// Perceived speed report (not a pass/fail gate): how long a coin or interval change, and opening the chart again, keep
// the screen without candles, and how long the main thread is blocked meanwhile. At phone speed (CPU 4x slower) with a
// 300 ms round trip on every exchange request. Lines start with "PERF OPEN" in the test output.
// Run: node --test --test-concurrency=1 tools/e2e/open.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const PHONE = { width: 412, height: 860 };
const LATENCY = 300;
const SEC = { '15m': 900, '1h': 3600 };
const PRICE = { BTCUSDT: [80000, 110000], ETHUSDT: [2500, 3800], SOLUSDT: [100, 180] };

// Run `act` in the page, then watch every animation frame until the chart shows candles of `sym` / `iv` (shown) and the
// candles from the network (fresh). Long tasks (> 50 ms) in between are the time the screen could not move.
async function timeIt(page, cdp, label, act, sym, iv) {
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start');
  const m0 = (await cdp.send('Performance.getMetrics')).metrics.find(x => x.name === 'ScriptDuration').value;
  const r = await page.evaluate(([act, sym, iv, lo, hi, sec]) => new Promise(res => {
    const longs = []; let po = null;
    try { po = new PerformanceObserver(l => l.getEntries().forEach(e => longs.push([e.startTime, e.duration]))); po.observe({ type: 'longtask' }); } catch (e) { /* no long task API */ }
    const ok = () => {
      const a = window.__cf.candles, ld = document.getElementById('loading');
      if (!a.length || a.length < 3 || (ld && ld.className !== 'hide')) return false;
      const c = a[a.length - 1].close; return c >= lo && c <= hi && a[a.length - 1].time - a[a.length - 2].time === sec;
    };
    const t0 = performance.now(); let shown = 0;
    // eslint-disable-next-line no-new-func
    new Function(act)();
    const poll = now => {
      if (!shown && ok()) shown = now - t0;
      const fresh = shown && window.__cf.fresh !== false;
      if (fresh || now - t0 > 15000) {
        const end = now; if (po) po.disconnect();
        const ls = longs.filter(x => x[0] >= t0 - 1 && x[0] <= end);
        return res({ shownMs: +shown.toFixed(0), freshMs: +(fresh ? end - t0 : -1).toFixed(0), longTasks: ls.length,
          longestMs: +(ls.reduce((m, x) => Math.max(m, x[1]), 0)).toFixed(0), blockedMs: +(ls.reduce((s, x) => s + x[1], 0)).toFixed(0) });
      }
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  }), [act, sym, iv, PRICE[sym][0], PRICE[sym][1], SEC[iv]]);
  const m1 = (await cdp.send('Performance.getMetrics')).metrics.find(x => x.name === 'ScriptDuration').value;
  r.scriptMs = +((m1 - m0) * 1000).toFixed(0);
  const { profile } = await cdp.send('Profiler.stop');
  console.log('PERF OPEN ' + label.padEnd(34) + ' ' + JSON.stringify(r));
  // where the time went: self time per function (a native call counts for itself)
  const byId = new Map(profile.nodes.map(n => [n.id, n])), self = new Map();
  profile.samples.forEach((id, i) => {
    const cf = byId.get(id).callFrame;
    if (/^\((idle|program)\)$/.test(cf.functionName)) return;
    const k = (cf.functionName || '(anon)') + ' ' + ((cf.url || '').split('/').pop() || '(native)') + ':' + (cf.lineNumber + 1);
    self.set(k, (self.get(k) || 0) + (profile.timeDeltas[i] || 0));
  });
  [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([k, us]) => console.log('PERF OPEN   ' + (us / 1000).toFixed(1).padStart(7) + ' ms  ' + k));
  return r;
}

test('perceived speed: coin and interval changes and opening the chart again, at phone speed with a 300 ms network', async () => {
  const o = await open({ viewport: PHONE, app: true, latency: LATENCY });
  try {
    const { page } = o; let cdp = await o.ctx.newCDPSession(page);
    const slow = async () => { await cdp.send('Performance.enable'); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); };
    await slow(); await page.waitForTimeout(1500);
    const R = {};
    R.coinNew = await timeIt(page, cdp, 'coin, first time (BTC → ETH)', "window.loadSymbol('ETHUSDT', '', '')", 'ETHUSDT', '15m');
    await page.waitForTimeout(2500);
    R.coinBack = await timeIt(page, cdp, 'coin, seen before (ETH → BTC)', "window.loadSymbol('BTCUSDT', '', '')", 'BTCUSDT', '15m');
    await page.waitForTimeout(2500);
    R.ivNew = await timeIt(page, cdp, 'interval, first time (15m → 1h)', "window.CF.changeInterval('1h')", 'BTCUSDT', '1h');
    await page.waitForTimeout(2500);
    R.ivBack = await timeIt(page, cdp, 'interval, seen before (1h → 15m)', "window.CF.changeInterval('15m')", 'BTCUSDT', '15m');
    await page.waitForTimeout(2500);
    // the app opened again: a new page with the same storage, then the app hands it the coin as on start
    await page.evaluate(() => window.setActive && window.setActive(false)); await page.waitForTimeout(500);
    await page.reload(); cdp = await o.ctx.newCDPSession(page); await slow();
    // page start to its load event (scripts fetched, parsed and run): where the app hands it the coin. Measured at full
    // speed here (throttling starts with the new page's session); the WebView's own start-up is not in it.
    R.boot = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { domReadyMs: +n.domContentLoadedEventEnd.toFixed(0), loadMs: +n.loadEventEnd.toFixed(0) }; });
    console.log('PERF OPEN page start (full speed)            ' + JSON.stringify(R.boot));
    await page.waitForTimeout(600);
    R.reopen = await timeIt(page, cdp, 'chart opened again (BTC 15m)', "window.loadSymbol('BTCUSDT', '15m', ''); window.setImmersive && window.setImmersive(false)", 'BTCUSDT', '15m');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    console.log('PERF OPEN SUMMARY ' + JSON.stringify(R));
    Object.entries(R).forEach(([k, r]) => k === 'boot' || assert.ok(r.shownMs > 0, 'candles never showed: ' + k));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

// the chart page started at phone speed: scripts parsed and run (load event), then the first candles (BTC 15m was seen
// a moment before, so with the candle cache they come from it). Android starting the WebView itself is not in this number.
test('perceived speed: the chart page started at phone speed', async () => {
  const o = await open({ viewport: PHONE, app: true, latency: LATENCY });
  try {
    const page = await o.ctx.newPage(), cdp = await o.ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.goto(new URL('chart.html', o.page.url()).href, { waitUntil: 'load' });
    const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { domReadyMs: +n.domContentLoadedEventEnd.toFixed(0), loadMs: +n.loadEventEnd.toFixed(0) }; });
    await cdp.send('Performance.enable');
    const r = await timeIt(page, cdp, 'first candles after the page loaded', "window.loadSymbol('BTCUSDT', '15m', ''); window.setImmersive && window.setImmersive(false)", 'BTCUSDT', '15m');
    console.log('PERF OPEN COLD ' + JSON.stringify(Object.assign({}, nav, { thenShownMs: r.shownMs, totalMs: nav.loadMs + r.shownMs })));
  } finally { await o.browser.close(); }
});
