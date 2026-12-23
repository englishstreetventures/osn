import { describe, it, expect, spyOn } from "bun:test";

import { Temporal } from "@shared/temporal";

import {
  formatInstantInZone,
  formatWallTime,
  isKnownTimeZone,
  parseWallTime,
  restoreEventOffset,
  stampEventOffset,
  storedInstant,
  zoneOffsetAt,
} from "../../src/lib/event-time";

describe("parseWallTime", () => {
  it("reads the local date + time, with or without seconds", () => {
    expect(parseWallTime("2026-11-14T15:00")).toEqual({
      date: "2026-11-14",
      time: "15:00",
      seconds: "00",
    });
    expect(parseWallTime("2026-11-14T15:00:30")).toEqual({
      date: "2026-11-14",
      time: "15:00",
      seconds: "30",
    });
  });

  it("DISCARDS any offset in the cell — the Timezone column is authoritative", () => {
    const wall = { date: "2026-11-14", time: "15:00", seconds: "00" };
    expect(parseWallTime("2026-11-14T15:00+11:00")).toEqual(wall);
    expect(parseWallTime("2026-11-14T15:00:00+1100")).toEqual(wall);
    expect(parseWallTime("2026-11-14T15:00:00Z")).toEqual(wall);
  });

  it("rejects free text, impossible readings, and anything with a tail", () => {
    for (const bad of [
      "",
      "TBD",
      "1st Nov 2026",
      "18/09/2026 4pm",
      "2026-13-40T99:99",
      "2026-11-14",
      "2026-11-14T15:00 GMT",
    ]) {
      expect(parseWallTime(bad)).toBeNull();
    }
  });

  it("accepts an over-long day such as 31 February", () => {
    expect(parseWallTime("2026-02-31T10:00")).toEqual({
      date: "2026-02-31",
      time: "10:00",
      seconds: "00",
    });
  });

  it("takes midnight written as 24:00, and no other clock past 23:59", () => {
    expect(parseWallTime("2026-11-14T24:00")?.time).toBe("24:00");
    for (const bad of ["T24:01", "T24:00:01", "T25:00", "T10:60", "T10:00:60"]) {
      expect(parseWallTime(`2026-11-14${bad}`), bad).toBeNull();
    }
  });

  it("refuses a month or a day no calendar counts", () => {
    for (const bad of ["2026-00-10", "2026-13-01", "2026-01-00", "2026-01-32"]) {
      expect(parseWallTime(`${bad}T10:00`), bad).toBeNull();
    }
  });
});

describe("isKnownTimeZone", () => {
  it("accepts real IANA zones, including uncommon casing", () => {
    for (const zone of ["Australia/Sydney", "UTC", "Asia/Kolkata", "australia/sydney"]) {
      expect(isKnownTimeZone(zone)).toBe(true);
    }
  });

  it("rejects abbreviations, bare cities and fixed offsets — the exact things", () => {
    for (const bad of ["AEST", "Sydney", "Australia/Nowhere", "+10:00", "UTC+10"]) {
      expect(isKnownTimeZone(bad)).toBe(false);
    }
  });

  it("is stable across repeated calls (memoized, but must stay correct)", () => {
    for (let i = 0; i < 5; i++) {
      expect(isKnownTimeZone("Australia/Sydney")).toBe(true);
      expect(isKnownTimeZone("Not/AZone")).toBe(false);
    }
    expect(zoneOffsetAt("Australia/Sydney", "2026-11-14", "15:00")).toBe("+11:00");
  });

  it("never lets a non-ASCII spelling share a real zone's cached answer", () => {
    for (const real of ["Asia/Kolkata", "ASIA/KOLKATA", "Asia/kolkata"]) {
      expect(isKnownTimeZone(real)).toBe(true);
    }
    expect(isKnownTimeZone("Asia/\u212Aolkata")).toBe(false);
  });

  it("refuses a name too long to be a zone without asking Intl", () => {
    const built = spyOn(Intl, "DateTimeFormat");
    try {
      expect(isKnownTimeZone("x".repeat(65))).toBe(false);
      expect(built).not.toHaveBeenCalled();
      expect(isKnownTimeZone("y".repeat(64))).toBe(false);
      expect(built).toHaveBeenCalled();
    } finally {
      built.mockRestore();
    }
  });

  it("never lets a refused spelling read a real zone's cached answer", () => {
    expect(isKnownTimeZone("Asia/Kolkata")).toBe(true);
    expect(isKnownTimeZone("Bsia/Kolkata")).toBe(false);
    expect(isKnownTimeZone("asia/kolkatx")).toBe(false);
  });
});

