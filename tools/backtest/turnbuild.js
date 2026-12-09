// Joins Binance data.binance.vision files of one coin into one 15m CSV (stdout):
// t,o,h,l,c,qv,qb,sqv,sqb,oi,ls,tls,fund
//   qv/qb = futures quote volume / taker buy quote volume, sqv/sqb = the same on spot,
//   oi = open interest value (last 5m sample inside the bar), ls = account long/short ratio, tls = top trader ratio,
//   fund = last funding rate known at the bar's close. Empty where a source has no data.
// usage: node tools/backtest/turnbuild.js RAW/<SYM>   (folders fk, sk, m, f of unzipped CSVs)
'use strict';
var fs = require('fs'), path = require('path');
var D = process.argv[2];
function rows(dir) {
    var p = path.join(D, dir); if (!fs.existsSync(p)) return [];
    var out = [];
    fs.readdirSync(p).filter(function (f) { return /\.csv$/.test(f); }).forEach(function (f) {
        fs.readFileSync(path.join(p, f), 'utf8').split('\n').forEach(function (l) { var x = l.trim().split(','); if (x.length > 2) out.push(x); });
    });
    return out;
}
function ms(t) { t = +t; if (t > 1e14) t = Math.floor(t / 1000); return t; }
var K = {}, T = [];
rows('fk').forEach(function (x) { if (isNaN(+x[0])) return; var t = ms(x[0]); if (K[t]) return; K[t] = { t: t, o: x[1], h: x[2], l: x[3], c: x[4], qv: x[7], qb: x[10] }; T.push(t); });
T.sort(function (a, b) { return a - b; });
rows('sk').forEach(function (x) { if (isNaN(+x[0])) return; var k = K[ms(x[0])]; if (k) { k.sqv = x[7]; k.sqb = x[10]; } });
var STEP = 900000;
rows('m').forEach(function (x) {
    var t = Date.parse(x[0].replace(' ', 'T') + 'Z'); if (isNaN(t)) return;
    var b = Math.floor((t - 1) / STEP) * STEP, k = K[b]; if (!k) return;     // sample at hh:15:00 closes the bar that opened at hh:00
    if (k.mt == null || t > k.mt) { k.mt = t; k.oi = x[3]; k.tls = x[5]; k.ls = x[6]; }
});
var F = [];
rows('f').forEach(function (x) { if (!isNaN(+x[0])) F.push([+x[0], x[2]]); });
F.sort(function (a, b) { return a[0] - b[0]; });
var fi = -1, out = ['t,o,h,l,c,qv,qb,sqv,sqb,oi,ls,tls,fund'];
T.forEach(function (t) {
    var k = K[t]; while (fi + 1 < F.length && F[fi + 1][0] <= t + STEP) fi++;
    out.push([t, k.o, k.h, k.l, k.c, k.qv, k.qb, k.sqv || '', k.sqb || '', k.oi || '', k.ls || '', k.tls || '', fi >= 0 ? F[fi][1] : ''].join(','));
});
process.stdout.write(out.join('\n') + '\n');
