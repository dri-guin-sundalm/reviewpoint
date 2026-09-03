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
