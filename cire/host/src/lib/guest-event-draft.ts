import { normaliseGuestEmail, parseGuestEmail } from "@cire/guest-email";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import {
  createMemo,
  createSignal,
  createStore,
  reconcile,
  snapshot as storeSnapshot,
} from "solid-js";

import { isDateOnly } from "./event-datetime";
import {
  type ChildrenPolicy,
  isClockTime,
  MAX_RUN_OF_SHOW_ITEMS,
  MAX_RUN_OF_SHOW_LABEL,
  type PlusOnePolicy,
} from "./event-guest-details";
import type { EventRow } from "./events-store";
import {
  isBlankName,
  isHttpUrl,
  isIsoTimestamp,
  isPaletteColorSafe,
  isStoredTimestamp,
  MAX_CELL_LENGTH,
  normaliseName,
} from "./guest-validation";
import type { OrganiserGuestRow } from "./guests-store";
import type { OrganiserHouseholdRow } from "./households-store";
import type { EventPlace } from "./place-names";
import { isolated, shortName } from "./short-name";
import { browserTimeZone, isKnownTimeZone } from "./timezones";

let keySeq = 0;
const nextKey = () => `new-${++keySeq}`;

/** One item of an event's run of show, as the drawer edits it. */
export interface DraftRunOfShowItem {
  /** Stable `<For>` key (client-only; never sent). */
  readonly key: string;
  /** A 24-hour `HH:MM` in the event's zone, or `""` while not yet set. */
  time: string;
  label: string;
}

export interface DraftEvent {
  /** Stable `<For>` key (client-only; never sent). */
  readonly key: string;
  /** Server id, or `null` for a row added in this session. */
  id: string | null;
  name: string;
  startAt: string;
  endAt: string;
  timezone: string;
  /** The event's About text; `""` when it has none (the column is NOT NULL). */
  description: string;
  /** The venue's name, shown above the address; null when it has none. */
  venueName: string | null;
  address: string | null;
  /** The town and country chosen for it; null when there is none. */
  place: EventPlace | null;
  /** The zone a city gave an event not saved yet (`placePatch`), so clearing
   *  the city can take it back. Client-only; never sent. */
  cityZone: string | null;
  /** The run of show in the organiser's order; the guest reads it in time order. */
  runOfShow: DraftRunOfShowItem[];
  /** Parking, transport and accessibility notes; null when there are none. */
  gettingThere: string | null;
  /** The guest policy: two presets (null ⇒ not stated) and a note. */
  childrenPolicy: ChildrenPolicy | null;
  plusOnePolicy: PlusOnePolicy | null;
  guestPolicyNote: string | null;
  dressCodeDescription: string | null;
  dressCodePalette: { name: string; color: string }[];
  pinterestUrl: string | null;
  mapsUrl: string | null;
  sortOrder: number;
}

/** The event fields the drawer form edits (everything on {@link DraftEvent}
 *  except the client `key`, the server `id`, and `sortOrder` — those are managed
 *  by the store, not typed into the form). */
export type EventPatch = Partial<
  Pick<
    DraftEvent,
    | "name"
    | "startAt"
    | "endAt"
    | "timezone"
    | "description"
    | "venueName"
    | "address"
    | "place"
    | "cityZone"
    | "runOfShow"
    | "gettingThere"
    | "childrenPolicy"
    | "plusOnePolicy"
    | "guestPolicyNote"
    | "dressCodeDescription"
    | "dressCodePalette"
    | "pinterestUrl"
    | "mapsUrl"
  >
>;

/** A fresh run-of-show item with its own `<For>` key. */
export function runOfShowItem(time = "", label = ""): DraftRunOfShowItem {
  return { key: nextKey(), time, label };
}

export interface DraftGuest {
  readonly key: string;
  id: string | null;
  firstName: string;
  lastName: string;
  nickname: string | null;
  /**
   * The guest's address as the organiser sees and edits it: `""` for none.
   * Absent when the rows came from an API older than the column, and then the
   * draft says nothing about addresses.
   */
  email?: string;
  /**
   * The address as loaded, never edited. The draft sends an address only when
   * `email` differs from it, and sends it back as `emailExpected`, so a save
   * never touches an address the organiser did not change, and never
   * overwrites one a guest saved since the load.
   */
  emailLoaded?: string;
  /** Who gave the loaded address. A guest's own is read-only in the editor:
   *  the organiser may remove it, never change it. */
  emailSource?: "guest" | "organiser_attested" | null;
  /** Client keys of the events this guest attends (matrix cells). Kept as event
   *  KEYS (not ids) so a not-yet-saved event could be referenced later in E6;
   *  serialisation resolves keys → the event's current name for the wire. */
  eventKeys: string[];
}

export interface DraftFamily {
  readonly key: string;
  id: string | null;
  /** Family claim code (`publicId`). Existing households keep theirs so a rename
   *  never re-mints; new households get `null` (the reconcile auto-mints, exactly
   *  like the import — households are ALWAYS coded). */
  publicId: string | null;
  familyName: string;
  guests: DraftGuest[];
}

export interface DraftState {
  events: DraftEvent[];
  families: DraftFamily[];
}

interface WireGuest {
  id?: string;
  firstName: string;
  lastName: string;
  nickname: string | null;
  eventNames: string[];
  /** Present only for a guest whose address the organiser changed: `null`
   *  removes it. */
  email?: string | null;
  /** The address the editor loaded, sent with `email`. */
  emailExpected?: string | null;
}
interface WireFamily {
  id?: string;
  publicId?: string;
  familyName: string;
  guests: WireGuest[];
}
interface WireEvent {
  id?: string;
  name: string;
  startAt: string;
  endAt: string;
  timezone: string;
  /** Required by cire-api releases older than the venue name; the current API
   *  ignores it. Always null. */
  location: null;
  /** Left out of a guests save, which governs no event; absent leaves the
   *  stored value. */
  description?: string;
  venueName?: string | null;
  place?: EventPlace | null;
  runOfShow?: { time: string; label: string }[];
  gettingThere?: string | null;
  childrenPolicy?: ChildrenPolicy | null;
  plusOnePolicy?: PlusOnePolicy | null;
  guestPolicyNote?: string | null;
  address: string | null;
  dressCodeDescription: string | null;
  dressCodePalette: { name: string; color: string }[];
  pinterestUrl: string | null;
  mapsUrl: string | null;
  sortOrder: number;
}
export interface DesiredStateWire {
  events: WireEvent[];
  families: WireFamily[];
}

