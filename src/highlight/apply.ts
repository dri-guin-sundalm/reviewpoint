import type { Comment } from "../types.ts";
import { isQuoteAnchor } from "../types.ts";
import { resolveAnchor } from "../anchor/reanchor.ts";
import { highlightOffsets } from "../util/offsets.ts";

export interface ApplyResult {
  orphaned: Comment[];
}

/**
 * Re-apply every comment's highlight to the freshly rendered `container`.
 * Mutates each comment's `orphaned` flag. Open comments draw before resolved
 * ones so an open highlight wins the visible color when ranges overlap.
 */
export function applyHighlights(container: HTMLElement, comments: Comment[]): ApplyResult {
  const orphaned: Comment[] = [];
  const ordered = [...comments].sort((a, b) =>
    a.status === b.status ? 0 : a.status === "resolved" ? -1 : 1,
  );

  for (const c of ordered) {
    const hit = resolveAnchor(container, c.anchor);
    if (!hit) {
      c.orphaned = true;
      orphaned.push(c);
      continue;
    }
    c.orphaned = false;
    const cls = ["ml-hl"];
    if (c.status === "resolved") cls.push("ml-hl--resolved");
    // resolveAnchor only succeeds for quote anchors, so `type` is present here.
    const type = isQuoteAnchor(c.anchor) ? c.anchor.type : "inline";
    if (type === "block") cls.push("ml-hl--block");
    if (type === "code-line" || type === "code-inline") cls.push("ml-hl--code");
    highlightOffsets(hit.root, hit.start, hit.end, cls.join(" "), {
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
