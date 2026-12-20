// Perceived speed report (not a pass/fail gate): how long a coin or interval change, and opening the chart again, keep
// the screen without candles, and how long the main thread is blocked meanwhile. At phone speed (CPU 4x slower) with a
// 300 ms round trip on every exchange request. Every scenario runs twice in fresh browsers: with the candle cache and
// prefetch switched off (the behaviour before them) and on, so the two columns come from the same code and machine.
// Lines start with "PERF OPEN" in the test output.
// Run: node --test --test-concurrency=1 tools/e2e/open.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const PHONE = { width: 412, height: 860 };
const LATENCY = 300;
const SEC = { '15m': 900, '1h': 3600 };
const PRICE = { BTCUSDT: [80000, 110000], ETHUSDT: [2500, 3800], SOLUSDT: [100, 180], DOGEUSDT: [20, 80] };
const OFF = 'if (window.__cf) { window.__cf.bc.STALE = -1; if (window.__cf.pf) window.__cf.pf.MAX = 0; }';

// Run `act` in the page, then watch every animation frame until the chart shows candles of `sym` / `iv` (shown) and
// the candles from the network (fresh); then two more frames and a short pause, so the chart library's own drawing of
// them is counted too. Long tasks (> 50 ms) in that time are moments the screen could not move.
// fromNav: count from the page's start (a reopened chart) instead of from the action.
async function timeIt(page, cdp, label, act, sym, iv, fromNav) {
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start');
  const m0 = (await cdp.send('Performance.getMetrics')).metrics.find(x => x.name === 'ScriptDuration').value;
  const r = await page.evaluate(([act, sym, iv, lo, hi, sec, fromNav]) => new Promise(res => {
    const longs = []; let po = null;
    try { po = new PerformanceObserver(l => l.getEntries().forEach(e => longs.push([e.startTime, e.duration]))); po.observe({ type: 'longtask', buffered: !!fromNav }); } catch (e) { /* no long task API */ }
    const ok = () => {
      const a = window.__cf.candles, ld = document.getElementById('loading');
      if (!a.length || a.length < 3 || (ld && ld.className !== 'hide')) return false;
      const c = a[a.length - 1].close; return c >= lo && c <= hi && a[a.length - 1].time - a[a.length - 2].time === sec;
    };
    const t0 = fromNav ? 0 : performance.now(); let shown = 0, fresh = 0;
    // eslint-disable-next-line no-new-func
    new Function(act)();
    const done = () => {
      const end = performance.now(); if (po) po.disconnect();
      const ls = longs.filter(x => x[0] + x[1] >= t0 && x[0] <= end);
      res({ shownMs: +shown.toFixed(0), freshMs: +(fresh || -1).toFixed(0), longTasks: ls.length,
        longestMs: +(ls.reduce((m, x) => Math.max(m, x[1]), 0)).toFixed(0), blockedMs: +(ls.reduce((s, x) => s + x[1], 0)).toFixed(0) });
    };
    const poll = () => {
      const now = performance.now();
      if (!shown && ok()) shown = now - t0;
      if (shown && !fresh && window.__cf.fresh !== false) fresh = now - t0;
      if (fresh || now - t0 > 15000) { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 100))); return; }
      requestAnimationFrame(poll);
    };
    poll();
  }), [act, sym, iv, PRICE[sym][0], PRICE[sym][1], SEC[iv], !!fromNav]);
  const m1 = (await cdp.send('Performance.getMetrics')).metrics.find(x => x.name === 'ScriptDuration').value;
  r.scriptMs = +((m1 - m0) * 1000).toFixed(0);
  const { profile } = await cdp.send('Profiler.stop');
  console.log('PERF OPEN ' + label.padEnd(56) + ' ' + JSON.stringify(r));
  // where the time went: self time per function (a native call counts for itself)
  const byId = new Map(profile.nodes.map(n => [n.id, n])), self = new Map();
  profile.samples.forEach((id, i) => {
    const cf = byId.get(id).callFrame;
    if (/^\((idle|program)\)$/.test(cf.functionName)) return;
    const k = (cf.functionName || '(anon)') + ' ' + ((cf.url || '').split('/').pop() || '(native)') + ':' + (cf.lineNumber + 1);
    self.set(k, (self.get(k) || 0) + (profile.timeDeltas[i] || 0));
  });
  [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([k, us]) => console.log('PERF OPEN   ' + (us / 1000).toFixed(1).padStart(7) + ' ms  ' + k));
  return r;
}

