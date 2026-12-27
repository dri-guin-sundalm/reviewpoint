import type { AnchorType, QuoteAnchor } from "../types.ts";

// Pure, DOM-free re-anchoring core. Kept separate from reanchor.ts so it can be
// unit-tested without a DOM (this is the T-9/T-10/T-11 make-or-break logic).
//
// Everything is compared with whitespace removed: a re-wrapped line, a doubled
// space or a corrected 띄어쓰기 is not a different sentence, and PDF text layers
// drop the space at a line break altogether. Offsets handed back are always in
// the ORIGINAL text.

/** Characters of surrounding text stored on each side of a quote. */
export const CONTEXT_LEN = 32;

/** Share of the stored context that must still match to accept an occurrence. */
export const CONTEXT_CONFIRM = 0.6;

/** Minimum match on each side, for sides long enough (squashed) to mean something. */
const ONE_SIDE = 0.45;
const MIN_SIDE_LEN = 8;

/** Two occurrences whose context scores are this close can't be told apart. */
const TIE_MARGIN = 0.05;

/** A quote this long (whitespace removed) identifies itself without context. */
const SELF_EVIDENT_LEN = 24;

/** Similarity above which an edited quote/block still counts as the same text. */
const SAME_TEXT = 0.8;
/** … and below which it is treated as a different text. */
const RELATED_TEXT = 0.5;

/** Context characters used to bracket a quote whose own text was edited. */
const BRACKET_LEN = 12;

/** One independently rendered stretch of text: a markdown block or a page. */
export interface TextUnit {
  /** Block id (text documents) or page index (visual documents). */
  id: string;
  text: string;
}

export interface QuoteHit {
  start: number;
  end: number;
  /** Set when the position is a best guess that a human should confirm. */
  uncertain?: true;
}

export interface UnitHit extends QuoteHit {
  /** Index into the units the QuoteIndex was built from. */
  unit: number;
}

type AnchorText = Pick<QuoteAnchor, "exact" | "prefix" | "suffix" | "startOffset"> &
  Partial<Pick<QuoteAnchor, "type" | "blockId" | "page" | "occurrences" | "lookalikes">>;

const IGNORED = /[\s\u00ad\u200b]/;
const IGNORED_ALL = /[\s\u00ad\u200b]+/g;

/** Drop everything the matcher ignores (whitespace, soft hyphen, zero-width space). */
export function squash(s: string): string {
  return s.replace(IGNORED_ALL, "");
}

/** True for a character the matcher ignores. */
export function isIgnored(ch: string): boolean {
  return IGNORED.test(ch);
}

/** 0..1 similarity: edit distance for short strings, shared bigrams for long ones. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  return a.length <= 200 && b.length <= 200 ? editSimilarity(a, b) : bigramSimilarity(a, b);
}

function editSimilarity(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        prev[j] + 1,
        row[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = row;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

function bigramSimilarity(a: string, b: string): number {
  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2);
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  let shared = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2);
    const left = counts.get(g) ?? 0;
    if (left > 0) {
      shared++;
      counts.set(g, left - 1);
    }
  }
  return (2 * shared) / Math.max(1, a.length + b.length - 2);
}

/** All (overlapping) positions of `needle` in `text`. */
function positionsOf(text: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) out.push(i);
  return out;
}

/** Where a quote could be: squashed position plus the unit that contains it. */
interface Spot {
  at: number;
  unit: number;
}

interface Candidate extends Spot {
  /** Length in the squashed document text. */
  len: number;
  /** 0..1 match of the stored context; 0 when the anchor carries none. */
  score: number;
  /** False when one side of the context is gone even though the average is fine. */
  bothSides: boolean;
  /** The commented block itself is byte-for-byte untouched and has no twin. */
  intact: boolean;
  /** Same unit and same offset as when the anchor was created. */
  atOrigin: boolean;
  /** Distance from the original position, for ties. */
  dist: number;
}

type Verdict = "certain" | "tied" | "weak" | "no";

/**
 * A whole document prepared for anchor lookups. Searching all units at once is
 * what makes "is this the only copy?" answerable, and lets context reach across
 * block boundaries. Build it once per render and look every comment up in it.
 */
export class QuoteIndex {
  private units: TextUnit[];
  private text = "";
  /** For each squashed char: the unit it came from and its offset in that unit. */
  private unitOf: number[] = [];
  private offsetOf: number[] = [];
  /** Squashed start position of each unit; one extra entry marks the end. */
  private unitStart: number[] = [];

