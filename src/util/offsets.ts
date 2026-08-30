// ── DOM text-offset machinery ───────────────────────────────────────────────
// All anchoring/highlighting works in terms of character offsets within a
// block's textContent. These helpers convert between DOM Selection points and
// those offsets, and apply highlight wrappers across text-node boundaries
// without disturbing inline elements (e.g. highlight.js code-token spans).

export const CONTEXT_LEN = 32;

/** Owning document of a node — lets these helpers work inside an iframe too. */
function docOf(node: Node): Document {
  return node.ownerDocument ?? document;
}

function textNodesUnder(root: Node): Text[] {
  const walker = docOf(root).createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) out.push(n as Text);
  return out;
}

/** Char offset of a DOM point (container/offset) within `block`'s text. */
export function pointToOffset(
  block: HTMLElement,
  container: Node,
  offsetInContainer: number,
): number {
  const r = docOf(block).createRange();
  r.setStart(block, 0);
  r.setEnd(container, offsetInContainer);
  return r.toString().length;
}

/** Find the text node + local offset for a global char offset within `block`. */
function locate(block: HTMLElement, target: number): { node: Text; offset: number } | null {
  const nodes = textNodesUnder(block);
  if (nodes.length === 0) return null;
  let acc = 0;
  for (const t of nodes) {
    const len = t.data.length;
    if (target <= acc + len) return { node: t, offset: target - acc };
    acc += len;
  }
  const last = nodes[nodes.length - 1];
  return { node: last, offset: last.data.length };
}

/** Build a DOM Range covering [start, end) char offsets within `block`. */
export function rangeFromOffsets(block: HTMLElement, start: number, end: number): Range | null {
  const a = locate(block, start);
  const b = locate(block, end);
  if (!a || !b) return null;
  const r = docOf(block).createRange();
  r.setStart(a.node, a.offset);
  r.setEnd(b.node, b.offset);
  return r;
}

export interface QuoteContext {
  exact: string;
  prefix: string;
  suffix: string;
}

export function quoteContext(
  blockText: string,
  start: number,
  end: number,
  ctx = CONTEXT_LEN,
): QuoteContext {
  return {
    exact: blockText.slice(start, end),
    prefix: blockText.slice(Math.max(0, start - ctx), start),
    suffix: blockText.slice(end, end + ctx),
  };
}

/**
 * Wrap the text in [start, end) within `block` in <mark> elements. Splits at
 * text-node boundaries so existing inline markup survives; returns the created
 * marks (one per spanned text node). The character offsets stay valid because
 * accumulation uses original lengths captured before any mutation.
 */
export function highlightOffsets(
  block: HTMLElement,
  start: number,
  end: number,
  className: string,
  dataset: Record<string, string>,
): HTMLElement[] {
  if (end <= start) return [];
  const created: HTMLElement[] = [];
  const nodes = textNodesUnder(block);
  let acc = 0;
  for (const t of nodes) {
    const nodeStart = acc;
    const nodeEnd = acc + t.data.length;
    acc = nodeEnd;
    const s = Math.max(start, nodeStart);
    const e = Math.min(end, nodeEnd);
    if (s >= e) continue;
    const range = docOf(block).createRange();
    range.setStart(t, s - nodeStart);
    range.setEnd(t, e - nodeStart);
    const mark = docOf(block).createElement("mark");
    mark.className = className;
    for (const [k, v] of Object.entries(dataset)) mark.dataset[k] = v;
    try {
      range.surroundContents(mark);
      created.push(mark);
    } catch {
      // Range crossed a boundary unexpectedly — skip this fragment rather than throw.
    }
  }
  return created;
}
