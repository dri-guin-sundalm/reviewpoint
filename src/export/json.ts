import type { Anchor, AnchorType, Comment, ContentType, ReviewDoc, Round } from "../types.ts";
import { normalizeDoc } from "../store/store.ts";
import { blobToDataUrl, dataUrlToBlob } from "../util/base64.ts";
import { hash } from "../util/hash.ts";

/** Comment shape as written to review.json: screenshot inlined as a data URL. */
type ExportedComment = Omit<Comment, "screenshot"> & { screenshotDataUrl?: string };

export async function exportJson(doc: ReviewDoc): Promise<string> {
  // Binary source and folder assets are Blobs: JSON.stringify would emit a bare
  // {} for them. The review travels as comments + anchors; the original file
  // stays with the user (and the anchors are what an agent needs anyway).
  // Comment screenshots are the exception — they're small crops, not whole
  // files, and inlining them as base64 is what lets an agent use the visual
  // context directly instead of needing filesystem access to the original.
  // Script permission is a decision about this browser's data, not about the
  // review, so it stays here too.
  const { sourceBlob: _blob, assets: _assets, allowScripts: _scripts, ...rest } = doc;
  const comments: ExportedComment[] = await Promise.all(
    doc.comments.map(async ({ screenshot, ...c }) =>
      screenshot ? { ...c, screenshotDataUrl: await blobToDataUrl(screenshot) } : c,
    ),
  );
  const payload = {
    format: "markreview" as const,
    version: 1 as const,
    doc: { ...rest, comments } as unknown as ReviewDoc,
  };
  return JSON.stringify(payload, null, 2);
}

/** True when a document's original file(s) do not travel in its review.json. */
export function jsonOmitsSource(doc: ReviewDoc): boolean {
  return doc.contentType === "pdf" || Object.keys(doc.assets ?? {}).length > 0;
}

// ── import ──────────────────────────────────────────────────────────────────
// A review.json is meant to be passed around, so it is untrusted input. The
// document is rebuilt field by field instead of being passed through: anything
// not listed here — `allowScripts` above all, but also `assets`/`sourceBlob` —
// cannot enter the app this way.

type Json = Record<string, unknown>;

function fail(where: string, expected: string): never {
  throw new Error(`review.json 형식 오류: ${where} — ${expected}`);
}

function obj(v: unknown, where: string): Json {
  if (typeof v !== "object" || v === null || Array.isArray(v)) fail(where, "객체여야 합니다");
  return v as Json;
}
function arr(v: unknown, where: string): unknown[] {
  if (!Array.isArray(v)) fail(where, "배열이어야 합니다");
  return v;
}
function str(v: unknown, where: string): string {
  if (typeof v !== "string") fail(where, "문자열이어야 합니다");
  return v;
}
function id(v: unknown, where: string): string {
  if (!str(v, where)) fail(where, "비어 있을 수 없습니다");
  return v as string;
}
function num(v: unknown, where: string, min = -Infinity, max = Infinity): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    fail(where, "올바른 숫자여야 합니다");
  }
  return v;
}
/** Convert when present; leave the key out entirely when not. */
function opt<K extends string, T>(
  src: Json,
  key: K,
  convert: (v: unknown, where: string) => T,
  where: string,
): { [P in K]?: T } {
  if (src[key] === undefined || src[key] === null) return {};
  return { [key]: convert(src[key], `${where}.${key}`) } as { [P in K]?: T };
}

const ANCHOR_TYPES: readonly string[] = ["block", "inline", "code-line", "code-inline"] satisfies AnchorType[];
const CONTENT_TYPES: readonly string[] = ["markdown", "html", "pdf"] satisfies ContentType[];

function parseAnchor(v: unknown, where: string): Anchor {
  const a = obj(v, where);
  if (a.kind === "point") {
    return {
      kind: "point",
      page: num(a.page, `${where}.page`, 0),
      xPct: num(a.xPct, `${where}.xPct`, 0, 1),
      yPct: num(a.yPct, `${where}.yPct`, 0, 1),
      near: str(a.near ?? "", `${where}.near`),
      ...opt(a, "sourceHash", str, where),
    };
  }
  // Anchors written before pins existed carry no kind; all of them are quotes.
  if (a.kind !== undefined && a.kind !== "quote") fail(`${where}.kind`, "quote 또는 point여야 합니다");
  if (!ANCHOR_TYPES.includes(a.type as string)) fail(`${where}.type`, `${ANCHOR_TYPES.join("/")} 중 하나여야 합니다`);
  const count = (x: unknown, w: string) => num(x, w, 0);
  return {
    kind: "quote",
    type: a.type as AnchorType,
    blockId: str(a.blockId, `${where}.blockId`),
    ...opt(a, "page", count, where),
    exact: str(a.exact, `${where}.exact`),
    prefix: str(a.prefix, `${where}.prefix`),
    suffix: str(a.suffix, `${where}.suffix`),
    ...opt(a, "occurrences", count, where),
    ...opt(a, "lookalikes", count, where),
    startOffset: num(a.startOffset, `${where}.startOffset`, 0),
    endOffset: num(a.endOffset, `${where}.endOffset`, 0),
    ...opt(a, "codeStartLine", count, where),
    ...opt(a, "codeEndLine", count, where),
  };
}

