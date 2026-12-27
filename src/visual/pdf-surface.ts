import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";
import type { ReviewDoc } from "../types.ts";
import type { SurfacePage, SurfaceSelection, VisualSurface } from "./surface.ts";
import { pointToOffset, rangeFromOffsets } from "../util/offsets.ts";
import { el } from "../ui/dom.ts";
import { nearestText } from "./nearest-text.ts";
import { finalizeCapture } from "./screenshot.ts";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Renders a PDF page-by-page: a canvas for the visual (exactly as the PDF looks)
 * plus pdf.js's TextLayer — transparent, correctly-positioned real DOM text on
 * top. That text layer is what browsers' own PDF viewers use for select/copy,
 * and it is why the same text-quote anchoring used for markdown works here.
 *
 * Pages with no text layer (scanned images) simply yield no selectable text;
 * positional pins remain available for those.
 */
export class PdfSurface implements VisualSurface {
  private pdf: PDFDocumentProxy | null = null;
  private loadingTask: PDFDocumentLoadingTask | null = null;
  private host: HTMLElement | null = null;
  private pageList: SurfacePage[] = [];
  /** Rendered canvas per page index, kept for captureRect (already-drawn pixels). */
  private pageCanvases = new Map<number, HTMLCanvasElement>();
  private listeners = new Set<() => void>();
  private scale = 1.2;
  private rendering: Promise<void> | null = null;

  async mount(host: HTMLElement, doc: ReviewDoc): Promise<void> {
    if (!doc.sourceBlob) throw new Error("PDF 원본이 없습니다. 상단 '원문 교체'로 원본 PDF를 지정하면 코멘트와 함께 열립니다.");
    this.host = host;
    const data = new Uint8Array(await doc.sourceBlob.arrayBuffer());
    this.loadingTask = pdfjs.getDocument({ data });
    this.pdf = await this.loadingTask.promise;
    await this.renderAll();
  }

  destroy(): void {
    this.listeners.clear();
    this.pageList = [];
    this.pageCanvases.clear();
    void this.loadingTask?.destroy();
    this.loadingTask = null;
    this.pdf = null;
    if (this.host) this.host.replaceChildren();
    this.host = null;
  }

  pages(): SurfacePage[] {
    return this.pageList;
  }

  pageAt(clientX: number, clientY: number): SurfacePage | null {
    for (const p of this.pageList) {
      const r = p.rect();
      if (clientX >= r.x && clientX <= r.x + r.width && clientY >= r.y && clientY <= r.y + r.height) {
        return p;
      }
    }
    return null;
  }

  textAt(clientX: number, clientY: number): string {
    const direct = document.elementFromPoint(clientX, clientY)?.closest(".ml-pdf-text span");
    if (direct) {
      const t = (direct.textContent ?? "").replace(/\s+/g, " ").trim();
      if (t) return t.length > 80 ? `${t.slice(0, 80)}…` : t;
    }
    // Pins usually land on a figure or margin — fall back to the nearest text
    // on that page so the comment still carries a locator.
    const page = this.pageAt(clientX, clientY);
    if (!page) return "";
    return nearestText(page.textRoot.querySelectorAll("span"), clientX, clientY);
  }

  selection(): SurfaceSelection | null {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const page = this.pageList.find((p) => p.textRoot.contains(range.commonAncestorContainer));
    if (!page) return null;

    let start = pointToOffset(page.textRoot, range.startContainer, range.startOffset);
    let end = pointToOffset(page.textRoot, range.endContainer, range.endOffset);
    if (end < start) [start, end] = [end, start];
    if (end <= start) return null;
    return { page, start, end, text: sel.toString() };
  }

  clearSelection(): void {
    window.getSelection()?.removeAllRanges();
  }

  onGeometryChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onSelectionChange(fn: () => void): () => void {
    document.addEventListener("selectionchange", fn);
    return () => document.removeEventListener("selectionchange", fn);
  }

