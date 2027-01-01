(function () {
'use strict';
// =====================================================================================================
// Order-flow features built on Binance USDⓈ-M public data: open interest, live liquidations,
// order-book walls, liquidity heatmap and a modelled liquidation map.
// Every feature only runs while it is switched on AND the chart is visible (core handles start/stop).
// =====================================================================================================
var CF = window.CF;
if (!CF) return;
var LW = CF.LW, chart = CF.chart, LS = CF.LS, streams = CF.streams;
var FAPI = 'https://fapi.binance.com';
function UP() { return CF.C.up; }
function DOWN() { return CF.C.down; }

function getJson(url) { return CF.json(url); }                        // with a time limit (chart.js netJson)
// a request another feature may be making at the same moment (one request for both, chart.js netShared)
function sharedJson(url) { return CF.shared ? CF.shared(url, 5000) : getJson(url); }
// What a feature downloaded for the last few coins, by coin: going back and forth between a handful of coins (the usual
// way the app is used) found each one's history again instead of downloading it again. Each use says how long it holds.
function keepBox(max) {
    var m = {}, order = [];
    return {
        get: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
        set: function (k, v) { var i = order.indexOf(k); if (i >= 0) order.splice(i, 1); order.push(k); m[k] = v; while (order.length > max) delete m[order.shift()]; },
        del: function (k) { var i = order.indexOf(k); if (i >= 0) { order.splice(i, 1); delete m[k]; } }
    };
}
CF.keepBox = keepBox;                                               // signals.js keeps its last coins the same way
// a history that failed to download is asked again from its pane's poll, waiting 1, 2, 4 ... 30 minutes after each failure
function failedOnce(o) { o.fails = (o.fails || 0) + 1; o.retryAt = Date.now() + Math.min(30 * 60000, 60000 * Math.pow(2, o.fails - 1)); }
function fmtUsd(v) {
    var a = Math.abs(v);
    if (a >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + v.toFixed(0);
}
// amounts drawn on the chart itself: just the number (12.3M), the color and the place say the rest
function fmtAmt(v) {
    var a = Math.abs(v);
    return a >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : a >= 1e3 ? Math.round(v / 1e3) + 'K' : v.toFixed(0);
}
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
// open time (seconds) of the loaded candle that contains t; null when t is outside the loaded candles.
// (Binance weekly candles start on Mondays, so plain floor(t / interval) would not line up.)
function candleAt(t) {
    var a = CF.candles(), lo = 0, hi = a.length - 1, best = -1;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (a[m].time <= t) { best = m; lo = m + 1; } else hi = m - 1; }
    return best >= 0 && t < (best + 1 < a.length ? a[best + 1].time : CF.nextOpen(a[best].time)) ? a[best] : null;
}
function candleStartOf(t) { var c = candleAt(t); return c ? c.time : null; }
// small text with a halo in the background colour instead of a filled pill, so labels never hide the bars they describe
// returns measured text width (>0) when drawn, or 0 when rejected (collision / out of bounds)
function tag(ctx, text, x, y, color, align, size, weight, boundW) {
    ctx.font = (weight || '600') + ' ' + (size || 10) + 'px -apple-system, Roboto, sans-serif';
    var tw = ctx.measureText(text).width, tx0 = align === 'right' ? x - tw : align === 'center' ? x - tw / 2 : x;
    if (boundW && (tx0 < 2 || tx0 + tw > boundW - 2)) return 0;
    if (CF.legendHit) {                                  // a tag on the legend's lines is left out (it said nothing readable there)
        if (CF.legendHit(tx0, y - 7, tx0 + tw, y + 7)) return 0;
        if (CF.onCandle && CF.onCandle(tx0 - 1, tx0 + tw + 1, y - 5, y + 5)) return 0;   // amounts never sit on the candles
        if (CF.claimBox && !CF.claimBox(tx0 - 1, y - 6, tx0 + tw + 1, y + 6, 'flow', 1)) return 0;   // another label is already there
    }
    var ga = ctx.globalAlpha, m = markA();
    // Lift colour at full opacity first so rank 2-3 labels preserve green/red/cyan/amber hue instead of clamping to white/black
    var fill = CF.txtCol ? CF.txtCol(color, 1) : color;
    var textA = Math.min(1, ga * (0.45 + 0.55 * m));
    ctx.textAlign = align === 'right' ? 'right' : align === 'center' ? 'center' : 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.globalAlpha = Math.min(1, Math.max(0.75, textA));
    ctx.lineWidth = 3; ctx.strokeStyle = CF.C.halo; ctx.strokeText(text, x, y);
    ctx.globalAlpha = textA;
    ctx.fillStyle = fill; ctx.fillText(text, x, y);
    ctx.textAlign = 'start'; ctx.globalAlpha = ga;
    return tw;
}
function markA() { var v = +(CF.S('chart').markA); return v > 0 ? Math.min(1, v / 100) : 0.6; }
function lastPrice() { var c = CF.candles(); return c.length ? c[c.length - 1].close : 0; }

// =====================================================================================================
// Settings schemas
// =====================================================================================================
function redraw() { CF.redraw(); }
CF.defineSettings('oi', {
    title: '미결제약정', onChange: function () { CF.styleSubs(); CF.refreshSub('oi'); },
    fields: [
        { k: 'mode', t: 'sel', label: '표시', def: 'line', opts: [['line', 'OI 선'], ['delta', '봉마다 OI 증감 막대'], ['both', '선 + 증감 막대']] },
        { k: 'color', t: 'color', label: '선 색', def: '#F59E0B' },
        { k: 'width', t: 'range', label: '선 두께', def: 2, min: 1, max: 4, step: 1, unit: 'px' },
        { k: 'unit', t: 'sel', label: '단위', def: 'usd', opts: [['usd', '금액'], ['coin', '수량']] }
    ]
});
CF.defineSettings('liq', {
    title: '실시간 청산', onChange: function (c, k) { CF.styleSubs(); redraw(); if (liq.off) liqSyncFade(); if ((k == null || k === 'xex') && liq.key) { liqXStart(); CF.scheduleLegend(); } },
    fields: [
        { t: 'sec', label: '데이터' },
        { k: 'xex', t: 'bool', label: 'Bybit · OKX · Bitget 청산 합산', def: false },
        { k: 'bars', t: 'bool', label: '하단 막대 그래프 표시', def: false },
        { t: 'sec', label: '버블' },
        { k: 'bubbles', t: 'bool', label: '차트에 청산 버블 표시', def: true },
        { k: 'group', t: 'sel', label: '묶기', def: 'candle', opts: [['candle', '봉마다 합산'], ['off', '청산 한 건씩']], showIf: function (c) { return c.bubbles; } },
        { k: 'mode', t: 'sel', label: '기준', def: 'auto', opts: [['auto', '자동'], ['fixed', '직접 지정']], showIf: function (c) { return c.bubbles && c.group !== 'off'; } },
        { k: 'minUsd', t: 'num', label: '최소 금액 (달러)', def: 100000, min: 0, max: 5000000, step: 1000, showIf: function (c) { return c.bubbles && (c.group === 'off' || c.mode === 'fixed'); } },
        { k: 'ttl', t: 'sel', label: '사라지는 시간', def: 'auto', opts: [['auto', '자동'], ['60', '1분'], ['300', '5분'], ['900', '15분'], ['3600', '1시간'], ['14400', '4시간'], ['0', '계속 표시']], showIf: function (c) { return c.bubbles && c.group === 'off'; } },
        { k: 'flash', t: 'bool', label: '새 청산 반짝임', def: true, showIf: function (c) { return c.bubbles; } },
        { k: 'labelN', t: 'range', label: '금액 표시 개수', def: 3, min: 0, max: 20, step: 1, showIf: function (c) { return c.bubbles; } },
        { k: 'lpos', t: 'sel', label: '금액 위치', def: 'out', opts: [['out', '봉 바깥'], ['hover', '십자선만'], ['center', '버블 안']], showIf: function (c) { return c.bubbles && c.labelN > 0; } },
        { t: 'sec', label: '버블 모양', adv: true },
        { k: 'shape', t: 'sel', label: '모양', def: 'diamond', opts: [['diamond', '다이아몬드 ◇'], ['circle', '원 ○']], showIf: function (c) { return c.bubbles; } },
        { k: 'maxN', t: 'range', label: '최대 개수', def: 25, min: 5, max: 100, step: 5, showIf: function (c) { return c.bubbles; } },
        { k: 'size', t: 'range', label: '크기', def: 0.9, min: 0.2, max: 2.5, step: 0.1, unit: '×', showIf: function (c) { return c.bubbles; } },
        { k: 'maxR', t: 'range', label: '최대 크기', def: 16, min: 6, max: 40, step: 1, unit: 'px', showIf: function (c) { return c.bubbles; } },
        { k: 'opacity', t: 'range', label: '채우기 진하기', def: 18, min: 0, max: 90, step: 1, unit: '%', showIf: function (c) { return c.bubbles; } },
        { k: 'lineA', t: 'range', label: '테두리 진하기', def: 60, min: 0, max: 100, step: 1, unit: '%', showIf: function (c) { return c.bubbles; } },
        { k: 'font', t: 'range', label: '금액 글자 크기', def: 9, min: 7, max: 14, step: 1, unit: 'px', showIf: function (c) { return c.bubbles && c.labelN > 0; } },
        { k: 'labelA', t: 'range', label: '금액 글자 진하기', def: 50, min: 15, max: 100, step: 5, unit: '%', showIf: function (c) { return c.bubbles && c.labelN > 0 && c.lpos !== 'hover'; } }
    ]
});
CF.defineSettings('depth', {
    title: '호가 벽', onChange: function (c, k) {
        if (k == null || k === 'xex') XB.sync();
        if (k == null || k === 'group' || k === 'xex') walls.map.clear();
        if (k === 'minWall') {
            walls.t = 0; walls.ver = null; walls.visCache = null;
            walls.map.forEach(function (st, mk) { if (st.v < c.minWall) walls.map.delete(mk); });
        }
        if (k == null || k === 'xex' || k === 'rowPx') depthView.bins = null;
        if (CF.redrawNow) CF.redrawNow(); else redraw();
        CF.scheduleLegend();
    },
    fields: [
        { t: 'sec', label: '데이터' },
        { k: 'xex', t: 'bool', label: 'Bybit · OKX 호가 합산', def: false },
        { k: 'summary', t: 'bool', label: '매수 · 매도 물량 수치', def: true },
        { t: 'sec', label: '깊이 막대' },
        { k: 'bars', t: 'bool', label: '깊이 막대 표시', def: true },
        { k: 'side', t: 'sel', label: '위치', def: 'right', opts: [['right', '오른쪽'], ['left', '왼쪽']], showIf: function (c) { return c.bars || c.walls > 0; } },
        { k: 'barW', t: 'range', label: '막대 최대 길이', def: 15, min: 10, max: 50, step: 1, unit: '%', showIf: function (c) { return c.bars || c.walls > 0; } },   // the wall bars' length too
        { k: 'opacity', t: 'range', label: '막대 진하기', def: 26, min: 10, max: 80, step: 1, unit: '%', showIf: function (c) { return c.bars; } },
        { t: 'sec', label: '매수 · 매도 벽' },
        { k: 'walls', t: 'range', label: '표시할 벽 개수', def: 6, min: 0, max: 12, step: 1 },
        { k: 'labels', t: 'bool', label: '벽 금액 표시', def: true, showIf: function (c) { return c.walls > 0; } },
        { k: 'lpos', t: 'sel', label: '금액 위치', def: 'edge', opts: [['edge', '진한 막대 끝'], ['beside', '연한 막대 바깥']], showIf: function (c) { return c.walls > 0 && c.labels; } },
        { t: 'sec', label: '벽 · 막대 세부', adv: true },
        { k: 'rowPx', t: 'range', label: '막대 두께', def: 6, min: 3, max: 14, step: 1, unit: 'px', showIf: function (c) { return c.bars; } },
        { k: 'group', t: 'sel', label: '벽을 묶는 가격 폭', def: 'auto', opts: [['fine', '좁게'], ['auto', '보통'], ['wide', '넓게'], ['tick', '묶지 않음']], showIf: function (c) { return c.walls > 0; } },
        { k: 'minWall', t: 'num', label: '벽으로 볼 최소 금액 (달러)', def: 60000, min: 5000, max: 50000000, step: 10000, showIf: function (c) { return c.walls > 0; } },
        { k: 'lstyle', t: 'sel', label: '표시 내용', def: 'amt', opts: [['amt', '금액'], ['dist', '금액 + 거리'], ['full', '가격까지 모두']], showIf: function (c) { return c.walls > 0 && c.labels; } },
        { k: 'font', t: 'range', label: '글자 크기', def: 10, min: 8, max: 15, step: 1, unit: 'px', showIf: function (c) { return c.walls > 0 && c.labels; } },
        { k: 'lines', t: 'sel', label: '벽 점선', def: 'off', opts: [['off', '없음'], ['short', '짧게'], ['long', '길게'], ['full', '차트 끝까지']], showIf: function (c) { return c.walls > 0; } }
    ]
});
CF.defineSettings('heat', {
    title: '호가 히트맵', onChange: function (c, k) { if ((k == null || k === 'range') && Heat.timer) heatRegrid(); if (k == null || k === 'deep' || k === 'range') XB.sync(); heatRecolor(); redraw(); },
    fields: [
        { k: 'range', t: 'sel', label: '가격 범위', def: '3', opts: [['3', '현재가 ±3%'], ['5', '±5%'], ['10', '±10%']] },
        { k: 'deep', t: 'bool', label: '먼 호가까지 채우기', def: true, showIf: function (c) { return c.range !== '3'; } },
        { k: 'palette', t: 'sel', label: '색상', def: 'fire', opts: [['fire', 'Thermal'], ['violet', 'Violet'], ['ice', 'Ice'], ['mono', 'Mono']] },
        { k: 'opacity', t: 'range', label: '전체 진하기', def: 60, min: 20, max: 100, step: 1, unit: '%' },
        { t: 'sec', label: '색 세부', adv: true },
        { k: 'gain', t: 'range', label: '민감도', def: 5, min: 1, max: 10, step: 1 },
        { k: 'cut', t: 'range', label: '약한 구간 숨기기', def: 25, min: 0, max: 80, step: 5, unit: '%' },
        { k: 'ext', t: 'sel', label: '오른쪽 이어 그리기', def: 'short', opts: [['short', '짧게'], ['clear', '벽 앞까지'], ['full', '끝까지'], ['off', '끔']] }
    ]
});
CF.defineSettings('liqmap', {
    title: '예상 청산맵', onChange: function () { if (CF.redrawNow) CF.redrawNow(); else redraw(); CF.scheduleLegend(); },
    fields: [
        { k: 'side', t: 'sel', label: '위치', def: 'right', opts: [['left', '왼쪽'], ['right', '오른쪽']] },
        { k: 'mode', t: 'sel', label: '보이기', def: 'top', opts: [['all', '전체 분포'], ['top', '큰 구간만']] },
        { k: 'count', t: 'range', label: '최대 막대 개수', def: 12, min: 2, max: 12, step: 1, unit: '개', showIf: function (c) { return c.mode === 'top'; } },
        { k: 'palette', t: 'sel', label: '막대 색 구성', def: 'dual', opts: [['cyan', 'Ice Cyan'], ['dual', 'Cyan · Amber'], ['amber', 'Amber'], ['custom', '직접 지정']] },
        { k: 'color', t: 'color', label: '막대 색', def: '#38BDF8', showIf: function (c) { return c.palette === 'custom'; } },
        { k: 'barW', t: 'range', label: '막대 최대 길이', def: 14, min: 10, max: 50, step: 1, unit: '%' },
        { k: 'opacity', t: 'range', label: '막대 진하기', def: 32, min: 15, max: 90, step: 1, unit: '%' },
        { k: 'labels', t: 'bool', label: '금액 표시', def: true },
        { k: 'labelN', t: 'range', label: '금액 표시 개수', def: 6, min: 1, max: 12, step: 1, unit: '개', showIf: function (c) { return c.labels; } },
        { k: 'lines', t: 'sel', label: '큰 구간 점선', adv: true, def: 'off', opts: [['off', '없음'], ['short', '짧게'], ['long', '길게'], ['full', '차트 끝까지']] }
    ]
});

// =====================================================================================================
// Open interest (history from Binance + live polling)
// =====================================================================================================
var OI_PERIOD = { '1m': '5m', '3m': '5m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '2h': '2h', '4h': '4h', '6h': '6h', '12h': '12h', '1d': '1d', '3d': '1d', '1w': '1d', '1M': '1d' };
var PERIOD_SEC = { '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400, '6h': 21600, '12h': 43200, '1d': 86400 };
var oi = { pts: [], lv: [], timer: null, seq: 0, lastT: 0, lastVal: null, prevVal: null, key: '', newest: 0, whole: false };
// The pane's latest live open interest: the summary strip shows the same figure, and asked the same address itself every
// minute while the pane polled it every 20-60 s. It takes this one when it is fresh enough (maxAge ms).
var oiNow = null;
CF.oiLast = function (sym, maxAge) { return oiNow && oiNow.sym === sym && Date.now() - oiNow.at < maxAge ? oiNow : null; };
// Coming back to the app, the coin or the interval downloaded the 500 samples (and on short intervals up to 8 pages of
// Bybit's older ones) every time. Binance adds one sample per period, stamped with the period's start: while the kept
// history already holds the sample of the period we are in, the exchange has nothing newer, and it is used again.
var OI_KEEP = keepBox(4);

function oiVal(p) { return CF.S('oi').unit === 'coin' ? p.coin : p.usd; }
// Binance keeps only the last 30 days of open-interest history, so on 1h-1d charts the pane stopped a month back. Bybit
// keeps years of it. Older than Binance's first sample, Bybit's own OI is used, scaled so the two meet at that sample
// (Bybit holds roughly half of Binance's BTC OI; the shape of the two follows closely). Those points are marked est and
// drawn fainter, and the legend says so. Up to 8 pages of 200 samples.
var BY_OI_IV = { '5m': '5min', '15m': '15min', '30m': '30min', '1h': '1h', '2h': '1h', '4h': '4h', '6h': '4h', '12h': '4h', '1d': '1d' };
function oiOlder(sym, period, fromSec, binFirst) {
    var iv = BY_OI_IV[period], step = PERIOD_SEC[period] || 3600; if (!iv || !binFirst) return Promise.resolve([]);
    var got = [], end = (binFirst.time + step) * 1000, pages = 0;
    function page() {
        return getJson('https://api.bybit.com/v5/market/open-interest?category=linear&symbol=' + encodeURIComponent(sym) + '&intervalTime=' + iv + '&limit=200&endTime=' + end).then(function (r) {
            var list = r && r.result && r.result.list || [];
            list.forEach(function (x) { got.push({ time: Math.floor(+x.timestamp / 1000), coin: +x.openInterest }); });
            pages++;
            if (!list.length) return;
            var oldest = Math.min.apply(null, list.map(function (x) { return +x.timestamp; }));
            if (oldest / 1000 <= fromSec || pages >= 8) return;
            end = oldest - 1; return page();
        });
    }
    return page().then(function () {
        got.sort(function (a, b) { return a.time - b.time; });
        var at = null; got.forEach(function (p) { if (p.time <= binFirst.time && p.coin > 0) at = p; });    // Bybit's sample at the meeting point
        if (!at || !(binFirst.coin > 0) || binFirst.time - at.time > step * 2) return [];
        var k = binFirst.coin / at.coin, cs = CF.candles();
        return got.filter(function (p) { return p.time < binFirst.time && p.time >= fromSec - step; }).map(function (p) {
            var c = closeAt(cs, p.time) || binFirst.usd / binFirst.coin;
            return { time: p.time, coin: p.coin * k, usd: p.coin * k * c, est: true };
        });
    }).catch(function () { return []; });
}
function closeAt(cs, t) {                            // close of the candle that holds t (seconds)
    var lo = 0, hi = cs.length - 1, best = -1;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (cs[m].time <= t) { best = m; lo = m + 1; } else hi = m - 1; }
    return best >= 0 ? cs[best].close : 0;
}
// The pane shares the time scale with the candles, so every sample is snapped onto the candle that contains it; samples
// outside the loaded candles (or off the candle grid) would otherwise insert extra bars and shift all overlays.
// History samples plus the live ones (one per candle, polled every 20-60 s while the chart is open), oldest first. On 1m / 3m charts
// the history is 5-minute, so the live samples are what give those candles their own OI.
function oiAll() {
    if (!oi.lv.length) return oi.pts;
    var t0 = oi.lv[0].time;
    return oi.pts.filter(function (p) { return p.time < t0; }).concat(oi.lv);
}
function oiPoints() {
    var out = [], lastT = null;
    oiAll().forEach(function (p) {
        var t = candleStartOf(p.time); if (t == null) return;
        if (t === lastT) { out[out.length - 1].value = oiVal(p); out[out.length - 1].est = p.est; } else { out.push({ time: t, value: oiVal(p), est: p.est }); lastT = t; }
    });
    var oiCol = CF.lineInk ? CF.lineInk(CF.S('oi').color) : CF.S('oi').color;
    var faint = CF.hexA(oiCol, 0.4);
    return out.map(function (p) { return p.est ? { time: p.time, value: p.value, color: faint } : { time: p.time, value: p.value }; });
}
function oiSearch(arr, end, limit) {
    var lo = 0, hi = (limit == null ? arr.length : limit) - 1, best = -1;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (arr[m].time <= end) { best = m; lo = m + 1; } else hi = m - 1; }
    return best;
}
// last OI sample at or before `end` (seconds): the live ones from where they start, the history before them
function oiFind(end) {
    var lv = oi.lv, pts = oi.pts;
    if (lv.length && end >= lv[0].time) return lv[oiSearch(lv, end)];
    var idx = oiSearch(pts, end);
    return idx >= 0 ? pts[idx] : null;
}
// the candle's OI (the last sample at or before its end) and the one it changed from: the sample before it, and never one
// inside the same candle. On 3d / 1w / 1M candles (daily samples) the legend's change was the last day's while the
// pane's bar showed the change from the candle before.
function oiAt(candleT) {
    var cur = oiFind((CF.nextOpen ? CF.nextOpen(candleT) : candleT + CF.secs()) - 1);
    return cur ? { cur: cur, prev: oiFind(Math.min(cur.time, candleT) - 1) } : null;
}
// per-candle change of the OI (the first candle of the history has none)
function oiDeltas(pts) {
    var out = [];
    for (var i = 1; i < pts.length; i++) {
        var d = pts[i].value - pts[i - 1].value;
        out.push({ time: pts[i].time, value: d, color: CF.hexA(d >= 0 ? UP() : DOWN(), 0.75) });
    }
    return out;
}
CF.registerSub('oi', {
    create: function (pane, sid) {
        var o = { sid: sid || '', line: chart.addSeries(LW.LineSeries, Object.assign({ color: '#FFB300', lineWidth: 2, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false, priceFormat: CF.compactFormat,
            autoscaleInfoProvider: CF.atLeast(function (lo, hi) { return 0.01 * Math.abs(lo + hi) / 2; }) }, sid ? { priceScaleId: sid } : {}), pane) };   // at least 1 % of the OI tall
        // the bars get their own (hidden) scale: billions of OI and millions of change do not share an axis
        o.bars = chart.addSeries(LW.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: CF.compactFormat, priceScaleId: (sid || 'oi') + 'd', autoscaleInfoProvider: CF.aroundZero(function () { return 0.001 * Math.abs(oi.lastVal || 0); }) }, pane);
        try { o.bars.priceScale().applyOptions({ visible: false, scaleMargins: { top: 0.55, bottom: 0 } }); } catch (e) { /* ignore */ }
        return o;
    },
    style: function (o) {
        var c = CF.S('oi'), deltaOnly = c.mode === 'delta';
        var barSid = deltaOnly ? (o.sid || 'right') : (o.sid || 'oi') + 'd';
        o.line.applyOptions({ color: CF.lineInk ? CF.lineInk(c.color) : c.color, lineWidth: CF.subWidth('oi', c.width), visible: !deltaOnly });
        o.bars.applyOptions({ visible: c.mode !== 'line', priceScaleId: barSid, lastValueVisible: deltaOnly && barSid === 'right' });
        try { o.bars.priceScale().applyOptions({ visible: barSid === 'right', scaleMargins: deltaOnly ? { top: 0.1, bottom: 0.1 } : { top: 0.55, bottom: 0 } }); } catch (e) { /* ignore */ }
    },
    setData: function (o) {
        var p = oiPoints();
        o.line.setData(p);
        o.bars.setData(CF.S('oi').mode === 'line' ? [] : oiDeltas(p));
        oi.lastT = p.length ? p[p.length - 1].time : 0;
        oi.lastVal = p.length ? p[p.length - 1].value : null;
        oi.prevVal = p.length > 1 ? p[p.length - 2].value : null;
    },
    legend: function (i) {
        var c = CF.candles()[i], r = c && oiAt(c.time);
        if (!r) return '';
        var cur = oiVal(r.cur), prev = r.prev ? oiVal(r.prev) : 0, chg = prev ? (cur - prev) / prev * 100 : 0;
        return '<span style="color:' + (CF.legCol ? CF.legCol(CF.S('oi').color) : CF.S('oi').color) + '">OI ' + (r.cur.est ? '≈' : '') + CF.fmtVol(cur) + '</span> <span class="' + (chg >= 0 ? 'up' : 'down') + '">' + (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%</span>' +
            (r.cur.est ? ' <span style="color:' + CF.C.inkDim + '">바이비트 기록 환산</span>' : '');
    }
});
CF.registerFeature('oi', {
    byInterval: true,
    start: function () {
        var sym = CF.symbol(), seq = ++oi.seq, per = OI_PERIOD[CF.interval()] || '1h', step = PERIOD_SEC[per] || 3600;
        var key = sym + '|' + per, k = OI_KEEP.get(key);
        oi.pts = []; oi.lv = []; oi.key = key; oi.newest = 0; oi.whole = false; oi.olderFrom = Infinity; oi.fails = 0; oi.retryAt = 0; oi.histBusy = false;
        function oiMaybeOlder() {
            var cs = CF.candles(), first = oi.pts[0];
            if (first && cs.length && cs[0].time < first.time - step && cs[0].time < oi.olderFrom && CF.venue() === 'bn') {
                oi.whole = false;
                oiOlder(sym, per, cs[0].time, first).then(function (old) {
                    if (seq !== oi.seq) return;
                    oi.olderFrom = cs[0].time; oi.whole = true;
                    if (!old.length) return;
                    oi.pts = old.concat(oi.pts); CF.refreshSub('oi');
                });
            } else oi.whole = true;
        }
        if (k && k.newest === Math.floor(Date.now() / 1000 / step) * step) {
            // the newest sample the exchange can have is already in the kept history (the next one comes with the next
            // period): the same 500 samples, and Bybit's older ones, are not downloaded again
            oi.pts = k.pts; oi.newest = k.newest; oi.olderFrom = k.olderFrom != null ? k.olderFrom : Infinity;
            CF.refreshSub('oi');
            oiMaybeOlder();
        } else if (k && k.newest && (Math.floor(Date.now() / 1000 / step) * step - k.newest) / step < 480) oiTail(k);
        else oiHist();
        // Back after a few periods (the app away for ten minutes on a 5m chart, an hour on 1h): the kept history is drawn at
        // once and only the samples since its newest are asked for. It downloaded all 500 again, and on long intervals
        // Bybit's older pages too, on every such return. A failure starts over as before.
        function oiTail(kept) {
            oi.pts = kept.pts; oi.newest = kept.newest; oi.olderFrom = kept.olderFrom != null ? kept.olderFrom : Infinity; oi.whole = true; oi.histBusy = true;
            CF.refreshSub('oi');
            var missed = Math.ceil((Date.now() / 1000 - kept.newest) / step);
            getJson(FAPI + '/futures/data/openInterestHist?symbol=' + sym + '&period=' + per + '&startTime=' + kept.newest * 1000 + '&limit=' + Math.min(500, missed + 2)).then(function (rows) {
                if (seq !== oi.seq) return;
                oi.histBusy = false;
                var add = (Array.isArray(rows) ? rows : []).map(function (r) { return { time: Math.floor(r.timestamp / 1000), coin: +r.sumOpenInterest, usd: +r.sumOpenInterestValue }; })
                    .filter(function (p) { return p.time >= kept.newest; }).sort(function (a, b) { return a.time - b.time; });
                if (add.length) {
                    var all = kept.pts.filter(function (p) { return p.time < add[0].time; }).concat(add);
                    oi.pts = all.length > 3000 ? all.slice(all.length - 3000) : all;      // a long session's returns stay bounded
                    oi.newest = add[add.length - 1].time;
                    CF.refreshSub('oi');
                }
                oiMaybeOlder();
            }).catch(function () {
                if (seq !== oi.seq) return;
                oi.histBusy = false; oi.pts = []; oi.whole = false; oiHist();
            });
        }
        // The history, and again from the poll while there is none: a failed download left the pane empty until the chart
        // was left, and the poll went on asking for the live figure every 20-60 s only to throw it away (it only extends a
        // history). The poll asks for the history instead, waiting 1, 2, 4 ... 30 minutes after each failure.
        function oiHist() {
            oi.histBusy = true;
            sharedJson(FAPI + '/futures/data/openInterestHist?symbol=' + sym + '&period=' + per + '&limit=500').then(function (rows) {
                if (seq !== oi.seq) return;
                oi.histBusy = false;
                oi.pts = (Array.isArray(rows) ? rows : []).map(function (r) { return { time: Math.floor(r.timestamp / 1000), coin: +r.sumOpenInterest, usd: +r.sumOpenInterestValue }; }).sort(function (a, b) { return a.time - b.time; });
                oi.newest = oi.pts.length ? oi.pts[oi.pts.length - 1].time : 0;
                CF.refreshSub('oi');
                if (!oi.pts.length) { failedOnce(oi); return; }                       // none yet (a new listing): asked again later
                oi.fails = 0;
                oiMaybeOlder();
            }).catch(function () {
                if (seq !== oi.seq) return;
                oi.histBusy = false; failedOnce(oi);
                if (oi.fails === 1) CF.toast('미결제약정을 불러오지 못했어요');
            });
        }
        var oiMs = CF.secs() >= 3600 ? 60000 : CF.secs() >= 900 ? 30000 : 20000;
        oi.timer = setInterval(function () {
            if (document.hidden || !CF.active()) return;
            if (!oi.pts.length) { if (!oi.histBusy && Date.now() >= (oi.retryAt || 0)) oiHist(); return; }
            getJson(FAPI + '/fapi/v1/openInterest?symbol=' + sym).then(function (r) {
                if (seq !== oi.seq || !oi.pts.length) return;
                var t = candleStartOf(Date.now() / 1000), coin = +r.openInterest, px = lastPrice();
                if (coin > 0) oiNow = { sym: sym, coin: coin, at: Date.now() };     // the summary strip reads it (CF.oiLast)
                if (t == null || !(coin > 0) || !(px > 0)) return;
                var usd = coin * px, last = oi.lv[oi.lv.length - 1];
                if (last && last.time === t) { last.coin = coin; last.usd = usd; } else oi.lv.push({ time: t, coin: coin, usd: usd });
                if (oi.lv.length > 2000) oi.lv.shift();
                var o = CF.subSeries('oi'), val = oiVal({ coin: coin, usd: usd });
                if (o && oi.lastT && t >= oi.lastT) {
                    if (t > oi.lastT) { oi.prevVal = oi.lastVal; oi.lastT = t; }
                    oi.lastVal = val;
                    var mode = CF.S('oi').mode;
                    if (mode !== 'delta') o.line.update({ time: t, value: val });
                    if (mode !== 'line' && oi.prevVal != null) {
                        var dv = val - oi.prevVal;
                        o.bars.update({ time: t, value: dv, color: CF.hexA(dv >= 0 ? UP() : DOWN(), 0.75) });
                    }
                    CF.scheduleLegend();
                } else {
                    CF.refreshSub('oi');                        // initial or out-of-order fallback
                }
            }).catch(function () { /* next poll */ });
        }, oiMs);
    },
    stop: function () {
        if (oi.whole && oi.newest && oi.pts.length) OI_KEEP.set(oi.key, { pts: oi.pts, newest: oi.newest, olderFrom: oi.olderFrom });   // its older part included
        oi.seq++; clearInterval(oi.timer); oi.timer = null; oi.pts = []; oi.lv = []; oi.lastT = 0; oi.lastVal = null; oi.prevVal = null; oi.whole = false; oi.olderFrom = Infinity;
    }
});

// =====================================================================================================
// Live liquidations: bubbles on the chart + long/short liquidation volume per candle.
// Binance @forceOrder sends at most ONE liquidation per symbol per second (the latest), so in a cascade most of them never
// arrive; Bybit's allLiquidation sends every one, OKX's liquidation-orders the USDT swaps, and Bitget the largest per
// second like Binance. With "합산" on, all four are added up. Per-minute totals are kept for 3 days (they survive reloads
// and feed the bars on any interval); single events only for the bubbles.
// =====================================================================================================
var liq = { list: [], min: {}, hasMin: false, ver: 0, saveT: null, off: null, name: null, key: null, mkey: null, x: {}, st: {}, sym: null, cache: null };
var LIQ_KEEP = 3 * 86400, LIQ_MAX_SYMS = 6, liqSwept = false;
function liqKey() { return 'liq.' + CF.symbol(); }
function liqPrune() {
    var cut = Date.now() / 1000 - LIQ_KEEP, any = false;
    Object.keys(liq.min).forEach(function (k) { if (+k < cut) delete liq.min[k]; else any = true; });
    liq.hasMin = any;
}
function liqTrimStorage(keepSym) {
    if (typeof localStorage === 'undefined') return;
    try {
        var now = Date.now(), raw = localStorage.getItem('cf.liq.idx'), idx = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(idx)) idx = [];
        idx = idx.filter(function (e) { return e && e.s && e.s !== keepSym && (now - (e.t || 0)) / 1000 < LIQ_KEEP; });
        if (keepSym && (liq.list.length || liq.hasMin)) idx.unshift({ s: keepSym, t: now });
        var drop = idx.slice(LIQ_MAX_SYMS);
        idx = idx.slice(0, LIQ_MAX_SYMS);
        var keep = {}; idx.forEach(function (e) { keep[e.s] = 1; });
        drop.forEach(function (e) { localStorage.removeItem('cf.liq.' + e.s); localStorage.removeItem('cf.liq.m.' + e.s); });
        if (!liqSwept) {
            liqSwept = true;
            var rm = [];
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (!k || k === 'cf.liq.idx' || k.indexOf('cf.liq.') !== 0) continue;
                var sym = k.indexOf('cf.liq.m.') === 0 ? k.slice(9) : k.slice(7);
                if (!keep[sym]) rm.push(k);
            }
            rm.forEach(function (k) { localStorage.removeItem(k); });
        }
        localStorage.setItem('cf.liq.idx', JSON.stringify(idx));
    } catch (e) { /* storage unavailable */ }
}
function liqStore() {
    liqPrune(); liq.dirty = false;
    if (liq.list.length) LS.set(liq.key, liq.list.slice(-400));
    else if (typeof localStorage !== 'undefined') { try { localStorage.removeItem('cf.' + liq.key); } catch (e) { /* ignore */ } }
    if (liq.hasMin) LS.set(liq.mkey, liq.min);
    else if (typeof localStorage !== 'undefined') { try { localStorage.removeItem('cf.' + liq.mkey); } catch (e) { /* ignore */ } }
    liqTrimStorage(liq.sym);
}
// Three days of minutes are about 300 KB, so at most one write per LIQ_SAVE_MS however often liquidations come (a timer
// restarted by each one never saved during a cascade). Hiding the page or changing coin saves at once (liqClose), so the
// timer only guards against the page being killed while on screen: every 30 s it rewrote ~0.3 MB of localStorage (and
// stringified it on the main thread) all the time BTC is open, about 40 MB of writes an hour; 5 minutes is enough.
var LIQ_SAVE_MS = 5 * 60000;
function liqSave() {
    if (liq.saveT) return;
    liq.saveT = setTimeout(function () { liq.saveT = null; liqStore(); }, LIQ_SAVE_MS);
}
// one liquidation from any source. side: 'L' = a long position was liquidated (forced sell), 'S' = a short (forced buy)
function liqAdd(src, tMs, side, price, usd) {
    if (!(usd > 0) || !(price > 0)) return;
    var t = Math.floor(tMs / 1000), m = t - t % 60, b = liq.min[m] || (liq.min[m] = { L: 0, S: 0 });
    liq.hasMin = true;
    b[side] += usd;
    b['p' + side] = (b['p' + side] || 0) + price * usd;                                // for the per-candle bubble's price
    b['u' + side] = (b['u' + side] || 0) + usd;
    if (src !== 'bn') b.x = (b.x || 0) + usd;                                          // part from the other exchanges
    liq.ver++; liq.dirty = true;
    var lc = CF.S('liq');
    if (lc.bubbles && lc.flash !== false) flashStart(liq, { t: t, side: side });
    if (lc.bubbles && lc.group !== 'off') CF.redraw();                                 // the candle's bubble grows
    if (usd >= Math.min(20000, lc.minUsd)) {
        liq.list.push({ t: t, side: side, price: price, usd: usd, src: src });
        if (liq.list.length > 800) liq.list.splice(0, liq.list.length - 800);
        CF.redraw();
    }
    liqSave(); liqRefreshSoon();
}
// candle open time -> { L, S, x } over the loaded candles; rebuilt only when data or candles change
function liqBuckets() {
    var cs = CF.candles(), ck = liq.ver + '|' + cs.length + '|' + (cs.length ? cs[0].time + ':' + cs[cs.length - 1].time : '') + '|' + CF.interval();
    if (liq.cache && liq.cache.k === ck) return liq.cache.m;
    var m = {};
    Object.keys(liq.min).forEach(function (k) {
        var e = liq.min[k], t = candleStartOf(+k); if (t == null) return;
        var b = m[t] || (m[t] = { L: 0, S: 0, x: 0, pL: 0, pS: 0, uL: 0, uS: 0 });
        b.L += e.L; b.S += e.S; b.x += e.x || 0;
        b.pL += e.pL || 0; b.pS += e.pS || 0; b.uL += e.uL || 0; b.uS += e.uS || 0;
    });
    liq.cache = { k: ck, m: m };
    return m;
}
// totals of the last `sec` seconds (cached until the data or the minute changes; the legend asks on every tick)
function liqSum(sec) {
    var now = Date.now() / 1000, ck = liq.ver + '|' + Math.floor(now / 60) + '|' + sec;
    liq.sums = liq.sums || {};
    if (liq.sums[sec] && liq.sums[sec].k === ck) return liq.sums[sec].o;
    var endM = Math.floor(now / 60) * 60, startM = Math.floor((now - sec) / 60) * 60, o = { L: 0, S: 0 };
    if (liq.hasMin) {
        for (var m = startM; m <= endM; m += 60) {
            var b = liq.min[m];
            if (b) { o.L += b.L; o.S += b.S; }
        }
    }
    liq.sums[sec] = { k: ck, o: o };
    return o;
}
// The pane is rebuilt over every loaded candle; in a cascade dozens of liquidations arrive per second, so they are
// folded into one rebuild every 500 ms.
function liqRefreshSoon() {
    if (liq.refT) return;
    liq.refT = setTimeout(function () {
        liq.refT = null; if (CF.ind.liq) CF.refreshSub('liq');
        CF.scheduleLegend();
    }, 500);
}
function liqSeriesData() {
    var m = liqBuckets(), longs = [], shorts = [], cL = CF.hexA(DOWN(), 0.8), cS = CF.hexA(UP(), 0.8);
    CF.candles().forEach(function (c) {
        var b = m[c.time];
        if (b && b.L) longs.push({ time: c.time, value: -b.L, color: cL });
        if (b && b.S) shorts.push({ time: c.time, value: b.S, color: cS });
    });
    return { longs: longs, shorts: shorts };
}
function liqSrcText() {
    var on = ['Binance'], cfg = CF.S('liq');
    if (cfg.xex) Object.keys(LIQ_X).forEach(function (id) { var s = liq.st[id]; if (s === 'live' || s === 'wait') on.push(LIQ_X_NAME[id]); });
    return on.join('+');
}
var liqFloorCache = { k: '', v: 50000 };
// Coin- & timeframe-aware minimum axis floor for live liquidations so a single $1,000 print on app open
// never auto-scales into a fake full-height crash bar. Scales with median candle notional volume.
function liqScaleFloor() {
    var cs = CF.candles(), n = cs.length;
    if (!n) return 50000;
    var k = CF.symbol() + '|' + CF.interval() + '|' + n;
    if (liqFloorCache.k === k) return liqFloorCache.v;
    var start = Math.max(0, n - 48), arr = [];
    for (var i = start; i < n; i++) {
        var v = cs[i].close * cs[i].volume;
        if (v > 0) arr.push(v);
    }
    arr.sort(function (a, b) { return a - b; });
    var med = arr.length ? arr[arr.length >> 1] : 0;
    var fl = clamp(med * 0.0008, 25000, 2500000);
    liqFloorCache = { k: k, v: fl };
    return fl;
}
CF.registerSub('liq', {
    paneOn: function () { return !!CF.S('liq').bars; },
    create: function (pane, sid) {
        var autoScale = function (orig) {
            var res = orig(), fl = liqScaleFloor();
            if (!res || !res.priceRange) return { priceRange: { minValue: -fl, maxValue: fl } };
            return { priceRange: { minValue: Math.min(res.priceRange.minValue, -fl), maxValue: Math.max(res.priceRange.maxValue, fl) } };
        };
        var opt = Object.assign({ priceLineVisible: false, lastValueVisible: false, priceFormat: CF.compactFormat, autoscaleInfoProvider: autoScale }, sid ? { priceScaleId: sid } : {});
        var o = { L: chart.addSeries(LW.HistogramSeries, opt, pane) };
        o.S = chart.addSeries(LW.HistogramSeries, Object.assign({}, opt), pane);
        try { o.pl = o.L.createPriceLine({ price: 0, color: 'rgba(132,142,156,.35)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false }); } catch (e) { /* ignore */ }
        return o;
    },
    // sharing a pane with lines (CVD · OI): keep bars neatly in the bottom 30 % under the lines
    style: function (o) { if (o.L.options().priceScaleId && o.L.options().priceScaleId.indexOf('m_') === 0) { try { o.L.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0.02 } }); } catch (e) { /* older engine */ } } },
    setData: function (o) { var d = liqSeriesData(); o.L.setData(d.longs); o.S.setData(d.shorts); },
    legend: function (i, c0, open) {
        var cs = CF.candles(), c = cs[i], b = c && liqBuckets()[c.time];
        // a candle without liquidations says so in one word instead of "롱 $0 숏 $0"
        var h = '<span style="color:' + CF.C.muted + '">청산</span> ' + (b && (b.L || b.S) ? '<span style="color:' + DOWN() + '">롱 ' + fmtUsd(b.L) + '</span> <span style="color:' + UP() + '">숏 ' + fmtUsd(b.S) + '</span>' : '<span style="color:' + CF.C.muted + '">없음</span>');
        // the running totals and the sources are a tap away (the tag opens): next to the other values they ran off the pane
        if (open) {
            var h1 = liqSum(3600), h4 = liqSum(14400);
            h += ' <span style="color:' + CF.C.muted + '">· 1시간 롱 ' + fmtUsd(h1.L) + ' / 숏 ' + fmtUsd(h1.S) + ' · 4시간 롱 ' + fmtUsd(h4.L) + ' / 숏 ' + fmtUsd(h4.S) + ' · ' + liqSrcText() + '</span>';
        }
        return h;
    }
});
var bCache = null;
function bubbleFrame(items, cfg, lim, rOf, w, h, noTtl) {
    if (!bCache) Promise.resolve().then(function () { bCache = null; });
    return bCache || (bCache = bubbleSet(items, cfg, lim, rOf, w, h, noTtl));
}
// One long and one short bubble per candle, from the same per-minute totals as the bars below (so the numbers agree),
// at the volume-weighted price of what was liquidated (older minutes saved without prices: the candle's low for longs,
// its high for shorts). The automatic limit is the top 20 % of the candles with liquidations among those loaded, so a
// quiet altcoin and BTC both show only their own big ones; at least $1,000 so dust never shows ($5,000 hid every
// liquidation of a thin market such as SOXL, user 2026-12-09).
function liqGroups(cfg) {
    var m = liqBuckets(), cs = CF.candles(), key = liq.ver + '|' + CF.interval() + '|' + cs.length + '|' + (cs.length ? cs[0].time + ':' + cs[cs.length - 1].time : '') + '|' + cfg.mode + '|' + cfg.minUsd;
    if (liq.gKey === key) return liq.g;
    var all = [], out = [];
    cs.forEach(function (c) {
        var b = m[c.time]; if (!b) return;
        if (b.L > 0) all.push({ t: c.time, side: 'L', usd: b.L, price: b.uL ? clamp(b.pL / b.uL, c.low, c.high) : c.low });
        if (b.S > 0) all.push({ t: c.time, side: 'S', usd: b.S, price: b.uS ? clamp(b.pS / b.uS, c.low, c.high) : c.high });
    });
    var lim = cfg.minUsd;
    if (cfg.mode !== 'fixed') {
        var v = all.map(function (e) { return e.usd; }).sort(function (a, b) { return a - b; });
        var baseMin = v.length < 5 ? Math.max(1000, liqScaleFloor() * 0.25) : 1000;
        lim = Math.max(baseMin, v.length >= 10 ? v[Math.floor(v.length * 0.8)] : (v.length ? v[v.length - 1] * 0.3 : 0));
    }
    all.forEach(function (e) { if (e.usd >= lim) out.push(e); });
    liq.gKey = key; liq.g = { items: out, lim: lim || 1 };
    return liq.g;
}
function liqItems(w, h, fn) {
    var cfg = CF.S('liq');
    if (cfg.group !== 'off') {
        var g = liqGroups(cfg);
        bubbleFrame(g.items, cfg, g.lim, function (e) { return (3.5 + Math.sqrt(e.usd / g.lim) * 5) * cfg.size; }, w, h, true)
            .forEach(function (b) { fn(b.e, b.x, b.y, b.r, b.fade, cfg, b.rank, b.bar); });
        return;
    }
    bubbleFrame(liq.list, cfg, cfg.minUsd, function (e) { return (3 + Math.sqrt(e.usd) / 30) * cfg.size; }, w, h).forEach(function (b) { fn(b.e, b.x, b.y, b.r, b.fade, cfg, b.rank, b.bar); });
}
// A new liquidation makes its bubble ring once (an expanding outline for 1 s), so a cascade catches the
// eye the moment it happens, while the bars below only grow. The ring is an element over the pane that the browser
// animates by itself (30 frames a second, slowing down as it grows): drawn on the canvas it needed the whole chart repainted every frame for as long as a cascade lasted.
var FLASH_MS = 1000;
// The event is only recorded here; the ring starts when a paint finds a drawn bubble for it (an event under the limit
// or off screen costs nothing).
function flashStart(o, f) { f.ms = Date.now(); o.flash = f; }
function flashEnd(o) { o.flash = null; if (o.ring) { o.ring.remove(); o.ring = null; } }
// the ring around bubble (x, y, r) when it is the one the newest event went into; later paints only move it
function flashRing(ctx, o, match, x, y, r, col, diamond) {
    var f = o.flash, box = ctx.canvas.parentNode; if (!f || !box || !match(f) || CF.reducedMotion()) return;
    if (Date.now() - f.ms >= FLASH_MS) return;
    if (!f.seen) {
        f.seen = true;
        if (o.ring) o.ring.remove();
        var el = o.ring = document.createElement('div'), side = (r + 17) * (diamond ? 1.18 * Math.SQRT2 : 2), turn = diamond ? 'rotate(45deg) ' : '';
        el.style.cssText = 'position:absolute;z-index:3;will-change:transform,opacity;pointer-events:none;box-sizing:border-box;border:2px solid ' + col + ';width:' + side + 'px;height:' + side + 'px;margin:' + -side / 2 + 'px;' + (diamond ? '' : 'border-radius:50%;');
        box.appendChild(el);
        el.animate([{ transform: turn + 'scale(' + (r + 3) / (r + 17) + ')', opacity: 0.85, easing: 'ease-out' }, { transform: turn + 'scale(1)', opacity: 0 }], { duration: FLASH_MS, easing: 'steps(30)' })
            .onfinish = function () { el.remove(); if (o.ring === el) o.ring = null; };
    }
    if (o.ring) { o.ring.style.left = x + 'px'; o.ring.style.top = y + 'px'; }
}
// Liquidation bubbles follow what order-flow tools do (Bookmap, Tensorcharts, LuxAlgo volume
// bubbles): area grows with size, the radius is capped (also by the chart's height, so a phone chart is not covered),
// only the biggest N in view are drawn, smaller bubbles are fainter, and old ones fade out. 'auto' lifetime = 30 candles
// (5 min .. 1 day), so a 1h chart does not lose its bubbles after 15 minutes and a 1m chart does not fill up.
function bubbleTtl(v) { return v === 'auto' ? clamp(CF.secs() * 30, 300, 86400) : +v || 0; }
function bubbleSet(items, cfg, lim, rOf, w, h, noTtl) {
    var ttl = noTtl ? 0 : bubbleTtl(cfg.ttl), now = Date.now() / 1000, cap = Math.max(5, Math.min(cfg.maxR, h * 0.045)), out = [];
    var cs = CF.candles(), vr = cs.length ? chart.timeScale().getVisibleLogicalRange() : null;
    var tMin = -Infinity, tMax = Infinity;
    if (vr && cs.length) {
        var iA = clamp(Math.floor(vr.from) - 2, 0, cs.length - 1), iZ = clamp(Math.ceil(vr.to) + 2, 0, cs.length - 1);
        tMin = cs[iA].time;
        tMax = iZ + 1 < cs.length ? cs[iZ + 1].time : CF.nextOpen(cs[iZ].time) + CF.secs();
    }
    for (var i = 0; i < items.length; i++) {
        var e = items[i]; if (e.usd < lim) continue;
        if (e.t < tMin || e.t > tMax) continue;
        var age = Math.max(0, now - e.t); if (ttl && age > ttl) continue;
        var bar = candleAt(e.t);
        var x = CF.xOf(bar ? bar.time : e.t);
        if (x == null || x < -30 || x > w + 30) continue;
        var y = CF.yOf(bar ? clamp(e.price, bar.low, bar.high) : e.price);
        if (y == null || y < -30 || y > h + 30) continue;
        var r = clamp(rOf(e), 2, cap);
        out.push({ e: e, x: x, y: y, r: r, fade: (ttl ? 1 - 0.85 * age / ttl : 1) * (0.5 + 0.5 * r / cap), bar: bar });
    }
    out.sort(function (a, b) { return b.e.usd - a.e.usd; });
    if (cfg.maxN > 0 && out.length > cfg.maxN) out.length = cfg.maxN;
    out.forEach(function (b, k) { b.rank = k; });
    return out;
}
// Bubble numbers keep out of the candles by default: placed above/below the candle wicks, subtle & translucent at rest,
// and brought to full clarity only when the crosshair rests on that candle (or hidden until hover if lpos === 'hover').
function bubbleLabel(ctx, x, y, r, t, fade, fs, col, opts) {
    var cfg = opts && opts.cfg, mode = (cfg && cfg.lpos) || 'out', hov = !!(opts && opts.hovered);
    if (mode === 'hover' && !hov) return;
    var tw = ctx.measureText(t).width, hh = Math.ceil((fs || 9) * 0.62);
    var cands;
    if (mode === 'center' && !hov) {
        cands = [y];
    } else {
        var bar = (opts && opts.bar) || (opts && opts.tSec != null ? candleAt(opts.tSec) : null);
        var yHi = bar ? CF.yOf(bar.high) : null, yLo = bar ? CF.yOf(bar.low) : null;
        var yAbove = Math.min(y - r - hh - 4, yHi != null ? yHi - hh - 7 : y - r - hh - 4);
        var yBelow = Math.max(y + r + hh + 4, yLo != null ? yLo + hh + 7 : y + r + hh + 4);
        var upSide = !(opts && opts.upSide === false), maxH = (opts && opts.h) || 400;
        var step = hh * 2 + 3;
        var raw = upSide ? [yAbove, yAbove - step, yAbove - step * 2, yBelow] : [yBelow, yBelow + step, yBelow + step * 2, yAbove];
        cands = raw.filter(function (cy) { return cy >= hh + 4 && cy <= maxH - hh - 4; });
        if (!cands.length && hov) cands = [clamp(raw[0], hh + 4, maxH - hh - 4)];
    }
    var ly = null;
    for (var i = 0; i < cands.length; i++) {
        var cy = cands[i], x0 = x - tw / 2 - 2, x1 = x + tw / 2 + 2;
        if (CF.legendHit && CF.legendHit(x0, cy - hh, x1, cy + hh)) continue;
        if (!hov && mode !== 'center' && CF.onCandle && CF.onCandle(x0, x1, cy - hh, cy + hh)) continue;   // never on a neighbouring candle
        if (CF.claimBox && !CF.claimBox(x0, cy - hh, x1, cy + hh, 'bubble', hov ? 3 : 1)) continue;
        ly = cy; break;
    }
    if (ly == null) return;
    var alpha = hov ? 0.94 : clamp(((cfg && cfg.labelA != null ? +cfg.labelA : 50) / 100) * (0.48 + 0.52 * fade) * Math.min(1, markA() / 0.6), 0.14, 0.92);
    if (hov) ctx.font = '600 ' + (fs || 9) + 'px -apple-system, Roboto, sans-serif';
    ctx.lineWidth = 2; ctx.strokeStyle = CF.hexA(CF.C.bg, (alpha * 0.65).toFixed(2)); ctx.strokeText(t, x, ly);
    ctx.fillStyle = CF.hexA(col || CF.C.inkHi, alpha.toFixed(2)); ctx.fillText(t, x, ly);
    if (hov) ctx.font = '500 ' + (fs || 9) + 'px -apple-system, Roboto, sans-serif';
}
// bubbles behind the candles, amounts on top (outlined)
function paintLiq(ctx, w, h) {
    if (!CF.S('liq').bubbles || !(liq.list.length || liq.hasMin)) return;
    liqItems(w, h, function (e, x, y, r, fade, cfg) {
        var col = e.side === 'L' ? DOWN() : UP();
        ctx.beginPath();
        if (cfg.shape !== 'circle') {
            var d = r * 1.18;
            ctx.moveTo(x, y - d); ctx.lineTo(x + d, y); ctx.lineTo(x, y + d); ctx.lineTo(x - d, y); ctx.closePath();
        } else {
            ctx.arc(x, y, r, 0, Math.PI * 2);
        }
        if (cfg.opacity) { ctx.fillStyle = CF.hexA(col, cfg.opacity / 100 * fade); ctx.fill(); }
        if (cfg.lineA) { ctx.lineWidth = 1.5; ctx.strokeStyle = CF.hexA(col, cfg.lineA / 100 * (0.35 + 0.65 * fade)); ctx.stroke(); }
        if (cfg.flash !== false) flashRing(ctx, liq, function (f) { return f.side === e.side && (cfg.group === 'off' ? f.t === e.t : candleStartOf(f.t) === e.t); }, x, y, r, col, cfg.shape !== 'circle');
    });
}
// The times of the bubbles that the last paint could label: the crosshair moving onto or off a candle repaints the pane
// only when one of them is on that candle (any other move left every label as it was, yet repainted the whole chart).
var hoverTs = [];
function bubbleHover(t) {
    if (t == null) return false;
    for (var i = 0; i < hoverTs.length; i++) if (candleStartOf(hoverTs[i]) === t) return true;
    return false;
}
CF.bubbleHover = bubbleHover;
function paintLiqLabels(ctx, w, h) {
    var c = CF.S('liq'), ct = CF.crossTime ? CF.crossTime() : null, ts = hoverTs;
    ts.length = 0;
    if (!c.bubbles || !(liq.list.length || liq.hasMin) || (c.lpos !== 'hover' && !(c.labelN > 0))) return;
    var fs = c.font || 9, hovShown = 0;
    ctx.font = '500 ' + fs + 'px -apple-system, Roboto, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center'; ctx.lineJoin = 'round';
    liqItems(w, h, function (e, x, y, r, fade, cfg, rank, bar) {
        ts.push(e.t);
        var hov = ct != null && candleStartOf(e.t) === ct;
        if (hov) hovShown++;
        if ((cfg.lpos !== 'hover' && rank < cfg.labelN) || (hov && hovShown <= 2)) {
            bubbleLabel(ctx, x, y, r, (cfg.shape === 'circle' ? '○' : '◇') + fmtAmt(e.usd), fade, fs, CF.legCol(e.side === 'L' ? DOWN() : UP()),
                { cfg: cfg, tSec: e.t, bar: bar, upSide: e.side !== 'L', h: h, hovered: hov });
        }
    });
    ctx.textAlign = 'start';
}
// ---- other exchanges ---------------------------------------------------------------------------------------------------
// "1000PEPEUSDT" -> { base: 'PEPE', mult: 1000 }
function liqSplit(sym) {
    var m = /^(1000000|10000|1000|100|1M)?([A-Z0-9]+?)USDT$/.exec(sym); if (!m) return null;
    return { base: m[2], mult: { '1000000': 1e6, '10000': 1e4, '1000': 1e3, '100': 100, '1M': 1e6 }[m[1]] || 1 };
}
// a price more than 2 % away from the chart means the pairing is wrong (another coin under the same name): drop it
function liqPriceOk(src, p) {
    var ref = lastPrice(); if (!ref || Math.abs(p / ref - 1) <= 0.02) return true;
    var s = liq.x[src]; if (s && ++s.bad > 3) { liq.st[src] = 'mismatch'; s.close(); }
    return false;
}
function xSock(url, onOpen, onMsg, ping, pingMs, onState) {
    var list = xSock._live || (xSock._live = []);
    if (!xSock._onl && typeof window !== 'undefined' && window.addEventListener) {
        xSock._onl = true;
        window.addEventListener('online', function () {
            list.slice().forEach(function (x) { if (!x.closed && !x.ws && x.wake) x.wake(); });
        });
        // another network (see chart.js netChanged): every open connection belongs to the old one
        window.addEventListener('cfnet', function () { list.slice().forEach(function (x) { if (!x.closed) { x.drop(); x.wake(); } }); });
    }
    var s = { ws: null, closed: false, delay: 1000, timer: 0, openT: 0, pinger: 0, bad: 0, last: 0 };
    function open() {
        if (s.closed) return;
        var ws;
        try { ws = s.ws = new WebSocket(url); } catch (e) { s.ws = null; retry(); return; }
        // an attempt that hangs (a network not really up yet) is given up after 10 s: the system would wait minutes
        s.openT = setTimeout(function () { if (s.ws === ws) drop(); }, 10000);
        // events of a socket already given up on (see drop) are ignored: its late close must not drop the new one
        ws.onopen = function () {
            if (s.closed || s.ws !== ws) return;
            clearTimeout(s.openT);
            s.upAt = s.last = Date.now(); onState('wait'); onOpen(ws);
            if (ping) s.pinger = setInterval(function () {
                // every exchange here answers a ping: nothing at all for 2.5 pings is a connection that died without
                // closing (Wi-Fi <-> mobile data), which otherwise sat "live" with no data until the system gave up on it
                if (Date.now() - s.last > pingMs * 2.5) { drop(); return; }
                try { ws.send(ping); } catch (e) { /* closing */ }
            }, pingMs);
        };
        ws.onmessage = function (e) { if (s.closed || s.ws !== ws) return; s.last = Date.now(); if (e.data === 'pong') return; var m; try { m = JSON.parse(e.data); } catch (err) { return; } try { onMsg(m); } catch (err2) { console.error(err2); } };
        ws.onclose = function () { if (s.ws !== ws) return; clearTimeout(s.openT); clearInterval(s.pinger); s.ws = null; if (!s.closed) { onState('retry'); retry(); } };
        ws.onerror = function () { /* onclose follows */ };
    }
    function drop() {
        var ws = s.ws; clearTimeout(s.openT); clearInterval(s.pinger); s.ws = null;
        if (ws) { try { ws.close(); } catch (e) { /* ignore */ } }
        if (!s.closed) { onState('retry'); retry(); }
    }
    function retry() { clearTimeout(s.timer); s.timer = setTimeout(open, CF.nextDelay(s, 30000)); }   // starts over once a connection held
    s.drop = drop;
    s.wake = function () { clearTimeout(s.timer); s.timer = 0; s.delay = 1000; open(); };
    s.close = function () { s.closed = true; var idx = list.indexOf(s); if (idx >= 0) list.splice(idx, 1); clearTimeout(s.timer); clearTimeout(s.openT); clearInterval(s.pinger); if (s.ws) { try { s.ws.close(); } catch (e) { /* ignore */ } } };
    list.push(s);
    open();
    return s;
}
// Shared multiplexed WebSocket hub for Bybit & OKX so orderbook, liquidations, and multi-exchange trades
// share a single connection + ping timer per exchange instead of opening duplicate sockets.
function makeHub(url, ping, pingMs, sendSub, sendUnsub, routeMsg) {
    var sock = null, subs = [], nextId = 1, open = false;
    function keyOf(spec) { return typeof spec === 'string' ? spec : JSON.stringify(spec); }
    function ensure() {
        if (sock || !subs.length) return;
        open = false;
        sock = xSock(url, function (ws) {
            open = true;
            subs.slice().forEach(function (sub) {
                if (sub.closed) return;
                try { sendSub(ws, sub); } catch (e) { /* closing */ }
            });
        }, function (m) {
            routeMsg(m, subs);
        }, ping, pingMs, function (st) {
            if (st !== 'wait') open = false;
            subs.slice().forEach(function (sub) { if (!sub.closed && sub.onState) sub.onState(st); });
        });
    }
    function dropIfIdle() {
        if (!subs.length && sock) { var s = sock; sock = null; open = false; s.close(); }
    }
    return {
        sub: function (spec, onMsg, onState, onErr) {
            var item = { id: 's' + (nextId++), spec: spec, specKey: keyOf(spec), onMsg: onMsg, onState: onState, onErr: onErr, closed: false };
            subs.push(item);
            if (open && sock && sock.ws && sock.ws.readyState === 1) {
                if (onState) onState('wait');
                try { sendSub(sock.ws, item); } catch (e) { /* closing */ }
            } else {
                ensure();
            }
            return {
                resub: function (newSpec, skipUnsub) {
                    if (item.closed) return;
                    if (!skipUnsub && open && sock && sock.ws && sock.ws.readyState === 1) {
                        var oldKey = item.specKey;
                        var shared = subs.some(function (x) { return x !== item && x.specKey === oldKey; });
                        if (!shared) { try { sendUnsub(sock.ws, item); } catch (e) { /* closing */ } }
                    }
                    if (newSpec !== undefined) { item.spec = newSpec; item.specKey = keyOf(newSpec); }
                    if (open && sock && sock.ws && sock.ws.readyState === 1) { try { sendSub(sock.ws, item); } catch (e) { /* closing */ } }
                },
                close: function () {
                    if (item.closed) return;
                    item.closed = true;
                    var i = subs.indexOf(item); if (i >= 0) subs.splice(i, 1);
                    if (open && sock && sock.ws && sock.ws.readyState === 1) {
                        var stillUsed = subs.some(function (x) { return x.specKey === item.specKey; });
                        if (!stillUsed) { try { sendUnsub(sock.ws, item); } catch (e) { /* closing */ } }
                    }
                    dropIfIdle();
                }
            };
        }
    };
}
var xHub = {
    by: makeHub(
        'wss://stream.bybit.com/v5/public/linear', JSON.stringify({ op: 'ping' }), 20000,
        function (ws, sub) { ws.send(JSON.stringify({ req_id: sub.id, op: 'subscribe', args: [sub.spec] })); },
        function (ws, sub) { ws.send(JSON.stringify({ op: 'unsubscribe', args: [sub.spec] })); },
        function (m, subs) {
            if (m.op === 'subscribe' && m.success === false) {
                subs.slice().forEach(function (sub) {
                    if (sub.closed || !sub.onErr) return;
                    if (m.req_id ? m.req_id === sub.id : (m.ret_msg && m.ret_msg.indexOf(sub.spec) >= 0)) sub.onErr(m);
                });
                return;
            }
            if (!m.topic) return;
            for (var i = subs.length - 1; i >= 0; i--) {
                var sub = subs[i];
                if (sub && !sub.closed && sub.spec === m.topic) sub.onMsg(m);
            }
        }
    ),
    ok: makeHub(
        'wss://ws.okx.com/ws/v5/public', 'ping', 25000,
        function (ws, sub) { ws.send(JSON.stringify({ op: 'subscribe', args: [sub.spec] })); },
        function (ws, sub) { ws.send(JSON.stringify({ op: 'unsubscribe', args: [sub.spec] })); },
        function (m, subs) {
            if (m.event === 'error') {
                subs.slice().forEach(function (sub) {
                    if (sub.closed || !sub.onErr) return;
                    var match = m.arg
                        ? (m.arg.channel === sub.spec.channel && (!sub.spec.instId || m.arg.instId === sub.spec.instId))
                        : (m.msg && m.msg.indexOf(sub.spec.channel) >= 0 && (!sub.spec.instId || m.msg.indexOf(sub.spec.instId) >= 0));
                    if (match) sub.onErr(m);
                });
                return;
            }
            if (!m.arg || !m.data) return;
            for (var i = subs.length - 1; i >= 0; i--) {
                var sub = subs[i];
                if (sub && !sub.closed && m.arg.channel === sub.spec.channel && (!sub.spec.instId || m.arg.instId === sub.spec.instId)) sub.onMsg(m);
            }
        }
    )
};
var okxCtCache = {};
function okxCt(inst) {
    if (okxCtCache[inst]) return okxCtCache[inst];
    var p = getJson('https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=' + inst).then(function (j) {
        if (!j || j.code !== '0') { delete okxCtCache[inst]; return 0; }
        var d = j.data && j.data[0];
        var ct = d ? (+d.ctVal || 0) * (+d.ctMult || 1) : 0;
        return ct > 0 ? ct : 0;
    }).catch(function () { delete okxCtCache[inst]; return 0; });
    okxCtCache[inst] = p;
    return p;
}
var LIQ_X = {
    // Bybit: S is the side of the position that was liquidated ("Buy" = a long; checked against price moves), v in coins,
    // p the bankruptcy price, which sits beyond the market: the bubble goes at the market price instead
    by: function (sym) {
        var handle = { bad: 0, sub: null, close: function () { if (this.sub) { this.sub.close(); this.sub = null; } } };
        handle.sub = xHub.by.sub('allLiquidation.' + sym, function (m) {
            if (!Array.isArray(m.data)) return;
            m.data.forEach(function (d) {
                var p = +d.p, q = +d.v; if (!liqPriceOk('by', p)) return;
                liq.st.by = 'live'; liqAdd('by', +d.T || Date.now(), d.S === 'Buy' ? 'L' : 'S', lastPrice() || p, p * q);
            });
        }, function (st) { liq.st.by = st; }, function () {
            liq.st.by = 'none'; handle.close();
        });
        return handle;
    },
    // OKX: every USDT / USD swap's liquidations on one channel; side is the liquidation order's side (sell = a long)
    ok: function (sym) {
        var sp = liqSplit(sym); if (!sp) return null;
        var inst = sp.base + '-USDT-SWAP', dead = false;
        var handle = { bad: 0, sub: null, close: function () { dead = true; if (this.sub) { this.sub.close(); this.sub = null; } } };
        okxCt(inst).then(function (ct) {
            if (dead) return;
            if (!(ct > 0)) { liq.st.ok = 'none'; return; }
            handle.sub = xHub.ok.sub({ channel: 'liquidation-orders', instType: 'SWAP' }, function (m) {
                if (!Array.isArray(m.data)) return;
                m.data.forEach(function (r) {
                    if (r.instId !== inst || !Array.isArray(r.details)) return;
                    r.details.forEach(function (d) {
                        var px = +d.bkPx, coins = +d.sz * ct; if (!liqPriceOk('ok', px * sp.mult)) return;
                        liq.st.ok = 'live'; liqAdd('ok', +d.ts || Date.now(), d.side === 'sell' ? 'L' : 'S', lastPrice() || px * sp.mult, px * coins);
                    });
                });
            }, function (st) { liq.st.ok = st; }, function () {
                liq.st.ok = 'none'; handle.close();
            });
        });
        return handle;
    },
    // Bitget (UTA public stream, same source aggr.trade uses): one channel for every USDT perpetual. side is the liquidated
    // position ("buy" = a long), amount is in USDT. Like Binance it sends only the largest liquidation per symbol and side
    // each second, so it adds the big ones, not every one.
    bg: function (sym) {
        var sp = liqSplit(sym); if (!sp) return null;
        var alt = sp.mult > 1 ? sp.base + 'USDT' : null;                          // a 1000x coin listed plainly: price x 1000
        var s = xSock('wss://ws.bitget.com/v3/ws/public', function (ws) {
            ws.send(JSON.stringify({ op: 'subscribe', args: [{ instType: 'usdt-futures', topic: 'liquidation' }] }));
        }, function (m) {
            if (m.event === 'error') { liq.st.bg = 'none'; s.close(); return; }
            if (!m.arg || m.arg.topic !== 'liquidation' || !Array.isArray(m.data)) return;
            m.data.forEach(function (d) {
                var f = d.symbol === sym ? 1 : d.symbol === alt ? sp.mult : 0; if (!f) return;
                var px = +d.price * f, usd = +d.amount; if (!liqPriceOk('bg', px)) return;
                liq.st.bg = 'live'; liqAdd('bg', +d.ts || Date.now(), d.side === 'buy' ? 'L' : 'S', lastPrice() || px, usd);
            });
        }, 'ping', 25000, function (st) { liq.st.bg = st; });
        return s;
    }
};
var LIQ_X_NAME = { by: 'Bybit', ok: 'OKX', bg: 'Bitget' };
function liqXStart() {
    liqXStop();
    if (!CF.S('liq').xex) return;
    var sym = CF.symbol();
    Object.keys(LIQ_X).forEach(function (id) { liq.st[id] = 'wait'; var c = LIQ_X[id](sym); if (c) liq.x[id] = c; else liq.st[id] = 'none'; });
}
function liqXStop() {
    Object.keys(liq.x).forEach(function (id) { try { liq.x[id].close(); } catch (e) { /* ignore */ } });
    liq.x = {}; liq.st = {};
}
// Collecting (the Binance stream, the other exchanges, saving per-minute totals) runs while anything needs it: this
// feature's bubbles and bars
var liqUsers = {};
function liqCollect(who, on) {
    var sym = CF.symbol(), was = Object.keys(liqUsers).length > 0;
    if (on) liqUsers[who] = 1; else delete liqUsers[who];
    var now = Object.keys(liqUsers).length > 0;
    if (was && (!now || liq.sym !== sym)) liqClose();
    if (now && (!was || liq.sym !== sym)) liqOpen(sym);
}
// Leaving the chart (the app to the background, another coin) saved the stored minutes (about 0.3 MB of JSON, written on
// the main thread) every time, even when no liquidation had come since the last save, and coming back read and parsed
// them again. They are now written only when something changed, and the last coin's are kept in memory, so a return to
// it reads nothing (what is stored is the same).
function liqOpen(sym) {
    var cutoff = Date.now() / 1000 - LIQ_KEEP, mem = liq.mem && liq.mem.sym === sym ? liq.mem : null;
    liq.mem = null;
    liq.sym = sym; liq.name = sym.toLowerCase() + '@forceOrder'; liq.key = liqKey(); liq.mkey = 'liq.m.' + sym; liq.dirty = false;
    liq.list = (mem ? mem.list : LS.get(liq.key, []) || []).filter(function (e) { return e && e.t > cutoff; });
    liq.min = mem ? mem.min : LS.get(liq.mkey, null);
    if (!liq.min || typeof liq.min !== 'object') {                                    // first run after the update: rebuild from the saved events
        liq.min = {};
        liq.list.forEach(function (e) { var m = e.t - e.t % 60, b = liq.min[m] || (liq.min[m] = { L: 0, S: 0 }); b[e.side] += e.usd; });
        liq.dirty = true;
    }
    liqPrune(); liq.ver++; liq.cache = null;
    streams.market.sub(liq.name, liq.handler = function (d) {
        var o = d && d.o; if (!o || o.s !== sym) return;
        var price = +o.ap || +o.p, qty = +o.z || +o.q;
        // a forced SELL closes a long position, a forced BUY closes a short
        liqAdd('bn', o.T || Date.now(), o.S === 'SELL' ? 'L' : 'S', price, price * qty);
    });
    liqXStart();
}
function liqClose() {
    streams.market.unsub(liq.name, liq.handler);
    liqXStop();
    clearTimeout(liq.refT); liq.refT = null;
    clearTimeout(liq.saveT); liq.saveT = null;
    if (liq.key && liq.dirty) liqStore();
    if (liq.sym) liq.mem = { sym: liq.sym, list: liq.list.slice(-400), min: liq.min };
    liq.list = []; liq.min = {}; liq.hasMin = false; liq.ver++; liq.cache = null; liq.sym = null; liq.key = null;
}
function liqSyncFade() {
    var c = CF.S('liq'), want = !!(liq.off && c.bubbles && c.group === 'off' && bubbleTtl(c.ttl) > 0);
    if (!want) { clearInterval(liq.fade); liq.fade = null; return; }
    if (liq.fade) return;
    liq.fade = setInterval(function () {
        if (document.hidden || !CF.active()) return;
        var cfg = CF.S('liq'), ttl = cfg.bubbles && cfg.group === 'off' ? bubbleTtl(cfg.ttl) : 0;
        if (!ttl || !liq.list.length) return;
        var cut = Date.now() / 1000 - ttl - 5;
        for (var i = liq.list.length - 1; i >= 0; i--) if (liq.list[i].t >= cut) { CF.redraw(); return; }
    }, 4000);
}
CF.registerFeature('liq', {
    legend: function (i) {
        var cs = CF.candles(), c = cs[i], b = c && liqBuckets()[c.time];
        if (b && (b.L || b.S)) return '<span style="color:' + DOWN() + '">롱 ' + fmtUsd(b.L) + '</span> <span style="color:' + UP() + '">숏 ' + fmtUsd(b.S) + '</span>';
        var h1 = liqSum(3600);
        return (h1.L || h1.S) ? '<span style="color:' + CF.C.muted + '">1시간</span> <span style="color:' + DOWN() + '">롱 ' + fmtUsd(h1.L) + '</span> <span style="color:' + UP() + '">숏 ' + fmtUsd(h1.S) + '</span>' : '<span style="color:' + CF.C.muted + '">없음</span>';
    },
    start: function () {
        liqCollect('liq', true);
        var offLb = CF.layer('bottom', paintLiq), offLl = CF.layer('top', paintLiqLabels);
        liq.off = function () { offLb(); offLl(); hoverTs.length = 0; };
        liqSyncFade();
        // a liquidation can arrive a moment before its candle exists on the chart: redo the bars when a candle opens
        liq.onNew = function (kind) { if (kind === 'new' && CF.ind.liq) { liq.cache = null; liqRefreshSoon(); } };
        CF.refreshSub('liq');
    },
    stop: function () {
        if (liq.off) { liq.off(); liq.off = null; }
        clearInterval(liq.fade); liq.fade = null;
        flashEnd(liq);
        liq.onNew = null;
        liqCollect('liq', false);
    }
});
CF.onData(function (kind) { if (liq.onNew) liq.onNew(kind); });

