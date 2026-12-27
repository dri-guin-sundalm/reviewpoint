import "fake-indexeddb/auto"; // sets globalThis.indexedDB + IDBKeyRange
import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";

// store.ts uses window.setTimeout (debounced persist) and localStorage (current-doc
// pointer); fake-indexeddb supplies the DB. Wire all three before importing it.
const w = new Window();
const g = globalThis as unknown as Record<string, unknown>;
g.window = w;
g.localStorage = (w as unknown as { localStorage: unknown }).localStorage;

const { store } = await import("../src/store/store.ts");

test("persistence: last-opened doc is what reloads (current-doc pointer)", async () => {
  await store.init(); // fresh → seeds a doc, marks it current
  const seedId = store.doc.id;
  assert.ok(seedId, "an active doc exists after init");
  // The localStorage pointer is what store.init() reads on the next launch.
  assert.equal(localStorage.getItem("markreview.currentDocId"), seedId);
});

test("multi-doc: opening more docs accumulates them, none overwritten", async () => {
  store.createAndOpen("문서 B", "# B");
  await store.flush();
  const bId = store.doc.id;
  store.createAndOpen("문서 C", "# C");
  await store.flush();
  const cId = store.doc.id;

  const docs = await store.allDocs();
  const ids = docs.map((d) => d.id);
  assert.ok(ids.includes(bId) && ids.includes(cId), "both new docs are stored");
  assert.equal(store.doc.id, cId, "active doc is the most recently created");
});

test("multi-doc: open by id restores that doc and updates the pointer", async () => {
  const docs = await store.allDocs();
  const target = docs.find((d) => d.title === "문서 B")!;
  await store.openDocById(target.id);
  await store.flush();
  assert.equal(store.doc.id, target.id);
  assert.equal(localStorage.getItem("markreview.currentDocId"), target.id);
});

test("multi-doc: rename a non-active doc persists", async () => {
  const docs = await store.allDocs();
  const c = docs.find((d) => d.title === "문서 C")!;
  assert.notEqual(store.doc.id, c.id, "C is not the active doc here");
  await store.renameDoc(c.id, "문서 C(수정)");
  const after = await store.allDocs();
  assert.equal(after.find((d) => d.id === c.id)!.title, "문서 C(수정)");
});

test("multi-doc: deleting the active doc falls back to the most recent remaining", async () => {
  const activeId = store.doc.id;
  await store.removeDoc(activeId);
  await store.flush();
  assert.notEqual(store.doc.id, activeId, "active switched away from the deleted doc");
  const remaining = await store.allDocs();
  assert.equal(remaining.find((d) => d.id === activeId), undefined, "deleted doc is gone");
  assert.ok(remaining.length > 0, "a fallback doc is active");
});

// ── regressions from the 2026-12 review ─────────────────────────────────────
const { newDoc, roundId, normalizeDoc } = await import("../src/store/store.ts");
const { fingerprint } = await import("../src/content/source.ts");
import type { AnchorDraft } from "../src/anchor/create.ts";
import type { ReviewDoc } from "../src/types.ts";

const draft = (exact = "대상"): AnchorDraft => ({
  quote: exact,
  anchor: { kind: "quote", type: "inline", blockId: "b", exact, prefix: "", suffix: "", startOffset: 0, endOffset: exact.length },
});

test("refs are never reused: deleting A.2 leaves A.3 alone and the next is A.4", () => {
  store.createAndOpen("번호", "# x");
  const [, second, third] = [1, 2, 3].map(() => store.addComment(draft(), ""));
  store.deleteComment(second.id);
  assert.equal(store.getComment(third.id)!.ref, "A.3");
  store.deleteComment(third.id);
  assert.equal(store.addComment(draft(), "").ref, "A.4");
});

