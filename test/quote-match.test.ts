import assert from "node:assert/strict";
import { test } from "node:test";
import { findByQuote, QuoteIndex } from "../src/anchor/quote-match.ts";

const CTX = 32;

/** Mirror create.ts quoteContext: build an anchor as the app would from a span. */
function anchorFor(text: string, start: number, end: number) {
  return {
    exact: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CTX), start),
    suffix: text.slice(end, end + CTX),
    startOffset: start,
  };
}

// The "보안 고려사항" paragraph as rendered (soft break → "\n"), with the
// sentence "토큰은 만료 처리가 필요하다" appearing twice (guide §0.1 trap ①).
const SECURITY =
  "사용자 토큰을 로컬스토리지에 저장한다. 토큰은 만료 처리가 필요하다.\n" +
  "같은 문장이 또 나온다: 토큰은 만료 처리가 필요하다.";

const NEEDLE = "만료 처리";

test("T-9: repeated phrase — second occurrence resolves to the second (not first)", () => {
  const first = SECURITY.indexOf(NEEDLE);
  const second = SECURITY.indexOf(NEEDLE, first + 1);
  assert.notEqual(second, -1, "fixture must contain the phrase twice");

  const anchor = anchorFor(SECURITY, second, second + NEEDLE.length);
  const hit = findByQuote(SECURITY, anchor);
  assert.deepEqual(hit, { start: second, end: second + NEEDLE.length });
});

test("T-9: repeated phrase — first occurrence still resolves to the first", () => {
  const first = SECURITY.indexOf(NEEDLE);
  const anchor = anchorFor(SECURITY, first, first + NEEDLE.length);
  const hit = findByQuote(SECURITY, anchor);
  assert.deepEqual(hit, { start: first, end: first + NEEDLE.length });
});

// Code block textContent (guide §0.1 trap ②: getUser defined and called).
const CODE =
  "function getUser(id) {\n" +
  "  const user = db.find(id)\n" +
  "  return user\n" +
  "}\n" +
  "const u = getUser(42)";

test("T-10: duplicate code token — call site resolves to the call, not the definition", () => {
  const defPos = CODE.indexOf("getUser");
  const callPos = CODE.indexOf("getUser", defPos + 1);
  const anchor = anchorFor(CODE, callPos, callPos + "getUser".length);
  const hit = findByQuote(CODE, anchor);
  assert.deepEqual(hit, { start: callPos, end: callPos + "getUser".length });
});

test("T-10: duplicate code token — definition resolves to the definition", () => {
  const defPos = CODE.indexOf("getUser");
  const anchor = anchorFor(CODE, defPos, defPos + "getUser".length);
  const hit = findByQuote(CODE, anchor);
  assert.deepEqual(hit, { start: defPos, end: defPos + "getUser".length });
});

test("T-11: deleting the commented (2nd) sentence orphans — does NOT snap to the 1st", () => {
  const first = SECURITY.indexOf(NEEDLE);
  const second = SECURITY.indexOf(NEEDLE, first + 1);
  const anchor = anchorFor(SECURITY, second, second + NEEDLE.length);

  // Sanity: unchanged source still resolves to the 2nd (threshold must not break valid matches).
  assert.deepEqual(findByQuote(SECURITY, anchor), { start: second, end: second + NEEDLE.length });

  // Delete only the 2nd sentence → one "만료 처리" remains, but with the WRONG context.
  const onlyFirstSentence = "사용자 토큰을 로컬스토리지에 저장한다. 토큰은 만료 처리가 필요하다.";
  assert.equal(
    findByQuote(onlyFirstSentence, anchor),
    null,
    "single remaining match with mismatched context → orphan (the reported bug)",
  );

  // Delete everything containing the phrase → orphan too.
  assert.equal(findByQuote("사용자 토큰을 로컬스토리지에 저장한다.", anchor), null);
});

test("single occurrence is matched directly", () => {
  const t = "오직 한 번 나오는 고유 문장입니다.";
  const a = anchorFor(t, 3, 8);
  assert.deepEqual(findByQuote(t, a), { start: 3, end: 8 });
});

// ── regressions from the 2026-12 review ─────────────────────────────────────

const LONG =
  "재료를 모두 넣고 중불에서 5분간 저어가며 끓인 뒤 불을 끄고 뚜껑을 덮어 10분간 뜸을 들인다. " +
  "이때 뚜껑을 열지 않아야 수분이 유지되고 밥알이 고르게 익으며 바닥이 눌어붙지 않는다.";

test("a long quote does not carry itself past the context check", () => {
  // The quote used to count towards its own confirmation, so ≥96 chars always passed.
  const original = `${"가".repeat(32)}${LONG}${"나".repeat(32)}`;
  const elsewhere = `${"다".repeat(48)}${LONG}${"라".repeat(40)}`;
  const start = original.indexOf(LONG);
  const anchor = anchorFor(original, start, start + LONG.length);
  assert.equal(findByQuote(elsewhere, anchor), null);
  assert.equal(findByQuote(elsewhere, { ...anchor, occurrences: 2 }), null, "had a twin → may be the twin");
});

