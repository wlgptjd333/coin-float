# Changelog

All notable changes to the **CoinFloat** project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.69.1] - 2026-12-08

### Changed
- **피보나치를 "지금 파동" 기준으로**: 마지막 스윙 점에서 지금 고점(저점)까지 잰 파동에 0.705 · 0.786 두 줄만 그려요. FVG · 피보나치를 표준 방식(ICT FVG 50% 선 · 큰 갭 · 상위 봉 FVG, 골든 포켓 0.618~0.65, OTE 0.705, 겹침)으로 다시 시험했더니 지금 파동의 0.786(+3~5%p) · 0.705만 가짜 선보다 나았어요. 골든 포켓 · FVG는 어떤 방식이든 차이가 없었어요. 피보나치는 다시 기본 켜짐, `⚙ › 피보나치 기준 파동`에서 `큰 파동`(예전 방식)도 고를 수 있어요.
- **기본값이 바뀌면 모든 프로필에 같이 적용**: 1.69.0은 이미 켜 둔 화면을 유지해서 프로필에 FVG가 그대로 남았어요. 이제 지금 설정과 저장된 모든 프로필에서 예전 기본값 그대로인 항목은 새 기본값으로 바뀌고, 직접 바꿔 둔 값만 남아요. 이번엔 FVG 꺼짐이 적용돼요.
- 위키 › 지지 · 저항: FVG가 유명한데 왜 결과가 없는지, 피보나치 0.705 · 0.786 순위를 추가.

## [1.69.0] - 2026-12-08

### Added
- **위키**: 지표 › 도구 › `위키`. 검색창 하나로 지지 · 저항 순위, 프로필 · 알람 가이드, 백테스트, 모든 지표 설명을 찾아요. 앱과 웹(coinfloat.byhyesung.com, `?wiki=levels`로 바로 열림)이 같은 내용이에요. 지표 검색에도 위키 글이 같이 떠요. 앱 설정 탭의 옛 `지표 · 알람 설명서`는 위키로 합쳤어요.
- **지지 · 저항 순위 (백테스트)**: 차트에 그려지는 선 16종을 같은 방법(같은 거리의 가짜 선과 비교, BTC 2018~2026, 15분 · 1시간 · 4시간)으로 시험했어요. 오더블록만 조금 낫고(+2~3%p), POC는 닿으면 멈칫하지만 크게 튕기진 않고, 지지 · 저항 · FVG · 피보나치 · 채널은 가짜 선과 차이가 없고, 전일 · 전주 고저는 오히려 잘 뚫려요. 결과는 위키 › 지지 · 저항.

### Changed
- 자동 분석의 **FVG와 피보나치는 기본 꺼짐**(효과 없음, 선만 늘어남). 지금 화면에 켜져 있던 건 그대로 둬요.

## [1.68.0] - 2026-12-08

### Changed
- **차트 위 선 · 글자를 한 체계로 정리**: 캔들이 가장 진하고, 가격 가까운 핵심 선(추세선 · 채널)은 한 단계, 참고 선(주요 레벨 · 피보나치 · POC · OB/FVG 상자)은 두 단계 흐리게. 선 이름 글자는 모두 같은 크기 · 같은 진하기예요. 더 크게 · 진하게 만든 건 없어요.
- **같은 색이 여러 뜻으로 쓰이지 않게**: 피보나치는 회색(노랑은 POC · 주간 레벨), VWAP 기본 색은 청록 1px(파랑은 EMA 50과 겹쳤어요). VWAP 표준편차 밴드는 기본 꺼짐.
- 추세선은 1.5 → 1.25px.

## [1.67.3] - 2026-12-08

### Changed
- **기본 제공 프로필은 `기본 · 캔들 중심` 하나만**: 직접 만든 한 프로필을 주로 쓰니 미리 만든 프로필은 목록만 길게 했어요. 목록에는 내 프로필과 기본 하나만 보여요. 설명서 프로필 탭도 짧게 바꿨어요.

### Fixed
- `POC` 글자가 캔들 꼬리 위에 오면 글자는 그리지 않아요(선은 그대로).

## [1.67.2] - 2026-12-08

### Fixed
- **청산 버블(◇) 금액이 옆 캔들 위에 겹치던 문제**: 금액은 캔들에 닿지 않는 자리(위 · 아래)로만 가고, 자리가 없으면 숨어요. 십자선을 올리면 그대로 보여요.

## [1.67.1] - 2026-12-08

### Changed
- **`봉 통계`와 피셔를 다시 한 창에**: 세로 공간이 더 중요하고, 선이 칸을 가리지 않아서 겹쳐 두는 게 낫다는 의견에 따라 되돌렸어요. 1.67.0에서 따로 떨어진 피셔는 봉 통계 창으로 돌아가요. `변곡점 찾기` 프로필도 피셔를 봉 통계 위에 겹쳐요.

### Fixed
- **호가 벽 · 예상 청산맵 금액이 캔들 위에 겹치던 문제**: 캔들에 닿는 자리의 금액은 그리지 않아요.

## [1.67.0] - 2026-12-08

### Changed
- **테마 `부드러운 다크`(새 기본)와 `종이`(밝은 테마) 추가**: 짙은 남색 위의 형광 초록 · 빨강 대신, 살짝 밝은 배경 · 회백색 글자 · 차분한 상승/하락 색이에요. 기존 `기본` 다크는 `선명한 다크`로 남아 있어요(설정 › 테마에서 한 번에 돌아갈 수 있음). 흰 선(EMA 200 등)도 순백 대신 테마 글자색으로 그려요.
- **가로선 줄이기**: 자동 분석 피보나치는 지금 가격 바로 위 · 아래 두 줄만(⚙ `피보나치 모든 비율`로 전부), 지지 · 저항은 위 · 아래 1개씩이 기본이에요.
- **`봉 통계` 기본 줄 7 → 3 (델타 · 청산 · OI)**: 매수 · 매도 · 델타% · 체결 수는 봉마다 거의 같은 색이라 정보가 없었어요. ⚙에서 다시 켤 수 있어요.
- **기본 제공 프로필 7 → 5개, 이름 · 설명 짧게**: 기본 · 캔들 중심 / 변곡점 찾기(새로) / 수급 · 구조 / 타점 정밀 / 깨끗한 차트. 설명서 프로필 탭도 그에 맞게 줄였어요.
- 지표 검색에서 `변곡`으로 RSI · 소진 마커 · 봉 통계 · 자동 분석 · 피셔가 찾아져요.

### Fixed
- **`봉 통계` 칸 위에 다른 지표(피셔 등) 선이 겹쳐 그려지던 문제**: 봉 통계는 항상 자기 창을 쓰고, 같이 있던 지표는 바로 아래 창으로 옮겨요. 합치기 메뉴에서도 빠져요.
- **차트 라벨이 겹치던 문제**: 같은 화면 그리기 안에서 먼저 그려진 작은 라벨(청산 금액 등) 위에 레벨 이름이 또 그려지던 것을 막았어요.
- 밝은 테마에서 RSI 이름 · 값이 흐리게 보이던 문제.

### 업데이트하면
- 지금 쓰던 지표 · 설정 · 창 배치가 **`내 설정 (12/8 저장)` 프로필로 먼저 저장**되고, 그 프로필이 선택된 상태로 시작해요.

## [1.66.1] - 2026-12-08

### Fixed
- **로그(`L`) ↔ 일반 축을 바꾸면 자동 분석 선이 바뀌던 문제**: 축마다 다시 계산해서 피보나치 · 추세선 · 채널이 다른 자리로 옮겨 갔어요. 이제 축과 상관없이 같은 선이고, 어느 축에서나 고점 · 저점을 정확히 지나게 그려요.
- **`호가 히트맵`이 로그 축에서 조금 어긋나던 문제**를 고쳤어요.
- **`예상 청산맵`**: 위치는 원래 두 축 모두 맞았어요. 강조되는 덩어리가 축에 따라 달라지던 것만 고쳐 같은 덩어리가 강조돼요.

### Changed
- **하모닉(가틀리 · 배트 · 나비) 기본 꺼짐**: 같은 거리의 무작위 가격과 비교한 백테스트에서 차이가 없었고, 드물게 나와 이름만 보이고 모양은 화면 밖인 경우가 많았어요. 켜면 D 구간이 화면 밖일 때 이름을 C 옆에 붙여요.

## [1.66.0] - 2026-12-08

### Changed
- **실시간 청산 버블이 다시 잘 보여요 (봉마다 합산 · 코인별 자동 기준)**: 1.65.4부터 청산 한 건이 $30만을 넘어야 버블이 떴는데, 이런 청산은 BTC에서도 드물어서 버블이 거의 안 보였어요. 이제 한 봉 안의 청산을 롱 · 숏 각 1개 버블로 합쳐서(아래 청산 막대와 같은 금액) 보여주고, 기준은 화면에 있는 봉들의 청산 합계 중 위쪽 20%라 BTC든 알트든 그 코인의 큰 청산만 떠요. 금액은 봉 바깥에 큰 것 3개만. ⚙에서 '청산 한 건씩' · '직접 지정'으로 바꿀 수 있어요.
- **새 청산 · 대형 체결은 한 번 반짝**: 새로 들어온 청산(또는 켜 둔 대형 체결)이 버블에 더해지면 테두리가 1.2초 동안 한 번 퍼져서, 아래 막대보다 먼저 눈에 들어와요. 각 ⚙에서 끌 수 있어요.

## [1.65.5] - 2026-12-08

### Changed
- **테마 추천순 정렬 (`기본 · Tokyo Night · Catppuccin Mocha · Catppuccin Latte` 상위 배치)**: 트레이더 장시간 시인성 기준(`#131722` `기본` 최상단 + `Tokyo Night` · `Catppuccin Mocha/Latte` · `Everforest` · `Kanagawa`)으로 테마 선택 순서를 정리했어요.
- **차트 선 시각 계층 3단 분리 + `주요 레벨` 가운데 정렬**:
  - `자동 분석` 지지·저항은 차분한 **실선(1px · 45%)**, `주요 레벨`(전일·전주 고/저)은 **일점쇄선**, `피보나치` 보조 비율 · `오늘 시가`는 **가는 점선**으로 구분해 점선 홍수를 없앴어요.
  - `주요 레벨` 이름(`전일 고/저 · 전주 고/저 · 오늘 시가`)도 기본 **`가운데`** 위치에서 캔들·우측 호가벽을 피해 자동 배치되도록 개선하고, `선 모양` 선택 옵션을 추가했어요.
- **`예상 청산맵` 색상 구성 개편 (`아이스 시안` 기본)**: EMA 20·금색 레벨과 겹치던 주황색 대신 차가운 **`아이스 시안(#38BDF8)`**을 기본으로 두고, **`방향 2색(시안·앰버)`** · `주황` · `직접 지정`을 고를 수 있게 했어요.

## [1.65.4] - 2026-12-08

### Changed
- **캔들 시인성 최우선 · 버블 기본값 다듬기 (`대형 체결` OFF · `실시간 청산` $30만↑ & 십자선만)**:
  - 평소 차트에서 캔들을 가리던 **`대형 체결` 버블을 기본 OFF**로 끄고, **`실시간 청산` ◇ 버블은 최소 금액 `$300,000` · 금액 표시 `십자선만`**으로 높여 진짜 큰 연쇄 청산이 터질 때만 드물게 표시되도록 바꿨어요.
  - 기존 사용자 설정(`bubbleTidyV165`)과 Google 계정 클라우드 동기화에도 다른 지표·작도·알람은 그대로 둔 채 이 버블 설정만 자동 반영·업로드됩니다.

## [1.65.3] - 2026-12-08

### Fixed
- **풋프린트 확대 후 축소 시 캔들이 사라지던 버그 수정 (`orderflow.js` · `chart.js`)**: 확대 시 투명하게 숨겼던 캔들 본체·심지가 축소로 풋프린트가 꺼질 때 조기 반환(`if (!force && !act) return`) 때문에 복원되지 않던 문제를 고쳐, 축소 즉시 모든 캔들이 온전히 다시 그려지도록 수정했어요.
- **실시간 청산 ◇ · 대형 체결 ○ 버블 위치 보정 (`flow.js`)**: 버블이 봉 가운데가 아니라 다음 봉 쪽·여백으로 치우치거나 봉 밖 가격에 찍히던 현상을, 해당 봉 정중앙(`bar.time`) · 봉 고저 범위 안(`[low, high]`)으로 정렬하고 같은 방향 금액 라벨이 2개 이상일 때 위/아래로 반대로 튀지 않고 꼬리 바깥에 깔끔히 쌓이도록 고쳤어요.

## [1.65.2] - 2026-12-07

### Added
- **`ƒx(지표)` › `모습만 초기화` 버튼**: 기존 프로필(`이전 내 프로필 (v1.65 백업)` 등)에서 켜 둔 지표 목록·창 배치·차트 테마·작도·알람은 그대로 유지한 채, 모든 지표의 보이는 모습(청산 ◇ / 대형 체결 ○ 버블·봉 바깥 9px 50% 숫자·선·색 등)만 한 번에 최신 기본값으로 초기화할 수 있어요(실행 직후 `되돌리기` 지원).

## [1.65.1] - 2026-12-07

### Changed
- **기본 차트 지표 & BTC·ETH 기본 알람 통합 조합 적용**:
  - **기본 차트 지표 (`🎯 기본 통합 · 캔들 중심`)**: 캔들이 가려지지 않도록 `EMA(20·50·200)` · `VWAP(선만)` · `거래량(MA20)` · `저점 소진 마커(삼각형만)` · `대형 체결 · 실시간 청산(봉 바깥 9px 50% 연하게)` + 하단 `RSI(14)` + 하단 접힌 1줄 `CVD(현물 비교) · 청산`을 기본값으로 조합했어요.
  - **기본 알람 통합 (`⚡ 기본 통합 · 단타 + 고신뢰 스윙 8개`, BTC·ETH 동시 활성화)**: 7년·180일 백테스트에서 검증된 8종(`5m 거래량 4배 ⚡` · `3m/15m 저점 소진` + `4h 50봉 돌파+EMA200` · `4h 볼린저 스퀴즈 돌파` · `4h 거래량 4배` · `1d 20봉 돌파+EMA200` · `1d RSI 히든 다이버전스`)을 하나로 합쳐 BTC·ETH 기본값으로 켜 두고, 스윙 전용 `🎯 초저빈도(5개)`와 2단 프로필로 단순화했어요.
  - **기존 설정 · Google 계정 클라우드 자동 반영 + 1탭 백업**: 기존 사용자(Google 로그인 동기화 포함)도 업데이트 후 새 기본 조합으로 자동 전환되며(`이전 내 프로필 (v1.65 백업)` · `이전 내 알람 (v1.65 전 백업)`에 이전 설정 보관, 직접 그린 추세선 알람은 그대로 유지), 클라우드에 새 조합을 바로 업로드해 폰·웹 전체에 연동됩니다.

## [1.65.0] - 2026-12-07

### Changed
- **백테스트 기반 지표 알람 대정비**: 7년(BTC·ETH) + 10개 코인 180일 실측 검증을 바탕으로 알람 목록과 기본 구성을 정리했어요.
  - **추가(유효 신호)**: `고점·저점 돌파(brk)`와 `추세선 알람(line)`에 **`EMA 200 추세 방향만`** 필터를 추가하고, `지표 조건`에 **`볼린저 스퀴즈 돌파(bbsq)`**(변동성 수축 하위 25% + 거래량 1.5배 돌파)를 넣었어요.
  - **제외(실측 손실/무의미)**: 새 알람 선택지에서 **`RSI 30/70 역추세`**, **`MACD/0선 교차`**, **`MACD·CVD·거래량 다이버전스`**를 빼고, `소진`은 반등 우위가 있는 **`저점 소진`만 기본 ON**(`고점 소진`은 기본 OFF), `다이버전스`는 일봉 검증을 통과한 **`RSI 히든` 기본**으로 바꿨어요(기존 저장 알람은 그대로 유지).
  - **알람 프로필 슬림화 (6종 → 3종)**: `⚡ 단타 · 급변 호출 & 저점 소진 (기본)`, `🏆 고신뢰 추세 · 스윙 (7년 검증 TOP)`, `🎯 초저빈도 · 핵심 자리만` 3가지로 정리했어요.
  - **신뢰도 등급 · 사용 가이드 통합**: 웹·앱 모두 `🔔 알람` 맨 위 **`알람 신뢰도 · 사용 가이드`**에서 S/A 등급표, 단타 2단 운용법, 비트·이더 vs 알트 비교 수치를 한눈에 확인할 수 있어요.

## [1.64.9] - 2026-12-07

### Changed
- **버블 숫자 시인성 대폭 개선 (`대형 체결` ○ · `실시간 청산` ◇)**: 캔들(막대)이 본질이므로 버블 금액 숫자가 캔들을 가리지 않도록 기본 배치를 **`봉 바깥`**으로 바꿨어요(매수·숏청산은 윗꼬리 위, 매도·롱청산은 아랫꼬리 아래).
- 기본 숫자 크기를 `9px` · 중간 굵기(`500`) · 진하기 `50%` · 상위 `3`개로 차분하게 낮춰 평소엔 캔들이 한눈에 들어오고, **십자선(마우스/손가락)을 해당 봉 위에 올리면 그 봉의 버블 금액을 선명하게 띄워줘요**.
- 각 버블 ⚙ 설정에 **금액 위치(`봉 바깥` / `십자선만` / `버블 안`)**와 **금액 글자 진하기(`15~100%`)** 옵션을 추가해 취향대로 취사선택할 수 있어요.
- 알람 백그라운드 엔진 및 실시간 감시 버퍼를 `300봉 → 500봉`으로 확장해 긴 기간(`len 300~400`) 조건이 정상 동작하고 `EMA200` 웜업이 정확해졌어요.

### Fixed
- 차트에 직접 그린 선을 움직일 때 사용자가 적어 둔 알람 라벨이 기본 이름으로 덮어씌워지던 문제를 고치고, `AlertEvent`의 사용되지 않던 잔여 필드를 정리했어요.

## [1.64.8] - 2026-12-07

### Fixed
- 차트가 가끔 좌우로 아주 빠르게 흔들리던 버그를 원천 수정했어요. 가격축 숫자 폭이 비례 글꼴 숫자(`1` vs `8`) 변화나 하위 지표 창(`CVD`·`MACD` 등)의 넓은 눈금 때문에 커졌다 작아졌다 하며 경계 캔들이 드나드는 60Hz 루프를, 최악의 숫자 폭(`8`) 기준 측정 + 단조 상향 래칫(`axisHighW`) + 눈금 소수점 허용오차(`1e-6`) 보정으로 끊어냈어요.
- 플로팅 미니차트에 밝은 배경색을 지정했을 때 종목명·버튼·시간대 탭·격자·크로스헤어가 어두운 배경용 색으로 남아 흐릿하게 보이던 문제를 고쳤어요.
- 플로팅 시세창에서 `0.00%` 부호가 바뀔 때 글자는 같아 색 전환이 건너뛰어지던 엣지 케이스를 보완했어요.

### Changed
- **웹·배터리 최적화 및 데스크톱 편의성**:
  - 웹(`web.js`)이 화면을 보고 있는 포그라운드 상태에서 중복으로 열어두던 2번째 탭 제목용 웹소켓을 없애고 차트 상단 시세 DOM을 직접 반영하도록 바꿨어요. 별도 스트림은 탭이 백그라운드로 간 뒤 2초가 지나야만 열리고 복귀 시 즉시 닫혀요.
  - 웹/데스크톱 차트에서 `Esc`로 설정 창·그리기 도구를 닫고 `/` 키로 종목 검색을 바로 열 수 있어요.
  - 상단 현재가 DOM 쓰기와 가격축 조절선(`#ax_grip`) 위치 갱신을 값이 실제로 바뀔 때만 수행해 불필요한 스타일 재계산을 줄였어요.
