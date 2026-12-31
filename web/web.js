// The chart page in a browser (GitHub Pages). In the app, the Android side opens the coin search, shows the symbol and
// price above the chart and stores alerts; here the page shows its own top bar and this file stands in for the rest.
// Loaded before chart.js: chart.js calls window.AndroidBridge.<name> only when such a function exists.
(function () {
'use strict';
var LAST = 'cf.web.last', TICKERS = 'https://fapi.binance.com/fapi/v1/ticker/24hr';

function readLast() { try { return JSON.parse(localStorage.getItem(LAST)) || {}; } catch (e) { return {}; } }
function saveLast(s, i) { try { localStorage.setItem(LAST, JSON.stringify({ s: s, i: i })); } catch (e) { /* private mode */ } }
function clean(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9-]/g, ''); }
// A coin from the address (or this browser's memory) in the chart's own form, '' for what can be no coin. A link typed by
// hand (?s=eth) asked the exchange for "ETH" and showed its error; one with only stray characters (?s=-, ?s=HL-) opened an
// empty chart under a broken name. A bare name is the coin against USDT (USDC stays: Binance lists both).
function coinOf(v) {
    var s = clean(v);
    if (/^HL-/.test(s)) return /^HL-[A-Z0-9]+(-[A-Z0-9]+)?$/.test(s) ? s : '';
    if (!/^[A-Z0-9]{2,30}$/.test(s)) return '';
    return s.length > 4 && /(USDT|USDC)$/.test(s) ? s : s + 'USDT';
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
// a Hyperliquid coin's own name (kPEPE): the search list's, else the chart's once it has the market's list. The tab title
// read KPEPE (the guess from the address) while the chart's own header said kPEPE.
function hlName(s) { var cf = window.CF && window.CF._; return hlNames[s] || (cf && cf.hlCoins && cf.hlCoins[s]) || hlGuess(s); }
function shortName(s) { return /^HL-/.test(s) ? hlName(s) : s.replace(/USDT$/, ''); }

// coin and interval live in the address (?s=ETHUSDT&i=1h), preserving deep-link params like ?wiki=... or ?account=1
function syncUrl() {
    if (!window.CF) return;
    var s = window.CF.symbol(), i = window.CF.interval();
    var p = new URLSearchParams(location.search);
    p.set('s', s); p.set('i', i);
    var qs = '?' + p.toString();
    if (location.search !== qs) history.replaceState(history.state, '', location.pathname + qs);
    titleFeed(s);
}

// ---- live price in the tab title ("BTC 80,512.3 +0.52%"), to glance at from other tabs -----------------------------
// While the tab is visible, reuse the chart's own top-bar readout (#top_price / #top_chg) so zero extra WebSocket is kept
// open. Only when the tab is hidden (chart sockets close) do we open the lightweight mini-ticker stream after a 2s delay.
var WS_URL = 'wss://fstream.binance.com/market/stream';
var tf = { sym: null, ws: null, delay: 1000, upAt: 0, last: 0, probeAt: 0, timer: 0, bgTimer: 0, ping: 0, shown: '', obs: null };
function setTitle(text) { if (text !== tf.shown) { tf.shown = text; document.title = text; } }
function closeTitleWs() {
    if (tf.ws) { tf.ws.onclose = null; try { tf.ws.close(); } catch (e) { /* closing */ } tf.ws = null; }
    clearInterval(tf.ping); tf.ping = 0;
    clearTimeout(tf.timer); tf.timer = 0;
    clearTimeout(tf.bgTimer); tf.bgTimer = 0;
}
function syncTitleFromDom() {
    if (!tf.sym) return;
    var pe = document.getElementById('top_price'), ce = document.getElementById('top_chg');
    var p = pe ? pe.textContent.trim() : '', c = ce ? ce.textContent.trim() : '';
    if (p && p !== '—') setTitle(p + (c && c !== '—' ? ' ' + c : '') + ' ' + shortName(tf.sym));   // price first: a narrow tab still shows the number
}
function ensureDomTitleObserver() {
    if (tf.obs || typeof MutationObserver !== 'function') return;
    var pe = document.getElementById('top_price'), ce = document.getElementById('top_chg');
    if (!pe && !ce) return;
    tf.obs = new MutationObserver(function () { if (!document.hidden) syncTitleFromDom(); });
    var opts = { childList: true, characterData: true, subtree: true };
    if (pe) tf.obs.observe(pe, opts);
    if (ce) tf.obs.observe(ce, opts);
}
function titleFeed(sym) {
    ensureDomTitleObserver();
    if (sym === tf.sym && (!document.hidden || tf.ws)) {
        if (!document.hidden) syncTitleFromDom();
        return;
    }
    tf.sym = sym;
    closeTitleWs();
    setTitle(shortName(sym) + ' · CoinFloat');
    if (!document.hidden) { syncTitleFromDom(); return; }
    connectTitle();
}
function connectTitle() {
    var sym = tf.sym, hl = /^HL-/.test(sym), name = sym.toLowerCase() + '@miniTicker';
    var openWith = function (coin) {
        if (!document.hidden || tf.sym !== sym || tf.ws) return;
        var ws;
        try { ws = new WebSocket(hl ? HL_WS : WS_URL); } catch (e) { retryTitle(); return; }
        tf.ws = ws;
        // an attempt that hangs is given up after 15 s and made again (the system would wait minutes)
        tf.ping = setTimeout(function () { if (tf.ws === ws) { ws.onclose = null; try { ws.close(); } catch (e) { /* gone */ } dropTitleWs(ws); } }, 15000);
        ws.onopen = function () {
            clearTimeout(tf.ping);
            tf.upAt = tf.last = Date.now(); tf.probeAt = 0;
            if (hl) ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'activeAssetCtx', coin: coin } }));
            else ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: [name], id: 1 }));
            // A socket can die without a close event (a laptop waking up, a change of network): the title then showed the
            // price from before for many minutes. Hyperliquid answers the ping every 30 s; Binance, quiet for 30 s, is asked
            // a question. No word by the next look (30 s on) and the socket is replaced. (Hyperliquid also drops idle sockets.)
            tf.ping = setInterval(function () {
                var now = Date.now();
                if (tf.ws !== ws) return;
                if (hl ? now - tf.last >= 70000 : tf.probeAt && now - tf.probeAt >= 25000) { ws.onclose = null; try { ws.close(); } catch (e) { /* gone */ } dropTitleWs(ws); return; }
                try {
                    if (hl) ws.send('{"method":"ping"}');
                    else if (now - tf.last >= 25000 && !tf.probeAt) { tf.probeAt = now; ws.send(JSON.stringify({ method: 'LIST_SUBSCRIPTIONS', id: 3 })); }
                } catch (e) { /* closing */ }
            }, 30000);
        };
        ws.onmessage = function (e) {
            tf.last = Date.now(); tf.probeAt = 0;
            var m; try { m = JSON.parse(e.data); } catch (err) { return; }
            var d = hl ? m && m.channel === 'activeAssetCtx' && m.data && m.data.coin === coin && m.data.ctx && { c: +m.data.ctx.midPx || +m.data.ctx.markPx, o: +m.data.ctx.prevDayPx }
                : m && m.stream === name && m.data;
            if (!d || sym !== tf.sym) return;
            var close = +d.c, open = +d.o;
            if (!(close > 0)) return;
            var price = window.CF && window.CF.symbol() === sym ? window.CF.fmtPrice(close) : String(close);
            var pct = open > 0 ? (close - open) / open * 100 : null;
            setTitle(price + (pct == null ? '' : ' ' + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%') + ' ' + shortName(sym));
        };
        ws.onclose = function () { dropTitleWs(ws); };
    };
    // the chart's look-up keeps what the market's list says; with the list not reached it answers the guess, which was kept
    // here for the rest of the visit, so a coin like kPEPE was asked for as KPEPE (no answer) on every reconnect
    if (hl && !hlNames[sym] && window.CF && typeof window.CF.hlCoin === 'function') {
        window.CF.hlCoin(sym).then(openWith, function () { openWith(hlGuess(sym)); });
    } else openWith(hl ? hlName(sym) : '');
}
function dropTitleWs(ws) { if (tf.ws !== ws) return; clearInterval(tf.ping); tf.ping = 0; tf.ws = null; retryTitle(); }
// The wait grows while a connection keeps failing, and starts over only after one stayed up for a while: it used to start
// over the moment a socket opened, so a server that took the connection and dropped it again was asked every second.
function retryTitle() {
    clearTimeout(tf.timer);
    if (!document.hidden || !tf.sym) return;
    var d = window.CF && window.CF.nextDelay ? window.CF.nextDelay(tf, 30000) : 30000;
    tf.timer = setTimeout(function () { if (document.hidden && !tf.ws && tf.sym) connectTitle(); }, d);
}
// back online while the tab is in the background: the title's price comes back now, not after the retry's wait
window.addEventListener('online', function () {
    if (!document.hidden || tf.ws || !tf.sym) return;
    clearTimeout(tf.timer); tf.timer = 0; tf.delay = 1000; connectTitle();
});
document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
        clearTimeout(tf.bgTimer);
        tf.bgTimer = setTimeout(function () {
            if (document.hidden && tf.sym && !tf.ws) connectTitle();
        }, 2000);
    } else {
        closeTitleWs();
        ensureDomTitleObserver();
        syncTitleFromDom();
    }
});

