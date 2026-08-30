import type { Anchor } from "../types.ts";
import { isQuoteAnchor } from "../types.ts";
import { textRoot, findBlock } from "../content/text-core.ts";
import { findByQuote } from "./quote-match.ts";

export interface Resolved {
  block: HTMLElement;
  root: HTMLElement;
  start: number;
  end: number;
}

/**
 * Resolve an anchor against the live DOM of a *text* document. Returns null when
 * it cannot be found (→ orphaned). Never force-attaches to a wrong location:
 * quote match fails → orphan, per T-11.
 *
 * Point anchors belong to visual documents and are resolved by the visual
 * surface instead (see src/visual/), so they never resolve here.
 */
export function resolveAnchor(container: HTMLElement, anchor: Anchor): Resolved | null {
  if (!isQuoteAnchor(anchor)) return null;
  const block = findBlock(container, anchor.blockId);

  if (block) {
    const root = textRoot(block) ?? block;
    const text = root.textContent ?? "";
    if (anchor.type === "block") {
      // Block-level comment follows block identity as long as it still exists.
      return { block, root, start: 0, end: text.length };
    }
    const hit = findByQuote(text, anchor);
    if (hit) return { block, root, ...hit };
    // Block still present but the exact text is gone → orphan (don't drift).
    return null;
  }

  // Block id changed/removed: try a document-wide quote search as a soft rescue.
  if (anchor.type !== "block" && anchor.exact) {
    for (const el of Array.from(container.children) as HTMLElement[]) {
      const root = textRoot(el) ?? el;
      const text = root.textContent ?? "";
      const hit = findByQuote(text, anchor);
      if (hit) return { block: el, root, ...hit };
    }
  }
  return null;
}
