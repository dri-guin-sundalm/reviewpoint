# MarkReview 진행 현황

## 완료 (P1 + P2, 웹)
- Vite + TS(vanilla) + markdown-it + highlight.js(core, 12개 언어) + idb 스택.
- 렌더링/안정 블록ID(content hash)/코드 줄거터(sticky, hljs 색 보존, 오프셋 무오염).
- 4종 앵커(블록·인라인·코드줄·코드인라인) 생성 + 텍스트노드 경계 보존 하이라이트.
- **재앵커링**: prefix/suffix 문맥 + 오프셋 근접 동률처리, 실패 시 orphan(억지부착 금지).
- 코멘트 레이어(팝오버/바텀시트), 라운드 A/B/C 자동 참조번호, open/resolved 상태.
- `.review.md`(펜스 안전) / `review.json`(라운드트립) 내보내기·불러오기.
- IndexedDB 영속 + pagehide/visibility flush.
- 반응형: 태블릿 2-pane / 폰 단일컬럼.

## 자동 테스트 (68개 통과 · `npm test` · push/PR마다 CI 실행)
- `quote-match.test.ts` — T-9/T-10/T-11 재앵커링 코어(순수) + 오배치·과잉 orphan 회귀.
- `dom.test.ts` — happy-dom e2e: 렌더/블록ID/거터(T-1~3), 인라인·코드 앵커(T-7~10),
  orphan(T-11), 블록(T-4) + 블록 수정·삭제·중복 삽입.
- `visual.test.ts` — 위치 핀, 시각 문서 내보내기, 스크린샷 왕복.
- `export.test.ts` — T-15 그룹/펜스안전/orphan 경고/서식·겹침 위치 표시, T-16 json 라운드트립.
- `import.test.ts` — 신뢰할 수 없는 review.json 거부, 스크립트 허용 차단.
- `store.test.ts` · `migration.test.ts` — 다중 문서, 참조번호 고정, 저장 실패 알림, DB v1→v2.

자동 테스트가 못 다루는 것: HTML/PDF 서피스, 서비스워커, 캡처(실제 브라우저 필요).

## 남은 작업
- **실기기 수동 검수** (검증가이드 P1·P2 전 항목, 특히 터치 선택·레이어 위치·성능 §4). 8차 변경분 포함
  APK는 아직 다시 빌드하지 않았다.
- orphan 코멘트를 새 위치에 다시 붙이는 UI(지금은 삭제 후 재작성).
- 코멘트 검색·상태 필터·문서 순서 정렬.
- 대용량 PDF 가상 스크롤(현재 전 페이지를 한 번에 렌더).

## 수정 이력 (1차 실기기 검수 반영)
- **T-11 버그 수정 (핵심)**: 대상 문장 삭제 후 같은 단어가 1개만 남으면 문맥 확인 없이
  강제 부착되던 문제 → 재앵커링에 **문맥 일치율 임계값(`CONTEXT_CONFIRM=0.6`)** 도입.
  문맥이 안 맞으면 orphan 처리(+상단 경고 자동 노출). 회귀 테스트 추가(순수+DOM).
- **T-2 보강**: 개발자도구 없이도 확인하도록 상단 **`🆔 ID` 토글** 추가. 켜면 각 블록에
  `#blockId` 배지가 표시됨(생성 콘텐츠라 오프셋에 영향 없음). 재렌더해도 id 동일 확인 가능.
- **T-15 인코딩 수정**: `.review.md`에 **UTF-8 BOM** 추가 → 한글 깨짐 방지(JSON은 BOM 제외).

## 수정 이력 (2차 피드백)
- **T-7 풍선버튼 위치**: 선택 영역 **아래**로 생성(기본). 화면 하단 클립 시에만 위로 플립.
  모바일 네이티브 선택 핸들/확대경과 겹치던 문제 해결.
