// Explanations shown on the "설명" tab (the last tab) of each indicator's settings sheet: what it measures, how to read it,
// typical settings and the usual traps. Built-in indicators are keyed like their settings (CF.HELP), Pine library
// scripts by id (window.PINE_HELP). Not trading advice: no indicator has a reliable hit rate on its own.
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
set('vwap', 'VWAP (거래량 가중 평균가)\n\n기준 시점(기본 UTC 0시)부터 거래된 평균 단가입니다. 당일 매수·매도 우위와 단타 기준선으로 씁니다.');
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

window.PINE_HELP = Object.assign(window.PINE_HELP || {}, {
    ichimoku: '일목균형표\n\n무엇: 전환선(9) · 기준선(26) · 선행스팬 A/B(구름) · 후행스팬으로 추세, 지지 · 저항, 모멘텀을 한 번에 보는 지표입니다.\n\n읽는 법\n• 가격이 구름 위: 상승 우위, 구름 안: 방향 불분명, 아래: 하락 우위.\n• 구름이 두꺼우면 강한 지지 · 저항, 얇으면 쉽게 뚫립니다.\n• 전환선이 기준선을 위로 뚫으면 매수 신호(구름 위에서일 때 더 신뢰).\n\n주의: 원래 일봉(주 6일 시장)용 숫자입니다. 24시간 도는 코인은 9 · 26 · 52 그대로 써도 무방합니다.',
    pivots_std: '피벗 포인트\n\n무엇: 전 기간(일 · 주 · 월)의 고가 · 저가 · 종가로 계산한 당일 지지(S) · 저항(R) 가격입니다.\n\n읽는 법: P(중심) 위면 강세, 아래면 약세. R1 · S1은 가장 자주 반응하고 R2 · R3는 강한 추세에서만 닿습니다. 표준 · 피보나치 · 카마릴라 중 카마릴라는 좁은 구간 단타용입니다.',
    emacross: 'EMA 크로스 신호\n\n무엇: 빠른 EMA(9)가 느린 EMA(21)를 위로 뚫으면 ▲(골든), 아래로 뚫으면 ▼(데드)를 표시합니다.\n\n주의: 횡보장에서 신호가 연달아 나오는 전형적인 후행 지표입니다. 큰 시간봉의 추세 방향과 같은 신호만 골라 쓰면 잡음이 줄어요.',
    psar: '파라볼릭 SAR\n\n무엇: 추세를 따라 가격 아래(상승) 또는 위(하락)에 붙는 점입니다. 점이 가격 반대편으로 넘어가면 추세 전환입니다.\n\n주의: 추세장 전용입니다. 횡보에서는 계속 뒤집혀 손실이 납니다. 손절 위치(트레일링 스탑)로 쓰기 좋아요.',
    hma: '헐 이동평균 (HMA)\n\n무엇: 지연을 크게 줄인 이동평균입니다. 기울기에 따라 초록(상승) / 빨강(하락)으로 칠합니다.\n\n읽는 법: 색이 바뀌는 곳이 추세 전환 후보. 일반 이평보다 빠른 대신 가짜 전환도 많습니다.',
    vwma: '거래량 가중 이동평균 (VWMA)\n\n무엇: 거래량이 큰 봉에 더 무게를 둔 평균입니다.\n\n읽는 법: 일반 이평(SMA)보다 위에 있으면 상승이 거래량의 뒷받침을 받는 것, 아래면 하락에 거래량이 실린 것입니다.',
    keltner: '켈트너 채널\n\n무엇: EMA ± ATR 배수로 만든 채널입니다. 볼린저가 표준편차를 쓴다면 켈트너는 평균 변동폭을 씁니다.\n\n읽는 법: 종가가 채널 밖에서 마감하면 강한 추세의 시작일 수 있습니다. 볼린저가 켈트너 안으로 들어오면 변동성 압축(스퀴즈 모멘텀 지표 참고).',
    donchian: '돈치안 채널\n\n무엇: 최근 N봉의 최고가 · 최저가로 만든 채널입니다. 터틀 트레이더의 돌파 매매 기준(20봉, 55봉)으로 유명합니다.\n\n읽는 법: 상단 돌파는 상승 추세 시작 후보, 하단 이탈은 하락 후보. 거래량이 따라올 때만 믿으세요(알람의 "고점 · 저점 돌파"와 같은 기준).',
    pivots: '피벗 고점 · 저점\n\n무엇: 좌우 N봉보다 높은(낮은) 봉에 ▼(▲)를 찍어 스윙 고점 · 저점을 보여줍니다.\n\n주의: 오른쪽 N봉이 지나야 확정되므로 N봉 늦게 표시됩니다(실시간 예측이 아님). 지지 · 저항 선을 그을 자리를 찾는 용도예요.',
    stochrsi: '스토캐스틱 RSI\n\n무엇: RSI에 스토캐스틱을 한 번 더 적용해 RSI보다 훨씬 민감하게 과매수 · 과매도를 잡습니다.\n\n읽는 법: 80 위 과매수, 20 아래 과매도. K가 D를 20 아래에서 뚫으면 매수 후보, 80 위에서 아래로 뚫으면 매도 후보. 너무 민감해서 추세 필터(이평 방향)와 같이 써야 합니다.',
    stoch: '스토캐스틱\n\n무엇: 현재 종가가 최근 N봉 고저 범위의 어디쯤인지(0~100)입니다.\n\n읽는 법: 80 위 과매수, 20 아래 과매도. %K가 %D를 뚫을 때를 신호로 씁니다. 강한 추세에서는 과매수 · 과매도에 오래 머무릅니다.',
    cci: 'CCI\n\n무엇: 가격이 평균에서 얼마나 벗어났는지를 나타냅니다.\n\n읽는 법: +100 위는 강세 · 과열, −100 아래는 약세 · 과매도. ±100을 안쪽으로 되돌아올 때를 반전 신호로 쓰는 사람도, 바깥으로 나갈 때를 추세 시작으로 쓰는 사람도 있습니다.',
    wpr: '윌리엄스 %R\n\n무엇: 스토캐스틱을 뒤집은 지표입니다(0 ~ −100). −20 위 과매수, −80 아래 과매도.\n\n주의: 다른 오실레이터와 마찬가지로 강한 추세에서는 한쪽에 달라붙습니다.',
    ao: '어썸 오실레이터 (AO)\n\n무엇: 5봉과 34봉 중간값 이평의 차이를 히스토그램으로 나타낸 모멘텀 지표입니다.\n\n읽는 법: 0선 위/아래로 추세 방향, 막대 색(초록 = 직전보다 커짐)으로 모멘텀 가속 · 둔화. 0선 아래에서 막대 두 개가 연속 상승하면 약한 반등 신호(쌍봉 / 접시 패턴 등)로 봅니다.',
    roc: '변화율 (ROC)\n\n무엇: N봉 전보다 가격이 몇 % 변했는지입니다.\n\n읽는 법: 0 위 = 상승 모멘텀. 극단 값은 과열이지만 추세에서는 극단 값이 계속 나옵니다. 가격과 ROC의 다이버전스를 찾는 데 쓰입니다.',
    squeeze: '스퀴즈 모멘텀 (LazyBear)\n\n무엇: 볼린저 밴드가 켈트너 채널 안으로 좁아지는 "압축" 구간(노란 점)을 찾고, 압축이 풀릴 때 모멘텀 방향을 막대로 보여줍니다.\n\n읽는 법: 점이 노랗게 이어지다 꺼지는 순간 + 막대가 0 위(초록)면 상방 확장, 0 아래(빨강)면 하방 확장 후보입니다. 방향 판단은 막대 몫이고 점은 "곧 움직인다"는 경고일 뿐입니다.',
    adx: 'DMI / ADX\n\n무엇: +DI / −DI는 상승 · 하락 압력, ADX는 추세의 "강도"(방향 무관)입니다.\n\n읽는 법: ADX 25 위면 추세장, 20 아래면 횡보장. +DI가 −DI 위면 상승 우위. 횡보장에서는 추세 추종 지표(이평 교차, 슈퍼트렌드)를 끄고 평균회귀 지표를 쓰는 식으로 구분하는 데 좋습니다.',
    aroon: '아룬\n\n무엇: 최근 고점 · 저점이 얼마나 최근에 나왔는지(0~100)로 추세의 시작과 끝을 봅니다.\n\n읽는 법: 아룬 업이 70 위, 다운이 30 아래면 상승 추세. 둘이 모두 낮으면 횡보입니다.',
    atr: 'ATR (평균 진폭)\n\n무엇: 최근 N봉의 평균 변동폭입니다. 방향이 아니라 "얼마나 움직이는가"를 나타냅니다.\n\n쓰임: 손절 폭(진입가 − 1.5~3 × ATR), 포지션 크기 조절. ATR이 올라가면 변동성 확대, 내려가면 축소입니다.',
    zscore: 'Z-스코어\n\n무엇: 현재 가격이 최근 N봉 평균에서 표준편차 몇 배 떨어져 있는지입니다.\n\n읽는 법: ±2를 넘으면 통계적으로 드문 이탈(평균 회귀 후보). 추세장에서는 ±2 밖에 오래 머뭅니다.',
    obv: 'OBV\n\n무엇: 상승 봉의 거래량은 더하고 하락 봉의 거래량은 빼서 누적한 값입니다.\n\n읽는 법: 가격보다 OBV가 먼저 신고가를 내면 매집, 가격만 신고가이고 OBV가 못 따라가면 약한 상승(다이버전스)입니다.',
    mfi: 'MFI (자금 흐름 지수)\n\n무엇: 거래량을 반영한 RSI입니다.\n\n읽는 법: 80 위 과매수, 20 아래 과매도. 가격은 신저점인데 MFI가 올라가면 상승 다이버전스입니다.',
    cmf: '차이킨 머니 플로우 (CMF)\n\n무엇: 봉의 종가가 고저 범위의 위쪽에 마감할수록 매수 압력으로 보고 거래량을 곱해 합산한 지표입니다(−1 ~ +1).\n\n읽는 법: 0 위 = 매집(매수 압력), 0 아래 = 분산(매도 압력). +0.1 / −0.1을 넘으면 의미 있는 압력으로 봅니다.',
    rvol: '상대 거래량 (RVOL)\n\n무엇: 지금 봉의 거래량이 직전 N봉(기본 20) 평균의 몇 배인지입니다. 알람의 "거래량 급증"과 같은 계산이라, 알람 기준을 정할 때 이 지표로 과거 신호를 먼저 눈으로 확인해 보세요.\n\n읽는 법: 막대가 기준선(기본 3배)을 넘으면 색이 칠해집니다(초록 = 양봉, 빨강 = 음봉). 가격이 저항 · 지지를 뚫는 봉에서 RVOL이 높으면 진짜 돌파일 가능성이 높고, 거래량만 크고 가격이 안 움직이면 흡수(반전 전조)일 수 있습니다.\n\n참고: 15분봉 BTC 기준 3배는 하루 4~5번, 5배는 1~2번 나옵니다. 거래량은 미국 장 시작(UTC 12~14시)에 몰립니다.',
    wavetrend: '웨이브트렌드 오실레이터 (LazyBear)\n\n무엇: 가격이 채널 평균에서 얼마나 벗어났는지를 두 번 평활한 모멘텀 지표로, 크립토 트레이더들이 마켓 사이퍼류 지표의 핵심으로 많이 씁니다.\n\n읽는 법\n• WT1이 WT2를 위로 뚫음 + 과매도(−60 아래)에서 → 초록 점(매수 후보). 반대로 +60 위에서 아래로 뚫으면 빨강 점(매도 후보).\n• 0선 위 / 아래로 모멘텀 방향을 봅니다.\n\n주의: 강한 추세에서는 과매수 · 과매도에 오래 머뭅니다. 점은 "후보"이고, 큰 시간봉 추세와 같은 방향의 신호만 고르면 정확도가 올라갑니다.',
    bbpb: '볼린저 %B\n\n무엇: 가격이 볼린저 밴드 안 어디에 있는지를 0(하단)~1(상단)로 나타냅니다. 밴드 밖이면 0 아래 / 1 위.\n\n읽는 법: 1 위에서 마감 = 강한 상승(또는 과열), 0 아래 = 강한 하락(또는 과매도). 0.5(중심선) 위에서 머물면 상승 우위. 가격과 %B의 다이버전스(가격은 신고가, %B는 낮아짐)는 힘 약화 신호로 씁니다.',
    bbw: '볼린저 밴드폭\n\n무엇: (상단 − 하단) / 중심선 × 100. 변동성의 크기 자체를 봅니다.\n\n읽는 법: 노란 선(최근 최저)에 가까워지면 변동성이 극도로 줄어든 압축 상태 → 곧 큰 움직임이 나오기 쉽습니다(방향은 알 수 없음). 매우 넓어진 뒤에는 변동성이 다시 줄어드는 경향이 있습니다.',
    chop: '초피니스 지수 (CHOP)\n\n무엇: 시장이 추세장인지 횡보장인지(방향이 아니라 "성격")를 0~100으로 나타냅니다.\n\n읽는 법: 61.8 위 = 횡보(추세 추종 지표를 쉬세요), 38.2 아래 = 뚜렷한 추세. 횡보가 오래 이어진 뒤 CHOP이 급락하며 가격이 구간을 벗어나면 추세 시작 후보입니다.',
    utbot: 'UT Bot (ATR 추적 손절)\n\n무엇: ATR에 민감도 배수를 곱한 거리로 가격을 쫓아오는 추적선입니다. 가격이 선을 위로 뚫으면 B(매수), 아래로 뚫으면 S(매도)를 표시합니다. 트레이딩뷰에서 가장 많이 쓰이는 공개 스크립트 중 하나를 같은 방식으로 구현했습니다.\n\n설정 팁: 민감도 1 + ATR 10이 기본입니다. 신호가 너무 많으면 민감도를 2~3으로, 느리면 낮추세요. 1시간봉 이상에서 쓰는 걸 권합니다.\n\n주의: 횡보장에서 신호가 연달아 뒤집힙니다. CHOP 지표로 횡보를 걸러내면 도움이 됩니다.',
    rsidiv: 'RSI 다이버전스\n\n무엇: 가격과 RSI 방향이 어긋나는 피벗을 표시합니다(좌 5봉 · 우 3봉 확정).\n\n주의: 오른쪽 3봉 뒤 확정되므로 지연이 있으며, 15분~1시간봉 단독 역추세보다 4시간·일봉 기준에서 신뢰도가 높습니다.'
});

