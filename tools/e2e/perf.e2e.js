// Performance report for the chart page (not a pass/fail gate): CPU time the page spends while you scroll, zoom, move
// the crosshair, watch live prices tick, and sit idle, plus the functions that cost the most. Numbers come from Chrome's
// own counters (CDP Performance.getMetrics: TaskDuration = all main-thread work, ScriptDuration = JS) and a sampling
// profile, so they are comparable run to run on the same machine. Lines start with "PERF" in the test output.
// Run: node --test --test-concurrency=1 tools/e2e/perf.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const PHONE = { width: 412, height: 860 };
const STORAGE = { 'cf.compare': JSON.stringify(['ETHUSDT', 'SOLUSDT']) };   // otherwise a fresh install: the default indicator set
const ms = s => +(s * 1000).toFixed(1);

async function metrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics'); const m = {};
  metrics.forEach(x => { m[x.name] = x.value; }); return m;
}
// run fn, return main-thread and JS time it cost, the heap after it, and the top functions by self time
async function measure(cdp, label, fn) {
  await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
  const a = await metrics(cdp);
  await cdp.send('Profiler.start');
  const t0 = Date.now(), extra = await fn();
  const { profile } = await cdp.send('Profiler.stop');
  const b = await metrics(cdp), wall = (Date.now() - t0) / 1000;
  const r = { label, wall: +wall.toFixed(2), task: ms(b.TaskDuration - a.TaskDuration), script: ms(b.ScriptDuration - a.ScriptDuration),
    layout: ms((b.LayoutDuration - a.LayoutDuration) + (b.RecalcStyleDuration - a.RecalcStyleDuration)), heapMB: +(b.JSHeapUsedSize / 1048576).toFixed(1),
    cpuPct: +(100 * (b.TaskDuration - a.TaskDuration) / wall).toFixed(1) };
  Object.assign(r, extra || {});
  // self time per function
  const self = new Map(), byId = new Map(profile.nodes.map(n => [n.id, n]));
  profile.samples.forEach((id, i) => { self.set(id, (self.get(id) || 0) + (profile.timeDeltas[i] || 0)); });
  const agg = new Map();
  self.forEach((us, id) => {
    const cf = byId.get(id).callFrame, file = (cf.url || '').split('/').pop() || '(native)';
    if (/^\((idle|program|garbage collector)\)$/.test(cf.functionName) && !cf.url) { agg.set(cf.functionName, (agg.get(cf.functionName) || 0) + us); return; }
    const key = (cf.functionName || '(anon)') + ' ' + file + ':' + (cf.lineNumber + 1);
    agg.set(key, (agg.get(key) || 0) + us);
  });
  const top = [...agg.entries()].filter(([k]) => !/^\((idle|program)\)$/.test(k)).sort((x, y) => y[1] - x[1]).slice(0, 15);
  // whose time: a native call (canvas, Intl, Map...) counts for the script that called it, so "ours" is everything our
  // files asked for and "lib" everything the chart library did; gc and the browser's own work are apart
  const parent = new Map(); profile.nodes.forEach(n => (n.children || []).forEach(c => parent.set(c, n.id)));
  const owner = id => { for (let k = id; k != null; k = parent.get(k)) { const u = byId.get(k).callFrame.url || ''; if (u) return /lightweight-charts/.test(u) ? 'lib' : 'ours'; } return null; };
  const by = { ours: 0, lib: 0, gc: 0, other: 0 }, ourFiles = {};
  self.forEach((us, id) => {
    const cf = byId.get(id).callFrame;
    if (cf.functionName === '(garbage collector)') { by.gc += us; return; }
    if (/^\((idle|program|root)\)$/.test(cf.functionName)) { by.other += us; return; }
    const o = owner(id); by[o || 'other'] += us;
    if (o === 'ours') { let f = ''; for (let k = id; k != null && !f; k = parent.get(k)) f = (byId.get(k).callFrame.url || '').split('/').pop(); ourFiles[f] = (ourFiles[f] || 0) + us; }
  });
  r.ours = +(by.ours / 1000).toFixed(1); r.lib = +(by.lib / 1000).toFixed(1); r.gc = +(by.gc / 1000).toFixed(1);
  if (r.frames) { r.oursPerFrame = +(r.ours / r.frames).toFixed(3); r.libPerFrame = +(r.lib / r.frames).toFixed(3); }
  r.ourFiles = Object.fromEntries(Object.entries(ourFiles).sort((a, b) => b[1] - a[1]).map(([f, us]) => [f, +(us / 1000).toFixed(1)]));
  console.log('PERF ' + JSON.stringify(r));
  top.forEach(([k, us]) => console.log('PERF   ' + (us / 1000).toFixed(1).padStart(7) + ' ms  ' + k));
  return r;
}
// live ticks on the current candle, like the market stream
function ticker() {
  const socks = [];
  return {
    ws: ws => { if (/fstream|market/.test(ws.url())) socks.push(ws); },
    run(page, perSec, seconds) {
      return new Promise(res => {
        let n = 0, last = null;
        const send = async () => {
          if (!last) last = await page.evaluate(() => { const a = window.__cf.candles; const x = a[a.length - 1]; return { t: x.time, c: x.close }; });
          const p = (last.c * (1 + Math.sin(++n) * 0.0005)).toFixed(2), q = (k, s) => JSON.stringify({ stream: s.toLowerCase() + '@kline_15m', data: { e: 'kline', s, k } });
          const k = { t: last.t * 1000, T: last.t * 1000 + 899999, s: 'BTCUSDT', i: '15m', o: p, h: p, l: p, c: p, v: '10', x: false, q: '1000', V: '5', Q: '500', n: 10 };
          const tr = JSON.stringify({ stream: 'btcusdt@aggTrade', data: { e: 'aggTrade', s: 'BTCUSDT', p, q: '0.01', T: last.t * 1000 + n, m: n % 2 === 0 } });
          socks.forEach(ws => { try { ws.send(q(k, 'BTCUSDT')); ws.send(tr); } catch (e) { /* closed */ } });
    };
        const iv = setInterval(send, 1000 / perSec);
        setTimeout(() => { clearInterval(iv); res({ ticks: n }); }, seconds * 1000);
      });
    }
  };
}

