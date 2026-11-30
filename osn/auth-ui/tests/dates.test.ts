import { describe, expect, it } from "vitest";

import { daysAgo } from "../src/dates";

/**
 * "Last used …" in words, from a fixed `now`: calendar days in the reader's
 * time zone, then weeks, months and years, never "last week", and a time
 * ahead of `now` as today. Each boundary is held on both sides.
 */
const NOW = new Date(2026, 10, 30, 12, 0, 0);
const daysBefore = (days: number, hour = 12) =>
  Math.floor(new Date(2026, 10, 30 - days, hour, 0, 0).getTime() / 1000);

describe("daysAgo", () => {
  it.each([
    [0, "today"],
    [1, "yesterday"],
    [6, "6 days ago"],
    [7, "1 week ago"],
    [29, "4 weeks ago"],
    [30, "1 month ago"],
    [200, "6 months ago"],
    [359, "11 months ago"],
    // Twelve 30-day months come before 365 days: a year, never "12 months".
    [360, "1 year ago"],
    [364, "1 year ago"],
    [365, "1 year ago"],
    [800, "2 years ago"],
  ])("%i days before reads %s", (days, words) => {
    expect(daysAgo(daysBefore(days), NOW)).toBe(words);
  });

  it("counts calendar days, so late last night is yesterday an hour later", () => {
    const justAfterMidnight = new Date(2026, 10, 30, 0, 30, 0);
    const lateLastNight = Math.floor(new Date(2026, 10, 29, 23, 30, 0).getTime() / 1000);
    expect(daysAgo(lateLastNight, justAfterMidnight)).toBe("yesterday");
  });

  it("reads a time ahead of the clock as today", () => {
    expect(daysAgo(daysBefore(-2), NOW)).toBe("today");
  });
});
