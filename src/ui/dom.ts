export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string; dataset?: Record<string, string> } = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { class: cls, dataset, ...rest } = props as Record<string, unknown> & { class?: string };
  if (cls) node.className = cls;
  if (dataset) for (const [k, v] of Object.entries(dataset)) node.dataset[k] = v;
  Object.assign(node, rest);
  for (const c of children) node.append(c);
  return node;
}

export function clear(node: HTMLElement): void {
  node.replaceChildren();
}

export function isPhone(): boolean {
  return window.matchMedia("(max-width: 768px)").matches;
}

export function truncate(s: string, n = 60): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) + "…" : t;
}

/** Strip path-unsafe characters so a doc title is usable as a filename. */
export function safeName(name: string): string {
  return (name || "무제").replace(/[/\\:*?"<>|]+/g, "_").trim() || "무제";
}