function readsEventDetails(events: readonly EventRow[]): boolean {
  return events.every((e) => "runOfShow" in e);
}

function readsEventPlaces(events: readonly EventRow[]): boolean {
  return events.every((e) => "place" in e);
}

const eventKeysById = (events: readonly DraftEvent[]): Map<string | null, string> =>
  new Map(events.map((e) => [e.id, e.key]));

const nextSortOrder = (events: readonly DraftEvent[]): number =>
  events.reduce((highest, e) => Math.max(highest, e.sortOrder), -1) + 1;

function buildDraft(
  events: EventRow[],
  guests: OrganiserGuestRow[],
  households: OrganiserHouseholdRow[] = [],
  keptKeys: ReadonlyMap<string | null, string> = new Map(),
): DraftState {
  const draftEvents: DraftEvent[] = events.map((e) => ({
    key: keptKeys.get(e.id) ?? nextKey(),
    id: e.id,
    name: e.name,
    startAt: e.startAt,
    endAt: e.endAt,
    timezone: e.timezone,
    description: e.description,
    venueName: e.venueName ?? null,
    address: e.address,
    place: e.place ? { city: e.place.city, country: e.place.country } : null,
    cityZone: null,
    runOfShow: (e.runOfShow ?? []).map((item) => runOfShowItem(item.time, item.label)),
    gettingThere: e.gettingThere ?? null,
    childrenPolicy: e.childrenPolicy ?? null,
    plusOnePolicy: e.plusOnePolicy ?? null,
    guestPolicyNote: e.guestPolicyNote ?? null,
    dressCodeDescription: e.dressCodeDescription,
    dressCodePalette: (e.dressCodePalette ?? []).map((s) => ({ name: s.name, color: s.color })),
    pinterestUrl: e.pinterestUrl,
    mapsUrl: e.mapsUrl,
    sortOrder: e.sortOrder,
  }));

  const eventKeyById = eventKeysById(draftEvents);

  const byFamily = new Map<string, DraftFamily>();
  for (const g of guests) {
    if (g.plusOneOf !== undefined && g.plusOneOf !== null) continue;
    let fam = byFamily.get(g.familyId);
    if (!fam) {
      fam = {
        key: nextKey(),
        id: g.familyId,
        publicId: g.publicId,
        familyName: g.familyName,
        guests: [],
      };
      byFamily.set(g.familyId, fam);
    }
    const guest: DraftGuest = {
      key: nextKey(),
      id: g.guestId,
      firstName: g.firstName,
      lastName: g.lastName,
      nickname: g.nickname,
      eventKeys: g.events.map((id) => eventKeyById.get(id)).filter((k): k is string => Boolean(k)),
    };
    if (g.email !== undefined) {
      guest.email = g.email ?? "";
      guest.emailLoaded = g.email ?? "";
      guest.emailSource = g.emailSource ?? null;
    }
    fam.guests.push(guest);
  }

  for (const h of households) {
    if (byFamily.has(h.familyId)) continue;
    byFamily.set(h.familyId, {
      key: nextKey(),
      id: h.familyId,
      publicId: h.publicId,
      familyName: h.familyName,
      guests: [],
    });
  }

  return { events: draftEvents, families: Array.from(byFamily.values()) };
}

