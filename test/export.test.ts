import assert from "node:assert/strict";
import { test } from "node:test";
import { exportMarkdown } from "../src/export/markdown.ts";
import { exportJson, importJson } from "../src/export/json.ts";
import type { Comment, ReviewDoc } from "../src/types.ts";

function comment(over: Partial<Comment>): Comment {
  return {
    id: "c",
    round: "A",
    ref: "A.1",
    body: "본문",
    status: "open",
    orphaned: false,
    quote: "대상",
    anchor: { kind: "quote", type: "inline", blockId: "b", exact: "대상", prefix: "", suffix: "", startOffset: 0, endOffset: 2 },
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

function doc(comments: Comment[]): ReviewDoc {
  return {
    id: "doc-1",
    title: "테스트",
    contentType: "markdown",
    sourceText: "# x",
    sourceHash: "h",
    rounds: [
      { id: "A", label: "1차 리뷰 (A)", createdAt: 1 },
      { id: "B", label: "2차 리뷰 (B)", createdAt: 2 },
    ],
    activeRound: "B",
    comments,
    createdAt: 1,
    updatedAt: 1,
  };
}

test("T-15: export groups by round with refs, targets, and statuses", async () => {
  const md = await exportMarkdown(
    doc([
      comment({ id: "1", round: "A", ref: "A.1", body: "보안 검토", quote: "만료 처리" }),
      comment({ id: "2", round: "B", ref: "B.1", body: "확인됨", status: "resolved", quote: "배포" }),
    ]),
  );
  assert.match(md, /## 1차 리뷰 \(A\)/);
  assert.match(md, /## 2차 리뷰 \(B\)/);
  assert.match(md, /### \[A\.1\] 인라인 · 🟡 열림/);
  assert.match(md, /### \[B\.1\] 인라인 · ✅ 해결/);
  assert.match(md, />\s*만료 처리/); // target quoted
  assert.match(md, /\*\*코멘트:\*\* 보안 검토/);
});

test("T-15: code target with backticks escalates the fence (no broken markdown)", async () => {
  const md = await exportMarkdown(
    doc([
      comment({
        id: "1",
        round: "A",
        ref: "A.1",
        body: "중첩 펜스",
        quote: "```\ncode\n```", // contains a triple-backtick run
        anchor: { kind: "quote", type: "code-inline", blockId: "b", exact: "x", prefix: "", suffix: "", startOffset: 0, endOffset: 1, codeStartLine: 1, codeEndLine: 3 },
      }),
    ]),
  );
  assert.match(md, /````/, "fence escalated to 4 backticks");
  // The escalated fence must be longer than the longest backtick run inside.
  const fences = md.match(/^`{4,}/gm) ?? [];
  assert.ok(fences.length >= 2, "opening and closing 4-backtick fences present");
});

test("T-15: annotated original marks each comment's position inline (==대상==〔ref〕)", async () => {
  const d = doc([
    comment({
      id: "1",
      round: "A",
      ref: "A.1",
      quote: "만료 처리",
      anchor: { kind: "quote", type: "inline", blockId: "b", exact: "만료 처리", prefix: "토큰은 ", suffix: "가", startOffset: 4, endOffset: 9 },
    }),
  ]);
  d.sourceText = "토큰은 만료 처리가 필요하다.";
  const md = await exportMarkdown(d);
  assert.match(md, /## 📄 원문 \(주석 위치 표시\)/);
  assert.match(md, /토큰은 ==만료 처리==〔A\.1〕가 필요하다\./);
  assert.match(md, /## 🗒️ 리뷰 코멘트/); // detail section still present
});

test("T-15: orphaned comments surface a warning + badge", async () => {
  const md = await exportMarkdown(doc([comment({ id: "1", orphaned: true, body: "사라짐" })]));
  assert.match(md, /원문이 변경되어/);
  assert.match(md, /🔴 위치 못 찾음/);
});

test("T-16: json export → import round-trips comments, rounds, and anchors", async () => {
  const original = doc([
    comment({ id: "1", round: "A", ref: "A.1" }),
    comment({ id: "2", round: "B", ref: "B.1", status: "resolved" }),
  ]);
  const restored = importJson(await exportJson(original));
  assert.equal(restored.id, original.id);
  assert.equal(restored.comments.length, 2);
  assert.equal(restored.rounds.length, 2);
  assert.equal(restored.comments[1].status, "resolved");
  assert.deepEqual(restored.comments[0].anchor, original.comments[0].anchor);
});

test("T-16: importing non-markreview json throws", () => {
  assert.throws(() => importJson(JSON.stringify({ format: "other" })));
});

test("migration: json without contentType defaults to markdown; html is preserved", async () => {
  const noType = importJson((await exportJson(doc([]))).replace(/"contentType":\s*"markdown",?/g, ""));
  assert.equal(noType.contentType, "markdown");
  const htmlDoc = doc([]);
  htmlDoc.contentType = "html";
  assert.equal(importJson(await exportJson(htmlDoc)).contentType, "html");
});

// ── regressions from the 2026-12 review ─────────────────────────────────────
import { QuoteIndex } from "../src/anchor/quote-match.ts";
import { sourceUnits } from "../src/content/source-map.ts";
import type { AnchorType } from "../src/types.ts";

/** Comment on the rendered text `exact` of `source`, anchored as the app would. */
function on(source: string, exact: string, ref: string, type: AnchorType = "inline"): Comment {
  const units = sourceUnits(source);
  const unit = units.findIndex((u) => u.text.includes(exact));
  assert.notEqual(unit, -1, `"${exact}" is not in the rendered text`);
  const start = type === "block" ? 0 : units[unit].text.indexOf(exact);
  const end = type === "block" ? units[unit].text.length : start + exact.length;
  const text = new QuoteIndex(units).describe(unit, start, end, type);
  return comment({
    id: ref, ref, quote: text.exact,
    anchor: { kind: "quote", type, blockId: units[unit].id, ...text, startOffset: start, endOffset: end },
  });
}
/** The annotated copy of `source` inside the exported file. */
async function annotated(source: string, comments: Comment[]): Promise<string> {
  const md = await exportMarkdown({ ...doc(comments), sourceText: source });
  return md.split("번호가 붙습니다.\n")[1].split("\n---\n\n## 🗒️")[0].replace(/^> (겹치는 대상|본문에서 위치를).*\n/gm, "").trim();
}

test("annotated original: quotes spanning formatting are placed without breaking it", async () => {
  const cases: [string, string, string][] = [
    ["물을 **센 불**에서 끓인다.", "센 불에서", "물을 ==**센 불**에서==〔A.1〕 끓인다."],
    ["물을 **센 불**에서 끓인다.", "물을 센", "==물을 **센 불**==〔A.1〕에서 끓인다."],
    ["물을 **센 불로 오래** 끓인다.", "불로", "물을 **센 ==불로==〔A.1〕 오래** 끓인다."],
    ["자세한 건 [공식 문서](http://a.b/c_d \"제목\")를 본다.", "공식 문서를", "자세한 건 ==[공식 문서](http://a.b/c_d \"제목\")를==〔A.1〕 본다."],
    ["값은 `db.find(id)`로 찾는다.", "db.find(id)로", "값은 ==`db.find(id)`로==〔A.1〕 찾는다."],
    ["A &amp; B 그리고 \\*별표\\* 표시", "B 그리고 *별표*", "A &amp; ==B 그리고 \\*별표\\*==〔A.1〕 표시"],
    ["첫 줄에서\n둘째 줄로", "줄에서\n둘째", "첫 ==줄에서\n둘째==〔A.1〕 줄로"],
  ];
  for (const [source, quote, expected] of cases) {
    assert.equal(await annotated(source, [on(source, quote, "A.1")]), expected);
  }
});

test("annotated original: headings, lists, tables and code keep their structure", async () => {
  const source = [
    "## 재료 **준비**", "", "- 두부", "- *대파*", "", "| 이름 | 양 |", "|---|---|", "| 소금 | 한 꼬집 |", "",
    "> 불 조절에", "> 주의한다", "", "```js", "const a = 1;", "```",
  ].join("\n");
  const out = await annotated(source, [
    on(source, "재료", "A.1", "block"),
    on(source, "대파", "A.2"),
    on(source, "한 꼬집", "A.3"),
    on(source, "조절에\n주의", "A.4"),
    on(source, "a = 1", "A.5", "code-inline"),
  ]);
  assert.match(out, /^## ==재료 \*\*준비\*\*==〔A\.1〕$/m);
  assert.match(out, /^- ==\*대파\*==〔A\.2〕$/m);
  assert.match(out, /^\| 소금 \| ==한 꼬집==〔A\.3〕 \|$/m);
  assert.match(out, /^> 불 ==조절에\n> 주의==〔A\.4〕한다$/m);
  assert.match(out, /^const ==a = 1==〔A\.5〕;$/m);
});

test("annotated original: overlapping comments share one highlight, refs at their own ends", async () => {
  const source = "사용자 토큰을 로컬스토리지에 저장한다.";
  assert.equal(
    await annotated(source, [on(source, "사용자 토큰을 로컬스토리지에", "A.1"), on(source, "토큰을", "A.2")]),
    "==사용자 토큰을〔A.2〕 로컬스토리지에==〔A.1〕 저장한다.",
    "nested",
  );
  assert.equal(
    await annotated(source, [on(source, "사용자 토큰을", "A.1"), on(source, "토큰을 로컬스토리지에", "A.2")]),
    "==사용자 토큰을〔A.1〕 로컬스토리지에==〔A.2〕 저장한다.",
    "staggered",
  );
  assert.equal(
    await annotated(source, [on(source, "사용자 ", "A.1"), on(source, "토큰을", "A.2")]),
    "==사용자==〔A.1〕 ==토큰을==〔A.2〕 로컬스토리지에 저장한다.",
    "adjacent ones stay separate",
  );
});

test("annotated original: CRLF files and repeated phrases land on the right spot", async () => {
  const source = "# 가\r\n\r\n소금을 넣는다.\r\n\r\n# 나\r\n\r\n다시 소금을 넣는다.\r\n";
  const c = on(source, "다시 소금을", "A.1");
  assert.match(await annotated(source, [c]), /# 나\r\n\r\n==다시 소금을==〔A\.1〕 넣는다/);
});

test("a position that needs confirming says so in the export", async () => {
  const md = await exportMarkdown(doc([comment({ id: "1", uncertain: true })]));
  assert.match(md, /\[A\.1\] 인라인 · 🟠 위치 확인 필요 · 🟡 열림/);
  assert.match(md, /추정으로 붙은 위치/);
});
