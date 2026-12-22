import { describe, expect, it } from "vitest";

import { costOf, highestCost } from "../src/price";

describe("the price of a Haiku 5.5 call", () => {
  it("rounds a call's cost up once, at the end, not once for each part", () => {
    expect(costOf("claude-haiku-5-5", { inputTokens: 3, outputTokens: 1 })).toBe(1);
  });

  it("charges a prompt of more than 100,000 tokens at the higher rate, and one of exactly 100,000 at the lower", () => {
    expect(costOf("claude-haiku-5-5", { inputTokens: 100_000, outputTokens: 0 })).toBe(10_000);
    expect(costOf("claude-haiku-5-5", { inputTokens: 100_001, outputTokens: 0 })).toBe(50_001);
  });

  it("holds at the higher rate once the bytes and the allowance pass the threshold together", () => {
    expect(highestCost("claude-haiku-5-5", 98_001, 100)).toBe(50_251);
  });
});
