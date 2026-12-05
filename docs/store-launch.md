# 스토어 출시 준비 자료

Google Play Console에 그대로 옮겨 쓰는 초안입니다. 제출 전에 Play Console 화면의 최신 문구와 비교하세요.

## 1. 스토어 등록 정보

- **앱 이름 (30자 이내):** CoinFloat - 코인 시세 플로팅 창
- **간단한 설명 (80자 이내):** 다른 앱 위에 코인 시세를 작게 띄워 두고, 누르면 차트가 바로 열려요.

**자세한 설명:**

```text
유튜브를 보거나 게임을 하면서도 코인 시세를 놓치지 마세요.
CoinFloat은 어떤 앱 위에든 작은 시세창을 띄워 두는 앱입니다.

■ 플로팅 시세창
· 배경 없는 투명한 숫자로 화면을 가리지 않아요
· 원하는 곳으로 끌어서 옮기고, 글자 크기와 색을 바꿀 수 있어요
· 누르면 그 자리에서 미니 차트가 열려요
· 잠금화면 알림에서도 시세를 볼 수 있어요

■ 고급 차트
· 이동평균, VWAP, 볼린저, RSI, MACD 등 기본 지표와 지표 59종 라이브러리
· CVD, 미결제약정, 청산, 호가 벽과 히트맵, 풋프린트
· 여러 거래소 체결을 합쳐 보는 합산 CVD
· Pine Script 지표 붙여넣기, 추세선과 피보나치 등 그리기 도구

■ 알람
· 거래량 급증, 돌파, 다이버전스 등 조건을 정해 두면 앱을 닫아도 알려 줘요

■ 어디서나 같은 설정
· Google 로그인(선택)으로 앱과 웹 버전의 설정이 자동으로 맞춰져요

■ 안내
· 공개 시세 데이터만 사용해요. 거래소 계정이나 API 키가 필요 없고, 주문 기능도 없어요.
· 표시되는 시세, 지표, 추정치는 정보 제공용이며 투자 권유나 자문이 아닙니다. 데이터는 지연되거나 틀릴 수 있습니다.
· 이 앱은 어떤 거래소나 차트 서비스와도 제휴 관계가 없습니다.

오픈소스(AGPL-3.0): https://github.com/wlgptjd333/coin-float
```

**주의:** 스토어 이미지와 설명에 Binance, TradingView의 로고나 이름을 내세우지 않습니다. 매수 · 매도 "신호", "수익" 같은 표현도 쓰지 않습니다.

- **카테고리:** 금융
- **개인정보처리방침:** https://coinfloat.byhyesung.com/privacy.txt
- **계정 삭제 URL:** https://coinfloat.byhyesung.com/delete-account.html
- **웹사이트:** https://coinfloat.byhyesung.com/about.html
- **개발자 이메일:** support@byhyesung.com

## 2. 권한 신고 문구

**포그라운드 서비스 (특수 용도, FOREGROUND_SERVICE_SPECIAL_USE)**

```text
The app's core feature is a small floating window showing live cryptocurrency prices on top of other apps, which the
user turns on themselves. The foreground service keeps the WebSocket price stream and the overlay window alive while
the user is in other apps, and shows a persistent notification with Hide / Show / Stop actions. No other foreground
service type fits a continuously visible, user-started market-price overlay. If the service stopped, the prices on
screen would freeze or the window would disappear while the user is relying on it. The stream pauses when the screen
is off or the user hides the window.
```

**다른 앱 위에 표시 (SYSTEM_ALERT_WINDOW):** 앱의 핵심 기능이며, 사용자가 시스템 설정에서 직접 허용합니다. 시스템 UI를 가리거나 입력을 가로채지 않고, 사용자가 언제든 끌거나 숨길 수 있습니다.

**정확한 알람 (SCHEDULE_EXACT_ALARM):** 사용자가 만든 차트 알람을 봉 마감 시각에 확인합니다. 사용자가 시스템 설정에서 허용합니다.

**심사 안내 (App access 항목):**

```text
No account is needed; Google sign-in is optional. To see the core feature: open the app, turn on "시세창 켜기" on the
Home tab and allow "Display over other apps". The chart tab opens without any setup.
Market data comes from Binance's public API, which blocks some regions such as the United States. If the prices stay
empty, please test from a region where Binance is available (for example South Korea).
```

**심사 위험:** Binance 선물 API는 미국 등 일부 지역에서 HTTP 451로 막힌다고 보고됩니다(개발자 포럼 기준). 심사 환경이 미국이면 시세가 비어 "작동하지 않는 앱"으로 거절될 수 있습니다. 대응: 출시 국가를 Binance 이용 가능 지역으로 제한하고, 위 안내를 적습니다. 앱은 451을 받으면 홈 화면과 차트에 이유를 보여 줍니다(1.34.2).

