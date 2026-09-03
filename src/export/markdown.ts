import type { Comment, ReviewDoc } from "../types.ts";
import { isPointAnchor, isVisualType } from "../types.ts";
import { findByQuote } from "../anchor/quote-match.ts";
import { blobToDataUrl } from "../util/base64.ts";

function pageLabel(page: number): string {
  return page > 0 ? `p.${page}` : "화면";
}

function typeLabel(c: Comment): string {
  const a = c.anchor;
  if (isPointAnchor(a)) return `위치 핀 · ${pageLabel(a.page)}`;
  const where = a.page != null && a.page > 0 ? ` · ${pageLabel(a.page)}` : "";
  switch (a.type) {
    case "block":
      return "블록" + where;
    case "inline":
      return "인라인" + where;
    case "code-line":
      return "코드 줄" + where;
    case "code-inline":
      return "코드" + where;
  }
}

function statusBadge(c: Comment): string {
  if (c.orphaned) return "🔴 위치 못 찾음";
  return c.status === "resolved" ? "✅ 해결" : "🟡 열림";
}

/** Pick a backtick fence longer than any run inside `content` (T-15 code safety). */
function fenceFor(content: string): string {
  const runs = content.match(/`+/g) ?? [];
  const longest = runs.reduce((m, r) => Math.max(m, r.length), 0);
  return "`".repeat(Math.max(3, longest + 1));
}

function renderTarget(c: Comment): string {
  const a = c.anchor;

  // Positional pin: the target is a place, so report where it is plus whatever
  // text sat under it (that snippet is what lets a human/agent find the spot).
  if (isPointAnchor(a)) {
    const pos = `${pageLabel(a.page)} · 가로 ${(a.xPct * 100).toFixed(1)}% / 세로 ${(a.yPct * 100).toFixed(1)}%`;
    const near = a.near ? `\n> ${a.near}` : "\n> _(그 자리에 텍스트 없음 — 이미지·여백 등)_";
    return `**대상:** 위치 핀 — ${pos}${near}`;
  }

  const q = c.quote;
  if (a.type === "code-inline" || a.type === "code-line") {
    const fence = fenceFor(q);
    const range =
      a.codeStartLine != null
        ? a.codeStartLine === a.codeEndLine
          ? ` (코드 ${a.codeStartLine}줄)`
          : ` (코드 ${a.codeStartLine}–${a.codeEndLine}줄)`
        : "";
    return `**대상:**${range}\n${fence}\n${q}\n${fence}`;
  }
  const quoted = q
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");
  return `**대상:**\n${quoted}`;
}

/**
 * Reproduce the original source with each comment's location marked inline:
 * the anchored span is wrapped `==…==` (Obsidian highlight) followed by its
 * ref(s) `〔A.1〕`. Spans are located in the SOURCE via the same quote matcher;
 * comments whose span can't be confidently placed are reported in `missing`.
 */
function annotateSource(doc: ReviewDoc): { text: string; missing: Comment[] } {
  const missing: Comment[] = [];
  // Merge comments that share the exact same span so they render as one marker.
  const spans = new Map<string, { start: number; end: number; refs: string[] }>();
  for (const c of doc.comments) {
    // Point anchors have no text to locate in the source — report them as
    // "not placed inline" and let the detail section carry their position.
    const hit = c.orphaned || isPointAnchor(c.anchor) ? null : findByQuote(doc.sourceText, c.anchor);
    if (!hit) {
      missing.push(c);
      continue;
    }
    const key = `${hit.start}:${hit.end}`;
    const span = spans.get(key) ?? { start: hit.start, end: hit.end, refs: [] };
    span.refs.push(c.ref);
    spans.set(key, span);
  }

  // Insert from right to left so earlier offsets stay valid.
  const ordered = [...spans.values()].sort((a, b) => b.start - a.start || b.end - a.end);
  let text = doc.sourceText;
  for (const s of ordered) {
    const refs = s.refs
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((r) => `〔${r}〕`)
      .join("");
    text = `${text.slice(0, s.start)}==${text.slice(s.start, s.end)}==${refs}${text.slice(s.end)}`;
  }
  return { text, missing };
}

/** Build the human-facing `.review.md` (T-15): annotated original + comment detail. */
export async function exportMarkdown(doc: ReviewDoc): Promise<string> {
  // Encode all screenshots up front so the per-comment loop below stays sync.
  const shots = new Map<string, string>();
  await Promise.all(
    doc.comments
      .filter((c): c is Comment & { screenshot: Blob } => !!c.screenshot)
      .map(async (c) => shots.set(c.id, await blobToDataUrl(c.screenshot))),
  );

  const out: string[] = [];
  out.push(`# 마크리뷰 결과 — ${doc.title}`);
  out.push("");
  out.push(`> 내보낸 시각: ${new Date().toISOString()} · 코멘트 ${doc.comments.length}개`);
  if (doc.comments.some((c) => c.orphaned)) {
    out.push(`>`);
    out.push(`> ⚠️ 원문이 변경되어 일부 코멘트가 원래 위치를 잃었습니다(🔴 위치 못 찾음).`);
  }
  out.push("");

  // ── 1) 원문 + 위치 마커 (텍스트 문서 전용) ───────────────────────────────
  // Visual documents keep their own rendering: a PDF has no text source at all,
  // and splicing markers into HTML markup would corrupt it. For those the detail
  // section below (페이지·좌표·인용) is the locator.
  if (!isVisualType(doc.contentType)) {
    const { text: annotated, missing } = annotateSource(doc);
    out.push(`## 📄 원문 (주석 위치 표시)`);
    out.push("");
    out.push(`> 표시 규칙: \`==대상==〔참조번호〕\` — 대상이 강조되고 뒤에 코멘트 번호가 붙습니다.`);
    out.push("");
    out.push(annotated);
    out.push("");
    if (missing.length > 0) {
      out.push(`> 본문에서 위치를 표시하지 못한 코멘트: ${missing.map((c) => `〔${c.ref}〕`).join(" ")}`);
      out.push("");
    }
    out.push("---");
    out.push("");
  }

  // ── 2) 리뷰 코멘트 상세 ──────────────────────────────────────────────────
  out.push(`## 🗒️ 리뷰 코멘트`);
  out.push("");
  for (const round of doc.rounds) {
    const inRound = doc.comments
      .filter((c) => c.round === round.id)
      .sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
    if (inRound.length === 0) continue;

    out.push(`### ${round.label}`);
    out.push("");
    for (const c of inRound) {
      out.push(`#### [${c.ref}] ${typeLabel(c)} · ${statusBadge(c)}`);
      out.push("");
      out.push(renderTarget(c));
      out.push("");
      const shot = shots.get(c.id);
      if (shot) {
        out.push(`![코멘트 ${c.ref} 스크린샷](${shot})`);
        out.push("");
      }
      out.push(`**코멘트:** ${c.body || "_(내용 없음)_"}`);
      out.push("");
      out.push("---");
      out.push("");
    }
  }
  return out.join("\n");
}