// =====================================================================================================
// Order book (shared by the wall profile and the heatmap)
//
// Snapshot + diff stream, kept gap-free per Binance's rules. A re-sync never blanks the picture: the old book stays on
// screen while a fresh one is built off to the side and swapped in atomically (this removed the wall "flicker").
// =====================================================================================================
// The first diff after a snapshot (lastUpdateId = id) continues it when it starts at or before id + 1, or when the diff
// before it ended at or before id (pu <= id). Binance futures update ids are not contiguous (an event's U is often
// well past the previous event's u), so a snapshot taken between two events matched neither "U <= id + 1" test and was
// thrown away for another one, again and again on a busy coin, while the walls and the heatmap stood on the old book.
function diffFollows(d, id) { return d.U <= id + 1 || (d.pu != null && d.pu <= id); }
function applyDiff(bids, asks, d) {
    var i, l;
    for (i = 0; i < d.b.length; i++) { l = d.b[i]; if (+l[1] === 0) bids.delete(+l[0]); else bids.set(+l[0], +l[1]); }
    for (i = 0; i < d.a.length; i++) { l = d.a[i]; if (+l[1] === 0) asks.delete(+l[0]); else asks.set(+l[0], +l[1]); }
}
var BOOK_LINGER_MS = 5000;
var Book = {
    users: 0, lingerT: 0, bids: new Map(), asks: new Map(), has: false, syncing: false, buf: [], lastU: 0, first: false, ver: 0,
    name: null, sym: null, seq: 0, pruneT: 0, snapAt: 0, best: null, fast: 0, handler: null, redrawT: 0, retryT: 0, fails: 0, gaps: 0,
    // 500 ms updates are plenty for walls and the heatmap; the DOM ladder asks for 100 ms while it is open
    streamName: function () { return this.sym.toLowerCase() + (this.fast ? '@depth@100ms' : '@depth@500ms'); },
    setFast: function (on) {
        this.fast = Math.max(0, this.fast + (on ? 1 : -1));
        if (!this.users) return;
        var want = this.streamName(); if (want === this.name) return;
        streams.pub.unsub(this.name, this.handler); this.name = want; streams.pub.sub(this.name, this.handler);
        this.resync();                                                    // another stream: its update chain starts anew
    },
    start: function () {
        if (++this.users > 1) return;
        if (this.lingerT) {                                               // given back a moment ago (see stop)
            clearTimeout(this.lingerT); this.lingerT = 0;
            if (this.sym === CF.symbol()) {                               // the same coin: the live book goes on as it is,
                // on the stream its new user wants: the order-book panel's 100 ms one asked for (or given back) while the book
                // waited stayed the stream it had (setFast only counts then), 500 ms for the panel or 100 ms for good after it
                if (this.streamName() !== this.name) { streams.pub.unsub(this.name, this.handler); this.name = this.streamName(); streams.pub.sub(this.name, this.handler); this.resync(); }
                else if (!this.has && !this.syncing) this.snapshot();
                XB.sync(); return;
            }
            this.teardown();                                               // another coin: start over
        }
        var self = this; this.sym = CF.symbol(); this.name = this.streamName();
        this.reset();
        streams.pub.sub(this.name, this.handler = function (d) { self.onDiff(d); });
        this.snapshot();
        XB.sync();
    },
    // The heatmap restarts on every interval switch (it is redrawn for the new candles), and with nothing else holding
    // the book that threw it away and built it again: a new 1,000-level snapshot from Binance (weight 20) and new Bybit /
    // OKX books for each switch, the walls gone until they came. While the chart is on screen the book now stays
    // BOOK_LINGER_MS after its last user goes, kept live, and is handed back as it is to a user that comes for the same
    // coin within it. Off screen it goes at once.
    stop: function () {
        if (this.users === 0 || --this.users > 0) return;
        if (!CF.active || !CF.active()) { this.teardown(); return; }
        var self = this; clearTimeout(this.lingerT);
        this.lingerT = setTimeout(function () { self.lingerT = 0; if (!self.users) self.teardown(); }, BOOK_LINGER_MS);
    },
    teardown: function () {
        clearTimeout(this.lingerT); this.lingerT = 0;
        streams.pub.unsub(this.name, this.handler); this.reset(); this.seq++;
        XB.stop();
    },
    reset: function () { clearTimeout(this.redrawT); this.redrawT = 0; clearTimeout(this.retryT); this.retryT = 0; this.fails = 0; this.gaps = 0; this.bids = new Map(); this.asks = new Map(); this.has = false; this.syncing = false; this.buf = []; this.lastU = 0; this.first = false; this.best = null; bandCache.v = null; bandCache.sym = ''; },
    snapshot: function () {
        var self = this, seq = ++this.seq, sym = this.sym;
        this.syncing = true; this.buf = []; this.snapAt = Date.now();
        getJson(FAPI + '/fapi/v1/depth?symbol=' + sym + '&limit=1000').then(function (snap) {
            if (seq !== self.seq || (!self.users && !self.lingerT)) return;
            var nb = new Map(), na = new Map(), id = snap.lastUpdateId, last = id, ok = true, started = false;
            snap.bids.forEach(function (l) { nb.set(+l[0], +l[1]); });
            snap.asks.forEach(function (l) { na.set(+l[0], +l[1]); });
            // replay what arrived while the snapshot was in flight: drop events older than the snapshot, then require a gap-free chain
            self.buf.forEach(function (d) {
                if (!ok || d.u < id) return;
                if (!started) { if (!diffFollows(d, id)) { ok = false; return; } started = true; }
                else if (d.pu !== last) { ok = false; return; }
                applyDiff(nb, na, d); last = d.u;
            });
            // a broken chain: ask again, 1.2 s, 2.4 s ... up to 10 s apart while it keeps breaking (it never stopped asking
            // every 1.2 s, each answer a 1,000-level book of weight 20)
            if (!ok) { self.retryT = setTimeout(function () { self.retryT = 0; if (seq === self.seq && (self.users || self.lingerT)) self.snapshot(); }, Math.min(10000, 1200 * Math.pow(2, Math.min(3, self.gaps++)))); return; }
            self.fails = 0; self.gaps = 0;
            self.bids = nb; self.asks = na; self.lastU = last; self.first = !started;
            self.buf = []; self.syncing = false; self.has = true; self.best = null; self.ver++;
            if (CF.ind.depth) CF.redraw();
        }).catch(function () {
            if (seq !== self.seq || (!self.users && !self.lingerT)) return;
            // offline, or refused for good (451 in a blocked region): every 3 s forever kept the radio awake for nothing.
            // 3 s, 6 s, 12 s ... up to a minute; the socket coming back asks again at once (hook below).
            var wait = Math.min(60000, 3000 * Math.pow(2, Math.min(5, self.fails++)));
            clearTimeout(self.retryT);
            self.retryT = setTimeout(function () { self.retryT = 0; if (seq === self.seq && (self.users || self.lingerT)) self.snapshot(); }, wait);
        });
    },
    resync: function () {
        if (this.syncing) return;
        this.syncing = true; this.buf = [];
        var self = this, seq = this.seq, wait = Math.max(0, 1500 - (Date.now() - this.snapAt));   // never hammer the REST endpoint
        clearTimeout(this.retryT);
        this.retryT = setTimeout(function () { self.retryT = 0; if (seq === self.seq && (self.users || self.lingerT)) self.snapshot(); }, wait);
    },
    onDiff: function (d) {
        if (!d || d.s !== this.sym) return;
        if (this.syncing) { this.buf.push(d); if (this.buf.length > 600) this.buf.shift(); return; }
        if (d.u < this.lastU) return;                                        // already contained in what we have
        if (this.first) { if (!diffFollows(d, this.lastU)) { this.resync(); return; } this.first = false; }
        else if (d.pu !== this.lastU) { this.resync(); return; }
        applyDiff(this.bids, this.asks, d); this.lastU = d.u;
        this.afterApply(d);
    },
    afterApply: function (d) {
        // Incremental best bid/ask update (O(1) on >95% of diffs). When a diff removed the best level of one side, only
        // that side is scanned again: both maps (a thousand levels or more each) used to be walked whenever either moved.
        if (this.best) {
            var bb = this.best.bid, ba = this.best.ask, scanB = false, scanA = false, i, p, q;
            for (i = 0; i < d.b.length; i++) {
                p = +d.b[i][0]; q = +d.b[i][1];
                if (q > 0) { if (p > bb) bb = p; } else if (p === bb) scanB = true;
            }
            for (i = 0; i < d.a.length; i++) {
                p = +d.a[i][0]; q = +d.a[i][1];
                if (q > 0) { if (p < ba) ba = p; } else if (p === ba) scanA = true;
            }
            if (scanB) { bb = -Infinity; this.bids.forEach(function (q2, p2) { if (p2 > bb) bb = p2; }); }
            if (scanA) { ba = Infinity; this.asks.forEach(function (q2, p2) { if (p2 < ba) ba = p2; }); }
            this.best = isFinite(bb) && isFinite(ba) ? { bid: bb, ask: ba } : null;
        }
        this.ver++;
        var q = this.quotes();
        if (q && q.bid >= q.ask) {                                           // crossed book: drop the stale side, never draw it
            var hiBid = -Infinity, loAsk = Infinity, self = this;
            d.b.forEach(function (l) { if (+l[1] > 0 && +l[0] > hiBid) hiBid = +l[0]; });
            d.a.forEach(function (l) { if (+l[1] > 0 && +l[0] < loAsk) loAsk = +l[0]; });
            this.asks.forEach(function (qty, p) { if (p <= hiBid) self.asks.delete(p); });
            this.bids.forEach(function (qty, p) { if (p >= loAsk) self.bids.delete(p); });
            this.best = null; q = this.quotes();
            if (!q || q.bid >= q.ask) { this.resync(); return; }
        }
        var now = Date.now();
        if (now - this.pruneT > 10000) { this.pruneT = now; this.prune(); }
        if (CF.ind.depth && !this.redrawT && !(typeof document !== 'undefined' && document.hidden) && (!CF.active || CF.active())) {
            var self2 = this;
            this.redrawT = setTimeout(function () { self2.redrawT = 0; if (CF.ind.depth && !(typeof document !== 'undefined' && document.hidden) && (!CF.active || CF.active())) CF.redraw(); }, 1000);
        }
    },
    // best bid / best ask, cached until the next update
    quotes: function () {
        if (this.best) return this.best;
        var b = -Infinity, a = Infinity;
        this.bids.forEach(function (q, p) { if (p > b) b = p; });
        this.asks.forEach(function (q, p) { if (p < a) a = p; });
        return (this.best = isFinite(b) && isFinite(a) ? { bid: b, ask: a } : null);
    },
    mid: function () { var q = this.quotes(); return q ? (q.bid + q.ask) / 2 : 0; },
    prune: function () {                                                       // keep the book bounded: ±12 % around the mid price (the heatmap reaches ±10 %)
        var m = this.mid(); if (!m) return; var lo = m * 0.88, hi = m * 1.12, self = this;
        this.bids.forEach(function (q, p) { if (p < lo) self.bids.delete(p); });
        this.asks.forEach(function (q, p) { if (p > hi) self.asks.delete(p); });
        XB.prune(lo, hi);
    }
};
// A book kept for a moment when the chart left the screen: Book.stop only lets it go at once when the chart is already
// off screen, so a switch of interval just before leaving the app kept it, and with it the Bybit and OKX book sockets
// (XB) that only its next user or the end of the moment close. In the app the WebView's timers stop in the background,
// so that moment did not end until the app came back: the OKX book (which needs no ping) streamed all that time.
if (CF.onActive) CF.onActive(function (on) { if (!on && !Book.users && Book.lingerT) Book.teardown(); });
streams.pub.hooks.push(function () {                                          // socket re-opened → rebuild quietly
    if (!Book.users) return;
    if (Book.retryT) { clearTimeout(Book.retryT); Book.retryT = 0; Book.fails = 0; Book.snapshot(); }   // was waiting out failures
    else Book.resync();
});

