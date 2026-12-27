import type MarkdownIt from "markdown-it";
import { isIgnored, squash, type TextUnit } from "../anchor/quote-match.ts";
import { createMarkdown } from "./markdown.ts";
import { blockIds } from "./text-core.ts";

// Anchors are measured in RENDERED text ("굵은 글씨"), while the annotated export
// writes into the markdown SOURCE ("**굵은** 글씨"). This module knows, for every
// rendered character, where in the source it came from — without a DOM, so the
// export can be tested in Node.

type Token = ReturnType<MarkdownIt["parse"]>[number];

/** Half-open range of source offsets. */
export interface SourceRange {
  start: number;
  end: number;
}

/** A formatted stretch of source: `open` … `close` includes its delimiters. */
interface FormatSpan {
  open: number;
  innerStart: number;
  innerEnd: number;
  close: number;
}

/** A top-level block with the same id and text it has on screen. */
export interface SourceUnit extends TextUnit {
  /** Source range per squashed character; null where a character has no source. */
  chars: (SourceRange | null)[];
  formats: FormatSpan[];
  /** Whole-block range for a paragraph without text (an image on its own). */
  whole: SourceRange | null;
}

const md = createMarkdown();
// Same document, but escapes and entities stay separate tokens that remember how
// they were written ("\\*", "&amp;") instead of being merged into the text.
const mdRaw = createMarkdown();
mdRaw.core.ruler.disable("text_join");

/** Split `source` into its top-level blocks, each mapped back onto the source. */
export function sourceUnits(source: string): SourceUnit[] {
  const lines = splitLines(source);
  const env: Env = {};
  const raw = topLevelGroups(mdRaw.parse(source, env));
  const rendered = topLevelGroups(md.parse(source, {}));
  const texts = rendered.map((g) => ({ tag: tagOf(g[0]), text: renderedText(g) }));
  const ids = blockIds(texts);

  return texts.map(({ text }, i) => {
    const mapper = new BlockMapper(lines, env);
    mapper.block(raw[i] ?? []);
    // The two must spell the same text. If markdown-it ever surprises us, give up
    // on this block rather than put markers in the wrong place.
    const reliable = mapper.text === squash(text);
    return {
      id: ids[i],
      text,
      chars: reliable ? mapper.chars : [],
      formats: reliable ? mapper.formats : [],
      whole: wholeOf(rendered[i][0], lines),
    };
  });
}

/** Source range behind the rendered span [start, end) of `unit`, or null. */
export function toSource(unit: SourceUnit, start: number, end: number): SourceRange | null {
  const from = squash(unit.text.slice(0, start)).length;
  const to = from + squash(unit.text.slice(start, end)).length;
  const mapped = unit.chars.slice(from, to).filter((r) => r !== null);
  if (mapped.length === 0) return squash(unit.text) ? null : unit.whole;
  return coverFormats({ start: mapped[0].start, end: mapped[mapped.length - 1].end }, unit.formats);
}

/**
 * Grow a range until it no longer cuts through formatting: marking "굵게 다음" in
 * "**굵게** 다음" must include the opening asterisks, or the markup breaks.
 */
function coverFormats(range: SourceRange, formats: FormatSpan[]): SourceRange {
  let { start, end } = range;
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of formats) {
      const outside = end <= f.open || start >= f.close;
      const around = start <= f.open && end >= f.close;
      const fillsInside = start === f.innerStart && end === f.innerEnd;
      const inside = start >= f.innerStart && end <= f.innerEnd && !fillsInside;
      if (outside || around || inside) continue;
      start = Math.min(start, f.open);
      end = Math.max(end, f.close);
      grew = true;
    }
  }
  return { start, end };
}

// ── rendering side ──────────────────────────────────────────────────────────

/** Tokens of each top-level block — one group per child of the rendered page. */
function topLevelGroups(tokens: Token[]): Token[][] {
  const groups: Token[][] = [];
  let depth = 0;
  for (const t of tokens) {
    if (depth === 0) groups.push([]);
    groups[groups.length - 1].push(t);
    depth += t.nesting;
  }
  return groups;
}

function tagOf(first: Token): string {
  if (first.type === "fence") return "DIV"; // .ml-codeblock
  if (first.type === "code_block") return "PRE";
  return first.tag.toUpperCase();
}

