import { describe, it, expect } from "bun:test";

import { Temporal } from "@shared/temporal";

import {
  canonicalTimeZone,
  DEFAULT_RSVP_DEADLINE_TIMEZONE,
  isRsvpClosed,
  isValidTimeZone,
  resolveRsvpDeadline,
  rsvpDeadlineEndsAt,
} from "../../src/lib/rsvp-deadline";

const at = (text: string) => Temporal.Instant.from(text);

describe("isValidTimeZone", () => {
  it("accepts real IANA identifiers", () => {
    for (const zone of ["UTC", "Australia/Sydney", "Asia/Kolkata", "America/New_York"]) {
      expect(isValidTimeZone(zone)).toBe(true);
    }
  });

  it("rejects anything the runtime cannot resolve", () => {
    for (const zone of ["", "Mars/Olympus_Mons", "GMT+11", "not a zone"]) {
      expect(isValidTimeZone(zone)).toBe(false);
    }
  });

  it("rejects fixed-offset zones that Intl would otherwise accept", () => {
    for (const zone of ["+05:30", "-14:00", "+00:00"]) {
      expect(isValidTimeZone(zone)).toBe(false);
    }
  });
});

describe("canonicalTimeZone", () => {
  it("collapses casing and aliases to one spelling", () => {
    expect(canonicalTimeZone("AUSTRALIA/sydney")).toBe("Australia/Sydney");
    expect(canonicalTimeZone("utc")).toBe("UTC");
    expect(canonicalTimeZone("Australia/Sydney")).toBe("Australia/Sydney");
    expect(canonicalTimeZone("America/Port-au-Prince")).toBe("America/Port-au-Prince");
  });

  it("returns null for offsets and for anything unresolvable", () => {
    for (const zone of ["+05:30", "-14:00", "Mars/Olympus_Mons", "GMT+11", ""]) {
      expect(canonicalTimeZone(zone)).toBeNull();
    }
  });

  it("never returns a value that differs from its own canonical form", () => {
    for (const zone of ["AUSTRALIA/sydney", "utc", "Asia/Kolkata"]) {
      const once = canonicalTimeZone(zone)!;
      expect(canonicalTimeZone(once)).toBe(once);
    }
  });
});

describe("rsvpDeadlineEndsAt", () => {
  it("ends the day at 23:59:59.999 UTC for UTC", () => {
    expect(rsvpDeadlineEndsAt("2026-09-01", "UTC").toString()).toBe("2026-09-01T23:59:59.999Z");
  });

  it("shifts a whole-hour-ahead zone back by its offset", () => {
    expect(rsvpDeadlineEndsAt("2026-09-01", "Australia/Sydney").toString()).toBe(
      "2026-09-01T13:59:59.999Z",
    );
  });

  it("handles half-hour offsets", () => {
    expect(rsvpDeadlineEndsAt("2026-09-01", "Asia/Kolkata").toString()).toBe(
      "2026-09-01T18:29:59.999Z",
    );
  });

  it("handles zones behind UTC (the day ends on the NEXT UTC date)", () => {
    expect(rsvpDeadlineEndsAt("2026-09-01", "America/New_York").toString()).toBe(
      "2026-09-02T03:59:59.999Z",
    );
  });

  it("uses the offset in force ON the deadline day, not today's", () => {
    expect(rsvpDeadlineEndsAt("2026-01-15", "Australia/Sydney").toString()).toBe(
      "2026-01-15T12:59:59.999Z",
    );
    expect(rsvpDeadlineEndsAt("2026-07-15", "Australia/Sydney").toString()).toBe(
      "2026-07-15T13:59:59.999Z",
    );
  });

  it("resolves the end of a DST-transition day itself", () => {
    expect(rsvpDeadlineEndsAt("2026-04-05", "Australia/Sydney").toString()).toBe(
      "2026-04-05T13:59:59.999Z",
    );
    expect(rsvpDeadlineEndsAt("2026-03-08", "America/New_York").toString()).toBe(
      "2026-03-09T03:59:59.999Z",
    );
  });
});

describe("rsvpDeadlineEndsAt on a night the clocks change around midnight", () => {
  it.each([
    ["America/Santiago", "2027-04-03", "2027-04-04T03:59:59.999Z"],
    ["America/Nuuk", "2027-10-30", "2027-10-31T01:59:59.999Z"],
    ["Africa/Cairo", "2027-10-28", "2027-10-28T21:59:59.999Z"],
  ])("ends the day after the hour %s repeats", (zone, date, ends) => {
    expect(rsvpDeadlineEndsAt(date, zone).toString()).toBe(ends);
  });

  it("ends the day before a midnight the clocks skip", () => {
    expect(rsvpDeadlineEndsAt("2027-04-29", "Africa/Cairo").toString()).toBe(
      "2027-04-29T21:59:59.999Z",
    );
  });
});