// ---- coin search: Binance USDT perpetuals (coins, stocks, commodities) and Hyperliquid's markets, by 24h volume ---
var HL_INFO = 'https://api.hyperliquid.xyz/info', HL_WS = 'wss://api.hyperliquid.xyz/ws', hlNames = {};
function hlKey(coin) { return 'HL-' + String(coin).split(':').map(function (p) { return p.toUpperCase().replace(/[^A-Z0-9]/g, ''); }).join('-'); }
function hlGuess(key) { var p = key.slice(3).split('-'); return p.length > 1 ? p[0].toLowerCase() + ':' + p.slice(1).join('-') : p[0]; }
// The list waits for both exchanges, and fetch() itself gives up only after minutes: one exchange that did not answer kept the
// whole list at "불러오는 중…". With no answer after LIST_WAIT it counts as failed and the list shows the other's coins (a
// slow download that has started is left to finish).
// The request goes through the chart's own helper (CF.fetch): while Binance has told this browser to wait (429, or a 418 ban
// that grows each time it is ignored) the list does not ask it either; it used to, and so could lengthen the ban for the
// whole page. Its 429 / 418 answers are noted for the chart's requests too.
var LIST_WAIT = 10000;
function timedFetch(url, opt) {
    return window.CF.fetch(url, opt, null, LIST_WAIT).then(function (r) { return r.json(); });
}
function hlPost(body) { return timedFetch(HL_INFO, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
// one market group (the main market, or a HIP-3 deployer such as XYZ with stocks and commodities) as search rows
function hlRows(dex, label) {
    return hlPost(dex ? { type: 'metaAndAssetCtxs', dex: dex } : { type: 'metaAndAssetCtxs' }).then(function (a) {
        var uni = a && a[0] && a[0].universe || [], ctx = a && a[1] || [];
        return uni.map(function (u, i) {
            var c = ctx[i] || {}, key = hlKey(u.name);
            hlNames[key] = u.name;
            if (u.isDelisted || !(+c.dayNtlVlm > 0)) return null;
            var last = +c.midPx || +c.markPx, prev = +c.prevDayPx;
            return { symbol: key, name: u.name, venue: 'Hyperliquid' + (label ? ' · ' + label : ''), lastPrice: last, quoteVolume: +c.dayNtlVlm, priceChangePercent: prev > 0 ? (last - prev) / prev * 100 : 0 };
        }).filter(Boolean);
    }, function () { return []; });
}
function loadHl() {
    return hlPost({ type: 'perpDexs' }).then(function (d) {
        var dexes = (Array.isArray(d) ? d : []).filter(function (x) { return x && x.name; });
        return Promise.all([hlRows('', '')].concat(dexes.map(function (x) { return hlRows(x.name, x.fullName || x.name); })));
    }, function () { return Promise.all([hlRows('', '')]); }).then(function (parts) { return [].concat.apply([], parts); });
}
// One download at a time: the search opened again (or 다시 시도) while the list was still on its way asked for all of it
// again, the whole 24h ticker list and every Hyperliquid market group.
var tickers = null, tickersAt = 0, tickersAsk = null;
function loadTickers() {
    if (tickers && Date.now() - tickersAt < 60000) return Promise.resolve(tickers);
    if (!tickersAsk) tickersAsk = askTickers().then(function (t) { tickersAsk = null; return t; }, function (e) { tickersAsk = null; throw e; });
    return tickersAsk;
}
function askTickers() {
    // the 시세 줄 ranking's list when it is under a minute old (CF.tickers24h), so the two never download it twice
    var bn = (window.CF.tickers24h ? window.CF.tickers24h() : timedFetch(TICKERS)).then(function (a) {
        return (Array.isArray(a) ? a : []).filter(function (t) { return /USDT$/.test(t.symbol) && +t.quoteVolume > 0; })
            .map(function (t) { return { symbol: t.symbol, name: t.symbol.replace(/USDT$/, ''), venue: 'Binance', lastPrice: +t.lastPrice, quoteVolume: +t.quoteVolume, priceChangePercent: +t.priceChangePercent }; });
    }, function () { return []; });
    // Hyperliquid's list takes two rounds (the market groups, then each group): the deadline is for the whole of it
    var hl = new Promise(function (res) {
        var hlT = setTimeout(function () { res([]); }, LIST_WAIT);
        loadHl().then(function (v) { clearTimeout(hlT); res(v); }, function () { clearTimeout(hlT); res([]); });
    });
    return Promise.all([bn, hl]).then(function (r) {
        var byVol = function (x, y) { return y.quoteVolume - x.quoteVolume; };
        var combined = r[0].sort(byVol).concat(r[1].sort(byVol));
        if (!combined.length) throw new Error('empty');
        tickers = combined;
        tickersAt = Date.now();
        return tickers;
    });
}
// the price as the exchange sent it, with thousands separators (59104.4 -> 59,104.4; 0.00000052 stays decimal)
function fmtLast(p) {
    var n = +p; if (!isFinite(n)) return '—';
    var s = n > 0 && n < 1e-4 ? n.toFixed(10).replace(/0+$/, '').replace(/\.$/, '') : String(n);
    var i = s.indexOf('.'), a = i < 0 ? s : s.slice(0, i);
    return a.replace(/\B(?=(\d{3})+$)/g, ',') + (i < 0 ? '' : s.slice(i));
}
function fmtVol(v) { v = +v; return v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : (v / 1e3).toFixed(0) + 'K'; }

// ---- favorites (★) and the ranking the list is sorted by ------------------------------------------------------------
// Favorites follow the account like the chart settings (cf.web.fav); the chosen ranking stays on this device.
var FAV = 'cf.web.fav', SORT = 'cf.web.sort', MIN_MOVER_VOL = 1e5;     // risers / fallers: skip coins with < $100K turnover
function readFav() { try { var a = JSON.parse(localStorage.getItem(FAV)); return Array.isArray(a) ? a.filter(function (s) { return typeof s === 'string'; }) : []; } catch (e) { return []; } }
function saveFav(a) { try { localStorage.setItem(FAV, JSON.stringify(a)); } catch (e) { /* private mode */ } }
function readSort() { try { var s = localStorage.getItem(SORT); return s === 'fav' || s === 'up' || s === 'down' ? s : 'vol'; } catch (e) { return 'vol'; } }
function saveSort(s) { try { localStorage.setItem(SORT, s); } catch (e) { /* private mode */ } }
function ranked(sort, fav) {
    var all = tickers || [];
    if (sort === 'fav') return fav.map(function (s) { for (var i = 0; i < all.length; i++) if (all[i].symbol === s) return all[i]; return null; }).filter(Boolean);
    if (sort === 'vol') return all;                                    // already Binance by volume, then Hyperliquid by volume
    var pool = all.filter(function (t) { return t.quoteVolume >= MIN_MOVER_VOL && isFinite(+t.priceChangePercent); });
    return pool.sort(function (a, b) { return sort === 'up' ? b.priceChangePercent - a.priceChangePercent : a.priceChangePercent - b.priceChangePercent; });
}

function openSearch() {
    var CF = window.CF; if (!CF) return;
    var searchWrap = document.createElement('div');
    searchWrap.className = 'isearch';
    var inp = document.createElement('input');
    inp.type = 'search'; inp.placeholder = 'BTC, TSLA, GOLD 등'; inp.autocomplete = 'off'; inp.spellcheck = false;
    searchWrap.appendChild(inp);
    var tabsWrap = document.createElement('div');
    tabsWrap.style.cssText = 'padding:0 16px 8px';
    var tabs = document.createElement('div');
    tabs.className = 'seg'; tabs.style.cssText = 'margin:0';
    tabsWrap.appendChild(tabs);
    var list = document.createElement('div');
    list.className = 'card-wrap';
    var fav = readFav(), sort = readSort(), loadErr = false;
    if (sort === 'fav' && !fav.length) sort = 'vol';
    [['fav', '★ 관심'], ['vol', '거래대금'], ['up', '상승'], ['down', '하락']].forEach(function (o) {
        var b = document.createElement('button');
        b.textContent = o[1]; b.className = o[0] === sort ? 'on' : '';
        b.onclick = function () {
            sort = o[0]; saveSort(sort);
            Array.prototype.forEach.call(tabs.children, function (x) { x.className = x === b ? 'on' : ''; });
            render();
        };
        tabs.appendChild(b);
    });
    function star(t, row) {
        var s = document.createElement('button'), on = fav.indexOf(t.symbol) >= 0;
        s.type = 'button';
        s.textContent = on ? '★' : '☆';
        s.title = on ? '관심 종목에서 빼기' : '관심 종목에 추가';
        s.setAttribute('aria-label', s.title);
        s.style.cssText = 'flex:0 0 auto;min-width:34px;min-height:34px;padding:4px 2px 4px 8px;font-size:18px;color:' + (on ? 'var(--gold)' : 'var(--muted)');
        s.onclick = function (e) {
            e.stopPropagation();
            var i = fav.indexOf(t.symbol);
            if (i >= 0) fav.splice(i, 1); else fav.push(t.symbol);
            saveFav(fav);
            if (CF._strips && CF._strips.watchSync) CF._strips.watchSync();
            if (sort === 'fav') render();
            else {
                var now = fav.indexOf(t.symbol) >= 0;
                s.textContent = now ? '★' : '☆';
                s.style.color = now ? 'var(--gold)' : 'var(--muted)';
                s.title = now ? '관심 종목에서 빼기' : '관심 종목에 추가';
                s.setAttribute('aria-label', s.title);
            }
        };
        row.appendChild(s);
    }
    function render() {
        var tokens = String(inp.value || '').trim().toUpperCase().split(/[\s:/-]+/).filter(Boolean), cur = CF.symbol(), n = 0;
        tabsWrap.style.display = tokens.length ? 'none' : '';
        list.innerHTML = '';
        // a search looks through everything; the tabs rank what is shown without one
        (tokens.length ? tickers || [] : ranked(sort, fav)).some(function (t) {
            if (tokens.length) {
                var hay = (t.symbol + ' ' + t.name + ' ' + t.venue).toUpperCase();
                for (var ti = 0; ti < tokens.length; ti++) if (hay.indexOf(tokens[ti]) < 0) return false;
            }
            var chg = +t.priceChangePercent, row = document.createElement('div');
            row.className = 'row-opt';
            row.setAttribute('role', 'button');
            row.tabIndex = 0;
            row.style.cursor = 'pointer';
            row.innerHTML = '<span style="flex:1 1 auto;min-width:0"><b>' + esc(t.name) + '</b>' + (t.symbol === cur ? ' <span class="check">✓</span>' : '') + '<small>' + esc(t.venue) + ' · 거래대금 ' + fmtVol(t.quoteVolume) + '</small></span>' +
                '<span style="flex:0 0 auto;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums">' + fmtLast(t.lastPrice) + '<small style="color:' + (chg >= 0 ? 'var(--up)' : 'var(--down)') + '">' + (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%</small></span>';
            star(t, row);
            var pick = function () { CF.closeSheet(); window.loadSymbol(t.symbol); setTimeout(syncUrl, 0); };
            row.onclick = pick;
            row.onkeydown = function (e) {
                if (e.target !== row) return;                              // the ★ inside answers Enter for itself
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); pick(); }
                else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(row, e.key === 'ArrowDown' ? 1 : -1); }
            };
            list.appendChild(row);
            return ++n >= 80;
        });
        if (!n) {
            if (!tickers && loadErr) {
                list.appendChild(CF.noteRow('목록을 불러오지 못했어요'));
                var retry = document.createElement('button'); retry.className = 'reset'; retry.textContent = '다시 시도';
                retry.onclick = function () { fetchList(); };
                list.appendChild(retry);
            } else list.appendChild(CF.noteRow(!tickers ? '불러오는 중…' : !tokens.length && sort === 'fav' ? (fav.length ? '관심 종목 정보를 불러오지 못했어요' : '☆를 누르면 여기에 모여요') : '찾는 종목이 없어요'));
        }
    }
    function fetchList() {
        loadErr = false; render();
        loadTickers().then(render, function () { loadErr = true; render(); });
    }
    inp.onfocus = function () { var bg = document.getElementById('sheet_bg'), sh = document.getElementById('sheet'); if (bg) bg.classList.add('find'); if (sh) sh.scrollTop = 0; };
    inp.onblur = function () {
        setTimeout(function () { var bg = document.getElementById('sheet_bg'); if (bg && inp.isConnected && document.activeElement !== inp && !inp.value.trim()) bg.classList.remove('find'); }, 250);
    };
    inp.oninput = render;
    // the keyboard: ↓ from the box goes down the list, ↑ from its first row back to the box, Enter picks (the first row from the box)
    function step(row, d) {
        var rows = list.querySelectorAll('.row-opt[role="button"]'), i = Array.prototype.indexOf.call(rows, row) + d;
        if (i < 0) inp.focus(); else if (rows[i]) { rows[i].focus(); rows[i].scrollIntoView({ block: 'nearest' }); }
    }
    inp.onkeydown = function (e) {
        if (e.key === 'Enter') { var r = list.querySelector('.row-opt[role="button"]'); if (r) r.click(); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); step(null, 1); }
    };
    CF.openSheet('종목 선택', [searchWrap, tabsWrap, list]);
    fetchList();
    if (window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches) setTimeout(function () { inp.focus(); }, 50);
}

