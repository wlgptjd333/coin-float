// The estimated liquidation map (flow.js modelLiq) against real liquidations. Binance deletes the USD-M ones, but for the
// coin-margined futures it published every day's until 2024-10 (liquidationSnapshot): BTC, ETH, SOL, 2023-07..2024-02 and
// 2024-07..2024-10, the days that also have open interest.
//   fit   every 2 hours the model from the app's own input (500 hours, the newest 41 in 5-minute bars); then for the next 6
//         hours each 5m candle that goes past the range since: what the map had on the prices just reached against what was
//         liquidated there. Score: Poisson log likelihood over a flat rate per unit liquidated, higher is better; a candle
//         counts at most as much as the 99.5th percentile, so that a few crashes do not decide. First half / second half.
//   by distance   liquidated / on the map, by how far the price was from that moment's, 1 = the average of all: a formula
//         that puts too much close to the price is under 1 there and over 1 far out.
//   bars  the chart's bars (up to 12: the piles; "biggest rows" and 1.99.160: the 12 biggest rows as drawn until 1.99.163) in a
//         window of +-5 average hours' range: liquidated when first touched within 24 hours,
//         against the rows not drawn at the same distance.
// usage: node tools/backtest/liqreal.js get data BTCUSD_PERP    then    node tools/backtest/liqreal.js data BTCUSD_PERP
'use strict';
var fs = require('fs'), path = require('path'), cp = require('child_process'), T0 = Date.UTC(2023, 5, 1) / 1000, DAYS = 502, N = DAYS * 288;
if (process.argv[2] === 'get') { get(process.argv[3], process.argv[4]); process.exit(0); }
function get(dir, sym) {
    var raw = path.join(dir, 'raw', sym), list = []; fs.mkdirSync(raw, { recursive: true });
    for (var d = 0; d < DAYS; d++) ['metrics/#/#-metrics-', 'liquidationSnapshot/#/#-liquidationSnapshot-', 'klines/#/5m/#-5m-'].forEach(function (k) {
        list.push('https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/futures/cm/daily/' + k.replace(/#/g, sym) + new Date((T0 + d * 86400) * 1000).toISOString().slice(0, 10) + '.zip');
    });
    try { cp.execFileSync('xargs', ['-P', '16', '-n', '1', 'curl', '-sfO', '--retry', '3'], { cwd: raw, input: list.join('\n') }); } catch (e) { /* days that do not exist */ }
}
function read(dir, sym) { // columns: h l c v oi, liquidated longs / shorts (contracts); have: the day has liquidations
    var raw = path.join(dir, 'raw', sym), a = { h: 0, l: 0, c: 0, v: 0, oi: 0, L: 0, S: 0 }, have = new Uint8Array(DAYS);
    Object.keys(a).forEach(function (k) { a[k] = new Float64Array(N); });
    fs.readdirSync(raw).forEach(function (f) {
        var prev = '';
        cp.execFileSync('unzip', ['-p', path.join(raw, f)], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').forEach(function (l) {
            var x = l.split(','), i; if (!/^\d/.test(x[0])) return;
            if (/metrics/.test(f)) { i = Math.round((Date.parse(x[0].replace(' ', 'T') + 'Z') / 1000 - T0) / 300); if (i >= 0 && i < N) a.oi[i] = +x[2]; return; }
            i = Math.floor((x[0] / 1000 - T0) / 300); if (i < 0 || i >= N) return;
            if (/-5m-/.test(f)) { a.h[i] = +x[2]; a.l[i] = +x[3]; a.c[i] = +x[4]; a.v[i] = +x[5]; return; }
            have[Math.floor(i / 288)] = 1;
            if (l === prev) { prev = ''; return; }                             // every row is in the file twice
            prev = l; a[x[1] === 'SELL' ? 'L' : 'S'][i] += +x[9];
        });
    });
    for (var i = 1; i < N; i++) { if (!a.c[i]) a.h[i] = a.l[i] = a.c[i] = a.c[i - 1]; if (!a.oi[i]) a.oi[i] = a.oi[i - 1]; }
    a.have = have; return a;
}
function load(src) { return new Function(src.slice(src.indexOf('var LM = {'), src.indexOf('var lmap = {')) + '; return { LM: LM, modelLiq: modelLiq };')(); }
var dir = process.argv[2], sym = process.argv[3], repo = path.join(__dirname, '..', '..'), file = 'app/src/main/assets/flow.js';
var flow = fs.readFileSync(path.join(repo, file), 'utf8'), g = load(flow), BASE = Object.assign({}, g.LM), d = read(dir, sym);
// the function that picks the bars, as the chart draws them
var pickSrc = flow.slice(flow.indexOf('function lmPick('), flow.indexOf('function paintLiqLevels(')), pick = new Function(pickSrc + '; return [lmPick, lmPeaks];')(), lmPick = pick[0], lmPeaks = pick[1];
var V = [{ name: '1.99.160', g: load(cp.execFileSync('git', ['show', '69266c8:' + file], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 26 })) }, { name: 'now' }, { name: 'now, sham', sham: 1 },
    { name: 'no turnover', set: { turn: 0 } }, { name: 'turnover x2', set: { turn: LM2('turn') } }, { name: 'same for all', set: { turn: 0.1, fast: 0 } }, { name: 'mid 15 %', set: { mid: 0.15 } }, { name: 'spread 1.3', set: { spread: 1.3 } },
    { name: 'no round lev.', set: { round: 0 } }, { name: 'biggest rows', rows: 1 }];
