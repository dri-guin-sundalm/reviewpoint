import assert from "node:assert/strict";
import { test } from "node:test";
import { exportMarkdown } from "../src/export/markdown.ts";
import { exportJson, importJson } from "../src/export/json.ts";
import { isPointAnchor, isQuoteAnchor, isVisualType } from "../src/types.ts";
import type { Comment, ReviewDoc } from "../src/types.ts";

function doc(over: Partial<ReviewDoc> = {}): ReviewDoc {
  return {
    id: "d",
    title: "보고서",
    contentType: "pdf",
    sourceText: "",
    sourceHash: "h",
    rounds: [{ id: "A", label: "1차 리뷰 (A)", createdAt: 1 }],
    activeRound: "A",
    comments: [],
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

function pointComment(over: Partial<Comment> = {}): Comment {
  return {
    id: "p1",
    round: "A",
    ref: "A.1",
    body: "이 그래프 교체",
    status: "open",
    orphaned: false,
    quote: "그래프 자리",
    anchor: { kind: "point", page: 2, xPct: 0.4, yPct: 0.35, near: "그래프 자리" },
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

test("type guards separate quote and point anchors", () => {
  const p = pointComment().anchor;
  assert.ok(isPointAnchor(p));
  assert.ok(!isQuoteAnchor(p));
  assert.ok(isVisualType("pdf") && isVisualType("html") && !isVisualType("markdown"));
});

test("export: a point anchor reports page + position + nearby text", () => {
  const md = exportMarkdown(doc({ comments: [pointComment()] }));
  assert.match(md, /\[A\.1\] 위치 핀 · p\.2/);
  assert.match(md, /위치 핀 — p\.2 · 가로 40\.0% \/ 세로 35\.0%/);
  assert.match(md, /> 그래프 자리/);
  assert.match(md, /\*\*코멘트:\*\* 이 그래프 교체/);
});

test("export: a pin with no text under it says so instead of quoting nothing", () => {
  const md = exportMarkdown(
    doc({
      comments: [pointComment({ quote: "", anchor: { kind: "point", page: 1, xPct: 0.1, yPct: 0.9, near: "" } })],
    }),
  );
  assert.match(md, /그 자리에 텍스트 없음/);
});

test("export: visual documents skip the annotated-source section", () => {
  // A PDF has no text source and HTML markup would be corrupted by markers, so
  // the locator for visual docs is the per-comment page/position detail.
  const pdfMd = exportMarkdown(doc({ comments: [pointComment()] }));
  assert.ok(!pdfMd.includes("원문 (주석 위치 표시)"), "pdf: no annotated source");

  const htmlMd = exportMarkdown(doc({ contentType: "html", sourceText: "<p>hi</p>", comments: [pointComment()] }));
  assert.ok(!htmlMd.includes("원문 (주석 위치 표시)"), "html: no annotated source");

  const mdMd = exportMarkdown(doc({ contentType: "markdown", sourceText: "# hi", comments: [] }));
  assert.ok(mdMd.includes("원문 (주석 위치 표시)"), "markdown: keeps annotated source");
});

test("json round-trip preserves point anchors", () => {
  const restored = importJson(exportJson(doc({ comments: [pointComment()] })));
  const a = restored.comments[0].anchor;
  assert.ok(isPointAnchor(a));
  assert.deepEqual(a, { kind: "point", page: 2, xPct: 0.4, yPct: 0.35, near: "그래프 자리" });
  assert.equal(restored.contentType, "pdf");
});

test("json export omits Blob fields (they serialize to a useless {})", () => {
  const d = doc({ comments: [pointComment()] });
  d.sourceBlob = new Blob(["%PDF-1.4"], { type: "application/pdf" });
  d.assets = { "img/a.png": new Blob([1]) };
  const parsed = JSON.parse(exportJson(d));
  assert.equal("sourceBlob" in parsed.doc, false);
  assert.equal("assets" in parsed.doc, false);
  assert.equal(parsed.doc.comments.length, 1, "comments still travel");
});

test("scripts are off unless a document explicitly opts in", () => {
  // Security-relevant default: a scripted same-origin frame can reach this app's
  // storage, so allowScripts must never be implied.
  const fresh = doc({ contentType: "html", sourceText: "<p>hi</p>" });
  assert.equal(fresh.allowScripts, undefined);
  assert.notEqual(fresh.allowScripts, true);

  const opted = doc({ contentType: "html", sourceText: "<p>hi</p>" });
  opted.allowScripts = true;
  assert.equal(importJson(exportJson(opted)).allowScripts, true, "opt-in survives round-trip");
});

test("migration: legacy anchors with no kind become quote anchors", () => {
  // Docs written before point anchors existed have no discriminator.
  const legacy = JSON.stringify({
    format: "markreview",
    version: 1,
    doc: doc({
      contentType: "markdown",
      sourceText: "토큰은 만료 처리가 필요하다.",
      comments: [
        {
          id: "c1", round: "A", ref: "A.1", body: "b", status: "open", orphaned: false, quote: "만료 처리",
          anchor: { type: "inline", blockId: "b1", exact: "만료 처리", prefix: "토큰은 ", suffix: "가", startOffset: 4, endOffset: 9 },
          createdAt: 1, updatedAt: 1,
        } as unknown as Comment,
      ],
    }),
  });
  const restored = importJson(legacy);
  const a = restored.comments[0].anchor;
  assert.ok(isQuoteAnchor(a), "legacy anchor is treated as a quote anchor");
  assert.equal(a.exact, "만료 처리");
});