function parseScreenshot(v: unknown, where: string): Blob {
  const url = str(v, where);
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(url)) {
    fail(where, "PNG/JPEG/WebP data URL이어야 합니다");
  }
  try {
    return dataUrlToBlob(url);
  } catch {
    return fail(where, "이미지 데이터가 손상되었습니다");
  }
}

function parseRound(v: unknown, where: string): Round {
  const r = obj(v, where);
  const roundId = id(r.id, `${where}.id`);
  return {
    id: roundId,
    label: str(r.label ?? roundId, `${where}.label`),
    // 0 = not recorded; normalizeDoc derives it from the refs in use.
    nextRef: num(r.nextRef ?? 0, `${where}.nextRef`, 0),
    createdAt: num(r.createdAt ?? Date.now(), `${where}.createdAt`),
  };
}

function parseComment(v: unknown, where: string, roundIds: Set<string>): Comment {
  const c = obj(v, where);
  const round = str(c.round, `${where}.round`);
  if (!roundIds.has(round)) fail(`${where}.round`, `rounds에 없는 라운드입니다 (${round})`);
  const createdAt = num(c.createdAt ?? Date.now(), `${where}.createdAt`);
  return {
    id: id(c.id, `${where}.id`),
    round,
    ref: str(c.ref ?? "", `${where}.ref`),
    body: str(c.body ?? "", `${where}.body`),
    status: c.status === "resolved" ? "resolved" : "open",
    orphaned: c.orphaned === true,
    uncertain: c.uncertain === true,
    anchor: parseAnchor(c.anchor, `${where}.anchor`),
    quote: str(c.quote ?? "", `${where}.quote`),
    createdAt,
    updatedAt: num(c.updatedAt ?? createdAt, `${where}.updatedAt`),
    ...(c.screenshotDataUrl
      ? { screenshot: parseScreenshot(c.screenshotDataUrl, `${where}.screenshotDataUrl`) }
      : {}),
  };
}

function assertUnique(ids: string[], where: string): void {
  if (new Set(ids).size !== ids.length) fail(where, "id가 중복되었습니다");
}

/** Parse and validate a review.json into a ReviewDoc (T-16). Throws in Korean. */
export function importJson(text: string): ReviewDoc {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\ufeff/, ""));
  } catch {
    throw new Error("JSON으로 읽을 수 없는 파일입니다.");
  }
  if (typeof data !== "object" || data === null || (data as Json).format !== "markreview" || !(data as Json).doc) {
    throw new Error("마크리뷰 형식의 JSON이 아닙니다.");
  }
  const d = obj((data as Json).doc, "doc");

  const docId = id(d.id, "doc.id");
  // The id becomes a path segment of the asset server's virtual URLs.
  if (!/^[\w-]{1,64}$/.test(docId)) fail("doc.id", "영문·숫자·-·_ 64자 이내여야 합니다");

  const contentType = (d.contentType ?? "markdown") as ContentType;
  if (!CONTENT_TYPES.includes(contentType)) fail("doc.contentType", `${CONTENT_TYPES.join("/")} 중 하나여야 합니다`);
  const sourceText = str(d.sourceText, "doc.sourceText");

  const rounds = arr(d.rounds, "doc.rounds").map((r, i) => parseRound(r, `doc.rounds[${i}]`));
  if (rounds.length === 0) fail("doc.rounds", "라운드가 하나 이상 있어야 합니다");
  assertUnique(rounds.map((r) => r.id), "doc.rounds");
  const roundIds = new Set(rounds.map((r) => r.id));
  const activeRound = str(d.activeRound ?? rounds[rounds.length - 1].id, "doc.activeRound");
  if (!roundIds.has(activeRound)) fail("doc.activeRound", `rounds에 없는 라운드입니다 (${activeRound})`);

  const comments = arr(d.comments ?? [], "doc.comments").map((c, i) =>
    parseComment(c, `doc.comments[${i}]`, roundIds),
  );
  assertUnique(comments.map((c) => c.id), "doc.comments");

  const createdAt = num(d.createdAt ?? Date.now(), "doc.createdAt");
  return normalizeDoc({
    id: docId,
    title: str(d.title, "doc.title"),
    contentType,
    sourceText,
    // Recomputed where the text is all there is: the text may have been edited
    // by whoever (or whatever agent) sent the file back.
    sourceHash: contentType === "pdf" ? str(d.sourceHash ?? "", "doc.sourceHash") : hash(sourceText),
    rounds,
    activeRound,
    comments,
    createdAt,
    updatedAt: num(d.updatedAt ?? createdAt, "doc.updatedAt"),
  });
}

/**
 * Take the original file(s) over from the stored copy an import replaces. They are
 * never part of the JSON, so without this, re-importing a review onto itself
 * would throw the PDF or folder away.
 */
export function keepLocalSource(imported: ReviewDoc, stored: ReviewDoc): ReviewDoc {
  const same =
    imported.contentType === stored.contentType && imported.sourceText === stored.sourceText;
  if (!same) return imported;
  const { sourceBlob, assets, sourceHash } = stored;
  return { ...imported, sourceHash, ...(sourceBlob && { sourceBlob }), ...(assets && { assets }) };
}
