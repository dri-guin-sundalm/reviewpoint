import type { Anchor, QuoteAnchor } from "../types.ts";
import { textRoot, isCodeBlock } from "../content/text-core.ts";
import { pointToOffset, quoteContext } from "../util/offsets.ts";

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
  block: HTMLElement;
}

/** Build an inline (text or code) anchor from a live DOM selection range. */
export function anchorFromSelection(range: Range): CreatedAnchor | null {
  const block = blockOf(range.commonAncestorContainer);
  if (!block || range.collapsed) return null;
  const root = textRoot(block) ?? block;
  // Selection must be inside this block's text root (not the code gutter, etc.).
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;

  const blockText = root.textContent ?? "";
  let start = pointToOffset(root, range.startContainer, range.startOffset);
  let end = pointToOffset(root, range.endContainer, range.endOffset);
  if (end < start) [start, end] = [end, start];
  if (end <= start) return null;

  const { exact, prefix, suffix } = quoteContext(blockText, start, end);
  const code = isCodeBlock(block);
  const anchor: QuoteAnchor = {
    kind: "quote",
    type: code ? "code-inline" : "inline",
    blockId: block.dataset.blockId!,
    exact,
    prefix,
    suffix,
    startOffset: start,
    endOffset: end,
  };
  if (code) {
    anchor.codeStartLine = lineAt(blockText, start);
    anchor.codeEndLine = lineAt(blockText, end - 1);
  }
  return { anchor, block, quote: exact };
}

/** Build a whole-block anchor (block-level comment, T-4). */
export function anchorForBlock(block: HTMLElement): CreatedAnchor {
  const root = textRoot(block) ?? block;
  const blockText = root.textContent ?? "";
  const anchor: QuoteAnchor = {
    kind: "quote",
    type: "block",
    blockId: block.dataset.blockId!,
    exact: blockText,
    prefix: "",
    suffix: "",
    startOffset: 0,
    endOffset: blockText.length,
  };
  return { anchor, block, quote: blockText };
}

/** Build a code-line anchor for a 1-based line number (gutter click, T-5). */
export function anchorForCodeLine(block: HTMLElement, line: number): CreatedAnchor | null {
  const root = textRoot(block);
  if (!root) return null;
  const blockText = root.textContent ?? "";
  const lines = blockText.split("\n");
  if (line < 1 || line > lines.length) return null;
  let start = 0;
  for (let i = 0; i < line - 1; i++) start += lines[i].length + 1; // +1 per newline
  const end = start + lines[line - 1].length;
  const { exact, prefix, suffix } = quoteContext(blockText, start, end);
  const anchor: QuoteAnchor = {
    kind: "quote",
    type: "code-line",
    blockId: block.dataset.blockId!,
    exact,
    prefix,
    suffix,
    startOffset: start,
    endOffset: end,
    codeStartLine: line,
    codeEndLine: line,
  };
  return { anchor, block, quote: exact };
}

/** 1-based line number containing char offset `pos` within code text. */
function lineAt(text: string, pos: number): number {
  let line = 1;
  for (let i = 0; i < pos && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}
