// Auto analysis ("자동 분석"): one tap draws what a chart reader would mark by hand, found in the loaded candles:
//  - support and resistance: price levels where three or more swing highs/lows lined up (the nearest one each side)
//  - a trend line: the latest line through swing lows (or highs) that price has kept to since, touched three times or more
//  - open fair value gaps (FVG): a candle that left a gap between the one before and the one after, not yet traded back
//  - the swing structure (higher highs and lows, or lower), said in one word in the legend
//  - from patterns.js: a channel / triangle / wedge (the last two swing highs and lows as two lines; it replaces the separate
//    trend lines), and a forming harmonic pattern (Gartley, Bat, Butterfly) with the zone where D should end
// Swing points are fractals (a high with 4 lower highs each side), drawn as small dots only where they make a line, so the
// reason for each line is visible without a marker on every swing.
// Backtest (2026-12-05, Bitstamp BTC/USD 2025-01 ~ 2026-12, 15m · 1h · 4h, tools/backtest/autoan.js): on the first touch,
// price moved 1 ATR away from the line before closing 1 ATR through it 58-63 % of the time, against 45-53 % for decoy lines
// of the same shape at a random distance. Trend lines were the weakest of the three (+3 to +10 points).
// Patterns (2026-12-06, Bitstamp BTC/USD 2018-01 ~ 2026-12, tools/backtest/patterns.js): price came back 2 ATR from the
// harmonic D zone 57-69 % of the time against 38-45 % for decoys; triangle and wedge sides +5 to +15 points, channel sides
// +3 to +8. Left out because they did no better than chance: double tops / bottoms, head and shoulders, broadening
// formations, the Crab.
(function () {
'use strict';
var CF = window.CF;
if (!CF) return;

// ---- detection (pure, also run by tools/backtest/autoan.js) ----------------------------------------------------------
function atr(cs, n) {
    var s = 0, i, tr;
    for (i = 0; i < cs.length; i++) {
        tr = i ? Math.max(cs[i].high - cs[i].low, Math.abs(cs[i].high - cs[i - 1].close), Math.abs(cs[i].low - cs[i - 1].close)) : cs[i].high - cs[i].low;
        s = i < n ? (s * i + tr) / (i + 1) : (s * (n - 1) + tr) / n;
    }
    return s;
}
function pivots(cs, k, from, to) {
    var out = [], i, j, hi, lo;
    for (i = Math.max(from, k); i <= to - k; i++) {
        hi = lo = true;
        for (j = 1; j <= k && (hi || lo); j++) {
            if (cs[i - j].high >= cs[i].high || cs[i + j].high > cs[i].high) hi = false;
            if (cs[i - j].low <= cs[i].low || cs[i + j].low < cs[i].low) lo = false;
        }
        if (hi) out.push({ i: i, p: cs[i].high, hi: true });
        if (lo) out.push({ i: i, p: cs[i].low, hi: false });
    }
    return out;
}
// swing points within `tol` of each other (a band at most 2 x tol wide) form a level; highs and lows count alike,
// since an old resistance is often the next support
function levels(pv, tol, min) {
    var ps = pv.slice().sort(function (a, b) { return a.p - b.p; }), cl = [], cur = null, i;
    for (i = 0; i < ps.length; i++) {
        if (cur && ps[i].p - cur.lo <= tol * 2) { cur.pts.push(ps[i]); cur.hi = ps[i].p; }
        else { cur = { lo: ps[i].p, hi: ps[i].p, pts: [ps[i]] }; cl.push(cur); }
    }
    return cl.filter(function (c) { return c.pts.length >= min; }).map(function (c) {
        var s = 0, first = Infinity; c.pts.forEach(function (p) { s += p.p; if (p.i < first) first = p.i; });
        c.pts.sort(function (a, b) { return a.i - b.i; });
        return { price: s / c.pts.length, lo: c.lo, hi: c.hi, touches: c.pts.length, first: first, pts: c.pts };
    });
}
// the latest line through two swing lows (up) or highs (down) with no close beyond it by more than `tol` since, touched by
// at least `min` swing points
function trendline(cs, pv, tol, last, up, min) {
    var ps = pv.filter(function (p) { return p.hi !== up; }), best = null, a, b, i, j;
    if (ps.length > 24) ps = ps.slice(ps.length - 24);
    for (b = ps.length - 1; b >= Math.max(1, ps.length - 8); b--) {
        if (best && best.end > ps[b].i) break;
        for (a = b - 1; a >= 0; a--) {
            var A = ps[a], B = ps[b];
            if (B.i - A.i < 6 || (up ? B.p <= A.p : B.p >= A.p)) continue;
            var sl = (B.p - A.p) / (B.i - A.i), ok = true;
            for (j = A.i + 1; j <= last && ok; j++) {
                var y = A.p + sl * (j - A.i);
                if (up ? cs[j].close < y - tol : cs[j].close > y + tol) ok = false;
            }
            if (!ok) continue;
            var t = [];
            for (i = 0; i < ps.length; i++) if (ps[i].i >= A.i && Math.abs(ps[i].p - (A.p + sl * (ps[i].i - A.i))) <= tol) t.push(ps[i]);
            if (t.length < min) continue;
            var c = { a: A, slope: sl, touches: t.length, pts: t, up: up, end: t[t.length - 1].i };
            if (!best || c.end > best.end || (c.end === best.end && c.touches > best.touches)) best = c;
        }
    }
    return best;
}
// open gaps: candle i-2 and candle i do not overlap; a gap shrinks as price trades into it and ends once it is crossed
function gaps(cs, from, last, minSize) {
    var out = [], i, j;
    for (i = Math.max(from, 2); i <= last; i++) {
        var g = null;
        if (cs[i].low > cs[i - 2].high && cs[i].low - cs[i - 2].high >= minSize) g = { i: i - 1, top: cs[i].low, bot: cs[i - 2].high, up: true };
        else if (cs[i].high < cs[i - 2].low && cs[i - 2].low - cs[i].high >= minSize) g = { i: i - 1, top: cs[i - 2].low, bot: cs[i].high, up: false };
        if (!g) continue;
        for (j = i + 1; j <= last && g; j++) {
            if (g.up) { if (cs[j].low <= g.bot) g = null; else if (cs[j].low < g.top) g.top = cs[j].low; }
            else { if (cs[j].high >= g.top) g = null; else if (cs[j].high > g.bot) g.bot = cs[j].high; }
        }
        if (g && g.top - g.bot >= minSize * 0.5) out.push(g);
    }
    return out;
}
function structure(pv) {
    var H = pv.filter(function (p) { return p.hi; }), L = pv.filter(function (p) { return !p.hi; });
    if (H.length < 2 || L.length < 2) return 0;
    var hh = H[H.length - 1].p > H[H.length - 2].p, hl = L[L.length - 1].p > L[L.length - 2].p;
    return hh && hl ? 1 : !hh && !hl ? -1 : 0;
}
var LOOK = 300;
function analyze(cs, last) {
    var from = Math.max(0, last - LOOK), a = atr(cs.slice(Math.max(0, last - 100), last + 1), 14);
    var pv = pivots(cs, 4, from, last);
    return {
        atr: a, pivots: pv, levels: levels(pv, a * 0.5, 3),
        up: trendline(cs, pv, a * 0.3, last, true, 3), down: trendline(cs, pv, a * 0.3, last, false, 3),
        gaps: gaps(cs, Math.max(2, last - 150), last, a * 0.3), trend: structure(pv)
    };
}

// ---- what is shown: the nearest of each kind, within reach of the price ---------------------------------------------
CF.defineSettings('auto', {
    title: '자동 분석', onChange: function () { st.key = ''; compute(); CF.redrawNow(); CF.scheduleLegend(); },
    fields: [
        { t: 'sec', label: '그릴 것' },
        { k: 'sr', t: 'bool', label: '지지 · 저항', def: true },
        { k: 'htf', t: 'bool', label: '큰 흐름 지지 · 저항', sub: '한 단계 큰 봉(15분 → 4시간, 1시간 → 일봉 …)에서 찾은 것', def: true },
        { k: 'tl', t: 'bool', label: '추세선', def: true },
        { k: 'ch', t: 'bool', label: '채널 · 삼각수렴 · 쐐기', def: true },
        { k: 'fib', t: 'bool', label: '피보나치 되돌림', def: true },
        { k: 'fvg', t: 'bool', label: 'FVG (빈 구간)', def: true },
        { k: 'ob', t: 'bool', label: '오더블록 (OB)', def: true },
        { k: 'harm', t: 'bool', label: '하모닉 (가틀리 · 배트 · 나비)', def: true },
        { k: 'more', t: 'bool', label: '한 단계 먼 것까지', def: false },
        { t: 'custom', build: function () { return pinRow(); } },
        { t: 'note', label: '지지 · 저항: 고점 · 저점이 세 번 이상 멈춘 가격대. 띠의 폭이 그 범위입니다.\n추세선: 저점(고점)을 세 번 이상 이은 선 중 아직 깨지지 않은 가장 최근 선. 점선은 앞으로 이어 그린 부분입니다.\nFVG: 가격이 너무 빨리 지나가 거래가 비어 있는 구간. 가격이 다시 지나가면 지워집니다.\n작은 점: 선을 만든 고점 · 저점입니다. 봉이 마감할 때마다 다시 찾습니다.\n채널: 최근 고점 둘과 저점 둘을 이은 두 선. 나란하면 채널, 좁아지면 삼각수렴 · 쐐기입니다. 채널이 있으면 따로 그리는 추세선은 숨깁니다.\n하모닉: X · A · B · C 파동의 비율이 가틀리 · 배트 · 나비에 맞을 때, D가 끝날 것으로 보는 구간(PRZ)을 상자로 그립니다.\n큰 흐름: 지금 봉보다 한 단계 큰 봉의 지지 · 저항 하나씩(회색 선). 지금 봉의 선과 겹치면 그 선을 굵게만 합니다.\n선은 지금 보는 봉의 최근 300개로 찾아 봉이 마감할 때마다 다시 그립니다. 4시간봉이면 약 50일, 일봉이면 약 300일 범위입니다. 계속 둘 선은 \'지금 선 고정\'으로 그림으로 옮기세요.\n피보나치: 마지막 큰 파동(점선)의 0.382 · 0.5 · 0.618 · 0.786 되돌림. 되돌림이 시작점을 넘으면 지웁니다.\nOB(오더블록): 고점(저점)을 뚫은 움직임이 시작된 마지막 반대색 봉. 가격이 아직 돌아오지 않은 가장 가까운 것만 그립니다.' },
        { t: 'note', label: '백테스트(BTC 2년, 15분 · 1시간 · 4시간봉): 처음 닿았을 때 선에서 튕긴 비율이 58~63%로, 같은 모양의 무작위 선(45~53%)보다 높았습니다. 추세선이 가장 약했습니다.\n패턴(BTC 2018~2026, 15분 · 1시간봉): 하모닉 구간에서 ATR 2배 반등이 57~69%(무작위 위치 38~45%), 삼각수렴 · 쐐기 선은 +5~15%p, 채널 선은 +3~8%p. 큰 흐름 지지 · 저항은 지금 봉에서 +4~16%p(큰 봉의 추세선 · 피보나치는 지금 봉에서 무작위와 차이가 없어 넣지 않음).\n피보나치 되돌림 선은 ATR 2배 반등 59~63%(무작위 27~33%), OB는 59~62%(37~43%).\n쌍봉 · 헤드앤숄더 · 확장형 · 크랩, BOS · CHoCH 신호, 유동성 스윕은 무작위와 차이가 없어 넣지 않았습니다. 지나간 기록이며 예측 · 매매 조언이 아닙니다.' }
    ]
});
var st = { key: '', r: null, p: null, show: null, off: null, offT: null, offAx: null, anim: 0 };
function pick() {
    var c = CF.S('auto'), r = st.r, cs = CF.candles(), n = cs.length;
    if (!r || !n) return null;
    var px = cs[n - 1].close, A = r.atr, reach = A * 10, cnt = c.more ? 2 : 1, out = { sup: [], res: [], lines: [], gaps: [], obs: [] };
    if (c.sr) {
        out.sup = r.levels.filter(function (l) { return l.hi < px && px - l.price < reach; }).sort(function (a, b) { return b.price - a.price; }).slice(0, cnt);
        out.res = r.levels.filter(function (l) { return l.lo > px && l.price - px < reach; }).sort(function (a, b) { return a.price - b.price; }).slice(0, cnt);
    }
    if (c.tl) [r.up, r.down].forEach(function (L) {
        if (!L) return;
        var y = L.a.p + L.slope * (n - 1 - L.a.i);
        if (Math.abs(y - px) < reach && (L.up ? y <= px + A * 0.3 : y >= px - A * 0.3)) out.lines.push(L);
    });
    out.big = [];
    if (c.htf && big.r && big.iv === UP_TF[CF.interval()]) {
        var BL = big.r.levels, BR = big.r.atr * 6;
        var bs = BL.filter(function (l) { return l.hi < px && px - l.price < BR; }).sort(function (a, b) { return b.price - a.price; })[0];
        var bres = BL.filter(function (l) { return l.lo > px && l.price - px < BR; }).sort(function (a, b) { return a.price - b.price; })[0];
        [[bs, true], [bres, false]].forEach(function (q) {
            if (!q[0]) return;
            // the same price as a line of this timeframe: that line is drawn bolder instead of a second line
            var same = (q[1] ? out.sup : out.res).filter(function (l) { return Math.abs(l.price - q[0].price) < A; })[0];
            if (same) same.big = true; else out.big.push({ price: q[0].price, sup: q[1] });
        });
    }
    var P = st.p, ch = P && c.ch ? P.channel : null;
    if (ch && ch.kind !== 'broad') { out.ch = ch; out.lines = []; }     // the channel's sides already are the trend lines
    if (P && c.harm) {
        var h = P.harmonic[0], live = P.zz.live;
        // forming: price has not run through the zone (by more than an ATR) yet
        if (h && !(live && (h.bull ? live.p < h.lo - A : live.p > h.hi + A)) && (h.bull ? px > h.lo - A : px < h.hi + A)) out.harm = h;
        else if (P.done[0] && n - 1 - P.done[0].D.i <= 40) out.harm = P.done[0];
    }
    if (P && c.fib && P.fib) {
        var F = P.fib, fl = F.levels.filter(function (l) { return Math.abs(l.p - px) < reach; });
        if (fl.length) out.fib = { a: F.a, b: F.b, up: F.up, levels: fl };
    }
    if (P && c.ob) {
        var from = n - 1 - LOOK, ob = P.smc.obs.filter(function (o) { return o.touched < 0 && o.i >= from; });
        out.obs = ob.filter(function (o) { return o.up && o.top < px && px - o.top < reach; }).sort(function (a, b) { return b.top - a.top; }).slice(0, cnt)
            .concat(ob.filter(function (o) { return !o.up && o.bot > px && o.bot - px < reach; }).sort(function (a, b) { return a.bot - b.bot; }).slice(0, cnt));
    }
    if (c.fvg) {
        var below = r.gaps.filter(function (g) { return g.top <= px && px - g.top < reach; }).sort(function (a, b) { return b.top - a.top; }).slice(0, cnt);
        var above = r.gaps.filter(function (g) { return g.bot >= px && g.bot - px < reach; }).sort(function (a, b) { return a.bot - b.bot; }).slice(0, cnt);
        out.gaps = below.concat(above);
    }
    // an order block on top of a support / resistance band or a gap says the same thing twice: keep the other one
    var busy = out.sup.concat(out.res).map(function (l) { return [l.lo - A * 0.1, l.hi + A * 0.1]; })
        .concat(out.gaps.map(function (g) { return [g.bot, g.top]; }));
    out.obs = out.obs.filter(function (o) { return !busy.some(function (b) { return o.bot < b[1] && o.top > b[0]; }); });
    return out;
}
// ---- 큰 흐름: support / resistance from one timeframe up ------------------------------------------------------------------
var UP_TF = { '1m': '1h', '3m': '1h', '5m': '1h', '15m': '4h', '30m': '4h', '1h': '1d', '2h': '1d', '4h': '1w', '6h': '1w', '8h': '1w', '12h': '1w', '1d': '1w', '3d': '1M', '1w': '1M' };
var TF_NAME = { '1h': '1시간', '4h': '4시간', '1d': '일봉', '1w': '주봉', '1M': '월봉' };
var big = { key: '', at: 0, r: null, iv: '', busy: false };
function bigFetch() {
    var iv = UP_TF[CF.interval()], key = CF.symbol() + '|' + iv;
    if (!iv || !CF.klines || !CF.S('auto').htf) { big.r = null; return; }
    if (big.busy || (key === big.key && Date.now() - big.at < 5 * 60000)) return;
    if (key !== big.key) big.r = null;
    big.busy = true; big.key = key;
    CF.klines(iv, 500).then(function (cs) {
        big.busy = false; big.at = Date.now();
        if (big.key !== CF.symbol() + '|' + UP_TF[CF.interval()]) return;   // switched while loading
        if (cs.length > 1) cs = cs.slice(0, -1);                        // the big candle still forming moves its swings
        big.r = cs.length > 60 ? analyze(cs, cs.length - 1) : null; big.iv = iv;
        st.show = pick(); CF.redrawNow();
    }, function () { big.busy = false; big.at = Date.now(); });
}
function compute() {
    bigFetch();
    var cs = CF.candles(), n = cs.length;
    var key = n + '|' + (n ? cs[0].time + '|' + cs[n - 1].time : '') + '|' + CF.interval();
    if (key === st.key && st.r) { st.show = pick(); return; }
    st.key = key; st.r = n > 30 ? analyze(cs, n - 1) : null;
    st.p = n > 60 && CF.patterns ? CF.patterns.find(cs, n - 1, LOOK) : null; st.show = pick();
}

// ---- drawing ---------------------------------------------------------------------------------------------------------
function xi(i) { return CF.xOfLogical(i); }
var CH_NAME = { chup: '상승 채널', chdn: '하락 채널', range: '박스권', tri: '삼각수렴', wedgeup: '상승 쐐기', wedgedn: '하락 쐐기' };
function ease(t) { return 1 - Math.pow(1 - t, 3); }
function dots(ctx, pts, col) {
    ctx.fillStyle = col;
    pts.forEach(function (p) { var x = xi(p.i), y = CF.yOf(p.p); if (x == null || y == null) return; ctx.beginPath(); ctx.arc(x, y, 2.6, 0, Math.PI * 2); ctx.fill(); });
}
function word(ctx, text, x, y, col, align) {
    ctx.font = '600 10px -apple-system, "Segoe UI", Roboto, sans-serif'; ctx.textAlign = align || 'right'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    var tw = ctx.measureText(text).width, al = ctx.textAlign, x0 = al === 'right' ? x - tw : al === 'center' ? x - tw / 2 : x;
    if (CF.claimBox && !CF.claimBox(x0 - 1, y - 6, x0 + tw + 1, y + 6, 'auto')) { ctx.textAlign = 'start'; return; }   // another label is there
    ctx.lineWidth = 3; ctx.strokeStyle = CF.C.halo; ctx.strokeText(text, x, y);
    ctx.fillStyle = col; ctx.fillText(text, x, y); ctx.textAlign = 'start';
}
function clip(ctx, w, h) {
    if (!st.anim) return;
    var t = Math.min(1, (Date.now() - st.anim) / 450);
    ctx.beginPath(); ctx.rect(0, 0, w * ease(t), h); ctx.clip();
    if (t < 1) requestAnimationFrame(CF.redrawNow); else st.anim = 0;
}
function paintBottom(ctx, w, h) {
    var s = st.show; if (!s) return;
    var A = st.r.atr, n = CF.candles().length;
    ctx.save(); clip(ctx, w, h);
    // gaps: a faint box from the gap candle to the right edge
    s.gaps.forEach(function (g) {
        var x = xi(g.i), y1 = CF.yOf(g.top), y2 = CF.yOf(g.bot); if (x == null || y1 == null || y2 == null) return;
        var col = g.up ? CF.C.up : CF.C.down;
        ctx.fillStyle = CF.hexA(col, 0.13); ctx.fillRect(x, Math.min(y1, y2), w - x, Math.max(1, Math.abs(y2 - y1)));
    });
    if (s.ch) {                                                          // a faint fill between the channel's sides
        var L = s.ch, xa = xi(L.start), xb = xi(n - 1), P = CF.patterns;
        if (xa != null && xb != null) {
            ctx.fillStyle = CF.hexA(CF.C.accent, 0.05); ctx.beginPath();
            ctx.moveTo(xa, CF.yOf(P.at(L.up, L.start))); ctx.lineTo(xb, CF.yOf(P.at(L.up, n - 1)));
            ctx.lineTo(xb, CF.yOf(P.at(L.dn, n - 1))); ctx.lineTo(xa, CF.yOf(P.at(L.dn, L.start))); ctx.closePath(); ctx.fill();
        }
    }
    if (s.harm) {                                                        // the two triangles of the pattern, and the D zone
        var hm = s.harm, hc = hm.bull ? CF.C.up : CF.C.down, tri = function (a, b, c) {
            var pts = [a, b, c].map(function (p) { return [xi(p.i), CF.yOf(p.p)]; });
            if (pts.some(function (q) { return q[0] == null || q[1] == null; })) return;
            ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[1][0], pts[1][1]); ctx.lineTo(pts[2][0], pts[2][1]); ctx.closePath(); ctx.fill();
        };
        ctx.fillStyle = CF.hexA(hc, 0.06); tri(hm.X, hm.A, hm.B); if (hm.D) tri(hm.B, hm.C, hm.D);
        if (!hm.D) {
            var zx = xi(hm.C.i), zx2 = xi(n - 1 + 18), zy1 = CF.yOf(hm.hi), zy2 = CF.yOf(hm.lo);
            if (zx != null && zy1 != null && zy2 != null) { ctx.fillStyle = CF.hexA(hc, 0.12); ctx.fillRect(zx, zy1, (zx2 == null ? w : zx2) - zx, Math.max(2, zy2 - zy1)); }
        }
    }
    s.obs.forEach(function (o) {                                         // order blocks: a faint box with a thin edge
        var x = xi(o.i), y1 = CF.yOf(o.top), y2 = CF.yOf(o.bot); if (x == null || y1 == null || y2 == null) return;
        var col = o.up ? CF.C.up : CF.C.down;
        ctx.fillStyle = CF.hexA(col, 0.08); ctx.fillRect(x, y1, w - x, Math.max(2, y2 - y1));
        ctx.strokeStyle = CF.hexA(col, 0.45); ctx.lineWidth = 1; ctx.strokeRect(Math.round(x) + 0.5, Math.round(y1) + 0.5, Math.round(w - x), Math.max(2, Math.round(y2 - y1)));
    });
    // levels: a band as wide as the swing points that make it, from the first of them to the right edge
    [[s.sup, CF.C.up], [s.res, CF.C.down]].forEach(function (g) {
        g[0].forEach(function (l, k) {
            // (capped at ±0.3 ATR so a loose cluster does not paint a wide slab over the candles)
            var x = Math.max(0, xi(l.first) || 0), lo = Math.max(Math.min(l.lo, l.price - A * 0.08), l.price - A * 0.3), hi = Math.min(Math.max(l.hi, l.price + A * 0.08), l.price + A * 0.3);
            var y1 = CF.yOf(hi), y2 = CF.yOf(lo); if (y1 == null || y2 == null) return;
            ctx.fillStyle = CF.hexA(g[1], k ? 0.06 : 0.1); ctx.fillRect(x, y1, w - x, Math.max(2, y2 - y1));
        });
    });
    ctx.restore();
}
function paintTop(ctx, w, h) {
    var s = st.show; if (!s) return;
    var n = CF.candles().length, used = [];
    ctx.save(); clip(ctx, w, h);
    var tag = function (text, y, col) {
        var ty = used.every(function (u) { return Math.abs(u - (y - 8)) >= 12; }) ? y - 8 : y + 9;
        used.push(ty); word(ctx, text, w - 6, ty, col);
    };
    [[s.sup, CF.C.up, '지지'], [s.res, CF.C.down, '저항']].forEach(function (g) {
        g[0].forEach(function (l, k) {
            var y = CF.yOf(l.price), x = Math.max(0, xi(l.first) || 0); if (y == null) return;
            y = Math.round(y) + 0.5;
            ctx.strokeStyle = CF.hexA(g[1], k ? 0.45 : 0.85); ctx.lineWidth = l.big ? 2.5 : 1.25; ctx.setLineDash([]);
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(w, y); ctx.stroke();
            dots(ctx, l.pts, CF.hexA(g[1], k ? 0.5 : 0.9));
            if (!k) tag(g[2], y, CF.hexA(g[1], 0.95));
        });
    });
    s.big.forEach(function (b) {                                         // 큰 흐름: a grey line across, named by its timeframe
        var y = CF.yOf(b.price); if (y == null) return;
        y = Math.round(y) + 0.5;
        ctx.strokeStyle = CF.hexA(CF.C.inkDim, 0.7); ctx.lineWidth = 2; ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
        tag((TF_NAME[big.iv] || '') + ' ' + (b.sup ? '지지' : '저항'), y, CF.hexA(CF.C.inkDim, 0.95));
    });
    s.lines.forEach(function (L) {
        var col = L.up ? CF.C.up : CF.C.down, f = function (i) { return L.a.p + L.slope * (i - L.a.i); };
        var x1 = xi(L.a.i), x2 = xi(n - 1), x3 = xi(n - 1 + 25), y1 = CF.yOf(f(L.a.i)), y2 = CF.yOf(f(n - 1)), y3 = CF.yOf(f(n - 1 + 25));
        if (x1 == null || x2 == null || y1 == null || y2 == null) return;
        ctx.strokeStyle = CF.hexA(col, 0.9); ctx.lineWidth = 1.5; ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        if (x3 != null && y3 != null) { ctx.setLineDash([4, 4]); ctx.strokeStyle = CF.hexA(col, 0.55); ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x3, y3); ctx.stroke(); ctx.setLineDash([]); }
        dots(ctx, L.pts, CF.hexA(col, 0.9));
    });
    if (s.ch) {
        var L = s.ch, P = CF.patterns, ac = CF.C.accent;
        [L.up, L.dn].forEach(function (ln, k) {
            var x1 = xi(L.start), x2 = xi(n - 1), x3 = xi(n - 1 + 20), y1 = CF.yOf(P.at(ln, L.start)), y2 = CF.yOf(P.at(ln, n - 1)), y3 = CF.yOf(P.at(ln, n - 1 + 20));
            if (x1 == null || x2 == null || y1 == null || y2 == null) return;
            ctx.strokeStyle = CF.hexA(ac, 0.8); ctx.lineWidth = 1.25; ctx.setLineDash([]);
            ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
            if (x3 != null && y3 != null) { ctx.setLineDash([4, 4]); ctx.strokeStyle = CF.hexA(ac, 0.45); ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x3, y3); ctx.stroke(); ctx.setLineDash([]); }
            // the name sits just right of the last candle, above the top side, where there are no candles to cover
            var xn = xi(n - 1 + 2), yn = CF.yOf(P.at(ln, n - 1 + 2));
            if (!k && xn != null && yn != null && yn > 12 && yn < h - 10) word(ctx, CH_NAME[L.kind], Math.min(xn, w - 52), yn - 10, CF.hexA(ac, 0.95), 'left');
        });
        dots(ctx, L.pts, CF.hexA(ac, 0.9));
    }
    if (s.harm) {
        var hm = s.harm, hc = hm.bull ? CF.C.up : CF.C.down, seq = hm.D ? [hm.X, hm.A, hm.B, hm.C, hm.D] : [hm.X, hm.A, hm.B, hm.C];
        ctx.strokeStyle = CF.hexA(hc, hm.D ? 0.55 : 0.8); ctx.lineWidth = 1.25; ctx.setLineDash([]); ctx.beginPath();
        var ok = true;
        seq.forEach(function (p, k) { var x = xi(p.i), y = CF.yOf(p.p); if (x == null || y == null) { ok = false; return; } if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
        if (ok) ctx.stroke();
        if (!hm.D) {                                                     // where D is expected: dashed from C to the zone
            var cx = xi(hm.C.i), cy = CF.yOf(hm.C.p), dx = xi(n - 1 + 8), dy = CF.yOf((hm.lo + hm.hi) / 2);
            if (cx != null && cy != null && dx != null && dy != null) { ctx.setLineDash([3, 4]); ctx.strokeStyle = CF.hexA(hc, 0.5); ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(dx, dy); ctx.stroke(); ctx.setLineDash([]); }
        }
        'XABCD'.split('').forEach(function (ch, k) {
            var p = seq[k]; if (!p) return;
            var x = xi(p.i), y = CF.yOf(p.p); if (x == null || y == null) return;
            word(ctx, ch, x, y + (p.hi ? -9 : 9), CF.hexA(hc, 0.9), 'center');
        });
        var zx = xi(n - 1 + 18), zy = CF.yOf(hm.bull ? hm.lo : hm.hi);
        if (!hm.D && zx != null && zy != null && zy > 10 && zy < h - 10) word(ctx, hm.name, Math.min(zx, w - 6), zy + (hm.bull ? 9 : -9), CF.hexA(hc, 0.95), 'right');
        else if (hm.D) { var x5 = xi(hm.D.i), y5 = CF.yOf(hm.D.p); if (x5 != null && y5 != null) word(ctx, hm.name, x5 + 8, y5 + (hm.D.hi ? -9 : 9), CF.hexA(hc, 0.85), 'left'); }
    }
    if (s.fib) {
        var F = s.fib, gold = CF.C.goldInk || '#F0B90B', fa = xi(F.a.i), fb = xi(F.b.i), ya = CF.yOf(F.a.p), yb = CF.yOf(F.b.p);
        if (fa != null && fb != null && ya != null && yb != null) {      // the swing it is measured on
            ctx.setLineDash([2, 4]); ctx.strokeStyle = CF.hexA(gold, 0.5); ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(fa, ya); ctx.lineTo(fb, yb); ctx.stroke(); ctx.setLineDash([]);
        }
        F.levels.forEach(function (l) {
            var y = CF.yOf(l.p), x = fb == null ? 0 : Math.max(0, fb); if (y == null) return;
            y = Math.round(y) + 0.5;
            ctx.strokeStyle = CF.hexA(gold, l.r === 0.618 ? 0.75 : 0.5); ctx.lineWidth = 1; ctx.setLineDash(l.r === 0.618 ? [] : [5, 4]);
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]);
            word(ctx, String(l.r), x + 4, y - 6, CF.hexA(gold, 0.9), 'left');
        });
    }
    s.obs.forEach(function (o) {
        var x = xi(o.i), y = CF.yOf(o.up ? o.bot : o.top); if (x == null || y == null) return;
        word(ctx, 'OB', Math.max(4, x + 4), y + (o.up ? 7 : -7), CF.hexA(o.up ? CF.C.up : CF.C.down, 0.8), 'left');
    });
    s.gaps.forEach(function (g) {
        var x = xi(g.i), y = CF.yOf(g.top); if (x == null || y == null) return;
        word(ctx, 'FVG', x + 4, y + 7, CF.hexA(g.up ? CF.C.up : CF.C.down, 0.8), 'left');
    });
    ctx.restore();
}
function axis() {
    var s = st.show; if (!s) return [];
    return s.sup.slice(0, 1).map(function (l) { return { price: l.price, text: CF.fmtPrice(l.price), bg: CF.C.up }; })
        .concat(s.res.slice(0, 1).map(function (l) { return { price: l.price, text: CF.fmtPrice(l.price), bg: CF.C.down }; }))
        .concat(s.big.map(function (b) { return { price: b.price, text: CF.fmtPrice(b.price), bg: CF.C.inkDim }; }));
}

