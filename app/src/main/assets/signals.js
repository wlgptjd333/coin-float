// Reading aids for counter-trend trading:
//  1. Exhaustion markers: the counter-trend alert rule ("소진") drawn on every closed candle where it held, with what the
//     price did afterwards, one marker at a time and summed up. The rule and its defaults are the ones the 180-day backtest
//     kept (tools/backtest, 2026-11-10). Built from the candles alone, so it works on every venue.
//  2. Key levels: the previous day's and week's high and low, today's open, from the exchange's daily and weekly candles.
//  3. Bar stats ("봉 통계"): a pane of thin colour rows under the chart, one cell per candle: taker buys, taker sells, delta,
//     delta share, volume, trade count, liquidations and the change of open interest, so the pieces of a climax (a delta
//     flip, a burst of liquidations, open interest dropping) line up under the candle they belong to.
// (1.45.0 removed "닮은 흐름", the look-alike scan: the 2026-11-25 backtest found no direction edge in it.)
(function () {
'use strict';
var CF = window.CF;
if (!CF) return;
var GOLD = '#F0B90B';
function pctS(v, d) { return (v >= 0 ? '+' : '') + v.toFixed(d == null ? 2 : d) + '%'; }
function col(v) { return v > 0 ? CF.C.up : v < 0 ? CF.C.down : CF.C.inkDim; }
function span(c, t) { return '<span style="color:' + c + '">' + t + '</span>'; }
function muted(t) { return span(CF.C.muted, t); }
// bars that make up an hour and four hours on this chart (at least one)
function horizons() { var s = CF.secs(); return [Math.max(1, Math.round(3600 / s)), Math.max(1, Math.round(14400 / s))]; }
function hName(k) { var s = CF.secs(); return s <= 3600 ? (k ? '4h' : '1h') : (k ? '4봉' : '1봉'); }

// =====================================================================================================
// 1. Exhaustion markers
// =====================================================================================================
// the backtested settings per interval; any other interval uses the 15-minute ones
var EXH_AUTO = { '3m': { mult: 2, range: 1.2, wick: 0.4 }, '5m': { mult: 3, range: 0.8, wick: 0.5 } };
var EXH_15 = { mult: 3, range: 0.8, wick: 0.4 };
CF.defineSettings('exh', {
    title: '소진 마커 설정', onChange: function () { exh.key = ''; sc.key = ''; exhSync(); },
    fields: [
        { t: 'sec', label: '보일 마커' },
        { k: 'sc', t: 'bool', label: 'SC (Sell Climax)', def: true },
        { k: 'low', t: 'bool', label: 'EXH 저점 소진 · 노란 ▲ (신저가 뒤 반등 후보)', def: true },
        { k: 'high', t: 'bool', label: 'EXH 고점 소진', def: false },
        { k: 'tags', t: 'bool', label: '마커 옆에 SC · EXH 글자', def: true },
        { t: 'sec', label: '조건' },
        { k: 'auto', t: 'bool', label: '봉 길이별 검증된 값 쓰기', def: true },
        { k: 'mult', t: 'num', label: '거래량 (직전 평균의 몇 배)', def: 3, min: 1.2, max: 20, step: 0.1, showIf: function (c) { return !c.auto; } },
        { k: 'range', t: 'num', label: '봉 길이 최소 (%)', def: 0.8, min: 0.1, max: 20, step: 0.1, showIf: function (c) { return !c.auto; } },
        { k: 'wick', t: 'range', label: '꼬리로 되돌린 비율 최소', def: 40, min: 10, max: 90, step: 5, unit: '%', showIf: function (c) { return !c.auto; } },
        { k: 'len', t: 'num', label: '비교할 직전 봉 수', def: 20, min: 5, max: 100, step: 1 },
        { t: 'note', label: '거래량이 직전 평균의 몇 배로 터지면서 직전 봉들의 신저가(신고가)를 찍고, 꼬리로 일정 비율 이상 되돌린 채 마감한 봉입니다. 알람의 "소진" 조건과 같은 계산이고, 마감한 봉에만 찍힙니다.' },
        { t: 'note', label: 'SC 백테스트(2026-11-27, 10개 코인 180일, tools/backtest/BarStats.java): 1시간봉 SC 뒤 4시간 동안 오른 비율이 기간 앞 · 뒤 절반 모두 61%, 평균 +0.24%였습니다(398회, 코인끼리 겹치는 경우 포함). 단서 정도이고 확실한 근거는 아닙니다. 보통 SC가 먼저 찍히고(아직 더 빠질 수 있음), 그 뒤 꼬리로 되돌린 EXH가 나옵니다.' },
        { t: 'note', label: '180일 · 7개 코인 백테스트(2026-11-10): 15분 EXH 저점 소진은 1시간 뒤 평균 +0.15%, 4시간 뒤 +0.31%였고, 4시간 안에 꼬리 끝이 다시 깨진 경우가 47%였습니다. 과열 소진(고점)은 차이가 없었습니다. 지나간 기간의 기록이며 앞으로도 그렇다는 뜻은 아닙니다.' }
    ]
});
var exh = { key: '', list: [], byTime: {}, sum: null, off: null };
function exhParams() {
    var c = CF.S('exh'), a = c.auto ? EXH_AUTO[CF.interval()] || EXH_15 : { mult: c.mult, range: c.range, wick: c.wick / 100 };
    return { mult: a.mult, range: a.range, wick: a.wick, len: c.len, low: c.low, high: c.high };
}
function exhCompute() {
    var cs = CF.candles(), n = cs.length, p = exhParams();
    var key = n + '|' + (n ? cs[n - 1].time : 0) + '|' + CF.interval() + '|' + JSON.stringify(p);
    if (key === exh.key) return;
    exh.key = key; exh.list = []; exh.byTime = {};
    var hz = horizons(), len = p.len, i, j;
    // closed candles only: the last one is still forming
    for (i = len; i < n - 1; i++) {
        var c = cs[i], rng = c.high - c.low;
        if (!(rng > 0) || !(c.open > 0) || rng / c.open * 100 < p.range) continue;
        var sum = 0, lo = Infinity, hi = -Infinity;
        for (j = i - len; j < i; j++) { sum += cs[j].volume; if (cs[j].low < lo) lo = cs[j].low; if (cs[j].high > hi) hi = cs[j].high; }
        var avg = sum / len;
        if (!(avg > 0) || c.volume < p.mult * avg) continue;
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
var sc = { sym: '', at: 0, seq: 0, hours: [], key: '', list: [], byTime: {} };
function scLoad() {
    var sym = CF.symbol();
    if (!CF.S('exh').sc || CF.venue() !== 'bn') { sc.hours = []; sc.sym = sym; sc.key = ''; return; }
    if (sc.sym === sym && Date.now() - sc.at < 5 * 60000) return;
    if (sc.sym !== sym) { sc.hours = []; sc.key = ''; }                // the last coin's hours must not be marked on this one
    var seq = ++sc.seq; sc.sym = sym; sc.at = Date.now();
    fetch('https://fapi.binance.com/fapi/v1/klines?symbol=' + sym + '&interval=1h&limit=1500')
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (rows) {
            if (seq !== sc.seq || !Array.isArray(rows)) return;
            sc.hours = rows.slice(0, -1).map(function (k) { return { t: Math.floor(k[0] / 1000), h: +k[2], l: +k[3], v: +k[5], b: +k[9], q: +k[7] }; });   // closed hours
            sc.key = ''; exhSync();
        }, function () { if (seq === sc.seq) sc.at = 0; });
}
function scCompute() {
    var cs = CF.candles(), n = cs.length, hs = sc.hours;
    var key = hs.length + '|' + (hs.length ? hs[hs.length - 1].t : 0) + '|' + n + '|' + (n ? cs[0].time + ':' + cs[n - 1].time : '') + '|' + CF.interval();
    if (key === sc.key) return;
    sc.key = key; sc.list = []; sc.byTime = {};
    if (hs.length < 40 || !n) return;
    var dp = hs.map(function (x) { return x.v > 0 ? (2 * x.b - x.v) / x.v : 0; });
    var sorted = dp.slice().sort(function (a, b) { return a - b; }), lo10 = sorted[Math.floor(0.1 * (sorted.length - 1))];
    var hourSec = 3600, sec = CF.secs();
    for (var i = 20; i < hs.length; i++) {
        var minL = Infinity, vs = 0;
        for (var j = i - 20; j < i; j++) { if (hs[j].l < minL) minL = hs[j].l; vs += hs[j].v; }
        var vr = vs > 0 ? hs[i].v / (vs / 20) : 0;
        if (!(hs[i].l < minL && dp[i] <= lo10 && vr >= 2)) continue;
        // the chart candle to mark
        var at = -1;
        if (sec < hourSec) {
            for (var k = bsIdx(cs, hs[i].t); k >= 0 && k < n && cs[k].time < hs[i].t + hourSec; k++) if (at < 0 || cs[k].low < cs[at].low) at = k;
        } else at = bsIndexAt(cs, hs[i].t);
        if (at < 0) continue;
        var m = { i: at, time: cs[at].time, hour: hs[i].t, dp: dp[i], vr: vr, usd: hs[i].q };
        sc.list.push(m); sc.byTime[m.time] = m;
    }
}
// first candle at or after t
function bsIdx(cs, t) { var lo = 0, hi = cs.length; while (lo < hi) { var m = (lo + hi) >> 1; if (cs[m].time < t) lo = m + 1; else hi = m; } return lo < cs.length ? lo : -1; }
function tagText(ctx, text, x, y, color) {
    ctx.font = '600 9px -apple-system, Roboto, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    var tw = ctx.measureText(text).width; if (CF.legendHit && CF.legendHit(x - tw / 2, y, x + tw / 2, y + 11)) return;   // not on the legend
    if (CF.claimBox && !CF.claimBox(x - tw / 2 - 1, y, x + tw / 2 + 1, y + 11, 'marks')) return;                          // nor on another label
    var ga = ctx.globalAlpha; ctx.globalAlpha = ga * Math.min(1, (+(CF.S('chart').markA) || 60) / 100);
    ctx.lineWidth = 3; ctx.strokeStyle = CF.C.halo; ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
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
    var cs = CF.candles(), c = cs[i], m = c && exh.byTime[c.time], hz = horizons(), scH = scLegend(i);
    if (scH && !m) return scH;
    if (m) {
        var h = (scH ? scH + ' ' : '') + span(goldCol(), (m.dir > 0 ? 'EXH 저점 소진' : 'EXH 고점 소진') + ' · 거래량 ' + m.ratio.toFixed(1) + '배 · 꼬리 ' + Math.round(m.back * 100) + '%');
        [0, 1].forEach(function (k) { if (m.ret[k] != null) h += ' ' + muted(hName(k) + ' 뒤') + ' ' + span(col(m.ret[k]), pctS(m.ret[k])); });
        if (m.broken != null) h += ' ' + muted(m.broken ? '꼬리 끝 다시 깨짐' : '꼬리 끝 지킴');
        else if (m.ret[1] == null) h += ' ' + muted(hName(1) + ' 지나는 중');
        return h;
    }
    var s = exh.sum;
    if (!s) return '';
    if (!s.n) return muted(exh.list.length ? '마커 ' + exh.list.length + '개 · 결과가 나오려면 ' + hName(1) + ' 지나야 해요' : '불러온 봉에는 없어요');
    return muted('불러온 봉 ' + s.n + '개 마커 · ' + hName(0)) + ' ' + span(col(s.r1), pctS(s.r1)) + ' ' + muted(hName(1)) + ' ' + span(col(s.r4), pctS(s.r4)) +
        ' ' + muted('(평균, 되돌린 방향 기준) · ' + hName(1) + ' 뒤 그쪽으로 가 있던 비율 ' + Math.round(s.up4) + '% · 꼬리 끝 다시 깨짐 ' + Math.round(s.broke) + '%');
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
    title: '주요 레벨 설정', onChange: function () { CF.redrawNow(); CF.scheduleLegend(); },
    fields: [
        { k: 'day', t: 'bool', label: '전일 고가 · 저가', def: true },
        { k: 'week', t: 'bool', label: '전주 고가 · 저가', def: true },
        { k: 'dopen', t: 'bool', label: '오늘 시가', def: true },
        { k: 'wopen', t: 'bool', label: '이번 주 시가', def: false },
        { k: 'style', t: 'sel', label: '선 모양', def: 'dashdot', opts: [['dashdot', '일점쇄선'], ['dashed', '점선'], ['solid', '실선'], ['dotted', '점']] },
        { k: 'labels', t: 'bool', label: '선 위에 이름 표시', def: true },
        { k: 'lpos', t: 'sel', label: '이름 위치', def: 'center', opts: [['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']], showIf: function (c) { return c.labels; } },
        { k: 'cDay', t: 'color', label: '전일 색', def: '#9598A1' },
        { k: 'cWeek', t: 'color', label: '전주 색', def: '#E0B04A' },
        { t: 'note', label: '하루는 UTC 0시(한국 오전 9시), 한 주는 월요일 UTC 0시에 바뀝니다. 거래소의 일봉 · 주봉 값을 그대로 씁니다.' }
    ]
});
var lv = { sym: '', at: 0, day: '', d: null, w: null, off: null, seq: 0 };
function lvBars(iv) {
    var sym = CF.symbol(), v = CF.venue();
    if (v === 'bn') {
        return fetch('https://fapi.binance.com/fapi/v1/klines?symbol=' + sym + '&interval=' + iv + '&limit=2').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then(function (a) { return a.map(function (k) { return { t: k[0], o: +k[1], h: +k[2], l: +k[3] }; }); });
    }
    if (v === 'hl') {
        var span = iv === '1w' ? 15 * 86400000 : 3 * 86400000, end = Date.now();
        return CF.hlCoin(sym).then(function (coin) { return CF.hlPost({ type: 'candleSnapshot', req: { coin: coin, interval: iv, startTime: end - span, endTime: end } }); })
            .then(function (a) { return (Array.isArray(a) ? a : []).slice(-2).map(function (k) { return { t: k.t, o: +k.o, h: +k.h, l: +k.l }; }); });
    }
    return Promise.resolve([]);
}
function lvLoad() {
    var sym = CF.symbol(), today = new Date().toISOString().slice(0, 10);
    if (lv.sym === sym && lv.day === today && Date.now() - lv.at < 600000) return;
    if (lv.sym !== sym) lv.d = lv.w = null;                           // another coin: never draw the last one's levels
    var seq = ++lv.seq;
    lv.sym = sym; lv.day = today; lv.at = Date.now();
    if (CF.venue() === 'var') { lv.d = lv.w = null; return; }
    Promise.all([lvBars('1d'), lvBars('1w')]).then(function (r) {
        if (seq !== lv.seq) return;
        // [previous, current] of each
        lv.d = r[0].length === 2 ? { prev: r[0][0], cur: r[0][1] } : null;
        lv.w = r[1].length === 2 ? { prev: r[1][0], cur: r[1][1] } : null;
        CF.redrawNow(); CF.scheduleLegend();
    }, function () { lv.at = 0; });
}
function lvList() {
    var c = CF.S('levels'), out = [];
    if (lv.d && c.day) { out.push({ p: lv.d.prev.h, n: '전일 고', col: c.cDay }); out.push({ p: lv.d.prev.l, n: '전일 저', col: c.cDay }); }
    if (lv.w && c.week) { out.push({ p: lv.w.prev.h, n: '전주 고', col: c.cWeek }); out.push({ p: lv.w.prev.l, n: '전주 저', col: c.cWeek }); }
    if (lv.d && c.dopen) out.push({ p: lv.d.cur.o, n: '오늘 시가', col: c.cDay, dot: true });
    if (lv.w && c.wopen) out.push({ p: lv.w.cur.o, n: '주 시가', col: c.cWeek, dot: true });
    return out;
}
function lvOnCandle(x0, x1, y0, y1) {
    var cs = CF.candles(), n = cs.length, bs = CF.barSpacing ? CF.barSpacing() : 6, xl = CF.xOfLogical(n - 1);
    if (!n || xl == null || !(bs > 0)) return false;
    var i0 = Math.max(0, Math.floor(n - 1 + (x0 - 2 - xl) / bs - 0.5)), i1 = Math.min(n - 1, Math.ceil(n - 1 + (x1 + 2 - xl) / bs + 0.5));
    for (var i = i0; i <= i1; i++) {
        var yh = CF.yOf(cs[i].high), yl = CF.yOf(cs[i].low);
        if (yh != null && yl != null && yh - 2 < y1 && yl + 2 > y0) return true;
    }
    return false;
}
function lvSpot(tw, y, pos, w, clear) {
    var a = 6, b = w - 6; if (b - a < tw) return null;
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
    var c = CF.S('levels'), list = lvList();
    if (!list.length) return;
    var used = CF.pocY != null ? [CF.pocY] : [];                       // centres of the tags already on screen
    var clear = function (ty) { return used.every(function (u) { return Math.abs(u - ty) >= 12; }); };
    var dash = c.style === 'solid' ? [] : c.style === 'dashed' ? [6, 4] : c.style === 'dotted' ? [1.5, 4] : [10, 4, 2, 4];
    var pos = c.lpos || 'center';
    list.forEach(function (l) {
        var y = CF.yOf(l.p); if (y == null || y < -2 || y > h + 2) return;
        y = Math.round(y) + 0.5;
        ctx.strokeStyle = CF.hexA(l.col, CF.TIER ? CF.TIER.ctx + 0.08 : 0.5); ctx.lineWidth = 1; ctx.setLineDash(l.dot ? [1.5, 4] : dash);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]);
        if (!c.labels) return;
        // default to center & slide sideways away from candles, walls and other labels (like auto-analysis tags)
        ctx.font = '600 10px -apple-system, "Segoe UI", Roboto, sans-serif';
        var nw = ctx.measureText(l.n).width, ty = y - 7, tx = lvSpot(nw, ty, pos, w, clear);
        if (tx == null) { ty = y + 8; tx = lvSpot(nw, ty, pos, w, clear); }
        if (tx == null) return;
        used.push(ty); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
        ctx.lineWidth = 3; ctx.strokeStyle = CF.C.halo; ctx.strokeText(l.n, tx, ty);
        ctx.fillStyle = CF.hexA(l.col, CF.TIER ? CF.TIER.label : 0.85); ctx.fillText(l.n, tx, ty);
        ctx.textAlign = 'start';
    });
}
function lvLegend(i) {
    var c = CF.S('levels'), cs = CF.candles(), cl = cs[i] && cs[i].close, parts = [];
    if (CF.venue() === 'var') return muted('이 거래소는 일봉을 주지 않아요');
    if (!lv.d && !lv.w) return muted('불러오는 중');
    var dist = function (p) { return cl ? ' ' + muted('(' + pctS((p - cl) / cl * 100, 1) + ')') : ''; };
    if (lv.d && c.day) parts.push(span(c.cDay, '전일 고 ' + CF.fmtPrice(lv.d.prev.h)) + dist(lv.d.prev.h) + ' ' + span(c.cDay, '저 ' + CF.fmtPrice(lv.d.prev.l)) + dist(lv.d.prev.l));
    if (lv.w && c.week) parts.push(span(c.cWeek, '전주 고 ' + CF.fmtPrice(lv.w.prev.h)) + dist(lv.w.prev.h) + ' ' + span(c.cWeek, '저 ' + CF.fmtPrice(lv.w.prev.l)) + dist(lv.w.prev.l));
    if (lv.d && c.dopen) parts.push(span(c.cDay, '오늘 시가 ' + CF.fmtPrice(lv.d.cur.o)));
    if (lv.w && c.wopen) parts.push(span(c.cWeek, '주 시가 ' + CF.fmtPrice(lv.w.cur.o)));
    return parts.join(' ' + muted('·') + ' ');
}
function lvSync() {
    if (CF.ind.levels) {
        lvLoad();
        if (!lv.off) lv.off = CF.layer('bottom', lvPaint);
    } else if (lv.off) { lv.off(); lv.off = null; }
}