// ---- other exchanges' books -------------------------------------------------------------------------------------------
// Bybit (1000 levels) and OKX (400 levels) books of the same perpetual, in Binance price / coin units. Added to the depth
// bars, the walls, the heatmap and the ±% totals when "합산" is on: one exchange shows only part of the liquidity that
// actually stops a move (BTC: Binance has a bit under half of it).
var XB = { sym: null, books: {}, conns: {}, st: {}, ver: 0 };
function xbBook(id) { var b = XB.books[id]; if (!b) b = XB.books[id] = { bids: new Map(), asks: new Map(), ok: false }; return b; }
function xbApply(map, rows, pm, qm) {
    if (!rows) return;
    for (var i = 0; i < rows.length; i++) { var p = +rows[i][0] * pm, q = +rows[i][1] * qm; if (!(q > 0)) map.delete(p); else map.set(p, q); }
}
// a book far from Binance's price is another coin under the same name (or broken): drop that exchange
function xbSane(id, b) {
    var m = Book.mid(); if (!m) return true;
    var bb = -Infinity, aa = Infinity;
    b.bids.forEach(function (q, p) { if (p > bb) bb = p; }); b.asks.forEach(function (q, p) { if (p < aa) aa = p; });
    if (!isFinite(bb) || !isFinite(aa) || Math.abs((bb + aa) / 2 / m - 1) <= 0.01) return true;
    XB.st[id] = 'mismatch'; b.ok = false; var c = XB.conns[id]; if (c) c.close(); delete XB.conns[id];
    return false;
}
function xbChanged() {
    XB.ver++;
    if (CF.ind.depth && !Book.redrawT && !XB.redrawT && !(typeof document !== 'undefined' && document.hidden) && (!CF.active || CF.active())) {
        XB.redrawT = setTimeout(function () { XB.redrawT = 0; if (CF.ind.depth && !(typeof document !== 'undefined' && document.hidden) && (!CF.active || CF.active())) CF.redraw(); }, 1000);
    }
}
var XB_FEEDS = {
    by: function (sym) {
        var b = xbBook('by'), depth = 1000, n = 0;
        var sub = xHub.by.sub('orderbook.' + depth + '.' + sym, function (m) {
            if (!m.data) return;
            var d = m.data;
            if (m.type === 'snapshot' || d.u === 1) { b.bids = new Map(); b.asks = new Map(); }
            xbApply(b.bids, d.b, 1, 1); xbApply(b.asks, d.a, 1, 1);
            b.ok = true; XB.st.by = 'live';
            if (++n % 50 === 1 && !xbSane('by', b)) return;
            xbChanged();
        }, function (st) { XB.st.by = st; b.ok = false; }, function () {
            if (depth === 1000) { depth = 200; sub.resub('orderbook.200.' + sym, true); }
            else { XB.st.by = 'none'; sub.close(); }
        });
        return sub;
    },
    ok: function (sym) {
        var sp = liqSplit(sym); if (!sp) return null;
        var inst = sp.base + '-USDT-SWAP', b = xbBook('ok'), sub = null, dead = false, seq = null, n = 0, resync = false;
        okxCt(inst).then(function (ct) {
            if (dead) return;
            if (!(ct > 0)) { XB.st.ok = 'none'; return; }
            sub = xHub.ok.sub({ channel: 'books', instId: inst }, function (m) {
                if (!Array.isArray(m.data) || !m.data[0]) return;
                var r = m.data[0];
                if (m.action === 'snapshot') { b.bids = new Map(); b.asks = new Map(); resync = false; }
                else if (resync) return;                                                       // waiting for the fresh snapshot
                else if (seq == null || r.prevSeqId !== seq) {                                  // missed an update: start over
                    b.ok = false; seq = null; resync = true;
                    sub.resub();
                    return;
                }
                seq = r.seqId;
                xbApply(b.bids, r.bids, sp.mult, ct / sp.mult); xbApply(b.asks, r.asks, sp.mult, ct / sp.mult);
                b.ok = true; XB.st.ok = 'live';
                if (++n % 50 === 1 && !xbSane('ok', b)) return;
                xbChanged();
            }, function (st) { XB.st.ok = st; seq = null; resync = false; b.ok = false; }, function () {
                XB.st.ok = 'none'; if (sub) sub.close();
            });
        });
        return { close: function () { dead = true; if (sub) sub.close(); } };
    }
};
// OKX's full book (up to 5000 levels a side, REST every 20 s) for the heatmap's far prices: Binance and the live books
// above give only the nearest 1000 / 400 levels, so a wide heatmap was empty away from the price. Only levels outside
// the live OKX book are used (see eachLevel), so nothing is counted twice.
XB_FEEDS.okd = function (sym) {
    var sp = liqSplit(sym); if (!sp) return null;
    var inst = sp.base + '-USDT-SWAP', b = xbBook('okd'), dead = false, timer = 0, ct = 0;
    function poll() {
        if (dead) return;
        if (!document.hidden && CF.active()) {
            getJson('https://www.okx.com/api/v5/market/books-full?instId=' + inst + '&sz=5000').then(function (j) {
                var r = j && j.data && j.data[0]; if (dead || !r) return;
                b.bids = new Map(); b.asks = new Map();
                xbApply(b.bids, r.bids, sp.mult, ct / sp.mult); xbApply(b.asks, r.asks, sp.mult, ct / sp.mult);
                b.ok = true; XB.st.okd = 'live';
                if (xbSane('okd', b)) xbChanged();
            }).catch(function () { /* next poll */ });
        }
        timer = setTimeout(poll, 20000);
    }
    okxCt(inst).then(function (c) {
        if (dead) return;
        ct = c;
        if (!(ct > 0)) { XB.st.okd = 'none'; return; }
        poll();
    });
    return { close: function () { dead = true; clearTimeout(timer); } };
};
XB.sync = function () {
    // Only connect cross-exchange books when depth or heat actually uses them (dom only reads Binance book)
    // a book kept for a moment (Book.stop) keeps the other exchanges' books as they are: its next user, or the end of
    // the moment (XB.stop), settles them
    if (!Book.users && Book.lingerT) return;
    var want = Book.users > 0 && ((CF.ind.depth || CF.ind.heat) && !!CF.S('depth').xex || heatDeep()), sym = CF.symbol();
    if (!want || XB.sym !== sym) XB.stop();
    if (!want) return;
    XB.sym = sym;
    var needX = (CF.ind.depth || CF.ind.heat) && !!CF.S('depth').xex;
    var feeds = { by: needX, ok: needX, okd: heatDeep() };
    Object.keys(XB.conns).forEach(function (id) { if (!feeds[id]) { try { XB.conns[id].close(); } catch (e) { /* ignore */ } delete XB.conns[id]; delete XB.books[id]; delete XB.st[id]; XB.ver++; } });
    Object.keys(XB_FEEDS).forEach(function (id) {
        if (!feeds[id]) return;
        if (XB.conns[id] || XB.st[id] === 'none' || XB.st[id] === 'mismatch') return;
        XB.st[id] = 'wait'; var c = XB_FEEDS[id](sym);
        if (c) XB.conns[id] = c; else XB.st[id] = 'none';
    });
};
XB.stop = function () {
    clearTimeout(XB.redrawT); XB.redrawT = 0;
    Object.keys(XB.conns).forEach(function (id) { try { XB.conns[id].close(); } catch (e) { /* ignore */ } });
    XB.conns = {}; XB.books = {}; XB.st = {}; XB.sym = null; XB.ver++;
};
XB.prune = function (lo, hi) {
    Object.keys(XB.books).forEach(function (id) {
        var b = XB.books[id];
        b.bids.forEach(function (q, p) { if (p < lo) b.bids.delete(p); });
        b.asks.forEach(function (q, p) { if (p > hi) b.asks.delete(p); });
    });
};
XB.names = function () {
    var out = ['Binance'];
    Object.keys(XB.books).forEach(function (id) { if (XB.books[id].ok && id !== 'okd') out.push(id === 'by' ? 'Bybit' : 'OKX'); });
    return out.join('+');
};
// every resting level: Binance's book plus the other exchanges' when they are on. fn(price, qty, isBid)
// the deep OKX book only adds prices beyond every live book (Binance's own, and OKX's when it is on)
function bookSpan() {
    var v = bookVer(); if (XB.span && XB.span.v === v) return XB.span;
    var lo = Infinity, hi = -Infinity, ok = XB.books.ok;
    Book.bids.forEach(function (q, p) { if (p < lo) lo = p; }); Book.asks.forEach(function (q, p) { if (p > hi) hi = p; });
    if (ok && ok.ok) { ok.bids.forEach(function (q, p) { if (p < lo) lo = p; }); ok.asks.forEach(function (q, p) { if (p > hi) hi = p; }); }
    return (XB.span = { v: v, lo: lo, hi: hi });
}
function eachLevel(fn) {
    Book.bids.forEach(function (q, p) { fn(p, q, true); });
    Book.asks.forEach(function (q, p) { fn(p, q, false); });
    var ids = Object.keys(XB.books), sp = XB.books.okd ? bookSpan() : null, lo = sp ? sp.lo : 0, hi = sp ? sp.hi : 0;
    ids.forEach(function (id) {
        var b = XB.books[id]; if (!b.ok) return;
        if (id === 'okd') {
            b.bids.forEach(function (q, p) { if (p < lo) fn(p, q, true); });
            b.asks.forEach(function (q, p) { if (p > hi) fn(p, q, false); });
            return;
        }
        b.bids.forEach(function (q, p) { fn(p, q, true); });
        b.asks.forEach(function (q, p) { fn(p, q, false); });
    });
}
function bookVer() { return Book.ver + ':' + XB.ver; }

