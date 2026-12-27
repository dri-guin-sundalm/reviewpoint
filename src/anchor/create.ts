import type { Anchor, AnchorType, QuoteAnchor } from "../types.ts";
import { textRoot, textBlocks, isCodeBlock } from "../content/text-core.ts";
import { pointToOffset } from "../util/offsets.ts";
import { QuoteIndex, squash } from "./quote-match.ts";

/** Nearest ancestor element carrying a data-block-id. */
export function blockOf(node: Node | null): HTMLElement | null {
  let el: HTMLElement | null =
    node instanceof HTMLElement ? node : (node?.parentElement ?? null);
  while (el && !el.dataset.blockId) el = el.parentElement;
  return el;
}

/** The minimum a new comment needs: where it points and what it pointed at. */
export interface AnchorDraft {
  anchor: Anchor;
  quote: string;
}

export interface CreatedAnchor extends AnchorDraft {
  anchor: QuoteAnchor;
  block: HTMLElement;
}

/** Anchor for the span [start, end) of `block`'s text, described in its document. */
export function anchorAt(
  block: HTMLElement,
  start: number,
  end: number,
  type: AnchorType,
): CreatedAnchor {
  const blocks = textBlocks(block.parentElement ?? block);
  const unit = blocks.findIndex((b) => b.block === block);
  const anchor: QuoteAnchor = {
    kind: "quote",
    type,
    blockId: block.dataset.blockId!,
    ...new QuoteIndex(blocks).describe(unit, start, end, type),
    startOffset: start,
    endOffset: end,
  };
  if (type === "code-inline" || type === "code-line") {
    anchor.codeStartLine = lineAt(blocks[unit].text, start);
    anchor.codeEndLine = lineAt(blocks[unit].text, end - 1);
  }
  return { anchor, block, quote: anchor.exact };
}

/** Build an inline (text or code) anchor from a live DOM selection range. */
export function anchorFromSelection(range: Range): CreatedAnchor | null {
  const block = blockOf(range.commonAncestorContainer);
  if (!block || range.collapsed) return null;
  const root = textRoot(block) ?? block;
  // Selection must be inside this block's text root (not the code gutter, etc.).
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;

  let start = pointToOffset(root, range.startContainer, range.startOffset);
  let end = pointToOffset(root, range.endContainer, range.endOffset);
  if (end < start) [start, end] = [end, start];
  // Whitespace alone can never be found again — it would be orphaned at birth.
  if (!squash((root.textContent ?? "").slice(start, end))) return null;

  return anchorAt(block, start, end, isCodeBlock(block) ? "code-inline" : "inline");
}

/** Build a whole-block anchor (block-level comment, T-4). */
export function anchorForBlock(block: HTMLElement): CreatedAnchor {
  const root = textRoot(block) ?? block;
  return anchorAt(block, 0, (root.textContent ?? "").length, "block");
}

/**
 * Build a code-line anchor for a 1-based line number (gutter click, T-5).
 * Null for a blank line: there is no text to find it by.
 */
export function anchorForCodeLine(block: HTMLElement, line: number): CreatedAnchor | null {
  const root = textRoot(block);
  if (!root) return null;
  const lines = (root.textContent ?? "").split("\n");
  if (line < 1 || line > lines.length || !squash(lines[line - 1])) return null;
  let start = 0;
  for (let i = 0; i < line - 1; i++) start += lines[i].length + 1; // +1 per newline
  return anchorAt(block, start, start + lines[line - 1].length, "code-line");
}

/** 1-based line number containing char offset `pos` within code text. */
function lineAt(text: string, pos: number): number {
  let line = 1;
  for (let i = 0; i < pos && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}
