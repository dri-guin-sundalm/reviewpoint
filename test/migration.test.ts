import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";

const w = new Window();
const g = globalThis as unknown as Record<string, unknown>;
g.window = w;
g.localStorage = (w as unknown as { localStorage: unknown }).localStorage;

/** A database as the first release created it: one "docs" store, version 1. */
async function createV1(docs: object[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open("markreview", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("docs", { keyPath: "id" });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction("docs", "readwrite");
      for (const d of docs) tx.objectStore("docs").put(d);
      tx.oncomplete = () => {
        req.result.close();
        resolve();
      };
    };
  });
}

test("v1 database: documents stay readable and show up in the new list", async () => {
  const anchor = { type: "inline", blockId: "b", exact: "x", prefix: "", suffix: "", startOffset: 0, endOffset: 1 };
  const comment = { id: "c", round: "A", ref: "A.1", body: "", status: "open", orphaned: false, anchor, quote: "x", createdAt: 1, updatedAt: 1 };
  const rounds = [{ id: "A", label: "1차 리뷰 (A)", createdAt: 1 }];
  await createV1([
    { id: "d1", title: "하나", sourceText: "# 1", sourceHash: "h", rounds, activeRound: "A", comments: [comment], createdAt: 1, updatedAt: 5 },
    { id: "d2", title: "둘", contentType: "pdf", sourceText: "", sourceHash: "h", rounds, activeRound: "A", comments: [], createdAt: 1, updatedAt: 9 },
  ]);
  localStorage.setItem("markreview.currentDocId", "d1");

  const { store } = await import("../src/store/store.ts");
  await store.init();
  assert.equal(store.doc.title, "하나");
  assert.equal(store.doc.contentType, "markdown");
  assert.equal(store.doc.comments[0].ref, "A.1");
  assert.equal(store.doc.rounds[0].nextRef, 2);

  const list = (await store.allDocs()).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(list, [
    { id: "d1", title: "하나", contentType: "markdown", commentCount: 1, updatedAt: 5 },
    { id: "d2", title: "둘", contentType: "pdf", commentCount: 0, updatedAt: 9 },
  ]);
});
