import assert from "node:assert/strict";
import { test } from "node:test";
import { findByQuote } from "../src/anchor/quote-match.ts";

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
