/**
 * Small, fast, dependency-free string hash (FNV-1a, 32-bit) rendered as base36.
 * Used for stable block ids and document sourceHash — not for security.
 */
export function hash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    // h *= 16777619 with 32-bit overflow
    h = Math.imul(h, 0x01000193);
  }
  // >>> 0 → unsigned
  return (h >>> 0).toString(36);
}

/** Random short id for comments/docs. */
export function uid(prefix = ""): string {
  const r = Math.random().toString(36).slice(2, 8);
  const t = Date.now().toString(36).slice(-4);
  return `${prefix}${t}${r}`;
}
