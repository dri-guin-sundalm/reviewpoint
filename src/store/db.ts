import { openDB, type IDBPDatabase } from "idb";
import type { ReviewDoc } from "../types.ts";

const DB_NAME = "markreview";
const STORE = "docs";
const VERSION = 1;
const POINTER_KEY = "markreview.currentDocId";

let dbp: Promise<IDBPDatabase> | null = null;
function db(): Promise<IDBPDatabase> {
  if (!dbp) {
    dbp = openDB(DB_NAME, VERSION, {
      upgrade(d) {
        if (!d.objectStoreNames.contains(STORE)) {
          d.createObjectStore(STORE, { keyPath: "id" });
        }
      },
    });
  }
  return dbp;
}

export async function saveDoc(doc: ReviewDoc): Promise<void> {
  await (await db()).put(STORE, doc);
}

export async function loadDoc(id: string): Promise<ReviewDoc | undefined> {
  return (await db()).get(STORE, id) as Promise<ReviewDoc | undefined>;
}

export async function listDocs(): Promise<ReviewDoc[]> {
  return (await db()).getAll(STORE) as Promise<ReviewDoc[]>;
}

export async function deleteDoc(id: string): Promise<void> {
  await (await db()).delete(STORE, id);
}

/** Wipe all stored docs (T-16: "앱 데이터 초기화"). */
export async function clearAll(): Promise<void> {
  await (await db()).clear(STORE);
  localStorage.removeItem(POINTER_KEY);
}

export function getCurrentDocId(): string | null {
  return localStorage.getItem(POINTER_KEY);
}
export function setCurrentDocId(id: string): void {
  localStorage.setItem(POINTER_KEY, id);
}
