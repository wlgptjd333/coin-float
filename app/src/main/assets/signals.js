// Reading aids for counter-trend trading:
//  1. Exhaustion markers: the counter-trend alert rule ("소진") drawn on every closed candle where it held, with what the
//     price did afterwards, one marker at a time and summed up. The rule and its defaults are the ones the 180-day backtest
//     kept (tools/backtest, 2026-11-10). Built from the candles alone, so it works on every venue.
//  2. Key levels: the previous day's and week's high and low, today's open, from the exchange's daily and weekly candles.
// (1.45.0 removed "닮은 흐름", the look-alike scan, and 1.99.0 the bar stats pane: the backtests found no edge in either.)
(function () {
'use strict';
var CF = window.CF;
if (!CF) return;
var GOLD = '#F0B90B';
var RETRY_MS = 90000;                 // a failed download (Sell Climax hours, key levels) is asked again after this
function pctS(v, d) { return (v >= 0 ? '+' : '') + v.toFixed(d == null ? 2 : d) + '%'; }
function col(v) { return v > 0 ? CF.C.up : v < 0 ? CF.C.down : CF.C.inkDim; }
function span(c, t) { return '<span style="color:' + c + '">' + t + '</span>'; }
function muted(t) { return span(CF.C.muted, t); }
function dv() { return CF.dataVer ? CF.dataVer() : 0; }
// bars that make up an hour and four hours on this chart (at least one)
function horizons() { var s = CF.secs(); return [Math.max(1, Math.round(3600 / s)), Math.max(1, Math.round(14400 / s))]; }
function hName(k) { var s = CF.secs(); return s <= 3600 ? (k ? '4h' : '1h') : (k ? '4봉' : '1봉'); }

// =====================================================================================================
// 1. Exhaustion markers
// =====================================================================================================
// the backtested settings per interval; any other interval uses the 15-minute ones
var EXH_AUTO = {
    '3m': { mult: 2, range: 1.2, wick: 0.4 },
    '5m': { mult: 3, range: 0.8, wick: 0.5 },
    '4h': { mult: 3, range: 2.0, wick: 0.4 },
    '12h': { mult: 3, range: 3.0, wick: 0.4 },
    '1d': { mult: 3, range: 4.0, wick: 0.4 }
};
var EXH_15 = { mult: 3, range: 0.8, wick: 0.4 };
CF.defineSettings('exh', {
    title: '소진 마커', onChange: function () { exh.key = ''; sc.key = ''; exhSync(); },
    fields: [
        { t: 'sec', label: '보일 마커' },
        // 투매 comes from Binance's taker-buy volume: on other venues the switch would do nothing, so it is not offered there
        { k: 'sc', t: 'bool', label: '투매 (보라색 점)', def: true, showIf: function () { return CF.venue() === 'bn'; } },
        { k: 'low', t: 'bool', label: '저점 소진 (노란색 세모)', def: true },
        { k: 'high', t: 'bool', label: '고점 소진', def: false },
        { k: 'tags', t: 'bool', label: '이름 표시', def: false, showIf: function (c) { return (c.sc && CF.venue() === 'bn') || c.low || c.high; } },
        // the conditions are for 저점 · 고점 소진 only (투매 has its own): with both off they changed nothing
        { t: 'sec', label: '조건', showIf: function (c) { return c.low || c.high; } },
        { k: 'auto', t: 'bool', label: '자동', def: true, showIf: function (c) { return c.low || c.high; } },
        { k: 'mult', t: 'num', label: '거래량 (평균의 몇 배)', def: 3, min: 1.2, max: 20, step: 0.1, showIf: function (c) { return (c.low || c.high) && !c.auto; } },
        { k: 'range', t: 'num', label: '봉 길이 최소 (%)', def: 0.8, min: 0.1, max: 20, step: 0.1, showIf: function (c) { return (c.low || c.high) && !c.auto; } },
        { k: 'wick', t: 'range', label: '꼬리로 되돌린 비율 최소', def: 40, min: 10, max: 90, step: 5, unit: '%', showIf: function (c) { return (c.low || c.high) && !c.auto; } },
        { k: 'len', t: 'num', label: '비교할 직전 봉 수', def: 20, min: 5, max: 100, step: 1, showIf: function (c) { return c.low || c.high; } }
    ]
});
var exh = { key: '', list: [], byTime: {}, sum: null, off: null };
function exhParams() {
    var c = CF.S('exh'), a = c.auto ? EXH_AUTO[CF.interval()] || EXH_15 : { mult: c.mult, range: c.range, wick: c.wick / 100 };
    return { mult: a.mult, range: a.range, wick: a.wick, len: c.len, low: c.low, high: c.high };
}
function exhCompute() {
    var cs = CF.candles(), n = cs.length, p = exhParams();
    // dataVer: a resync can correct closed candles without changing their count or times
    var key = CF.symbol() + '|' + n + '|' + (n ? cs[0].time + ':' + cs[n - 1].time : 0) + '|' + CF.interval() + '|' + dv() + '|' + JSON.stringify(p);
    if (key === exh.key) return;
    exh.key = key; exh.list = []; exh.byTime = {};
    var hz = horizons(), len = p.len, i, j, volSum = 0;
    for (i = 0; i < Math.min(len, n - 1); i++) volSum += cs[i].volume;
    // closed candles only: the last one is still forming
    for (i = len; i < n - 1; i++) {
        var c = cs[i], rng = c.high - c.low, avg = volSum / len;
        volSum += c.volume - cs[i - len].volume;
        if (!(rng > 0) || !(c.open > 0) || rng / c.open * 100 < p.range) continue;
        if (!(avg > 0) || c.volume < p.mult * avg) continue;
        var lo = Infinity, hi = -Infinity;
        for (j = i - len; j < i; j++) { if (cs[j].low < lo) lo = cs[j].low; if (cs[j].high > hi) hi = cs[j].high; }
        var dir = 0, back = 0;
        if (p.low && c.low < lo && (c.close - c.low) / rng >= p.wick) { dir = 1; back = (c.close - c.low) / rng; }
        else if (p.high && c.high > hi && (c.high - c.close) / rng >= p.wick) { dir = -1; back = (c.high - c.close) / rng; }
        if (!dir) continue;
        var m = { i: i, time: c.time, dir: dir, ratio: c.volume / avg, back: back, ext: dir > 0 ? c.low : c.high, close: c.close, ret: [null, null], broken: null };
        // what followed, in the direction of the fade (up after a flush, down after a blow-off)
        // (closed candles only, so a result does not change while the candle it ends on is still forming)
        hz.forEach(function (h, k) { if (i + h < n - 1) m.ret[k] = (cs[i + h].close - c.close) / c.close * 100 * dir; });
        if (i + hz[1] < n - 1) {
            var br = false;
            for (j = i + 1; j <= i + hz[1]; j++) if (dir > 0 ? cs[j].low < c.low : cs[j].high > c.high) { br = true; break; }
            m.broken = br;
        }
        exh.list.push(m); exh.byTime[c.time] = m;
    }
    // the record over the loaded candles: markers whose 4h are complete
    var done = exh.list.filter(function (m) { return m.ret[1] != null; });
    if (!done.length) { exh.sum = { n: 0 }; return; }
    var avg = function (k) { return done.reduce(function (a, m) { return a + m.ret[k]; }, 0) / done.length; };
    exh.sum = {
        n: done.length, all: exh.list.length, r1: avg(0), r4: avg(1),
        up4: done.filter(function (m) { return m.ret[1] > 0; }).length / done.length * 100,
        broke: done.filter(function (m) { return m.broken; }).length / done.length * 100
    };
}
// ---- SC (Sell Climax): a 1-hour bar that makes a new 20-bar low while taker selling dominates (delta % in the coin's
// bottom 10 % of the loaded hours) on at least twice the last 20 hours' average volume. The one bar stats condition
// that held up in the 2026-11-27 backtest (1h only), so it is always computed from 1h candles, fetched on their own,
// and shown on whatever interval the chart is on: on shorter bars at the candle that made that hour's low, on longer
// bars at the candle that holds the hour. Binance coins only (the candles carry taker buy volume).
var PURPLE = '#B388FF';
var sc = { sym: '', at: 0, seq: 0, hours: [], key: '', list: [], byTime: {}, hitsOf: null, hits: [] };
// the closed hours of the last 4 coins: switching back and forth downloaded each coin's 1,500 hours every time
var SC_KEEP = { m: {}, order: [] }, SC_HOURS = 1499;                 // the closed hours of a 1,500-candle answer
function scKept(sym) { var h = SC_KEEP.m[sym]; return h && h.length ? h : null; }
function scKeep(sym, hours) {
    var o = SC_KEEP.order, i = o.indexOf(sym); if (i >= 0) o.splice(i, 1);
    o.push(sym); SC_KEEP.m[sym] = hours;
    while (o.length > 4) delete SC_KEEP.m[o.shift()];
}
function scLoad() {
    var sym = CF.symbol();
    // off: the hours are dropped, so switching it back on must fetch at once (it waited up to 5 minutes with no marks)
    if (!CF.S('exh').sc || CF.venue() !== 'bn') { sc.hours = []; sc.sym = sym; sc.key = ''; sc.at = 0; sc.seq++; return; }
    if (sc.sym === sym && Date.now() - sc.at < 5 * 60000) return;
    // only closed hours are used: until the next one closes there is nothing new to fetch (1,500 hours every 5 minutes, at
    // each candle open, was 12 downloads an hour for one new hour)
    var hs = sc.hours;
    if (sc.sym === sym && hs.length && Date.now() < (hs[hs.length - 1].t + 2 * 3600) * 1000 + 20000) return;
    if (sc.sym !== sym) {
        sc.hours = []; sc.key = '';                                   // the last coin's hours must not be marked on this one
        // back to one of the last few coins before another hour closed: its hours are still all there are
        var kh = scKept(sym);
        if (kh && Date.now() < (kh[kh.length - 1].t + 2 * 3600) * 1000 + 20000) { sc.seq++; sc.sym = sym; sc.at = Date.now(); sc.hours = kh; return; }
    }
    // the chart on this coin's 1h candles with them still on their way: their arrival calls this again (asking now
    // downloaded the same 1,500 hours as the chart's own first page, at the same moment)
    if (CF.interval() === '1h' && CF.shown && !CF.shown()) return;
    // the chart itself on 1h already holds these 1,500 hours (its first page is exactly that request): they are taken
    // from it instead of being downloaded a second time
    var own = CF.liveBars && CF.liveBars(sym, '1h', 1500, true);   // closed hours only
    // the chart on 1h shows a cached copy that ends before the hour now forming: the exchange's candles that complete it
    // are on their way and call this again when they come (asking now downloaded the same hours alongside them)
    if (!own && CF.interval() === '1h' && CF._ && CF._.provisional && CF._.provisional()) {
        var cs = CF.candles(), lastC = cs[cs.length - 1];
        if (lastC && lastC.time + 3600 <= Date.now() / 1000) return;
    }
    var seq = ++sc.seq; sc.sym = sym; sc.at = Date.now();
    if (own) {
        sc.hours = own.slice(0, -1).map(function (c) { return { t: c.time, h: c.high, l: c.low, v: c.volume, b: c.buy, q: c.qv }; });
        sc.key = ''; scKeep(sym, sc.hours);
        return;                                                       // exhSync computes the marks right after this
    }
    // Each new closed hour downloaded all 1,500 again (about 200 KB an hour on any chart but 1h, with the default marks
    // on). The hours kept for this coin are completed instead: only the hours since the last kept one are asked for, and
    // the newest SC_HOURS closed ones are what the full answer would give.
    var base = sc.hours.length ? sc.hours : (scKept(sym) || []), lastT = base.length ? base[base.length - 1].t : 0;
    var nh = lastT ? Math.floor(Date.now() / 3600000) - lastT / 3600 : Infinity;   // hours after the last kept one, the forming one included
    var tail = nh >= 1 && nh < SC_HOURS - 100;
    CF.json('https://fapi.binance.com/fapi/v1/klines?symbol=' + sym + '&interval=1h' + (tail ? '&startTime=' + (lastT + 3600) * 1000 + '&limit=' + (nh + 1) : '&limit=1500'))
        .then(function (rows) {
            if (seq !== sc.seq || !Array.isArray(rows)) return;
            var hr = function (k) { return { t: Math.floor(k[0] / 1000), h: +k[2], l: +k[3], v: +k[5], b: +k[9], q: +k[7] }; };
            if (tail) {
                var now = Date.now() / 1000, add = rows.map(hr).filter(function (x) { return x.t > lastT && x.t + 3600 <= now; });
                var all = base.concat(add);
                sc.hours = all.length > SC_HOURS ? all.slice(all.length - SC_HOURS) : all;
            } else sc.hours = rows.slice(0, -1).map(hr);              // closed hours
            sc.key = ''; scKeep(sym, sc.hours); exhSync();
        }, function () {
            // asked again in RETRY_MS: clearing the time asked for the 1,500 hours again at every candle open (every
            // minute on 1m) for as long as the network or the exchange was down
            if (seq === sc.seq) sc.at = Date.now() - 5 * 60000 + RETRY_MS;
        });
}
// the hours that qualify, from the hours alone: worked out once per fetch (every 5 minutes at most), not on every candle
// (the 300-hour quantile sorts for 1,500 hours took tens of milliseconds, each time a candle opened)
function scHits(hs) {
    var out = [];
    if (hs.length < 40) return out;
    var dp = hs.map(function (x) { var d = x.v > 0 ? (2 * x.b - x.v) / x.v : 0; return isFinite(d) ? d : 0; });
    // The trailing window (the up to 300 hours before i) is kept sorted as it slides, one value in and one out, instead
    // of sorting a copy of it for every hour: 1,500 sorts of 300 values were ~600,000 comparisons on each new set of
    // hours, the biggest single cost of opening a chart with the marks on (measured). Same values, same quantiles.
    var win = dp.slice(0, 30).sort(function (a, b) { return a - b; });
    for (var i = 30; i < hs.length; i++) {
        if (i > 30) { sortedPut(win, dp[i - 1]); if (i >= 301) sortedDrop(win, dp[i - 301]); }
        // Strictly causal trailing 300-bar quantile (no look-ahead repainting) + flat-delta & negative-delta guards
        if (dp[i] >= 0) continue;
        var lo10 = win[Math.floor((win.length - 1) * 0.1)], hi90 = win[Math.floor((win.length - 1) * 0.9)];
        if (hi90 <= lo10 + 1e-6 || dp[i] > lo10) continue;
        var minL = Infinity, vs = 0;
        for (var j = i - 20; j < i; j++) { if (hs[j].l < minL) minL = hs[j].l; vs += hs[j].v; }
        var vr = vs > 0 ? hs[i].v / (vs / 20) : 0;
        if (!(hs[i].l < minL && vr >= 2)) continue;
        out.push({ h: hs[i], dp: dp[i], vr: vr });
    }
    return out;
}
// a sorted array of numbers: one value in, one value out (binary search; the shift is a memory move)
function sortedAt(a, x) { var lo = 0, hi = a.length; while (lo < hi) { var m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; }
function sortedPut(a, x) { a.splice(sortedAt(a, x), 0, x); }
function sortedDrop(a, x) { var k = sortedAt(a, x); if (a[k] === x) a.splice(k, 1); }
function scCompute() {
    var cs = CF.candles(), n = cs.length, hs = sc.hours;
    var key = hs.length + '|' + (hs.length ? hs[hs.length - 1].t : 0) + '|' + n + '|' + (n ? cs[0].time + ':' + cs[n - 1].time : '') + '|' + CF.interval() + '|' + dv();
    if (key === sc.key) return;
    sc.key = key; sc.list = []; sc.byTime = {};
    if (sc.hitsOf !== hs) { sc.hitsOf = hs; sc.hits = scHits(hs); }
    if (hs.length < 40 || !n) return;
    var hourSec = 3600, sec = CF.secs();
    sc.hits.forEach(function (x) {
        var h = x.h, at = -1;
        // the chart candle to mark
        if (sec < hourSec) {
            for (var k = bsIdx(cs, h.t); k >= 0 && k < n && cs[k].time < h.t + hourSec; k++) if (at < 0 || cs[k].low < cs[at].low) at = k;
        } else {
            at = candleAt(cs, h.t);
            if (sec > hourSec && at === n - 1) return; // skip still-forming HTF candle
        }
        if (at < 0) return;
        var m = { i: at, time: cs[at].time, hour: h.t, dp: x.dp, vr: x.vr, usd: h.q };
        var prev = sc.byTime[m.time];
        if (prev) {
            if (m.vr > prev.vr || (m.vr === prev.vr && m.dp < prev.dp)) {
                var idx = sc.list.indexOf(prev);
                if (idx >= 0) sc.list[idx] = m;
                sc.byTime[m.time] = m;
            }
        } else { sc.list.push(m); sc.byTime[m.time] = m; }
    });
}
// first candle at or after t
function bsIdx(cs, t) { var lo = 0, hi = cs.length; while (lo < hi) { var m = (lo + hi) >> 1; if (cs[m].time < t) lo = m + 1; else hi = m; } return lo < cs.length ? lo : -1; }
function tagText(ctx, text, x, y, color) {
    ctx.font = '600 9px -apple-system, Roboto, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    var tw = ctx.measureText(text).width; if (CF.legendHit && CF.legendHit(x - tw / 2, y, x + tw / 2, y + 11)) return;   // not on the legend
    if (CF.onCandle && CF.onCandle(x - tw / 2, x + tw / 2, y, y + 11)) return;                                        // nor on a candle
    if (CF.claimBox && !CF.claimBox(x - tw / 2 - 1, y, x + tw / 2 + 1, y + 11, 'marks')) return;                          // nor on another label
    var ga = ctx.globalAlpha; ctx.globalAlpha = ga * Math.min(1, (+(CF.S('chart').markA) || 60) / 100);
    ctx.lineWidth = 3; ctx.strokeStyle = CF.C.halo; ctx.strokeText(text, x, y); ctx.fillStyle = CF.txtCol ? CF.txtCol(color, ctx.globalAlpha) : color; ctx.fillText(text, x, y);
    ctx.globalAlpha = ga;
}
function goldCol() { return CF.C.goldInk || GOLD; }
function purpleCol() { return CF.C.light ? '#7E57C2' : PURPLE; }
function exhPaint(ctx, w, h) {
    if (!exh.list.length && !sc.list.length) return;
    var bs = CF.barSpacing ? CF.barSpacing() : 8, s = Math.max(4, Math.min(7, bs * 0.45)), tags = CF.S('exh').tags && bs >= 7;
    var cs = CF.candles(), gCol = goldCol(), pCol = purpleCol();
    exh.list.forEach(function (m) {
        var x = CF.xOf(m.time); if (x == null || x < -10 || x > w + 10) return;
        var c = cs[m.i]; if (!c || c.time !== m.time) return;
        var y = CF.yOf(m.dir > 0 ? c.low : c.high); if (y == null) return;
        var y0 = m.dir > 0 ? y + 6 : y - 6;
        ctx.beginPath();
        if (m.dir > 0) { ctx.moveTo(x, y0); ctx.lineTo(x - s, y0 + s * 1.5); ctx.lineTo(x + s, y0 + s * 1.5); }
        else { ctx.moveTo(x, y0); ctx.lineTo(x - s, y0 - s * 1.5); ctx.lineTo(x + s, y0 - s * 1.5); }
        ctx.closePath();
        ctx.fillStyle = gCol; ctx.fill();
        if (tags) tagText(ctx, 'EXH', x, m.dir > 0 ? y0 + s * 1.5 + 2 : y0 - s * 1.5 - 13, gCol);
    });
    sc.list.forEach(function (m) {
        var x = CF.xOf(m.time); if (x == null || x < -10 || x > w + 10) return;
        var c = cs[m.i]; if (!c || c.time !== m.time) return;
        var y = CF.yOf(c.low); if (y == null) return;
        var below = exh.byTime[m.time] && exh.byTime[m.time].dir > 0 ? s * 1.5 + (tags ? 15 : 4) : 0;   // under an EXH on the same candle
        var r = Math.max(3, Math.min(5, bs * 0.35)), cy = y + 8 + below + r;
        ctx.beginPath(); ctx.arc(x, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = pCol; ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = CF.C.halo; ctx.stroke();
        if (tags) tagText(ctx, 'SC', x, cy + r + 2, pCol);
    });
}
function scLegend(i) {
    var c = CF.candles()[i], m = c && sc.byTime[c.time];
    if (!m) return '';
    return span(purpleCol(), 'SC Sell Climax · Δ ' + (m.dp * 100).toFixed(0) + '% · Vol ' + m.vr.toFixed(1) + '× · $' + CF.fmtVol(m.usd)) + ' ' + muted('(1시간봉 기준)');
}
function exhLegend(i) {
    var cs = CF.candles(), c = cs[i], m = c && exh.byTime[c.time], scH = scLegend(i);
    if (scH && !m) return scH;
    if (m) {
        var h = (scH ? scH + ' ' : '') + span(goldCol(), (m.dir > 0 ? 'EXH 저점 소진' : '고점 소진') + ' · 거래량 ' + m.ratio.toFixed(1) + '배 · 꼬리 ' + Math.round(m.back * 100) + '%');
        [0, 1].forEach(function (k) { if (m.ret[k] != null) h += ' ' + muted(hName(k) + ' 뒤') + ' ' + span(col(m.ret[k]), pctS(m.ret[k])); });
        if (m.broken != null) h += ' ' + muted(m.broken ? '꼬리 끝 다시 깨짐' : '꼬리 끝 지킴');
        else if (m.ret[1] == null) h += ' ' + muted(hName(1) + ' 지나는 중');
        return h;
    }
    var s = exh.sum;
    if (!s) return '';
    if (!s.n) return muted(exh.list.length ? '마커 ' + exh.list.length + '개 · 결과가 나오려면 ' + hName(1) + ' 지나야 해요' : '불러온 봉에는 없어요');
    return muted('불러온 봉 ' + s.n + '개 마커 · ' + hName(0)) + ' ' + span(col(s.r1), pctS(s.r1)) + ' ' + muted(hName(1)) + ' ' + span(col(s.r4), pctS(s.r4)) +
        ' ' + muted('평균, 되돌린 방향 기준 · ' + hName(1) + ' 뒤 그쪽으로 가 있던 비율 ' + Math.round(s.up4) + '% · 꼬리 끝 다시 깨짐 ' + Math.round(s.broke) + '%');
}
function exhSync() {
    if (CF.ind.exh) {
        exhCompute();
        scLoad();
        if (CF.S('exh').sc && sc.sym === CF.symbol()) scCompute(); else { sc.list = []; sc.byTime = {}; sc.key = ''; }
        if (!exh.off) exh.off = CF.layer('top', exhPaint);
        CF.redrawNow();
    } else if (exh.off) { exh.off(); exh.off = null; exh.list = []; exh.byTime = {}; exh.sum = null; exh.key = ''; sc.list = []; sc.byTime = {}; sc.key = ''; }
    CF.scheduleLegend();
}

// =====================================================================================================
// 2. Key levels: the previous day's and week's high and low, today's (and this week's) open
// =====================================================================================================
// Sweeps of these levels and the turn back from them are what a counter-trend trade often waits for. Days and weeks are
// the exchange's own (00:00 UTC, weeks from Monday), read from its daily and weekly candles every 10 minutes.
CF.defineSettings('levels', {
    title: '주요 레벨', onChange: function () { CF.redrawNow(); CF.scheduleLegend(); },
    fields: [
        { k: 'day', t: 'bool', label: '어제 고가 · 저가 (PDH · PDL)', def: true },
        { k: 'week', t: 'bool', label: '지난주 고가 · 저가 (PWH · PWL)', def: true },
        { k: 'dopen', t: 'bool', label: '오늘 시작 가격 (DO)', def: false },
        { k: 'wopen', t: 'bool', label: '이번 주 시작 가격 (WO)', def: false },
        // DO and WO are always drawn dotted: the line style is for the highs and lows
        { k: 'style', t: 'sel', label: '선 모양', def: 'dashed', opts: [['dashed', '점선'], ['dotted', '미세 점'], ['solid', '실선'], ['dashdot', '일점쇄선']], showIf: function (c) { return c.day || c.week; } },
        { k: 'labels', t: 'bool', label: '이름 표시', def: true, showIf: function (c) { return c.day || c.week || c.dopen || c.wopen; } },
        { k: 'lpos', t: 'sel', label: '이름 위치', def: 'axis', opts: [['axis', '가격 축'], ['right', '오른쪽'], ['center', '가운데'], ['left', '왼쪽']], showIf: function (c) { return c.labels && (c.day || c.week || c.dopen || c.wopen); } },
        { k: 'cDay', t: 'color', label: '하루 선 색', def: '#8FA3BF', showIf: function (c) { return c.day || c.dopen; } },
        { k: 'cWeek', t: 'color', label: '한 주 선 색', def: '#D4A853', showIf: function (c) { return c.week || c.wopen; } }
    ]
});
var lv = { sym: '', at: 0, day: '', d: null, w: null, off: null, axOff: null, seq: 0, lastW: 0, lastH: 0 };
function lvBars(iv) {
    var sym = CF.symbol();
    if (CF.venue() === 'bn') {
        return CF.json('https://fapi.binance.com/fapi/v1/klines?symbol=' + sym + '&interval=' + iv + '&limit=2')
            .then(function (a) { return a.map(function (k) { return { t: k[0], o: +k[1], h: +k[2], l: +k[3] }; }); });
    }
    var span = iv === '1w' ? 15 * 86400000 : 3 * 86400000, end = Date.now();
    return CF.hlCoin(sym).then(function (coin) { return CF.hlPost({ type: 'candleSnapshot', req: { coin: coin, interval: iv, startTime: end - span, endTime: end } }); })
        .then(function (a) { return (Array.isArray(a) ? a : []).slice(-2).map(function (k) { return { t: k.t, o: +k.o, h: +k.h, l: +k.l }; }); });
}
// The levels are the previous day's and week's high and low and the current ones' opens: none of them can change until
// the day (or the week) is over. They were downloaded again every 10 minutes all day (at each candle open), and on every
// return to a coin. Once both current candles are in, the levels are kept until the next one starts (the last 4 coins);
// a coin with no previous day yet, or an answer from before the new day began, is asked again every 10 minutes.
var LV_KEEP = { m: {}, order: [] };
function lvWhole(d, w, now) { return !!(d && w && d.cur.t <= now && now < d.cur.t + 86400000 && w.cur.t <= now && now < w.cur.t + 7 * 86400000); }
function lvKeep(sym, e) {
    var o = LV_KEEP.order, i = o.indexOf(sym); if (i >= 0) o.splice(i, 1);
    o.push(sym); LV_KEEP.m[sym] = e;
    while (o.length > 4) delete LV_KEEP.m[o.shift()];
}
function lvLoad() {
    var sym = CF.symbol(), now = Date.now(), today = new Date(now).toISOString().slice(0, 10);
    if (lv.sym === sym && lv.day === today && (lvWhole(lv.d, lv.w, now) || now - lv.at < 600000)) return;
    if (lv.sym !== sym) {
        lv.d = lv.w = null;                                           // another coin: never draw the last one's levels
        var k = LV_KEEP.m[sym];
        if (k && lvWhole(k.d, k.w, now)) { lv.seq++; lv.sym = sym; lv.day = today; lv.at = now; lv.d = k.d; lv.w = k.w; CF.redrawNow(); CF.scheduleLegend(); return; }
    }
    var seq = ++lv.seq;
    lv.sym = sym; lv.day = today; lv.at = now;
    Promise.all([lvBars('1d'), lvBars('1w')]).then(function (r) {
        if (seq !== lv.seq) return;
        // [previous, current] of each
        lv.d = r[0].length === 2 ? { prev: r[0][0], cur: r[0][1] } : null;
        lv.w = r[1].length === 2 ? { prev: r[1][0], cur: r[1][1] } : null;
        if (lvWhole(lv.d, lv.w, Date.now())) lvKeep(sym, { d: lv.d, w: lv.w });
        CF.redrawNow(); CF.scheduleLegend();
    }, function () {
        // a failed download is asked again in RETRY_MS: clearing the time asked again at every candle open (every minute
        // on 1m, and on every repaint), two requests each time for as long as the network or the exchange was down
        if (seq === lv.seq) lv.at = Date.now() - 600000 + RETRY_MS;
    });
}
function lvList() {
    var c = CF.S('levels'), out = [];
    if (lv.w && c.week) {
        var wt = Math.floor(lv.w.prev.t / 1000);
        out.push({ p: lv.w.prev.h, n: 'PWH', col: c.cWeek, t: wt, tier: 'w' });
        out.push({ p: lv.w.prev.l, n: 'PWL', col: c.cWeek, t: wt, tier: 'w' });
    }
    if (lv.d && c.day) {
        var dt = Math.floor(lv.d.prev.t / 1000);
        out.push({ p: lv.d.prev.h, n: 'PDH', col: c.cDay, t: dt, tier: 'd' });
        out.push({ p: lv.d.prev.l, n: 'PDL', col: c.cDay, t: dt, tier: 'd' });
    }
    if (lv.d && c.dopen) out.push({ p: lv.d.cur.o, n: 'DO', col: c.cDay, t: Math.floor(lv.d.cur.t / 1000), tier: 'o', dot: true });
    if (lv.w && c.wopen) out.push({ p: lv.w.cur.o, n: 'WO', col: c.cWeek, t: Math.floor(lv.w.cur.t / 1000), tier: 'o', dot: true });
    return out;
}
function lvOnCandle(x0, x1, y0, y1) { return CF.onCandle ? CF.onCandle(x0, x1, y0, y1) : false; }
function lvSpot(tw, y, pos, xMin, xMax, clear) {
    var a = Math.max(6, xMin + 4), b = xMax; if (b - a < tw) return null;
    var want = pos === 'left' ? a : pos === 'right' ? b - tw : (a + b - tw) / 2, step = Math.max(8, tw / 2), k, x;
    var ok = function (px) {
        return !lvOnCandle(px, px + tw, y - 6, y + 6) &&
            !(CF.legendHit && CF.legendHit(px - 1, y - 6, px + tw + 1, y + 6)) &&
            (!CF.claimBox || CF.claimBox(px - 1, y - 6, px + tw + 1, y + 6, 'levels'));
    };
    if (!clear(y)) return null;
    for (k = 0; k * step <= b - a; k++) {
        x = want + k * step; if (x + tw <= b && ok(x)) return x;
        x = want - k * step; if (k && x >= a && ok(x)) return x;
    }
    return null;
}
function lvPaint(ctx, w, h) {
    lv.lastW = w; lv.lastH = h;
    var c = CF.S('levels'), list = lvList();
    if (!list.length) return;
    var used = CF.pocY != null ? [CF.pocY] : [];                       // centres of the tags already on screen
    var clear = function (ty) { return used.every(function (u) { return Math.abs(u - ty) >= 12; }); };
    var pos = c.lpos || 'axis', light = !!(CF.C && CF.C.light);
    // in-chart names keep clear of the side bars (Depth / Liq Map / VP) on whichever edge they are: only the right was kept
    // clear, so with 매물대 on the left (its default) the names sat on its bars
    var sb = CF.sideBars ? CF.sideBars(w) : { l: 0, r: 0 };
    var xMax = Math.max(40, w - Math.max(6, sb.r));
    list.forEach(function (l) {
        var y = CF.yOf(l.p); if (y == null || y < -2 || y > h + 2) return;
        var rawX = l.t && CF.xOf ? CF.xOf(l.t) : 0;
        var x0 = rawX != null && isFinite(rawX) ? Math.max(0, rawX) : 0;
        if (x0 >= w - 4) return;
        y = Math.round(y) + 0.5;
        var dash = l.dot ? [1.5, 4]
            : c.style === 'solid' ? []
            : c.style === 'dotted' ? [1.5, 4]
            : c.style === 'dashdot' ? [8, 4, 2, 4]
            : (l.tier === 'w' ? [4, 4] : [2, 4]);
        var lineCol = light && CF.legCol ? CF.legCol(l.col) : l.col;
        var alpha = Math.min(0.85, (l.tier === 'w' ? 0.50 : l.tier === 'd' ? 0.38 : 0.28) * (light ? 1.4 : 1));
        // Soft right-anchored gradient: whispers gently over past candles and sharpens cleanly toward the price axis
        var gr = ctx.createLinearGradient(x0, 0, w, 0);
        gr.addColorStop(0, CF.hexA(lineCol, alpha * 0.25));
        gr.addColorStop(0.65, CF.hexA(lineCol, alpha * 0.72));
        gr.addColorStop(1, CF.hexA(lineCol, alpha));
        ctx.strokeStyle = gr; ctx.lineWidth = 1; ctx.setLineDash(dash);
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]);
        // Crisp 4px anchor tick right at the price axis edge connecting the hairline to its axis pill
        if (pos === 'axis' && c.labels) {
            ctx.strokeStyle = CF.hexA(lineCol, Math.min(0.9, alpha * 1.45)); ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(w - 4, y); ctx.lineTo(w, y); ctx.stroke();
            return;
        }
        if (!c.labels) return;
        ctx.font = '600 9.5px ui-monospace, -apple-system, "Segoe UI", Roboto, sans-serif';
        var nw = ctx.measureText(l.n).width, ty = y - 6.5, tx = lvSpot(nw, ty, pos, Math.max(x0, sb.l), xMax, clear);
        if (tx == null) { ty = y + 7.5; tx = lvSpot(nw, ty, pos, Math.max(x0, sb.l), xMax, clear); }
        if (tx == null) return;
        used.push(ty); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
        var lAlpha = l.tier === 'w' ? 0.78 : l.tier === 'd' ? 0.66 : 0.56;
        ctx.lineWidth = 3; ctx.strokeStyle = CF.C.halo; ctx.strokeText(l.n, tx, ty);
        ctx.fillStyle = CF.hexA(CF.txtCol ? CF.txtCol(l.col, lAlpha * ctx.globalAlpha) : l.col, lAlpha); ctx.fillText(l.n, tx, ty);
        ctx.textAlign = 'start';
    });
}
function lvLegend(i) {
    var c = CF.S('levels'), cs = CF.candles(), cl = cs[i] && cs[i].close, parts = [];
    if (!lv.d && !lv.w) return muted('불러오는 중');
    // legend text at a readable contrast, like every other legend colour (the default weekly gold was faint on white)
    var cDay = CF.legCol ? CF.legCol(c.cDay) : c.cDay, cWeek = CF.legCol ? CF.legCol(c.cWeek) : c.cWeek;
    var dist = function (p) { return cl ? ' ' + muted('(' + pctS((p - cl) / cl * 100, 1) + ')') : ''; };
    if (lv.w && c.week) parts.push(span(cWeek, 'PWH ' + CF.fmtPrice(lv.w.prev.h)) + dist(lv.w.prev.h) + ' ' + span(cWeek, 'PWL ' + CF.fmtPrice(lv.w.prev.l)) + dist(lv.w.prev.l));
    if (lv.d && c.day) parts.push(span(cDay, 'PDH ' + CF.fmtPrice(lv.d.prev.h)) + dist(lv.d.prev.h) + ' ' + span(cDay, 'PDL ' + CF.fmtPrice(lv.d.prev.l)) + dist(lv.d.prev.l));
    if (lv.d && c.dopen) parts.push(span(cDay, 'DO ' + CF.fmtPrice(lv.d.cur.o)));
    if (lv.w && c.wopen) parts.push(span(cWeek, 'WO ' + CF.fmtPrice(lv.w.cur.o)));
    return parts.join(' ' + muted('·') + ' ');
}
function lvAxisLabels() {
    var c = CF.S('levels');
    if (!CF.ind.levels || !c.labels || (c.lpos || 'axis') !== 'axis') return [];
    var ps = CF.chart && CF.chart.paneSize ? CF.chart.paneSize(0) : null;
    var w = (ps && ps.width) || lv.lastW || 0, h = (ps && ps.height) || lv.lastH || 0;
    var list = lvList(), out = [], usedY = [], light = CF.C && CF.C.light;
    var defDay = c.cDay.toUpperCase() === '#8FA3BF', defWeek = c.cWeek.toUpperCase() === '#D4A853';
    list.forEach(function (l) {
        var y = CF.yOf(l.p);
        if (y == null || !isFinite(y) || (h > 0 && (y < 2 || y > h - 2))) return;
        if (w > 0 && l.t && CF.xOf) {
            var rawX = CF.xOf(l.t);
            if (rawX != null && isFinite(rawX) && rawX >= w - 4) return;   // panned before period start: no dangling pill
        }
        if (usedY.some(function (u) { return Math.abs(u - y) < 17; })) return;
        usedY.push(y);
        var bg, fg;
        if (l.tier === 'w') {
            bg = defWeek ? (light ? '#8A6720' : '#7D6022') : l.col;
            if (defWeek) fg = '#FEF3C7';
        } else if (l.tier === 'd') {
            bg = defDay ? (light ? '#475569' : '#334155') : l.col;
            if (defDay) fg = '#E2E8F0';
        } else {
            var isW = l.n === 'WO';
            bg = (isW ? defWeek : defDay) ? (light ? '#64748B' : '#263042') : l.col;
            if (isW ? defWeek : defDay) fg = '#CBD5E1';
        }
        out.push(fg ? { y: y, text: l.n, bg: bg, fg: fg } : { y: y, text: l.n, bg: bg });
    });
    return out;
}
function lvSync() {
    if (CF.ind.levels) {
        lvLoad();
        if (!lv.off) lv.off = CF.layer('bottom', lvPaint);
        if (!lv.axOff && CF.axisLabels) lv.axOff = CF.axisLabels(lvAxisLabels);
    } else {
        if (lv.off) { lv.off(); lv.off = null; }
        if (lv.axOff) { lv.axOff(); lv.axOff = null; }
    }
}

// the loaded candle that holds time t (-1 when none does)
function candleAt(cs, t) {
    var lo = 0, hi = cs.length - 1, best = -1;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (cs[m].time <= t) { best = m; lo = m + 1; } else hi = m - 1; }
    if (best < 0) return -1;
    var end = best + 1 < cs.length ? cs[best + 1].time : CF.nextOpen(cs[best].time);
    return t < end ? best : -1;
}

// ---- wiring --------------------------------------------------------------------------------------------------------
CF.onData(function (kind) {
    if (kind === 'new' && CF.ind.levels) lvLoad();                     // a new day or week starts on a candle open
    if (kind === 'last') return;
    exhSync(); lvSync();
});
CF.legendItems(function (i) {
    var out = [];
    [['levels', 'Levels', lvLegend], ['exh', 'Exhaustion', exhLegend]].forEach(function (x) {
        var k = x[0];
        if (!CF.ind[k] && !CF.isHidden(k)) return;
        var v = CF.ind[k] ? x[2](i) : '';
        out.push(CF.builtinItem(k, '<b>' + x[1] + '</b>' + (v ? ' ' + v : '')));
    });
    return out;
});
// SC comes from 1h candles: on long intervals no candle opens for hours, so new closed hours are looked for every 10 minutes
setInterval(function () { if (CF.ind.exh && CF.active() && !document.hidden) exhSync(); }, 10 * 60000);
window.__sig = { exh: exh, lv: lv, sc: sc, scCompute: scCompute, scLoad: scLoad, lvLoad: lvLoad, scHits: scHits };
})();