// ---- walls & depth profile -------------------------------------------------------------------------------------------
// Bars: resting liquidity per price row on the right edge, binned on a fixed price grid so they do not slide while the
// chart moves. Walls: price zones (a fixed share of the price, like the paid order-book tools group them) whose resting
// liquidity stands far above the rest. A single tick undercounts a wall: big orders are spread over neighbouring
// prices. Each wall has to persist before it is shown and stays a moment after it fades, so book churn does not blink.
var walls = { map: new Map(), t: 0, step: 0 }, depthView = { max: 1, t: 0 };
var WALL_GROUP = { fine: 0.0002, auto: 0.0005, wide: 0.001, tick: 0 };
function niceStep(raw) {
    if (!(raw > 0)) return 1;
    var e = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), m = raw / e;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e;
}
function updateWalls(cfg) {
    var now = Date.now(), ver = bookVer(); if (now - walls.t < 400 || (walls.ver === ver && now - walls.t < 1500)) return;
    walls.t = now; walls.ver = ver;
    var q = Book.quotes(); if (!q) return;
    var f = WALL_GROUP[cfg.group] != null ? WALL_GROUP[cfg.group] : WALL_GROUP.auto;
    var step = f ? niceStep((q.bid + q.ask) / 2 * f) : 0;
    if (step !== walls.step) { walls.map.clear(); walls.step = step; }
    // zone key -> { v: liquidity, p: price of its biggest level (where the wall really sits), i: its zone index }.
    // Keys are numbers (a string per book level, thousands on every update, was most of this function's time): the zone
    // index (or the price itself on the tick grid) for a sell zone, -index - 1 for a buy zone, so the two never meet.
    var zones = new Map();
    eachLevel(function (p, qty, bid) {
        if (bid ? p > q.bid : p < q.ask) return;
        var i = step ? Math.floor(p / step) : p, k = bid ? -i - 1 : i, v = p * qty, z = zones.get(k);
        if (!z) zones.set(k, z = { v: 0, top: 0, p: p, bid: bid, i: i });
        z.v += v; if (v > z.top) { z.top = v; z.p = p; }
    });
    if (!zones.size) return;
    var thr = cfg.minWall;
    if (!step) {
        var vals = []; zones.forEach(function (z) { vals.push(z.v); }); vals.sort(function (a, b) { return a - b; });
        thr = Math.max(thr, vals[Math.floor(vals.length * 0.992)] || 0);
    }
    // Zones: a wall has to stand out from the zones around it (≥ 2× their median, on its own side of the market). The
    // band right at the price is always the thickest, so a plain "biggest zones" pick only ever showed that band.
    // The snapshots only reach so far (Binance 1000 levels: BTC about ±0.5 %); past that, only levels that changed since
    // are known. Inside the covered run (from the touch out to the first gap of 5 empty zones) empty means empty;
    // outside it a known level is a lone big order, a wall when it is at least the typical covered zone.
    var bIdx = step ? Math.floor(q.bid / step) : 0, aIdx = step ? Math.floor(q.ask / step) : 0;
    function zoneAt(bid, i) { return zones.get(bid ? -i - 1 : i); }
    function run(bid, from, dir) {
        var i = from, gap = 0, last = from, vs = [];
        while (gap < 5 && Math.abs(i - from) < 2000) { var o = zoneAt(bid, i); if (o) { gap = 0; last = i; vs.push(o.v); } else gap++; i += dir; }
        vs.sort(function (a, b) { return a - b; });
        return { end: last, med: vs.length ? vs[vs.length >> 1] : 0 };
    }
    var cov = step ? { b: run(true, bIdx, -1), a: run(false, aIdx, 1) } : null;
    function prominent(z) {
        if (!step) return true;
        var i = z.i, c = z.bid ? cov.b : cov.a, lo = z.bid ? c.end : aIdx, hi = z.bid ? bIdx : c.end;
        if (i < lo || i > hi) return z.v >= Math.max(cfg.minWall, c.med);
        var arr = [];
        for (var j = i - 8; j <= i + 8; j++) { if (j === i || j < lo || j > hi) continue; var o = zoneAt(z.bid, j); arr.push(o ? o.v : 0); }
        if (arr.length < 4) return false;
        arr.sort(function (a, b) { return a - b; });
        return z.v >= 2 * Math.max(arr[arr.length >> 1], 1);
    }
    zones.forEach(function (z, k) {
        if (z.v < thr || !prominent(z)) return;
        var st = walls.map.get(k);
        if (st) { st.v = z.v; st.p = z.p; st.seen = now; }
        else walls.map.set(k, { p: z.p, v: z.v, v0: z.v, bid: z.bid, seen: now, born: now, shown: false });
    });
    walls.map.forEach(function (st, k) {
        if (st.seen === now) return;
        var z = zones.get(k), v = z ? z.v : 0;
        if (v >= Math.max(thr, st.v0 * 0.6)) { st.v = v; st.seen = now; }               // shrank a bit, still a wall
        else if (now - st.seen > 1500) walls.map.delete(k);                               // gone for good
        else st.v = v;
    });
}
// 0: left out, 1: competes for a slot, 2: too new to trust yet
function wallState(st, q, last, now, pBot, pTop) {
    if (st.v <= 0) return 0;
    if (now - st.born < 1200) return 2;                                                   // flashing orders are ignored
    if (st.p < pBot || st.p > pTop) return 0;                                             // only walls inside the view compete for the slots
    // a wall always belongs to its own side of the market: buy walls under the price, sell walls above it
    if (st.bid && (st.p > q.bid || (last && st.p > last * 1.0002))) return 0;
    if (!st.bid && (st.p < q.ask || (last && st.p < last * 0.9998))) return 0;
    return 1;
}
function visibleWalls(cfg, pBot, pTop, h) {
    var q = Book.quotes(), last = lastPrice(), now = Date.now();
    if (!q || !cfg.walls) return [];
    // A price tick changes the pick only when it moves a wall to the wrong side of the price: the walls that compete are
    // checked again (cheap), and only a different set ranks and places them again (it did so on every tick).
    var ck = walls.ver + '|' + pBot + '|' + pTop + '|' + cfg.walls + '|' + (cfg.font || 11) + '|' + (h || 0) + '|' + (CF.S && CF.S('chart') ? CF.S('chart').scale : ''), vc = walls.visCache;
    if (vc && vc.k === ck && (!vc.young || now < vc.exp)) {
        var j = 0, same = true;
        walls.map.forEach(function (st) { if (same && wallState(st, q, last, now, pBot, pTop) === 1 && vc.cand[j++] !== st) same = false; });
        if (same && j === vc.cand.length) return vc.top;
    }
    var out = [], young = false;
    walls.map.forEach(function (st) {
        var r = wallState(st, q, last, now, pBot, pTop);
        if (r === 2) young = true; else if (r === 1) out.push(st);
    });
    var cand = out.slice();
    var score = function (a, b) { return b.v * (b.shown ? 1.3 : 1) - a.v * (a.shown ? 1.3 : 1); };
    var maxV = 0;
    out.forEach(function (s) { if (s.v > maxV) maxV = s.v; });
    // Data-faithful selection: guarantee at most 1 anchor per side ONLY if >= 20% of global max, then rank strictly by true size
    var bids = out.filter(function (s) { return s.bid; }).sort(score);
    var asks = out.filter(function (s) { return !s.bid; }).sort(score);
    var top = [], gapPx = (cfg.font || 11) + 7;
    function tryPick(st) {
        if (!st || top.length >= cfg.walls || top.indexOf(st) >= 0) return false;
        var y = CF.yOf(st.p);
        if (y == null || top.some(function (t) { return Math.abs(t.y - y) < gapPx; })) return false;
        st.y = y; top.push(st); return true;
    }
    if (bids.length && bids[0].v >= maxV * 0.20) tryPick(bids[0]);
    if (asks.length && asks[0].v >= maxV * 0.20) tryPick(asks[0]);
    out.sort(score).forEach(function (st) { tryPick(st); });
    walls.map.forEach(function (st) { st.shown = false; st.top = false; st.rank = 3; });
    // True magnitude 3-tier hierarchy (relative to global maxV, never artificially inflating a weak side)
    top.forEach(function (st) {
        st.shown = true;
        var r = maxV > 0 ? st.v / maxV : 0;
        st.rank = r >= 0.60 ? 1 : r >= 0.28 ? 2 : 3;
        st.top = st.rank === 1;
    });
    top.sort(function (a, b) { return a.y - b.y; });
    walls.visCache = { k: ck, cand: cand, top: top, young: young, exp: now + 400 };
    return top;
}
function paintDepth(ctx, w, h, phase) {
    if (phase === 'labels') {
        var fr = depthView.frame;
        if (!fr || fr.w !== w || fr.h !== h) return;
        var cfgL = fr.cfg, listL = fr.list, refL = fr.ref, maxWL = fr.maxW, LL = fr.L, upCL = fr.upC, dnCL = fr.dnC;
        var othD = CF.sideBars ? CF.sideBars(w, 'depth') : { l: 0, r: 0 }, edgeD = LL ? othD.l : othD.r;
        var lastL = lastPrice(), lastLabelY = -99, size = cfgL.font || 11, atWall = cfgL.lpos !== 'beside';
        var bidL = fr.bins.bid, askL = fr.bins.ask, stepL = fr.step, i0L = fr.i0, nL = fr.n;
        listL.forEach(function (wl) {
            var y = wl.y != null ? wl.y : CF.yOf(wl.p); if (y == null || y < 4 || y > h - 4) return;
            var col = wl.bid ? upCL : dnCL, rk = wl.rank || (wl.top ? 1 : 2);
            var lenW = Math.max(6, Math.min(1, wl.v / refL) * maxWL), near = lenW;
            if (!atWall && cfgL.bars) {
                var pa = CF.priceAt(y - size / 2 - 2), pb = CF.priceAt(y + size / 2 + 2);
                if (pa != null && pb != null) for (var kk = Math.max(0, Math.floor(pb / stepL) - i0L); kk <= Math.min(nL - 1, Math.floor(pa / stepL) - i0L); kk++) {
                    var bv = Math.max(bidL[kk], askL[kk]); if (bv > 0) near = Math.max(near, Math.min(1, bv / refL) * maxWL);
                }
            }
            var reach = atWall ? lenW : near;
            var xr = LL ? Math.max(reach + 4, edgeD) : Math.min(w - reach - 4, w - edgeD), xl = xr;
            if (cfgL.labels && Math.abs(y - lastLabelY) >= size + 3) {
                var dist = lastL ? (wl.p / lastL - 1) * 100 : 0, amt = fmtAmt(wl.v), pct = (dist >= 0 ? '+' : '') + dist.toFixed(1) + '%';
                var text = cfgL.lstyle === 'full' ? (wl.bid ? '매수벽 ' : '매도벽 ') + fmtUsd(wl.v) + ' · ' + CF.fmtPrice(wl.p) + ' (' + pct + ')'
                    : cfgL.lstyle === 'dist' ? amt + ' ' + pct : amt;
                var tSize = rk === 1 ? size : rk === 2 ? Math.max(8, size - 1) : Math.max(8, size - 1.5);
                var tWeight = rk === 1 ? '700' : '600';
                ctx.globalAlpha = rk === 1 ? 0.96 : rk === 2 ? 0.76 : 0.58;
                var tw = tag(ctx, text, xr, y, col, LL ? 'left' : 'right', tSize, tWeight, w);
                ctx.globalAlpha = 1;
                if (tw) {
                    lastLabelY = y;
                    var twPx = typeof tw === 'number' ? tw : ctx.measureText(text).width;
                    xl = LL ? xr + twPx + 6 : xr - twPx - 6;
                }
            }
            if (cfgL.lines !== 'off' && rk <= 2 && (LL ? xl < w - 8 : xl > 8)) {
                var span = w * (cfgL.lines === 'long' ? 0.38 : cfgL.lines === 'full' ? 1 : (rk === 1 ? 0.10 : 0.06));
                var x2 = LL ? Math.min(w, xl + span) : Math.max(0, xl - span), yS = Math.round(y) + 0.5;
                var dg = ctx.createLinearGradient(xl, 0, x2, 0);
                dg.addColorStop(0, CF.hexA(col, rk === 1 ? 0.60 : 0.28));
                dg.addColorStop(1, CF.hexA(col, rk === 1 ? 0.06 : 0.03));
                ctx.strokeStyle = dg; ctx.lineWidth = rk === 1 ? 1.3 : 1; ctx.setLineDash([4, 4]);
                ctx.beginPath(); ctx.moveTo(xl, yS); ctx.lineTo(x2, yS); ctx.stroke(); ctx.setLineDash([]);
            }
        });
        return;
    }
    depthView.frame = null;
    if (CF.sideDrew) CF.sideDrew('depth', 0);                         // the strip this paint draws (chart.js sideBars)
    if (!Book.has) return;
    var q = Book.quotes(); if (!q) return;
    var cfg = CF.S('depth'), pTop = CF.priceAt(0), pBot = CF.priceAt(h);
    if (pTop == null || pBot == null || !(pTop > pBot)) return;
    updateWalls(cfg);
    var maxW = w * cfg.barW / 100, upC = UP(), dnC = DOWN(), len, k, L = cfg.side === 'left', drewAny = false;
    var bx = function (len) { return L ? 0 : w - len; };              // bars grow in from the chosen edge
    var step = niceStep((pTop - pBot) / Math.max(4, h / cfg.rowPx));
    var i0 = Math.floor(pBot / step), n = Math.floor(pTop / step) - i0 + 1;
    if (n < 1 || n > 800) return;
    var geoKey = step + '|' + i0 + '|' + n, key = bookVer() + '|' + geoKey, bins = depthView.bins, nowMs = Date.now();
    // Instant rebuild on pan/zoom (geoKey changed); throttle live book diffs to 400ms
    if (!bins || bins.geoKey !== geoKey || (bins.key !== key && nowMs - (bins.at || 0) >= 400)) {
        var bid = new Float64Array(n), ask = new Float64Array(n), idx;
        eachLevel(function (p, qty, isBid) {
            idx = (isBid ? Math.ceil(p / step - 1e-9) - 1 : Math.floor(p / step + 1e-9)) - i0;
            if (idx >= 0 && idx < n) (isBid ? bid : ask)[idx] += p * qty;
        });
        // scale reference: a handful of huge orders must not flatten everything else
        var nz = [], m0 = 0;
        for (k = 0; k < n; k++) { if (bid[k] > 0) nz.push(bid[k]); if (ask[k] > 0) nz.push(ask[k]); }
        nz.sort(function (a, b) { return a - b; });
        if (nz.length) m0 = Math.min(nz[nz.length - 1], nz[Math.floor(nz.length * 0.9)] * 2.5);
        bins = depthView.bins = { key: key, geoKey: geoKey, at: nowMs, bid: bid, ask: ask, mx: m0, step: step, i0: i0, n: n };
    }
    var bid = bins.bid, ask = bins.ask, mx = bins.mx;
    var now = Date.now(), dt = depthView.t ? now - depthView.t : 0; depthView.t = now;
    depthView.max = Math.max(mx, depthView.max * Math.pow(0.5, dt / 4000), 1);
    var ref = depthView.max;
    if (cfg.bars) {
        // thin lines with air between them, where 매물대 is solid blocks: the two were told apart by colour alone, and not even
        // by that with 매물대 split into buys and sells. Thinner, so darker, for the same weight on the chart.
        var gx0 = L ? 0 : w, gx1 = L ? maxW : w - maxW, op = Math.min(0.95, cfg.opacity / 100 * 1.7);
        var gk = gx0 + '|' + gx1 + '|' + upC + '|' + dnC + '|' + op.toFixed(3);
        if (!depthView.gr || depthView.gr.k !== gk || depthView.gr.ctx !== ctx) {
            var gb = ctx.createLinearGradient(gx0, 0, gx1, 0);
            gb.addColorStop(0, CF.hexA(upC, op * 0.45)); gb.addColorStop(1, CF.hexA(upC, op));
            var ga = ctx.createLinearGradient(gx0, 0, gx1, 0);
            ga.addColorStop(0, CF.hexA(dnC, op * 0.45)); ga.addColorStop(1, CF.hexA(dnC, op));
            depthView.gr = { k: gk, ctx: ctx, bid: gb, ask: ga };
        }
        var row = function (len, a, b) { var t = Math.max(1, Math.round((b - a) * 0.3)); ctx.fillRect(bx(len), Math.round((a + b - t) / 2), len, t); };
        ctx.fillStyle = depthView.gr.bid;
        for (k = 0; k < n; k++) {
            if (!(bid[k] > 0)) continue;
            var lo = (i0 + k) * step, hi = Math.min(lo + step, q.bid);          // a row can never reach above the best bid
            if (hi <= lo) continue;
            var y1 = CF.yOf(hi), y2 = CF.yOf(lo); if (y1 == null || y2 == null) continue;
            len = Math.max(1.5, Math.min(1, bid[k] / ref) * maxW); drewAny = true;
            ctx.globalAlpha = L && CF.legendHit && CF.legendHit(0, y1, len, y2) ? 0.25 : 1; row(len, y1, y2);
        }
        ctx.fillStyle = depthView.gr.ask;
        for (k = 0; k < n; k++) {
            if (!(ask[k] > 0)) continue;
            var lo2 = Math.max((i0 + k) * step, q.ask), hi2 = (i0 + k) * step + step;   // ... nor below the best ask
            if (hi2 <= lo2) continue;
            var ya = CF.yOf(hi2), yb = CF.yOf(lo2); if (ya == null || yb == null) continue;
            len = Math.max(1.5, Math.min(1, ask[k] / ref) * maxW); drewAny = true;
            ctx.globalAlpha = L && CF.legendHit && CF.legendHit(0, ya, len, yb) ? 0.25 : 1; row(len, ya, yb);
        }
    }
    ctx.globalAlpha = 1;
    var list = visibleWalls(cfg, pBot, pTop, h);
    var tipA = CF.C.light ? 0.22 : 0.52;
    list.forEach(function (wl) {
        var y = wl.y != null ? wl.y : CF.yOf(wl.p); if (y == null || y < 4 || y > h - 4) return;
        drewAny = true;
        var col = wl.bid ? upC : dnC, rk = wl.rank || (wl.top ? 1 : 2);
        var thick = rk === 1 ? 3.5 : rk === 2 ? 2.5 : 2;
        var yTop = Math.round(y - thick / 2);
        len = Math.max(6, Math.min(1, wl.v / ref) * maxW);
        var xBar = bx(len);
        if (rk === 1) {
            ctx.fillStyle = CF.hexA(col, 0.16);
            ctx.fillRect(xBar, yTop - 2, len, thick + 4);
        }
        ctx.fillStyle = CF.hexA(col, rk === 1 ? 0.96 : rk === 2 ? 0.78 : 0.58); ctx.fillRect(xBar, yTop, len, thick);     // the wall itself, drawn solid
        if (rk === 1) {
            ctx.fillStyle = CF.hexA(CF.C.inkHi, tipA);                  // the bright tip (white was a gap on light themes)
            ctx.fillRect(L ? xBar + len - 1.5 : xBar, yTop, 1.5, thick);
        }
    });
    if (drewAny && CF.sideDrew) CF.sideDrew('depth', maxW);
    depthView.frame = { w: w, h: h, cfg: cfg, list: list, ref: ref, maxW: maxW, L: L, upC: upC, dnC: dnC, bins: bins, step: step, i0: i0, n: n };
    if (phase == null) paintDepth(ctx, w, h, 'labels');
}
// resting liquidity within ±pct of the market, both sides (cached for a second: the legend asks on every tick)
var bandCache = { t: 0, ver: null, sym: '', v: null };
function bookBands() {
    if (!Book.has || Book.sym !== CF.symbol()) return null;                  // a book kept a moment after a coin switch is the last coin's
    var now = Date.now(), ver = bookVer();
    if (bandCache.v && bandCache.sym === Book.sym && (bandCache.ver === ver || now - bandCache.t < 1000)) return bandCache.v;
    var q = Book.quotes(); if (!q) return null;
    var mid = (q.bid + q.ask) / 2, pcts = [0.005, 0.01, 0.02], out = pcts.map(function (p) { return { pct: p, b: 0, a: 0 }; });
    eachLevel(function (p, qty, bid) {
        var d = Math.abs(p / mid - 1), v = p * qty;
        if (bid ? p > q.bid : p < q.ask) return;
        for (var i = 0; i < out.length; i++) if (d <= out[i].pct) { if (bid) out[i].b += v; else out[i].a += v; }
    });
    bandCache = { t: now, ver: ver, sym: Book.sym, v: out };
    return out;
}
var depthOffB = null, depthOffT = null;
CF.registerFeature('depth', {
    legend: function () {
        var cfg = CF.S('depth'); if (!cfg.summary) return '';
        var bands = bookBands(); if (!bands) return '<span style="color:' + CF.C.muted + '">호가 불러오는 중…</span>';
        // one short line: bid / ask within ±0.5 % and ±2 % (green / red say which is which), who leads near the price.
        // The three-band version with words and exchange names wrapped onto two lines over the candles on a phone.
        var h = bands.filter(function (x, i) { return i !== 1; }).map(function (x, i) {
            var tot = x.a + x.b, share = tot ? x.b / tot : 0.5, buy = share >= 0.5;
            return '<span style="color:' + CF.C.inkDim + '">±' + (x.pct * 100) + '%</span> <span style="color:' + UP() + '">' + fmtAmt(x.b) + '</span>/<span style="color:' + DOWN() + '">' + fmtAmt(x.a) + '</span>' +
                (i === 0 ? ' <b style="color:' + (buy ? UP() : DOWN()) + '">' + (buy ? '매수' : '매도') + ' ' + Math.round(Math.max(share, 1 - share) * 100) + '%</b>' : '');
        }).join(' · ');
        var hp = CF.crossPrice && CF.crossPrice(), bns = depthView.bins, hov = '';
        if (hp != null && bns && bns.step > 0) {
            var hj = Math.floor(hp / bns.step) - bns.i0;
            if (hj >= 0 && hj < bns.n) {
                var bv = bns.bid[hj] || 0, av = bns.ask[hj] || 0;
                if (bv > 0 || av > 0) hov = ' · <span style="color:' + (bv >= av ? UP() : DOWN()) + '">' + fmtAmt(bv >= av ? bv : av) + '</span>';
            }
        }
        var names = XB.names();
        return h + hov + (names.indexOf('+') < 0 && cfg.xex ? ' <span style="color:' + CF.C.muted + '">· ' + names + '만</span>' : '');
    },
    // walls.t / ver from the last run held the first pick back for up to 1.5 s after a quick off / on
    start: function () {
        walls.map.clear(); walls.step = 0; walls.t = 0; walls.ver = null; walls.visCache = null; depthView.max = 1; depthView.t = 0; depthView.bins = null; depthView.frame = null; depthView.gr = null;
        Book.start(); XB.sync();
        depthOffB = CF.layer('bottom', function (ctx, w, h) { paintDepth(ctx, w, h, 'bars'); });
        depthOffT = CF.layer('top', function (ctx, w, h) { paintDepth(ctx, w, h, 'labels'); });
    },
    stop: function () {
        if (depthOffB) { depthOffB(); depthOffB = null; }
        if (depthOffT) { depthOffT(); depthOffT = null; }
        walls.map.clear(); depthView.frame = null; depthView.gr = null; Book.stop(); XB.sync();
        if (CF.sideDrew) CF.sideDrew('depth', 0);
    }
});

