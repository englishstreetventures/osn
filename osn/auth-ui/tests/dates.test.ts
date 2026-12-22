import { Temporal } from "@shared/temporal";
import { describe, expect, it } from "vitest";

import { daysAgo } from "../src/dates";

const local = (wall: string) =>
  Temporal.PlainDateTime.from(wall).toZonedDateTime(Temporal.Now.timeZoneId());
const NOW = local("2026-11-30T12:00");
const daysBefore = (days: number, hour = 12) =>
  NOW.subtract({ days }).withPlainTime({ hour }).epochMilliseconds / 1000;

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
    [360, "1 year ago"],
    [364, "1 year ago"],
    [365, "1 year ago"],
    [800, "2 years ago"],
  ])("%i days before reads %s", (days, words) => {
    expect(daysAgo(daysBefore(days), NOW.toInstant())).toBe(words);
  });

  it("counts calendar days, so late last night is yesterday an hour later", () => {
    const justAfterMidnight = local("2026-11-30T00:30").toInstant();
    const lateLastNight = local("2026-11-29T23:30").epochMilliseconds / 1000;
    expect(daysAgo(lateLastNight, justAfterMidnight)).toBe("yesterday");
  });

  it("reads a time ahead of the clock as today", () => {
    expect(daysAgo(daysBefore(-2), NOW.toInstant())).toBe("today");
  });
});