describe("resolveRsvpDeadline", () => {
  const now = at("2026-09-01T12:00:00Z");

  it("returns null when no deadline is set", () => {
    expect(resolveRsvpDeadline(null, null, now)).toBeNull();
    expect(resolveRsvpDeadline(undefined, "Australia/Sydney", now)).toBeNull();
    expect(resolveRsvpDeadline("", null, now)).toBeNull();
  });

  it("falls back to UTC when the zone is missing or unknown", () => {
    expect(resolveRsvpDeadline("2026-09-01", null, now)?.timezone).toBe(
      DEFAULT_RSVP_DEADLINE_TIMEZONE,
    );
    expect(resolveRsvpDeadline("2026-09-01", "Mars/Olympus_Mons", now)?.timezone).toBe("UTC");
  });

  it("fails OPEN on a malformed or impossible stored date", () => {
    expect(resolveRsvpDeadline("01/09/2026", "UTC", now)).toBeNull();
    expect(resolveRsvpDeadline("2026-9-1", "UTC", now)).toBeNull();
    expect(resolveRsvpDeadline("2026-02-31", "UTC", now)).toBeNull();
  });

  it("stays open for the whole of the deadline day", () => {
    const day = resolveRsvpDeadline("2026-09-01", "UTC", at("2026-09-01T23:59:59.999Z"));
    expect(day?.closed).toBe(false);
    expect(day?.closesAt).toBe("2026-09-01T23:59:59.999Z");
  });

  it("stays open inside the last millisecond, on a clock finer than one", () => {
    const inside = at("2026-09-01T23:59:59.9995Z");
    expect(resolveRsvpDeadline("2026-09-01", "UTC", inside)?.closed).toBe(false);
    expect(isRsvpClosed("2026-09-01", "UTC", inside)).toBe(false);
  });

  it("writes closesAt with three digits of milliseconds", () => {
    expect(resolveRsvpDeadline("2026-09-01", "Asia/Kolkata", now)?.closesAt).toBe(
      "2026-09-01T18:29:59.999Z",
    );
  });

  it("closes one millisecond later", () => {
    expect(resolveRsvpDeadline("2026-09-01", "UTC", at("2026-09-02T00:00:00.000Z"))?.closed).toBe(
      true,
    );
  });

  it("measures the boundary in the stored zone, not the server's", () => {
    const moment = at("2026-09-01T14:00:00Z");
    expect(resolveRsvpDeadline("2026-09-01", "Australia/Sydney", moment)?.closed).toBe(true);
    expect(resolveRsvpDeadline("2026-09-01", "UTC", moment)?.closed).toBe(false);
  });

  it("echoes the stored date back unchanged", () => {
    expect(resolveRsvpDeadline("2026-09-01", "Australia/Sydney", now)?.date).toBe("2026-09-01");
  });
});

describe("isRsvpClosed", () => {
  it("is false when there is no deadline", () => {
    expect(isRsvpClosed(null, null, at("2030-01-01T00:00:00Z"))).toBe(false);
  });

  it("mirrors the resolved verdict", () => {
    expect(isRsvpClosed("2026-09-01", "UTC", at("2026-09-01T10:00:00Z"))).toBe(false);
    expect(isRsvpClosed("2026-09-01", "UTC", at("2026-09-05T10:00:00Z"))).toBe(true);
  });

  it("closes at the end of the day in the wedding's zone, and in UTC without one", () => {
    const afternoon = at("2026-09-01T14:00:00Z");
    expect(isRsvpClosed("2026-09-01", "Australia/Sydney", afternoon)).toBe(true);
    for (const zone of [null, "UTC", "Mars/Base", "America/New_York"]) {
      expect(isRsvpClosed("2026-09-01", zone, afternoon), String(zone)).toBe(false);
    }
    const nextMorning = at("2026-09-02T02:00:00Z");
    for (const zone of [null, "UTC", "Mars/Base"]) {
      expect(isRsvpClosed("2026-09-01", zone, nextMorning), String(zone)).toBe(true);
    }
    expect(isRsvpClosed("2026-09-01", "America/New_York", nextMorning)).toBe(false);
  });
});
