// Fair test of the 봉 통계 (bar stats) reversal marks (2026-12-08): exhaustion (소진), absorption (흡수) and the
// confirmation of a real reversal (찐반), as orderflow traders read them by hand.
//   소진 : a new 20-bar low (high) whose taker selling (buying) is weaker than at the bar that made the last low (high)
//   흡수 : a big one-sided delta (top 10 % of the last 500 bars) on a small candle (range under 0.6 ATR)
//   찐반 : within 3 bars after 소진 or 흡수, a bar whose open interest drops hard (bottom 10 %), then a bar whose delta flips
//          to the reversal side; the signal is that last bar
// Every signal is compared with decoys: bars of the same coin and interval, within +-1000 bars, on the same side, at the
// same distance (in ATR) from the 20-bar extreme, without the signal. Closed bars only, thresholds from past bars only.
// Measured in the reversal direction: return after 4 and 16 bars, and the race "+1 ATR before -1 ATR" within 16 bars
// (did it become a turning point).
// Data: Binance USD-M futures klines (taker buy volume) and 5-minute open interest (metrics) from data.binance.vision.
// usage: node tools/backtest/bstat.js DATA_DIR SYMBOL... (DATA_DIR/<SYM>/<tf>.csv, DATA_DIR/<SYM>/oi.csv)
'use strict';
var fs = require('fs'), path = require('path');
var DIR = process.argv[2], SYMS = process.argv.slice(3), TFS = (process.env.TFS || '15m,1h,4h').split(',');
var LB = 20, seed = 11;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function loadK(f) {
    var out = [], seen = {};
    fs.readFileSync(f, 'utf8').split('\n').forEach(function (l) {
        var x = l.split(','); if (x.length < 11 || isNaN(+x[0])) return;
        var t = +x[0]; if (t > 1e14) t = Math.floor(t / 1000);              // microseconds in newer files
        if (seen[t]) return; seen[t] = 1;
        out.push({ t: t, o: +x[1], h: +x[2], l: +x[3], c: +x[4], qv: +x[7], qb: +x[10] });
    });
    return out.sort(function (a, b) { return a.t - b.t; });
}
function loadOi(f) {
    if (!fs.existsSync(f)) return [];
    var out = [];
    fs.readFileSync(f, 'utf8').split('\n').forEach(function (l) {
        var x = l.split(','); if (x.length < 3) return;
        var t = Date.parse(x[0].replace(' ', 'T') + 'Z'); if (isNaN(t) || !(+x[2] > 0)) return;
        out.push({ t: t, v: +x[2] });
    });
    return out.sort(function (a, b) { return a.t - b.t; });
}
function rollQ(vals, i, win, q) {                                          // q-quantile of vals[i-win..i-1] (no look-ahead)
    var a = []; for (var j = Math.max(0, i - win); j < i; j++) if (vals[j] != null) a.push(vals[j]);
    if (a.length < 50) return null;
    a.sort(function (x, y) { return x - y; }); return a[Math.floor(q * (a.length - 1))];
}
var R = {};
function add(key, v) { var s = R[key] || (R[key] = { n: 0, r4: 0, r16: 0, w16: 0, race: 0, rn: 0, h1: [0, 0, 0], h2: [0, 0, 0] }); s.n++; s.r4 += v.r4; s.r16 += v.r16; s.w16 += v.r16 > 0 ? 1 : 0; if (v.race != null) { s.race += v.race; s.rn++; var hh = v.half ? s.h2 : s.h1; hh[0] += v.race; hh[1]++; } }
function run(sym, tf) {
    var f = path.join(DIR, sym, tf + '.csv'); if (!fs.existsSync(f)) return;
    var k = loadK(f), n = k.length; if (n < 2000) return;
    var oi = loadOi(path.join(DIR, sym, 'oi.csv'));
    var i, j, d = new Array(n), dp = new Array(n), atr = new Array(n), ad = new Array(n), oc = new Array(n);
    for (i = 0; i < n; i++) {
        d[i] = k[i].qv > 0 ? 2 * k[i].qb - k[i].qv : 0; dp[i] = k[i].qv > 0 ? d[i] / k[i].qv : 0; ad[i] = Math.abs(d[i]);
        var tr = i ? Math.max(k[i].h - k[i].l, Math.abs(k[i].h - k[i - 1].c), Math.abs(k[i].l - k[i - 1].c)) : k[i].h - k[i].l;
        atr[i] = i < 14 ? (i ? (atr[i - 1] * i + tr) / (i + 1) : tr) : (atr[i - 1] * 13 + tr) / 14;
    }
    // open interest change over each bar: last 5m sample inside the bar vs the last one before it
    if (oi.length) {
        var dt = k[1].t - k[0].t, p = 0, prev = null;
        for (i = 0; i < n; i++) {
            var last = null; while (p < oi.length && oi[p].t < k[i].t + dt) { if (oi[p].t >= k[i].t) last = oi[p].v; else prev = oi[p].v; p++; }
            if (last != null && prev != null) oc[i] = (last - prev) / prev; else oc[i] = null;
            if (last != null) prev = last;
        }
    }
    // per bar: side +1 (bottom candidate) / -1 (top candidate) for each kind
    var exh = new Int8Array(n), abs = new Int8Array(n), cnf = new Int8Array(n), ext = new Int8Array(n), dist = new Float64Array(n), adQ = new Array(n), ocQ = new Array(n);
    for (i = LB + 1; i < n - 1; i++) {
        var lo = Infinity, hi = -Infinity, loI = -1, hiI = -1;
        for (j = i - LB; j < i; j++) { if (k[j].l < lo) { lo = k[j].l; loI = j; } if (k[j].h > hi) { hi = k[j].h; hiI = j; } }
        var A = atr[i - 1];
        if (k[i].l < lo) ext[i] = 1; else if (k[i].h > hi) ext[i] = -1;
        // distance from the extreme the bar leans to (for decoy matching)
        var dl = (k[i].c - Math.min(lo, k[i].l)) / A, dh = (Math.max(hi, k[i].h) - k[i].c) / A;
        dist[i] = Math.min(dl, dh) * (dl <= dh ? 1 : -1);
        // 소진: new low with selling weaker than at the last low (which had real selling)
        if (ext[i] === 1 && d[loI] < 0 && d[i] > 0.5 * d[loI]) exh[i] = 1;
        if (ext[i] === -1 && d[hiI] > 0 && d[i] < 0.5 * d[hiI]) exh[i] = -1;
        // 흡수: big delta, small candle, near an extreme (within 1 ATR)
        adQ[i] = i % 20 === 0 || adQ[i - 1] == null ? rollQ(ad, i, 500, 0.9) : adQ[i - 1];
        if (adQ[i] != null && ad[i] >= adQ[i] && k[i].h - k[i].l < 0.6 * A) {
            if (d[i] < 0 && dl <= 1) abs[i] = 1;
            else if (d[i] > 0 && dh <= 1) abs[i] = -1;
        }
        ocQ[i] = i % 20 === 0 || ocQ[i - 1] == null ? rollQ(oc, i, 500, 0.1) : ocQ[i - 1];
    }
    // 찐반: after a mark (bar m), an OI drop at m..m+2 then the next bar's delta flips to the mark's side
    for (i = LB + 3; i < n - 1; i++) {
        for (var m = i - 3; m < i; m++) {
            var s = exh[m] || abs[m]; if (!s) continue;
            var drop = false; for (j = m; j < i; j++) if (oc[j] != null && ocQ[j] != null && oc[j] <= ocQ[j] && oc[j] < 0) drop = true;
            if (drop && d[i] * s > 0) { cnf[i] = s; break; }
        }
    }
    // flip only (no OI): a mark followed within 3 bars by a delta flip — testable on every coin and period
    var flip = new Int8Array(n);
    for (i = LB + 3; i < n - 1; i++) for (var m2 = i - 3; m2 < i; m2++) { var s2 = exh[m2] || abs[m2]; if (s2 && d[i] * s2 > 0 && d[i - 1] * s2 < 0) { flip[i] = s2; break; } }
    // 삼각형 (1.70.0, as signals.js bsClusters): piles of dark cells over the 델타 and OI rows (liquidations have no history).
    // A cell is dark at 55 % of its row's reference (95th percentile of the last 500 bars), a bar is hot with one dark cell,
    // hot bars at most 3 apart pile up; the signal is the bar where a pile first spans 3 bars with 6 dark cells over both rows,
    // pointing ▲ if the pile holds the 20-bar low, ▽ if the high, else by its net delta. A pile within 8 bars of the last one
    // that points the same way is the same triangle (no new signal).
    var tri = new Int8Array(n), triX = new Int8Array(n), ref95 = new Array(n), oref = new Array(n), aoc = oc.map(function (v) { return v == null ? null : Math.abs(v); });
    var pile = null, lastTri = { b: -99, up: 0 };
    for (i = LB + 1; i < n - 1; i++) {
        ref95[i] = i % 20 === 0 || ref95[i - 1] == null ? rollQ(ad, i, 500, 0.95) : ref95[i - 1];
        oref[i] = oi.length ? (i % 20 === 0 || oref[i - 1] == null ? rollQ(aoc, i, 500, 0.95) : oref[i - 1]) : null;
        var sd = ref95[i] ? ad[i] / ref95[i] : 0, so = oref[i] && aoc[i] != null ? aoc[i] / oref[i] : 0;
        var dD = sd >= 0.55, dO = so >= 0.55, dark = (dD ? 1 : 0) + (dO ? 1 : 0);
        if (!dark) { if (pile && i - pile.b > 3) pile = null; continue; }
        if (pile && i - pile.b <= 3) { pile.b = i; pile.cells += dark; pile.net += d[i]; pile.rD = pile.rD || dD; pile.rO = pile.rO || dO; }
        else pile = { a: i, b: i, cells: dark, net: d[i], rD: dD, rO: dO, fired: false };
        if (!pile.fired && pile.b - pile.a >= 2 && pile.cells >= 6 && pile.rD && pile.rO) {
            pile.fired = true;
            var lo2 = Infinity, hi2 = -Infinity, pl = Infinity, ph = -Infinity;
            for (j = Math.max(0, pile.a - 20); j <= i; j++) { lo2 = Math.min(lo2, k[j].l); hi2 = Math.max(hi2, k[j].h); }
            for (j = pile.a; j <= i; j++) { pl = Math.min(pl, k[j].l); ph = Math.max(ph, k[j].h); }
            var hasLo = pl <= lo2, hasHi = ph >= hi2, up = hasLo && !hasHi ? 1 : hasHi && !hasLo ? -1 : pile.net >= 0 ? 1 : -1;
            if (!(lastTri.up === up && pile.a - lastTri.b <= 8)) { tri[i] = up; triX[i] = hasLo !== hasHi ? 1 : 0; }
            lastTri = { b: i, up: up };
        } else if (pile.fired) lastTri.b = i;
    }
    var triExt = new Int8Array(n), triMid = new Int8Array(n);
    for (i = 0; i < n; i++) { if (tri[i] && triX[i]) triExt[i] = tri[i]; else if (tri[i]) triMid[i] = tri[i]; }
    var H4 = 4, H16 = 16, half = k[Math.floor(n / 2)].t;
    function out(i, s) {
        if (i + H16 >= n) return null;
        var c = k[i].c, A = atr[i], race = null;
        for (j = i + 1; j <= i + H16; j++) {
            var up = s > 0 ? k[j].h >= c + A : k[j].l <= c - A, dn = s > 0 ? k[j].l <= c - A : k[j].h >= c + A;
            if (up && dn) { race = 0; break; } if (dn) { race = 0; break; } if (up) { race = 1; break; }
        }
        return { r4: (k[i + H4].c - c) / c * 100 * s, r16: (k[i + H16].c - c) / c * 100 * s, race: race, half: k[i].t >= half };
    }
    function bucket(x) { var a = Math.abs(x); return (x >= 0 ? 1 : -1) * (a < 0.25 ? 0 : a < 0.75 ? 1 : a < 1.5 ? 2 : 3) + (x >= 0 ? 0.5 : -0.5); }
    var sig = { '소진': exh, '흡수': abs, '찐반 (OI 급감 + 델타 반전)': cnf, '소진·흡수 뒤 델타 반전': flip, '삼각형 (델타+OI 진한 칸 묶음)': tri, '삼각형 · 극값에서': triExt, '삼각형 · 극값 아님': triMid };
    var any = new Int8Array(n); for (i = 0; i < n; i++) any[i] = exh[i] || abs[i] || cnf[i] || flip[i] || tri[i] ? 1 : 0;
    Object.keys(sig).forEach(function (name) {
        var a = sig[name], hasOi = name.indexOf('OI') >= 0 || name.indexOf('삼각형') === 0;
        for (i = LB + 1; i < n - 1; i++) {
            if (!a[i]) continue;
            var s = a[i], o = out(i, s); if (!o) continue;
            if (hasOi && !(oc[i] != null)) continue;
            // decoy: same side, same distance bucket from the extreme, no mark, within +-1000 bars (and with OI data for OI signals)
            var b = bucket(dist[i]), dec = null;
            for (var tries = 0; tries < 200; tries++) {
                var q = i + Math.round((rnd() * 2 - 1) * 1000); if (q <= LB || q >= n - H16 - 1 || any[q]) continue;
                if (bucket(dist[q]) !== b) continue;
                if ((name === '소진' || name === '삼각형 · 극값에서') && ext[q] !== s) continue;                  // 소진 vs other new extremes on that side
                if (hasOi && oc[q] == null) continue;
                dec = out(q, s); break;
            }
            if (!dec) continue;
            [tf, 'all'].forEach(function (g) { add(g + '|' + name + '|' + (s > 0 ? '저점' : '고점'), o); add(g + '|' + name + '|' + (s > 0 ? '저점' : '고점') + '|~', dec); });
        }
    });
}
SYMS.forEach(function (s) { TFS.forEach(function (tf) { run(s, tf); }); });
function f2(x) { return (x >= 0 ? '+' : '') + x.toFixed(3); }
console.log('coins ' + SYMS.join(' ') + ' · intervals ' + TFS.join(' ') + ' · reversal direction, no fees');
console.log('kind | side'.padEnd(40) + '      n |  4bar avg  16bar avg  16bar win | race +1ATR first (1st / 2nd half) | decoy race | edge (pts)');
Object.keys(R).filter(function (k) { return k.slice(-2) !== '|~'; }).sort().forEach(function (key) {
    var s = R[key], d = R[key + '|~'];
    var race = s.rn ? s.race / s.rn * 100 : 0, dr = d && d.rn ? d.race / d.rn * 100 : 0;
    var h1 = s.h1[1] ? (s.h1[0] / s.h1[1] * 100).toFixed(1) : '-', h2 = s.h2[1] ? (s.h2[0] / s.h2[1] * 100).toFixed(1) : '-';
    var dh1 = d && d.h1[1] ? (d.h1[0] / d.h1[1] * 100) : 0, dh2 = d && d.h2[1] ? (d.h2[0] / d.h2[1] * 100) : 0;
    console.log(key.padEnd(40) + String(s.n).padStart(7) + ' | ' + f2(s.r4 / s.n).padStart(8) + ' ' + f2(s.r16 / s.n).padStart(10) + ' ' + (s.w16 / s.n * 100).toFixed(1).padStart(9) + '% | ' +
        race.toFixed(1).padStart(5) + '% (' + h1 + ' / ' + h2 + ')'.padEnd(10) + ' | ' + dr.toFixed(1).padStart(6) + '% | ' + (race - dr >= 0 ? '+' : '') + (race - dr).toFixed(1) +
        ' (halves ' + ((+h1 - dh1) >= 0 ? '+' : '') + (+h1 - dh1).toFixed(1) + ' / ' + ((+h2 - dh2) >= 0 ? '+' : '') + (+h2 - dh2).toFixed(1) + ')' +
        ' · decoy 4/16bar ' + (d ? f2(d.r4 / d.n) + ' ' + f2(d.r16 / d.n) : '-'));
});
