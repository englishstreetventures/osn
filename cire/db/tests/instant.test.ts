import { describe, expect, it } from "bun:test";

import { Temporal } from "@shared/temporal";

import { epochSecondsToInstant, toEpochSeconds } from "../src/instant";

const EPOCH = Temporal.Instant.fromEpochMilliseconds(0);
const LAST_SECOND = 8.64e12;

describe("toEpochSeconds", () => {
  it.each([
    ["2026-12-23T04:05:06Z", 1_797_998_706],
    ["2026-12-23T04:05:06.999999999Z", 1_797_998_706],
    ["1970-01-01T00:00:00.999Z", 0],
    ["1969-12-31T23:59:59.999Z", -1],
    ["1969-12-31T23:59:59Z", -1],
  ])("floors %s to whole seconds", (iso, seconds) => {
    expect(toEpochSeconds(Temporal.Instant.from(iso))).toBe(seconds);
  });
});

describe("epochSecondsToInstant", () => {
  it.each([
    [1_797_998_706, "2026-12-23T04:05:06Z"],
    [1.5, "1970-01-01T00:00:01.5Z"],
    [-1, "1969-12-31T23:59:59Z"],
    [LAST_SECOND, "+275760-09-13T00:00:00Z"],
    [-LAST_SECOND, "-271821-04-20T00:00:00Z"],
  ])("reads %p", (seconds, iso) => {
    expect(epochSecondsToInstant(seconds)).toEqual(Temporal.Instant.from(iso));
  });

  it.each([Number.NaN, Infinity, -Infinity, 1e300, LAST_SECOND + 1, -LAST_SECOND - 1])(
    "reads %p, which is no moment, as the epoch",
    (seconds) => {
      expect(epochSecondsToInstant(seconds)).toEqual(EPOCH);
    },
  );
});
