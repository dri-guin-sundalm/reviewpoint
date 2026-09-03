import type { Comment, ReviewDoc, ReviewExport } from "../types.ts";
import { normalizeDoc } from "../store/store.ts";
import { blobToDataUrl, dataUrlToBlob } from "../util/base64.ts";

/** Comment shape as written to review.json: screenshot inlined as a data URL. */
type ExportedComment = Omit<Comment, "screenshot"> & { screenshotDataUrl?: string };

export async function exportJson(doc: ReviewDoc): Promise<string> {
  // Binary source and folder assets are Blobs: JSON.stringify would emit a bare
  // {} for them. The review travels as comments + anchors; the original file
  // stays with the user (and the anchors are what an agent needs anyway).
  // Comment screenshots are the exception — they're small crops, not whole
  // files, and inlining them as base64 is what lets an agent use the visual
  // context directly instead of needing filesystem access to the original.
  const { sourceBlob: _blob, assets: _assets, ...rest } = doc;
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

/** Parse and lightly normalize a review.json into a ReviewDoc (T-16). */
export function importJson(text: string): ReviewDoc {
  const data = JSON.parse(text) as Partial<ReviewExport> & { doc?: ReviewDoc };
  if (data.format !== "markreview" || !data.doc) {
    throw new Error("마크리뷰 형식의 JSON이 아닙니다.");
  }
  const doc = data.doc;
  // Defensive defaults for forward/backward compatibility.
  doc.comments = (doc.comments ?? []).map((raw): Comment => {
    const c = raw as Comment & { screenshotDataUrl?: string };
    const { screenshotDataUrl, ...rest } = c;
    return {
      ...rest,
      orphaned: c.orphaned ?? false,
      status: c.status === "resolved" ? "resolved" : "open",
      ...(screenshotDataUrl ? { screenshot: dataUrlToBlob(screenshotDataUrl) } : {}),
    };
  });
  doc.rounds = doc.rounds ?? [{ id: "A", label: "1차 리뷰 (A)", createdAt: Date.now() }];
  doc.activeRound = doc.activeRound ?? doc.rounds[doc.rounds.length - 1].id;
  return normalizeDoc(doc);
}