## 3. 데이터 보안 양식

| 질문 | 답 |
|---|---|
| 데이터 수집 | 예 (Google 로그인을 쓰는 사용자만) |
| 수집 데이터 | 이메일 주소, 사용자 ID, 앱 내 설정(기타 앱 활동) |
| 수집 목적 | 앱 기능, 계정 관리 |
| 처리 방식 | 선택 사항 (로그인은 필수 아님) |
| 제3자 공유 | 아니요 (Firebase는 서비스 제공자) |
| 전송 중 암호화 | 예 |
| 삭제 요청 가능 | 예 (앱과 웹) |
| 광고 ID, 위치, 연락처, 금융 정보 | 수집 안 함 |

**금융 기능 신고:** 거래소, 지갑, 주문 기능이 없습니다. 시세 조회 전용으로 답합니다.

## 4. 새 앱 등록과 서명 (2026-11-05)

- Play 앱만 applicationId가 `com.byhyesung.coinfloat`입니다(빌드 옵션 `-PplayPackage`). GitHub APK는 `com.coinfloat.app` 그대로이고, Kotlin namespace도 바뀌지 않습니다.
- Play는 Google 생성 앱 서명 키를 씁니다(SHA-1 `92:9C:9C:43:AF:E7:59:AF:53:B7:AE:D0:2F:70:90:92:3C:BF:80:89`).
- 업로드 키는 기존 CI 키(SHA-256 `47:47…`)가 아닙니다. Play가 그 키를 "사용자 배포용 서명 키와 같다"며 거절해서(이전 앱의 앱 서명 키로 등록된 것으로 보임), 2026-11-05에 새 업로드 키를 만들었습니다: `%USERPROFILE%\voice-dev\signing\byhyesung-upload.jks` (alias `upload`, SHA-256 `C9:B9:B5:10…`, 비밀번호는 같은 폴더 `byhyesung-upload.properties`). byhyesung 새 앱들이 함께 쓰는 공용 업로드 키입니다(같은 폴더 `README.md`, 시크릿 등록은 `set-upload-secrets.ps1`). `release.yml`은 APK를 기존 키(`KEYSTORE_*` 시크릿)로, Play용 AAB(`-PplayPackage=com.byhyesung.coinfloat`)를 이 업로드 키(`UPLOAD_KEYSTORE_BASE64`, `UPLOAD_KEYSTORE_PASSWORD`, `UPLOAD_KEY_ALIAS`, `UPLOAD_KEY_PASSWORD` 시크릿)로 서명합니다. 업로드 키 시크릿이 없으면 AAB를 릴리즈에 올리지 않고 경고만 남깁니다.
- GitHub APK와 Play 설치본의 서명이 달라지므로 서로 덮어 설치할 수 없습니다.
- Google 로그인: Google Cloud `coin-float` 프로젝트에 `com.byhyesung.coinfloat`용 Android OAuth 클라이언트 2개를 등록했습니다(2026-11-05). "CoinFloat Android (Play)"는 Play 앱 서명 SHA-1 `92:9C…`, "CoinFloat Android (GitHub APK)"는 CI 키 SHA-1 `80:B5:D3:F2:11:3F:3B:22:D0:F0:84:7D:B1:F2:12:32:64:DC:8B:6E`입니다. 앱은 기존 Web 클라이언트 ID를 그대로 쓰므로 코드 변경은 없습니다. 기존 "CoinFloat Android"(`com.coinfloat.app`)도 옛 설치본을 위해 남겨 둡니다. 실기기 로그인은 아직 시험하지 않았습니다.
- 업로드 전에 AAB의 패키지명, 버전, 업로드 인증서를 확인합니다. 로컬 키가 없으면 debug 키로 빌드되므로 로컬 AAB를 Play에 올리지 않습니다. CI의 서명된 AAB를 사용합니다.
- 등록 진행 상태(2026-11-05): 내부 테스트 1.36.3 (74) 출시. 비공개 테스트(Alpha, tester_group01, 미국 제외 177개국)와 앱 콘텐츠 · 스토어 등록정보를 Google 검토에 제출했습니다. 새 앱에서 Google 로그인이 되는지는 아직 확인하지 않았습니다. (2026-12-05: Alpha 93(1.48.1) 검토 중, 1.52.0 AAB는 그 뒤에 올릴 예정.)

## 5. 테스터 모집

조건: 비공개 테스트에 12명 이상이 참여한 상태로 14일. 빠지는 사람에 대비해 15명 이상을 목표로 합니다.

**모집 글:**

