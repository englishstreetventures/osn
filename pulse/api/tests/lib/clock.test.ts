import { Temporal } from "@shared/temporal";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { MomentFromString, parseMoment, toIso } from "../../src/lib/clock";

const read = (text: string): string | null => {
  const at = parseMoment(text);
  return at && toIso(at);
};

describe("parseMoment", () => {
  it.each([
    ["2030-06-01T10:00:00Z", "2030-06-01T10:00:00.000Z"],
    ["2030-06-01T10:00:00.5+10:00", "2030-06-01T00:00:00.500Z"],
    ["2030-09-01", "2030-09-01T00:00:00.000Z"],
    ["2030-02-31T00:00:00Z", "2030-03-03T00:00:00.000Z"],
    ["9999-12-31T23:59:59.999Z", "9999-12-31T23:59:59.999Z"],
    ["0000-01-01T00:00:00Z", "0000-01-01T00:00:00.000Z"],
  ])("reads %s", (text, iso) => {
    expect(read(text)).toBe(iso);
  });

  it.each([
    "",
    "nope",
    "20300901T000000Z",
    "+010000-01-01T00:00:00Z",
    "+275760-09-13T00:00:00Z",
    "-000001-12-31T23:59:59.999Z",
    "0000-01-01T00:00:00+00:01",
  ])("refuses %p", (text) => {
    expect(read(text)).toBeNull();
  });
});

describe("MomentFromString", () => {
  const decode = (text: unknown) =>
    Effect.runSync(Effect.option(Schema.decodeUnknownEffect(MomentFromString)(text)));

  it("decodes text to an Instant and refuses text that is no time", () => {
    expect(decode("2030-06-01T10:00:00Z")).toMatchObject({ _tag: "Some" });
    expect(decode("nope")).toMatchObject({ _tag: "None" });
    expect(decode(1_900_000_000)).toMatchObject({ _tag: "None" });
    expect(Schema.decodeUnknownSync(MomentFromString)("2030-06-01T10:00:00Z")).toEqual(
      Temporal.Instant.from("2030-06-01T10:00:00Z"),
    );
  });
});

describe("toIso", () => {
  it("keeps three digits of milliseconds, which an Instant's own text drops", () => {
    expect(toIso(Temporal.Instant.from("2030-06-01T10:00:00Z"))).toBe("2030-06-01T10:00:00.000Z");
  });

  it.each([
    ["-000001-12-31T00:01:00Z", "0000-01-01T00:00:00.000Z"],
    ["+010000-01-15T00:00:00Z", "9999-12-31T23:59:59.999Z"],
  ])("writes %s as the nearest moment a four-digit year can name", (text, wire) => {
    expect(toIso(Temporal.Instant.from(text))).toBe(wire);
  });
});
