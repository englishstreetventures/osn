import { isMainThread } from "node:worker_threads";

import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { afterAll, describe, expect, it, vi } from "vitest";

import { formatDayLabel, formatStampDate, formatTimeRange } from "../../src/lib/calendar";
import {
  clockLabel,
  localClock,
  localDaysBetween,
  localMidnight,
  timeLabel,
} from "../../src/lib/local-time";
import {
  deriveEndFromDuration,
  formatTime,
  localToIso,
  toDatetimeLocal,
} from "../../src/lib/utils";

vi.hoisted(() => vi.stubEnv("TZ", "America/Los_Angeles"));

afterAll(() => {
  vi.unstubAllEnvs();
});

const at = isoToEpochMilliseconds;
const EVENING = at("2026-10-31T02:30:00.000Z");

it.runIf(isMainThread)("reads this file's clock west of UTC", () => {
  expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("America/Los_Angeles");
});

describe("a time after 5 PM in Los Angeles, already the next day in UTC", () => {
  it("is shown on the reader's day and clock", () => {
    expect(localClock(EVENING)).toEqual({
      day: "2026-10-30",
      dayOfMonth: 30,
      hour: 19,
      minute: 30,
    });
    expect(clockLabel(EVENING)).toBe("7:30 PM");
    expect(formatStampDate(EVENING)).toEqual({ month: "OCT", day: 30, weekday: "FRI" });
    expect(formatTimeRange("2026-10-31T02:00:00.000Z", "2026-10-31T07:05:00.000Z")).toBe(
      "7 PM – 12:05 AM",
    );
  });

  it("is Today until the reader's midnight, then Tomorrow, a weekday, and a date", () => {
    const noon = at("2026-10-30T19:00:00Z");
    expect(formatDayLabel(EVENING, noon)).toBe("Today");
    expect(formatDayLabel(at("2026-10-31T06:59:59Z"), noon)).toBe("Today");
    expect(formatDayLabel(at("2026-10-31T07:00:00Z"), noon)).toBe("Tomorrow");
    expect(formatDayLabel(at("2026-11-05T19:00:00Z"), noon)).toBe("Thursday");
    expect(formatDayLabel(at("2026-11-06T20:00:00Z"), noon)).toBe("Fri, Nov 6");
    expect(formatDayLabel(at("2026-10-29T19:00:00Z"), noon)).toBe("Thu, Oct 29");
  });
});

describe("over the night the clocks go back, a day of 25 hours", () => {
  it("counts days and finds midnight by the calendar", () => {
    const saturday = at("2026-10-31T19:00:00Z");
    expect(epochMillisecondsToIso(localMidnight(saturday, 1))).toBe("2026-11-01T07:00:00.000Z");
    expect(epochMillisecondsToIso(localMidnight(saturday, 2))).toBe("2026-11-02T08:00:00.000Z");
    expect(localDaysBetween(at("2026-11-02T08:00:00Z"), saturday)).toBe(2);
    expect(localDaysBetween(at("2026-11-02T07:59:00Z"), saturday)).toBe(1);
  });
});

describe("a datetime-local field", () => {
  it("holds the reader's clock, rounded up to the minute, and reads back as UTC", () => {
    expect(toDatetimeLocal(at("2026-10-31T02:29:00.001Z"))).toBe("2026-10-30T19:30");
    expect(toDatetimeLocal(EVENING)).toBe("2026-10-30T19:30");
    expect(localToIso("2026-10-30T19:30")).toBe("2026-10-31T02:30:00.000Z");
    expect(deriveEndFromDuration("2026-10-30T23:15", 2)).toBe("2026-10-31T01:15");
    expect(deriveEndFromDuration("2026-10-31T23:30", 3)).toBe("2026-11-01T01:30");
  });
});

describe("a reader who changes zone with the page open", () => {
  it.runIf(isMainThread)("reads the next label on the new clock", () => {
    const label = () =>
      timeLabel(EVENING, { weekday: "short", hour: "numeric", minute: "2-digit" }, "en-US");
    expect(label()).toBe("Fri 7:30 PM");
    vi.stubEnv("TZ", "Asia/Tokyo");
    try {
      expect(label()).toBe("Sat 11:30 AM");
      expect(formatStampDate(EVENING)).toEqual({ month: "OCT", day: 31, weekday: "SAT" });
    } finally {
      vi.stubEnv("TZ", "America/Los_Angeles");
    }
  });

  it("keeps a label with a zone of its own on that zone", () => {
    const venue = { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" } as const;
    expect(timeLabel(EVENING, { ...venue, hour12: false }, "en-GB")).toBe("02:30");
    expect(timeLabel(EVENING, { ...venue, timeZone: "Asia/Tokyo", hour12: false }, "en-GB")).toBe(
      "11:30",
    );
  });
});

describe("text that is no time", () => {
  it("shows nothing, never today or a thrown error", () => {
    expect(formatTime("nope")).toBe("");
    expect(formatTimeRange("nope", null)).toBe("");
    expect(formatDayLabel(Number.NaN)).toBe("");
    expect(formatStampDate(Number.NaN)).toEqual({ month: "", day: undefined, weekday: "" });
    expect(localMidnight(Number.NaN)).toBeNaN();
    expect(toDatetimeLocal(Number.NaN)).toBe("");
  });
});
