import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, it } from "vitest";

import { addDays, countedDay, DAY_MS, dayText, localDay, realDay } from "../../src/lib/days";

const utc = (day: string) => isoToEpochMilliseconds(`${day}T00:00:00Z`);

describe("realDay", () => {
  it("gives a day's midnight in UTC", () => {
    expect(realDay("2027-06-19")).toBe(utc("2027-06-19"));
    expect(realDay("2028-02-29")).toBe(utc("2028-02-29"));
  });

  it("reads the first day of 1970 as 0, not as no day", () => {
    expect(realDay("1970-01-01")).toBe(0);
  });

  it.each([
    "2027-02-29",
    "2027-02-30",
    "2027-13-01",
    "2027-00-10",
    "2027-06-00",
    "soon",
    "",
    "2027-6-1",
    "2027-06-19T10:00:00Z",
  ])("refuses %j", (text) => {
    expect(realDay(text)).toBeNull();
  });
});

describe("countedDay", () => {
  it.each([
    ["2027-02-30", "2027-03-02"],
    ["2027-13-01", "2028-01-01"],
    ["2027-00-10", "2026-12-10"],
    ["2027-06-00", "2027-05-31"],
    ["2027-06-19", "2027-06-19"],
  ])("counts %s on to %s", (text, day) => {
    expect(countedDay(text)).toBe(utc(day));
  });

  it.each(["soon", "", "2027-6-1", "2027-06-19T10:00:00Z", "12027-06-19"])("refuses %j", (text) => {
    expect(countedDay(text)).toBeNull();
  });
});

describe("addDays", () => {
  it.each([
    ["2026-10-03", 1, "2026-10-04"],
    ["2026-10-04", 1, "2026-10-05"],
    ["2027-04-03", 2, "2027-04-05"],
    ["2026-12-31", 1, "2027-01-01"],
    ["2027-03-01", -1, "2027-02-28"],
    ["2027-06-19", -365, "2026-06-19"],
  ])("counts from %s by %i to %s", (day, count, answer) => {
    expect(addDays(day, count)).toBe(answer);
  });
});

it("writes a day's midnight back as its text", () => {
  expect(dayText(DAY_MS)).toBe("1970-01-02");
});

it("names the day it is where the reader is, not in UTC", () => {
  expect(localDay(isoToEpochMilliseconds("2026-12-17T22:00:00Z"))).toBe("2026-12-18");
});
