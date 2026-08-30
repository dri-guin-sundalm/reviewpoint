/**
 * Text nearest a point, for pin context.
 *
 * A pin is usually dropped on something that has no text of its own — a chart, an
 * image, a margin. Reporting "" there would strip the comment of any locator, so
 * (like the original PDF review tool) we fall back to the closest text around the
 * click. That snippet is what lets a human or an agent find the spot later.
 */
export function nearestText(
  candidates: Iterable<Element>,
  clientX: number,
  clientY: number,
  maxDistance = 400,
): string {
  let best = "";
  let bestDist = Infinity;
  for (const elCandidate of candidates) {
    const text = (elCandidate.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const r = elCandidate.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    // Distance to the rect (0 when the point is inside it).
    const dx = Math.max(r.left - clientX, 0, clientX - r.right);
    const dy = Math.max(r.top - clientY, 0, clientY - r.bottom);
    const dist = Math.hypot(dx, dy);
    if (dist < bestDist) {
      bestDist = dist;
      best = text;
    }
  }
  if (bestDist > maxDistance) return "";
  return best.length > 80 ? `${best.slice(0, 80)}…` : best;
}