async function run(off) {
  const tag = off ? '[off]' : '[on] ';
  const o = await open({ viewport: PHONE, app: true, latency: LATENCY });
  try {
    const { page } = o; let cdp = await o.ctx.newCDPSession(page);
    const slow = async () => { await cdp.send('Performance.enable'); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); };
    const pre = off ? OFF : '';
    if (off) await page.evaluate(OFF);
    await slow();
    const R = {};
    // battery: requests to the exchanges and main-thread time with nobody touching the screen, after a switch (the
    // cache saves, a prefetch), on an untouched chart and in the background. Radio and CPU time are what a phone's
    // battery pays for here; this counts them in the browser, not on a phone.
    const B = {};
    const quiet = async (k, label, act, ms) => {
      let req = 0; const on = r => { if (/^https?:/.test(r.url()) && !/127\.0\.0\.1/.test(r.url())) req++; };
      const g = async () => { const m = (await cdp.send('Performance.getMetrics')).metrics; return [m.find(x => x.name === 'TaskDuration').value, m.find(x => x.name === 'ScriptDuration').value]; };
      page.on('request', on); const a = await g();
      // long tasks (> 50 ms): moments the screen could not move
      await page.evaluate(() => { window.__lt = []; try { window.__ltPo = new PerformanceObserver(l => l.getEntries().forEach(e => window.__lt.push(e.duration))); window.__ltPo.observe({ type: 'longtask' }); } catch (e) { /* none */ } });
      if (act) await page.evaluate(act);
      await page.waitForTimeout(ms);
      const b = await g(); page.off('request', on);
      const lt = await page.evaluate(() => { if (window.__ltPo) window.__ltPo.disconnect(); return window.__lt; });
      B[k] = { requests: req, taskMs: +((b[0] - a[0]) * 1000).toFixed(0), scriptMs: +((b[1] - a[1]) * 1000).toFixed(0), longTasks: lt.length, longestMs: +Math.max(0, ...lt).toFixed(0) };
      console.log('PERF OPEN ' + (tag + ' ' + label).padEnd(62) + ' ' + JSON.stringify(B[k]));
    };
    await quiet('firstLoad', 'battery: the 8 s after the chart loaded (prefetch included)', '', 8000);
    const go = async (k, label, act, sym, iv) => { R[k] = await timeIt(page, cdp, tag + ' ' + label, pre + act, sym, iv); await page.waitForTimeout(7000); };    // the prefetch after a load (4 s, then a few requests) is over before the next
    await go('coinOther', 'coin, first time, not in the watchlist (BTC → DOGE)', "window.loadSymbol('DOGEUSDT', '', '')", 'DOGEUSDT', '15m');
    await go('coinList', 'coin, first time, in the watchlist (DOGE → ETH)', "window.loadSymbol('ETHUSDT', '', '')", 'ETHUSDT', '15m');
    await go('coinBack', 'coin, seen before (ETH → BTC)', "window.loadSymbol('BTCUSDT', '', '')", 'BTCUSDT', '15m');
    await go('ivNew', 'interval, first time (15m → 1h)', "window.CF.changeInterval('1h')", 'BTCUSDT', '1h');
    await go('ivBack', 'interval, seen before (1h → 15m)', "window.CF.changeInterval('15m')", 'BTCUSDT', '15m');
    await quiet('afterSwitch', 'battery: a switch and the 15 s after it (BTC → SOL)', pre + "window.loadSymbol('SOLUSDT', '', '')", 15000);
    await quiet('idle', 'battery: chart open, untouched, 20 s', '', 20000);
    await quiet('background', 'battery: the app in the background, 20 s', 'window.setActive(false)', 20000);
    await page.evaluate(() => window.setActive(true)); await page.waitForTimeout(1500);
    // the app opened again: a new page with the same storage; the app hands it the coin when the page has loaded,
    // counted from the page's start
    await page.evaluate(() => window.setActive && window.setActive(false)); await page.waitForTimeout(500);
    await page.reload(); cdp = await o.ctx.newCDPSession(page); await slow();
    R.reopen = await timeIt(page, cdp, tag + ' chart opened again, from page start (BTC 15m)', pre + "window.loadSymbol('BTCUSDT', '15m', ''); window.setImmersive && window.setImmersive(false)", 'BTCUSDT', '15m', true);
    console.log('PERF OPEN SUMMARY ' + tag + ' ' + JSON.stringify(R));
    Object.entries(R).forEach(([k, r]) => assert.ok(r.shownMs > 0, 'candles never showed: ' + k));
    assert.strictEqual(B.background.requests, 0, 'no request in the background');
    assert.deepStrictEqual(o.errors, []);
    return { R, B };
  } finally { await o.browser.close(); }
}

test('perceived speed: coin and interval changes and reopening, cache off vs on, at phone speed with a 300 ms network', async () => {
  const x = await run(true), y = await run(false), a = x.R, b = y.R;
  Object.keys(x.B).forEach(k => console.log('PERF OPEN COMPARE ' + k.padEnd(11) + ' requests ' + x.B[k].requests + ' → ' + y.B[k].requests + ', task ' + x.B[k].taskMs + ' → ' + y.B[k].taskMs + ' ms, script ' + x.B[k].scriptMs + ' → ' + y.B[k].scriptMs + ' ms, long tasks ' + x.B[k].longTasks + ' → ' + y.B[k].longTasks + ' (longest ' + x.B[k].longestMs + ' → ' + y.B[k].longestMs + ' ms)'));
  Object.keys(a).forEach(k => console.log('PERF OPEN COMPARE ' + k.padEnd(10) + ' shown ' + a[k].shownMs + ' → ' + b[k].shownMs + ' ms, blocked ' + a[k].blockedMs + ' → ' + b[k].blockedMs + ' ms, longest ' + a[k].longestMs + ' → ' + b[k].longestMs + ' ms, script ' + a[k].scriptMs + ' → ' + b[k].scriptMs + ' ms'));
});
