import type { ReviewDoc } from "../types.ts";

/**
 * A visual document rendered with full fidelity (html in an iframe, pdf on
 * canvas). The review layer never mutates the rendered content — it reads
 * geometry from the surface and paints on an overlay above it.
 *
 * Both surfaces expose the same shape, so the controller, overlay, anchoring and
 * ledger are written once and work for either format.
 */
export interface VisualSurface {
  /** Render into `host`. Resolves once pages are laid out and measurable. */
  mount(host: HTMLElement, doc: ReviewDoc): Promise<void>;

  /** Release object URLs, workers, listeners. */
  destroy(): void;

  /** Pages in document order. html has exactly one page (index 0). */
  pages(): SurfacePage[];

  /** The page containing a client point, or null when outside any page. */
  pageAt(clientX: number, clientY: number): SurfacePage | null;

  /**
   * Text sitting at a client point — used as `near` context when dropping a pin
   * so even a positional comment carries a human/agent-readable locator.
   */
  textAt(clientX: number, clientY: number): string;

  /** Live selection inside the surface, normalized to the owning page. */
  selection(): SurfaceSelection | null;

  /** Clear any selection inside the surface. */
  clearSelection(): void;

  /**
   * Notify when the selection inside the surface changes. HTML selections live
   * in the iframe's document, so the parent's `selectionchange` never sees them —
   * each surface wires whichever document actually owns its text.
   */
  onSelectionChange(fn: () => void): () => void;

  /**
   * Notify the host when geometry changes (load, zoom, resize, reflow) so the
   * overlay can repaint. Returns an unsubscribe function.
   */
  onGeometryChange(fn: () => void): () => void;

  /** Current zoom factor and setter; surfaces without zoom may ignore it. */
  zoom(): number;
  setZoom(scale: number): Promise<void>;

  /**
   * Crop the current render to `rect` (parent viewport coordinates, already
   * padded by the caller) and return a small compressed image — the visual
   * grounding a text quote alone can't give (layout, color, what an image
   * actually showed). Best-effort: returns null rather than throwing when
   * capture isn't possible, so it never blocks comment creation.
   */
  captureRect(rect: DOMRect): Promise<Blob | null>;
}

/**
 * All geometry a page exposes is in PARENT viewport coordinates. That matters:
 * an HTML surface measures inside an iframe whose rects are relative to the
 * iframe's own viewport, so the surface — not its callers — owns the offset math.
 */
export interface SurfacePage {
  /** html → 0, pdf → 1-based page number. */
  index: number;
  /** Page box in parent viewport coordinates; defines 0..1 pin coordinates. */
  rect(): DOMRect;
  /** Root to run text anchoring against (iframe body, or a page's text layer). */
  textRoot: HTMLElement;
  /** Full text of this page, used by the quote matcher. */
  text(): string;
  /** Rects covering a text span, in parent viewport coordinates. */
  rectsFor(start: number, end: number): DOMRect[];
}

export interface SurfaceSelection {
  page: SurfacePage;
  /** Char offsets within `page.text()`. */
  start: number;
  end: number;
  text: string;
}

/** Rect in viewport (client) coordinates. */
export interface ClientRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