// ---- sheets and the keyboard (a computer) -----------------------------------------------------------------------------
// Tab stayed in the page behind an open sheet (the chart's buttons, hidden under it), and when the sheet closed the focus was
// lost to the page itself, so the next Tab started from the top. Tab now goes round the sheet's own controls while it is open,
// and closing it gives the focus back to where it was before (the coin's name after a coin search with Enter and Esc).
(function () {
    var bg = document.getElementById('sheet_bg'), sheet = document.getElementById('sheet'), before = null, open = false;
    if (!bg || !sheet || typeof MutationObserver !== 'function') return;
    function focusables() {
        return Array.prototype.filter.call(sheet.querySelectorAll('button, input, select, textarea, a[href], [tabindex]'), function (x) {
            return x.tabIndex >= 0 && !x.disabled && x.getClientRects().length > 0;
        });
    }
    new MutationObserver(function () {
        var now = bg.classList.contains('show');
        if (now === open) return;
        open = now;
        if (now) { var ae = document.activeElement; before = ae && ae !== document.body && !bg.contains(ae) ? ae : null; return; }
        var back = before; before = null;
        var cur = document.activeElement;
        if (back && back.isConnected && back.getClientRects().length && (!cur || cur === document.body || bg.contains(cur))) {
            try { back.focus({ preventScroll: true }); } catch (e) { /* gone */ }
        }
    }).observe(bg, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Tab' || !open || e.ctrlKey || e.metaKey || e.altKey) return;
        var f = focusables(); if (!f.length) return;
        var i = f.indexOf(document.activeElement);
        if (i < 0 || (e.shiftKey ? i === 0 : i === f.length - 1)) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
    });
})();

