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
const STORAGE = { 'cf.compare': JSON.stringify(['ETHUSDT', 'SOLUSDT']), 'cf.indProfileInitV129': 'true', 'cf.indDefaultsV165': 'true' };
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
        if (i >= steps) { gaps.sort((a, b) => a - b); return res({ frames: steps, p50: +gaps[gaps.length >> 1].toFixed(1), p95: +gaps[Math.floor(gaps.length * 0.95)].toFixed(1), max: +gaps[gaps.length - 1].toFixed(1) }); }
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
    await page.waitForTimeout(1500);
    R.idle = await measure(cdp, 'idle 10 s (no ticks)', () => page.waitForTimeout(10000));
    console.log('PERF SUMMARY ' + JSON.stringify(Object.fromEntries(Object.entries(R).map(([k, v]) => [k, { task: v.task, script: v.script, cpuPct: v.cpuPct, perFrameMs: v.frames ? +(v.task / v.frames).toFixed(2) : undefined }]))));
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});
