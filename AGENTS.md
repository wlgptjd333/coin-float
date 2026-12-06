# AGENTS.md — CoinFloat

모든 AI 코딩 에이전트(Claude Code, Gemini/Antigravity, Codex 등)가 이 레포에서 작업할 때 먼저 읽는 파일입니다.

**읽는 순서:** 이 파일 → [HANDOFF.md](HANDOFF.md) (구조 · 의도한 동작 · 미확인 항목 상세) → [docs/decisions.md](docs/decisions.md) (사용자와 정한 것들의 기록) → [CHANGELOG.md](CHANGELOG.md). 문서와 코드가 다르면 코드가 맞습니다.

## 한눈에

- 다른 앱 위에 코인 시세를 띄우는 Android 오버레이 + 앱 안의 고급 차트. 같은 차트를 웹에서도 씀: https://coinfloat.byhyesung.com/ . AGPL-3.0, 공개 레포.
- Android: Kotlin + Jetpack Compose (`app/src/main/java/com/coinfloat/app/`).
- 차트: 빌드 단계 없는 ES5 JavaScript (`app/src/main/assets/`). **앱과 웹이 같은 파일**을 씀. 웹 껍데기는 `web/`.
- 자체 서버 없음. 거래소 공개 API(Binance 선물 중심, Bybit · OKX · Hyperliquid · Bitfinex 등)와 Firebase(로그인 · 설정 동기화, REST).
- 현재 버전: `app/build.gradle.kts`의 `versionName` / `versionCode`를 보세요 (2026-12-06 기준 1.64.1 / 146).

## 사용자와 일하는 방식 (모든 에이전트 공통)

이 레포는 **Claude Code와 Gemini(Antigravity) 등 여러 AI 에이전트가 같이 씁니다.** 규칙은 이 파일 하나에만 적고, `CLAUDE.md`는 이 파일을 불러오기만 합니다. 규칙을 바꾸면 이 파일을 고치세요.

- **사용자는 개발자가 아닙니다.** 한국어로, 결과부터, 짧게 보고합니다. 무엇을 확인했고 무엇을 못 했는지 구분해서 말합니다. 확인하지 않은 것을 "됐다"고 하지 않습니다.
- **같은 걸 반복해서 묻지 마세요.** 사용자는 "알아서 해 줘"를 원합니다. 되돌릴 수 있는 일(브랜치, PR, 머지, 릴리즈, 설치)은 끝까지 하고 결과만 알립니다. 되돌릴 수 없는 일(데이터 삭제, 서명 키 변경, 외부로 보내는 메시지, 결제)만 먼저 묻습니다.
- **디자인 · 사용성이 최우선입니다.** 글은 적게, 화면은 덜 복잡하게. 꼭 필요한 것만 보이고 고급 설정은 한 단계 안쪽에. 같은 일을 하는 버튼을 두 개 만들지 않습니다. 눌릴 것처럼 보이면 눌렸을 때 당연한 일을 해야 합니다. 아무 일도 안 하는 줄을 남기지 않습니다.
- **UI를 내보내기 전에** 처음 쓰는 사람처럼 모든 화면을 다시 보고 중복 · 헷갈리는 이름을 찾습니다. 선택지를 사용자에게 고르라고 하기보다 스스로 비판하며 다듬어서 결정합니다.
- **비밀값은 절대 출력 · 커밋하지 않습니다**(API 키, 키스토어, 비밀번호, 토큰). 사용자의 로그인 · 약관 동의는 사용자가 직접 합니다.
- **사용자가 폰 · PC를 쓰는 중이면 조작하지 않습니다.** 먼저 지금 화면을 확인합니다. 폰의 앱은 지우지 않고 `adb install -r`로 덮어 설치합니다.

### 여러 에이전트가 같이 쓸 때

- `main`에 직접 push하지 않습니다. 에이전트마다 자기 접두어 브랜치를 씁니다: Claude `claude/…`, Gemini `gemini/…`. 다른 에이전트의 브랜치를 rebase · force-push하지 않습니다.
- 작업 시작 전에 `git fetch`로 `main`을 최신으로 받습니다. 버전 번호를 올리는 레포라면 머지 직전에 `main`의 번호를 다시 확인해 겹치지 않게 합니다.
- 한 PR에는 한 가지 변경. PR 설명에 무엇을 확인했는지 적습니다.
- 사용자에게서 새로 알게 된 규칙이나 결정은 대화에만 두지 말고 이 파일(규칙) 또는 `docs/decisions.md`(결정 기록)에 적어 다음 에이전트가 읽게 합니다.

## 절대 하지 말 것

1. **서명 키를 바꾸지 마세요.** 바뀌면 사용자가 앱을 지우고 다시 설치해야 해서 설정 · 알람이 모두 사라집니다. 서명은 CI(`release.yml`)가 저장소 시크릿으로 합니다. 키 파일과 `keystore.properties`(PC 로컬, gitignore)는 읽을 일이 없습니다.
2. **TradingView 스크립트, tadpolescanner 등 남의 데이터를 자동 수집하지 마세요.** 지표는 공개된 공식으로 직접 작성합니다.
3. **효과를 주장하는 문구는 백테스트 근거가 있을 때만.** 근거는 `tools/backtest/`. 예측처럼 읽히는 문구는 피하고 "투자 조언 아님"은 남깁니다. 2026-12-06 거리 맞춘 비교(fair.js)에서 자동 분석 선들의 예전 승률은 착시로 드러났으니 옛 승률을 인용하지 마세요.
4. `lightweight-charts.js`, `pinets_src.js`는 외부 코드입니다. 고치지 마세요.