// ---- the browser's Back (and a phone's back swipe) closes what is open, like the app; it used to leave the site ----------
// While something is open there is one extra history entry. Back takes it away, cfBack goes one step back, and the entry is put
// back if something is still open. Closing with ✕ takes the entry away too, so Back never needs an extra press.
var pageOpen = false, leaving = false, histTimer = 0, leaveTimer = 0;
function syncHistory() {
    histTimer = 0;
    if (leaving) return;                                               // history.back() is under way: popstate calls this again
    var has = !!(history.state && history.state.cfOpen);
    if (pageOpen && !has) history.pushState({ cfOpen: 1 }, '', location.href);
    else if (!pageOpen && has) {
        if (history.length > 1) {
            leaving = true;
            clearTimeout(leaveTimer);
            leaveTimer = setTimeout(function () {
                leaveTimer = 0;
                if (!leaving) return;
                leaving = false;
                if (!pageOpen && history.state && history.state.cfOpen) history.replaceState(null, '', location.href);
                syncHistory();
            }, 300);
            history.back();
        }
        else history.replaceState(null, '', location.href);
    }
}
function queueHistory() { if (!histTimer) histTimer = setTimeout(syncHistory, 0); }      // a sheet replacing another: no change
window.addEventListener('popstate', function () {
    clearTimeout(leaveTimer); leaveTimer = 0;
    var ours = leaving; leaving = false;
    if (!ours && pageOpen && !(history.state && history.state.cfOpen) && window.cfBack) window.cfBack();
    if (window.CF && window.CF.symbol()) syncUrl();                    // the entry below may name the coin from before
    queueHistory();
});

