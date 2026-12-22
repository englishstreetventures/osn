import { describe, expect, it } from "vitest";

import { railCard } from "../../src/lib/rail-card";
import { guestsCount } from "../../src/lib/rail-counts";
import type { RsvpEvent } from "../../src/lib/rsvps-store";

const NOW = new Date(2026, 9, 1, 9).getTime();

const event = (invited: number, responded: number): RsvpEvent => ({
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

const card = (settings: { weddingDate: string | null } | null, replies: RsvpEvent[] | null) =>
  railCard({ settings, replies, now: NOW });

describe("railCard", () => {
  it("counts the days to the date and names it", () => {
    const { date } = card({ weddingDate: "2026-10-13" }, null);
    expect(date).toMatchObject({ days: 12 });
    expect((date as { text: string }).text).toContain("13 October 2026");
  });

  it("tells a wedding with no date from one whose settings are unread", () => {
    expect(card({ weddingDate: null }, null).date).toBe("unset");
    expect(card(null, null).date).toBeNull();
  });

  it("names no day for a value that is not a date", () => {
    expect(card({ weddingDate: "soon" }, null).date).toBeNull();
  });

  it("counts the replies as the Guests row does", () => {
    const events = [event(100, 80), event(20, 4)];
    expect(card(null, events).replies).toEqual({ responded: 84, invited: 120 });
    expect(guestsCount(events)?.spoken).toBe("84 of 120 replied");
  });

  it("has no replies while nobody is invited or they are unread", () => {
    expect(card(null, [event(0, 0)]).replies).toBeNull();
    expect(card(null, []).replies).toBeNull();
    expect(card(null, null).replies).toBeNull();
  });

  it("counts an invitation nobody has answered", () => {
    expect(card(null, [event(3, 0)]).replies).toEqual({ responded: 0, invited: 3 });
  });
});
