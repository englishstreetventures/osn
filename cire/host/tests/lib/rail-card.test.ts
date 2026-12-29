import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, it } from "vitest";

import { railCard } from "../../src/lib/rail-card";
import { guestsCount } from "../../src/lib/rail-counts";
import type { RsvpEvent } from "../../src/lib/rsvps-store";

const NOW = isoToEpochMilliseconds("2026-10-01T09:00:00");

const tally = (invited: number, responded: number): RsvpEvent => ({
  id: `evt_${invited}_${responded}`,
  name: "Event",
  invited,
  attending: responded,
  declined: 0,
  maybe: 0,
  responded,
  noResponse: invited - responded,
  guests: [],
  unresponded: [],
});

const on = (name: string, month: number, day: number) => ({
  name,
  startAt: epochMillisecondsToIso(
    isoToEpochMilliseconds(
      `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T15:00:00`,
    ),
  ),
});

const PARTY = on("Engagement party", 10, 13);
const CEREMONY = on("Ceremony", 11, 20);
const LUNCH = on("Family lunch", 9, 30);

const JUNE = { weddingMonth: "2027-06", weddingDate: "2027-06-01" };
const UNDECIDED = { weddingMonth: null, weddingDate: null };

type Input = Parameters<typeof railCard>[0];
const countdown = (input: Partial<Input>) =>
  railCard({ settings: JUNE, events: [], replies: null, now: NOW, ...input }).countdown;
const replies = (rows: RsvpEvent[] | null) =>
  railCard({ settings: null, events: null, replies: rows, now: NOW }).replies;

describe("railCard", () => {
  it("counts to the first event that has not passed, of any kind, whatever the month", () => {
    expect(countdown({ events: [CEREMONY, PARTY, LUNCH] })).toEqual({
      kind: "event",
      days: 12,
      name: "Engagement party",
      date: "2026-10-13",
    });
    expect(countdown({ settings: UNDECIDED, events: [CEREMONY] })).toMatchObject({
      name: "Ceremony",
      days: 50,
    });
  });

  it("counts an event today, and passes over one whose start cannot be read", () => {
    const today = on("Ceremony", 10, 1);
    const unread = { name: "Brunch", startAt: "to be confirmed" };
    expect(countdown({ events: [unread, today] })).toMatchObject({ name: "Ceremony", days: 0 });
    expect(countdown({ events: [unread] })).toEqual({ kind: "month", month: "2027-06" });
  });

  it("shows the month when every event has passed, there are none, or they are unread", () => {
    for (const events of [[LUNCH], [], null]) {
      expect(countdown({ events })).toEqual({ kind: "month", month: "2027-06" });
    }
  });

  it("reads the month from the date an older API answers alone", () => {
    expect(countdown({ settings: { weddingDate: "2027-06-20" } })).toEqual({
      kind: "month",
      month: "2027-06",
    });
  });

  it("says there is no month only of a wedding known to have none", () => {
    for (const events of [[LUNCH], [], null]) {
      expect(countdown({ settings: UNDECIDED, events })).toEqual({ kind: "none" });
      expect(countdown({ settings: null, events })).toBeNull();
    }
  });

  it("still counts to an event while the settings are unread", () => {
    expect(countdown({ settings: null, events: [CEREMONY] })).toMatchObject({ name: "Ceremony" });
  });

  it("counts the replies as the Guests row does", () => {
    const rows = [tally(100, 80), tally(20, 4)];
    expect(replies(rows)).toEqual({ responded: 84, invited: 120 });
    expect(guestsCount(rows)?.spoken).toBe("84 of 120 replied");
  });

  it("has no replies while nobody is invited or they are unread", () => {
    expect(replies([tally(0, 0)])).toBeNull();
    expect(replies([])).toBeNull();
    expect(replies(null)).toBeNull();
  });

  it("counts an invitation nobody has answered", () => {
    expect(replies([tally(3, 0)])).toEqual({ responded: 0, invited: 3 });
  });
});
