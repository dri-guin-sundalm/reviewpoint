import type { Comment, PointAnchor, QuoteAnchor, ReviewDoc } from "../types.ts";
import { isPointAnchor } from "../types.ts";
import type { SurfacePage, VisualSurface } from "./surface.ts";
import { HtmlSurface } from "./html-surface.ts";
import { PdfSurface } from "./pdf-surface.ts";
import { Overlay } from "./overlay.ts";
import { findByQuote } from "../anchor/quote-match.ts";
import { quoteContext } from "../util/offsets.ts";
import { el } from "../ui/dom.ts";
import { padRect, rectAroundPoint } from "./screenshot.ts";

export interface VisualHandlers {
  /**
   * A new quote anchor was requested (text selected → 코멘트). `screenshot`
   * resolves in the background — the capture runs in parallel with whatever
   * the caller does next (typically: the user typing their comment), so it's
   * normally ready by the time the comment is actually saved.
   */
  onCreateQuote(anchor: QuoteAnchor, quote: string, screenshot: Promise<Blob | null>): void;
  /** A new positional pin was requested (pin mode → click). */
  onCreatePoint(anchor: PointAnchor, near: string, screenshot: Promise<Blob | null>): void;
  /** An existing comment's mark was activated. */
  onActivate(comment: Comment): void;
  /** Orphan set changed after a repaint. */
  onOrphanChange(orphaned: Comment[]): void;
}

/**
 * Drives review interaction over a visual document: mounts the right surface,
 * turns selections and clicks into anchors, and repaints the overlay whenever
 * geometry or the comment set changes.
 *
 * Everything here is format-agnostic — html and pdf differ only in the surface
 * they hand back, which is the point of the VisualSurface seam.
 */
export class VisualController {
  private host: HTMLElement;
  private handlers: VisualHandlers;
  private surface: VisualSurface | null = null;
  private overlay: Overlay | null = null;
  private canvas: HTMLElement | null = null;
  private comments: Comment[] = [];
  private selectedId: string | null = null;
  private pinMode = false;
  private unsubscribe: (() => void) | null = null;
  private unsubscribeSel: (() => void) | null = null;
  private toolbar: HTMLElement;
  private repaintQueued = false;

  constructor(host: HTMLElement, handlers: VisualHandlers) {
    this.host = host;
    this.handlers = handlers;
    this.toolbar = el("div", { class: "ml-seltoolbar", hidden: true }, [
      el("button", { class: "ml-btn ml-btn--primary ml-btn--sm", textContent: "💬 코멘트" }),
    ]);
    this.toolbar.addEventListener("mousedown", (e) => e.preventDefault());
    this.toolbar.addEventListener("click", () => this.commitSelection());
    document.body.append(this.toolbar);
  }

  isPinMode(): boolean {
    return this.pinMode;
  }

  setPinMode(on: boolean): void {
    this.pinMode = on;
    this.canvas?.classList.toggle("ml-visual--pin", on);
  }

  zoom(): number {
    return this.surface?.zoom() ?? 1;
  }

  async setZoom(scale: number): Promise<void> {
    await this.surface?.setZoom(scale);
    this.repaint();
  }

  /** Mount the surface for `doc` and paint its comments. */
  async mount(doc: ReviewDoc, comments: Comment[]): Promise<void> {
    this.teardown();
    this.comments = comments;

    // .ml-visual is the positioned canvas that overlay coordinates are measured
    // against. The surface renders into its OWN child: a surface may rebuild its
    // content wholesale (PdfSurface does on zoom), which would otherwise wipe the
    // overlay if they shared a parent.
    const canvas = el("div", { class: "ml-visual" });
    const content = el("div", { class: "ml-visual-content" });
    canvas.append(content);
    this.host.replaceChildren(canvas);
    this.canvas = canvas;

    const surface: VisualSurface = doc.contentType === "pdf" ? new PdfSurface() : new HtmlSurface();
    this.surface = surface;
    await surface.mount(content, doc);

    this.overlay = new Overlay(canvas);
    this.unsubscribe = surface.onGeometryChange(() => this.queueRepaint());
    this.unsubscribeSel = surface.onSelectionChange(this.onSelectionChange);

    canvas.addEventListener("click", (e) => this.onCanvasClick(e));
    window.addEventListener("resize", this.onResize);

    this.setPinMode(this.pinMode);
    this.repaint();
  }

  setComments(comments: Comment[]): void {
    this.comments = comments;
    this.repaint();
  }

  select(commentId: string | null): void {
    this.selectedId = commentId;
    this.repaint();
    if (commentId) this.overlay?.flash(commentId);
  }

  teardown(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unsubscribeSel?.();
    this.unsubscribeSel = null;
    window.removeEventListener("resize", this.onResize);
    this.overlay?.destroy();
    this.overlay = null;
    this.surface?.destroy();
    this.surface = null;
    this.canvas = null;
    this.hideToolbar();
  }

  // ── painting ────────────────────────────────────────────────────────────
  private queueRepaint(): void {
    if (this.repaintQueued) return;
    this.repaintQueued = true;
    requestAnimationFrame(() => {
      this.repaintQueued = false;
      this.repaint();
    });
  }

  private onResize = (): void => this.queueRepaint();

