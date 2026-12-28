import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import type { EventRow } from "../../src/lib/events-store";
import {
  createGuestEventDraft,
  type EventField,
  type FieldError,
} from "../../src/lib/guest-event-draft";
import type { OrganiserGuestRow } from "../../src/lib/guests-store";

const event = (id: string, name: string, sortOrder: number, over: Partial<EventRow> = {}) =>
  ({
    id,
    name,
    slug: id,
    sortOrder,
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
    runOfShow: [],
    ...over,
  }) satisfies EventRow;

const guest = (guestId: string, firstName: string, events: string[]): OrganiserGuestRow => ({
  guestId,
  familyId: "fam_a",
  publicId: "SHARMA-KITE-77Q2",
  familyName: "Sharma",
  firstName,
  lastName: "",
  nickname: null,
  events,
  codeSharedAt: null,
  firstOpenedAt: null,
  deactivatedAt: null,
});

const MEHNDI = event("evt_m", "Mehndi", 7, { startAt: "2026-11-12T17:00:00+11:00" });
const CEREMONY = event("evt_c", "Ceremony", 9);
const RECEPTION = event("evt_r", "Reception", 2, { startAt: "2026-11-14T18:00:00+11:00" });
const BY_DATE = [MEHNDI, CEREMONY, RECEPTION];

const GUESTS = [guest("g_ada", "Ada", ["evt_c", "evt_r"]), guest("g_ben", "Ben", ["evt_m"])];

const roots: (() => void)[] = [];
afterEach(() => {
  for (const dispose of roots.splice(0)) dispose();
});

function loaded(events: EventRow[] = BY_DATE, guests: OrganiserGuestRow[] = GUESTS) {
  const draft = createRoot((dispose) => {
    roots.push(dispose);
    return createGuestEventDraft({ events, guests, households: [], revision: "rev_1" });
  });
  return new Proxy(draft, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const result: unknown = value(...args);
        flush();
        return result;
      };
    },
  });
}

type Store = ReturnType<typeof loaded>;
type Patch = Parameters<Store["updateEvent"]>[1];

const keyOf = (store: Store, id: string) => store.draft.events.find((e) => e.id === id)!.key;
const names = (store: Store) => store.draft.events.map((e) => e.name);
const numbers = (store: Store) => store.toWire().events.map((e) => [e.name, e.sortOrder]);
const invitations = (store: Store) =>
  store.toWire().families.flatMap((f) => f.guests.map((g) => [g.firstName, g.eventNames]));

describe("the events' order in the draft", () => {
  it("keeps the order the API sends, two events at one start included, and their numbers", () => {
    const together = [
      event("evt_z", "Speeches", 4),
      event("evt_a", "Toasts", 4),
      event("evt_b", "Cake", 1),
    ];
    const store = loaded(together);
    expect(names(store)).toEqual(["Speeches", "Toasts", "Cake"]);
    expect(numbers(store)).toEqual([
      ["Speeches", 4],
      ["Toasts", 4],
      ["Cake", 1],
    ]);
  });

  it("leaves the other events' numbers alone when one is deleted", () => {
    const store = loaded();
    store.removeEvent(keyOf(store, "evt_c"));
    expect(numbers(store)).toEqual([
      ["Mehndi", 7],
      ["Reception", 2],
    ]);
  });

  it("numbers a new event one past the highest, and the first one nought", () => {
    const store = loaded();
    store.addEvent();
    store.addEvent();
    expect(store.draft.events.map((e) => e.sortOrder)).toEqual([7, 9, 2, 10, 11]);
    const empty = loaded([], []);
    empty.addEvent();
    expect(empty.draft.events[0]!.sortOrder).toBe(0);
  });
});

it("sends back the colours an event was loaded with, on a rebase too", () => {
  const dressCodePalette = [
    { name: "Sage", color: "#9caf88" },
    { name: "Gold", color: "#d4af37" },
  ];
  const store = loaded([{ ...CEREMONY, dressCodePalette }], []);
  expect(store.toWire("events").events[0]!.dressCodePalette).toEqual(dressCodePalette);
  store.rebase([{ ...CEREMONY, dressCodePalette }], [], [], "rev_2");
  expect(store.toWire("events").events[0]!.dressCodePalette).toEqual(dressCodePalette);
});