- **T-15 내보내기 구조 개편**: `📄 원문(주석 위치 표시)` + `🗒️ 리뷰 코멘트` 2단 구성.
  원문 사본에 `==대상==〔A.1〕` 마커로 코멘트 위치를 인라인 표시(원문 파일 자체는 불변).
  본문에서 못 찾은 코멘트는 별도 목록으로 안내. (코멘트만 추출 → 위치 함께 제공)

## 수정 이력 (3차 — 다중 문서)
- **포트**: dev/preview `6180`로 변경.
- **문서 목록/전환 UI(`📁 문서`)**: 저장된 문서 목록·열기·새 문서·이름변경·삭제. 기존
  `listDocs()` 활용. 재시작 시 마지막 문서 자동 복원은 그대로, 이제 이전 문서들도 접근 가능.
- 영속 동작 자동 테스트 추가(`store.test.ts`, fake-indexeddb): 현재문서 포인터·다중문서
  누적·열기·이름변경·삭제 후 폴백. **총 22 테스트 통과.**

## 수정 이력 (4차 — P3 APK)
- `npx cap add android`로 `android/` 스캐폴드 + Gradle sync 완료.
- **디버그 APK 빌드 성공(T-17)**: `app-debug.apk` 4.3MB 생성.
- **요구 JDK는 21** (Capacitor 8). 17로는 `invalid source release: 21` 실패 → Android
  Studio 내장 JBR 21로 빌드. `npm run apk` 스크립트 추가(build→sync→assembleDebug).
- 남음: 기기 사이드로드(T-18, `adb install` 또는 전송), 파일연동(T-19/20)·서명(T-21) 선택.
- **모바일 safe-area 수정**: 상단바에 `env(safe-area-inset-top)` 여백 → 기기 상태바와 겹침
  해결(데스크톱 0이라 무영향). 좌우 노치 + 하단 스크롤 영역에도 inset 보강. APK 재빌드.
- **모바일 내보내기 수정(T-20)**: WebView에서 `<a download>`/blob이 동작 안 하던 문제 →
  `@capacitor/filesystem`(Cache에 기록) + `@capacitor/share`(공유 시트)로 분기. 웹은 기존
  blob 다운로드 유지. 파일명은 경로 안전 문자로 정리. APK 7.4MB로 증가(네이티브 플러그인).

## 수정 이력 (5차 — 다중포맷 웹 도구)
- **콘텐츠 어댑터 아키텍처**: 마크다운 전용 `md/render.ts`를 `src/content/`로 재구성 —
  `text-core`(공용 블록ID/텍스트루트/findBlock) + `markdown` + `html` + `registry`.
  앵커/재앵커링/하이라이트/코멘트/내보내기/영속은 전부 그대로 재사용(포맷 무관 확인).
- **HTML 렌더 어댑터**: DOMPurify로 sanitize(script/style/handler 제거) → 단일 래퍼 언랩 →
  앱 타이포그래피로 렌더. md와 동일한 텍스트-인용 앵커 생성 → 에이전트 JSON 공통.
- `ReviewDoc.contentType`(markdown|html) 추가 + 구 데이터 마이그레이션(기본 markdown).
  `📂 파일 열기`가 `.md`/`.html` 자동 판별, 상단·문서목록에 타입 배지.
- **순수 웹 배포**: `netlify.toml` 추가(빌드 `npm run build`, 출력 `dist`, SPA 리다이렉트).
- 테스트: `html.test.ts` 신규(언랩/블록ID/앵커/재앵커/orphan) + contentType 마이그레이션.
  **총 27개 통과.** (happy-dom에선 DOMPurify가 passthrough라 태그제거는 브라우저 수동검증.)
- 다음 단계: PDF 어댑터(`docs/index.html` 좌표핀 이식, 가능하면 pdf.js 텍스트레이어로 통일).

