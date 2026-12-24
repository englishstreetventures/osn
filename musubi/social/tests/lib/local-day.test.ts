import { Temporal } from "@shared/temporal";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { localDay } from "../../src/lib/local-day";

const GLOBAL = Object.getOwnPropertyDescriptor(globalThis, "Temporal");
const seconds = (iso: string) => isoToEpochMilliseconds(iso) / 1_000;

afterEach(() => {
  if (GLOBAL !== undefined) Object.defineProperty(globalThis, "Temporal", GLOBAL);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe.each(["native", "polyfill"])("localDay on the %s Temporal", (implementation) => {
  beforeEach(() => {
    if (implementation === "polyfill") Reflect.deleteProperty(globalThis, "Temporal");
    else if (GLOBAL === undefined) throw new Error("this runtime has no Temporal of its own");
  });

  it("gives a reader behind UTC the day before the UTC day, when the instant is early in UTC", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const day = localDay(seconds("2026-12-07T03:00:00Z"));
    expect(day.date).toBe("2026-12-06");
    expect(day.words).toContain("6");
    expect(day.words).toContain("Sunday");
  });

  it("gives a reader ahead of UTC the day after the UTC day, when the instant is late in UTC", () => {
    vi.stubEnv("TZ", "Pacific/Auckland");
    const day = localDay(seconds("2026-12-06T20:00:00Z"));
    expect(day.date).toBe("2026-12-07");
    expect(day.words).toContain("Monday");
  });

  it("puts an instant just after local midnight on that day, not the one before", () => {
    vi.stubEnv("TZ", "Europe/London");
    const day = localDay(seconds("2026-12-07T00:01:00Z"));
    expect(day.date).toBe("2026-12-07");
    expect(day.words).toContain("Monday");
  });

  it("puts an instant just before local midnight on that day, not the one after", () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    const day = localDay(seconds("2026-12-07T14:59:00Z"));
    expect(day.date).toBe("2026-12-07");
    expect(day.words).toContain("Monday");
  });

  it("takes a time with a fraction of a millisecond", () => {
    vi.stubEnv("TZ", "UTC");
    expect(localDay(1_797_501_600.00042).date).toBe("2026-12-17");
  });

  it("answers the UTC day where the browser cannot name its zone", () => {
    const options = Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      ...options,
      timeZone: "Etc/Unknown",
    });
    vi.spyOn(Temporal.Now, "timeZoneId").mockReturnValue("Etc/Unknown");
    expect(localDay(1_797_501_600).date).toBe("2026-12-17");
  });
});