function trimmedOrNull(value: string | null): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Serialise the draft into the DesiredState the editor front door POSTs. Existing
 * rows send their `id` (rename-safe update); new rows omit it (server mints).
 * Attendance is emitted as event NAMES (the wire's `eventNames`), resolved from
 * each guest's event keys through the draft's current event list — so ticking a
 * box after renaming an event still links the right event.
 *
 * `scope` is the save's: a `"guests"` save governs no event, so its events
 * leave out the description and venue name, which can run long and which the
 * server would only store with the change; absent means "leave as stored".
 *
 * `eventDetails` says whether the API reads an event's run of show, notes and
 * guest policy ({@link readsEventDetails}). When it does not, they are left out
 * too, so nothing is sent that would be dropped unstored. `eventPlaces` says
 * the same of an event's city ({@link readsEventPlaces}). A wedding with no
 * events yet has nothing to tell by, and sends them all.
 */
export function toDesiredState(
  draft: DraftState,
  scope: "events" | "guests" | "both" = "both",
  eventDetails = true,
  eventPlaces = true,
): DesiredStateWire {
  const eventNameByKey = new Map(draft.events.map((e) => [e.key, e.name]));

  const events: WireEvent[] = draft.events.map((e) => {
    const wire: WireEvent = {
      name: e.name,
      startAt: e.startAt,
      endAt: e.endAt,
      timezone: e.timezone,
      location: null,
      address: e.address,
      dressCodeDescription: e.dressCodeDescription,
      dressCodePalette: e.dressCodePalette.map((s) => ({ name: s.name, color: s.color })),
      pinterestUrl: e.pinterestUrl,
      mapsUrl: e.mapsUrl,
      sortOrder: e.sortOrder,
    };
    if (scope !== "guests") {
      wire.description = e.description;
      wire.venueName = e.venueName;
    }
    if (scope !== "guests" && eventPlaces) wire.place = e.place;
    if (scope !== "guests" && eventDetails) {
      wire.runOfShow = e.runOfShow.map((item) => ({ time: item.time, label: item.label.trim() }));
      wire.gettingThere = trimmedOrNull(e.gettingThere);
      wire.childrenPolicy = e.childrenPolicy;
      wire.plusOnePolicy = e.plusOnePolicy;
      wire.guestPolicyNote = trimmedOrNull(e.guestPolicyNote);
    }
    if (e.id) wire.id = e.id;
    return wire;
  });

  const families: WireFamily[] = draft.families.map((f) => {
    const wire: WireFamily = {
      familyName: f.familyName,
      guests: f.guests.map((g) => {
        const guest: WireGuest = {
          firstName: g.firstName,
          lastName: g.lastName,
          nickname: g.nickname && g.nickname.trim().length > 0 ? g.nickname.trim() : null,
          eventNames: g.eventKeys
            .map((k) => eventNameByKey.get(k))
            .filter((n): n is string => Boolean(n)),
        };
        if (g.id) guest.id = g.id;
        const email = emailEdit(g);
        if (email) {
          guest.email = email.email;
          guest.emailExpected = email.expected;
        }
        return guest;
      }),
    };
    if (f.id) wire.id = f.id;
    if (f.publicId) wire.publicId = f.publicId;
    return wire;
  });

  return { events, families };
}

/** The error a guest row carries when its address is not one address. */
export const EMAIL_ERROR = "Enter one email address, like name@example.com.";

function storedEmail(value: string | undefined): string | null {
  const stored = normaliseGuestEmail(value ?? "");
  return stored.length === 0 ? null : stored;
}

function emailEdit(g: DraftGuest): { email: string | null; expected: string | null } | null {
  if (g.email === undefined) return null;
  const email = storedEmail(g.email);
  const expected = storedEmail(g.emailLoaded);
  return email === expected ? null : { email, expected };
}

const EVENT_FIELDS = [
  "name",
  "startAt",
  "endAt",
  "timezone",
  "description",
  "venueName",
  "address",
  "place",
  "runOfShow",
  "gettingThere",
  "childrenPolicy",
  "plusOnePolicy",
  "guestPolicyNote",
  "dressCodeDescription",
  "dressCodePalette",
  "pinterestUrl",
  "mapsUrl",
] as const;

const GUEST_FIELDS = ["firstName", "lastName", "nickname", "email"] as const;

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a, (k, v: unknown) => (k === "key" ? undefined : v)) ===
  JSON.stringify(b, (k, v: unknown) => (k === "key" ? undefined : v));
const quoted = (name: string) => `“${isolated(shortName(name)) || "Untitled"}”`;

/** What {@link replayDraft} made of the organiser's edits. */
interface ReplayResult {
  /** The fresh rows with the organiser's edits applied on top. */
  readonly draft: DraftState;
  /** One sentence per edit that could not be kept, or that needs a second look. */
  readonly notes: string[];
}

/**
 * Replay the organiser's unsaved edits onto rows loaded after someone else's
 * change landed, so a stale draft can be saved without redoing the work.
 *
 * The edits are the difference between `baseline` (the rows the draft was
 * loaded from) and `current` (the draft as it stands); both share draft keys,
 * and existing rows are matched to `fresh` by server id:
 *  - a field the organiser changed takes their value, even where the other
 *    change set it too; a field they left alone takes the fresh value;
 *  - a row they removed is removed; a row they added is added, and stays new;
 *  - attendance is replayed as ticks and unticks against the baseline, so a
 *    co-host's own ticks on the same guest survive;
 *  - events keep the fresh rows' order and numbers; the ones the organiser
 *    added go last, numbered one past the highest.
 *
 * `notes` names each edit that no longer applies (its row was deleted
 * elsewhere), each new row whose name was also added elsewhere (it may be a
 * duplicate — including the organiser's own save, if that landed without the
 * editor hearing back), and each household the organiser removed that has
 * since gained guests, which go with it.
 */
