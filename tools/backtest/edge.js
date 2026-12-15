// 7-year measured edge table for the briefing's edge meter. Runs the app's own app/src/main/assets/edge.js over 1h
// candles (Binance USD-M futures, 2020-01-01 on), resampled to 4h / 12h / 1d with full buckets only.
// Per rule and timeframe: mean NET return (0.10 % round-trip fee) after mB and lB bars, win %, a symmetric +/-1 ATR race
// within lB bars (stop checked first inside a bar), split into halves before / after 2023-07-01, and the unique days.
// Also measured: how often a candle that had met all / all-but-one conditions at 50 % / 75 % of its time actually
// closed with the signal ("forming" odds), from the 1h candles inside it.
// usage: node tools/backtest/edge.js <dir with SYMBOL_1h.csv (t,o,h,l,c,v,takerBuyBase)> [--write]
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var ASSET = path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets', 'edge.js');
var ctx = { window: {}, Math: Math, JSON: JSON };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(ASSET, 'utf8'), ctx);
var E = ctx.window.CF_EDGE;
var DIR = process.argv[2], WRITE = process.argv.indexOf('--write') > 0;
var SYMS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'LINKUSDT'];
var FEE = 0.10, SPLIT = Date.UTC(2023, 6, 1), H = 3600000;

function load(sym) {
    return fs.readFileSync(path.join(DIR, sym + '_1h.csv'), 'utf8').trim().split('\n').map(function (l) {
        var x = l.split(',').map(Number); return { t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5], tb: x[6] };
    });
}
function resample(h1, hrs) {
    var step = hrs * H, out = [], cur = null, cnt = 0, bk = -1;
    h1.forEach(function (b, idx) {
        var k = Math.floor(b.t / step);
        if (k !== bk) {
            if (cur && cnt === hrs) out.push(cur);
            cur = { t: k * step, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, tb: b.tb, first: idx }; bk = k; cnt = 1;
        } else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; cur.tb += b.tb; cnt++; }
    });
    if (cur && cnt === hrs) out.push(cur);
    return out;
}
function Stat() { return { n: 0, n1: 0, n2: 0, sM: 0, sL: 0, sq: 0, sM1: 0, sM2: 0, w: 0, w1: 0, w2: 0, aw: 0, al: 0, aw1: 0, at1: 0, aw2: 0, at2: 0, days: {} }; }
function add(s, P, i, dir, mB, lB) {
    var b = P[i], e = b.c; if (!(e > 0)) return;
    var rM = (P[i + mB].c - e) / e * 100 * dir - FEE, rL = (P[i + lB].c - e) / e * 100 * dir - FEE, h1 = b.t < SPLIT;
    s.n++; s.days[Math.floor(b.t / 864e5)] = 1; s.sM += rM; s.sL += rL; s.sq += rM * rM;
    if (rM > 0) s.w++;
    if (h1) { s.n1++; s.sM1 += rM; if (rM > 0) s.w1++; } else { s.n2++; s.sM2 += rM; if (rM > 0) s.w2++; }
    if (b.atr > 0) {
        var tp = e + dir * b.atr, sl = e - dir * b.atr, res = 0;
        for (var k = i + 1; k <= i + lB; k++) {
            var f = P[k], hitSl = dir > 0 ? f.l <= sl : f.h >= sl, hitTp = dir > 0 ? f.h >= tp : f.l <= tp;
            if (hitSl) { res = -1; break; }
            if (hitTp) { res = 1; break; }
        }
        if (res) { if (res > 0) s.aw++; else s.al++; if (h1) { s.at1++; if (res > 0) s.aw1++; } else { s.at2++; if (res > 0) s.aw2++; } }
    }
}
function r1(x) { return Math.round(x * 10) / 10; }
function r2(x) { return Math.round(x * 100) / 100; }
function summary(s) {
    if (!s.n) return null;
    var m = s.sM / s.n, v = Math.max(1e-9, s.sq / s.n - m * m), at = s.aw + s.al;
    var o = { n: s.n, d: Object.keys(s.days).length, w: r1(100 * s.w / s.n), w1: s.n1 ? r1(100 * s.w1 / s.n1) : 0, w2: s.n2 ? r1(100 * s.w2 / s.n2) : 0,
        a: at ? r1(100 * s.aw / at) : 0, a1: s.at1 ? r1(100 * s.aw1 / s.at1) : 0, a2: s.at2 ? r1(100 * s.aw2 / s.at2) : 0,
        m: r2(m), m1: s.n1 ? r2(s.sM1 / s.n1) : 0, m2: s.n2 ? r2(s.sM2 / s.n2) : 0, l: r2(s.sL / s.n), t: s.n >= 5 ? r1(m / Math.sqrt(v / s.n)) : 0, n1: s.n1, n2: s.n2 };
    // kept only when there is enough of it and it held up in both halves, after fees, on both measures
    o.ok = o.n >= 30 && s.n1 >= 10 && s.n2 >= 10 && o.m1 > 0 && o.m2 > 0 && o.a1 > 50 && o.a2 > 50;
    return o;
}

