import { Temporal } from "@shared/temporal";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { daysAgo, daysAgoAt } from "../src/dates";

const GLOBAL = Object.getOwnPropertyDescriptor(globalThis, "Temporal");

const seconds = (iso: string) => Temporal.Instant.from(iso).epochMilliseconds / 1000;

afterEach(() => {
  if (GLOBAL !== undefined) Object.defineProperty(globalThis, "Temporal", GLOBAL);
  vi.unstubAllEnvs();
});

describe.each(["native", "polyfill"])("days ago on the %s Temporal", (implementation) => {
  beforeEach(() => {
    if (implementation === "polyfill") Reflect.deleteProperty(globalThis, "Temporal");
  });

  it.each([
    ["Pacific/Auckland", "2026-12-17T10:30:00Z", "2026-12-17T11:30:00Z", "yesterday"],
    ["America/Los_Angeles", "2026-12-17T23:30:00Z", "2026-12-18T00:30:00Z", "today"],
    ["America/Los_Angeles", "2026-12-18T07:30:00Z", "2026-12-18T08:30:00Z", "yesterday"],
    ["America/New_York", "2026-11-01T04:30:00Z", "2026-11-02T04:30:00Z", "today"],
    ["America/New_York", "2026-03-08T04:30:00Z", "2026-03-09T04:30:00Z", "2 days ago"],
  ])("counts days in %s from %s to %s: %s", (zone, then, now, words) => {
    vi.stubEnv("TZ", zone);
    expect(daysAgo(seconds(then), Temporal.Instant.from(now))).toBe(words);
  });

  it("takes a time with a fraction of a millisecond", () => {
    const now = Temporal.Instant.from("2026-12-17T12:00:00Z");
    expect(daysAgo(seconds("2026-12-17T12:00:00Z") - 0.00042, now)).toBe("today");
    expect(daysAgoAt(seconds("2026-12-17T12:00:00Z") - 0.00042, now)).toMatch(/^today at /);
  });
});