window.AndroidBridge = {
    openSymbolSearch: function () { openSearch(); },
    exitImmersive: function () { /* nothing to leave: the browser always shows the page's own top bar */ },
    // called when the chart (re)loads a coin or interval: '' as a load starts, the candle's close once its candles are on
    // screen. Only a coin that loaded is remembered for the next visit: a link to a coin that does not exist (a typo, a
    // delisted coin) used to open that coin's error on every later visit to the bare address.
    candleClose: function (v) { syncUrl(); if (v && window.CF) saveLast(window.CF.symbol(), window.CF.interval()); },
    backState: function (v) { pageOpen = v === '1'; queueHistory(); }
};

// The page's own top bar from the first paint: the deployed page has it in its markup (tools/site/page.js), and this file,
// run right after the markup and before chart.js, writes the coin's name, so the bar and the chart's size are final before
// the chart is drawn. The classes are added here too, for a page served without that step (tools/preview/Serve.java).
var firstSym = (function () { var p = new URLSearchParams(location.search); return coinOf(p.get('s')) || coinOf(readLast().s) || 'BTCUSDT'; })();
(function () {
    var st = document.createElement('style');
    st.textContent = '#app.web #exit_btn { display: none !important; }';
    document.head.appendChild(st);
    var app = document.getElementById('app'), name = document.getElementById('sym_name');
    if (app) { app.classList.add('web'); app.classList.add('immersive'); }
    if (name) name.textContent = /^HL-/.test(firstSym) ? hlGuess(firstSym) + ' · HL' : firstSym;
    setTitle(shortName(firstSym) + ' · CoinFloat');
})();