## 수정 이력 (6차 — 시각 문서 모드: 방향 전환)
**피드백**: HTML을 텍스트로 환원해 렌더한 5차 구현은 목적에 안 맞았다. HTML·PDF는 시각
문서이므로 **원본 렌더링 그대로** 보면서 그 위 특정 위치에 코멘트를 다는 것이 목적.
(5차의 `content/html.ts` DOMPurify 스타일 제거 방식은 폐기·교체)

- **2모드 구조**: 텍스트(markdown, 기존 유지) vs 시각(html·pdf, 신규).
- **HTML 충실 렌더**: `sandbox="allow-same-origin"` iframe — 원본 CSS/레이아웃/폰트 100%
  유지 + 문서 스크립트 실행 차단 + 부모에서 DOM/선택/좌표 접근. (브라우저 실측 검증)
- **PDF**: pdf.js 캔버스 + TextLayer. pdf.js의 CSS 변수 계약(`--total-scale-factor`,
  per-span `--font-height`/`--scale-x`)을 정확히 이식해야 줌에 맞춰 텍스트가 따라옴.
- **비침습 오버레이**: `<mark>` 삽입 대신 Range 좌표로 계산한 박스를 위에 겹침 →
  원본 DOM 불변(CSS 선택자·레이아웃 보존, 캔버스에도 적용 가능). 하이라이트는
  pointer-events:none(선택 유지) + 컨트롤러가 클릭 히트테스트.
- **앵커 2종**: QuoteAnchor(기존 재앵커링 그대로) | PointAnchor(page+xPct/yPct+near).
  핀은 좌표 기반이라 검증 불가 → UI/문서에서 "위치 고정"으로 구분.
- **폴더째 열기**: srcdoc은 base URL이 없어 상대경로 자산이 깨짐 → 폴더 선택 시
  자산을 blob URL로 치환해 인라인.
- PDF는 Blob으로 IndexedDB 저장(base64 금지). review.json에서는 Blob 제외(직렬화 불가).
- 좌표 규약: SurfacePage의 모든 geometry는 **부모 뷰포트 기준**(iframe 오프셋은 서피스가 흡수).

### 이번에 잡은 버그(브라우저 실측)
- iframe rect를 부모 좌표로 변환 안 해 하이라이트가 엉뚱한 곳에 그려짐 → 서피스가 변환 담당.
- 선택 이벤트가 iframe 문서에서 발생 → 부모 `selectionchange`로는 감지 불가 → 서피스에
  `onSelectionChange` 채널 추가.
- PDF 줌 시 `host.replaceChildren()`이 오버레이까지 제거 → 서피스 콘텐츠 컨테이너 분리.
- pdf.js 텍스트레이어 CSS 계약 누락 → 줌해도 텍스트 크기·위치 고정(하이라이트 어긋남).
- 핀의 `near`가 빈 문자열 → 근처 텍스트 탐색 폴백 추가(에이전트 로케이터 확보).

**테스트 30개 통과** + 브라우저 E2E 실측(HTML·PDF 렌더/선택/핀/줌/재로드/내보내기).

## 수정 이력 (7차 — 다중 파일 프로젝트 지원)
**배경**: 실제 작업물은 단일 html이 아니라 멀티파일 프로젝트(React/Vite 등). 측정 결과
정적 다중파일은 부분 동작(CSS 내부 `url()` 깨짐), 빌드된 SPA는 완전 빈 화면이었다.

- **서비스워커 자산 서버**(`public/mr-sw.js` + `visual/asset-server.ts`): 고른 폴더의 파일을
  Cache Storage에 넣고 가상 경로 `/__mrdoc/<docId>/`의 **진짜 URL**로 서빙.
  → 절대경로·ES 모듈 체인·CSS 내부 `url()` 전부 정상 해석. blob 재작성 방식은 폴백으로 강등.
