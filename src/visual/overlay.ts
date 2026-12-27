import type { Comment } from "../types.ts";
import { el } from "../ui/dom.ts";

/**
 * Draws review marks *above* a visual document without touching it.
 *
 * Text documents wrap matches in <mark>, which is fine when we own the markup.
 * A visual document must keep its own DOM byte-for-byte: injecting elements
 * would break CSS selectors (`p > b:first-child`), reflow layout, and is simply
 * impossible on a PDF canvas. So highlights here are absolutely-positioned boxes
 * derived from Range geometry, and pins are boxes at normalized coordinates.
 *
 * Coordinates are relative to `canvas` — the positioned element that holds the
 * rendered pages — so scrolling and zooming need no extra bookkeeping.
 */
export class Overlay {
  private layer: HTMLElement;
  private canvas: HTMLElement;
  /** Painted highlight boxes, kept for click hit-testing. */
  private hits: { commentId: string; rect: DOMRect }[] = [];

  constructor(canvas: HTMLElement) {
    this.canvas = canvas;
    // pointer-events:none so text selection and scrolling pass straight through;
    // pins re-enable pointer events on themselves.
    this.layer = el("div", { class: "ml-ov" });
    canvas.append(this.layer);
  }

  destroy(): void {
    this.layer.remove();
  }

  clear(): void {
    this.layer.replaceChildren();
    this.hits = [];
  }

  /** Paint a comment's highlight boxes from client-space rects. */
  paintHighlight(c: Comment, rects: DOMRect[], selected: boolean): void {
    const base = this.canvas.getBoundingClientRect();
    for (const r of rects) {
      if (r.width === 0 && r.height === 0) continue;
      const box = el("div", {
        class: this.markClass("ml-ov-hl", c, selected),
        dataset: { commentId: c.id, ref: c.ref, round: c.round },
      });
      box.style.left = `${r.x - base.x}px`;
      box.style.top = `${r.y - base.y}px`;
      box.style.width = `${r.width}px`;
      box.style.height = `${r.height}px`;
      this.layer.append(box);
      this.hits.push({ commentId: c.id, rect: r });
    }
  }

  /**
   * Paint a positional pin. `pageBox` is the page's client rect; the pin sits at
   * the anchor's normalized position within it.
   */
  paintPin(c: Comment, pageBox: DOMRect, xPct: number, yPct: number, selected: boolean): void {
    const base = this.canvas.getBoundingClientRect();
    const x = pageBox.x - base.x + pageBox.width * xPct;
    const y = pageBox.y - base.y + pageBox.height * yPct;
    const pin = el("button", {
      class: this.markClass("ml-ov-pin", c, selected),
      textContent: c.ref,
      title: c.body || "(내용 없음)",
      dataset: { commentId: c.id, ref: c.ref, round: c.round },
    });
    pin.style.left = `${x}px`;
    pin.style.top = `${y}px`;
    this.layer.append(pin);
  }

  private markClass(base: string, c: Comment, selected: boolean): string {
    const cls = [base];
    if (c.status === "resolved") cls.push(`${base}--resolved`);
    if (c.uncertain) cls.push(`${base}--uncertain`);
    if (selected) cls.push(`${base}--sel`);
    return cls.join(" ");
  }

  /**
   * Comment id whose highlight covers a client point. Highlights are not
   * clickable themselves (that would block text selection), so the controller
   * hit-tests clicks through here instead.
   */
  hitTest(clientX: number, clientY: number): string | null {
    // Later paints sit on top; walk backwards so the topmost wins.
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const { rect, commentId } = this.hits[i];
      if (
        clientX >= rect.x &&
        clientX <= rect.x + rect.width &&
        clientY >= rect.y &&
        clientY <= rect.y + rect.height
      ) {
        return commentId;
      }
    }
    return null;
  }

  /** Briefly emphasize a comment's marks and scroll them into view. */
  flash(commentId: string): void {
    const marks = this.layer.querySelectorAll<HTMLElement>(
      `[data-comment-id="${CSS.escape(commentId)}"]`,
    );
    if (marks.length === 0) return;
    marks[0].scrollIntoView({ behavior: "smooth", block: "center" });
    marks.forEach((m) => {
      m.classList.add("ml-ov--flash");
      setTimeout(() => m.classList.remove("ml-ov--flash"), 1200);
    });
  }
}
