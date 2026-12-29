import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  browserTimeZone,
  canonicalTimeZone,
  describeTimeZone,
  isKnownTimeZone,
  timeZoneGroups,
  zoneOffset,
} from "../../src/lib/timezones";

describe("zoneOffset", () => {
  it("derives a southern-hemisphere summer offset", () => {
    expect(zoneOffset("Australia/Sydney", "2026-11-14", "15:00")).toBe("+11:00");
  });

  it("derives the same zone's winter offset — the reason it isn't a fixed pick", () => {
    expect(zoneOffset("Australia/Sydney", "2026-07-14", "15:00")).toBe("+10:00");
  });

  it("handles a zone that never shifts", () => {
    expect(zoneOffset("Australia/Brisbane", "2026-11-14", "15:00")).toBe("+10:00");
    expect(zoneOffset("Australia/Brisbane", "2026-07-14", "15:00")).toBe("+10:00");
  });

  it("handles a half-hour zone", () => {
    expect(zoneOffset("Asia/Kolkata", "2026-11-14", "15:00")).toBe("+05:30");
  });

  it("handles a negative offset", () => {
    expect(zoneOffset("America/New_York", "2026-11-14", "15:00")).toBe("-05:00");
    expect(zoneOffset("America/New_York", "2026-07-14", "15:00")).toBe("-04:00");
  });

  it("renders zero as +00:00, not Z", () => {
    expect(zoneOffset("UTC", "2026-11-14", "15:00")).toBe("+00:00");
  });

  it("resolves the offset from the WALL-CLOCK time, not the naive UTC reading", () => {
    expect(zoneOffset("Australia/Sydney", "2026-04-05", "03:00")).toBe("+10:00");
  });

  it("returns null when the date or time is incomplete", () => {
    expect(zoneOffset("Australia/Sydney", "", "15:00")).toBeNull();
    expect(zoneOffset("Australia/Sydney", "2026-11-14", "")).toBeNull();
  });

  it("returns null for a blank or unresolvable zone, so a caller keeps what it had", () => {
    expect(zoneOffset("", "2026-11-14", "15:00")).toBeNull();
    expect(zoneOffset("Not/AZone", "2026-11-14", "15:00")).toBeNull();
  });

  it("refuses a FIXED-OFFSET pseudo-zone, which Intl would otherwise resolve", () => {
    expect(zoneOffset("+10:00", "2026-11-14", "15:00")).toBeNull();
    expect(zoneOffset("-05:00", "2026-11-14", "15:00")).toBeNull();
  });

  it("resolves an alternate spelling of a real zone", () => {
    expect(zoneOffset("AUSTRALIA/sydney", "2026-11-14", "15:00")).toBe("+11:00");
  });

  it("signs a NEGATIVE half-hour offset correctly", () => {
    expect(zoneOffset("America/St_Johns", "2026-11-14", "15:00")).toBe("-03:30");
  });

  it.each([
    ["Australia/Sydney", "2027-04-04", "02:30", "+11:00"],
    ["Europe/London", "2027-10-31", "01:30", "+01:00"],
    ["America/New_York", "2027-11-07", "01:30", "-04:00"],
    ["Australia/Lord_Howe", "2027-04-04", "01:45", "+11:00"],
  ])("takes the first pass of an hour the clocks repeat, in %s", (zone, date, time, offset) => {
    expect(zoneOffset(zone, date, time)).toBe(offset);
  });

  it.each([
    ["Australia/Sydney", "2027-10-03", "02:30", "+10:00"],
    ["Europe/London", "2027-03-28", "01:30", "+00:00"],
    ["America/New_York", "2027-03-14", "02:30", "-05:00"],
  ])("puts an hour the clocks skip after the gap, in %s", (zone, date, time, offset) => {
    expect(zoneOffset(zone, date, time)).toBe(offset);
  });

  it("answers null for a year before standard time, and reads its first day", () => {
    expect(zoneOffset("Australia/Sydney", "1026-11-14", "15:00")).toBeNull();
    expect(zoneOffset("Australia/Sydney", "1895-02-01", "12:00")).toBe("+10:00");
  });

  it("counts a day past its month's end on, as the server does", () => {
    expect(zoneOffset("Australia/Sydney", "2027-02-30", "15:00")).toBe("+11:00");
    expect(zoneOffset("Asia/Kolkata", "2027-02-30", "15:00")).toBe("+05:30");
  });

  it("reads the hours either side of a change on their own offset", () => {
    expect(zoneOffset("America/New_York", "2027-03-14", "01:59")).toBe("-05:00");
    expect(zoneOffset("America/New_York", "2027-03-14", "03:00")).toBe("-04:00");
    expect(zoneOffset("America/New_York", "2027-11-07", "00:59")).toBe("-04:00");
    expect(zoneOffset("America/New_York", "2027-11-07", "02:00")).toBe("-05:00");
  });

  it("shifts the NON-EXISTENT hour at DST start forward, rather than failing", () => {
    expect(zoneOffset("Australia/Sydney", "2026-10-04", "02:30")).toBe("+10:00");
    expect(epochMillisecondsToIso(isoToEpochMilliseconds("2026-10-04T02:30:00+10:00"))).toBe(
      "2026-10-03T16:30:00.000Z",
    );
  });
});

