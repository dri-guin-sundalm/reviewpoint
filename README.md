# 마크리뷰 · MarkReview (SK-005)

**markdown · HTML · PDF** 문서에 코멘트를 달고, 원문이 바뀌어도 코멘트가 제자리를
찾아가도록(재앵커링) 만든 웹 리뷰 도구. 리뷰 결과를 **JSON으로 저장해 AI 에이전트에
제공**하거나 단순 뷰어로도 쓴다. 다단계 리뷰 라운드 · `.review.md`/`.json` 내보내기 ·
다중 문서 관리 · IndexedDB 영속 · Capacitor APK 지원.

### 두 가지 문서 모드
| 모드 | 대상 | 렌더 | 코멘트 방식 |
|---|---|---|---|
| **텍스트** | markdown | 앱이 렌더 | 본문에 인라인 `<mark>` |
| **시각** | HTML · PDF | **원본 그대로** (HTML=원본 CSS, PDF=페이지 이미지) | 원본 위 **오버레이** (원본 DOM 불변) |

시각 모드가 핵심이다. HTML은 `sandbox` iframe으로 **원본 CSS·레이아웃·폰트를 100% 유지**한
채 렌더하고(문서 내 스크립트는 실행 차단), PDF는 pdf.js 캔버스 + 텍스트 레이어로 렌더한다.
하이라이트는 태그를 심는 대신 좌표로 계산한 박스를 위에 겹치므로 **원본이 전혀 훼손되지 않는다**.

**앵커 2종** — 시각 문서는 둘 다 지원:
- **텍스트 인용**(`exact`+`prefix`/`suffix`) — 드래그 선택. **원문이 바뀌어도 위치를 찾아감**(md와 동일한 재앵커링). 에이전트가 바로 활용.
- **위치 핀**(`page`+`xPct`/`yPct`+`near`) — 이미지·차트·여백처럼 텍스트가 없는 대상. 좌표 기반이라 **원문이 바뀌면 따라가지 못함**(그래서 텍스트가 있으면 드래그 선택이 항상 유리). 원문이 바뀐 뒤의 핀은 `🟠 위치 확인 필요`로 표시된다.

### 다중 파일 프로젝트 지원
단일 html뿐 아니라 **여러 파일로 구성된 프로젝트**를 폴더째 열 수 있다. 서비스워커가 고른
파일들을 가상 경로(`/__mrdoc/<docId>/`)의 **진짜 URL**로 서빙하므로 절대경로(`/assets/x.js`)·
ES 모듈 import 체인·CSS 내부 `url()`이 전부 정상 해석된다.

| 리뷰 대상 | 지원 |
|---|---|
| 단일 `.html` | ✅ |
| 정적 다중 파일 (html+css+이미지) | ✅ |
| **빌드된 SPA** (`dist/`, React/Vue 등) | ✅ `⚡ 스크립트` 켜면 실제 화면 렌더 |
| PDF (다중 페이지·줌) | ✅ |
| 실행 중인 dev 서버 URL | ❌ (빌드 산출물 폴더를 여는 방식 권장) |

> ⚠️ `⚡ 스크립트`를 켜면 문서의 JS가 **이 앱과 같은 origin에서 실행**되어 앱의 저장 데이터에
> 접근할 수 있다. 기본값은 꺼짐이며, **본인이 만든 프로젝트에만** 사용할 것.
> 이 허용은 이 브라우저, 이 원문에만 유효하다 — `review.json`으로 내보내거나 가져오지 않고,
> 원문을 교체하면 다시 꺼진다.
> `.jsx` 파일 자체를 렌더하지는 않는다 — `npm run build` 산출물을 리뷰하는 편이 실제 화면과
> 동일하면서 안정적이다.

검증 기준 문서: [`SK-005_MarkReview_검증가이드.md`](./SK-005_MarkReview_검증가이드.md)

## 빠른 시작

```bash
npm install
npm run dev      # http://localhost:6180  (데스크톱 1차 확인)
npm run build    # 타입체크 + dist/ 생성
npm test         # 자동 테스트 (재앵커링/DOM/시각앵커/내보내기·가져오기/영속/마이그레이션) 68개
```

앱을 처음 열면 검증가이드 §0.1의 **고정 테스트 문서**가 자동으로 로드된다(함정 3종 포함).
`📂 파일 열기`로 `.md`/`.html`/`.pdf`를 열면 확장자로 포맷을 자동 판별한다.

## 웹 배포 (정적 호스팅)

```bash
npm run build            # dist/ 생성
```
- **Netlify**: [`netlify.toml`](./netlify.toml) 포함 — 저장소 연결 시 자동 빌드·배포.
- **Vercel**: 빌드 `npm run build`, 출력 디렉터리 `dist`.
- **GitHub Pages**: `dist/`를 게시(`base:"./"`라 서브패스도 동작).

## 사용법 (3탭 규칙)

