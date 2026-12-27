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

test("export: a point anchor reports page + position + nearby text", async () => {
  const md = await exportMarkdown(doc({ comments: [pointComment()] }));
  assert.match(md, /\[A\.1\] 위치 핀 · p\.2/);
  assert.match(md, /위치 핀 — p\.2 · 가로 40\.0% \/ 세로 35\.0%/);
  assert.match(md, /> 그래프 자리/);
  assert.match(md, /\*\*코멘트:\*\* 이 그래프 교체/);
});

test("export: a pin with no text under it says so instead of quoting nothing", async () => {
  const md = await exportMarkdown(
    doc({
      comments: [pointComment({ quote: "", anchor: { kind: "point", page: 1, xPct: 0.1, yPct: 0.9, near: "" } })],
    }),
  );
  assert.match(md, /그 자리에 텍스트 없음/);
});

test("export: visual documents skip the annotated-source section", async () => {
  // A PDF has no text source and HTML markup would be corrupted by markers, so
  // the locator for visual docs is the per-comment page/position detail.
  const pdfMd = await exportMarkdown(doc({ comments: [pointComment()] }));
  assert.ok(!pdfMd.includes("원문 (주석 위치 표시)"), "pdf: no annotated source");

  const htmlMd = await exportMarkdown(doc({ contentType: "html", sourceText: "<p>hi</p>", comments: [pointComment()] }));
  assert.ok(!htmlMd.includes("원문 (주석 위치 표시)"), "html: no annotated source");

  const mdMd = await exportMarkdown(doc({ contentType: "markdown", sourceText: "# hi", comments: [] }));
  assert.ok(mdMd.includes("원문 (주석 위치 표시)"), "markdown: keeps annotated source");
});

test("json round-trip preserves point anchors", async () => {
  const restored = importJson(await exportJson(doc({ comments: [pointComment()] })));
  const a = restored.comments[0].anchor;
  assert.ok(isPointAnchor(a));
  assert.deepEqual(a, { kind: "point", page: 2, xPct: 0.4, yPct: 0.35, near: "그래프 자리" });
  assert.equal(restored.contentType, "pdf");
});

test("json export omits Blob fields (they serialize to a useless {})", async () => {
  const d = doc({ comments: [pointComment()] });
  d.sourceBlob = new Blob(["%PDF-1.4"], { type: "application/pdf" });
  d.assets = { "img/a.png": new Blob([1]) };
  const parsed = JSON.parse(await exportJson(d));
  assert.equal("sourceBlob" in parsed.doc, false);
  assert.equal("assets" in parsed.doc, false);
  assert.equal(parsed.doc.comments.length, 1, "comments still travel");
});

test("scripts are off unless a document explicitly opts in", async () => {
  // Security-relevant default: a scripted same-origin frame can reach this app's
  // storage, so allowScripts must never be implied.
  const fresh = doc({ contentType: "html", sourceText: "<p>hi</p>" });
  assert.equal(fresh.allowScripts, undefined);
  assert.notEqual(fresh.allowScripts, true);

  // Consent is about this browser's data, so it must not travel in a file that
  // someone else may have written.
  const opted = doc({ contentType: "html", sourceText: "<p>hi</p>" });
  opted.allowScripts = true;
  const json = await exportJson(opted);
  assert.equal("allowScripts" in JSON.parse(json).doc, false, "not exported");
  assert.equal(importJson(json).allowScripts, undefined);
});

test("screenshot: embedded as base64 in review.json and reconstructed as a Blob on import", async () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]); // fake JPEG-ish bytes
  const shot = new Blob([bytes], { type: "image/jpeg" });
  const d = doc({ comments: [pointComment({ id: "p1", screenshot: shot })] });

  const json = await exportJson(d);
  const parsed = JSON.parse(json);
  assert.equal("screenshot" in parsed.doc.comments[0], false, "raw Blob field is not JSON-serialized");
  assert.match(parsed.doc.comments[0].screenshotDataUrl, /^data:image\/jpeg;base64,/);

  const restored = importJson(json);
  const restoredShot = restored.comments[0].screenshot;
  assert.ok(restoredShot instanceof Blob);
  assert.equal(restoredShot!.type, "image/jpeg");
  const restoredBytes = new Uint8Array(await restoredShot!.arrayBuffer());
  assert.deepEqual([...restoredBytes], [...bytes], "bytes survive the round trip exactly");
});

test("screenshot: embedded as a markdown image under the comment; absent comments get none", async () => {
  const shot = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
  const md = await exportMarkdown(
    doc({
      comments: [
        pointComment({ id: "p1", ref: "A.1", screenshot: shot }),
        pointComment({ id: "p2", ref: "A.2", anchor: { kind: "point", page: 1, xPct: 0.2, yPct: 0.2, near: "" } }),
      ],
    }),
  );
  assert.match(md, /!\[코멘트 A\.1 스크린샷\]\(data:image\/png;base64,/);
  assert.ok(!md.includes("A.2 스크린샷"), "a comment with no screenshot gets no image line");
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