export function replayDraft(
  baseline: DraftState,
  current: DraftState,
  fresh: DraftState,
): ReplayResult {
  const notes: string[] = [];
  const out: DraftState = structuredClone(fresh);

  const baseEventById = new Map(baseline.events.filter((e) => e.id).map((e) => [e.id!, e]));
  const curEventById = new Map(current.events.filter((e) => e.id).map((e) => [e.id!, e]));
  const freshEventNames = new Set(out.events.map((e) => normaliseName(e.name)));
  const baseEventNames = new Set(baseline.events.map((e) => normaliseName(e.name)));

  const eventKeyMap = new Map<string, string>();
  const keptEvents: DraftEvent[] = [];
  for (const evt of out.events) {
    const base = evt.id ? baseEventById.get(evt.id) : undefined;
    const cur = evt.id ? curEventById.get(evt.id) : undefined;
    if (base && !cur) continue;
    if (base && cur) {
      for (const field of EVENT_FIELDS) {
        if (!same(cur[field], base[field])) {
          Object.assign(evt, { [field]: structuredClone(cur[field]) });
        }
      }
      eventKeyMap.set(cur.key, evt.key);
    }
    keptEvents.push(evt);
  }
  const freshEventIds = new Set(out.events.map((e) => e.id));
  for (const cur of current.events) {
    if (!cur.id || freshEventIds.has(cur.id)) continue;
    const base = baseEventById.get(cur.id);
    if (base && EVENT_FIELDS.some((f) => !same(cur[f], base[f]))) {
      notes.push(`${quoted(cur.name)} was deleted elsewhere, so your changes to it were not kept.`);
    }
  }
  const addedEvents = current.events.filter((e) => !e.id).map((e) => structuredClone(e));
  for (const evt of addedEvents) {
    eventKeyMap.set(evt.key, evt.key);
    const norm = normaliseName(evt.name);
    if (norm && freshEventNames.has(norm) && !baseEventNames.has(norm)) {
      notes.push(
        `An event called ${quoted(evt.name)} was also added elsewhere — check for a duplicate.`,
      );
    }
  }

  for (const evt of addedEvents) {
    evt.sortOrder = nextSortOrder(keptEvents);
    keptEvents.push(evt);
  }
  out.events = keptEvents;
  const resultEventKeys = new Set(keptEvents.map((e) => e.key));
  const eventNameByCurrentKey = new Map(current.events.map((e) => [e.key, e.name]));

  const mapKeys = (keys: readonly string[], guestName: string): string[] => {
    const mapped: string[] = [];
    for (const k of keys) {
      const r = eventKeyMap.get(k);
      if (r && resultEventKeys.has(r)) mapped.push(r);
      else {
        notes.push(
          `${quoted(guestName)} was invited to ${quoted(eventNameByCurrentKey.get(k) ?? "")}, which was deleted elsewhere.`,
        );
      }
    }
    return mapped;
  };

  const baseFamById = new Map(baseline.families.filter((f) => f.id).map((f) => [f.id!, f]));
  const curFamById = new Map(current.families.filter((f) => f.id).map((f) => [f.id!, f]));
  const freshFamilyNames = new Set(out.families.map((f) => normaliseName(f.familyName)));
  const baseFamilyNames = new Set(baseline.families.map((f) => normaliseName(f.familyName)));

  const keptFamilies: DraftFamily[] = [];
  for (const fam of out.families) {
    const base = fam.id ? baseFamById.get(fam.id) : undefined;
    const cur = fam.id ? curFamById.get(fam.id) : undefined;
    if (base && !cur) {
      const baseGuestIds = new Set(base.guests.map((g) => g.id));
      if (fam.guests.some((g) => !baseGuestIds.has(g.id))) {
        notes.push(
          `${quoted(base.familyName)} gained guests elsewhere; you removed the household, and they go with it when you save.`,
        );
      }
      continue;
    }
    if (base && cur) replayFamily(fam, base, cur);
    keptFamilies.push(fam);
  }
  const freshFamilyIds = new Set(out.families.map((f) => f.id));
  for (const cur of current.families) {
    if (!cur.id || freshFamilyIds.has(cur.id)) continue;
    const base = baseFamById.get(cur.id);
    if (base && withoutKeys(cur) !== withoutKeys(base)) {
      notes.push(
        `${quoted(cur.familyName)} was removed elsewhere, so your changes to it were not kept.`,
      );
    }
  }
  const addedFamilies = current.families
    .filter((f) => !f.id)
    .map((f) => {
      const copy = structuredClone(f);
      const norm = normaliseName(copy.familyName);
      if (norm && freshFamilyNames.has(norm) && !baseFamilyNames.has(norm)) {
        notes.push(
          `A household called ${quoted(copy.familyName)} was also added elsewhere — check for a duplicate.`,
        );
      }
      for (const g of copy.guests) g.eventKeys = mapKeys(g.eventKeys, g.firstName);
      return copy;
    });
  out.families = [...keptFamilies, ...addedFamilies];

  for (const fam of out.families) {
    for (const g of fam.guests) g.eventKeys = g.eventKeys.filter((k) => resultEventKeys.has(k));
  }
  return { draft: out, notes };

  function replayFamily(fam: DraftFamily, base: DraftFamily, cur: DraftFamily) {
    if (cur.familyName !== base.familyName) fam.familyName = cur.familyName;
    const baseGuestById = new Map(base.guests.filter((g) => g.id).map((g) => [g.id!, g]));
    const curGuestById = new Map(cur.guests.filter((g) => g.id).map((g) => [g.id!, g]));
    const freshFirstNames = new Set(fam.guests.map((g) => normaliseName(g.firstName)));
    const baseFirstNames = new Set(base.guests.map((g) => normaliseName(g.firstName)));

    const kept: DraftGuest[] = [];
    for (const g of fam.guests) {
      const bg = g.id ? baseGuestById.get(g.id) : undefined;
      const cg = g.id ? curGuestById.get(g.id) : undefined;
      if (bg && !cg) continue;
      if (bg && cg) {
        for (const field of GUEST_FIELDS) {
          if (cg[field] !== bg[field]) Object.assign(g, { [field]: cg[field] });
        }
        if (cg.email !== bg.email) g.emailLoaded = bg.emailLoaded;
        const baseKeys = new Set(bg.eventKeys);
        const curKeys = new Set(cg.eventKeys);
        const ticked = cg.eventKeys.filter((k) => !baseKeys.has(k));
        const unticked = bg.eventKeys.filter((k) => !curKeys.has(k));
        if (ticked.length > 0 || unticked.length > 0) {
          const drop = new Set(unticked.map((k) => eventKeyMap.get(k)));
          const keys = new Set(g.eventKeys.filter((k) => !drop.has(k)));
          for (const k of mapKeys(ticked, cg.firstName)) keys.add(k);
          g.eventKeys = [...keys];
        }
      }
      kept.push(g);
    }
    const freshGuestIds = new Set(fam.guests.map((g) => g.id));
    for (const cg of cur.guests) {
      if (!cg.id || freshGuestIds.has(cg.id)) continue;
      const bg = baseGuestById.get(cg.id);
      if (bg && withoutKeys(cg) !== withoutKeys(bg)) {
        notes.push(
          `${quoted(cg.firstName)} was removed elsewhere, so your changes to them were not kept.`,
        );
      }
    }
    for (const cg of cur.guests.filter((g) => !g.id)) {
      const copy = structuredClone(cg);
      const norm = normaliseName(copy.firstName);
      if (norm && freshFirstNames.has(norm) && !baseFirstNames.has(norm)) {
        notes.push(
          `${quoted(copy.firstName)} was also added to ${quoted(fam.familyName)} elsewhere — check for a duplicate.`,
        );
      }
      copy.eventKeys = mapKeys(copy.eventKeys, copy.firstName);
      kept.push(copy);
    }
    fam.guests = kept;
  }
}

function withoutKeys(value: DraftFamily | DraftGuest): string {
  return JSON.stringify(value, (k, v: unknown) => (k === "key" ? undefined : v));
}

