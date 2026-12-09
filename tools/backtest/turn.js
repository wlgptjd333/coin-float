// Turning-point test of the user's pane set (2026-12-09): RSI, Fisher, futures CVD, spot CVD, OI, volume, and candidates
// (funding, long/short ratio, spot vs futures delta). Question: which of them point at real turns, which repeat each other.
// A real turn = a pivot of an ATR zigzag (3 ATR reversal), known only in hindsight. Each signal fires on a closed bar from
// past data only. Measured: hit = a pivot of the same side within +-3 bars; race = +1 ATR before -1 ATR within 16 bars.
// big = +2 ATR before -1 ATR within 32 bars (a turn that runs). Decoys also match the bars since that extreme.
// Fair baseline: decoys of the same coin, interval and side, within +-1000 bars, at the same distance (ATR) from the 20-bar
// extreme, without the signal. Edge = signal minus decoy, in points. Halves = first / second half of the period.
// The hit column is NOT fair (a random walk shows +3..+8: signals made from price itself sit next to pivots); read race
// and big, and halves = big edge in the first / second half. Recall = share of all zigzag pivots that had the signal within +-3 bars (how many turns it catches at all).
// Data: tools/backtest/turnbuild.js output (15m, Binance data.binance.vision), resampled to 1h / 4h here.
// usage: node tools/backtest/turn.js FILE.csv.gz...
'use strict';
var fs = require('fs'), zlib = require('zlib');
var TFS = (process.env.TFS || '15m,1h,4h').split(','), LB = 20, ZZ = +(process.env.ZZ || 3), W = 3, seed = 7;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function load(f) {
    var L = zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n'), out = [];
    for (var i = 1; i < L.length; i++) {
        var x = L[i].split(','); if (x.length < 13) continue;
        var n = function (j) { return x[j] === '' ? null : +x[j]; };
        out.push({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], qv: +x[5], qb: +x[6], sqv: n(7), sqb: n(8), oi: n(9), ls: n(10), tls: n(11), f: n(12) });
    }
    return out;
}
function resample(k, mins) {
    if (mins === 15) return k;
    var ms = mins * 60000, out = [], cur = null;
    k.forEach(function (b) {
        var t = Math.floor(b.t / ms) * ms;
        if (!cur || cur.t !== t) { if (cur && cur.nb === mins / 15) out.push(cur); cur = { t: t, o: b.o, h: b.h, l: b.l, c: b.c, qv: 0, qb: 0, sqv: 0, sqb: 0, sok: true, oi: null, ls: null, tls: null, f: null, nb: 0 }; }
        cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.qv += b.qv; cur.qb += b.qb; cur.nb++;
        if (b.sqv == null) cur.sok = false; else { cur.sqv += b.sqv; cur.sqb += b.sqb; }
        if (b.oi != null) cur.oi = b.oi; if (b.ls != null) cur.ls = b.ls; if (b.tls != null) cur.tls = b.tls; if (b.f != null) cur.f = b.f;
    });
    if (cur && cur.nb === mins / 15) out.push(cur);
    out.forEach(function (b) { if (!b.sok) { b.sqv = null; b.sqb = null; } });
    return out;
}
function rollQ(vals, i, win, q) {
    var a = []; for (var j = Math.max(0, i - win); j < i; j++) if (vals[j] != null) a.push(vals[j]);
    if (a.length < 100) return null;
    a.sort(function (x, y) { return x - y; }); return a[Math.floor(q * (a.length - 1))];
}
function slowQ(vals, n, win, q) { var o = new Array(n); for (var i = 0; i < n; i++) o[i] = i % 24 === 0 || o[i - 1] == null ? rollQ(vals, i, win, q) : o[i - 1]; return o; }
function corr(a, b) {
    var n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (var i = 0; i < a.length; i++) { if (a[i] == null || b[i] == null || isNaN(a[i]) || isNaN(b[i])) continue; n++; sa += a[i]; sb += b[i]; saa += a[i] * a[i]; sbb += b[i] * b[i]; sab += a[i] * b[i]; }
    var cv = sab / n - sa * sb / n / n, va = saa / n - sa * sa / n / n, vb = sbb / n - sb * sb / n / n; return cv / Math.sqrt(va * vb);
}
var R = {}, REC = {}, RED = {};
function acc(key, hit, race, half) {
    var s = R[key] || (R[key] = { n: 0, hit: 0, race: 0, rn: 0, h: [[0, 0], [0, 0]], big: 0, bn: 0, dbig: 0, dbn: 0, dn: 0, dhit: 0, drace: 0, drn: 0, dh: [[0, 0], [0, 0]] });
    return s;
}
function run(sym, tf, k0) {
    var k = resample(k0, { '15m': 15, '1h': 60, '4h': 240 }[tf]), n = k.length, i, j;
    var atr = new Float64Array(n), d = new Array(n), sd = new Array(n), cvd = new Array(n), scvd = new Array(n), vol = new Float64Array(n);
    var cd = 0, scd = 0;
    for (i = 0; i < n; i++) {
        var b = k[i], tr = i ? Math.max(b.h - b.l, Math.abs(b.h - k[i - 1].c), Math.abs(b.l - k[i - 1].c)) : b.h - b.l;
        atr[i] = i < 14 ? (i ? (atr[i - 1] * i + tr) / (i + 1) : tr) : (atr[i - 1] * 13 + tr) / 14;
        d[i] = 2 * b.qb - b.qv; cd += d[i]; cvd[i] = cd; vol[i] = b.qv;
        sd[i] = b.sqv == null ? null : 2 * b.sqb - b.sqv; if (sd[i] != null) scd += sd[i]; scvd[i] = b.sqv == null ? null : scd;
    }
    // RSI 14 (Wilder)
    var rsi = new Array(n), ag = 0, al = 0;
    for (i = 1; i < n; i++) {
        var ch = k[i].c - k[i - 1].c, g = Math.max(ch, 0), l = Math.max(-ch, 0);
        if (i <= 14) { ag += g / 14; al += l / 14; } else { ag = (ag * 13 + g) / 14; al = (al * 13 + l) / 14; }
        rsi[i] = i < 14 ? null : al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    }
    // Fisher 9 (as pine_lib 'fisher')
    var fish = new Float64Array(n), v = 0;
    for (i = 0; i < n; i++) {
        var hl = (k[i].h + k[i].l) / 2, hi = -Infinity, lo = Infinity;
        for (j = Math.max(0, i - 8); j <= i; j++) { var m = (k[j].h + k[j].l) / 2; if (m > hi) hi = m; if (m < lo) lo = m; }
        var raw = hi === lo ? 0 : 0.66 * ((hl - lo) / (hi - lo) - 0.5) + 0.67 * v;
        v = raw > 0.99 ? 0.999 : raw < -0.99 ? -0.999 : raw;
        fish[i] = 0.5 * Math.log((1 + v) / (1 - v)) + 0.5 * (i ? fish[i - 1] : 0);
    }
    // zigzag pivots (hindsight truth)
    var piv = new Int8Array(n), dir = 0, ext = 0, extI = 0;
    for (i = 1; i < n; i++) {
        var A = atr[i] * ZZ;
        if (dir >= 0) { if (k[i].h >= ext || dir === 0 && !extI) { ext = k[i].h; extI = i; if (!dir) dir = 1; } else if (ext - k[i].l > A) { piv[extI] = -1; dir = -1; ext = k[i].l; extI = i; } }
        else { if (k[i].l <= ext) { ext = k[i].l; extI = i; } else if (k[i].h - ext > A) { piv[extI] = 1; dir = 1; ext = k[i].h; extI = i; } }
    }
    var nearPiv = function (i, s) { for (var j = Math.max(0, i - W); j <= Math.min(n - 1, i + W); j++) if (piv[j] === s) return 1; return 0; };
    // per bar context
    var loI = new Int32Array(n), hiI = new Int32Array(n), ext20 = new Int8Array(n), dist = new Float64Array(n), age = new Int8Array(n);
    for (i = LB + 1; i < n; i++) {
        var lo2 = Infinity, hi2 = -Infinity; loI[i] = hiI[i] = -1;
        for (j = i - LB; j < i; j++) { if (k[j].l < lo2) { lo2 = k[j].l; loI[i] = j; } if (k[j].h > hi2) { hi2 = k[j].h; hiI[i] = j; } }
        if (k[i].l < lo2) ext20[i] = 1; else if (k[i].h > hi2) ext20[i] = -1;
        var dl = (k[i].c - Math.min(lo2, k[i].l)) / atr[i - 1], dh = (Math.max(hi2, k[i].h) - k[i].c) / atr[i - 1];
        dist[i] = dl <= dh ? dl : -dh;
        // bars since the extreme the bar leans to (0 = this bar), the window including this bar
        var ai = -1, best = dl <= dh ? Infinity : -Infinity;
        for (j = i - LB; j <= i; j++) if (dl <= dh ? k[j].l <= best : k[j].h >= best) { best = dl <= dh ? k[j].l : k[j].h; ai = j; }
        age[i] = Math.min(i - ai, 10);
    }
    var vma = new Float64Array(n); for (i = 20; i < n; i++) { var s0 = 0; for (j = i - 20; j < i; j++) s0 += vol[j]; vma[i] = s0 / 20; }
    var oic = new Array(n); for (i = 3; i < n; i++) oic[i] = k[i].oi != null && k[i - 3].oi != null ? k[i].oi / k[i - 3].oi - 1 : null;
    var oiLo = slowQ(oic, n, 1000, 0.1), fHi = slowQ(k.map(function (b) { return b.f; }), n, 3000, 0.95), fLo = slowQ(k.map(function (b) { return b.f; }), n, 3000, 0.05);
    var lsv = k.map(function (b) { return b.ls; }), lsHi = slowQ(lsv, n, 1000, 0.9), lsLo = slowQ(lsv, n, 1000, 0.1);
    // signals
    var SIG = {};
    function sig(name) { return SIG[name] || (SIG[name] = new Int8Array(n)); }
    for (i = LB + 2; i < n; i++) {
        var e = ext20[i], pl = e === 1 ? loI[i] : hiI[i];
        if (e) sig('A0 새 20봉 극값 (지표 없음)')[i] = e;
        if (rsi[i - 1] != null) {
            if (rsi[i - 1] < 30 && rsi[i] >= 30) sig('R1 RSI 30/70 안으로 복귀')[i] = 1;
            if (rsi[i - 1] > 70 && rsi[i] <= 70) sig('R1 RSI 30/70 안으로 복귀')[i] = -1;
        }
        if (e && pl >= 0 && rsi[pl] != null && (e === 1 ? rsi[i] > rsi[pl] + 2 && rsi[pl] < 40 : rsi[i] < rsi[pl] - 2 && rsi[pl] > 60)) sig('R2 RSI 다이버전스')[i] = e;
        if (fish[i] > fish[i - 1] && fish[i - 1] <= fish[i - 2] && fish[i - 1] < -1.5) sig('F1 피셔 꺾임 (±1.5 밖)')[i] = 1;
        if (fish[i] < fish[i - 1] && fish[i - 1] >= fish[i - 2] && fish[i - 1] > 1.5) sig('F1 피셔 꺾임 (±1.5 밖)')[i] = -1;
        if (e && pl >= 0 && (e === 1 ? fish[i] > fish[pl] + 0.3 && fish[pl] < -1 : fish[i] < fish[pl] - 0.3 && fish[pl] > 1)) sig('F2 피셔 다이버전스')[i] = e;
        if (e && pl >= 0 && (e === 1 ? cvd[i] > cvd[pl] : cvd[i] < cvd[pl])) sig('C1 선물 CVD 다이버전스')[i] = e;
        if (e && pl >= 0 && scvd[i] != null && scvd[pl] != null && (e === 1 ? scvd[i] > scvd[pl] : scvd[i] < scvd[pl])) sig('C2 현물 CVD 다이버전스')[i] = e;
        if (e && sd[i] != null && (e === 1 ? sd[i] > 0 && d[i] < 0 : sd[i] < 0 && d[i] > 0)) sig('C3 현물이 선물과 반대 (극값에서)')[i] = e;
        if (e && oic[i] != null && oiLo[i] != null && oic[i] <= oiLo[i] && oic[i] < 0) sig('O1 OI 급감 (극값에서 청산 털기)')[i] = e;
        if (e && vma[i] > 0 && vol[i] >= 2 * vma[i]) sig('V1 거래량 2배 (극값에서)')[i] = e;
        if (e && vma[i] > 0 && vol[i] >= 4 * vma[i]) sig('V2 거래량 4배 (극값에서)')[i] = e;
        if (e && vma[i] > 0 && vol[i] >= 4 * vma[i] && oic[i] != null && oiLo[i] != null && oic[i] <= oiLo[i] && oic[i] < 0) sig('V3 거래량 4배 + OI 급감 (극값에서)')[i] = e;
        if (k[i].f != null && fLo[i] != null && k[i].f <= fLo[i] && fHi[i] != null && fLo[i] < fHi[i] && e === 1) sig('X1 펀딩비 극단 (반대로)')[i] = 1;
        if (k[i].f != null && fHi[i] != null && k[i].f >= fHi[i] && fLo[i] != null && fLo[i] < fHi[i] && e === -1) sig('X1 펀딩비 극단 (반대로)')[i] = -1;
        if (e === 1 && lsv[i] != null && lsHi[i] != null && lsv[i] >= lsHi[i]) sig('X2 롱숏 비율 극단 (반대로)')[i] = 1;   // crowd long into a low: weak (tested both ways below)
        if (e === -1 && lsv[i] != null && lsLo[i] != null && lsv[i] <= lsLo[i]) sig('X2 롱숏 비율 극단 (반대로)')[i] = -1;
        if (e === 1 && lsv[i] != null && lsLo[i] != null && lsv[i] <= lsLo[i]) sig('X3 롱숏 비율 극단 (같은 쪽)')[i] = 1;
        if (e === -1 && lsv[i] != null && lsHi[i] != null && lsv[i] >= lsHi[i]) sig('X3 롱숏 비율 극단 (같은 쪽)')[i] = -1;
    }
    function near(a, i, s, w) { if (!a) return false; for (var j = Math.max(0, i - w); j <= i; j++) if (a[j] === s) return true; return false; }
    var F1 = SIG['F1 피셔 꺾임 (±1.5 밖)'], R1 = SIG['R1 RSI 30/70 안으로 복귀'], R2 = SIG['R2 RSI 다이버전스'], F2 = SIG['F2 피셔 다이버전스'], C1 = SIG['C1 선물 CVD 다이버전스'], O1 = SIG['O1 OI 급감 (극값에서 청산 털기)'], V1 = SIG['V1 거래량 2배 (극값에서)'];
    for (i = LB + 2; i < n; i++) {
        if (F1[i] && (near(R1, i, F1[i], 3) || near(R2, i, F1[i], 3))) sig('F1+R 피셔 꺾임 + RSI 신호 (3봉 안)')[i] = F1[i];
        if (F1[i] && !(near(R1, i, F1[i], 3) || near(R2, i, F1[i], 3))) sig('F1-R 피셔 꺾임, RSI 신호 없음')[i] = F1[i];
        if (F1[i] && near(C1, i, F1[i], 3)) sig('F1+C 피셔 꺾임 + CVD 다이버전스')[i] = F1[i];
        if (F1[i] && near(O1, i, F1[i], 3)) sig('F1+O 피셔 꺾임 + OI 급감')[i] = F1[i];
        if (F1[i] && near(V1, i, F1[i], 3)) sig('F1+V 피셔 꺾임 + 거래량 2배')[i] = F1[i];
        if (F2[i] && C1[i]) sig('F2+C 피셔 + CVD 다이버전스 같이')[i] = F2[i];
    }
    // evaluate
    var half = k[Math.floor(n / 2)].t;
    var hits = new Int8Array(n), hitsDn = new Int8Array(n), race = new Array(n);
    for (i = 0; i < n - 33; i++) {
        hits[i] = nearPiv(i, 1); hitsDn[i] = nearPiv(i, -1);
        var up = k[i].c + atr[i], dn = k[i].c - atr[i], ru = null, rd = null;
        for (j = i + 1; j <= i + 16; j++) { var hU = k[j].h >= up, hD = k[j].l <= dn; if (ru == null && (hU || hD)) ru = hD ? 0 : 1; }   // up-race: stop (down) first inside a bar
        for (j = i + 1; j <= i + 16; j++) { var hU2 = k[j].h >= up, hD2 = k[j].l <= dn; if (rd == null && (hU2 || hD2)) rd = hU2 ? 0 : 1; }
        var bu = null, bd = null, up2 = k[i].c + 2 * atr[i], dn2 = k[i].c - 2 * atr[i];
        for (j = i + 1; j <= i + 32; j++) { if (bu == null && (k[j].l <= dn || k[j].h >= up2)) bu = k[j].l <= dn ? 0 : 1; if (bd == null && (k[j].h >= up || k[j].l <= dn2)) bd = k[j].h >= up ? 0 : 1; }
        race[i] = [ru, rd, bu, bd];
    }
    var nPiv = 0; for (i = LB + 2; i < n - 33; i++) if (piv[i]) nPiv++;
    Object.keys(SIG).forEach(function (name) {
        var a = SIG[name], key = tf + '|' + name, s = acc(key);
        for (i = LB + 2; i < n - 33; i++) {
            var sd2 = a[i]; if (!sd2) continue;
            var h = sd2 === 1 ? hits[i] : hitsDn[i], rc = race[i][sd2 === 1 ? 0 : 1], bg = race[i][sd2 === 1 ? 2 : 3], hf = k[i].t >= half ? 1 : 0;
            s.n++; s.hit += h; if (bg != null) { s.h[hf][0] += bg; s.h[hf][1]++; } if (rc != null) { s.race += rc; s.rn++; } if (bg != null) { s.big += bg; s.bn++; }
            // decoys: same side, same distance from the 20-bar extreme, no signal
            var got = 0;
            for (var tries = 0; tries < 300 && got < 4; tries++) {
                var jj = i + Math.round((rnd() * 2 - 1) * 1000); if (jj < LB + 2 || jj >= n - 33 || a[jj] || Math.abs(jj - i) < 10) continue;
                if (Math.sign(dist[jj] || 1e-9) !== Math.sign(dist[i] || 1e-9) && Math.abs(dist[i]) > 0.05) continue;
                if (Math.abs(Math.abs(dist[jj]) - Math.abs(dist[i])) > 0.1 + 0.1 * Math.abs(dist[i])) continue;
                if (!!ext20[i] !== !!ext20[jj] || age[i] !== age[jj]) continue;
                var dh2 = sd2 === 1 ? hits[jj] : hitsDn[jj], drc = race[jj][sd2 === 1 ? 0 : 1], dbg = race[jj][sd2 === 1 ? 2 : 3];
                s.dn++; s.dhit += dh2; if (dbg != null) { s.dh[hf][0] += dbg; s.dh[hf][1]++; } if (drc != null) { s.drace += drc; s.drn++; } if (dbg != null) { s.dbig += dbg; s.dbn++; }
                got++;
            }
        }
        // recall: pivots with this signal (same side) within +-W bars
        var r = REC[key] || (REC[key] = [0, 0]);
        for (i = LB + 2; i < n - 33; i++) if (piv[i]) { r[1]++; for (j = Math.max(0, i - W); j <= Math.min(n - 1, i + W); j++) if (a[j] === piv[i]) { r[0]++; break; } }
    });
    // union recall: Fisher alone vs Fisher or RSI
    var U = function (lbl, arrs) { var r = REC[tf + '|' + lbl] || (REC[tf + '|' + lbl] = [0, 0]); for (i = LB + 2; i < n - 33; i++) if (piv[i]) { r[1]++; outer: for (j = Math.max(0, i - W); j <= Math.min(n - 1, i + W); j++) for (var q = 0; q < arrs.length; q++) if (arrs[q] && arrs[q][j] === piv[i]) { r[0]++; break outer; } } };
    U('U 피셔(F1·F2) 합', [F1, F2]); U('U 피셔 + RSI (F1·F2·R1·R2) 합', [F1, F2, R1, R2]); U('U 피셔 + CVD (F1·F2·C1) 합', [F1, F2, C1]); U('U 전부', Object.keys(SIG).map(function (x) { return SIG[x]; }));
    // redundancy
    var rd = RED[tf] || (RED[tf] = { rf: [], dsd: [], cnt: 0 });
    var fz = Array.prototype.slice.call(fish), dlt = [], sdl = [];
    for (i = 0; i < n; i++) { dlt.push(d[i]); sdl.push(sd[i]); }
    rd.rf.push(corr(rsi, fz)); rd.dsd.push(corr(dlt, sdl));
    var dr = [], df = []; for (i = 1; i < n; i++) { dr.push(rsi[i] != null && rsi[i - 1] != null ? rsi[i] - rsi[i - 1] : null); df.push(fish[i] - fish[i - 1]); }
    (rd.drf || (rd.drf = [])).push(corr(dr, df));
    var both = 0, fN = 0; for (i = 0; i < n; i++) if (F1[i]) { fN++; if (near(R1, i + 3 < n ? i + 3 : i, F1[i], 6) || near(R2, i + 3 < n ? i + 3 : i, F1[i], 6)) both++; }
    (rd.ov || (rd.ov = [])).push(both / fN);
    (rd.piv || (rd.piv = [])).push(nPiv + ' pivots / ' + n + ' bars');
}
var files = process.argv.slice(2);
files.forEach(function (f) {
    var sym = f.split('/').pop().split('-')[0], k = load(f);
    TFS.forEach(function (tf) { run(sym, tf, k); });
});
function p(x) { return (100 * x).toFixed(1); }
console.log('coins ' + files.map(function (f) { return f.split('/').pop().split('-')[0]; }).join(' ') + ' · zigzag ' + ZZ + ' ATR · hit = pivot same side within +-' + W + ' bars');
console.log('signal                                         n | hit%  decoy  edge (halves)      | race% decoy edge | big% decoy edge | recall');
Object.keys(R).sort().forEach(function (key) {
    var s = R[key], h = s.hit / s.n, dh = s.dhit / s.dn, e1 = s.h[0][0] / s.h[0][1] - s.dh[0][0] / s.dh[0][1], e2 = s.h[1][0] / s.h[1][1] - s.dh[1][0] / s.dh[1][1];
    var r = REC[key];
    var name = (key + '                                              ').slice(0, 44);
    console.log(name + ('       ' + s.n).slice(-7) + ' | ' + p(h) + '  ' + p(dh) + '  ' + (h - dh >= 0 ? '+' : '') + p(h - dh) + ' (' + p(e1) + ' / ' + p(e2) + ') | ' + p(s.race / s.rn) + ' ' + p(s.drace / s.drn) + ' ' + p(s.race / s.rn - s.drace / s.drn) + ' | ' + p(s.big / s.bn) + ' ' + p(s.dbig / s.dbn) + ' ' + p(s.big / s.bn - s.dbig / s.dbn) + ' | ' + (r ? p(r[0] / r[1]) : ''));
});
Object.keys(REC).filter(function (k) { return /\|U /.test(k); }).sort().forEach(function (k) { console.log(k + ' recall ' + p(REC[k][0] / REC[k][1]) + '%'); });
Object.keys(RED).forEach(function (tf) { var r = RED[tf]; console.log(tf + ' corr RSI~Fisher ' + r.rf.map(function (x) { return x.toFixed(2); }).join(' ') + ' · bar changes ' + r.drf.map(function (x) { return x.toFixed(2); }).join(' ') + ' · futures~spot delta ' + r.dsd.map(function (x) { return x.toFixed(2); }).join(' ') + ' · Fisher turns with an RSI signal nearby ' + r.ov.map(p).join(' ') + '% · ' + r.piv.join(', ')); });
