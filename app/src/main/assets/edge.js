// 7-year measured edge meter: the higher-timeframe (4h / 12h / 1d) signals whose odds were measured on 2020-2026
// Binance USD-M 1h candles of 8 coins (tools/backtest/edge.js runs THIS file over the candles, so the app and the
// backtest can never drift apart). Pure functions only: no DOM, no network. pro.js feeds it candles and draws the card.
// Honesty rules: a bar with no verified signal is "no edge (~50%)"; odds are never added up across conditions; only
// rows with n >= 30 and both halves (before / after 2023-07) positive after a 0.10 % round-trip fee are used.
(function (root) {
'use strict';
var H = 3600000;
var TF = {
    '4h': { h: 4, q: 300, mB: 6, lB: 24, mL: '24시간', lL: '4일', name: '4시간봉' },
    '12h': { h: 12, q: 200, mB: 4, lB: 14, mL: '2일', lL: '7일', name: '12시간봉' },
    '1d': { h: 24, q: 150, mB: 5, lB: 20, mL: '5일', lL: '20일', name: '일봉' }
};
var TFS = ['4h', '12h', '1d'];

// rows: [{t, o, h, l, c, v, tb}] oldest first. Every number a signal reads at bar i uses bars <= i only
// (the delta quantiles, the 20/50-bar extremes and the average volume use bars before i).
// qFrom: compute the quantiles only from this index on (the app needs the last few bars; the backtest all of them).
function prep(rows, q, qFrom) {
    var n = rows.length, P = new Array(n), atr = 0, g = 0, l = 0, ema = 0, emaSum = 0, a200 = 2 / 201, i, j;
    var dps = new Array(n);
    for (i = 0; i < n; i++) {
        var r = rows[i], b = { t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v, tb: r.tb };
        b.dp = r.v > 0 ? (2 * r.tb - r.v) / r.v : 0;
        dps[i] = b.dp;
        var pc = i ? rows[i - 1].c : 0;
        var tr = i === 0 ? r.h - r.l : Math.max(r.h - r.l, Math.abs(r.h - pc), Math.abs(r.l - pc));
        atr = i < 14 ? (atr * i + tr) / (i + 1) : (atr * 13 + tr) / 14;
        b.atr = atr;
        if (i > 0) {
            var ch = r.c - pc, up = Math.max(ch, 0), dn = Math.max(-ch, 0);
            if (i <= 14) { g += up; l += dn; if (i === 14) { g /= 14; l /= 14; } }
            else { g = (g * 13 + up) / 14; l = (l * 13 + dn) / 14; }
            b.rsi = i >= 14 ? (l === 0 ? 100 : g === 0 ? 0 : 100 - 100 / (1 + g / l)) : null;
        } else b.rsi = null;
        b.g = g; b.l_ = l;
        if (i < 200) { emaSum += r.c; if (i === 199) ema = emaSum / 200; } else ema = ema + a200 * (r.c - ema);
        b.emaRaw = ema;
        b.ema = i >= 199 ? ema : null;
        if (i >= 20) {
            var mn = Infinity, mx = -Infinity, vs = 0;
            for (j = i - 20; j < i; j++) { if (rows[j].l < mn) mn = rows[j].l; if (rows[j].h > mx) mx = rows[j].h; vs += rows[j].v; }
            b.minLow20 = mn; b.maxHigh20 = mx; b.avgVol20 = vs / 20;
        } else { b.minLow20 = null; b.maxHigh20 = null; b.avgVol20 = 0; }
        if (i >= 50) { var m5 = -Infinity; for (j = i - 50; j < i; j++) if (rows[j].h > m5) m5 = rows[j].h; b.max50 = m5; } else b.max50 = null;
        b.hi90 = null; b.lo10 = null;
        P[i] = b;
    }
    for (i = Math.max(q, qFrom || 0); i < n; i++) quant(P[i], dps, i, q);
    return P;
}
function quant(b, dps, i, q) {
    var buf = dps.slice(i - q, i).sort(function (a, c) { return a - c; });
    b.lo10 = buf[Math.floor(q * 0.10)]; b.hi90 = buf[Math.floor(q * 0.90)];
}
// bar i as it looks while it is still forming (row = the candle so far), from the state of bar i-1
function partial(P, i, row, q, dps) {
    var p = P[i - 1], b = { t: row.t, o: row.o, h: row.h, l: row.l, c: row.c, v: row.v, tb: row.tb };
    b.dp = row.v > 0 ? (2 * row.tb - row.v) / row.v : 0;
    var tr = Math.max(row.h - row.l, Math.abs(row.h - p.c), Math.abs(row.l - p.c));
    b.atr = (p.atr * 13 + tr) / 14;
    var ch = row.c - p.c, gg = (p.g * 13 + Math.max(ch, 0)) / 14, ll = (p.l_ * 13 + Math.max(-ch, 0)) / 14;
    b.rsi = ll === 0 ? 100 : gg === 0 ? 0 : 100 - 100 / (1 + gg / ll);
    b.ema = p.ema != null ? p.emaRaw + 2 / 201 * (row.c - p.emaRaw) : null;
    var full = P[i];
    b.minLow20 = full.minLow20; b.maxHigh20 = full.maxHigh20; b.avgVol20 = full.avgVol20; b.max50 = full.max50;
    b.hi90 = full.hi90; b.lo10 = full.lo10;
    if (b.hi90 == null && dps && i >= q) quant(b, dps, i, q);
    return b;
}

// ---- conditions: f(b, p, h) -> true/false, val(b) -> the number to show ----
function okQ(b) { return b.hi90 != null && b.hi90 > b.lo10 + 1e-6; }       // flat-delta feeds (Hyperliquid) never fire
function vr(b) { return b.avgVol20 > 0 ? b.v / b.avgVol20 : 0; }
function rng(b) { return b.o > 0 ? (b.h - b.l) / b.o * 100 : 0; }
function wick(b) { return b.h > b.l ? (b.c - b.l) / (b.h - b.l) : 0; }
var C = {
    newHigh: { n: '20봉 신고가', f: function (b) { return b.maxHigh20 != null && b.h > b.maxHigh20; } },
    newLow: { n: '20봉 신저가', f: function (b) { return b.minLow20 != null && b.l < b.minLow20; } },
    dpHi: { n: '매수 델타 상위 10%', f: function (b) { return okQ(b) && b.dp > 0 && b.dp >= b.hi90; }, v: function (b) { return (b.dp >= 0 ? '+' : '') + Math.round(b.dp * 100) + '%'; } },
    dpLo: { n: '매도 델타 하위 10%', f: function (b) { return okQ(b) && b.dp < 0 && b.dp <= b.lo10; }, v: function (b) { return Math.round(b.dp * 100) + '%'; } },
    vol2: { n: '거래량 2배', f: function (b) { return vr(b) >= 2; }, v: function (b) { return vr(b).toFixed(1) + '배'; } },
    vol3: { n: '거래량 3배', f: function (b) { return vr(b) >= 3; }, v: function (b) { return vr(b).toFixed(1) + '배'; } },
    vol15: { n: '거래량 1.5배', f: function (b) { return vr(b) >= 1.5; }, v: function (b) { return vr(b).toFixed(1) + '배'; } },
    rsi70: { n: 'RSI 70 초과', f: function (b) { return b.rsi != null && b.rsi > 70; }, v: function (b) { return b.rsi == null ? '—' : b.rsi.toFixed(0); } },
    rsi75: { n: 'RSI 75 초과', f: function (b) { return b.rsi != null && b.rsi > 75; }, v: function (b) { return b.rsi == null ? '—' : b.rsi.toFixed(0); } },
    rsi35: { n: 'RSI 35 미만', f: function (b) { return b.rsi != null && b.rsi < 35; }, v: function (b) { return b.rsi == null ? '—' : b.rsi.toFixed(0); } },
    rsi30: { n: 'RSI 30 미만', f: function (b) { return b.rsi != null && b.rsi < 30; }, v: function (b) { return b.rsi == null ? '—' : b.rsi.toFixed(0); } },
    rng: { n: '봉 길이', f: function (b, p, h) { return rng(b) >= 0.8 * Math.sqrt(h); }, v: function (b) { return rng(b).toFixed(1) + '%'; } },
    wick: { n: '아랫꼬리 회복 40%', f: function (b) { return wick(b) >= 0.4; }, v: function (b) { return Math.round(wick(b) * 100) + '%'; } },
    up: { n: 'EMA200 위', f: function (b) { return b.ema != null && b.c > b.ema; } },
    dn: { n: 'EMA200 아래', f: function (b) { return b.ema != null && b.c < b.ema; } },
    brk20: { n: '종가 20봉 고점 돌파', f: function (b, p) { return b.maxHigh20 != null && p.maxHigh20 != null && b.c > b.maxHigh20 && p.c <= p.maxHigh20; } },
    brk50: { n: '종가 50봉 고점 돌파', f: function (b, p) { return b.max50 != null && p.max50 != null && b.c > b.max50 && p.c <= p.max50; } },
    bd20: { n: '종가 20봉 저점 이탈', f: function (b, p) { return b.minLow20 != null && p.minLow20 != null && b.c < b.minLow20 && p.c >= p.minLow20; } }
};
// conditions that read another timeframe's last CLOSED bar at this bar's close: f(X, closeTime, tOpen)
var XC = {
    d1Up: { n: '일봉 EMA200 위', f: function (X, tc) { var b = X.last('1d', tc); return !!b && b.ema != null && b.c > b.ema; } },
    d1Dn: { n: '일봉 EMA200 아래', f: function (X, tc) { var b = X.last('1d', tc); return !!b && b.ema != null && b.c < b.ema; } },
    h12Up: { n: '12시간봉 EMA200 위', f: function (X, tc) { var b = X.last('12h', tc); return !!b && b.ema != null && b.c > b.ema; } },
    h4bt: { n: '안쪽 4시간봉 매수 폭발', f: function (X, tc, to) { return X.any('4h', to, tc, ['newHigh', 'dpHi', 'vol2']); } },
    d1exh: { n: '같은 날 일봉 EXH', f: function (X, tc) { var b = X.last('1d', tc); return !!b && b.t + 24 * H === tc && X.is('1d', b, ['newLow', 'vol3', 'rng', 'wick']); } }
};

// dir: 1 long, -1 short. c: bar conditions, x: other-timeframe conditions. tf: where it is evaluated.
var DEFS = [
    { k: 'bt', dir: 1, name: '매수 폭발 돌파', c: ['newHigh', 'dpHi', 'vol2'] },
    { k: 'bt70', dir: 1, name: '매수 폭발 돌파 + RSI>70', c: ['newHigh', 'dpHi', 'vol2', 'rsi70'] },
    { k: 'bt75', dir: 1, name: '매수 폭발 돌파 + RSI>75', c: ['newHigh', 'dpHi', 'vol2', 'rsi75'] },
    { k: 'btUp', dir: 1, name: '매수 폭발 돌파 + EMA200 위', c: ['newHigh', 'dpHi', 'vol2', 'up'] },
    { k: 'exh', dir: 1, name: 'EXH 저점 소진', c: ['newLow', 'vol3', 'rng', 'wick'] },
    { k: 'exh35', dir: 1, name: 'EXH 저점 소진 + RSI<35', c: ['newLow', 'vol3', 'rng', 'wick', 'rsi35'] },
    { k: 'exhUp', dir: 1, name: 'EXH 저점 소진 + EMA200 위', c: ['newLow', 'vol3', 'rng', 'wick', 'up'] },
    { k: 'exhDn', dir: 1, name: 'EXH 저점 소진 + EMA200 아래', c: ['newLow', 'vol3', 'rng', 'wick', 'dn'] },
    { k: 'sc30', dir: 1, name: 'SC 투매 반등 + RSI<30', c: ['newLow', 'dpLo', 'vol2', 'rsi30'] },
    { k: 'brk20', dir: 1, name: '20봉 고점 돌파 + 거래량 2배 + EMA200 위', c: ['brk20', 'up', 'vol2'] },
    { k: 'brk50', dir: 1, name: '50봉 고점 돌파 + 거래량 1.5배 + EMA200 위', c: ['brk50', 'up', 'vol15'] },
    { k: 'bd20', dir: -1, name: '20봉 저점 이탈 + 매도 델타 + EMA200 아래', c: ['bd20', 'dn', 'dpLo'] },
    // across timeframes (each one measured on its own: never added up from the single rows)
    { k: 'bt70_d1Up', dir: 1, name: '매수 폭발 + RSI>70 + 일봉 EMA200 위', c: ['newHigh', 'dpHi', 'vol2', 'rsi70'], x: ['d1Up'], tfs: ['4h', '12h'] },
    { k: 'bt70_h12Up', dir: 1, name: '매수 폭발 + RSI>70 + 12시간봉 EMA200 위', c: ['newHigh', 'dpHi', 'vol2', 'rsi70'], x: ['h12Up'], tfs: ['4h'] },
    { k: 'bt_h4bt', dir: 1, name: '매수 폭발 + 안쪽 4시간봉도 매수 폭발', c: ['newHigh', 'dpHi', 'vol2'], x: ['h4bt'], tfs: ['12h', '1d'] },
    { k: 'exh35_d1Dn', dir: 1, name: 'EXH + RSI<35 + 일봉 EMA200 아래', c: ['newLow', 'vol3', 'rng', 'wick', 'rsi35'], x: ['d1Dn'], tfs: ['4h', '12h'] },
    { k: 'exh35_d1Up', dir: 1, name: 'EXH + RSI<35 + 일봉 EMA200 위', c: ['newLow', 'vol3', 'rng', 'wick', 'rsi35'], x: ['d1Up'], tfs: ['4h', '12h'] },
    { k: 'exh_d1exh', dir: 1, name: '12시간봉 EXH + 같은 날 일봉 EXH', c: ['newLow', 'vol3', 'rng', 'wick'], x: ['d1exh'], tfs: ['12h'] },
    { k: 'brk20_d1Up', dir: 1, name: '20봉 돌파 + 거래량 2배 + 일봉 EMA200 위', c: ['brk20', 'up', 'vol2'], x: ['d1Up'], tfs: ['4h', '12h'] }
];
function defsFor(tf) { return DEFS.filter(function (d) { return !d.tfs || d.tfs.indexOf(tf) >= 0; }); }
function condsMet(d, b, p, h) { var m = 0; for (var i = 0; i < d.c.length; i++) if (C[d.c[i]].f(b, p, h)) m++; return m; }
function fires(d, b, p, h, X, tf) {
    if (condsMet(d, b, p, h) !== d.c.length) return false;
    if (!d.x) return true;
    var tc = b.t + TF[tf].h * H;
    for (var i = 0; i < d.x.length; i++) if (!X || !XC[d.x[i]].f(X, tc, b.t)) return false;
    return true;
}
// the other-timeframe reader over prepared bars: byTf[tf] = P (closed bars only)
function makeX(byTf) {
    function lastIdx(tf, tc) {
        var P = byTf[tf]; if (!P || !P.length) return -1;
        var span = TF[tf].h * H, lo = 0, hi = P.length - 1, ans = -1;
        while (lo <= hi) { var m = (lo + hi) >> 1; if (P[m].t + span <= tc) { ans = m; lo = m + 1; } else hi = m - 1; }
        return ans;
    }
    var X = {
        last: function (tf, tc) { var j = lastIdx(tf, tc); return j >= 0 ? byTf[tf][j] : null; },
        is: function (tf, b, keys) { var P = byTf[tf], j = P.indexOf(b); if (j < 1) return false; for (var i = 0; i < keys.length; i++) if (!C[keys[i]].f(b, P[j - 1], TF[tf].h)) return false; return true; },
        any: function (tf, to, tc, keys) {
            var P = byTf[tf], j = lastIdx(tf, tc);
            for (; j >= 1 && P[j].t >= to; j--) {
                var ok = true;
                for (var i = 0; i < keys.length && ok; i++) ok = C[keys[i]].f(P[j], P[j - 1], TF[tf].h);
                if (ok) return true;
            }
            return false;
        }
    };
    return X;
}

// ---- measured table (generated by "node tools/backtest/edge.js <csv dir> --write"; do not edit by hand) ----
// @@EDGE_TABLE_BEGIN
var TABLE = {"4h":{"bt":{"n":723,"d":442,"w":50.6,"w1":50.9,"w2":50.4,"a":55.7,"a1":56.6,"a2":54.8,"m":0.57,"m1":0.62,"m2":0.52,"l":1.73,"t":2.3,"n1":340,"n2":383,"ok":true},"bt70":{"n":362,"d":253,"w":53.6,"w1":50.9,"w2":55.7,"a":57.5,"a1":56.5,"a2":58.2,"m":1.04,"m1":1.29,"m2":0.84,"l":1.61,"t":2.4,"n1":161,"n2":201,"ok":true},"bt75":{"n":191,"d":140,"w":51.8,"w1":48.1,"w2":54.5,"a":58.1,"a1":53.2,"a2":61.6,"m":0.88,"m1":0.42,"m2":1.21,"l":2.43,"t":2.1,"n1":79,"n2":112,"ok":true},"btUp":{"n":549,"d":356,"w":51,"w1":48.8,"w2":52.8,"a":55.7,"a1":55.8,"a2":55.7,"m":0.76,"m1":0.76,"m2":0.76,"l":2.33,"t":2.5,"n1":242,"n2":307,"ok":true},"exh":{"n":589,"d":215,"w":57.2,"w1":61.4,"w2":53.7,"a":44.8,"a1":47.4,"a2":42.7,"m":0.78,"m1":0.83,"m2":0.74,"l":0.35,"t":2.1,"n1":267,"n2":322,"ok":false},"exh35":{"n":389,"d":148,"w":59.4,"w1":62.7,"w2":56.6,"a":43.8,"a1":44.6,"a2":43.1,"m":1.19,"m1":1.22,"m2":1.16,"l":0.68,"t":2.2,"n1":177,"n2":212,"ok":false},"exhUp":{"n":138,"d":69,"w":51.4,"w1":60.6,"w2":43.1,"a":41.3,"a1":48.5,"a2":34.7,"m":0.25,"m1":-0.12,"m2":0.59,"l":0.36,"t":0.6,"n1":66,"n2":72,"ok":false},"exhDn":{"n":451,"d":176,"w":59,"w1":61.7,"w2":56.8,"a":45.9,"a1":47,"a2":45,"m":0.94,"m1":1.14,"m2":0.78,"l":0.35,"t":2.1,"n1":201,"n2":250,"ok":false},"sc30":{"n":416,"d":175,"w":55.5,"w1":57.2,"w2":54.2,"a":42.7,"a1":36.9,"a2":47,"m":0.63,"m1":0.4,"m2":0.81,"l":0.52,"t":2.7,"n1":180,"n2":236,"ok":false},"brk20":{"n":1252,"d":655,"w":49.8,"w1":48,"w2":51.5,"a":52.9,"a1":54.1,"a2":51.8,"m":1.42,"m1":2.12,"m2":0.79,"l":3.44,"t":3.5,"n1":586,"n2":666,"ok":true},"brk50":{"n":1478,"d":701,"w":49.1,"w1":46.3,"w2":51.7,"a":53,"a1":53.8,"a2":52.2,"m":1.4,"m1":1.98,"m2":0.83,"l":3.39,"t":4,"n1":734,"n2":744,"ok":true},"bd20":{"n":1073,"d":469,"w":46.5,"w1":45.5,"w2":47.4,"a":56,"a1":56.4,"a2":55.6,"m":-0.26,"m1":-0.18,"m2":-0.34,"l":-0.14,"t":-1.9,"n1":508,"n2":565,"ok":false},"bt70_d1Up":{"n":187,"d":143,"w":52.4,"w1":40.6,"w2":58.5,"a":62.6,"a1":57.8,"a2":65,"m":0.83,"m1":0.33,"m2":1.08,"l":1.76,"t":2.1,"n1":64,"n2":123,"ok":true},"bt70_h12Up":{"n":221,"d":171,"w":53.4,"w1":45.7,"w2":58.9,"a":61.1,"a1":58.7,"a2":62.8,"m":1.54,"m1":1.88,"m2":1.3,"l":2.47,"t":2.3,"n1":92,"n2":129,"ok":true},"exh35_d1Dn":{"n":213,"d":94,"w":56.3,"w1":61.3,"w2":53.4,"a":43.9,"a1":47.5,"a2":41.7,"m":0.45,"m1":0.02,"m2":0.7,"l":0.32,"t":0.8,"n1":80,"n2":133,"ok":false},"exh35_d1Up":{"n":153,"d":65,"w":61.4,"w1":60.8,"w2":62,"a":43.8,"a1":41.9,"a2":45.6,"m":2.13,"m1":2.33,"m2":1.94,"l":1.76,"t":2,"n1":74,"n2":79,"ok":false},"brk20_d1Up":{"n":753,"d":449,"w":51.3,"w1":46.9,"w2":54.5,"a":52.1,"a1":49.1,"a2":54.3,"m":1.62,"m1":2.76,"m2":0.76,"l":3.92,"t":2.6,"n1":324,"n2":429,"ok":false}},"12h":{"bt":{"n":192,"d":146,"w":58.3,"w1":57.1,"w2":59.1,"a":64.1,"a1":66.2,"a2":62.6,"m":1.97,"m1":1.76,"m2":2.11,"l":2.84,"t":3,"n1":77,"n2":115,"ok":true},"bt70":{"n":103,"d":84,"w":66,"w1":65.8,"w2":66.2,"a":66,"a1":68.4,"a2":64.6,"m":3.18,"m1":3.18,"m2":3.18,"l":5.01,"t":3.4,"n1":38,"n2":65,"ok":true},"bt75":{"n":58,"d":47,"w":70.7,"w1":77.8,"w2":67.5,"a":67.2,"a1":77.8,"a2":62.5,"m":3.73,"m1":6.72,"m2":2.38,"l":6.59,"t":2.9,"n1":18,"n2":40,"ok":true},"btUp":{"n":124,"d":104,"w":62.9,"w1":63.2,"w2":62.8,"a":61.3,"a1":60.5,"a2":61.6,"m":2.32,"m1":2.8,"m2":2.1,"l":2.84,"t":2.8,"n1":38,"n2":86,"ok":true},"exh":{"n":132,"d":47,"w":57.6,"w1":50.9,"w2":62.7,"a":55,"a1":49.1,"a2":59.5,"m":0.59,"m1":-0.31,"m2":1.26,"l":1.62,"t":0.6,"n1":57,"n2":75,"ok":false},"exh35":{"n":103,"d":38,"w":62.1,"w1":60.5,"w2":63.1,"a":58.8,"a1":60.5,"a2":57.8,"m":1.4,"m1":1.41,"m2":1.39,"l":2.24,"t":1.6,"n1":38,"n2":65,"ok":true},"exhUp":{"n":24,"d":13,"w":54.2,"w1":35.7,"w2":80,"a":52.2,"a1":28.6,"a2":88.9,"m":3.54,"m1":1.62,"m2":6.22,"l":5.49,"t":2.2,"n1":14,"n2":10,"ok":false},"exhDn":{"n":108,"d":41,"w":58.3,"w1":55.8,"w2":60,"a":55.6,"a1":55.8,"a2":55.4,"m":-0.07,"m1":-0.94,"m2":0.5,"l":0.76,"t":-0.1,"n1":43,"n2":65,"ok":false},"sc30":{"n":92,"d":52,"w":68.5,"w1":83.3,"w2":63.2,"a":54.9,"a1":60.9,"a2":52.9,"m":1.28,"m1":1.7,"m2":1.13,"l":0.84,"t":2.4,"n1":24,"n2":68,"ok":true},"brk20":{"n":321,"d":244,"w":55.8,"w1":58,"w2":53.7,"a":55.1,"a1":58,"a2":52.4,"m":2.56,"m1":3.44,"m2":1.73,"l":7.93,"t":3.4,"n1":157,"n2":164,"ok":true},"brk50":{"n":460,"d":318,"w":51.7,"w1":54.3,"w2":49.6,"a":51.3,"a1":57.1,"a2":46.4,"m":2.09,"m1":3.18,"m2":1.18,"l":6.18,"t":3.8,"n1":210,"n2":250,"ok":false},"bd20":{"n":359,"d":177,"w":44,"w1":43.2,"w2":44.6,"a":52.8,"a1":51.1,"a2":54,"m":0.18,"m1":0.65,"m2":-0.14,"l":1.15,"t":0.6,"n1":146,"n2":213,"ok":false},"bt70_d1Up":{"n":66,"d":60,"w":65.2,"w1":73.3,"w2":62.7,"a":65.2,"a1":73.3,"a2":62.7,"m":2.59,"m1":5.59,"m2":1.71,"l":3.67,"t":2.3,"n1":15,"n2":51,"ok":true},"bt_h4bt":{"n":121,"d":99,"w":57.9,"w1":59.2,"w2":56.9,"a":64.5,"a1":71.4,"a2":59.7,"m":1.89,"m1":2.19,"m2":1.68,"l":1.92,"t":3,"n1":49,"n2":72,"ok":true},"exh35_d1Dn":{"n":74,"d":32,"w":56.8,"w1":55.2,"w2":57.8,"a":56.8,"a1":58.6,"a2":55.6,"m":0.63,"m1":0.19,"m2":0.91,"l":1.93,"t":0.6,"n1":29,"n2":45,"ok":true},"exh35_d1Up":{"n":29,"d":15,"w":75.9,"w1":77.8,"w2":75,"a":64.3,"a1":66.7,"a2":63.2,"m":3.36,"m1":5.32,"m2":2.48,"l":3.04,"t":3.4,"n1":9,"n2":20,"ok":false},"exh_d1exh":{"n":18,"d":9,"w":61.1,"w1":60,"w2":61.5,"a":61.1,"a1":60,"a2":61.5,"m":2.51,"m1":2.1,"m2":2.67,"l":1.95,"t":0.9,"n1":5,"n2":13,"ok":false},"brk20_d1Up":{"n":250,"d":196,"w":53.2,"w1":56.4,"w2":50.7,"a":53.6,"a1":58.2,"a2":50,"m":2.57,"m1":4.07,"m2":1.39,"l":9.01,"t":2.7,"n1":110,"n2":140,"ok":false}},"1d":{"bt":{"n":67,"d":63,"w":55.2,"w1":52.2,"w2":56.8,"a":64.2,"a1":52.2,"a2":70.5,"m":0.6,"m1":-3.11,"m2":2.55,"l":5.59,"t":0.3,"n1":23,"n2":44,"ok":false},"bt70":{"n":40,"d":37,"w":52.5,"w1":50,"w2":53.6,"a":65,"a1":50,"a2":71.4,"m":0.58,"m1":-5.42,"m2":3.15,"l":8.91,"t":0.3,"n1":12,"n2":28,"ok":false},"bt75":{"n":19,"d":18,"w":57.9,"w1":33.3,"w2":62.5,"a":68.4,"a1":0,"a2":81.3,"m":-0.75,"m1":-13.57,"m2":1.66,"l":9.11,"t":-0.3,"n1":3,"n2":16,"ok":false},"btUp":{"n":47,"d":46,"w":48.9,"w1":40,"w2":51.4,"a":61.7,"a1":40,"a2":67.6,"m":-0.38,"m1":-6.83,"m2":1.36,"l":7.39,"t":-0.2,"n1":10,"n2":37,"ok":false},"exh":{"n":67,"d":31,"w":61.2,"w1":48.3,"w2":71.1,"a":59.1,"a1":55.2,"a2":62.2,"m":3.75,"m1":2.05,"m2":5.05,"l":6.68,"t":2.4,"n1":29,"n2":38,"ok":true},"exh35":{"n":51,"d":25,"w":70.6,"w1":56.5,"w2":82.1,"a":64,"a1":56.5,"a2":70.4,"m":5.31,"m1":3.64,"m2":6.67,"l":7.89,"t":2.9,"n1":23,"n2":28,"ok":true},"exhUp":{"n":7,"d":5,"w":42.9,"w1":100,"w2":33.3,"a":28.6,"a1":100,"a2":16.7,"m":0.28,"m1":18.16,"m2":-2.7,"l":4.94,"t":0.1,"n1":1,"n2":6,"ok":false},"exhDn":{"n":60,"d":30,"w":63.3,"w1":46.4,"w2":78.1,"a":62.7,"a1":53.6,"a2":71,"m":4.15,"m1":1.47,"m2":6.5,"l":6.89,"t":2.5,"n1":28,"n2":32,"ok":true},"sc30":{"n":35,"d":21,"w":51.4,"w1":50,"w2":51.9,"a":40,"a1":62.5,"a2":33.3,"m":-3.45,"m1":-1.77,"m2":-3.95,"l":-2.62,"t":-2.2,"n1":8,"n2":27,"ok":false},"brk20":{"n":125,"d":111,"w":47.2,"w1":55.8,"w2":41.1,"a":47.2,"a1":42.3,"a2":50.7,"m":7.8,"m1":15.48,"m2":2.33,"l":20.57,"t":2,"n1":52,"n2":73,"ok":false},"brk50":{"n":201,"d":168,"w":53.2,"w1":61.3,"w2":47.9,"a":50.2,"a1":53.8,"a2":47.9,"m":7.61,"m1":15.05,"m2":2.68,"l":18.75,"t":2.9,"n1":80,"n2":121,"ok":false},"bd20":{"n":150,"d":84,"w":54.7,"w1":52.9,"w2":55.6,"a":57.1,"a1":49,"a2":61.2,"m":1.49,"m1":1.49,"m2":1.49,"l":4.12,"t":2,"n1":51,"n2":99,"ok":false},"bt_h4bt":{"n":43,"d":41,"w":58.1,"w1":63.6,"w2":56.3,"a":69.8,"a1":54.5,"a2":75,"m":0.78,"m1":-0.32,"m2":1.16,"l":5.73,"t":0.4,"n1":11,"n2":32,"ok":false}}};
var FORM = {"4h":{"bt":{"50":{"all":{"n":194,"p":45.9},"miss1":{"n":2712,"p":11.1}},"75":{"all":{"n":406,"p":70.4},"miss1":{"n":3510,"p":8.4}}},"bt70":{"50":{"all":{"n":123,"p":46.3},"miss1":{"n":1051,"p":10.4}},"75":{"all":{"n":238,"p":67.2},"miss1":{"n":1423,"p":7.8}}},"bt75":{"50":{"all":{"n":77,"p":45.5},"miss1":{"n":589,"p":9}},"75":{"all":{"n":136,"p":67.6},"miss1":{"n":937,"p":5.9}}},"btUp":{"50":{"all":{"n":155,"p":42.6},"miss1":{"n":1937,"p":11.4}},"75":{"all":{"n":303,"p":68.6},"miss1":{"n":2578,"p":8.7}}},"exh":{"50":{"all":{"n":117,"p":82.9},"miss1":{"n":2722,"p":8.1}},"75":{"all":{"n":325,"p":89.8},"miss1":{"n":4161,"p":4.9}}},"exh35":{"50":{"all":{"n":91,"p":79.1},"miss1":{"n":1314,"p":9.3}},"75":{"all":{"n":228,"p":82.5},"miss1":{"n":1806,"p":7.2}}},"exhUp":{"50":{"all":{"n":27,"p":81.5},"miss1":{"n":876,"p":5.6}},"75":{"all":{"n":75,"p":90.7},"miss1":{"n":1607,"p":2.7}}},"exhDn":{"50":{"all":{"n":90,"p":77.8},"miss1":{"n":1963,"p":8.9}},"75":{"all":{"n":250,"p":88},"miss1":{"n":2879,"p":5.7}}},"sc30":{"50":{"all":{"n":144,"p":56.9},"miss1":{"n":788,"p":14.5}},"75":{"all":{"n":278,"p":65.8},"miss1":{"n":1194,"p":9}}},"brk20":{"50":{"all":{"n":221,"p":85.5},"miss1":{"n":2170,"p":21.5}},"75":{"all":{"n":593,"p":89.4},"miss1":{"n":3706,"p":13.3}}},"brk50":{"50":{"all":{"n":370,"p":83.5},"miss1":{"n":2404,"p":19.5}},"75":{"all":{"n":877,"p":86.5},"miss1":{"n":5189,"p":8.3}}},"bd20":{"50":{"all":{"n":849,"p":41.9},"miss1":{"n":9947,"p":2.8}},"75":{"all":{"n":954,"p":60.7},"miss1":{"n":8050,"p":3.1}}}},"12h":{"bt":{"50":{"all":{"n":65,"p":47.7},"miss1":{"n":882,"p":9}},"75":{"all":{"n":118,"p":72},"miss1":{"n":1115,"p":6.5}}},"bt70":{"50":{"all":{"n":41,"p":46.3},"miss1":{"n":326,"p":8.3}},"75":{"all":{"n":76,"p":67.1},"miss1":{"n":463,"p":7.6}}},"bt75":{"50":{"all":{"n":25,"p":40},"miss1":{"n":209,"p":6.2}},"75":{"all":{"n":42,"p":54.8},"miss1":{"n":320,"p":6.9}}},"btUp":{"50":{"all":{"n":49,"p":42.9},"miss1":{"n":574,"p":7}},"75":{"all":{"n":89,"p":67.4},"miss1":{"n":784,"p":5.4}}},"exh":{"50":{"all":{"n":19,"p":84.2},"miss1":{"n":839,"p":6.1}},"75":{"all":{"n":42,"p":85.7},"miss1":{"n":1278,"p":4.9}}},"exh35":{"50":{"all":{"n":18,"p":83.3},"miss1":{"n":356,"p":8.4}},"75":{"all":{"n":33,"p":84.8},"miss1":{"n":519,"p":9.4}}},"exhUp":{"50":{"all":{"n":2,"p":100},"miss1":{"n":289,"p":4.2}},"75":{"all":{"n":7,"p":100},"miss1":{"n":487,"p":1.8}}},"exhDn":{"50":{"all":{"n":17,"p":82.4},"miss1":{"n":569,"p":6.5}},"75":{"all":{"n":35,"p":82.9},"miss1":{"n":833,"p":6}}},"sc30":{"50":{"all":{"n":35,"p":42.9},"miss1":{"n":232,"p":12.9}},"75":{"all":{"n":64,"p":62.5},"miss1":{"n":402,"p":8}}},"brk20":{"50":{"all":{"n":65,"p":92.3},"miss1":{"n":769,"p":18.6}},"75":{"all":{"n":163,"p":92.6},"miss1":{"n":1240,"p":10.5}}},"brk50":{"50":{"all":{"n":123,"p":87},"miss1":{"n":872,"p":17.9}},"75":{"all":{"n":275,"p":90.5},"miss1":{"n":1715,"p":7.9}}},"bd20":{"50":{"all":{"n":288,"p":50.7},"miss1":{"n":2854,"p":3.7}},"75":{"all":{"n":331,"p":70.1},"miss1":{"n":2303,"p":3}}}},"1d":{"bt":{"50":{"all":{"n":13,"p":46.2},"miss1":{"n":319,"p":11.6}},"75":{"all":{"n":43,"p":88.4},"miss1":{"n":453,"p":4}}},"bt70":{"50":{"all":{"n":6,"p":66.7},"miss1":{"n":132,"p":12.1}},"75":{"all":{"n":26,"p":80.8},"miss1":{"n":191,"p":5.8}}},"bt75":{"50":{"all":{"n":3,"p":66.7},"miss1":{"n":87,"p":6.9}},"75":{"all":{"n":12,"p":83.3},"miss1":{"n":141,"p":2.8}}},"btUp":{"50":{"all":{"n":8,"p":50},"miss1":{"n":212,"p":11.8}},"75":{"all":{"n":28,"p":89.3},"miss1":{"n":312,"p":4.2}}},"exh":{"50":{"all":{"n":5,"p":100},"miss1":{"n":311,"p":10.6}},"75":{"all":{"n":34,"p":97.1},"miss1":{"n":555,"p":3.2}}},"exh35":{"50":{"all":{"n":4,"p":100},"miss1":{"n":165,"p":14.5}},"75":{"all":{"n":27,"p":92.6},"miss1":{"n":207,"p":6.8}}},"exhUp":{"50":{"all":{"n":0,"p":0},"miss1":{"n":79,"p":2.5}},"75":{"all":{"n":2,"p":100},"miss1":{"n":208,"p":0}}},"exhDn":{"50":{"all":{"n":5,"p":100},"miss1":{"n":237,"p":12.7}},"75":{"all":{"n":32,"p":96.9},"miss1":{"n":381,"p":4.7}}},"sc30":{"50":{"all":{"n":10,"p":20},"miss1":{"n":70,"p":11.4}},"75":{"all":{"n":7,"p":85.7},"miss1":{"n":144,"p":11.8}}},"brk20":{"50":{"all":{"n":13,"p":76.9},"miss1":{"n":309,"p":16.8}},"75":{"all":{"n":58,"p":91.4},"miss1":{"n":554,"p":9.4}}},"brk50":{"50":{"all":{"n":20,"p":90},"miss1":{"n":312,"p":28.5}},"75":{"all":{"n":104,"p":94.2},"miss1":{"n":795,"p":10.4}}},"bd20":{"50":{"all":{"n":92,"p":35.9},"miss1":{"n":1324,"p":3.7}},"75":{"all":{"n":125,"p":64.8},"miss1":{"n":1085,"p":3.2}}}}};
var META = {"from":"2020-01-01","to":"2026-12-14","coins":8,"fee":0.1};
// @@EDGE_TABLE_END

function stat(tf, k) { var t = TABLE[tf] && TABLE[tf][k]; return t && t.ok ? t : null; }

// The live read. kl[tf] = Binance kline rows ([openTime, o, h, l, c, v, closeTime, quoteVol, trades, takerBuyBase, ...])
// with the forming candle last. now: ms. Returns what the card shows; nothing here is a forecast beyond the table.
function rowsOf(k) {
    return k.map(function (r) { return { t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5], tb: +r[9], ct: +r[6] }; });
}
function evaluate(kl, now) {
    var byTf = {}, form = {}, out = { hits: [], forming: [], atr: {}, ema: {}, rsi: {} };
    TFS.forEach(function (tf) {
        var k = kl[tf];
        if (!Array.isArray(k) || k.length < TF[tf].q + 30) return;
        var rows = rowsOf(k), last = rows[rows.length - 1], closed = last.ct >= now ? rows.slice(0, -1) : rows;
        // quantiles for the last 40 closed bars: the hit window (mB bars) plus the 4h bars a 12h / 1d hit looks inside
        var P = prep(closed, TF[tf].q, closed.length - Math.max(TF[tf].mB + 2, 40));
        byTf[tf] = P;
        if (closed.length < rows.length) form[tf] = last;
        var lb = P[P.length - 1];
        out.atr[tf] = lb.atr; out.ema[tf] = lb.ema; out.rsi[tf] = lb.rsi;
    });
    var X = makeX(byTf);
    TFS.forEach(function (tf) {
        var P = byTf[tf]; if (!P) return;
        var n = P.length, cfg = TF[tf];
        defsFor(tf).forEach(function (d) {
            var s = stat(tf, d.k); if (!s) return;
            // a signal counts while its measured holding window (mB bars) has not run out
            for (var a = 0; a < cfg.mB && n - 1 - a >= 1; a++) {
                var i = n - 1 - a, b = P[i];
                if (!fires(d, b, P[i - 1], cfg.h, X, tf)) continue;
                var atr = b.atr;
                out.hits.push({ tf: tf, k: d.k, fam: tf + ':' + d.c[0] + '+' + d.c[1], dir: d.dir, done: resolved(P, i, form[tf], d.dir, b.c + d.dir * atr, b.c - d.dir * atr), name: d.name, barsAgo: a, t: b.t, close: b.c, atr: atr,
                    tp: b.c + d.dir * atr, sl: b.c - d.dir * atr, wick: d.c.indexOf('wick') >= 0 ? { lo: b.l, hi: b.h, c: b.c } : null, s: s,
                    conds: d.c.map(function (key) { return { n: C[key].n, ok: true, v: C[key].v ? C[key].v(b) : '' }; }).concat((d.x || []).map(function (key) { return { n: XC[key].n, ok: true, v: '' }; })) });
                break;
            }
        });
        // the forming candle: base rules only (no other-timeframe parts), shown at one condition short or better
        var row = form[tf];
        if (row && n >= cfg.q + 2) {
            // the forming bar's quantiles / extremes come from the closed bars before it
            var fb = formingView(P, row, cfg);
            var frac = Math.max(0, Math.min(1, (now - row.t) / (cfg.h * H)));
            defsFor(tf).forEach(function (d) {
                if (d.x) return;
                var s = stat(tf, d.k); if (!s) return;
                var met = condsMet(d, fb, P[n - 1], cfg.h);
                if (met < d.c.length - 1) return;
                var fk = frac >= 0.75 ? '75' : frac >= 0.5 ? '50' : '';
                var fr = fk && FORM[tf] && FORM[tf][d.k] && FORM[tf][d.k][fk];
                out.forming.push({ tf: tf, k: d.k, fam: tf + ':' + d.c[0] + '+' + d.c[1], dir: d.dir, name: d.name, met: met, total: d.c.length, frac: frac, s: s,
                    conf: fr ? (met === d.c.length ? fr.all : fr.miss1) : null,
                    conds: d.c.map(function (key) { return { n: C[key].n, ok: C[key].f(fb, P[n - 1], cfg.h), v: C[key].v ? C[key].v(fb) : '' }; }) });
            });
        }
    });
    // strongest first: just-closed before older, then by the measured +/-1 ATR odds
    // (a hit whose +/-1 ATR race already ended goes after the live ones)
    out.hits.sort(function (a, b) { return (a.done ? 1 : 0) - (b.done ? 1 : 0) || a.barsAgo - b.barsAgo || b.s.a - a.s.a; });
    out.forming.sort(function (a, b) { return (b.met / b.total) - (a.met / a.total) || b.s.a - a.s.a; });
    return out;
}
// has the +/-1 ATR race of the hit at bar i already ended? The closed bars after it, then the forming candle; the stop
// is checked first inside a bar, as in the backtest. 'tp', 'sl' or null (still open).
function resolved(P, i, row, dir, tp, sl) {
    var bars = P.slice(i + 1), k, f;
    if (row) bars.push(row);
    for (k = 0; k < bars.length; k++) {
        f = bars[k];
        if (dir > 0 ? f.l <= sl : f.h >= sl) return 'sl';
        if (dir > 0 ? f.h >= tp : f.l <= tp) return 'tp';
    }
    return null;
}
// the forming candle as bar n after the closed bars P, built the way prep() builds a bar (extremes, average volume and
// delta quantiles from the bars before it; RSI / EMA / ATR carried from the last closed bar)
function formingView(P, row, cfg) {
    var n = P.length, nx = { maxHigh20: -Infinity, minLow20: Infinity, avgVol20: 0, max50: -Infinity }, j, vs = 0;
    for (j = n - 20; j < n; j++) { if (P[j].h > nx.maxHigh20) nx.maxHigh20 = P[j].h; if (P[j].l < nx.minLow20) nx.minLow20 = P[j].l; vs += P[j].v; }
    nx.avgVol20 = vs / 20;
    for (j = n - 50; j < n; j++) if (P[j].h > nx.max50) nx.max50 = P[j].h;
    quant(nx, P.map(function (b) { return b.dp; }), n, cfg.q);
    return partial(P.concat([nx]), n, row, cfg.q, null);
}

root.CF_EDGE = { TF: TF, TFS: TFS, C: C, XC: XC, DEFS: DEFS, defsFor: defsFor, prep: prep, partial: partial, quant: quant,
    condsMet: condsMet, fires: fires, resolved: resolved, makeX: makeX, evaluate: evaluate, stat: stat, formingView: formingView,
    TABLE: TABLE, FORM: FORM, META: META };
})(typeof window !== 'undefined' ? window : this);