/** A field of the event form, by its name on {@link DraftEvent}. */
export type EventField = (typeof EVENT_FIELDS)[number];

export interface FieldError {
  /** Draft key of the offending row (event, family or guest). */
  key: string;
  message: string;
  /** What an event's error is about, always given for one: the event's field,
   *  or the part of a run-of-show item that `item` names. A household's or a
   *  guest's error carries none. */
  field?: EventField | "time" | "label";
  /** The draft key of the run-of-show item an error is about; absent for an
   *  error on the event itself. */
  item?: string;
  /** Which swatch of the dress code's colours an error is about, from 0. */
  swatch?: number;
  /** An error on a name, Start, End or timezone the save would send as it is
   *  stored. The API takes such a value as stored, so it is shown and never
   *  keeps Save shut ({@link validateDraft}). */
  stored?: true;
}

/**
 * Field-level validation mirroring the server's rules (§6 "Client mirror") for
 * inline feedback — the server stays authoritative. Every error not marked
 * `stored` blocks Save:
 *  Events —
 *   - a non-blank Event Name / Start / Timezone (the hard requirements);
 *   - Start (and End, when present) a date and time with a UTC offset
 *     (`isStoredTimestamp`, the API's `isEventInstant`);
 *   - a timezone the API resolves (checked here with this browser's `Intl`);
 *   The four rules above hold a value the save sets. One left as it was loaded
 *   for the same event (`baseline`, matched by id) is reported `stored`, as the
 *   API takes it, except the zone of an event whose Start or End the save
 *   sets: the drawer stamps that time's offset from the zone. With no
 *   baseline, every event is new.
 *   - http(s)-only Pinterest / Maps URLs;
 *   - each palette swatch a non-blank name + a colour on the theme allow-list;
 *   - name/field length bounds;
 *   - no two events share a name (case/space-insensitive): a guests save links
 *     attendance by it. The event whose name the draft changed has the error,
 *     whichever comes first in the list; of two that both came that way, or
 *     were both changed, the second. It is never `stored`, so it holds a
 *     guests save too.
 *   End < Start (when both present) is a WARNING server-side (sheet leniency),
 *   NOT a hard error — surfaced via {@link draftWarnings}, not here.
 *  Guests —
 *   - a household needs a non-blank name;
 *   - a guest needs a non-blank first name;
 *   - no two guests in one household share a first name (case/space-insensitive)
 *     — the fallback match key;
 *   - name/nickname length bounds;
 *   - an address the organiser set is one address. One left as it was loaded is
 *     not sent, so it holds nothing back.
 * Empty-household is a WARNING server-side (not blocking), so it's not returned
 * here as a hard error.
 */
