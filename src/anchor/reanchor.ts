import type { Comment, QuoteAnchor } from "../types.ts";
import type { QuoteIndex, UnitHit } from "./quote-match.ts";

/**
 * Locate a quote comment in the current document and record the outcome on it.
 * Shared by text and visual documents, which differ only in what a unit is.
 *
 * Point anchors have no text to search for and are placed by the visual
 * controller instead.
 */
export function trackQuote(index: QuoteIndex, c: Comment, anchor: QuoteAnchor): UnitHit | null {
  const hit = index.find(anchor);
  c.orphaned = !hit;
  c.uncertain = hit?.uncertain ?? false;
  if (hit && !hit.uncertain) backfill(index, anchor, hit);
  return hit;
}

/**
 * Anchors saved by earlier versions lack the copy count, and block anchors lack
 * context. While the document still matches them beyond doubt, fill those in, so
 * existing comments survive the next revision as well as new ones do.
 */
function backfill(index: QuoteIndex, anchor: QuoteAnchor, hit: UnitHit): void {
  if (anchor.occurrences !== undefined) return;
  const now = index.describe(hit.unit, hit.start, hit.end, anchor.type);
  anchor.occurrences = now.occurrences;
  anchor.lookalikes = now.lookalikes;
  if (anchor.type === "block" && !anchor.prefix && !anchor.suffix) {
    anchor.prefix = now.prefix;
    anchor.suffix = now.suffix;
  }
}