  constructor(units: TextUnit[]) {
    this.units = units;
    const kept: string[] = [];
    units.forEach((u, n) => {
      this.unitStart.push(this.unitOf.length);
      for (let i = 0; i < u.text.length; i++) {
        if (IGNORED.test(u.text[i])) continue;
        kept.push(u.text[i]);
        this.unitOf.push(n);
        this.offsetOf.push(i);
      }
    });
    this.unitStart.push(this.unitOf.length);
    this.text = kept.join("");
  }

  /**
   * The text half of an anchor for a span: the quote, ~32 chars either side
   * (reaching into neighbouring units, so a whole-block selection has context
   * too) and how many copies of it exist right now. The counts decide later how
   * much a match proves: a quote that was unique is recognisable by itself, one
   * that had twins only by its context.
   */
  describe(
    unit: number,
    start: number,
    end: number,
    type: AnchorType,
  ): Pick<QuoteAnchor, "exact" | "prefix" | "suffix" | "occurrences" | "lookalikes"> {
    const text = this.units[unit].text;
    let prefix = text.slice(0, start);
    for (let u = unit - 1; u >= 0 && prefix.length < CONTEXT_LEN; u--) {
      prefix = `${this.units[u].text}\n${prefix}`;
    }
    let suffix = text.slice(end);
    for (let u = unit + 1; u < this.units.length && suffix.length < CONTEXT_LEN; u++) {
      suffix = `${suffix}\n${this.units[u].text}`;
    }
    const quote = {
      exact: text.slice(start, end),
      prefix: prefix.slice(-CONTEXT_LEN),
      suffix: suffix.slice(0, CONTEXT_LEN),
    };
    const copies = this.candidates({ ...quote, type, startOffset: start });
    return {
      ...quote,
      occurrences: copies.length,
      lookalikes: Math.max(0, copies.filter(fitsContext).length - 1),
    };
  }

  /** Locate `anchor`, or null → orphan. Never a silent forced attach (T-11). */
  find(anchor: AnchorText): UnitHit | null {
    const isBlock = anchor.type === "block";
    const exact = squash(anchor.exact);
    if (!exact && !isBlock) return null;

    const prefix = squash(anchor.prefix);
    const suffix = squash(anchor.suffix);
    const candidates = this.candidates(anchor);
    const best = candidates[0];
    const verdict = best ? this.judge(candidates, exact, prefix.length + suffix.length > 0, anchor) : "no";

    if (verdict === "certain") return this.toHit(best, anchor, false);
    if (verdict === "tied") return this.toHit(best, anchor, true);

    // An unconvincing copy elsewhere must not beat the real spot whose wording
    // was edited, so look for that first.
    const edited = isBlock
      ? this.findEditedBlock(exact, prefix, suffix)
      : this.findEditedQuote(exact, prefix, suffix);
    if (edited) return edited;
    return verdict === "weak" ? this.toHit(best, anchor, true) : null;
  }

  /** Every copy of the anchor's text, the most convincing first. */
  private candidates(anchor: AnchorText): Candidate[] {
    const exact = squash(anchor.exact);
    const prefix = squash(anchor.prefix);
    const suffix = squash(anchor.suffix);
    return this.spots(exact, anchor.type === "block")
      .map((spot) => this.candidate(spot, exact.length, anchor, prefix, suffix))
      .sort(byBestMatch);
  }

  private judge(
    candidates: Candidate[],
    exact: string,
    hasContext: boolean,
    anchor: AnchorText,
  ): Verdict {
    const [best, second] = candidates;
    if (best.intact) return "certain";
    if (!hasContext) {
      // Nothing to verify against: only the untouched original is certain, and
      // picking one of several copies would be a coin toss.
      if (best.atOrigin) return "certain";
      return second ? "no" : "weak";
    }
    if (fitsContext(best)) {
      if (best.atOrigin) return "certain";
      const tied = second !== undefined && best.score - second.score < TIE_MARGIN;
      // One of several verbatim copies disappeared — possibly the commented one.
      const lostTwin = (anchor.lookalikes ?? 0) >= candidates.filter(fitsContext).length;
      return tied || lostTwin ? "tied" : "certain";
    }
    // Context rewritten. Only a quote that never had a twin is still identifiable;
    // for one that did, the survivor may well be the other copy (T-11).
    if (!second && anchor.occurrences === 1) {
      return exact.length >= SELF_EVIDENT_LEN ? "certain" : "weak";
    }
    return best.atOrigin && best.score >= CONTEXT_CONFIRM ? "weak" : "no";
  }

