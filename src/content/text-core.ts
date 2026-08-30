import { hash } from "../util/hash.ts";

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
 * Assign a stable, unique data-block-id to every top-level block in `container`.
 * Same content → same ids on every re-render (T-2): the id is a content hash of
 * the block, with an ordinal suffix only on collisions.
 */
export function assignBlockIds(container: HTMLElement): void {
  const seen = new Map<string, number>();
  for (const el of Array.from(container.children) as HTMLElement[]) {
    const root = textRoot(el) ?? el;
    const base = hash(`${el.tagName}:${(root.textContent ?? "").trim()}`);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    el.dataset.blockId = count === 0 ? base : `${base}-${count}`;
  }
}

export function findBlock(container: HTMLElement, blockId: string): HTMLElement | null {
  return container.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`);
}
