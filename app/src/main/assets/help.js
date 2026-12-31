// The wiki: every explanation in the app. An indicator's article is also the "설명" tab of its settings sheet (keyed like the
// settings, CF.HELP). Only what a word, a colour or a side means: one sentence and a few "label: meaning" rows. No advice, no
// opinions, no backtest results: those are in docs/indicators.md, and whatever they suggest belongs in the defaults.
(function () {
'use strict';
var CF = window.CF; if (!CF) return;
var H = CF.HELP;
// title "(subtitle)", one sentence, rows, and a last line only when something would otherwise look broken (an empty pane)
function set(k, title, lead, rows, note) {
    if (H[k]) return;
    H[k] = [title, lead].concat(rows && rows.length ? [rows.map(function (r) { return '• ' + r; }).join('\n')] : [], note ? [note] : []).join('\n\n');
}

// ---- price ---------------------------------------------------------------------------------------------------------
set('vol', '거래량 (Volume)', '봉 하나 동안 거래된 양이에요.');
set('ma', '이동평균선 (MA)', '최근 가격의 평균이에요.', ['가격이 선 위: 상승 흐름', '가격이 선 아래: 하락 흐름']);
set('ema', '지수이동평균선 (EMA)', '최근 가격을 더 크게 반영한 평균이에요.', ['가격이 선 위: 상승 흐름', '가격이 선 아래: 하락 흐름']);
set('boll', '볼린저 밴드 (BB)', '가격이 평소 움직이는 폭이에요.', ['좁을 때: 움직임이 작음', '넓을 때: 움직임이 큼']);
set('vp', '매물대 (Volume Profile)', '가격별로 거래된 양이에요.', ['POC: 거래가 가장 많은 가격', '가치 영역: 거래의 70%']);
set('vwap', 'VWAP (거래량 가중 평균가)', '초기화한 뒤로 거래된 평균 가격이에요.', ['가격이 선 위: 매수 우세', '가격이 선 아래: 매도 우세']);
set('st', '슈퍼트렌드 (Supertrend)', '추세의 방향이에요.', ['선이 가격 아래: 상승', '선이 가격 위: 하락']);
set('rsi', 'RSI (상대강도지수)', '오르고 내린 힘을 0~100으로 나타내요.', ['70 이상: 많이 오름', '30 이하: 많이 내림']);
set('macd', 'MACD', '짧은 평균과 긴 평균의 차이예요.', ['0보다 위: 상승 흐름', '0보다 아래: 하락 흐름']);
set('levels', '주요 레벨 (Key Levels)', '어제와 지난주의 주요 가격이에요.', ['PDH · PDL: 어제 고가 · 저가', 'PWH · PWL: 지난주 고가 · 저가', 'DO · WO: 오늘 · 이번 주 시작 가격']);
set('exh', '소진 마커 (Exhaustion)', '매수나 매도의 힘이 빠진 봉이에요.', ['보라색 점: 투매', '노란색 ▲: 저점에서 되돌아옴', '노란색 ▼: 고점에서 되돌아옴']);
set('auto', '자동 분석 (Auto S/R)', '중요한 선을 자동으로 그려요.', ['실선: 지나온 구간', '점선: 앞으로 이어 그린 구간']);

// ---- buying and selling --------------------------------------------------------------------------------------------
set('cvd', 'CVD · 델타', '시장가 매수에서 매도를 뺀 누적이에요.', ['오를 때: 매수 우세', '내릴 때: 매도 우세', '막대: 봉 하나의 차이']);
set('whale', '고래 CVD', '주문 크기별로 나눈 CVD예요.');
set('fp', '풋프린트 (Footprint)', '봉 안에서 가격별로 거래된 양이에요.', ['왼쪽: 매도', '오른쪽: 매수', '봉 두 번 탭: 표로 보기']);
set('depth', '호가 벽 (Depth)', '체결을 기다리는 큰 주문이에요.', ['상승색: 매수', '하락색: 매도']);
set('heat', '호가 히트맵 (Heatmap)', '기다리는 주문을 색으로 나타내요.', ['밝은색: 주문이 많음'], '차트를 켜 둔 동안 기록돼요.');
set('dom', '호가 · 체결 패널 (DOM)', '실시간 호가와 체결이에요.', ['가격 탭: 선이나 알람 만들기']);
set('xex', '거래소 합산 (Multi-Exchange)', '다른 거래소의 체결을 더해요.', [], '켠 뒤부터 더해요.');

// ---- the futures market --------------------------------------------------------------------------------------------
set('oi', '미결제약정 (OI)', '아직 열려 있는 선물 거래의 양이에요.', ['늘 때: 새 거래가 들어옴', '줄 때: 거래를 정리함']);
set('fund', '펀딩비 (Funding Rate)', '롱과 숏이 주고받는 비용이에요.', ['플러스: 롱이 숏에게 냄', '마이너스: 숏이 롱에게 냄']);
set('lsr', '롱숏 비율 (Long/Short)', '롱과 숏의 비율이에요.', ['1보다 클 때: 롱이 많음', '1보다 작을 때: 숏이 많음']);
set('liq', '실시간 청산 (Liquidations)', '거래소가 강제로 정리한 거래예요.', ['하락색: 롱 청산', '상승색: 숏 청산'], '차트를 켜 둔 동안 기록돼요.');
set('liqmap', '예상 청산맵 (Liq Map)', '청산이 몰릴 것으로 추정한 가격이에요.', ['현재가 위: 숏 청산', '현재가 아래: 롱 청산', '점선: 전체 모양']);
set('cbp', '코인베이스 프리미엄', '코인베이스와 바이낸스의 가격 차이예요.', ['플러스: 코인베이스가 비쌈', '마이너스: 바이낸스가 비쌈']);
set('dvol', '예상 변동성 (DVOL)', '옵션 시장이 예상한 30일 변동성이에요.', [], 'BTC와 ETH만 있어요.');

// ---- other pages: [id, title in the list, search keywords, text] -------------------------------------------------------
var GUIDES = [
    ['terms', '기본 용어', '초보 처음 시작 사전 뜻 캔들', [
        '기본 용어', '',
        '• 봉: 정해진 시간의 가격 움직임',
        '• 지지: 내려오다 멈추는 가격',
        '• 저항: 올라가다 막히는 가격',
        '• 현물: 코인을 실제로 사는 거래',
        '• 선물: 오르내림에 거는 거래',
        '• 롱: 오르면 이익',
        '• 숏: 내리면 이익',
        '• 손절: 손해를 보고 정리함',
        '• 청산: 거래소가 강제로 정리함',
        '• 호가: 기다리는 주문',
        '• 체결: 이루어진 거래',
        '• 시장가: 바로 체결되는 주문']],
    ['license', '라이선스', '차트 엔진 오픈소스 license tradingview pretendard 출처', [
        '라이선스', '',
        '• 차트: TradingView Lightweight Charts™ (Apache-2.0)\u2028© TradingView, Inc.\u2028https://www.tradingview.com',
        '• 글씨체: Pretendard (SIL OFL 1.1)\u2028© Kil Hyung-jin',
        '• CoinFloat: AGPL-3.0\u2028github.com/wlgptjd333/coin-float']]
];
// The front page, top to bottom: pages ("g:") and indicators by their settings key.
var SECTIONS = [
    ['', ['g:terms']],
    ['가격', ['vol', 'ema', 'ma', 'vp', 'rsi', 'macd', 'boll', 'vwap', 'st', 'levels', 'exh', 'auto']],
    ['체결 · 호가', ['cvd', 'whale', 'fp', 'depth', 'heat', 'dom', 'xex']],
    ['선물 시장', ['oi', 'fund', 'lsr', 'liq', 'liqmap', 'cbp', 'dvol']],
    ['', ['g:license']]
];

// The same file runs in the app and on the website, so both show the same text. Search matches every word, in titles first.
var wikiCache = null;
function wikiEntries() {
    if (wikiCache) return wikiCache;
    wikiCache = [];
    SECTIONS.forEach(function (sec) {
        sec[1].forEach(function (id) {
            var g = /^g:/.test(id) ? GUIDES.filter(function (x) { return 'g:' + x[0] === id; })[0] : null;
            var text = g ? g[3].join('\n') : String((CF.helpTextOf ? CF.helpTextOf(id) : H[id]) || '');
            if (!text) return;
            var m = /^(.+?)\s*\(([^()]+)\)$/.exec(text.split('\n')[0]);
            var e = { id: g ? id : 'h:' + id, sec: sec[0], title: g ? g[1] : m ? m[1] : text.split('\n')[0], sub: !g && m ? m[2] : '', text: text };
            e.lcTitle = (e.title + ' ' + e.sub).toLowerCase();
            var kw = g ? g[2] : (id + ' ' + ((CF._sheets && CF._sheets.IND_KW && CF._sheets.IND_KW[id]) || ''));
            e.words = (e.lcTitle + ' ' + kw.toLowerCase()).split(/[^0-9a-z가-힣%]+/);
            e.lcText = text.toLowerCase();
            wikiCache.push(e);
        });
    });
    return wikiCache;
}
function wikiFind(q) {
    var w = String(q || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (!w.length) return [];
    return wikiEntries().map(function (e) {
        // a whole word of the title or the keywords counts most, then part of the title, then the text
        var t = e.lcTitle, words = e.words, b = e.lcText, sc = 0;
        for (var i = 0; i < w.length; i++) {
            if (words.indexOf(w[i]) >= 0) sc += 4; else if (t.indexOf(w[i]) >= 0) sc += 2; else if (b.indexOf(w[i]) >= 0) sc += 1; else return null;
        }
        return { e: e, sc: sc };
    }).filter(Boolean).sort(function (a, b) { return b.sc - a.sc; }).map(function (x) { return x.e; });
}
// backFn: where ‹ on the front page leads (none: no ‹). A guide id or an entry id opens that article right away; its ‹ then goes
// back to where it was opened from, or to the front page.
CF.openGuide = function (backFn, guide, entryId) {
    var query = '', homeY = 0;
    var direct = entryId || (guide ? 'g:' + guide : null);
    function sheetEl() { return document.getElementById('sheet'); }
    function article(id, back) {
        var e = wikiEntries().filter(function (x) { return x.id === id; })[0];
        if (!e) { home(); return; }
        CF.openSheet('위키', [CF.helpBox(e.text)], null, back);
        sheetEl().scrollTop = 0;
    }
    function row(e) {
        return CF.navRow(e.title, e.sub, function () { homeY = sheetEl().scrollTop; article(e.id, home); });
    }
    function home() {
        var box = document.createElement('div'); box.className = 'isearch';
        box.innerHTML = '<input type="search" placeholder="검색" aria-label="위키 검색" autocomplete="off" spellcheck="false">';
        var inp = box.querySelector('input'), body = document.createElement('div');
        body.className = 'card-wrap';
        inp.value = query;
        function fill() {
            body.innerHTML = '';
            var all = !query.trim(), list = all ? wikiEntries() : wikiFind(query), sec = null;
            if (!list.length) { body.appendChild(CF.noteRow('찾는 내용이 없어요')); return; }
            list.forEach(function (e) {
                if (all && sec !== null && e.sec !== sec) {
                    var head = CF.sectionTitle(e.sec); if (!e.sec) head.className = 'sec gap';   // an untitled group: only its gap
                    body.appendChild(head);
                }
                sec = e.sec;
                body.appendChild(row(e));
            });
        }
        inp.onfocus = function () { var bg = document.getElementById('sheet_bg'); if (bg) bg.classList.add('find'); };
        // left empty: back to the sheet's own height and grip. A moment later, so a tap on a row that took the focus away
        // lands on that row before the sheet changes height under the finger
        inp.onblur = function () {
            setTimeout(function () { var bg = document.getElementById('sheet_bg'); if (bg && inp.isConnected !== false && document.activeElement !== inp && !inp.value.trim()) bg.classList.remove('find'); }, 250);
        };
        inp.oninput = function () { query = inp.value; fill(); sheetEl().scrollTop = 0; };
        fill();
        CF.openSheet('위키', [box, body], null, backFn);
        if (query.trim()) { var bg = document.getElementById('sheet_bg'); if (bg && bg.classList) bg.classList.add('find'); }
        sheetEl().scrollTop = homeY;
    }
    if (direct) article(direct, backFn || home); else home();
};
// the indicator search finds wiki articles too
if (CF.indicatorSearch) CF.indicatorSearch(function (q, add) {
    var res = wikiFind(q).slice(0, 3);
    if (res.length) add(res.map(function (e) {
        return CF.navRow(e.title, '위키', function () { CF.openGuide(function () { CF.openIndicators(); }, null, e.id); });
    }));
});
})();

