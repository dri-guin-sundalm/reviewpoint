import { hash } from "../util/hash.ts";
import type { TextUnit } from "../anchor/quote-match.ts";

// Format-agnostic DOM helpers shared by every text-based content adapter
// (markdown, html, …). The anchoring engine (create/reanchor/apply) builds on
// these, so any renderer that produces a DOM of top-level blocks gets anchoring
// for free — it only has to call assignBlockIds() after setting innerHTML.

/**
 * The element whose textContent an anchor is measured against. For markdown code
 * blocks that is the inner <code> (excludes the line-number gutter); for every
 * other block it is the block itself. Non-markdown content has no `.ml-codeblock`
 * wrapper, so this simply returns the block.
 */
export function textRoot(block: HTMLElement): HTMLElement {
  if (block.classList.contains("ml-codeblock")) {
    return block.querySelector("code.hljs") as HTMLElement;
  }
  return block;
}

export function isCodeBlock(block: HTMLElement): boolean {
  return block.classList.contains("ml-codeblock");
}

/**
 * Stable, unique ids for a document's top-level blocks. Same content → same ids
 * on every re-render (T-2): the id is a content hash of the block, with an
 * ordinal suffix only on collisions.
 */
export function blockIds(blocks: { tag: string; text: string }[]): string[] {
  const seen = new Map<string, number>();
  return blocks.map(({ tag, text }) => {
    const base = hash(`${tag}:${text.trim()}`);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  });
}

/** Assign a data-block-id to every top-level block in `container`. */
export function assignBlockIds(container: HTMLElement): void {
  const blocks = Array.from(container.children) as HTMLElement[];
  const ids = blockIds(
    blocks.map((el) => ({ tag: el.tagName, text: (textRoot(el) ?? el).textContent ?? "" })),
  );
  blocks.forEach((el, i) => (el.dataset.blockId = ids[i]));
}

/** A rendered block together with the text its anchors are measured against. */
export interface TextBlock extends TextUnit {
  block: HTMLElement;
  root: HTMLElement;
}

/** Every block of a rendered document, in order — the units anchors resolve in. */
export function textBlocks(container: HTMLElement): TextBlock[] {
  return (Array.from(container.children) as HTMLElement[]).map((block) => {
    const root = textRoot(block) ?? block;
    return { id: block.dataset.blockId ?? "", text: root.textContent ?? "", block, root };
  });
}

export function findBlock(container: HTMLElement, blockId: string): HTMLElement | null {
  return container.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`);
}