test("refs from older documents are kept and numbering continues after them", () => {
  const old = newDoc("옛 문서", "# x") as ReviewDoc;
  delete (old.rounds[0] as Partial<ReviewDoc["rounds"][0]>).nextRef;
  const base = { round: "A", body: "", status: "open" as const, orphaned: false, updatedAt: 1, ...draft() };
  old.comments = [
    { ...base, id: "1", ref: "A.1", createdAt: 1 },
    { ...base, id: "2", ref: "A.5", createdAt: 2 },
    { ...base, id: "3", ref: "", createdAt: 3 },
  ];
  normalizeDoc(old);
  assert.deepEqual(old.comments.map((c) => c.ref), ["A.1", "A.5", "A.6"]);
  assert.equal(old.rounds[0].nextRef, 7);
});

test("round ids continue past Z", () => {
  assert.deepEqual([0, 25, 26, 51, 52, 701, 702].map(roundId), ["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
  store.createAndOpen("라운드", "# x");
  for (let i = 0; i < 27; i++) store.addRound();
  const ids = store.doc.rounds.map((r) => r.id);
  assert.deepEqual(ids.slice(-2), ["AA", "AB"]);
  assert.equal(new Set(ids).size, ids.length);
});

test("replacing the source keeps comments and rounds but not script permission", () => {
  store.createAndOpen("교체", "<p>1</p>", "html");
  store.setAllowScripts(true);
  const before = store.doc.sourceHash;
  store.addComment({ quote: "", anchor: { kind: "point", page: 0, xPct: 0, yPct: 0, near: "" } }, "핀");
  store.addRound();
  store.replaceSource({ sourceText: "<p>2</p>" }, "v2");

  assert.equal(store.doc.sourceText, "<p>2</p>");
  assert.equal(store.doc.sourceHash, "v2");
  assert.equal(store.doc.allowScripts, undefined, "consent was for the old content");
  assert.equal(store.doc.rounds.length, 2);
  const pin = store.doc.comments[0].anchor;
  assert.equal(pin.kind === "point" && pin.sourceHash, before, "pin remembers the version it was placed on");
});

test("fingerprint tells revisions apart by bytes and by folder contents", async () => {
  const pdf = (s: string) => fingerprint({ sourceText: "", sourceBlob: new Blob([s]) });
  assert.equal(await pdf("a"), await pdf("a"));
  assert.notEqual(await pdf("a"), await pdf("b"));

  const site = (css: string) => fingerprint({ sourceText: "<p>", assets: { "s.css": new Blob([css]) } });
  assert.notEqual(await site("p{}"), await site("b{}"), "same html, different stylesheet");
});

test("an edit made just before switching documents is not lost", async () => {
  store.createAndOpen("먼저", "# 1");
  await store.flush();
  const first = store.doc.id;
  store.addComment(draft(), "방금 쓴 코멘트"); // still inside the save debounce
  store.createAndOpen("나중", "# 2");
  await store.flush();
  assert.equal((await store.loadStored(first))!.comments.length, 1);
});

test("a deleted document does not come back from a pending save", async () => {
  store.createAndOpen("지울 문서", "# x");
  await store.flush();
  const id = store.doc.id;
  store.addComment(draft(), "");
  await store.removeDoc(id);
  await new Promise((r) => setTimeout(r, 400)); // past the debounce
  assert.equal(await store.loadStored(id), undefined);
});

test("the document list carries counts without the documents", async () => {
  store.createAndOpen("목록", "# x");
  store.addComment(draft(), "");
  store.doc.sourceBlob = new Blob(["%PDF"]);
  await store.flush();
  const entry = (await store.allDocs()).find((d) => d.id === store.doc.id)!;
  assert.deepEqual(Object.keys(entry).sort(), ["commentCount", "contentType", "id", "title", "updatedAt"]);
  assert.equal(entry.commentCount, 1);
});

test("a failed save is reported, and cleared once saving works again", async () => {
  const seen: (string | null)[] = [];
  store.onSaveError((err) => seen.push(err && err.name));
  const unsaveable = store.doc as unknown as Record<string, unknown>;
  unsaveable.bad = () => {}; // functions cannot be cloned into IndexedDB
  await store.flush();
  delete unsaveable.bad;
  await store.flush();
  assert.deepEqual(seen, ["DataCloneError", null]);
  store.onSaveError(() => {});
});