/** textContent of the block (for a code block: of its code, without the gutter). */
function renderedText(group: Token[]): string {
  if (group[0].type === "fence") return codeOf(group[0]);
  const html = md.renderer.render(group, md.options, {});
  // Raw HTML is disabled, so every tag here is markdown-it's or hljs's own and
  // every literal < or > in the text or an attribute is escaped.
  return html
    .replace(/\n$/, "") // follows the closing tag, so it is not part of the element
    .replace(/<[^>]*>/g, "")
    .replace(/&(lt|gt|quot|amp);/g, (_, name: string) => ({ lt: "<", gt: ">", quot: '"', amp: "&" })[name]!);
}

function codeOf(t: Token): string {
  return t.content.replace(/\n$/, "");
}

// ── source side ─────────────────────────────────────────────────────────────

interface Env {
  references?: Record<string, unknown>;
}

interface Line {
  text: string;
  start: number;
}

/** Lines with their offsets in the untouched source (which may use CRLF). */
function splitLines(source: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (const m of source.matchAll(/\r\n|\r|\n/g)) {
    lines.push({ text: source.slice(start, m.index), start });
    start = m.index + m[0].length;
  }
  lines.push({ text: source.slice(start), start });
  return lines;
}

function wholeOf(first: Token, lines: Line[]): SourceRange | null {
  if (first.type !== "paragraph_open" || !first.map) return null;
  const top = lines[first.map[0]];
  const bottom = lines[first.map[1] - 1];
  return {
    start: top.start + (top.text.length - top.text.trimStart().length),
    end: bottom.start + bottom.text.trimEnd().length,
  };
}

/** Walks one top-level block, emitting its characters with their source ranges. */
class BlockMapper {
  text = "";
  chars: (SourceRange | null)[] = [];
  formats: FormatSpan[] = [];
  private lines: Line[];
  private env: Env;

  constructor(lines: Line[], env: Env) {
    this.lines = lines;
    this.env = env;
  }

  block(group: Token[]): void {
    let cells: Cell[] = [];
    group.forEach((t, i) => {
      if (t.type === "fence" || t.type === "code_block") {
        this.code(t, i > 0);
      } else if (t.type === "tr_open" && t.map) {
        cells = tableCells(this.lines[t.map[0]]);
      } else if (t.type === "inline" && t.map) {
        this.inline(t, this.offsetsOf(t.content, t.map[0]));
      } else if (t.type === "inline") {
        // Table cells carry no position of their own; take the row's next match.
        const at = cells.findIndex((c, n) => c.text === t.content || (n === 0 && c.text.endsWith(t.content)));
        const cell = at === -1 ? null : cells[at];
        if (cell) cells = cells.slice(at + 1);
        this.inline(t, cell ? cell.offsets.slice(cell.text.length - t.content.length) : []);
      }
    });
  }

  private emit(ch: string, range: SourceRange | null): void {
    if (isIgnored(ch)) return;
    this.text += ch;
    this.chars.push(range);
  }

  /** Emit `text` char by char; `at(i)` is the source offset of its i-th char. */
  private emitRun(text: string, at: (i: number) => number | undefined): void {
    for (let i = 0; i < text.length; i++) {
      const from = at(i);
      this.emit(text[i], from === undefined ? null : { start: from, end: from + 1 });
    }
  }

  private code(t: Token, nested: boolean): void {
    const rows = codeOf(t).split("\n");
    // A code block inside a list renders its line numbers as part of the text.
    if (nested && t.type === "fence") {
      for (let n = 1; n <= rows.length; n++) this.emitRun(String(n), () => undefined);
    }
    const first = (t.map?.[0] ?? 0) + (t.type === "fence" ? 1 : 0);
    rows.forEach((row, n) => {
      const line = this.lines[first + n];
      const col = line?.text.endsWith(row) ? line.text.length - row.length : -1;
      this.emitRun(row, (i) => (col < 0 ? undefined : line.start + col + i));
    });
  }

  /** Source offset of every char of a paragraph/heading's inline content. */
  private offsetsOf(content: string, firstLine: number): (number | undefined)[] {
    const offsets: (number | undefined)[] = [];
    content.split("\n").forEach((part, n) => {
      const line = this.lines[firstLine + n];
      // What precedes it is structure ("> ", "- ", "## "), so search from the end.
      const col = line ? line.text.lastIndexOf(part) : -1;
      for (let i = 0; i <= part.length; i++) offsets.push(col < 0 ? undefined : line.start + col + i);
    });
    offsets.pop(); // no newline after the last line
    return offsets;
  }