```text
[테스터 모집] 다른 앱 위에 코인 시세 띄우는 앱 만들고 있어요

유튜브나 게임 하면서도 시세 보고 싶어서 직접 만든 앱입니다.
투명한 숫자로 화면 위에 떠 있고, 누르면 차트가 바로 열려요.
CVD, 호가 히트맵, 풋프린트, 합산 체결도 들어 있습니다.

플레이스토어에 정식으로 올리려면 2주간 12명 이상의 테스트가 필요해서 도움을 부탁드립니다.
무료이고, 광고와 결제가 없으며, 거래소 계정이나 API 키도 필요 없습니다. 소스도 공개돼 있어요.

참여 방법 (안드로이드 폰, 1분)
1. 참여 링크 열기: [Play Console 비공개 테스트 링크]
2. "테스터 되기" 누르기
3. 플레이스토어에서 설치하고 2주만 지워지지 않게 두기

불편한 점이나 원하는 기능을 알려 주시면 바로 반영할게요.
웹으로 먼저 구경하기: https://coinfloat.byhyesung.com/
```

게시 전에 게시판의 홍보 규칙을 확인합니다. 참여 링크가 있어야 하므로 Play 개발자 계정과 비공개 테스트 트랙을 만든 뒤에 올립니다.

**영어 모집 글 (r/TestersCommunity, r/AndroidClosedTesting 등):**

```text
[Android] Looking for closed test testers: floating crypto price window

I built an app that keeps live crypto prices floating over other apps, with a full chart one tap away.
It is free, has no ads or payments, needs no exchange account, and the source is public.

I need testers for Google Play's 14-day closed test.
1. Join: [closed test link]
2. Install from Google Play and keep it installed for 14 days

I am happy to test your app in return. Comment with your link.
```

**어디에 올리나:**

| 순서 | 곳 | 메모 |
|---|---|---|
| 1 | 가족, 친구, 지인 | 가장 오래 남습니다. 먼저 3~5명 |
| 2 | 코인 텔레그램, 오픈채팅, 코인판 등 커뮤니티 | 실제 쓸 사람이라 의견을 받을 수 있습니다. 규칙 확인 후 게시 |
| 3 | r/TestersCommunity, r/AndroidClosedTesting | 서로 테스트해 주는 곳입니다. 상대 앱도 설치해 줘야 합니다 |

유료 대행(크몽, Fiverr 등)도 있지만 Play 정책에 맞는지 확인되지 않아 권하지 않습니다. 정식 출시 신청서에 테스터를 어떻게 모았고 어떤 의견을 받았는지 묻는 항목이 있으니, 받은 의견을 관리표에 적어 둡니다.

**관리표:** 이름 또는 닉네임 / Google 계정 이메일(비공개 테스트 명단용) / 참여일 / 의견

## 이미지

`docs/store/`에 있습니다. 실제 앱 화면이며 상태 표시줄의 알림 아이콘은 가렸습니다.

| 파일 | 용도 |
|---|---|
| `icon-512.png` | 앱 아이콘 (512 x 512) |
| `feature-1024x500.png` | 그래픽 이미지 (1024 x 500) |
| `screenshot-1.png` ~ `screenshot-5.png` | 휴대전화 스크린샷 (1170 x 2340, 비율 2:1) |

다른 앱 위에 시세창이 떠 있는 화면이 앱의 핵심이므로, 그런 캡처를 받으면 첫 번째 스크린샷으로 넣습니다.

## 6. 계정 유형

**개인 계정으로 시작합니다.** Play는 은행, 대출, 주식 거래, 암호화폐 지갑 · 거래소 같은 금융 서비스 앱을 조직 계정에만 허용하며 목록은 "이에 한정되지 않음"으로 되어 있습니다. CoinFloat은 시세 조회 전용(주문 · 입출금 · 지갑 없음)이라 해당하지 않는다고 판단하지만, 최종 판단은 Google 심사입니다. 조직 계정이 필요하다는 답을 받으면 나중에 전환할 수 있습니다(반대 방향은 불가). 조직 계정은 D-U-N-S 번호가 필요합니다.

**공개되는 정보:** 개발자 이메일은 스토어에 공개되므로 별도 주소를 권장합니다. 유료 앱이나 인앱 결제를 시작하면 전체 주소가 공개됩니다. 집 주소가 공개되지 않게 수익화 전에 사업장 주소를 준비합니다.

## 7. 순서

1. 사용자: Play 개발자 계정 등록과 본인 인증
2. AAB 업로드, 위 자료 입력, 비공개 테스트 트랙 생성
3. 테스터 모집, 14일 진행, 받은 의견 반영
4. 정식 출시 신청
5. 원스토어 등록 검토, 사업자 등록 후 Galaxy Store 검토