- **Android 앱 성능·배터리·UX**:
  - 홈 화면 스파크라인(`Sparkline`)을 `drawWithCache`로 바꿔 4Hz 실시간 시세 틱마다 289개 경로·그라데이션을 다시 할당하던 작업을 제거하고, 관심 종목 스파크라인 초기 로딩을 병렬화했어요.
  - 플로팅 시세창(`OverlayView`)의 상승·하락 색 계산을 설정 변경 시 1회로 캐시해 틱당 객체 할당을 없앴어요.
  - 플로팅 미니차트 상단의 전체화면(`⛶`)·닫기(`✕`) 버튼 터치 영역을 넓혀 오작동을 줄이고, 우하단 크기 조절 핸들(`⇲`)은 평소엔 은은하게 두고 만질 때만 선명하게 비추도록 다듬었어요.

## [1.64.7] - 2026-12-07

### Fixed
- 웹·앱에서 차트 설정(`#cfg_btn`), 지표 `⚙`, 그리기 설정을 바로 열었을 때 설정 시트 뒤의 보조지표 세로 높이 조절선, 가격축 너비 조절선, 호가 패널 조절선, 창 태그가 함께 드래그·클릭되던 문제를 고쳤어요(`#sheet_bg` 상태 변화를 자동 감지해 차트 입력을 일관되게 차단하고, 캐시된 `index.html`에서도 동작하도록 인라인 잠금을 추가했어요).
- 라이트 테마에서 Pine 라벨·박스 기본 글자색, `EXH`/`SC` 소진 마커와 범례, 고래 CVD 범례, 풋프린트 POC·거래소 합산 안내 문구의 색 대비를 보정했어요.
- 플로팅 오버레이를 끌 때 설정 저장(`isOverlayEnabled = false`)이 끝나기 전에 서비스가 종료돼 저장이 취소될 수 있던 레이스를 고쳤고, 미니차트 크기 갱신 시 안전하지 않은 null 단언(`!!`)을 제거했어요.
- 웹 종목 선택 목록의 HTML 이스케이프 처리와 옵션 시트 강제 새로고침 쿨다운 우회를 보완했어요.

### Changed
- **웹 · 앱 성능 및 배터리 최적화**:
  - 호가 · 체결 패널(`dom`)의 캔버스 크기 측정 리플로우를 크기 변경 시에만 수행하고, 체결 탭 DOM 갱신과 5분 체결 배열 정리, 풋프린트 프레임 캐시, 백그라운드 OI · 히트맵 · 청산/체결 버블 페이드 · 카운트다운 타이머의 불필요한 재그리기/요청을 줄였어요.
  - Android 백그라운드 웹소켓 일시정지 시 무음 감지 코루틴을 즉시 정리하고, 종목 검색 시트가 백그라운드일 때 30초 시세 폴링을 멈추며, 미니차트가 같은 가격일 때 캔버스 재그리기와 불필요한 `Date` 객체 할당을 건너뛰게 했어요.

## [1.64.6] - 2026-12-07

### Fixed
- 로그 스케일(`L`)에서 자동 분석(추세선 · 피보나치 · 채널/삼각수렴/쐐기 · 하모닉)이 일반 가격 기준으로 계산되어 캔들 터치점과 어긋나던 문제를 고쳤어요. `L` 버튼을 누르면 자동 분석이 현재 스케일에 맞춰 즉시 다시 계산되고, '지금 선 고정' 시 로그 피보나치 설정도 유지돼요.
- 로그 차트에서 수동 평행 채널을 그리거나 폭을 조절할 때 고정 금액 대신 비율 폭을 유지해 위아래 선이 정확히 평행하게 그려지도록 고쳤어요.
- 로그 차트에서 만든 추세선 알람이 일반 직선으로 판정되던 문제를 고쳤어요. 로그 차트에서 추세선 알람을 추가하면 '로그 스케일 기준'이 자동으로 켜지고(설정에서 수동 전환 가능), 백그라운드 · 실시간 알람 모두 로그 보간으로 돌파 · 이탈을 판정해요.

## [1.64.5] - 2026-12-07

### Removed
- 지표 프로필 목록을 단순하게 유지하기 위해 1.64.4에서 추가했던 오더플로우 내장 프로필 2종을 제거했어요.

### Changed
- 차트 렌더링 성능을 최적화했어요: 히트맵 색상 계산을 256단계 룩업 테이블로 바꿔 설정 조절 시 10배 이상 빠르게 반응하고, 틱·팬·줌마다 반복되던 범례 레이아웃 재계산과 버블 중복 정렬을 줄였어요.

## [1.64.4] - 2026-12-07

### Fixed
- 차트 가격축의 현재가 라벨이 자동 분석 지지 · 저항, 이동평균선, 최우선 호가 라벨 뒤에 가려지던 문제를 고쳤어요. 현재가가 항상 가장 위에 표시되고, 겹치는 지표 라벨은 서로 비켜 정렬돼요. 밝은 배지 위의 글자색도 배경에 맞춰 자동 조절돼요.
- 라이트 테마에서 EMA 200 · MA 200 같은 흰색 선의 상단 범례 글자와 매물대 POC 글자가 배경에 묻혀 안 보이던 문제를 고쳤어요.
- 가격축 폭을 넓혔을 때 '최신 봉으로(>>)' 버튼이 가격축 위로 겹치던 문제를 고쳤어요.
- 플로팅 시세창 배경 진하기를 0%로 내려도 얇은 테두리가 남던 문제를 고쳤어요(설정 미리보기 포함).
- 상단 범례에 남아 있던 볼린저 밴드 이름(`BOLL`)을 `BB`로 맞췄어요.
- 차트 테마를 바꾼 직후 헤더의 현재가 색이 이전 테마 색으로 잠깐 남던 문제를 고쳤어요.
- 설정 시트가 열려 있을 때 차트의 보조지표 높이 조절선이나 드래그가 시트 뒤로 선택되던 문제를 고쳤어요.
- 상단 범례에 '풋프린트 풋프린트', '거래소 합산 합산:', '실시간 청산 청산'처럼 지표 이름이 두 번 겹쳐 나오던 문구를 정리했어요.
- 봉 통계와 다른 선 지표(Fisher · RSI)를 같은 창에 겹쳤을 때 봉 통계 칸이 선 위를 덮어 가리던 문제를 고쳐 선이 항상 위에 보이게 했어요.
- 라이트 테마에서 CVD · 현물 · OI · 봉 통계(거래대금 · 체결) 하단 창 수치가 배경에 묻혀 흐리게 보이던 색 대비를 보정했어요.
- 좁은 화면에서 프로필 적용 토스트의 `되돌리기` 버튼 글자가 세로로 줄바꿈되던 문제를 고쳤어요.

### Changed
- 시세창 세부 설정에서 '가격 색을 오르내림에 맞추기'를 켜면 '글자 색' 항목이 '종목 이름 색 (가격은 오르내림 색)'으로 표시돼 역할이 한눈에 보이게 했어요.
- 실시간 청산 버블 기본 모양을 다이아몬드(◇)로 바꿔 원형(○) 대형 체결 버블과 한눈에 구분되게 했어요(설정에서 원형 선택 가능).
- 실시간 청산 금액 숫자를 롱(하락색)/숏(상승색) 색상과 `◇` 기호로 표시해, 버블 채우기를 0%로 꺼도 대형 체결 숫자와 바로 구분돼요.
- 실시간 청산 · 대형 체결 설정에 '금액 글자 크기(7~16px)' 조절을 추가했어요.
- 실시간 청산 설정에 '하단 막대 그래프 표시' 스위치를 추가해, 하단 청산 막대 창을 끄고 차트 위 청산 버블만 띄울 수 있어요.
- 호가 히트맵 설정에 빨강·초록·주황 오버레이와 겹치지 않는 '보라·자홍' 색상과 잔잔한 배경 띠를 거르는 '약한 구간 숨기기 (필터)'를 추가했어요.
- 예상 청산맵의 주요 구간을 더 두껍고 선명하게 강조하고, '큰 구간 점선' 표시와 라이트 테마 글자 대비 보정을 추가했어요.
- 주요 레벨(전일·전주 고저/시가) 설정에 '이름 위치(오른쪽/왼쪽)' 선택을 추가했어요.
- 자동 분석 지지 · 저항 선을 호가 벽과 겹치지 않도록 기본 1px · 50% 점선으로 가볍게 바꾸고, 자동 분석 설정에서 '선 모양(점선/실선/점) · 선 두께(0.5~3px) · 선 진하기(15~100%) · 구간 배경 채우기'를 조절할 수 있어요.
- 봉 통계 설정에 '칸 진하기(15~100%)' 조절을 추가해, 다른 지표와 겹쳐 쓸 때 배경을 은은하게 낮출 수 있어요.
- 호가 히트맵 '오른쪽 이어 그리기'를 4가지('짧게' 기본 / '벽 앞까지' / '끝까지' / '끔')로 개편했어요. 기본 '짧게'는 마지막 캔들 옆 5캔들 폭만 은은하게 페이드아웃으로 이어 그려, 1시간봉처럼 축소된 차트에서도 히트맵이 뚜렷이 보이면서 오른쪽 호가 벽과 겹치지 않아요.
- 예상 청산맵을 왼쪽에 두고 '큰 구간 점선: 차트 끝까지'를 선택하면 오른쪽 호가 벽 앞에서 깔끔하게 멈추고, 넓은 화면(PC)에서는 주요 청산 금액을 선 끝에도 함께 표시해 왼쪽을 보지 않아도 바로 읽을 수 있어요.
- 지표 프로필 목록에 시인성과 역할을 분리한 '오더플로우 · 스윙 (깔끔)' · '오더플로우 · 진입 확인 (히트맵·버블)' 2종을 추가했어요(언제든 '되돌리기' 또는 '↩ 직전 설정'으로 원복 가능).

## [1.64.3] - 2026-12-06

### Fixed
- 호가 히트맵이 최근 봉 옆에만 보이던 문제. 거래소가 지난 호가를 주지 않아 차트를 켜 둔 동안만 기록되는데, 봉 주기마다 기록 간격이 달라(1시간봉은 2분에 한 칸) 오래 켜 둬도 좁았고, 봉 주기를 바꾸면 처음부터 다시 쌓였어요. 이제 코인마다 10초에 한 칸씩 기록해 12시간 보관하고, 봉 주기를 바꾸거나 앱을 다시 열어도 이어서 보여요. 기록이 없는 왼쪽 과거에 첫 칸을 늘려 그리던 것은 없앴어요(가짜 과거처럼 보였어요).

## [1.64.2] - 2026-12-06

### Changed
- 예상 청산맵을 예전처럼 전체 분포로 자세히 보여줘요(1.64.1의 '큰 구간 3개만'은 너무 적었어요). 자리는 왼쪽 매물대와 같이. ⚙ › 보이기에서 '큰 구간만'도 고를 수 있어요.

## [1.64.1] - 2026-12-06

### Changed
- 좌우 막대를 예전처럼 되돌렸어요: 왼쪽 = 매물대(회색) + 예상 청산맵, 오른쪽 = 호가 벽. 호가 히트맵은 캔들 뒤 배경 그대로.
- 예상 청산맵은 기본으로 '큰 구간만'(3개, 주황 짧은 줄 + 금액) 보여서 매물대와 겹쳐도 어지럽지 않아요. 전체 분포는 ⚙ › 보이기에서.
- 호가 히트맵 기본 범위를 예전처럼 ±3%로, 진하기는 70%로 낮췄어요. ±5 · 10%와 OKX 깊은 호가는 ⚙에서 고를 때만.

## [1.64.0] - 2026-12-06

### Changed
- 지표 이름을 하나의 규칙으로 맞췄어요: 한국어 이름, 널리 쓰는 영어 약자(MA · EMA · OI · RSI · VWAP)는 괄호나 범례에 그대로. 목록 · 범례 · 설정 제목 · 설명이 같은 이름을 써요. 볼륨 프로파일 → 매물대, 대량 체결 → 대형 체결, 추정 청산맵 → 예상 청산맵, Bid / Ask 라인 → 최우선 호가선, 다른 거래소 체결 합산 → 거래소 합산, SC · EXH 마커 → 소진 마커, 롱 · 숏 → 롱숏, BOLL → BB, Supertrend → 슈퍼트렌드.
- 지표 목록에 '호가 · 청산' 묶음을 두고 비슷한 것끼리 한 줄 설명을 달았어요: 호가 벽(지금 걸린 큰 주문), 호가 히트맵(지난 호가 기록), 실시간 청산(실제 청산 버블), 예상 청산맵(OI로 계산한 추정), 매물대(가격대별 거래량).
- 좌우 막대를 역할별로 나눴어요: 왼쪽 = 매물대(이미 거래된 것), 오른쪽 가격축 옆 = 호가 벽 + 예상 청산맵(앞으로 부딪힐 것). 지금 설정에도 한 번 적용했고 ⚙에서 바꿀 수 있어요.
- 호가 히트맵 가격 범위를 ⚙에서 ±2 · 5 · 10%로 고를 수 있어요(기본 ±5%, 전에는 약 ±3% 고정). 먼 가격은 OKX의 깊은 호가(5000칸)로 채워요.
- 대형 체결 · 실시간 청산 버블: 캔들 뒤에 그리고, 화면에서 큰 것부터 최대 개수만(기본 30 · 25), 작을수록 연하게, 크기는 차트 높이에 맞춰 제한(기본 최대 14 · 16px). 사라지는 시간 기본값은 '자동 (봉 30개)'이라 1분봉은 30분, 1시간봉은 하루. 금액 숫자는 큰 것 4개만, 서로 · 범례와 겹치지 않게.

## [1.63.0] - 2026-12-06

### Changed
- 자동 분석 선의 기준을 하나로 정했어요. 지금 보는 봉의 마감된 최근 500개만 써서, 폰과 PC, 화면 크기나 확대와 상관없이 같은 코인 · 같은 봉이면 같은 선이 그려지고 봉이 마감할 때만 바뀌어요 (전에는 아직 안 끝난 봉까지 써서 연 시점마다 달랐어요).
- 선 개수를 직접 정해요. 자동 분석 설정에서 지지 · 저항(끔~5), 추세선 · FVG · 오더블록(끔~3)을 위 · 아래 각각 고르면 가까운 것부터 그 수만큼 그려요. 기본은 지지 · 저항 2개씩, 나머지 1개씩. '한 단계 먼 것까지' 스위치는 없앴어요.
- 피보나치는 500봉 안의 큰 파동(ATR 8배 이상, 가격이 아직 그 안에 있는 가장 최근 것, 없으면 500봉의 최고 · 최저)에 걸고, 0.236도 그려요. 작은 파동마다 바뀌지 않아요.
- 지지 · 저항 가격을 가격 축에 개수만큼 모두 표시해요.
- 자동 분석의 이름 · 숫자(피보나치 0.5, 저항, FVG …)가 봉을 가리지 않아요. 선 위에서 봉이 없는 자리로 옮겨지고, 자리가 없으면 숨어요. 위치는 설정의 '선 이름 · 숫자 위치'에서 왼쪽 · 가운데(기본) · 오른쪽으로 골라요. 화면 최고가 · 최저가 숫자와도 겹치지 않아요.
- 백테스트를 공정하게(같은 거리의 무작위 가격과 비교) 다시 했더니 지지 · 저항 · 추세선 · 피보나치 모두 무작위와 튕기는 비율이 비슷했어요. 설정의 승률 숫자는 빼고 그 결과를 그대로 적었어요 (tools/backtest/fair.js).

## [1.62.2] - 2026-12-06

### Fixed
- 호가 벽 금액 숫자가 깜빡이던 문제를 고쳤어요. 전일 고·오늘 시가 같은 레벨 이름과 겹치면 금액이 비켜요.
- 호가 벽 금액은 진한 벽 막대 바로 끝에 나와요. 막대를 왼쪽으로 옮기면 좌우가 그대로 뒤집혀요.

## [1.62.1] - 2026-12-06

### Changed
- 가격 축 폭을 직접 조절해요. 축 왼쪽 가장자리의 회색 손잡이를 손가락이나 마우스로 끌거나, 차트 설정의 '가격 축 폭' 슬라이더(40~160px)로 정해요. 폭에 맞춰 숫자 크기가 바뀌어요. 좁게·보통·넓게 선택은 없앴어요.
- 설정 창 맨 위 회색 막대를 끌어 창 높이를 바꿀 수 있어요. 정한 높이는 다음에 열 때도 그대로고, 아래 끝까지 내리면 창이 닫혀요.

### Fixed
- 설정 창이 열려 있을 때 뒤 차트의 지표 창 높이가 바뀌던 문제를 고쳤어요. 설정 창이 열려 있으면 뒤 차트는 건드려지지 않아요.
- 지표 이름 줄을 옆으로 넘기면 처음으로 튕겨 돌아가던 문제를 고쳤어요.
- 메인 차트에 겹친 RSI 같은 지표가 가격 축을 끌어 확대하면 같이 늘어나던 문제를 고쳤어요. 거래량처럼 아래 띠에 그대로 있어요.
- 배포 전 자동 검사에 끌기·크기 조절·회전·창 이동 검사를 더했어요 (실시간 시세가 들어오는 상태로).

## [1.62.0] - 2026-12-06

### Changed
- RSI 같은 아래 지표를 메인 차트에 겹치면 거래량처럼 아래쪽 띠에 작게 그려져요. 상단 지표 목록에 이름이 나오고, 눌러서 ⤓(아래 창으로 내리기)·⚙·✕를 쓸 수 있어요.
- 호가 막대, 추정 청산맵, 매물대를 각각 왼쪽·오른쪽 중에 고를 수 있어요. 청산맵·매물대는 막대 색도 바꿀 수 있어요.
- 호가 벽 점선은 기본으로 꺼져 있고, 금액은 화면 끝 막대 위에 나와서 캔들을 가리지 않아요. 설정에서 '막대 옆'과 점선을 다시 켤 수 있어요.
- 가격 축이 좁아졌어요. 눈금은 필요한 소수점만 보이고 글자가 조금 작아요. 차트 설정의 '가격 축 폭'에서 좁게·보통·넓게를 고를 수 있어요.
- 상단 수치 아래에 있는 호가 막대는 흐리게 그려 글자가 잘 보여요.

### Fixed
- 가로로 돌렸다가 세로로 돌아오면 봉 통계 창이 커지던 문제를 고쳤어요. 앱이 정한 높이를 사용자가 정한 높이로 저장하지 않아요.

## [1.61.1] - 2026-12-06

### Fixed
- 지표창 이름을 누르면 이름이 한 글자씩 세로로 쪼개지던 문제를 고쳤어요. 긴 이름은 줄을 바꾸고, ▲▼⚙⋯✕ 버튼은 모두 함께 보여요.
- EFI처럼 값이 큰 스크립트 지표는 축 숫자를 12.5M처럼 짧게 보여줘서, 위 창 축 숫자와 겹치지 않아요.

## [1.61.0] - 2026-12-06

### Added
- 자동 분석에 '큰 흐름 지지 · 저항': 한 단계 큰 봉(15분 → 4시간, 1시간 → 일봉, 4시간 → 주봉 …)에서 찾은 지지 · 저항을 회색 선 하나씩. 지금 봉의 선과 같은 가격이면 그 선을 굵게만 해요.
- 자동 분석 설정에 '지금 선 고정': 보이는 선(지지 · 저항, 추세선, 채널, 피보나치)을 그림으로 옮기고 자동 분석은 꺼요. 옮긴 선은 직접 그린 선처럼 고치거나 지울 수 있어요.

### Notes
- 큰 봉의 추세선 · 피보나치는 작은 봉 차트에서 무작위와 차이가 없어(백테스트) 넣지 않았어요. 큰 봉의 추세선 · 피보나치는 그 봉 차트로 바꿔서 보면 돼요.

