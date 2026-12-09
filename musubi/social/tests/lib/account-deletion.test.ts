import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { localDay } from "../../src/lib/account-deletion";

const seconds = (iso: string) => Date.parse(iso) / 1_000;

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.TZ;
});
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

describe("localDay", () => {
  it("gives a reader behind UTC the day before the UTC day, when the instant is early in UTC", () => {
    process.env.TZ = "America/Los_Angeles";
    const day = localDay(seconds("2026-12-07T03:00:00Z"));
    expect(day.date).toBe("2026-12-06");
    expect(day.words).toContain("6");
    expect(day.words).toContain("Sunday");
  });

  it("gives a reader ahead of UTC the day after the UTC day, when the instant is late in UTC", () => {
    process.env.TZ = "Pacific/Auckland";
    const day = localDay(seconds("2026-12-06T20:00:00Z"));
    expect(day.date).toBe("2026-12-07");
    expect(day.words).toContain("Monday");
  });

  it("puts an instant just after local midnight on that day, not the one before", () => {
    process.env.TZ = "Europe/London";
    const day = localDay(seconds("2026-12-07T00:01:00Z"));
    expect(day.date).toBe("2026-12-07");
    expect(day.words).toContain("Monday");
  });

  it("puts an instant just before local midnight on that day, not the one after", () => {
    process.env.TZ = "Asia/Tokyo";
    const day = localDay(seconds("2026-12-07T14:59:00Z"));
    expect(day.date).toBe("2026-12-07");
    expect(day.words).toContain("Monday");
  });
});
