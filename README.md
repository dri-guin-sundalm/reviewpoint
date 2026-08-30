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
- **위치 핀**(`page`+`xPct`/`yPct`+`near`) — 이미지·차트·여백처럼 텍스트가 없는 대상. 좌표 기반이라 **원문이 바뀌면 따라가지 못함**(그래서 텍스트가 있으면 드래그 선택이 항상 유리).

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
> `.jsx` 파일 자체를 렌더하지는 않는다 — `npm run build` 산출물을 리뷰하는 편이 실제 화면과
> 동일하면서 안정적이다.

검증 기준 문서: [`SK-005_MarkReview_검증가이드.md`](./SK-005_MarkReview_검증가이드.md)

## 빠른 시작

```bash
npm install
npm run dev      # http://localhost:6180  (데스크톱 1차 확인)
npm run build    # 타입체크 + dist/ 생성
npm test         # 자동 테스트 (재앵커링/DOM/시각앵커/내보내기/영속) 31개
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
| 원문 교체(코멘트 유지) | `원문 편집` (재앵커링 실행) | — |
| 내보내기 | `⬇ .review.md` / `⬇ json` | — |

## 아키텍처

```
src/
  types.ts                 데이터 모델 (QuoteAnchor|PointAnchor / Comment / ReviewDoc / ContentType)
  content/                 텍스트 문서 렌더러
    text-core.ts           공용: assignBlockIds(content hash) · textRoot · findBlock
    markdown.ts            markdown-it 렌더 + 코드 거터/hljs
    registry.ts            ContentType ↔ 렌더러 매핑 + 파일 확장자 판별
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
    quote-match.ts         ★재앵커링 핵심(순수 함수, DOM 무관) — 중복 구분 + orphan
    reanchor.ts            DOM에서 Anchor 위치 해석(quote 우선, 실패 시 orphan)
  highlight/apply.ts       텍스트노드 경계 보존 <mark> 적용 + flash 점프
  util/                    offsets.ts (DOM↔오프셋) · hash.ts · file.ts
  store/                   db.ts (IndexedDB) · store.ts (다중 문서 상태·라운드·참조번호)
  export/markdown.ts json.ts   .review.md(원문+위치마커, 펜스안전) / review.json 입출력
  ui/                      app.ts (오케스트레이터) · overlays.ts · dom.ts
  main.ts  styles.css
```

### 재앵커링이 동작하는 원리
각 코멘트는 [Hypothesis식 앵커](https://web.hypothes.is/)를 저장한다 — 선택 텍스트(`exact`),
앞뒤 문맥 32자(`prefix`/`suffix`), 블록 내 문자 오프셋. 재로드 시 `exact`를 찾고, **여러 번
나오면 prefix/suffix 문맥이 가장 잘 맞는 위치**를 고른다(동률이면 원래 위치에 가까운 쪽).
→ 반복 문구(T-9)·중복 코드 토큰(T-10)을 구분하고, 못 찾으면 **억지로 붙이지 않고 orphan**
처리한다(T-11).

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
