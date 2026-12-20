// tools/backtest/sfp.js — independent check of the swing-failure (SFP) / breakout claims. Data: data/BTCUSDT_5m.csv, data/ETHUSDT_5m.csv (2020-01 ~), resampled UTC.
// SFP = wick beyond the 20-bar high/low that closes back inside; breakout = close above the 20-bar high, volume > 2x average, above EMA 200.
// Return = close after HOLD bars (1h 24, 4h 12, 12h 6, 1d 5) minus 0.1% fee; ATR1 = +1 ATR reached before -1 ATR within HOLD. Halves split by time.
var fs = require('fs'), path = require('path');
var dir = process.argv[2] || path.join(__dirname, 'data');
function load(f) {
  return fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').map(function (l) {
    var a = l.split(','); return [+a[0], +a[1], +a[2], +a[3], +a[4], +a[5]];
  });
}
function resample(b, ms) {
  var out = [], cur = null;
  b.forEach(function (x) {
    var k = Math.floor(x[0] / ms) * ms;
    if (!cur || cur[0] !== k) { cur && out.push(cur); cur = [k, x[1], x[2], x[3], x[4], x[5]]; }
    else { cur[2] = Math.max(cur[2], x[2]); cur[3] = Math.min(cur[3], x[3]); cur[4] = x[4]; cur[5] += x[5]; }
  });
  cur && out.push(cur); return out;
}
var FEE = 0.1, LB = 20, HOLD = { '1h': 24, '4h': 12, '12h': 6, '1d': 5 };
function run(bars, tf) {
  var n = bars.length, ema = [], atr = [], k = 2 / 201, e = bars[0][4], a = 0;
  for (var i = 0; i < n; i++) {
    e = i ? bars[i][4] * k + e * (1 - k) : e; ema.push(e);
    var tr = i ? Math.max(bars[i][2] - bars[i][3], Math.abs(bars[i][2] - bars[i - 1][4]), Math.abs(bars[i][3] - bars[i - 1][4])) : bars[i][2] - bars[i][3];
    a = i < 14 ? (a * i + tr) / (i + 1) : (a * 13 + tr) / 14; atr.push(a);
  }
  var R = {}, mid = bars[Math.floor(n / 2)][0];
  function add(key, i, dir) {
    var H = HOLD[tf]; if (i + H >= n) return;
    var p = bars[i][4], ret = dir * (bars[i + H][4] / p - 1) * 100 - FEE, up = p + dir * atr[i], dn = p - dir * atr[i], hit = 0;
    for (var j = i + 1; j <= i + H && !hit; j++) {
      var fav = dir > 0 ? bars[j][2] >= up : bars[j][3] <= up, adv = dir > 0 ? bars[j][3] <= dn : bars[j][2] >= dn;
      if (adv) hit = -1; else if (fav) hit = 1;
    }
    var h = bars[i][0] < mid ? 0 : 1, r = R[key] || (R[key] = [[0, 0, 0, 0], [0, 0, 0, 0]]);
    r[h][0]++; r[h][1] += ret; if (hit) { r[h][2]++; if (hit > 0) r[h][3]++; }
  }
  for (var i = 220; i < n; i++) {
    var hh = -1e18, ll = 1e18, vs = 0;
    for (var j = i - LB; j < i; j++) { hh = Math.max(hh, bars[j][2]); ll = Math.min(ll, bars[j][3]); vs += bars[j][5]; }
    var b = bars[i], above = b[4] > ema[i], vol2 = b[5] > 2 * vs / LB;
    if (b[2] > hh && b[4] < hh) add('SFP short ' + (above ? 'above' : 'below'), i, -1);
    if (b[3] < ll && b[4] > ll) add('SFP long  ' + (above ? 'above' : 'below'), i, 1);
    if (b[4] > hh && vol2 && above) add('breakout long above', i, 1);
  }
  Object.keys(R).sort().forEach(function (key) {
    var r = R[key], t = [r[0][0] + r[1][0], r[0][1] + r[1][1], r[0][2] + r[1][2], r[0][3] + r[1][3]];
    function f(x) { return x[0] ? (x[1] / x[0]).toFixed(2) : 'na'; }
    function w(x) { return x[2] ? (100 * x[3] / x[2]).toFixed(1) : 'na'; }
    console.log(tf.padEnd(4), key.padEnd(22), 'n', String(t[0]).padStart(5), 'avg', f(t).padStart(6), '(', f(r[0]), '/', f(r[1]), ')', 'ATR1', w(t), '(', w(r[0]), '/', w(r[1]), ')');
  });
}
var tfs = { '1h': 3600e3, '4h': 4 * 3600e3, '12h': 12 * 3600e3, '1d': 864e5 };
Object.keys(tfs).forEach(function (tf) {
  var all = ['BTCUSDT_5m.csv', 'ETHUSDT_5m.csv'].map(function (f) { return resample(load(f), tfs[tf]); });
  // pool both coins by running each and merging output lines is simpler: print per coin pooled via concatenated runs
  console.log('--', tf);
  all.forEach(function (b, ci) { console.log(ci ? 'ETH' : 'BTC'); run(b, tf); });
});