export function validateDraft(draft: DraftState, baseline?: DraftState): FieldError[] {
  const errors: FieldError[] = [];
  const tooLong = (s: string) => s.length > MAX_CELL_LENGTH;
  const loadedById = new Map(
    (baseline?.events ?? []).filter((e) => e.id !== null).map((e) => [e.id!, e]),
  );

  const isKept = (evt: DraftEvent, field: EventField) => {
    const loaded = evt.id === null ? undefined : loadedById.get(evt.id);
    return loaded !== undefined && evt[field] === loaded[field];
  };

  const nameHolder = new Map<string, DraftEvent>();
  for (const evt of draft.events) {
    const norm = normaliseName(evt.name);
    const holder = nameHolder.get(norm);
    if (!holder || (!isKept(holder, "name") && isKept(evt, "name"))) nameHolder.set(norm, evt);
  }

  for (const evt of draft.events) {
    const kept = (field: EventField) => isKept(evt, field);
    const wrong = (field: EventField, message: string) =>
      errors.push({ key: evt.key, field, message });
    const setsTime = !kept("startAt") || (!kept("endAt") && evt.endAt !== "");
    const held = (field: "name" | "startAt" | "endAt" | "timezone", message: string) =>
      errors.push({
        key: evt.key,
        field,
        message,
        ...(kept(field) && !(field === "timezone" && setsTime) && { stored: true as const }),
      });

    if (isBlankName(evt.name)) {
      held("name", "Event name is required.");
    } else {
      if (tooLong(evt.name)) {
        wrong("name", "Event name is too long.");
      }
      if (nameHolder.get(normaliseName(evt.name))!.key !== evt.key) {
        wrong("name", "Another event already has this name.");
      }
    }

    if (isBlankName(evt.startAt)) {
      held("startAt", "Start date & time is required.");
    } else if (isDateOnly(evt.startAt)) {
      held("startAt", "Start time is required.");
    } else if (!isIsoTimestamp(evt.startAt)) {
      held("startAt", "Start must be a valid date and time.");
    } else if (!isStoredTimestamp(evt.startAt)) {
      held("startAt", "Re-enter the start time.");
    }
    if (isDateOnly(evt.endAt)) {
      held("endAt", "End time is required.");
    } else if (evt.endAt.length > 0 && !isIsoTimestamp(evt.endAt)) {
      held("endAt", "End must be a valid date and time.");
    } else if (evt.endAt.length > 0 && !isStoredTimestamp(evt.endAt)) {
      held("endAt", "Re-enter the end time.");
    }

    if (isBlankName(evt.timezone)) {
      held("timezone", "Timezone is required.");
    } else if (tooLong(evt.timezone)) {
      wrong("timezone", "Time zone is too long.");
    } else if (!isKnownTimeZone(evt.timezone)) {
      held("timezone", "Choose a timezone from the list.");
    }

    if (evt.venueName && tooLong(evt.venueName)) {
      wrong("venueName", "Venue is too long.");
    }
    if (evt.address && tooLong(evt.address)) {
      wrong("address", "Address is too long.");
    }
    if (tooLong(evt.description)) {
      wrong("description", "Description is too long.");
    }
    if (evt.dressCodeDescription && tooLong(evt.dressCodeDescription)) {
      wrong("dressCodeDescription", "Dress code is too long.");
    }
    if (evt.pinterestUrl && !isHttpUrl(evt.pinterestUrl)) {
      wrong("pinterestUrl", "Pinterest link must be an http(s) URL.");
    } else if (evt.pinterestUrl && tooLong(evt.pinterestUrl)) {
      wrong("pinterestUrl", "Pinterest link is too long.");
    }
    if (evt.mapsUrl && !isHttpUrl(evt.mapsUrl)) {
      wrong("mapsUrl", "Maps link must be an http(s) URL.");
    } else if (evt.mapsUrl && tooLong(evt.mapsUrl)) {
      wrong("mapsUrl", "Maps link is too long.");
    }
    for (const [i, swatch] of evt.dressCodePalette.entries()) {
      const at = (message: string) =>
        errors.push({ key: evt.key, field: "dressCodePalette", swatch: i, message });
      if (isBlankName(swatch.name)) at("A dress code colour needs a name.");
      else if (tooLong(swatch.name)) at("A dress code colour's name is too long.");
      if (!isPaletteColorSafe(swatch.color))
        at("A dress code colour isn't an allowed colour value.");
    }

    if (evt.runOfShow.length > MAX_RUN_OF_SHOW_ITEMS) {
      wrong("runOfShow", `A run of show holds at most ${MAX_RUN_OF_SHOW_ITEMS} items.`);
    }
    for (const [i, item] of evt.runOfShow.entries()) {
      const at = (field: "time" | "label", message: string) =>
        errors.push({ key: evt.key, item: item.key, field, message });
      if (!isClockTime(item.time)) at("time", `Item ${i + 1} needs a time.`);
      if (isBlankName(item.label)) at("label", `Item ${i + 1} needs a name.`);
      else if (item.label.trim().length > MAX_RUN_OF_SHOW_LABEL) {
        at("label", `Item ${i + 1} is longer than ${MAX_RUN_OF_SHOW_LABEL} characters.`);
      }
    }
    if (evt.gettingThere && tooLong(evt.gettingThere.trim())) {
      wrong("gettingThere", "Getting-there notes are too long.");
    }
    if (evt.guestPolicyNote && tooLong(evt.guestPolicyNote.trim())) {
      wrong("guestPolicyNote", "The guest policy note is too long.");
    }
  }

  for (const fam of draft.families) {
    if (isBlankName(fam.familyName)) {
      errors.push({ key: fam.key, message: "Household name is required." });
    } else if (tooLong(fam.familyName)) {
      errors.push({ key: fam.key, message: "Household name is too long." });
    }

    const seenFirst = new Map<string, string>();
    for (const g of fam.guests) {
      if (isBlankName(g.firstName)) {
        errors.push({ key: g.key, message: "First name is required." });
      } else {
        if (tooLong(g.firstName)) {
          errors.push({ key: g.key, message: "First name is too long." });
        }
        const norm = normaliseName(g.firstName);
        if (seenFirst.has(norm)) {
          errors.push({ key: g.key, message: "Two guests in this household share a first name." });
        } else {
          seenFirst.set(norm, g.key);
        }
      }
      if (tooLong(g.lastName)) {
        errors.push({ key: g.key, message: "Last name is too long." });
      }
      if (g.nickname && tooLong(g.nickname)) {
        errors.push({ key: g.key, message: "Nickname is too long." });
      }
      const address = emailEdit(g)?.email ?? null;
      if (address !== null && parseGuestEmail(address) === null) {
        errors.push({ key: g.key, message: EMAIL_ERROR });
      }
    }
  }
  return errors;
}

/**
 * Non-blocking client warnings mirroring the server's WARN-don't-reject rules
 * (§6). Distinct from {@link validateDraft} (which BLOCKS Save): a warning is
 * surfaced to nudge the organiser but never disables Save — the server produces
 * the same warning in the preview plan. Currently just End-before-Start (both
 * present): the sheet is lenient here, so the editor is too.
 */
export function draftWarnings(draft: DraftState): string[] {
  const warnings: string[] = [];
  for (const evt of draft.events) {
    if (evt.endAt.trim().length > 0 && isIsoTimestamp(evt.startAt) && isIsoTimestamp(evt.endAt)) {
      if (isoToEpochMilliseconds(evt.endAt) < isoToEpochMilliseconds(evt.startAt)) {
        warnings.push(`"${evt.name || "Untitled event"}" ends before it starts.`);
      }
    }
  }
  return warnings;
}

interface GuestEventDraft {
  /** The reactive draft store (read in components; mutate via the methods). */
  readonly draft: DraftState;
  /** True once `load` has run — components gate rendering on this. */
  readonly loaded: () => boolean;
  /** Any unsaved change vs the loaded baseline. Drives the sticky Save bar. */
  readonly dirty: () => boolean;
  /** Field-level validation errors (empty ⇒ Save allowed). */
  readonly errors: () => FieldError[];
  /** Errors on values the save sends as stored, which the API takes as stored:
   *  shown so they can be fixed, never a reason to keep Save shut. */
  readonly storedErrors: () => FieldError[];
  /** Non-blocking warnings (empty ⇒ nothing to nudge). */
  readonly warnings: () => string[];
  /** True when at least one undo step is available. */
  readonly canUndo: () => boolean;

