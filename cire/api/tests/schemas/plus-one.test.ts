import { describe, expect, it } from "bun:test";

import { Schema } from "effect";

import {
  PLUS_ONE_NAME_MAX,
  PLUS_ONE_REMOVALS_MAX,
  PlusOneNameBody,
  PlusOnePermissionBody,
  PlusOnePermissionParseOptions,
} from "../../src/schemas/plus-one";

const dec = <A>(s: Schema.Codec<A>, v: unknown) => Schema.decodeUnknownResult(s)(v);
const tag = (v: unknown) => dec(PlusOneNameBody, v)._tag;

describe("PlusOneNameBody", () => {
  it("accepts a name at the bound on each half, and refuses one past it", () => {
    const at = "x".repeat(PLUS_ONE_NAME_MAX);
    const past = "x".repeat(PLUS_ONE_NAME_MAX + 1);
    expect(tag({ firstName: at, lastName: at })).toBe("Success");
    expect(tag({ firstName: past })).toBe("Failure");
    expect(tag({ firstName: "Sam", lastName: past })).toBe("Failure");
  });

  it("refuses a blank first name, and allows an empty last name", () => {
    expect(tag({ firstName: "" })).toBe("Failure");
    expect(tag({ firstName: " \t " })).toBe("Failure");
    expect(tag({ firstName: "Sam", lastName: "" })).toBe("Success");
  });

  it("defaults the last name to empty", () => {
    const result = dec(PlusOneNameBody, { firstName: "Sam" });
    expect(result._tag).toBe("Success");
    if (result._tag === "Success") expect(result.success.lastName).toBe("");
  });

  it("refuses control, format and separator characters, on both halves", () => {
    for (const code of [
      0x00, 0x09, 0x1f, 0x7f, 0x9f, 0xad, 0x200b, 0x200e, 0x200f, 0x061c, 0xfeff, 0x202a, 0x202e,
      0x2066, 0x2069, 0x206a, 0x2028, 0x2029, 0x115f, 0x1160, 0x3164, 0xffa0, 0x2800,
    ]) {
      const char = String.fromCodePoint(code);
      expect(tag({ firstName: `Sam${char}X` })).toBe("Failure");
      expect(tag({ firstName: "Sam", lastName: `Guest${char}X` })).toBe("Failure");
    }
  });

  it("refuses a first name that shows nothing, however it is made", () => {
    for (const blank of ["\u200b", "\u3164", "\u2800", " \u00a0 ", "-", "'"]) {
      expect(tag({ firstName: blank })).toBe("Failure");
    }
  });

  it("accepts spaces, the joiners, and names in any script", () => {
    for (const code of [0x20, 0xa0, 0x202f]) {
      expect(tag({ firstName: `Sam${String.fromCodePoint(code)}x` })).toBe("Success");
    }
    expect(tag({ firstName: "\u0915\u094d\u200d\u0937", lastName: "\u0645\u200c\u06cc" })).toBe(
      "Success",
    );
    expect(tag({ firstName: "Zoë", lastName: "Nguyễn-Ōkubo" })).toBe("Success");
    expect(tag({ firstName: "अनन्या", lastName: "राव" })).toBe("Success");
    expect(tag({ firstName: "O'Brien", lastName: "de la Cruz" })).toBe("Success");
  });

  it("refuses a non-string name", () => {
    expect(tag({ firstName: 7 })).toBe("Failure");
    expect(tag({ firstName: "Sam", lastName: null })).toBe("Failure");
  });
});

describe("PlusOnePermissionBody", () => {
  const permission = (v: unknown) =>
    Schema.decodeUnknownResult(PlusOnePermissionBody, PlusOnePermissionParseOptions)(v);
  const sam = { guestId: "g_sam", firstName: "Sam", lastName: "Lee" };

  it("defaults the confirmed removals to none", () => {
    const result = permission({ allowed: false });
    expect(result._tag === "Success" && result.success.removePlusOnes).toEqual([]);
  });

  it("carries each confirmed plus-one's id and both halves of their name, as sent", () => {
    const echoed = { guestId: "g_sam", firstName: " Sam", lastName: "" };
    const result = permission({ allowed: false, removePlusOnes: [echoed] });
    expect(result._tag === "Success" && result.success.removePlusOnes).toEqual([echoed]);
  });

  it("refuses a missing or non-boolean `allowed`", () => {
    for (const body of [{}, { allowed: "true" }, { allowed: 1 }]) {
      expect(permission(body)._tag).toBe("Failure");
    }
  });

  it("refuses the old boolean flags and any other key it does not know", () => {
    for (const body of [
      { allowed: false, removePlusOne: true },
      { allowed: false, removePlusOnes: true },
      { allowed: false, removePlusOnes: [sam], confirm: true },
    ]) {
      expect(permission(body)._tag).toBe("Failure");
    }
  });

  it("refuses an entry without its id or either half of the name, or with keys of its own", () => {
    for (const entry of [
      { firstName: "Sam", lastName: "Lee" },
      { guestId: "", firstName: "Sam", lastName: "Lee" },
      { guestId: "g_sam", lastName: "Lee" },
      { guestId: "g_sam", firstName: "Sam" },
      { guestId: "g_sam", firstName: "Sam", lastName: null },
      { ...sam, name: "Sam Lee" },
    ]) {
      expect(permission({ allowed: false, removePlusOnes: [entry] })._tag).toBe("Failure");
    }
  });

  it("bounds the list, each id and each name", () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ ...sam, guestId: `g_${i}` }));
    expect(permission({ allowed: false, removePlusOnes: many(PLUS_ONE_REMOVALS_MAX) })._tag).toBe(
      "Success",
    );
    expect(
      permission({ allowed: false, removePlusOnes: many(PLUS_ONE_REMOVALS_MAX + 1) })._tag,
    ).toBe("Failure");
    const long = "x".repeat(PLUS_ONE_NAME_MAX + 1);
    for (const entry of [
      { ...sam, guestId: "g".repeat(65) },
      { ...sam, firstName: long },
      { ...sam, lastName: long },
    ]) {
      expect(permission({ allowed: false, removePlusOnes: [entry] })._tag).toBe("Failure");
    }
    expect(
      permission({
        allowed: false,
        removePlusOnes: [
          { guestId: "g".repeat(64), firstName: "x".repeat(PLUS_ONE_NAME_MAX), lastName: "" },
        ],
      })._tag,
    ).toBe("Success");
  });
});