describe("a rebase onto events in date order", () => {
  it("is not dirty with nothing edited, whatever numbers are stored", () => {
    for (const guests of [GUESTS, []]) {
      const store = loaded(BY_DATE, guests);
      const moved = [CEREMONY, { ...MEHNDI, startAt: "2026-11-14T16:00:00+11:00" }, RECEPTION];
      expect(store.rebase(moved, guests, [], "rev_2")).toEqual([]);
      expect(names(store)).toEqual(["Ceremony", "Mehndi", "Reception"]);
      expect(store.dirty()).toBe(false);
    }
  });

  it("is clean again once the edit it kept is taken back", () => {
    const store = loaded();
    store.updateEvent(keyOf(store, "evt_c"), { address: "St Mary's" });
    store.rebase([MEHNDI, RECEPTION, CEREMONY], GUESTS, [], "rev_2");
    expect(store.dirty()).toBe(true);
    store.updateEvent(keyOf(store, "evt_c"), { address: null });
    expect(store.dirty()).toBe(false);
  });

  it("keeps each event's key, and gives one added elsewhere a key of its own", () => {
    const store = loaded();
    const before = new Map(store.draft.events.map((e) => [e.id, e.key]));
    store.rebase([event("evt_n", "Brunch", 10), ...BY_DATE.toReversed()], GUESTS, [], "rev_2");
    for (const e of store.draft.events.filter(({ id }) => id !== "evt_n")) {
      expect(e.key).toBe(before.get(e.id));
    }
    expect(new Set(store.draft.events.map((e) => e.key)).size).toBe(4);
  });

  it("keeps every guest's invitations, and adds those a co-host gave", () => {
    const store = loaded();
    store.updateEvent(keyOf(store, "evt_r"), { name: "Dinner" });
    const invited = [guest("g_ada", "Ada", ["evt_c", "evt_r"]), guest("g_ben", "Ben", ["evt_r"])];
    store.rebase(BY_DATE, invited, [], "rev_2");
    expect(invitations(store)).toEqual([
      ["Ada", ["Ceremony", "Dinner"]],
      ["Ben", ["Dinner"]],
    ]);
  });

  it("keeps a deleted event out, and out of the invitations the fresh rows give it", () => {
    const store = loaded();
    store.removeEvent(keyOf(store, "evt_r"));
    store.rebase(BY_DATE, GUESTS, [], "rev_2");
    expect(names(store)).toEqual(["Mehndi", "Ceremony"]);
    expect(invitations(store)).toEqual([
      ["Ada", ["Ceremony"]],
      ["Ben", ["Mehndi"]],
    ]);
  });

  it("puts new events last, numbered past one a co-host added meanwhile", () => {
    const store = loaded();
    store.updateEvent(store.addEvent(), { name: "Brunch" });
    store.updateEvent(store.addEvent(), { name: "Farewell" });
    store.rebase([...BY_DATE, event("evt_n", "After party", 10)], GUESTS, [], "rev_2");
    expect(numbers(store)).toEqual([
      ["Mehndi", 7],
      ["Ceremony", 9],
      ["Reception", 2],
      ["After party", 10],
      ["Brunch", 11],
      ["Farewell", 12],
    ]);
  });
});

describe("two events of one name", () => {
  const TAKEN = "Another event already has this name.";
  const clash = (store: Store) =>
    store.errors().filter((e: FieldError) => e.message === TAKEN && e.field === "name");
  const holders = (store: Store) =>
    clash(store).map((e) => store.draft.events.find(({ key }) => key === e.key)!.id);

  it("is the fault of the one renamed, whichever comes first in the list", () => {
    const first = loaded();
    first.updateEvent(keyOf(first, "evt_m"), { name: " reception " });
    expect(holders(first)).toEqual(["evt_m"]);

    const last = loaded();
    last.updateEvent(keyOf(last, "evt_r"), { name: "Mehndi" });
    expect(holders(last)).toEqual(["evt_r"]);
  });

  it("is the fault of a new event, not of the one that had the name", () => {
    const store = loaded();
    store.updateEvent(store.addEvent(), { name: "Mehndi" });
    expect(holders(store)).toEqual([null]);
  });

  const TWINS = [MEHNDI, event("evt_1", "Reception", 0), event("evt_2", "reception", 1)];

  it("is the second one's when both came that way, and blocks a guests save", () => {
    const store = loaded(TWINS, [guest("g_ada", "Ada", ["evt_1"])]);
    expect(holders(store)).toEqual(["evt_2"]);
    expect(store.errors()).toHaveLength(1);
    expect(store.storedErrors()).toEqual([]);
  });

  it("adds the one renamed to a pair that came that way, and goes with a new name", () => {
    const store = loaded(TWINS, []);
    store.updateEvent(keyOf(store, "evt_m"), { name: "Reception" });
    expect(holders(store)).toEqual(["evt_m", "evt_2"]);
    store.updateEvent(keyOf(store, "evt_m"), { name: "Mehndi" });
    store.updateEvent(keyOf(store, "evt_2"), { name: "Dinner" });
    expect(clash(store)).toEqual([]);
  });

  it("holds one of two that were renamed alike, the second", () => {
    const store = loaded();
    store.updateEvent(keyOf(store, "evt_m"), { name: "Party" });
    store.updateEvent(keyOf(store, "evt_r"), { name: "Party" });
    expect(holders(store)).toEqual(["evt_r"]);
  });
});