// ---- heatmap ------------------------------------------------------------------------------------------------------------
// Every Heat.dt seconds the resting liquidity per price cell is sampled into one pixel column of an off-screen canvas. The canvas
// is stretched over the chart (time → x, price → y), so panning/zooming is a single drawImage call. Raw intensities are
// kept per column, so palette/sensitivity changes recolor the whole history, and a price re-centering keeps it too.
// One column every 10 s whatever the candle interval, kept per coin (not per interval) for 12 hours: it used to take a
// column every interval/30 (2 min on 1h) and start over on every interval switch, so a 1h chart showed only a sliver
// next to the last candle. Binance has no order-book history: the map exists only for the time the chart was open.
var Heat = { COLS: 4320, ROWS: 320, cv: null, cx: null, low: 0, high: 0, step: 0, t0: 0, dt: 10, cols: 0, med: 0, timer: null, off: null, buf: [] };
var HEAT_PAL = {
    fire: [[0.04, 24, 38, 105, 42], [0.28, 16, 118, 196, 105], [0.55, 0, 208, 198, 155], [0.8, 255, 205, 30, 205], [1, 255, 110, 48, 235]],
    violet: [[0.04, 48, 35, 115, 45], [0.3, 98, 52, 185, 115], [0.65, 178, 58, 225, 175], [1, 245, 155, 255, 235]],
    ice: [[0.04, 10, 25, 70, 40], [0.3, 25, 80, 190, 115], [0.6, 0, 185, 230, 170], [1, 235, 250, 255, 235]],
    mono: [[0.04, 255, 255, 255, 16], [1, 255, 255, 255, 215]]
};
// on a light background the palettes that end in white would hide the thickest orders: they end in a deep colour instead
var HEAT_PAL_LIGHT = {
    fire: [[0.04, 70, 110, 200, 60], [0.25, 40, 110, 220, 120], [0.5, 0, 165, 165, 165], [0.75, 235, 160, 0, 200], [1, 220, 40, 30, 235]],
    violet: [[0.04, 130, 125, 215, 55], [0.3, 108, 72, 195, 125], [0.65, 145, 38, 175, 185], [1, 120, 10, 110, 235]],
    ice: [[0.04, 140, 185, 235, 60], [0.3, 60, 130, 220, 130], [0.6, 20, 85, 195, 180], [1, 10, 35, 110, 235]],
    mono: [[0.04, 30, 32, 45, 20], [1, 30, 32, 45, 215]]
};
function heatPal(cfg) { var set = CF.C.light ? HEAT_PAL_LIGHT : HEAT_PAL; return set[cfg.palette] || set.fire; }
function heatInit(mid) {
    Heat.cv = document.createElement('canvas'); Heat.cv.width = Heat.COLS; Heat.cv.height = Heat.ROWS;
    Heat.cx = Heat.cv.getContext('2d');
    Heat.colImg = null;
    Heat.step = mid * heatRange() * 2 / Heat.ROWS; Heat.low = mid - Heat.step * Heat.ROWS / 2; Heat.high = Heat.low + Heat.step * Heat.ROWS;
    Heat.cols = 0; Heat.t0 = 0; Heat.med = 0; Heat.buf = []; Heat.light = CF.C.light;
}
// q: cell liquidity relative to the book's 90th-percentile cell, ×64 (0..255). Only cells well above that (real walls)
// get warm colors; the dense band right around the price no longer saturates the whole map.
function heatRange() { return (+CF.S('heat').range || 3) / 100; }
function heatDeep() { var c = CF.S('heat'); return !!Heat.timer && c.deep && c.range !== '3'; }
// another price range: the old columns are on another grid, so the map starts over (and restores any stored map for the new range)
function heatFree() {
    if (Heat.cv) { Heat.cv.width = 0; Heat.cv.height = 0; }
    Heat.cv = null; Heat.cx = null; Heat.colImg = null;
}
function heatRegrid() {
    heatSave();
    heatFree(); Heat.cols = 0; Heat.buf = []; Heat.savedCols = null;
    Heat.key = heatKey();
    Heat.last = 0;
    heatResume();
}
// the stored map of Heat.key drawn, then sampling goes on. Its own sequence (Heat.lseq): a range change used to take a new
// Heat.seq for its read, which is the running sampler's (heatTick, Heat.wake), and the heatmap stopped for good until the
// feature was started again.
function heatResume() {
    var key = Heat.key, ls = Heat.lseq = (Heat.lseq || 0) + 1;
    Heat.loading = true;
    heatLoad(key).then(function (rec) {
        if (Heat.lseq !== ls || Heat.key !== key || !Heat.timer) return;      // stopped or switched meanwhile
        if (!Heat.cols && heatRestore(rec)) Heat.last = (Heat.t0 + (Heat.cols - 1) * Heat.dt) * 1000;
        Heat.loading = false;
        if (Heat.wake) Heat.wake();
    });
}
function heatSpan(gain) { return 2.3 - 0.17 * gain; }
function heatPixel(q, pal, span, cut, out, o) {
    var floor = 0.35 + ((cut || 0) / 100) * 1.45;
    var t = clamp((q / 64 - floor) / span, 0, 1);
    if (t < 0.06) { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0; return; }
    for (var i = 1; i < pal.length; i++) {
        if (t <= pal[i][0]) {
            var a = pal[i - 1], b = pal[i], f = (t - a[0]) / (b[0] - a[0]);
            out[o] = a[1] + (b[1] - a[1]) * f; out[o + 1] = a[2] + (b[2] - a[2]) * f; out[o + 2] = a[3] + (b[3] - a[3]) * f; out[o + 3] = (a[4] + (b[4] - a[4]) * f) * 0.72;
            return;
        }
    }
    var l = pal[pal.length - 1]; out[o] = l[1]; out[o + 1] = l[2]; out[o + 2] = l[3]; out[o + 3] = l[4] * 0.72;      // never opaque: candles stay readable
}
var heatLutCache = { k: '', rgba: null };
function heatLut(cfg) {
    var cut = cfg.cut || 0, palKey = cfg.palette || 'fire', light = CF.C.light ? 1 : 0;
    var key = light + '|' + palKey + '|' + cfg.gain + '|' + cut;
    if (heatLutCache.k === key && heatLutCache.rgba) return heatLutCache.rgba;
    var pal = heatPal(cfg), span = heatSpan(cfg.gain), rgba = new Uint8ClampedArray(1024), px = [0, 0, 0, 0];
    for (var q = 0; q < 256; q++) {
        heatPixel(q, pal, span, cut, px, 0);
        var o = q << 2;
        rgba[o] = px[0]; rgba[o + 1] = px[1]; rgba[o + 2] = px[2]; rgba[o + 3] = px[3];
    }
    heatLutCache = { k: key, rgba: rgba };
    return rgba;
}
function heatRecolor() {
    if (!Heat.cx || !Heat.buf.length) return;
    var cfg = CF.S('heat'), lut = heatLut(cfg), rows = Heat.ROWS, n = Heat.buf.length;
    var img = Heat.cx.createImageData(n, rows), d = img.data, c, r;
    for (c = 0; c < n; c++) {
        var col = Heat.buf[c];
        for (r = 0; r < rows; r++) {
            var k = col[rows - 1 - r] << 2, o = (r * n + c) << 2;
            d[o] = lut[k]; d[o + 1] = lut[k + 1]; d[o + 2] = lut[k + 2]; d[o + 3] = lut[k + 3];
        }
    }
    Heat.cx.clearRect(0, 0, Heat.COLS, rows);
    Heat.cx.putImageData(img, 0, 0);
    Heat.light = CF.C.light;
}
// price moved towards the edge of the grid: slide the grid (same row size) instead of throwing the history away
function heatRecenter(mid) {
    var d = Math.round((mid - Heat.step * Heat.ROWS / 2 - Heat.low) / Heat.step);
    if (!d) return;
    var R = Heat.ROWS;
    for (var ci = 0; ci < Heat.buf.length; ci++) {
        var col = Heat.buf[ci];
        if (d > 0) {
            if (d < R) { col.copyWithin(0, d, R); col.fill(0, R - d); } else col.fill(0);
        } else {
            var s = -d;
            if (s < R) { col.copyWithin(s, 0, R - s); col.fill(0, 0, s); } else col.fill(0);
        }
    }
    Heat.low += d * Heat.step; Heat.high = Heat.low + Heat.step * Heat.ROWS;
    heatRecolor();
}
function heatSample() {
    if (!Book.has) return false;
    var mid = Book.mid(); if (!mid) return false;
    if (!Heat.cv) heatInit(mid);
    else if (Heat.cols > 0) {
        // columns missed since the last sample (the page away, a restored map): measured from that sample, not from t0 +
        // cols * dt, which falls a little behind on every late timer and in a long session added an empty column for nothing
        var gap = Heat.last > 0 ? Math.floor((Date.now() - Heat.last) / (Heat.dt * 1000)) - 1 : 0;
        if (gap >= Heat.COLS) heatInit(mid);
        else if (gap > 0) {
            for (var gi = 0; gi < gap; gi++) Heat.buf.push(new Uint8Array(Heat.ROWS));
            var drop = Math.max(0, Heat.buf.length - Heat.COLS);
            if (drop) { Heat.buf = Heat.buf.slice(drop); Heat.t0 += drop * Heat.dt; }
            Heat.cols = Heat.buf.length;
            heatRecolor();
        }
    }
    if (mid < Heat.low + (Heat.high - Heat.low) * 0.2 || mid > Heat.high - (Heat.high - Heat.low) * 0.2) heatRecenter(mid);
    var rows = Heat.ROWS, vals = new Float64Array(rows), idx, i;
    function add(q, p) { idx = Math.floor((p - Heat.low) / Heat.step); if (idx >= 0 && idx < rows) vals[idx] += p * q; }
    eachLevel(function (p, q) { add(q, p); });
    // Colors are relative to what is normal for this book: ordinary cells stay transparent, thick resting orders heat up.
    var nz = []; for (i = 0; i < rows; i++) if (vals[i] > 0) nz.push(vals[i]);
    if (nz.length) { nz.sort(function (a, b) { return a - b; }); var ref = nz[Math.floor(nz.length * 0.9)]; Heat.med = Heat.med ? Heat.med * 0.85 + ref * 0.15 : ref; }
    var base = Math.max(Heat.med || 1, 1), col = new Uint8Array(rows);
    for (i = 0; i < rows; i++) col[i] = Math.min(255, Math.round(vals[i] / base * 64));
    var lut = heatLut(CF.S('heat')), img = Heat.colImg || (Heat.colImg = Heat.cx.createImageData(1, rows)), d = img.data;
    for (var r = 0; r < rows; r++) {
        var k = col[rows - 1 - r] << 2, o = r << 2;
        d[o] = lut[k]; d[o + 1] = lut[k + 1]; d[o + 2] = lut[k + 2]; d[o + 3] = lut[k + 3];
    }
    if (Heat.cols >= Heat.COLS) {
        Heat.cx.globalCompositeOperation = 'copy';
        Heat.cx.drawImage(Heat.cv, -1, 0);
        Heat.cx.globalCompositeOperation = 'source-over';
        Heat.t0 += Heat.dt; Heat.buf.shift();
    }       // scroll left by one column without alpha-smearing previous columns
    else { if (Heat.cols === 0) Heat.t0 = Date.now() / 1000; Heat.cols++; }
    Heat.buf.push(col);
    Heat.cx.putImageData(img, Heat.cols - 1, 0);
    CF.redraw();
    return true;
}
// The map's rows are even price steps. On a plain axis they are even pixel steps too and the image is stretched in one go;
// on a log axis they are not, so it is drawn in visible bands of rows precomputed once per frame.
function heatBlit(ctx, sx, sw, dx, dw, y0, y1, logBands) {
    if (!logBands) { ctx.drawImage(Heat.cv, sx, 0, sw, Heat.ROWS, dx, y0, dw, y1 - y0); return; }
    for (var i = 0; i < logBands.length; i++) {
        var b = logBands[i];
        ctx.drawImage(Heat.cv, sx, b.r, sw, b.h, dx, b.yT, dw, b.yB - b.yT);
    }
}
function paintHeat(ctx, w, h) {
    if (!Heat.cv || !Heat.cols) return;
    if (Heat.light !== CF.C.light) { Heat.light = CF.C.light; heatRecolor(); }   // theme switched between light and dark
    var cfg = CF.S('heat');
    var x0 = CF.xOf(Heat.t0), x1 = CF.xOf(Heat.t0 + Heat.cols * Heat.dt), y0 = CF.yOf(Heat.high), y1 = CF.yOf(Heat.low);
    if (x0 == null || x1 == null || y0 == null || y1 == null || x1 <= x0) return;
    var logBands = null;
    if (CF.S('chart').scale === 'log') {
        logBands = [];
        var B = 8, r, yT, yB;
        for (r = 0; r < Heat.ROWS; r += B) {
            yT = CF.yOf(Heat.high - r * Heat.step); yB = CF.yOf(Heat.high - (r + B) * Heat.step);
            if (yT == null || yB == null || yB < 0 || yT > h) continue;
            logBands.push({ r: r, h: B, yT: yT, yB: yB });
        }
        if (!logBands.length) return;
    }
    var a = cfg.opacity / 100;
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
    ctx.imageSmoothingEnabled = true;
    var ext = cfg.ext;
    if (ext !== 'off' && x1 < w) {
        var rightW = CF.sideBars(w).r;                                       // the side bars drawn on the right
        var avail = ext === 'full' ? w - x1 : Math.max(0, w - rightW - x1);
        var extW = ext === 'short' ? Math.min(avail, Math.max(32, Math.min(64, (CF.barSpacing ? CF.barSpacing() : 8) * 5))) : avail;
        if (extW > 1) {
            if (ext === 'short') {
                // soft fading ribbon beside the last candle: readable even on 1h charts without touching right-side bars
                var steps = 5, sw = extW / steps, fa = [0.68, 0.52, 0.36, 0.21, 0.09];
                for (var si = 0; si < steps; si++) {
                    ctx.globalAlpha = a * fa[si];
                    heatBlit(ctx, Heat.cols - 1, 1, x1 + sw * si, sw + 0.5, y0, y1, logBands);
                }
            } else {
                ctx.globalAlpha = a * 0.6;
                heatBlit(ctx, Heat.cols - 1, 1, x1, extW, y0, y1, logBands);
            }
        }
    }
    var dx0 = Math.max(0, x0), dx1 = Math.min(w, x1);
    if (dx1 > dx0) {
        var span = x1 - x0, sx0 = (dx0 - x0) / span * Heat.cols, sx1 = (dx1 - x0) / span * Heat.cols;
        var sw = Math.min(Heat.cols - sx0, sx1 - sx0);
        if (sw > 0) {
            ctx.globalAlpha = a;
            heatBlit(ctx, sx0, sw, dx0, dx1 - dx0, y0, y1, logBands);
        }
    }
    ctx.restore();
    // (the color key that showed for 8 s after switching on sat on the left price labels; the help sheet explains the colors)
}
// ---- heatmap history across pauses and restarts ------------------------------------------------------------------------
// The map only exists while the page records it (Binance has no order-book history), and leaving the chart stops the
// order-book stream to save battery. It used to start empty again on every return and took minutes to fill. Now the
// columns are kept on the device (IndexedDB) per coin and price range: the 6 most recent maps, up to 12 hours old. On
// return the stored map is drawn at once and the time away is filled with empty columns, then live columns continue.
// About 1.4 MB per full map (4320 columns × 320 rows, one byte per cell).
function heatKey() { return CF.symbol() + '|' + Heat.dt + '|' + CF.S('heat').range; }
var HEAT_KEEP_MS = 12 * 3600 * 1000, HEAT_MAX_MAPS = 6, HEAT_IDX = 'heatIdx', heatDbP = null;
function heatDb() {
    if (!heatDbP) heatDbP = new Promise(function (res, rej) {
        if (!window.indexedDB) { rej(new Error('no indexedDB')); return; }
        // version 2 also repairs a database that exists without its store
        var r = indexedDB.open('cf_heatmap', 2);
        r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains('maps')) r.result.createObjectStore('maps'); };
        // another tab running a newer page asks to upgrade: let go of the database instead of blocking it forever
        r.onsuccess = function () { var db = r.result; db.onversionchange = function () { db.close(); heatDbP = null; }; res(db); };
        r.onerror = function () { heatDbP = null; rej(r.error); };
        r.onblocked = function () { heatDbP = null; rej(new Error('heatmap store busy')); };
    });
    return heatDbP;
}
function heatSave() {
    if (!Heat.key || !Heat.cv || !Heat.buf.length || Heat.savedCols === Heat.cols + ':' + Heat.t0) return;
    Heat.savedCols = Heat.cols + ':' + Heat.t0;
    var rows = Heat.ROWS, n = Heat.buf.length, flat = new Uint8Array(n * rows), key = Heat.key;
    for (var c = 0; c < n; c++) flat.set(Heat.buf[c], c * rows);
    var rec = { at: Date.now(), low: Heat.low, step: Heat.step, t0: Heat.t0, dt: Heat.dt, cols: n, med: Heat.med, rows: rows, buf: flat };
    heatDb().then(function (db) {
        var idx = CF.LS.get(HEAT_IDX, {}) || {}, gone = [];
        idx[key] = rec.at;
        Object.keys(idx).sort(function (a, b) { return idx[b] - idx[a]; }).forEach(function (k, j) {   // newest few, recent only
            if (j >= HEAT_MAX_MAPS || rec.at - idx[k] > HEAT_KEEP_MS) gone.push(k);
        });
        // The list is changed once the store has been: it was written at once, so a write that failed (the storage full)
        // still took the maps it was to delete off the list while they stayed in the store, about 1.4 MB each, never
        // deleted after that. The old maps go in a transaction of their own, before the new one is written, so a full
        // storage still lets them go (and makes room). Read again at the end, so two saves that overlap both stay on it.
        function listed(change) { return function () { var cur = CF.LS.get(HEAT_IDX, {}) || {}; change(cur); CF.LS.set(HEAT_IDX, cur); }; }
        if (gone.length) {
            var dt = db.transaction('maps', 'readwrite'), ds = dt.objectStore('maps');
            gone.forEach(function (k) { ds.delete(k); });
            dt.oncomplete = listed(function (cur) { gone.forEach(function (k) { delete cur[k]; }); });
        }
        var pt = db.transaction('maps', 'readwrite');
        pt.objectStore('maps').put(rec, key);
        pt.oncomplete = listed(function (cur) { cur[key] = rec.at; });
    }).catch(function () { /* storage unavailable: the map just starts empty next time */ });
}
function heatLoad(key) {
    return heatDb().then(function (db) {
        return new Promise(function (res) {
            var r = db.transaction('maps').objectStore('maps').get(key);
            r.onsuccess = function () { res(r.result || null); }; r.onerror = function () { res(null); };
        });
    }).catch(function () { return null; });
}
// a stored map, continued to now: the time away becomes empty columns (nothing was recorded then)
function heatRestore(rec) {
    var now = Date.now() / 1000;
    if (!rec || rec.rows !== Heat.ROWS || rec.dt !== Heat.dt || Date.now() - rec.at > HEAT_KEEP_MS) return false;
    var gap = Math.max(0, Math.floor((now - (rec.t0 + rec.cols * rec.dt)) / rec.dt));
    if (gap >= Heat.COLS) return false;                                       // nothing of it would still be on the map
    var buf = [], c;
    for (c = 0; c < rec.cols; c++) buf.push(rec.buf.slice(c * rec.rows, (c + 1) * rec.rows));
    for (c = 0; c < gap; c++) buf.push(new Uint8Array(rec.rows));
    var drop = Math.max(0, buf.length - Heat.COLS);
    Heat.cv = document.createElement('canvas'); Heat.cv.width = Heat.COLS; Heat.cv.height = Heat.ROWS;
    Heat.cx = Heat.cv.getContext('2d');
    Heat.colImg = null;
    Heat.buf = buf.slice(drop); Heat.cols = Heat.buf.length; Heat.t0 = rec.t0 + drop * rec.dt;
    Heat.low = rec.low; Heat.step = rec.step; Heat.high = Heat.low + Heat.step * Heat.ROWS; Heat.med = rec.med;
    heatRecolor();
    CF.redraw();
    return true;
}
// Not restarted by an interval switch: the map is wall-clock columns drawn at any interval (paintHeat places them by
// time), and the restart only saved the whole map (about 1.4 MB) to the phone's storage, read it back and rebuilt it.
CF.registerFeature('heat', {
    start: function () {
        var seq = Heat.seq = (Heat.seq || 0) + 1;
        heatFree(); Heat.cols = 0; Heat.buf = [];
        Heat.key = heatKey(); Heat.savedCols = null;
        Heat.off = CF.layer('bottom', paintHeat);
        Heat.last = 0;                                                         // first column as soon as the book is ready, then every dt
        function heatTick() {
            if (!Heat.timer || !Heat.key || Heat.seq !== seq) return;
            var n = Date.now(), stepMs = Heat.dt * 1000, nextMs = stepMs;
            if (!document.hidden && CF.active()) {
                if (!Heat.loading) {
                    if ((Heat.cols === 0 || n - Heat.last >= stepMs - 100) && heatSample()) Heat.last = n;
                    if (n - (Heat.savedAt || 0) > 180000) { Heat.savedAt = n; heatSave(); } // persist every 3 min (plus on stop)
                }
                nextMs = (Heat.loading || Heat.cols === 0) ? 1000 : clamp(stepMs - (Date.now() - Heat.last), 1000, stepMs);
            }
            Heat.timer = setTimeout(heatTick, nextMs);
        }
        Heat.wake = function () { if (Heat.timer && Heat.seq === seq) { clearTimeout(Heat.timer); Heat.timer = setTimeout(heatTick, 100); } };
        Heat.timer = setTimeout(heatTick, 1000);
        heatResume();
        Book.start();                                                          // after the timer: a book handed back settles the deep book (heatDeep) at once
        XB.sync();                                                             // the deep book for far prices
    },
    stop: function () {
        Heat.seq = (Heat.seq || 0) + 1; Heat.wake = null;
        clearTimeout(Heat.timer); Heat.timer = null;
        heatSave();
        if (Heat.off) { Heat.off(); Heat.off = null; }
        heatFree(); Heat.cols = 0; Heat.buf = []; Heat.key = null; Book.stop(); XB.sync();
    }
});