// The first candles are asked for here, while the browser is still loading and running the chart's scripts (about 1.2 MB):
// the request used to go out only after all of them had run and the page's 'load' had fired. chart.js takes this answer
// (window.__cfEarly) for its first request when that is the same address, once; anything else is asked for as before.
// The interval is worked out the way loadSymbol does it: the address's ?i=, else the interval this browser last used.
(function () {
    if (/^HL-/.test(firstSym) || typeof fetch !== 'function') return;  // Hyperliquid needs the coin's exact name first
    var IVS = /^(1m|3m|5m|15m|30m|1h|2h|4h|6h|8h|12h|1d|3d|1w|1M)$/;
    var norm = function (v) { v = String(v || '').trim(); return IVS.test(v) ? v : IVS.test(v.toLowerCase()) ? v.toLowerCase() : '15m'; };
    var i = new URLSearchParams(location.search).get('i') || readLast().i || '', stored = null;
    try { stored = JSON.parse(localStorage.getItem('cf.interval')); } catch (e) { /* none */ }
    var iv = IVS.test(i) ? i : stored != null ? norm(stored) : norm(i || '15m');
    var url = 'https://fapi.binance.com/fapi/v1/klines?symbol=' + encodeURIComponent(firstSym) + '&interval=' + iv + '&limit=1500';   // chart.js REST, PAGE
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    // The limit covers the body too, as chart.js's own requests do: it was cleared once the headers came, so a connection
    // that died while the 200 KB of candles came in left the first load waiting on the body for good (no error, no retry).
    // Aborted then, chart.js's read of the body fails and it asks again. Over a body already read, the abort does nothing.
    var p = new Promise(function (res, rej) {
        var t = setTimeout(function () { if (ctl) ctl.abort(); rej(new Error('timeout')); }, 20000);   // chart.js's own limit
        fetch(url, ctl ? { signal: ctl.signal } : {}).then(res, function (e) { clearTimeout(t); rej(e); });
    });
    p.catch(function () { /* chart.js asks again */ });
    var early = window.__cfEarly = { url: url, at: Date.now(), p: p };
    // A return visit: chart.js paints its own saved copy of these candles (IndexedDB 'cf_bars') and asks only for the candles
    // since, so this answer (1,500 candles, about 200 KB) went unused on every visit after the first. The copy is looked up
    // here too, with chart.js's test for using it (a Binance coin, not monthly, at least 30 candles, at most TAIL_MAX = 500
    // candles behind), and then the request is called off. No copy, or chart.js took the answer first: nothing changes.
    if (iv === '1M' || !ctl) return;
    var SECS = { '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400, '6h': 21600, '8h': 28800, '12h': 43200, '1d': 86400, '3d': 259200, '1w': 604800 };
    // storage blocked for the site (Firefox with cookies off): even reading window.indexedDB throws. Outside this try it
    // stopped the rest of web.js, so the chart never loaded at all.
    try {
        if (!window.indexedDB) return;
        var or = indexedDB.open('cf_bars', 1);
        or.onupgradeneeded = function () { or.transaction.abort(); };   // no copies yet: creating the store is chart.js's
        or.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); };
        or.onsuccess = function () {
            var db = or.result, q;
            try { q = db.transaction('b').objectStore('b').get(firstSym + '|' + iv); } catch (e) { db.close(); return; }
            q.onerror = function () { db.close(); };
            q.onsuccess = function () {
                db.close();
                var rec = q.result, a = rec && rec.a, n = a && a.length / 10;   // 10 numbers per candle, its time (s) first
                if (!(n >= 30) || window.__cfEarly !== early) return;
                var missed = Math.ceil((Date.now() / 1000 - a[(n - 1) * 10]) / SECS[iv]);
                if (!(missed >= 0 && missed <= 500) || (Date.now() - rec.t) / 1000 > SECS[iv] * 1000) return;
                window.__cfEarly = null;
                ctl.abort();
            };
        };
    } catch (e) { /* no IndexedDB in this browser */ }
})();

