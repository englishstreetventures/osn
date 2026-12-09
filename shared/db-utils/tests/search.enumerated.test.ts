import { describe, expect, it } from "vitest";

import { escapeLike, handlePrefixRange, tokeniseQuery } from "../src/search";

function* stringsUpTo(alphabet: readonly string[], maxLength: number): Generator<string> {
  let values = [""];
  yield "";
  for (let length = 1; length <= maxLength; length++) {
    values = values.flatMap((prefix) => alphabet.map((char) => prefix + char));
    yield* values;
  }
}

const handleChars = [..."abcdefghijklmnopqrstuvwxyz0123456789_"];
const isHandleChar = (char: string) => handleChars.includes(char);

describe("handlePrefixRange — range membership is exactly prefix matching", () => {
  it("accepts exactly the test's handle alphabet as single characters", () => {
    const accepted: string[] = [];
    for (let unit = 0; unit <= 0xffff; unit++) {
      const char = String.fromCharCode(unit);
      if (handlePrefixRange(char) !== null) accepted.push(char);
    }
    expect(accepted.toSorted()).toEqual(handleChars.toSorted());
  });

  const successorOf = (value: string) =>
    value.slice(0, -1) + String.fromCharCode(value.charCodeAt(value.length - 1) + 1);

  const handleQueries = [
    ...stringsUpTo(handleChars, 2),
    "a_b",
    "abc123",
    "zzzzzzzzzz",
    "0_",
    "user_99z",
  ].filter(Boolean);
  const tails = [...handleChars, "a0_", "zz", "_9a"];

  it("h is in the returned range iff h starts with q", () => {
    const mismatches: string[] = [];
    let inside = 0;
    let outside = 0;
    for (const query of handleQueries) {
      const range = handlePrefixRange(query);
      if (range === null) {
        mismatches.push(`query=${query}: no range`);
        continue;
      }
      const stem = query.slice(0, -1);
      const upper = successorOf(query);
      const handles = [
        query,
        stem,
        upper,
        upper + "a",
        ...tails.map((tail) => query + tail),
        ...handleChars,
        ...handleChars.map((char) => stem + char),
        ...handleChars.map((char) => stem + char + "a"),
      ];
      for (const handle of handles) {
        const inRange = handle >= range.lower && handle < range.upper;
        if (inRange) inside++;
        else outside++;
        if (inRange !== handle.startsWith(query)) {
          mismatches.push(`query=${query}, handle=${handle}, inRange=${inRange}`);
        }
      }
    }
    expect(mismatches).toEqual([]);
    expect(inside).toBeGreaterThan(0);
    expect(outside).toBeGreaterThan(0);
  });

  it("returns a range for exactly the queries that can prefix a handle", () => {
    const alphabet = ["a", "z", "0", "9", "_", "A", "%", "\\", " ", "é", "日"];
    for (const query of [...stringsUpTo(alphabet, 3), "@alice", "a-b", "a\nb"]) {
      const canPrefixAHandle = query.length > 0 && [...query].every(isHandleChar);
      expect(handlePrefixRange(query) !== null, `query=${query}`).toBe(canPrefixAHandle);
    }
  });
});

const metaHeavyInputs = [
  ...stringsUpTo(["a", "B", "1", "%", "_", "\\", " ", "-"], 3),
  "a%_\\ B-1",
  "é%日_\\",
  "a".repeat(40),
];

const unicodeInputs = [
  "日本語",
  "café",
  "👋🏽",
  "a\n%b",
  "\0_\\",
  "foo\r\nbar",
  "\u{1D11E}",
  "%\u{1F600}_",
  "\\\u{10FFFF}",
  "\uD800",
  "\uDFFF",
  "a\uD800%",
  "_\uDC00\\",
  "\uDC00\uD800",
];

const unescapeLike = (value: string) => value.replace(/\\([\s\S])/g, "$1");

describe("escapeLike — escaping is lossless and total", () => {
  it("round-trips: unescaping an escaped string returns the original", () => {
    for (const value of metaHeavyInputs) {
      expect(unescapeLike(escapeLike(value)), `value=${value}`).toBe(value);
    }
  });

  it("round-trips across scripts, control characters, astral characters and lone surrogates", () => {
    for (const value of unicodeInputs) {
      expect(unescapeLike(escapeLike(value)), `value=${JSON.stringify(value)}`).toBe(value);
    }
  });

  it("leaves no unescaped metacharacter behind", () => {
    for (const value of [...metaHeavyInputs, ...unicodeInputs]) {
      const literalRemainder = escapeLike(value).replace(/\\[\s\S]/g, "");
      expect(literalRemainder, `value=${JSON.stringify(value)}`).not.toMatch(/[\\%_]/);
    }
  });
});

describe("tokeniseQuery — the LIKE metacharacters survive tokenisation", () => {
  const queryInputs = [
    ...stringsUpTo(
      ["a", "B", "1", "%", "_", "\\", " ", "\t", ",", ".", "-", "@", "'", "/", "é", "日"],
      3,
    ),
    "Smith, John",
    "é% 日_\\foo",
  ];

  const countOf = (haystack: string, needle: string) => haystack.split(needle).length - 1;

  it("preserves every %, _ and \\ from the query in the tokens", () => {
    for (const query of queryInputs) {
      const joined = tokeniseQuery(query).join("");
      for (const meta of ["%", "_", "\\"] as const) {
        expect(countOf(joined, meta), `query=${query}, meta=${meta}`).toBe(countOf(query, meta));
      }
    }
  });

  it("only ever drops separator characters — tokens are a subsequence of the query", () => {
    for (const query of queryInputs) {
      let cursor = 0;
      for (const token of tokeniseQuery(query)) {
        expect(token.length).toBeGreaterThan(0);
        const at = query.indexOf(token, cursor);
        expect(at, `query=${query}, token=${token}`).toBeGreaterThanOrEqual(0);
        cursor = at + token.length;
      }
    }
  });
});