// =====================================================================================================
// Estimated liquidation map (a model, not exchange data). Every contract has one long and one short, so what a candle
// adds to the open interest opens the same amount on both sides, spread over the prices the candle traded at.
// Each side is laid out over a range of liquidation distances: a bell curve on a log scale around LM.mid, LM.round of it
// gathered around the leverages people pick (LM.lev, less the maintenance margin LM.mmr). Open interest also changes hands
// without growing: a share of the volume (LM.turn at 5 % distance) counts as positions closed and others opened at that
// price, the more the closer the liquidation (LM.fast: high leverage is held for hours, low leverage for weeks).
// Kept are only the parts no later candle has reached, less what has closed since: both come from one pass from the newest
// candle back, which carries the lowest low, the highest high and each distance's share still open, so the work is
// candles x distances however many price levels there are.
// The numbers are the ones that fit real liquidations best (tools/backtest/liqreal.js, results-2026-12-31-liqreal.txt).
// Until 1.99.163 the bell sat at 4 %: per price step that is most right next to the price and less with every step away,
// a staircase whatever the open interest did (user, 2026-12-31), with 1.4 to 4 times too little further than 8 % away.
// =====================================================================================================
var LM = { step: 0.0015, reach: 0.7, mid: 0.3, spread: 1.6, near: 0.0045, far: 0.5, bands: 40, turn: 0.02, fast: 1.5, lev: [2, 3, 5, 10, 20, 25, 50, 75, 100], round: 0.6, blur: 0.1, mmr: 0.005 };
// the distance bands: { a, b: from / to (share of the entry price), w: share of the positions }, the shares adding up to 1
function lmBands() {
    var out = [], q = Math.pow(LM.far / LM.near, 1 / LM.bands), sum = 0, sumR = 0;
    function bell(d, mid, spread) { var z = Math.log(d / mid) / spread; return Math.exp(-z * z / 2); }
    for (var j = 0; j < LM.bands; j++) {
        var a = LM.near * Math.pow(q, j), m = a * Math.sqrt(q), w = bell(m, LM.mid, LM.spread), r = 0;
        LM.lev.forEach(function (x) { var d = 1 / x - LM.mmr; r += bell(d, LM.mid, LM.spread) * bell(m, d, LM.blur); });
        out.push({ a: a, b: a * q, w: w, r: r, t: LM.turn * Math.pow(0.05 / m, LM.fast) }); sum += w; sumR += r;
    }
    out.forEach(function (o) { o.w = (1 - LM.round) * o.w / sum + LM.round * o.r / sumR; });
    return out;
}
// bars: oldest first, { h, l, c, v (volume, coins), a / b (open interest at its start / end, coins) }
function modelLiq(bars) {
    var n = bars.length; if (n < 3) return [];
    var st = LM.step, half = Math.ceil(LM.reach / st), N = 2 * half + 1, base = Math.log(bars[n - 1].c) - (half + 0.5) * st;
    // per side: what starts (+) and ends (-) at each price step; a running sum turns it into amounts
    var part = [new Float64Array(N + 2), new Float64Array(N + 2)], run = [new Float64Array(N + 2), new Float64Array(N + 2)];
    var bands = lmBands().map(function (o) { return { w: o.w, t: o.t, open: 1, l0: Math.log(1 - o.b) / st, l1: Math.log(1 - o.a) / st, s0: Math.log(1 + o.a) / st, s1: Math.log(1 + o.b) / st }; }), J = bands.length;
    function at(p) { return (Math.log(p) - base) / st; }
    function edge(s, x, d) { if (x >= N) return; if (x < 0) x = 0; var q = Math.floor(x); part[s][q] += d * (1 - x + q); run[s][q + 1] += d; }
    function put(s, x0, x1, m) { if (x1 > x0) { edge(s, x0, m); edge(s, x1, -m); } }
    var lo = Infinity, hi = -Infinity;                                        // after the bar: lowest low, highest high, share still open
    for (var i = n - 1, j; i >= 0; i--) {
        var b = bars[i], up = Math.max(0, b.b - b.a), shrunk = b.a > 0 ? Math.max(0.1, Math.min(1, b.b / b.a)) : 1, vol = b.a > 0 ? (b.v || 0) / b.a : 0;
        for (j = 0; j < J; j++) bands[j].kept = Math.exp(-bands[j].t * vol);      // of what was open before, not replaced by the turnover
        if (up > 0 || vol > 0) {
            var x0 = at(b.l), x1 = at(b.h), cutL = at(Math.min(lo, b.c)), cutH = at(Math.max(hi, b.c));
            for (j = 0; j < J; j++) {
                var d = bands[j], l0 = x0 + d.l0, l1 = x1 + d.l1, s0 = x0 + d.s0, s1 = x1 + d.s1, m = (up + b.a * (1 - d.kept)) * d.open * d.w;
                put(0, l0, Math.min(l1, cutL), m / (l1 - l0));
                put(1, Math.max(s0, cutH), s1, m / (s1 - s0));
            }
        }
        // closed (what the open interest lost, and what the turnover replaced): the same share of everything opened before
        for (j = 0; j < J; j++) bands[j].open *= shrunk * bands[j].kept;
        if (b.l < lo) lo = b.l;
        if (b.h > hi) hi = b.h;
    }
    var out = [], tl = 0, ts = 0, tiny = bars[n - 1].b * 1e-7;
    for (var k = 0; k < N; k++) {
        tl += run[0][k]; ts += run[1][k];
        var L = part[0][k] + tl, S = part[1][k] + ts, price = Math.exp(base + (k + 0.5) * st);
        if (L > tiny || S > tiny) out.push({ price: price, L: L > tiny ? L * price : 0, S: S > tiny ? S * price : 0 });
    }
    return out;
}
var lmap = { levels: [], seq: 0, timer: null, off: null };
var LIQ_COL = '#38BDF8';
function lmBarCol(cfg, c) {
    var pal = cfg.palette || 'cyan';
    if (pal === 'dual') return c.S >= c.L ? '#38BDF8' : '#F59E0B';
    if (pal === 'amber') return '#FF9F43';
    if (pal === 'custom') return cfg.color || LIQ_COL;
    return LIQ_COL;
}
// The model is rebuilt every 5 minutes: a level the price has run through since then was still drawn (user, 2026-12-09:
// "청산이 나왔는데 막대가 그대로"). The candles after the last modelled bar and every live price seen since the model
// was built clear the levels they swept, as modelLiq does for the past.
function lmSwept() {
    var cs = CF.candles(), last = cs.length ? cs[cs.length - 1] : null;
    if (last && lmap.sym === CF.symbol()) {
        lmap.lo = Math.min(lmap.lo, last.close); lmap.hi = Math.max(lmap.hi, last.close);   // the live price (a long candle's low may predate the model)
        // what the forming candle's low / high reach past where they stood at the last look came after the model: on 4h or
        // 1d a wick between two paints, which the close alone never showed, left its levels standing
        var bk = lmap.sym + '|' + (CF.interval ? CF.interval() : '') + '|' + last.time, b = lmap.bar;
        if (b && b.k === bk) { if (last.low < b.l) lmap.lo = Math.min(lmap.lo, last.low); if (last.high > b.h) lmap.hi = Math.max(lmap.hi, last.high); }
        lmap.bar = { k: bk, l: last.low, h: last.high };
    }
    var lo = lmap.lo, hi = lmap.hi;
    for (var i = cs.length - 1; i >= 0 && cs[i].time >= lmap.end; i--) { lo = Math.min(lo, cs[i].low); hi = Math.max(hi, cs[i].high); }
    return { lo: lo, hi: hi };
}
function lmLeft(c, sw) { return { price: c.price, L: c.price >= sw.lo ? 0 : c.L, S: c.price <= sw.hi ? 0 : c.S }; }
function paintLiqMap(ctx, w, h, phase) {
    if (phase === 'labels') { paintLiqLevels(ctx, w, h, lmap.levels, 'labels'); return; }
    lmap.frame = null;
    if (CF.sideDrew) CF.sideDrew('liqmap', 0);
    if (!lmap.levels.length) return;
    if (lmap.sym === CF.symbol()) {
        var sw = lmSwept();
        if (isFinite(sw.lo) || isFinite(sw.hi)) {
            var sk = lmap.seq + '|' + sw.lo + '|' + sw.hi;
            if (lmap.swKey !== sk) {
                lmap.swKey = sk;
                lmap.swRes = lmap.levels.map(function (c) { return lmLeft(c, sw); }).filter(function (c) { return c.L + c.S > 0; });
            }
            return paintLiqLevels(ctx, w, h, lmap.swRes, phase);
        }
    }
    paintLiqLevels(ctx, w, h, lmap.levels, phase);
}
// The n biggest levels, `gap` px apart (up / down: the levels over and under the price, biggest first). Each side gets
// a third of the places first: by size alone one side could take them all, and the map said nothing about the other.
function lmPick(up, down, n, gap, yOf) {
    var hot = new Set(), ys = [], val = function (c) { return c.L + c.S; };
    function add(list, max) {
        for (var i = 0, k = 0; i < list.length && k < max && hot.size < n; i++) {
            var c = list[i], y = yOf(c.price);
            if (hot.has(c) || y == null || ys.some(function (py) { return Math.abs(py - y) < gap; })) continue;   // pixels: the same on linear and log scales
            ys.push(y); hot.add(c); k++;
        }
    }
    var side = Math.floor(n / 3), first = up.length && (!down.length || val(up[0]) >= val(down[0])) ? [up, down] : [down, up];
    add(first[0], side); add(first[1], side);
    add(up.concat(down).sort(function (a, b) { return val(b) - val(a); }), n);
    return hot;
}
// The levels where the amounts pile up: higher than everything within 14 px and 4 steps on their side of the price. By size
// alone the rows next to one pile filled the places, and the bars read as a staircase falling away from the price (user,
// 2026-12-31). levels: by price, those off the screen too, so that the edge of the screen makes no pile of its own.
function lmPeaks(levels, px, yOf) {
    var n = levels.length, y = levels.map(function (c) { return yOf(c.price); }), val = function (i) { return levels[i].L + levels[i].S; };
    return levels.filter(function (c, i) {
        if (y[i] == null) return false;
        for (var d = -1; d <= 1; d += 2) for (var k = 1, j = i + d; j >= 0 && j < n && (levels[j].price >= px) === (c.price >= px); k++, j += d) {
            if (y[j] == null || k > 4 && Math.abs(y[j] - y[i]) > 14) break;
            if (d < 0 ? val(j) >= val(i) : val(j) > val(i)) return false;
        }
        return true;
    });
}
// the whole shape behind the bars: a soft area a side, or only its dotted outline where other bars share the edge (filled
// there, it buried 매물대 under it: user, 2026-12-31). sides: longs / shorts, [{ y, v, c }] by price
function lmShape(ctx, sides, cfg, max, maxW, w, R, shared) {
    sides.forEach(function (pts) {
        if (pts.length < 2) return;
        var raw = lmBarCol(cfg, pts[0].c), at = function (v) { return R ? w - v / max * maxW : v / max * maxW; };
        var col = CF.C.light && CF.lineInk ? CF.lineInk(raw) : raw;
        if (!shared) {
            ctx.fillStyle = CF.hexA(col, cfg.opacity / 100 * 0.42);
            ctx.beginPath(); ctx.moveTo(at(0), pts[0].y);
            pts.forEach(function (q) { ctx.lineTo(at(q.v), q.y); });
            ctx.lineTo(at(0), pts[pts.length - 1].y); ctx.closePath(); ctx.fill();
            return;
        }
        // Decimate sub-2px vertices keeping local maxima so round dots stay crisp at every zoom level
        var prevCap = ctx.lineCap, prevJoin = ctx.lineJoin;
        ctx.strokeStyle = CF.hexA(col, Math.min(0.95, cfg.opacity / 100 * 2.2)); ctx.lineWidth = 1.5;
        ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash([0.5, 4]);   // dots: a full line passed for a moving average
        ctx.beginPath();
        ctx.moveTo(at(pts[0].v), pts[0].y);
        var lastY = pts[0].y, peak = null, lastI = pts.length - 1;
        for (var i = 1; i < lastI; i++) {
            var q = pts[i];
            if (!peak || q.v > peak.v) peak = q;
            if (Math.abs(q.y - lastY) >= 2) { ctx.lineTo(at(peak.v), peak.y); lastY = peak.y; peak = null; }
        }
        ctx.lineTo(at(pts[lastI].v), pts[lastI].y);
        ctx.stroke(); ctx.setLineDash([]);
        ctx.lineCap = prevCap; ctx.lineJoin = prevJoin;
    });
}
function paintLiqLevels(ctx, w, h, levels, phase) {
    if (phase === 'labels') {
        var fr = lmap.frame;
        if (!fr || fr.w !== w || fr.h !== h || !fr.tops.length) return;
        var cfgL = fr.cfg, RL = fr.R, topsL = fr.tops;
        var othL = CF.sideBars ? CF.sideBars(w, 'liqmap') : { l: 0, r: 0 }, edgeL = RL ? othL.r : othL.l;
        var rightW = !RL && cfgL.lines === 'full' && CF.sideBars ? Math.max(4, CF.sideBars(w).r) : 4;
        topsL.sort(function (a, b) { return a.rk - b.rk || b.v - a.v; });
        topsL.forEach(function (t) {
            var rk = t.rk, amtTxt = fmtAmt(t.v);
            var lx = RL ? w - Math.max(t.bw + 5, edgeL) : Math.max(t.bw + 5, edgeL), endX = lx;
            if (cfgL.labels) {
                var tSize = rk === 1 ? 10 : rk === 2 ? 9 : 8.5;
                ctx.globalAlpha = rk === 1 ? 0.96 : rk === 2 ? 0.76 : 0.58;
                var tw = tag(ctx, amtTxt, lx, t.y, t.col, RL ? 'right' : 'left', tSize, rk === 1 ? '700' : '600', w);
                ctx.globalAlpha = 1;
                if (tw) {
                    var twPx = typeof tw === 'number' ? tw : ctx.measureText(amtTxt).width;
                    endX = RL ? lx - twPx - 6 : lx + twPx + 6;
                }
            }
            if (cfgL.lines && cfgL.lines !== 'off' && rk <= 2) {
                var span = w * (cfgL.lines === 'long' ? 0.38 : cfgL.lines === 'full' ? 1 : (rk === 1 ? 0.10 : 0.06));
                var toX = RL ? Math.max(0, endX - span) : Math.min(cfgL.lines === 'full' ? Math.max(endX, w - rightW) : w, endX + span);
                if (RL ? endX > 8 : toX > endX + 4) {
                    var yS = Math.round(t.y) + 0.5;
                    var lg = ctx.createLinearGradient(endX, 0, toX, 0);
                    lg.addColorStop(0, CF.hexA(t.col, rk === 1 ? 0.56 : 0.26)); lg.addColorStop(1, CF.hexA(t.col, rk === 1 ? 0.06 : 0.03));
                    ctx.strokeStyle = lg; ctx.lineWidth = rk === 1 ? 1.2 : 1; ctx.setLineDash([3, 3]);
                    ctx.beginPath(); ctx.moveTo(endX, yS); ctx.lineTo(toX, yS); ctx.stroke(); ctx.setLineDash([]);
                    if (!RL && cfgL.lines === 'full' && cfgL.labels && rk === 1 && w > 520 && toX - endX > 120) {
                        tag(ctx, amtTxt, toX - 4, t.y - 6, t.col, 'right', 10, '600', w);
                    }
                }
            }
        });
        return;
    }
    if (!levels.length) return;
    var cfg = CF.S('liqmap'), pTop = CF.priceAt(0), pBot = CF.priceAt(h); if (pTop == null || pBot == null) return;
    var maxW = w * cfg.barW / 100, tops = [], R = cfg.side === 'right', curPx = lastPrice() || (pTop + pBot) / 2;
    // Binary search count of levels >= curPx (O(log N) instead of linear scan of ~930 buckets every frame)
    var loB = 0, hiB = levels.length;
    while (loB < hiB) { var midB = (loB + hiB) >> 1; if (levels[midB].price < curPx) loB = midB + 1; else hiB = midB; }
    var above = levels.length - loB;
    var hk = (lmap.swKey || lmap.seq) + '|' + levels.length + '|' + pTop + '|' + pBot + '|' + h + '|' + cfg.mode + '|' + cfg.count + '|' + (cfg.labels ? cfg.labelN : 0) + '|' + above + '|' + CF.S('chart').scale;
    var hc = lmap.hotCache;
    if (!hc || hc.k !== hk) {
        var max = 1, vis = [];
        for (var vi = 0; vi < levels.length; vi++) {
            var lc = levels[vi];
            if (lc.price <= pTop && lc.price >= pBot) {
                var lv0 = lc.L + lc.S, ly0 = CF.yOf(lc.price);
                if (ly0 != null) { vis.push({ c: lc, y: ly0, v: lv0, isS: lc.S >= lc.L }); if (lv0 > max) max = lv0; }
            }
        }
        var byVal = function (a, b) { return (b.L + b.S) - (a.L + a.S); };
        var piles = lmPeaks(levels, curPx, CF.yOf).filter(function (c) { return c.price <= pTop && c.price >= pBot && c.L + c.S >= max * 0.1; });
        var upC = piles.filter(function (c) { return c.price >= curPx; }).sort(byVal);
        var dnC = piles.filter(function (c) { return c.price < curPx; }).sort(byVal);
        // zoomed in, the top of a pile can be off the screen: then the biggest row in view stands for that side
        if (!upC.length) upC = vis.map(function (x) { return x.c; }).filter(function (c) { return c.price >= curPx; }).sort(byVal).slice(0, 1);
        if (!dnC.length) dnC = vis.map(function (x) { return x.c; }).filter(function (c) { return c.price < curPx; }).sort(byVal).slice(0, 1);
        var hotRank = new Map(), hot = lmPick(upC, dnC, cfg.mode === 'top' ? cfg.count : cfg.labels ? cfg.labelN : 6, cfg.mode === 'top' ? 10 : 16, CF.yOf);
        // the brightest look is for the 4 biggest at most: the amounts of a spread-out model lie close together, and by
        // their size alone most of the bars would shine
        Array.from(hot).sort(byVal).forEach(function (c, i) {
            var r = (c.L + c.S) / max;
            hotRank.set(c, r >= 0.60 && i < 4 ? 1 : r >= 0.28 ? 2 : 3);
        });
        // the amounts: the biggest of those, again with both sides
        var inHot = function (c) { return hot.has(c); };
        var sides = [[], []];                                                  // and one row past each edge of the screen: the shape runs off it
        levels.forEach(function (c, i) {
            var a = levels[i - 1], b = levels[i + 1], inV = function (q) { return q && q.price <= pTop && q.price >= pBot; };
            if (!inV(c) && !inV(a) && !inV(b) && !(b && c.price < pBot && b.price > pTop) && !(a && a.price < pBot && c.price > pTop)) return;
            var y = CF.yOf(c.price); if (y != null) sides[c.S >= c.L ? 1 : 0].push({ y: y, v: Math.min(max, c.L + c.S), c: c });
        });
        hc = lmap.hotCache = { k: hk, vis: vis, sides: sides, max: max, hot: hot, hotRank: hotRank, named: cfg.labels ? lmPick(upC.filter(inHot), dnC.filter(inHot), cfg.labelN, 16, CF.yOf) : null };
    }
    var max = hc.max, vis = hc.vis, hot = hc.hot, hotRank = hc.hotRank, drewAny = false;
    var only = cfg.mode !== 'all' ? hot : null;
    var oth = CF.sideBars ? CF.sideBars(w, 'liqmap') : { l: 0, r: 0 }, edge = R ? oth.r : oth.l;   // the other bars on this edge
    if (only && vis.length) drewAny = true;
    if (only || edge > 0) lmShape(ctx, hc.sides, cfg, max, maxW, w, R, edge > 0);
    // Hoist the 2 palette colours and faint background fills outside the vis loop
    var rawL = lmBarCol(cfg, { L: 1, S: 0 }), rawS = lmBarCol(cfg, { L: 0, S: 1 });
    var colL = CF.C.light && CF.lineInk ? CF.lineInk(rawL) : rawL;
    var colS = CF.C.light && CF.lineInk ? CF.lineInk(rawS) : rawS;
    var op0 = cfg.opacity / 100, distMul = edge > 0 ? 0.12 : 0.26;
    var fDistL = CF.hexA(colL, op0 * distMul), fDistS = CF.hexA(colS, op0 * distMul);
    var fDistLL = CF.hexA(colL, op0 * distMul * 0.25), fDistSL = CF.hexA(colS, op0 * distMul * 0.25);
    var tipA = CF.C.light ? 0.22 : 0.52;
    for (var i = 0; i < vis.length; i++) {
        var row = vis[i], c = row.c;
        if (only && !only.has(c)) continue;
        var y = row.y, v = row.v; if (!(v > 0)) continue;
        var rk = hotRank.get(c) || 0, bw = Math.max(2, v / max * maxW), col = row.isS ? colS : colL;
        drewAny = true;
        var x0 = R ? w - bw : 0, hitL = !R && CF.legendHit && CF.legendHit(0, y - 2, bw, y + 2);
        if (rk > 0) {
            var baseAl = op0 * (hitL ? 0.25 : 1);
            var al = rk === 1 ? Math.min(0.95, baseAl * 1.6) : rk === 2 ? Math.min(0.78, baseAl * 1.2) : Math.min(0.62, baseAl * 0.92);
            var bh = rk === 1 ? 4 : rk === 2 ? 2.8 : 2, yBar = Math.round(y - bh / 2);
            if (rk === 1) {
                ctx.fillStyle = CF.hexA(col, Math.min(0.20, al * 0.26));
                ctx.fillRect(x0, yBar - 2, bw, bh + 4);
            }
            if (rk <= 2) {
                var gr = ctx.createLinearGradient(R ? w : 0, 0, R ? x0 : x0 + bw, 0);
                gr.addColorStop(0, CF.hexA(col, al * 0.34)); gr.addColorStop(1, CF.hexA(col, al));
                ctx.fillStyle = gr;
            } else {
                ctx.fillStyle = CF.hexA(col, al * 0.85);
            }
            ctx.fillRect(x0, yBar, bw, bh);
            if (rk === 1) {
                ctx.fillStyle = CF.hexA(CF.C.inkHi, Math.min(tipA, al * 0.65));
                ctx.fillRect(R ? x0 : x0 + bw - 1.5, yBar, 1.5, bh);
            }
            if (!hc.named || hc.named.has(c)) tops.push({ y: y, v: v, col: col, bw: bw, rk: rk });
        } else {
            ctx.fillStyle = row.isS ? (hitL ? fDistSL : fDistS) : (hitL ? fDistLL : fDistL);
            ctx.fillRect(x0, Math.round(y) - 0.5, bw, 1.5);
        }
    }
    if (drewAny && CF.sideDrew) CF.sideDrew('liqmap', maxW);
    lmap.frame = { w: w, h: h, cfg: cfg, R: R, tops: tops };
    if (phase == null) paintLiqLevels(ctx, w, h, levels, 'labels');
}
// The rows behind the model: the last 500 hours, the newest 41 of them in 5-minute steps. Open interest is a sample taken
// at a row's start, so a candle's own change is the next row's sample less its own.
var LM_ROWS = 500, LM_FINE = 300, LM_RAW = keepBox(4);
function lmUrl(kind, sym, iv) {
    return FAPI + (kind === 'oi' ? '/futures/data/openInterestHist?symbol=' + sym + '&period=' + iv : '/fapi/v1/klines?symbol=' + sym + '&interval=' + iv);
}
// the chart's own candles when it shows them (the same answer as the request), else the exchange's
function lmCandles(sym, iv, from, limit) {
    var own = CF.liveBars && CF.liveBars(sym, iv, limit);
    if (own) return Promise.resolve(own.map(function (c) { return { t: c.time, h: c.high, l: c.low, c: c.close, v: c.volume || 0 }; }));
    return getJson(lmUrl('kl', sym, iv) + (from ? '&startTime=' + from * 1000 : '') + '&limit=' + limit).then(function (rows) {
        return lmSort(rows, function (k) { return { t: Math.floor(k[0] / 1000), h: +k[2], l: +k[3], c: +k[4], v: +k[5] || 0 }; });
    });
}
function lmOis(sym, iv, from, limit) {                                         // the OI pane on the same interval asks the whole history too
    return (from ? getJson(lmUrl('oi', sym, iv) + '&startTime=' + from * 1000 + '&limit=' + limit) : sharedJson(lmUrl('oi', sym, iv) + '&limit=' + limit)).then(function (rows) {
        return lmSort(rows, function (r) { return { t: Math.floor(r.timestamp / 1000), oi: +r.sumOpenInterest }; });
    });
}
function lmSort(rows, map) { return (Array.isArray(rows) ? rows : []).map(map).sort(function (a, b) { return a.t - b.t; }); }
// candles + samples, by start time -> the model's bars. A candle without a sample at both ends (the newest one: its
// closing sample is not out yet) counts for the prices it reached only.
function lmJoin(kl, ois, sec) {
    var at = {}; ois.forEach(function (r) { if (r.oi > 0) at[r.t] = r.oi; });
    var last = 0;
    return kl.map(function (k) {
        var a = at[k.t] || last, b = at[k.t] && at[k.t + sec] || a; last = b;
        return { t: k.t, sec: sec, h: k.h, l: k.l, c: k.c, v: k.v, a: a, b: b, done: at[k.t] > 0 && at[k.t + sec] > 0 };
    });
}
// 5-minute bars older than the kept span become hours, so a long session needs no hourly request
function lmFold(bars) {
    var fine = 0, i; for (i = 0; i < bars.length; i++) if (bars[i].sec === LM_FINE) fine++;
    var out = bars.slice(0, bars.length - fine), f = bars.slice(bars.length - fine);
    while (f.length > LM_ROWS + 12) {
        var h = Math.floor(f[0].t / 3600), o = null;
        while (f.length && Math.floor(f[0].t / 3600) === h) {
            var b = f.shift();
            if (!o) o = { t: b.t, sec: 3600, h: b.h, l: b.l, c: b.c, v: b.v, a: b.a, b: b.b };
            else { o.v += b.v; o.h = Math.max(o.h, b.h); o.l = Math.min(o.l, b.l); o.c = b.c; o.b = b.b; }
        }
        out.push(o);
    }
    return out.slice(Math.max(0, out.length - LM_ROWS)).concat(f);
}
function lmFull(sym) {
    return Promise.all([lmOis(sym, '1h', 0, LM_ROWS), lmCandles(sym, '1h', 0, LM_ROWS), lmOis(sym, '5m', 0, LM_ROWS), lmCandles(sym, '5m', 0, LM_ROWS)]).then(function (r) {
        var fine = lmJoin(r[3], r[2], LM_FINE), from = fine.length ? Math.ceil(fine[0].t / 3600) * 3600 : Infinity;
        return lmJoin(r[1], r[0], 3600).filter(function (b) { return b.t + 3600 <= from; }).concat(fine.filter(function (b) { return b.t >= from; }));
    });
}
// only the 5-minute rows since the newest bar with a closing sample (that row again: its candle or sample may have been open)
function lmTail(sym, bars) {
    var i = bars.length - 1; while (i > 0 && bars[i].sec === LM_FINE && !bars[i].done) i--;
    var from = bars[i].t, n = Math.min(LM_ROWS, Math.ceil((Date.now() / 1000 - from) / LM_FINE) + 1);
    return Promise.all([lmOis(sym, '5m', from, n), lmCandles(sym, '5m', from, n)]).then(function (r) {
        var add = lmJoin(r[1].filter(function (k) { return k.t >= from; }), r[0], LM_FINE);
        return add.length ? bars.filter(function (b) { return b.t < add[0].t; }).concat(add) : bars;
    });
}
function loadLiqMap() {
    var sym = CF.symbol(), seq = ++lmap.seq, kept = LM_RAW.get(sym), last = kept && kept.length ? kept[kept.length - 1].t : 0;
    var missed = last ? (Date.now() / 1000 - last) / LM_FINE : Infinity;
    (missed >= 0 && missed < LM_ROWS - 20 ? lmTail(sym, kept) : lmFull(sym)).then(function (bars) {
        if (seq !== lmap.seq) return;
        bars = lmFold(bars); LM_RAW.set(sym, bars);
        // a paint between the request and its answer cached the old levels' sweep and ranking under the new seq: with the
        // price unchanged since (a quiet market) the keys matched again and the old model stayed on screen
        lmap.levels = modelLiq(bars); lmap.swKey = null; lmap.swRes = null; lmap.hotCache = null;
        // candles that start where the model's data ends: after its last bar, or after now while that bar is still open
        // (the later of the two left out the candles in between, and the sweeps in them)
        var z = bars.length ? bars[bars.length - 1] : null;
        lmap.end = z ? Math.min(z.t + z.sec, Math.floor(Date.now() / 1000)) : 0; lmap.lo = Infinity; lmap.hi = -Infinity; lmap.sym = sym; lmap.bar = null;
        LM_KEEP.set(sym, { sym: sym, at: Date.now(), levels: lmap.levels, end: lmap.end });
        CF.redraw();
        lmap.failed = false;
    }).catch(function () {                                                      // asked again at the next refresh; said once
        if (seq !== lmap.seq) return;
        if (!lmap.failed) CF.toast('예상 청산맵을 불러오지 못했어요');
        lmap.failed = true;
    });
}
// Refreshed when the exchange has something new: shortly after each 5-minute sample of the open interest. Coming back to
// the app restarts every feature: a model with nothing newer to ask for is drawn again (with the prices seen since, which
// clear the levels they swept) and the refresh comes when it falls due.
var LMAP_LAG = 20000, LM_KEEP = keepBox(4);
function lmNext(at) { var p = LM_FINE * 1000; return (Math.floor((at - LMAP_LAG) / p) + 1) * p + LMAP_LAG; }      // the first sample out after `at`
function lmSchedule() {
    clearTimeout(lmap.timer);
    lmap.timer = setTimeout(function () { if (!document.hidden && CF.active()) loadLiqMap(); lmSchedule(); }, lmNext(Date.now()) - Date.now());
}
CF.registerFeature('liqmap', {
    legend: function () {
        var hp = CF.crossPrice && CF.crossPrice();
        if (hp == null || !lmap.levels.length) return '';
        var arr = lmap.swRes && lmap.swKey ? lmap.swRes : lmap.levels;
        if (!arr.length) return '';
        var lo = 0, hi = arr.length - 1;
        while (lo < hi) { var m = (lo + hi) >> 1; if (arr[m].price < hp) lo = m + 1; else hi = m; }
        var best = arr[lo];
        if (lo > 0 && Math.abs(arr[lo - 1].price - hp) < Math.abs(best.price - hp)) best = arr[lo - 1];
        if (!best || Math.abs(best.price - hp) / Math.max(1e-9, hp) > 0.004) return '';
        var v = best.L + best.S; if (!(v > 0)) return '';
        var cfg = CF.S('liqmap'), raw = lmBarCol(cfg, best), col = CF.legCol ? CF.legCol(raw) : raw;
        return '<span style="color:' + col + '">' + (best.S >= best.L ? '숏 ' : '롱 ') + fmtAmt(v) + '</span>';
    },
    start: function () {
        lmap.frame = null;
        lmap.offB = CF.layer('bottom', function (ctx, w, h) { paintLiqMap(ctx, w, h, 'bars'); });
        lmap.offT = CF.layer('top', function (ctx, w, h) { paintLiqMap(ctx, w, h, 'labels'); });
        var k = LM_KEEP.get(CF.symbol()), now = Date.now();
        if (k && k.at <= now && now < lmNext(k.at)) {
            lmap.levels = k.levels; lmap.end = k.end; lmap.sym = k.sym;
            lmap.lo = k.lo != null ? k.lo : Infinity; lmap.hi = k.hi != null ? k.hi : -Infinity; lmap.bar = null;
            CF.redraw();
        } else loadLiqMap();
        lmSchedule();
    },
    stop: function () {
        var kept = lmap.sym && LM_KEEP.get(lmap.sym); if (kept) { kept.lo = lmap.lo; kept.hi = lmap.hi; }   // the sweeps so far
        lmap.seq++; lmap.failed = false; clearTimeout(lmap.timer); lmap.timer = null;
        if (lmap.offB) { lmap.offB(); lmap.offB = null; }
        if (lmap.offT) { lmap.offT(); lmap.offT = null; }
        lmap.frame = null; lmap.levels = []; lmap.swRes = null; lmap.swKey = '';
        if (CF.sideDrew) CF.sideDrew('liqmap', 0);
    }
});

