import type { Comment, ReviewDoc, ReviewExport } from "../types.ts";
import { normalizeDoc } from "../store/store.ts";

export function exportJson(doc: ReviewDoc): string {
  // Binary source and folder assets are Blobs: JSON.stringify would emit a bare
  // {} for them. The review travels as comments + anchors; the original file
  // stays with the user (and the anchors are what an agent needs anyway).
  const { sourceBlob: _blob, assets: _assets, ...rest } = doc;
  const payload: ReviewExport = { format: "markreview", version: 1, doc: rest as ReviewDoc };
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
  doc.comments = (doc.comments ?? []).map(
    (c): Comment => ({
      ...c,
      orphaned: c.orphaned ?? false,
      status: c.status === "resolved" ? "resolved" : "open",
    }),
  );
  doc.rounds = doc.rounds ?? [{ id: "A", label: "1차 리뷰 (A)", createdAt: Date.now() }];
  doc.activeRound = doc.activeRound ?? doc.rounds[doc.rounds.length - 1].id;
  return normalizeDoc(doc);
}
