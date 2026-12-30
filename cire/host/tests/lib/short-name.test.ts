import { describe, expect, it } from "vitest";

import { isolated, shortName } from "../../src/lib/short-name";

const graphemes = (text: string) => [...new Intl.Segmenter().segment(text)].length;

describe("shortName", () => {
  it.each([
    ["Ceremony", "Ceremony"],
    ["  Ceremony ", "Ceremony"],
    ["Welcome\r\n\r\n  drinks", "Welcome drinks"],
    ["Welcome\u2028drinks\u2029\tand\u00a0food", "Welcome drinks and food"],
    ["Rece\u0000ption", "Rece ption"],
    ["\u202Eevil\u202C \u2066a\u2069\u200F\u061C", "evil a"],
    ["Re\u00ADcep\u200Btion\uFEFF\u2060", "Reception"],
    ["\u3164\u115F\uFFA0", ""],
    ["Sangeet\u{E0041}\u{E0042}", "Sangeet"],
    [" \n\t ", ""],
    ["", ""],
  ])("makes %j one plain line", (given, line) => {
    expect(shortName(given)).toBe(line);
  });

  it.each(["می\u200Cخواهم", "ക്\u200D", "👩\u200D❤\uFE0F\u200D👩", "மெஹந்தி விழா", "Đám cưới"])(
    "leaves %s as it is written",
    (name) => {
      expect(shortName(name)).toBe(name);
    },
  );

  it("leaves a name of 80 characters whole, and cuts a longer one to 80 with an ellipsis", () => {
    const whole = "a".repeat(80);
    expect(shortName(whole)).toBe(whole);
    expect(shortName(`${whole}b`)).toBe(`${"a".repeat(79)}…`);
  });

  it("cuts between characters as a reader sees them, and leaves no space before the ellipsis", () => {
    const couple = "👩\u200D❤\uFE0F\u200D👩";
    expect(shortName(couple.repeat(80))).toBe(couple.repeat(80));
    expect(shortName(couple.repeat(81))).toBe(`${couple.repeat(79)}…`);
    expect(shortName(`${"a".repeat(78)} ${"b".repeat(20)}`)).toBe(`${"a".repeat(78)}…`);
  });

  it("stays short for a name of a few characters that carry thousands of marks", () => {
    expect(shortName(`Mehndi e${"\u0301".repeat(10_000)} night`)).toBe("Mehndi…");
  });

  it("stays short for a name of ten thousand line breaks and words", () => {
    const cut = shortName("Leave?\n".repeat(1_500));
    expect(graphemes(cut)).toBeLessThanOrEqual(80);
    expect(cut).not.toContain("\n");
  });
});

describe("isolated", () => {
  it("sets a right-to-left name apart, and leaves every other as it is", () => {
    expect(isolated("ערב חינה")).toBe("\u2068ערב חינה\u2069");
    expect(isolated("ليلة 2")).toBe("\u2068ليلة 2\u2069");
    for (const name of ["Ceremony", "மெஹந்தி விழா", "晚宴", ""]) expect(isolated(name)).toBe(name);
  });
});