// =====================================================================================================
// Funding rate: past fundings per candle and the predicted next one (Binance USD-M)
// =====================================================================================================
CF.defineSettings('fund', {
    title: '펀딩비', onChange: function () { CF.styleSubs(); CF.refreshSub('fund'); },
    fields: [
        { k: 'pred', t: 'bool', label: '예상 펀딩비 선', def: true },
        { k: 'annual', t: 'bool', label: '수치에 연환산 함께 표시', def: true }
    ]
});
var fund = { list: [], pred: null, next: 0, hours: 8, timer: 0, seq: 0, cacheKey: '', pts: [], byTime: {}, sym: '' };
function fundPoints() {
    // the newest funding's time too: a settled funding shifts a full list of FUND_ROWS without changing its length, and a
    // legend asked between the request and its answer had cached the old bars under the request's seq
    var cs = CF.candles(), nf = fund.list.length, key = fund.seq + '|' + nf + '|' + (nf ? fund.list[nf - 1].t : 0) + '|' + cs.length + '|' + (cs.length ? cs[0].time : 0) + '|' + CF.interval() + '|' + UP() + '|' + DOWN();
    if (fund.cacheKey === key) return fund.pts;
    var m = {}, keys = [];
    fund.list.forEach(function (f) {
        var t = candleStartOf(f.t); if (t == null) return;
        if (m[t] == null) { m[t] = 0; keys.push(t); }
        m[t] += f.r;
    });
    var byT = {};
    var pts = keys.sort(function (a, b) { return a - b; }).map(function (t) {
        var v = m[t] * 100;
        byT[t] = v;
        return { time: t, value: v, color: CF.hexA(v >= 0 ? UP() : DOWN(), 0.75) };
    });
    fund.cacheKey = key; fund.pts = pts; fund.byTime = byT;
    return pts;
}
// The past fundings only change when the next one is settled. Coming back to the app (or to the pane, or to the coin)
// restarted the feature and downloaded all 1,000 of them again each time: until the next funding time read before
// leaving, the list kept then is used again (as long as it already held the funding before that one, so none can be
// missing). The last 4 coins are kept.
var FUND_KEEP = keepBox(4);
function fundKeptFor(sym, now) {
    var k = FUND_KEEP.get(sym), n = k && k.list.length;
    return n && now < k.next && k.next - k.list[n - 1].t * 1000 <= k.hours * 3600000 ? k : null;
}
// A funding just settled (fundPred saw the next funding time move on) is taken in by asking only for the fundings since
// the last one kept: all 1,000 were downloaded again three times a day, and on a return after one. Its row can reach the
// exchange's history a moment after the next time moved on: the answer without it left the pane a bar short until the
// next funding (8 hours), so it is asked for again from the minute poll, a few times.
var FUND_ROWS = 1000;
function fundLoad() {
    var sym = CF.symbol(), seq = ++fund.seq, now = Date.now(), k = fundKeptFor(sym, now);
    var kept = FUND_KEEP.get(sym), base = fund.sym === sym && fund.list.length ? fund.list : kept && kept.list || [];
    fund.sym = sym;
    if (k) {
        fund.list = k.list; fund.hours = k.hours; fund.next = k.next; fund.pred = k.pred;
        CF.refreshSub('fund');
    } else {
        var n0 = base.length, lastT = n0 ? base[n0 - 1].t : 0;
        var tail = n0 > 0 && now - lastT * 1000 < (FUND_ROWS - 10) * 3600000;     // fewer than a page of (hourly at most) fundings since
        getJson(FAPI + '/fapi/v1/fundingRate?symbol=' + sym + (tail ? '&startTime=' + (lastT * 1000 + 1) : '') + '&limit=' + FUND_ROWS).then(function (rows) {
            if (seq !== fund.seq || !Array.isArray(rows)) return;
            var got = rows.map(function (r) { return { t: Math.floor(r.fundingTime / 1000), r: +r.fundingRate }; });
            if (tail) {
                var all = base.concat(got.filter(function (f) { return f.t > lastT; }));
                fund.list = all.length > FUND_ROWS ? all.slice(all.length - FUND_ROWS) : all;
            } else fund.list = got;
            var n = fund.list.length; if (n > 1) fund.hours = Math.max(1, Math.round((fund.list[n - 1].t - fund.list[n - 2].t) / 3600));
            fund.fails = 0;
            if (fund.expect && (!n || fund.list[n - 1].t * 1000 < fund.expect) && (fund.tries = (fund.tries || 0) + 1) <= 5) fund.retryAt = Date.now() + 60000;
            else { fund.expect = 0; fund.tries = 0; }
            CF.refreshSub('fund');
        }).catch(function () {
            // the pane stayed empty until the next funding was settled (up to 8 hours): asked again from the minute poll
            if (seq !== fund.seq) return;
            failedOnce(fund);
            if (fund.fails === 1) CF.toast('펀딩비 기록을 불러오지 못했어요');
        });
    }
    fundPred();
}
// The predicted rate and the next funding time come from the mark price stream (pushed every 3 s, CF.markSub); the
// minute poll asks premiumIndex only while that stream has said nothing for a while (it used to ask every minute).
function fundPred() {
    var sym = CF.symbol(), seq = fund.seq, v = CF.markLast && CF.markLast(sym);
    if (v) { fundApply(sym, v.rate, v.next); return; }
    getJson(FAPI + '/fapi/v1/premiumIndex?symbol=' + sym).then(function (r) {
        if (seq !== fund.seq) return;
        fundApply(sym, +r.lastFundingRate, +r.nextFundingTime);
    }).catch(function () { /* next poll */ });
}
function fundApply(sym, rate, next) {
    if (sym !== CF.symbol() || !isFinite(rate) || !(next > 0)) return;
    var was = fund.next, shown = fund.pred == null ? '' : (fund.pred * 100).toFixed(4);
    fund.pred = rate; fund.next = next;
    if (was && fund.next !== was) { FUND_KEEP.del(sym); fund.expect = was; fund.tries = 0; fund.retryAt = Date.now() + 60000; fundLoad(); }   // a funding was settled: take it into the history
    // the 예상 line is drawn again only when its figure changes (the stream pushes every 3 s, mostly the same 4 decimals)
    if ((rate * 100).toFixed(4) !== shown) { var o = CF.subSeries('fund'); if (o) CF.styleSubs(); }
    CF.scheduleLegend();
}
function fmtRate(v) { var n = Math.abs(v) < 0.00005 ? 0 : v; return (n >= 0 ? '+' : '') + n.toFixed(4) + '%'; }
// legend text at a readable contrast, like every other legend colour (raw yellow was faint on the light theme)
function legC(c) { return CF.legCol ? CF.legCol(c) : c; }
CF.registerSub('fund', {
    name: 'Funding', color: function () { return '#F0B90B'; },
    create: function (pane, sid) {
        var pf = { type: 'custom', minMove: 0.0001, formatter: function (v) { return v.toFixed(4) + '%'; } };
        return { bars: chart.addSeries(LW.HistogramSeries, Object.assign({ priceLineVisible: false, lastValueVisible: false, priceFormat: pf, autoscaleInfoProvider: CF.aroundZero(0.01) }, sid ? { priceScaleId: sid } : {}), pane), pl: [] };
    },
    style: function (o) {
        o.pl.forEach(function (l) { try { o.bars.removePriceLine(l); } catch (e) { /* gone */ } }); o.pl = [];
        var sid = o.bars.options && o.bars.options().priceScaleId, merged = !!(sid && sid !== 'right');
        if (!merged) o.pl.push(o.bars.createPriceLine({ price: 0, color: 'rgba(132,142,156,.4)', lineWidth: 1, lineStyle: 1, axisLabelVisible: false }));
        if (CF.S('fund').pred && fund.pred != null) o.pl.push(o.bars.createPriceLine({ price: fund.pred * 100, color: CF.lineInk ? CF.lineInk('#F0B90B') : '#F0B90B', lineWidth: 1, lineStyle: 2, axisLabelVisible: !merged, title: merged ? '' : '예상' }));
    },
    setData: function (o) { o.bars.setData(fundPoints()); },
    legend: function (i) {
        var c = CF.candles()[i]; if (!c) return '';
        fundPoints();
        var pv = fund.byTime[c.time], ann = CF.S('fund').annual, per = 24 / fund.hours * 365;
        var h = '<span style="color:' + legC('#F0B90B') + '">펀딩</span> ' + (pv != null ? '<span class="' + (pv >= 0 ? 'up' : 'down') + '">' + fmtRate(pv) + '</span>' : '<span style="color:' + CF.C.muted + '">정산 없음</span>');
        if (fund.pred != null && i === CF.candles().length - 1) {
            var left = Math.max(0, fund.next - Date.now()), hh = Math.floor(left / 3600000), mm = Math.floor(left % 3600000 / 60000);
            h += ' <span style="color:' + CF.C.inkDim + '">예상 ' + fmtRate(fund.pred * 100) + (ann ? ' (연 ' + (fund.pred * 100 * per).toFixed(1) + '%)' : '') + ' · ' + hh + '시간 ' + mm + '분 후</span>';
        }
        return h;
    }
});
CF.registerFeature('fund', {
    start: function () {
        fund.fails = 0;
        var msym = CF.symbol();
        if (CF.markSub) CF.markSub('fund', msym, function (v) { if (fund.timer) fundApply(msym, v.rate, v.next); });
        fundLoad();
        fund.timer = setInterval(function () {
            if (document.hidden || !CF.active()) return;
            if (((fund.fails && !fund.list.length) || fund.expect) && Date.now() >= fund.retryAt) fundLoad(); else fundPred();
        }, 60000);
    },
    stop: function () {
        if (fund.list.length && fund.next) FUND_KEEP.set(fund.sym, { list: fund.list, hours: fund.hours, next: fund.next, pred: fund.pred });
        if (CF.markUnsub) CF.markUnsub('fund');
        fund.seq++; clearInterval(fund.timer); fund.timer = 0; fund.list = []; fund.pred = null; fund.next = 0; fund.expect = 0;
    }
});

