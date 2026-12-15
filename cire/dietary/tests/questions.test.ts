import { describe, expect, it } from "bun:test";

import { hasHiddenCharacter, hasVisibleText, normaliseRsvpText } from "../src/index";

describe("hasHiddenCharacter", () => {
  it.each([
    ["a NUL", "Chicken\u0000"],
    ["a line break", "Chicken\nor fish"],
    ["a tab", "Chicken\tfish"],
    ["a zero-width space", "Chick​en"],
    ["a right-to-left override", "Fish ‮esoohc"],
    ["a byte-order mark", "﻿Fish"],
    ["a line separator", "Fish Chicken"],
    ["a paragraph separator", "Fish Chicken"],
    ["a Hangul filler", "ㅤ"],
    ["a halfwidth Hangul filler", "Fishﾠ"],
    ["a Hangul choseong filler", "ᅟFish"],
    ["a Hangul jungseong filler", "Fishᅠ"],
    ["a blank Braille pattern", "⠀"],
  ])("refuses text with %s", (_, value) => {
    expect(hasHiddenCharacter(value)).toBe(true);
  });

  it.each([
    ["plain words", "Chicken or fish?"],
    ["accents and other scripts", "Crème brûlée, 寿司, ਪਨੀਰ"],
    ["an emoji built with a joiner", "Family 👨‍👩‍👧"],
    ["a word written with a non-joiner", "می‌خواهم"],
  ])("accepts %s", (_, value) => {
    expect(hasHiddenCharacter(value)).toBe(false);
  });
});

describe("hasVisibleText", () => {
  it.each([
    ["a joiner", "\u200D"],
    ["a non-joiner", "\u200C"],
    ["a variation selector", "\uFE0F"],
    ["a combining grapheme joiner", "\u034F"],
    ["a Mongolian variation selector", "\u180B"],
    ["a supplementary variation selector", "\u{E0100}"],
    ["several of them with a space between", "\u200D \uFE0F\u034F"],
  ])("refuses a text made only of %s", (_, value) => {
    expect(hasVisibleText(value)).toBe(false);
  });

  it.each([
    ["a letter", "A"],
    ["a question mark", "?"],
    ["an emoji", "\u{1F41F}"],
    ["an emoji drawn by its variation selector", "\u2764\uFE0F"],
    ["an emoji built with joiners", "\u{1F468}\u200D\u{1F467}"],
  ])("accepts a text of %s", (_, value) => {
    expect(hasVisibleText(value)).toBe(true);
  });
});

describe("normaliseRsvpText", () => {
  it("folds compatibility forms, so lookalike text compares equal", () => {
    expect(normaliseRsvpText("ＣＨＩＣＫＥＮ")).toBe("CHICKEN");
    expect(normaliseRsvpText("ﬁsh")).toBe("fish");
    expect(normaliseRsvpText("Café")).toBe("Café");
  });

  it("trims the ends and keeps the space inside", () => {
    expect(normaliseRsvpText("  Slow-cooked lamb 　")).toBe("Slow-cooked lamb");
    expect(normaliseRsvpText("   ")).toBe("");
  });
});
