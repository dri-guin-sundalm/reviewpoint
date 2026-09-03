import { toCanvas } from "html-to-image";
import type { ReviewDoc } from "../types.ts";
import type { SurfacePage, SurfaceSelection, VisualSurface } from "./surface.ts";
import { pointToOffset, rangeFromOffsets } from "../util/offsets.ts";
import { el } from "../ui/dom.ts";
import { nearestText } from "./nearest-text.ts";
import { ensureAssetServer, publishDoc, unpublishDoc } from "./asset-server.ts";
import { finalizeCapture } from "./screenshot.ts";

/**
 * Renders an HTML document exactly as authored — its own CSS, layout, fonts and
 * images — inside a sandboxed iframe.
 *
 * `allow-same-origin` keeps contentDocument readable so we can anchor into the
 * document; `allow-scripts` is added only when the document opted in, since the
 * two together remove the sandbox's isolation.
 *
 * Multi-file projects are served through a service worker at a real same-origin
 * URL (see asset-server.ts). Real URLs are what make absolute paths, ES module
 * import chains and `url()` inside CSS resolve — srcdoc + blob rewriting cannot
 * do any of those, and is kept only as a fallback where no worker is available
 * (Android WebView on file://, insecure contexts).
 */
export class HtmlSurface implements VisualSurface {
  private frame: HTMLIFrameElement | null = null;
  private page: SurfacePage | null = null;
  private listeners = new Set<() => void>();
  private selListeners = new Set<() => void>();
  private objectUrls: string[] = [];
  private ro: ResizeObserver | null = null;
  private scale = 1;
  private publishedRoot: string | null = null;

  async mount(host: HTMLElement, doc: ReviewDoc): Promise<void> {
    const frame = el("iframe", { class: "ml-html-frame" });
    const sandbox = ["allow-same-origin"];
    if (doc.allowScripts) sandbox.push("allow-scripts");
    frame.setAttribute("sandbox", sandbox.join(" "));
    // No referrerpolicy override: the asset worker uses the referrer of a
    // subresource request to tell which document's files it belongs to.

    const served = await this.serveViaWorker(doc);
    if (served) {
      this.publishedRoot = served.root;
      frame.src = served.entryUrl;
    } else {
      frame.srcdoc = await this.inlineAssets(doc);
    }
    host.append(frame);
    this.frame = frame;

    await new Promise<void>((resolve) => {
      frame.addEventListener("load", () => resolve(), { once: true });
    });

    const idoc = frame.contentDocument;
    if (!idoc?.body) throw new Error("HTML 문서를 읽지 못했습니다.");

    this.syncHeight();
    // Late-loading images/fonts change layout → re-measure and repaint.
    this.ro = new ResizeObserver(() => {
      this.syncHeight();
      this.emit();
    });
    this.ro.observe(idoc.body);
    idoc.addEventListener("selectionchange", () => {
      for (const fn of this.selListeners) fn();
    });

    const body = idoc.body;
    this.page = {
      index: 0,
      textRoot: body,
      text: () => body.textContent ?? "",
      rect: () => this.toParent(body.getBoundingClientRect()),
      rectsFor: (start, end) => {
        const range = rangeFromOffsets(body, start, end);
        if (!range) return [];
        return Array.from(range.getClientRects()).map((r) => this.toParent(r));
      },
    };
  }

  destroy(): void {
    this.ro?.disconnect();
    this.ro = null;
    this.frame?.remove();
    this.frame = null;
    this.page = null;
    this.listeners.clear();
    this.selListeners.clear();
    for (const u of this.objectUrls) URL.revokeObjectURL(u);
    this.objectUrls = [];
    if (this.publishedRoot) {
      void unpublishDoc(this.publishedRoot);
      this.publishedRoot = null;
    }
  }

  pages(): SurfacePage[] {
    return this.page ? [this.page] : [];
  }

  pageAt(clientX: number, clientY: number): SurfacePage | null {
    if (!this.page || !this.frame) return null;
    const r = this.frame.getBoundingClientRect();
    const inside =
      clientX >= r.x && clientX <= r.x + r.width && clientY >= r.y && clientY <= r.y + r.height;
    return inside ? this.page : null;
  }

  textAt(clientX: number, clientY: number): string {
    const idoc = this.frame?.contentDocument;
    const r = this.frame?.getBoundingClientRect();
    if (!idoc || !r) return "";
    // elementFromPoint takes iframe-local coordinates.
    const x = clientX - r.x;
    const y = clientY - r.y;
    const target = idoc.elementFromPoint(x, y);
    const t = (target?.textContent ?? "").replace(/\s+/g, " ").trim();
    if (t) return t.length > 80 ? `${t.slice(0, 80)}…` : t;
    // Landed on a figure or empty area — use the nearest text instead.
    return nearestText(idoc.body.querySelectorAll("p, li, h1, h2, h3, h4, td, th, figcaption, span"), x, y);
  }