// =====================================================================================================
// 3. Bar stats: one thin colour row per measure, one cell per candle
// =====================================================================================================
// Each cell's strength is its size against the same row's own big values (a high quantile over the loaded candles), so a
// bright cell means "large for this coin and interval". Money rows are in dollars (quote volume), open interest in coins,
// so a price move alone does not change it.
var BS_ROWS = [
    { k: 'buy', n: '매수', label: '시장가 매수 금액', def: false },
    { k: 'sell', n: '매도', label: '시장가 매도 금액', def: false },
    { k: 'delta', n: '델타', label: '델타 (매수 − 매도)', def: true },
    { k: 'dpct', n: '델타%', label: '델타 비율 (델타 ÷ 거래대금)', def: false },
    { k: 'vol', n: '거래대금', label: '거래대금', def: false },
    { k: 'cnt', n: '체결 수', label: '체결 수', def: false },
    { k: 'liq', n: '청산', label: '청산 (롱 · 숏)', def: true },
    { k: 'oi', n: 'OI', label: 'OI 변화 (코인 수량 기준)', def: true }
];
var BS_VOL = '#4FC3F7', BS_CNT = '#B388FF';
CF.defineSettings('bstat', {
    title: '봉 통계 설정', onChange: function () { bs.key = ''; CF.refreshSub('bstat'); },
    fields: [{ t: 'sec', label: '보일 줄 (위에서부터)' }].concat(BS_ROWS.map(function (r) { return { k: r.k, t: 'bool', label: r.label, def: r.def }; })).concat([
        { t: 'sec', label: '표시' },
        { k: 'gain', t: 'range', label: '민감도 (높을수록 작은 값도 진하게)', def: 5, min: 1, max: 10, step: 1 },
        { k: 'opacity', t: 'range', label: '칸 진하기', def: 85, min: 15, max: 100, step: 5, unit: '%' },
        { k: 'labels', t: 'bool', label: '줄 이름 표시', def: true },
        { t: 'sec', label: '삼각형' },
        { k: 'marks', t: 'bool', label: '진한 칸 묶음을 삼각형으로', def: false },
        { t: 'note', label: '진한 칸(같은 줄 큰 값의 55% 이상)이 3봉 넘게 · 두 줄 이상에 6칸 넘게 몰린 구간을 큰 삼각형으로 묶습니다. 몇 봉 차이로 붙은 같은 방향 묶음은 하나로 합칩니다. 민감도를 올리면 더 자주 그려집니다. ▲ 그 구간이 최근 20봉 저점을 만든 경우(바닥 쪽), ▽ 고점을 만든 경우(꼭대기 쪽), 그 밖에는 델타 합이 매수면 ▲ 매도면 ▽. 삼각형 안의 봉을 누르면 봉 수 · 칸 수 · 델타 합이 나옵니다. 마감한 봉만 봅니다.', showIf: function (c) { return c.marks; } },
        { t: 'note', label: '백테스트(2026-12-08, tools/backtest/bstat.js): 바이낸스 선물 5개 코인 2021~2026, 15분 · 1시간 · 4시간봉, 델타 + OI 묶음(청산은 지난 기록이 없음). 같은 자리의 표시 없는 봉과 비교해 "1 ATR 반등이 먼저 나온 비율"이 평균 +1점이고 봉 주기 · 방향마다 들쭉날쭉: 방향을 알려 주는 신호는 아니고 읽기 도우미입니다. 그래서 기본은 꺼져 있습니다.', showIf: function (c) { return c.marks; } },
        { t: 'note', label: '봉마다 한 칸씩, 값이 클수록 진하게 칠합니다. 진하기는 같은 줄의 다른 봉들과 비교한 크기라, 가장 진한 칸 = 이 코인 · 이 봉 주기에서 큰 편입니다.\n색: 매수 · 매도는 초록 · 빨강, 델타 · 델타% · OI는 늘면 초록 줄면 빨강, 청산은 숏청산이 많으면 초록 롱청산이 많으면 빨강입니다.\n읽는 법: 급락 끝의 봉에서 매도 · 청산이 진하고 OI가 빨갛게(포지션 정리) 겹치면 강제 정리가 몰린 자리입니다. 가격은 새 저점인데 델타 칸이 앞선 저점보다 옅으면 파는 힘이 줄었다는 뜻입니다. 방향을 알려 주는 신호는 아닙니다.' },
        { t: 'note', label: '데이터: 매수 · 매도 · 체결 수는 거래소 봉 데이터, OI는 바이낸스 기록(1분 · 3분봉은 5분마다 한 칸)입니다. 하이퍼리퀴드 코인은 매수 · 매도 구분과 청산 · OI 기록이 없어 그 줄을 빼고 보여 줍니다. 청산은 바이낸스가 지난 기록을 주지 않아 차트를 켜 둔 동안 모은 것만 있습니다(최근 3일).' }
    ])
});
var bs = { key: '', rows: null, ref: {}, oi: [], old: { id: '', pts: [] }, oiSym: '', oiAt: 0, oiSeq: 0, liqM: null, liqAt: 0, liqSym: '', timer: 0 };
var BS_OI_PERIOD = { '1m': '5m', '3m': '5m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '2h': '2h', '4h': '4h', '6h': '6h', '12h': '12h', '1d': '1d', '3d': '1d', '1w': '1d', '1M': '1d' };
function bsLoadOi() {
    var sym = CF.symbol(), iv = CF.interval(), id = sym + '|' + iv;
    if (CF.venue() !== 'bn') { bs.oi = []; bs.oiSym = id; return; }
    if (bs.oiSym === id && Date.now() - bs.oiAt < 60000) return;
    if (bs.oiSym !== id) bs.oi = [];
    var seq = ++bs.oiSeq;
    bs.oiSym = id; bs.oiAt = Date.now();
    fetch('https://fapi.binance.com/futures/data/openInterestHist?symbol=' + sym + '&period=' + (BS_OI_PERIOD[iv] || '1h') + '&limit=500')
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (rows) {
            if (seq !== bs.oiSeq || !Array.isArray(rows)) return;
            var recent = rows.map(function (r) { return { t: Math.floor(r.timestamp / 1000), v: +r.sumOpenInterest }; }).sort(function (a, b) { return a.t - b.t; });
            bs.oi = bsWithOld(id, recent);
            bs.key = ''; CF.refreshSub('bstat');
            // Binance keeps 30 days: older candles take Bybit's history scaled to meet it (fetched once per coin and interval)
            var cs = CF.candles(), per = BS_OI_PERIOD[iv] || '1h', r0 = rows.filter(function (r) { return Math.floor(r.timestamp / 1000) === recent[0].t; })[0];
            if (bs.old.id !== id && CF.oiOlder && r0 && cs.length && cs[0].time < recent[0].t - 3600) {
                bs.old = { id: id, pts: [] };
                CF.oiOlder(sym, per, cs[0].time, { time: recent[0].t, coin: +r0.sumOpenInterest, usd: +r0.sumOpenInterestValue }).then(function (old) {
                    if (bs.old.id !== id || !old.length) return;
                    bs.old.pts = old.map(function (p) { return { t: p.time, v: p.coin, est: true }; });
                    if (bs.oiSym === id) { bs.oi = bsWithOld(id, recent); bs.key = ''; CF.refreshSub('bstat'); }
                });
            }
        }, function () { if (seq === bs.oiSeq) bs.oiAt = 0; });
}
function bsWithOld(id, recent) {
    if (bs.old.id !== id || !bs.old.pts.length || !recent.length) return recent;
    return bs.old.pts.filter(function (p) { return p.t < recent[0].t; }).concat(recent);
}
// per-minute liquidations { minute: { L, S } } of this coin: the live ones while the liquidation feature runs, else what it
// saved on the phone the last time it ran
function bsLiqMinutes() {
    var FL = window.__flow, sym = CF.symbol();
    if (FL && FL.liq && FL.liq.sym === sym && FL.liq.min) return { m: FL.liq.min, ver: FL.liq.ver };
    if (bs.liqSym !== sym || Date.now() - bs.liqAt > 60000) { bs.liqSym = sym; bs.liqAt = Date.now(); bs.liqM = CF.LS.get('liq.m.' + sym, null) || {}; }
    return { m: bs.liqM, ver: -Math.floor(bs.liqAt / 1000) };
}
// index of the candle that contains t (seconds), or -1
function bsIndexAt(cs, t) {
    var lo = 0, hi = cs.length - 1, best = -1;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (cs[m].time <= t) { best = m; lo = m + 1; } else hi = m - 1; }
    if (best < 0) return -1;
    var end = best + 1 < cs.length ? cs[best + 1].time : CF.nextOpen(cs[best].time);
    return t < end ? best : -1;
}
function bsQuantile(vals, q) {
    if (!vals.length) return 0;
    var a = vals.slice().sort(function (x, y) { return x - y; });
    return a[Math.min(a.length - 1, Math.floor(q * (a.length - 1)))];
}
// one object per candle with the raw values (null = no data), rebuilt at most once a second
function bsData() {
    var cs = CF.candles(), n = cs.length, lq = bsLiqMinutes(), hl = CF.venue() !== 'bn';
    var key = n + '|' + (n ? cs[0].time + ':' + cs[n - 1].time : '') + '|' + CF.interval() + '|' + lq.ver + '|' + bs.oi.length + ':' + bs.oiAt + '|' + Math.floor(Date.now() / 1000);
    if (bs.key === key && bs.rows) return bs.rows;
    var rows = new Array(n), i;
    for (i = 0; i < n; i++) {
        var c = cs[i], qv = c.qv, qb = c.qb, ok = !hl && qv > 0 && qb >= 0;
        rows[i] = { buy: ok ? qb : null, sell: ok ? qv - qb : null, delta: ok ? 2 * qb - qv : null, dpct: ok ? (2 * qb - qv) / qv * 100 : null,
            vol: qv > 0 ? qv : null, cnt: c.n > 0 ? c.n : null, liq: null, liqL: 0, liqS: 0, oi: null };
    }
    Object.keys(lq.m || {}).forEach(function (k) {
        var e = lq.m[k], j = bsIndexAt(cs, +k); if (j < 0 || !e) return;
        rows[j].liqL += e.L || 0; rows[j].liqS += e.S || 0;
    });
    bs.liqAny = false;
    for (i = 0; i < n; i++) if (rows[i].liqL || rows[i].liqS) { rows[i].liq = rows[i].liqS - rows[i].liqL; bs.liqAny = true; }
    // open interest: the last sample inside each candle against the last one before it
    var last = {}, prev = null;
    bs.oi.forEach(function (p) { var j = bsIndexAt(cs, p.t); if (j >= 0) last[j] = p.v; });
    for (i = 0; i < n; i++) {
        if (last[i] == null) continue;
        if (prev != null && prev > 0) rows[i].oi = (last[i] - prev) / prev * 100;
        prev = last[i];
    }
    // the reference size of each row: a high quantile of its sizes over the closed candles (lower with more gain)
    var q = 1 - CF.S('bstat').gain * 0.01, ref = {};                // gain 5: the 95th percentile is full strength
    BS_ROWS.forEach(function (r) {
        var vals = [];
        for (var j = 0; j < n - 1; j++) {
            var v = r.k === 'liq' ? rows[j].liqL + rows[j].liqS : rows[j][r.k];
            if (v != null && v !== 0) vals.push(Math.abs(v));
        }
        ref[r.k] = bsQuantile(vals, q);
    });
    bs.key = key; bs.rows = rows; bs.ref = ref;
    return rows;
}
// ---- 삼각형: clusters of dark cells ------------------------------------------------------------------------------------
// Orderflow traders outline, by hand, the places where dark cells pile up over several candles and rows (a flush: heavy
// selling, liquidations and open interest leaving together) with a large triangle. This finds those piles on closed
// candles: a cell is "dark" at BC.dark of its row's reference size or more, a candle is hot with BC.hot dark cells, hot
// candles at most BC.gap apart form a pile of at least BC.bars candles, BC.cells dark cells and two rows. The
// triangle spans the pile's candles and rows: ▲ when the pile holds the lowest low of the last 20 candles (a bottom
// forming), ▽ when it holds the highest high, else by the pile's net delta (buying ▲, selling ▽).
var BC = { dark: 0.55, hot: 1, bars: 3, cells: 6, gap: 3 };
function bsStrength(rk, row) {
    var v = rk === 'liq' ? (row.liqL + row.liqS) : row[rk], ref = bs.ref[rk];
    return v == null || v === 0 || !(ref > 0) ? 0 : Math.abs(v) / ref;
}
function bsClusters(list) {
    var cs = CF.candles(), rows = bsData(), n = cs.length, key = bs.key + '|' + list.map(function (r) { return r.k; }).join();
    if (bs.cl && bs.clKey === key) return bs.cl;
    var out = [], cur = null, i, r;
    function close() {
        if (cur && cur.b - cur.a + 1 >= BC.bars && cur.cells >= BC.cells && cur.r1 > cur.r0) {
            var lo = Infinity, hi = -Infinity, j, net = 0;
            for (j = Math.max(0, cur.a - 20); j <= cur.b; j++) { if (cs[j].low < lo) lo = cs[j].low; if (cs[j].high > hi) hi = cs[j].high; }
            var pLo = Infinity, pHi = -Infinity;
            for (j = cur.a; j <= cur.b; j++) { pLo = Math.min(pLo, cs[j].low); pHi = Math.max(pHi, cs[j].high); if (rows[j].delta != null) net += rows[j].delta; }
            cur.up = pLo <= lo && !(pHi >= hi) ? true : pHi >= hi && !(pLo <= lo) ? false : net >= 0;
            cur.net = net;
            // piles a few candles apart pointing the same way are one move: one triangle, not two crossing ones
            var pv = out[out.length - 1];
            if (pv && pv.up === cur.up && cur.a - pv.b <= 8) { pv.b = cur.b; pv.cells += cur.cells; pv.net += cur.net; pv.r0 = Math.min(pv.r0, cur.r0); pv.r1 = Math.max(pv.r1, cur.r1); }
            else out.push(cur);
        }
        cur = null;
    }
    for (i = 0; i < n - 1; i++) {                                     // closed candles only
        var dark = 0, full = false, r0 = -1, r1 = -1;
        for (r = 0; r < list.length; r++) {
            var st = bsStrength(list[r].k, rows[i]);
            if (st >= BC.dark) { dark++; if (st >= 1) full = true; if (r0 < 0) r0 = r; r1 = r; }
        }
        var hot = dark >= BC.hot || full;
        if (hot) {
            if (cur && i - cur.b <= BC.gap) { cur.b = i; cur.cells += dark; cur.r0 = Math.min(cur.r0, r0); cur.r1 = Math.max(cur.r1, r1); }
            else { close(); cur = { a: i, b: i, cells: dark, r0: r0, r1: r1 }; }
        }
    }
    close();
    bs.cl = out; bs.clKey = key;
    return out;
}
window.__bstat = { clusters: function () { return bsClusters(bsActive()); }, BC: BC };   // for the browser tests
// the pile under candle i, if any
function bsClusterAt(i) {
    var cl = bsClusters(bsActive());
    for (var k = 0; k < cl.length; k++) if (i >= cl[k].a && i <= cl[k].b) return cl[k];
    return null;
}
function bsClusterDraw(ctx, list, rh, top, ts, sp, w) {
    var cl = bsClusters(list); if (!cl.length) return;
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    cl.forEach(function (c) {
        var xa = ts.logicalToCoordinate(c.a), xb = ts.logicalToCoordinate(c.b);
        if (xa == null || xb == null || xb < -20 || xa > w + 20) return;
        // a little wider than the pile, from the top of its first dark row to the bottom of its last
        var y0 = top + c.r0 * rh + 1, y1 = top + (c.r1 + 1) * rh - 1;
        if (y1 - y0 < 8) { y0 -= 4; y1 += 4; }
        // never a needle: the base is at least 0.7 of the height, a little wider than the pile
        var xm = (xa + xb) / 2, half = Math.max((xb - xa) / 2 + sp * 0.9, (y1 - y0) * 0.35), x0 = xm - half, x1 = xm + half;
        ctx.beginPath();
        if (c.up) { ctx.moveTo((x0 + x1) / 2, y0); ctx.lineTo(x1, y1); ctx.lineTo(x0, y1); }
        else { ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); ctx.lineTo((x0 + x1) / 2, y1); }
        ctx.closePath();
        ctx.lineWidth = 3; ctx.strokeStyle = CF.hexA(CF.C.bg, 0.55); ctx.stroke();      // a soft rim: readable on any cell colour
        ctx.lineWidth = 1.3; ctx.strokeStyle = CF.hexA(CF.C.ink, 0.85); ctx.stroke();
    });
    ctx.restore();
}
// the colour of one cell, or null for an empty one
function bsCell(rk, row) {
    var v = rk === 'liq' ? (row.liqL + row.liqS) : row[rk], ref = bs.ref[rk];
    if (v == null || v === 0 || !(ref > 0)) return null;
    var op = (CF.S('bstat').opacity != null ? CF.S('bstat').opacity : 85) / 100;
    var a = (0.05 + 0.9 * Math.min(1, Math.abs(v) / ref)) * op, c;
    if (rk === 'buy') c = CF.C.up;
    else if (rk === 'sell') c = CF.C.down;
    else if (rk === 'vol') c = BS_VOL;
    else if (rk === 'cnt') c = BS_CNT;
    else if (rk === 'liq') c = row.liqS >= row.liqL ? CF.C.up : CF.C.down;
    else c = v > 0 ? CF.C.up : CF.C.down;
    return CF.hexA(c, a);
}
// Hyperliquid's candles have no buyer / seller split and it has no open-interest history, and liquidations are collected
// from Binance only: those rows are left out there
var BS_BN_ONLY = { buy: 1, sell: 1, delta: 1, dpct: 1, oi: 1, liq: 1 };
function bsActive() { var c = CF.S('bstat'), bn = CF.venue() === 'bn'; return BS_ROWS.filter(function (r) { return c[r.k] && (bn || !BS_BN_ONLY[r.k]); }); }
function fmtCnt(v) { return v >= 1000 ? CF.fmtVol(v) : String(Math.round(v)); }
function bsDraw(ctx, w, h) {
    var list = bsActive(), cs = CF.candles(); if (!list.length || !cs.length) return;
    var ts = CF.chart.timeScale(), vr = ts.getVisibleLogicalRange(), sp = CF.barSpacing(); if (!vr || !sp) return;
    // the pane's legend line sits at the top, as in the other panes: the rows start under it
    // a pane too short for the rows (folded, or squeezed by many panes) shows its name line only: cells drawn under the
    // name made both unreadable
    // A short pane (landscape) packs the rows under a slimmer name line instead of dropping every cell; only a folded pane
    // (about the name line's own height) shows the name alone.
    // the pane's name line is laid over the first row (2026-12-08: no band kept for it, vertical space comes first)
    var top = 1;
    if (h < top + list.length * 2) return;
    var rows = bsData(), rh = (h - top) / list.length, gap = rh >= 7 ? 1 : 0;
    var i0 = Math.max(0, Math.floor(vr.from) - 1), i1 = Math.min(cs.length - 1, Math.ceil(vr.to) + 1);
    for (var i = i0; i <= i1; i++) {
        var x = ts.logicalToCoordinate(i); if (x == null) continue;
        var x0 = Math.round(x - sp / 2), x1 = Math.round(x + sp / 2), cw = Math.max(1, x1 - x0 - (sp >= 4 ? 1 : 0));
        for (var r = 0; r < list.length; r++) {
            var fill = bsCell(list[r].k, rows[i]); if (!fill) continue;
            ctx.fillStyle = fill;
            ctx.fillRect(x0, top + Math.round(r * rh), cw, Math.max(1, Math.round((r + 1) * rh) - Math.round(r * rh) - gap));
        }
    }
    // the name line lies over the first row: the cells under it are toned down so the words stay readable
    ctx.fillStyle = CF.hexA(CF.C.bg, 0.6); ctx.fillRect(0, 0, w, Math.min(17, rh));
    if (CF.S('bstat').marks) bsClusterDraw(ctx, list, rh, top, ts, sp, w);
    if (!CF.S('bstat').labels || rh < 9) return;
    var fs = rh >= 13 ? 10 : 9;
    // names on the left edge: the newest candles at the right stay uncovered
    ctx.font = '600 ' + fs + 'px -apple-system, "Segoe UI", Roboto, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    list.forEach(function (r, k) {
        // at the bottom of its row: the pane's name line lies over the top of the first one
        var y = top + Math.round((k + 1) * rh) - Math.max(5, Math.min(rh / 2, fs * 0.7));
        ctx.lineWidth = 3; ctx.strokeStyle = CF.C.halo; ctx.strokeText(r.n, 5, y);
        ctx.fillStyle = CF.hexA(CF.C.ink, 0.9); ctx.fillText(r.n, 5, y);
    });
}
// the pane is a hidden, flat series (it keeps the pane on the candles' time scale) with the cells drawn over it
function bsPrimitive() {
    var prim = { _req: null, attached: function (p) { prim._req = p.requestUpdate; }, detached: function () { prim._req = null; }, updateAllViews: function () {},
        paneViews: function () { return [view]; } };
    var view = { zOrder: function () { return 'bottom'; }, renderer: function () { return renderer; } };
    var renderer = { draw: function (target) {
        target.useMediaCoordinateSpace(function (sc) { try { bsDraw(sc.context, sc.mediaSize.width, sc.mediaSize.height); } catch (e) { console.error(e); } });
    } };
    return prim;
}
function bsFlat() { return CF.candles().map(function (c) { return { time: c.time, value: 0 }; }); }
function usdS(v) { return (v < 0 ? '-$' : '+$') + CF.fmtVol(Math.abs(v)); }
CF.registerSub('bstat', {
    name: '봉 통계',
    weight: function () { return bsActive().length > 4 ? 2 : 1; },   // many rows of cells: a taller pane when heights are auto
    minPx: function () { return 8 + bsActive().length * 10; },   // never so short that the rows and their names vanish
    color: function () { return BS_CNT; },
    create: function (pane, sid) {
        var o = { s: CF.chart.addSeries(CF.LW.HistogramSeries, { color: 'rgba(0,0,0,0)', priceLineVisible: false, lastValueVisible: false, priceScaleId: sid || 'bstat' }, pane) };
        if (!sid) { try { o.s.priceScale().applyOptions({ visible: false }); } catch (e) { /* older engine */ } }
        o.prim = bsPrimitive(); o.s.attachPrimitive(o.prim);
        return o;
    },
    setData: function (o) { bs.key = ''; o.s.setData(bsFlat()); if (o.prim._req) o.prim._req(); },
    update: function (o, i) {
        var c = CF.candles()[i]; if (!c) return;
        try { o.s.update({ time: c.time, value: 0 }); } catch (e) { o.s.setData(bsFlat()); }
        if (o.prim._req) o.prim._req();
    },
    legend: function (i, c, open) {
        var rows = bsData(), r = rows[i], cfg = CF.S('bstat'), parts = [];
        if (!r) return span(CF.C.muted, '봉 통계');
        if (cfg.buy && r.buy != null) parts.push(span(CF.C.up, '매수 $' + CF.fmtVol(r.buy)));
        if (cfg.sell && r.sell != null) parts.push(span(CF.C.down, '매도 $' + CF.fmtVol(r.sell)));
        if ((cfg.delta || cfg.dpct) && r.delta != null) parts.push(span(col(r.delta), '델타 ' + usdS(r.delta) + ' (' + pctS(r.dpct, 0) + ')'));
        if (cfg.vol && r.vol != null) parts.push(span(CF.legCol ? CF.legCol(BS_VOL) : BS_VOL, '거래대금 $' + CF.fmtVol(r.vol)));
        if (cfg.cnt && r.cnt != null) parts.push(span(CF.legCol ? CF.legCol(BS_CNT) : BS_CNT, '체결 ' + fmtCnt(r.cnt)));
        // liquidations: the 청산 row of cells shows them (Binance: filled from the moment the chart is open); no words on the
        // name line, which only pushed the numbers off the edge
        if (cfg.oi && r.oi != null) parts.push(span(col(r.oi), 'OI ' + pctS(r.oi)));
        var cl = cfg.marks && i < rows.length - 1 ? bsClusterAt(i) : null;
        if (cl) parts.unshift(span(CF.C.ink, (cl.up ? '▲' : '▽') + ' 진한 칸 묶음 · ' + (cl.b - cl.a + 1) + '봉 · 칸 ' + cl.cells + '개 · 델타 합 ' + usdS(cl.net)));
        var h = span(CF.C.muted, '봉 통계') + (parts.length ? ' ' + parts.join(' ') : '');
        if (open) h += ' ' + muted('· 칸이 진할수록 이 코인 · 봉 주기에서 큰 값' + (CF.venue() !== 'bn' ? ' · 이 거래소는 매수 · 매도 구분과 청산 · OI 기록이 없어 거래대금 · 체결 수만' : ''));
        return h;
    }
});
CF.registerFeature('bstat', {
    byInterval: true,
    start: function () {
        bs.key = ''; bs.oiSym = ''; bsLoadOi();
        // the 청산 row needs the liquidation stream even when 실시간 청산 itself is off
        var FL = window.__flow; if (FL && FL.liqCollect) FL.liqCollect('bstat', true);
        // open interest and the saved liquidations come in slowly: look again every 20 s
        bs.timer = setInterval(function () { if (document.hidden) return; bsLoadOi(); CF.refreshSub('bstat'); }, 20000);
    },
    stop: function () { var FL = window.__flow; if (FL && FL.liqCollect) FL.liqCollect('bstat', false); clearInterval(bs.timer); bs.timer = 0; bs.oiSeq++; bs.oi = []; bs.oiSym = ''; bs.rows = null; bs.key = ''; }
});

// ---- wiring --------------------------------------------------------------------------------------------------------
CF.onData(function (kind) {
    if (kind === 'new' && CF.ind.levels) lvLoad();                     // a new day or week starts on a candle open
    if (kind === 'last') return;
    exhSync(); lvSync();
});
CF.legendItems(function (i) {
    var out = [];
    [['levels', '레벨', lvLegend], ['exh', '소진 마커', exhLegend]].forEach(function (x) {
        var k = x[0];
        if (!CF.ind[k] && !CF.isHidden(k)) return;
        var v = CF.ind[k] ? x[2](i) : '';
        out.push(CF.builtinItem(k, '<b>' + x[1] + '</b>' + (v ? ' ' + v : '')));
    });
    return out;
});
// SC comes from 1h candles: on long intervals no candle opens for hours, so new closed hours are looked for every 10 minutes
setInterval(function () { if (CF.ind.exh && CF.active() && !document.hidden) exhSync(); }, 10 * 60000);
window.__sig = { exh: exh, lv: lv, bs: bs, sc: sc };
})();