function LM2(k) { return BASE[k] * 2; }
if (process.argv[4]) V = V.filter(function (v, i) { return i < 2 || process.argv[4].split(',').indexOf(String(i)) >= 0; });
function agg(a, b) { var z = { h: 0, l: Infinity, c: d.c[b - 1], v: 0, a: d.oi[a], b: d.oi[b] }; for (var k = a; k < b; k++) { z.h = Math.max(z.h, d.h[k]); z.l = Math.min(z.l, d.l[k]); z.v += d.v[k]; } return z; }
var H1 = []; for (var q = 0; q + 12 < N; q += 12) H1.push(agg(q, q + 12));
function rows(s) { var h = Math.floor(s / 12) - 41, r = H1.slice(h - 459, h); for (var k = h * 12; k < s; k++) r.push(agg(k, k + 1)); return r; }
function sham(r, s) { var p = rows(s - 2016), a = r[0].a; return r.map(function (x, i) { var y = p[i], o = { h: x.h, l: x.l, c: x.c, v: y.v / y.a * a, a: a, b: a * y.b / y.a }; a = o.b; return o; }); }
var F = V.map(function () { return [[], []]; }), Y = [[], []], DB = [0.01, 0.02, 0.04, 0.08, 1], dist = V.map(function () { return DB.map(function () { return [0, 0]; }); }), nb = V.map(function () { return 0; }), BR = V.map(function () { return {}; }), snaps = 0;
[[27 * 288 + 6000, 276 * 288 - 288], [376 * 288 + 6000, 501 * 288 - 288]].forEach(function (seg) {
    for (var s = seg[0]; s < seg[1]; s += 24) {
        if (!d.have[Math.floor(s / 288)] || !d.have[Math.floor(s / 288) + 1]) continue;
        var px = d.c[s - 1], r = rows(s), part = s < 170 * 288 ? 0 : 1, atr = 0, i; snaps++;
        for (i = 1; i <= 24; i++) { var hb = H1[Math.floor(s / 12) - i]; atr += (hb.h - hb.l) / 24; }
        var maps = V.map(function (v) {
            var m = v.g || g; if (!v.g) Object.assign(g.LM, BASE, v.set || {});
            // these contracts are dollars, not coins: the model multiplies by the price, taken out again
            var ls = m.modelLiq(v.sham ? sham(r, s) : r), cu = [[0], [0]]; ls.forEach(function (c, i) { cu[0].push(cu[0][i] + c.L / c.price); cu[1].push(cu[1][i] + c.S / c.price); });
            var at = function (p) { var a = 0, b = ls.length; while (a < b) { var z = (a + b) >> 1; if (ls[z].price < p) a = z + 1; else b = z; } return a; };
            return { ls: ls, sum: function (sd, a, b) { return b > a ? cu[sd][at(b)] - cu[sd][at(a)] : 0; } };
        });
        var lo = px, hi = px;
        for (i = s; i < s + 72; i++) [0, 1].forEach(function (sd) {
            var a = sd ? hi : d.l[i], b = sd ? d.h[i] : lo; if (b <= a) return;
            var y = d[sd ? 'S' : 'L'][i] / d.oi[i], far = Math.abs((sd ? b : a) / px - 1), k = 0; while (far >= DB[k]) k++;
            Y[part].push(y); maps.forEach(function (m, n) { var x = m.sum(sd, a, b) / d.oi[s]; F[n][part].push(x); dist[n][k][0] += y; dist[n][k][1] += x; });
            if (sd) hi = b; else lo = a;
        });
        if (snaps % 6) continue;
        var win = Math.max(0.02, 5 * atr / px), yOf = function (p) { return 200 - (p / px - 1) / win * 200; };
        maps.forEach(function (m, n) {
            var vis = m.ls.filter(function (c) { return Math.abs(c.price / px - 1) < win; }), val = function (a, b) { return b.L + b.S - a.L - a.S; };
            if (n && !V[n].rows) vis = lmPeaks(m.ls, px, yOf).filter(function (c) { return Math.abs(c.price / px - 1) < win; });
            var hot = lmPick(vis.filter(function (c) { return c.price >= px; }).sort(val), vis.filter(function (c) { return c.price < px; }).sort(val), 12, 10, yOf);
            nb[n] += hot.size; for (var k = 0; k < 40; k++) {
                var sd = k < 20 ? 1 : 0, w = (k % 20 + 0.5) / 20 * win, y = px * (sd ? 1 + w : 1 - w), on = 0, z;
                hot.forEach(function (c) { if (Math.abs(yOf(c.price) - yOf(y)) <= 5) on = 1; });
                for (z = s; z < s + 288; z++) if (sd ? d.h[z] >= y : d.l[z] <= y) break;
                if (z < s + 288) { var kk = k % 20; ((BR[n][kk] = BR[n][kk] || [[], []])[on]).push([Math.floor(s / 288), Math.min(0.0005, d[sd ? 'S' : 'L'][z] / d.oi[z])]); }
            }
        });
    }
});
function score(x, y) { var pos = y.filter(function (v) { return v > 0; }).sort(function (a, b) { return a - b; }), cap = pos[Math.floor(pos.length * 0.995)], sy = 0, sx = 0, o = 0; y = y.map(function (v) { v = Math.min(v, cap); sy += v; return v; }); x = x.map(function (v) { v += 1e-7; sx += v; return v; }); y.forEach(function (v, i) { if (v > 0) o += v * Math.log(x[i] / sx * y.length); }); return o / sy; }
function bars(by) { var day = {}, base = 0, eff = 0, n = 0; Object.keys(by).forEach(function (k) { var a = by[k][0], b = by[k][1]; if (a.length < 5 || b.length < 5) return; var m = a.reduce(function (s, r) { return s + r[1]; }, 0) / a.length; b.forEach(function (r) { n++; base += m; eff += r[1] - m; day[r[0]] = (day[r[0]] || 0) + r[1] - m; }); }); var v = 0; Object.keys(day).forEach(function (k) { v += day[k] * day[k]; }); return (100 * eff / base).toFixed(0) + ' (' + (eff / Math.sqrt(v)).toFixed(1) + ')'; }
function pad(x, w) { x = String(x); while (x.length < w) x = ' ' + x; return x; }
console.log('\n===== ' + sym + ', ' + snaps + ' moments\n                    fit          by distance: under 1 %, 1-2, 2-4, 4-8, over 8     bars: liquidated +% (t)');
V.forEach(function (v, n) {
    var ty = 0, tx = 0; dist[n].forEach(function (b) { ty += b[0]; tx += b[1]; });
    console.log((v.name + '                ').slice(0, 15) + pad(score(F[n][0], Y[0]).toFixed(3), 7) + pad(score(F[n][1], Y[1]).toFixed(3), 7) + '   ' + dist[n].map(function (b) { return pad((b[0] / b[1] / (ty / tx)).toFixed(2), 7); }).join('') + '     ' + pad(bars(BR[n]), 12) + '  ' + (nb[n] / snaps * 6).toFixed(1) + ' bars');
});
