import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, it } from "vitest";

import { firstUpcomingEvent, formatMonth } from "../../src/lib/wedding-month";
import { two } from "../test-support/two";

const at = (y: number, mo: number, d: number, h = 9) =>
  isoToEpochMilliseconds(`${y}-${two(mo)}-${two(d)}T${two(h)}:00:00`);

describe("formatMonth", () => {
  it("names the month and the year", () => {
    expect(formatMonth("2027-06")).toBe("June 2027");
    expect(formatMonth("2026-12")).toBe("December 2026");
    expect(formatMonth("2099-01")).toBe("January 2099");
  });

  it("hands back a value that is not a month", () => {
    for (const value of ["", "soon", "2027-13", "2027-00", "2027-6", "2027-06-01"]) {
      expect(formatMonth(value)).toBe(value);
    }
  });
});

describe("firstUpcomingEvent", () => {
  const engagement = { name: "Engagement", startAt: "2026-09-12T18:00:00+10:00" };
  const ceremony = { name: "Ceremony", startAt: "2027-06-19T15:00:00+10:00" };
  const reception = { name: "Reception", startAt: "2027-06-19T18:30:00+10:00" };
  const church = { name: "Church wedding", startAt: "2027-07-17T11:00:00+10:00" };

  it("is the earliest event that has not passed, whatever order they come in", () => {
    expect(firstUpcomingEvent([church, reception, ceremony, engagement], at(2026, 12, 22))).toEqual(
      { name: "Ceremony", date: "2027-06-19" },
    );
    expect(firstUpcomingEvent([church, ceremony, engagement], at(2027, 6, 20))).toEqual({
      name: "Church wedding",
      date: "2027-07-17",
    });
  });

  it("is the one that starts first of two on a day, and the first listed of two at one time", () => {
    const today = at(2026, 12, 22);
    const first = { name: "Ceremony", date: "2027-06-19" };
    expect(firstUpcomingEvent([ceremony, reception], today)).toEqual(first);
    expect(firstUpcomingEvent([reception, ceremony], today)).toEqual(first);
    const lunch = { name: "Lunch", startAt: ceremony.startAt };
    expect(firstUpcomingEvent([ceremony, lunch], today)).toEqual(first);
  });

  it("holds an event for the whole of its day, and lets it go the next", () => {
    const today = { name: "Ceremony", date: "2027-06-19" };
    expect(firstUpcomingEvent([ceremony], at(2027, 6, 19, 0))).toEqual(today);
    expect(firstUpcomingEvent([ceremony], at(2027, 6, 19, 23))).toEqual(today);
    expect(firstUpcomingEvent([ceremony], at(2027, 6, 20, 0))).toBeNull();
  });

  it("dates an event by the reader's own day, not the day written in it", () => {
    const abroad = { name: "Rehearsal", startAt: "2027-06-19T20:00:00-05:00" };
    expect(firstUpcomingEvent([abroad], at(2027, 6, 20, 0))).toEqual({
      name: "Rehearsal",
      date: "2027-06-20",
    });
  });

  it("is null when every event has passed, and when there are none", () => {
    expect(firstUpcomingEvent([engagement], at(2026, 12, 22))).toBeNull();
    expect(firstUpcomingEvent([], at(2026, 12, 22))).toBeNull();
  });

  it("passes over a start time it cannot read, wherever it comes", () => {
    const unread = { name: "Brunch", startAt: "to be confirmed" };
    const empty = { name: "Drinks", startAt: "" };
    const answer = { name: "Ceremony", date: "2027-06-19" };
    expect(firstUpcomingEvent([unread, ceremony, empty], at(2026, 12, 22))).toEqual(answer);
    expect(firstUpcomingEvent([unread, empty], at(2026, 12, 22))).toBeNull();
  });
});
