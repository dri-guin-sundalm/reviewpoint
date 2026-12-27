import assert from "node:assert/strict";
import { test } from "node:test";
import { exportJson, importJson, jsonOmitsSource, keepLocalSource } from "../src/export/json.ts";
import { hash } from "../src/util/hash.ts";
import type { ReviewDoc } from "../src/types.ts";

// review.json gets passed around, so everything in it is untrusted input.

type Loose = Record<string, any>;

function valid(): { format: string; version: number; doc: Loose } {
  return {
    format: "markreview",
    version: 1,
    doc: {
      id: "doc-1",
      title: "원고",
      contentType: "html",
      sourceText: "<p>본문</p>",
      sourceHash: "h",
      rounds: [{ id: "A", label: "1차 리뷰 (A)", nextRef: 2, createdAt: 1 }],
      activeRound: "A",
      comments: [
        {
          id: "c1", round: "A", ref: "A.1", body: "b", status: "open", orphaned: false, quote: "본문",
          anchor: { kind: "quote", type: "inline", blockId: "", page: 0, exact: "본문", prefix: "", suffix: "", startOffset: 0, endOffset: 2 },
          createdAt: 1, updatedAt: 1,
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    },
  };
}
function importWith(change: (doc: Loose) => void): ReviewDoc {
  const file = valid();
  change(file.doc);
  return importJson(JSON.stringify(file));
}

test("import never enables scripts, whatever the file says", () => {
  const doc = importWith((d) => (d.allowScripts = true));
  assert.equal("allowScripts" in doc, false);
});

test("import drops fields a review.json has no business carrying", () => {
  const doc = importWith((d) => {
    d.assets = { "../../index.html": "<script>alert(1)</script>" };
    d.sourceBlob = {};
    d.comments[0].extra = 1;
  });
  assert.equal("assets" in doc, false);
  assert.equal("sourceBlob" in doc, false);
  assert.equal("extra" in doc.comments[0], false);
});

test("import rejects malformed documents with a message naming the field", () => {
  const cases: [string, (d: Loose) => void, RegExp][] = [
    ["empty rounds", (d) => (d.rounds = []), /doc\.rounds/],
    ["rounds not an array", (d) => (d.rounds = {}), /doc\.rounds/],
    ["unknown active round", (d) => (d.activeRound = "Z"), /doc\.activeRound/],
    ["duplicate rounds", (d) => d.rounds.push(d.rounds[0]), /doc\.rounds/],
    ["id escaping the asset root", (d) => (d.id = "../x"), /doc\.id/],
    ["missing title", (d) => delete d.title, /doc\.title/],
    ["non-text source", (d) => (d.sourceText = 5), /doc\.sourceText/],
    ["unknown content type", (d) => (d.contentType = "exe"), /doc\.contentType/],
    ["comment without anchor", (d) => delete d.comments[0].anchor, /comments\[0\]\.anchor/],
    ["unknown anchor kind", (d) => (d.comments[0].anchor.kind = "x"), /anchor\.kind/],
    ["quote without exact", (d) => delete d.comments[0].anchor.exact, /anchor\.exact/],
    ["pin off the page", (d) => (d.comments[0].anchor = { kind: "point", page: 0, xPct: 9, yPct: 0, near: "" }), /anchor\.xPct/],
    ["comment in unknown round", (d) => (d.comments[0].round = "Q"), /comments\[0\]\.round/],
    ["duplicate comments", (d) => d.comments.push(d.comments[0]), /doc\.comments/],
    ["screenshot that is not an image", (d) => (d.comments[0].screenshotDataUrl = "data:text/html;base64,PGI+"), /screenshotDataUrl/],
  ];
  for (const [name, change, message] of cases) {
    assert.throws(() => importWith(change), message, name);
  }
  assert.throws(() => importJson("{oops"), /JSON으로 읽을 수 없는/);
  assert.throws(() => importJson("null"), /마크리뷰 형식/);
});

test("import fingerprints the text it actually received", () => {
  // An agent may hand the file back with sourceText edited but the hash untouched.
  const doc = importWith((d) => (d.sourceText = "<p>고친 본문</p>"));
  assert.equal(doc.sourceHash, hash("<p>고친 본문</p>"));
});

test("re-importing a review onto itself keeps the PDF, which the JSON never contained", async () => {
  const blob = new Blob(["%PDF-1.4"], { type: "application/pdf" });
  const stored = importWith((d) => Object.assign(d, { contentType: "pdf", sourceText: "", sourceHash: "v1" }));
  stored.sourceBlob = blob;
  assert.equal(jsonOmitsSource(stored), true);

  const imported = importJson(await exportJson(stored));
  assert.equal(imported.sourceBlob, undefined);
  assert.equal(keepLocalSource(imported, stored).sourceBlob, blob);

  const otherText = importWith((d) => (d.sourceText = "<p>다른 글</p>"));
  const folder = importWith(() => {});
  folder.assets = { "a.png": blob };
  assert.equal(keepLocalSource(otherText, folder).assets, undefined, "different source → different files");
});