test('perf report: scroll, zoom, crosshair, live ticks and idle with default indicators and two compared coins', async () => {
  const t = ticker();
  const o = await open({ viewport: PHONE, app: true, ws: t.ws, storage: STORAGE });
  try {
    const { page } = o, cdp = await o.ctx.newCDPSession(page);
    await cdp.send('Performance.enable'); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await page.waitForFunction(() => { const m = window.__cf.cmp; return m && m.data.ETHUSDT && m.data.ETHUSDT.f > 0 && m.painted > 0; }, null, { timeout: 8000 });
    // older history so zoom-out has thousands of candles, like a real session
    for (let k = 0; k < 4; k++) { await page.evaluate(() => window.__cf.chart.timeScale().setVisibleLogicalRange({ from: -50, to: 150 })); await page.waitForTimeout(700); }
    await page.evaluate(() => window.__cf.chart.timeScale().scrollToRealTime()); await page.waitForTimeout(800);
    const bars = await page.evaluate(() => window.__cf.candles.length);
    console.log('PERF candles loaded: ' + bars);
    // frames in the page: one range change per animation frame, like a finger drag
    const frames = (kind, steps) => page.evaluate(([kind, steps]) => new Promise(res => {
      const ts = window.__cf.chart.timeScale(), n = window.__cf.candles.length, gaps = [];
      let i = 0, prev = performance.now();
      const step = now => {
        gaps.push(now - prev); prev = now;
        if (i >= steps) { gaps.shift(); const late = gaps.filter(g => g > 25).length; gaps.sort((a, b) => a - b); return res({ frames: steps, late, p50: +gaps[gaps.length >> 1].toFixed(1), p95: +gaps[Math.floor(gaps.length * 0.95)].toFixed(1), max: +gaps[gaps.length - 1].toFixed(1) }); }
        const k = i++;
        if (kind === 'pan') { const off = 600 - k * 0.8; ts.setVisibleLogicalRange({ from: n - off - 90, to: n - off }); }
        else { const w = 80 + (k < steps / 2 ? k : steps - k) * 12; ts.setVisibleLogicalRange({ from: n - w, to: n + 3 }); }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }), [kind, steps]);
    const R = {};
    R.pan = await measure(cdp, 'pan 600 frames', () => frames('pan', 600));
    await page.waitForTimeout(500);
    // ten short drags with a 400 ms stop after each: what settles after a drag (the compare base, the axis) is counted too
    R.drags = await measure(cdp, 'pan 10 drags × 40 frames, 400 ms stops', async () => {
      const out = [];
      for (let d = 0; d < 10; d++) {
        out.push(await page.evaluate(d => new Promise(res => {
          const ts = window.__cf.chart.timeScale(), n = window.__cf.candles.length; let i = 0;
          const step = () => { if (i >= 40) return res(1); const off = 300 - d * 25 - i++ * 0.6; ts.setVisibleLogicalRange({ from: n - off - 90, to: n - off }); requestAnimationFrame(step); };
          requestAnimationFrame(step);
        }), d));
        await page.waitForTimeout(400);
      }
      return { frames: 400 };
    });
    await page.waitForTimeout(500);
    R.zoom = await measure(cdp, 'zoom 300 frames (80 → 1880 candles → 80)', () => frames('zoom', 300));
    await page.evaluate(() => window.__cf.chart.timeScale().scrollToRealTime()); await page.waitForTimeout(800);
    const box = await page.evaluate(() => { const r = window.__cf.chart.panes()[0].getHTMLElement().getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    R.cross = await measure(cdp, 'crosshair 300 moves', async () => {
      for (let i = 0; i < 300; i++) await page.mouse.move(box.x + 10 + (i % 150) * (box.w - 80) / 150, box.y + box.h * (0.3 + 0.4 * Math.sin(i / 20)));
      await page.mouse.move(box.x + box.w + 50, box.y - 50);
    });
    await page.waitForTimeout(500);
    R.live = await measure(cdp, 'live ticks 10/s for 10 s', () => t.run(page, 10, 10));
    // the same with every indicator point sent (no pixel gate), on the same machine and run: what the gate saves
    await page.waitForTimeout(1500); await page.evaluate(() => { window.__cf.gate.on = false; });
    R.liveRaw = await measure(cdp, 'live ticks 10/s for 10 s, every indicator point sent', () => t.run(page, 10, 10));
    await page.evaluate(() => { window.__cf.gate.on = true; });
    await page.waitForTimeout(1500);
    R.idle = await measure(cdp, 'idle 10 s (no ticks)', () => page.waitForTimeout(10000));
    // the same at phone speed: the CPU slowed 4× (Chrome's CPU throttling), where a frame over 16.7 ms is a dropped frame
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.evaluate(() => window.__cf.chart.timeScale().scrollToRealTime()); await page.waitForTimeout(800);
    R.pan4 = await measure(cdp, 'phone speed (CPU 4× slower): pan 300 frames', () => frames('pan', 300));
    await page.waitForTimeout(500);
    R.zoom4 = await measure(cdp, 'phone speed (CPU 4× slower): zoom 200 frames', () => frames('zoom', 200));
    await page.evaluate(() => window.__cf.chart.timeScale().scrollToRealTime()); await page.waitForTimeout(800);
    R.live4 = await measure(cdp, 'phone speed (CPU 4× slower): live ticks 10/s for 10 s', () => t.run(page, 10, 10));
    await page.waitForTimeout(1500); await page.evaluate(() => { window.__cf.gate.on = false; });
    R.live4raw = await measure(cdp, 'phone speed (CPU 4× slower): live ticks 10/s for 10 s, every indicator point sent', () => t.run(page, 10, 10));
    await page.evaluate(() => { window.__cf.gate.on = true; });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    console.log('PERF SUMMARY ' + JSON.stringify(Object.fromEntries(Object.entries(R).map(([k, v]) => [k, { task: v.task, script: v.script, ours: v.ours, lib: v.lib, cpuPct: v.cpuPct, perFrameMs: v.frames ? +(v.task / v.frames).toFixed(2) : undefined, oursPerFrame: v.oursPerFrame, late: v.late }]))));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});

// Leaks and waste over a session: the same things done many times (interval, coin, compare list, indicator sheet, live
// candles) must leave the page as it was. Counted after a forced GC: JS heap, DOM nodes, event listeners, running
// intervals, stream subscriptions, stored bytes. Then 10 idle seconds: how often the page still wakes (timers, animation
// frames) when nothing changes, which is battery.
const COUNTERS = () => {
  const iv = new Set(), si = window.setInterval, ci = window.clearInterval, st = window.setTimeout, raf = window.requestAnimationFrame;
  const c = window.__wake = { timeouts: 0, intervals: 0, frames: 0, live: () => iv.size };
  window.setInterval = function (fn, ms) { const a = [].slice.call(arguments, 2); const id = si(function () { c.intervals++; return typeof fn === 'function' ? fn.apply(this, a) : undefined; }, ms); iv.add(id); return id; };
  window.clearInterval = function (id) { iv.delete(id); return ci(id); };
  window.setTimeout = function (fn, ms) { const a = [].slice.call(arguments, 2); return st(function () { c.timeouts++; return typeof fn === 'function' ? fn.apply(this, a) : undefined; }, ms); };
  window.requestAnimationFrame = function (fn) { return raf(function (t) { c.frames++; fn(t); }); };
};
test('perf report: leaks and idle wake-ups over a session with the default indicators, alerts and two compared coins', async () => {
  const t = ticker();
  const o = await open({ viewport: PHONE, app: true, ws: t.ws, storage: STORAGE, init: COUNTERS });
  try {
    const { page } = o, cdp = await o.ctx.newCDPSession(page);
    await cdp.send('Performance.enable');
    await page.waitForFunction(() => { const m = window.__cf.cmp; return m && m.data.ETHUSDT && m.data.ETHUSDT.f > 0 && m.painted > 0; }, null, { timeout: 8000 });
    const snap = async () => {
      await cdp.send('HeapProfiler.collectGarbage'); await page.waitForTimeout(100); await cdp.send('HeapProfiler.collectGarbage');
      const m = await metrics(cdp);
      const p = await page.evaluate(() => {
        const CF = window.CF, subs = st => Object.keys(st.subs).reduce((a, k) => a + st.subs[k].length, 0);
        let bytes = 0; const big = [];
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), v = localStorage.getItem(k) || ''; bytes += k.length + v.length; big.push([k, v.length]); }
        big.sort((a, b) => b[1] - a[1]);
        return { intervals: window.__wake.live(), market: subs(CF.streams.market), pub: subs(CF.streams.pub), hooks: CF.streams.market.hooks.length + CF.streams.pub.hooks.length,
          series: window.__cf.chart.panes().reduce((a, pn) => a + pn.getSeries().length, 0), panes: window.__cf.chart.panes().length, lsKB: +(bytes / 1024).toFixed(1), lsTop: big.slice(0, 6).map(x => x[0] + ' ' + (x[1] / 1024).toFixed(1) + 'KB') };
      });
      return Object.assign({ heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(2), nodes: m.Nodes, listeners: m.JSEventListeners }, p);
    };
    const ivs = ['1h', '5m', '15m'], coins = ['SOLUSDT', 'ETHUSDT', 'BTCUSDT'];
    const cycle = async k => {
      await page.evaluate(iv => window.CF.changeInterval(iv), ivs[k % 3]); await page.waitForTimeout(700);
      await page.evaluate(s => window.loadSymbol(s, '', ''), coins[k % 3]); await page.waitForTimeout(700);
      await page.evaluate(() => { window.CF.openIndicators(); }); await page.waitForTimeout(200);
      await page.evaluate(() => { window.cfBack && window.cfBack(); }); await page.waitForTimeout(200);
      await page.evaluate(() => { window.setActive(false); }); await page.waitForTimeout(100);
      await page.evaluate(() => { window.setActive(true); }); await page.waitForTimeout(500);
      await page.evaluate(() => window.__cf.chart.timeScale().setVisibleLogicalRange({ from: -50, to: 150 })); await page.waitForTimeout(500);
      await page.evaluate(() => window.__cf.chart.timeScale().scrollToRealTime()); await page.waitForTimeout(300);
    };
    // one round of every interval and coin first: the history each one loads and the sheets built on first use are
    // caches, made once; a leak is what keeps growing after that
    for (let k = 0; k < 3; k++) await cycle(k);
    await page.evaluate(() => window.CF.changeInterval('15m')); await page.waitForTimeout(700);
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '', '')); await page.waitForTimeout(1500);
    const a = await snap();
    console.log('PERF LEAK start ' + JSON.stringify(a));
    for (let k = 0; k < 6; k++) await cycle(k);
    await page.evaluate(() => window.CF.changeInterval('15m')); await page.waitForTimeout(700);
    await page.evaluate(() => window.loadSymbol('BTCUSDT', '', '')); await page.waitForTimeout(1500);
    const b = await snap();
    console.log('PERF LEAK end   ' + JSON.stringify(b));
    console.log('PERF LEAK delta ' + JSON.stringify({ heapMB: +(b.heapMB - a.heapMB).toFixed(2), nodes: b.nodes - a.nodes, listeners: b.listeners - a.listeners, intervals: b.intervals - a.intervals, market: b.market - a.market, pub: b.pub - a.pub, hooks: b.hooks - a.hooks, series: b.series - a.series, lsKB: +(b.lsKB - a.lsKB).toFixed(1) }));
    // idle: nothing on the wire, nothing touched
    await page.waitForTimeout(1500);
    const w0 = await page.evaluate(() => Object.assign({}, window.__wake));
    await page.waitForTimeout(10000);
    const w1 = await page.evaluate(() => Object.assign({}, window.__wake));
    console.log('PERF IDLE wakeups/10s ' + JSON.stringify({ timeouts: w1.timeouts - w0.timeouts, intervals: w1.intervals - w0.intervals, frames: w1.frames - w0.frames }));
    // hidden (app in the background): the page should not wake at all beyond the socket keep-alives
    await page.evaluate(() => window.setActive(false)); await page.waitForTimeout(1000);
    const h0 = await page.evaluate(() => Object.assign({}, window.__wake));
    await page.waitForTimeout(10000);
    const h1 = await page.evaluate(() => Object.assign({}, window.__wake));
    console.log('PERF HIDDEN wakeups/10s ' + JSON.stringify({ timeouts: h1.timeouts - h0.timeouts, intervals: h1.intervals - h0.intervals, frames: h1.frames - h0.frames }));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});
