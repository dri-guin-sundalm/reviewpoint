import type { Comment } from "../types.ts";
import { isQuoteAnchor } from "../types.ts";
import { QuoteIndex } from "../anchor/quote-match.ts";
import { trackQuote } from "../anchor/reanchor.ts";
import { textBlocks } from "../content/text-core.ts";
import { highlightOffsets } from "../util/offsets.ts";

export interface ApplyResult {
  orphaned: Comment[];
}

/**
 * Re-apply every comment's highlight to the freshly rendered `container`.
 * Mutates each comment's `orphaned`/`uncertain` flags. Open comments draw before resolved
 * ones so an open highlight wins the visible color when ranges overlap.
 */
export function applyHighlights(container: HTMLElement, comments: Comment[]): ApplyResult {
  const orphaned: Comment[] = [];
  const ordered = [...comments].sort((a, b) =>
    a.status === b.status ? 0 : a.status === "resolved" ? -1 : 1,
  );

  const blocks = textBlocks(container);
  const index = new QuoteIndex(blocks);
  for (const c of ordered) {
    // Point anchors belong to visual documents and have no place in a text one.
    const hit = isQuoteAnchor(c.anchor) ? trackQuote(index, c, c.anchor) : null;
    if (!hit || !isQuoteAnchor(c.anchor)) {
      c.orphaned = true;
      c.uncertain = false;
      orphaned.push(c);
      continue;
    }
    const cls = ["ml-hl"];
    if (c.status === "resolved") cls.push("ml-hl--resolved");
    if (c.uncertain) cls.push("ml-hl--uncertain");
    const type = c.anchor.type;
    if (type === "block") cls.push("ml-hl--block");
    if (type === "code-line" || type === "code-inline") cls.push("ml-hl--code");
    highlightOffsets(blocks[hit.unit].root, hit.start, hit.end, cls.join(" "), {
      commentId: c.id,
      ref: c.ref,
      round: c.round,
      status: c.status,
    });
  }
  return { orphaned };
}

/** Briefly emphasize the highlight(s) for a comment (sidebar → document jump). */
export function flashHighlight(container: HTMLElement, commentId: string): void {
  const marks = container.querySelectorAll<HTMLElement>(`mark[data-comment-id="${CSS.escape(commentId)}"]`);
  if (marks.length === 0) return;
  marks[0].scrollIntoView({ behavior: "smooth", block: "center" });
  marks.forEach((m) => {
    m.classList.add("ml-hl--flash");
    setTimeout(() => m.classList.remove("ml-hl--flash"), 1200);
  });
}