  /**
   * Resolve every comment against the current render and draw it. Quote anchors
   * are re-matched by context (so they survive edits and reflow); point anchors
   * are placed by their normalized coordinates.
   */
  repaint(): void {
    const overlay = this.overlay;
    const surface = this.surface;
    if (!overlay || !surface) return;
    overlay.clear();

    const orphaned: Comment[] = [];
    // Draw resolved first so an open highlight wins where they overlap.
    const ordered = [...this.comments].sort((a, b) =>
      a.status === b.status ? 0 : a.status === "resolved" ? -1 : 1,
    );

    for (const c of ordered) {
      const selected = c.id === this.selectedId;
      if (isPointAnchor(c.anchor)) {
        const page = this.pageFor(c.anchor.page);
        if (!page) {
          c.orphaned = true;
          orphaned.push(c);
          continue;
        }
        c.orphaned = false;
        overlay.paintPin(c, page.rect(), c.anchor.xPct, c.anchor.yPct, selected);
        continue;
      }

      const hit = this.resolveQuote(c.anchor);
      if (!hit) {
        c.orphaned = true;
        orphaned.push(c);
        continue;
      }
      c.orphaned = false;
      overlay.paintHighlight(c, hit.page.rectsFor(hit.start, hit.end), selected);
    }

    this.handlers.onOrphanChange(orphaned);
  }

  private pageFor(index: number): SurfacePage | null {
    return this.surface?.pages().find((p) => p.index === index) ?? null;
  }

  /**
   * Find a quote anchor in the current document: its own page first, then any
   * page (a PDF edit can shift content across pages). Failure → orphan, never a
   * forced attach — same rule as the text-document path.
   */
  private resolveQuote(
    anchor: QuoteAnchor,
  ): { page: SurfacePage; start: number; end: number } | null {
    const pages = this.surface?.pages() ?? [];
    const own = anchor.page != null ? this.pageFor(anchor.page) : null;
    const search = own ? [own, ...pages.filter((p) => p !== own)] : pages;
    for (const page of search) {
      const hit = findByQuote(page.text(), anchor);
      if (hit) return { page, ...hit };
    }
    return null;
  }

  // ── interaction ─────────────────────────────────────────────────────────
  private onSelectionChange = (): void => {
    // Defer so the browser has finalized the selection geometry.
    window.setTimeout(() => {
      const sel = this.surface?.selection();
      if (!sel) return this.hideToolbar();
      const rects = sel.page.rectsFor(sel.start, sel.end);
      if (rects.length === 0) return this.hideToolbar();
      this.showToolbar(unionRect(rects));
    }, 0);
  };

  private showToolbar(rect: DOMRect): void {
    this.toolbar.hidden = false;
    const pad = 8;
    const btnH = 44;
    // Below the selection (mobile handles/magnifier sit above it).
    let top = rect.bottom + 8;
    if (top + btnH > window.innerHeight - pad) top = Math.max(pad, rect.top - btnH);
    let left = rect.left + rect.width / 2 - 50;
    left = Math.max(pad, Math.min(left, window.innerWidth - 110));
    this.toolbar.style.top = `${top}px`;
    this.toolbar.style.left = `${left}px`;
  }

  private hideToolbar(): void {
    this.toolbar.hidden = true;
  }

  private commitSelection(): void {
    const surface = this.surface;
    const sel = surface?.selection();
    this.hideToolbar();
    if (!sel || !surface) return;
    const text = sel.page.text();
    const { exact, prefix, suffix } = quoteContext(text, sel.start, sel.end);
    const anchor: QuoteAnchor = {
      kind: "quote",
      type: "inline",
      blockId: "",
      page: sel.page.index,
      exact,
      prefix,
      suffix,
      startOffset: sel.start,
      endOffset: sel.end,
    };

    // Capture with the actual selection shape (before clearSelection wipes the
    // rects), padded so the crop shows surrounding context, not a bare sliver.
    const target = padRect(unionRect(sel.page.rectsFor(sel.start, sel.end)), sel.page.rect());
    const screenshot = surface.captureRect(target).catch(() => null);

    this.surface?.clearSelection();
    this.handlers.onCreateQuote(anchor, exact, screenshot);
  }

  private onCanvasClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;

    // A pin is a real button in the overlay — activate its comment.
    const pin = target.closest<HTMLElement>(".ml-ov-pin");
    if (pin) {
      const c = this.comments.find((x) => x.id === pin.dataset.commentId);
      if (c) this.handlers.onActivate(c);
      return;
    }

    if (this.pinMode) {
      const surface = this.surface;
      const page = surface?.pageAt(e.clientX, e.clientY);
      if (!page || !surface) return;
      const box = page.rect();
      const near = surface.textAt(e.clientX, e.clientY) ?? "";
      const anchor: PointAnchor = {
        kind: "point",
        page: page.index,
        xPct: clamp01((e.clientX - box.x) / box.width),
        yPct: clamp01((e.clientY - box.y) / box.height),
        near,
      };
      // A pin has no natural extent (it's a point), so capture a small fixed
      // box around the click instead of an empty rect.
      const target = rectAroundPoint(e.clientX, e.clientY, box);
      const screenshot = surface.captureRect(target).catch(() => null);
      this.handlers.onCreatePoint(anchor, near, screenshot);
      return;
    }

    // Highlights are non-interactive (so selection still works) — hit-test them.
    const id = this.overlay?.hitTest(e.clientX, e.clientY);
    if (id) {
      const c = this.comments.find((x) => x.id === id);
      if (c) this.handlers.onActivate(c);
    }
  }
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

/** Bounding box of several rects (a selection can wrap across lines). */
function unionRect(rects: DOMRect[]): DOMRect {
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.right));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}