| 하고 싶은 것 | 조작 | 앵커 타입 |
|---|---|---|
| 문장 일부에 코멘트 | 텍스트 **드래그 선택** → 떠오르는 `💬 코멘트` | `inline` |
| **이미지·차트·여백에 코멘트** | 상단 `📌 위치 핀` 켜고 **그 지점 클릭** (HTML/PDF) | `point` |
| **PDF 확대/축소** | 상단 `−` / `＋` (마크도 함께 따라감) | — |
| 코드 일부에 코멘트 | 코드 안 텍스트 **드래그 선택** → `💬 코멘트` | `code-inline` |
| 코드 한 줄에 코멘트 | 좌측 **줄번호 클릭** | `code-line` |
| 블록 전체에 코멘트 | 블록 왼쪽 **💬 핸들 클릭** (호버 시 표시) | `block` |
| 코멘트 보기/편집 | 하이라이트 **탭(폰)/더블탭(태블릿)** → 팝오버·바텀시트 | — |
| 문서 전환/관리 | 상단 `📁 문서` → 목록에서 열기/새 문서/이름/삭제 | — |
| **프로젝트 통째로 열기** | 상단 `📁 폴더 열기` — 다중 파일·빌드 산출물(`dist/`) 지원 | — |
| **JS로 그리는 화면 보기** | `⚡ 스크립트` 켜기 (React/Vue 빌드 결과) · 본인 프로젝트만 | — |
| 새 리뷰 라운드 | 상단 `＋ 새 라운드` (A → B → C…) | — |
| **개정본 파일로 교체(코멘트 유지)** | `🔁 원문 교체` — 같은 형식의 파일/폴더 선택 (MD·HTML·PDF) | — |
| 원문 직접 수정(코멘트 유지) | `원문 편집` (MD·HTML) | — |
| 추정으로 붙은 위치 승인 | `🟠 위치 확인 필요` 카드의 `위치 맞음` | — |
| 내보내기 | `⬇ .review.md` / `⬇ json` | — |

`📂 파일 열기`는 항상 **별도의 새 문서**를 만든다. 개정본에 기존 코멘트를 이어 가려면 `🔁 원문 교체`를 쓴다.

> `review.json`에는 PDF 원본과 폴더 자산이 들어 있지 않다. 백업하거나 다른 기기로 옮길 때는 원본도
> 함께 보관하고, 가져온 뒤 `🔁 원문 교체`로 다시 연결한다.

## 아키텍처

```
src/
  types.ts                 데이터 모델 (QuoteAnchor|PointAnchor / Comment / ReviewDoc / ContentType)
  content/                 텍스트 문서 렌더러
    text-core.ts           공용: assignBlockIds(content hash) · textRoot · findBlock
    markdown.ts            markdown-it 렌더 + 코드 거터/hljs
    registry.ts            ContentType ↔ 렌더러 매핑 + 파일 확장자 판별
    source.ts              원문 버전 지문(sourceHash) — PDF 바이트·폴더 자산까지 포함
    source-map.ts          렌더된 글자 ↔ 마크다운 원문 오프셋 대응 (.review.md 위치 표시용)
  visual/                  ★시각 문서 (원본 렌더 + 비침습 오버레이)
    surface.ts             VisualSurface 인터페이스 (좌표는 전부 부모 뷰포트 기준)
    html-surface.ts        sandbox iframe — 원본 CSS 유지, 스크립트 차단, 폴더 자산 인라인
    pdf-surface.ts         pdf.js 캔버스 + TextLayer + 줌
    overlay.ts             하이라이트 박스 / 위치 핀 (원본 DOM 불변)
    controller.ts          선택·핀 → 앵커, 재앵커링, 리페인트
    nearest-text.ts        핀 위치의 근처 텍스트 추출(에이전트용 로케이터)
    asset-server.ts        폴더 자산을 Cache Storage에 게시(서비스워커 클라이언트)
  (public/mr-sw.js)        서비스워커 — 가상 경로로 프로젝트 파일 서빙
  anchor/
    create.ts              선택/블록/코드줄 → Anchor 생성 (prefix·suffix·offset 저장)
    quote-match.ts         ★재앵커링 핵심(DOM 무관) — QuoteIndex: 문서 전체에서 위치 판정
    reanchor.ts            판정 결과를 코멘트에 기록(orphaned/uncertain) + 구버전 앵커 보강
  highlight/apply.ts       텍스트노드 경계 보존 <mark> 적용 + flash 점프
  util/                    offsets.ts (DOM↔오프셋) · hash.ts · file.ts
  store/                   db.ts (IndexedDB) · store.ts (다중 문서 상태·라운드·참조번호)
  export/markdown.ts json.ts   .review.md(원문+위치마커, 펜스안전) / review.json 입출력
  ui/                      app.ts (오케스트레이터) · overlays.ts · dom.ts
  main.ts  styles.css
```

