import type { QuoteAnchor } from "../types.ts";

// Pure, DOM-free re-anchoring core. Kept separate from reanchor.ts so it can be
// unit-tested without a DOM (this is the T-9/T-10/T-11 make-or-break logic).

export function commonSuffixLen(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i;
}

export function commonPrefixLen(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/**
 * Minimum share of the stored window (prefix + exact + suffix) that must match
 * for an occurrence to be accepted. Below this we orphan rather than attach —
 * this is what stops a comment on the 2nd "만료 처리" from snapping onto the 1st
 * once its own sentence is deleted (T-11). An unchanged reload scores 1.0.
 */
export const CONTEXT_CONFIRM = 0.6;

/**
 * Locate `anchor.exact` within `text`. Score every occurrence by how much of the
 * surrounding context (prefix/suffix) still matches, pick the best (ties broken
 * by proximity to the original offset), and accept it ONLY if that match clears
 * CONTEXT_CONFIRM. Returns null otherwise → orphan, never a forced wrong attach.
 */
export function findByQuote(
  text: string,
  anchor: Pick<QuoteAnchor, "exact" | "prefix" | "suffix" | "startOffset">,
): { start: number; end: number } | null {
  const { exact, prefix, suffix, startOffset } = anchor;
  if (!exact) return null;

  const matches: number[] = [];
  let i = text.indexOf(exact);
  while (i !== -1) {
    matches.push(i);
    i = text.indexOf(exact, i + 1);
  }
  if (matches.length === 0) return null;

  const windowLen = exact.length + prefix.length + suffix.length;
  let best = -1;
  let bestRatio = -1;
  let bestDist = Infinity;
  for (const m of matches) {
    const before = text.slice(Math.max(0, m - prefix.length), m);
    const after = text.slice(m + exact.length, m + exact.length + suffix.length);
    const matched = exact.length + commonSuffixLen(before, prefix) + commonPrefixLen(after, suffix);
    const ratio = windowLen === 0 ? 1 : matched / windowLen;
    const dist = Math.abs(m - startOffset);
    if (ratio > bestRatio || (ratio === bestRatio && dist < bestDist)) {
      bestRatio = ratio;
      bestDist = dist;
      best = m;
    }
  }
  if (best < 0 || bestRatio < CONTEXT_CONFIRM) return null;
  return { start: best, end: best + exact.length };
}
