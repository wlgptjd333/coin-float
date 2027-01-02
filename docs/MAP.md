# 5분 지도 (CoinFloat)

처음 온 사람(사람이든 AI 에이전트든)이 5분 안에 "어디에 무엇이 있고, 무엇을 고치려면 어디를 열어야 하는지" 알게 하는 문서입니다.
규칙은 [AGENTS.md](../AGENTS.md), 결정의 이유는 [decisions.md](decisions.md), 바뀐 기록은 [CHANGELOG.md](../CHANGELOG.md)에 있습니다. 이 문서와 코드가 다르면 코드가 맞습니다.

## 1. 한 문장

다른 앱 위에 코인 시세를 띄우는 **Android 앱(Kotlin)** 과, 앱 안 · 웹에서 똑같이 쓰는 **차트(순수 JS 한 벌)** 입니다. 자체 서버는 없고 거래소 공개 API와 Firebase(로그인 · 동기화)만 씁니다.

```
  Android 앱 (Kotlin, Compose)                 웹 (GitHub Pages)
  ├─ 홈 · 종목 · 설정 탭                        coinfloat.byhyesung.com
  ├─ 차트 탭 ── WebView ──┐                         │
  ├─ 플로팅 창 (서비스) │                         │
  └─ 알람 (앱이 꺼져도)     └──► app/src/main/assets/ ◄┘  ← 같은 파일
                                 chart.html + *.js
                                      │
                 거래소 공개 API (Binance 선물 중심, Bybit · OKX · Hyperliquid …)
                 Firebase REST (선택: Google 로그인, 설정 동기화)
```

## 2. 폴더

| 경로 | 무엇 |
|---|---|
| `app/src/main/java/com/coinfloat/app/` | Android 코드 (아래 3절) |
| `app/src/main/assets/` | 차트. 앱과 웹이 **같이** 쓰는 JS · HTML (아래 4절) |
| `app/src/test/` | Kotlin 단위 테스트 (`./gradlew test`, CI에서만) |
| `web/` | 웹 전용 껍데기: `web.js`(Android 브리지 대신 코인 검색 · 주소 · 탭 제목), 계정 삭제 안내 페이지, 아이콘 |
| `tools/jstest/` | JS 단위 테스트: 지표 계산, 자동 분석, 동기화 키 목록 |
| `tools/e2e/` | 브라우저 테스트(Playwright). 거래소 API는 가짜 데이터 |
| `tools/backtest/` | 기능이 실제로 효과가 있는지 검증한 프로그램과 결과 `results-*.txt` |
| `tools/site/page.js` | 웹의 `index.html`을 `chart.html`에서 만드는 단계 (pages.yml · 테스트 · 미리보기 공용) |
| `tools/preview/Serve.java` | 차트를 웹처럼 조립해 localhost로 띄우는 작은 서버 |
| `.github/workflows/` | `ci.yml`(검사 · 빌드), `release.yml`(서명 APK · 태그), `pages.yml`(웹 배포) |
| `docs/` | 결정 기록, 색 연구, 스토어 출시 메모, 이 지도 |
| `third_party/` | 외부 코드의 원본 · 라이선스 |
| `HANDOFF.md` | 의도한 동작, 함정, 폰에서 아직 확인 못 한 것과 확인 절차 |

## 3. Android 쪽 흐름 (`app/src/main/java/com/coinfloat/app/`)

```
MainActivity ─► ui/SettingsScreen (탭 틀) ─┬─ 홈        ui/HomeScreen
                ui/SettingsViewModel       ├─ 종목      ui/SymbolManagementScreen (홈에서 열림, 시장 레이더 ui/RadarScreen도)
                (상태 · 설정 저장)          ├─ 차트      ui/TradingViewChartScreen ─ WebView(chart.html) + ChartBridge
                                           └─ 설정      ui/SettingsScreen · DisplaySettingsScreen (플로팅 창 화면도: FloatingContent)

overlay/FloatingOverlayService (포그라운드 서비스)
   └─ market/MarketDataRepository ─► BinanceFuturesClient · HyperliquidClient (WebSocket/REST, SocketRace · HttpClients · AppNetwork)
   └─ overlay/OverlayController ─► OverlayView(숫자) · MiniChartView(미니 차트)
   └─ alerts/LiveAlertMonitor (실시간 알람, 진행 중인 봉으로 판정)

alerts/AlertService (AlertScheduler → AlertReceiver → AlertRunner → AlertNotifier)
   └─ alerts/AlertEngine (RSI · MACD · CVD · 거래량 판정, 순수 Kotlin이라 단위 테스트됨)

overlay/OverlayRestoreReceiver  업데이트 · 재부팅 뒤 플로팅 창 복원
settings/SettingsRepository     DataStore 저장, SettingsSync = 계정 동기화용 JSON
sync/GoogleSignIn               Google 로그인 토큰 (Credential Manager)
```

- 차트와 Kotlin은 `ChartBridge`(`@JavascriptInterface`, 이름 `AndroidBridge`)로만 이야기합니다. JS 쪽 진입점은 `window.loadSymbol(sym)`과 `window.CF`.
- 종목 키: Binance `BTCUSDT`, Hyperliquid `HL-BTC` · `HL-XYZ-TSLA`. 오더플로우 기능은 Binance만.

## 4. 차트 쪽 흐름 (`app/src/main/assets/`)

`chart.html`이 아래 순서로 스크립트를 불러옵니다. 빌드 단계가 없으니 파일을 고치면 그대로 반영됩니다.

