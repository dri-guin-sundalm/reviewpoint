import type { Anchor, Comment, CommentStatus, ContentType, ReviewDoc, Round } from "../types.ts";
import { isPointAnchor } from "../types.ts";
import type { AnchorDraft } from "../anchor/create.ts";
import { hash, uid } from "../util/hash.ts";
import type { SourceContent } from "../content/source.ts";
import {
  saveDoc,
  loadDoc,
  listDocs,
  deleteDoc,
  clearAll,
  getCurrentDocId,
  setCurrentDocId,
  type DocMeta,
} from "./db.ts";

/** Starter body for a freshly created blank document. */
export const STARTER_SOURCE = `# 새 문서

여기에 마크다운을 붙여넣거나, 상단 \`원문 편집\` / \`.md 열기\`로 내용을 채우세요.
`;

/** Fixed test document from the verification guide §0.1. */
export const SEED_SOURCE = `# 테스트 문서

## 보안 고려사항
사용자 토큰을 로컬스토리지에 저장한다. 토큰은 만료 처리가 필요하다.
같은 문장이 또 나온다: 토큰은 만료 처리가 필요하다.

## 인증 코드
\`\`\`js
function getUser(id) {
  const user = db.find(id)
  return user
}
const u = getUser(42)
\`\`\`

## 배포
현재는 수동으로 빌드한다. CI 자동화는 아직 없다.
`;

function roundLabel(index: number, id: string): string {
  return `${index + 1}차 리뷰 (${id})`;
}

/** A … Z, AA, AB … — spreadsheet-style, so a 27th round still gets a letter. */
export function roundId(index: number): string {
  const tail = String.fromCharCode(65 + (index % 26));
  return index < 26 ? tail : roundId(Math.floor(index / 26) - 1) + tail;
}

export function newDoc(title: string, source: string, contentType: ContentType = "markdown"): ReviewDoc {
  const now = Date.now();
  const firstRound: Round = { id: "A", label: roundLabel(0, "A"), nextRef: 1, createdAt: now };
  return {
    id: uid("doc-"),
    title,
    contentType,
    sourceText: source,
    sourceHash: hash(source),
    rounds: [firstRound],
    activeRound: "A",
    comments: [],
    createdAt: now,
    updatedAt: now,
  };
}

const CONTENT_TYPES = new Set<string>(["markdown", "html", "pdf"]);

/**
 * Fill in fields missing from older stored/imported docs: `contentType` (added
 * with multi-format), the anchor `kind` discriminator (added with point anchors —
 * legacy anchors are all text quotes) and each round's `nextRef`.
 */
export function normalizeDoc(doc: ReviewDoc): ReviewDoc {
  if (!CONTENT_TYPES.has(doc.contentType)) doc.contentType = "markdown";
  for (const c of doc.comments ?? []) {
    const a = c.anchor as Partial<Anchor> & Record<string, unknown>;
    if (a && a.kind !== "point" && a.kind !== "quote") a.kind = "quote";
  }
  normalizeRefs(doc);
  return doc;
}

/** Keep every ref a comment already has; number only those without a usable one. */
function normalizeRefs(doc: ReviewDoc): void {
  for (const round of doc.rounds) {
    const taken = new Set<number>();
    const unnumbered: Comment[] = [];
    const inRound = (doc.comments ?? [])
      .filter((c) => c.round === round.id)
      .sort((a, b) => a.createdAt - b.createdAt);
    for (const c of inRound) {
      const n = c.ref?.startsWith(`${round.id}.`) ? Number(c.ref.slice(round.id.length + 1)) : NaN;
      if (Number.isSafeInteger(n) && n > 0 && !taken.has(n)) taken.add(n);
      else unnumbered.push(c);
    }
    let next = Number.isSafeInteger(round.nextRef) && round.nextRef > 0 ? round.nextRef : 1;
    for (const n of taken) next = Math.max(next, n + 1);
    for (const c of unnumbered) c.ref = `${round.id}.${next++}`;
    round.nextRef = next;
  }
}

type Listener = () => void;

