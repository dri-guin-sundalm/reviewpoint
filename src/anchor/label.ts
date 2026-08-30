import type { Anchor } from "../types.ts";
import { isPointAnchor } from "../types.ts";

/** Short human label for an anchor, used in the ledger and layers. */
export function anchorLabel(a: Anchor): string {
  if (isPointAnchor(a)) return a.page > 0 ? `위치 핀 p.${a.page}` : "위치 핀";
  switch (a.type) {
    case "block":
      return "블록";
    case "inline":
      return "인라인";
    case "code-line":
      return "코드 줄";
    case "code-inline":
      return "코드";
  }
}

/** True when the anchored target is code (affects monospace quote rendering). */
export function isCodeAnchor(a: Anchor): boolean {
  return !isPointAnchor(a) && (a.type === "code-inline" || a.type === "code-line");
}
