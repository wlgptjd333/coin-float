// Market summary strip (24h range, funding, OI, volume, kimchi premium) and watchlist strip ("시세 줄").
// Loaded synchronously right after chart_replay.js (strict ES5).
(function () {
'use strict';
var CF = window.CF;
if (!CF || !CF._) return;
var _ = CF._, $ = _.$;
var LS = CF.LS, S = CF.S, setCfg = CF.setCfg, defineSettings = CF.defineSettings, streams = CF.streams;
var hlCoin = CF.hlCoin, hlPost = CF.hlPost, fmtPrice = CF.fmtPrice, fmtVol = CF.fmtVol, pad2 = CF.pad2;
var noteRow = CF.noteRow, toast = CF.toast, bridge = CF.bridge, openSettings = CF.openSettings;
var venueOf = _.venueOf, hlCoins = _.hlCoins, hlGuess = _.hlGuess;
var markSub = CF.markSub, markUnsub = CF.markUnsub, markLast = CF.markLast;
var netJson = CF.json, netFetch = CF.fetch;                       // requests with a time limit

// ---- market summary strip under the full-screen / web bar -----------------------------------------------------------
var ms = { sym: null, timer: 0, next: 0, fr: null, lo: 0, hi: 0, last: 0 };
var kp = { sym: null, timer: 0, fx: 0, fxAt: 0, mk: null, mkAt: 0 };
var KP_MULT = { '1000000': 1e6, '1M': 1e6, '10000': 1e4, '1000': 1e3, '100': 100 };

function stripWanted() { return _.immersive() && CF.active() && _.started() && S('chart').stats && !(CF._rp && CF._rp.active()); }
function msSet(id, txt) { var e = $(id); if (e && e.textContent !== txt) e.textContent = txt; }
function msShow(id, on) {
    var e = $(id); if (!e) return;
    var wasOff = e.classList.contains('off');
    if (wasOff !== !on) { e.classList.toggle('off', !on); msFade(); }
}
function msFade() {
    var m = $('mstrip'); if (!m) return;
    m.classList.toggle('more', m.scrollWidth - m.scrollLeft - m.clientWidth > 4);
}
(function () {
    var m = $('mstrip'); if (!m) return;
    m.addEventListener('scroll', msFade, { passive: true });
    window.addEventListener('resize', msFade);
})();
function syncStrip() {
    var app = $('app'), want = stripWanted();
    app.classList.toggle('ms-off', !want);
    var sym = want ? CF.symbol() : null;
    if (sym === ms.sym) return;
    clearTimeout(ms.timer); ms.timer = 0;
    markUnsub('strip'); ms.markSym = null;
    ms.sym = sym; ms.next = 0; ms.fr = null; ms.lo = ms.hi = 0; ms.oiCoin = 0;
    ['ms_rng', 'ms_fund', 'ms_oi', 'ms_vol', 'ms_kp'].forEach(function (id) { msShow(id, false); });
    clearTimeout(kp.timer); kp.timer = 0; kp.sym = sym; ms.last = 0;
    if (sym && venueOf(sym) === 'bn') stripPoll(sym);
    else if (sym) stripRangeHl(sym);
    if (sym) kp.timer = setTimeout(function () { if (kp.sym === sym) kimchi(sym); }, 2500);
}
function kpBase(sym) {
    if (venueOf(sym) === 'hl') {
        return hlCoin(sym).then(function (name) {
            if (!name || name.indexOf(':') >= 0) return null;
            var k = /^k[A-Z]/.test(name);
            return { coin: (k ? name.slice(1) : name).toUpperCase(), mult: k ? 1000 : 1 };
        });
    }
    var m = /^(1000000|10000|1000|100|1M)?([A-Z0-9]+?)USDT$/.exec(sym);
    return Promise.resolve(m ? { coin: m[2], mult: KP_MULT[m[1]] || 1 } : null);
}
function kpFx() {
    if (kp.fx && Date.now() - kp.fxAt < 1800000) return Promise.resolve(kp.fx);
    var j = function (u) { return netJson(u); };
    return j('https://api.frankfurter.dev/v1/latest?base=USD&symbols=KRW').then(function (d) { return +(d && d.rates && d.rates.KRW); })
        .catch(function () { return j('https://open.er-api.com/v6/latest/USD').then(function (d) { return +(d && d.rates && d.rates.KRW); }); })
        .then(function (v) { if (v > 0) { kp.fx = v; kp.fxAt = Date.now(); } return kp.fx; });
}
function kimchi(sym) {
    if (document.hidden || !CF.active()) return;
    kpBase(sym).then(function (b) { if (kp.sym === sym) kimchiWith(sym, b); }, function () {
        if (kp.sym === sym) { clearTimeout(kp.timer); kp.timer = setTimeout(function () { if (kp.sym === sym) kimchi(sym); }, 60000); }
    });
}
function kpMarkets() {
    if (kp.mk && Date.now() - kp.mkAt < 3600000) return Promise.resolve(kp.mk);
    return netJson('https://api.upbit.com/v1/market/all').then(function (a) {
        var s = {};
        (Array.isArray(a) ? a : []).forEach(function (m) { if (m && /^KRW-/.test(m.market)) s[m.market] = 1; });
        kp.mk = s; kp.mkAt = Date.now();
        return s;
    });
}
function kimchiWith(sym, b) {
    if (!b || b.coin === 'USDT' || b.coin === 'USDC') return;
    var up = kpMarkets().then(function (mk) {
        if (!mk['KRW-' + b.coin]) return null;
        return netJson('https://api.upbit.com/v1/ticker?markets=KRW-' + b.coin + ',KRW-USDT');
    });
    Promise.all([up, kpFx()]).then(function (r) {
        if (kp.sym !== sym) return;
        if (!r[0]) { kp.sym = null; return; }
        var coin = r[0].filter(function (t) { return t.market === 'KRW-' + b.coin; })[0], usdt = r[0].filter(function (t) { return t.market === 'KRW-USDT'; })[0];
        var here = ms.last > 0 ? ms.last / b.mult : 0, krw = coin && +coin.trade_price, fx = r[1];
        if (!(here > 0)) {
            clearTimeout(kp.timer);
            kp.timer = setTimeout(function () { if (kp.sym === sym) kimchi(sym); }, 3000);
            return;
        }
        if (!(krw > 0 && fx > 0)) return;
        var p = (krw / (here * fx) - 1) * 100, el = $('ms_kp');
        msSet('ms_kpv', (p >= 0 ? '+' : '') + p.toFixed(2) + '%');
        if (el) el.title = '업비트 원화 가격과 해외 가격 × 환율 ' + Math.round(fx).toLocaleString('en-US') + '원의 차이' +
            (usdt && +usdt.trade_price > 0 ? ' · 업비트 테더 ' + Math.round(+usdt.trade_price).toLocaleString('en-US') + '원 기준 ' + ((krw / (here * +usdt.trade_price) - 1) * 100).toFixed(2) + '%' : '');
        msShow('ms_kp', true);
    }, function () { /* keep last value */ });
    clearTimeout(kp.timer);
    kp.timer = setTimeout(function () { if (kp.sym === sym) kimchi(sym); }, 60000);
}
function stripRangeHl(sym) {
    if (document.hidden || !CF.active()) return;
    hlCoin(sym).then(function (coin) {
        var end = Date.now();
        return hlPost({ type: 'candleSnapshot', req: { coin: coin, interval: '1h', startTime: end - 24 * 3600000, endTime: end } });
    }).then(function (a) {
        if (ms.sym !== sym || !Array.isArray(a) || !a.length) return;
        var lo = Infinity, hi = 0;
        a.forEach(function (c) { lo = Math.min(lo, +c.l); hi = Math.max(hi, +c.h); });
        if (hi > lo && lo > 0) {
            ms.lo = lo; ms.hi = hi;
            if (ms.last > 0) stripDay(Math.min(lo, ms.last), Math.max(hi, ms.last), ms.last, 0);
        }
    }, function () { /* keep last range */ });
    clearTimeout(ms.timer);
    ms.timer = setTimeout(function () { if (ms.sym === sym) stripRangeHl(sym); }, 60000);
}
// Funding and the mark price come from the mark price stream, shared with the funding pane (markSub); open interest from
// the OI pane's own poll when it is on (CF.oiLast). Each is asked for here only when no fresh one is at hand: with the OI
// pane on and the socket up, the minute poll makes no request at all (it asked premiumIndex and openInterest every minute).
function stripPoll(sym) {
    if (document.hidden || !CF.active()) return;
    if (ms.markSym !== sym) { ms.markSym = sym; markSub('strip', sym, function (v) { if (ms.sym === sym) { stripFund(v.rate, v.next); if (ms.oiCoin > 0 && v.mark > 0) stripOi(ms.oiCoin * v.mark); } }); }
    var get = function (u) { return netJson('https://fapi.binance.com' + u); };
    var mk = markLast(sym), own = CF.oiLast && CF.oiLast(sym, 70000);
    Promise.all([mk ? { lastFundingRate: mk.rate, nextFundingTime: mk.next, markPrice: mk.mark } : get('/fapi/v1/premiumIndex?symbol=' + sym),
                 own ? { openInterest: own.coin } : get('/fapi/v1/openInterest?symbol=' + sym)]).then(function (r) {
        if (ms.sym !== sym) return;
        ms.oiCoin = +r[1].openInterest;
        stripFund(+r[0].lastFundingRate, +r[0].nextFundingTime);
        stripOi(ms.oiCoin * (+r[0].markPrice || 0));
    }, function () { /* keep last values */ });
    clearTimeout(ms.timer);
    ms.timer = setTimeout(function () { if (ms.sym === sym) stripPoll(sym); }, 60000);
}
function stripDay(lo, hi, last, quote) {
    if (!ms.sym) return;
    if (last > 0) ms.last = last;
    if (lo > 0 && hi > lo && last > 0) {
        msSet('ms_lo', fmtPrice(lo)); msSet('ms_hi', fmtPrice(hi));
        var pct = Math.max(0, Math.min(100, (last - lo) / (hi - lo) * 100)), dot = $('ms_dot');
        if (dot) dot.style.left = pct.toFixed(1) + '%';
        msShow('ms_rng', true);
    }
    if (quote > 0) { msSet('ms_q', fmtVol(quote)); msShow('ms_vol', true); }
}
function stripHl(c, now) {
    if (!ms.sym) return;
    var fr = +c.funding, oi = +c.openInterest, q = +c.dayNtlVlm;
    if (now > 0) ms.last = now;
    if (isFinite(fr) && c.funding != null) stripFund(fr, (Math.floor(Date.now() / 3600000) + 1) * 3600000);
    if (oi > 0 && now > 0) stripOi(oi * now);
    if (now > 0 && ms.lo) stripDay(Math.min(ms.lo, now), Math.max(ms.hi, now), now, q);
    else if (q > 0) { msSet('ms_q', fmtVol(q)); msShow('ms_vol', true); }
}
function stripFund(rate, next) {
    if (!isFinite(rate)) return;
    ms.fr = rate; ms.next = next > 0 ? next : 0;
    var p = rate * 100, el = $('ms_fr');
    msSet('ms_fr', (p > 0 ? '+' : '') + p.toFixed(4) + '%');
    // classes, not the colour itself: an inline colour stayed the old palette's after a theme switch until the next poll
    if (el) { el.classList.toggle('up', p > 0); el.classList.toggle('down', p < 0); }
    msSet('ms_who', p > 0 ? '롱 지급' : p < 0 ? '숏 지급' : '');
    msShow('ms_fund', true);
    stripClock();
}
function stripOi(usd) { if (usd > 0) { msSet('ms_oiv', fmtVol(usd)); msShow('ms_oi', true); } }
function stripClock() {
    if (!ms.sym || !ms.next) return;
    var s = Math.max(0, Math.floor((ms.next - Date.now()) / 1000));
    msSet('ms_fcd', Math.floor(s / 3600) + ':' + pad2(Math.floor(s / 60) % 60) + ':' + pad2(s % 60));
}
function toggleStrip() { setCfg('chart', 'stats', !S('chart').stats); }
['top_price', 'top_chg'].forEach(function (id) {
    var e = $(id); if (!e) return;
    if (e.setAttribute) e.setAttribute('role', 'button');
    e.tabIndex = 0;
    e.onclick = toggleStrip;
    if (e.addEventListener) e.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggleStrip(); } });
});
function setDayChange(pct) {
    var el = $('top_chg'); if (!el) return;
    var ok = pct != null && isFinite(pct), txt = ok ? (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%' : '';
    if (el.textContent !== txt) el.textContent = txt;
    el.classList.toggle('up', ok && pct >= 0);
    el.classList.toggle('down', ok && pct < 0);
}

// ---- 시세 줄: other coins' prices while watching this one -----------------------------------------------------------
var WATCH_DEF = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'SOXLUSDT'], WATCH_MAX = 20;
defineSettings('watch', {
    title: '다른 코인 시세 줄', onChange: function () { watchSync(); },
    fields: [
        { k: 'mode', t: 'sel', label: '보여줄 종목', def: 'off', opts: [['off', '끄기'], ['fav', '관심 종목'], ['vol', '거래대금 순위'], ['up', '상승률 순위'], ['down', '하락률 순위']] },
        { t: 'custom', build: watchListBox, showIf: function (c) { return c.mode === 'fav'; } },
        { k: 'n', t: 'range', label: '순위 개수', min: 3, max: 20, def: 8, showIf: function (c) { return c.mode !== 'off' && c.mode !== 'fav'; } },
        { k: 'layout', t: 'sel', label: '모양', def: 'row', opts: [['row', '가로 한 줄'], ['side', '오른쪽 세로 목록']], showIf: function (c) { return c.mode !== 'off'; } },
        { k: 'show', t: 'sel', label: '표시', def: 'both', opts: [['both', '가격 + 변동률'], ['chg', '변동률만'], ['price', '가격만']], showIf: function (c) { return c.mode !== 'off'; } }
    ]
});
var wt = { live: false, syms: [], key: '', subs: {}, px: {}, el: {}, rankT: 0, hlT: 0, paintT: 0, side: null, seq: 0, rank: null };
function watchKey(s) { return typeof s === 'string' && /^[A-Z0-9-]{2,40}$/.test(s); }
function watchList() {
    var a = LS.get('watch', null);
    if (Array.isArray(a)) return a.filter(watchKey).slice(0, WATCH_MAX);
    var fav = []; try { fav = JSON.parse(localStorage.getItem('cf.web.fav')) || []; } catch (e) { /* none */ }
    fav = Array.isArray(fav) ? fav.filter(watchKey) : [];
    return (fav.length ? fav : WATCH_DEF).slice(0, WATCH_MAX);
}
function saveWatch(a) { LS.set('watch', a); if (S('watch').mode === 'fav') watchSync(); }
function watchName(s) { var v = venueOf(s); return v === 'hl' ? (hlCoins[s] || hlGuess(s)).replace(/^[a-z0-9]+:/, '') : s.replace(/USDT$/, ''); }
function watchPx(p) { var s = String(p); if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, ''); var i = s.indexOf('.'), a = i < 0 ? s : s.slice(0, i); return a.replace(/\B(?=(\d{3})+$)/g, ',') + (i < 0 ? '' : s.slice(i)); }
function watchListBox(key, rerender) {
    var box = document.createElement('div'); box.className = 'tplbox wl';
    var list = watchList(), symbol = CF.symbol();
    list.forEach(function (sym, i) {
        var r = document.createElement('div'); r.className = 'wl-row';
        r.innerHTML = '<span class="wl-n"></span><button class="wl-b" aria-label="위로">↑</button><button class="wl-b" aria-label="빼기">✕</button>';
        r.querySelector('.wl-n').textContent = watchName(sym) + (venueOf(sym) === 'hl' ? ' · HL' : '');
        var b = r.querySelectorAll('button');
        b[0].disabled = i === 0;
        b[0].onclick = function () { list.splice(i - 1, 0, list.splice(i, 1)[0]); saveWatch(list); rerender(); };
        b[1].onclick = function () { list.splice(i, 1); saveWatch(list); rerender(); };
        box.appendChild(r);
    });
    if (!list.length) box.appendChild(noteRow('아래에서 종목을 더해 주세요'));
    if (list.length < WATCH_MAX) {
        var add = document.createElement('div');
        add.innerHTML = '<div class="tplmenu"><div class="tplrow"><input type="text" maxlength="24" placeholder="예: ETH, SOXL" autocapitalize="characters"><button class="sv">추가</button></div></div><div class="seg acts" style="padding:8px 0 0"></div>';
        var inp = add.querySelector('input'), seg = add.querySelector('.seg');
        inp.onclick = function (e) { e.stopPropagation(); };
        var addSym = function (v) {
            v = String(v || '').toUpperCase().replace(/[^A-Z0-9-]/g, ''); if (!v) return;
            if (venueOf(v) === 'bn' && !/USD[TC]$/.test(v)) v += 'USDT';
            if (list.indexOf(v) >= 0) { toast('이미 목록에 있어요'); return; }
            var ok = venueOf(v) !== 'bn' ? Promise.resolve(true)
                : netFetch('https://fapi.binance.com/fapi/v1/ticker/price?symbol=' + encodeURIComponent(v)).then(function (r) { return r.ok; }, function () { return true; });
            ok.then(function (yes) {
                if (!yes) { toast(v.replace(/USDT$/, '') + ': 바이낸스 선물에 없는 종목이에요'); return; }
                var cur = watchList();
                if (cur.indexOf(v) >= 0 || cur.length >= WATCH_MAX) return;
                cur.push(v); saveWatch(cur); if (CF._sheets && CF._sheets.settingsKey() === 'watch') rerender();
            });
        };
        add.querySelector('.sv').onclick = function () { addSym(inp.value); };
        inp.onkeydown = function (e) { if (e.key === 'Enter') addSym(inp.value); };
        [symbol].concat(WATCH_DEF).filter(function (s, k, a) { return s && a.indexOf(s) === k && list.indexOf(s) < 0; }).forEach(function (s) {
            var c = document.createElement('button'); c.textContent = '＋ ' + watchName(s) + (s === symbol ? ' · 지금 차트' : ''); c.onclick = function () { addSym(s); }; seg.appendChild(c);
        });
        box.appendChild(add);
    }
    return box;
}
function watchSide() { return S('watch').layout === 'side' && window.innerWidth >= 700; }
function watchSync() {
    var c = S('watch'), on = c.mode !== 'off', side = on && watchSide(), app = $('app');
    app.classList.toggle('w-row', on && !side); app.classList.toggle('w-side', side);
    app.classList.toggle('w-nop', c.show === 'chg'); app.classList.toggle('w-noc', c.show === 'price');
    if (side !== wt.side) { wt.side = side; wt.key = ''; }
    clearTimeout(wt.rankT); wt.rankT = 0;
    wt.seq++;
    if (c.mode === 'off' || c.mode === 'fav') wt.rank = null;              // the list is only kept while a ranking shows
    wt.live = on && CF.active() && _.started();
    if (!wt.live) { watchSubs([]); clearTimeout(wt.hlT); wt.hlT = 0; clearTimeout(wt.paintT); wt.paintT = 0; return; }
    if (c.mode === 'fav') watchShow(watchList());
    else watchRank(c.mode, c.n);
}
// Every watchSync asked for the whole 24h ticker list again (all contracts, a few hundred KB, request weight 40): each
// step of the 순위 개수 slider, each change of layout or display, each return to the app. An answer younger than the
// ranking's own refresh now serves them, one request at a time, and the next refresh comes when it falls due.
// The prices in the row are live streams; only the order needs the list, and the 24h turnover order moves slowly.
var RANK_MS = 60000, RANK_VOL_MS = 300000;
function rankEvery() { return S('watch').mode === 'vol' ? RANK_VOL_MS : RANK_MS; }
function rankList(max) {
    var r = wt.rank, age = r ? Date.now() - r.at : Infinity;
    if (r && (!r.at || (age >= 0 && age < max))) return r;
    var ent = { at: 0, p: null };
    ent.p = netJson('https://fapi.binance.com/fapi/v1/ticker/24hr').then(function (a) { ent.at = Date.now(); return a; }, function (e) { if (wt.rank === ent) wt.rank = null; throw e; });
    return (wt.rank = ent);
}
// the web's coin search asks for the same list: one download serves both (CF.tickers24h)
CF.tickers24h = function () { return rankList(RANK_MS).p; };
function watchRank(mode, n) {
    if (document.hidden || !CF.active()) return;
    // a list still on its way is looked at again after a minute: if that download fails, the 5-minute turnover
    // refresh would leave the row empty that long (a list that came is served from memory then, no new request)
    var my = wt.seq, every = rankEvery(), r = rankList(every), due = r.at ? Math.max(0, every - (Date.now() - r.at)) : RANK_MS;
    r.p.then(function (a) {
        var c = S('watch'); if (my !== wt.seq || c.mode !== mode || !CF.active()) return;
        var fresh = Date.now() - 3600000;
        var pool = (Array.isArray(a) ? a : []).filter(function (t) { return /USDT$/.test(t.symbol) && +t.quoteVolume >= 1e5 && +t.closeTime > fresh && +t.openPrice > 0; });
        pool.sort(function (x, y) { return mode === 'vol' ? y.quoteVolume - x.quoteVolume : mode === 'up' ? y.priceChangePercent - x.priceChangePercent : x.priceChangePercent - y.priceChangePercent; });
        pool = pool.slice(0, c.n);
        pool.forEach(function (t) { wt.px[t.symbol] = { p: t.lastPrice, o: +t.openPrice }; });
        watchShow(pool.map(function (t) { return t.symbol; }));
    }, function () { /* keep last list */ });
    clearTimeout(wt.rankT);
    wt.rankT = setTimeout(function () { var c = S('watch'); if (my === wt.seq && c.mode === mode && CF.active()) watchRank(mode, c.n); }, due);
}
function watchShow(list) {
    var key = S('watch').mode + '|' + list.join(',');
    if (key !== wt.key) {
        wt.key = key; wt.syms = list; wt.el = {};
        var box = wt.side ? $('wside') : $('wstrip'), other = wt.side ? $('wstrip') : $('wside');
        other.innerHTML = ''; box.innerHTML = '';
        if (wt.side) { var h = document.createElement('div'); h.className = 'wh'; h.innerHTML = '<span>' + ({ fav: '★ 관심 종목', vol: '거래대금', up: '상승률', down: '하락률' }[S('watch').mode] || '') + '</span><button aria-label="다른 코인 시세 줄 설정">⚙</button>'; h.querySelector('button').onclick = openWatch; box.appendChild(h); }
        list.forEach(function (s) {
            var b = document.createElement('button'); b.className = 'wi';
            b.innerHTML = '<b></b><span class="wc"></span><span class="wp"></span>';
            b.querySelector('b').textContent = watchName(s);
            b.onclick = function () { watchPick(s); };
            box.appendChild(b);
            wt.el[s] = { b: b, p: b.querySelector('.wp'), c: b.querySelector('.wc') };
        });
        if (!wt.side) { var e = document.createElement('button'); e.className = 'wedit'; e.setAttribute('aria-label', '다른 코인 시세 줄 설정'); e.textContent = '⋯'; e.onclick = openWatch; box.appendChild(e); }
        if (!list.length) { var nr = noteRow('설정에서 종목을 더해 주세요'); if (wt.side) box.appendChild(nr); else box.insertBefore(nr, box.lastChild); }
    }
    watchSubs(list); watchHl(); watchPaint();
}
function watchSubs(list) {
    Object.keys(wt.subs).forEach(function (s) { if (list.indexOf(s) < 0) { streams.market.unsub(s.toLowerCase() + '@miniTicker', wt.subs[s]); delete wt.subs[s]; } });
    list.forEach(function (s) {
        if (venueOf(s) !== 'bn' || wt.subs[s]) return;
        wt.subs[s] = function (d) { if (d && d.s === s) { wt.px[s] = { p: d.c, o: +d.o }; watchDirty(); } };
        streams.market.sub(s.toLowerCase() + '@miniTicker', wt.subs[s]);
    });
}
function watchHl() {
    clearTimeout(wt.hlT); wt.hlT = 0;
    var hs = wt.syms.filter(function (s) { return venueOf(s) === 'hl'; }), my = wt.seq;
    if (!hs.length || document.hidden || !CF.active()) return;
    Promise.all(hs.map(function (s) { return hlCoin(s).then(function (c) { return { s: s, c: c }; }); })).then(function (rows) {
        if (my !== wt.seq || document.hidden || !CF.active()) return;
        var dex = {};
        rows.forEach(function (r) { var d = r.c.indexOf(':') > 0 ? r.c.split(':')[0] : ''; (dex[d] = dex[d] || []).push(r); });
        return Promise.all(Object.keys(dex).map(function (d) {
            return hlPost(d ? { type: 'metaAndAssetCtxs', dex: d } : { type: 'metaAndAssetCtxs' }).then(function (a) {
                if (my !== wt.seq || document.hidden || !CF.active()) return;
                var uni = (a && a[0] && a[0].universe) || [], ctx = (a && a[1]) || [];
                dex[d].forEach(function (r) {
                    for (var i = 0; i < uni.length; i++) if (uni[i] && uni[i].name === r.c) { var x = ctx[i]; if (x) wt.px[r.s] = { p: x.midPx || x.markPx, o: +x.prevDayPx }; break; }
                });
            });
        }));
    }).then(function () { if (my === wt.seq && CF.active()) watchDirty(); }, function () { /* next round */ });
    wt.hlT = setTimeout(watchHl, 30000);
}
// the market socket is down: the row's prices over REST, one small request per coin every 10 s, every 2 s per coin when there are many
function pollPx() {
    if (!wt.live || document.hidden || Date.now() - (wt.pollAt || 0) < Math.max(10000, wt.syms.length * 2000)) return;
    wt.pollAt = Date.now();
    wt.syms.forEach(function (s) {
        if (venueOf(s) !== 'bn') return;
        var was = wt.px[s];
        netJson('https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=' + encodeURIComponent(s)).then(function (t) {
            if (wt.px[s] !== was || !t || t.symbol !== s) return;       // a live price came meanwhile
            wt.px[s] = { p: t.lastPrice, o: +t.openPrice }; watchDirty();
        }, function () { /* next round */ });
    });
}
function watchDirty() { if (!wt.paintT) wt.paintT = setTimeout(function () { wt.paintT = 0; watchPaint(); }, 1000); }
function watchPaint() {
    var symbol = CF.symbol();
    wt.syms.forEach(function (s) {
        var e = wt.el[s], v = wt.px[s]; if (!e) return;
        var cur = s === symbol; if (e.b.classList.contains('cur') !== cur) e.b.classList.toggle('cur', cur);
        if (!v || v.p == null) { if (e.p.textContent !== '—') e.p.textContent = '—'; return; }
        var p = watchPx(v.p), ch = v.o > 0 ? (+v.p - v.o) / v.o * 100 : null, ct = ch == null ? '' : (ch >= 0 ? '+' : '') + ch.toFixed(2) + '%';
        if (e.p.textContent !== p) e.p.textContent = p;
        if (e.c.textContent !== ct) {
            e.c.textContent = ct;
            e.c.classList.toggle('up', ch != null && ch >= 0);
            e.c.classList.toggle('down', ch != null && ch < 0);
        }
    });
}
function watchPick(s) {
    if (s === CF.symbol()) return;
    if (window.AndroidBridge && typeof window.AndroidBridge.pickSymbol === 'function') bridge('pickSymbol', s);
    else window.loadSymbol(s);
}
function openWatch() { openSettings('watch'); }
window.addEventListener('resize', function () { if (S('watch').mode !== 'off' && watchSide() !== wt.side) watchSync(); });

CF._strips = {
    syncStrip: syncStrip,
    stripClock: stripClock,
    stripDay: stripDay,
    stripHl: stripHl,
    setDayChange: setDayChange,
    watchList: watchList,
    watchSync: watchSync,
    pollPx: pollPx,
    onSymbol: function () { syncStrip(); if (wt.live) watchPaint(); else watchSync(); }
};
})();