  /**
   * Every place `exact` occurs. A quote must sit inside one unit; a block comment
   * must cover a whole one, or a heading "재료" would match every paragraph
   * mentioning it.
   */
  private spots(exact: string, wholeUnit: boolean): Spot[] {
    if (wholeUnit) {
      return this.units.flatMap((_, unit) =>
        this.unitText(unit) === exact ? [{ at: this.unitStart[unit], unit }] : [],
      );
    }
    return positionsOf(this.text, exact)
      .filter((at) => this.unitOf[at] === this.unitOf[at + exact.length - 1])
      .map((at) => ({ at, unit: this.unitOf[at] }));
  }

  private unitText(u: number): string {
    return this.text.slice(this.unitStart[u], this.unitStart[u + 1]);
  }

  /** How well the text around a span matches the stored context, per side and overall. */
  private context(
    at: number,
    len: number,
    prefix: string,
    suffix: string,
  ): { score: number; bothSides: boolean } {
    const total = prefix.length + suffix.length;
    if (total === 0) return { score: 0, bothSides: false };
    const before = similarity(this.text.slice(Math.max(0, at - prefix.length), at), prefix);
    const after = similarity(this.text.slice(at + len, at + len + suffix.length), suffix);
    return {
      score: (before * prefix.length + after * suffix.length) / total,
      // Deleting a sentence pulls the next one up, so a surviving twin of the
      // quote can inherit one side of the context perfectly. A side too short to
      // prove anything is left to the overall score.
      bothSides:
        (prefix.length < MIN_SIDE_LEN || before >= ONE_SIDE) &&
        (suffix.length < MIN_SIDE_LEN || after >= ONE_SIDE),
    };
  }

  private candidate(
    { at, unit }: Spot,
    len: number,
    anchor: AnchorText,
    prefix: string,
    suffix: string,
  ): Candidate {
    const id = this.units[unit].id;
    const originId = anchor.page != null ? String(anchor.page) : anchor.blockId;
    const sameUnit = !originId || id === originId;
    const drift =
      anchor.type === "block"
        ? 0
        : Math.abs(this.offsetOf[at] - (anchor.startOffset + leadOf(anchor.exact)));
    const atOrigin = sameUnit && drift === 0;
    return {
      at,
      unit,
      len,
      ...this.context(at, len, prefix, suffix),
      // A block id is a hash of the block's content (page numbers are not), so a
      // matching id proves the text is unchanged — unless identical blocks exist,
      // whose ids only differ by order of appearance.
      intact: atOrigin && !!anchor.blockId && id === anchor.blockId && !this.hasTwin(unit),
      atOrigin,
      dist: drift + (sameUnit ? 0 : this.text.length),
    };
  }

  private hasTwin(unit: number): boolean {
    const text = this.unitText(unit);
    return this.units.some((_, u) => u !== unit && this.unitText(u) === text);
  }

  /**
   * The quoted words themselves changed (the usual outcome of acting on a
   * comment: "중불 → 약불로"). If the text on both sides survives and what sits
   * between them still resembles the quote, that is the place — but a person
   * should confirm it.
   */
  private findEditedQuote(exact: string, prefix: string, suffix: string): UnitHit | null {
    const head = prefix.slice(-BRACKET_LEN);
    const tail = suffix.slice(0, BRACKET_LEN);
    // Both sides are required; a short stub ("은 ") occurs everywhere.
    if (head.length + tail.length < BRACKET_LEN || !head || !tail) return null;

    const spans: { at: number; len: number }[] = [];
    let end = 0;
    for (const h of positionsOf(this.text, head)) {
      const at = h + head.length;
      if (end <= at) end = this.text.indexOf(tail, at + 1);
      if (end === -1) break;
      if (end - at > exact.length * 2 + BRACKET_LEN) continue;
      if (this.unitOf[at] !== this.unitOf[end - 1]) continue;
      if (similarity(this.text.slice(at, end), exact) >= RELATED_TEXT) spans.push({ at, len: end - at });
    }
    if (spans.length !== 1) return null;
    const [{ at, len }] = spans;
    return { unit: this.unitOf[at], ...this.range(at, len), uncertain: true };
  }