class Store {
  doc: ReviewDoc = newDoc("새 문서", SEED_SOURCE);
  private listeners = new Set<Listener>();
  private saveTimer: number | null = null;
  private saveErrorListener: (err: Error | null) => void = () => {};

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    this.doc.updatedAt = Date.now();
    for (const fn of this.listeners) fn();
    this.persist();
  }

  /** Told about every failed save, and with null once saving works again. */
  onSaveError(fn: (err: Error | null) => void): void {
    this.saveErrorListener = fn;
  }

  private persist(): void {
    this.cancelPendingSave();
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.save(this.doc);
    }, 300);
  }

  /** Returns whether a save was still waiting. */
  private cancelPendingSave(): boolean {
    if (this.saveTimer === null) return false;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    return true;
  }

  /** Never rejects: IndexedDB is the only copy, so a failure must reach the user. */
  private async save(doc: ReviewDoc): Promise<void> {
    try {
      await saveDoc(doc);
      this.saveErrorListener(null);
    } catch (err) {
      this.saveErrorListener(err as Error);
    }
  }

  async flush(): Promise<void> {
    this.cancelPendingSave();
    await this.save(this.doc);
  }

  /** Restore the last-opened doc from IndexedDB, else keep the seeded doc. */
  async init(): Promise<void> {
    try {
      const id = getCurrentDocId();
      const stored = id ? await loadDoc(id) : undefined;
      if (stored) {
        this.doc = normalizeDoc(stored);
        return;
      }
    } catch (err) {
      // Storage unusable: still start, but say that nothing will be kept. The
      // pointer stays put so the real document is back once storage recovers.
      this.saveErrorListener(err as Error);
      return;
    }
    setCurrentDocId(this.doc.id);
    await this.save(this.doc);
  }

  /** Toggle script execution for the current (html) document. */
  setAllowScripts(on: boolean): void {
    this.doc.allowScripts = on;
    this.emit();
  }

  /** Edit the text in place; comments stay and are re-anchored. */
  setSource(source: string, sourceHash = hash(source)): void {
    this.stampPins();
    this.doc.sourceText = source;
    this.doc.sourceHash = sourceHash;
    this.emit();
  }

  /**
   * Swap in a revised file under the existing review: comments and rounds stay
   * and are re-anchored. Script permission does not carry over — it was given
   * for the content being replaced.
   */
  replaceSource(next: SourceContent, sourceHash: string): void {
    this.stampPins();
    const { sourceBlob: _b, assets: _a, allowScripts: _s, ...review } = this.doc;
    this.doc = { ...review, ...next, sourceHash };
    this.emit();
  }

  /** Pins from before versions were recorded belong to the version being replaced. */
  private stampPins(): void {
    for (const { anchor } of this.doc.comments) {
      if (isPointAnchor(anchor)) anchor.sourceHash ??= this.doc.sourceHash;
    }
  }

  addComment(created: AnchorDraft, body: string, screenshot?: Blob | null): Comment {
    const now = Date.now();
    const round = this.doc.rounds.find((r) => r.id === this.doc.activeRound)!;
    const comment: Comment = {
      id: uid("c-"),
      round: round.id,
      ref: `${round.id}.${round.nextRef++}`,
      body,
      status: "open",
      orphaned: false,
      anchor: created.anchor,
      quote: created.quote,
      createdAt: now,
      updatedAt: now,
      ...(screenshot ? { screenshot } : {}),
    };
    this.doc.comments.push(comment);
    this.emit();
    return comment;
  }

  getComment(id: string): Comment | undefined {
    return this.doc.comments.find((c) => c.id === id);
  }

  updateBody(id: string, body: string): void {
    const c = this.getComment(id);
    if (!c) return;
    c.body = body;
    c.updatedAt = Date.now();
    this.emit();
  }

  /** Accept the position an uncertain comment currently resolves to. */
  confirmAnchor(id: string, anchor: Anchor): void {
    const c = this.getComment(id);
    if (!c) return;
    c.anchor = anchor;
    c.uncertain = false;
    c.updatedAt = Date.now();
    this.emit();
  }

  setStatus(id: string, status: CommentStatus): void {
    const c = this.getComment(id);
    if (!c) return;
    c.status = status;
    c.updatedAt = Date.now();
    this.emit();
  }

  deleteComment(id: string): void {
    this.doc.comments = this.doc.comments.filter((c) => c.id !== id);
    this.emit();
  }

  addRound(): Round {
    const index = this.doc.rounds.length;
    const used = new Set(this.doc.rounds.map((r) => r.id));
    let n = index;
    while (used.has(roundId(n))) n++;
    const id = roundId(n);
    const round: Round = { id, label: roundLabel(index, id), nextRef: 1, createdAt: Date.now() };
    this.doc.rounds.push(round);
    this.doc.activeRound = id;
    this.emit();
    return round;
  }

  setActiveRound(id: string): void {
    this.doc.activeRound = id;
    this.emit();
  }

  /** Replace the whole doc (review.json import, T-16). */
  replaceDoc(doc: ReviewDoc): void {
    // An edit made moments ago may still be waiting to be written.
    if (this.cancelPendingSave() && doc.id !== this.doc.id) void this.save(this.doc);
    this.doc = normalizeDoc(doc);
    setCurrentDocId(this.doc.id);
    this.emit();
  }

  // ── multi-document management ─────────────────────────────────────────────
  /** Every stored document (for the document switcher panel), without its content. */
  async allDocs(): Promise<DocMeta[]> {
    return listDocs();
  }

  /** The saved copy of a document, or undefined when there is none. */
  async loadStored(id: string): Promise<ReviewDoc | undefined> {
    return loadDoc(id);
  }

  /** Load a stored doc by id and make it the active one. */
  async openDocById(id: string): Promise<void> {
    const d = await loadDoc(id);
    if (d) this.replaceDoc(d);
  }

  /** Create a fresh blank document and open it. */
  createAndOpen(title = "새 문서", source = STARTER_SOURCE, contentType: ContentType = "markdown"): void {
    this.replaceDoc(newDoc(title, source, contentType));
  }

  /** Rename any doc (current or stored). */
  async renameDoc(id: string, title: string): Promise<void> {
    if (id === this.doc.id) {
      this.doc.title = title;
      this.emit();
      return;
    }
    const d = await loadDoc(id);
    if (d) {
      d.title = title;
      d.updatedAt = Date.now();
      await saveDoc(d);
    }
  }

  /** Delete a doc; if it was the active one, fall back to the most recent or a seed. */
  async removeDoc(id: string): Promise<void> {
    // A save still waiting would bring the deleted document back.
    if (id === this.doc.id) this.cancelPendingSave();
    await deleteDoc(id);
    if (id !== this.doc.id) return;
    const [latest] = (await listDocs()).sort((a, b) => b.updatedAt - a.updatedAt);
    this.replaceDoc((latest && (await loadDoc(latest.id))) ?? newDoc("새 문서", SEED_SOURCE));
  }

  /** Delete everything and start over with the seed document (T-16). */
  async reset(): Promise<void> {
    this.cancelPendingSave();
    await clearAll();
    this.replaceDoc(newDoc("새 문서", SEED_SOURCE));
  }
}

export const store = new Store();