window.addEventListener('load', function () {
    queueHistory();                                                    // reloaded with a sheet open: drop its entry
    var p = new URLSearchParams(location.search), last = readLast();
    var s = firstSym;
    var i = p.get('i') || last.i || '';
    // a mouse hovering an icon button says what it does (the app reads the same names out through accessibility)
    Array.prototype.forEach.call(document.querySelectorAll('#topbar [aria-label], #scale_btns [aria-label], #rail_toggle'), function (b) {
        if (!b.title) b.title = b.getAttribute('aria-label') || '';
    });
    var price = document.getElementById('top_price');
    if (price) price.title = '탭하면 정보 줄을 접거나 펼쳐요';
    window.setImmersive(true);
    window.loadSymbol(s, i || '15m', i);
    setTimeout(syncUrl, 0);
    // ?wiki opens the wiki (?wiki=levels: the support / resistance ranking), so it can be linked from anywhere
    if (p.has('wiki') && window.CF && window.CF.openGuide) {
        var wikiTab = p.get('wiki') || null;
        setTimeout(function () {
            try {
                var u = new URLSearchParams(location.search); u.delete('wiki');
                var qs = u.toString();
                history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
            } catch (e) { /* ignore */ }
            window.CF.openGuide(null, wikiTab);
        }, 0);
    }
});
})();
