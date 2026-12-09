# CoinFloat

[![Release](https://img.shields.io/github/v/release/wlgptjd333/coin-float?color=blue&label=version)](https://github.com/wlgptjd333/coin-float/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Android%208.0%2B-green.svg)](https://developer.android.com)
[![License](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

> **Android 초소형 암호화폐 실시간 시세 오버레이 앱**

다른 앱(유튜브, 웹브라우징, 게임, 메신저 등)을 사용하는 동안에도 화면 위에 방해되지 않는 초소형 플로팅 오버레이를 띄워 Binance USDⓈ-M Futures 실시간 체결 시세를 확인할 수 있는 개인용 APK 앱입니다.

📥 **[최신 버전 APK 다운로드](https://github.com/wlgptjd333/coin-float/releases/latest)**

---

## 🚀 주요 기능

- **Binance USDⓈ-M Futures(코인 · 주식 · 원자재), Hyperliquid(HIP-3 주식 · 원자재 시장 포함), Variational 시세 표시**:
  - 공개 Aggregate Trade Stream (`wss://fstream.binance.com/market/stream`, 100ms 체결 갱신)
  - 단일(1개) WebSocket 커넥션으로 배터리 및 네트워크 리소스 최소화
- **초소형 플로팅 오버레이 (WindowManager TYPE_APPLICATION_OVERLAY)**:
  - 여백 없는 컴팩트 크기 (`WRAP_CONTENT`, 내부 패딩 0dp 기본 지원)
  - 원하는 위치로 자유롭게 드래그 & 이동 시 위치 좌표 자동 영구 저장
- **배경 투명도 & 글자 가독성 분리**:
  - 기본 설정: 글자 크기 9sp, 텍스트 색상 `#65D69A`, 배경 투명(0%)
  - 창 전체 alpha가 아닌 배경 색상에만 투명도를 적용하여 글씨는 100% 선명하게 유지
- **3가지 심볼 표시 모드**:
  - **HIDDEN (기본)**: `118,250.50`, `4,325.20` (초소형 화면 점유)
  - **SHORT**: `BTC 118,250.50`, `ETH 4,325.20`
  - **FULL**: `BTCUSDT 118,250.50`, `ETHUSDT 4,325.20`
- **심볼 관리 및 검색**:
  - USDT 마진 무기한 선물(USDT-M Perpetual) 전체 실시간 검색 및 추가/삭제
  - 시세 표시 순서 위/아래(↑ / ↓) 재정렬 지원
- **Foreground Service & 무간섭 지속 알림**:
  - **숨기기 (Hide)**: 오버레이 창을 숨기고 배터리를 위해 시세 수신도 일시정지 (서비스는 유지)
  - **표시 (Show)**: 오버레이를 복원하고 시세 수신을 바로 재개
  - **완전 종료 (Stop)**: WebSocket 해제, 알림 해제, 오버레이 제거 및 서비스 완전 중단
- **안정적인 네트워크 자동 재연결**:
  - 지수 백오프(Exponential Backoff + Jitter, 1s → 2s → 4s → 8s → 16s → 30s)
  - 재연결 시 현재 설정된 모든 심볼 자동 재구독

---

## 📈 앱 내 차트

TradingView의 오픈소스 차트 엔진([Lightweight Charts™](https://www.tradingview.com/lightweight-charts/), Apache-2.0, © TradingView, Inc.) 기반으로 앱 안에 내장되어 있어 TradingView 위젯 없이 동작합니다.

- 봉 주기 1m~1M (6h · 12h · 3D 포함), 캔들 / 하이킨 아시 / 라인 / 에어리어
- 이동평균선 5·10·50·100·200·400 (빨강·노랑·초록·파랑·흰색·보라), EMA, 볼린저, RSI, MACD, 거래량
- 볼륨 프로파일(매물대): 가격대별 거래량, 매수/매도 구분, POC · 가치 영역
- 지표마다 ⚙ 세부 설정(색상·두께·기간·채우기 등)과 차트 설정(캔들 색 프리셋, 로그/% 스케일, 격자, 십자선 등), 가격 축 드래그 확대·축소와 하단 **A / L** 버튼
- 그리기 도구 (추세선·연장선·수평선·수직선·피보나치·사각형·측정) — 왼쪽 도구바는 화살표로 접을 수 있고, 종목별로 저장됩니다
- 오더플로우: CVD·델타, 미결제약정(OI), 실시간 청산, 대량 체결(시간이 지나면 사라짐), 호가 벽·히트맵, Bid/Ask, 추정 청산맵(모델)
- 하단 지표 창 합치기, 지표 이름/설정/닫기 태그, 캔들 마감 카운트다운
- 다른 거래소 체결 합산: Bybit · OKX · Hyperliquid · Bitfinex 체결을 CVD · 풋프린트 · 호가 패널에 더함 (켜 둔 동안 받은 체결부터)
- **Pine Script® 지표**: 지표 라이브러리 59종(일목균형표 · 스토캐스틱 RSI · DMI/ADX · 파라볼릭 SAR · 스퀴즈 모멘텀 등)과 트레이딩뷰 오픈소스 스크립트 붙여넣기. [PineTS](https://github.com/LuxAlgo/PineTS)로 기기에서 실행하며 `input()` 설정 · `request.security` 다른 시간대를 지원합니다.
  - 데이터는 거래소 공개 API/WebSocket이며, 켜 둔 동안·차트가 보이는 동안에만 수신합니다.
  - 추정 청산맵은 OI 변화와 일반적인 레버리지 구간으로 계산한 **추정치**이며 거래소 실제 데이터가 아닙니다.

---

## 🌐 웹 버전 · 설정 동기화

- **웹**: https://coinfloat.byhyesung.com/ (앱과 같은 차트. 알람은 저장만 되고 울리는 건 앱에서만입니다)
- **Google 계정 동기화 (선택)**: 로그인하면 차트 설정 · 작도 · 알람 · 시세창 모양 · 관심 종목이 앱과 웹에서 자동으로 맞춰집니다. 앱의 설정 탭 › Google 계정 · 동기화. Firebase에 저장되며 [계정 삭제](https://coinfloat.byhyesung.com/delete-account.html)도 여기서 합니다. 파일이나 클립보드로 옮기는 방법도 그대로 있습니다.

---

## 🔏 개인정보 · 라이선스 · 서명

- 개인정보를 수집하지 않습니다. 자세한 내용은 [PRIVACY.md](PRIVACY.md) (앱 설정 하단에서도 볼 수 있습니다).
- 오픈소스 고지: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). 이 앱은 TradingView와 제휴 관계가 없으며 차트 엔진(Lightweight Charts™)만 사용합니다.
- **라이선스: GNU AGPL-3.0** ([LICENSE](LICENSE)). 차트의 Pine Script 실행기 [PineTS](https://github.com/LuxAlgo/PineTS)가 AGPL-3.0이라 1.15.0부터 앱 전체를 AGPL-3.0으로 배포합니다(1.14.1까지는 MIT). 배포본을 수정해 다시 배포하면 그 소스도 같은 라이선스로 공개해야 합니다.
- 표시되는 시세·지표·추정치는 정보 제공용이며 투자 권유가 아닙니다.
- **릴리즈 서명**: 업데이트가 기존 설치본 위에 설치되려면 매번 같은 키로 서명해야 합니다.
  `keystore.properties`(`storeFile`, `storePassword`, `keyAlias`, `keyPassword`) 또는 CI 시크릿
  `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`를 설정하면 release 빌드가 그 키로 서명됩니다.
  설정이 없으면 debug 키로 서명되며, 이 경우 CI는 릴리즈에 APK를 첨부하지 않고 워크플로 아티팩트로만 남깁니다.

---

## 📱 요구 권한

1. **다른 앱 위에 표시 (`SYSTEM_ALERT_WINDOW`)**
   - 시세창 오버레이를 띄우기 위해 시스템 설정에서 사용자 승인이 필요합니다.
2. **알림 표시 (`POST_NOTIFICATIONS`)**
   - Android 13(API 33) 이상에서 지속적인 백그라운드 실시간 서비스 유지 및 알림바 숨기기/표시/종료 액션을 사용하기 위해 권한을 권장합니다.

---

## 🔒 데이터 출처 및 보안 주의사항

- **공개 시장 데이터(Public Market Data)만 사용**
  - Binance 공개 WebSocket · REST를 기본으로, Hyperliquid · Variational 종목을 고르면 그 거래소의 공개 API를 쓰고, 합산 기능을 켜면 Bybit · OKX · Hyperliquid · Bitfinex 공개 데이터도 받습니다.
- **불필요한 기능 일절 배제**:
  - ❌ 필수 로그인 없음 (Google 로그인은 동기화를 쓸 때만, 선택)
  - ❌ API Key / Secret Key 입력창 없음
  - ❌ 주문 / 거래 / 잔고 / 포지션 조회 기능 없음
  - ❌ 자체 서버 없음 (동기화 데이터는 Firebase에 저장)

---

## ⚙️ Android 버전별 & 기기별 주의사항

- **Android 14 (API 34) & Android 15 (API 35)**:
  - Foreground Service Type으로 `specialUse`를 채택하여 장시간 실시간 시세 스트림을 안정적으로 수신합니다.
- **삼성 Galaxy / One UI**:
  - 삼성 기기의 적극적인 백그라운드 절전 정책으로 인해 서비스가 중단되는 것을 방지하려면:
    - `설정 > 배터리 > 백그라운드 사용 제한 > 절전 예외 앱`에 **CoinFloat**을 추가하는 것을 권장합니다.
    - `애플리케이션 정보 > CoinFloat > 배터리 > 제한 없음` 선택.

---

## 🧭 코드를 보러 왔다면

- **[docs/MAP.md](docs/MAP.md)**: 5분 지도. 폴더, 앱 · 차트의 흐름, "무엇을 고치려면 어디를".
- **[AGENTS.md](AGENTS.md)**: 작업 규칙(사람 · AI 에이전트 공통). 서명 키 · 비밀값 · 릴리즈 절차.
- [HANDOFF.md](HANDOFF.md): 의도한 동작과 함정, 아직 폰에서 확인 못 한 것. [docs/decisions.md](docs/decisions.md): 사용자와 정한 것.
- APK는 CI(`release.yml`)가 서명해 [릴리즈](https://github.com/wlgptjd333/coin-float/releases/latest)에 올립니다. 로컬 빌드는 Android SDK가 있으면 `./gradlew assembleDebug`, 설치는 `adb install -r <apk>`.
