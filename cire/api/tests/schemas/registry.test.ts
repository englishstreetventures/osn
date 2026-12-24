import { describe, expect, it } from "bun:test";

import { Effect, Result, Schema } from "effect";

import { UpdateRegistrySettingsBody } from "../../src/schemas/registry";

const decode = (v: unknown) =>
  Effect.runSync(Effect.result(Schema.decodeUnknownEffect(UpdateRegistrySettingsBody)(v)));

describe("UpdateRegistrySettingsBody", () => {
  it("accepts a patch with the values its caller saw", () => {
    const out = decode({
      published: true,
      headline: "Gifts",
      expected: { published: false, headline: null },
    });
    expect(Result.isSuccess(out)).toBe(true);
  });

  it("accepts an empty patch and a patch with no expectations", () => {
    expect(Result.isSuccess(decode({}))).toBe(true);
    expect(Result.isSuccess(decode({ message: "No boxes" }))).toBe(true);
  });

  it("takes a day the calendar has for `shippingVisibleFrom`, and no other", () => {
    for (const day of ["2028-02-29", "2026-12-31", null]) {
      expect(Result.isSuccess(decode({ shippingVisibleFrom: day })), String(day)).toBe(true);
    }
    for (const day of ["2027-02-29", "2026-02-31", "2026-13-01", "2026-1-1", ""]) {
      expect(Result.isFailure(decode({ shippingVisibleFrom: day })), day).toBe(true);
    }
  });

  it("refuses an `expected` that is not an object of settings fields", () => {
    for (const body of [
      { expected: "x" },
      { published: true, expected: { published: "yes" } },
      { headline: "Gifts", expected: { headline: "x".repeat(10_000) } },
      { shippingVisibleFrom: null, expected: { shippingVisibleFrom: "next week" } },
    ]) {
      expect(Result.isFailure(decode(body))).toBe(true);
    }
  });
});
