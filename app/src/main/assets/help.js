// Explanations shown on the "설명" tab (the last tab) of each indicator's settings sheet: what it measures, how to read it,
// typical settings and the usual traps. Indicators are keyed like their settings (CF.HELP). Not trading advice: no indicator has a reliable hit rate on its own.
(function () {
'use strict';
var CF = window.CF; if (!CF) return;
var H = CF.HELP;
function set(k, t) { if (!H[k]) H[k] = t; }

set('vol', '거래량\n\n봉 하나 동안 체결된 수량이에요.\n• 돌파할 때 평균의 2~3배가 실리면 더 믿을 만해요.\n• 거래량은 큰데 몸통이 작으면 받아 내는 중(반전 후보)이에요.');
set('ma', '이동평균선 (MA)\n\n최근 N봉 종가의 평균이에요. 추세 방향을 봐요. 횡보장에서는 교차 신호가 자주 틀려요.');
set('ema', '지수이동평균선 (EMA)\n\n최근 가격에 무게를 더 둔 평균이에요. EMA 20(단기 흐름)과 EMA 200(큰 추세)만 봐도 충분해요.');
set('boll', '볼린저 밴드\n\n평균선 위아래로 표준편차 2배 폭이에요.\n• 밴드가 좁아지면 곧 크게 움직일 수 있어요.\n• 강한 추세에서는 밴드 밖을 타고 계속 가요.');
set('vp', '매물대 (볼륨 프로파일)\n\n가격대별로 거래가 얼마나 있었는지예요.\n• POC: 가장 많이 거래된 가격. 잠깐 멈추는 자리예요.\n• 가치 영역 경계(거래의 70%): 박스장에서 반등이 잘 나와요.');
set('rsi', 'RSI (상대강도지수)\n\n최근 14봉의 오른 힘과 내린 힘 비율(0~100)이에요.\n• 30/70 역매매보다 4시간봉 다이버전스가 더 잘 맞았어요.\n• 캔들 위보다 아래 창에 두는 게 보기 좋아요.');
set('macd', 'MACD\n\n단기 · 장기 EMA의 차이와 시그널선이에요. 0선 위면 상승, 아래면 하락 흐름이에요. 1시간봉 이상에서 더 믿을 만해요.');
set('vwap', 'VWAP (거래량 가중 평균가)\n\n그날(UTC 0시부터) 거래된 평균 가격이에요. 위에 있으면 매수 쪽, 아래면 매도 쪽이 우세해요. 지지 · 저항으로는 효과가 없어서 참고용이에요.');
set('st', '슈퍼트렌드\n\nATR로 그리는 추세 추적선이에요. 추세장에서 따라가는 손절선으로 좋고, 횡보장에서는 자주 뒤집혀요.');
set('cvd', 'CVD · 델타\n\n시장가 매수에서 매도를 뺀 체결량을 쌓은 값이에요.\n• 가격과 선물 · 현물 CVD가 같이 오르면 탄탄한 상승이에요.\n• 선물만 오르거나 가격과 CVD가 엇갈리면 과열을 조심하세요.');
set('oi', '미결제약정 (OI)\n\n열려 있는 선물 포지션의 총량이에요.\n• 가격과 OI가 같이 오르면 새 돈이 들어오는 중이에요.\n• 가격은 오르는데 OI가 줄면 숏이 정리되는 중이라 힘이 약할 수 있어요.');
set('liq', '실시간 청산\n\n거래소가 보내는 실제 강제 청산이에요(빨강 롱, 초록 숏). 과거 기록은 없어서 차트를 켜 둔 동안만 쌓여요(3일 보관).');
set('depth', '호가 벽\n\n호가창에 걸린 큰 대기 주문이에요(초록 매수, 빨강 매도). 걸었다 빼는 주문이 많아서, 실제로 체결되며 버티는지 같이 보세요.');
set('heat', '호가 히트맵\n\n호가 벽을 시간에 따라 쌓은 배경이에요. 과거 호가는 없어서 차트를 켜 둔 동안만 기록돼요.');
set('liqmap', '예상 청산맵\n\nOI 변화와 레버리지로 추정한 청산이 몰린 가격대예요(위 숏, 아래 롱). 목표가나 손절 자리 참고용이고, 가격이 지나가면 지워져요.');
set('fund', '펀딩비\n\n선물과 현물 가격을 맞추는 정산 비용이에요. 크게 양수면 롱 과열, 음수면 숏 쏠림이에요. 혼자서는 반전 신호가 아니에요.');
set('lsr', '롱숏 비율\n\n바이낸스 계정들의 롱 · 숏 포지션 비율이에요. 1보다 크면 롱이 많아요. 개인과 상위 계정이 엇갈릴 때 참고하세요.');
set('fp', '풋프린트\n\n봉 안 가격별로 시장가 매수 · 매도 체결량이에요. 한쪽이 3배 이상 많은 칸을 표시해요. 1~15분봉에서 진입 직전에만 켜는 걸 권해요.');
set('dom', '호가 · 체결 패널 (DOM)\n\n실시간 호가 사다리와 체결 목록이에요. 접으면 완전히 숨겨지고, 위쪽 아이콘으로 다시 열어요.');
set('xex', '거래소 합산\n\nBybit · OKX · Hyperliquid 체결을 실시간으로 더해요. 과거 기록은 없고, 연결이 여러 개라 배터리를 더 써요. 단타할 때만 켜세요.');

var GUIDE_TABS = [
    ['levels', '지지 · 저항', 'ob order block 오더블록 fvg 피보나치 fib poc 매물대 레벨 전일 전주 시가 vwap 백테스트 순위 가짜 선',
        '잘 맞는 선, 안 맞는 선\n\n' +
        '8년 실측에서 같은 거리에 아무렇게나 그은 가짜 선보다 더 잘 맞았는지로 나눴어요.\n' +
        '• 잘 맞음 (강): 매물대 POC (닿으면 잘 멈춰요)\n' +
        '• 조금 맞음 (약): 매물대 가치 영역 경계, 오더블록, 지금 파동 0.705 · 0.786\n' +
        '• 효과 없음: 채널, 일반 지지 · 저항, VWAP\n' +
        '• 반대로 감: 전일 · 전주 고가 · 저가 (손절이 몰려 자주 뚫려요)\n\n' +
        '가로선은 매물대 하나나 큰 시간봉 선 두세 개만 두면 가장 깔끔해요.'
    ],
    ['profiles', '프로필', '프로필 profile 저장 미니멀 기본 고급 스윙 단타 유동성',
        '기본 · 고급 프로필\n\n' +
        '지표 › 지표 프로필에서 한 번에 바꿔요.\n' +
        '• 기본: 평소용. EMA · 거래량 · 주요 레벨 · 매물대 · 예상 청산맵, 아래 창은 CVD · OI · RSI.\n' +
        '• 고급: 단타용. 기본에 VWAP · 당일 시가 · 호가 벽을 더해요.\n\n' +
        '풋프린트와 거래소 합산은 배터리를 많이 써서, 진입 직전에만 켜세요.'
    ],
    ['alerts', '알람 가이드', '알람 alert 등급 신뢰도 btc eth',
        '알람, 이렇게 보세요\n\n' +
        '• 잘 맞음 (강): 4시간 · 12시간 · 1일 신호 (매수 폭발 돌파, 저점 소진 + RSI 35 아래, EMA 200 돌파)\n' +
        '• 조금 맞음 (약): 15분 저점 소진. 꼬리가 되돌려지는지 확인하세요.\n' +
        '• 방향 없음: 5분 거래량 급증. "지금 크게 움직인다"는 알림이에요.\n\n' +
        'BTC와 ETH 알람은 대부분 같이 울려서 BTC 위주로 두는 게 깔끔해요.'
    ],
    ['combos', '추세 · 페이크', '조합 돌파 휩소 스윕 sfp 페이크 ema200 바닥',
        '추세 · 페이크 법칙\n\n' +
        '• 잘 맞음 (강): 상승장(EMA 200 위)에서 거래량 2배 실린 돌파 롱\n' +
        '• 잘 맞음 (강): 하락장에서 12시간 · 1일 저점 소진 + RSI 35 아래 롱\n' +
        '• 조금 맞음 (약): 하락장에서 4시간 고점 스윕 숏 (최근엔 약해짐)\n' +
        '• 반대로 감: 상승장에서 고점 스윕 숏\n\n' +
        '진짜 돌파: 가격 돌파 + OI 증가 + 선물 · 현물 CVD 같이 상승.\n' +
        '페이크: 가격 돌파인데 OI 감소, 또는 선물만 오르고 현물은 내림.'
    ],
    ['turns', '지표 정리', '변곡점 rsi cvd 현물 oi 거래량 펀딩비 줄이기',
        '남길 지표, 끌 지표\n\n' +
        '• 핵심: EMA 20 · 200, 거래량, 매물대, 선물 · 현물 CVD, OI, 청산, RSI.\n' +
        '• 잘 맞음 (강): 4시간봉 RSI 다이버전스, 펀딩비 극단\n' +
        '• 필요할 때만: 거래소 합산 · 풋프린트 · 히트맵. 4시간봉 이상에선 의미가 없고 배터리를 많이 써요.\n\n' +
        '모든 결과는 과거 데이터 기준이고 투자 조언이 아니에요.'
    ]
];

// The wiki: the guide's tabs plus every indicator's 설명 text, searchable in one box. The same file runs in the app and on
// the website, so both show the same text. Search matches every word, in titles first.
var guideTab = 'levels', wikiCacheKey = '', wikiCache = null;
function wikiPrep(e) {
    e.lcTitle = e.title.toLowerCase();
    e.words = (e.lcTitle + ' ' + (e.kw || '').toLowerCase()).split(/[^0-9a-z가-힣%]+/);
    e.lcText = e.text.toLowerCase();
    return e;
}
function wikiEntries() {
    var hKeys = CF.helpKeys ? CF.helpKeys() : Object.keys(H);
    var key = String(hKeys.length);
    if (wikiCache && wikiCacheKey === key) return wikiCache;
    var out = GUIDE_TABS.map(function (t) { return wikiPrep({ id: 'g:' + t[0], title: t[1], kw: t[2], text: t[3], tab: t[0] }); });
    var seen = {};
    hKeys.forEach(function (k) {
        var text = String((CF.helpTextOf ? CF.helpTextOf(k) : H[k]) || ''), title = text.split('\n')[0];
        if (!title || seen[title]) return;
        seen[title] = 1; out.push(wikiPrep({ id: 'h:' + k, title: title, kw: k, text: text }));
    });
    wikiCacheKey = key; wikiCache = out;
    return out;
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
CF.openGuide = function (backFn, initialTab, entryId) {
    if (initialTab) guideTab = initialTab;
    var query = '', open = entryId || null;
    function addBack(fn) {
        var h = document.querySelector('#sheet h3');
        if (!fn || !h || h.querySelector('.back')) return;
        var bk = document.createElement('button');
        bk.className = 'back'; bk.textContent = '‹'; bk.setAttribute('aria-label', '뒤로');
        bk.onclick = fn;
        h.insertBefore(bk, h.firstChild);
    }
    function render() {
        var shEl = document.getElementById('sheet'), bgEl = document.getElementById('sheet_bg');
        if (open) {                                                      // one article, opened from the search results
            var e = wikiEntries().filter(function (x) { return x.id === open; })[0];
            if (e) {
                if (bgEl) bgEl.classList.remove('find');
                CF.openSheet('위키', [CF.helpBox(e.text)]);
                if (shEl) shEl.scrollTop = 0;
                addBack(function () { open = null; render(); });
                return;
            }
            open = null;
        }
        var box = document.createElement('div'); box.className = 'isearch';
        box.innerHTML = '<input type="search" placeholder="위키 검색 (예: OB, 피보나치, 청산)" autocomplete="off" spellcheck="false">';
        var inp = box.querySelector('input'), body = document.createElement('div');
        body.className = 'card-wrap';
        inp.value = query;
        var activeTabBtn = null;
        function fill() {
            body.innerHTML = '';
            activeTabBtn = null;
            if (query.trim()) {
                var res = wikiFind(query);
                if (!res.length) { body.appendChild(CF.noteRow('찾는 내용이 없어요')); return; }
                res.slice(0, 30).forEach(function (e) {
                    body.appendChild(CF.navRow(e.title, '', function () { if (e.tab) { guideTab = e.tab; query = ''; if (bgEl) bgEl.classList.remove('find'); } else open = e.id; render(); }));
                });
                return;
            }
            var tabs = document.createElement('div');
            tabs.className = 'dtabs scroll wtabs';
            GUIDE_TABS.forEach(function (t) {
                var b = document.createElement('button');
                b.className = guideTab === t[0] ? 'on' : '';
                if (guideTab === t[0]) activeTabBtn = b;
                b.textContent = t[1];
                b.onclick = function () { guideTab = t[0]; if (bgEl) bgEl.classList.remove('find'); var sh = document.getElementById('sheet'); if (sh) sh.scrollTop = 0; fill(); if (activeTabBtn && activeTabBtn.scrollIntoView) activeTabBtn.scrollIntoView({ inline: 'center', block: 'nearest' }); };
                tabs.appendChild(b);
            });
            var cur = GUIDE_TABS.filter(function (t) { return t[0] === guideTab; })[0] || GUIDE_TABS[0];
            body.appendChild(tabs); body.appendChild(CF.helpBox(cur[3]));
            var credit = document.createElement('div'); credit.className = 'wiki-credit';
            credit.textContent = '차트 엔진: TradingView Lightweight Charts™ (Apache-2.0) · © TradingView, Inc. · https://www.tradingview.com';
            body.appendChild(credit);
        }
        inp.onfocus = function () { var bg = document.getElementById('sheet_bg'), sh = document.getElementById('sheet'); if (bg) bg.classList.add('find'); if (sh) sh.scrollTop = 0; };
        inp.oninput = function () { query = inp.value; fill(); };
        fill();
        CF.openSheet('위키', [box, body]);
        if (shEl) shEl.scrollTop = 0;
        if (activeTabBtn && activeTabBtn.scrollIntoView) requestAnimationFrame(function () { if (activeTabBtn && activeTabBtn.scrollIntoView) activeTabBtn.scrollIntoView({ inline: 'center', block: 'nearest' }); });
        addBack(backFn);
    }
    render();
};
// the indicator search finds wiki articles too
if (CF.indicatorSearch) CF.indicatorSearch(function (q, add) {
    var res = wikiFind(q).slice(0, 3);
    if (res.length) add(res.map(function (e) {
        return CF.navRow('위키 · ' + e.title, '', function () { CF.openGuide(function () { CF.openIndicators(); }, e.tab, e.tab ? null : e.id); });
    }));
});
})();