## 빌드 · 테스트 · 배포

- **APK는 CI에서만 빌드됩니다.** 사용자 PC에는 Android SDK가 없습니다. 클라우드 컨테이너는 거래소 API에 접속이 안 될 수 있습니다.
- 빠른 검사:
  - JS 문법: `node --check <file>` (CI는 모든 JS에 실행)
  - JS 단위 테스트: `node --test tools/jstest/*.test.js` — 새 `cf.` localStorage 키는 `tools/jstest/sync.test.js`의 `SYNCED` 또는 `DEVICE` 목록에 넣어야 통과합니다. 기기별 값이면 `sync.js`의 `isDeviceKey`에도 넣습니다.
  - 브라우저 테스트: `node --test --test-concurrency=1 tools/e2e/*.e2e.js` (Playwright + Chromium, 거래소 API는 가짜 데이터)
  - 차트 미리보기: `java tools/preview/Serve.java app/src/main/assets web 8080` → http://127.0.0.1:8080/
- **릴리즈:** 브랜치에서 수정 → `versionCode` · `versionName` 올리고 `CHANGELOG.md` 기록 → PR → `main`에 머지. `versionName`이 바뀐 커밋이 `main`에 들어가면 `release.yml`이 태그 `vX.Y.Z`와 서명된 APK 릴리즈를 자동으로 만듭니다. 태그를 손으로 만들 필요 없습니다. 차트나 `web/`이 바뀌면 GitHub Pages(`pages.yml`)가 웹도 자동 배포합니다.
- **폰 설치:** 릴리즈 APK를 받아 PC에서 `adb install -r`. PC의 adb · git · gh는 `%LOCALAPPDATA%\Programs\devtools` 아래에 있고 PATH에 없습니다(HANDOFF.md 4절). 설치 후 시세창이 다시 뜨는지, 바뀐 화면이 맞는지 확인하고 폰을 원래 보던 화면으로 돌려 둡니다.
- 사용자는 빠른 반영을 원합니다(2026-12-06): 작은 수정은 CI를 기다리지 말고 머지 → 설치까지 바로 진행. 단 위 빠른 검사는 돌립니다.
- Google Play 번들은 패키지(`com.byhyesung.coinfloat`)와 업로드 키가 다릅니다. HANDOFF.md 4절 참고.

## 코드 규칙

- 차트 JS는 ES5(`var`, `function`), 주석은 영어, UI 문구는 한국어. 주변 코드에 맞춥니다.
- 가격 틱마다 DOM을 통째로 다시 그리지 않습니다(요소 유지, 텍스트만 교체).
- 차트 색은 테마에서 가져옵니다(`C.ink`, `C.inkDim`, `C.halo`, 다른 파일은 `CF.C`). 흰색 · 검은색 직접 지정 금지(라이트 테마).
- 차트 위 라벨은 `CF.claimBox`로 자리를 잡아 서로 · 캔들과 겹치지 않게 합니다.
- Kotlin: `"$where예요"`는 한글이 식별자로 이어져 깨집니다. `${where}`로 씁니다. 오래 사는 WebView 브리지에 넘긴 콜백 안에서는 최신 상태를 읽으세요(`rememberUpdatedState`).
- 지표 이름 규칙: 한국어 이름, 널리 쓰는 약어(MA, EMA, BB, RSI, MACD, VWAP, CVD, OI, POC)만 유지. 목록 이름 = 설정 제목 = 도움말 제목. 자세한 표는 docs/decisions.md.

## 화면 규칙 (사용자가 여러 번 지적한 것)

- **폰 화면이 작습니다. 차트와 핵심 정보가 최대한 커야 합니다.** 나머지는 자리를 양보합니다.
- 차트 범례는 TradingView처럼: 배경 패널 없음, ▾로 전부 접힘.
- 설정 시트는 값을 바꾸는 동안 닫히지 않아야 합니다.
- 차트 위 오버레이(매물대, 예상 청산맵, 호가 벽, 히트맵, 마커 등)는 차트를 가리지 않게 기본값이 은은해야 하고, 각자 ⚙에서 좌우 위치 · 길이 · 투명도 · 색을 조절할 수 있어야 합니다. 설명 단어를 매번 띄우지 말고(숫자만), 이름은 탭하거나 처음 볼 때만.
- 손잡이처럼 보이면 손잡이로 동작해야 합니다(시트 회색 막대 = 높이 드래그, 가격축 끝 = 폭 드래그). 3단계 프리셋보다 드래그 + 연속 슬라이더.
- 모든 버튼은 완전히 되돌릴 수 있어야 합니다. 엣지 케이스 버그를 싫어하니 내보내기 전에 브라우저 테스트로 토글을 훑습니다.
- 플로팅 시세창은 작고 가볍게, 투명도를 따라가야 합니다. 배경을 채우지 마세요. 개선은 선택 옵션으로만.
- 자동 분석 선 이름 · 숫자는 캔들을 가리면 안 됩니다.
- 같은 수치는 모든 화면에서 같아야 합니다.