  selection(): SurfaceSelection | null {
    const win = this.frame?.contentWindow;
    if (!win || !this.page) return null;
    const sel = win.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const body = this.page.textRoot;
    if (!body.contains(range.startContainer) || !body.contains(range.endContainer)) return null;

    let start = pointToOffset(body, range.startContainer, range.startOffset);
    let end = pointToOffset(body, range.endContainer, range.endOffset);
    if (end < start) [start, end] = [end, start];
    if (end <= start) return null;
    return { page: this.page, start, end, text: sel.toString() };
  }

  clearSelection(): void {
    this.frame?.contentWindow?.getSelection()?.removeAllRanges();
  }

  onGeometryChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onSelectionChange(fn: () => void): () => void {
    this.selListeners.add(fn);
    return () => this.selListeners.delete(fn);
  }

  zoom(): number {
    return this.scale;
  }

  async setZoom(scale: number): Promise<void> {
    this.scale = Math.min(2.5, Math.max(0.5, scale));
    const idoc = this.frame?.contentDocument;
    if (idoc?.documentElement) {
      idoc.documentElement.style.zoom = String(this.scale);
      this.syncHeight();
    }
    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /**
   * Rasterize the iframe body and crop to `rect`. There is no native DOM→canvas
   * API, so this uses html-to-image (SVG foreignObject technique) — it can fail
   * on exotic CSS or cross-origin images, so any failure yields null rather than
   * blocking comment creation.
   */
  async captureRect(rect: DOMRect): Promise<Blob | null> {
    const idoc = this.frame?.contentDocument;
    const frameRect = this.frame?.getBoundingClientRect();
    if (!idoc?.body || !frameRect) return null;
    try {
      // pixelRatio 1 keeps output pixels == CSS px, matching frameRect's units
      // (rect() elsewhere in this surface never accounts for iframe-internal
      // scroll either — the iframe is kept sized to its full content, so body
      // has none).
      const full = await toCanvas(idoc.body, {
        pixelRatio: 1,
        width: idoc.body.scrollWidth,
        height: idoc.body.scrollHeight,
        skipFonts: true,
      });
      const sx = Math.max(0, rect.x - frameRect.x);
      const sy = Math.max(0, rect.y - frameRect.y);
      const sw = Math.min(full.width - sx, rect.width);
      const sh = Math.min(full.height - sy, rect.height);
      if (sw <= 0 || sh <= 0) return null;

      const crop = document.createElement("canvas");
      crop.width = sw;
      crop.height = sh;
      const ctx = crop.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);
      return finalizeCapture(crop);
    } catch {
      return null;
    }
  }

  /** iframe-viewport rect → parent-viewport rect. */
  private toParent(r: DOMRect): DOMRect {
    const f = this.frame?.getBoundingClientRect();
    if (!f) return r;
    return new DOMRect(r.x + f.x, r.y + f.y, r.width, r.height);
  }

  /** Grow the iframe to its content so the page never scrolls inside itself. */
  private syncHeight(): void {
    const idoc = this.frame?.contentDocument;
    if (!idoc || !this.frame) return;
    const h = Math.max(idoc.documentElement?.scrollHeight ?? 0, idoc.body?.scrollHeight ?? 0);
    if (h > 0) this.frame.style.height = `${h}px`;
  }

  /**
   * Publish the document through the asset worker and return the URL to load, or
   * null when no worker is available (caller falls back to srcdoc).
   */
  private async serveViaWorker(doc: ReviewDoc): Promise<{ entryUrl: string; root: string } | null> {
    if (!(await ensureAssetServer())) return null;
    try {
      return await publishDoc(doc.id, doc.sourceText, "index.html", doc.assets);
    } catch {
      return null;
    }
  }

  /**
   * Fallback only. srcdoc has no base URL, so `<img src="./chart.png">` cannot
   * resolve; rewrite what we can to blob: URLs. Note this cannot fix references
   * *inside* CSS files or module import chains — that is why the worker path
   * above is preferred whenever it is available.
   */
  private async inlineAssets(doc: ReviewDoc): Promise<string> {
    const assets = doc.assets;
    if (!assets || Object.keys(assets).length === 0) return doc.sourceText;

    const urlFor = new Map<string, string>();
    for (const [path, blob] of Object.entries(assets)) {
      const u = URL.createObjectURL(blob);
      this.objectUrls.push(u);
      urlFor.set(normalizePath(path), u);
    }

    // Rewrite src/href attribute values that point at a file we hold.
    return doc.sourceText.replace(
      /\b(src|href)\s*=\s*(["'])(.*?)\2/gi,
      (whole, attr: string, quote: string, value: string) => {
        const key = normalizePath(value.split("#")[0].split("?")[0]);
        const hit = urlFor.get(key);
        return hit ? `${attr}=${quote}${hit}${quote}` : whole;
      },
    );
  }
}

/** Normalize a relative path for matching: strip ./ and leading slashes. */
function normalizePath(p: string): string {
  return decodeURI(p.trim()).replace(/^\.?\//, "").replace(/^\/+/, "");
}