describe("the field an event error is about", () => {
  const LONG = "x".repeat(10_001);

  it.each([
    ["name", "none", { name: "" }],
    ["name", "one too long", { name: LONG }],
    ["startAt", "none", { startAt: "" }],
    ["startAt", "a day alone", { startAt: "2026-11-14" }],
    ["startAt", "free text", { startAt: "soon" }],
    ["startAt", "no offset", { startAt: "2026-11-14T15:00" }],
    ["endAt", "a day alone", { endAt: "2026-11-14" }],
    ["endAt", "free text", { endAt: "late" }],
    ["endAt", "no offset", { endAt: "2026-11-14T23:00" }],
    ["timezone", "none", { timezone: "" }],
    ["timezone", "one too long", { timezone: LONG }],
    ["timezone", "one no browser knows", { timezone: "AEST" }],
    ["venueName", "one too long", { venueName: LONG }],
    ["address", "one too long", { address: LONG }],
    ["description", "one too long", { description: LONG }],
    ["dressCodeDescription", "one too long", { dressCodeDescription: LONG }],
    ["pinterestUrl", "no web link", { pinterestUrl: "ftp://pins" }],
    ["pinterestUrl", "one too long", { pinterestUrl: `https://pins/${LONG}` }],
    ["mapsUrl", "no web link", { mapsUrl: "ftp://maps" }],
    ["mapsUrl", "one too long", { mapsUrl: `https://maps/${LONG}` }],
    [
      "dressCodePalette",
      "a swatch with no name",
      { dressCodePalette: [{ name: "", color: "#ffffff" }] },
    ],
    [
      "dressCodePalette",
      "a swatch name too long",
      { dressCodePalette: [{ name: LONG, color: "#ffffff" }] },
    ],
    [
      "dressCodePalette",
      "a colour not allowed",
      { dressCodePalette: [{ name: "Gold", color: "url(x)" }] },
    ],
    ["gettingThere", "one too long", { gettingThere: LONG }],
    ["guestPolicyNote", "one too long", { guestPolicyNote: LONG }],
  ] satisfies [EventField, string, Patch][])("is %s for %s", (field, _what, patch) => {
    const store = loaded();
    store.updateEvent(keyOf(store, "evt_c"), patch);
    expect(store.errors().map((e) => [e.key, e.field, e.item])).toEqual([
      [keyOf(store, "evt_c"), field, undefined],
    ]);
    expect(store.errors()[0]!.message).toMatch(/^\w.+\w\.$/);
  });

  it("is the run of show for too many items, and the item's own part for one of them", () => {
    const store = loaded();
    const key = keyOf(store, "evt_c");
    const items = Array.from({ length: 51 }, (_, i) => ({
      key: `item_${i}`,
      time: "15:00",
      label: "Vows",
    }));
    store.updateEvent(key, { runOfShow: items });
    expect(store.errors().map((e) => [e.field, e.item])).toEqual([["runOfShow", undefined]]);
    store.updateEvent(key, { runOfShow: [{ key: "item_a", time: "", label: "" }] });
    expect(store.errors().map((e) => [e.field, e.item])).toEqual([
      ["time", "item_a"],
      ["label", "item_a"],
    ]);
  });

  it("is named on a stored value too", () => {
    const store = loaded([
      event("evt_o", "", 0, { startAt: "2026-11-14T15:00", timezone: "AEST" }),
    ]);
    expect(store.storedErrors().map((e) => e.field)).toEqual(["name", "startAt", "timezone"]);
  });
});

describe("wireWithout", () => {
  it("sends every event but the one, and leaves the draft and its typing alone", () => {
    const store = loaded();
    const ceremony = keyOf(store, "evt_c");
    store.updateEvent(ceremony, { address: "Half typed" });
    const wire = store.wireWithout(ceremony);
    expect(wire.events.map((e) => [e.id, e.sortOrder, e.description])).toEqual([
      ["evt_m", 7, ""],
      ["evt_r", 2, ""],
    ]);
    expect(wire.families.flatMap((f) => f.guests.map((g) => g.eventNames))).toEqual([
      ["Reception"],
      ["Mehndi"],
    ]);
    expect(names(store)).toEqual(["Mehndi", "Ceremony", "Reception"]);
    expect(store.draft.events[1]!.address).toBe("Half typed");
    expect(store.dirty()).toBe(true);
  });

  it("leaves out what the API it loaded from does not read", () => {
    const { runOfShow: _runOfShow, ...older } = MEHNDI;
    const store = loaded([older, CEREMONY], []);
    const wire = store.wireWithout(keyOf(store, "evt_c"));
    expect(wire.events).toHaveLength(1);
    expect(wire.events[0]).not.toHaveProperty("runOfShow");
  });
});
