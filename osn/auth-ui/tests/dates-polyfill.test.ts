import { localTimeZone, Temporal } from "@shared/temporal";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { daysAgo, daysAgoAt } from "../src/dates";

const GLOBAL = Object.getOwnPropertyDescriptor(globalThis, "Temporal");

const at = (iso: string) => Temporal.Instant.from(iso).toZonedDateTimeISO(localTimeZone());
const seconds = (iso: string) => Temporal.Instant.from(iso).epochMilliseconds / 1000;

afterEach(() => {
  if (GLOBAL !== undefined) Object.defineProperty(globalThis, "Temporal", GLOBAL);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe.each(["native", "polyfill"])("days ago on the %s Temporal", (implementation) => {
  beforeEach(() => {
    if (implementation === "polyfill") Reflect.deleteProperty(globalThis, "Temporal");
    else if (GLOBAL === undefined) throw new Error("this runtime has no Temporal of its own");
  });

  it.each([
    ["Pacific/Auckland", "2026-12-17T10:30:00Z", "2026-12-17T11:30:00Z", "yesterday"],
    ["America/Los_Angeles", "2026-12-17T23:30:00Z", "2026-12-18T00:30:00Z", "today"],
    ["America/Los_Angeles", "2026-12-18T07:30:00Z", "2026-12-18T08:30:00Z", "yesterday"],
    ["America/New_York", "2026-11-01T04:30:00Z", "2026-11-02T04:30:00Z", "today"],
    ["America/New_York", "2026-03-08T04:30:00Z", "2026-03-09T04:30:00Z", "2 days ago"],
  ])("counts days in %s from %s to %s: %s", (zone, then, now, words) => {
    vi.stubEnv("TZ", zone);
    expect(daysAgo(seconds(then), at(now))).toBe(words);
  });

  it("counts in UTC where the browser cannot name its zone", () => {
    const options = Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      ...options,
      timeZone: "Etc/Unknown",
    });
    vi.spyOn(Temporal.Now, "timeZoneId").mockReturnValue("Etc/Unknown");
    expect(daysAgo(Temporal.Now.instant().epochMilliseconds / 1000)).toBe("today");
  });

  it("takes a time with a fraction of a millisecond", () => {
    const now = at("2026-12-17T12:00:00Z");
    expect(daysAgo(seconds("2026-12-17T12:00:00Z") - 0.00042, now)).toBe("today");
    expect(daysAgoAt(seconds("2026-12-17T12:00:00Z") - 0.00042, now)).toMatch(/^today at /);
  });
});