  zoom(): number {
    return this.scale;
  }

  async setZoom(scale: number): Promise<void> {
    const next = Math.min(3, Math.max(0.5, Number(scale.toFixed(2))));
    if (next === this.scale) return;
    this.scale = next;
    await this.renderAll();
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  private async renderAll(): Promise<void> {
    // Zoom clicks can outpace rendering; serialize so pages never interleave.
    const run = async () => {
      const pdf = this.pdf;
      const host = this.host;
      if (!pdf || !host) return;
      host.replaceChildren();
      // Published only once complete: comments must never be resolved against a
      // document that is still missing pages.
      this.pageList = [];
      const pages: SurfacePage[] = [];
      this.pageCanvases.clear();

      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const viewport = page.getViewport({ scale: this.scale });

        const box = el("div", { class: "ml-pdf-page", dataset: { page: String(n) } });
        box.style.width = `${viewport.width}px`;
        box.style.height = `${viewport.height}px`;

        const canvas = el("canvas", { class: "ml-pdf-canvas" });
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        const ctx = canvas.getContext("2d")!;
        ctx.scale(dpr, dpr);

        const textDiv = el("div", { class: "ml-pdf-text" });
        // pdf.js positions the text spans from these CSS variables (v6 reads
        // --total-scale-factor; older builds read --scale-factor).
        textDiv.style.setProperty("--scale-factor", String(this.scale));
        textDiv.style.setProperty("--total-scale-factor", String(this.scale));
        textDiv.style.width = `${viewport.width}px`;
        textDiv.style.height = `${viewport.height}px`;

        box.append(canvas, textDiv);
        host.append(el("div", { class: "ml-pdf-pagewrap" }, [
          el("div", { class: "ml-pdf-pageno" }, [`p.${n}`]),
          box,
        ]));

        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        const textLayer = new pdfjs.TextLayer({
          textContentSource: await page.getTextContent(),
          container: textDiv,
          viewport,
        });
        await textLayer.render();
        this.pageCanvases.set(n, canvas);

        pages.push({
          index: n,
          textRoot: textDiv,
          text: () => textDiv.textContent ?? "",
          // The text layer lives in the parent document, so its rects need no
          // translation — unlike the iframe-based HTML surface.
          rect: () => box.getBoundingClientRect(),
          rectsFor: (start, end) => {
            const range = rangeFromOffsets(textDiv, start, end);
            return range ? Array.from(range.getClientRects()) : [];
          },
        });
      }
      this.pageList = pages;
      this.emit();
    };

    this.rendering = (this.rendering ?? Promise.resolve()).then(run, run);
    return this.rendering;
  }

  /**
   * Crop the already-rendered page canvas for `rect`. Cheap and exact — no
   * re-rendering needed, since PDF pages are canvas-drawn already.
   */
  async captureRect(rect: DOMRect): Promise<Blob | null> {
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const page = this.pageAt(center.x, center.y) ?? this.pageAt(rect.x, rect.y);
    if (!page) return null;
    const canvas = this.pageCanvases.get(page.index);
    if (!canvas) return null;

    const pageRect = page.rect();
    // canvas pixel size is devicePixelRatio-scaled vs its displayed CSS size.
    const scaleX = canvas.width / pageRect.width;
    const scaleY = canvas.height / pageRect.height;
    const sx = Math.max(0, (rect.x - pageRect.x) * scaleX);
    const sy = Math.max(0, (rect.y - pageRect.y) * scaleY);
    const sw = Math.min(canvas.width - sx, rect.width * scaleX);
    const sh = Math.min(canvas.height - sy, rect.height * scaleY);
    if (sw <= 0 || sh <= 0) return null;

    const crop = document.createElement("canvas");
    crop.width = sw;
    crop.height = sh;
    const ctx = crop.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return finalizeCapture(crop);
  }
}