// ---- legend: one line, the gist ---------------------------------------------------------------------------------------
function span(c, t) { return '<span style="color:' + c + '">' + t + '</span>'; }
function legend() {
    var s = st.show, cs = CF.candles(); if (!s || !cs.length) return span(CF.C.muted, '봉이 더 필요해요');
    var px = cs[cs.length - 1].close, parts = [], tr = st.r.trend;
    var pct = function (p) { var v = (p - px) / px * 100; return span(CF.C.muted, (v >= 0 ? '+' : '') + v.toFixed(1) + '%'); };
    parts.push(tr > 0 ? span(CF.C.up, '상승 흐름') : tr < 0 ? span(CF.C.down, '하락 흐름') : span(CF.C.inkDim, '횡보'));
    // the prices are on the axis already: the legend says how far away they are
    if (s.sup[0]) parts.push(span(CF.C.up, '지지') + ' ' + pct(s.sup[0].price));
    if (s.res[0]) parts.push(span(CF.C.down, '저항') + ' ' + pct(s.res[0].price));
    if (s.ch) parts.push(span(CF.C.accent, CH_NAME[s.ch.kind]));
    if (s.harm && !s.harm.D) parts.push(span(s.harm.bull ? CF.C.up : CF.C.down, s.harm.name) + ' ' + pct(s.harm.bull ? s.harm.hi : s.harm.lo));
    return parts.join(' ' + span(CF.C.muted, '·') + ' ');
}

