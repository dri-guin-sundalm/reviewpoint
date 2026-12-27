// ── Core data model ────────────────────────────────────────────────────────

export type AnchorType = "block" | "inline" | "code-line" | "code-inline";

/**
 * Hypothesis-style text anchor: a TextQuoteSelector (exact/prefix/suffix) plus a
 * TextPositionSelector (char offsets) plus the owning container.
 *
 * Re-anchoring matches the quote with its surrounding context; failure → orphaned
 * rather than a forced wrong attach (see src/anchor/quote-match.ts).
 *
 * Container is `blockId` for text documents (markdown) and `page` for visual
 * documents (html = page 0, pdf = 1-based page number).
 */
export interface QuoteAnchor {
  kind: "quote";
  type: AnchorType;
  /** Stable content-hash id of the top-level block (text documents). */
  blockId: string;
  /** Page index for visual documents: html → 0, pdf → 1-based. */
  page?: number;
  /** The selected text itself. */
  exact: string;
  /** ~32 chars immediately before `exact` (disambiguates duplicates). */
  prefix: string;
  /** ~32 chars immediately after `exact`. */
  suffix: string;
  /**
   * How many times `exact` occurred in the document when it was anchored. 1 means
   * the words identify the spot even if everything around them is rewritten; more
   * means only the context can (T-11). Absent on anchors made before this existed.
   */
  occurrences?: number;
  /**
   * How many OTHER places had the same words in the same context back then (a
   * sentence repeated verbatim). If one of them is gone later, nothing in the
   * text says whether it was this one.
   */
  lookalikes?: number;
  /** Char offsets of the selection within the container's textContent. */
  startOffset: number;
  endOffset: number;
  /** For code-line anchors: 1-based inclusive line range inside the code block. */
  codeStartLine?: number;
  codeEndLine?: number;
}

/**
 * Positional pin for visual documents — the anchor for things that have no
 * selectable text: images, charts, layout/whitespace, scanned PDF pages.
 *
 * Coordinates are normalized (0..1) against the page box, so they survive zoom
 * and window resizing. They can NOT be verified against content the way a quote
 * can, so a source change may silently shift the target: a pin whose
 * `sourceHash` no longer matches the document is flagged for confirmation.
 */
export interface PointAnchor {
  kind: "point";
  /** Page index: html → 0, pdf → 1-based. */
  page: number;
  /** Normalized position within the page box. */
  xPct: number;
  yPct: number;
  /** Text found at/near the point when it was created — context for humans + agents. */
  near: string;
  /** `ReviewDoc.sourceHash` of the version the pin was placed on. */
  sourceHash?: string;
}

export type Anchor = QuoteAnchor | PointAnchor;

export function isQuoteAnchor(a: Anchor): a is QuoteAnchor {
  return a.kind === "quote";
}
export function isPointAnchor(a: Anchor): a is PointAnchor {
  return a.kind === "point";
}

/** User intent. Orphan-ness is derived separately (see `orphaned`). */
export type CommentStatus = "open" | "resolved";

export interface Comment {
  id: string;
  /** Review round id, e.g. "A", "B". */
  round: string;
  /** Human reference, e.g. "A.1" (round + ordinal within round). */
  ref: string;
  body: string;
  status: CommentStatus;
  /**
   * Derived each re-anchor pass: true when the anchor could not be located in
   * the current document (T-11). Kept separate from `status` so a resolved
   * comment that loses its target still reports as resolved once it returns.
   */
  orphaned: boolean;
  /**
   * Derived alongside `orphaned`: a position was found, but on weak evidence
   * (wording edited, context rewritten, pin on a newer version). Attaching to the
   * wrong sentence misleads worse than an orphan does, so these ask for a look.
   */
  uncertain?: boolean;
  anchor: Anchor;
  createdAt: number;
  updatedAt: number;
  /** Snapshot of the anchored text at creation, for export quoting & orphan UI. */
  quote: string;
  /**
   * A small crop of the visual document around the target, captured when the
   * comment was made (html/pdf only — a text document's quote already fully
   * describes its target). Gives a human or agent visual grounding a text
   * quote alone can't: layout, color, what an image/chart actually showed.
   * Stored as a Blob (IndexedDB persists it natively); exports inline it as a
   * base64 data URL instead, since JSON/Markdown can't carry binary.
   */
  screenshot?: Blob;
}

export interface Round {
  id: string; // "A", "B", ...
  label: string; // "1차 리뷰 (A)"
  /**
   * Ordinal the next comment in this round gets. Only ever grows: a ref that was
   * handed to someone (A.3) must never come to mean a different comment.
   */
  nextRef: number;
  createdAt: number;
}

/**
 * Content formats the reviewer can handle.
 * - "markdown": text document — app renders it, comments highlight inline.
 * - "html"/"pdf": visual documents — rendered with full fidelity, comments are
 *   drawn on a non-invasive overlay so the original layout is never mutated.
 */
export type ContentType = "markdown" | "html" | "pdf";

export function isVisualType(t: ContentType): boolean {
  return t === "html" || t === "pdf";
}

/** Asset (image/css/font) accompanying an HTML document opened from a folder. */
export type AssetMap = Record<string, Blob>;

export interface ReviewDoc {
  id: string;
  title: string;
  /** How `sourceText`/`sourceBlob` is rendered before anchoring. */
  contentType: ContentType;
  /** Text source (markdown, html). Empty for binary formats. */
  sourceText: string;
  /** Binary source (pdf). Stored natively by IndexedDB. */
  sourceBlob?: Blob;
  /**
   * Relative-path → file map for HTML opened as a folder, so `<img src="./a.png">`
   * resolves offline and after reload. Empty/absent for single-file documents.
   */
  assets?: AssetMap;
  /**
   * Run the HTML document's own JavaScript (default false).
   *
   * Off, the document is inert: safe for anything, but a JS-rendered project
   * (React/Vue build output) shows an empty shell. On, the framed document is
   * same-origin AND scripted, which means it can reach this app's storage — so
   * it is strictly opt-in, per document, and only sane for your own projects.
   */
  allowScripts?: boolean;
  /** Fingerprint of the source, bytes and assets included — identifies a version. */
  sourceHash: string;
  rounds: Round[];
  activeRound: string;
  comments: Comment[];
  createdAt: number;
  updatedAt: number;
}

/**
 * Shape written by review.json export / read by import (T-16).
 * Binary sources and assets are intentionally excluded — the review travels as
 * comments + anchors; the original file stays with the user (and with agents,
 * the anchors' exact/prefix/suffix are what matter).
 */
export interface ReviewExport {
  format: "markreview";
  version: 1;
  doc: ReviewDoc;
}
