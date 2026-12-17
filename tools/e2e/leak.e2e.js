// Leak gate: each thing a user repeats (interval, coin, indicator sheet, background/foreground, older history) is done
// several times, and after a forced GC we list what stayed: detached DOM elements still referenced (by tag and class),
// window/document listeners added and never removed (by event and the line that added them), running intervals.
// Run: node --test --test-concurrency=1 tools/e2e/leak.e2e.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

const TRACK = () => {
  const live = new Map(), add = EventTarget.prototype.addEventListener, rm = EventTarget.prototype.removeEventListener;
  const key = (t, type) => (t === window ? 'window' : t === document ? 'document' : t === window.visualViewport ? 'visualViewport' : null) && ((t === window ? 'window' : t === document ? 'document' : 'visualViewport') + ' ' + type);
  EventTarget.prototype.addEventListener = function (type, fn, o) {
    const k = key(this, type);
    if (k) { const at = (new Error().stack || '').split('\n').slice(2, 3).join('').replace(/^\s*at\s*/, '').replace(/https?:\/\/[^/]+\//, ''); const m = live.get(fn) || new Map(); m.set(k, at); live.set(fn, m); }
    return add.call(this, type, fn, o);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, o) {
    const k = key(this, type); if (k && live.has(fn)) { live.get(fn).delete(k); if (!live.get(fn).size) live.delete(fn); }
    return rm.call(this, type, fn, o);
  };
  window.__listeners = () => { const c = {}; live.forEach(m => m.forEach((at, k) => { const x = k + ' @ ' + at; c[x] = (c[x] || 0) + 1; })); return c; };
  const iv = new Set(), si = window.setInterval, ci = window.clearInterval;
  window.setInterval = function () { const id = si.apply(window, arguments); iv.add(id); return id; };
  window.clearInterval = function (id) { iv.delete(id); return ci(id); };
  window.__intervals = () => iv.size;
};
async function detached(cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  const proto = await cdp.send('Runtime.evaluate', { expression: 'HTMLElement.prototype' });
  const objs = await cdp.send('Runtime.queryObjects', { prototypeObjectId: proto.result.objectId });
  const r = await cdp.send('Runtime.callFunctionOn', { objectId: objs.objects.objectId, returnByValue: true, functionDeclaration: 'function () { var c = {}, n = 0; this.forEach(function (e) { try { if (e.isConnected) return; } catch (x) { return; } var r = e; while (r.parentNode) r = r.parentNode; if (r.isConnected) return; n++; var k = e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\\s+/).join(".") : ""); c[k] = (c[k] || 0) + 1; }); return { n: n, top: Object.entries(c).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 12) }; }' });
  if (r.exceptionDetails) throw new Error('detached count failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  await cdp.send('Runtime.releaseObject', { objectId: objs.objects.objectId }).catch(() => {});
  return r.result.value;
}
async function state(page, cdp) {
  const d = await detached(cdp);
  const p = await page.evaluate(() => ({ listeners: window.__listeners(), intervals: window.__intervals(), heapMB: +(performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0).toFixed(2) }));
  return Object.assign({ detached: d.n, detachedTop: d.top }, p);
}
function diff(a, b) {
  const out = {}; Object.keys(b.listeners).forEach(k => { const d = b.listeners[k] - (a.listeners[k] || 0); if (d) out[k] = d; });
  return { detached: b.detached - a.detached, intervals: b.intervals - a.intervals, heapMB: +(b.heapMB - a.heapMB).toFixed(2), listenersAdded: out, detachedTop: b.detachedTop };
}
const ACTIONS = {
  interval: async p => { await p.evaluate(() => window.CF.changeInterval('1h')); await p.waitForTimeout(600); await p.evaluate(() => window.CF.changeInterval('15m')); await p.waitForTimeout(600); },
  symbol: async p => { await p.evaluate(() => window.loadSymbol('SOLUSDT', '', '')); await p.waitForTimeout(600); await p.evaluate(() => window.loadSymbol('BTCUSDT', '', '')); await p.waitForTimeout(600); },
  sheet: async p => { await p.evaluate(() => window.CF.openIndicators()); await p.waitForTimeout(250); await p.evaluate(() => window.cfBack()); await p.waitForTimeout(250); },
  alerts: async p => { await p.evaluate(() => window.__alerts.openList()); await p.waitForTimeout(250); await p.evaluate(() => window.cfBack()); await p.waitForTimeout(250); },
  compare: async p => { await p.evaluate(() => window.__cf.openCompare()); await p.waitForTimeout(250); await p.evaluate(() => window.cfBack()); await p.waitForTimeout(250); },
  background: async p => { await p.evaluate(() => window.setActive(false)); await p.waitForTimeout(150); await p.evaluate(() => window.setActive(true)); await p.waitForTimeout(500); },
  history: async p => { await p.evaluate(() => window.__cf.chart.timeScale().setVisibleLogicalRange({ from: -50, to: 150 })); await p.waitForTimeout(600); await p.evaluate(() => window.__cf.chart.timeScale().scrollToRealTime()); await p.waitForTimeout(300); },
  crosshair: async p => { const b = await p.evaluate(() => { const r = window.__cf.chart.panes()[0].getHTMLElement().getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }); for (let i = 0; i < 20; i++) await p.mouse.move(b.x + 20 + i * 10, b.y + b.h / 2); await p.mouse.move(b.x + b.w + 40, b.y - 40); await p.waitForTimeout(200); }
};
test('leaks: repeated actions leave no detached DOM, window listeners or intervals behind', async () => {
  const o = await open({ viewport: { width: 412, height: 860 }, app: true, init: TRACK, storage: { 'cf.compare': JSON.stringify(['ETHUSDT', 'SOLUSDT']) } });
  try {
    const { page } = o, cdp = await o.ctx.newCDPSession(page);
    await page.waitForTimeout(1000);
    for (const name of Object.keys(ACTIONS)) { await ACTIONS[name](page); }        // warm: first-time caches are not leaks
    const res = {};
    for (const name of Object.keys(ACTIONS)) {
      const a = await state(page, cdp);
      for (let k = 0; k < 5; k++) await ACTIONS[name](page);
      const b = await state(page, cdp);
      res[name] = diff(a, b);
      console.log('LEAK ' + name + ' x5 ' + JSON.stringify(res[name]));
    }
    // a leak grows with every repeat; one element kept for the next opening of a sheet is a cache, not a leak
    for (const [name, d] of Object.entries(res)) {
      assert.ok(d.detached <= 2, name + ': detached elements left after 5 repeats: ' + JSON.stringify(d.detachedTop));
      assert.strictEqual(d.intervals, 0, name + ': intervals left running');
      assert.deepStrictEqual(d.listenersAdded, {}, name + ': window / document listeners never removed');
    }
    assert.deepStrictEqual(o.errors, []);
  } finally { await o.browser.close(); }
});