// ---- 지금 선 고정: the lines on screen become ordinary drawings, and the auto analysis goes off ----------------------------
function pinRow() {
    var b = document.createElement('button'); b.className = 'row-opt';
    b.innerHTML = '<span>지금 선 고정<small>보이는 선을 그림으로 옮기고 자동 분석은 꺼요</small></span>';
    b.onclick = function () {
        var s = st.show, cs = CF.candles(), n = cs.length, out = [], T = function (i) { return cs[Math.max(0, Math.min(n - 1, i))].time; };
        if (!CF.ind.auto || !s || !n || !CF.addDrawings) { CF.toast('자동 분석을 켜면 그 선을 고정할 수 있어요'); return; }
        var P = CF.patterns, last = T(n - 1);
        s.sup.concat(s.res).forEach(function (l) { out.push({ type: 'hline', a: { time: last, price: l.price }, col: s.sup.indexOf(l) >= 0 ? CF.C.up : CF.C.down }); });
        s.big.forEach(function (l) { out.push({ type: 'hline', a: { time: last, price: l.price }, col: CF.C.inkDim, w: 2 }); });
        s.lines.forEach(function (L) {
            out.push({ type: 'trend', a: { time: T(L.a.i), price: L.a.p }, b: { time: last, price: L.a.p + L.slope * (n - 1 - L.a.i) }, ext: 'right', col: L.up ? CF.C.up : CF.C.down });
        });
        if (s.ch) [s.ch.up, s.ch.dn].forEach(function (ln) {
            out.push({ type: 'trend', a: { time: T(s.ch.start), price: P.at(ln, s.ch.start) }, b: { time: last, price: P.at(ln, n - 1) }, ext: 'right', col: CF.C.accent });
        });
        if (s.fib) out.push({ type: 'fib', a: { time: T(s.fib.a.i), price: s.fib.a.p }, b: { time: T(s.fib.b.i), price: s.fib.b.p } });
        if (!out.length) { CF.toast('고정할 선이 없어요'); return; }
        CF.addDrawings(out); CF.setInd('auto', false); sync(false); CF.closeSheet && CF.closeSheet();
        CF.toast('선 ' + out.length + '개를 그림으로 고정했어요');
    };
    return b;
}