  /** Replace the draft + baseline from freshly-loaded server rows. `households`
   *  carries the guest-less households the guest rows can't describe;
   *  `baseRevision` is the change head read BEFORE those rows were loaded. */
  load: (
    events: EventRow[],
    guests: OrganiserGuestRow[],
    households: OrganiserHouseholdRow[],
    baseRevision: string,
  ) => void;
  /** Re-seed from rows loaded after someone else's change, keeping the
   *  organiser's unsaved edits on top ({@link replayDraft}). The fresh rows
   *  become the baseline and `baseRevision` the new head, so the draft stays
   *  dirty and its next save is not refused as stale. An event keeps the key it
   *  had, so a form open on one stays on it. Returns the notes on edits that
   *  could not be kept or need a second look. */
  rebase: (
    events: EventRow[],
    guests: OrganiserGuestRow[],
    households: OrganiserHouseholdRow[],
    baseRevision: string,
  ) => string[];
  /** The change head the draft was loaded at (`null` before a load / after a
   *  reset). The save sends it so a draft older than the head is refused. */
  readonly baseRevision: () => string | null;
  /** Drop the draft entirely — nothing loaded, nothing dirty, nothing to save.
   *  For when the draft can no longer be trusted and must be re-seeded. */
  reset: () => void;
  /** Whether the API the draft was loaded from reads an event's run of show,
   *  notes and guest policy ({@link readsEventDetails}). */
  readonly eventDetails: () => boolean;
  /** Whether that API reads an event's city ({@link readsEventPlaces}). */
  readonly eventPlaces: () => boolean;

  addEvent: () => string;
  updateEvent: (key: string, patch: EventPatch) => void;
  removeEvent: (key: string) => void;

  addFamily: () => string;
  renameFamily: (key: string, name: string) => void;
  removeFamily: (key: string) => void;
  addGuest: (familyKey: string) => string;
  updateGuest: (
    guestKey: string,
    patch: Partial<Pick<DraftGuest, "firstName" | "lastName" | "nickname" | "email">>,
  ) => void;
  removeGuest: (guestKey: string) => void;
  toggleAttendance: (guestKey: string, eventKey: string) => void;

  /** Undo the last mutation (in-session). */
  undo: () => void;
  /** Discard ALL edits back to the loaded baseline. */
  discard: () => void;
  /** Adopt the current draft as the new baseline (call after a successful save). */
  commit: () => void;

  /** Serialise the current draft to the DesiredState wire payload for a save
   *  of `scope` (see {@link toDesiredState}). */
  toWire: (scope?: "events" | "guests" | "both") => DesiredStateWire;
  /** The wire payload of an events save that deletes one event, and leaves the
   *  draft as it is: a delete can still be cancelled after its preview. */
  wireWithout: (key: string) => DesiredStateWire;
}

function snapshot(draft: DraftState): DraftState {
  return structuredClone(storeSnapshot(draft)) as DraftState;
}

/** Server rows a draft is built from as it is made (see {@link GuestEventDraft.load}). */
export interface DraftSeed {
  events: EventRow[];
  guests: OrganiserGuestRow[];
  households: OrganiserHouseholdRow[];
  revision: string;
}

const fingerprint = (d: DraftState) => JSON.stringify(toDesiredState(d));

/**
 * Create the guest+event draft controller. One instance per mounted editor; the
 * caller feeds it server rows via {@link GuestEventDraft.load}, or as it makes
 * it: a draft seeded from rows already held starts loaded, with nothing
 * written while its editor is set up. All state is local — no fetches here.
 * With `undo: false` it keeps no copy of itself before each edit, for an editor
 * that offers no undo.
 */