describe("zoneOffsetAt", () => {
  it("answers for the event's OWN date, not for today", () => {
    expect(zoneOffsetAt("Australia/Sydney", "2026-11-14", "15:00")).toBe("+11:00");
    expect(zoneOffsetAt("Australia/Sydney", "2026-07-14", "15:00")).toBe("+10:00");
  });

  it("handles half-hour zones and negative offsets", () => {
    expect(zoneOffsetAt("Asia/Kolkata", "2026-11-14", "15:00")).toBe("+05:30");
    expect(zoneOffsetAt("America/New_York", "2026-11-14", "15:00")).toBe("-05:00");
    expect(zoneOffsetAt("UTC", "2026-11-14", "15:00")).toBe("+00:00");
  });

  it("refuses a fixed-offset pseudo-zone, which would be DST-blind all year", () => {
    for (const bad of ["+10:00", "UTC+10", "AEST", "Australia/Nowhere"]) {
      expect(zoneOffsetAt(bad, "2026-11-14", "15:00")).toBeNull();
    }
  });

  it.each([
    ["Australia/Sydney", "2027-04-04", "02:30", "+11:00"],
    ["Europe/London", "2027-10-31", "01:30", "+01:00"],
    ["America/New_York", "2027-11-07", "01:30", "-04:00"],
    ["Australia/Lord_Howe", "2027-04-04", "01:45", "+11:00"],
  ])("reads an hour the clocks repeat as its first pass, in %s", (zone, date, time, offset) => {
    expect(zoneOffsetAt(zone, date, time)).toBe(offset);
  });

  it.each([
    ["Australia/Sydney", "2027-10-03", "02:30", "+10:00", "2027-10-03T03:30:00+11:00"],
    ["Europe/London", "2027-03-28", "01:30", "+00:00", "2027-03-28T02:30:00+01:00"],
    ["America/New_York", "2027-03-14", "02:30", "-05:00", "2027-03-14T03:30:00-04:00"],
  ])(
    "puts an hour the clocks skip on the far side of the gap, in %s",
    (zone, date, time, offset, reads) => {
      expect(zoneOffsetAt(zone, date, time)).toBe(offset);
      const at = storedInstant(stampEventOffset(`${date}T${time}`, zone));
      expect(formatInstantInZone(at!, zone)).toBe(reads);
    },
  );

  it("answers null for a day or a clock time that cannot be", () => {
    expect(zoneOffsetAt("Australia/Sydney", "2026-13-14", "15:00")).toBeNull();
    expect(zoneOffsetAt("Australia/Sydney", "2026-11-14", "25:00")).toBeNull();
  });

  it("answers null where the zone's clocks were not whole minutes from UTC", () => {
    expect(zoneOffsetAt("Australia/Sydney", "1026-11-14", "15:00")).toBeNull();
    expect(zoneOffsetAt("Europe/London", "0226-11-14", "15:00")).toBeNull();
  });
});

describe("storedInstant", () => {
  it.each([
    ["2026-11-14T15:00:00+11:00", "2026-11-14T04:00:00Z"],
    ["2026-11-14T15:00+11:00", "2026-11-14T04:00:00Z"],
    ["2026-11-14T15:00:00+1100", "2026-11-14T04:00:00Z"],
    ["2026-11-14T15:00:30-03:30", "2026-11-14T18:30:30Z"],
    ["2026-11-14T15:00:00Z", "2026-11-14T15:00:00Z"],
    ["2026-11-14 15:00:00+11:00", "2026-11-14T04:00:00Z"],
    ["2026-11-14T15:00:00.5+11:00", "2026-11-14T04:00:00.5Z"],
    ["2026-11-14T15:00:00.1234567891+11:00", "2026-11-14T04:00:00.123Z"],
    ["2026-11-14T24:00:00+11:00", "2026-11-14T13:00:00Z"],
    ["2026-02-31T10:00:00+11:00", "2026-03-02T23:00:00Z"],
    ["1969-12-31T23:59:59.250Z", "1969-12-31T23:59:59.25Z"],
  ])("reads %s as the moment it names", (text, moment) => {
    expect(storedInstant(text)?.toString()).toBe(moment);
  });

  it("reads a time with no offset, and a date alone, in UTC", () => {
    expect(storedInstant("2026-11-14T15:00")?.toString()).toBe("2026-11-14T15:00:00Z");
    expect(storedInstant("2026-11-14")?.toString()).toBe("2026-11-14T00:00:00Z");
  });

  it("answers null, and never throws, for text that names no time", () => {
    for (const bad of [
      "",
      "TBD",
      "1 Nov 2026",
      "2026-13-01T10:00:00Z",
      "2026-11-32",
      "2026-11-14T10:00:60Z",
      "2026-11-14T24:01:00Z",
      "2026-11-14T15:00.5+11:00",
      "2026-11-14T15:00:00+11",
      "2026-11-14T15:00:00+24:00",
      "2026-11-14T15:00:00+11:60",
      "2026-11-14T15:00 GMT",
      " 2026-11-14T15:00:00Z",
      "2026-11-14Z",
    ]) {
      expect(storedInstant(bad), bad).toBeNull();
    }
  });
});

