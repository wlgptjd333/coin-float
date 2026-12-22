// Performance report for the live data side (not a pass/fail gate): CPU the chart page spends per second on incoming
// websocket messages with the order-flow features on (footprint, heatmap, depth walls, DOM ladder), fed at a busy
// market's rate: aggTrade ~50/s, depth diffs every 100 ms, kline 4/s. Measured at phone speed (CPU throttled 4×) with
// Chrome's own counters (ScriptDuration, TaskDuration) and a sampling profile of the functions that cost the most.
// Run: node --test --test-concurrency=1 tools/e2e/feed.slow.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const { feed, klinesNow } = require('./feedsim');

async function metrics(cdp) { const { metrics } = await cdp.send('Performance.getMetrics'); const m = {}; metrics.forEach(x => { m[x.name] = x.value; }); return m; }

test('feed report: CPU per second for live messages with footprint, heatmap, depth walls and DOM on (CPU 4× slower)', async () => {
  const f = feed();
  const o = await open({ app: true, iv: '1m', ws: f.ws, klines: klinesNow });
  try {
    const { page } = o, cdp = await o.ctx.newCDPSession(page);
    await cdp.send('Performance.enable'); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    // the default indicator set plus the order-flow features (the first-run profile replaces stored indicators)
    await page.evaluate(() => ['fp', 'heat', 'depth', 'dom'].forEach(k => window.CF.setInd(k, true)));
    await page.waitForTimeout(500);
    const base = await page.evaluate(() => { const a = window.__cf.candles; return a[a.length - 1].close; });
    f.start(base);
    await page.waitForTimeout(6000);                        // warm up: book synced, footprint bins exist
    console.log('FEED streams ' + JSON.stringify(f.names()));
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.waitForTimeout(1000);
    const secs = +(process.env.FEED_SECS || 20);
    const a = await metrics(cdp); const c0 = Object.assign({}, f.counts);
    await cdp.send('Profiler.start');
    await page.waitForTimeout(secs * 1000);
    const { profile } = await cdp.send('Profiler.stop');
    const b = await metrics(cdp);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const per = k => +(1000 * (b[k] - a[k]) / secs).toFixed(1);
    const sent = { trade: f.counts.trade - c0.trade, depth: f.counts.depth - c0.depth, kline: f.counts.kline - c0.kline };
    const r = { secs, sent, scriptMsPerSec: per('ScriptDuration'), taskMsPerSec: per('TaskDuration'), layoutMsPerSec: +(per('LayoutDuration') + per('RecalcStyleDuration')).toFixed(1), heapMB: +(b.JSHeapUsedSize / 1048576).toFixed(1) };
    console.log('FEED ' + JSON.stringify(r));
    const parent = new Map(); profile.nodes.forEach(x => (x.children || []).forEach(ch => parent.set(ch, x.id)));
    const self = new Map(), byId = new Map(profile.nodes.map(x => [x.id, x]));
    profile.samples.forEach((id, i) => self.set(id, (self.get(id) || 0) + (profile.timeDeltas[i] || 0)));
    const agg = new Map();
    self.forEach((us, id) => { const cf = byId.get(id).callFrame; if (/^\((idle|program)\)$/.test(cf.functionName)) return; const k = (cf.functionName || '(anon)') + ' ' + ((cf.url || '').split('/').pop() || '(native)') + ':' + (cf.lineNumber + 1); agg.set(k, (agg.get(k) || 0) + us); });
    [...agg.entries()].sort((x, y) => y[1] - x[1]).slice(0, +(process.env.FEED_TOP || 25)).forEach(([k, us]) => console.log('FEED   ' + (us / 1000 / secs).toFixed(2).padStart(7) + ' ms/s  ' + k));
    // inclusive time by our functions (callers of natives)
        const incl = new Map();
    self.forEach((us, id) => { const seen = new Set(); for (let k = id; k != null; k = parent.get(k)) { const cf = byId.get(k).callFrame; if (!cf.url || /lightweight/.test(cf.url)) continue; const key = (cf.functionName || '(anon)') + ' ' + cf.url.split('/').pop() + ':' + (cf.lineNumber + 1); if (seen.has(key)) continue; seen.add(key); incl.set(key, (incl.get(key) || 0) + us); } });
    // whose time: a native call counts for the script that called it; the test's own websocket stand-in (Playwright's
    // injected script) is apart, so "ours" and "lib" (the chart library) are what a phone would spend
    const owner = id => { for (let k = id; k != null; k = parent.get(k)) { const u = byId.get(k).callFrame.url || ''; if (u) return /lightweight-charts/.test(u) ? 'lib' : /^https?:\/\/127\.0\.0\.1/.test(u) ? 'ours' : 'harness'; } return 'other'; };
    const by = { ours: 0, lib: 0, harness: 0, gc: 0, other: 0 }, files = {};
    self.forEach((us, id) => {
      const cf = byId.get(id).callFrame;
      if (cf.functionName === '(garbage collector)') { by.gc += us; return; }
      if (/^\((idle|program|root)\)$/.test(cf.functionName)) return;
      const ow = owner(id); by[ow] += us;
      if (ow === 'ours') { let fl = ''; for (let k = id; k != null && !fl; k = parent.get(k)) fl = (byId.get(k).callFrame.url || '').split('/').pop(); files[fl] = (files[fl] || 0) + us; }
    });
    const perS = us => +(us / 1000 / secs).toFixed(2);
    console.log('FEED split ms/s ' + JSON.stringify(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, perS(v)]))) + ' ours by file ' + JSON.stringify(Object.fromEntries(Object.entries(files).sort((x, y) => y[1] - x[1]).map(([k, v]) => [k, perS(v)]))));
    console.log('FEED inclusive:');
    [...incl.entries()].sort((x, y) => y[1] - x[1]).slice(0, +(process.env.FEED_TOP || 25)).forEach(([k, us]) => console.log('FEED   ' + (us / 1000 / secs).toFixed(2).padStart(7) + ' ms/s  ' + k));
    // FEED_LINES=name: where inside that function the samples fell (line: ms/s)
    if (process.env.FEED_LINES) {
      const lines = {};
      profile.nodes.forEach(x => { if (x.callFrame.functionName === process.env.FEED_LINES && x.positionTicks) x.positionTicks.forEach(pt => { lines[pt.line] = (lines[pt.line] || 0) + pt.ticks; }); });
      console.log('FEED lines ' + JSON.stringify(Object.entries(lines).sort((x, y) => y[1] - x[1]).slice(0, 15).map(([l, t]) => l + ':' + (t * 0.2 / secs).toFixed(2))));
    }
    f.stop();
    assert.deepStrictEqual(o.errors, []);
  } finally { f.stop(); await o.browser.close(); }
});
