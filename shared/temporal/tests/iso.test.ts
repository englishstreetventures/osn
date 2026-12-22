import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, test } from "vitest";

describe("isoToEpochMilliseconds", () => {
  test.each([
    ["2026-12-17T10:00:00.000Z", 1_797_501_600_000],
    ["2026-12-17T10:00:00Z", 1_797_501_600_000],
    ["2026-12-17T21:00:00.250+11:00", 1_797_501_600_250],
  ])("reads %s", (iso, milliseconds) => {
    expect(isoToEpochMilliseconds(iso)).toBe(milliseconds);
  });

  test("answers NaN for text that names no time, and does not throw", () => {
    expect(isoToEpochMilliseconds("soon")).toBeNaN();
  });
});

describe("epochMillisecondsToIso", () => {
  test("always writes three digits of milliseconds, as the API's own times do", () => {
    expect(epochMillisecondsToIso(1_797_501_600_000)).toBe("2026-12-17T10:00:00.000Z");
    expect(epochMillisecondsToIso(1_797_501_600_250)).toBe("2026-12-17T10:00:00.250Z");
  });

  test("drops a fraction of a millisecond", () => {
    expect(epochMillisecondsToIso(1_797_501_600_000.7)).toBe("2026-12-17T10:00:00.000Z");
  });
});
