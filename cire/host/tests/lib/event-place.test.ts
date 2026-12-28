import { describe, expect, it } from "vitest";

import { type PickedCity, placePatch } from "../../src/lib/event-place";

type Placed = Parameters<typeof placePatch>[0];

const JAIPUR: PickedCity = { city: "Jaipur", country: "IN", zone: "Asia/Kolkata" };

const NEW: Placed = {
  id: null,
  startAt: "2026-11-20T16:00:00+11:00",
  endAt: "2026-11-20T23:30:00+11:00",
  timezone: "Australia/Sydney",
  cityZone: null,
};

const after = (event: Placed, picked: PickedCity | null) => ({
  ...event,
  ...placePatch(event, picked),
});

describe("picking a city for an event", () => {
  it("gives a new event the city's zone, and keeps the clock time", () => {
    expect(after(NEW, JAIPUR)).toEqual({
      id: null,
      place: { city: "Jaipur", country: "IN" },
      startAt: "2026-11-20T16:00:00+05:30",
      endAt: "2026-11-20T23:30:00+05:30",
      timezone: "Asia/Kolkata",
      cityZone: "Asia/Kolkata",
    });
  });

  it("changes nothing but the place of a saved event", () => {
    const saved = { ...NEW, id: "evt_1" };
    expect(placePatch(saved, JAIPUR)).toEqual({ place: { city: "Jaipur", country: "IN" } });
    expect(placePatch(saved, null)).toEqual({ place: null });
  });

  it("puts the browser's zone back when the city is cleared", () => {
    expect(after(after(NEW, JAIPUR), null)).toEqual({ ...NEW, place: null });
  });

  it("leaves a zone the host then picked by hand", () => {
    const byHand = {
      ...after(NEW, JAIPUR),
      timezone: "Asia/Tokyo",
      startAt: "2026-11-20T16:00:00+09:00",
      endAt: "",
    };
    expect(after(byHand, null)).toMatchObject({
      place: null,
      timezone: "Asia/Tokyo",
      startAt: "2026-11-20T16:00:00+09:00",
      endAt: "",
    });
  });

  it("gives the zone to an event with no date yet, or with a date and no time", () => {
    expect(after({ ...NEW, startAt: "", endAt: "" }, JAIPUR)).toMatchObject({
      timezone: "Asia/Kolkata",
      startAt: "",
      endAt: "",
    });
    expect(after({ ...NEW, startAt: "2026-11-20", endAt: "" }, JAIPUR)).toMatchObject({
      timezone: "Asia/Kolkata",
      startAt: "2026-11-20",
    });
  });

  it("keeps the event's own zone and times when the browser does not know the town's", () => {
    const patch = placePatch(NEW, { ...JAIPUR, zone: "Asia/Nowhere" });
    expect(patch).toEqual({ place: { city: "Jaipur", country: "IN" } });
  });

  it("knows the city's zone by its other name", () => {
    const renamed = { ...after(NEW, JAIPUR), timezone: "Asia/Calcutta" };
    expect(after(renamed, null)).toEqual({ ...NEW, place: null });
  });

  it("gives up the first town's zone for a second one the browser does not know", () => {
    const LVIV: PickedCity = { city: "Lviv", country: "UA", zone: "Asia/Nowhere" };
    const place = { city: "Lviv", country: "UA" };
    const inJaipur = after(NEW, JAIPUR);
    expect(after(inJaipur, LVIV)).toEqual({ ...NEW, place });
    const byHand = { ...inJaipur, timezone: "Asia/Dubai" };
    expect(placePatch(byHand, LVIV)).toEqual({ place });
  });
});
