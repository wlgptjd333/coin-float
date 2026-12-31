(function () {
'use strict';
// =====================================================================================================
// Two gauges that Binance's own data cannot give, each in its own lower pane, off until turned on:
//  1. 코인베이스 프리미엄 (ind.cbp): Coinbase's dollar price against Binance's USDT spot price, per candle, in %
//     (CryptoQuant's definition: (Coinbase BTC-USD − Binance BTC-USDT) / Binance × 100). Coinbase is where US funds
//     and the spot ETFs' custodian buy, so a lasting premium is read as US spot demand, a discount as US selling.
//  2. DVOL (ind.dvol): Deribit's 30-day implied volatility index for BTC and ETH, the options market's "VIX". It says how
//     big a move the options are priced for (DVOL / √365 ≈ one day's expected move, 1σ), not which way.
// Data: REST only (no WebSocket), history once when turned on, then the last few buckets once a minute while the chart is
// on screen. About 1-2 KB a minute per pane, nothing at all while the chart is hidden or the pane is off.
// Coinbase's REST API is fetched through the app (AndroidBridge.pubGet) because its CORS headers are not guaranteed;
// in a desktop browser it is fetched directly and may be refused.
// =====================================================================================================
var CF = window.CF;
if (!CF) return;
var LW = CF.LW, chart = CF.chart;
var CB = 'https://api.exchange.coinbase.com', SPOT = 'https://api.binance.com/api/v3/klines';
var DERIBIT = 'https://www.deribit.com/api/v2/public/get_volatility_index_data';
var CB_GRAN = [86400, 21600, 3600, 900, 300, 60];          // Coinbase candle sizes (seconds)
var CB_PAGES = 6, CB_ROWS = 298;                            // at most 6 requests (Coinbase refuses more than 300 buckets one)
var DV_RES = [[86400, '1D'], [43200, '43200'], [3600, '3600'], [60, '60']];
var POLL = 60000;

function getJson(url) { return CF.json(url); }                        // errors carry .status
function muted(t) { return '<span style="color:' + CF.C.muted + '">' + t + '</span>'; }
// "1000PEPEUSDT" -> "PEPE": both sides of the premium are spot prices of the plain coin, so the contract's multiplier drops out
function baseOf(sym) { var m = /^(?:1000000|10000|1000|100|1M)?([A-Z0-9]+?)(?:USDT|USDC)$/.exec(sym || ''); return m ? m[1] : null; }
// the price of a bucket series at the close of the candle opening at t: the last bucket that started before the next candle
function closeAt(rows, t, next, pos, maxAge) {
    var i = pos.i;
    while (i + 1 < rows.length && rows[i + 1][0] < next) i++;
    pos.i = i;
    var age = maxAge > 0 ? maxAge : 7 * 86400;
    return i >= 0 && i < rows.length && rows[i][0] < next && rows[i][0] >= t - age ? rows[i][1] : null;
}
// merge [time, close] rows into a sorted, de-duplicated list (later rows win: the live bucket changes until it closes)
function mergeRows(list, add) {
    var m = {};
    list.forEach(function (r) { m[r[0]] = r[1]; });
    add.forEach(function (r) { if (r[1] > 0) m[r[0]] = r[1]; });
    return Object.keys(m).map(Number).sort(function (a, b) { return a - b; }).map(function (t) { return [t, m[t]]; });
}
// rows no candle on the chart can read (older than the first candle by more than maxAge, see closeAt) are dropped: a pane
// left on kept one more bucket every poll, and the rows kept across returns to the chart outlived the candles
// A failed first load used to leave the pane at "불러오지 못했어요" until the chart was left and opened again (the minute poll
// only follows a loaded pane). The poll now tries the load again, waiting longer after each failure: 1, 2, 4 ... 30 min.
function failed(o) { o.state = 'fail'; o.fails = (o.fails || 0) + 1; o.retryAt = Date.now() + Math.min(30 * 60000, POLL * Math.pow(2, o.fails - 1)); }
function retryDue(o) { return o.state === 'fail' && Date.now() >= (o.retryAt || 0); }
function trimRows(rows, maxAge) {
    var cs = CF.candles(); if (!cs.length || !rows.length) return rows;
    var from = cs[0].time - maxAge, i = 0;
    while (i < rows.length && rows[i][0] < from) i++;
    return i ? rows.slice(i) : rows;
}

// ---- Coinbase through the app -------------------------------------------------------------------------------------
var pub = { n: 0, cb: {} };
// status: the HTTP status the app got (0 = no answer), text: the body
window.__pubDone = function (id, status, text) {
    var c = pub.cb[id]; if (!c) return;
    delete pub.cb[id]; clearTimeout(c.t);
    if (!(status >= 200 && status < 300)) { var e = new Error('HTTP ' + status); e.status = status; c.rej(e); return; }
    try { c.res(JSON.parse(text)); } catch (err) { c.rej(new Error('bad answer')); }
};
function cbFetch(path) {
    var B = window.AndroidBridge;
    if (!(B && typeof B.pubGet === 'function')) return getJson(CB + path);
    return viaApp(CB + path);
}
// a request the app makes for the page, on connections of its own (only the addresses the app allows)
function viaApp(url) {
    var B = window.AndroidBridge;
    return new Promise(function (res, rej) {
        var id = 'p' + (++pub.n);
        var t = setTimeout(function () { delete pub.cb[id]; rej(new Error('timeout')); }, 25000);
        pub.cb[id] = { res: res, rej: rej, t: t };
        try { B.pubGet(id + '|' + url); } catch (e) { delete pub.cb[id]; clearTimeout(t); rej(e); }
    });
}

CF.viaApp = viaApp;

// =====================================================================================================
// 1. Coinbase premium
// =====================================================================================================
CF.defineSettings('cbp', {
    title: '코인베이스 프리미엄', onChange: function () { CF.styleSubs(); CF.refreshSub('cbp'); },
    fields: [
        { k: 'ma', t: 'sel', label: '평균선', def: '0', opts: [['0', '끄기'], ['12', '12봉'], ['24', '24봉'], ['48', '48봉']] },
        { k: 'cLine', t: 'color', label: '평균선 색', def: '#F0B90B', showIf: function (c) { return +c.ma > 0; } }
    ]
});
var cbp = { cb: [], bn: [], seq: 0, timer: 0, state: 'idle', g: 3600, base: null, key: '', pts: null, avg: null, byT: {} };
function cbGran() { var s = CF.secs(); for (var i = 0; i < CB_GRAN.length; i++) if (s % CB_GRAN[i] === 0) return CB_GRAN[i]; return 60; }
function iso(sec) { return new Date(sec * 1000).toISOString(); }
// Coinbase rows: [time, low, high, open, close, volume], newest first
function cbRows(a) { return Array.isArray(a) ? a.filter(function (r) { return Array.isArray(r) && +r[4] > 0; }).map(function (r) { return [+r[0], +r[4]]; }) : []; }
// Binance spot rows: [openTime(ms), o, h, l, c, ...]
function bnRows(a) { return Array.isArray(a) ? a.map(function (r) { return [Math.floor(+r[0] / 1000), +r[4]]; }) : []; }
function cbpLoad() {
    var sym = CF.symbol(), base = baseOf(sym), seq = ++cbp.seq, cs = CF.candles();
    cbp.cb = []; cbp.bn = []; cbp.key = ''; cbp.base = base; cbp.of = cbpKey();
    if (!base || base === 'USDC' || !cs.length) { cbp.state = 'none'; CF.scheduleLegend(); return; }
    cbp.state = 'loading'; cbp.g = cbGran();
    var g = cbp.g, iv = CF.secs(), now = Math.floor(Date.now() / 1000);
    var want = Math.min(now - cs[0].time, 998 * iv, CB_PAGES * CB_ROWS * g);    // Binance gives 1000 candles a request
    var from = now - want, pages = [], end = now;
    while (end > from && pages.length < CB_PAGES) {
        var st = Math.max(from, end - CB_ROWS * g);
        pages.push('/products/' + base + '-USD/candles?granularity=' + g + '&start=' + iso(st) + '&end=' + iso(end));
        end = st;
    }
    if (!pages.length) { cbp.state = 'none'; CF.scheduleLegend(); return; }
    // the first page alone says whether Coinbase lists the coin; the rest follow only if it does
    var cbP = cbFetch(pages[0]).then(function (a) {
        if (seq !== cbp.seq || !cbRows(a).length) return [];
        return Promise.all(pages.slice(1).map(function (p) { return cbFetch(p).catch(function () { return []; }); })).then(function (rest) {
            var all = cbRows(a); rest.forEach(function (r) { all = all.concat(cbRows(r)); });
            return all;
        });
    });
    var bnP = getJson(SPOT + '?symbol=' + base + 'USDT&interval=' + CF.interval() + '&startTime=' + (from * 1000) + '&limit=1000').then(bnRows);
    Promise.all([cbP, bnP]).then(function (r) {
        if (seq !== cbp.seq) return;
        cbp.cb = mergeRows([], r[0]); cbp.bn = mergeRows([], r[1]);
        cbp.state = cbp.cb.length && cbp.bn.length ? 'ok' : 'none'; cbp.fails = 0;
        CF.refreshSub('cbp');
    }, function (e) {
        if (seq !== cbp.seq) return;
        if (e && (e.status === 404 || e.status === 400)) cbp.state = 'none'; else failed(cbp);    // not listed there / not reachable
        CF.scheduleLegend();
    });
}
// Back on the chart (the app, the pane or the interval left and taken again) with the same coin and interval: what was
// loaded before stays and only the buckets since then are asked for, one request on each side. Every return used to
// download all of it again (up to 6 Coinbase pages and 1,000 Binance candles). Away for longer than a page, or a failed
// request: loaded in full as before.
var CBP_KEEP = null;
function cbpKey() { return CF.symbol() + '|' + CF.interval() + '|' + cbGran(); }
function cbpStart() {
    var k = CBP_KEEP; CBP_KEEP = null;
    var nc = k && k.cb.length, nb = k && k.bn.length, now = Math.floor(Date.now() / 1000), iv = CF.secs();
    if (!nc || !nb || k.key !== cbpKey() || !CF.candles().length) { cbpLoad(); return; }
    var lastCb = k.cb[nc - 1][0], lastBn = k.bn[nb - 1][0], missed = Math.ceil((now - lastBn) / iv);
    if (now - lastCb > (CB_ROWS - 2) * k.g || !(missed >= 0) || missed > 990) { cbpLoad(); return; }
    var seq = ++cbp.seq, base = k.base, g = k.g, fromCb = Math.min(lastCb, now - g);
    cbp.cb = k.cb; cbp.bn = k.bn; cbp.base = base; cbp.g = g; cbp.key = ''; cbp.state = 'ok'; cbp.of = k.key;
    CF.refreshSub('cbp');
    Promise.all([
        cbFetch('/products/' + base + '-USD/candles?granularity=' + g + '&start=' + iso(fromCb) + '&end=' + iso(now)).then(cbRows),
        getJson(SPOT + '?symbol=' + base + 'USDT&interval=' + CF.interval() + '&startTime=' + lastBn * 1000 + '&limit=' + Math.min(1000, missed + 2)).then(bnRows)
    ]).then(function (r) {
        if (seq !== cbp.seq) return;
        var age = Math.max(cbp.g, CF.secs());
        cbp.cb = trimRows(mergeRows(cbp.cb, r[0]), age); cbp.bn = trimRows(mergeRows(cbp.bn, r[1]), age); cbp.key = '';
        CF.refreshSub('cbp');
    }, function () { if (seq === cbp.seq) cbpLoad(); });
}
// once a minute: the last few buckets on both sides (the live one moves until it closes), or every bucket since the last
// one kept when polls were missed (failed ones, a computer asleep with the page open): only the last few were asked for,
// and the buckets between stayed a hole in the pane
function cbpPoll() {
    if (document.hidden || !CF.active()) return;
    if (retryDue(cbp)) { cbpLoad(); return; }
    if (cbp.state !== 'ok') return;
    var seq = cbp.seq, base = cbp.base, g = cbp.g, now = Math.floor(Date.now() / 1000), iv = CF.secs();
    var nc = cbp.cb.length, nb = cbp.bn.length, fromCb = nc ? Math.min(now - 3 * g, cbp.cb[nc - 1][0]) : now - 3 * g;
    var missed = nb ? Math.ceil((now - cbp.bn[nb - 1][0]) / iv) : 0;
    if (now - fromCb > (CB_ROWS - 2) * g || missed > 990) { cbpLoad(); return; }
    var cbP = cbFetch('/products/' + base + '-USD/candles?granularity=' + g + '&start=' + iso(fromCb) + '&end=' + iso(now)).then(cbRows);
    var bnP = getJson(SPOT + '?symbol=' + base + 'USDT&interval=' + CF.interval() + '&limit=' + Math.max(2, missed + 1)).then(bnRows);
    Promise.all([cbP, bnP]).then(function (r) {
        if (seq !== cbp.seq) return;
        var age = Math.max(cbp.g, CF.secs());
        cbp.cb = trimRows(mergeRows(cbp.cb, r[0]), age); cbp.bn = trimRows(mergeRows(cbp.bn, r[1]), age); cbp.key = '';
        CF.refreshSub('cbp');
    }, function () { /* keep what is drawn; the next minute tries again */ });
}
// premium per candle (%), and the gap in dollars for the legend
function cbpPoints() {
    var cs = CF.candles(), cfg = CF.S('cbp'), n = +cfg.ma || 0;
    var cbLast = cbp.cb.length ? cbp.cb[cbp.cb.length - 1] : null, bnLast = cbp.bn.length ? cbp.bn[cbp.bn.length - 1] : null;
    var key = cbp.seq + '|' + cbp.cb.length + '|' + cbp.bn.length + '|' + (cbLast ? cbLast[0] + ':' + cbLast[1] : 0) + '|' + (bnLast ? bnLast[0] + ':' + bnLast[1] : 0) + '|' + cs.length + '|' + (cs.length ? cs[0].time + ':' + cs[cs.length - 1].time : 0) + '|' + n + '|' + CF.C.up + CF.C.down;
    if (cbp.key === key) return cbp.pts;
    var bnBy = {}; cbp.bn.forEach(function (r) { bnBy[r[0]] = r[1]; });
    var pos = { i: -1 }, pts = [], avg = [], byT = {}, win = [], sum = 0;
    for (var i = 0; i < cs.length; i++) {
        var t = cs[i].time, next = i + 1 < cs.length ? cs[i + 1].time : CF.nextOpen(t);
        var b = bnBy[t], c = null;
        while (pos.i + 1 < cbp.cb.length && cbp.cb[pos.i + 1][0] < next) pos.i++;
        if (pos.i >= 0 && pos.i < cbp.cb.length) {
            var ct = cbp.cb[pos.i][0];
            if (ct >= t && ct < next && (i === cs.length - 1 || ct === next - cbp.g)) c = cbp.cb[pos.i][1];
        }
        if (!(b > 0) || !(c > 0)) continue;
        var v = (c - b) / b * 100;
        byT[t] = { v: v, gap: c - b };
        pts.push({ time: t, value: v, color: CF.hexA(v >= 0 ? CF.C.up : CF.C.down, 0.75) });
        if (n > 0) { win.push(v); sum += v; if (win.length > n) sum -= win.shift(); if (win.length === n) { avg.push({ time: t, value: sum / n }); byT[t].avg = sum / n; } }
    }
    cbp.key = key; cbp.pts = pts; cbp.avg = avg; cbp.byT = byT;
    return pts;
}
CF.registerSub('cbp', {
    name: 'CB Prem', color: function () { return '#1652F0'; },
    create: function (pane, sid) {
        var pf = { type: 'custom', minMove: 0.001, formatter: function (v) { var n = Math.abs(v) < 0.0005 ? 0 : v; return n.toFixed(3) + '%'; } };
        var o = { bars: chart.addSeries(LW.HistogramSeries, Object.assign({ priceLineVisible: false, lastValueVisible: true, priceFormat: pf, autoscaleInfoProvider: CF.aroundZero(0.02) }, sid ? { priceScaleId: sid } : {}), pane),
                  ma: chart.addSeries(LW.LineSeries, Object.assign({ lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: pf }, sid ? { priceScaleId: sid } : {}), pane), pl: [] };
        if (!sid || sid === 'right') o.pl.push(o.bars.createPriceLine({ price: 0, color: 'rgba(132,142,156,.4)', lineWidth: 1, lineStyle: 1, axisLabelVisible: false }));
        return o;
    },
    style: function (o) { var c = CF.S('cbp'); o.ma.applyOptions({ visible: +c.ma > 0, color: CF.lineInk ? CF.lineInk(c.cLine) : c.cLine, lineWidth: CF.subWidth('cbp', 2) }); },
    setData: function (o) { o.bars.setData(cbpPoints()); o.ma.setData(+CF.S('cbp').ma > 0 ? cbp.avg : []); },
    legend: function (i) {
        var c = CF.candles()[i]; if (!c) return '';
        if (CF._rp && CF._rp.active()) return muted('코인베이스 프리미엄 · 리플레이 중에는 나오지 않아요');
        if (CF.venue && CF.venue() !== 'bn') return muted('코인베이스 프리미엄 · 바이낸스 종목에서만 나와요');
        if (cbp.state === 'none') return muted('코인베이스 프리미엄 · 코인베이스 달러 시장이 없는 코인이에요');
        if (cbp.state === 'fail') return muted('코인베이스 프리미엄 · 불러오지 못했어요');
        if (cbp.state !== 'ok') return muted('코인베이스 프리미엄 · 불러오는 중…');
        cbpPoints();
        var p = cbp.byT[c.time];
        if (!p) return muted('코인베이스 프리미엄 · 이 구간은 자료가 없어요');
        var pv = Math.abs(p.v) < 0.0005 ? 0 : p.v;
        var h = '<span style="color:' + CF.legCol('#1652F0') + '">CB 프리미엄</span> <span class="' + (pv >= 0 ? 'up' : 'down') + '">' + (pv >= 0 ? '+' : '') + pv.toFixed(3) + '%</span>' +
            ' <span style="color:' + CF.C.inkDim + '">' + (p.gap >= 0 ? '+$' : '−$') + CF.fmtPrice(Math.abs(p.gap)) + '</span>';
        if (p.avg != null) { var pa = Math.abs(p.avg) < 0.0005 ? 0 : p.avg; h += ' <span style="color:' + CF.legCol(CF.S('cbp').cLine) + '">평균 ' + (pa >= 0 ? '+' : '') + pa.toFixed(3) + '%</span>'; }
        return h;
    }
});
CF.registerFeature('cbp', {
    byInterval: true,
    start: function () { cbp.fails = 0; cbpStart(); cbp.timer = setInterval(cbpPoll, POLL); },
    stop: function () {
        // under the coin and interval it was loaded for (the chart has already moved on to the next ones here)
        CBP_KEEP = cbp.state === 'ok' && cbp.of ? { key: cbp.of, cb: cbp.cb, bn: cbp.bn, base: cbp.base, g: cbp.g } : null;
        cbp.seq++; clearInterval(cbp.timer); cbp.timer = 0; cbp.cb = []; cbp.bn = []; cbp.key = ''; cbp.state = 'idle'; cbp.of = '';
    }
});

// =====================================================================================================
// 2. DVOL (Deribit implied volatility index, BTC · ETH)
// =====================================================================================================
CF.defineSettings('dvol', {
    title: '예상 변동성', onChange: function () { CF.styleSubs(); CF.refreshSub('dvol'); },
    fields: [
        { k: 'color', t: 'color', label: '선 색', def: '#B388FF' },
        { k: 'day', t: 'bool', label: '하루 예상 변동폭 표시', def: true }
    ]
});
var dv = { rows: [], seq: 0, timer: 0, state: 'idle', cur: null, res: '3600', step: 3600, key: '', pts: null, byT: {} };
function dvRes() { var s = CF.secs(); for (var i = 0; i < DV_RES.length; i++) if (s % DV_RES[i][0] === 0) return DV_RES[i]; return DV_RES[3]; }
function dvCur(sym) { var b = baseOf(sym); return b === 'BTC' || b === 'ETH' ? b : null; }
// Deribit rows: [ts(ms), open, high, low, close]; continuation = the end_timestamp of the next (older) page
function dvPage(cur, res, start, end) {
    return getJson(DERIBIT + '?currency=' + cur + '&resolution=' + res + '&start_timestamp=' + start + '&end_timestamp=' + end).then(function (j) {
        var r = j && j.result, data = r && Array.isArray(r.data) ? r.data : [];
        return { rows: data.filter(function (d) { return Array.isArray(d) && +d[4] > 0; }).map(function (d) { return [Math.floor(+d[0] / 1000), +d[4]]; }), cont: r && r.continuation };
    });
}
function dvLoad() {
    var cur = dvCur(CF.symbol()), seq = ++dv.seq, cs = CF.candles();
    dv.rows = []; dv.key = ''; dv.cur = cur; dv.of = dvKey();
    if (!cur || !cs.length) { dv.state = 'none'; CF.scheduleLegend(); return; }
    var rs = dvRes(); dv.step = rs[0]; dv.res = rs[1]; dv.state = 'loading';
    var start = cs[0].time * 1000, all = [], page = 0;
    function next(end) {
        return dvPage(cur, dv.res, start, end).then(function (p) {
            if (seq !== dv.seq) return;
            all = all.concat(p.rows); page++;
            if (p.cont && p.cont > start && p.cont < end && page < 5) return next(p.cont);
        });
    }
    next(Date.now()).then(function () {
        if (seq !== dv.seq) return;
        dv.rows = mergeRows([], all);
        if (dv.rows.length) { dv.state = 'ok'; dv.fails = 0; } else failed(dv);
        CF.refreshSub('dvol');
    }, function () { if (seq === dv.seq) { failed(dv); CF.scheduleLegend(); } });
}
// Back with the same coin and interval: the kept rows stay and only those since the last one are asked for (all of
// them, up to 5 pages, were downloaded again on every return). A gap longer than one page, or a failure: in full.
var DV_KEEP = null;
function dvKey() { return dvCur(CF.symbol()) + '|' + CF.interval() + '|' + dvRes()[1]; }
function dvStart() {
    var k = DV_KEEP; DV_KEEP = null;
    var n = k && k.rows.length, now = Date.now();
    if (!n || k.key !== dvKey() || !CF.candles().length || (now / 1000 - k.rows[n - 1][0]) / k.step > 900) { dvLoad(); return; }
    var seq = ++dv.seq, last = k.rows[n - 1][0], fromDv = Math.min(last * 1000, now - k.step * 1000);
    dv.rows = k.rows; dv.cur = k.cur; dv.res = k.res; dv.step = k.step; dv.key = ''; dv.state = 'ok'; dv.of = k.key;
    CF.refreshSub('dvol');
    dvPage(dv.cur, dv.res, fromDv, now).then(function (p) {
        if (seq !== dv.seq) return;
        if (p.cont && p.cont > fromDv) { dvLoad(); return; }      // more than one page: start over
        dv.rows = trimRows(mergeRows(dv.rows, p.rows), Math.max(dv.step, CF.secs())); dv.key = '';
        CF.refreshSub('dvol');
    }, function () { if (seq === dv.seq) dvLoad(); });
}
function dvPoll() {
    if (document.hidden || !CF.active()) return;
    if (retryDue(dv)) { dvLoad(); return; }
    if (dv.state !== 'ok') return;
    // from the last row kept when polls were missed (see cbpPoll); more than a page of them: in full
    var seq = dv.seq, now = Date.now(), n = dv.rows.length, from = n ? Math.min(now - 3 * dv.step * 1000, dv.rows[n - 1][0] * 1000) : now - 3 * dv.step * 1000;
    dvPage(dv.cur, dv.res, from, now).then(function (p) {
        if (seq !== dv.seq) return;
        if (p.cont && p.cont > from) { dvLoad(); return; }
        dv.rows = trimRows(mergeRows(dv.rows, p.rows), Math.max(dv.step, CF.secs())); dv.key = '';
        CF.refreshSub('dvol');
    }, function () { /* next minute */ });
}
function dvPoints() {
    var cs = CF.candles();
    var dLast = dv.rows.length ? dv.rows[dv.rows.length - 1] : null;
    var key = dv.seq + '|' + dv.rows.length + '|' + (dLast ? dLast[0] + ':' + dLast[1] : 0) + '|' + cs.length + '|' + (cs.length ? cs[0].time + ':' + cs[cs.length - 1].time : 0);
    if (dv.key === key) return dv.pts;
    var pos = { i: -1 }, pts = [], byT = {}, maxAge = Math.max(dv.step, CF.secs());
    for (var i = 0; i < cs.length; i++) {
        var t = cs[i].time, next = i + 1 < cs.length ? cs[i + 1].time : CF.nextOpen(t), v = closeAt(dv.rows, t, next, pos, maxAge);
        if (v > 0) { pts.push({ time: t, value: v }); byT[t] = v; }
    }
    dv.key = key; dv.pts = pts; dv.byT = byT;
    return pts;
}
CF.registerSub('dvol', {
    name: 'DVOL', color: function () { return CF.S('dvol').color; },
    create: function (pane, sid) {
        return { line: chart.addSeries(LW.LineSeries, Object.assign({ lineWidth: 2, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false, priceFormat: { type: 'price', precision: 1, minMove: 0.1 }, autoscaleInfoProvider: CF.atLeast(4) }, sid ? { priceScaleId: sid } : {}), pane) };
    },
    style: function (o) { var col = CF.S('dvol').color; o.line.applyOptions({ color: CF.lineInk ? CF.lineInk(col) : col, lineWidth: CF.subWidth('dvol', 2) }); },
    setData: function (o) { o.line.setData(dvPoints()); },
    legend: function (i) {
        var c = CF.candles()[i], cfg = CF.S('dvol'); if (!c) return '';
        if (CF._rp && CF._rp.active()) return muted('DVOL · 리플레이 중에는 나오지 않아요');
        if (CF.venue && CF.venue() !== 'bn') return muted('DVOL · 바이낸스 종목에서만 나와요');
        if (dv.state === 'none') return muted('DVOL · BTC · ETH 차트에서만 나와요');
        if (dv.state === 'fail') return muted('DVOL · 불러오지 못했어요');
        if (dv.state !== 'ok') return muted('DVOL · 불러오는 중…');
        dvPoints();
        var v = dv.byT[c.time];
        if (v == null) return muted('DVOL · 이 구간은 자료가 없어요');
        return '<span style="color:' + CF.legCol(cfg.color) + '">DVOL ' + v.toFixed(1) + '</span>' +
            (cfg.day ? ' <span style="color:' + CF.C.inkDim + '">하루 ±' + (v / Math.sqrt(365)).toFixed(1) + '%</span>' : '');
    }
});
CF.registerFeature('dvol', {
    byInterval: true,
    start: function () { dv.fails = 0; dvStart(); dv.timer = setInterval(dvPoll, POLL); },
    stop: function () {
        DV_KEEP = dv.state === 'ok' && dv.of ? { key: dv.of, rows: dv.rows, cur: dv.cur, res: dv.res, step: dv.step } : null;
        dv.seq++; clearInterval(dv.timer); dv.timer = 0; dv.rows = []; dv.key = ''; dv.state = 'idle'; dv.of = '';
    }
});

window.__inst = { cbp: cbp, dv: dv, closeAt: closeAt, mergeRows: mergeRows, trimRows: trimRows, baseOf: baseOf, cbpPoints: cbpPoints, dvPoints: dvPoints };
})();
