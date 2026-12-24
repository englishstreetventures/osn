import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";

import { Temporal } from "@shared/temporal";

import { countedDay, isCalendarDay, utcDay } from "../../src/lib/calendar-day";
import { addDays } from "../../src/lib/checklist-templates";

describe("isCalendarDay", () => {
  it("takes the days a calendar has, a leap day in its own year only", () => {
    for (const day of ["2026-12-31", "2028-02-29", "2000-02-29", "0050-06-15", "0000-01-01"]) {
      expect(isCalendarDay(day), day).toBe(true);
    }
    for (const day of ["2027-02-29", "2100-02-29", "2026-02-31", "2026-04-31"]) {
      expect(isCalendarDay(day), day).toBe(false);
    }
  });

  it("refuses text that is not a day written YYYY-MM-DD", () => {
    for (const text of [
      "",
      "2026-13-01",
      "2026-00-01",
      "2026-01-00",
      "2026-1-1",
      "20260101",
      "2026-01-01T00:00",
      "2026-01-01[u-ca=hebrew]",
      " 2026-01-01",
    ]) {
      expect(isCalendarDay(text), text).toBe(false);
    }
  });
});

describe("countedDay", () => {
  it("counts a day past the month's end on into the next", () => {
    expect(countedDay("2026-02-31")?.toString()).toBe("2026-03-03");
    expect(countedDay("2026-04-31")?.toString()).toBe("2026-05-01");
    expect(countedDay("2026-02-32")).toBeNull();
  });

  it("reads no day out of longer text", () => {
    expect(countedDay("12026-02-28")).toBeNull();
    expect(countedDay("2026-02-281")).toBeNull();
  });
});

describe("utcDay", () => {
  it("names the UTC day of a moment", () => {
    expect(utcDay(Temporal.Instant.from("2026-11-14T23:59:59.999Z"))).toBe("2026-11-14");
    expect(utcDay(Temporal.Instant.from("2026-11-15T10:00:00+11:00"))).toBe("2026-11-14");
  });
});

describe("addDays", () => {
  it("answers what SQLite's date() stores, over months, leap days and early years", () => {
    const sqlite = new Database(":memory:");
    const stored = sqlite.query<{ day: string }, [string, string]>("SELECT date(?, ?) AS day");
    const dates = ["2028-03-01", "2027-03-01", "2026-12-31", "2026-02-31", "0050-06-15"];
    for (const date of [...dates, "0002-01-01", "9998-12-31"]) {
      for (const days of [-366, -365, -90, -1, 0, 1, 31, 365]) {
        const label = `${date} ${days}`;
        expect(addDays(date, days), label).toBe(stored.get(date, `${days} days`)!.day);
      }
    }
  });

  it("answers null for text that is no day", () => {
    expect(addDays("soon", 1)).toBeNull();
    expect(addDays("2026-13-01", 1)).toBeNull();
  });
});