### 재앵커링이 동작하는 원리
각 코멘트는 [Hypothesis식 앵커](https://web.hypothes.is/)를 저장한다 — 선택 텍스트(`exact`),
앞뒤 문맥 32자(`prefix`/`suffix`, 블록 경계를 넘어감), 블록 내 문자 오프셋, 그리고 작성 당시
그 문구가 문서에 몇 번 나왔는지(`occurrences`). 비교할 때 공백·줄바꿈 차이는 무시한다.

문서 전체에서 `exact`가 나오는 자리를 모두 찾아 문맥이 가장 잘 맞는 곳을 고르고, 셋 중 하나로 판정한다.

| 판정 | 조건 |
|---|---|
| **유지** | 앞뒤 문맥이 **양쪽 다** 맞음 / 블록이 그대로임 / 원래 하나뿐이던 긴 문구가 지금도 하나뿐 |
| 🟠 **확인 필요** | 대상 문구 자체가 고쳐졌지만 양옆이 그대로임 · 하나뿐이던 짧은 문구인데 문맥이 바뀜 · 똑같은 문장이 여러 번 나와 구분되지 않거나 그중 하나가 사라짐 |
| 🔴 **위치 못 찾음** | 그 밖의 전부 — **억지로 붙이지 않는다** |

→ 반복 문구(T-9)·중복 코드 토큰(T-10)을 구분한다. 원래 여러 번 나오던 문구는 하나만 남아도 그것이
내가 가리킨 것인지 알 수 없으므로 문맥 없이는 붙이지 않는다(T-11). 오배치는 orphan보다 나쁘다 —
orphan은 사람이 알아채지만, 오배치는 에이전트가 엉뚱한 문장을 고치게 만든다.

참조번호(`A.3`)는 한 번 부여되면 바뀌거나 재사용되지 않는다. 이미 공유한 리뷰와 어긋나지 않게 하기 위해서다.

## 검증가이드 ↔ 구현 매핑

| 단계 | 항목 | 상태 |
|---|---|---|
| P1 | T-1 렌더 · T-2 블록ID · T-3 줄거터 · T-4 블록코멘트 · T-5 코드줄 · T-6 IndexedDB | ✅ 구현 (자동 테스트 일부 포함) |
| P2 | T-7 인라인 · T-8 코드선택 · **T-9/T-10/T-11 재앵커링·orphan** | ✅ 구현 + **자동 테스트 통과** |
| P2 | T-12 레이어 · T-13 라운드 · T-14 상태 · **T-15 .md** · T-16 json | ✅ 구현 (T-15/16 자동 테스트 통과) |
| P3 | **T-17** APK 빌드 | ✅ 스캐폴드 + 디버그 APK 빌드 검증(`npm run apk`) |
| P3 | **T-20** 내보내기 저장/공유 | ✅ 네이티브 Filesystem+Share (웹은 blob 다운로드) |
| P3 | T-18·T-19·T-21 설치/파일열기/서명 | ⏳ 기기 사이드로드 검수 / 파일열기·서명은 선택 |

> 검증가이드는 **태블릿+폰 실기기 수동 검수**를 최종 판정으로 규정한다. 자동 테스트는
> 결정적인 핵심 로직(재앵커링·오프셋·내보내기)을 커버하고, 터치/레이어/선택 핸들 등
> 기기 의존 동작은 실기기에서 확인해야 한다.

## P3 — APK 빌드 ✅ 완료

`android/` 프로젝트 스캐폴드 + 디버그 APK 빌드까지 검증됨(T-17). 산출물:
`android/app/build/outputs/apk/debug/app-debug.apk`.

**요구사항: JDK 21** (Capacitor 8). Android Studio 내장 JDK(JBR 21)를 그대로 쓰므로 별도 설치 불필요.

```bash
# 한 방 빌드 (build → cap sync → assembleDebug)
npm run apk

# 또는 Android Studio GUI에서
npm run cap:open        # → Build > Build APK(s)
```

CLI에서 직접 gradle을 쓸 땐 JDK 21을 가리켜야 한다:
```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
android/gradlew -p android assembleDebug
```

기기 설치(T-18): USB 연결 후 `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`
또는 APK 파일을 기기로 전송해 사이드로드.

`appId`/`appName`은 [`capacitor.config.ts`](./capacitor.config.ts)에서 변경. `android/`는 생성물이라 git 제외.

## 저장소 구성 참고

- `.github/workflows/ci.yml` — push/PR마다 테스트와 빌드(타입체크 포함)를 실행.
- `archive/pdf-review-editor.html` — 이 앱으로 대체된 옛 단일 파일 PDF 리뷰 도구. CDN의 구버전 pdf.js를
  불러오므로 배포 대상(`dist/`)과 분리해 기록용으로만 둔다.

## 데이터와 라이선스

문서·코멘트·캡처는 모두 사용하는 사람의 브라우저(IndexedDB)에만 저장되며, 이 앱은 서버로 내용을 보내지
않는다. 다만 문서가 외부 이미지 등을 참조하면 그 서버에 접속 기록이 남을 수 있다.

[MIT](./LICENSE)
