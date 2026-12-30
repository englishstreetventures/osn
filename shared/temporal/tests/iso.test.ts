import {
  epochMillisecondsToIso,
  epochMillisecondsToLocalIso,
  isoToEpochMilliseconds,
} from "@shared/temporal/iso";
import { afterEach, describe, expect, test, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
});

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

describe("epochMillisecondsToLocalIso", () => {
  const NIGHT = isoToEpochMilliseconds("2026-12-17T14:05:03.007Z");
  const EVENING = isoToEpochMilliseconds("2026-12-18T02:05:03.007Z");

  test.each([
    ["Australia/Sydney", NIGHT, "2026-12-18T01:05:03.007"],
    ["America/Los_Angeles", EVENING, "2026-12-17T18:05:03.007"],
    ["Asia/Kolkata", NIGHT, "2026-12-17T19:35:03.007"],
  ])("writes the clock of a reader in %s, and its day", (zone, at, text) => {
    vi.stubEnv("TZ", zone);
    expect(epochMillisecondsToLocalIso(at)).toBe(text);
  });

  test("takes the offset each side of a clock change is on", () => {
    vi.stubEnv("TZ", "Australia/Sydney");
    const change = isoToEpochMilliseconds("2026-10-03T16:00:00Z");
    expect(epochMillisecondsToLocalIso(change - 1)).toBe("2026-10-04T01:59:59.999");
    expect(epochMillisecondsToLocalIso(change)).toBe("2026-10-04T03:00:00.000");
  });

  test("pads every part to its width", () => {
    vi.stubEnv("TZ", "UTC");
    const at = isoToEpochMilliseconds("0987-01-02T09:05:03.007Z");
    expect(epochMillisecondsToLocalIso(at)).toBe("0987-01-02T09:05:03.007");
  });

  test("comes back through isoToEpochMilliseconds", () => {
    vi.stubEnv("TZ", "America/St_Johns");
    expect(isoToEpochMilliseconds(epochMillisecondsToLocalIso(NIGHT))).toBe(NIGHT);
  });

  test("follows a reader who changes zone", () => {
    vi.stubEnv("TZ", "Australia/Sydney");
    expect(epochMillisecondsToLocalIso(NIGHT).slice(0, 13)).toBe("2026-12-18T01");
    vi.stubEnv("TZ", "Europe/London");
    expect(epochMillisecondsToLocalIso(NIGHT).slice(0, 13)).toBe("2026-12-17T14");
  });

  test("throws on a number that is no time, as epochMillisecondsToIso does", () => {
    expect(() => epochMillisecondsToLocalIso(Number.NaN)).toThrow(RangeError);
  });
});
