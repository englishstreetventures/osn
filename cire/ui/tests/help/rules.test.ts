import { describe, expect, it } from "vitest";

import { ADDRESS_LIMIT, isReplyAddress, TEXT_LIMIT, textProblem } from "../../src/help/rules";

const AT_LIMIT = `${"a".repeat(ADDRESS_LIMIT - "@example.test".length)}@example.test`;

const TAKEN = ["ana@example.test", "a@b", "ana+cire@example.test", "ána@exámple.test"];

const REFUSED = [
  "",
  "nobody",
  "@example.test",
  "ana@",
  "ana@one@two.test",
  "ana @example.test",
  "ana@example.test, ben@example.test",
  "ana@example.test;ben@example.test",
  "<ana@example.test>",
  '"ana"@example.test',
  "ana@example.test\nBcc: all@example.test",
  "ana@exam\u200Dple.test",
  "ana@exam\u2028ple.test",
  "ana\u0007@example.test",
];

describe("the address rule", () => {
  it.each(TAKEN)("takes one plain address: %j", (address) => {
    expect(isReplyAddress(address)).toBe(true);
  });

  it.each(REFUSED)("refuses anything else: %j", (address) => {
    expect(isReplyAddress(address)).toBe(false);
  });

  it("stops at 320 characters", () => {
    expect(isReplyAddress(AT_LIMIT)).toBe(true);
    expect(isReplyAddress(`a${AT_LIMIT}`)).toBe(false);
  });
});

describe("the text rule", () => {
  it.each([
    ["nothing", "", "empty"],
    ["spaces and lines alone", " \n\t ", "empty"],
    ["a word", "a", null],
    ["the limit", "a".repeat(TEXT_LIMIT), null],
    ["the limit with space round it", `  ${"a".repeat(TEXT_LIMIT)}\n`, null],
    ["one over the limit", "a".repeat(TEXT_LIMIT + 1), "long"],
  ])("counts after trimming: %s", (_, text, problem) => {
    expect(textProblem(text)).toBe(problem);
  });
});
