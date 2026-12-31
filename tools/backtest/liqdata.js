// Data for liqmap.js: Binance USD-M 5m candles (monthly zips) and 5m open interest ("metrics", daily zips) of
// data.binance.vision, joined into one compact file per coin.
// usage: node tools/backtest/liqdata.js <data dir> <from yyyy-mm> <to yyyy-mm> BTCUSDT ETHUSDT ...   (curl + unzip)
'use strict';
var fs = require('fs'), path = require('path'), cp = require('child_process');
var B = 300000, COLS = ['o', 'h', 'l', 'c', 'v', 'tb', 'oi'];
function months(a, b) { var out = [], y = +a.slice(0, 4), m = +a.slice(5); for (;;) { var k = y + '-' + (m < 10 ? '0' : '') + m; out.push(k); if (k >= b) return out; if (++m > 12) { m = 1; y++; } } }
function build(dir, sym, from, to) {
    var ms = months(from, to), raw = path.join(dir, 'raw', sym), list = [];
    fs.mkdirSync(raw, { recursive: true });
    ms.forEach(function (mo) {
        list.push('monthly/klines/' + sym + '/5m/' + sym + '-5m-' + mo + '.zip');
        var n = new Date(Date.UTC(+mo.slice(0, 4), +mo.slice(5), 0)).getUTCDate();
        for (var d = 1; d <= n; d++) list.push('daily/metrics/' + sym + '/' + sym + '-metrics-' + mo + '-' + (d < 10 ? '0' : '') + d + '.zip');
    });
    cp.execFileSync('xargs', ['-P', '16', '-I', '{}', 'sh', '-c', 'curl -sf --retry 3 -o "$1/$(basename "$2")" "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/futures/um/$2" || true', '_', raw, '{}'], { input: list.join('\n') + '\n' });
    var t0 = Date.UTC(+from.slice(0, 4), +from.slice(5) - 1, 1), t1 = Date.UTC(+to.slice(0, 4), +to.slice(5), 1), n = (t1 - t0) / B;
    var a = new Float64Array(n * COLS.length).fill(NaN), miss = 0;
    function rows(f, fn) {
        var p = path.join(raw, path.basename(f)); if (!fs.existsSync(p)) { miss++; return; }
        cp.execFileSync('unzip', ['-p', p], { maxBuffer: 1 << 28, encoding: 'utf8' }).split('\n').forEach(function (l) { var x = l.split(','); if (/^\d/.test(x[0])) fn(x); });
    }
    list.forEach(function (f) {
        if (/klines/.test(f)) rows(f, function (x) { var i = (+x[0] - t0) / B; if (i >= 0 && i < n) [1, 2, 3, 4, 5, 9].forEach(function (c, k) { a[i * 7 + k] = +x[c]; }); });
        else rows(f, function (x) { var t = Date.parse(x[0].replace(' ', 'T') + 'Z'), i = Math.round((t - t0) / B); if (i >= 0 && i < n && +x[2] > 0) a[i * 7 + 6] = +x[2]; });
    });
    fs.writeFileSync(path.join(dir, sym + '.bin'), Buffer.from(a.buffer));
    fs.writeFileSync(path.join(dir, sym + '.json'), JSON.stringify({ t0: t0, n: n }));
    fs.rmSync(raw, { recursive: true });
    console.log(sym, n, 'bars, files missing', miss);
}
// bars from the first one that has everything; short holes are filled forward (a flat candle, the same open interest)
function read(dir, sym) {
    var m = JSON.parse(fs.readFileSync(path.join(dir, sym + '.json'))), buf = fs.readFileSync(path.join(dir, sym + '.bin'));
    var a = new Float64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)), s = 0, i, holes = 0;
    while (s < m.n && !(a[s * 7] > 0 && a[s * 7 + 6] > 0)) s++;
    var n = m.n - s, d = { t0: m.t0 + s * B, n: n, sym: sym };
    COLS.forEach(function (k, c) { d[k] = new Float64Array(n); for (i = 0; i < n; i++) d[k][i] = a[(i + s) * 7 + c]; });
    for (i = 1; i < n; i++) {
        if (!(d.c[i] > 0)) { d.o[i] = d.h[i] = d.l[i] = d.c[i] = d.c[i - 1]; d.v[i] = d.tb[i] = 0; holes++; }
        if (!(d.oi[i] > 0)) { d.oi[i] = d.oi[i - 1]; holes++; }
    }
    d.holes = holes; return d;
}
module.exports = { read: read };
if (require.main === module) process.argv.slice(5).forEach(function (s) { if (!fs.existsSync(path.join(process.argv[2], s + '.bin'))) build(process.argv[2], s, process.argv[3], process.argv[4]); });