test("a quote that never had a twin survives its surroundings being rewritten", () => {
  const before = "처음에 쓴 앞 문장이다. 그다음 고유문구 하나를 넣고 뒤 문장으로 마무리했다.";
  const after = "완전히 새로 쓴 도입부가 길게 이어진 다음에 고유문구 하나만 남고 결말도 다르다.";
  const start = before.indexOf("고유문구");
  const anchor = anchorFor(before, start, start + 4);
  const at = after.indexOf("고유문구");

  assert.deepEqual(findByQuote(after, { ...anchor, occurrences: 1 }), { start: at, end: at + 4, uncertain: true });
  assert.equal(findByQuote(after, { ...anchor, occurrences: 2 }), null);
  assert.equal(findByQuote(after, anchor), null, "unknown (older anchor) → stay conservative");
});

test("without any context, one candidate is only a suggestion and several are none", () => {
  const anchor = { exact: "맛있다.", prefix: "", suffix: "", startOffset: 0 };
  assert.deepEqual(findByQuote("전혀 다른 글. 맛있다. 끝.", anchor), { start: 9, end: 13, uncertain: true });
  assert.equal(findByQuote("이건 맛있다. 저것도 맛있다.", anchor), null);
});

test("whitespace changes inside the quote are ignored; offsets stay in the original text", () => {
  const before = "냄비에 담고 중불에서 5분간 끓인다. 그 다음 식힌다.";
  const start = before.indexOf("중불에서 5분간");
  const anchor = anchorFor(before, start, start + "중불에서 5분간".length);
  for (const [variant, shown] of [
    ["중불에서\n5분간", "line break"],
    ["중불에서   5분간", "extra spaces"],
    ["중불에서5분간", "PDF text layers drop the space at a line end"],
  ]) {
    const after = before.replace("중불에서 5분간", variant);
    const hit = findByQuote(after, anchor)!;
    assert.equal(after.slice(hit.start, hit.end), variant, shown);
    assert.equal(hit.uncertain, undefined);
  }
});

test("editing the quoted words themselves keeps the comment, marked for confirmation", () => {
  const before = "냄비에 담고 뚜껑을 덮어 중불에서 5분간 끓인 다음 불을 끄고 식힌다.";
  const start = before.indexOf("중불에서 5분간");
  const anchor = anchorFor(before, start, start + "중불에서 5분간".length);
  const after = before.replace("중불에서 5분간", "약불에서 7분간");
  const hit = findByQuote(after, anchor)!;
  assert.equal(after.slice(hit.start, hit.end), "약불에서 7분간");
  assert.equal(hit.uncertain, true);

  assert.equal(findByQuote(before.replace("중불에서 5분간 ", ""), anchor), null, "deleted, not edited");
  assert.equal(
    findByQuote(before.replace("중불에서 5분간", "전자레인지로"), anchor),
    null,
    "replaced by something unrelated",
  );
});

test("T-11: a twin that inherits one side of the context after a deletion is still not it", () => {
  // Deleting the 2nd sentence pulls the 3rd up behind the 1st, so everything
  // after the surviving "만료 처리" matches perfectly.
  const s1 = "사용자 토큰을 로컬스토리지에 저장한다. 토큰은 만료 처리가 필요하다. ";
  const s2 = "같은 문장이 또 나온다: 토큰은 만료 처리가 필요하다. ";
  const s3 = "그리고 이 뒤로는 전혀 바뀌지 않은 문장이 길게 이어진다.";
  const full = s1 + s2 + s3;
  const start = full.lastIndexOf(NEEDLE);
  const anchor = { ...anchorFor(full, start, start + NEEDLE.length), occurrences: 2 };
  assert.equal(findByQuote(s1 + s3, anchor), null);
});

test("a sentence repeated verbatim: losing one copy asks instead of guessing", () => {
  // Typical manuscript: the same summary in the front matter and in the body.
  const summary = "헤이즐넛과 초콜릿 칩으로 풍미를 더하고 코코넛 밀크가 어우러진 부드럽고 달콤한 아이스크림 한 그릇을 소개한다.";
  const units = [`description: ${summary}`, "비건 아이스크림", summary, "재료를 준비한다."].map((text, i) => ({ id: `b${i}`, text }));
  const start = summary.indexOf("어우러진");
  const text = new QuoteIndex(units).describe(2, start, start + 4, "inline");
  assert.equal(text.lookalikes, 1);
  const anchor = { ...text, type: "inline" as const, blockId: "b2", startOffset: start };

  assert.equal(new QuoteIndex(units).find(anchor)!.unit, 2, "both present → its own block, no doubt");
  assert.equal(new QuoteIndex(units).find(anchor)!.uncertain, undefined);
  const survivor = new QuoteIndex(units.filter((u) => u.id !== "b2")).find(anchor)!;
  assert.equal(survivor.uncertain, true, "the body copy was deleted; the front matter one is only a guess");
});
