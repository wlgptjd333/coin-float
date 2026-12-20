// Options market (BTC · ETH), from the exchanges' public APIs (Deribit, OKX, Bybit; Deribit holds most of it):
//  1. Expiry marks ("옵션 만기", ind.optexp): a faint vertical line at every Friday 08:00 UTC expiry, stronger at the
//     month-end and quarter-end ones, with a small label (and the expiry's size for the coming ones).
//  2. The "옵션" sheet: the next expiries with their size, max pain, put/call ratio and biggest call and put strikes, a
//     countdown to the next one, and open interest by strike for one expiry.
//  3. Option levels ("옵션 레벨", ind.optlv, off by default): max pain and the biggest open-interest strikes of one expiry
//     as faint horizontal lines.
// The 2026-11-30 backtest (tools/backtest/OptBt.java: 204 Friday expiries per coin, 2023-2026) found no pull toward max
// pain and no wall effect at the biggest strikes; only the hour after a month-end expiry moved more (about 1.7x). So this
// is shown as information, and the sheet says so.
(function () {
'use strict';
var CF = window.CF;
if (!CF) return;
var H = 3600000, D = 86400000;
var VIOLET = '#B388FF', VIOLET_L = '#7E57C2';
var MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
var WD = ['일', '월', '화', '수', '목', '금', '토'];
function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function pctS(v, d) { return (v >= 0 ? '+' : '') + v.toFixed(d == null ? 1 : d) + '%'; }
function num(v) { return Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
// $12.3B, $420M, $8.5M: rounded, these are sizes to compare, not amounts to read to the dollar
function usd(v) {
    var a = Math.abs(v);
    return '$' + (a >= 1e9 ? (v / 1e9).toFixed(a >= 1e11 ? 0 : 1) + 'B' : a >= 1e6 ? (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M' : a >= 1e3 ? (v / 1e3).toFixed(0) + 'K' : Math.round(v));
}
function span(c, t) { return '<span style="color:' + c + '">' + t + '</span>'; }
function muted(t) { return span(CF.C.muted, t); }
function violet() { return CF.C.light ? VIOLET_L : VIOLET; }

// ---- the expiry calendar --------------------------------------------------------------------------------------------
// Deribit (and OKX, Bybit) settle at 08:00 UTC. The month's last Friday is the monthly expiry, and in March, June,
// September and December the quarterly one; the other Fridays are weeklies (other days have small dailies).
function kindOf(t) {
    var d = new Date(t);
    if (d.getUTCDay() !== 5) return 'd';
    if (new Date(t + 7 * D).getUTCMonth() === d.getUTCMonth()) return 'w';
    return d.getUTCMonth() % 3 === 2 ? 'q' : 'm';
}
var KIND = { d: '일간', w: '주간', m: '월말', q: '분기' };
// Friday 08:00 UTC expiries from a to b (ms)
function fridays(a, b) {
    var d = new Date(a), t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + 8 * H, out = [];
    while (new Date(t).getUTCDay() !== 5) t += D;
    for (; t <= b; t += 7 * D) if (t >= a) out.push(t);
    return out;
}
function when(t) { var d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate() + ' (' + WD[d.getDay()] + ') ' + CF.pad2(d.getHours()) + ':' + CF.pad2(d.getMinutes()); }
function left(ms) {
    if (ms <= 0) return '정산 중';
    var dd = Math.floor(ms / D), hh = Math.floor(ms % D / H), mm = Math.floor(ms % H / 60000);
    return (dd ? dd + '일 ' + hh + '시간' : hh ? hh + '시간 ' + mm + '분' : mm + '분') + ' 남음';
}

// ---- data -----------------------------------------------------------------------------------------------------------
function curOf(sym) { var m = /^(?:HL-)?(BTC|ETH)(?:USDT|USDC|USD)?$/.exec(sym || ''); return m ? m[1] : null; }
var OPT = { BTC: null, ETH: null }, busy = {}, failAt = {};
function getJson(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }); }
// "4DEC26" -> ms of 08:00 UTC that day
function dmy(s) { var m = /^(\d{1,2})([A-Z]{3})(\d{2})$/.exec(s); return m && MON[m[2]] != null ? Date.UTC(2000 + +m[3], MON[m[2]], +m[1]) + 8 * H : null; }
// "261130" -> ms
function ymd(s) { var m = /^(\d{2})(\d{2})(\d{2})$/.exec(s); return m ? Date.UTC(2000 + +m[1], +m[2] - 1, +m[3]) + 8 * H : null; }
function load(cur, force) {
    var o = OPT[cur];
    if (busy[cur] || (o && !force && Date.now() - o.at < 300000) || (!force && Date.now() - (failAt[cur] || 0) < 60000)) return busy[cur] || Promise.resolve(o);
    var exps = {}, src = { Deribit: 0, OKX: 0, Bybit: 0 }, spot = null;
    function add(t, k, side, oi, from) {
        if (!(t > Date.now() - H) || !(k > 0) || !(oi > 0)) return;
        var e = exps[t] || (exps[t] = { t: t, k: {}, c: 0, p: 0 });
        var s = e.k[k] || (e.k[k] = [0, 0]);
        s[side] += oi; if (side) e.p += oi; else e.c += oi;
        src[from] += oi;
    }
    // each source on its own: one that fails leaves the others
    var der = getJson('https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=' + cur + '&kind=option').then(function (j) {
        (j.result || []).forEach(function (r) {
            var p = String(r.instrument_name).split('-');
            if (p.length !== 4) return;
            if (spot == null && r.estimated_delivery_price > 0) spot = +r.estimated_delivery_price;
            add(dmy(p[1]), +p[2], p[3] === 'P' ? 1 : 0, +r.open_interest, 'Deribit');
        });
        return true;
    });
    var okx = getJson('https://www.okx.com/api/v5/public/open-interest?instType=OPTION&instFamily=' + cur + '-USD').then(function (j) {
        (j.data || []).forEach(function (r) {
            var p = String(r.instId).split('-');                     // BTC-USD-261130-54000-C
            if (p.length !== 5) return;
            add(ymd(p[2]), +p[3], p[4] === 'P' ? 1 : 0, +r.oiCcy, 'OKX');
        });
        return true;
    });
    var byb = getJson('https://api.bybit.com/v5/market/tickers?category=option&baseCoin=' + cur).then(function (j) {
        ((j.result && j.result.list) || []).forEach(function (r) {
            var p = String(r.symbol).split('-');                     // BTC-4DEC26-57000-C-USDT
            if (p.length < 4) return;
            if (spot == null && r.indexPrice > 0) spot = +r.indexPrice;
            add(dmy(p[1]), +p[2], p[3] === 'P' ? 1 : 0, +r.openInterest, 'Bybit');
        });
        return true;
    });
    var settle = function (pr) { return pr.then(function () { return true; }, function () { return false; }); };
    busy[cur] = Promise.all([settle(der), settle(okx), settle(byb)]).then(function (ok) {
        var list = Object.keys(exps).map(function (t) { return exps[t]; }).sort(function (a, b) { return a.t - b.t; });
        if (!(spot > 0) && curOf(CF.symbol()) === cur) {
            var cs = CF.candles();
            if (cs.length && cs[cs.length - 1].close > 0) spot = cs[cs.length - 1].close;
        }
        if (!(spot > 0) && OPT[cur] && OPT[cur].spot > 0) spot = OPT[cur].spot;
        var spotP = spot > 0 || !ok.some(Boolean) || !list.length
            ? Promise.resolve(spot)
            : getJson('https://fapi.binance.com/fapi/v1/ticker/price?symbol=' + cur + 'USDT').then(function (r) { return r && +r.price > 0 ? +r.price : null; }, function () { return null; });
        return spotP.then(function (sp) {
            delete busy[cur];
            if (sp > 0) spot = sp;
            if (!ok.some(Boolean) || !list.length || !(spot > 0)) { failAt[cur] = Date.now(); throw new Error('no data'); }
            var all = { t: 0, k: {}, c: 0, p: 0 };
            list.forEach(function (e) {
                e.kind = kindOf(e.t);
                summarize(e, spot);
                Object.keys(e.k).forEach(function (k) { var s = all.k[k] || (all.k[k] = [0, 0]); s[0] += e.k[k][0]; s[1] += e.k[k][1]; });
                all.c += e.c; all.p += e.p;
            });
            summarize(all, spot);
            OPT[cur] = { cur: cur, at: Date.now(), spot: spot, exps: list, all: all, src: src, ok: ok };
            CF.redrawNow(); CF.scheduleLegend();
            return OPT[cur];
        });
    }, function (e) { delete busy[cur]; failAt[cur] = Date.now(); throw e; });
    return busy[cur];
}
// size, max pain (the settlement price at which the option holders, calls and puts together, get the least), put/call
// ratio and the biggest call and put strikes of one expiry (or of all of them)
function summarize(e, spot) {
    var ks = Object.keys(e.k).map(Number).sort(function (a, b) { return a - b; }), n = ks.length;
    var best = Infinity, mp = null, cw = null, pw = null, i;
    // O(K) prefix/suffix sums: call payout at K = K * sum_{k<K} c_k - sum_{k<K} (c_k * k);
    // put payout at K = sum_{k>K} (p_k * k) - K * sum_{k>K} p_k
    var pSum = 0, pkSum = 0, cSum = 0, ckSum = 0;
    for (i = 0; i < n; i++) { var k0 = ks[i], s0 = e.k[k0]; pSum += s0[1]; pkSum += s0[1] * k0; }
    for (i = 0; i < n; i++) {
        var K = ks[i], s = e.k[K];
        pSum -= s[1]; pkSum -= s[1] * K;
        var pay = (K * cSum - ckSum) + (pkSum - K * pSum);
        if (pay < best) { best = pay; mp = K; }
        cSum += s[0]; ckSum += s[0] * K;
        if (s[0] > 0 && (cw == null || s[0] > e.k[cw][0])) cw = K;
        if (s[1] > 0 && (pw == null || s[1] > e.k[pw][1])) pw = K;
    }
    e.strikes = ks; e.mp = mp; e.cw = cw; e.pw = pw;
    e.usd = (e.c + e.p) * spot; e.pcr = e.c > 0 ? e.p / e.c : null;
}
function data() { var c = curOf(CF.symbol()); return c ? OPT[c] : null; }
function nextExp(o, kinds) {
    var now = Date.now();
    for (var i = 0; i < o.exps.length; i++) if (o.exps[i].t > now && (!kinds || kinds.indexOf(o.exps[i].kind) >= 0)) return o.exps[i];
    return null;
}

// =====================================================================================================
// 1. Expiry marks
// =====================================================================================================
CF.defineSettings('optexp', {
    title: '옵션 만기 표시 설정', onChange: function () { CF.redrawNow(); CF.scheduleLegend(); },
    fields: [
        { k: 'weekly', t: 'bool', label: '주간 만기도 표시 (4시간봉까지)', def: true },
        { k: 'labels', t: 'bool', label: '월말 · 분기 만기에 이름 표시', def: true },
        { t: 'note', label: '매주 금요일 한국 17:00(08:00 UTC)에 세로선, 월말 · 분기 만기는 보라색으로 진하게. BTC · ETH 차트에서만 보입니다. 만기별 규모 · 맥스 페인은 지표 → 옵션 만기 · 맥스 페인에서 볼 수 있어요.' }
    ],
    help: '옵션 만기 표시\n\n무엇: Deribit · OKX · Bybit의 BTC · ETH 옵션이 만기되는 시각을 차트에 세로선으로 표시합니다. 옵션은 매주 금요일 08:00 UTC(한국 17:00)에 만기돼요. 그달 마지막 금요일이 월말 만기, 3 · 6 · 9 · 12월의 마지막 금요일이 분기 만기입니다.\n\n읽는 법\n• 흐린 점선 = 주간 만기(4시간봉까지만), 보라색 선 = 월말 만기, 굵은 보라색 = 분기 만기.\n• 다가오는 만기에는 그 만기의 미결제약정 규모(달러, 지금 가격으로 환산)를 함께 적어요.\n• 범례에는 다음 금요일 만기까지 남은 시간이 나옵니다.\n\n백테스트(2023~2026년, 금요일 만기 204회 × BTC · ETH, Binance 5분봉)\n• 월말 만기 시각 뒤 1시간은 평일 같은 시각보다 움직임이 약 1.7배 컸어요(BTC 0.67% 대 0.39%, 56회). 방향은 일정하지 않았습니다.\n• 주간 만기는 평일과 차이가 거의 없었어요.\n• 만기 전후 고점 · 저점이 되돌려지는 정도도 평소와 구별되지 않았습니다.\n\n주의: 만기 시각은 변동성이 커질 수 있는 때일 뿐, 방향을 알려 주지 않습니다. 매매 조언이 아닙니다.'
});
var ex = { off: null, offT: null };
// the open time of the bar that holds ts (s), so on 12h and daily bars the line sits on the bar the expiry falls in
// rather than a third of the way to the next one
function barOf(cs, ts, sec) {
    var n = cs.length, last = cs[n - 1].time;
    if (ts >= last) return last + Math.floor((ts - last) / sec) * sec;
    if (ts <= cs[0].time) return ts;
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (cs[mid].time <= ts) lo = mid; else hi = mid; }
    return cs[lo].time;
}
function exPaint(ctx, w, h, text) {
    var cs = CF.candles(), n = cs.length, sec = CF.secs(), cur = curOf(CF.symbol());
    if (!n || !cur || sec >= 7 * 86400) return;
    var c = CF.S('optexp'), o = OPT[cur], now = Date.now(), lastLabel = -1e9;
    var from = cs[0].time * 1000, to = cs[n - 1].time * 1000 + 40 * D, col = violet(), next = fridays(now, now + 8 * D)[0];
    fridays(from, to).forEach(function (t) {
        var k = kindOf(t), big = k === 'm' || k === 'q';
        if (!big && (!c.weekly || sec > 4 * 3600)) return;
        var x = CF.xOf(barOf(cs, t / 1000, sec));
        if (x == null || x < -1 || x > w + 1) return;
        x = Math.round(x) + 0.5;
        if (!text) {
            ctx.strokeStyle = big ? CF.hexA(col, k === 'q' ? 0.7 : 0.5) : CF.hexA(CF.C.muted, CF.C.light ? 0.4 : 0.45);
            ctx.lineWidth = k === 'q' ? 1.5 : 1;
            ctx.setLineDash(big ? [] : [3, 4]);
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); ctx.setLineDash([]);
            return;
        }
        // the label (on the top layer, at the foot of the line, clear of the legend): month-end and quarter-end always (when
        // on); a weekly only when it is the next one
        var e = null;
        if (o && t > now) for (var i = 0; i < o.exps.length; i++) if (o.exps[i].t === t) { e = o.exps[i]; break; }
        var txt = big && c.labels ? (k === 'q' ? '분기 만기' : '월말 만기') : (t === next ? '만기' : '');
        if (!txt) return;
        if (e) txt += ' · ' + usd(e.usd);
        if (x - lastLabel < 74 || x > w - 4) return;
        lastLabel = x;
        var right = x > w - 96, tx = right ? x - 4 : x + 4;                // near the right edge the label goes left of its line
        ctx.font = '600 10px -apple-system, "Segoe UI", Roboto, sans-serif'; ctx.textAlign = right ? 'right' : 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
        ctx.lineWidth = 3; ctx.strokeStyle = CF.C.halo; ctx.strokeText(txt, tx, h - 10);
        ctx.fillStyle = big ? CF.hexA(CF.txtCol ? CF.txtCol(col) : col, 0.95) : CF.C.inkDim; ctx.fillText(txt, tx, h - 10);
        ctx.textAlign = 'start';
    });
}
function exLegend() {
    var cur = curOf(CF.symbol());
    if (!cur) return muted('BTC · ETH 차트에서만');
    var now = Date.now(), t = fridays(now, now + 8 * D)[0], k = kindOf(t), o = OPT[cur], e = null;
    if (o) for (var i = 0; i < o.exps.length; i++) if (o.exps[i].t === t) { e = o.exps[i]; break; }
    return span(k === 'm' || k === 'q' ? violet() : CF.C.inkDim, (k === 'w' ? '' : KIND[k] + ' ') + when(t)) + ' ' + muted(left(t - now)) +
        (e ? ' ' + muted('·') + ' ' + usd(e.usd) : '');
}

// =====================================================================================================
// 3. Option levels: max pain and the biggest open-interest strikes as horizontal lines
// =====================================================================================================
CF.defineSettings('optlv', {
    title: '옵션 레벨 설정', onChange: function () { CF.redrawNow(); CF.scheduleLegend(); },
    fields: [
        { k: 'exp', t: 'sel', label: '어느 만기', def: 'next', opts: [['next', '다음 금요일 만기'], ['month', '다음 월말 만기'], ['all', '모든 만기 합계']] },
        { k: 'mp', t: 'bool', label: '맥스 페인', def: true },
        { k: 'n', t: 'range', label: '콜 · 풋 큰 행사가 수 (각각)', def: 2, min: 0, max: 5, step: 1 },
        { k: 'labels', t: 'bool', label: '선 위에 이름 표시', def: true },
        { t: 'note', label: '맥스 페인: 그 가격에서 만기되면 옵션 매수자(콜 + 풋)가 받는 돈이 가장 적은 가격입니다.\n콜 · 풋 큰 행사가: 미결제약정이 가장 많이 쌓인 행사가예요(초록 = 콜, 빨강 = 풋, 진할수록 큼).\n백테스트에서 가격을 끌어당기거나 막아 주는 선이 아니었어요(설명 탭).' }
    ],
    help: '옵션 레벨\n\n무엇: 한 만기(또는 모든 만기 합계)의 맥스 페인과 미결제약정이 가장 많이 쌓인 콜 · 풋 행사가를 가로 점선으로 그립니다. 데이터는 Deribit · OKX · Bybit 공개 API(5분마다 새로 받음)이고, Deribit가 대부분(약 80%)을 차지해요.\n\n용어\n• 맥스 페인: 그 가격에서 만기되면 옵션 매수자(콜 + 풋)가 받는 돈이 가장 적은 가격.\n• 콜 · 풋 큰 행사가: 미결제약정(아직 청산되지 않은 계약)이 가장 많은 행사가. 이름 옆 달러는 그 행사가의 미결제약정 규모예요.\n• P/C: 풋 ÷ 콜 미결제약정. 1보다 크면 풋이 더 많습니다.\n\n백테스트(2023~2026년, 금요일 만기 204회 × BTC · ETH)\n• 만기 1 · 3 · 7일 전부터 만기까지 가격이 맥스 페인 쪽으로 간 비율은 44~52%로 동전 던지기와 같았고, 한 주 뒤 같은 날짜로 해 본 비교와도 같았어요.\n• 가장 큰 콜 · 풋 행사가에 닿는 비율도 같은 거리의 아무 가격과 같았습니다(BTC 콜 28% 대 31%, 풋 24% 대 22%).\n• 과거 행사가별 미결제약정은 공개되지 않아, 과거 검증에는 행사가별 거래량을 대신 썼어요(지금 만기에서 둘의 맥스 페인은 같거나 한 칸 차이).\n\n주의: 시장이 어디에 옵션을 쌓아 두었는지 보여 주는 참고 정보입니다. 지지 · 저항이나 목표가로 보면 안 되고, 매매 조언이 아닙니다.'
});
var lvo = { off: null, offT: null };
function pickExp(o) {
    var mode = CF.S('optlv').exp;
    if (mode === 'all') return o.all;
    return nextExp(o, mode === 'month' ? ['m', 'q'] : ['w', 'm', 'q']) || nextExp(o);
}
function lvLines(o) {
    var c = CF.S('optlv'), e = pickExp(o), out = [];
    if (!e) return out;
    var up = CF.C.up, dn = CF.C.down;
    if (c.mp && e.mp != null) out.push({ p: e.mp, n: '맥스 페인', col: violet(), a: 0.85, dash: [6, 4] });
    var rank = function (side) {
        return e.strikes.filter(function (k) { return e.k[k][side] > 0; }).sort(function (a, b) { return e.k[b][side] - e.k[a][side]; }).slice(0, c.n);
    };
    rank(0).forEach(function (k, i) { out.push({ p: k, n: '콜 ' + usd(e.k[k][0] * o.spot), col: up, a: i ? 0.45 : 0.75, dash: [2, 3] }); });
    rank(1).forEach(function (k, i) { out.push({ p: k, n: '풋 ' + usd(e.k[k][1] * o.spot), col: dn, a: i ? 0.45 : 0.75, dash: [2, 3] }); });
    return out;
}
function lvPaint(ctx, w, h, text) {
    var o = data();
    if (!o) return;
    var c = CF.S('optlv'), used = CF.pocY != null ? [CF.pocY] : [];
    var clear = function (ty) { return used.every(function (u) { return Math.abs(u - ty) >= 12; }); };
    lvLines(o).forEach(function (l) {
        var y = CF.yOf(l.p); if (y == null || y < -2 || y > h + 2) return;
        y = Math.round(y) + 0.5;
        if (!text) {
            ctx.strokeStyle = CF.hexA(l.col, l.a * 0.8); ctx.lineWidth = 1; ctx.setLineDash(l.dash);
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]);
            return;
        }
        if (!c.labels) return;
        ctx.font = '600 10px -apple-system, "Segoe UI", Roboto, sans-serif';
        var tw = ctx.measureText(l.n).width + 6;
        var claim = function (yy) {
            return clear(yy) && !(CF.legendHit && CF.legendHit(4, yy - 7, 6 + tw, yy + 7)) && (!CF.claimBox || CF.claimBox(4, yy - 7, 6 + tw, yy + 7, 'optlv'));
        };
        var ty = claim(y - 7) ? y - 7 : claim(y + 8) ? y + 8 : null;   // never on the legend's lines: the legend lists it
        if (ty == null) return;
        used.push(ty);
        // left side, so they keep clear of the key levels and the profile at the right edge
        ctx.font = '600 10px -apple-system, "Segoe UI", Roboto, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
        var ma = +(CF.S('chart').markA) || 60; ctx.globalAlpha = Math.min(1, ma / 100);
        ctx.lineWidth = 3; ctx.strokeStyle = CF.C.halo; ctx.strokeText(l.n, 6, ty);
        ctx.fillStyle = CF.hexA(CF.txtCol ? CF.txtCol(l.col) : l.col, 0.95); ctx.fillText(l.n, 6, ty); ctx.globalAlpha = 1;
    });
}
function lvLegend() {
    var cur = curOf(CF.symbol());
    if (!cur) return muted('BTC · ETH 차트에서만');
    var o = OPT[cur];
    if (!o) return muted(failAt[cur] ? '불러오지 못했어요' : '불러오는 중');
    var c = CF.S('optlv'), e = pickExp(o), parts = [];
    if (!e) return muted('만기 없음');
    parts.push(muted(e === o.all ? '전체' : (KIND[e.kind] === '주간' ? '' : KIND[e.kind] + ' ') + when(e.t).replace(/ \d\d:\d\d$/, '')));
    if (c.mp && e.mp != null) parts.push(span(violet(), '맥스 페인 ' + num(e.mp)));
    if (e.cw != null) parts.push(span(CF.C.up, '콜 ' + num(e.cw)));
    if (e.pw != null) parts.push(span(CF.C.down, '풋 ' + num(e.pw)));
    if (e.pcr != null) parts.push(muted('P/C ' + e.pcr.toFixed(2)));
    return parts.join(' ');
}