describe("restoreEventOffset: a time read back from a before-image", () => {
  it("keeps either pass of a repeated hour as it was stored", () => {
    for (const stored of ["2027-04-04T02:30:00+10:00", "2027-04-04T02:30:00+11:00"]) {
      expect(restoreEventOffset(stored, "Australia/Sydney")).toBe(stored);
    }
  });

  it("corrects an offset the zone was never on at that clock", () => {
    expect(restoreEventOffset("2026-11-14T15:00:00+10:00", "Australia/Sydney")).toBe(
      "2026-11-14T15:00:00+11:00",
    );
  });

  it("stamps a time stored with no offset, and passes a blank through", () => {
    expect(restoreEventOffset("2026-11-14T15:00", "Australia/Sydney")).toBe(
      "2026-11-14T15:00:00+11:00",
    );
    expect(restoreEventOffset("", "Australia/Sydney")).toBe("");
  });

  it("does not take a UTC reading of a time with no offset for a stored one", () => {
    expect(restoreEventOffset("2026-07-14T15:00", "Europe/London")).toBe(
      "2026-07-14T15:00:00+01:00",
    );
    expect(restoreEventOffset("2026-11-14T15:00", "Europe/London")).toBe(
      "2026-11-14T15:00:00+00:00",
    );
  });
});

describe("stampEventOffset", () => {
  it("turns a local time + a zone into the canonical stored timestamp", () => {
    expect(stampEventOffset("2026-11-14T15:00", "Australia/Sydney")).toBe(
      "2026-11-14T15:00:00+11:00",
    );
    expect(stampEventOffset("2026-07-14T15:00", "Australia/Sydney")).toBe(
      "2026-07-14T15:00:00+10:00",
    );
  });

  it("stamps a day past its month's end, and 24:00, on the clock as typed", () => {
    expect(stampEventOffset("2026-02-31T10:00", "Australia/Sydney")).toBe(
      "2026-02-31T10:00:00+11:00",
    );
    expect(stampEventOffset("2026-11-14T24:00", "Australia/Sydney")).toBe(
      "2026-11-14T24:00:00+11:00",
    );
  });

  it("corrects an offset the cell got wrong, without moving the wall clock", () => {
    expect(stampEventOffset("2026-11-14T15:00:00+10:00", "Australia/Sydney")).toBe(
      "2026-11-14T15:00:00+11:00",
    );
  });

  it("keeps seconds, so a full-fidelity round trip is byte-stable", () => {
    expect(stampEventOffset("2026-11-14T15:00:30", "Australia/Sydney")).toBe(
      "2026-11-14T15:00:30+11:00",
    );
  });

  it("passes a blank through as the '' no-stated-end sentinel", () => {
    expect(stampEventOffset("", "Australia/Sydney")).toBe("");
    expect(stampEventOffset("   ", "Australia/Sydney")).toBe("");
  });

  it("leaves a year before standard time as typed, never with a broken offset", () => {
    expect(stampEventOffset("1026-11-14T15:00", "Australia/Sydney")).toBe("1026-11-14T15:00");
    const at = Temporal.Instant.from("1026-11-14T04:00:00Z");
    expect(formatInstantInZone(at, "Australia/Sydney")).toBeNull();
  });

  it("leaves a value it can't stamp exactly as it found it", () => {
    expect(stampEventOffset("TBD", "Australia/Sydney")).toBe("TBD");
    expect(stampEventOffset("2026-11-14T15:00", "AEST")).toBe("2026-11-14T15:00");
  });
});

describe("formatWallTime", () => {
  it("strips the derived offset back off for an export", () => {
    expect(formatWallTime("2026-11-14T15:00:00+11:00")).toBe("2026-11-14T15:00");
    expect(formatWallTime("2026-11-14T15:00:00Z")).toBe("2026-11-14T15:00");
    expect(formatWallTime("")).toBe("");
  });

  it("keeps seconds only when they carry information", () => {
    expect(formatWallTime("2026-11-14T15:00:30+11:00")).toBe("2026-11-14T15:00:30");
  });

  it("round-trips through stampEventOffset", () => {
    const stored = "2026-11-14T15:00:00+11:00";
    expect(stampEventOffset(formatWallTime(stored), "Australia/Sydney")).toBe(stored);
  });

  it("shows a non-timestamp verbatim — an export must not lie about what's stored", () => {
    expect(formatWallTime("TBD")).toBe("TBD");
  });
});
