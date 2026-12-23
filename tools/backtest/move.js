// Price-move alarm ("5분 안에 1% 움직이면"): which candle size and percent make a useful "look at the chart now" alarm.
// Data: Binance USD-M futures 1m klines from data.binance.vision (monthly zips), aggregated to aligned 5m / 15m / 30m / 1h.
// A rule fires at the close of a candle whose move (body: |close - open| / open, or height: (high - low) / open) is at
// least p percent. Per rule: fires a day, episodes a day (fires more than an hour apart), share of days with a fire,
// the most fires in one day, how much the next hour moves compared with an ordinary hour (median of the next 60 1m
// candles' high-low over the median of all hours), the share of fires the default 5m volume alarm (3x the 20-candle
// average, body >= 0.4 %) already sends on the same 5m candle, and the same numbers for the first and second year.
// usage: node tools/backtest/move.js <data dir> BTCUSDT ETHUSDT ...   (downloads missing months with curl + unzip)
'use strict';
var fs = require('fs'), path = require('path'), cp = require('child_process');
var DIR = process.argv[2], SYMS = process.argv.slice(3);
var MONTHS = []; for (var y = 2025; y <= 2026; y++) for (var m = 1; m <= 12; m++) if (y < 2026 || m <= 11) MONTHS.push(y + '-' + (m < 10 ? '0' : '') + m);
var M = 60000, H = 3600000;

function load(sym) {
    var o = [], t = [], h = [], l = [], c = [], v = [];
    MONTHS.forEach(function (mo) {
        var name = sym + '-1m-' + mo, csv = path.join(DIR, name + '.csv');
        if (!fs.existsSync(csv)) {
            var zip = path.join(DIR, name + '.zip');
            cp.execFileSync('curl', ['-sfL', '--retry', '3', '-o', zip, 'https://data.binance.vision/data/futures/um/monthly/klines/' + sym + '/1m/' + name + '.zip']);
            cp.execFileSync('unzip', ['-o', '-q', zip, '-d', DIR]);
        }
        fs.readFileSync(csv, 'utf8').split('\n').forEach(function (line) {
            var x = line.split(','); if (x.length < 6 || !/^\d/.test(x[0])) return;
            t.push(+x[0]); o.push(+x[1]); h.push(+x[2]); l.push(+x[3]); c.push(+x[4]); v.push(+x[5]);
        });
    });
    return { t: t, o: o, h: h, l: l, c: c, v: v };
}
function agg(d, mins) {
    var step = mins * M, b = { t: [], o: [], h: [], l: [], c: [], v: [], end: [] }, k = -1, n = 0;
    for (var i = 0; i < d.t.length; i++) {
        var key = Math.floor(d.t[i] / step);
        if (key !== k) {
            if (n === mins) b.end.push(i - 1); else if (k >= 0) { b.t.pop(); b.o.pop(); b.h.pop(); b.l.pop(); b.c.pop(); b.v.pop(); }
            k = key; n = 0; b.t.push(key * step); b.o.push(d.o[i]); b.h.push(d.h[i]); b.l.push(d.l[i]); b.c.push(d.c[i]); b.v.push(0);
        }
        var j = b.t.length - 1; n++;
        b.h[j] = Math.max(b.h[j], d.h[i]); b.l[j] = Math.min(b.l[j], d.l[i]); b.c[j] = d.c[i]; b.v[j] += d.v[i];
    }
    if (n === mins) b.end.push(d.t.length - 1); else { b.t.pop(); b.o.pop(); b.h.pop(); b.l.pop(); b.c.pop(); b.v.pop(); }
    return b;
}
function median(a) { if (!a.length) return NaN; a = a.slice().sort(function (x, y) { return x - y; }); return a[a.length >> 1]; }
function nextHourRange(d, i) { // i = index of the last 1m candle of the firing candle
    if (i + 60 >= d.t.length) return NaN;
    var hi = -Infinity, lo = Infinity; for (var j = i + 1; j <= i + 60; j++) { if (d.h[j] > hi) hi = d.h[j]; if (d.l[j] < lo) lo = d.l[j]; }
    return (hi - lo) / d.c[i] * 100;
}
function f2(x) { return isFinite(x) ? x.toFixed(2) : '-'; }

SYMS.forEach(function (sym) {
    var d = load(sym), days = (d.t[d.t.length - 1] - d.t[0]) / 864e5, half = d.t[0] + (d.t[d.t.length - 1] - d.t[0]) / 2;
    var hrs = []; for (var i = 59; i + 60 < d.t.length; i += 60) hrs.push(nextHourRange(d, i));
    var base = median(hrs);
    var b5 = agg(d, 5), volHit = {};
    for (var q = 20; q < b5.t.length; q++) {
        var s = 0; for (var r = q - 20; r < q; r++) s += b5.v[r];
        if (b5.v[q] >= 3 * s / 20 && Math.abs(b5.c[q] - b5.o[q]) / b5.o[q] * 100 >= 0.4) volHit[b5.t[q]] = 1;
    }
    console.log('\n== ' + sym + '  ' + days.toFixed(0) + ' days, ordinary next-hour high-low ' + f2(base) + ' %');
    console.log('candle  kind    p%   fires/d  episodes/d  days%  maxday  nextH x  nextH x(1st|2nd yr)  volAlarm%');
    [[5, [0.5, 0.7, 1, 1.5, 2]], [15, [0.7, 1, 1.5, 2, 3]], [30, [1, 1.5, 2, 3]], [60, [1, 1.5, 2, 3, 4]]].forEach(function (g) {
        var b = agg(d, g[0]);
        ['body', 'height'].forEach(function (kind) {
            g[1].forEach(function (p) {
                var fires = 0, eps = 0, last = -Infinity, perDay = {}, nr = [], nr1 = [], nr2 = [], dup = 0;
                for (var k = 0; k < b.t.length; k++) {
                    var mv = (kind === 'body' ? Math.abs(b.c[k] - b.o[k]) : b.h[k] - b.l[k]) / b.o[k] * 100;
                    if (mv < p) continue;
                    var at = b.t[k] + g[0] * M; fires++;
                    if (at - last > H) eps++; last = at;
                    var day = Math.floor(at / 864e5); perDay[day] = (perDay[day] || 0) + 1;
                    var x = nextHourRange(d, b.end[k]); if (isFinite(x)) { nr.push(x); (at < half ? nr1 : nr2).push(x); }
                    if (volHit[at - 5 * M]) dup++;
                }
                var maxd = 0; Object.keys(perDay).forEach(function (k2) { maxd = Math.max(maxd, perDay[k2]); });
                console.log((g[0] + 'm').padEnd(8) + kind.padEnd(8) + String(p).padEnd(5) + f2(fires / days).padStart(8) + f2(eps / days).padStart(12) +
                    f2(Object.keys(perDay).length / days * 100).padStart(7) + String(maxd).padStart(8) + f2(median(nr) / base).padStart(9) +
                    (f2(median(nr1) / base) + '|' + f2(median(nr2) / base)).padStart(21) + f2(fires ? dup / fires * 100 : NaN).padStart(11));
            });
        });
    });
});