var stats = {}, form = {}, tMin = Infinity, tMax = 0;
E.TFS.forEach(function (tf) { stats[tf] = {}; form[tf] = {}; });
SYMS.forEach(function (sym) {
    var h1 = load(sym), byTf = {}, rs = {};
    tMin = Math.min(tMin, h1[0].t); tMax = Math.max(tMax, h1[h1.length - 1].t);
    E.TFS.forEach(function (tf) { rs[tf] = resample(h1, E.TF[tf].h); byTf[tf] = E.prep(rs[tf], E.TF[tf].q, 0); });
    var X = E.makeX(byTf);
    E.TFS.forEach(function (tf) {
        var cfg = E.TF[tf], P = byTf[tf], R = rs[tf], n = P.length, defs = E.defsFor(tf);
        for (var i = Math.max(cfg.q, 205); i < n - cfg.lB - 2; i++) {
            var b = P[i], p = P[i - 1];
            defs.forEach(function (d) {
                if (!E.fires(d, b, p, cfg.h, X, tf)) return;
                add(stats[tf][d.k] = stats[tf][d.k] || Stat(), P, i, d.dir, cfg.mB, cfg.lB);
            });
            // forming odds at half and three quarters of the candle's time
            [['50', 0.5], ['75', 0.75]].forEach(function (fp) {
                var k = Math.round(cfg.h * fp[1]), f0 = R[i].first, row = { t: b.t, o: h1[f0].o, h: -Infinity, l: Infinity, c: 0, v: 0, tb: 0 };
                for (var j = f0; j < f0 + k; j++) { var x = h1[j]; if (x.h > row.h) row.h = x.h; if (x.l < row.l) row.l = x.l; row.c = x.c; row.v += x.v; row.tb += x.tb; }
                var pb = E.partial(P, i, row, cfg.q, null);
                defs.forEach(function (d) {
                    if (d.x) return;
                    var met = E.condsMet(d, pb, p, cfg.h);
                    if (met < d.c.length - 1) return;
                    var slot = (form[tf][d.k] = form[tf][d.k] || {})[fp[0]] = form[tf][d.k][fp[0]] || { all: [0, 0], miss1: [0, 0] };
                    var c = slot[met === d.c.length ? 'all' : 'miss1'];
                    c[0]++; if (E.fires(d, b, p, cfg.h, null, tf)) c[1]++;
                });
            });
        }
    });
    process.stderr.write(sym + ' ');
});
process.stderr.write('\n');

var TABLE = {}, FORM = {}, lines = [];
lines.push('7-year edge table (' + new Date(tMin).toISOString().slice(0, 10) + ' .. ' + new Date(tMax).toISOString().slice(0, 10) + ', 8 coins, NET of 0.10 % fee, halves split 2023-07-01)');
lines.push('ok = n>=30, both halves: mean > 0 and +/-1 ATR win > 50 %');
E.TFS.forEach(function (tf) {
    var cfg = E.TF[tf]; TABLE[tf] = {}; FORM[tf] = {};
    lines.push('\n== ' + tf + '  (mid = ' + cfg.mL + ', long = ' + cfg.lL + ', +/-1 ATR race within ' + cfg.lL + ')');
    E.defsFor(tf).forEach(function (d) {
        var o = stats[tf][d.k] ? summary(stats[tf][d.k]) : null;
        if (!o) { lines.push(pad(d.k, 12) + ' n=0'); return; }
        TABLE[tf][d.k] = o;
        lines.push(pad(d.k, 12) + (o.ok ? ' OK ' : '    ') + ' n=' + pad(o.n, 4) + ' (' + pad(o.d, 3) + 'd)  mid ' + sg(o.m) + ' t' + sg1(o.t) + ' win ' + o.w + '% [' + o.w1 + '/' + o.w2 + '] halves ' + sg(o.m1) + '/' + sg(o.m2) +
            '  long ' + sg(o.l) + '  ATR ' + o.a + '% [' + o.a1 + '/' + o.a2 + ']  ' + d.name);
        var fm = form[tf][d.k];
        if (fm) {
            FORM[tf][d.k] = {};
            ['50', '75'].forEach(function (fk) {
                if (!fm[fk]) return;
                var a = fm[fk].all, m = fm[fk].miss1;
                FORM[tf][d.k][fk] = { all: { n: a[0], p: a[0] ? r1(100 * a[1] / a[0]) : 0 }, miss1: { n: m[0], p: m[0] ? r1(100 * m[1] / m[0]) : 0 } };
                lines.push('             forming @' + fk + '%: all met -> closes with signal ' + FORM[tf][d.k][fk].all.p + '% (n=' + a[0] + '), one short -> ' + FORM[tf][d.k][fk].miss1.p + '% (n=' + m[0] + ')');
            });
        }
    });
});
function pad(s, w) { s = String(s); while (s.length < w) s += ' '; return s; }
function sg(x) { return (x >= 0 ? '+' : '') + x.toFixed(2) + '%'; }
function sg1(x) { return (x >= 0 ? '+' : '') + x.toFixed(1); }
console.log(lines.join('\n'));

if (WRITE) {
    var META = { from: new Date(tMin).toISOString().slice(0, 10), to: new Date(tMax).toISOString().slice(0, 10), coins: SYMS.length, fee: FEE };
    var src = fs.readFileSync(ASSET, 'utf8'), a = src.indexOf('// @@EDGE_TABLE_BEGIN'), b = src.indexOf('// @@EDGE_TABLE_END');
    if (a < 0 || b < 0) throw new Error('markers not found in edge.js');
    var body = '// @@EDGE_TABLE_BEGIN\nvar TABLE = ' + JSON.stringify(TABLE) + ';\nvar FORM = ' + JSON.stringify(FORM) + ';\nvar META = ' + JSON.stringify(META) + ';\n';
    fs.writeFileSync(ASSET, src.slice(0, a) + body + src.slice(b));
    console.log('\nwrote the table into ' + ASSET);
}