  /**
   * The commented block was edited. Look for the block that still reads like it
   * AND still sits between the same neighbours; a merely similar block elsewhere
   * ("소금 1작은술" / "설탕 1작은술") must not inherit the comment.
   */
  private findEditedBlock(exact: string, prefix: string, suffix: string): UnitHit | null {
    if (!exact) return null;
    const hasContext = prefix.length + suffix.length > 0;

    const ranked = this.units
      .flatMap((_, unit) => {
        const text = this.unitText(unit);
        // Once the commented block is deleted its neighbour slides into its place
        // and inherits half of its context — but the neighbour is not the target.
        if (!text || isOldNeighbour(text, prefix, suffix)) return [];
        const sim = blockSimilarity(exact, text);
        if (sim < RELATED_TEXT) return [];
        const ctx = this.context(this.unitStart[unit], text.length, prefix, suffix).score;
        return [{ unit, sim, ctx, total: sim + ctx }];
      })
      .sort((a, b) => b.total - a.total);

    const [best, second] = ranked;
    if (!best || (second && best.total - second.total < 2 * TIE_MARGIN)) return null;

    // Without context (comments made before blocks recorded it), only a nearly
    // identical block of some length is worth suggesting.
    const plausible = hasContext
      ? best.ctx >= ONE_SIDE
      : best.sim >= SAME_TEXT && exact.length >= SELF_EVIDENT_LEN;
    if (!plausible) return null;

    const confident = best.ctx >= CONTEXT_CONFIRM && best.sim >= SAME_TEXT;
    return {
      unit: best.unit,
      start: 0,
      end: this.units[best.unit].text.length,
      ...(confident ? {} : { uncertain: true as const }),
    };
  }

  /** Squashed span → original offsets within its unit. */
  private range(at: number, len: number): { start: number; end: number } {
    return { start: this.offsetOf[at], end: this.offsetOf[at + len - 1] + 1 };
  }

  private toHit(c: Candidate, anchor: AnchorText, uncertain: boolean): UnitHit {
    const flag = uncertain ? { uncertain: true as const } : {};
    const text = this.units[c.unit].text;
    if (anchor.type === "block") return { unit: c.unit, start: 0, end: text.length, ...flag };

    // Keep whitespace the user selected at the edges when it is still there.
    const range = this.range(c.at, c.len);
    const from = range.start - leadOf(anchor.exact);
    if (from >= 0 && text.startsWith(anchor.exact, from)) {
      return { unit: c.unit, start: from, end: from + anchor.exact.length, ...flag };
    }
    return { unit: c.unit, ...range, ...flag };
  }
}

/** Whether a copy sits in the context the anchor remembers. */
function fitsContext(c: Candidate): boolean {
  return c.score >= CONTEXT_CONFIRM && c.bothSides;
}

function byBestMatch(a: Candidate, b: Candidate): number {
  return (
    Number(b.intact) - Number(a.intact) ||
    b.score - a.score ||
    Number(b.atOrigin) - Number(a.atOrigin) ||
    a.dist - b.dist
  );
}

/** Number of leading characters the matcher ignores. */
function leadOf(s: string): number {
  let i = 0;
  while (i < s.length && isIgnored(s[i])) i++;
  return i;
}

/** Block likeness that also survives text being appended to or split off a block. */
function blockSimilarity(before: string, now: string): number {
  const sim = similarity(before, now);
  const shorter = Math.min(before.length, now.length);
  if (shorter < BRACKET_LEN) return sim;
  if (now.includes(before)) return Math.max(sim, 0.9);
  if (before.includes(now)) return Math.max(sim, 0.7);
  if (before.slice(0, SELF_EVIDENT_LEN) === now.slice(0, SELF_EVIDENT_LEN)) return Math.max(sim, 0.7);
  return sim;
}

/** Whether `text` is the block that used to stand right before/after the target. */
function isOldNeighbour(text: string, prefix: string, suffix: string): boolean {
  const n = Math.min(text.length, suffix.length);
  const p = Math.min(text.length, prefix.length);
  return (
    (n >= 4 && text.slice(0, n) === suffix.slice(0, n)) ||
    (p >= 4 && text.slice(-p) === prefix.slice(-p))
  );
}

/** Single-text convenience over QuoteIndex. */
export function findByQuote(text: string, anchor: AnchorText): QuoteHit | null {
  const hit = new QuoteIndex([{ id: "", text }]).find(anchor);
  if (!hit) return null;
  const { unit: _unit, ...rest } = hit;
  return rest;
}
