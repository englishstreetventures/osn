import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, it } from "vitest";

import { countdownWords, daysUntil, formatEventDay } from "../../src/lib/event-day";

const two = (n: number) => String(n).padStart(2, "0");
const at = (y: number, mo: number, d: number, h = 9) =>
  isoToEpochMilliseconds(`${y}-${two(mo)}-${two(d)}T${two(h)}:00:00`);

describe("daysUntil", () => {
  it("counts whole local days, whatever the hour", () => {
    expect(daysUntil("2026-10-01", at(2026, 10, 1, 0))).toBe(0);
    expect(daysUntil("2026-10-01", at(2026, 10, 1, 23))).toBe(0);
    expect(daysUntil("2026-10-02", at(2026, 10, 1, 23))).toBe(1);
    expect(daysUntil("2026-09-30", at(2026, 10, 1, 0))).toBe(-1);
  });

  it("counts a whole day across a daylight-saving change, either way", () => {
    expect(daysUntil("2026-10-05", at(2026, 10, 3))).toBe(2);
    expect(daysUntil("2027-04-05", at(2027, 4, 3))).toBe(2);
    expect(daysUntil("2026-10-03", at(2026, 10, 5))).toBe(-2);
  });

  it("gives nothing for a value that is not a date", () => {
    for (const value of ["", "soon", "2026-1-2", "2026-10-01T00:00", "x2026-10-01"]) {
      expect(daysUntil(value, at(2026, 10, 1))).toBeNull();
    }
  });
});

describe("formatEventDay", () => {
  it("names the weekday, the day, the month and the year", () => {
    expect(formatEventDay("2026-10-01")).toMatch(/^Thursday,? 1 October 2026$/);
  });

  it("hands back a value that is not a date", () => {
    for (const value of ["soon", "2026-10-01T00:00", "x2026-10-01"]) {
      expect(formatEventDay(value)).toBe(value);
    }
  });
});

describe("countdownWords", () => {
  it.each([
    [142, "142", "days to go"],
    [1, "1", "day to go"],
    [0, "Today", ""],
  ])("says %i as %s %s", (days, figure, unit) => {
    expect(countdownWords(days)).toEqual({ figure, unit });
  });
});
