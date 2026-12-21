// Explanations shown on the "설명" tab (the last tab) of each indicator's settings sheet: what it measures, how to read it,
// typical settings and the usual traps. Indicators are keyed like their settings (CF.HELP). Not trading advice: no indicator has a reliable hit rate on its own.
(function () {
'use strict';
var CF = window.CF; if (!CF) return;
var H = CF.HELP;
function set(k, t) { if (!H[k]) H[k] = t; }

set('vol', '거래량\n\n봉 하나 동안 체결된 수량입니다. 돌파·이탈 시 거래량 평균(20)의 2~3배 이상 실리면 신뢰도가 높고, 큰 거래량에 몸통이 작으면 흡수(반전 전조) 후보입니다.');
set('ma', '이동평균선 (MA)\n\n최근 N봉 종가의 단순 평균입니다. 추세 방향과 지지·저항 기준으로 쓰며, 횡보장에서는 교차 신호가 잦아 후행성에 주의하세요.');
set('ema', '지수이동평균선 (EMA)\n\n최근 가격에 가중치를 둔 이동평균입니다. EMA 20(단기 흐름)과 EMA 200(큰 추세 필터) 2선만 써도 방향 판단이 선명합니다.');
set('boll', '볼린저 밴드\n\n중심선(20) ± 표준편차 2배 구간입니다. 밴드가 좁아지면(스퀴즈) 곧 큰 변동이 나올 수 있고, 강한 추세에서는 밴드 밖으로 계속 타고 갑니다.');
set('vp', '매물대 (볼륨 프로파일)\n\n가격대별 누적 거래량(지나간 체결)입니다.\n• POC: 최다 거래 가격(익절 목표가·일시 정지 구간).\n• 가치 영역(VAH/VAL): 거래량 70% 구간 경계(박스장 반등 우위).');
set('rsi', 'RSI (상대강도지수)\n\n최근 N봉(기본 14)의 상승·하락 힘 비율(0~100).\n• 단순 30/70 역매매보다 4시간봉 다이버전스(+5~7%p)와 소진/돌파 필터(RSI<35, >70)에 효과적입니다.\n• 캔들에 겹치지 말고 별도 하단창에 두세요.');
set('macd', 'MACD\n\n단기(12)·장기(26) EMA 차이와 시그널(9)입니다. 0선 위/아래로 추세를 보고, 짧은 분봉보다 1시간봉 이상에서 신뢰도가 높습니다.');
set('vwap', 'VWAP (거래량 가중 평균가)\n\n기준 시점(기본 UTC 0시)부터 거래된 평균 단가예요. 가격이 위에 있으면 오늘 산 사람이 대체로 이익, 아래면 손실이에요.\n\n8년 실측(BTC · ETH, 15분 · 1시간봉, 2018~2026)\n• 지지 · 저항으로는 효과가 없어요. 같은 모양으로 위아래로 옮긴 가짜 선보다 오히려 더 자주 뚫렸어요.\n• 뚫고 지나간 뒤 그 방향으로 더 가지도 않았어요.\n• 가격이 VWAP에서 1~3 ATR 떨어져 있으면 그 방향으로 조금 더 가는 경향이 있지만(15분봉 4시간 뒤 약 0.14 ATR), 거래량을 빼고 낸 그날 평균가와 같은 크기이고 수수료보다 작아요.\n\n그래서 오늘 흐름이 어느 쪽인지 보는 참고선으로만 쓰세요.');
set('st', '슈퍼트렌드\n\nATR 기반 추세 추적선입니다. 추세장 트레일링 손절로 쓰기 좋으며, 횡보장에서는 신호가 자주 뒤집힙니다.');
set('cvd', 'CVD · 델타\n\n시장가 매수−매도 체결량 누적값(거래소 원본 데이터).\n• 가격↑ + 선물·현물 CVD↑: 실수요가 받치는 건강한 상승.\n• 선물만↑·현물↓ 또는 가격↑·CVD↓: 레버리지 과열·흡수 주의.');
set('oi', '미결제약정 (OI)\n\n열려 있는 선물 포지션 총량입니다.\n• 가격↑+OI↑: 신규 롱 유입 / 가격↑+OI↓: 숏 스퀴즈(힘 약화 주의).\n• 가격↓+OI↑: 신규 숏 유입 / 가격↓+OI↓: 롱 청산(바닥 근처 후보).');
set('liq', '실시간 청산\n\n거래소가 보내는 실제 강제 청산(빨강=롱 청산, 초록=숏 청산)입니다. 거래소가 과거 청산 기록을 주지 않아 차트를 켜 둔 동안만 쌓이며(3일 보관), 기본은 차트 위 다이아몬드 버블만 표시하고 하단 막대는 원할 때만 켤 수 있습니다.');
set('depth', '호가 벽\n\n현재 호가창에 걸린 대기 주문(아래 초록=매수, 위 빨강=매도)입니다. 1.2초 이상 유지된 큰 벽만 크기 비례 3단계 위계로 강조하며, 스푸핑(취소)이 잦아 체결로 버티는지 함께 보세요.');
set('heat', '호가 히트맵\n\n호가 벽을 시간에 따라 누적한 배경 띠입니다(기본 ±3%, 약한 노이즈 25% 자동 숨김). 거래소가 과거 호가를 주지 않아 차트를 켜 둔 동안만 기록됩니다.');
set('liqmap', '예상 청산맵\n\n1시간봉 OI 변화와 레버리지 구간으로 추정한 청산 밀집 구간입니다(위 Cyan=숏 청산, 아래 Amber=롱 청산). 전체 분포를 옅은 실루엣으로 깔고 실제 크기 비례 3단계 위계로 주요 자석을 표시합니다. 손절 회피·목표가 참고용이며, 가격이 지나간 구간은 즉시 지워집니다.');
set('fund', '펀딩비\n\n선물·현물 가격을 맞추는 정산 비용입니다. 극단적 양수=롱 과열, 음수=숏 쏠림 경고이며 단독 반전 신호는 아닙니다.');
set('lsr', '롱숏 비율\n\n바이낸스 최근 30일 전체 계정(개인)과 상위 트레이더 포지션 비율입니다. 1 위면 롱 우세이며, 개인과 상위 계정이 엇갈릴 때 참고합니다.');
set('fp', '풋프린트\n\n봉 내부 가격별 시장가 매도×매수 체결량입니다. 300% 이상 불균형과 봉 POC를 표시하며, 1~15분봉 진입 직전에만 켜는 것을 권합니다(4시간봉 이상은 과거 백필 자동 생략).');
set('dom', '호가 · 체결 패널 (DOM)\n\n실시간 호가 사다리와 체결창입니다. 접으면 0px로 완전히 숨겨지고 상단 아이콘으로 1탭 토글됩니다.');
set('xex', '거래소 합산\n\nBybit · OKX · Hyperliquid 체결을 실시간으로 합산합니다(과거 기록 없음). 추가 WebSocket을 여러 개 열어 배터리·데이터 소모가 크므로 기본 꺼짐이며, 단타 시에만 선택 사용하세요.');

var GUIDE_TABS = [
    ['levels', '지지 · 저항', 'ob order block 오더블록 fvg 피보나치 fib poc 매물대 레벨 전일 전주 시가 백테스트 순위',
        '지지 · 저항, 8년 실측 요약\n\n' +
        'BTC 2018~2026년(15m · 1h · 4h) 동일 거리 가짜 선 대비 첫 터치 반응(±1 ATR) 비교 결과입니다.\n\n' +
        '• 매물대(VP) 가치영역 경계(VAH/VAL): +2.0 ~ +3.4%p. POC는 첫 터치 정지(+4.2%p) 역할.\n' +
        '• 오더블록(OB) · 현재 스윙 0.705/0.786: +2 ~ +6%p.\n' +
        '• 채널 · 일반 S/R: 차이 없음(±1%p 이내).\n' +
        '• 전일/전주 고·저가(PDH/PDL/PWH/PWL): −3.5 ~ −5.1%p. 반등 벽이 아니라 손절이 모여 스윕(페이크 돌파)이 자주 나오는 유동성 기준선입니다.\n\n' +
        '실전 팁: 메인 차트에 가로선 지표를 겹치지 마세요. 매물대(VP) 1개 또는 직접 그은 큰 시간봉 수평선 2~3개가 가장 선명합니다.'
    ],
    ['profiles', '프로필', '프로필 profile 저장 미니멀 기본 고급 스윙 단타 유동성',
        '기본 · 고급 2단 프로필\n\n' +
        '지표 › 지표 프로필에서 상황에 따라 1탭 전환할 수 있습니다.\n\n' +
        '• 기본 (평소 · 자동 레벨 · 배터리 최소): EMA 20·50·200 + Volume + Key Levels(PWH/PDH) + VP(좌) + Liq Map(우) + Exhaustion / 하단 1창: CVD·OI·RSI. 앱을 열자마자 100% 과거 기록이 채워지며 실시간 WS 소모가 없습니다.\n' +
        '• 고급 (단타 · 유동성 진입/손절): 기본 전부 + VWAP + DO + 왼쪽 구조(VP · Liq Map 핵심 6개) + 오른쪽 단타(Orderbook Depth) / 하단 1창: CVD·OI·RSI. (Heatmap · Liquidations · DOM · Footprint · Multi-Exchange는 배터리 절약과 화면 시인성을 위해 기본 꺼짐 — 필요 시 1탭 ON.)\n\n' +
        '풋프린트와 거래소 합산은 배터리·트래픽 소모가 커서 1~15분봉 진입 직전에만 수동으로 켜는 것을 권합니다.'
    ],
    ['alerts', '알람 가이드', '알람 alert 등급 신뢰도 btc eth',
        '알람 실측 가이드 (수수료 0.1% 차감)\n\n' +
        '• 기본 프로필은 BTC 단독 7개입니다. 183일 실측에서 BTC 알람의 62~75%가 ETH와 동시에 울렸고, ETH 단독 5m/15m 알람은 대부분 노이즈(마이너스)였습니다.\n' +
        '• 5m 거래량 3배 + 몸통 0.4%(봉 마감): 방향 신호가 아니라 "지금 변동이 커진다" 호출기(다음 15분 상위 10% 변동 확률 BTC 64%).\n' +
        '• 15m 저점 소진(EXH): 단기 투매 흡수 참고(꼬리 50~75% 되돌림 확인).\n' +
        '• 4h·12h·1d 검증 신호: 매수 폭발 돌파(+1 ATR 58~67%), 12h/1d EXH 저점 소진 + RSI<35(+1 ATR 59~64%), 4h/1d EMA200 순방향 돌파, 1d RSI 히든 다이버전스.\n\n' +
        '배터리: 화면 켜짐 시 봉 마감 체크는 소량 REST 1회(0.2초)로 하루 0.3% 미만이며, 화면 꺼짐 시 15분 묶음 처리됩니다.'
    ],
    ['combos', '추세 · 페이크', '조합 돌파 휩소 스윕 sfp 페이크 ema200 바닥',
        '추세 · 역추세 · 페이크(스윕) 7년 실측 법칙\n\n' +
        '1. 페이크(스윕) 역매매도 큰 추세(EMA 200) 방향으로만\n' +
        '• 1h 단순 스윕(SFP)은 BTC · ETH 7년 실측에서 수수료 빼면 0 근처이거나 마이너스.\n' +
        '• 상승장(EMA200 위): 고점 스윕 숏은 4h · 12h · 1d 모두 손실. 거래량 2배 동반 돌파 롱이 4h +1.1 ~ +2.0%(+1 ATR 56~60%)로 가장 꾸준. 같은 구간 저점 스윕 롱도 4h +0.8%라, 엣지 대부분은 스윕보다 상승 추세 자체에서 옵니다.\n' +
        '• 하락장(EMA200 아래): 고점 스윕 숏은 4h에서 BTC · ETH 모두 플러스(+0.25 ~ +0.72%)지만 후반기에 약해졌어요. 12h · 1d는 표본이 30~70개로 적고 ETH는 거의 0이라 참고만.\n' +
        '• 하락장 유일한 검증 역추세 롱: 12h/1d EXH 저점 소진 + RSI<35.\n\n' +
        '2. 진짜 돌파 vs 페이크 3초 감별 (Price × OI × CVD)\n' +
        '• 진짜 추세: 가격 돌파 + OI 증가(신규 유입) + 선물·현물 CVD 동반 상승.\n' +
        '• 페이크/끝물: 가격 돌파 + OI 감소(숏커버링) 또는 선물만 상승·현물 하락 + 펀딩비 과열.'
    ],
    ['turns', '지표 정리', '변곡점 피셔 fisher rsi cvd 현물 oi 거래량 펀딩비 봉통계 줄이기',
        '남길 지표 vs 뺄 지표 (6년 실측)\n\n' +
        '• 남길 핵심: EMA 20·200(국면) + 거래량 + 매물대(VP) + 선물·현물 CVD + OI + 청산 + RSI 14(4h 다이버전스 +5~7%p, 펀딩 극단 +5~7%p).\n' +
        '• 빼도 되는 지표:\n' +
        '  - 거래소 합산 · 풋프린트 · 히트맵: 4시간봉에서는 무의미하며 배터리 소모가 큼. 1~15분봉 진입 직전에만 선택 사용.\n\n' +
        '모든 통계는 과거 데이터 참고용이며 투자 조언이 아닙니다.'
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
            tabs.className = 'dtabs scroll';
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

