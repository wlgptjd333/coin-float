<h1 align="center">CoinFloat</h1>

<p align="center"><b>다른 앱을 쓰면서도, 시세는 그대로.</b></p>

<p align="center">
화면 위에 투명한 숫자로 떠 있는 코인 시세와, 손안에 들어오는 고급 차트.<br>
Android 앱과 웹에서 같은 차트를 씁니다.
</p>

<p align="center">
<a href="https://github.com/wlgptjd333/coin-float/releases/latest"><b>Android 앱 받기</b></a>
&nbsp;&nbsp;·&nbsp;&nbsp;
<a href="https://coinfloat.byhyesung.com/"><b>웹에서 차트 열기</b></a>
</p>

<p align="center">
<a href="https://github.com/wlgptjd333/coin-float/releases/latest"><img alt="version" src="https://img.shields.io/github/v/release/wlgptjd333/coin-float?style=flat-square&color=555&label=version"></a>
<img alt="Android 8.0+" src="https://img.shields.io/badge/Android-8.0%2B-555?style=flat-square">
<a href="LICENSE"><img alt="AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-555?style=flat-square"></a>
</p>

<p align="center">
<img src="web/screenshot-chart.jpg" width="300" alt="CoinFloat 차트: 캔들과 이동평균, 호가 히트맵, CVD, 미결제약정">
</p>

<p align="center"><sub>무료 · 광고 없음 · 거래소 계정과 API 키 필요 없음</sub></p>

<br>

## 화면 위의 시세

유튜브를 보거나 게임을 하는 동안에도 가격이 화면 위에 떠 있습니다.
배경 없는 숫자라 화면을 가리지 않고, 누르면 그 자리에서 작은 차트가 열립니다.

- 끌어서 원하는 곳에 두고, 글자 크기와 색을 고릅니다.
- 갱신 간격은 0.1초부터 60초까지 직접 정합니다. 길게 잡을수록 배터리와 데이터를 덜 씁니다.
- 화면이 꺼지거나 시세창을 숨기면 수신도 멈춥니다.

## 손안의 차트

[TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/) 위에 트레이더에게 필요한 것을 얹었습니다.

| | |
|---|---|
| **지표** | 이동평균 · 볼린저 · RSI · MACD · 매물대, 지표 라이브러리 59종, Pine Script® 붙여넣기 |
| **오더플로우** | CVD · 미결제약정 · 청산 · 호가 벽과 히트맵 · 풋프린트 |
| **거래소 합산** | Bybit · OKX · Hyperliquid · Bitfinex 체결을 더해 시장 전체 흐름을 봅니다 |
| **바이낸스 밖의 신호** | 코인베이스 프리미엄 · DVOL(옵션 내재 변동성) |
| **분석 도구** | 그리기 도구, 코인 비교, 시장 브리핑 |

시세는 Binance USDⓈ-M 선물을 중심으로 Hyperliquid(주식 · 원자재 포함)와 Variational 종목도 볼 수 있습니다.

## 앱을 닫아도 오는 알람

거래량 급증, 돌파, 다이버전스, 그어 둔 선 돌파, 지표 조건을 정해 두면 봉이 마감될 때 알려 줍니다.
원하면 봉이 끝나기 전, 조건이 맞는 순간에 바로 알려 줍니다.

## 앱과 웹, 하나의 설정

[웹](https://coinfloat.byhyesung.com/)에서도 같은 차트를 씁니다.
Google로 로그인하면 지표 · 작도 · 알람 · 관심 종목이 앱과 웹에서 맞춰집니다. 로그인은 선택입니다.

## 필요한 것만

- 거래소의 공개 시세만 씁니다. 주문 · 잔고 · 지갑 기능은 없습니다.
- 자체 서버가 없습니다. 동기화를 켰을 때만 설정이 Google Firebase에 저장됩니다. [개인정보 처리방침](PRIVACY.md)
- 차트가 보이는 동안, 기능을 켜 둔 동안에만 데이터를 받습니다.

<br>

## 시작하기

1. [최신 APK](https://github.com/wlgptjd333/coin-float/releases/latest)를 설치합니다.
2. **다른 앱 위에 표시**를 허용합니다. 시세창을 띄우는 데 필요합니다.
3. **알림**을 허용합니다(Android 13 이상). 알림에서 시세창을 숨기거나 끌 수 있고, 알람도 여기로 옵니다.

삼성 갤럭시에서 시세창이 멈추면 `설정 › 애플리케이션 › CoinFloat › 배터리 › 제한 없음`을 고릅니다.
Binance가 접속을 막는 지역(미국 등)에서는 시세를 받을 수 없습니다.

<br>

## 만든 방식

| | |
|---|---|
| **Android** | Kotlin · Jetpack Compose · 포그라운드 서비스 · WebSocket |
| **차트** | 빌드 단계 없는 JavaScript 한 벌을 앱(WebView)과 웹이 함께 씁니다 |
| **데이터** | 거래소 공개 API(REST · WebSocket), Firebase REST(선택) |
| **테스트** | Kotlin 단위 테스트 · Node 단위 테스트 · Playwright 브라우저 테스트 |
| **배포** | GitHub Actions가 서명한 APK를 릴리즈에 올리고 웹을 GitHub Pages에 배포 |

코드를 처음 본다면 [docs/MAP.md](docs/MAP.md)(5분 지도)부터. 작업 규칙은 [AGENTS.md](AGENTS.md), 의도한 동작과 함정은 [HANDOFF.md](HANDOFF.md), 결정의 이유는 [docs/decisions.md](docs/decisions.md), 바뀐 기록은 [CHANGELOG.md](CHANGELOG.md)에 있습니다.

```bash
./gradlew assembleDebug                                      # Android SDK 필요
node --test tools/jstest/*.test.js                           # 차트 단위 테스트
java tools/preview/Serve.java app/src/main/assets web 8080   # 차트 미리보기
```

릴리즈 빌드는 `keystore.properties` 또는 CI 시크릿(`KEYSTORE_BASE64` · `KEYSTORE_PASSWORD` · `KEY_ALIAS` · `KEY_PASSWORD`)의 키로 서명합니다. 키가 없으면 debug 키로 서명되고, CI는 릴리즈에 APK를 올리지 않습니다.

<br>

---

<sub>
GNU AGPL-3.0. 차트의 Pine Script 실행기 <a href="https://github.com/LuxAlgo/PineTS">PineTS</a>가 AGPL-3.0이라 1.15.0부터 앱 전체를 AGPL-3.0으로 배포합니다(1.14.1까지는 MIT). 오픈소스 고지는 <a href="THIRD_PARTY_NOTICES.md">THIRD_PARTY_NOTICES.md</a>.
CoinFloat은 TradingView나 어떤 거래소와도 제휴 관계가 없습니다.
표시되는 시세 · 지표 · 추정치는 정보 제공용이며 투자 권유가 아닙니다.
</sub>
