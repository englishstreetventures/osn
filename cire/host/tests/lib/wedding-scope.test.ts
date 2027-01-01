import { beforeEach, describe, expect, it } from "vitest";

import {
  __resetWeddingScope,
  closeWeddingScope,
  isWeddingClosed,
  openWeddingScope,
} from "../../src/lib/wedding-scope";

beforeEach(() => __resetWeddingScope());

describe("wedding-scope", () => {
  it("closes one wedding without touching another", () => {
    closeWeddingScope("wed_a");
    expect(isWeddingClosed("wed_b")).toBe(false);
  });

  it("stays open until the last of its scopes ends", () => {
    openWeddingScope("wed_a");
    openWeddingScope("wed_a");
    closeWeddingScope("wed_a");
    expect(isWeddingClosed("wed_a")).toBe(false);
    closeWeddingScope("wed_a");
    expect(isWeddingClosed("wed_a")).toBe(true);
  });
});