## [1.60.1] - 2026-12-06

### Fixed
- 호가 패널 왼쪽 끝에 끌 수 있는 손잡이가 보여요.
- 좁은 호가 패널에서 가격과 수량이 붙지 않아요 (글자를 줄이고, 그래도 좁으면 가격 뒷자리만 보여요). 가운데 현재가는 항상 다 보여요.
- 가격축이 넓을 때 상단 수치 글자가 가격축 아래로 들어가지 않아요.
- CVD 창의 Δ 막대 값도 짧은 단위(B·M)로 표시해요.
- 지표창 이름을 누르면 나오는 ▲▼⚙⋯✕ 버튼이 한 줄에 있어요.
## [1.60.0] - 2026-12-06

### Added
- 자동 분석에 피보나치 되돌림: 가격이 아직 안에 있는 가장 최근 큰 파동(점선)의 0.382 · 0.5 · 0.618 · 0.786 선을 저절로 그어요.
- 자동 분석에 오더블록(OB): 고점(저점)을 뚫은 움직임이 시작된 봉을 상자로, 가격이 아직 안 돌아온 가장 가까운 것만. 지지 · 저항 띠나 FVG와 겹치면 하나만 보여요.
- 자동 분석 설정 한 곳에서 지지 · 저항, 추세선, 채널, 피보나치, FVG, 오더블록, 하모닉을 하나씩 켜고 끌 수 있어요.

### Changed
- 자동 분석 글자(지지 · FVG · 채널 이름 · 피보 비율 등)가 서로 겹치면 뒤에 그리는 쪽을 생략해요.

### Notes
- BTC 2018~2026 백테스트: 피보나치 선에서 ATR 2배 반등 59~63%(무작위 위치 27~33%), 오더블록 59~62%(37~43%). BOS · CHoCH 신호와 유동성 스윕은 무작위와 차이가 없어 넣지 않았어요.

## [1.59.0] - 2026-12-06

### Added
- 자동 분석이 채널을 그려요: 최근 고점 둘과 저점 둘을 이어 상승 · 하락 채널, 박스권, 삼각수렴, 상승 · 하락 쐐기를 알아봐요. 채널이 있으면 따로 그리던 추세선은 숨겨요.
- 자동 분석에 하모닉 패턴(가틀리 · 배트 · 나비): X · A · B · C가 비율에 맞으면 D가 끝날 구간을 상자로 보여 주고, 범례에 그 구간까지의 거리를 적어요. 둘 다 자동 분석 설정에서 끌 수 있어요.

### Notes
- BTC 2018~2026 백테스트에서 무작위와 차이가 없던 쌍봉 · 헤드앤숄더 · 확장형 · 크랩은 넣지 않았어요.

## [1.58.26] - 2026-12-06

### Changed
- 호가 · 체결 패널: 왼쪽 가장자리를 마우스나 손가락으로 끌어 너비를 바꿀 수 있어요 (바꾼 너비는 저장). 설정의 '패널 너비'도 5 ~ 60%로 넓혔고, 넓은 화면에서 막히던 최대 폭 제한을 없앴어요.
- 하단 지표 이름을 누르면 작은 ▲ ▼가 나와서, 그 창을 한 칸씩 위아래로 옮길 수 있어요 (⋯ 메뉴를 거치지 않아도 돼요).

## [1.58.25] - 2026-12-06

### Added
- 마지막 봉 오른쪽(또는 첫 봉 왼쪽) 빈 곳에 십자선을 올려도 시간 축에 그 자리의 시간이 떠요 (TradingView처럼).

## [1.58.24] - 2026-12-06

### Changed
- 시세창의 미니 차트 배경이 다시 시세창 투명도를 그대로 따라가요 (불투명하게 채우던 것을 되돌림).
- 차트 위 설명 글자를 뺐어요: 청산맵 금액 앞의 '청산', '매물대 POC' → 'POC', 호가 막대 아래 '호가', 봉 통계 이름 줄의 '청산 …'. 숫자와 색만 남겨요.

## [1.58.23] - 2026-12-06

### Changed
- 가로 화면에서 하단 지표 칸이 얇으면 이름 대신 색 점(●)만 보여 줘서 선을 가리지 않아요. 점을 누르면 이름과 값이 잠깐 보여요. 세로 화면은 그대로 이름이 보여요.

## [1.58.22] - 2026-12-05

### Fixed
- 예전에 손으로 줄여 저장한 칸 높이가 있어도 봉 통계는 줄 이름(매수 · 매도 · … · 청산)까지 보이는 최소 높이를 지켜요.

## [1.58.21] - 2026-12-05

### Fixed
- 시세창 글자 테두리를 켜도 폰에서 거의 차이가 없던 것: 번지는 그림자 대신 글자 둘레에 또렷한 테두리 선을 그립니다(설정 미리보기도 같게).
- 봉 통계: 청산을 모으는 중인데 이 봉에 청산이 없으면 아무것도 안 보여 고장처럼 보이던 것: "청산 0"으로 표시합니다.

## [1.58.20] - 2026-12-05

### Fixed
- 하단 지표가 많을 때 봉 통계 칸이 얇은 띠로 눌리거나(세로) 아예 사라지던(가로) 문제: 높이 자동일 때 봉 통계는 줄 이름까지 보이는 최소 높이를 받아요.

## [1.58.19] - 2026-12-05

### Fixed
- 시세창 글자 테두리가 너무 옅게 번져 거의 안 보이던 것: 더 좁고 또렷한 테두리로 바꿨습니다(설정 미리보기도 같게).
- 가로 화면 홈: 시세창 스위치를 큰 카드 아래(왼쪽 칸)로 옮겨, 관심 종목 목록이 제목 바로 아래부터 보입니다.

## [1.58.18] - 2026-12-05

### Fixed
- 가로 화면에서 봉 통계 칸(매수 · 매도 · 델타 …)이 통째로 사라지던 문제: 칸이 낮으면 이름 줄을 얇게 하고 칸을 촘촘히 그려요.
- 웹에서 마우스를 차트에 올리면 접어 둔 상단 수치가 깜빡이며 다시 펼쳐지던 문제: 상단 수치는 ▾(또는 시세 줄 누르기)로만 펼치고 접어요. '십자선을 올리면 펼치기' 설정은 없앴어요.
- 봉 통계 이름 줄에서 청산 수치를 맨 앞에 짧게('청산 수집 중' / '청산 롱 · 숏') 보여 줘서 휴대폰에서 잘리지 않게.

## [1.58.17] - 2026-12-05

### Fixed
- 봉 통계의 청산 줄이 늘 비어 있던 것: 청산은 "실시간 청산"을 켜야만 모이고 있었습니다. 이제 봉 통계만 켜도 바이낸스 청산을 모아 칸이 채워집니다. 바이낸스는 지난 청산 기록을 주지 않아 차트를 켠 뒤부터 쌓이며, 아직 없을 때는 "청산 지금부터 모으는 중"이라고 알려 줍니다. 하이퍼리퀴드 코인은 청산 기록이 없어 그 줄을 뺍니다.
- 미니 차트 배경이 비쳐 뒤의 앱 화면이 보이던 것: 미니 차트는 늘 불투명하고, 시세창 배경이 밝은 색이면 기본 어두운 색을 씁니다.
- 알림: 접힌 알림에 코인을 2개까지 넣고 나머지는 "외 N개"로 줄여 마지막 코인이 잘리지 않습니다.

## [1.58.16] - 2026-12-05

### Changed
- 시세창 글자 테두리(그림자)는 이제 켜고 끌 수 있습니다: 설정 › 시세창 › 세부 설정 › 글자 테두리. 기본은 꺼짐입니다(배경이 투명할 때만 켜 두면 잘 읽힙니다).

## [1.58.15] - 2026-12-05

### Changed
- 상단 수치 글자의 번진 그림자를 없앴어요. 줄 뒤의 옅은 띠만 남겨 깔끔하게.
- 차트 설정 › '상단 수치 글자 뒤 어두운 띠'로 띠를 켜고 끌 수 있어요. 끄면 글자 가장자리만 얇게 표시해요.
- 하단 지표 이름의 그림자도 얇게.

## [1.58.14] - 2026-12-05

### Fixed
- 알림: 접힌 알림에 코인을 3개까지만 넣고 나머지는 "외 N개"로 줄여, 마지막 코인이 "SOXL 37.70…"처럼 잘리지 않습니다. 줄 앞에 '·'가 홀로 오던 구분점도 없앴습니다(펼치면 전부 보임).
- 투명한 시세창 글자 테두리를 더 진하게 해 흰 위젯 위에서도 읽힙니다.
- 차트 설정 › 테마: 밝은 테마의 흰색 견본이 카드에 묻혀 안 보이던 것(테두리가 색 블록에 가려졌음).

## [1.58.13] - 2026-12-05

### Changed
- 상단 수치(범례) 줄마다 배경색 띠를 옅게 깔아, 캔들 · 이평선 · 점선 위에서도 글자가 읽혀요 (큰 패널은 없음).
- 시세 줄(O/H/L/C)을 누르면 ▾처럼 수치가 펼쳐지고 접혀요.
- 펼친 수치가 가격 차트 아래 지표 칸까지 내려가지 않고, 넘치면 그 안에서 스크롤돼요 (가로 화면).
- '전주 저' 같은 기준선 이름은 범례 위에 그리지 않아요.
## [1.58.12] - 2026-12-05

### Fixed
- 시세창 배경을 30% 아래로 투명하게 하면 글자가 뒤 화면에 묻혀 안 보이던 것: 글자에 반대 톤의 옅은 테두리를 둘러 어떤 화면 위에서도 읽힙니다(설정의 미리보기도 똑같이).
- 미니 차트 배경이 시세창을 따라 거의 투명해져 차트가 안 보이던 것: 미니 차트는 최소 85% 배경을 씁니다. 봉 주기 칸이 양 끝에서 반쯤 잘리던 것: 끝이 흐려지고 고른 주기가 가운데 옵니다.
- 알림 둘째 줄이 '·' 하나로 끝나던 것: 구분점이 다음 코인에 붙어 다닙니다.
- 가로 화면 홈: 큰 카드와 관심 종목 목록을 나란히 놓아 빈 공간을 줄였습니다.
- 밝은 테마(Ayu Light 등)에서 슬라이더의 빈 부분이 거의 검게 보이던 것, 흰색 색상 견본이 카드에 묻혀 안 보이던 것.

## [1.58.11] - 2026-12-05

### Changed
- 상단 수치(범례) 글자를 더 밝고 조금 크게, 테두리 그림자를 진하게 해서 막대 · 캔들 위에서도 읽히게. 긴 줄은 한 줄로 끝을 …로 줄여요.
- 범례 글자 뒤에 깔리는 매물대 · 청산맵 막대는 아주 흐리게 그려요.
- 가로 막대 크기 기본값을 줄였어요: 매물대 26→16%, 청산맵 30→18%, 호가 깊이 막대 28→18%.
- 막대마다 무엇인지 구분되게: 매물대는 회색(왼쪽, 'POC' 대신 '매물대 POC'), 청산맵은 주황 가는 줄(금액 앞에 '청산'), 호가는 오른쪽 초록 · 빨강(아래 '호가' 표시).

## [1.58.10] - 2026-12-05

### Changed
- 차트 위 알람 점에 붙던 마지막 글자(V×4.0, 소진 등)도 없앴어요. 오른쪽 끝 '전일 저' 같은 기준선 이름과 겹쳤어요. 무슨 알람이었는지는 알람 목록에서 봐요.

## [1.58.9] - 2026-12-05

### Fixed
- 가로 전체 화면의 ✕가 실제로 세로 화면으로 돌아오게 고쳤어요 (눌림은 전달됐지만 예전 화면 상태를 보고 다시 가로로 돌리던 문제).
- 차트 오른쪽 끝 글자 겹침: '전일 저'·'오늘 시가' 같은 기준선 이름과 벽 금액·신호 글자가 같은 자리에 겹치면 뒤에 그리는 쪽을 빼서 서로 덮지 않게.

## [1.58.8] - 2026-12-05

### Fixed
- 앱의 관심 종목과 웹(PC)의 ★ 즐겨찾기가 서로 따로 저장되던 것: 이제 계정에 한 목록으로 저장되어 어느 쪽에서 바꿔도 다른 쪽이 따라갑니다(앱은 다시 열 때 맞춰짐). 처음 맞출 때는 두 목록을 합칩니다. 웹에서 새로 들어온 코인은 시세창에는 꺼진 채로 추가돼 시세창이 갑자기 커지지 않습니다.

## [1.58.7] - 2026-12-05

### Changed
- 차트 위 알람 표시: 봉마다 붙던 🔔와 글자(V×4.0 등)를 작고 흐린 점으로 바꾸고, 가장 최근 알람 하나만 짧은 글자를 보여 줍니다.
- 호가 벽 금액(40.0M 등): 가장 큰 벽만 또렷하게, 나머지는 작고 흐리게.
- 차트 설정 › '차트 위 숫자 · 알람 표시 진하기'(기본 60%) 하나로 벽 금액 · 청산 금액 · 옵션 레벨 이름 · 신호 표시 · 알람 점의 진하기를 함께 조절합니다.

### Fixed
- 가로 전체 화면의 ✕가 눌러도 세로로 돌아오지 않던 문제: 터치 즉시 반응하도록 하고, 화면 가장자리의 카메라 구멍 영역을 피해 배치합니다.
## [1.58.6] - 2026-12-05

### Changed
- 상승 · 하락 색은 이제 한 곳(차트 설정)에서만 정합니다. 설정 탭의 2칸 선택을 없애고, 누르면 차트 설정의 그 줄로 바로 갑니다. 홈 · 시세창 · 미니 차트가 차트와 같은 색을 씁니다(테마 색 · 직접 지정 포함).

### Fixed
- 설정 › 테마를 누르면 테마 목록 첫 줄이 탭 밑줄에 가려 잘리던 것: 그 줄이 제목 바로 아래 보이게 엽니다.
- 설정 › 시세창 글자 · 배경 색의 "직접" 칸, 미니 차트 기본 봉 주기 칸이 화면 오른쪽에서 잘리던 것: 넘치면 다음 줄로 내려갑니다.
- 종목 편집: 삭제(✕)가 순서 바꾸기 손잡이에 너무 붙어 있던 것.
- 알림: 코인 하나의 등락률("-8.57%")만 다음 줄로 넘어가던 것.

## [1.58.5] - 2026-12-05

### Fixed
- 차트 왼쪽 위 O H L C 줄 위에 맥스 페인 · 옵션 행사가 · 전일 고저 이름, 금액 표시 등이 겹쳐 쌓이던 문제: 범례 줄과 겹치는 표시는 빼거나 선 반대쪽으로 옮깁니다(범례에 이미 나와 있음).
- 아래 지표 이름 줄이 가격축까지 이어질 때 끝을 흐리게 해서 옆으로 밀어 볼 수 있다는 걸 알려 줍니다.

## [1.58.4] - 2026-12-05

### Fixed
- 시트(지표 목록 · 설정) 위쪽: 손잡이 · 제목 · 설정/설명 탭이 한 덩어리로 고정됩니다. 스크롤하면 제목 위 · 아래 틈으로 목록 글자가 비쳐 보이던 것.
- 지표 설정에서 ‹로 돌아가면 목록 맨 위로 튀던 것: 보던 자리로 돌아갑니다.
- 천천히 끌면 시트가 스크롤되지 않던 것(폰에서 빠르게 튕길 때만 움직임): 시트가 세로 끌기를 직접 받습니다.
- 폰 글꼴이 더 넓어서 마지막 선택 칸이 잘리던 것(실시간 청산 › 버블 유지 시간 "계속 표시"): 선택 칸을 고를 때 글자를 10% 넉넉하게 재서, 빠듯하면 격자나 목록으로 바꿉니다.

## [1.58.3] - 2026-12-05

### Fixed
- '봉 통계' 칸이 너무 낮을 때(접었거나 창이 많을 때) 색 칸을 이름 줄 밑에 억지로 그리지 않고 이름 · 값 한 줄만 보여 줍니다. 칸은 이름 줄 아래부터 그립니다.

## [1.58.2] - 2026-12-05

### Fixed
- 상승 · 하락 색이 두 군데(설정 탭, 차트 설정)에 따로 있어서 홈 · 시세창은 빨강 / 파랑, 차트 캔들은 초록 / 빨강처럼 서로 달라질 수 있던 것: 이제 한 설정입니다. 어느 쪽에서 바꿔도 홈 · 시세창 · 차트가 같이 바뀝니다. 업데이트 후 처음에는 설정 탭에서 고른 색을 차트에 맞춥니다. 차트의 "테마 색" · "직접 지정"은 차트에만 적용됩니다.
- 선택지가 많은 곳(알람 추가 "확인할 봉" 13개, "종류" 6개)이 세로로 긴 목록이 되던 것: 고르게 나눈 격자로. 선택지 3개처럼 격자가 반쪽 줄을 남기면 목록으로.
- Pine 붙여넣기의 "적용" 버튼이 선택된 칸처럼 보이던 것: 버튼으로.
- 앱의 알람 화면에서도 "설명서"를 뺐습니다(설정 탭과 중복). 라이트 테마에서 알람 경고 · ⚡ 노란 글자가 거의 안 보이던 것: 진한 노랑으로.
- 동기화: 오프라인일 때 바꾼 설정이, 그 뒤에 다른 기기에서 바꾼 더 새 설정을 덮어쓰던 것(HANDOFF 7-2의 의심 버그, 재현 후 수정). 업로드가 실패하는 동안 30초마다 "바꾼 시각"을 새로 적고, 다시 연결되면 클라우드를 확인하지 않고 그대로 올렸습니다. 이제 바꾼 시각을 그대로 두고, 실패 뒤에는 클라우드와 비교해 더 새 쪽을 씁니다. `tools/e2e/sync.e2e.js`(가짜 Firestore, 시계 조작)로 두 경우를 확인합니다.

## [1.58.1] - 2026-12-05

### Fixed
- '봉 통계' 칸이 자동 높이에서 한 줄처럼 납작해지던 문제: 여러 줄을 그리는 칸은 다른 칸의 두 배 높이를 받습니다.
- 자동 높이 이전에 직접 끌어 맞춘 창 높이가 있으면 그 높이를 그대로 씁니다.
- 아래 지표 칸이 충분히 높으면 이름 한 줄 자리를 비워 두어, 선이 숫자 위로 지나가지 않습니다. 이름 글자 테두리도 조금 진하게.
- 차트를 불러오지 못해 비었을 때 아래 지표 이름 줄에 이전 코인의 값이 남아 있던 문제.

## [1.58.0] - 2026-12-05

### Fixed
- 지표 설정의 선택 버튼(예: 호가 벽 "벽을 묶는 가격 폭", 옵션 레벨 "어느 만기")이 좁은 화면에서 두 줄로 꺾여 반쪽짜리 칸처럼 보이던 것: 칸을 똑같이 나누고, 한 줄에 안 들어가면 세로 목록으로 보여 줍니다.
- 숫자 칸이 6자리(예: 청산 "표시 최소 금액" 100000)에서 잘리던 것.
- 차트를 못 불러오면 같은 오류가 위(알림)와 가운데(상자)에 두 번 뜨던 것: 가운데 하나만, 그 안에 "다시 시도" 버튼. 인터넷이 돌아오면 저절로 다시 불러옵니다.
- 캔들이 아직 없는 종목에 "인터넷 연결을 확인해 주세요"라고 하던 것: "이 종목은 아직 15분봉 차트 데이터가 없어요".
- 설명서 탭 이름이 두 줄로 꺾이던 것(프로필 · 알람 대응 · 지표 조합 · 백테스트로 줄임).

