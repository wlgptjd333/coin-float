// Chart patterns for the auto analysis (analysis.js draws them): pure detection on candles, no drawing here.
//  - zigzag: swings of at least k x ATR, the skeleton every pattern below is read from
//  - channel: the last two swing highs and two swing lows as two lines; parallel = channel, closing in = triangle or
//    wedge, opening up = broadening. Price must have stayed inside since the first of the four swings.
//  - harmonic: X-A-B-C swings whose ratios fit Gartley, Bat, Butterfly or Crab; the zone where D should end (PRZ) is
//    where a turn is expected
//  - double top / bottom and head and shoulders: equal highs (lows) with a neckline between them. Not shown: in the
//    backtest their measured targets were hit no more often than from random candles.
// Measured on Bitstamp BTC/USD 2018-2026 by tools/backtest/patterns.js; analysis.js only shows the kinds that beat their
// decoys there (see the note at the top of analysis.js).
(function () {
'use strict';
var CF = window.CF || (window.CF = {});

function atrAt(cs, from, to, n) {
    var s = 0, i, tr, k = 0;
    for (i = Math.max(1, from); i <= to; i++, k++) {
        tr = Math.max(cs[i].high - cs[i].low, Math.abs(cs[i].high - cs[i - 1].close), Math.abs(cs[i].low - cs[i - 1].close));
        s = k < n ? (s * k + tr) / (k + 1) : (s * (n - 1) + tr) / n;
    }
    return s;
}
// swings of at least `dev` (a price distance); the last one is still running (live) and may move
function zigzag(cs, from, to, dev) {
    var pts = [], dir = 0, ext = null, i, c;
    if (!(dev > 0) || from > to) return { pts: pts, live: null };
    for (i = from; i <= to; i++) {
        c = cs[i];
        if (!ext) { ext = { i: i, hi: c.high, lo: c.low, hiI: i, loI: i }; continue; }
        if (dir === 0) {
            if (c.high > ext.hi) { ext.hi = c.high; ext.hiI = i; }
            if (c.low < ext.lo) { ext.lo = c.low; ext.loI = i; }
            if (ext.hi - ext.lo >= dev) {
                if (ext.hiI > ext.loI || (ext.hiI === ext.loI && cs[ext.hiI].close >= cs[ext.hiI].open)) { pts.push({ i: ext.loI, p: ext.lo, hi: false, c: i }); dir = 1; ext = { i: ext.hiI, p: ext.hi }; }
                else { pts.push({ i: ext.hiI, p: ext.hi, hi: true, c: i }); dir = -1; ext = { i: ext.loI, p: ext.lo }; }
            }
            continue;
        }
        if (dir > 0) {
            if (c.high >= ext.p) ext = { i: i, p: c.high };
            else if (ext.p - c.low >= dev) { pts.push({ i: ext.i, p: ext.p, hi: true, c: i }); dir = -1; ext = { i: i, p: c.low }; }
        } else {
            if (c.low <= ext.p) ext = { i: i, p: c.low };
            else if (c.high - ext.p >= dev) { pts.push({ i: ext.i, p: ext.p, hi: false, c: i }); dir = 1; ext = { i: i, p: c.high }; }
        }
    }
    return { pts: pts, live: dir ? { i: ext.i, p: ext.p, hi: dir > 0 } : null };
}

// ---- channels, triangles, wedges --------------------------------------------------------------------------------------
// line through two points as {a, s, log}: price at index i = exp(a + s * i) when log, else a + s * i
function lineOf(p, q, isLog) {
    var di = q.i - p.i;
    if (!di) return { a: isLog && p.p > 0 ? Math.log(p.p) : p.p, s: 0, log: !!(isLog && p.p > 0) };
    if (isLog && p.p > 0 && q.p > 0) {
        var lp = Math.log(p.p), lq = Math.log(q.p), s = (lq - lp) / di;
        return { a: lp - s * p.i, s: s, log: true };
    }
    var sl = (q.p - p.p) / di;
    return { a: p.p - sl * p.i, s: sl, log: false };
}
function at(L, i) { return L.log ? Math.exp(L.a + L.s * i) : L.a + L.s * i; }
function channel(cs, z, last, A, isLog) {
    if (!(A > 0)) return null;
    var P = z.pts, n = P.length, tol = A * 0.35;
    if (n < 4) return null;
    var four = P.slice(n - 4), H = four.filter(function (p) { return p.hi; }), Lo = four.filter(function (p) { return !p.hi; });
    if (H.length !== 2 || Lo.length !== 2) return null;
    var useLog = !!isLog && four.every(function (p) { return p.p > 0; });
    var up = lineOf(H[0], H[1], useLog), dn = lineOf(Lo[0], Lo[1], useLog), start = four[0].i;
    var w0 = at(up, start) - at(dn, start), w1 = at(up, last) - at(dn, last);
    if (w0 < A * 2 || w1 < A * 1.2) return null;                         // too thin to mean anything (or already crossed)
    var r, kind;
    if (useLog) {
        var lw0 = (up.a + up.s * start) - (dn.a + dn.s * start), lw1 = (up.a + up.s * last) - (dn.a + dn.s * last);
        if (!(lw0 > 0)) return null;
        r = lw1 / lw0;
    } else {
        r = w1 / w0;
    }
    if (r > 0.8 && r < 1.25) {                                          // parallel: one slope, lines through the outermost swings
        var s = (up.s + dn.s) / 2, hiA = -Infinity, loA = Infinity;
        if (useLog) {
            H.forEach(function (p) { hiA = Math.max(hiA, Math.log(p.p) - s * p.i); });
            Lo.forEach(function (p) { loA = Math.min(loA, Math.log(p.p) - s * p.i); });
            up = { a: hiA, s: s, log: true }; dn = { a: loA, s: s, log: true };
        } else {
            H.forEach(function (p) { hiA = Math.max(hiA, p.p - s * p.i); });
            Lo.forEach(function (p) { loA = Math.min(loA, p.p - s * p.i); });
            up = { a: hiA, s: s, log: false }; dn = { a: loA, s: s, log: false };
        }
        if (!(hiA > loA)) return null;
        var drift = s * (last - start) / (hiA - loA);                    // how far it climbs, in channel widths
        kind = drift > 0.35 ? 'chup' : drift < -0.35 ? 'chdn' : 'range';
    } else if (r <= 0.8) {
        var flat = useLog ? (A / Math.max(1e-12, cs[last].close)) * 0.02 : A * 0.02;   // per candle
        if (up.s < -flat && dn.s > flat) kind = 'tri';
        else if (Math.abs(up.s) <= flat && dn.s > flat) kind = 'tri';
        else if (up.s < -flat && Math.abs(dn.s) <= flat) kind = 'tri';
        else if (up.s > 0 && dn.s > 0) kind = 'wedgeup';
        else if (up.s < 0 && dn.s < 0) kind = 'wedgedn';
        else return null;
        // lines that meet within the swings, or before the price gets there, are not a pattern any more
        if (up.s === dn.s) return null;
        var apex = (dn.a - up.a) / (up.s - dn.s);
        if (!(apex > last + 3)) return null;
    } else kind = 'broad';
    // every close since the first swing inside the lines (a little slack)
    var inside = function (a, b) { for (var i = a; i <= b; i++) if (cs[i].close > at(up, i) + tol || cs[i].close < at(dn, i) - tol) return false; return true; };
    if (!inside(start, last)) return null;
    // older swings on the same lines (price inside since) make it a firmer pattern
    var pts = four.slice();
    for (var k = n - 5; k >= 0; k--) {
        var q = P[k], L = q.hi ? up : dn;
        if (Math.abs(q.p - at(L, q.i)) > A * 0.5 || !inside(q.i, start)) break;
        pts.unshift(q); start = q.i;
    }
    return { kind: kind, up: up, dn: dn, start: start, pts: pts, touches: pts.length, w: at(up, last) - at(dn, last) };
}

// ---- harmonic patterns --------------------------------------------------------------------------------------------------
// ratios after Scott Carney: AB / XA, BC / AB, CD / BC and where D ends as a share of XA
var HARM = [
    { k: 'gartley', name: '가틀리', ab: [0.55, 0.68], bc: [0.382, 0.886], cd: [1.13, 1.618], xd: 0.786 },
    { k: 'bat', name: '배트', ab: [0.35, 0.52], bc: [0.382, 0.886], cd: [1.618, 2.618], xd: 0.886 },
    { k: 'butterfly', name: '나비', ab: [0.74, 0.82], bc: [0.382, 0.886], cd: [1.618, 2.618], xd: 1.272 }
    // Crab (AB 0.382-0.618, CD 2.24-3.618, D at 1.618 XA) was tried and dropped: its zone did no better than decoys
];
function inR(v, r) { return v >= r[0] && v <= r[1]; }
// X A B C from the last four finished swings; D is still to come. Returns the zone D should end in.
// done = true: the four swings before the last one, and the last swing (D) ended inside the zone
function harmonic(z, last, A, done, isLog) {
    var P = z.pts, n = P.length - (done ? 1 : 0), out = [];
    if (n < 4) return out;
    var X = P[n - 4], Aa = P[n - 3], B = P[n - 2], C = P[n - 1], bull = !X.hi;      // bullish: X low, A high, B low, C high, D low
    var useLog = !!isLog && X.p > 0 && Aa.p > 0 && B.p > 0 && C.p > 0;
    var XA = useLog ? Math.abs(Math.log(Aa.p) - Math.log(X.p)) : Math.abs(Aa.p - X.p);
    var AB = useLog ? Math.abs(Math.log(Aa.p) - Math.log(B.p)) : Math.abs(Aa.p - B.p);
    var BC = useLog ? Math.abs(Math.log(C.p) - Math.log(B.p)) : Math.abs(C.p - B.p);
    if (!XA || !AB) return out;
    var ab = AB / XA, bc = BC / AB;
    HARM.forEach(function (h) {
        if (!inR(ab, h.ab) || !inR(bc, h.bc)) return;
        var sg = bull ? -1 : 1;                                         // D lies below A for bull, above for bear
        var dX = useLog ? Math.exp(Math.log(Aa.p) + sg * h.xd * XA) : Aa.p + sg * h.xd * XA;                                 // D from the XA retracement
        var cd1 = useLog ? Math.exp(Math.log(C.p) + sg * h.cd[0] * BC) : C.p + sg * h.cd[0] * BC;
        var cd2 = useLog ? Math.exp(Math.log(C.p) + sg * h.cd[1] * BC) : C.p + sg * h.cd[1] * BC; // D from the BC extension
        var lo = Math.min(cd1, cd2), hi = Math.max(cd1, cd2);
        if (dX < lo - A * 0.5 || dX > hi + A * 0.5) return;            // the two ways of reaching D do not meet
        // zone: the XA level and the nearest end of the BC extension, at least half an ATR wide
        var near = bull ? Math.min(hi, Math.max(lo, dX)) : Math.max(lo, Math.min(hi, dX));
        var z1 = Math.min(dX, near) - A * 0.25, z2 = Math.max(dX, near) + A * 0.25;
        var D = done ? P[n] : null;
        if (D && (D.p < z1 - A * 0.5 || D.p > z2 + A * 0.5)) return;
        out.push({ k: h.k, name: h.name, bull: bull, X: X, A: Aa, B: B, C: C, D: D, d: dX, lo: z1, hi: z2 });
    });
    return out;
}

// ---- double top / bottom, head and shoulders ------------------------------------------------------------------------------
// From finished swings; `brk` is the first close through the neckline after the last swing (or -1 while waiting).
function classic(cs, z, last, A) {
    var P = z.pts, n = P.length, out = [];
    var brkAfter = function (from, neck, top) {
        for (var i = from + 1; i <= last; i++) if (top ? cs[i].close < neck(i) : cs[i].close > neck(i)) return i;
        return -1;
    };
    // double top: high, low, high; the highs within 0.6 ATR, the dip between at least 2 ATR deep
    if (n >= 3) {
        var a = P[n - 3], m = P[n - 2], b = P[n - 1];
        if (a.hi === b.hi && Math.abs(a.p - b.p) <= A * 0.6 && Math.abs(a.p - m.p) >= A * 2 && b.i - a.i >= 6) {
            var top = a.hi, neckP = m.p, h = Math.abs((a.p + b.p) / 2 - neckP);
            var nf = function () { return neckP; };
            var bi = brkAfter(b.i, nf, top);
            // still valid: no swing beyond the peaks since, and the break (if any) recent
            var ok = true;
            for (var i = b.i + 1; i <= last; i++) if (top ? cs[i].high > Math.max(a.p, b.p) : cs[i].low < Math.min(a.p, b.p)) { ok = false; break; }
            if (ok) out.push({ k: top ? 'dtop' : 'dbot', top: top, pts: [a, m, b], neck: { a: neckP, s: 0 }, from: a.i, h: h, brk: bi,
                target: top ? neckP - h : neckP + h, stop: top ? Math.max(a.p, b.p) : Math.min(a.p, b.p) });
        }
    }
    // head and shoulders: S1 N1 H N2 S2, head beyond both shoulders by 1 ATR, shoulders within 1.5 ATR of each other
    if (n >= 5) {
        var s1 = P[n - 5], n1 = P[n - 4], hd = P[n - 3], n2 = P[n - 2], s2 = P[n - 1], tp = hd.hi, sg = tp ? 1 : -1;
        if (s1.hi === tp && s2.hi === tp && sg * (hd.p - s1.p) >= A && sg * (hd.p - s2.p) >= A && Math.abs(s1.p - s2.p) <= A * 1.5) {
            var neck = lineOf(n1, n2), hh = Math.abs(hd.p - at(neck, hd.i));
            if (Math.abs(neck.s) * (s2.i - s1.i) <= hh * 0.6) {           // a neckline that is not steeper than the pattern
                var ok2 = true;
                for (var j = s2.i + 1; j <= last; j++) if (tp ? cs[j].high > hd.p : cs[j].low < hd.p) { ok2 = false; break; }
                var bj = brkAfter(s2.i, function (i) { return at(neck, i); }, tp);
                if (ok2) out.push({ k: tp ? 'hs' : 'ihs', top: tp, pts: [s1, n1, hd, n2, s2], neck: neck, from: s1.i, h: hh, brk: bj,
                    target: bj >= 0 ? at(neck, bj) - sg * hh : null, stop: tp ? s2.p : s2.p });
            }
        }
    }
    return out;
}

// ---- auto Fibonacci: the last finished swing, and how far the move since has pulled back into it ---------------------------
var FIB = [0.382, 0.5, 0.618, 0.786];
function fib(cs, z, last, A, isLog) {
    // the latest swing of at least 4 ATR that price has stayed inside since (a newer, smaller swing inside it does not count)
    var P = z.pts, k, j;
    for (k = P.length - 1; k >= 1; k--) {
        var a = P[k - 1], b = P[k], up = b.p > a.p, size = Math.abs(b.p - a.p), lo = Math.min(a.p, b.p) - A * 0.1, hi = Math.max(a.p, b.p) + A * 0.1;
        var inside = true;
        for (j = b.i + 1; j <= last && inside; j++) if (cs[j].low < lo || cs[j].high > hi) inside = false;
        if (!inside) continue;                                          // price left this swing: check larger enclosing swings
        if (size < A * 4) continue;
        var useLog = !!isLog && a.p > 0 && b.p > 0;
        return { a: a, b: b, up: up, log: useLog, levels: FIB.map(function (r) {
            return { r: r, p: useLog ? Math.exp(Math.log(b.p) - (Math.log(b.p) - Math.log(a.p)) * r) : b.p + (up ? -1 : 1) * r * size };
        }) };
    }
    return null;
}

// ---- market structure (BOS / CHoCH), order blocks, liquidity sweeps -------------------------------------------------------
// Walks the candles once. A swing counts from the candle that confirmed it. A close beyond the last unbroken swing high is a
// break up: BOS if the structure was already up, CHoCH (change of character) if it was down. The order block of a break is
// the last opposite candle at the low (high) of the move that broke it. A sweep is a wick beyond a swing that closes back.
function smc(cs, z, from, last, A) {
    var P = z.pts, k = 0, trend = 0, H = null, L = null, ev = [], obs = [], sw = [], i, c, j;
    while (k < P.length && P[k].c < from) k++;
    for (i = from; i <= last; i++) {
        while (k < P.length && P[k].c <= i) { if (P[k].hi) H = P[k]; else L = P[k]; k++; }
        c = cs[i];
        if (H && c.close > H.p) {
            ev.push({ i: i, up: true, kind: trend < 0 ? 'choch' : 'bos', p: H.p, from: H.i });
            var m = H.i; for (j = H.i; j <= i; j++) if (cs[j].low < cs[m].low) m = j;
            for (j = m; j >= Math.max(H.i, m - 3); j--) if (cs[j].close < cs[j].open) { m = j; break; }
            obs.push({ i: m, at: i, up: true, top: cs[m].high, bot: cs[m].low });
            trend = 1; H = null;
        } else if (H && c.high > H.p && c.close < H.p && i > H.c) {
            sw.push({ i: i, up: false, p: H.p, from: H.i });           // swept the highs, closed back under: bearish
        }
        if (L && c.close < L.p) {
            ev.push({ i: i, up: false, kind: trend > 0 ? 'choch' : 'bos', p: L.p, from: L.i });
            var m2 = L.i; for (j = L.i; j <= i; j++) if (cs[j].high > cs[m2].high) m2 = j;
            for (j = m2; j >= Math.max(L.i, m2 - 3); j--) if (cs[j].close > cs[j].open) { m2 = j; break; }
            obs.push({ i: m2, at: i, up: false, top: cs[m2].high, bot: cs[m2].low });
            trend = -1; L = null;
        } else if (L && c.low < L.p && c.close > L.p && i > L.c) {
            sw.push({ i: i, up: true, p: L.p, from: L.i });
        }
    }
    // an order block stays until price comes back into it (then it is "used"); one closed through it is gone
    obs.forEach(function (o) {
        o.touched = -1;
        for (var q = o.at + 1; q <= last; q++) {
            if (o.up ? cs[q].low <= o.top : cs[q].high >= o.bot) { o.touched = q; break; }
        }
    });
    return { events: ev, obs: obs, sweeps: sw, trend: trend };
}

var ZZ = 2.5;                                                           // swing size, in ATRs
// isLog: the channel's sides are straight in log price. Harmonic and Fibonacci ratios are always taken in plain price (the
// usual convention), so they do not change with the chart's axis.
function find(cs, last, look, isLog) {
    var from = Math.max(1, last - (look || 300)), A = atrAt(cs, Math.max(1, last - 100), last, 14);
    if (!(A > 0)) return { atr: 0, zz: { pts: [], live: null }, channel: null, harmonic: [], done: [], classic: [], fib: null, smc: { events: [], obs: [], sweeps: [], trend: 0 } };
    var z = zigzag(cs, from, last, A * ZZ), lg = !!isLog;
    return { atr: A, zz: z, channel: channel(cs, z, last, A, lg), harmonic: harmonic(z, last, A, false, false), done: harmonic(z, last, A, true, false), classic: classic(cs, z, last, A),
        fib: fib(cs, z, last, A, false), smc: smc(cs, z, from, last, A) };
}
CF.patterns = { find: find, fib: fib, smc: smc, zigzag: zigzag, channel: channel, harmonic: harmonic, classic: classic, atrAt: atrAt, at: at, HARM: HARM, setZZ: function (v) { ZZ = v; } };
})();
