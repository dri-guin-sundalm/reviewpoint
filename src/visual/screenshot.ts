// Shared finishing step for comment screenshots: both surfaces produce a raw
// crop canvas, and this downsizes + compresses it so review.json / .review.md
// stay small even when a review has many commented images.

const MAX_WIDTH = 480;
const JPEG_QUALITY = 0.72;

/** Padding added around a target rect so the capture shows surrounding context. */
export const CAPTURE_PADDING = { x: 40, y: 60 };

/** Expand `rect` by the capture padding, clamped to `bounds` (a page's own rect). */
export function padRect(rect: DOMRect, bounds: DOMRect): DOMRect {
  const x = Math.max(bounds.x, rect.x - CAPTURE_PADDING.x);
  const y = Math.max(bounds.y, rect.y - CAPTURE_PADDING.y);
  const right = Math.min(bounds.x + bounds.width, rect.x + rect.width + CAPTURE_PADDING.x);
  const bottom = Math.min(bounds.y + bounds.height, rect.y + rect.height + CAPTURE_PADDING.y);
  return new DOMRect(x, y, Math.max(1, right - x), Math.max(1, bottom - y));
}

/** A small fixed-size rect centered on a point (for pins, which have no natural extent). */
export function rectAroundPoint(x: number, y: number, bounds: DOMRect): DOMRect {
  const w = 220;
  const h = 140;
  return padRect(new DOMRect(x - w / 2, y - h / 2, w, h), bounds);
}

/** Downscale + JPEG-compress a raw capture canvas into the final stored Blob. */
export function finalizeCapture(source: HTMLCanvasElement): Promise<Blob | null> {
  let canvas = source;
  if (source.width > MAX_WIDTH) {
    const scale = MAX_WIDTH / source.width;
    const out = document.createElement("canvas");
    out.width = MAX_WIDTH;
    out.height = Math.round(source.height * scale);
    const ctx = out.getContext("2d");
    if (ctx) {
      ctx.drawImage(source, 0, 0, out.width, out.height);
      canvas = out;
    }
  }
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", JPEG_QUALITY));
}