### Changed
- 앱의 지표 목록에서 "설명서"를 뺐습니다(설정 탭에 같은 것이 있음). "하단 지표 한 창에 합치기"는 차트 설정 › 하단 지표 창에만 둡니다(두 곳에 있었음).

### Added
- `tools/e2e/`: 차트를 실제 브라우저(가짜 시세)로 띄우는 자동 테스트. 모든 지표 설정창이 좁은 폰 폭에 맞는지, 지표 30개 · 로그 · 시간 전환을 켰다 끄면 화면이 원래대로 돌아오는지, 불러오기 실패와 복구, 중복 메뉴가 없는지 확인합니다. CI의 chart-e2e 작업에서 돕니다.

## [1.57.1] - 2026-12-05

### Fixed
- 앱이 다시 열리면(업데이트 후 등) 보던 탭과 차트 종목이 그대로 유지됩니다. 전에는 BTC로 돌아갔습니다.
- 아래 지표 이름 줄이 가격축 숫자(-4.65B 등)와 겹치지 않도록 가격축 폭에 맞춰 끝납니다.
- 호가 히트맵을 켤 때 잠깐 뜨던 색 안내가 왼쪽 가격 표시와 겹쳐서 없앴습니다(설정 항목도 정리).

## [1.57.0] - 2026-12-05

### Changed
- 아래 탭 막대(홈 · 차트 · 설정)를 80dp에서 52dp로 얇게: 차트가 그만큼 더 커집니다.
- 위쪽 막대의 시장 브리핑 버튼 자리를 자동 분석 버튼으로 바꿈. 시장 브리핑은 지표 › 도구와 홈 요약 줄에서 열림.
- 차트 하단 지표: 이름 줄이 그래프 위에 겹쳐 보이고(그래프 높이를 덜 잡아먹음), 한 창에 여러 지표가 있으면 한 줄로 옆으로 밀어서 봅니다.
- 하단 지표 창 높이 자동 정렬: 지표를 늘리면 창들이 고르게 나눠 써서 캔들 차트가 눌리지 않습니다. 경계선을 직접 끌면 그 높이를 유지하고, 창 메뉴 "높이 자동 정렬"로 되돌립니다.

### Added
- 차트 "자동 분석": 위쪽 막대의 선 그래프 버튼을 한 번 누르면 지금 보는 차트에 지지 · 저항(고점 · 저점이 3번 이상 멈춘 가격), 아직 안 깨진 추세선, 메워지지 않은 FVG를 가까운 것만 그림. 범례 한 줄에 흐름(상승 · 하락 · 횡보)과 지지 · 저항까지 거리. 봉이 마감할 때마다 다시 찾음. 지표 목록 › 기본에도 있음.
- `tools/backtest/autoan.js`: 자동 분석 선을 같은 모양의 무작위 선과 비교하는 백테스트(BTC 2년: 지지 · 저항 · FVG 58~64% 대 44~50%, 추세선은 차이가 작음).
- 차트 설정 › 하단 지표 이름: "점만 (누르면 보임)"으로 이름을 숨길 수 있습니다.

### Fixed
- RSI 눈금이 80.00 대신 80처럼 짧게 보여서 숫자끼리 덜 겹칩니다.
- A(자동 맞춤)를 누르면 모든 창(아래 지표 창 포함)이 한 번에 원래대로 맞춰집니다. 전에는 캔들 창의 자동 맞춤만 꺼지고, 손으로 늘어난 OI 같은 아래 창은 그대로였습니다.
- A 버튼은 모든 창이 자동일 때만 켜져 보입니다.
- L(로그)은 캔들 창에만 적용되고, 켤 때·끌 때 캔들 창을 다시 맞춥니다.
- 시간봉이나 종목을 바꾸면 모든 창이 다시 자동으로 맞춰집니다(이전 시간봉에서 늘린 범위 때문에 지표선이 크게 늘어나 보이던 문제).
- 지표 창 메뉴 등 차트 시트의 항목이 글자 폭만큼 들쭉날쭉하던 것을 꽉 찬 줄로 고쳤습니다.
- 접은 창은 이름 한 줄 높이로 줄고, 그 안을 지나가던 선과 값 표시를 숨깁니다(전에는 글자 위로 선이 지나감).
- 화면을 돌리면 창 높이를 다시 나눕니다. 가로 화면에서는 캔들이 화면의 약 60%를 씁니다.

## [1.56.2] - 2026-12-05

### Changed
- 설정 › 시세창 미리보기: 코인이 많을 때 숫자가 뒤쪽 장식 막대에 겹치던 것을 없앰(장식 삭제, 높이는 내용에 맞춤).
- 관심 종목 편집: 줄마다 있던 ↑ ↓ ✕ 세 버튼을 ✕ 하나와 끌기 손잡이(≡)로 줄임. 손잡이를 잡고 위아래로 끌어 순서를 바꿈.

## [1.56.1] - 2026-12-05

### Fixed
- 홈 한 줄 요약과 시장 브리핑이 같은 1시간을 서로 반대로 말하던 문제: 홈도 브리핑과 같은 5분봉 · 같은 기준(정확히 1시간 전)으로 계산.
- 홈에서 실시간 체결이 아직 없는 종목(XAUT 등)의 가격이 "—"로 비던 문제: 최근 5분봉 종가를 대신 보여 줌.

### Changed
- 앱의 차트 ⚙ 설정에서 "설명서", "계정 · 동기화"를 뺌(설정 탭에 같은 메뉴가 있음). 웹에서는 그대로.
- 관심 종목 편집: 목록 제목 옆에 "✓ 시세창에 표시"를 붙여 체크박스의 뜻을 바로 보이게 하고, 아래 설명 문장은 뺌.
- 설정 › 시세창 미리보기가 실제 시세창 코인과 가격을 보여 줌. 글자 크기 · 여백 숫자에서 "sp", "dp" 단위를 뺌.

## [1.56.0] - 2026-12-05

### Changed
- 홈의 한 줄 요약을 누르면 차트로 가서 그 코인의 "시장 브리핑"이 바로 열림 (오른쪽에 "브리핑 ›" 표시).
- 차트 왼쪽 위 범례: 트레이딩뷰처럼 배경 없이 글자만. 접으면(▾) 지표 이름까지 모두 숨김(1.54.0에서 이름을 남기게 했던 것을 되돌림).
- 차트 설정창: 설정을 바꾸는 동안 닫히지 않음. 위쪽 차트를 눌러도 닫히지 않고 차트는 그대로 움직일 수 있음. ✕나 뒤로 가기로 닫음. 다른 기기의 설정이 동기화돼 페이지가 새로 고쳐지는 일도 설정창이 열려 있는 동안에는 미룸.
- 설정 화면 정리: "화면"(테마 · 상승/하락 색), "시세창"(미리보기 · 글자 크기 · 종목 이름, 나머지는 "세부 설정"을 눌러야 펼침), "도움말 · 계정", "정보". 설명 문구 대부분 삭제. "앱 정보 열기"는 "시세창이 자꾸 꺼질 때" 안으로.
- CoinFloat 앱을 보고 있는 동안에는 시세창(과 미니 차트)이 잠시 숨음. 홈 카드 제목과 차트 지표 이름을 가렸음. 앱을 나가면 바로 다시 보임.
- 홈 목록 · 큰 카드의 거래소 표시를 짧게: "Binance · USDT 무기한" → "Binance", 주식 · 원자재 같은 종류만 덧붙임 ("Binance · 주식"). 좁은 칸에서 "Binance · U…"로 잘리던 문제.

## [1.55.0] - 2026-12-05

### Changed
- 겹치는 기능 정리:
  - 홈: "+ 종목 추가"를 없애고 "관심 종목" 옆 "편집" 하나로 통일.
  - 홈: 큰 가격 카드의 코인이 아래 목록에 또 나오지 않게 함. "관심 종목" 제목을 카드 위로 올려 카드가 목록의 첫 줄이 되게 함.
  - 홈: 코인마다 있던 "시세창" 칩을 없앰. 맨 위 "시세창" 스위치와 이름이 같아 헷갈렸음. 어떤 코인을 시세창에 띄울지는 편집 화면의 체크박스로 고름.
  - 홈: 상단 상태 표시가 "시세창 꺼짐"까지 보여 주던 것을 연결 상태(실시간 · 연결 중 · 대기 중)만 보이게 함. 시세창 상태는 바로 아래 스위치가 보여 줌.
  - 알림: "설정" 버튼을 뺌. 알림을 누르면 앱이 열리는 것과 같았음. 이제 [숨기기/표시] [종료] 두 개.
- 차트: "시장 브리핑" 버튼 아이콘을 막대그래프에서 문서 모양으로 바꿈. 거래량 · 지표 버튼과 헷갈리지 않게.
- 앞으로는 버전을 올린 변경이 main에 합쳐지면 GitHub이 알아서 태그를 달고 APK를 출시함.

## [1.54.0] - 2026-12-05

### Changed
- 하단 탭에서 "종목"을 뺌 (홈 · 차트 · 설정 3개). 홈이 같은 종목을 시세와 함께 보여 주므로 따로 둘 이유가 없었음. 종목 추가 · 순서 · 삭제는 홈의 "편집" 또는 "+ 종목 추가"로 열고, 뒤로 가기로 홈에 돌아옴.
- 차트: 지표 값을 접어도(▾) 지표 이름은 남김. EMA 20 50 200처럼 각 숫자를 그 선의 색으로, VWAP · BOLL 이름도 선 색으로 표시해 어떤 선이 무엇인지 바로 보이게 함. (설정에서 예전처럼 모두 숨김으로 바꿀 수 있음)
- 설정: "상승 · 하락 색"을 앱 테마 바로 아래로 옮기고, 시세창 관련 항목 이름을 "시세창 …"으로 맞춰 한데 모음.

## [1.53.1] - 2026-12-05

### Changed
- 홈: "시세창 켜짐"과 "화면에 표시" 두 스위치를 "시세창" 스위치 하나로 합치고, 맨 아래에서 맨 위(가격 카드 위)로 옮김. 끄면 시세창과 시세 수신이 함께 꺼지고, 알림에서 숨겨 둔 상태면 켤 때 다시 보여 줌.

## [1.53.0] - 2026-12-05

### Changed
- **The theme now colours the whole app.** The chart theme (Ayu Dark, Night Owl, Nord, Catppuccin Latte and the rest) now
  sets the colours of the home screen, settings, sheets and bottom bar, not only the chart. Light themes give a light app
  with dark status-bar icons. 설정 › 앱 테마 shows the current theme and opens the theme picker.
- **New home screen.**
  - The first watchlist coin is shown big: price, 24 h change (▲ amount and %), and a line of the last 24 h. Tap it for the chart.
  - One plain sentence under it: how the coin moved in the last hour and where it sits in the day's range.
  - Each watchlist row has a small 24 h line and a labelled "시세창" button (replaces the eye icon) for the floating window.
  - The floating-window preview moved to settings, where its look is changed.
- **Chart toolbar.** Intervals read in Korean (1분, 15분, 1시간, 1일 …). The yellow "지표" text button is now an icon like the
  others, and the indicator / alert highlights use the theme's accent colour.
