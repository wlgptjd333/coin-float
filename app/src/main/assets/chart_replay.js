// Bar replay with paper trading, chart screenshot sharing, and move reading ("explain this move").
// Loaded synchronously right after chart_drsheet.js (strict ES5).
(function () {
'use strict';
var CF = window.CF;
if (!CF || !CF._) return;
var _ = CF._, $ = _.$;
var LW = CF.LW, chart = CF.chart, C = CF.C, fmtPrice = CF.fmtPrice, fmtVol = CF.fmtVol, pad2 = CF.pad2;
var mainSeries = CF.mainSeries, indexOfTime = CF.indexOfTime, toast = CF.toast, bridge = CF.bridge;
var openSheet = CF.openSheet, closeSheet = CF.closeSheet, noteRow = CF.noteRow, scheduleLegend = CF.scheduleLegend, backState = CF.backState;
var DR = _.DR, SEC = _.SEC, venueOf = _.venueOf;

// ---- move reading ("explain this move") -----------------------------------------------------------------------------
function moveSide(share) { return share == null || Math.abs(share) < 0.02 ? 0 : share > 0 ? 1 : -1; }
function moveFlowWords(pp, sp) {
    var ps = moveSide(pp), ss = moveSide(sp), wd = function (x) { return x > 0 ? '매수' : '매도'; };
    if (sp == null) return ps ? '선물 ' + wd(ps) + ' 우위' : '매수 · 매도 비슷';
    if (ps && ss && ps === ss) {
        if (Math.abs(sp) > Math.abs(pp) * 1.25) return '현물 주도 ' + wd(ss);
        if (Math.abs(pp) > Math.abs(sp) * 1.25) return '선물 주도 ' + wd(ps);
        return '현물 · 선물 함께 ' + wd(ps);
    }
    if (ps && ss) return '현물 ' + wd(ss) + ' · 선물 ' + wd(ps);
    if (ss) return '현물 ' + wd(ss) + ' 우위';
    if (ps) return '선물 ' + wd(ps) + ' 우위';
    return '매수 · 매도 비슷';
}
function moveOiWords(doi, up) {
    if (doi == null || Math.abs(doi) < 0.3) return '';
    return doi > 0 ? (up ? '새 롱 유입' : '새 숏 유입') : (up ? '숏 정리' : '롱 정리');
}
function moveLines(mv, up) {
    if (mv.pp == null && mv.vr == null) return null;
    var head = [];
    if (mv.pp != null) head.push(moveFlowWords(mv.pp, mv.sp));
    var oiw = moveOiWords(mv.doi, up); if (oiw) head.push(oiw);
    var f = [];
    if (mv.pd != null) f.push('선물 ' + signedUsd(mv.pd));
    if (mv.sd != null) f.push('현물 ' + signedUsd(mv.sd));
    if (mv.doi != null) f.push('미결제 ' + (mv.doi >= 0 ? '+' : '') + mv.doi.toFixed(1) + '%');
    if (mv.vr != null) f.push('거래량 ' + mv.vr.toFixed(1) + '배');
    var out = [];
    if (head.length) out.push(head.join(' · '));
    if (f.length) out.push(f.join(' · '));
    return out.length ? out : null;
}
function signedUsd(v) { return (v < 0 ? '-$' : '+$') + fmtVol(Math.abs(v)); }
var OI_PERIODS = [['5m', 300], ['15m', 900], ['30m', 1800], ['1h', 3600], ['2h', 7200], ['4h', 14400], ['6h', 21600], ['12h', 43200], ['1d', 86400]];
function moveRead(d) {
    var candles = CF.candles(), n = candles.length; if (!n || !d || !d.b) return;
    var symbol = CF.symbol(), interval = CF.interval();
    d.mv = null; d.mvKey = symbol + '|' + interval;
    var t0 = Math.min(d.a.time, d.b.time), t1 = Math.max(d.a.time, d.b.time);
    var i0 = _.firstIndexAtOrAfter(t0), i1 = _.firstIndexAtOrAfter(t1);
    if (i0 < 0) return;
    if (i1 < 0) i1 = n - 1; else if (candles[i1].time > t1) i1--;
    if (i1 < i0) return;
    var mv = { pp: null, pd: null, sp: null, sd: null, doi: null, vr: null }, qv = 0, pd = 0, has = true, i;
    for (i = i0; i <= i1; i++) {
        var c = candles[i], q = c.qv != null ? c.qv : c.volume * c.close;
        qv += q;
        if (c.qb == null || c.qv == null) has = false; else pd += 2 * c.qb - c.qv;
    }
    var k0 = Math.max(0, i0 - 50), bq = 0;
    for (i = k0; i < i0; i++) bq += candles[i].qv != null ? candles[i].qv : candles[i].volume * candles[i].close;
    if (i0 - k0 >= 10 && bq > 0) mv.vr = qv / (bq / (i0 - k0) * (i1 - i0 + 1));
    var bn = venueOf(symbol) === 'bn';
    if (bn && has && qv > 0) { mv.pd = pd; mv.pp = pd / qv; }
    d.mv = mv; DR.redraw();
    if (!bn || mv.pp == null) return;
    var sym = symbol, iv = interval, a = candles[i0].time, z = candles[i1].time;
    var done = function () { if (DR.measure === d && CF.symbol() === sym && CF.interval() === iv) DR.redraw(); };
    var ssym = _.spotSymbol(), spotSum = function (get) {
        var sq = 0, sdd = 0;
        for (var j = i0; j <= i1; j++) { var s = get(candles[j].time); if (!s) return false; sq += s.qv; sdd += 2 * s.qb - s.qv; }
        if (sq > 0) { mv.sd = sdd; mv.sp = sdd / sq; }
        return true;
    };
    if (ssym && _.noSpot()[ssym] !== 1 && i1 - i0 < 1000) {
        var spot = _.spot, own = spot.sym === ssym && spot.iv === iv;
        if (own && spotSum(function (t) { return spot.map.get(t); })) done();
        else {
            CF.fetch('https://api.binance.com/api/v3/klines?symbol=' + ssym + '&interval=' + iv + '&startTime=' + a * 1000 + '&endTime=' + (z * 1000 + 999) + '&limit=1000', null, function (r) {
                if (r.status === 400) { _.markNoSpot(ssym); return null; }
                return r.ok ? r.json() : null;
            }).then(function (rows) {
                if (DR.measure !== d || CF.symbol() !== sym || CF.interval() !== iv) return;
                if (!Array.isArray(rows)) return;
                var m = new Map(); rows.forEach(function (k) { m.set(Math.floor(k[0] / 1000), { qv: +k[7], qb: +k[10] }); });
                if (spotSum(function (t) { return m.get(t); })) done();
            }).catch(function () { /* the futures reading stands alone */ });
        }
    }
    var end = z + (SEC[iv] || 60), span = end - a;
    if (a < candles[n - 1].time - 29.5 * 86400) return;
    var per = null;
    for (i = 0; i < OI_PERIODS.length; i++) if (span / OI_PERIODS[i][1] <= 480) { per = OI_PERIODS[i]; break; }
    if (!per) return;
    CF.fetch('https://fapi.binance.com/futures/data/openInterestHist?symbol=' + sym + '&period=' + per[0] + '&startTime=' + (a - per[1]) * 1000 + '&endTime=' + end * 1000 + '&limit=500', null, function (r) { return r.ok ? r.json() : null; }).then(function (rows) {
        if (DR.measure !== d || CF.symbol() !== sym || CF.interval() !== iv) return;
        if (!Array.isArray(rows) || !rows.length) return;
        var at = function (t) { var v = null; for (var j = 0; j < rows.length; j++) { if (+rows[j].timestamp <= t * 1000) v = +rows[j].sumOpenInterest; else break; } return v; };
        var o0 = at(a), o1 = at(end);
        if (o0 == null) o0 = +rows[0].sumOpenInterest;
        if (o0 > 0 && o1 != null) { mv.doi = (o1 - o0) / o0 * 100; done(); }
    }).catch(function () { /* no open interest */ });
}

// ---- bar replay with paper trading ----------------------------------------------------------------------------------
var RP = null;          // { full, k, timer, speed, pos: { side, entry, t }, trades: [], markers }
var RP_SPEEDS = [[1000, '1x'], [330, '3x'], [100, '10x']];
function replayPick() {
    if (!CF.candles().length || _.provisional()) return;
    var wasActive = !!(RP && !RP.picking), needReload = wasActive || !!(RP && RP.needReload), prevFull = wasActive ? RP.full : null;
    if ((prevFull || CF.candles()).length < 32) { toast('리플레이할 봉이 부족해요'); return; }
    if (RP) replayEnd(true, true);
    if (wasActive && prevFull) { _.setCandles(prevFull); _.rebuildAfterReplay(); }
    closeSheet(); _.setTool(null);
    RP = { picking: true, needReload: needReload };
    $('replay_bar').className = 'show picking';
    $('replay_bar').innerHTML = '<span class="rp-msg">시작할 봉을 눌러 주세요</span><button class="rp-x">취소</button>';
    $('replay_bar').querySelector('.rp-x').onclick = function () { replayEnd(true); };
    backState();
}
chart.subscribeClick(function (param) {
    if (!RP || !RP.picking || !param || param.time == null) return;
    var i = indexOfTime(param.time); if (i < 30) { toast('조금 더 오른쪽 봉을 골라 주세요'); return; }
    replayStart(i);
});
function replayStart(i) {
    _.showHint('');
    _.unsubKline(); _.stopFeatures(true);
    if (_.bumpLoadSeq) _.bumpLoadSeq();
    RP = { full: CF.candles().slice(), k: i + 1, timer: 0, speed: 0, pos: null, trades: [], marks: [] };
    if (CF._strips) CF._strips.syncStrip();
    _.setCandles(RP.full.slice(0, RP.k));
    _.rebuildAfterReplay();
    chart.timeScale().scrollToRealTime();
    replayBar();
    backState();
}
function replayStep() {
    if (!RP || RP.picking || document.hidden || !CF.active()) return;
    if (RP.k >= RP.full.length) { replayPause(); toast('마지막 봉까지 재생했어요'); return; }
    var bar = RP.full[RP.k++];
    CF.candles().push(bar);
    _.pushLast();
    _.showPrice(bar.close, 0);
    if (CF.crossTime() == null) scheduleLegend();
    replayInfo();
}
function replayPlay() {
    if (!RP) return;
    if (RP.timer) { replayPause(); return; }
    if (RP.k >= RP.full.length) { toast('마지막 봉까지 재생했어요'); return; }
    RP.timer = setInterval(replayStep, RP_SPEEDS[RP.speed][0]);
    replayBar();
    backState();
}
function replayPause() { if (RP && RP.timer) { clearInterval(RP.timer); RP.timer = 0; replayBar(); } }
function rpPrice() { var cs = CF.candles(); return cs[cs.length - 1].close; }
function rpPnl(pos, price) { return (price / pos.entry - 1) * 100 * (pos.side === 'long' ? 1 : -1); }
function replayTrade(side) {
    if (!RP) return;
    var cs = CF.candles(), p = rpPrice(), t = cs[cs.length - 1].time;
    if (RP.pos) {
        var pnl = rpPnl(RP.pos, p);
        RP.trades.push({ side: RP.pos.side, entry: RP.pos.entry, exit: p, t0: RP.pos.t, t1: t, pnl: pnl });
        RP.marks.push({ time: t, position: RP.pos.side === 'long' ? 'aboveBar' : 'belowBar', shape: 'circle', up: pnl >= 0, text: (pnl >= 0 ? '+' : '') + pnl.toFixed(2) + '%' });
        RP.pos = null;
        if (side === 'close') { replayMarks(); replayBar(); return; }
    }
    if (side === 'close') return;
    RP.pos = { side: side, entry: p, t: t };
    RP.marks.push({ time: t, position: side === 'long' ? 'belowBar' : 'aboveBar', shape: side === 'long' ? 'arrowUp' : 'arrowDown', up: side === 'long', text: side === 'long' ? '롱' : '숏' });
    replayMarks(); replayBar();
}
function replayMarks() {
    if (!RP) return;
    var ms = mainSeries();
    if (RP.mk && RP.mkOn !== ms) { try { RP.mk.detach(); } catch (e) { /* gone */ } RP.mk = null; }
    if (!RP.mk) { RP.mk = LW.createSeriesMarkers(ms, []); RP.mkOn = ms; }
    // the colour is looked up here, not kept on the mark: called again after a theme switch, the marks take the new palette
    RP.mk.setMarkers(RP.marks.map(function (m) {
        return { time: m.time, position: m.position, shape: m.shape, color: m.up ? C.up : C.down, text: m.text };
    }).sort(function (a, b) { return a.time - b.time; }));
}
function replayInfo() {
    var el = $('rp_info'); if (!el || !RP) return;
    var cs = CF.candles(), c = cs[cs.length - 1], done = RP.trades.reduce(function (s, x) { return s + x.pnl; }, 0);
    var txt = _.crosshairTimeFmt(c.time) + ' · ' + (RP.full.length - RP.k) + '봉 남음';
    // up / down classes (var(--up) / var(--down)): an inline colour stayed the old palette's while paused after a theme switch
    if (RP.pos) { var u = rpPnl(RP.pos, c.close); txt += ' · <b class="' + (u >= 0 ? 'up' : 'down') + '">' + (RP.pos.side === 'long' ? '롱 ' : '숏 ') + (u >= 0 ? '+' : '') + u.toFixed(2) + '%</b>'; }
    if (RP.trades.length) txt += ' · 누적 <b class="' + (done >= 0 ? 'up' : 'down') + '">' + (done >= 0 ? '+' : '') + done.toFixed(2) + '%</b>';
    el.innerHTML = txt;
}
function replayBar() {
    var bar = $('replay_bar'); if (!RP) { bar.className = ''; return; }
    bar.className = 'show';
    bar.innerHTML = '<div id="rp_info" class="rp-msg"></div><div class="rp-row">' +
        '<button class="rp-x" aria-label="리플레이 끝내기">✕</button>' +
        '<button class="rp-play" aria-label="' + (RP.timer ? '일시정지' : '재생') + '">' + (RP.timer ? '❚❚' : '▶') + '</button><button class="rp-step" aria-label="한 봉">▶|</button>' +
        '<button class="rp-speed">' + RP_SPEEDS[RP.speed][1] + '</button><span class="rp-sep"></span>' +
        (RP.pos ? '<button class="rp-close">청산</button>' : '<button class="rp-long">롱</button><button class="rp-short">숏</button>') + '</div>';
    bar.querySelector('.rp-x').onclick = function () { replayEnd(false); };
    bar.querySelector('.rp-play').onclick = replayPlay;
    bar.querySelector('.rp-step').onclick = function () { replayPause(); replayStep(); };
    bar.querySelector('.rp-speed').onclick = function () { RP.speed = (RP.speed + 1) % RP_SPEEDS.length; if (RP.timer) { clearInterval(RP.timer); RP.timer = setInterval(replayStep, RP_SPEEDS[RP.speed][0]); } replayBar(); };
    var b;
    if ((b = bar.querySelector('.rp-long'))) b.onclick = function () { replayTrade('long'); };
    if ((b = bar.querySelector('.rp-short'))) b.onclick = function () { replayTrade('short'); };
    if ((b = bar.querySelector('.rp-close'))) b.onclick = function () { replayTrade('close'); };
    replayInfo();
}
function replayEnd(silent, skipReload) {
    if (!RP) return;
    var r = RP; RP = null;
    if (CF._strips) CF._strips.syncStrip();
    if (r.timer) clearInterval(r.timer);
    if (r.mk) { try { r.mk.detach(); } catch (e) { /* gone */ } }
    $('replay_bar').className = ''; _.showHint('');
    backState();
    if (r.picking) { if (r.needReload && !skipReload) _.reload(false, true); return; }
    var cs = CF.candles();
    if (r.pos && cs.length) { var p = cs[cs.length - 1].close; r.trades.push({ side: r.pos.side, entry: r.pos.entry, exit: p, t0: r.pos.t, t1: cs[cs.length - 1].time, pnl: rpPnl(r.pos, p) }); }
    if (!skipReload) {
        // the history from before the replay goes back on screen with its indicators at once: the series and the
        // indicator arrays were left on the cut-off candles while the candle list was the full one, which stayed so
        // when the request below failed (offline), and later live candles were laid after the replay's last one
        _.setCandles(r.full);
        _.rebuildAfterReplay();
        _.reload(false, true);
    }
    if (silent || !r.trades.length) return;
    var win = r.trades.filter(function (x) { return x.pnl > 0; }).length, sum = r.trades.reduce(function (s, x) { return s + x.pnl; }, 0);
    var rows = [noteRow('수수료는 빼지 않은 결과예요.')];
    var head = document.createElement('div'); head.className = 'fpi-sum';
    head.innerHTML = '<span>거래 <b>' + r.trades.length + '번</b></span><span>승률 <b>' + Math.round(win / r.trades.length * 100) + '%</b></span><span>누적 <b class="' + (sum >= 0 ? 'up' : 'down') + '">' + (sum >= 0 ? '+' : '') + sum.toFixed(2) + '%</b></span>';
    rows.unshift(head);
    r.trades.forEach(function (x) {
        rows.push(el2('div', 'row-opt', '<span style="flex:1">' + (x.side === 'long' ? '롱' : '숏') + ' ' + fmtPrice(x.entry) + ' → ' + fmtPrice(x.exit) + '<small>' + _.crosshairTimeFmt(x.t0) + ' → ' + _.crosshairTimeFmt(x.t1) + '</small></span><b class="' + (x.pnl >= 0 ? 'up' : 'down') + '">' + (x.pnl >= 0 ? '+' : '') + x.pnl.toFixed(2) + '%</b>'));
    });
    openSheet('리플레이 결과', rows);
}
function el2(tag, cls, html) { var e = document.createElement(tag); e.className = cls; e.innerHTML = html; return e; }

// ---- chart image to share -------------------------------------------------------------------------------------------
function shareChart() {
    closeSheet();
    var cs = CF.candles();
    if (!cs.length) { toast('공유할 차트 데이터가 없어요'); return; }
    var shot; try { shot = chart.takeScreenshot(); } catch (e) { toast('이미지를 만들지 못했어요'); return; }
    var dpr = shot.width / Math.max(1, _.chartEl.clientWidth), head = Math.round(34 * dpr), cv = document.createElement('canvas');
    cv.width = shot.width; cv.height = shot.height + head;
    var g = cv.getContext('2d');
    g.fillStyle = C.bg; g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(shot, 0, head);
    var c = cs[cs.length - 1], now = new Date();
    var symbol = CF.symbol(), interval = CF.interval();
    var ivLbl = interval;
    if (_.INTERVALS) for (var ii = 0; ii < _.INTERVALS.length; ii++) if (_.INTERVALS[ii][0] === interval) { ivLbl = _.INTERVALS[ii][1]; break; }
    var symLbl = (_.hlCoins && _.hlCoins[symbol]) || symbol.replace(/^HL-(?:[A-Z0-9]+-)?/, '').replace(/USDT$/, '');
    var stamp = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()) + ' ' + pad2(now.getHours()) + ':' + pad2(now.getMinutes()) + ' · CoinFloat';
    g.font = '500 ' + Math.round(11 * dpr) + 'px -apple-system, Roboto, sans-serif'; g.textBaseline = 'middle'; g.fillStyle = C.text; g.textAlign = 'right';
    var stampW = g.measureText(stamp).width;
    g.fillText(stamp, cv.width - 10 * dpr, head / 2);
    g.font = '700 ' + Math.round(14 * dpr) + 'px -apple-system, Roboto, sans-serif'; g.fillStyle = C.ink; g.textAlign = 'left';
    var title = symLbl + ' · ' + ivLbl + ' · ' + fmtPrice(c.close);
    g.fillText(title, 10 * dpr, head / 2, Math.max(80 * dpr, cv.width - stampW - 28 * dpr));
    var data = cv.toDataURL('image/png');
    if (window.AndroidBridge && typeof window.AndroidBridge.shareImage === 'function') bridge('shareImage', data.slice(data.indexOf(',') + 1));
    else {
        var a = document.createElement('a'); a.href = data; a.download = 'coinfloat-' + symbol + '-' + interval + '.png';
        document.body.appendChild(a); a.click(); a.remove();
    }
}

window.__rp = { start: replayStart, step: replayStep, trade: replayTrade, end: function () { replayEnd(false); }, state: function () { return RP; } };
CF._rp = {
    any: function () { return !!RP; },
    active: function () { return !!(RP && !RP.picking); },
    picking: function () { return !!(RP && RP.picking); },
    hasMarks: function () { return !!(RP && RP.marks && RP.marks.length); },
    pick: replayPick,
    end: replayEnd,
    pauseIfPlaying: function () { if (RP && RP.timer) replayPause(); },
    marks: replayMarks,
    share: shareChart,
    moveRead: moveRead,
    moveLines: moveLines
};
})();
