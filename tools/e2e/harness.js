// Browser tests for the chart page: serves app/src/main/assets (+ web/) on a local port the way pages.yml assembles
// it, and answers every exchange API with deterministic fake data, so the page runs with no network.
'use strict';
const { chromium } = require('playwright');
const IVMS = { '1m': 6e4, '3m': 18e4, '5m': 3e5, '15m': 9e5, '30m': 18e5, '1h': 36e5, '2h': 72e5, '4h': 144e5, '6h': 216e5, '8h': 288e5, '12h': 432e5, '1d': 864e5, '3d': 2592e5, '1w': 6048e5, '1M': 2592e6 };
const NOW = Date.UTC(2026, 11, 5, 9, 0, 0);
function rnd(seed) { let x = Math.sin(seed) * 10000; return x - Math.floor(x); }
function priceAt(t, base) { // smooth deterministic walk
  const k = t / 36e5; return base * (1 + 0.05 * Math.sin(k / 30) + 0.02 * Math.sin(k / 5) + 0.004 * Math.sin(k * 1.7));
}
function klines(q, base, now) {
  if (now == null) now = NOW;
  const iv = IVMS[q.interval] || 6e4, limit = Math.min(+q.limit || 500, 1500);
  let end = q.endTime ? +q.endTime : (q.startTime ? +q.startTime + iv * (limit - 1) : now);
  end = Math.min(end, now); end = Math.floor(end / iv) * iv;
  const out = [];
  for (let i = limit - 1; i >= 0; i--) {
    const t = end - i * iv; if (q.startTime && t < +q.startTime) continue;
    const o = priceAt(t, base), c = priceAt(t + iv, base), r = rnd(t / iv);
    const h = Math.max(o, c) * (1 + 0.003 * r), l = Math.min(o, c) * (1 - 0.003 * rnd(t / iv + 1));
    const v = 100 + 900 * rnd(t / iv + 2);
    out.push([t, o.toFixed(2), h.toFixed(2), l.toFixed(2), c.toFixed(2), v.toFixed(3), t + iv - 1, (v * c).toFixed(2), 1000, (v * 0.5).toFixed(3), (v * c * 0.5).toFixed(2), '0']);
  }
  return out;
}
function parse(url) { const u = new URL(url); const q = {}; u.searchParams.forEach((v, k) => q[k] = v); return { u, q }; }
const BASE = { BTCUSDT: 92000, ETHUSDT: 3100, SOLUSDT: 140 };
function mockBody(url, opts) {
  const { u, q } = parse(url); const p = u.pathname; const base = BASE[q.symbol] || 50;
  const NOW = opts.now ? opts.now() : module.exports.NOW;          // opts.now: a test that moves the page's clock moves the data too
  if (opts.fail && opts.fail(url)) return null;
  if (p.endsWith('/klines')) {
    const rows = opts.klines ? opts.klines(q, base) : klines(q, base, NOW);
    const share = opts.buy && opts.buy(u);              // taker-buy share per host, e.g. futures 0.7 against spot 0.55
    if (share != null) rows.forEach(r => { r[9] = (+r[5] * share).toFixed(3); r[10] = (+r[7] * share).toFixed(2); });
    return rows;
  }
  // Coinbase Exchange candles (코인베이스 프리미엄): [time(s), low, high, open, close, volume], newest first, +0.05 % over Binance
  let cbm = /^\/products\/([A-Z0-9]+)-USD\/candles$/.exec(p);
  if (cbm) {
    const cb = BASE[cbm[1] + 'USDT']; if (!cb) return { message: 'NotFound' };
    const g = (+q.granularity || 60) * 1000, end = Math.min(q.end ? Date.parse(q.end) : NOW, NOW), st = q.start ? Date.parse(q.start) : end - 299 * g, out = [];
    for (let t = Math.floor(end / g) * g; t >= st && out.length < 300; t -= g) { const c = priceAt(t + g, cb) * 1.0005; out.push([t / 1000, c * 0.999, c * 1.001, c, c, 10]); }
    return out;
  }
  if (p.endsWith('get_volatility_index_data')) {   // Deribit DVOL: [ts(ms), o, h, l, c]
    if (q.currency !== 'BTC' && q.currency !== 'ETH') return { jsonrpc: '2.0', result: { data: [], continuation: null } };
    const r = q.resolution === '1D' ? 864e5 : (+q.resolution || 60) * 1000, end = Math.min(+q.end_timestamp || NOW, NOW), st = +q.start_timestamp || end - 1000 * r, data = [];
    for (let t = Math.max(Math.floor(st / r) * r, Math.floor(end / r) * r - 999 * r); t <= end; t += r) { const v = 50 + 5 * Math.sin(t / 36e5 / 9); data.push([t, v, v + 0.5, v - 0.5, v]); }
    return { jsonrpc: '2.0', result: { data, continuation: null } };
  }
  if (p.endsWith('openInterestHist')) {
    const iv = IVMS[q.period] || 36e5, n = +q.limit || 30, out = [];
    for (let i = n - 1; i >= 0; i--) { const t = Math.floor(NOW / iv) * iv - i * iv; const oi = 80000 * (1 + 0.03 * Math.sin(t / 36e5 / 7)); out.push({ symbol: q.symbol, sumOpenInterest: String(oi), sumOpenInterestValue: String(oi * priceAt(t, base)), timestamp: t }); }
    return out;
  }
  if (p.endsWith('/openInterest')) return { symbol: q.symbol, openInterest: '80000', time: NOW };
  if (p.endsWith('premiumIndex')) return { symbol: q.symbol, markPrice: String(priceAt(NOW, base)), indexPrice: String(priceAt(NOW, base)), lastFundingRate: '0.0001', nextFundingTime: Math.floor(NOW / 288e5) * 288e5 + 288e5, time: NOW };   // the next 8-hour settlement
  if (p.endsWith('fundingRate')) { const out = []; for (let i = 0; i < 100; i++) out.push({ symbol: q.symbol, fundingTime: NOW - i * 288e5, fundingRate: String(0.0001 * Math.sin(i)) }); return out.reverse(); }
  if (/LongShort/.test(p) || /takerlongshort/i.test(p)) { const n = +q.limit || 30, iv = IVMS[q.period] || 36e5, out = []; for (let i = n - 1; i >= 0; i--) out.push({ symbol: q.symbol, longShortRatio: '1.5', longAccount: '0.6', shortAccount: '0.4', buySellRatio: '1.0', buyVol: '100', sellVol: '100', timestamp: Math.floor(NOW / iv) * iv - i * iv }); return out; }
  if (p.endsWith('/depth')) { const m = priceAt(NOW, base), b = [], a = []; for (let i = 1; i <= 200; i++) { b.push([(m - i * m * 1e-4).toFixed(2), (rnd(i) * 10).toFixed(3)]); a.push([(m + i * m * 1e-4).toFixed(2), (rnd(i + 9) * 10).toFixed(3)]); } return { lastUpdateId: 1, bids: b, asks: a }; }
  if (p.endsWith('ticker/24hr') && q.symbol) return { symbol: q.symbol, lastPrice: String(priceAt(NOW, base)), openPrice: String(base), priceChangePercent: '1.23', quoteVolume: '1000000000' };
  if (p.endsWith('ticker/24hr')) return Object.keys(BASE).map(s => ({ symbol: s, lastPrice: String(priceAt(NOW, BASE[s])), priceChangePercent: '1.23', quoteVolume: '1000000000' }));
  if (p.endsWith('ticker/price')) return { symbol: q.symbol, price: String(priceAt(NOW, base)) };
  // like Binance futures: the whole list, whatever ?symbol= says (every coin the tests open, one tick each as before)
  if (p.endsWith('exchangeInfo')) return { symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT'].concat(q.symbol && !/^(BTC|ETH|SOL|XRP|DOGE)USDT$/.test(q.symbol) ? [q.symbol] : []).map(function (s) {
    return { symbol: s, pricePrecision: 2, quantityPrecision: 3, filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.10' }, { filterType: 'LOT_SIZE', stepSize: '0.001' }] };
  }) };
  if (p.endsWith('aggTrades')) return [];
  return [];
}
const http = require('http'), fs = require('fs'), path = require('path');
const { webPage } = require('../site/page.js');                     // index.html exactly as pages.yml makes it
const ROOT = path.join(__dirname, '..', '..'), ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets'), WEB = path.join(ROOT, 'web');
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.txt': 'text/plain', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
let server = null, BASE_URL = '';
function serve() {
  if (server) return Promise.resolve(BASE_URL);
  server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let body;
    if (p === '/' || p === '/index.html') body = webPage(fs.readFileSync(path.join(ASSETS, 'chart.html'), 'utf8'));
    else {
      const name = path.basename(p), f = fs.existsSync(path.join(WEB, name)) ? path.join(WEB, name) : path.join(ASSETS, name);
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      body = fs.readFileSync(f);
    }
    res.writeHead(200, { 'content-type': (TYPES[path.extname(p)] || 'text/html') + '; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => { BASE_URL = 'http://127.0.0.1:' + server.address().port + '/'; server.unref(); r(BASE_URL); }));
}
async function open(opts = {}) {
  const base = await serve();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 412, height: 860 }, deviceScaleFactor: opts.dsf || 1, isMobile: !!opts.mobile, hasTouch: !!opts.mobile });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await ctx.routeWebSocket(/.*/, ws => { if (opts.ws) opts.ws(ws); /* otherwise swallow: never connects, never errors */ });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, async route => {
    const url = route.request().url();
    if (/accounts\.google|gsi/.test(url)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
    const b = mockBody(url, opts);
    const lat = typeof opts.latency === 'function' ? opts.latency(url) : opts.latency;
    if (lat) await new Promise(r => setTimeout(r, lat));             // a phone's round trip to the exchange
    if (b === null) return route.fulfill({ status: 503, body: 'down' });
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
  });
  if (opts.init) await ctx.addInitScript(opts.init);                // e.g. counters wrapped around timers, before any page script
  if (opts.clock) await page.clock.install({ time: opts.clock });
  if (opts.initAfterClock) await ctx.addInitScript(opts.initAfterClock);   // wraps the fake clock's timers, not the real ones
  if (opts.storage) await ctx.addInitScript(s => { if (!sessionStorage.__init) { sessionStorage.__init = 1; for (const k in s) localStorage.setItem(k, s[k]); } }, opts.storage);
  if (opts.app) {
    await ctx.addInitScript(() => {
      const calls = window.__bridgeCalls = [];
      // the app's alert store as TradingViewChartScreen.kt answers: alertsGet gives { rules, history, enabled },
      // alertsPut takes the bare rules array (and answers how many it kept)
      const rulesNow = () => { try { const r = JSON.parse(localStorage.getItem('__alerts')); return Array.isArray(r) ? r : []; } catch (e) { return []; } };
      const stub = n => function (a) { calls.push([n, a]); if (n === 'alertsGet') return JSON.stringify({ rules: rulesNow(), history: [], enabled: true }); if (n === 'appSettingsGet') return localStorage.getItem('__app') || '{}'; if (n === 'appSettingsPut') { localStorage.setItem('__app', JSON.stringify(Object.assign(JSON.parse(localStorage.getItem('__app') || '{}'), JSON.parse(a)))); return ''; } if (n === 'readClipboard') return ''; if (n === 'alertsPut') { const r = JSON.parse(a); localStorage.setItem('__alerts', JSON.stringify(Array.isArray(r) ? r : [])); return String(Array.isArray(r) ? r.length : 0); } return ''; };
      window.AndroidBridge = {};
      ['candleClose','backState','readClipboard','alertsGet','alertsPut','alertsAction','shareImage','saveSettings','googleSignIn','googleSignOut','appSettingsGet','appSettingsPut','copyText','pickSymbol','themeColors','openSymbolSearch','exitImmersive','leaveChart'].forEach(n => window.AndroidBridge[n] = stub(n));
    });
    if (opts.appBridge) await ctx.addInitScript(opts.appBridge);
    await page.goto(base + 'chart.html');
    await page.waitForTimeout(300);
    await page.evaluate(([s, i]) => { window.loadSymbol && window.loadSymbol(s, i, ''); window.setImmersive && window.setImmersive(false); }, [opts.sym || 'BTCUSDT', opts.iv || '15m']);
  } else await page.goto(base + (opts.hash || ''));
  if (opts.clock) { for (let i = 0; i < 10; i++) { await page.clock.runFor(300); await page.waitForTimeout(150); } } else await page.waitForTimeout(opts.wait || 2500);
  return { browser, ctx, page, errors };
}
module.exports = { open, NOW, mockBody, klines };
