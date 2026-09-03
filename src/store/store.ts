import type { Anchor, Comment, CommentStatus, ContentType, ReviewDoc, Round } from "../types.ts";
import type { AnchorDraft } from "../anchor/create.ts";
import { hash, uid } from "../util/hash.ts";
import { saveDoc, loadDoc, listDocs, deleteDoc, getCurrentDocId, setCurrentDocId } from "./db.ts";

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

export function newDoc(title: string, source: string, contentType: ContentType = "markdown"): ReviewDoc {
  const now = Date.now();
  const firstRound: Round = { id: "A", label: roundLabel(0, "A"), createdAt: now };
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
 * Fill in fields missing from older stored/imported docs. Two migrations so far:
 * `contentType` (added with multi-format) and the anchor `kind` discriminator
 * (added with point anchors) — legacy anchors are all text quotes.
 */
export function normalizeDoc(doc: ReviewDoc): ReviewDoc {
  if (!CONTENT_TYPES.has(doc.contentType)) doc.contentType = "markdown";
  for (const c of doc.comments ?? []) {
    const a = c.anchor as Partial<Anchor> & Record<string, unknown>;
    if (a && a.kind !== "point" && a.kind !== "quote") a.kind = "quote";
  }
  return doc;
}

type Listener = () => void;

class Store {
  doc: ReviewDoc = newDoc("새 문서", SEED_SOURCE);
  private listeners = new Set<Listener>();
  private saveTimer: number | null = null;

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    this.doc.updatedAt = Date.now();
    this.renumber();
    for (const fn of this.listeners) fn();
    this.persist();
  }

  private persist(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void saveDoc(this.doc), 300);
  }

  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await saveDoc(this.doc);
  }

  /** Restore the last-opened doc from IndexedDB, else keep the seeded doc. */
  async init(): Promise<void> {
    const id = getCurrentDocId();
    if (id) {
      const stored = await loadDoc(id);
      if (stored) {
        this.doc = normalizeDoc(stored);
        return;
      }
    }
    setCurrentDocId(this.doc.id);
    await saveDoc(this.doc);
  }

  /** Stable A.1 / A.2 / B.1 refs: per round, ordered by creation (T-13). */
  private renumber(): void {
    for (const round of this.doc.rounds) {
      const inRound = this.doc.comments
        .filter((c) => c.round === round.id)
        .sort((a, b) => a.createdAt - b.createdAt);
      inRound.forEach((c, i) => {
        c.ref = `${round.id}.${i + 1}`;
      });
    }
  }

  /** Toggle script execution for the current (html) document. */
  setAllowScripts(on: boolean): void {
    this.doc.allowScripts = on;
    this.emit();
  }

  setSource(source: string): void {
    this.doc.sourceText = source;
    this.doc.sourceHash = hash(source);
    this.emit();
  }

  sourceChanged(): boolean {
    return hash(this.doc.sourceText) !== this.doc.sourceHash;
  }

  addComment(created: AnchorDraft, body: string, screenshot?: Blob | null): Comment {
    const now = Date.now();
    const comment: Comment = {
      id: uid("c-"),
      round: this.doc.activeRound,
      ref: "",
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
    const id = String.fromCharCode(65 + index); // A, B, C ...
    const round: Round = { id, label: roundLabel(index, id), createdAt: Date.now() };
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
    this.doc = normalizeDoc(doc);
    setCurrentDocId(this.doc.id);
    this.emit();
  }

  // ── multi-document management ─────────────────────────────────────────────
  /** Every stored document (for the document switcher panel). */
  async allDocs(): Promise<ReviewDoc[]> {
    return listDocs();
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
    await deleteDoc(id);
    if (id !== this.doc.id) return;
    const rest = (await listDocs()).sort((a, b) => b.updatedAt - a.updatedAt);
    if (rest.length > 0) this.replaceDoc(rest[0]);
    else this.replaceDoc(newDoc("새 문서", SEED_SOURCE));
  }
}

export const store = new Store();
