import { describe, expect, it } from "vitest";

import { profileInitials } from "../../src/lib/utils";

describe("profileInitials", () => {
  it("takes the display name over the handle", () => {
    expect(profileInitials({ displayName: "ada lovelace", handle: "zed" })).toBe("AD");
  });

  it("falls back to the handle when the display name is blank", () => {
    expect(profileInitials({ displayName: "   ", handle: "zed" })).toBe("ZE");
    expect(profileInitials({ displayName: null, handle: "zed" })).toBe("ZE");
  });

  it("keeps a joined emoji and a combining mark whole", () => {
    const family = "\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}";
    expect(profileInitials({ displayName: `${family}x`, handle: "fam" })).toBe(`${family}X`);
    expect(profileInitials({ displayName: "émile", handle: "emile" })).toBe("ÉM");
  });

  it("draws a question mark for no one", () => {
    expect(profileInitials(null)).toBe("?");
  });
});