// =====================================================================================================
// Long / short ratios: all accounts, top traders' positions, takers' buy / sell volume (Binance, last 30 days)
// =====================================================================================================
CF.defineSettings('lsr', {
    title: '롱숏 비율', onChange: function () { CF.styleSubs(); CF.refreshSub('lsr'); },
    fields: [
        { k: 'acc', t: 'bool', label: '전체 계정 롱숏 비율', def: true },
        { k: 'top', t: 'bool', label: '상위 트레이더 포지션 롱숏 비율', def: true },
        { k: 'taker', t: 'bool', label: '시장가 매수 / 매도 체결 비율', def: false }
    ]
});
var lsr = { acc: [], top: [], taker: [], timer: 0, seq: 0, of: '' };
function lsrPoints(list) {
    var out = [], lastT = null;
    list.forEach(function (p) { var t = candleStartOf(p.t); if (t == null) return; if (t === lastT) out[out.length - 1].value = p.v; else { out.push({ time: t, value: p.v }); lastT = t; } });
    return out;
}
// The 5-minute refresh downloaded all 500 rows of each of the three ratios again (1,500 rows, about 150 KB) where one or
// two new ones had come. It now asks only for the rows from the last one kept on, and keeps what the full answer would
// hold: the newest LSR_ROWS of the last 30 days (Binance keeps no more).
var LSR_ROWS = 500;
// Coming back to the app (or to the coin, or the interval) restarted the pane with nothing, and all 1,500 rows were
// downloaded again on every return. The rows of the last 4 coins and periods are kept: drawn at once on the way back,
// completed by the rows since (as the refresh does), and not asked for at all while each line already holds the sample
// of the period we are in (the exchange has nothing newer yet).
var LSR_KEEP = keepBox(4);
function lsrMerge(kept, rows, nowSec) {
    var from = rows.length ? rows[0].t : Infinity, cut = nowSec - 30 * 86400;
    var out = kept.filter(function (p) { return p.t < from && p.t >= cut; }).concat(rows);
    return out.length > LSR_ROWS ? out.slice(out.length - LSR_ROWS) : out;
}
function lsrLoad() {
    var sym = CF.symbol(), seq = ++lsr.seq, per = OI_PERIOD[CF.interval()] || '1h', of = sym + '|' + per, step = PERIOD_SEC[per] || 3600;
    if (lsr.of !== of) {
        var k = LSR_KEEP.get(of), cur = Math.floor(Date.now() / 1000 / step) * step;
        lsr.of = of; lsr.acc = k ? k.acc : []; lsr.top = k ? k.top : []; lsr.taker = k ? k.taker : [];
        if (k) {
            CF.refreshSub('lsr');
            if (['acc', 'top', 'taker'].every(function (n) { var l = lsr[n]; return l.length && l[l.length - 1].t === cur; })) return;
        }
    }
    function get(path, key, field) {
        var kept = lsr[key], last = kept.length ? kept[kept.length - 1].t : 0, missed = last ? Math.ceil((Date.now() / 1000 - last) / step) : Infinity;
        var tail = missed >= 0 && missed < LSR_ROWS - 10;
        // the whole history: on a 1h chart the predicted liquidation map asks for the same 500 hours of the first ratio
        var url = FAPI + '/futures/data/' + path + '?symbol=' + sym + '&period=' + per;
        return (tail ? getJson(url + '&startTime=' + last * 1000 + '&limit=' + (missed + 2)) : sharedJson(url + '&limit=' + LSR_ROWS)).then(function (rows) {
            if (seq !== lsr.seq || !Array.isArray(rows)) return;
            rows = rows.map(function (r) { return { t: Math.floor(r.timestamp / 1000), v: +r[field], long: +r.longAccount || +r.longPosition || 0 }; }).sort(function (a, b) { return a.t - b.t; });
            lsr[key] = tail ? lsrMerge(kept, rows, Date.now() / 1000) : rows;
        }).catch(function () { /* that line stays as it was */ });
    }
    Promise.all([get('globalLongShortAccountRatio', 'acc', 'longShortRatio'), get('topLongShortPositionRatio', 'top', 'longShortRatio'), get('takerlongshortRatio', 'taker', 'buySellRatio')])
        .then(function () { if (seq === lsr.seq) CF.refreshSub('lsr'); });
}
function lsrAt(list, t) {
    var end = (CF.nextOpen ? CF.nextOpen(t) : t + CF.secs()) - 1, lo = 0, hi = list.length - 1, best = -1;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (list[m].t <= end) { best = m; lo = m + 1; } else hi = m - 1; }
    return best >= 0 ? list[best] : null;
}
CF.registerSub('lsr', {
    name: 'L/S Ratio', color: function () { return '#F0B90B'; },
    create: function (pane, sid) {
        var opt = function (c) { return Object.assign({ color: c, lineWidth: 2, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false, priceFormat: { type: 'price', precision: 2, minMove: 0.01 }, autoscaleInfoProvider: CF.atLeast(0.2) }, sid ? { priceScaleId: sid } : {}); };
        var o = { acc: chart.addSeries(LW.LineSeries, opt('#F0B90B'), pane), top: chart.addSeries(LW.LineSeries, opt('#E040FB'), pane), taker: chart.addSeries(LW.LineSeries, opt('#00BCD4'), pane), pl: [] };
        if (!sid || sid === 'right') o.pl.push(o.acc.createPriceLine({ price: 1, color: 'rgba(132,142,156,.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false }));
        return o;
    },
    style: function (o) {
        var c = CF.S('lsr'), w = CF.subWidth('lsr', 2), li = CF.lineInk || function (x) { return x; };
        o.acc.applyOptions({ visible: c.acc, lineWidth: w, color: li('#F0B90B') });
        o.top.applyOptions({ visible: c.top, lineWidth: w, color: li('#E040FB') });
        o.taker.applyOptions({ visible: c.taker, lineWidth: 1, color: li('#00BCD4') });
    },
    setData: function (o) { o.acc.setData(lsrPoints(lsr.acc)); o.top.setData(lsrPoints(lsr.top)); o.taker.setData(lsrPoints(lsr.taker)); },
    legend: function (i) {
        var c = CF.candles()[i], cfg = CF.S('lsr'); if (!c) return '';
        var a = lsrAt(lsr.acc, c.time), t = lsrAt(lsr.top, c.time), k = lsrAt(lsr.taker, c.time), out = [];
        if (cfg.acc && a) out.push('<span style="color:' + legC('#F0B90B') + '">롱숏 ' + a.v.toFixed(2) + (a.long ? ' (롱 ' + (a.long * 100).toFixed(1) + '%)' : '') + '</span>');
        if (cfg.top && t) out.push('<span style="color:' + legC('#E040FB') + '">상위 ' + t.v.toFixed(2) + '</span>');
        if (cfg.taker && k) out.push('<span style="color:' + legC('#00BCD4') + '">테이커 ' + k.v.toFixed(2) + '</span>');
        return out.join(' ') || '<span style="color:' + CF.C.muted + '">롱숏 비율 · 최근 30일만 있어요</span>';
    }
});
CF.registerFeature('lsr', {
    byInterval: true,
    start: function () { lsrLoad(); lsr.timer = setInterval(function () { if (!document.hidden && CF.active()) lsrLoad(); }, 5 * 60000); },
    stop: function () {
        if (lsr.of && (lsr.acc.length || lsr.top.length || lsr.taker.length)) LSR_KEEP.set(lsr.of, { acc: lsr.acc, top: lsr.top, taker: lsr.taker });
        lsr.seq++; clearInterval(lsr.timer); lsr.timer = 0; lsr.acc = []; lsr.top = []; lsr.taker = []; lsr.of = '';
    }
});

window.__flow = { liqCollect: liqCollect, liqGroups: liqGroups, modelLiq: modelLiq, lmPeaks: lmPeaks, Book: Book, XB: XB, Heat: Heat, oi: oi, liq: liq, lmap: lmap, lmSwept: lmSwept, lmLeft: lmLeft, lmPick: lmPick, walls: walls, fund: fund, fundLoad: fundLoad, lsr: lsr, lsrLoad: lsrLoad, lsrMerge: lsrMerge, fmtUsd: fmtUsd, bookBands: bookBands, xSock: xSock, xHub: xHub, okxCt: okxCt };
})();