- **요청 주체 식별이 핵심**: 빌드 산출물은 `/assets/x.js`(루트 절대경로)를 참조하고, 그 모듈이
  다시 `./chunk.js`를 import하면 경로·referrer 모두 가상 프리픽스를 잃는다 → **clientId로
  프레임 창을 조회**해 문서 루트를 판별(referrer는 폴백). 앱 자신의 요청은 통과시킴.
- SPA 클라이언트 라우팅 대비: 문서 내 미존재 경로 navigation은 index.html로 폴백.
- **`allowScripts` 문서별 opt-in**: 기본 꺼짐(현행 유지). 켤 때 보안 경고 확인 후 remount.
  `allow-same-origin`+`allow-scripts` 조합은 격리가 사라지므로 본인 프로젝트 전용임을 명시.
- Cache Storage 사용 이유: 서비스워커는 유휴 시 종료되어 메모리 맵이 소실됨.
- 서비스워커 불가 환경(안드로이드 WebView `file://`, 비보안 컨텍스트)은 기존 srcdoc 폴백 유지.

**검증(브라우저 실측)**: 정적 다중파일 CSS `url()` 해결 · 빌드된 SPA가 JS로 그린 화면 렌더 ·
그 화면의 텍스트에 드래그 코멘트(원본 DOM 오염 0) · 핀 · 재로드 후 자산/설정/코멘트 전부 복원.
**테스트 31개 통과.**

## 수정 이력 (8차 — 코드 점검 반영, 2026-12)
- **보안**: `review.json`이 `allowScripts`를 실어 와 동의 없이 스크립트를 실행하던 구멍을 막음(브라우저로
  재현·차단 확인). 가져오기는 허용된 필드만 검증해 다시 조립하고, 어긋나면 어느 필드인지 알려 주며 거부.
  같은 id의 문서는 확인 후 덮어씀(로컬 PDF·폴더 자산은 보존).
- **원문 교체(`🔁`)**: MD·HTML·PDF 모두 개정본 파일로 바꿔도 코멘트·라운드 유지. HTML 원문 편집이 화면에
  반영되지 않던 버그 수정. `sourceHash`는 PDF 바이트와 폴더 자산까지 포함.
- **재앵커링**: 문서 전체를 대상으로 판정(`QuoteIndex`). 긴 인용이 문맥 없이 통과하던 오배치 제거, 공백 차이 무시,
  고쳐진 문구·블록 추적, `🟠 위치 확인 필요` 상태 추가. 구버전 앵커는 열 때 자동 보강.
- **저장**: 실패 시 상단 경고(이전에는 조용히 유실). 문서 전환 직전 편집 유실·삭제 문서 부활 수정.
  목록용 메타데이터 저장소 분리(DB v2, 자동 이전). 참조번호 고정, 27번째 라운드부터 `AA`.
- **`.review.md`**: 렌더 텍스트 ↔ 원문 오프셋 대응으로 굵게·링크·코드가 낀 인용도 위치 표시, 겹치는 코멘트는 병합.
- **그 밖에**: 사이드바 orphan 배지가 한 박자 늦던 문제, MD 문서에 핀·줌 도구가 보이던 문제, 캡처 실패 무통보,
  빈 줄 코멘트가 만들자마자 orphan이 되던 문제.
- **저장소**: CI·Dependabot, Netlify 보안 헤더, 구 PDF 도구를 `archive/`로 이동.

## 알려진 결정사항
- 오배치는 orphan보다 나쁘다 → 근거가 약하면 `uncertain`으로 표시하고, 근거가 없으면 붙이지 않는다.
- 스크립트 허용은 브라우저·원문 버전 단위 동의다 → 내보내기·가져오기·원문 교체로 이어지지 않는다.
- 프레임워크 미사용(vanilla): DOM Range/하이라이트/재앵커링 정밀제어 우선.
- HTML 렌더 비활성(markdown-it `html:false`)로 XSS 차단(로컬 전용이지만 기본 안전).
- orphan은 저장 상태(status)와 분리된 파생 플래그 → resolved 의도 보존.
