// Explanations shown on the "설명" tab (the last tab) of each indicator's settings sheet: what it measures, how to read it,
// typical settings and the usual traps. Built-in indicators are keyed like their settings (CF.HELP), Pine library
// scripts by id (window.PINE_HELP). Not trading advice: no indicator has a reliable hit rate on its own.
(function () {
'use strict';
var CF = window.CF; if (!CF) return;
var H = CF.HELP;
function set(k, t) { if (!H[k]) H[k] = t; }

set('vol', '거래량\n\n무엇: 봉 하나 동안 거래된 수량입니다. 가격 움직임에 "힘이 실렸는지" 확인하는 가장 기본 도구예요.\n\n읽는 법\n• 돌파 · 이탈 봉의 거래량이 평소(이동평균선)보다 훨씬 크면 신뢰도가 올라갑니다.\n• 가격은 신고가인데 거래량이 줄면 힘이 빠지는 중일 수 있습니다.\n• 큰 거래량인데 몸통이 작으면 매수 · 매도가 부딪혀 흡수된 것(반전 전조)일 수 있어요.\n\n설정 팁: 거래량 이동평균(기본 20)을 켜고 "평균의 2배 · 3배"를 기준으로 삼는 분이 많습니다. 15분봉 BTC 기준 평균의 3배는 하루 4~5번, 5배는 1~2번 나옵니다. 거래량은 미국 장 시작(UTC 12~14시)에 몰려서 그 시간대엔 자주 튑니다.');
set('ma', '이동평균선 (MA)\n\n무엇: 최근 N개 봉 종가의 단순 평균입니다. 추세의 방향과 지지 · 저항 후보를 보여줍니다.\n\n읽는 법\n• 가격이 선 위에 있고 선이 위를 향하면 상승 추세, 반대면 하락 추세.\n• 짧은 선이 긴 선을 위로 뚫으면 골든 크로스, 아래로 뚫으면 데드 크로스. 횡보장에서는 가짜 신호가 많습니다.\n• 많이 쓰는 기간: 20(단기) · 50(중기) · 100 · 200(장기). 200일선은 시장 전체가 의식하는 기준선입니다.\n\n주의: 후행 지표라 신호가 늦습니다. 추세가 분명한 시간봉(1시간 이상)에서 더 믿을 만합니다.');
set('ema', '지수이동평균선 (EMA)\n\n무엇: 최근 봉에 더 큰 가중치를 두는 평균입니다. SMA보다 가격을 빨리 따라가요.\n\n읽는 법: 사용법은 이동평균선과 같고, 반응이 빨라 단기 눌림 · 추세 추종(9 · 21 · 50 · 200)에 많이 씁니다. 대신 흔들림에 속는 일도 늘어요.\n\n주의: 횡보 구간에서 가격이 선을 계속 넘나들면 신호를 무시하세요.');
set('boll', '볼린저 밴드\n\n무엇: 이동평균(중심선)에서 표준편차 N배만큼 떨어진 위 · 아래 선입니다. 기본값은 20봉, 2배.\n\n읽는 법\n• 밴드가 좁아지면(스퀴즈) 변동성이 줄어든 상태 → 곧 큰 움직임이 나오기 쉽습니다. 방향은 알려주지 않아요.\n• 상단 근처 = 상대적으로 비쌈, 하단 근처 = 상대적으로 쌈. 횡보장에서는 되돌림, 추세장에서는 밴드를 타고 계속 가는 "밴드 워크"가 나옵니다.\n• 종가가 밴드 밖에서 마감한다고 곧바로 반전이 아닙니다. 추세가 강하면 밖에서 여러 번 마감해요.\n\n설정 팁: 20 · 2가 표준. 변동이 큰 코인은 2.5배도 씁니다.');
set('vp', '매물대 (볼륨 프로파일)\n\n무엇: 시간이 아니라 "가격대"별로 이미 거래된 양을 쌓은 가로 막대입니다. 지나간 거래의 기록이라, 지금 걸려 있는 주문(호가 벽)과는 다릅니다.\n\n읽는 법\n• POC: 가장 많이 거래된 가격. 자석처럼 가격이 되돌아오는 경향이 있어요.\n• 가치 영역(VA): 거래량의 70%가 몰린 구간. 가격이 VA 밖에 있다가 안으로 돌아오면 반대편 끝까지 가는 경우가 많습니다.\n• 막대가 짧은 구간(거래 공백)은 가격이 빠르게 지나가는 경향이 있습니다.\n\n주의: 계산 구간(화면 / 전체)에 따라 모양이 달라집니다. 풋프린트가 켜져 있으면 실제 체결가를 쓰고, 아니면 봉 범위에 거래량을 고르게 나눈 추정치예요.');
set('rsi', 'RSI (상대강도지수)\n\n무엇: 최근 N봉(기본 14)의 상승·하락 힘 비율(0~100).\n\n핵심\n• 단순 30/70 역추세는 강한 추세에서 손실이 큽니다.\n• 6년 실측 기준 4시간봉 다이버전스(+5~7%p)와 소진/돌파 필터(RSI<35, >70) 용도가 가장 효과적입니다.\n• 캔들에 겹치지 말고 별도 하단창에 두는 것을 권장합니다.');
set('macd', 'MACD\n\n무엇: 빠른 EMA(12)와 느린 EMA(26)의 차이(MACD선)와 그 평균(시그널, 9), 둘의 차이(히스토그램)입니다.\n\n읽는 법\n• MACD선이 시그널을 위로 뚫으면 상승 모멘텀, 아래로 뚫으면 하락 모멘텀.\n• 0선 위 = 상승 추세 우위, 아래 = 하락 우위. 0선 돌파는 시그널 교차보다 느리지만 더 믿을 만합니다.\n• 히스토그램이 줄어들기 시작하면 모멘텀 둔화(교차 전에 미리 보임).\n\n주의: 15분봉 같은 짧은 봉에서는 하루 수 번 교차해 잡음이 많습니다. 1시간봉 이상을 권해요.');
set('vwap', 'VWAP (거래량 가중 평균가)\n\n무엇: 기준 시점부터 거래된 물량의 평균 단가입니다. 기관 · 알고리즘이 기준선으로 많이 씁니다.\n\n읽는 법\n• 가격이 VWAP 위: 그 시점 이후 산 사람들이 평균적으로 이익 → 매수 우위. 아래: 매도 우위.\n• VWAP는 당일 지지 · 저항으로 자주 반응합니다. 표준편차 밴드는 과열 구간 후보예요.\n\n설정 팁: 매일(UTC 0시) 초기화가 기본입니다. 주 · 월 단위는 더 큰 흐름의 평균 단가로 봅니다.');
set('st', '슈퍼트렌드\n\n무엇: ATR(평균 변동폭)만큼 가격에서 떨어져 따라오는 추적선입니다. 종가가 선을 넘으면 추세가 바뀐 것으로 봅니다. 기본 ATR 10, 배수 3.\n\n읽는 법: 선이 가격 아래(초록) = 상승 추세, 위(빨강) = 하락 추세. 선 자체가 손절 기준으로도 쓰입니다.\n\n주의: 횡보장에서 신호가 자주 뒤집혀 손실이 납니다. 배수를 키우거나 기간을 늘리면 신호가 줄고 느려져요.');
set('cvd', 'CVD · 델타\n\n무엇: 시장가 매수 체결량 − 시장가 매도 체결량을 누적한 값입니다. 거래소가 기록한 체결 방향을 그대로 써서 추정치가 아닙니다.\n\n읽는 법\n• 가격 상승 + CVD 상승: 실제 매수 체결이 받쳐 주는 건강한 상승.\n• 가격 상승 + CVD 하락(다이버전스): 지정가 매도에 막히며 오르는 중 → 약한 상승.\n• 선물 CVD만 오르고 현물 CVD가 안 오르면 레버리지 주도(되돌림 위험), 둘 다 오르면 실수요 주도.\n\n주의: 바이낸스 체결만 반영합니다(다른 거래소 합산은 풋프린트 옵션).');
set('oi', '미결제약정 (OI)\n\n무엇: 아직 청산되지 않고 열려 있는 선물 계약의 총량입니다.\n\n읽는 법\n• 가격↑ + OI↑: 새 롱이 들어오며 오르는 중(추세 강화, 과열 주의).\n• 가격↑ + OI↓: 숏이 청산되며 오르는 중(숏 스퀴즈, 힘이 오래가지 않는 편).\n• 가격↓ + OI↑: 새 숏이 들어옴(하락 강화).\n• 가격↓ + OI↓: 롱이 청산되며 내리는 중(패닉 매도, 바닥 근처일 수 있음).\n• OI가 급증한 뒤 급감하면 대량 청산이 있었다는 뜻입니다.');
set('liq', '실시간 청산\n\n무엇: 실제로 강제 청산된 포지션을 버블로 보여줍니다. 빨강 = 롱 청산, 초록 = 숏 청산. 예상 청산맵(계산한 추정)과 달리 거래소가 보낸 실제 데이터입니다.\n\n읽는 법: 큰 청산 뭉치는 가격이 급하게 움직인 흔적입니다. 롱 청산이 연달아 터진 뒤 잦아들면 패닉 매도가 끝나가는 경우가 많습니다.\n\n버블: 캔들 뒤에 그려지고, 화면에 보이는 것 중 큰 것부터 정해진 개수만 나옵니다. 작을수록 연하고, 기본은 봉 30개가 지나면 서서히 사라집니다.');
set('trades', '대형 체결\n\n무엇: 한 번에 큰 금액으로 들어온 시장가 주문만 버블로 표시합니다. 초록 = 시장가 매수, 빨강 = 시장가 매도.\n\n읽는 법: 같은 가격대에서 큰 체결이 반복되면 큰손이 물량을 처리 중이라는 힌트입니다. 기준 금액은 코인마다 달라 "자동"(상위 0.1%, BTC 약 $90만 · 시간당 약 40개)이 편합니다. 더 많이 보려면 "자동 · 많이"(상위 0.5%, 시간당 약 220개).\n\n언제: 차트가 화면에 있는 동안만 받습니다. 차트를 열면 직전 30초~1분치를 채우고, 앱이나 차트를 닫은 동안의 체결은 없습니다.\n\n버블: 캔들 뒤에 그려지고, 큰 것부터 정해진 개수만 나옵니다. 작을수록 연하고, 기본은 봉 30개가 지나면 서서히 사라집니다(봉마다 합산일 때도).\n\n실익: 바이낸스 7일치로 보면 어떤 크기도 수수료 뒤 따라 오르내리지 않았습니다. 매매 신호보다 "지금 큰손이 움직이는지" 보는 용도입니다.');
set('depth', '호가 벽\n\n무엇: 지금 호가창에 걸려 있는(아직 체결 안 된) 매수 · 매도 주문입니다. 가격 아래 초록 = 매수 대기, 위 빨강 = 매도 대기.\n\n막대가 두 가지인 이유\n• 연한 막대: 가격 줄마다 걸린 주문 전체 양(호가창 그대로)\n• 진한 굵은 막대: 그중 유난히 큰 묶음 = 벽. 1.2초 이상 버틴 것만 표시하고, 가장 큰 벽은 더 굵게.\n\n다른 것과 차이: 매물대는 이미 거래된 양, 호가 히트맵은 이 호가를 시간에 따라 기록한 것입니다.\n\n주의: 체결 직전에 빼 버리는 가짜 벽(스푸핑)도 많습니다. 오래 버티고 체결로 줄어드는 벽만 의미가 있어요.');
set('heat', '호가 히트맵\n\n무엇: 호가 벽을 시간에 따라 기록한 그림입니다. 캔들 뒤 배경에 색 띠로 남아, 큰 주문이 언제부터 있었고 언제 빠졌는지 보여줍니다. 밝을수록 물량이 많았던 가격입니다.\n\n읽는 법: 가격이 밝은 띠 쪽으로 끌려가거나 그 앞에서 멈추는 일이 많습니다. 띠가 끊기면 주문이 취소된 것입니다.\n\n범위: ⚙에서 현재가 ±2 · 5 · 10%를 고를 수 있습니다. 거래소가 지난 호가를 주지 않아 차트를 켜 둔 동안만 기록됩니다.');
set('bidask', '최우선 호가선 (Bid / Ask)\n\n무엇: 지금 가장 좋은 매수 호가(Bid)와 매도 호가(Ask) 선, 그 사이 간격(스프레드)입니다.\n\n읽는 법: 스프레드가 갑자기 벌어지면 유동성이 얇아졌다는 뜻이라 급변동 직전에 자주 보입니다.');
set('liqmap', '예상 청산맵\n\n무엇: OI(미결제약정) 변화와 흔한 레버리지를 가정해 "어느 가격에 청산이 몰려 있을까"를 계산한 추정입니다. 실제 청산(실시간 청산 버블)과 달리 거래소 데이터가 아닙니다. 주황 얇은 줄로 표시합니다.\n\n읽는 법: 청산이 몰린 가격은 가격이 끌려가는 자석이 되곤 합니다. 같은 가격에 호가 벽도 있으면 더 눈여겨볼 자리입니다.');
set('fund', '펀딩비\n\n무엇: 무기한 선물 가격을 현물에 맞추기 위해 롱과 숏이 서로 주고받는 비용입니다(보통 8시간마다).\n\n읽는 법\n• 양수가 크다: 롱이 몰려 있고 과열 → 롱 청산(급락) 위험.\n• 음수가 크다: 숏이 몰려 있음 → 숏 스퀴즈(급등) 가능성.\n• 가격이 오르는데 펀딩이 낮게 유지되면 건강한 상승, 펀딩이 급등하며 오르면 과열로 봅니다.\n\n주의: 극단 값은 "반전 신호"라기보다 "한쪽에 쏠려 있다"는 경고입니다. 쏠림은 더 오래 이어질 수 있어요.');
set('lsr', '롱숏 비율\n\n무엇: 바이낸스 선물에서 롱과 숏의 비율입니다. 전체 계정(개인 위주), 상위 트레이더 포지션(큰 계정), 테이커 매수 / 매도 체결 세 가지를 보여줍니다.\n\n읽는 법: 1보다 크면 롱이 많습니다. 개인 롱숏이 한쪽으로 크게 쏠리면 반대로 움직이는 일이 잦아서(역지표), 상위 트레이더와 갈릴 때 주목합니다. 최근 30일만 제공됩니다.');
set('fp', '풋프린트\n\n무엇: 봉 안에서 가격별로 매수 · 매도 체결량을 나눠 보여줍니다.\n\n읽는 법\n• 불균형: 매수 칸이 한 칸 아래 매도 칸의 3배(기본 300%) 이상이면 공격적 매매의 흔적으로 색을 칠합니다. 3칸 이상 이어지면 더 강한 신호.\n• POC: 그 봉에서 가장 많이 체결된 가격.\n• 봉 꼬리 끝에서 체결이 거의 없으면 "소진"으로 반전 신호, 꼬리에서 큰 흡수가 있으면 지지 · 저항이 확인된 것입니다.\n\n주의: 켤 때 최근 1~12시간치 체결을 불러와 채우고(폰에 48시간 보관), 그보다 오래된 봉은 일반 캔들로 남습니다.');
set('dom', '호가 · 체결 패널 (DOM)\n\n무엇: 호가 사다리와 실시간 체결 목록입니다. 가격별 대기 물량과 지금 체결되는 흐름을 한눈에 봅니다.\n\n읽는 법: 한쪽 호가가 두꺼워도 체결이 한쪽으로만 몰리면 벽이 뚫리는 중입니다. 빠르게 사라지는 큰 호가는 가짜 벽일 수 있습니다.\n\n빠른 갱신(0.1초)은 호가를 더 자주 받아 배터리를 조금 더 씁니다. 패널 너비는 패널 왼쪽 가장자리를 끌어서도 바꿀 수 있어요.');
set('xex', '거래소 합산\n\n무엇: Bybit · OKX · Hyperliquid · Bitfinex의 같은 코인 무기한 선물 체결을 바이낸스 CVD · 델타, 풋프린트 · 체결 목록에 더합니다. 다른 거래소의 과거 체결은 받아 오지 않아서, 켜 둔 동안 받은 체결부터 합산되고 폰에 48시간 보관됩니다(CVD 범례의 "합산" 표시).\n\n왜: 바이낸스 한 곳은 전체 선물 거래의 일부일 뿐이라, 합산하면 CVD · 풋프린트 불균형이 더 실제에 가까워집니다. Bybit · OKX · Hyperliquid는 규모가 커서 기본으로 켜 두는 걸 권하고, Bitfinex는 선물 규모가 작아 기본 꺼짐입니다(큰손 포지션은 "비트파이넥스 롱 · 숏" 지표에서 따로 봅니다).');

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
        '• 기본 (평소 · 자동 S/R · 배터리 최소): EMA 20·200 + 거래량 + 주요 레벨(전일/전주 고저) + 매물대(옅게) + 예상 청산맵(위/아래 균형 6개) + 소진 점 / 하단: CVD·OI·청산, RSI. 직접 선을 긋지 않아도 핵심 지지·저항과 청산 자석이 자동으로 보입니다.\n' +
        '• 고급 (유동성 · 진입/손절 정밀 체크): 기본 전부 + VWAP + 호가 벽(위/아래 균형 6개) + 호가 히트맵(약한 노이즈 25% 제거) + 우측 호가·체결 패널(접으면 0px, 상단 아이콘 토글).\n\n' +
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
        '• 15m · 1h 단순 스윕(SFP)은 7년 실측 전부 마이너스(−0.05 ~ −0.31%).\n' +
        '• 상승장(4h·12h·1d EMA200 위): 거래량 2배 동반 돌파 롱(+0.75 ~ +3.97%, +1 ATR 52~58%)과 12h 저점 스윕 롱(+0.27%)이 유효. 고점 스윕 숏은 손실(−0.55 ~ −1.65%).\n' +
        '• 하락장(4h·12h·1d EMA200 아래): 직전 고점을 살짝 뚫고 다시 안으로 마감하는 고점 스윕(SFP) 숏이 4h(+0.55%) · 12h(+0.44%) · 1d(+1.70%, +1 ATR 56~58%) 전·후반기 모두 통과.\n' +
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

