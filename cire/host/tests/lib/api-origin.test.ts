import { describe, expect, it } from "vitest";

import { resolveApiUrl } from "../../src/lib/api-origin";

describe("resolveApiUrl", () => {
  it("keeps an empty value rather than skipping it", () => {
    expect(resolveApiUrl("", "https://legacy.example.test")).toBe("");
  });
});