// ---- wiring ---------------------------------------------------------------------------------------------------------
// lines under the candles, their labels over everything (the volume profile, walls and heatmap)
function layers(st, on, paint) {
    if (on && !st.off) {
        st.off = CF.layer('bottom', function (ctx, w, h) { paint(ctx, w, h, false); });
        st.offT = CF.layer('top', function (ctx, w, h) { paint(ctx, w, h, true); });
    } else if (!on && st.off) { st.off(); st.offT(); st.off = st.offT = null; }
}
function sync() {
    var cur = curOf(CF.symbol());
    layers(ex, CF.ind.optexp, exPaint);
    layers(lvo, CF.ind.optlv, lvPaint);
    if (cur && (CF.ind.optexp || CF.ind.optlv)) load(cur).catch(function () { CF.scheduleLegend(); });
}
CF.onData(function (kind) {
    // on price ticks: reload when the data is over 5 minutes old, or try again (load waits a minute between tries) when
    // the first load failed, so a chart opened offline fills in once the network is back
    if (kind === 'last') { if ((CF.ind.optexp || CF.ind.optlv) && curOf(CF.symbol()) && (!data() || Date.now() - data().at > 300000)) sync(); return; }
    sync();
});
CF.legendItems(function () {
    var out = [];
    if (!curOf(CF.symbol())) return out;                                 // other coins: no row at all (on by default)
    [['optexp', 'Opt Expiry', exLegend], ['optlv', 'Options', lvLegend]].forEach(function (x) {
        var k = x[0];
        if (!CF.ind[k] && !CF.isHidden(k)) return;
        var v = CF.ind[k] ? x[2]() : '';
        out.push(CF.builtinItem(k, '<b>' + x[1] + '</b>' + (v ? ' ' + v : '')));
    });
    return out;
});

