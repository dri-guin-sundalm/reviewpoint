import type { Comment, ReviewDoc } from "../types.ts";
import { isPointAnchor, isVisualType } from "../types.ts";
import { QuoteIndex } from "../anchor/quote-match.ts";
import { sourceUnits, toSource, type SourceRange } from "../content/source-map.ts";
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
  if (c.uncertain) return `🟠 위치 확인 필요 · ${c.status === "resolved" ? "✅ 해결" : "🟡 열림"}`;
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

interface Mark extends SourceRange {
  ref: string;
}

/**
 * Reproduce the original source with each comment's location marked inline:
 * the anchored span is wrapped `==…==` (Obsidian highlight) followed by its
 * ref(s) `〔A.1〕`. Spans are resolved exactly as on screen and then mapped onto
 * the source; comments that can't be placed are reported in `missing`.
 */
function annotateSource(doc: ReviewDoc): { text: string; missing: Comment[]; overlaps: boolean } {
  const missing: Comment[] = [];
  const marks: Mark[] = [];
  const units = sourceUnits(doc.sourceText);
  const index = new QuoteIndex(units);
  for (const c of doc.comments) {
    // Point anchors have no text to locate in the source — report them as
    // "not placed inline" and let the detail section carry their position.
    const hit = c.orphaned || isPointAnchor(c.anchor) ? null : index.find(c.anchor);
    const range = hit && toSource(units[hit.unit], hit.start, hit.end);
    if (range) marks.push({ ...range, ref: c.ref });
    else missing.push(c);
  }
  return { ...insertMarks(doc.sourceText, marks), missing };
}

/**
 * `==` cannot nest, so overlapping spans share one highlight. Each ref still
 * sits where its own span ends, which keeps them distinguishable.
 */
function insertMarks(source: string, marks: Mark[]): { text: string; overlaps: boolean } {
  const regions: SourceRange[] = [];
  let overlaps = false;
  for (const m of [...marks].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const last = regions[regions.length - 1];
    if (!last || m.start >= last.end) {
      regions.push({ start: m.start, end: m.end });
      continue;
    }
    if (m.start !== last.start || m.end !== last.end) overlaps = true;
    last.end = Math.max(last.end, m.end);
  }

  const refsAt = new Map<number, string[]>();
  for (const m of marks) refsAt.set(m.end, [...(refsAt.get(m.end) ?? []), m.ref]);
  const starts = new Set(regions.map((r) => r.start));
  const ends = new Set(regions.map((r) => r.end));

  let text = "";
  let from = 0;
  for (const at of [...new Set([...starts, ...refsAt.keys()])].sort((a, b) => a - b)) {
    text += source.slice(from, at);
    from = at;
    if (ends.has(at)) text += "==";
    text += (refsAt.get(at) ?? []).sort(byRef).map((r) => `〔${r}〕`).join("");
    if (starts.has(at)) text += "==";
  }
  return { text: text + source.slice(from), overlaps };
}

function byRef(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true });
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
  if (doc.comments.some((c) => c.uncertain)) {
    out.push(`>`);
    out.push(`> 🟠 표시된 코멘트는 원문이 바뀐 뒤 추정으로 붙은 위치입니다. 반영하기 전에 대상이 맞는지 확인하세요.`);
  }
  out.push("");

  // ── 1) 원문 + 위치 마커 (텍스트 문서 전용) ───────────────────────────────
  // Visual documents keep their own rendering: a PDF has no text source at all,
  // and splicing markers into HTML markup would corrupt it. For those the detail
  // section below (페이지·좌표·인용) is the locator.
  if (!isVisualType(doc.contentType)) {
    const { text: annotated, missing, overlaps } = annotateSource(doc);
    out.push(`## 📄 원문 (주석 위치 표시)`);
    out.push("");
    out.push(`> 표시 규칙: \`==대상==〔참조번호〕\` — 대상이 강조되고 뒤에 코멘트 번호가 붙습니다.`);
    if (overlaps) {
      out.push(`> 겹치는 대상은 하나로 이어 강조하고, 번호는 각 대상이 끝나는 자리에 넣었습니다.`);
    }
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
      .sort((a, b) => byRef(a.ref, b.ref));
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
