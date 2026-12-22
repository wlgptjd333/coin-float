// A fake Binance futures feed at a busy market's rate for the browser tests: aggTrade every 20 ms (50/s), a depth diff
// every 100 ms (a chained U / u / pu sequence, ~40 levels) and the forming 1m candle every 240 ms, sent on whichever of
// the page's sockets subscribed to the stream. klinesNow: 1m candles that end at the real clock, so live trades land on
// the candles on screen.
'use strict';
const IV = 6e4;
function rnd(seed) { const x = Math.sin(seed) * 10000; return x - Math.floor(x); }
// 1m candles that end at the real clock, so live trades land on the candles on screen
function klinesNow(q, base) {
  const limit = Math.min(+q.limit || 500, 1500), now = Date.now();
  let end = q.endTime ? Math.min(+q.endTime, now) : now; end = Math.floor(end / IV) * IV;
  const out = [];
  for (let i = limit - 1; i >= 0; i--) {
    const t = end - i * IV; if (q.startTime && t < +q.startTime) continue;
    const o = base * (1 + 0.002 * Math.sin(t / 6e5)), c = base * (1 + 0.002 * Math.sin((t + IV) / 6e5));
    const h = Math.max(o, c) * (1 + 0.0005 * rnd(t)), l = Math.min(o, c) * (1 - 0.0005 * rnd(t + 1)), v = 100 + 900 * rnd(t + 2);
    out.push([t, o.toFixed(1), h.toFixed(1), l.toFixed(1), c.toFixed(1), v.toFixed(3), t + IV - 1, (v * c).toFixed(2), 1000, (v / 2).toFixed(3), (v * c / 2).toFixed(2), '0']);
  }
  return out;
}

function feed() {
  const socks = [];
  let aId = 1000, lastU = 1, n = 0, timer = null, lastT = 0;
  const sub = ws => { const s = { ws, names: new Set() }; socks.push(s); ws.onMessage(m => { try { const j = JSON.parse(String(m)); if (j.method === 'SUBSCRIBE') j.params.forEach(x => s.names.add(x)); if (j.method === 'UNSUBSCRIBE') j.params.forEach(x => s.names.delete(x)); } catch (e) { /* ignore */ } }); };
  const send = (name, data) => socks.forEach(s => { if (s.names.has(name)) { try { s.ws.send(JSON.stringify({ stream: name, data })); } catch (e) { /* closed */ } } });
  const counts = { trade: 0, depth: 0, kline: 0 }, lastTrades = [];
  const api = {
    counts, lastTrades, depthOn: true, klineOn: true,
    ws: ws => { if (/fstream/.test(ws.url())) sub(ws); },
    start(base) {
      const t0 = Date.now();
      timer = setInterval(() => {
        n++;
        const now = Date.now(), mid = base * (1 + 0.001 * Math.sin(now / 5000));
        // aggTrade: 50/s (one per 20 ms tick)
        const p = (mid + (rnd(n) - 0.5) * 20).toFixed(1), T = lastT = Math.max(now, lastT + 1);   // one order per trade
        send('btcusdt@aggTrade', { e: 'aggTrade', E: now, s: 'BTCUSDT', a: aId, p, q: (rnd(n + 7) * 0.5).toFixed(3), f: aId * 2, l: aId * 2 + 1, T, m: rnd(n + 3) > 0.5 });
        aId++; counts.trade++; lastTrades.push(p); if (lastTrades.length > 10) lastTrades.shift();
        // depth diffs every 100 ms, ~40 levels each
        if (n % 5 === 0 && api.depthOn) {
          const b = [], a = [];
          for (let i = 0; i < 20; i++) {
            b.push([(mid - 0.1 - Math.floor(rnd(n * 40 + i) * 900) * 0.1).toFixed(1), rnd(n + i) < 0.15 ? '0' : (rnd(n * 3 + i) * 5).toFixed(3)]);
            a.push([(mid + 0.1 + Math.floor(rnd(n * 41 + i) * 900) * 0.1).toFixed(1), rnd(n + i + 99) < 0.15 ? '0' : (rnd(n * 5 + i) * 5).toFixed(3)]);
          }
          const U = lastU + 1, u = lastU + 1 + Math.floor(rnd(n) * 5);
          const d = { e: 'depthUpdate', E: now, T: now, s: 'BTCUSDT', U, u, pu: lastU, b, a };
          lastU = u;
          send('btcusdt@depth@100ms', d); send('btcusdt@depth@500ms', d); counts.depth++;
        }
        // kline 4/s
        if (n % 12 === 0 && api.klineOn) {
          const t = Math.floor(now / IV) * IV;
          send('btcusdt@kline_1m', { e: 'kline', E: now, s: 'BTCUSDT', k: { t, T: t + IV - 1, s: 'BTCUSDT', i: '1m', o: p, h: (+p + 5).toFixed(1), l: (+p - 5).toFixed(1), c: p, v: '10', n: 10, x: false, q: '1000', V: '5', Q: '500' } });
          counts.kline++;
        }
      }, 20);
      return t0;
    },
    stop() { clearInterval(timer); },
    names: () => socks.map(s => [...s.names])
  };
  return api;
}

module.exports = { feed, klinesNow };
