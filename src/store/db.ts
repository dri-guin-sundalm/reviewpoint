import { openDB, type IDBPDatabase } from "idb";
import type { ContentType, ReviewDoc } from "../types.ts";

const DB_NAME = "markreview";
const STORE = "docs";
/** List entries for the document panel, so listing never loads PDFs or images. */
const META = "meta";
const VERSION = 2;
const POINTER_KEY = "markreview.currentDocId";

/** What the document list shows — everything but the document itself. */
export interface DocMeta {
  id: string;
  title: string;
  contentType: ContentType;
  commentCount: number;
  updatedAt: number;
}

function metaOf(doc: ReviewDoc): DocMeta {
  return {
    id: doc.id,
    title: doc.title,
    contentType: doc.contentType ?? "markdown",
    commentCount: doc.comments?.length ?? 0,
    updatedAt: doc.updatedAt,
  };
}

let onBlocked: () => void = () => {};
/** Called when another tab still running an older version holds the DB open. */
export function setBlockedHandler(fn: () => void): void {
  onBlocked = fn;
}

let dbp: Promise<IDBPDatabase> | null = null;
function db(): Promise<IDBPDatabase> {
  if (!dbp) {
    dbp = openDB(DB_NAME, VERSION, {
      async upgrade(d, oldVersion, _newVersion, tx) {
        if (oldVersion < 1) d.createObjectStore(STORE, { keyPath: "id" });
        if (oldVersion < 2) {
          const meta = d.createObjectStore(META, { keyPath: "id" });
          // One document at a time; getAll() would pull every PDF in at once.
          let cursor = await tx.objectStore(STORE).openCursor();
          while (cursor) {
            await meta.put(metaOf(cursor.value as ReviewDoc));
            cursor = await cursor.continue();
          }
        }
      },
      blocked: () => onBlocked(),
      // Step aside for a newer version opened in another tab.
      blocking: (_current, _blocked, event) => {
        (event.target as IDBDatabase).close();
        dbp = null;
      },
    });
    // A failed open must not be cached, or every later save would fail with it.
    dbp.catch(() => (dbp = null));
  }
  return dbp;
}

export async function saveDoc(doc: ReviewDoc): Promise<void> {
  const tx = (await db()).transaction([STORE, META], "readwrite");
  await Promise.all([
    tx.objectStore(STORE).put(doc),
    tx.objectStore(META).put(metaOf(doc)),
    tx.done,
  ]);
}

export async function loadDoc(id: string): Promise<ReviewDoc | undefined> {
  return (await db()).get(STORE, id) as Promise<ReviewDoc | undefined>;
}

export async function listDocs(): Promise<DocMeta[]> {
  return (await db()).getAll(META) as Promise<DocMeta[]>;
}

export async function deleteDoc(id: string): Promise<void> {
  const tx = (await db()).transaction([STORE, META], "readwrite");
  await Promise.all([tx.objectStore(STORE).delete(id), tx.objectStore(META).delete(id), tx.done]);
}

/** Wipe all stored docs (T-16: "앱 데이터 초기화"). */
export async function clearAll(): Promise<void> {
  const tx = (await db()).transaction([STORE, META], "readwrite");
  await Promise.all([tx.objectStore(STORE).clear(), tx.objectStore(META).clear(), tx.done]);
  localStorage.removeItem(POINTER_KEY);
}

export function getCurrentDocId(): string | null {
  return localStorage.getItem(POINTER_KEY);
}
export function setCurrentDocId(id: string): void {
  localStorage.setItem(POINTER_KEY, id);
}
