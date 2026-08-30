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