  private inline(token: Token, offsets: (number | undefined)[]): void {
    const src = token.content;
    const open: { at: number; inner: number; markup: string }[] = [];
    let p = 0;

    const format = (from: number, inner: number, innerEnd: number, to: number) => {
      const [a, b, c, d] = [offsets[from], offsets[inner], offsets[innerEnd], offsets[to - 1]];
      if (a === undefined || b === undefined || c === undefined || d === undefined) return;
      this.formats.push({ open: a, innerStart: b, innerEnd: c, close: d + 1 });
    };
    /** Move past `s` if it is ahead, returning where it started. */
    const skip = (s: string): number => {
      const at = src.indexOf(s, p);
      if (at === -1) return p;
      p = at + s.length;
      return at;
    };

    for (const t of token.children ?? []) {
      switch (t.type) {
        case "text": {
          const at = src.indexOf(t.content, p);
          this.emitRun(t.content, (i) => (at === -1 ? undefined : offsets[at + i]));
          if (at !== -1) p = at + t.content.length;
          break;
        }
        case "text_special": {
          const at = skip(t.markup);
          const from = offsets[at];
          const range = from === undefined ? null : { start: from, end: from + t.markup.length };
          for (const unit of t.content.split("")) this.emit(unit, range);
          break;
        }
        case "code_inline": {
          const at = skip(t.markup);
          const inner = p;
          const end = closingTicks(src, inner, t.markup.length);
          this.emitRun(src.slice(inner, end), (i) => offsets[inner + i]);
          p = end + t.markup.length;
          format(at, inner, end, p);
          break;
        }
        case "softbreak":
        case "hardbreak":
          skip("\n");
          break;
        case "image":
          skip(`![${t.content}]`);
          p = this.linkTail(src, p);
          break;
        case "strong_open":
        case "em_open":
        case "s_open": {
          const at = skip(t.markup);
          open.push({ at, inner: p, markup: t.markup });
          break;
        }
        case "strong_close":
        case "em_close":
        case "s_close": {
          const start = open.pop();
          const at = skip(t.markup);
          if (start) format(start.at, start.inner, at, p);
          break;
        }
        case "link_open": {
          const at = t.markup === "linkify" ? p : skip(t.markup === "autolink" ? "<" : "[");
          open.push({ at, inner: p, markup: t.markup });
          break;
        }
        case "link_close": {
          const start = open.pop();
          if (!start || start.markup === "linkify") break;
          const at = skip(start.markup === "autolink" ? ">" : "]");
          if (start.markup !== "autolink") p = this.linkTail(src, p);
          format(start.at, start.inner, at, p);
          break;
        }
      }
    }
  }

  /** Position after a link's "(url "title")" or "[label]", given it starts at `p`. */
  private linkTail(src: string, p: number): number {
    const { parseLinkDestination, parseLinkTitle } = mdRaw.helpers;
    if (src[p] === "(") {
      const gap = (i: number) => i + /^\s*/.exec(src.slice(i))![0].length;
      const dest = parseLinkDestination(src, gap(p + 1), src.length);
      let q = gap(dest.ok ? dest.pos : p + 1);
      const title = parseLinkTitle(src, q, src.length);
      if (title.ok) q = gap(title.pos);
      if (src[q] === ")") return q + 1;
    }
    if (src[p] === "[") {
      const end = src.indexOf("]", p);
      const label = src.slice(p + 1, end);
      const known = this.env.references ?? {};
      if (end !== -1 && (!label || mdRaw.utils.normalizeReference(label) in known)) return end + 1;
    }
    return p;
  }
}

function closingTicks(src: string, from: number, length: number): number {
  for (const m of src.slice(from).matchAll(/`+/g)) {
    if (m[0].length === length) return from + m.index;
  }
  return src.length;
}

interface Cell {
  text: string;
  offsets: number[];
}

/** Split a table row at its unescaped pipes; `\|` reads as a literal pipe. */
function tableCells(line: Line): Cell[] {
  const cells: Cell[] = [{ text: "", offsets: [] }];
  for (let i = 0; i < line.text.length; i++) {
    if (line.text[i] === "|") {
      cells.push({ text: "", offsets: [] });
      continue;
    }
    if (line.text[i] === "\\" && line.text[i + 1] === "|") i++;
    const cell = cells[cells.length - 1];
    cell.text += line.text[i];
    cell.offsets.push(line.start + i);
  }
  return cells.map(({ text, offsets }) => {
    const lead = text.length - text.trimStart().length;
    const trimmed = text.trim();
    return { text: trimmed, offsets: offsets.slice(lead, lead + trimmed.length) };
  });
}