export function createGuestEventDraft(
  seed?: DraftSeed | null,
  options: { undo?: boolean } = {},
): GuestEventDraft {
  const keepsUndo = options.undo ?? true;
  const first: DraftState = seed
    ? buildDraft(seed.events, seed.guests, seed.households)
    : { events: [], families: [] };
  const [draft, setDraft] = createStore<DraftState>(structuredClone(first));
  const [loaded, setLoaded] = createSignal(seed != null);
  const [baseRevision, setBaseRevision] = createSignal<string | null>(seed?.revision ?? null);
  const [eventDetails, setEventDetails] = createSignal(
    seed ? readsEventDetails(seed.events) : true,
  );
  const [eventPlaces, setEventPlaces] = createSignal(seed ? readsEventPlaces(seed.events) : true);
  const [baseline, setBaseline] = createSignal<string>(seed ? fingerprint(first) : "");
  const [baselineDraft, setBaselineDraft] = createSignal<DraftState>(first);
  const [undoStack, setUndoStack] = createSignal<DraftState[]>([]);
  const UNDO_LIMIT = 100;

  const dirty = createMemo(() => loaded() && fingerprint(draft) !== baseline());
  const fieldErrors = createMemo(() => (loaded() ? validateDraft(draft, baselineDraft()) : []));
  const errors = createMemo(() => fieldErrors().filter((e) => e.stored !== true));
  const storedErrors = createMemo(() => fieldErrors().filter((e) => e.stored === true));
  const warnings = createMemo(() => (loaded() ? draftWarnings(draft) : []));
  const canUndo = () => undoStack().length > 0;

  function checkpoint() {
    if (!keepsUndo) return;
    setUndoStack((prev) => {
      const next = [...prev, snapshot(draft)];
      return next.length > UNDO_LIMIT ? next.slice(next.length - UNDO_LIMIT) : next;
    });
  }

  function load(
    events: EventRow[],
    guests: OrganiserGuestRow[],
    households: OrganiserHouseholdRow[],
    revision: string,
  ) {
    const built = buildDraft(events, guests, households);
    setEventDetails(readsEventDetails(events));
    setEventPlaces(readsEventPlaces(events));
    setDraft(reconcile(built, "key"));
    setBaseline(fingerprint(built));
    setBaselineDraft(structuredClone(built));
    setUndoStack([]);
    setBaseRevision(revision);
    setLoaded(true);
  }

  function rebase(
    events: EventRow[],
    guests: OrganiserGuestRow[],
    households: OrganiserHouseholdRow[],
    revision: string,
  ): string[] {
    const fresh = buildDraft(events, guests, households, eventKeysById(baselineDraft().events));
    setEventDetails(readsEventDetails(events));
    setEventPlaces(readsEventPlaces(events));
    const { draft: replayed, notes } = replayDraft(baselineDraft(), storeSnapshot(draft), fresh);
    setDraft(reconcile(replayed, "key"));
    setBaseline(fingerprint(fresh));
    setBaselineDraft(fresh);
    setUndoStack([]);
    setBaseRevision(revision);
    setLoaded(true);
    return notes;
  }

  function reset() {
    const empty: DraftState = { events: [], families: [] };
    setLoaded(false);
    setDraft(reconcile(empty, "key"));
    setBaseline("");
    setBaselineDraft(structuredClone(empty));
    setUndoStack([]);
    setBaseRevision(null);
    setEventDetails(true);
    setEventPlaces(true);
  }

  function eventIndex(key: string) {
    return draft.events.findIndex((e) => e.key === key);
  }

  function addEvent(): string {
    checkpoint();
    const key = nextKey();
    setDraft((d) => {
      d.events.push({
        key,
        id: null,
        name: "",
        startAt: "",
        endAt: "",
        timezone: browserTimeZone(),
        description: "",
        venueName: null,
        address: null,
        place: null,
        cityZone: null,
        runOfShow: [],
        gettingThere: null,
        childrenPolicy: null,
        plusOnePolicy: null,
        guestPolicyNote: null,
        dressCodeDescription: null,
        dressCodePalette: [],
        pinterestUrl: null,
        mapsUrl: null,
        sortOrder: nextSortOrder(d.events),
      });
    });
    return key;
  }

  function updateEvent(key: string, patch: EventPatch) {
    const ei = eventIndex(key);
    if (ei === -1) return;
    checkpoint();
    const { runOfShow, ...rest } = patch;
    setDraft((d) => {
      const event = d.events[ei]!;
      Object.assign(event, rest);
      if (runOfShow) reconcile(runOfShow, "key")(event.runOfShow);
    });
  }

  function removeEvent(key: string) {
    const ei = eventIndex(key);
    if (ei === -1) return;
    checkpoint();
    setDraft((d) => {
      d.events.splice(ei, 1);
      for (const fam of d.families) {
        for (const g of fam.guests) {
          if (g.eventKeys.includes(key)) g.eventKeys = g.eventKeys.filter((k) => k !== key);
        }
      }
    });
  }

  function familyIndex(key: string) {
    return draft.families.findIndex((f) => f.key === key);
  }
  function findGuest(guestKey: string): { fi: number; gi: number } | null {
    for (let fi = 0; fi < draft.families.length; fi++) {
      const gi = draft.families[fi]!.guests.findIndex((g) => g.key === guestKey);
      if (gi !== -1) return { fi, gi };
    }
    return null;
  }

  function addFamily(): string {
    checkpoint();
    const key = nextKey();
    setDraft((d) => {
      d.families.push({ key, id: null, publicId: null, familyName: "", guests: [] });
    });
    return key;
  }

  function renameFamily(key: string, name: string) {
    const fi = familyIndex(key);
    if (fi === -1) return;
    checkpoint();
    setDraft((d) => {
      d.families[fi]!.familyName = name;
    });
  }

  function removeFamily(key: string) {
    const fi = familyIndex(key);
    if (fi === -1) return;
    checkpoint();
    setDraft((d) => {
      d.families.splice(fi, 1);
    });
  }

  function addGuest(familyKey: string): string {
    const fi = familyIndex(familyKey);
    if (fi === -1) return "";
    checkpoint();
    const key = nextKey();
    setDraft((d) => {
      d.families[fi]!.guests.push({
        key,
        id: null,
        firstName: "",
        lastName: "",
        nickname: null,
        email: "",
        emailLoaded: "",
        emailSource: null,
        eventKeys: [],
      });
    });
    return key;
  }

  function updateGuest(
    guestKey: string,
    patch: Partial<Pick<DraftGuest, "firstName" | "lastName" | "nickname" | "email">>,
  ) {
    const loc = findGuest(guestKey);
    if (!loc) return;
    checkpoint();
    setDraft((d) => {
      Object.assign(d.families[loc.fi]!.guests[loc.gi]!, patch);
    });
  }

  function removeGuest(guestKey: string) {
    const loc = findGuest(guestKey);
    if (!loc) return;
    checkpoint();
    setDraft((d) => {
      d.families[loc.fi]!.guests.splice(loc.gi, 1);
    });
  }

  function toggleAttendance(guestKey: string, eventKey: string) {
    const loc = findGuest(guestKey);
    if (!loc) return;
    checkpoint();
    setDraft((d) => {
      const guest = d.families[loc.fi]!.guests[loc.gi]!;
      const keys = guest.eventKeys;
      guest.eventKeys = keys.includes(eventKey)
        ? keys.filter((k) => k !== eventKey)
        : [...keys, eventKey];
    });
  }

  function undo() {
    const stack = undoStack();
    if (stack.length === 0) return;
    const prev = stack[stack.length - 1]!;
    setUndoStack(stack.slice(0, -1));
    setDraft(reconcile(prev, "key"));
  }

  function discard() {
    if (keepsUndo && undoStack().length === 0 && !dirty()) return;
    setDraft(reconcile(structuredClone(baselineDraft()), "key"));
    setUndoStack([]);
  }

  function commit() {
    setBaseline(fingerprint(draft));
    setBaselineDraft(snapshot(draft));
    setUndoStack([]);
  }

  return {
    draft,
    loaded,
    dirty,
    errors,
    storedErrors,
    warnings,
    canUndo,
    load,
    rebase,
    baseRevision,
    reset,
    addEvent,
    updateEvent,
    removeEvent,
    addFamily,
    renameFamily,
    removeFamily,
    addGuest,
    updateGuest,
    removeGuest,
    toggleAttendance,
    undo,
    discard,
    commit,
    eventDetails,
    eventPlaces,
    toWire: (scope) => toDesiredState(draft, scope, eventDetails(), eventPlaces()),
    wireWithout: (key) =>
      toDesiredState(
        { events: draft.events.filter((e) => e.key !== key), families: draft.families },
        "events",
        eventDetails(),
        eventPlaces(),
      ),
  };
}
