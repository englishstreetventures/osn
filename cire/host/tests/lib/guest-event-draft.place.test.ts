import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import type { EventRow } from "../../src/lib/events-store";
import { createGuestEventDraft } from "../../src/lib/guest-event-draft";

const OLDER: EventRow = {
  id: "evt_1",
  name: "Ceremony",
  slug: "ceremony",
  sortOrder: 0,
  startAt: "2026-11-14T15:00:00+11:00",
  endAt: "",
  timezone: "Australia/Sydney",
  address: null,
  description: "",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  imageUrl: null,
  imageCrop: null,
};
const JAIPUR = { city: "Jaipur", country: "IN" };
const UDAIPUR = { city: "Udaipur", country: "IN" };

let dispose = () => {};

const draftOf = (...events: EventRow[]) => {
  const store = createRoot((end) => {
    dispose = end;
    return createGuestEventDraft();
  });
  store.load(events, [], [], "rev_1");
  flush();
  return store;
};

const sent = (store: ReturnType<typeof draftOf>, scope: "events" | "guests" = "events") =>
  store.toWire(scope).events;

describe("an event's city in the draft", () => {
  afterEach(() => dispose());

  it("is read, sent when chosen, and sent as null when cleared", () => {
    const store = draftOf({ ...OLDER, place: JAIPUR });
    expect(store.dirty()).toBe(false);
    expect(sent(store)[0]).toMatchObject({ place: JAIPUR });
    const { key } = store.draft.events[0]!;
    store.updateEvent(key, { place: UDAIPUR });
    flush();
    expect(sent(store)[0]).toMatchObject({ place: UDAIPUR });
    expect(store.dirty()).toBe(true);
    store.updateEvent(key, { place: null });
    flush();
    expect(sent(store)[0]).toMatchObject({ place: null });
    expect(sent(store, "guests")[0]).not.toHaveProperty("place");
  });

  it("is not sent while any row came without one, and is for a wedding with no events", () => {
    const store = draftOf({ ...OLDER, place: JAIPUR }, { ...OLDER, id: "evt_2", sortOrder: 1 });
    expect(store.eventPlaces()).toBe(false);
    for (const event of sent(store)) expect(event).not.toHaveProperty("place");
    store.reset();
    flush();
    expect(store.eventPlaces()).toBe(true);

    const empty = draftOf();
    expect(empty.eventPlaces()).toBe(true);
    empty.addEvent();
    flush();
    expect(sent(empty)).toEqual([expect.objectContaining({ place: null })]);
  });

  it("never sends the zone a city gave a new event under its own name", () => {
    const store = draftOf();
    const key = store.addEvent();
    flush();
    store.updateEvent(key, { place: JAIPUR, cityZone: "Asia/Kolkata", timezone: "Asia/Kolkata" });
    flush();
    expect(sent(store)[0]).toMatchObject({ place: JAIPUR, timezone: "Asia/Kolkata" });
    expect(sent(store)[0]).not.toHaveProperty("cityZone");
  });

  it("keeps an unsaved city through a co-host's change to the same event", () => {
    const store = draftOf({ ...OLDER, place: null });
    store.updateEvent(store.draft.events[0]!.key, { place: JAIPUR });
    flush();
    store.rebase([{ ...OLDER, name: "Vows", place: UDAIPUR }], [], [], "rev_2");
    flush();
    expect(sent(store)[0]).toMatchObject({ name: "Vows", place: JAIPUR });
    store.rebase([OLDER], [], [], "rev_3");
    flush();
    expect(sent(store)[0]).not.toHaveProperty("place");
  });

  it("is fresh, on the same event, after a reload with nothing edited", () => {
    const store = draftOf({ ...OLDER, sortOrder: 4, place: JAIPUR });
    const { key } = store.draft.events[0]!;
    expect(store.rebase([{ ...OLDER, sortOrder: 4, place: UDAIPUR }], [], [], "rev_2")).toEqual([]);
    flush();
    expect(JAIPUR, "the rows it was given are left alone").toEqual({
      city: "Jaipur",
      country: "IN",
    });
    expect(store.dirty()).toBe(false);
    expect(store.draft.events[0]).toMatchObject({ key, id: "evt_1", place: UDAIPUR });
  });

  it("stays on a new event through a reload, with the zone it gave", () => {
    const store = draftOf({ ...OLDER, place: null });
    const key = store.addEvent();
    flush();
    store.updateEvent(key, { place: JAIPUR, cityZone: "Asia/Kolkata", timezone: "Asia/Kolkata" });
    flush();
    store.rebase([{ ...OLDER, name: "Vows", place: null }], [], [], "rev_2");
    flush();
    expect(store.draft.events.find((event) => event.id === null)).toMatchObject({
      key,
      place: JAIPUR,
      cityZone: "Asia/Kolkata",
      timezone: "Asia/Kolkata",
    });
  });

  it("goes with the events a delete leaves, only to an API that has places", () => {
    const left = (...rows: EventRow[]) => {
      const store = draftOf(...rows, { ...rows[0]!, id: "evt_2", name: "Party" });
      return store.wireWithout(store.draft.events[1]!.key).events;
    };
    expect(left({ ...OLDER, place: JAIPUR })).toEqual([
      expect.objectContaining({ id: "evt_1", place: JAIPUR }),
    ]);
    expect(left(OLDER)[0]).not.toHaveProperty("place");
  });
});