- Buttons, switches and sliders put dark text on bright accent colours (Ayu's yellow), so labels stay readable.

### Added
- **Floating window: "가격 색을 오르내림에 맞추기"** (설정 › 시세창 모양, off by default). The price shows in the rise or fall
  colour of the day's change. The window keeps its size; with it off nothing changes.

## [1.52.1] - 2026-12-05

### Fixed
- **A failed chart load no longer leaves the previous coin's candles.** When switching coin (or interval) and the data could not be
  loaded, the old coin's candles, indicators and price stayed on screen under the new name, and tapping the new coin again did
  nothing. The chart is now emptied and shows the error, and tapping the coin again retries. A failed retry of the same coin and
  interval still keeps what is on screen.
- Heikin-Ashi mode kept the previous coin's candles even for coins with no chart data (Variational) or an unsupported interval.

### Added
- Small JS tests (`tools/jstest`, run with `node --test tools/jstest/*.test.js`, also in CI): indicator values (MA, EMA,
  Bollinger, RSI, MACD, volume MA, CVD, VWAP, Supertrend, live update of the forming candle) against reference implementations,
  and the settings sync keys. Adding a new `cf.` storage key now fails the test until it is listed as synced or device-only.

---

## [1.52.0] - 2026-12-05

### Changed
- **One look across the app.** The chart's sheets now look like the app's own settings screens:
  - rows sit in rounded groups under small section labels, with hairlines between them;
  - rows that open something show their value on the right and a chevron;
  - single choices are segmented controls on a track;
  - the search field and 설정 / 설명 tabs are simpler.
- **Much less text.**
  - The indicator list shows only short values under each name (e.g. "20 · 50 · 200").
  - Settings toggles no longer carry an explanation line, except the battery warning.
  - Each settings sheet's notes and data credits now live on its 설명 tab.
  - In the alert editor, the explanations sit behind one "설명" row you tap to open.
  - Long footers and captions were cut or shortened in the briefing, options, Pine, sync and alert sheets, and in the app's home, coin list, settings and coin picker. The "not trading advice" line stays.
- **Names.** "투매" is gone everywhere: exhaustion alerts read "고점 · 저점 소진", and notifications say "EXH 저점 소진 · 반등 후보" / "EXH 고점 소진 · 반락 후보". Some indicator names are shorter (고래 CVD, 미결제약정, 호가 · 체결 패널, SC · EXH 마커).

## [1.51.0] - 2026-12-05

### Added
- **12 more chart themes** (설정 → 테마), from open editor palettes:
  - Dark: Night Owl, Ayu Dark, Ayu Mirage, Rosé Pine, Kanagawa, Everforest, GitHub Dark, Solarized Dark, Monokai.
  - Light: GitHub Light, Ayu Light, Solarized Light.
  - Each has its own rising and falling colours.
- **시세 줄**, a price strip for other coins while you watch one. It is off until you turn it on in 설정 → ★ 시세 줄.
  - What it shows: your own list, or the top Binance futures coins by 24h turnover, rise or fall (3–20 coins, picked again every minute, only coins with at least $100K turnover).
  - The default list is BTC, ETH, SOL, XRP and SOXL. On the website, it starts from your ★ favorites if you have any. You can add coins by name, remove them, and move them up.
  - Layout: one row under the top bar, or a list on the right on screens at least 700 px wide.
  - It can show the price, the 24h change, or both. Tapping a coin opens its chart. In the app, the header and the coin picker follow.
  - Data: Binance coins from their mini-ticker streams, painted once a second. Hyperliquid coins every 15 seconds.

### Changed
- **The app's bars follow the chart theme.** These now take the theme's colours on the chart tab:
  - the header above the chart, the status bar, the bottom tab bar, and the coin picker sheet.
  - With a light theme, the status bar icons turn dark.
  - The colours are remembered, so the app opens in them before the chart has loaded.
- The 24h ticker in the full-screen bar now removes only its own listener, so it no longer cuts off the strip's stream for the same coin.

## [1.50.0] - 2026-12-05

### Added
- **SC (Sell Climax) marker**, part of the marker indicator now called **SC · EXH 마커**:
  - What it marks: a 1-hour bar that makes a new 20-bar low while taker selling dominates (delta % in the coin's bottom 10 %) on at least twice the last 20 hours' average volume.
  - It is the one 봉 통계 condition that held up in the 2026-11-27 backtest (4h later up 61 % of the time in both halves, +0.24 % on average, 398 cases). It is shown as a marker so the rows no longer have to be read by eye.
  - It is always computed from 1-hour candles, on any chart interval. On shorter bars it sits at the candle that made that hour's low; on longer bars, at the candle that holds the hour.
  - Drawn as a purple dot under the candle, with "SC" beside it when the bars are wide enough. The legend shows "SC Sell Climax · Δ -25% · Vol 21.9× · $…".
  - Binance coins only, because Hyperliquid candles carry no taker volume. New closed hours are picked up every 10 minutes.
- `tools/backtest/DivBt.java` and `results-2026-12-04-divergence.txt`: BOP, CVD, Fisher and RSI divergences as counter-trend entries.
  - For longs on 15m and 1h, none beat a plain new 20-bar low.
  - For shorts at 15m highs, Fisher divergence was the best (+0.10 % after 4h vs +0.07 %), still about the size of fees.

### Changed
- The exhaustion marker is now called **EXH**: a yellow ▲ with "EXH" beside it when the bars are wide enough. When a candle has both, SC sits under EXH.
- Profile "🔄 역추세 · 변곡 확인": the 봉 통계 pane is replaced by the SC marker. Panes are RSI, liquidations (folded) and Fisher.
- **Indicator profiles list cleaned up** (지표 → 지표 프로필):
  - Your own saved profiles come first. The 7 built-in ones are folded under "기본 제공 프로필" and stay closed unless opened.
  - Applying any profile first keeps the setup you had ("↩ 직전 설정", at the top of the list), and the toast offers 되돌리기. Choosing a profile no longer loses your own settings.
  - The undo copy stays on each device: it is not synced between PC and phone.
  - Deleting a saved profile asks first.

## [1.49.0] - 2026-12-01

### Added
- **Future dates and times on the time axis.** The space right of the last candle had no labels, because the chart engine only labels times it has candles for. Labels now continue there with the same steps and wording as the rest of the axis (hours, days, month starts), so you can read when an expiry line, a funding time or the end of a drawn line falls.
- **Profile "🔄 역추세 · 변곡 확인"** (지표 → 지표 프로필), for picking lows after a flush:
  - On the chart: EMA 20·50·200, VWAP, volume, exhaustion markers (the low side), the previous day / week high and low and today's open, and options expiry lines.
  - Panes: 봉 통계 (delta, delta %, volume, liquidations, OI), RSI 14, liquidations (folded), and Fisher transform 9 (Pine).
  - KST, Vortex and BOP are left out: as reversal signals they did worse than a random entry in the backtest below.
- `tools/backtest/PineBt.java` and `results-2026-12-01-pine.txt`: 13 Pine oscillators as reversal entries, 10 coins, 180 days, on 15m / 1h / 4h.
  - None had an edge after fees (a round trip costs about 0.1 %) that held in both halves of the period.
  - Best on 15m lows: Fisher crossing back from below -2.5 (+0.05 % after 1 h) and RSI back above 30 (+0.09 % after 4 h).

### Changed
- **OI goes back further.** Binance keeps only 30 days of open-interest history, so on 1h-1d charts the OI pane and the 봉 통계 OI row stopped a month back.
  - Older candles now use Bybit's OI history (which goes back years), scaled to meet Binance's first sample.
  - That part is drawn fainter, and the legend says "≈ … 바이비트 기록 환산".
- **Pine indicators run on the newest 5,000 candles** (was 1,500). Scrolling back into older history no longer leaves the Pine panes empty. They run in a background worker, and the live recalculation slows down by itself if a run takes longer.

## [1.48.1] - 2026-11-30

### Fixed
- Pane legends (봉 통계, 크기별 CVD, 펀딩 …) stay inside their pane. On a phone with the 호가 · 체결 panel open, a long legend ran across the order book; it now ends with "…", and tapping it shows the whole line as before.
- The chart legend (O H L C · Vol) no longer covers the top price labels on the right axis.
- A folded pane no longer shows axis labels such as "0.00" on top of the pane above it. They are made transparent while folded and come back when it is unfolded or the theme changes.

### Checked (no change needed)
- Speed with every indicator on: drawing the chart takes about 2 ms per frame on a PC; live data handling uses under 1 % CPU; switching the timeframe blocks for about 60 ms, spread over all indicators.
- Memory stays at 16-25 MB with everything on, with no growth over time.
- On the phone, the app used about 1.5 % of one CPU core in the background over 24 minutes, and its traffic (about 12 MB an hour) is mostly the live alert candle streams. The phone log shows no errors from the app.

## [1.48.0] - 2026-11-30

### Added
- **옵션 만기 표시** (지표 → 옵션, on by default, BTC · ETH only):
  - A faint vertical line at every Friday 08:00 UTC (17:00 KST) options expiry.
  - Month-end and quarter-end expiries are drawn stronger and labelled "월말 만기" / "분기 만기".
  - The coming expiries carry their open-interest size in dollars.
  - Weekly lines appear up to the 4h chart; from 1d only month-end and quarter-end; none on 1w and 1M.
  - The legend counts down to the next Friday expiry.
- **옵션 sheet** (지표 → 옵션 만기 · 맥스 페인), with BTC / ETH tabs:
  - The next expiry and a countdown.
  - Per expiry: size, max pain (with its distance from the price), the biggest call and put open-interest strikes, and the put/call ratio.
  - Open interest by strike for the selected expiry.
  - Totals and each exchange's share.
  - The backtest finding in plain words.
- **옵션 레벨** (off by default): max pain and the biggest call / put open-interest strikes of one expiry as faint horizontal lines. The expiry can be the next Friday, the next month-end, or all expiries together.
- Both settings sheets have a 설명 tab with the terms and the backtest numbers.
- Data: public option open interest from Deribit, OKX and Bybit (`options.js`), refreshed every 5 minutes while in use. Deribit is about 80 % of it.
  - A chart opened offline tries again once a minute, so it fills in once the network is back.
  - If a refresh fails, the sheet keeps the older data and says from what time it is.
  - On 12h and daily bars, the expiry line sits on the bar the expiry falls in.
- `tools/backtest/OptFetch.java`, `OptBt.java` and `results-2026-11-30-options.txt`: the backtest behind this. It covers 204 Friday expiries per coin, 2023-2026. Max pain comes from traded volume, because Deribit keeps no public strike-level open-interest history; on today's expiries it matches max pain from open interest.
  - No pull toward max pain: 44-52 % moved toward it, the same as placebos.
  - The biggest strikes were no barrier.
  - No pinning to round strikes.
  - The hour after a month-end expiry moved about 1.7x more than other days at 08:00 UTC.

## [1.47.0] - 2026-11-27

### Added
- **Light themes** (차트 설정 → 화면 → 테마):
  - **Catppuccin Latte**, from that open palette (MIT): base `#EFF1F5`, text `#4C4F69`, blue accent, green / red candles.
  - **라이트**: a plain white chart.
  On a light theme, the labels drawn on the chart switch to dark text with a light outline. This covers price tags, high / low, POC, walls, liquidations, the footprint, the bar stats rows and the position tool.
  The sheets, menus, inputs and switches follow the theme too.
- **직접 지정** now keeps a light background as a light theme, instead of darkening it. A mid grey is pushed to the nearer side so the text stays readable.

### Changed
- Every label colour on the chart now comes from the theme (`C.ink`, `C.inkDim`, `C.inkHi`, `C.halo`, `C.tag`, `C.crossBg`, `C.goldInk`, shared with the add-on files through `CF.C`). The page's remaining fixed light-on-dark colours are now CSS variables (`--strong --dim --faint --field --track --fg-rgb --bg-rgb --panel-rgb --line-rgb`).
- On a light theme:
  - The heatmap uses palettes that end in a deep colour, so the thickest orders stay visible. Switching between light and dark recolours its history.
  - White lines (EMA 200, white drawings) are drawn in the theme's text colour.
  - The crosshair price and time tags are dark.
  - Indicator colours are unchanged.

## [1.46.0] - 2026-11-27

### Added
- **Themes** (차트 설정 → 화면 → 테마): the chart page in eight dark themes, shown as cards with each theme's background,
  accent, rising and falling colour:
  - 기본 and 블랙 (as before)
  - Catppuccin Mocha, Tokyo Night, Nord, One Dark, Gruvbox Dark and Dracula, from those open palettes (MIT)
  Each sets the chart, the price and time axes, the panes, the sheets and the menus. Picking one also switches the candles to its own colours, unless they are set to 빨강 / 파랑.
- **직접 지정** theme: pick a background and an accent, and the panels, lines and sheets are made to match. A light background is darkened, because the labels on the chart are light text for now.
- **상승 / 하락 색 → 테마 색**: candles in the theme's own colours.

### Backtest
- `tools/backtest/BarStats.java` (`results-2026-11-27-barstats.txt`) checks the delta rows of 봉 통계 for counter-trend use: 10 coins, 180 days.
  - A plain new 20-bar low or high faded 52–55 % of the time, with moves smaller than fees.
  - On 5m / 15m, a big delta, volume, absorption or delta divergence did not improve on that.
  - Only 1h flush lows (bottom-decile delta % with 2x volume) were up 4 h later 61 % of the time, in both halves of the period. That rests on 398 cases from coins that move together.

## [1.45.0] - 2026-11-26

### Added
- **봉 통계** (지표 → 반전 · 흐름, own pane): one thin colour row per measure, one cell per candle — taker buys, taker
  sells, delta, delta share, volume (off by default), trade count, liquidations (long / short) and the change of open
  interest in coins. A cell's strength is its size against the same row's large values on the loaded candles (the
  95th percentile at the default sensitivity), so the pieces of a climax line up under the candle they belong to.
  Binance coins get every row; Hyperliquid coins only trade count and liquidations (no buyer / seller split, no OI
  history). Liquidations come from the live feed, or from what it saved on the phone when that feature is off.
- Candles keep their trade count (`n`) from Binance and Hyperliquid.

### Removed
- **닮은 흐름** (the look-alike scan): the 1.44.0 backtest found no direction edge in it, so it is gone with its list.

## [1.44.0] - 2026-11-25

### Added
- **닮은 흐름 · 찾을 곳**: besides this chart's own candles, "이 코인 1분~4시간 모두" also searches the coin's 1m, 5m, 15m,
  1h and 4h candles (1,500 each from Binance or Hyperliquid, refreshed every 5 minutes), each look-alike's move scaled to
  the size of today's bars.
- **Numbered lines**: with "구간마다 이어진 선" on, each look-alike gets its own colour and #number at the line's end.
- **List of look-alikes** (⚙ on the 닮은 흐름 legend row): interval, where it ended, how alike, what followed it as it was
  and at today's size, the highest / lowest point on the way, the up / down count, and the backtest below. A row found
  on this chart's interval scrolls the chart to it.

### Changed
- Default number of look-alikes 8 → 20: with few of them the band came out narrower than the real moves.
- The size scaling is no longer clamped to 0.5–2×; across intervals that clamp made the band far too narrow.

### Backtest
- `tools/backtest/Analog.java` (`results-2026-11-25-analog.txt`): 10 Binance coins, last 90 days, about 15,000 points
  per search scope on 5m / 15m / 1h. The median look-alike pointed the right way 50–55 % of the time, below always taking
  the side that was more common in that period (54–57 %), whether searching this chart, all intervals of the coin or all
  ten coins, and also when 70 %+ of the look-alikes agreed. The real move landed inside the middle-half band 41–48 % of
  the time (50 % would be exact) and inside the full range 80–93 %: the band shows the size of the swing, not its side.

## [1.43.1] - 2026-11-24

### Fixed
- **닮은 흐름** no longer pushes the candles into the left third on a phone: the room kept on the right is counted from
  the chart's width and bar spacing (at most a third of it), not from the visible range that already included the room.
- **Market summary strip** on narrow screens: tighter spacing, a shorter range bar, the "롱 지급 / 숏 지급" word left out
  (the rate's sign and colour say it), and the line fades out at the right edge while more items are off screen.
- **Key level names** get a dark halo so they stay readable over the volume profile, walls and heatmap, move below their
  line when the spot above is taken (by the POC tag or another level), and are left out when both are taken.

## [1.43.0] - 2026-11-22

### Added
- **주요 레벨** (지표 › 기본): the previous day's and week's high and low and today's open as thin dashed lines with
  small names at the right edge, from the exchange's own daily and weekly candles (00:00 UTC, weeks from Monday).
  The legend row gives each level and how far it is from the price. This week's open is a setting.
- **김프 in the market summary strip**: the coin's Upbit won price against the price here at the day's exchange rate
  (European Central Bank reference rate). The tooltip also gives it at Upbit's own USDT price. Coins Upbit does not
  list in won show nothing; 1000x contracts (1000PEPE, kPEPE) are converted.

### Fixed
- **CVD pane: the futures and spot lines were both nearly flat.** They shared one axis, and the spot line (hundreds of
  millions) and the futures line (billions) squeezed each other. The spot line now has a scale of its own by default, so
  both use the pane's height; "같은 축" in the CVD settings brings back the shared axis for comparing sizes.
- Stocks and commodities (SOXL, gold ...) asked Binance for spot candles that do not exist on every load; the failed
  request is now made once per coin and remembered on the device.
- The liquidation pane tag says "청산 없음" for a candle without liquidations instead of "롱 $0 숏 $0".

## [1.42.0] - 2026-11-21

### Added
- **소진 마커 (역추세)** (지표 › 반전 · 흐름): the counter-trend "소진" alert rule drawn as a small gold triangle on every
  closed candle where it held (climax volume, a new 20-candle low or high, a wick that took much of it back). The
  backtested values are used per interval (3m 2x/1.2 %, 5m 3x/0.8 %/50 %, otherwise 3x/0.8 %/40 %), or your own.
  The crosshair on a marker shows that marker's volume multiple, wick, the move 1 h and 4 h later and whether the
  wick's end broke again; otherwise the legend sums up every marker on the loaded candles. Flush lows are on,
  blow-off highs off by default (no edge in the backtest). Works on every venue.
- **닮은 흐름**: finds the stretches of the loaded history whose shape is closest to the last 30 candles and draws what
  came after them ahead of the last candle: the middle path (dashed) and the 25-75 % band, scaled to today's
  volatility, with short bars under the matched stretches. The legend says how many rose, and how often the same
  method pointed the right way on this chart before next to always naming the more common side. A record of the past,
  not a forecast.

## [1.41.0] - 2026-11-21

### Added
- **Market summary strip on the website and in full screen** (under the top bar): where the price sits in its 24h
  range (low, a dot on a short bar, high), funding with who pays it (`롱 지급` / `숏 지급`) and the time to the next
  settlement, open interest and 24h turnover. Binance and Hyperliquid coins; Hyperliquid's range comes from the last 24
  hourly candles. Tap the price to fold or unfold it, or turn it off in 차트 설정 (`시세 요약 줄`). Values only, no reading.
- **Website coin picker: rankings and favorites.** Tabs for ★ 관심, 거래대금, 상승 and 하락 (risers and fallers skip
  coins with under $100K turnover, like the app), a ☆ on every row to keep a coin in 관심, and prices with thousands
  separators. Favorites follow the account like the chart settings; the chosen tab stays on the device.
- **App: 24h range bar in the market info row** (tap the price above the chart): the 24h low and high now have a dot
  showing where the live price sits between them, and funding says who pays (`롱 지급` / `숏 지급`).
- Website: icon buttons say what they do when a mouse hovers them.

## [1.40.2] - 2026-11-15

### Changed
- **Unfolded indicator rows are readable over the chart**: their backing is darker, so candles, wall amounts and the
  POC label no longer show through the text.
- **The order-book row is one short line** (`±0.5% 84.7M/75.2M 매수 53% · ±2% 106M/98M`) instead of three bands with
  words and exchange names that wrapped onto two lines on a phone. The exchange is named only when just one is feeding.
- **Amounts drawn on the chart are just the number** (`10.1M`): the estimated liquidation map, big trades and
  liquidation bubbles no longer carry `$` or 롱 / 숏, like the wall labels.

### Fixed
- Market briefing: with no liquidations in the hour it said "롱 $0.00 · 숏 $0.00" (now "없음"), and with bids and asks
  within 5 % of each other it said "매수가 1.0배 두꺼움" (now "거의 같음").

## [1.40.1] - 2026-11-15

### Fixed
- **Folded indicator values kept popping back over the chart**: with the values at the top folded (▾), a mouse over
  the chart or a finger on it (the crosshair) unfolded every indicator row for as long as it was there, so the rows
  flickered in and out over the candles. Folded now stays folded. The old behaviour is a chart setting, off by
  default ("접어 둔 상태에서도 십자선을 올리면 펼치기").
- **Order-book wall amounts were unreadable on top of depth bars of their own color**: a label only cleared its own
  wall, not the longer depth bars beside it. It now sits left of whatever is longest at its height.

## [1.40.0] - 2026-11-11

### Added
- **CVD by order size (주문 크기별 CVD, "고래 CVD")**: the cumulative delta of market orders split by how big the order
  was: under $1K, $1K-10K, $10K-100K, $100K-1M, $1M and up, one line each in a pane of its own. It shows whether the
  large orders and the small ones are on the same side (large line rising while the small one falls: large buyers
  absorbing). An order that walked several price levels arrives as several trades with one timestamp and side; they are
  put back together before the size is taken. Each line can have its own scale (shapes and divergences, the default)
  or share one (dollar sizes). Binance futures trades only; the last hours are fetched when it is switched on (the
  footprint's "history" setting, 4 h by default) and it keeps collecting while the chart is open, so it is an
  indicator for 1m to 15m charts.
- **Market briefing (시장 브리핑)**, a button in the chart's top bar and a row in the indicator sheet: price, open
  interest, perp CVD and spot CVD over 1 h / 4 h / 24 h, read by fixed rules into a headline (new longs, short covering,
  new shorts, long liquidation, building, flat) and a few sentences (who was the aggressor, absorption, spot against
  perp, large against small orders, crowded funding, RSI and volume of the forming 15m candle), then funding and time
  to the next payment, perp against index, long account share, the order book within 1 %, the last hour's
  liquidations and the nearest estimated liquidation levels when those indicators are on. It describes what happened
  and says so; nothing in it is a forecast.

### Changed
- The trade store on the phone starts over once (IndexedDB `cf_orderflow` v2): stored minutes had no order sizes and
  counted as already fetched. At most 48 hours of footprint history, refilled from the exchange as before.

## [1.39.0] - 2026-11-10

Backtest behind this release: Binance futures 1m candles, 180 days (2026-05-14 to 2026-11-10), BTC / ETH / SOL / XRP /
DOGE / HYPE / BNB, entries at the close of the minute the alert would have fired, 0.1 % round-trip fees, the last 60 days
also read on their own.

### Added
- **Fast exhaustion alert (3분봉 급소진)** in the counter-trend profile and in a fresh install's defaults: a 3m candle at
  least 1.2 % tall on 2x volume that made a new 20-candle low (high) and closed 40 % back. About once every 4-5 days per
  coin. After a flush low the price was up +0.25 % on average 15 minutes later and +0.35 % after an hour, the earliest
  reaction of everything tested, and the widest swings (median 1.2 % against the entry within 4 h). Coins that still
  carry the profile's two rules unchanged get the new rule once; edited rules are left alone.
- **The exhaustion notification names the pullback zone**: 50-75 % of the way back from the close to the candle's
  extreme, and the extreme itself. In the backtest the extreme was broken again within 4 h 47 % of the time, and entries
  that waited for that zone (filled on one alert in two or three) averaged +0.35 to +0.48 % after 4 h against +0.23 % at
  the close.
- **"🎯 역추세 단타 (깔끔)" indicator profile**, the default of a fresh install: candles, EMA 20 / 50 / 200, VWAP as one
  line, volume, RSI, and liquidations folded to one line of numbers. Nothing is laid over the candles. Existing charts
  are not changed; the profile is in 지표 › 지표 프로필.
- Alert sheet: when real-time alerts are to keep watching with the screen off and the app is battery-optimized, a row
  explains that a phone left still (overnight) loses the candle stream to the system's doze mode, and opens the app's
  system page (battery › unrestricted). No permission is requested.

### Changed
- **What the backtest says, in the app** (exhaustion note, alert profiles, guide): the 15m exhaustion alert keeps its
  settings (3x, 0.8 %, 40 %; a 384-combination grid put it in the best cluster, and the last 60 days agree). Its edge is
  on flush lows (+0.15 % after 1 h, +0.31 % after 4 h, BTC / ETH / SOL clearest); blow-off highs had none. The edge sits
  between 1 and 4 hours and is gone after 8; 0.5 % targets within the hour and stops tighter than 1 % lost to fees.
  Volume spikes, breakouts, Bollinger breaks and RSI / CVD divergences had no edge followed or faded, and their profiles
  now say so.
- **Lower panes: the values no longer sit on the lines.** Each pane leaves room for its row of values (two rows when it
  wraps). The liquidation values are short (`청산 롱 $1.2M 숏 $0`); the 1 h / 4 h totals and the sources show when the
  tag is tapped. The "추정 청산맵(모델)" caption that covered the volume bars is gone (its legend row says 추정).
- **Sheets** (indicators, alerts, settings): larger rows and switches, hairlines between rows, one accent color, a
  profile button that no longer squeezes its caption into a column.

### Fixed
- **Full screen and the website on an upright phone: the interval buttons were squeezed to nothing and the settings
  button hung off the edge** (coin, price and buttons took the whole row). Two rows now: coin and price on top, intervals
  and buttons below.

## [1.38.3] - 2026-11-10

### Fixed
- **The chart froze after an alert notification (or the floating window) opened it on another coin** while the app
  was already on the chart: the header showed the new coin, the chart kept the old one's last picture until the tab
  was switched. A quick pause -> resume resumed the WebView first, then the late answer to the pause froze it again.

## [1.38.2] - 2026-11-10

### Changed
- **The counter-trend profile (🎯 역추세) is the default**: first in the profile list, and a fresh install starts with it
  on BTC and ETH (5m volume real-time heads-up + 15m exhaustion). Its description, the help and the guide give the
  per-coin backtest (BTC / HYPE / SOL / ETH have an edge, XRP / DOGE do not). Existing alerts are not touched.

## [1.38.1] - 2026-11-09

### Changed
- **Order-book wall labels are just the size now** (`49.3M`), in the side's color, without the words, price, distance or
  the dark plate; the dashed lines are short again. The long form (`매수벽 · price · distance`) and size + distance are
  options in the wall settings.

## [1.38.0] - 2026-11-09

### Added
- **Exhaustion alert (소진 · 역추세)** for counter-trend entries: a closed candle on at least 3x volume, at least 0.8 %
  tall, that made a new 20-candle low (high) and closed at least 40 % of its range back off it. Close-only by design:
  it waits for proof that the flush ended instead of firing into it. Backtest (Binance futures 1m candles, 180 days,
  BTC / ETH / SOL, 15m candles): 0.4 / 0.9 / 0.8 a day; fading it gained +0.43 / +0.35 / +0.25 % on average after 4 h
  and won a 1 % target before a 1 % stop within 4 h 62 / 57 / 59 % of the time against 45-47 % for random entries.
  Nearby settings (2.5-4x, 0.8-1.2 %, 30-50 %) were all positive; 1m and 1h versions had no edge, and no version kept
  an edge past 24 h.
- **"🎯 역추세 · 저점/고점 잡기" profile**: 5m volume 4x real-time as a "something is happening, don't enter yet" heads-up,
  15m exhaustion as the entry candidate.

### Changed
- **"⚡ 초단타" profile** is now 1m volume 10x (0.3 % body), 5m 4x and 15m 4x, all real-time. The 5m breakout rule
  (about 14 alerts a day) and 1m 6x (5-10 a day, no edge in the backtest) are out.
- Real-time alerts: a "keep watching with the screen off" switch in the alert sheet (on by default; off saves battery,
  those rules are then checked at the close while the screen is off).

### Fixed
- Real-time alerts: reconnecting backs off (3 s up to 1 min) instead of retrying every 3 s without network; a Wi-Fi /
  mobile switch reconnects at once; quiet coins no longer reconnect every 30 s; rules are read once per change instead
  of parsed on every check; a missing candle refetches the history at most every 5 s; a one-shot rule already used up
  by the close check cannot fire again live.

## [1.37.0] - 2026-11-09

### Added
- **Real-time alerts (⚡)**: a rule can fire on the candle that is still forming, the moment its condition is met, instead
  of after the candle closes. Volume spikes fire when the running volume passes the threshold, breakouts and line
  crosses when the price is through, indicator crosses on the forming value. One notification per candle; the close
  check uses the same keys, so nothing is sent twice. Runs inside the floating window's service (one Binance and one
  Hyperliquid socket for every symbol / interval a live rule uses); without the service the rule is checked at the close
  as before. Divergences stay close-based (their pivot needs closed candles).
- **"⚡ 초단타 · 1분/5분 실시간" alert profile**: 1m volume 6x and 5m volume 4x (both with a 0.2 % body), 5m 20-candle
  breakout, 15m RSI divergence. Measured on Binance (10 days of 1m, 31 days of 5m): about 5 volume alerts a day on BTC,
  more on alts. The volume guide in the form now has 1m / 5m numbers.
- **Liquidations from Bybit and OKX** added to Binance's (on by default). Binance publishes at most one liquidation per
  symbol per second, so cascades were heavily undercounted.
- **Order-book walls over Bybit + OKX + Binance books**, grouped into price zones (0.05 % of the price by default) and
  picked by how much they stand out from the zones around them, so walls further from the price show up instead of
  only the thick band at the price. Labels give size, price and distance; the biggest wall per side is highlighted.
  ±0.5 / 1 / 2 % bid and ask totals in the legend.
- **OI change bars**: the OI pane can show the per-candle change (opened vs closed positions) as bars, alone or with the
  line. Live OI is sampled every 10 s per candle, so 1m / 3m charts get their own OI instead of 5-minute steps.

### Fixed
- **Liquidation bars vanished on older candles**: only the last 400 single events were kept, so a busy hour pushed the
  earlier ones out. Per-minute totals are now kept for 3 days. A liquidation that arrived a moment before its candle
  appeared on the chart is no longer left out.
- OKX streams moved to port 443 (OKX is retiring 8443).

## [1.36.3] - 2026-11-05

### Changed
- **Folding the values at the top of the chart (▴) hides the indicator rows too.** It used to leave every indicator's
  name on the chart. Chart settings › "상단 수치를 접었을 때" brings back the old way: names stay, values go.

## [1.36.2] - 2026-11-04

### Changed
- **The market list shows every market**, not just the top 100 (the list draws only the rows on screen, so the length
  costs nothing).

## [1.36.1] - 2026-11-03

### Fixed
- **Coin logos stayed on the wrong rows** after moving a coin up or down (and in search results while typing) until the
  screen was rebuilt: a row that switched coins kept the previous coin's logo.
- A coin hidden from the floating window, removed and later added again came back hidden.

### Changed
- The Hyperliquid socket no longer reconnects every time the symbol list loads, only when a coin had been subscribed
  under a wrongly guessed name.
- Hyperliquid 24 h stats for several coins of one market group share one download.
- The market list is ranked once per snapshot instead of on every redraw.
## [1.36.0] - 2026-11-03

### Added
- **A market list in the chart's symbol picker**, like exchange apps: favorites, or the top 100 by 24 h turnover
  (거래대금), risers (상승) and fallers (하락), over all venues or one of them (Binance, Hyperliquid, Variational). Each
  row shows price and 24 h change; the star adds or removes a favorite. Risers and fallers leave out markets with less
  than $100k of 24 h turnover. The snapshot is fetched only while the picker is open, every 30 s.
## [1.35.0] - 2026-11-03

### Added
- **Stocks, ETFs and commodities on Binance**: SOXL, TSLA, NVDA, QQQ, XAU (gold), XAG and the other 230-odd
  "TradFi" perpetuals now show up in search. Binance lists them as their own contract type (TRADIFI_PERPETUAL), which
  the symbol list used to skip. Search results say what they are (주식, 원자재, 한국 주식 ...).
- **Hyperliquid**: every perpetual of the main market and of the builder-deployed (HIP-3) markets, where stocks,
  indices and commodities trade (xyz:TSLA, xyz:GOLD, xyz:SP500 ...). Live prices on the floating window, home and
  chart; the chart page loads Hyperliquid candles and streams them live (in the app and on the website). Hyperliquid
  has no 6-hour candles, and the order-flow features (order book, liquidations, OI ...) stay Binance-only.
- **Variational**: every listing's price on the floating window and home screen. Its public data is one statistics
  document cached for 30 s, so prices update every 30 s and there is no chart (the chart page says so).
- **Search across venues**, best matches first (exact name, then prefix, Binance before Hyperliquid before Variational),
  by full name too ("gold", "strategy"), with a venue filter on the symbols tab.

### Changed
- **Favorites and the floating window are separate**: an eye on each home-screen row turns that symbol on or off on the
  floating window; it stays in the watchlist either way. Favorites added from the chart's search start off the window.
  The choice follows the account like the watchlist.
## [1.34.3] - 2026-10-30

### Changed
- **The website moved to https://coinfloat.byhyesung.com/** (the old github.io address redirects). The privacy policy and
  the account deletion page point to it, and support@byhyesung.com is the contact address. Web users sign in once more,
  because a browser keeps its login per address.

## [1.34.2] - 2026-10-30

### Added
- **The reason for empty prices where Binance is blocked**: Binance refuses some countries (the United States, for one)
  with HTTP 451. The home screen now says so instead of "연결 중" forever, and a chart that cannot load explains itself
  on the chart instead of staying blank after a short toast.

## [1.34.1] - 2026-10-30

### Fixed
- **Sync no longer treats the recent-liquidations cache as a setting.** It is rewritten every few seconds, so with the
  liquidation indicator on, devices kept uploading and overwriting each other, losing real changes and reloading pages.
- A setting changed just before a sync wins over an older copy from another device.

## [1.34.0] - 2026-10-30

### Added
- **Google account with automatic sync**: one sign-in, then indicators, drawings, layouts, Pine scripts and alert rules
  follow the account between the app and the web, and in the app also the floating window's look and the watchlist.
  Sign-in stays until signing out. The first sign-in on a device asks which copy to keep when both exist; after that the
  newer change wins. Device things stay on the device (window position, interval, zoom). Sign-in is optional: Settings
  tab › Google 계정 · 동기화, or the chart's settings. Built on Firebase Authentication and Firestore over REST (no SDK);
  each user can only reach their own documents (`firestore.rules`).
- **Account deletion** in the app and on the web, with a [public page](https://wlgptjd333.github.io/coin-float/delete-account.html).

### Changed
- **New defaults** for the floating window, from the owner's own setup: fully transparent background (0 %), prices only
  (no symbol names), 9 sp text, 2 updates a second, mini chart 274 x 283 dp. The watchlist still starts with BTC and ETH.
  Existing installs only change in a setting that was never touched.
- The Google Drive sync is replaced: the manual save/load buttons and the Drive permission are gone. Settings saved to
  Drive before stay in that hidden folder but are no longer used; sign in on the device that has the settings you want.
- Builds for Android 16 (API 36, required by Google Play) with AGP 8.9.1, and releases also carry an app bundle (.aab).
  The Paparazzi screenshot tests are removed: that version cannot render with API 36, and they kept no baselines.

## [1.33.1] - 2026-10-30

### Fixed
- **Privacy policy** now matches the app: optional Google sign-in and Drive sync, the other exchanges' public data, and
  the exact alarm and boot permissions (it still said there was no login and that settings never left the device).
- **Indicator search on the phone**: the keyboard covered the results while typing. The sheet now moves up with the
  search box at the top, so results show right below it.
- Stored trade minutes of coins that are not opened again are removed after 48 hours; they were only cleaned up when
  that coin was opened.
- The cross-exchange notes no longer say the other exchanges have no past trades: OKX and Bitfinex do serve them, the
  app just does not download them.

### Changed
- README describes the web version, sync and the cross-exchange data; CI checks the syntax of every chart and web script.

## [1.33.0] - 2026-10-29

### Added
- **Cross-exchange CVD**: with "다른 거래소 체결 합산" on, the CVD and the per-candle delta bars add the taker buys and
  sells of the same perpetual on Bybit, OKX, Hyperliquid and Bitfinex (each switchable in its ⚙) to Binance's. Binance
  is only about half of the trading (BTC, 20 s sample: Binance 46 %, Hyperliquid 23 %, OKX 17 %, Bybit 14 %), so the
  Binance-only line showed half the flow. The other exchanges have no trade history to download: their part is
  recorded while the chart is open, kept on the device for 48 hours per coin, and the CVD legend shows "합산" on the
  candles that include it. CVD ⚙ has a switch to leave it out.

### Changed
- "다른 거래소 체결 합산" now works on its own with the CVD; before, it only fed the footprint and the DOM panel, and
  with neither on it did nothing. The streams run only while one of the three uses them.
## [1.32.0] - 2026-10-29

### Added
- **Indicator rows on the chart, like TradingView**: every indicator drawn over the price (MA, EMA, Bollinger, VWAP,
  Supertrend, volume profile, order-flow overlays, Pine scripts) has its own row at the top left with its values. Tap a
  row for 👁 hide (the row stays, dimmed, to bring it back), ⚙ settings and ✕ remove. Indicators in their own pane keep
  the pane's tag (⚙ ⋯ ✕). With the legend folded (▾) the rows show names only.
- **Indicator search** at the top of the 지표 sheet: filters the list by Korean or English name and abbreviation
  (e.g. "bollinger", "oi", "풋프린트") and finds library scripts too; the library has its own search.
- **29 more library indicators** written from their published formulas, covering TradingView's free built-ins that were
  missing: DEMA, TEMA, MA ribbon, envelope, linear regression channel, Williams Alligator, McGinley Dynamic, TRIX, TSI,
  Ultimate Oscillator, momentum, PPO, DPO, KST, Coppock curve, Fisher transform, balance of power, CMO, bull/bear
  power, accumulation/distribution, Chaikin oscillator, Elder force index, ease of movement, volume oscillator, PVT,
  historical volatility, standard deviation, Vortex, Mass Index (59 in all).
- The Pine paste sheet explains how to bring over an open-source TradingView script and links to TradingView's
  community scripts (TradingView offers no API to import them automatically).
- **Order-book heatmap history is kept**: leaving the chart (app in the background, another tab) stops the order-book
  stream to save battery, and the heatmap used to start empty on every return and took minutes to fill again (one
  column every 1.5-20 s; Binance has no order-book history to download). The map is now stored on the device per coin
  and interval (the 6 most recent, up to 6 hours, ≤ 384 KB each): on return it is back at once, the time away shows as
  an empty gap, and recording continues. Order-book walls were already back within a second or two.

### Fixed
- **Cross-exchange trades (다른 거래소 체결 합산)** looked like they did nothing: they are added to the footprint and the
  DOM's tape, so with neither of those on there was nothing to add to. Switching it on alone now says so (with a button
  to open the DOM), and its legend row says it until one of them is on. Measured on BTC with the DOM on: Binance was 46 %
  of the traded value over 20 s, Hyperliquid 23 %, OKX 17 %, Bybit 14 % (~60 trades a second in all).
- Taps on the chart legend (▾ and the new indicator rows) could do nothing: the legend was rebuilt on every price tick,
  so a tap often ended on an element that had just been replaced. Only the numbers change now.

## [1.31.1] - 2026-10-29

### Changed
- **Crosshair works like TradingView** (app and web): a long press shows it, dragging moves it freely instead of
  scrolling the chart, it stays after the finger lifts (the legend keeps that candle's values) and the next tap hides
  it. It used to vanish as soon as the finger lifted. The default is the free crosshair again; the horizontal line
  snapped to candle prices ("캔들에 붙이기", the 1.29.0 default) and jumped instead of following the finger. Mouse:
  the crosshair follows the pointer as before.

## Web - 2026-10-29

### Added
- The browser tab title shows the live price and 24h change ("BTC 80,512.3 +0.52%"), also while the tab is in the
  background, so the price can be checked from other tabs.

## [1.31.0] - 2026-10-29

### Added
- **Google Drive sync** in ⚙ 차트 설정 › 설정 백업 · 가져오기, in the app and on the web: save the settings file to and
  load it from the signed-in Google account's hidden CoinFloat folder (`drive.appdata`, non-sensitive; nothing else in
  Drive is visible to the app). The app uses Android's Google sign-in, the web Google's browser sign-in; both read and
  write the same file, so settings move between phone and browser.

## [1.30.1] - 2026-10-29

### Fixed
- The floating window comes back by itself after an app update or a reboot when it was on (it stayed gone until the
  app was opened). A window hidden from the notification stays hidden.

## [1.30.0] - 2026-10-28

### Added
- **Web version** at https://wlgptjd333.github.io/coin-float/ (GitHub Pages, built from the same chart page): coin search
  by 24h volume, the coin and interval in the address (`?s=ETHUSDT&i=1h`) so links open the same chart, installable to
  the home screen. Alerts are stored but only fire in the app; the Bitfinex pane needs the app.
- **설정 백업 · 가져오기** (⚙ 차트 설정): indicators, indicator profiles, drawings, pane layout, Pine scripts and alert
  rules as one JSON file, or through the clipboard. The same file moves between the app, the web version and other
  phones. In the app the file goes to the share sheet (Files, Drive, messengers) and is opened with the system picker.
- Web only, once an OAuth client ID is set in `web/config.js`: save to / load from Google Drive (the app's hidden
  folder, sign-in in Google's own window).
- Chart image share saves a PNG in the browser.

## [1.29.1] - 2026-10-28

### Fixed
- **Floating window tap with the mini chart open**: after changing the coin inside the chart, a tap on the price box
  switched the chart back to the tapped coin and only a second tap closed it. A tap on the price box now always closes
  the open chart (coins are changed with the name in the chart's header).
- **Prices on the lock screen**: the notification on the lock screen showed the prices from the moment the phone was
  locked, because the market feed paused until unlock. It now keeps running while the screen is on, locked or not, and
  the notification follows every second there; the floating window catches up when the phone is unlocked.

### Performance
- **Chart screen**: the price in the header faded between the up and down colors. The fade ran about 14 animation frames
  a second (the price changes direction several times a second), and each one redrew the whole window, chart WebView
  included. Measured on a Galaxy S23+ with the chart idle: 207 frames in 15 s, 22 % of them late. The color now switches
  at once, as in the floating window.

## [1.29.0] - 2026-10-17

Built and installed on the phone on 2026-10-17 but never committed; restored on 2026-10-28 from the installed APK
(assets byte for byte, the two Kotlin changes from the decompiled classes).

### Added
- **Indicator profiles** (지표 › 지표 프로필): five built-in setups — 실전 메인 (구조·수급), 타점 정밀 (풋프린트·DOM),
  고래·스윙, 알람 복기·레짐, 클린 차트 — that switch the indicators, their settings, Pine scripts and pane layout at once.
  Own profiles can be saved next to them.
- **Alert profiles** (🔔 알람 › 알람 프로필): four built-in alert sets (추천 정예, 초집중·저빈도, 단타·스캘핑, 스윙) applied to
  the current coin; own sets can be saved. Rules set before this version are kept as "이전 내 알람 (백업)".
- **상황별 지표 · 알람 설명서**: profiles, a three-step check when an alert fires, indicator combinations and the measured
  alert frequencies. Opens from the chart (지표, 🔔 알람, ⚙ 차트 설정) and from 설정 › 차트 · 알람 도움말.
- A fresh install starts with the recommended alert set on BTC (15m volume 4x, 1h 20-candle breakout, 1h RSI divergence,
  4h EMA 200).

### Changed
- New defaults: EMA 20 · 50 · 200, VWAP, volume profile, CVD and OI + liquidations on; crosshair snaps to candles; volume
  moving average on; liquidation bubbles from $50k for 15 minutes; large trades grouped per candle; Bitfinex pane in
  N-candle change mode. Saved settings are kept.

## [1.28.0] - 2026-10-17

### Added
- **Bitfinex margin longs / shorts pane** (지표 → 오더플로우 → 비트파이넥스 롱 · 숏): the size of all margin long and short
  positions in the coin, or their change over N candles, with the % change in the legend. Bitfinex's REST API sends no
  CORS headers, so the app fetches it for the page (one host, one path shape). Checked against the live API on BTC 1h.
- **"설명" tab** (last tab) in every indicator's settings and in Pine script settings: what it measures, how to read it,
  typical settings and the usual traps. A pasted script shows its leading `//` comments there.
- **7 Pine library scripts**: relative volume (RVOL, the alert's own calculation), WaveTrend, Bollinger %B, Bollinger
  bandwidth, Choppiness Index, UT Bot and an RSI divergence with the alert's rules (so a bell can be checked by eye).
  All 30 library scripts were run through PineTS on BTC 1h candles.
- **Volume spike alert options**: average length (10 / 20 / 50 / 100), green / red candles only, minimum candle body.
  The form shows how often each multiple fires (measured on Binance: BTC 15m 3x ~ 4-5 a day, 5x ~ 1-1.5).

### Changed
- Alert history rows say which candle the alert was about and when the notification came; tapping one takes the chart there.
  The notification text names the closed candle ("10/17 14:15 봉 마감").
- 🔔 markers are green below the candle for bullish signals, red above for bearish ones.

### Fixed
- **Bells not matching notifications**: a divergence alert was drawn on its pivot candle, 3 candles before the one that
  closed when the notification came; it now sits on the candle that triggered it. Alarms that arrive late (Doze) now check
  every candle closed since the last check (up to 6) instead of only the newest, so a signal in between is not lost.

## [1.27.0] - 2026-10-15

### Added
- **Bar replay with paper trading** (⚙ → 바 리플레이): pick a candle, everything after it is hidden and the chart
  plays forward one candle at a time (1x / 3x / 10x or step by step) with every indicator computed only from what was
  known then; live data, history loading and order-flow feeds pause meanwhile. Long, short and close at the candle's
  close, open P/L on the bar, entries and results marked on the chart, and a summary (trades, win rate, total %) when
  the replay ends. P/L checked against a hand calculation.
- **Share the chart as an image** (⚙ → 차트 이미지 공유): the chart with a title line (coin, interval, price, time)
  through Android's share sheet.

## [1.26.0] - 2026-10-15

### Added
- **Indicator condition alerts** (🔔 → 지표 조건), checked on closed candles like ta.crossover / ta.crossunder:
  RSI across a level, price across an EMA / SMA, moving average golden / dead cross, MACD across its signal or zero,
  close beyond the Bollinger band. Unit tests cover each; replayed on BTC 15m a MACD signal cross fires about 7
  times a day, so the sheet suggests 1h or higher for it.

## [1.25.0] - 2026-10-15

### Added
- **Compare coins** (top of the indicator sheet): up to three other coins rebased to the first visible candle, dashed,
  live; the legend shows each coin's % move since then.
- **Funding rate pane**: past fundings per candle (summed on daily candles and above), the predicted next rate as a
  dashed line with its annualised rate and the time to settlement.
- **Long / short ratio pane**: all accounts, top traders' positions and (optionally) takers' buy / sell volume.
- **Pivot points** in the Pine library: daily, weekly or monthly; standard, Fibonacci or Camarilla. The levels match
  a hand calculation from Binance's previous daily candle.

## [1.24.0] - 2026-10-15

### Added
- **Chart types**: OHLC bars and baseline (split at the middle of the visible range, like TradingView's 50 % level).
- **8h candles** (also for alerts), and the interval bar's **⋯** picks which intervals it shows.
- **Time zone**: the phone's or UTC for the axis, the crosshair and drawing labels. In local time the axis says when
  the engine's day marks (00:00 UTC) fall locally ("15일 09:00") instead of implying local midnight.
- **Day separators** (week separators on daily candles) and **visible high / low price labels**.

## [1.23.0] - 2026-10-15

### Added
- **Drawing tools**: trend-based Fibonacci extension (C + (B - A) x level, three handles, the retracement's level
  editor and presets), anchored VWAP (from the tapped candle, optional one-sigma band; from a day's first candle it
  equals that day's VWAP exactly), fixed range volume profile (buy / sell split, value area, POC; real trade prices
  where the footprint holds them).
- **Undo / redo** for drawings (50 steps per coin), **magnet** off / weak / strong, **lock** and **clone** in the
  drawing bar, and a **drawing list** to show, hide, lock or delete each drawing.

## [1.22.0] - 2026-10-15

### Added
- **Drawing tools**: parallel channel (width handle, middle line, fill, extension), horizontal ray, arrow, text notes
  (multi-line, size, background; double-tap to edit), long and short position (entry, target, stop and end
  handles, risk / reward, % to target and stop, position size from account and risk %, and the outcome: target hit,
  stopped (a candle touching both counts as stopped), running or expired with its P/L).
- **Tool groups in the rail**, like TradingView: lines, Fibonacci, shapes, positions; a group opens its list and
  remembers the last tool used. Horizontal rays can carry price alerts.

## [1.21.0] - 2026-10-15

### Added
- **Spot CVD next to the perp CVD** (Binance spot, same scale, live): perp-led vs spot-led moves at a glance; coins
  without a spot market say so. CVD can be in dollars (taker buy quote volume, default) or coins, and reset daily,
  weekly or monthly.
- **Order book ladder**: a buy / sell share gauge of the resting size on screen; liquidity added (+) or pulled (−)
  within the last 1.5-3 s per row; tap a row to draw a horizontal line or set a price alert there.
- **Footprint details**: double-tap a candle (footprint on) for its trades per price in a table: sell, buy, delta,
  POC, value area, volume, delta and buy share.
- **Indicator sets** (top of the indicator sheet): save which indicators are on with the pane layout under a name and
  switch in one tap; "기본", "오더플로" and "스윙" are built in.

## [1.20.1] - 2026-10-14

### Fixed
- **Changing the coin kept the previous coin's price axis** once the axis had been dragged (BTC's 82,000-85,000 for a
  coin at 0.004, the chart looked empty until "A" was tapped). A new coin fits every pane's axis again, and so does a
  new interval whose price is outside the view.
- **Indicators merged into one pane did not scale together.** Dragging a pane's price axis now stretches every
  indicator in it by the same ratio (and in the main pane the indicators laid over the chart), auto-fit ("A" or a
  double tap) brings them all back, and all scales of a pane share the same margins so their levels line up.
- **Pane heights jumped when panes were merged, split or reordered**: a height now belongs to every indicator of the
  pane, so the merged pane keeps its size.

### Changed
- The order book panel can be much narrower (down to about 76 px); narrow panels use smaller digits, a thinner
  traded-volume column and drop the time in the tape.

## [1.20.0] - 2026-10-14

### Added
- **Trades from other exchanges** (indicator sheet: 다른 거래소 체결 합산): live trades of the same perpetual from
  Bybit, OKX, Hyperliquid and (optionally) Bitfinex are added to the footprint, the tape (with the exchange's letter)
  and the ladder's traded volume. Prices and sizes are converted to the Binance contract's units (1000PEPE: OKX
  contract value and price x1000, Hyperliquid kPEPE); a source whose prices are more than 1 % off is dropped as a
  wrong pairing, and a coin an exchange does not list is shown as missing. Other exchanges are live only (no history).

## [1.19.0] - 2026-10-14

### Added
- **DOM and time & sales panel** (indicator sheet, order-flow section): a panel on the right of the chart; the chart
  gets narrower instead of being covered, and the panel folds to a thin tab.
  - 호가 (ladder): asks above, bids below, grouped by a price step (auto about 0.005 % of the price, or x1-x100 of
    the tick), size bars (or cumulative), levels 3x the median in bold, the last trade in the middle, and a column
    with the volume traded at each row in the last 5 minutes (buys / sells)
  - 체결 (tape): market orders merged from their fills, with a minimum size filter and highlighted big orders
  - optional 100 ms book updates while the ladder is on screen (500 ms otherwise)

### Changed
- The trade engine fetches history only for the footprint; the ladder and the tape use live trades only.

## [1.18.0] - 2026-10-14

### Added
- **Chart alerts** (🔔 in the chart toolbar), checked at every candle close of the chosen interval (1m - 1w) and sent
  as notifications, also while the app is closed:
  - volume spike: the closed candle traded N times (2 / 3 / 5 / 10 or any) the average of the previous 20
  - divergence: RSI, MACD, CVD (from taker buy volume) or volume; regular and / or hidden; bullish and / or bearish;
    pivots as TradingView's divergence script (5 bars left, 2 / 3 / 5 bars to confirm, 5-60 bars apart)
  - N-candle high / low breakout (20 / 50 / 100 / 200), optionally only on 1.5x volume; default 50 with volume
  - price level, or a horizontal / trend line drawn on the chart (🔔 알람 in the line's bar): the alert follows the
    line when it is moved and goes when the line is deleted
  - "once" switches an alert off after it fires; fired alerts are listed and marked on the chart (🔔)
- Tapping an alert notification opens the chart on that coin and interval.

### How it works
- No service runs for alerts: AlarmManager wakes the app at the next candle close, the closed candles are fetched
  once per coin and interval, every due rule is checked, and the next close is scheduled (also after a reboot or an
  update). With "alarms & reminders" allowed they are on time; otherwise Android may deliver them a few minutes late.
- Replayed on real data: on BTC 15m each divergence kind fires about 0.5-1.6 times a day, a 3x volume spike about
  2.7 times; a 20-candle breakout fired 27 times a day on 5m, hence the 50 + volume default.

## [1.17.0] - 2026-10-14

### Added
- **Footprint** (indicator sheet, order-flow section). Zoomed in, each candle becomes price cells with the market
  sells (left) and buys (right) traded there; cell shade follows the volume. Diagonal imbalances (buy at a row vs sell
  one row lower, 300 % by default) are bold, 3+ stacked imbalances get a bar on the candle's side, the candle's POC is
  outlined and its delta and volume sit under it. Cells only, or delta / volume numbers, are available in the settings;
  numbers appear once a cell is wide enough. Candles without trade data stay ordinary candles.
- **Trade engine.** Every Binance aggTrade of the open symbol, live and back-filled for the last 1-12 hours (newest
  first, at under half of Binance's request budget), binned per minute and price step and kept on the phone for 48
  hours, so the next start only fetches what is missing. aggTrade ids are consecutive, so reconnect gaps are fetched
  again and nothing is counted twice; the per-candle sums match Binance's candle volume and taker-buy volume.

### Changed
- **Volume profile** uses the real trade prices for candles whose trades are all held (footprint on), and the even
  high-low spread only for the rest.
- Several features can listen to one market stream (large trades and the trade engine share aggTrade).

## [1.16.0] - 2026-10-13

### Added
- **TradingView-style pane management.** Every lower indicator (RSI, MACD, CVD, OI, liquidations, Pine scripts in
  their own pane) has a pane menu (tap its name, then ⋯):
  - move the pane up / down
  - merge with the pane above / below, or split back into its own pane
  - lay it over the main chart on its own scale
  - maximize the pane, collapse it to its name and values, or reset all pane heights
  The layout (order, grouping, heights dragged on the separators) is kept across restarts, and an indicator switched
  off keeps its place for when it comes back. "Merge lower indicators" now regroups the current panes.
- **Pane legends.** Each pane shows its indicators' values at the crosshair candle (or the newest) in its tag.
- **Any number of average lines** (up to 10) in the moving average and EMA settings: "＋ 선 추가" and ✕ per line.
- **Settings templates** in every indicator's settings: save the current settings under a name, apply or delete them in
  one tap.

### Changed
- **Bid / ask no longer covers the newest candles.** By default the two prices are labels on the price axis, stacked
  above and below the last-price label like TradingView; the lines are fainter (adjustable). The in-chart labels can
  still be chosen (left or right), with font size, opacity and an optional quantity.

## [1.15.3] - 2026-10-13

### Fixed
- **Ichimoku's cloud stopped at the newest candle.** Pine plots shifted forward (`offset` > 0) are now drawn past the
  last candle, with their fills, so the cloud projected 25 bars ahead shows like on TradingView.
- **`fill()` ignored per-bar colors.** A fill colored by a condition (e.g. `spanA > spanB ? green : red`) now changes
  color where the condition does; the Ichimoku cloud is green above and red below, like TradingView's.
- **MACD signal line started 8 candles early.** It was seeded from a single MACD value; it now starts from the simple
  average of its first values, like `ta.ema`, and matches TradingView from the first point.

### Added
- **Pine `barcolor()`** recolors candles (it was ignored), so community scripts that color candles work.

### Changed
- **Moving average defaults** are 5 / 10 / 50 / 100 / 200 / 400, all on (red, yellow, green, light blue, white,
  purple). Settings already changed in the app are kept.

## [1.15.2] - 2026-10-13

### Changed
- **Large-trade and liquidation bubbles are adjustable so they cover less of the chart.** Bubble size now goes from
  0.2x to 2.5x, a new maximum bubble size (6-40 px) caps the biggest prints, the fill opacity goes down to 0 %, and the
  border has its own opacity (0 % = no border). The default fill is lighter (large trades 20 %, liquidations 22 %).

## [1.15.1] - 2026-10-13

### Fixed
- **A big market order showed up as several small bubbles.** An order that sweeps several price levels arrives as one
  trade record per level (same time, same side); they are merged back into the order with its volume-weighted price,
  so a bubble is the size of what one trader did, and the automatic threshold (top 0.5 %) is measured on orders.
- **Big trades took a minute or more to appear** after switching them on (the automatic threshold first collected 200
  live prints). The last 1,000 trades are loaded on start: the threshold is known at once and the last minutes' big
  orders show right away; live trades that arrive meanwhile are joined without duplicates.

### Changed
- **Bubbles no longer cover the candles:** large-trade and liquidation bubbles are drawn behind the candles, their
  amounts on top with a dark outline so they read on any background.
- **Cleaner default moving averages:** 20 / 50 / 200 in gold, cyan and magenta (colors that never read as up/down
  candles); 5 / 10 / 100 are there but off. Settings you changed are kept.

## [1.15.0] - 2026-10-13

### Added
- **Pine Script® indicators on the in-app chart**, run by [PineTS](https://github.com/LuxAlgo/PineTS) over the
  candles the chart already has (no extra network). Loaded only when a script is on.
  - **Indicator library (22):** Ichimoku, EMA cross signals, Parabolic SAR, HMA, VWMA, Keltner, Donchian, pivot
    highs/lows, Stochastic RSI, Stochastic, CCI, Williams %R, Awesome Oscillator, ROC, Squeeze Momentum, DMI/ADX,
    Aroon, ATR, Z-score, OBV, MFI, Chaikin Money Flow. Written from the standard published formulas; all 22 checked
    to run on 1,500 BTC 15m candles.
  - **Paste your own script** (or TradingView open-source scripts) with the 클립보드에서 붙여넣기 button; the code is
    checked before it is added and errors are shown.
  - Each script gets a settings sheet built from its `input()`s, plus color / width / visibility per plot.
  - Scripts run in a Web Worker, so even heavy ones never stall panning or the live price; the forming candle is
    recomputed at most every 4 s (less often when scripts are slow: never more than 1/4 of the time busy).
  - `request.security` works: other intervals of the symbol come from Binance futures (cached 30 s). Checked with a
    community-style script using var state, arrays, loops, labels and a 1h security call.
  - Drawn: plot (line, step, histogram, columns, area, circles), hline, fill, bgcolor, plotshape / plotchar markers,
    and line / label / box drawings. Overlay scripts sit on the price chart, others in their own pane; values show in
    the legend. Scripts compute on the newest 1,500 candles, at once when a new candle opens.
    Not drawn: barcolor, tables, strategy results; offsets into the future are cut at the last candle.

### Changed
- **License: GNU AGPL-3.0** (PineTS is AGPL-3.0). Versions up to 1.14.1 stay MIT. Notices updated in the app, README
  and THIRD_PARTY_NOTICES; PineTS's license is in third_party/pinets/LICENSE.

## [1.14.1] - 2026-10-13

### Changed
- **Coins show their real logos.** Logos come from Binance's image server by base asset (CoinCap as a second source;
  "1000PEPE" uses PEPE's), are downloaded once and kept on the device for 30 days, so new listings need no app update.
  A coin without a logo is not asked for again for a day and shows the brand-colored letter badge, as it does while
  its logo loads.

## [1.14.0] - 2026-10-13

### Changed
- **New app icon:** a floating price window with a rising line on a mint gradient (the app's overlay), readable down
  to small launcher sizes, with a themed (monochrome) version for Android 13+ and a matching status-bar icon.
- **Home header shows the logo**, and coin badges use each coin's brand color (BTC orange, ETH blue, SOL purple ...;
  others get a stable color from their name; "1000PEPE" shows P).

### Fixed
- **"오프라인" banner in the chart while the internet worked.** The banner trusted the WebView's online flag, which
  can stay "offline" after the app comes back from the background. It now shows only when the live price connection
  is really down (for 3.5 s), and the app tells the chart the real network state when it returns, so the chart
  reconnects at once instead of waiting out the retry delay.

## [1.13.0] - 2026-10-12

### Added
- **VWAP** (volume-weighted average price of hlc3), reset daily / weekly / monthly (UTC), with ±1σ and ±2σ bands.
- **Supertrend** (ATR period and factor, up/down colors), the same calculation as TradingView's `ta.supertrend`; the
  line breaks where the trend flips.

### Changed
- **RSI** as on TradingView: RSI-based moving average (SMA/EMA, 14), shaded band between overbought and oversold, 50
  midline.
- **MACD:** four-shade histogram (strong while a bar grows away from zero, light while it shrinks back) and SMA/EMA
  choice for the MACD and signal averages.
- **Volume:** optional moving average line (20).
- Checked against TradingView's formulas on 1,500 BTC 15m candles: Supertrend (direction and value on every bar),
  VWAP and bands, RSI, RSI MA and volume MA match exactly.

## [1.12.0] - 2026-10-12

### Added
- **Drawing settings like TradingView.** Double-tap a drawing (or ⚙ 설정 in its bar) for a sheet with three tabs,
  applied live on the chart: 취소 restores the drawing, 확인 keeps it.
  - 모습 (style): color, width, line style; trend line extend left/right/both and a stats label
    (price change, %, bars); horizontal line price label on/off and side; rectangle fill color and opacity.
  - 좌표 (points): exact price of each point and one-bar steps in time.
  - 보임 (visibility): show the drawing on minute / hour / day / week+month charts.
  - 템플릿: save a drawing's look as the default for new ones, or go back to the app default.
- **Fibonacci retracement with 24 level slots** (on/off, value, color each), one-color mode, level line width and
  style, extend, trend line on/off and color, background fill and opacity, labels as value / percent / hidden with or
  without prices, left or right, reverse, and log-scale levels. Presets: 핵심 되돌림 (default), 트레이딩뷰 기본,
  OTE (ICT), 하모닉, 확장 목표.

## [1.11.1] - 2026-10-12

### Fixed
- **The chart screen kept the main thread busy (~80% CPU) and showed no countdown (1.11.0).** The page's
  candle-close callback shared its name with the bridge method, so the method called itself and re-posted itself
  forever instead of updating the header. Measured on the phone: main thread at 81% with the chart open. All bridge
  callbacks are now named apart from their methods.

### Changed
- **Full screen / landscape bar shows the 24h change too**, like the portrait header: price, 24h change, then the
  time left in the candle. The 24h ticker stream is only subscribed while that bar is on screen.
- Interval chips cut off by scrolling fade out at the edges instead of showing half a label.

## [1.11.0] - 2026-10-12

### Changed
- **Candle countdown moved next to the price at the top**, like exchange apps. It sat under the last-price label on
  the price axis, where it covered the axis prices. The chart header now shows the price, then the 24h change over
  the interval and the time left in the forming candle ("15m 04:12", "4h 2:30:00", "1W 6일 23:59"). In full screen
  (and landscape) the chart's own top bar shows it as a small label right after the price.
- **Header tidied:** tapping the price block opens the market stats (24h high/low, volume, funding); the separate
  stats button is gone, so the symbol has room again (checked at 393 and 360 dp, also with long names such as
  1000PEPEUSDT).
- **Prices use the contract's real decimals.** Binance pads prices ("83043.60" for a 0.1 tick), and the chart showed
  that padding: "87,000.00" on the axis and in every label. It now shows "87,000.0", which also narrows the price axis.

## [1.10.2] - 2026-10-11

### Fixed
- **Mini chart of a removed coin closes.** Removing a coin from the list while its mini chart was open left the chart
  on that coin with a price that no longer updated.

### Tested
- In-app chart checked with real touch input in a headless phone-sized browser: about 2,600 random taps, drags,
  pinches, settings changes, interval/symbol switches and pause/resume cycles (with every indicator and order-flow
  feature on and off) produced no script errors and no broken state.

## [1.10.1] - 2026-10-11

### Fixed
- **Zooming out at the live edge keeps the newest candle at the right.** The new pinch zoomed around the fingers, so a
  big zoom-out pushed the newest candle to the middle and left the right half of the chart empty. The empty space
  right of the newest candle now never grows past what it was, as in TradingView.
- **No jump when older history arrives mid-pinch.** Prepending candles shifted every index under the gesture's anchor.

### Performance
- **Price labels are formatted ~20x cheaper.** The chart engine formats every axis label on every frame, and each call
  built a new number formatter; that was the largest single cost of a frame (2.5 s of a 33 s profile with all features
  on, now 0.1 s). One formatter per precision is reused.
- **Liquidation pane:** a burst of liquidations (dozens per second in a cascade) rebuilt the pane over every loaded
  candle each time; rebuilds are now folded into one every 500 ms.
- **Notification:** every update costs System UI ~30 ms of CPU (measured), plus every app that listens to
  notifications. While the floating window is on screen (it already shows the live price) the notification's prices
  refresh every 10 s instead of 2 s. (With the window hidden the price feed is paused for battery, so the notification
  does not change then; only while the app itself is open with the window hidden does it still follow every 2 s.)

## [1.10.0] - 2026-10-11

### Fixed
- **Pinch zoom follows your fingers, like TradingView.** The chart engine changed the candle width by only half of the
  change in finger distance, so pinching the fingers to half their distance zoomed out about 22% and going from days to
  months took a dozen pinches. Now half the distance shows twice as many candles, the candle under your fingers stays
  under them, and two fingers also pan.
- **History fills in while you zoom out.** The pages needed for the empty left side (1,500 candles each, up to 4 at a
  time) are requested together and merged in one rebuild, and loading continues until the view is filled. Before, one
  page of 1,000 loaded per touch and then waited for the next gesture.

### Changed
- **The zoom is kept across timeframes and symbols, and the next time the app opens**, like TradingView: zoom out on
  15m, switch to 1h and the chart stays as zoomed out.

## [1.9.9] - 2026-10-11

### Changed
- **Zoom out to about 4,000-5,000 candles on one phone screen** (1.9.8: ~1,500; before that ~250), e.g. ~6 weeks of
  15m, ~6 months of 1h or ~2 years of 4h at once. Older history keeps loading while you zoom or scroll left, up to
  20,000 candles. Measured redraw cost on a PC: 4,000 candles ~18-35 ms, 8,000 ~60 ms, 16,000 ~156 ms, so the limit
  stops where panning would start to stutter on a phone; a higher interval shows a longer span smoothly.

## [1.9.8] - 2026-10-11

### Changed
- **Zoom out much further in the in-app chart.** The minimum candle spacing was 1.5 px, so a phone screen held only about
  250 candles (under 3 days on 15m). It is now 0.25 px (about 1,300-1,500 candles per screen), older history loads in
  pages of 1,000 while you zoom out, and up to 6,000 candles are kept (about two months on 15m).

## [1.9.7] - 2026-10-11

### Performance
- **The coin list is cached on the device.** Every app start downloaded Binance's full exchangeInfo (1.1 MB of JSON,
  900+ contracts) and parsed all of it, and the app, the service and the screens could each do so at the same time.
  The few fields the app uses (about 500 USDT perpetuals) are now kept in a small file and refreshed at most once a day;
  concurrent requests share one load. Starts are lighter and work offline with the last known list.

## [1.9.6] - 2026-10-11

### Added
- **Color picker.** "직접" next to the text / background swatches opens a sheet with a saturation-brightness pad, a hue
  bar, before/after preview, HEX field and the presets (it was only a HEX text field). A custom color shows as its own
  swatch.
- **Up / down colors** (settings › 상승 · 하락 색): green-up/red-down or red-up/blue-down (Korean style), applied to the
  floating window's 24h change, the mini chart (candles, volume, price, change), the home watchlist and the chart header.
  The chart page keeps its own palette setting.

### Battery
- **The price feed uses the 1m candle stream** (latest price at most every 250 ms) instead of one message per trade. Calm
  markets differ little (BTC 1.5 vs 1.2 messages/s when measured), but busy ones send dozens to hundreds of trades per
  second per coin (ETH 9.5 vs 1.9/s even on a quiet Sunday) while the window redraws only a few times a second. The
  per-trade stream is still used when the fastest (10 FPS) refresh is selected.

## [1.9.5] - 2026-10-11

### Changed
- **The ongoing notification shows prices instead of "시세 감시 중".** Title: the first coin (e.g. "BTC 83,021.1 +0.99%"),
  below it the other coins; expanding it lists every coin on its own line. When the feed is not live it says so
  ("연결 중…", "숨김 · 마지막 가격", "일시정지 · 마지막 가격") instead of passing an old price off as current.
- Battery: price-only changes re-post the notification at most every 2 s and only when its text changed; with the screen
  off or the window hidden the feed is paused, so it does not update at all. Silent, no timestamp.

## [1.9.4] - 2026-10-11

### Fixed
- **No invisible "watching" service without the overlay permission.** If "display over other apps" was off, starting the
  floating window still ran the foreground service (notification, socket, battery) with nothing on screen. It now stops
  right away and keeps the on/off choice.
- **The window comes back by itself after the permission is granted again.** Returning to the app from the permission
  screen only refreshed the home notice; now, if the floating window was on, it is restored immediately.

## [1.9.3] - 2026-10-11

### Fixed
- **The floating window could open at the default spot with BTC/ETH for a moment** and then jump to its saved place and
  coins. On a cold start the service used the settings' placeholder defaults before DataStore had been read; it now waits
  for the saved settings.
- **Frozen prices shown as live after a network change.** Switching Wi-Fi <-> mobile could leave the socket half-open
  until a ping timed out. The feed now reconnects as soon as the default network changes, and a watchdog replaces the
  socket if no market data arrives for 15 s (every coin sends a mini-ticker each second, so silence means a dead socket);
  the window dims while it reconnects.
- The in-app chart reconnects as soon as the device is back online (it waited out its retry back-off, up to 15 s) and
  fills in the candles it missed.
- Opening the app no longer pops a "시세창을 시작합니다" toast every time it silently restores a floating window that
  was already on (only starting it yourself shows it).
- The chart page, which now lives for the whole app session, keeps its candle series bounded (a 1m chart used to grow
  by 1,440 candles a day).

## [1.9.2] - 2026-10-11

### Fixed
- **Chart tab no longer reloads every time you come back.** Leaving the tab destroyed the chart page; returning rebuilt it
  and refetched 1,000 candles and every order-flow feed, and lost zoom/scroll. The page now stays alive while the app is
  open and is only paused (sockets and timers stop) when another tab is shown.
- **No more holes in the chart after a pause.** On resume the chart refetched only the last 60 candles, so being away for
  longer than 60 candles (e.g. 2 hours on 1m) left a gap that indicators then bridged. It now fetches everything that was
  missed, or starts over if more than a full page was missed.
- Changing any display setting (even dragging a slider) re-synced the price subscriptions and re-published every price;
  it now only does that when the coin list changes.
- The notification's "설정" button opens the settings tab (it opened whatever tab was last shown).
- **Mini chart background matches the floating price box again** (same color and opacity). 1.9.0 forced it to be
  nearly opaque, which turned it into a solid (light) panel with a light background color.

### Changed
- Chart header: the 24h change is live from the stream; the REST stats poll every 30 s only while the stats row is open
  (every 5 minutes otherwise).

## [1.9.1] - 2026-10-11

### Changed
- **Mini chart candles are fully live.** While a mini chart is open it subscribes to Binance's candle stream for that coin
  and interval (a few updates per second), so the forming candle's volume and exact high/low are live too. 1.9.0 built the
  candle from the price stream only, so volume and the extreme wicks waited for the once-a-minute REST refresh. The stream
  is dropped as soon as the chart closes; REST now only loads the history and runs as a 5-minute safety refresh.

## [1.9.0] - 2026-10-11

### Floating window
- **24h change next to the price** (setting "24시간 등락률 함께 표시"), colored up/down. The option already existed in
  the saved settings but nothing showed it. It comes live from Binance's mini-ticker stream (1 message/s per coin, far
  lighter than the trade stream), and the home watchlist uses the same live value.
- **Tapping a row opens that coin's mini chart** (it always opened the first coin); tapping another row while the chart is
  open switches coins, tapping the same one closes it.
- Dropped near a screen edge, the window snaps flush to it.

### Mini chart
- **The forming candle rolls over live**: a new candle opens from the price stream when its period starts, instead of the
  last candle stretching until the next REST refresh.
- Volume bars under the candles, and as many candles as the window is wide (80 loaded, about 5 dp each).
- Touching a candle shows time and OHLC inside the chart; the header keeps the live price and 24h change.
- The chart window keeps a nearly opaque background so it stays readable with a see-through price box.
- The header only redraws when its text changes; "BTCUSDT ›" hints that a tap switches coins.

### Battery
- The mini chart refreshes from REST once a minute instead of every 15 s (the live candle no longer depends on it).
- The home screen's REST 24h snapshot runs every 5 minutes instead of every minute (the stream keeps it live).

### Developer
- Screenshot tests also render the floating price window and the mini chart.

## [1.8.0] - 2026-10-11

### Changed - redesigned app
- **One dark design for the whole app**, matching the chart: the screens used Material You wallpaper colors and the
  system light/dark mode, so on most phones they were white with random accent colors next to a dark chart and a dark
  status bar. The window is dark from the first frame (no white flash at launch).
- **Bottom navigation** (홈 · 차트 · 종목 · 설정) instead of five top tabs; the guide tab is now part of settings.
- **Home**: status pill (실시간 / 연결 중 / 꺼짐), switches for the floating window and its visibility, and a watchlist
  with live prices, 24h change and coin badges; tap a coin to open its chart. Prices now stream on the home screen even
  while the floating window is off.
- **Symbols**: search field with results and one-tap add; your list with reorder and remove.
- **Settings**: grouped list with a live preview of the floating window, segmented controls instead of long radio lists,
  color swatches with a custom HEX option, refresh rate with a plain-language hint, mini chart, a stability guide
  (Samsung / Android 13+) and app info (version, licenses, privacy) as dialogs.
- Permission notices are calm amber cards with a short "허용이 안 될 때" guide instead of a red error box.
- Prices use tabular digits, so they do not jitter while ticking.
- Chart: the header is flush with the chart; lower-pane tags show only the name (tap for settings / close); the heatmap
  color key appears for a few seconds after switching it on instead of staying on screen.

### Fixed
- Switching tabs could open a tab already scrolled down (all tabs shared one scroll position).

### Developer
- Paparazzi screenshot tests render every screen on the JVM (`./gradlew :app:recordPaparazziDebug`), so the UI can be
  reviewed without a device.

## [1.7.0] - 2026-10-11

### Battery / heat
- **App screens no longer redraw 10 times a second.** The live price was read at the top of the whole settings screen, so
  every tick recomposed the entire UI (chart tab included). Prices now reach the screens at most 4 times a second and only
  the card or header that shows them updates; nothing flows while no screen is visible.
- **Overlay default refresh is 5 FPS** (was 10). It still reads as live, but the always-on window is redrawn half as often.
  An explicit choice in the display settings is kept.
- **The feed stays paused on the lock screen.** It used to resume on screen-on even though the overlay cannot be seen
  behind the lock screen; it now waits for the unlock.
- Chart WebView: removed a forced hardware layer that added an extra GPU copy to every frame.
- Chart page: repaints caused by data feeds are merged (at most 4 per second), the forming candle is applied at most every
  0.4 s, the legend and countdown only touch the DOM when their text changes, depth bars are re-binned only when the book or
  the visible range changes, and large-trade sizes use a ring buffer instead of shifting a 2,000-item array per trade.
- **Bid/Ask uses the top-5 book (2 updates/s)** instead of the book ticker, which sends about 250 messages per second for
  BTC that the page had to parse.

### Added
- **Volume profile (매물대)**: volume by price for the visible (or all loaded) candles, buy/sell split, POC line and 70 %
  value area, with its own settings.
- Intervals **6h, 12h, 3D, 1M** (month candles count down to the real month end).
- Drawing tools **ray (연장선)** and **vertical line (수직선)**.

### Fixed
- Heatmap colors were scaled against the median row; the dense rows next to the price then saturated and covered the
  candles. They are now relative to the 90th percentile and never fully opaque, so only real walls turn warm.
- Lower panes kept snapping back to their default height whenever any setting changed.
- The drawing rail was cut off in landscape; it scrolls now.

## [1.6.0] - 2026-10-10

### Added
- **Bid / Ask**: best bid and ask lines with price/size tags, spread and (with walls/heatmap on) book imbalance. Free
  Binance public book-ticker data.
- **Merge lower panes**: RSI, MACD, CVD, OI and liquidations can share a single pane (chart settings or indicator list).
  Every lower pane has a tag row with name, settings and close.
- **Candle countdown** under the last-price label on the axis; the OHLC line is collapsible (tap the chevron, or hold the
  crosshair) so the indicator values no longer eat chart space.
- Drawings: hide/show all, undo after delete, style bar. Android Back closes sheets / tools / selection inside the chart first.
- Connection banner when the live feed drops, offline hint.
- About card: open-source licenses, privacy policy and a not-investment-advice notice. PRIVACY.md, THIRD_PARTY_NOTICES.md.

### Changed
- **Large trades no longer cover the chart**: bubbles fade out after a configurable time (default 15 min), smaller and more
  transparent by default, optional "sum per candle" (one buy + one sell bubble per candle) and outline-only style.
  Liquidation bubbles fade the same way (default 1 h).
- **Heatmap is readable**: sampling follows the candle interval, the current book is carried across the empty history so
  it is visible at once, three palettes, sensitivity/opacity, a color key, and history survives price re-centering.
- Release builds are minified (R8 + resource shrinking): APK 11 MB -> 1.6 MB.
- CI: unit tests, lint, release build and script syntax check on every push; release workflow only attaches an APK to a
  release when a stable signing key is configured (otherwise every CI build would be signed with a different throw-away key and
  could not update an installed copy).
- Header ignores the system font scale so the symbol is no longer truncated; chart text size is fixed.

### Fixed
- Candle/price panes: OHLC legend can be read over busy overlays (soft backdrop).

## [1.5.0] - 2026-10-10

### Added
- **Per-indicator settings.** Every indicator has its own ⚙ sheet (indicator list, or the gear in the chart toolbar for the
  chart itself) with live preview: colors, line width, periods, levels, fills and more. Bollinger bands: period,
  deviation, band/mid colors, width, band fill. MA/EMA: period, SMA/EMA type, color and width per line. RSI, MACD, CVD,
  OI, liquidations, large trades, wall profile, heatmap and liquidation map each have their own options.
- **Price axis zoom** - drag the price axis up/down to scale it (finger or mouse); drag the chart body vertically to move
  the price range (can be switched off); double-tap the axis to reset.
- Compact **A** (auto-fit) and **L** (log scale) buttons in the corner under the price axis.
- Chart settings: red/blue ("Korean") or custom candle colors, hollow candles, black background, grid, magnet crosshair,
  % scale, margins, legend detail, last-price line.
- Selected drawings get a small style bar (color, thickness, dash, delete).

### Fixed
- **Order-book walls no longer blink.** Re-syncing the book keeps the old picture until the new one is ready, walls must
  persist 1.2 s and linger briefly, depth bars sit on a fixed price grid and the scale changes smoothly.
- **Walls on the wrong side of the price.** Buy walls are only shown under the market and sell walls above it; bars
  never reach across the best bid/ask and a crossed book is repaired instead of drawn.
- Wall labels sit next to the bar (not on top of it) as small text with a halo.
- Open-interest and liquidation panes could shift every overlay on 1m/3m/1w charts (their timestamps were not on the
  candle grid).
- Volume-style panes show compact axis labels (7.63B) instead of 7,625,082,330.90.
- The TradingView logo is removed from the chart; the required attribution is in the chart settings sheet and README.

## [1.4.0] - 2026-10-10

### Changed
- **In-app chart rebuilt without TradingView's widget.** It now runs on TradingView's open-source `lightweight-charts`
  engine bundled in the app: it works offline, uses far less battery and no longer shows duplicated timeframe/tool bars.
  - One-line native header (symbol, live price, 24h change); funding/high/low/turnover fold away behind a chevron.
  - Slim in-chart toolbar: scrollable intervals (1m-1W), chart type (candle, Heikin-Ashi, line, area), indicators.
  - **Drawing tools sit in a rail with a collapse arrow** - folded away the chart uses the full width. Trend line,
    horizontal line, Fibonacci, rectangle, measure; select/move/delete; saved per symbol, anchored to time and price.
  - Landscape/fullscreen give the chart the whole window and hide the system bars.
- **Moving averages: 5, 10, 50, 100, 200, 400** in red, yellow, green, blue, white and purple (periods and on/off per
  line in the indicator sheet). Long averages no longer squash the candles.
- Order flow & market data (all from Binance public USDT-M data, only active while switched on and the chart is visible):
  CVD + per-candle delta, open interest, live liquidations (bubbles + long/short volume), large-trade bubbles,
  order-book walls with depth profile, liquidity heatmap, and a modelled liquidation map (labelled as an estimate).
- Other indicators: EMA 20/50, Bollinger bands, RSI, MACD, volume.

### Battery
- The price publisher no longer wakes the CPU every 100 ms around the clock; it is event driven.
- The market feed now pauses while the overlay is hidden (it previously kept streaming for nothing) as well as while
  the screen is off; it resumes on show / screen on.
- Overlay rows that did not change are not re-formatted; the notification is only re-posted when it changed.
- Chart page stops all sockets and timers whenever the app is in the background.

### Fixed
- WebSocket: a late `onClosed`/`onFailure` from a replaced socket could tear down the new connection or schedule a
  needless reconnect (e.g. quick screen off/on).
- Overlay froze after Hide -> screen off/on -> Show because the feed was never resumed.
- Symbol list edits (add / remove / move up / move down) could lose updates when tapped quickly.
- `MainActivity` re-applied the launch tab/symbol after every recreation; rotation no longer reloads the chart.
- Prices of low-priced coins were shown with 2 decimals in the status tab; mini-chart axis labels showed `0.0000`
  for sub-cent coins.
- Mini chart: out-of-order kline responses could show another symbol/interval's candles.
- Overlay is re-clamped into the screen after rotation and dimmed while the market feed is disconnected.
- WebView: a renderer crash no longer takes the whole app (and the overlay service) down; links cannot replace the
  chart page; WebView is destroyed when leaving the chart tab; DevTools only in debuggable builds; file/universal
  access disabled.
- Settings sliders no longer lag/jump; the live-price flag shared between coroutines is atomic.

---

## [1.2.0] - 2026-10-05

### Added
- **Full Interactive TradingView Chart (앱 내 트레이딩뷰 전문 차트 탑재)**:
  - Added dedicated "차트" tab in `MainActivity` with embedded TradingView Advanced Real-Time Chart widget.
  - Dark-themed hardware-accelerated WebView rendering Binance USDⓈ-M Perpetual pairs (`BINANCE:${symbol}.P`).
  - Supports all timeframe intervals, interactive crosshair, pinch-to-zoom, pan, technical indicators (RSI, MA), and volume.
  - Horizontal chip selector allows instant switching between all user-selected symbols.
- **Deep Linking from Mini Chart to TradingView (미니 차트에서 트레이딩뷰 전체 화면 연동)**:
  - Added expand button (`⛶`) in the floating mini-chart header.
  - Tapping `⛶` seamlessly transitions the user to `MainActivity`'s "차트" tab, automatically selecting the active symbol and auto-closing the mini chart popup.

---

## [1.1.0] - 2026-10-05

### Added
- **Expandable Mini Candlestick Chart (탭 시 펼쳐지는 미니 차트 팝업)**:
  - Tapping the overlay toggles a sleek, semi-transparent popup chart window directly adjacent to the price box.
  - High-performance, zero-dependency custom Canvas candlestick rendering (`CandleStickChartView`).
  - Supports 1m, 5m, 15m, and 1h intervals via Binance public Kline REST endpoint (`/fapi/v1/klines`).
  - Header displays active symbol, live price, interval selector tabs, and close button (`✕`).
  - Tapping the symbol header cycles through tracked symbols.
  - Setting toggle in "표시 설정" tab to enable/disable tap-to-chart and customize default interval.

### Optimized (배터리 및 CPU 대폭 최적화)
- **Screen State Power Optimization (화면 꺼짐 시 절전)**:
  - Dynamically detects `ACTION_SCREEN_OFF` and pauses WebSocket traffic to eliminate background CPU wakeups and wireless network usage.
  - Instantly reconnects upon `ACTION_SCREEN_ON` (<300ms) with zero latency for user viewing.
- **Throttled UI Redraws (UI 렌더링 스로틀링)**:
  - UI updates are smoothly throttled to ~150ms (~6.7 FPS max), preventing redundant measure/layout passes on the Android main thread and reducing CPU consumption by ~75%.
- **Price Cache Allocation Reduction**:
  - Replaced repetitive Map copying with `ConcurrentHashMap` caching to drastically reduce heap allocations on high-frequency trades.

---

## [1.0.0] - 2026-10-04

### Added
- **Binance USDⓈ-M Futures Live Price Streaming**:
  - Connects to Binance public Aggregate Trade Stream (`wss://fstream.binance.com/market/stream`).
  - Supports ultra-low latency (~100ms) trade price updates.
  - Multi-stream multiplexing over a single persistent WebSocket connection.
- **Ultra-Compact Floating Overlay Window**:
  - System overlay (`TYPE_APPLICATION_OVERLAY`) with wrap-content dimensions.
  - Arbitrary touch-and-drag positioning to any screen coordinate without edge boundaries.
  - Position persistence via Jetpack DataStore Preferences.
- **Visual & Style Customization**:
  - Independent background opacity and text opacity controls.
  - High-precision font size adjustment (from ultra-compact 3sp up to 24sp).
  - Configurable inner padding (0dp ~ 16dp) for box size fine-tuning.
  - Crisp text rendering without blur or unwanted shadows.
  - Custom text colors (Binance green, white, yellow, cyan, etc.) and background colors.
- **Symbol Management**:
  - 3 symbol display modes: `SHORT` (e.g. BTC), `FULL` (e.g. BTCUSDT), and `HIDDEN` (price only).
  - Searchable USDT-Margined Perpetual contract catalog fetched from `/fapi/v1/exchangeInfo`.
  - Reordering (up/down) and add/remove of tracked symbols.
- **Foreground Service & Lifecycle Controls**:
  - Persistent background service with notification controls (Hide / Show / Stop).
  - Automatic reconnection with exponential backoff and jitter on network dropouts.
  - Android 14+ (`specialUse` foreground service) and Samsung Galaxy One UI battery optimization guidance.