// =====================================================================================================
// 2. The sheet
// =====================================================================================================
var sh = { cur: 'BTC', sel: null, seq: 0, timer: 0, err: false };
// this sheet is the one showing (not closed, and not replaced by settings or another sheet while the data loaded)
function mine() { return document.getElementById('sheet_bg').classList.contains('show') && !!document.querySelector('#sheet .op-tabs'); }
function openOptions(cur, force) {
    sh.cur = cur || curOf(CF.symbol()) || sh.cur;
    var seq = ++sh.seq, c = sh.cur;
    sh.err = false;
    if (!OPT[c]) CF.openSheet('옵션 · ' + c, [tabs(), el('div', 'note', '불러오는 중…')]);
    else render();
    failAt[c] = 0;
    load(c, force).then(function () {
        if (seq !== sh.seq || !mine()) return;
        render();
    }, function () {
        if (seq !== sh.seq || !mine()) return;
        if (OPT[c]) { sh.err = true; render(); return; }                 // keep the older data, say it could not refresh
        var b = el('button', 'reset', '다시 시도'); b.onclick = function () { openOptions(c); };
        CF.openSheet('옵션 · ' + c, [tabs(), el('div', 'note', '옵션 데이터를 불러오지 못했어요. 네트워크를 확인하고 다시 시도해 주세요.'), b]);
    });
    // the countdown ticks while the sheet is open
    clearInterval(sh.timer);
    sh.timer = setInterval(function () {
        var t = document.getElementById('op_left');
        if (!t || !mine()) { clearInterval(sh.timer); return; }
        if (document.hidden || (window.CF && !window.CF.active())) return;
        t.textContent = left(+t.getAttribute('data-t') - Date.now());
    }, 30000);
}
function tabs() {
    var t = el('div', 'op-tabs');
    ['BTC', 'ETH'].forEach(function (c) {
        var b = el('button', c === sh.cur ? 'on' : '', c);
        b.onclick = function () { if (c !== sh.cur) { sh.sel = null; var s = document.getElementById('sheet'); if (s) s.scrollTop = 0; openOptions(c); } };
        t.appendChild(b);
    });
    return t;
}
function render() {
    var o = OPT[sh.cur], rows = [tabs()], now = Date.now();
    if (!o) return;
    var spot = o.spot, next = nextExp(o, ['w', 'm', 'q']) || nextExp(o), at = new Date(o.at);
    if (sh.err) rows.push(CF.noteRow('새로 고치지 못했어요. 아래는 ' + CF.pad2(at.getHours()) + ':' + CF.pad2(at.getMinutes()) + '에 받은 데이터입니다.'));
    // head: the next Friday expiry and the countdown
    if (next) {
        var big = next.kind === 'm' || next.kind === 'q';
        rows.push(el('div', 'bf-head op-head',
            '<div class="t"><span>' + esc(when(next.t)) + '</span><small>' + KIND[next.kind] + ' 만기</small></div>' +
            '<div class="s"><b id="op_left" data-t="' + next.t + '">' + esc(left(next.t - now)) + '</b> · 미결제약정 ' + usd(next.usd) +
            ' · <span class="nw">맥스 페인 ' + num(next.mp) + ' <small>(' + pctS((next.mp / spot - 1) * 100) + ')</small></span></div>' +
            (big ? '<div class="t2">월말 · 분기 만기 시각 뒤 1시간은 평소보다 움직임이 컸어요(백테스트 약 1.7배, 방향은 일정하지 않음).</div>' : '')));
    }
    // the table: the coming expiries that matter (every Friday one within five weeks, then the month-end and quarter-end
    // ones, and dailies only when they are the very next)
    var list = o.exps.filter(function (e, i) {
        if (e.t <= now) return false;
        if (e.kind === 'd') return e === nextExp(o);
        return e.kind !== 'w' || e.t - now < 36 * D;
    }).slice(0, 9);
    if (!sh.sel || !list.some(function (e) { return e.t === sh.sel; })) {
        var m = nextExp(o, ['m', 'q']);
        sh.sel = (m && list.indexOf(m) >= 0 ? m : list[0] || {}).t;
    }
    rows.push(CF.sectionTitle('만기별'));
    var g = '<div class="op-grid"><span class="h l">만기</span><span class="h">규모</span><span class="h">맥스 페인</span><span class="h">콜 최대</span><span class="h">풋 최대</span><span class="h">P/C</span>';
    list.forEach(function (e) {
        var cl = (e.t === sh.sel ? ' sel' : '') + (e.kind === 'm' || e.kind === 'q' ? ' big' : '');
        g += '<a class="r' + cl + '" data-t="' + e.t + '">' +
            '<span class="l">' + esc(when(e.t).replace(/ \d\d:\d\d$/, '')) + (e.kind !== 'w' ? '<small>' + KIND[e.kind] + '</small>' : '') + '</span>' +
            '<span>' + usd(e.usd) + '</span>' +
            '<span>' + num(e.mp) + '<small>' + pctS((e.mp / spot - 1) * 100) + '</small></span>' +
            '<span class="up">' + (e.cw != null ? num(e.cw) : '—') + '</span>' +
            '<span class="down">' + (e.pw != null ? num(e.pw) : '—') + '</span>' +
            '<span>' + (e.pcr != null ? e.pcr.toFixed(2) : '—') + '</span></a>';
    });
    var grid = el('div', '', g + '</div>');
    grid.addEventListener('click', function (ev) {
        var a = ev.target.closest && ev.target.closest('a.r');
        if (a) { sh.sel = +a.getAttribute('data-t'); render(); }
    });
    rows.push(grid);
    // open interest by strike for the selected expiry
    var e = null;
    list.forEach(function (x) { if (x.t === sh.sel) e = x; });
    if (e) rows.push(strikes(e, spot));
    // all expiries
    rows.push(CF.sectionTitle('전체'));
    rows.push(kvRow('미결제약정 합계', usd(o.all.usd), '콜 ' + usd(o.all.c * spot) + ' · 풋 ' + usd(o.all.p * spot)));
    if (o.all.pcr != null) rows.push(kvRow('풋 / 콜 비율', o.all.pcr.toFixed(2), '1보다 크면 풋 미결제약정이 더 많음'));
    var tot = o.src.Deribit + o.src.OKX + o.src.Bybit;
    if (tot > 0) rows.push(kvRow('거래소별 비중', ['Deribit', 'OKX', 'Bybit'].map(function (s) { return s + ' ' + Math.round(o.src[s] / tot * 100) + '%'; }).join(' · '),
        o.ok.every(Boolean) ? '' : '일부 거래소는 불러오지 못했어요'));
    rows.push(CF.sectionTitle('백테스트'));
    rows.push(el('div', 'bf-read', '<p>2023~2026년 금요일 만기 204회(BTC · ETH 각각): 만기까지 가격이 맥스 페인 쪽으로 간 비율은 44~52%로 동전 던지기와 같았어요. 가장 큰 콜 · 풋 행사가에 닿는 비율도 아무 가격대와 같아, 끌어당기거나 막아 주는 벽으로 보이지 않았습니다.</p>' +
        '<p>월말 만기 시각(한국 17:00) 뒤 1시간은 평소보다 약 1.7배 크게 움직였고, 방향은 일정하지 않았어요.</p>'));
    var again = el('button', 'reset', '새로 고침'); again.onclick = function () { openOptions(sh.cur, true); };
    rows.push(again);
    var t = new Date(o.at);
    rows.push(CF.noteRow(CF.pad2(t.getHours()) + ':' + CF.pad2(t.getMinutes()) + ' 기준 · Deribit · OKX · Bybit · 매매 조언 아님'));
    var y = document.getElementById('sheet') ? document.getElementById('sheet').scrollTop : 0;
    CF.openSheet('옵션 · ' + sh.cur, rows);
    if (y && document.getElementById('sheet')) document.getElementById('sheet').scrollTop = y;
}
function kvRow(label, value, sub) {
    return el('div', 'bf-kv', '<span class="k">' + esc(label) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span><span class="v">' + value + '</span>');
}
// puts to the left, calls to the right, the biggest strikes within 20 % of the price, highest strike on top
function strikes(e, spot) {
    var box = el('div', 'op-strikes');
    var ks = e.strikes.filter(function (k) { return k > spot * 0.8 && k < spot * 1.2 && e.k[k][0] + e.k[k][1] > 0; });
    ks = ks.sort(function (a, b) { return (e.k[b][0] + e.k[b][1]) - (e.k[a][0] + e.k[a][1]); }).slice(0, 18).sort(function (a, b) { return b - a; });
    var max = 0;                                                        // bars up to 68 % of the side, the amount fits beside
    ks.forEach(function (k) { max = Math.max(max, e.k[k][0], e.k[k][1]); });
    var h = '<div class="op-st-t">행사가별 미결제약정 · ' + esc(when(e.t).replace(/ \d\d:\d\d$/, '')) + ' ' + KIND[e.kind] + '</div>' +
        '<div class="op-st-h"><span>풋</span><span>행사가</span><span>콜</span></div>';
    var spotDone = false;
    ks.forEach(function (k) {
        if (!spotDone && k < spot) { h += '<div class="op-spot"><span>지금 ' + num(spot) + '</span></div>'; spotDone = true; }
        var s = e.k[k], tag = k === e.mp ? '<i>맥스 페인</i>' : '';
        h += '<div class="op-st"><span class="p"><b style="width:' + (s[1] / max * 56).toFixed(1) + '%"></b><em>' + (s[1] > 0 ? usd(s[1] * spot) : '') + '</em></span>' +
            '<span class="k' + (k === e.mp ? ' mp' : '') + '">' + num(k) + tag + '</span>' +
            '<span class="c"><b style="width:' + (s[0] / max * 56).toFixed(1) + '%"></b><em>' + (s[0] > 0 ? usd(s[0] * spot) : '') + '</em></span></div>';
    });
    if (!spotDone) h += '<div class="op-spot"><span>지금 ' + num(spot) + '</span></div>';
    box.innerHTML = h;
    return box;
}
CF.openOptions = openOptions;
window.__opt = { OPT: OPT, load: load, kindOf: kindOf, fridays: fridays, summarize: summarize, sh: sh };
})();