var GUIDE_TABS = [
    ['levels', '지지 · 저항', 'ob order block 오더블록 fvg 피보나치 fib poc 매물대 레벨 전일 전주 시가 백테스트 순위',
        '지지 · 저항, 8년 실측 요약\n\n' +
        'BTC 2018~2026년(15m · 1h · 4h) 동일 거리 가짜 선 대비 첫 터치 반응(±1 ATR) 비교 결과입니다.\n\n' +
        '• 매물대(VP) 가치영역 경계(VAH/VAL): +2.0 ~ +3.4%p. POC는 첫 터치 정지(+4.2%p) 역할.\n' +
        '• 오더블록(OB) · 현재 스윙 0.705/0.786: +2 ~ +6%p.\n' +
        '• FVG · 채널 · 일반 S/R · 옵션 맥스페인: 차이 없음(±1%p 이내). 옵션 맥스페인 끌림은 204회 만기 실측 0.\n' +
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
        '  - 피셔(Fisher): RSI와 상관 0.77~0.79 중복, 단독 역추세 15m/1h/4h 전부 수수료 미달.\n' +
        '  - 봉 통계: 6년 실측 엣지 ±1%p 이내이며 CVD·OI·청산 창과 정보 중복.\n' +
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
    var pHelp = window.PINE_HELP || {}, pLib = window.PINE_LIB || [];
    var key = hKeys.length + ':' + Object.keys(pHelp).length + ':' + pLib.length;
    if (wikiCache && wikiCacheKey === key) return wikiCache;
    var out = GUIDE_TABS.map(function (t) { return wikiPrep({ id: 'g:' + t[0], title: t[1], kw: t[2], text: t[3], tab: t[0] }); });
    var seen = {};
    hKeys.forEach(function (k) {
        var text = String((CF.helpTextOf ? CF.helpTextOf(k) : H[k]) || ''), title = text.split('\n')[0];
        if (!title || seen[title]) return;
        seen[title] = 1; out.push(wikiPrep({ id: 'h:' + k, title: title, kw: k, text: text }));
    });
    Object.keys(pHelp).forEach(function (k) {
        var text = String(pHelp[k] || ''), title = text.split('\n')[0];
        if (!title || seen[title]) return;
        seen[title] = 1; out.push(wikiPrep({ id: 'h:' + k, title: title, kw: k, text: text }));
    });
    pLib.forEach(function (l) {
        if (!l || !l.name || seen[l.name]) return;
        var text = l.help || pHelp[l.id] || (l.name + '\n\n' + (l.desc || ''));
        var title = text.split('\n')[0];
        if (!title || seen[title]) return;
        seen[title] = 1; out.push(wikiPrep({ id: 'h:' + l.id, title: title, kw: l.id + ' ' + (l.cat || ''), text: text }));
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