// ---- wiring ----------------------------------------------------------------------------------------------------------
var btn = document.getElementById('ana_btn');
function sync(animate) {
    var on = !!CF.ind.auto;
    if (btn) btn.classList.toggle('on', on);
    if (on) {
        compute();
        if (!st.off) { st.off = CF.layer('bottom', paintBottom); st.offT = CF.layer('top', paintTop); st.offAx = CF.axisLabels(axis); if (animate) st.anim = Date.now(); }
    } else if (st.off) { st.off(); st.offT(); st.offAx(); st.off = st.offT = st.offAx = null; st.show = null; }
    CF.redrawNow(); CF.scheduleLegend();
}
if (btn) btn.onclick = function () {
    var on = !CF.ind.auto;
    CF.setInd('auto', on); sync(on);
    if (on && st.r && !st.show.sup.length && !st.show.res.length && !st.show.lines.length && !st.show.gaps.length && !st.show.ch && !st.show.harm && !st.show.fib && !st.show.obs.length && !st.show.big.length) CF.toast('지금 화면 가까이에는 뚜렷한 선이 없어요');
};
CF.onData(function (kind) { if (kind === 'last') return; sync(false); });
CF.legendItems(function () {
    if (!CF.ind.auto && !CF.isHidden('auto')) return [];
    if (!CF.ind.auto && st.off) sync(false);                           // switched off from the legend or the indicator list
    if (CF.ind.auto && !st.off) sync(true);
    return [CF.builtinItem('auto', '<b>자동 분석</b>' + (CF.ind.auto ? ' ' + legend() : ''))];
});
window.__auto = { analyze: analyze, st: st, big: big };
})();
