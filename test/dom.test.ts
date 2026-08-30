import assert from "node:assert/strict";
import { test, before } from "node:test";
import { Window } from "happy-dom";

// Wire a happy-dom Window into the globals our modules read (document, NodeFilter,
// Range, HTMLElement, CSS). happy-dom v20 removed the global-registrator subpath.
const win = new Window();
const g = globalThis as unknown as Record<string, unknown>;
for (const key of [
  "window", "document", "Node", "NodeFilter", "Range", "Text", "Element", "HTMLElement",
  "DocumentFragment", "getSelection",
] as const) {
  const val = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
  if (val !== undefined) g[key] = typeof val === "function" ? (val as () => unknown).bind(win) : val;
}
g.CSS = (win as unknown as { CSS?: { escape?: (s: string) => string } }).CSS?.escape
  ? (win as unknown as { CSS: unknown }).CSS
  : { escape: (s: string) => s.replace(/["\\\]\[]/g, "\\$&") };

// Import after globals are registered (modules touch document lazily).
const { renderMarkdown } = await import("../src/content/markdown.ts");
const { findBlock } = await import("../src/content/text-core.ts");
const { anchorFromSelection } = await import("../src/anchor/create.ts");
const { applyHighlights } = await import("../src/highlight/apply.ts");
const { SEED_SOURCE } = await import("../src/store/store.ts");
import type { Comment } from "../src/types.ts";

let container: HTMLElement;
before(() => {
  container = document.createElement("article");
  document.body.appendChild(container);
});

function rangeOver(root: Node, query: string, occ = 0): Range {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  let seen = 0;
  while ((node = walker.nextNode())) {
    const data = (node as Text).data;
    let idx = data.indexOf(query);
    while (idx !== -1) {
      if (seen === occ) {
        const r = document.createRange();
        r.setStart(node, idx);
        r.setEnd(node, idx + query.length);
        return r;
      }
      seen++;
      idx = data.indexOf(query, idx + 1);
    }
  }
  throw new Error(`occurrence ${occ} of "${query}" not found`);
}

function makeComment(range: Range, round = "A", ref = "A.1"): Comment {
  const created = anchorFromSelection(range);
  assert.ok(created, "anchorFromSelection should succeed");
  return {
    id: `c-${ref}`,
    round,
    ref,
    body: "테스트 코멘트",
    status: "open",
    orphaned: false,
    anchor: created.anchor,
    quote: created.quote,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

test("T-1/T-2: render assigns stable, unique block ids and a code gutter", () => {
  renderMarkdown(container, SEED_SOURCE);
  const blocks = Array.from(container.children) as HTMLElement[];
  const ids = blocks.map((b) => b.dataset.blockId);
  assert.ok(ids.every(Boolean), "every top-level block has an id");
  assert.equal(new Set(ids).size, ids.length, "ids are unique");

  const idsAgain = (() => {
    const c2 = document.createElement("article");
    renderMarkdown(c2, SEED_SOURCE);
    return (Array.from(c2.children) as HTMLElement[]).map((b) => b.dataset.blockId);
  })();
  assert.deepEqual(ids, idsAgain, "same source → same ids (T-2)");

  const code = container.querySelector(".ml-codeblock");
  assert.ok(code, "code block rendered");
  assert.equal(code!.querySelectorAll(".ml-gutter-line").length, 5, "5 gutter lines (T-3)");
  assert.ok(code!.querySelector("code.hljs span"), "hljs tokens present (T-1)");
});

test("T-7/T-9: inline anchor on 2nd '만료 처리' highlights the second occurrence", () => {
  renderMarkdown(container, SEED_SOURCE);
  const para = [...container.querySelectorAll("p")].find((p) =>
    p.textContent?.includes("만료 처리"),
  )!;
  const range = rangeOver(para, "만료 처리", 1); // second occurrence
  const comment = makeComment(range);
  assert.equal(comment.anchor.type, "inline");
  assert.equal(comment.anchor.exact, "만료 처리");

  const { orphaned } = applyHighlights(container, [comment]);
  assert.equal(orphaned.length, 0);
  const marks = container.querySelectorAll('mark[data-comment-id="c-A.1"]');
  assert.equal(marks.length, 1);
  assert.equal(marks[0].textContent, "만료 처리");
  // It must be the SECOND occurrence: text before the mark contains one earlier "만료 처리".
  const before = para.textContent!.slice(0, para.textContent!.indexOf("만료 처리"));
  assert.ok(before.length < range.startOffset, "mark sits at the later occurrence");
});

test("T-8/T-10: code-inline anchor on call-site getUser stays on the call after re-render", () => {
  renderMarkdown(container, SEED_SOURCE);
  const codeEl = container.querySelector("code.hljs")!;
  const range = rangeOver(codeEl, "getUser", 1); // call site (2nd)
  const comment = makeComment(range, "A", "A.2");
  assert.equal(comment.anchor.type, "code-inline");
  assert.equal(comment.anchor.codeStartLine, 5, "call site is on code line 5");

  // Re-render from scratch then re-anchor (regression: T-9~T-11 run every render).
  renderMarkdown(container, SEED_SOURCE);
  const { orphaned } = applyHighlights(container, [comment]);
  assert.equal(orphaned.length, 0);
  const mark = container.querySelector('mark[data-comment-id="c-A.2"]')!;
  assert.equal(mark.textContent, "getUser");
  const line = mark.closest(".ml-codeblock")!.querySelector("code")!.textContent!;
  const callIdx = line.indexOf("getUser", line.indexOf("getUser") + 1);
  // The highlighted getUser is the call-site one (preceded by "const u = ").
  assert.ok(line.slice(0, callIdx).includes("const u ="));
});

test("T-11: deleting the target sentence orphans the comment (no force-attach)", () => {
  renderMarkdown(container, SEED_SOURCE);
  const para = [...container.querySelectorAll("p")].find((p) =>
    p.textContent?.includes("만료 처리"),
  )!;
  const comment = makeComment(rangeOver(para, "만료 처리", 1), "A", "A.1");

  // Re-render after deleting ONLY the commented (2nd) sentence. The 1st
  // occurrence of "만료 처리" still exists → must orphan, not snap onto it.
  const edited = SEED_SOURCE.replace("\n같은 문장이 또 나온다: 토큰은 만료 처리가 필요하다.", "");
  assert.ok(edited.includes("만료 처리"), "fixture still contains the 1st occurrence");
  renderMarkdown(container, edited);
  const { orphaned } = applyHighlights(container, [comment]);
  assert.equal(orphaned.length, 1, "comment is orphaned");
  assert.equal(comment.orphaned, true);
  assert.equal(container.querySelectorAll('mark[data-comment-id="c-A.1"]').length, 0);
});

test("T-4: block-level highlight covers the whole block", () => {
  renderMarkdown(container, SEED_SOURCE);
  const heading = findBlock(container, (container.children[1] as HTMLElement).dataset.blockId!)!;
  const text = heading.textContent ?? "";
  const comment: Comment = {
    id: "c-blk",
    round: "A",
    ref: "A.1",
    body: "블록",
    status: "open",
    orphaned: false,
    quote: text,
    anchor: { kind: "quote", type: "block", blockId: heading.dataset.blockId!, exact: text, prefix: "", suffix: "", startOffset: 0, endOffset: text.length },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const { orphaned } = applyHighlights(container, [comment]);
  assert.equal(orphaned.length, 0);
  assert.ok(container.querySelector('mark[data-comment-id="c-blk"]'));
});
