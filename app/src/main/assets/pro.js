// What the paid order-flow terminals add on top of a chart, from public data only:
//  1. CVD by order size ("whale CVD"): the cumulative delta of market orders split by how big the order was, so it shows
//     whether the large orders and the small ones are on the same side. Built on the trade engine in orderflow.js.
//  2. Market briefing: price x open interest x CVD (perp and spot) x funding x positioning x liquidity, read by fixed rules
//     into a few sentences. It describes what happened; it does not predict.
(function () {
'use strict';
var CF = window.CF, FL = window.__flow, OF = window.__of;
if (!CF || !FL || !OF) return;
var chart = CF.chart, LW = CF.LW, LS = CF.LS;
var FAPI = 'https://fapi.binance.com';
function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function fmtS(v) { return (v < 0 ? '-' : '+') + CF.fmtVol(Math.abs(v)); }
function fmtUsdS(v) { return (v < 0 ? '-$' : '+$') + CF.fmtVol(Math.abs(v)); }
function pctS(v, d) { var dec = d == null ? 2 : d, n = Math.abs(v) < 0.5 * Math.pow(10, -dec) ? 0 : v; return (n >= 0 ? '+' : '') + n.toFixed(dec) + '%'; }
function cls(v) { return v > 0 ? 'up' : v < 0 ? 'down' : ''; }

// =====================================================================================================
// 1. CVD by order size
// =====================================================================================================
var CLS = [
    { k: 'c0', tag: '~1K', name: '$1천 미만 (소액)', color: '#787B86', def: false },
    { k: 'c1', tag: '1K', name: '$1천 ~ 1만', color: '#4CAF50', def: true },
    { k: 'c2', tag: '10K', name: '$1만 ~ 10만', color: '#F0B90B', def: true },
    { k: 'c3', tag: '100K', name: '$10만 ~ 100만 (고래)', color: '#B388FF', def: true },
    { k: 'c4', tag: '1M+', name: '$100만 이상 (초대형)', color: '#FF7043', def: true }
];
var MAIN = 3;                                      // the class on the pane's own axis when every line has its own scale
CF.defineSettings('whale', {
    title: '고래 CVD', onChange: function () { CF.styleSubs(); CF.refreshSub('whale'); },
    fields: [
        { t: 'sec', label: '보일 주문 크기' }
    ].concat(CLS.slice().reverse().map(function (c) { return { k: c.k, t: 'bool', label: c.name, def: c.def }; })).concat([
        { t: 'sec', label: '표시' },
        { k: 'axis', t: 'sel', label: '세로축', def: 'own', opts: [['own', '선마다 따로'], ['shared', '같은 축']] },
        { k: 'width', t: 'range', label: '선 두께', def: 2, min: 1, max: 4, step: 1, unit: 'px' }
    ])
});
var wh = { key: '', rows: [], byTime: {}, timer: 0, ver: -1 };
function candleEnd(cs, i) { return i + 1 < cs.length ? cs[i + 1].time : CF.nextOpen(cs[i].time); }
// per candle, from the newest back to the oldest one the engine holds (nearly) completely: the running delta of each class
function whRows() {
    var cs = CF.candles(), n = cs.length, E = OF.E;
    var key = (E.szVer || 0) + '|' + n + '|' + (n ? cs[n - 1].time : 0) + '|' + CF.interval() + '|' + E.gen + '|' + E.cov.length;
    if (wh.key === key) return wh.rows;
    var from = Math.floor(Date.now() / 1000) - (OF.histHours() + 1) * 3600 - CF.secs(), start = n, i, k;
    for (i = n - 1; i >= 0 && cs[i].time >= from; i--) {
        if (OF.coverOf(cs[i].time * 1000, candleEnd(cs, i) * 1000) < 0.9) {
            if (i === n - 1 && OF.sizes(cs[i].time, candleEnd(cs, i))) start = i;
            break;
        }
        start = i;
    }
    var cum = [0, 0, 0, 0, 0], rows = [], byTime = {};
    for (i = start; i < n; i++) {
        var s = OF.sizes(cs[i].time, candleEnd(cs, i)), d = [0, 0, 0, 0, 0];
        if (s) for (k = 0; k < 5; k++) { d[k] = s[2 * k] - s[2 * k + 1]; cum[k] += d[k]; }
        var row = { time: cs[i].time, cum: cum.slice(), d: d };
        rows.push(row); byTime[row.time] = row;
    }
    wh.key = key; wh.rows = rows; wh.byTime = byTime;
    return rows;
}
function whScaleId(sid, k, own) { return own && k !== MAIN ? (sid || 'wh') + '_' + k : (sid || 'right'); }
// With an axis per line each line filled the pane however little it moved: a class with hardly any orders (1M+ is flat
// most of the time) was blown up to full height like the busiest one. On its own axis a line is at least a quarter as
// tall as the class that moved most on screen (a median step is no floor here: most candles have no big order at all).
var WH_FLOOR = 0.25, whBig = { key: '', v: 0 };
function whBiggest() {
    var rows = whRows(), r = chart.timeScale().getVisibleLogicalRange(); if (!rows.length || !r) return 0;
    var off = CF.candles().length - rows.length, a = Math.max(0, Math.floor(r.from) - off), b = Math.min(rows.length - 1, Math.ceil(r.to) - off);
    var cfg = CF.S('whale'), key = wh.key + '|' + a + '|' + b + '|' + CLS.map(function (c) { return cfg[c.k] ? 1 : 0; }).join('');
    if (whBig.key === key) return whBig.v;
    var big = 0;
    CLS.forEach(function (c, k) {
        if (!cfg[c.k]) return;
        var lo = Infinity, hi = -Infinity;
        for (var j = a; j <= b; j++) { var v = rows[j].cum[k]; if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi - lo > big) big = hi - lo;
    });
    whBig.key = key; whBig.v = big;
    return big;
}
CF.registerSub('whale', {
    name: 'Whale CVD',
    color: function () { return CLS[MAIN].color; },
    create: function (pane, sid) {
        var o = { sid: sid || '' }, own = CF.S('whale').axis === 'own';
        CLS.forEach(function (c, k) {
            o['l' + k] = chart.addSeries(LW.LineSeries, { color: c.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
                priceFormat: CF.compactFormat, priceScaleId: whScaleId(sid, k, own),
                autoscaleInfoProvider: CF.atLeast(function () { return CF.S('whale').axis === 'own' ? WH_FLOOR * whBiggest() : 0; }) }, pane);
        });
        return o;
    },
    style: function (o) {
        var cfg = CF.S('whale'), own = cfg.axis === 'own', li = CF.lineInk || function (x) { return x; };
        var mainK = cfg[CLS[MAIN].k] ? MAIN : -1;
        if (mainK < 0) for (var j = CLS.length - 1; j >= 0; j--) if (cfg[CLS[j].k]) { mainK = j; break; }
        if (mainK < 0) mainK = MAIN;
        CLS.forEach(function (c, k) {
            var se = o['l' + k], id = own ? (k === mainK ? (o.sid || 'right') : (o.sid || 'wh') + '_' + k) : (o.sid || 'right');
            se.applyOptions({ visible: !!cfg[c.k], color: li(c.color), lineWidth: CF.subWidth('whale', cfg.width), priceScaleId: id, lastValueVisible: (!own || k === mainK) && id === 'right' });
            if (id !== 'right' && id !== o.sid) { try { se.priceScale().applyOptions({ visible: false, scaleMargins: { top: 0.06, bottom: 0.06 } }); } catch (e) { /* older engine */ } }
        });
    },
    setData: function (o) {
        var rows = whRows(), cfg = CF.S('whale');
        CLS.forEach(function (c, k) { o['l' + k].setData(cfg[c.k] ? rows.map(function (r) { return { time: r.time, value: r.cum[k] }; }) : []); });
    },
    legend: function (i, c, open) {
        var cfg = CF.S('whale'), bf = OF.E.bf, row = c && wh.byTime[c.time];
        var h = '<span style="color:' + CF.C.muted + '">고래 CVD</span>';
        if (CF._rp && CF._rp.active()) return h + ' <span style="color:' + CF.C.muted + '">리플레이 중에는 나오지 않아요</span>';
        if (CF.venue && CF.venue() !== 'bn') return h + ' <span style="color:' + CF.C.muted + '">바이낸스 종목에서만 나와요</span>';
        if (row) {
            for (var k = CLS.length - 1; k >= 0; k--) if (cfg[CLS[k].k]) h += ' <span style="color:' + (CF.legCol ? CF.legCol(CLS[k].color) : CLS[k].color) + '">' + CLS[k].tag + ' ' + fmtS(row.cum[k]) + '</span>';
        } else if (!wh.rows.length) h += ' <span style="color:' + CF.C.muted + '">' + (bf.total ? '체결 불러오는 중 ' + Math.floor(bf.done / bf.total * 100) + '%' : CF.secs() >= 14400 ? '4시간봉 이상 · 실시간만' : '체결 모으는 중') + '</span>';
        if (open) {
            var span = wh.rows.length ? (Date.now() / 1000 - wh.rows[0].time) / 3600 : 0;
            h += ' <span style="color:' + CF.C.muted + '">· 최근 ' + (span >= 1 ? span.toFixed(1) + '시간' : Math.round(span * 60) + '분') + (bf.total ? ' · 과거 채우는 중 ' + Math.floor(bf.done / bf.total * 100) + '%' : '') + '</span>';
        }
        return h;
    }
});
CF.registerFeature('whale', {
    start: function () {
        OF.use(true);
        wh.key = ''; wh.ver = -1;
        // trades arrive many times a second: the lines are rebuilt at most every 2 s, and only when something came in
        wh.timer = setInterval(function () {
            var v = (OF.E.szVer || 0) + OF.E.cov.length * 1e9;
            if (v === wh.ver || document.hidden || !CF.active()) return;
            wh.ver = v; CF.refreshSub('whale');
        }, 2000);
    },
    stop: function () { clearInterval(wh.timer); wh.timer = 0; wh.key = ''; wh.rows = []; wh.byTime = {}; OF.release(true); }
});
// net dollars of the big (>= $100K) and the small (< $10K) orders over the last `sec` seconds, or null without data
function sizeFlow(sec) {
    if (!OF.E.users || OF.E.sym !== CF.symbol()) return null;
    var now = Math.floor(Date.now() / 1000), s = OF.sizes(now - sec, now + 60);
    if (!s || OF.coverOf((now - sec) * 1000, now * 1000) < 0.8) return null;
    return { big: s[6] - s[7] + s[8] - s[9], small: s[0] - s[1] + s[2] - s[3], mid: s[4] - s[5] };
}

// =====================================================================================================
// 2. Market briefing
// =====================================================================================================
function getJson(url) { return CF.json(url); }
function soft(p) { return p.catch(function () { return null; }); }
function spotSymbol(sym) { var m = /^(1000000|10000|1000|100|1M)?([A-Z0-9]+?)USDT$/.exec(sym); return m ? m[2] + 'USDT' : null; }
function rsi(close, len) {
    var g = 0, l = 0, out = null;
    for (var i = 1; i < close.length; i++) {
        var ch = close[i] - close[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
        if (i <= len) { g += up; l += dn; if (i === len) { g /= len; l /= len; } }
        else { g = (g * (len - 1) + up) / len; l = (l * (len - 1) + dn) / len; }
        if (i >= len) out = l === 0 ? 100 : g === 0 ? 0 : 100 - 100 / (1 + g / l);
    }
    return out;
}
function emaLast(close, len) {
    if (!close || close.length < len) return null;
    var a = 2 / (len + 1), sum = 0, i;
    for (i = 0; i < len; i++) sum += close[i];
    var e = sum / len;
    for (i = len; i < close.length; i++) e = e + a * (close[i] - e);
    return e;
}
function analyze4hGuard(k4, qWin) {
    var g = { ema200_4h: null, rsi4h: null, buyThrust4h: null, sellClimax4h: null, exhLow4h: null, deltaBreakDown4h: null, bigVol4h: null, barTime4h: 0 };
    if (!Array.isArray(k4) || k4.length < 60) return g;
    var c4 = k4.length - 1, closes4 = [], dps4 = [], j, qw = qWin || 300;
    g.barTime4h = +k4[c4 - 1][0] || 0;
    for (j = 0; j < c4; j++) {
        closes4.push(+k4[j][4]);
        var v4 = +k4[j][5], tb4 = +k4[j][9];
        dps4.push(v4 > 0 ? (2 * tb4 - v4) / v4 : 0);
    }
    g.ema200_4h = emaLast(closes4, 200);
    g.rsi4h = rsi(closes4, 14);
    for (var bi = c4 - 1; bi >= Math.max(20, c4 - 2); bi--) {
        var qArr = dps4.slice(Math.max(0, bi - qw), bi).sort(function (a, b) { return a - b; });
        var lo10 = null, hi90 = null;
        if (qArr.length >= 30) {
            var a10 = qArr[Math.floor((qArr.length - 1) * 0.10)], a90 = qArr[Math.floor((qArr.length - 1) * 0.90)];
            if (a90 > a10 + 1e-6) { lo10 = a10; hi90 = a90; }
        }
        var row4 = k4[bi], op4 = +row4[1], hi4 = +row4[2], lo4 = +row4[3], cl4 = +row4[4], vol4 = +row4[5], dp4 = dps4[bi];
        var hi20 = -Infinity, lo20 = Infinity, vSum20 = 0;
        for (j = bi - 20; j < bi; j++) {
            var jh = +k4[j][2], jl = +k4[j][3];
            if (jh > hi20) hi20 = jh;
            if (jl < lo20) lo20 = jl;
            vSum20 += +k4[j][5];
        }
        var vAvg20 = vSum20 / 20, vr4 = vAvg20 > 0 ? vol4 / vAvg20 : 0;
        var rng4 = op4 > 0 ? (hi4 - lo4) / op4 * 100 : 0;
        var lw4 = hi4 > lo4 ? (cl4 - lo4) / (hi4 - lo4) : 0;
        var rsiB = bi === c4 - 1 ? g.rsi4h : rsi(closes4.slice(0, bi + 1), 14);
        var emaB = bi === c4 - 1 ? g.ema200_4h : emaLast(closes4.slice(0, bi + 1), 200);
        var ago = c4 - 1 - bi;
        if (bi === c4 - 1 && vr4 >= 4.0 && op4 > 0 && Math.abs(cl4 - op4) / op4 * 100 >= 0.2) {
            g.bigVol4h = { dir: cl4 >= op4 ? 1 : -1, vRatio: vr4, t: +row4[0] };
        }
        if (!g.buyThrust4h && hi90 != null && hi4 > hi20 && dp4 > 0 && dp4 >= hi90 && vr4 >= 2.0) {
            g.buyThrust4h = { vRatio: vr4, dp: dp4, rsi: rsiB, barsAgo: ago, t: +row4[0] };
        }
        if (!g.sellClimax4h && lo10 != null && lo4 < lo20 && dp4 < 0 && dp4 <= lo10 && vr4 >= 2.0 && rsiB != null && rsiB < 30) {
            g.sellClimax4h = { vRatio: vr4, dp: dp4, rsi: rsiB, barsAgo: ago, t: +row4[0] };
        }
        if (!g.exhLow4h && lo4 < lo20 && vr4 >= 3.0 && rng4 >= 2.0 && lw4 >= 0.4 && rsiB != null && rsiB < 35) {
            g.exhLow4h = { vRatio: vr4, wick: lw4, rsi: rsiB, barsAgo: ago, t: +row4[0] };
        }
        if (!g.deltaBreakDown4h && lo10 != null && cl4 < lo20 && dp4 < 0 && dp4 <= lo10 && emaB != null && cl4 < emaB) {
            g.deltaBreakDown4h = { dp: dp4, barsAgo: ago, t: +row4[0] };
        }
    }
    return g;
}
var WIN = [[1, '1시간'], [4, '4시간'], [24, '24시간']];
// everything the briefing reads, as numbers (kept apart from the wording so it can be checked on its own)
function briefData(sym, forceRefresh) {
    var spot = spotSymbol(sym);
    var gc = guardCache[sym];
    var gcFresh = gc && Array.isArray(gc.k4) && gc.k4.length >= 350 && Date.now() - gc.at < 5 * 60000 && (+gc.k4[gc.k4.length - 1][6] || 0) >= Date.now();
    var reuseK4 = !forceRefresh && gcFresh ? gc.k4 : null;
    return Promise.all([
        getJson(FAPI + '/fapi/v1/klines?symbol=' + sym + '&interval=5m&limit=289'),
        soft(getJson(FAPI + '/futures/data/openInterestHist?symbol=' + sym + '&period=5m&limit=289')),
        soft(getJson(FAPI + '/fapi/v1/premiumIndex?symbol=' + sym)),
        soft(getJson(FAPI + '/futures/data/globalLongShortAccountRatio?symbol=' + sym + '&period=5m&limit=1')),
        soft(getJson(FAPI + '/futures/data/topLongShortPositionRatio?symbol=' + sym + '&period=5m&limit=1')),
        spot ? soft(getJson('https://api.binance.com/api/v3/klines?symbol=' + spot + '&interval=5m&limit=289')) : Promise.resolve(null),
        // limit=499 keeps Binance API weight at 2 (vs 5 for 500-1000) while giving full EMA200 warmup + q=300 delta quantiles
        reuseK4 ? Promise.resolve(reuseK4) : soft(getJson(FAPI + '/fapi/v1/klines?symbol=' + sym + '&interval=4h&limit=499')),
        soft(getJson(FAPI + '/fapi/v1/klines?symbol=' + sym + '&interval=12h&limit=499')),
        soft(getJson(FAPI + '/fapi/v1/klines?symbol=' + sym + '&interval=1d&limit=499'))
    ]).then(function (r) {
        var k = r[0], oi = r[1], prem = r[2], lsA = r[3], lsT = r[4], sk = r[5], k4all = r[6], k1d = r[8];
        // use the full 499-bar 4h series so EMA200 warmup and delta quantiles match edge.js
        var k4 = Array.isArray(k4all) ? k4all : null;
        if (!Array.isArray(k) || k.length < 30) throw new Error('no candles');
        var n = k.length, last = +k[n - 1][4], d = { sym: sym, price: last, at: Date.now(), win: [] };
        function delta(rows, bars) { var s = 0; for (var i = Math.max(0, rows.length - bars); i < rows.length; i++) s += 2 * +rows[i][10] - +rows[i][7]; return s; }
        function quote(rows, bars) { var s = 0; for (var i = Math.max(0, rows.length - bars); i < rows.length; i++) s += +rows[i][7]; return s; }
        var oiOk = Array.isArray(oi) && oi.length > 12, skOk = Array.isArray(sk) && sk.length > 12;
        WIN.forEach(function (w) {
            var bars = w[0] * 12, ref = k[Math.max(0, n - 1 - bars)], o = { h: w[0], label: w[1] };
            o.price = (last / +ref[4] - 1) * 100;
            o.cvd = delta(k, bars);
            o.vol = quote(k, bars);
            o.spot = skOk ? delta(sk, bars) : null;
            if (oiOk) {
                var a = +oi[oi.length - 1].sumOpenInterest, b = +oi[Math.max(0, oi.length - 1 - bars)].sumOpenInterest;
                o.oi = b > 0 ? (a / b - 1) * 100 : null;
            } else o.oi = null;
            d.win.push(o);
        });
        d.oiUsd = oiOk ? +oi[oi.length - 1].sumOpenInterestValue : null;
        d.rvol = d.win[2].vol > 0 ? d.win[0].vol / (d.win[2].vol / 24) : null;          // the last hour against the day's hourly average
        if (prem) { d.fund = +prem.lastFundingRate * 100; d.fundNext = +prem.nextFundingTime; d.basis = +prem.indexPrice > 0 ? (+prem.markPrice / +prem.indexPrice - 1) * 100 : null; }
        if (Array.isArray(lsA) && lsA[0]) d.longAcc = +lsA[0].longAccount * 100;
        if (Array.isArray(lsT) && lsT[0]) d.longTop = +lsT[0].longAccount * 100;
        // 15m candles out of the 5m ones (aligned to the quarter hour) for RSI, 15m ATR, and the forming candle's volume
        var c15 = [], h15 = [], l15 = [], v15 = [], cur = -1;
        k.forEach(function (row) {
            var b = Math.floor(row[0] / 900000), hi = +row[2], lo = +row[3], cl = +row[4], vol = +row[5];
            if (b !== cur) { c15.push(cl); h15.push(hi); l15.push(lo); v15.push(vol); cur = b; }
            else {
                var idx = c15.length - 1;
                c15[idx] = cl; if (hi > h15[idx]) h15[idx] = hi; if (lo < l15[idx]) l15[idx] = lo; v15[idx] += vol;
            }
        });
        d.rsi15 = rsi(c15, 14);
        if (c15.length >= 16) {
            var atrSum = 0, cn = c15.length;
            for (var ai = cn - 15; ai < cn - 1; ai++) atrSum += Math.max(h15[ai] - l15[ai], Math.abs(h15[ai] - c15[ai - 1]), Math.abs(l15[ai] - c15[ai - 1]));
            d.atr15 = atrSum / 14;
        } else d.atr15 = null;
        var m = v15.length, sum = 0, cnt = 0;
        for (var i = Math.max(0, m - 21); i < m - 1; i++) { sum += v15[i]; cnt++; }
        d.vol15x = cnt && sum > 0 ? v15[m - 1] / (sum / cnt) : null;
        // 4h higher-timeframe structure (closed candles only) for 7-year verified Do-Not-Trade guardrails
        var g4 = analyze4hGuard(k4);
        d.ema200_4h = g4.ema200_4h; d.rsi4h = g4.rsi4h; d.buyThrust4h = g4.buyThrust4h;
        d.sellClimax4h = g4.sellClimax4h; d.exhLow4h = g4.exhLow4h; d.deltaBreakDown4h = g4.deltaBreakDown4h;
        d.bigVol4h = g4.bigVol4h; d.barTime4h = g4.barTime4h;
        // 1d delta breakdown + EMA200 below -> soft counter-trend caution (edge.js ok:false, so not a hard block)
        d.deltaBreakDown1d = null;
        if (Array.isArray(k1d) && k1d.length >= 210) {
            var g1d = analyze4hGuard(k1d, 150);
            if (g1d.deltaBreakDown4h) d.deltaBreakDown1d = g1d.deltaBreakDown4h;
        }
        // 7-year measured edge meter (edge.js): verified signals on the closed 4h / 12h / 1d candles and the forming ones
        d.edge = null;
        if (window.CF_EDGE) { try { d.edge = window.CF_EDGE.evaluate({ '4h': k4all, '12h': r[7], '1d': k1d }, Date.now()); } catch (e) { d.edge = null; } }
        if (!reuseK4 && Array.isArray(k4all) && k4all.length >= 60) {
            if (g4.buyThrust4h && d.edge && d.edge.ema && d.edge.ema['4h'] != null && !d.edge.hits.some(function (h) { return h.tf === '4h' && !h.done && h.dir > 0 && h.k.indexOf('bt') === 0; })) {
                g4.buyThrust4h = null;
            }
            guardKeep(sym, { k4: k4all, g: g4, at: Date.now() });
        }
        // what the chart itself already holds (only while those indicators are on)
        d.sizes = sizeFlow(3600);
        var bands = FL.bookBands && FL.bookBands(); if (bands) d.bands = bands;
        var now = Date.now() / 1000, lq = { L: 0, S: 0, any: false };
        if (FL.liq && FL.liq.sym === sym) Object.keys(FL.liq.min || {}).forEach(function (t) { if (+t >= now - 3660) { lq.L += FL.liq.min[t].L; lq.S += FL.liq.min[t].S; } lq.any = true; });
        if (CF.ind.liq) d.liq = lq;
        if (CF.ind.liqmap && FL.lmap && FL.lmap.sym === sym && FL.lmap.levels && FL.lmap.levels.length) {
            var below = null, above = null, sw = FL.lmSwept ? FL.lmSwept() : null;
            var left = FL.lmLeft && sw ? FL.lmap.levels.map(function (c) { return FL.lmLeft(c, sw); }).filter(function (c) { return c.L + c.S > 0; }) : FL.lmap.levels;
            function near(list) {                                              // the biggest of the piles the chart draws; a side without one: its biggest row
                var b = below, a = above;
                list.forEach(function (c) {
                    var dist = (c.price / last - 1) * 100;
                    if (!b && dist < -0.2 && dist > -5 && c.L > 0 && (!below || c.L > below.v)) below = { p: c.price, v: c.L, dist: dist };
                    if (!a && dist > 0.2 && dist < 5 && c.S > 0 && (!above || c.S > above.v)) above = { p: c.price, v: c.S, dist: dist };
                });
            }
            if (FL.lmPeaks) near(FL.lmPeaks(left, last, CF.yOf));
            near(left);
            d.lmap = { below: below, above: above };
        }
        return d;
    });
}
// price x open interest over one window -> [short name, sentence, tone (1 up, -1 down, 0 flat)]
function regime(w) {
    var s = Math.sqrt(w.h), p = w.price, o = w.oi, flatP = Math.abs(p) < 0.15 * s;
    if (o == null) return flatP ? ['횡보', '가격이 거의 그대로예요.', 0] : p > 0 ? ['상승', '가격이 올랐어요.', 1] : ['하락', '가격이 내렸어요.', -1];
    var flatO = Math.abs(o) < 0.3 * s;
    if (flatP) return flatO ? ['횡보', '가격도 포지션도 거의 그대로예요.', 0]
        : o > 0 ? ['힘 모으는 중', '가격은 제자리인데 새 포지션이 쌓이고 있어요.', 0]
        : ['정리 중', '가격은 제자리이고 포지션이 줄고 있어요.', 0];
    if (p > 0) return flatO ? ['상승', '포지션 변화 없이 올랐어요.', 1]
        : o > 0 ? ['롱 유입 상승', '새 포지션이 들어오면서 올랐어요.', 1]
        : ['숏 정리 상승', '포지션이 줄면서 올랐어요.', 1];
    return flatO ? ['하락', '포지션 변화 없이 내렸어요.', -1]
        : o > 0 ? ['숏 유입 하락', '새 포지션이 들어오면서 내렸어요.', -1]
        : ['롱 정리 하락', '포지션이 줄면서 내렸어요.', -1];
}
function kv(label, value, sub) {
    return el('div', 'bf-kv', '<span class="k">' + esc(label) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span><span class="v">' + value + '</span>');
}
var briefSeq = 0, briefTab = 'sum', advDir = 'long', thesisGradeBusy = false;

// Average True Range (14) on the chart's current candles, for the 1-tap thesis +/-1 ATR race
function curAtr(price) {
    var cs = CF.candles ? CF.candles() : [];
    if (cs.length < 16) return price * 0.015;
    var n = cs.length, sum = 0;
    for (var i = n - 14; i < n; i++) {
        var c = cs[i], p = cs[i - 1];
        sum += Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    }
    return sum / 14 || price * 0.015;
}

// What speaks against going `dir` ('long' | 'short'), from already-loaded briefing data: facts and numbers only, no advice.
// Each item is [title, detail, isBlock?]; isBlock=true is reserved strictly for 7-year verified signals (consistent with edge.js).
function counterArgs(d, dir) {
    var out = [], isL = dir === 'long', w1 = d.win[0], w4 = d.win[1], r1 = regime(w1);
    var liveEdge = d.edge && Array.isArray(d.edge.hits) ? d.edge.hits.filter(function (h) { return !h.done; }) : [];
    function pc(v) { return Math.round(v * 100) + '%'; }
    // 0. 7-year verified signals the other way (aligned 1:1 with edge.js so the card and banners never contradict each other)
    if (!isL) {
        var longHit = liveEdge.filter(function (h) { return h.dir > 0; })[0];
        if (longHit && window.CF_EDGE) {
            out.push([window.CF_EDGE.TF[longHit.tf].name + ' ' + longHit.name, '과거 7년 상승 목표 먼저 도달 ' + Math.round(longHit.s.a) + '% · ' + longHit.s.n + '건', true]);
        } else if (d.buyThrust4h && !(d.edge && d.edge.ema && d.edge.ema['4h'] != null)) {
            out.push(['4시간봉 매수 폭발 돌파', '델타 +' + pc(d.buyThrust4h.dp) + ' · 거래량 ' + d.buyThrust4h.vRatio.toFixed(1) + '배', true]);
        }
        if (d.bigVol4h && d.bigVol4h.dir > 0 && d.ema200_4h != null && d.price > d.ema200_4h) out.push(['4시간봉 대량 양봉', '거래량 ' + d.bigVol4h.vRatio.toFixed(1) + '배 · EMA200 위', true]);
        if (d.exhLow4h) out.push(['4시간봉 저점 소진', '거래량 ' + d.exhLow4h.vRatio.toFixed(1) + '배 · 꼬리 ' + pc(d.exhLow4h.wick) + ' · RSI ' + Math.round(d.exhLow4h.rsi)]);
        if (d.sellClimax4h) out.push(['4시간봉 투매', '델타 ' + pc(d.sellClimax4h.dp) + ' · 거래량 ' + d.sellClimax4h.vRatio.toFixed(1) + '배 · RSI ' + Math.round(d.sellClimax4h.rsi)]);
        if (d.ema200_4h != null && d.price > d.ema200_4h && d.rsi4h != null && d.rsi4h >= 58) out.push(['4시간봉 상승 추세', 'EMA200 ' + CF.fmtPrice(d.ema200_4h) + ' 위 · RSI ' + Math.round(d.rsi4h)]);
    } else {
        if (d.deltaBreakDown1d) out.push(['일봉 저점 이탈', '델타 ' + pc(d.deltaBreakDown1d.dp) + ' · EMA200 아래']);
        if (d.bigVol4h && d.bigVol4h.dir < 0 && d.ema200_4h != null && d.price < d.ema200_4h) out.push(['4시간봉 대량 음봉', '거래량 ' + d.bigVol4h.vRatio.toFixed(1) + '배 · EMA200 아래', true]);
        if (d.deltaBreakDown4h && !d.deltaBreakDown1d) out.push(['4시간봉 저점 이탈', '델타 ' + pc(d.deltaBreakDown4h.dp) + ' · EMA200 아래']);
        if (w1.price <= -1.2 && d.rvol != null && d.rvol >= 2.0 && (d.rsi4h == null || d.rsi4h > 35)) out.push(['1시간 급락', '가격 ' + pctS(w1.price) + ' · 거래대금 ' + d.rvol.toFixed(1) + '배']);
        if (d.ema200_4h != null && d.price < d.ema200_4h && d.rsi4h != null && d.rsi4h <= 42 && !d.exhLow4h && !d.sellClimax4h) out.push(['4시간봉 하락 추세', 'EMA200 ' + CF.fmtPrice(d.ema200_4h) + ' 아래 · RSI ' + Math.round(d.rsi4h)]);
    }
    // 1. Funding extreme (backed by turn.js: 4h funding extremes had +5~7%p contrarian edge)
    if (d.fund != null) {
        if (isL && d.fund >= 0.03) out.push(['롱 쏠림', '펀딩비 ' + d.fund.toFixed(4) + '%']);
        if (!isL && d.fund <= -0.02) out.push(['숏 쏠림', '펀딩비 ' + d.fund.toFixed(4) + '%']);
    }
    // 2. Extreme volume + OI drop trap (backed by turn.js: fading/chasing on OI flush was -2~-12%p)
    if (d.vol15x != null && d.vol15x >= 2.2 && w1.oi != null && w1.oi <= -0.4) out.push(['거래량 급증 · 포지션 감소', '거래량 ' + d.vol15x.toFixed(1) + '배 · 미결제약정 ' + pctS(w1.oi, 1)]);
    // 3. Regime / OI contradiction
    if (isL && r1[0] === '숏 정리 상승') out.push(['숏 정리로 오른 가격', '1시간 가격 ' + pctS(w1.price) + ' · 미결제약정 ' + pctS(w1.oi)]);
    if (!isL && r1[0] === '롱 정리 하락') out.push(['롱 정리로 내린 가격', '1시간 가격 ' + pctS(w1.price) + ' · 미결제약정 ' + pctS(w1.oi)]);
    // 4. Futures vs Spot divergence & 1h CVD
    if (w1.spot != null) {
        if (isL && w1.cvd > 0 && w1.spot < 0) out.push(['선물 매수 · 현물 매도', '1시간 선물 ' + fmtUsdS(w1.cvd) + ' · 현물 ' + fmtUsdS(w1.spot)]);
        if (!isL && w1.cvd < 0 && w1.spot > 0) out.push(['선물 매도 · 현물 매수', '1시간 선물 ' + fmtUsdS(w1.cvd) + ' · 현물 ' + fmtUsdS(w1.spot)]);
    }
    if (isL && w1.cvd < 0 && w1.price < 0) out.push(['시장가 매도 우세', '1시간 선물 CVD ' + fmtUsdS(w1.cvd) + ' · 가격 ' + pctS(w1.price)]);
    if (!isL && w1.cvd > 0 && w1.price > 0) out.push(['시장가 매수 우세', '1시간 선물 CVD ' + fmtUsdS(w1.cvd) + ' · 가격 ' + pctS(w1.price)]);
    // 5. 15m RSI short-term stretch
    if (d.rsi15 != null) {
        if (isL && d.rsi15 >= 68) out.push(['15분봉 과매수', 'RSI ' + d.rsi15.toFixed(0)]);
        if (!isL && d.rsi15 <= 32) out.push(['15분봉 과매도', 'RSI ' + d.rsi15.toFixed(0)]);
    }
    // 6. Orderbook wall & liquidation magnet
    if (d.bands && d.bands[1]) {
        var b1 = d.bands[1], r = b1.a > 0 ? b1.b / b1.a : 0, bk = '±1% 매수 $' + CF.fmtVol(b1.b) + ' · 매도 $' + CF.fmtVol(b1.a);
        if (isL && r > 0 && r < 0.77) out.push(['위쪽 매도 호가 ' + (1 / r).toFixed(1) + '배', bk]);
        if (!isL && r > 1.3) out.push(['아래쪽 매수 호가 ' + r.toFixed(1) + '배', bk]);
    }
    if (d.lmap) {
        if (isL && d.lmap.below && d.lmap.below.dist > -2.5) out.push(['가까운 롱 청산 추정', CF.fmtPrice(d.lmap.below.p) + ' (' + pctS(d.lmap.below.dist, 1) + ') · $' + CF.fmtVol(d.lmap.below.v)]);
        if (!isL && d.lmap.above && d.lmap.above.dist < 2.5) out.push(['가까운 숏 청산 추정', CF.fmtPrice(d.lmap.above.p) + ' (' + pctS(d.lmap.above.dist, 1) + ') · $' + CF.fmtVol(d.lmap.above.v)]);
    }
    // 7. Whale orderflow & crowd positioning
    if (d.sizes) {
        if (isL && d.sizes.big < 0) out.push(['큰손 순매도', '1시간 ' + fmtUsdS(d.sizes.big)]);
        if (!isL && d.sizes.big > 0) out.push(['큰손 순매수', '1시간 ' + fmtUsdS(d.sizes.big)]);
    }
    if (d.longAcc != null) {
        if (isL && d.longAcc >= 65) out.push(['롱 계정이 많음', '전체 계정의 ' + d.longAcc.toFixed(0) + '%']);
        if (!isL && d.longAcc <= 38) out.push(['숏 계정이 많음', '전체 계정의 ' + (100 - d.longAcc).toFixed(0) + '%']);
    }
    if (w4 && ((isL && w4.price <= -2.5) || (!isL && w4.price >= 2.5))) out.push(['4시간 흐름과 반대', '4시간 가격 ' + pctS(w4.price)]);
    return out;
}

// 1-tap Thesis Tracker (stored in localStorage 'cf.theses', graded on demand when opened)
function loadTheses() { var a = LS.get('theses', []); return Array.isArray(a) ? a : []; }
function saveTheses(list) { LS.set('theses', list.slice(0, 60)); }
// Right or wrong is the direction after 24 hours. `t.hit` still holds the rule used up to 1.99.23 (which side of +/-1 ATR
// came first): return t.hit here to go back to it, nothing stored has to change.
function thesisResult(t) { return t.r24h == null ? 0 : t.r24h > 0 ? 1 : t.r24h < 0 ? -1 : 0; }
function addThesis(d, dir) {
    var list = loadTheses();
    // the chart's live price: the briefing's own is as old as the moment it was loaded (a replay's candles are not live)
    var cs = CF.candles && (!d || CF.symbol() === d.sym) && !(CF._rp && CF._rp.active()) ? CF.candles() : [], px = cs.length ? cs[cs.length - 1].close : 0;
    if (!(px > 0)) px = d ? d.price : 0;
    if (!(px > 0)) { CF.toast('현재 가격을 확인할 수 없어요'); return; }
    list.unshift({
        id: String(Date.now()) + '_' + Math.floor(Math.random() * 1000),
        sym: d ? d.sym : CF.symbol(),
        iv: CF.interval ? CF.interval() : '',
        dir: dir,
        px: px,
        atr: d && d.atr15 > 0 ? d.atr15 : curAtr(px),
        at: Date.now(),
        rsi: d && d.rsi15 != null ? Math.round(d.rsi15) : null,
        fund: d && d.fund != null ? +d.fund.toFixed(4) : null,
        r1h: null, r4h: null, r24h: null, hit: 0, done: false
    });
    saveTheses(list);
    CF.toast((dir === 'long' ? '롱' : '숏') + ' 예측을 기록했어요');
}
// When each open thesis was last asked about (id -> ms). The tab redraws after every grading, and that redraw graded
// again: every open thesis was fetched over and over (two requests each) for as long as 내 예측 stayed open.
var gradeAt = {}, GRADE_GAP = 120000;
function gradeTheses(onUpdate) {
    if (thesisGradeBusy) return;
    var list = loadTheses(), now = Date.now(), targets = [];
    for (var i = 0; i < list.length && targets.length < 8; i++) {
        var t = list[i];
        if (!t.done && now - t.at >= 3600000 && /USDT$/.test(t.sym) && !/^HL-/.test(t.sym) && !(now - (gradeAt[t.id] || 0) < GRADE_GAP)) targets.push(t);
    }
    if (!targets.length) return;
    targets.forEach(function (t) { gradeAt[t.id] = now; });
    thesisGradeBusy = true;
    var updates = {};
    Promise.all(targets.map(function (t) {
        var st = Math.max(0, Math.floor(t.at / 900000) * 900000);
        var url = FAPI + '/fapi/v1/klines?symbol=' + t.sym + '&interval=';
        // The 15m candle the entry fell into also holds the time before it, so its remainder is read from 1m candles.
        return Promise.all([
            soft(getJson(url + '15m&startTime=' + st + '&limit=100')),
            soft(getJson(url + '1m&startTime=' + Math.ceil(t.at / 60000) * 60000 + '&limit=15'))
        ]).then(function (res) {
            var rows = res[0], mins = res[1];
            if (!Array.isArray(rows) || !rows.length || !Array.isArray(mins)) return false;
            var sign = t.dir === 'long' ? 1 : -1, atr = t.atr > 0 ? t.atr : t.px * 0.015;
            var hit = 0, t1h = t.at + 3600000, t4h = t.at + 4 * 3600000, t24h = t.at + 24 * 3600000;
            var r1h = t.r1h, r4h = t.r4h, r24h = t.r24h, done = t.done;
            // +/-1 ATR race: which side one candle touched first (0 = neither)
            function race(hi, lo, cl) {
                var win = sign > 0 ? (hi >= t.px + atr) : (lo <= t.px - atr);
                var lose = sign > 0 ? (lo <= t.px - atr) : (hi >= t.px + atr);
                return win && lose ? ((cl - t.px) * sign >= 0 ? 1 : -1) : win ? 1 : lose ? -1 : 0;
            }
            for (var m = 0; m < mins.length && !hit; m++) {
                if (+mins[m][0] >= t.at && +mins[m][0] < st + 900000) hit = race(+mins[m][2], +mins[m][3], +mins[m][4]);
            }
            for (var k = 0; k < rows.length; k++) {
                var openT = +rows[k][0], closeT = +rows[k][6], hi = +rows[k][2], lo = +rows[k][3], cl = +rows[k][4];
                if (openT > t24h) break;
                // Only grade ATR hit on bars that opened at/after entry so pre-entry wicks never count.
                if (!hit && openT >= t.at) hit = race(hi, lo, cl);
                if (r1h == null && closeT >= t1h && now >= closeT) r1h = ((cl / t.px - 1) * 100) * sign;
                if (r4h == null && closeT >= t4h && now >= closeT) r4h = ((cl / t.px - 1) * 100) * sign;
                if (r24h == null && closeT >= t24h && now >= closeT) r24h = ((cl / t.px - 1) * 100) * sign;
            }
            if (r24h != null || now >= t24h + 24 * 3600000) done = true;
            updates[t.id] = { r1h: r1h, r4h: r4h, r24h: r24h, hit: hit, done: done };
            return r1h !== t.r1h || r4h !== t.r4h || r24h !== t.r24h || hit !== t.hit || done !== t.done;
        });
    })).then(function (changed) {
        thesisGradeBusy = false;
        if (changed.some(Boolean)) {
            // Re-read current list so concurrent add/delete edits made during fetch are never clobbered.
            var cur = loadTheses();
            for (var ci = 0; ci < cur.length; ci++) {
                var u = updates[cur[ci].id];
                if (u) { cur[ci].r1h = u.r1h; cur[ci].r4h = u.r4h; cur[ci].r24h = u.r24h; cur[ci].hit = u.hit; cur[ci].done = u.done; }
            }
            saveTheses(cur);
            if (onUpdate) onUpdate();
        }
    }, function () { thesisGradeBusy = false; });
}

var briefCache = {};
// a briefing is shown again from here for 30 s only: older copies are dropped when one is stored (one per coin opened
// used to stay for the whole session)
function briefKeep(sym, d) {
    var now = Date.now();
    Object.keys(briefCache).forEach(function (k) { if (now - briefCache[k].at >= 30000) delete briefCache[k]; });
    briefCache[sym] = { d: d, at: now };
}
function briefOpen() {
    var bg = document.getElementById('sheet_bg'), h = document.querySelector('#sheet h3 span');
    return !!(bg && bg.classList.contains('show') && h && h.textContent.indexOf('시장 브리핑') === 0);
}
var briefBack = null;                       // where ‹ leads: 지표, the app's 홈, or nowhere (opened from the chart)
function openBrief(forceRefresh, back) {
    var sym = CF.symbol();
    if (!/USDT$/.test(sym) || /^HL-/.test(sym)) { CF.toast('시장 브리핑은 바이낸스 선물 종목에서 볼 수 있어요'); return; }
    if (forceRefresh !== true) briefBack = back || null;
    var base = sym.replace(/USDT$/, ''), seq = ++briefSeq;
    var hit = forceRefresh !== true && briefCache[sym], cached = hit && Date.now() - hit.at < 30000 ? hit : null;
    if (cached) {
        renderBrief(cached.d, base);
        if (Date.now() - cached.at < 12000) return;
    } else {
        var ph = el('div', 'note', '불러오는 중…');
        ph.style.minHeight = '48vh';
        CF.openSheet('시장 브리핑 · ' + esc(base), [ph], null, briefBack);
    }
    briefData(sym, forceRefresh === true).then(function (d) {
        briefKeep(sym, d);
        if (seq !== briefSeq || !briefOpen()) return;
        renderBrief(d, base);
    }).catch(function () {
        if (seq !== briefSeq || cached || !briefOpen()) return;
        var b = el('button', 'reset', '다시 시도'); b.onclick = function () { openBrief(true); };
        CF.openSheet('시장 브리핑 · ' + esc(base), [el('div', 'note', '불러오지 못했어요. 인터넷 연결을 확인해 주세요.'), b], null, briefBack);
    });
}
// ---- 7-year measured edge meter card (Summary tab, top) ----
function dirWord(dir) { return dir > 0 ? '롱' : '숏'; }
function edgeStatLine(s, tf) {
    var cfg = window.CF_EDGE.TF[tf];
    return cfg.mL + ' 뒤 플러스 ' + Math.round(s.w) + '% · 평균 ' + pctS(s.m) + ' · ' + s.n + '건(' + s.d + '일) · 전/후반 ' + Math.round(s.a1) + '/' + Math.round(s.a2) + '%';
}
function wickZone(h) {
    // EXH: a limit entry in the 50-75 % retrace of the candle's recovered lower wick
    if (!h.wick) return null;
    var lo = h.wick.lo, c = h.wick.c;
    return { a: c - (c - lo) * 0.5, b: c - (c - lo) * 0.75 };
}
function endedWord(h) {
    return esc(window.CF_EDGE.TF[h.tf].name + ' ' + h.name) + ' (' + (h.barsAgo ? h.barsAgo + '봉 전' : '방금') + ', ' + (h.done === 'tp' ? '목표 도달' : '손절 도달') + ')';
}
function edgeCards(d, base, onAdv) {
    var E = window.CF_EDGE, ed = d.edge, out = [];
    if (!E || !ed) return out;
    // one line per rule family (the buy thrust and its RSI / EMA variants fire together): the best-measured one
    function fams(list) { var seen = {}; return list.filter(function (x) { if (seen[x.fam]) return false; seen[x.fam] = 1; return true; }); }
    // a signal whose target or stop was already touched is over: it is not shown as live odds
    var hits = fams(ed.hits.filter(function (x) { return !x.done; })), forming = fams(ed.forming);
    var ended = fams(ed.hits.filter(function (x) { return !!x.done; }));
    if (hits.length) {
        var h = hits[0], s = h.s, up = h.dir > 0, cfg = E.TF[h.tf], against = counterArgs(d, up ? 'long' : 'short');
        var when = h.barsAgo === 0 ? '방금 마감' : h.barsAgo + '봉 전';
        var html = '<div class="ct"><span><span class="' + (up ? 'up' : 'down') + '">' + dirWord(h.dir) + '</span> · ' + esc(cfg.name + ' ' + h.name) + '</span><small>' + esc(when) + '</small></div>' +
            '<div class="edge-big"><b class="' + (up ? 'up' : 'down') + '">' + Math.round(s.a) + '%</b> 과거 7년, 목표에 먼저 닿은 비율</div>' +
            '<div class="edge-g ' + (up ? 'up' : 'down') + '"><i style="width:' + Math.max(0, Math.min(100, s.a)) + '%"></i><b></b></div>' +
            '<div class="cs">목표 <span class="up">' + CF.fmtPrice(h.tp) + '</span> · 손절 <span class="down">' + CF.fmtPrice(h.sl) + '</span></div>' +
            '<details class="bf-more"><summary>자세히</summary>' +
            '<div class="cs">' + esc(edgeStatLine(s, h.tf)) + '</div>' +
            '<div class="cs">기준 ' + CF.fmtPrice(h.close) + ' · 지금 ' + pctS((d.price / h.close - 1) * 100) + '</div>' +
            '<div class="cs">' + h.conds.map(function (c) { return esc(c.n) + (c.v ? ' ' + esc(c.v) : ''); }).join(' · ') + '</div></details>';
        if (against.length) html += '<div class="cs edge-warn">' + dirWord(h.dir) + ' 리스크 ' + against.length + '건 ›</div>';
        var card = el('div', 'bf-card edge ' + (up ? 'up' : 'down') + (against.length ? ' tap' : ''), html);
        if (against.length) card.onclick = function (e) { if (!e.target.closest('.bf-more')) onAdv(up ? 'long' : 'short'); };
        out.push(card);
    } else {
        out.push(el('div', 'bf-card edge', '<div class="ct"><span>지금은 신호가 없어요</span></div>' +
            (ended.length ? '<div class="cs">최근: ' + ended.slice(0, 2).map(endedWord).join(' · ') + '</div>' : '')));
    }
    // forming candles: only when every condition (or all but one) is already met, with how often such a candle really closed with it
    forming.slice(0, 2).forEach(function (f) {
        var cfg = E.TF[f.tf], pct = Math.round(f.frac * 100);
        out.push(el('div', 'bf-card edge-f', '<div class="ct"><span>형성 중 · ' + esc(cfg.name + ' ' + f.name) + '</span><span class="bf-badge">' + f.met + '/' + f.total + '</span></div>' +
            '<div class="cs edge-ck">' + f.conds.map(function (c) { return esc(c.n) + (c.v ? ' ' + esc(c.v) : '') + (c.ok ? ' ✓' : ' ✗'); }).join(' · ') + '</div>' +
            '<div class="cs">봉 ' + pct + '% 지남' + (f.conf ? ' · 확정될 비율 ' + Math.round(f.conf.p) + '%' : '') + '</div>'));
    });
    return out;
}

// ---- 🤖 one-tap snapshot for any chat AI (Gemini, Claude, ChatGPT ...): numbers only, no network, no cost ----
function aiText(d, base) {
    var E = window.CF_EDGE, L = [], t = new Date(d.at), f = CF.fmtPrice;
    function n(v, dg) { return v == null || !isFinite(v) ? '—' : (+v).toFixed(dg == null ? 2 : dg); }
    L.push('[CoinFloat 시장 스냅샷] ' + d.sym + ' (Binance USD-M 선물) · ' + t.getFullYear() + '-' + CF.pad2(t.getMonth() + 1) + '-' + CF.pad2(t.getDate()) + ' ' + CF.pad2(t.getHours()) + ':' + CF.pad2(t.getMinutes()) + ' 기준');
    L.push('현재가 ' + f(d.price));
    L.push('');
    L.push('## 1. 실시간 수치');
    d.win.forEach(function (w) {
        L.push('- ' + w.label + ': 가격 ' + pctS(w.price) + ' · 미결제약정 ' + (w.oi == null ? '—' : pctS(w.oi)) + ' · 선물 CVD ' + fmtUsdS(w.cvd) + ' · 현물 CVD ' + (w.spot == null ? '—' : fmtUsdS(w.spot)) + ' · 국면 "' + regime(w)[0] + '"');
    });
    if (d.oiUsd != null) L.push('- 미결제약정 $' + CF.fmtVol(d.oiUsd));
    if (d.fund != null) L.push('- 펀딩비(예상) ' + n(d.fund, 4) + '% (양수 = 롱이 냄)');
    if (d.basis != null) L.push('- 선물−현물지수 괴리 ' + pctS(d.basis, 3));
    if (d.longAcc != null) L.push('- 롱 계정 비율 ' + n(d.longAcc, 1) + '%' + (d.longTop != null ? ' · 상위 트레이더 포지션 롱 ' + n(d.longTop, 1) + '%' : ''));
    if (d.bands && d.bands[1]) L.push('- 호가 ±1%: 매수 대기 $' + CF.fmtVol(d.bands[1].b) + ' / 매도 대기 $' + CF.fmtVol(d.bands[1].a));
    if (d.liq) L.push('- 최근 1시간 청산: 롱 $' + CF.fmtVol(d.liq.L || 0) + ' · 숏 $' + CF.fmtVol(d.liq.S || 0));
    if (d.lmap) {
        if (d.lmap.below) L.push('- 아래 롱 청산 추정 밀집 ' + f(d.lmap.below.p) + ' (' + pctS(d.lmap.below.dist, 1) + ', 모델 추정)');
        if (d.lmap.above) L.push('- 위 숏 청산 추정 밀집 ' + f(d.lmap.above.p) + ' (' + pctS(d.lmap.above.dist, 1) + ', 모델 추정)');
    }
    if (d.sizes) L.push('- 1시간 주문 크기별 순매수: $10만+ ' + fmtUsdS(d.sizes.big) + ' · $1만 미만 ' + fmtUsdS(d.sizes.small));
    var r4v = d.edge && d.edge.rsi && d.edge.rsi['4h'] != null ? d.edge.rsi['4h'] : d.rsi4h;
    L.push('- RSI(14): 15분봉 ' + n(d.rsi15, 1) + (d.edge ? ' · 4시간봉 ' + n(r4v, 1) + ' · 12시간봉 ' + n(d.edge.rsi['12h'], 1) + ' · 일봉 ' + n(d.edge.rsi['1d'], 1) : ' · 4시간봉 ' + n(d.rsi4h, 1)));
    if (d.edge) {
        L.push('- EMA200: ' + ['4h', '12h', '1d'].map(function (tf) { var e = d.edge.ema[tf]; if (e == null && tf === '4h') e = d.ema200_4h; return E.TF[tf].name + ' ' + (e == null ? '—' : f(e) + (d.price > e ? ' (위)' : ' (아래)')); }).join(' · '));
    } else if (d.ema200_4h != null) L.push('- 4시간봉 EMA200 ' + f(d.ema200_4h) + (d.price > d.ema200_4h ? ' (위)' : ' (아래)'));
    if (d.vol15x != null) L.push('- 현재 15분봉 거래량 평균의 ' + n(d.vol15x, 1) + '배' + (d.rvol != null ? ' · 최근 1시간 거래대금 평소의 ' + n(d.rvol, 1) + '배' : ''));
    L.push('');
    L.push('## 2. 7년 실측 신호 (2020~2026, 8개 코인, 수수료 0.1% 차감, 전·후반기 모두 플러스인 것만)');
    var seenFam = {}, live = d.edge ? d.edge.hits.filter(function (h) { if (h.done || seenFam[h.fam]) return false; seenFam[h.fam] = 1; return true; }) : [];
    if (d.edge) d.edge.hits.forEach(function (h) {
        if (h.done) L.push('- [종료] ' + E.TF[h.tf].name + ' ' + h.name + ' (' + h.barsAgo + '봉 전): 이미 ' + (h.done === 'tp' ? '목표(+1 ATR) 도달' : '손절(−1 ATR) 도달') + ' → 지금 진입 근거 아님');
    });
    if (live.length) {
        live.forEach(function (h) {
            var cfg = E.TF[h.tf];
            L.push('- [확정] ' + dirWord(h.dir) + ' · ' + cfg.name + ' ' + h.name + (h.barsAgo ? ' (' + h.barsAgo + '봉 전)' : ' (방금 마감)') + ': +1 ATR 선도달 확률 ' + Math.round(h.s.a) + '%, ' + edgeStatLine(h.s, h.tf) +
                ' · 기준 종가 ' + f(h.close) + ' / 목표(+1 ATR) ' + f(h.tp) + ' / 손절(−1 ATR) ' + f(h.sl));
            var wz = wickZone(h);
            if (wz) L.push('  꼬리 50~75% 되돌림 지정가 구간 ' + f(wz.b) + ' ~ ' + f(wz.a));
        });
    } else L.push('- 확정 신호 없음 → 관망 · 엣지 없음 (방향 확률 ~50%)');
    if (d.edge) d.edge.forming.forEach(function (fm) {
        L.push('- [형성 중] ' + E.TF[fm.tf].name + ' ' + fm.name + ' 조건 ' + fm.met + '/' + fm.total + ' (' + fm.conds.map(function (c) { return c.n + (c.v ? ' ' + c.v : '') + (c.ok ? ' O' : ' X'); }).join(', ') + ') · 봉 시간 ' + Math.round(fm.frac * 100) + '% 지남' +
            (fm.conf ? ' · 이 상태에서 실제 확정 비율 ' + Math.round(fm.conf.p) + '%(' + fm.conf.n + '건)' : ''));
    });
    L.push('');
    L.push('## 3. 진입 금지 경고 · 반대 근거 (3초 반박기)');
    ['long', 'short'].forEach(function (dir) {
        var a = counterArgs(d, dir);
        L.push('- 지금 ' + (dir === 'long' ? '롱' : '숏') + '에 반대: ' + (a.length ? '' : '없음'));
        a.forEach(function (x) { L.push('  ' + (x[2] ? '[7년 검증 주의] ' : '[참고] ') + x[0] + ' — ' + x[1]); });
    });
    L.push('');
    L.push('## 4. 계산된 기준 가격 (현재가 기준)');
    var a4 = d.edge ? d.edge.atr['4h'] : null;
    if (a4) L.push('- 4시간봉 ATR(14) ' + f(a4) + ' → 롱: 손절 ' + f(d.price - a4) + ' / 목표 ' + f(d.price + a4) + ' · 숏: 손절 ' + f(d.price + a4) + ' / 목표 ' + f(d.price - a4));
    if (d.atr15) L.push('- 15분봉 ATR(14) ' + f(d.atr15) + ' → 롱: 손절 ' + f(d.price - d.atr15) + ' / 목표 ' + f(d.price + d.atr15) + ' · 숏: 손절 ' + f(d.price + d.atr15) + ' / 목표 ' + f(d.price - d.atr15));
    L.push('');
    L.push('## 5. 답변 규칙');
    L.push('- 위 숫자만 근거로 판단하고, 없는 수치나 승률을 지어내지 마세요.');
    L.push('- 7년 검증 주의 구간에 해당하는 방향이면 진입 리스크를 먼저 짚어 주세요.');
    L.push('- 확정 신호가 없으면 "관망"을 기본으로 하고, 확률을 부풀리지 마세요(여러 근거를 더해 확률을 올리지 말 것).');
    L.push('- 롱 / 숏 / 관망 중 하나와, 위 ±1 ATR · 되돌림 구간 기준으로 분할 진입가 · 손절가 · 무효화 조건을 짧게 제시해 주세요.');
    L.push('- 투자 조언이 아닌 참고용 분석임을 전제로 답해 주세요.');
    return L.join('\n');
}
function copyAi(text) {
    var B = window.AndroidBridge, ok = function () { CF.toast('복사했어요. AI 채팅에 붙여 넣어 주세요'); };
    if (B && typeof B.copyText === 'function') { try { B.copyText(text); ok(); } catch (e) { CF.toast('복사하지 못했어요'); } return; }
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(ok, function () { CF.toast('복사하지 못했어요'); }); return; }
    CF.toast('이 브라우저는 복사를 지원하지 않아요');
}

function renderBrief(d, base) {
    var rows = [];
    // Top tabs: 요약 | 리스크 | 내 예측
    var tabs = el('div', 'dtabs');
    [['sum', '요약'], ['adv', '리스크'], ['th', '내 예측']].forEach(function (t) {
        var b = el('button', briefTab === t[0] ? 'on' : '', t[1]);
        b.onclick = function () { briefTab = t[0]; var sh = document.getElementById('sheet'); if (sh) sh.scrollTop = 0; renderBrief(d, base); };
        tabs.appendChild(b);
    });
    rows.push(tabs);

    if (briefTab === 'adv') {
        var argsL = counterArgs(d, 'long'), argsS = counterArgs(d, 'short');
        var pills = el('div', 'bf-pills');
        var bL = el('button', advDir === 'long' ? 'on-up' : '', '롱 리스크' + (argsL.length ? ' (' + argsL.length + ')' : ''));
        var bS = el('button', advDir === 'short' ? 'on-down' : '', '숏 리스크' + (argsS.length ? ' (' + argsS.length + ')' : ''));
        bL.onclick = function () { advDir = 'long'; renderBrief(d, base); };
        bS.onclick = function () { advDir = 'short'; renderBrief(d, base); };
        pills.appendChild(bL); pills.appendChild(bS);
        rows.push(pills);
        var args = advDir === 'long' ? argsL : argsS;
        if (!args.length) {
            rows.push(el('div', 'bf-card', '<div class="ct">지금은 없어요</div>'));
        } else {
            args.forEach(function (a) {
                var isBlk = !!a[2];
                rows.push(el('div', 'bf-card' + (isBlk ? ' danger' : ''), '<div class="ct"><span>' + esc(a[0]) + '</span></div><div class="cs">' + esc(a[1]) + '</div>'));
            });
        }
        rows.push(CF.noteRow('투자 조언이 아니에요.'));
        CF.openSheet('시장 브리핑 · ' + esc(base), rows, null, briefBack);
        return;
    }

    if (briefTab === 'th') {
        var act = el('div', 'bf-pills');
        var addL = el('button', 'on-up', '+ ' + esc(base) + ' 롱');
        var addS = el('button', 'on-down', '+ ' + esc(base) + ' 숏');
        addL.onclick = function () { addThesis(d, 'long'); renderBrief(d, base); };
        addS.onclick = function () { addThesis(d, 'short'); renderBrief(d, base); };
        act.appendChild(addL); act.appendChild(addS);
        rows.push(act);
        var list = loadTheses(), graded = 0, wins = 0, lw = 0, lt = 0, sw = 0, st = 0;
        list.forEach(function (t) {
            var res = thesisResult(t);
            if (res) {
                graded++;
                if (res > 0) wins++;
                if (t.dir === 'long') { lt++; if (res > 0) lw++; } else { st++; if (res > 0) sw++; }
            }
        });
        rows.push(el('div', 'bf-head',
            '<div class="t"><span>' + (graded ? Math.round(wins / graded * 100) + '% 적중' : '기록 ' + list.length + '건') + '</span></div>' +
            '<div class="s">' + (graded ? graded + '건 중 ' + wins + '건' + (lt ? ' · 롱 ' + lw + '/' + lt : '') + (st ? ' · 숏 ' + sw + '/' + st : '') : '오를지 내릴지 고르면 24시간 뒤 가격으로 채점해요.') + '</div>'));
        if (list.length) {
            list.forEach(function (t) {
                var dt = new Date(t.at), ts = (dt.getMonth() + 1) + '/' + dt.getDate() + ' ' + CF.pad2(dt.getHours()) + ':' + CF.pad2(dt.getMinutes());
                var res = thesisResult(t), badge = res > 0 ? '<span class="bf-badge up">적중</span>'
                    : res < 0 ? '<span class="bf-badge down">빗나감</span>'
                    : t.done ? '<span class="bf-badge">무승부</span>'
                    : '<span class="bf-badge">진행 중</span>';
                var rets = [];
                if (t.r1h != null) rets.push('1시간 <b class="' + cls(t.r1h) + '">' + pctS(t.r1h, 1) + '</b>');
                if (t.r4h != null) rets.push('4시간 <b class="' + cls(t.r4h) + '">' + pctS(t.r4h, 1) + '</b>');
                if (t.r24h != null) rets.push('24시간 <b class="' + cls(t.r24h) + '">' + pctS(t.r24h, 1) + '</b>');
                var pxStr = t.sym === CF.symbol() ? CF.fmtPrice(t.px) : (function (v) {
                    if (!(v > 0)) return '0';
                    var dec = v >= 1000 ? 1 : v >= 10 ? 2 : v >= 1 ? 3 : v >= 0.01 ? 4 : v >= 0.0001 ? 6 : 8;
                    return v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
                })(+t.px);
                var card = el('div', 'bf-card',
                    '<div class="ct"><span><span class="' + (t.dir === 'long' ? 'up' : 'down') + '">' + (t.dir === 'long' ? '롱' : '숏') + '</span> ' + esc(t.sym.replace(/USDT$/, '')) + ' · ' + pxStr + '</span><span>' + badge + ' <button class="bf-del" aria-label="삭제">✕</button></span></div>' +
                    '<div class="cs">' + ts + (t.iv ? ' · ' + esc(t.iv) : '') + (t.rsi != null ? ' · RSI ' + esc(t.rsi) : '') + (t.fund != null && isFinite(+t.fund) ? ' · 펀딩 ' + (+t.fund).toFixed(3) + '%' : '') + '</div>' +
                    (rets.length ? '<div class="bf-ret">' + rets.join('<span>·</span>') + '</div>' : ''));
                card.querySelector('.bf-del').onclick = function () {
                    saveTheses(loadTheses().filter(function (x) { return x.id !== t.id; }));
                    renderBrief(d, base);
                };
                rows.push(card);
            });
        }
        CF.openSheet('시장 브리핑 · ' + esc(base), rows, null, briefBack);
        gradeTheses(function () {
            if (briefTab === 'th' && briefOpen() && d.sym === CF.symbol()) renderBrief(d, base);
        });
        return;
    }

    var r1 = regime(d.win[0]), r4 = regime(d.win[1]);
    var tone = function (t) { return t > 0 ? 'up' : t < 0 ? 'down' : ''; };
    // Surface active 7-year verified Do-Not-Trade danger zones right on the Summary tab
    var sumBlkS = counterArgs(d, 'short').filter(function (a) { return !!a[2]; });
    var sumBlkL = counterArgs(d, 'long').filter(function (a) { return !!a[2]; });
    edgeCards(d, base, function (dir) { advDir = dir; briefTab = 'adv'; renderBrief(d, base); }).forEach(function (c) { rows.push(c); });
    if (sumBlkS.length) {
        var warnS = el('div', 'bf-card danger tap', '<div class="ct"><span>숏 리스크 · ' + esc(sumBlkS[0][0]) + '</span><span>›</span></div>');
        warnS.onclick = function () { advDir = 'short'; briefTab = 'adv'; renderBrief(d, base); };
        rows.push(warnS);
    }
    if (sumBlkL.length) {
        var warnL = el('div', 'bf-card danger tap', '<div class="ct"><span>롱 리스크 · ' + esc(sumBlkL[0][0]) + '</span><span>›</span></div>');
        warnL.onclick = function () { advDir = 'long'; briefTab = 'adv'; renderBrief(d, base); };
        rows.push(warnL);
    }
    rows.push(el('div', 'bf-head', '<div class="t"><span class="' + tone(r1[2]) + '">' + esc(r1[0]) + '</span><small>최근 1시간</small></div><div class="s">' + esc(r1[1]) + '</div>' +
        '<div class="t2"><b class="' + tone(r4[2]) + '">' + esc(r4[0]) + '</b> <small>최근 4시간</small><div>' + esc(r4[1]) + '</div></div>'));
    // the numbers the reading is made of
    var g = '<div class="bf-grid"><span></span>' + d.win.map(function (w) { return '<span class="h">' + w.label + '</span>'; }).join('');
    function line(name, fn) { g += '<span class="n">' + name + '</span>' + d.win.map(function (w) { var v = fn(w); return '<span class="' + (v == null ? '' : cls(v[0])) + '">' + (v == null ? '—' : v[1]) + '</span>'; }).join(''); }
    line('가격', function (w) { return [w.price, pctS(w.price)]; });
    line('미결제약정', function (w) { return w.oi == null ? null : [w.oi, pctS(w.oi)]; });
    line('선물 CVD', function (w) { return [w.cvd, fmtUsdS(w.cvd)]; });
    line('현물 CVD', function (w) { return w.spot == null ? null : [w.spot, fmtUsdS(w.spot)]; });
    rows.push(el('div', 'bf-box', g + '</div>'));
    // one card per group; what a switched-off indicator would fill is left out
    function group(title, list) {
        list = list.filter(Boolean); if (!list.length) return;
        var box = el('div', 'bf-box'); list.forEach(function (r) { box.appendChild(r); });
        rows.push(CF.sectionTitle(title)); rows.push(box);
    }
    var left = Math.max(0, d.fundNext - Date.now()), hh = Math.floor(left / 3600000), mm = Math.floor(left % 3600000 / 60000);
    group('포지션', [
        d.oiUsd != null && kv('미결제약정', '$' + CF.fmtVol(d.oiUsd)),
        d.fund != null && kv('펀딩비', '<span class="' + cls(d.fund) + '">' + d.fund.toFixed(4) + '%</span>', (hh ? hh + '시간 ' : '') + mm + '분 뒤 정산'),
        d.basis != null && kv('선물 − 현물', '<span class="' + cls(d.basis) + '">' + pctS(d.basis, 3) + '</span>'),
        d.longAcc != null && kv('롱 계정', d.longAcc.toFixed(1) + '%', d.longTop != null ? '상위 트레이더 ' + d.longTop.toFixed(1) + '%' : '')
    ]);
    group('거래', [
        d.rsi15 != null && kv('RSI', d.rsi15.toFixed(1), '15분봉' + (d.rsi15 <= 30 ? ' · 과매도' : d.rsi15 >= 70 ? ' · 과매수' : '')),
        d.vol15x != null && kv('거래량', '평균의 ' + d.vol15x.toFixed(1) + '배', '지금 15분봉'),
        d.rvol != null && kv('거래대금', '평소의 ' + d.rvol.toFixed(1) + '배', '최근 1시간'),
        d.sizes && kv('큰손', '<span class="' + cls(d.sizes.big) + '">' + fmtUsdS(d.sizes.big) + '</span>', '$10만 이상 · 최근 1시간'),
        d.sizes && kv('소액', '<span class="' + cls(d.sizes.small) + '">' + fmtUsdS(d.sizes.small) + '</span>', '$1만 미만 · 최근 1시간')
    ]);
    var b1 = d.bands && d.bands[1], lb = d.lmap && d.lmap.below, la = d.lmap && d.lmap.above;
    function near(l) { return CF.fmtPrice(l.p) + ' <small>' + pctS(l.dist, 1) + '</small>'; }
    group('호가 · 청산', [
        b1 && kv('매수 대기', '<span class="up">$' + CF.fmtVol(b1.b) + '</span>', '±1% 안'),
        b1 && kv('매도 대기', '<span class="down">$' + CF.fmtVol(b1.a) + '</span>', '±1% 안'),
        d.liq && kv('롱 청산', '<span class="down">$' + (d.liq.L ? CF.fmtVol(d.liq.L) : '0') + '</span>', '최근 1시간'),
        d.liq && kv('숏 청산', '<span class="up">$' + (d.liq.S ? CF.fmtVol(d.liq.S) : '0') + '</span>', '최근 1시간'),
        la && kv('위 숏 청산 추정', near(la), '$' + CF.fmtVol(la.v)),
        lb && kv('아래 롱 청산 추정', near(lb), '$' + CF.fmtVol(lb.v))
    ]);
    var ai = el('button', 'reset', 'AI에게 물어볼 내용 복사'); ai.id = 'brief_ai'; ai.onclick = function () { copyAi(aiText(d, base)); }; rows.push(ai);
    var again = el('button', 'reset', '새로 고침'); again.onclick = function () { openBrief(true); }; rows.push(again);
    var t = new Date(d.at);
    rows.push(CF.noteRow(CF.pad2(t.getHours()) + ':' + CF.pad2(t.getMinutes()) + ' 기준 · 투자 조언이 아니에요'));
    CF.openSheet('시장 브리핑 · ' + esc(base), rows, null, briefBack);
}
CF.openBrief = openBrief;
CF.openAdv = function (dir) { briefTab = 'adv'; advDir = dir === 'short' ? 'short' : 'long'; openBrief(); };

// Lightweight 4h Do-Not-Trade guardrail scan for the top news-briefing ticker bar (cached until the 4h bar closes, zero redundant downloads)
var guardCache = {}, guardSeq = 0, guardTimer = 0;
// Each copy is 499 raw 4h candles (about 0.2 MB as arrays of strings) and one was kept for every coin opened in the
// session, never dropped: an evening of switching coins held megabytes. A copy is only reused until its 4h candle
// closes, so the ones past that are dropped whenever another is kept, and at most GUARD_MAX stay.
var GUARD_MAX = 4, GUARD_RETRY_MS = 90000, guardAsk = { sym: '', failSym: '', failAt: 0 };
function guardKeep(sym, e) {
    var now = Date.now();
    delete guardCache[sym];
    Object.keys(guardCache).forEach(function (k) {
        var k4 = guardCache[k].k4, close = k4 && k4.length ? +k4[k4.length - 1][6] || 0 : 0;
        if (close < now) delete guardCache[k];
    });
    var keys = Object.keys(guardCache).sort(function (a, b) { return guardCache[a].at - guardCache[b].at; });
    while (keys.length >= GUARD_MAX) delete guardCache[keys.shift()];
    guardCache[sym] = e;
}
function applyGuardTicker(sym, g, lastClose) {
    if (sym !== CF.symbol() || !CF.showTicker) return;
    var base = sym.replace(/USDT$/, '');
    var item = null;
    // Only 7-year verified 4h signals trigger the top red guardrail bar (consistent with edge.js)
    if (g.buyThrust4h) {
        item = { id: 'guard-s-bt-' + sym + '-' + g.buyThrust4h.t, tone: 'danger', tag: '숏 리스크',
            text: base + ' 4h 매수 폭발 돌파 (델타 +' + Math.round(g.buyThrust4h.dp * 100) + '% · 거래량 ' + g.buyThrust4h.vRatio.toFixed(1) + '×)',
            cta: '보기 ›', onClick: function () { CF.openAdv('short'); } };
    } else if (g.bigVol4h && g.ema200_4h != null && lastClose > 0) {
        if (g.bigVol4h.dir > 0 && lastClose > g.ema200_4h) {
            item = { id: 'guard-s-bv-' + sym + '-' + g.bigVol4h.t, tone: 'danger', tag: '숏 리스크',
                text: base + ' 4h 대량 양봉(' + g.bigVol4h.vRatio.toFixed(1) + '×) + EMA200 상단',
                cta: '보기 ›', onClick: function () { CF.openAdv('short'); } };
        } else if (g.bigVol4h.dir < 0 && lastClose < g.ema200_4h) {
            item = { id: 'guard-l-bv-' + sym + '-' + g.bigVol4h.t, tone: 'danger', tag: '롱 리스크',
                text: base + ' 4h 대량 음봉(' + g.bigVol4h.vRatio.toFixed(1) + '×) + EMA200 하단',
                cta: '보기 ›', onClick: function () { CF.openAdv('long'); } };
        }
    }
    if (item) CF.showTicker(item, 'guard');
    else if (CF.clearTicker) CF.clearTicker('guard');
}
// the live price of the coin on screen, or 0: a replay's candles are days old, and right after a coin switch the
// candles are still the last coin's (the guard's EMA200 side was read against those prices)
function chartPx() {
    var cs = CF.shown && CF.shown() && CF.candles ? CF.candles() : [];
    return cs.length ? cs[cs.length - 1].close : 0;
}
var lastGuardSym = '';
function scanGuardTicker() {
    if (document.hidden || (CF.active && !CF.active()) || (CF._rp && CF._rp.active())) return;
    var sym = CF.symbol();
    if (lastGuardSym && lastGuardSym !== sym && CF.clearTicker) CF.clearTicker('guard');
    lastGuardSym = sym;
    if (!/USDT$/.test(sym) || /^HL-/.test(sym)) { if (CF.clearTicker) CF.clearTicker('guard'); return; }
    var px = chartPx();
    var cached = guardCache[sym];
    if (cached && Array.isArray(cached.k4) && cached.k4.length && (+cached.k4[cached.k4.length - 1][6] || 0) >= Date.now()) { if (px > 0) applyGuardTicker(sym, cached.g, px); return; }
    // one download at a time per coin: a candle opening while the answer was on its way (a slow network, the chart's
    // cached copy and then the exchange's candles at start) asked for the same 499 candles again; and a failed one
    // waits GUARD_RETRY_MS (it was asked again at every candle open, each minute on 1m, while the network was down)
    var now = Date.now();
    if (guardAsk.sym === sym || (guardAsk.failSym === sym && now - guardAsk.failAt < GUARD_RETRY_MS)) return;
    var seq = ++guardSeq;
    guardAsk.sym = sym;
    var live4 = CF.liveBars && CF.liveBars(sym, '4h', 499);
    var k4live = live4 && live4.map(function (c) {
        return [c.time * 1000, c.open, c.high, c.low, c.close, c.volume, (c.time + 14400) * 1000 - 1, c.qv, c.n, c.buy, c.qb];
    });
    var p4 = k4live ? Promise.resolve(k4live) : soft(getJson(FAPI + '/fapi/v1/klines?symbol=' + sym + '&interval=4h&limit=499'));
    p4.then(function (k4all) {
        if (guardAsk.sym === sym) guardAsk.sym = '';
        if (!Array.isArray(k4all) || !k4all.length) { guardAsk.failSym = sym; guardAsk.failAt = Date.now(); return; }
        if (guardAsk.failSym === sym) guardAsk.failSym = '';
        // a coin with fewer than 60 4h candles (a new listing) has no signals: kept until its candle closes like any other,
        // instead of downloading the 499 candles again at every candle open
        var g = analyze4hGuard(k4all);
        if (g.buyThrust4h && window.CF_EDGE && k4all.length >= 330) {
            var ev = window.CF_EDGE.evaluate({ '4h': k4all }, Date.now());
            if (ev && ev.ema && ev.ema['4h'] != null && !ev.hits.some(function (h) { return !h.done && h.dir > 0 && h.k.indexOf('bt') === 0; })) {
                g.buyThrust4h = null;
            }
        }
        guardKeep(sym, { k4: k4all, g: g, at: Date.now() });
        if (seq !== guardSeq || sym !== CF.symbol()) return;
        var curPx = chartPx() || +k4all[k4all.length - 1][4] || 0;
        applyGuardTicker(sym, g, curPx);
    });
}
CF.onData(function (kind) {
    if (kind === 'last' || (CF._rp && CF._rp.active())) return;
    clearTimeout(guardTimer);
    guardTimer = setTimeout(scanGuardTicker, 800);
});
setInterval(function () { if (!document.hidden && (!CF.active || CF.active())) scanGuardTicker(); }, 5 * 60000);

window.__pro = { scanGuardTicker: scanGuardTicker, guardKeep: guardKeep, guardCache: guardCache, whRows: whRows, briefData: briefData, regime: regime, sizeFlow: sizeFlow, counterArgs: counterArgs, analyze4hGuard: analyze4hGuard };
})();