| 순서 | 파일 | 하는 일 |
|---|---|---|
| 0 | `lightweight-charts.js` | TradingView 차트 엔진. **외부 코드, 수정 금지** |
| 1 | `chart.js` | 본체. 설정 스키마, 지표 계산(`stepInd`), 매물대, 그리기 도구, 범례, 데이터(REST 과거 + WebSocket 실시간), `window.CF` 공개 API, `boot()` |
| 2 | `chart_sheets.js` | 바텀 시트 프레임 · 드래그 물리, 일반 설정 시트, 지표 목록 · 프로필 |
| 3 | `chart_drsheet.js` | 그리기 도구 설정 · 좌표 · 보임 · 메모 · 목록 시트 |
| 4 | `chart_replay.js` | 과거 봉 리플레이 · 모의 포지션 바 |
| 5 | `chart_strips.js` | 상단 시장 요약 줄(`mstrip`), 시세 줄(`wstrip`/`wside`), 알람 티커 |
| 6 | `flow.js` | 호가 벽 · 히트맵 · 청산 · OI · 예상 청산맵 |
| 7 | `orderflow.js` | 체결 엔진, 풋프린트, 호가 · 체결 패널, 다른 거래소 합산 |
| 8 | `edge.js` | 실시간 우위(Edge) 점수 · 금지 구간 계산 |
| 9 | `pro.js` | 고래 CVD, 시장 브리핑(규칙 기반, AI 아님) |
| 10 | `signals.js` | 소진 마커(SC · EXH), 주요 레벨 |
| 11 | `patterns.js`, `analysis.js` | 자동 분석(지지 · 저항, 추세선, 채널, 큰 봉 채널 …) |
| 12 | `inst.js` | 코인베이스 프리미엄(CBP), Deribit DVOL, 앱 프록시(`CF.viaApp`) |
| 13 | `help.js`, `alerts.js` | 도움말, 알람 화면 · 웹 알람 엔진 |
| 14 | `sync.js`, `cloud.js` | 설정 파일 백업, Google 로그인 · 자동 동기화 |

- 웹에서는 `pages.yml`이 `tools/site/page.js`로 `chart.html`을 `index.html`로 바꿉니다: `chart.js` 앞에 `web/web.js`와 `lightweight-charts.js`(웹에서는 `<head>`가 아니라 여기), 웹의 상단 바(`#app.web.immersive`)는 처음부터 마크업에. 브라우저 테스트와 미리보기도 같은 페이지를 씁니다.
- 2-14번 파일은 `chart.js`가 내보낸 `CF`(`CF.C` 테마 색, `CF.claimBox` 라벨 자리, `CF.layer` 그리기 층, `CF.registerFeature` 기능 등록 등)를 씁니다.
- 저장: localStorage `cf.*`(설정 · 지표 · 작도, 기본적으로 동기화됨, 기기별 값은 `sync.js`의 `isDeviceKey`), IndexedDB `cf_orderflow` · `cf_heatmap` · `cf_xcvd`(체결 · 히트맵 기록, 기기에만).
- `chart.js` 안은 큰 제목 주석(`// ====`)으로 나뉩니다: Constants → State → Formatting → Chart → Indicators → Drawings → Rail & toolbar → Legend → Data → Native API → Public hooks → boot. 찾을 때는 `grep -n '^// ====' -A1 chart.js`.

## 5. 무엇을 고치려면 어디를

| 하고 싶은 것 | 열 파일 |
|---|---|
| 지표 추가 · 계산 수정 | `chart.js`의 Indicators(`stepInd`), 테스트 `tools/jstest/indicators.test.js` |
| 지표 설명 글 | 앱에 보이는 뜻은 `help.js`, 해석 · 추천 · 근거는 `docs/indicators.md` |
| 지표 기본값 바꾸기 | `chart.js` 설정 스키마 + `DEFAULT_CHANGES`에 한 줄 (AGENTS.md "기본값 바꿀 때") |
| 차트 테마 · 색 | `chart.js`의 테마 목록과 `C`. 앱 바 색은 `ui/ChartTheme.kt` |
| 호가 · 청산 · 히트맵 | `flow.js` |
| 체결 · 풋프린트 · 합산 | `orderflow.js` |
| 자동 분석 선 | `analysis.js`, `patterns.js`, 백테스트 `tools/backtest/fair.js` |
| 플로팅 창 모양 · 동작 | `overlay/OverlayView.kt`, `overlay/OverlayController.kt` |
| 거래소 연결 · 재연결 | `market/*Client.kt`, 차트 쪽은 `chart.js` Data 절 |
| 알람 규칙 | Kotlin `alerts/`(실제로 울림) + `alerts.js`(화면) |
| 동기화되는 설정 | `cloud.js`, `sync.js`, Kotlin `settings/SettingsSync.kt` |
| 웹에서만 다른 동작 | `web/web.js` |

## 6. 확인하고 내보내기

```bash
node --check app/src/main/assets/chart.js              # 문법 (CI는 모든 JS)
node --test tools/jstest/*.test.js                      # JS 단위 테스트 (1초 이내)
node --test --test-concurrency=1 tools/e2e/*.e2e.js     # 브라우저 테스트 (몇 분)
java tools/preview/Serve.java app/src/main/assets web 8080   # http://127.0.0.1:8080/
```

APK는 CI에서만 만듭니다. `versionName`을 올린 커밋이 `main`에 들어가면 `release.yml`이 태그와 서명된 릴리즈를 만들고, 차트나 `web/`이 바뀌었으면 `pages.yml`이 웹을 배포합니다. 자세한 절차와 금지 사항은 [AGENTS.md](../AGENTS.md).