describe("canonicalTimeZone", () => {
  it("collapses casing and aliases to the tz database's own spelling", () => {
    expect(canonicalTimeZone("AUSTRALIA/sydney")).toBe("Australia/Sydney");
    expect(canonicalTimeZone("utc")).toBe("UTC");
    expect(canonicalTimeZone("Australia/Sydney")).toBe("Australia/Sydney");
  });

  it("is idempotent", () => {
    const once = canonicalTimeZone("AUSTRALIA/sydney")!;
    expect(canonicalTimeZone(once)).toBe(once);
  });

  it("rejects fixed-offset forms and anything Intl can't resolve", () => {
    for (const zone of ["+05:30", "-14:00", "Not/AZone", "", "Mars/Olympus_Mons"]) {
      expect(canonicalTimeZone(zone)).toBeNull();
    }
  });
});

describe("isKnownTimeZone", () => {
  it("takes a real zone in any ASCII casing, and refuses what canonicalTimeZone refuses", () => {
    expect(isKnownTimeZone("Asia/Kolkata")).toBe(true);
    expect(isKnownTimeZone("ASIA/KOLKATA")).toBe(true);
    for (const zone of ["AEST", "+10:00", "Not/AZone", ""]) {
      expect(isKnownTimeZone(zone)).toBe(false);
    }
  });

  it("never lets a refused spelling read a real zone's remembered answer", () => {
    expect(isKnownTimeZone("Asia/Kolkata")).toBe(true);
    expect(isKnownTimeZone("Asia/kolkata")).toBe(true);
    for (const zone of ["Bsia/Kolkata", "asia/kolkatx", "Asia/\u212Aolkata"]) {
      expect(isKnownTimeZone(zone)).toBe(false);
    }
  });

  it("refuses a name too long to be a zone without asking Intl", () => {
    const built = vi.spyOn(Intl, "DateTimeFormat");
    try {
      expect(isKnownTimeZone("x".repeat(65))).toBe(false);
      expect(built).not.toHaveBeenCalled();
      expect(isKnownTimeZone("y".repeat(64))).toBe(false);
      expect(built).toHaveBeenCalled();
    } finally {
      built.mockRestore();
    }
  });
});

describe("timeZoneGroups", () => {
  it("groups zones by region, sorted", () => {
    const groups = timeZoneGroups();
    expect(groups.length).toBeGreaterThan(1);
    expect(groups.map((g) => g.label)).toEqual(groups.map((g) => g.label).toSorted());
    const australia = groups.find((g) => g.label === "Australia");
    expect(australia?.zones).toContain("Australia/Sydney");
  });

  it("offers no zone twice", () => {
    const all = timeZoneGroups().flatMap((g) => g.zones);
    expect(new Set(all).size).toBe(all.length);
  });

  it("leads with an unknown current value, so a <select> can't silently re-home it", () => {
    const groups = timeZoneGroups("Mars/Olympus_Mons");
    expect(groups[0]).toEqual({ label: "Current", zones: ["Mars/Olympus_Mons"] });
  });

  it("does not duplicate a current value the database already knows", () => {
    const groups = timeZoneGroups("Australia/Sydney");
    expect(groups[0]?.label).not.toBe("Current");
    expect(groups.flatMap((g) => g.zones).filter((z) => z === "Australia/Sydney")).toHaveLength(1);
  });

  it("returns the SAME array identity for every known zone (P-W1)", () => {
    const a = timeZoneGroups("Australia/Sydney");
    const b = timeZoneGroups("Europe/London");
    const c = timeZoneGroups();
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(b[0]).toBe(a[0]);
  });

  it("keeps the shared groups intact when it has to prepend an unknown current", () => {
    const known = timeZoneGroups("Australia/Sydney");
    const unknown = timeZoneGroups("Mars/Olympus_Mons");
    expect(unknown).not.toBe(known);
    expect(unknown.slice(1)).toEqual(known);
    expect(unknown[1]).toBe(known[0]);
  });
});

describe("timeZoneGroups — runtime without Intl.supportedValuesOf", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("falls back to a curated list rather than rendering no options", async () => {
    vi.resetModules();
    vi.stubGlobal(
      "Intl",
      Object.assign(Object.create(null), globalThis.Intl, { supportedValuesOf: undefined }),
    );
    const { timeZoneGroups: fallbackGroups } = await import("../../src/lib/timezones");

    const groups = fallbackGroups();
    const zones = groups.flatMap((g) => g.zones);
    expect(zones.length).toBeGreaterThan(0);
    expect(zones).toContain("Australia/Sydney");
    expect(zones).toContain("America/New_York");
    expect(groups.find((g) => g.label === "UTC")?.zones).toEqual(["UTC"]);
  });

  it("also falls back when the enumeration throws", async () => {
    vi.resetModules();
    vi.stubGlobal(
      "Intl",
      Object.assign(Object.create(null), globalThis.Intl, {
        supportedValuesOf: () => {
          throw new Error("nope");
        },
      }),
    );
    const { timeZoneGroups: fallbackGroups } = await import("../../src/lib/timezones");
    expect(fallbackGroups().flatMap((g) => g.zones)).toContain("Australia/Sydney");
  });
});

describe("browserTimeZone / describeTimeZone", () => {
  it("names a zone the runtime resolves", () => {
    expect(browserTimeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it("appends the abbreviation for the day in question", () => {
    expect(describeTimeZone("Australia/Sydney", "2026-11-14")).toBe("Australia/Sydney (AEDT)");
    expect(describeTimeZone("Australia/Sydney", "2026-07-14")).toBe("Australia/Sydney (AEST)");
  });

  it("falls back to the bare zone when it can't be resolved", () => {
    expect(describeTimeZone("Not/AZone", "2026-11-14")).toBe("Not/AZone");
  });
});
