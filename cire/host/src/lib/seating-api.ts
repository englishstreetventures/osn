import type { ChipTone } from "@shared/ui/ui/chip";

import { apiUrl, redirectToLogin, weddingPath } from "./api";
import type { LayoutChange } from "./seating-arrange";
import type { GuestChair, SeatMove } from "./seating-seats";
import { shortName } from "./short-name";

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

export type RsvpStatus = "attending" | "declined" | "maybe";

/** The kinds of table a plan holds. */
export type SeatingTableKind = "round" | "long" | "top";

export interface SeatingTable {
  id: string;
  name: string;
  capacity: number;
  sortOrder: number;
  kind: SeatingTableKind;
  /** The table's centre from the room's top-left, or `null` before it is placed. */
  xCm: number | null;
  yCm: number | null;
  rotation: number;
  /** Chairs on side A of a long table; `null` for any other kind. */
  seatsA: number | null;
}

export interface SeatingGuest {
  id: string;
  firstName: string;
  lastName: string;
  /** The guest's reply to this event, or `null` before they reply. */
  rsvp: RsvpStatus | null;
  /** Their household's invitation was withdrawn. The API sends such a guest
   *  only while they still hold a seat, and refuses to seat or move them. */
  withdrawn: boolean;
  tableId: string | null;
  /** Their chair at that table, from 0, or `null` when they hold none. */
  seat: number | null;
  /** Their household, one of the chart's `households`, or `null` from an
   *  API before households. */
  householdId: string | null;
}

/** A household of the wedding: the guests one invitation went to. */
export interface SeatingHousehold {
  id: string;
  name: string;
}

/** The room a plan is laid out in. */
export interface SeatingRoom {
  /** Width to length, as `"3:2"`. */
  ratio: string;
  /** The real size in centimetres, both or neither. */
  widthCm: number | null;
  lengthCm: number | null;
}

/** One version of an event's chart. */
export interface SeatingPlan {
  id: string;
  name: string;
  /** The event's plan in use: the one the venue file prints. */
  selected: boolean;
  room: SeatingRoom;
}

/** A room feature: a dance floor, a stage, a bar or doors. */
export interface SeatingFeature {
  id: string;
  kind: "dance" | "stage" | "bar" | "doors";
  name: string;
  xCm: number;
  yCm: number;
  rotation: number;
  widthCm: number;
  lengthCm: number;
}

export interface SeatingChart {
  event: { id: string; name: string };
  /** The event's plans, the one in use first. */
  plans: SeatingPlan[];
  /** The plan the tables and seats are from, or `null` before the event has
   *  one. */
  planId: string | null;
  tables: SeatingTable[];
  guests: SeatingGuest[];
  features: SeatingFeature[];
  /** The households the chart's guests belong to, none from an API before
   *  households. */
  households: SeatingHousehold[];
}

/** A table as an API before chairs sends it: no kind, place or sides. */
export type SeatingTableWire = Pick<SeatingTable, "id" | "name" | "capacity" | "sortOrder"> &
  Partial<SeatingTable>;
type SeatingGuestWire = Omit<SeatingGuest, "seat" | "householdId"> & {
  seat?: number | null;
  householdId?: string | null;
};
type SeatingPlanWire = Omit<SeatingPlan, "room"> & { room?: SeatingRoom };

/** `GET …/seating/events/:eventId` as the API answers it. An API from before
 *  plans sends neither `plans` nor `planId`, one from before chairs no room,
 *  table layout, chair or features, and the portal can serve against either
 *  while a release deploys or after one rolls back. */
export type SeatingChartWire = Omit<
  SeatingChart,
  "plans" | "planId" | "tables" | "guests" | "features" | "households"
> & {
  plans?: SeatingPlanWire[];
  planId?: string | null;
  tables: SeatingTableWire[];
  guests: SeatingGuestWire[];
  features?: SeatingFeature[];
  households?: SeatingHousehold[];
};

const DEFAULT_ROOM: SeatingRoom = { ratio: "3:2", widthCm: null, lengthCm: null };

const readPlan = (plan: SeatingPlanWire): SeatingPlan => ({
  ...plan,
  room: plan.room ?? DEFAULT_ROOM,
});

/** A table from either API: one from before chairs reads as a round table
 *  not placed yet. */
export const readTable = (table: SeatingTableWire): SeatingTable => ({
  ...table,
  kind: table.kind ?? "round",
  xCm: table.xCm ?? null,
  yCm: table.yCm ?? null,
  rotation: table.rotation ?? 0,
  seatsA: table.seatsA ?? null,
});

/** A chart as the portal keeps it, from any shape: one from an API before
 *  plans reads as an event with no plan, its tables and seats as sent; one
 *  from before chairs as round tables not placed, in a 3:2 room with no
 *  features, every guest with no chair; one from before households with
 *  none, each guest in none. Read until
 *  englishstreetventures/osn#1658 lands; no API that sends the old shape can
 *  serve after it. */
export function readChart(chart: SeatingChartWire): SeatingChart {
  return {
    ...chart,
    plans: (chart.plans ?? []).map(readPlan),
    planId: chart.planId ?? null,
    tables: chart.tables.map(readTable),
    guests: chart.guests.map((guest) => ({
      ...guest,
      seat: guest.seat ?? null,
      householdId: guest.householdId ?? null,
    })),
    features: chart.features ?? [],
    households: chart.households ?? [],
  };
}

/** What a table write answers: the table, and, when its capacity changed,
 *  every chair at it and who went back to Not seated. `seats` is `null`
 *  when the API sent none: an API before chairs, or a write that moved no
 *  chair. */
export interface TableUpdate {
  table: SeatingTable;
  seats: Array<{ guestId: string; seat: number }> | null;
  unseated: string[];
}

/** A refused or failed request: the status, the reason the API named, and,
 *  on a capacity refusal, who the lower capacity would send back to Not
 *  seated (`null` from an API before chairs, which never unseats). */
export class SeatingRequestError extends Error {
  constructor(
    public status: number,
    public code: string | null,
    public wouldUnseat: string[] | null = null,
  ) {
    super(code ?? `http_${status}`);
    this.name = "SeatingRequestError";
  }
}

const enc = encodeURIComponent;

/**
 * Where a table, order or seat write goes: the plan on screen, or, for a chart
 * that names no plan, the event's own addresses, which act on its plan in use.
 * A chart names no plan for an event with none yet, and from an API before
 * plans; both serve the event's addresses.
 */
export interface PlanScope {
  eventId: string;
  planId: string | null;
}

const scopePath = ({ eventId, planId }: PlanScope) =>
  planId ? `/plans/${enc(planId)}` : `/events/${enc(eventId)}`;
const seatingPath = (weddingId: string, rest: string) =>
  apiUrl(weddingPath(weddingId, `/seating${rest}`));

async function send<T>(authFetch: AuthFetch, url: string, init: RequestInit = {}): Promise<T> {
  const res = await authFetch(url, {
    ...init,
    headers: init.body ? { "Content-Type": "application/json" } : undefined,
  });
  if (res.status === 401) redirectToLogin();
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: unknown;
      wouldUnseat?: unknown;
    } | null;
    const wouldUnseat = Array.isArray(body?.wouldUnseat)
      ? body.wouldUnseat.filter((id): id is string => typeof id === "string")
      : null;
    throw new SeatingRequestError(
      res.status,
      typeof body?.error === "string" ? body.error : null,
      wouldUnseat,
    );
  }
  return (await res.json()) as T;
}

/** A deleted table as it is put back: everything it had but its id. */
export interface RestoreSpec {
  name: string;
  capacity: number;
  kind: SeatingTableKind;
  xCm: number | null;
  yCm: number | null;
  rotation: number;
  seatsA: number | null;
  sortOrder: number;
}

const withoutNulls = <T extends object>(body: T): Partial<T> =>
  Object.fromEntries(Object.entries(body).filter(([, value]) => value !== null)) as Partial<T>;

export const seatingApi = {
  /** One plan of the event: `planId`, or the plan in use when none is named. */
  chart: async (
    authFetch: AuthFetch,
    weddingId: string,
    eventId: string,
    planId?: string | null,
  ): Promise<SeatingChart> =>
    readChart(
      await send<SeatingChartWire>(
        authFetch,
        seatingPath(weddingId, `/events/${enc(eventId)}${planId ? `?plan=${enc(planId)}` : ""}`),
      ),
    ),

  /** A new plan at the event: blank, or a copy of `copyFrom`. */
  createPlan: async (
    authFetch: AuthFetch,
    weddingId: string,
    eventId: string,
    body: { name: string; copyFrom?: string },
  ): Promise<{ plan: SeatingPlan }> => {
    const { plan } = await send<{ plan: SeatingPlanWire }>(
      authFetch,
      seatingPath(weddingId, `/events/${enc(eventId)}/plans`),
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
    return { plan: readPlan(plan) };
  },

  renamePlan: async (
    authFetch: AuthFetch,
    weddingId: string,
    planId: string,
    name: string,
  ): Promise<{ plan: SeatingPlan }> => {
    const { plan } = await send<{ plan: SeatingPlanWire }>(
      authFetch,
      seatingPath(weddingId, `/plans/${enc(planId)}`),
      {
        method: "PATCH",
        body: JSON.stringify({ name }),
      },
    );
    return { plan: readPlan(plan) };
  },

  deletePlan: (authFetch: AuthFetch, weddingId: string, planId: string) =>
    send<{ ok: true }>(authFetch, seatingPath(weddingId, `/plans/${enc(planId)}`), {
      method: "DELETE",
    }),

  /** Make `planId` the event's plan in use. */
  selectPlan: (authFetch: AuthFetch, weddingId: string, eventId: string, planId: string) =>
    send<{ ok: true }>(authFetch, seatingPath(weddingId, `/events/${enc(eventId)}/selected-plan`), {
      method: "PUT",
      body: JSON.stringify({ planId }),
    }),

  /** Seat a guest at a table: at `seat`, or with none named, at the chair
   *  they hold there or its lowest free one. The answer's `seat` is `null`
   *  from an API before chairs. */
  seat: async (
    authFetch: AuthFetch,
    weddingId: string,
    where: PlanScope,
    guestId: string,
    tableId: string | null,
    seat?: number,
  ): Promise<{ guestId: string; tableId: string | null; seat: number | null }> => {
    const answer = await send<{ guestId: string; tableId: string | null; seat?: number | null }>(
      authFetch,
      seatingPath(weddingId, `${scopePath(where)}/guests/${enc(guestId)}`),
      { method: "PUT", body: JSON.stringify({ tableId, seat }) },
    );
    return { ...answer, seat: answer.seat ?? null };
  },

  /** Move several guests of a plan at once, all or none, each guarded by
   *  where it was; answers where each guest now sits. */
  seatMany: async (
    authFetch: AuthFetch,
    weddingId: string,
    planId: string,
    moves: readonly SeatMove[],
  ): Promise<Array<{ guestId: string; tableId: string | null; seat: number | null }>> => {
    const answer = await send<{
      seats: Array<{ guestId: string; tableId: string | null; seat: number | null }>;
    }>(authFetch, seatingPath(weddingId, `/plans/${enc(planId)}/seats`), {
      method: "PUT",
      body: JSON.stringify({ seats: moves }),
    });
    return answer.seats;
  },

  /** Put a deleted table back with the guests who sat there, in one
   *  request. `notReseated` names those it could not seat again, and is
   *  `null` from an API that seated nobody because it reads no `seats`. */
  restoreTable: async (
    authFetch: AuthFetch,
    weddingId: string,
    planId: string,
    spec: RestoreSpec,
    seats: readonly GuestChair[],
  ): Promise<{ table: SeatingTable; notReseated: string[] | null }> => {
    const answer = await send<{ table: SeatingTableWire; notReseated?: string[] }>(
      authFetch,
      seatingPath(weddingId, `/plans/${enc(planId)}/tables`),
      { method: "POST", body: JSON.stringify({ ...withoutNulls(spec), seats }) },
    );
    return { table: readTable(answer.table), notReseated: answer.notReseated ?? null };
  },

  /** A table in the plan; at the event's own address, in its plan in use,
   *  which the API makes when the event has none. */
  createTable: async (
    authFetch: AuthFetch,
    weddingId: string,
    where: PlanScope,
    body: {
      name: string;
      capacity: number;
      kind?: SeatingTableKind;
      xCm?: number | null;
      yCm?: number | null;
      rotation?: number;
    },
  ): Promise<{ table: SeatingTable }> => {
    const { table } = await send<{ table: SeatingTableWire }>(
      authFetch,
      seatingPath(weddingId, `${scopePath(where)}/tables`),
      {
        method: "POST",
        body: JSON.stringify(withoutNulls(body)),
      },
    );
    return { table: readTable(table) };
  },

  /** Rename a table or change its capacity. A capacity below the guests at
   *  it is refused, naming who would go, unless `unseat` names exactly them. */
  updateTable: async (
    authFetch: AuthFetch,
    weddingId: string,
    tableId: string,
    patch: { name?: string; capacity?: number; unseat?: readonly string[] },
  ): Promise<TableUpdate> => {
    const answer = await send<{
      table: SeatingTableWire;
      seats?: Array<{ guestId: string; seat: number }>;
      unseated?: string[];
    }>(authFetch, seatingPath(weddingId, `/tables/${enc(tableId)}`), {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    return {
      table: readTable(answer.table),
      seats: answer.seats ?? null,
      unseated: answer.unseated ?? [],
    };
  },

  /** Delete a table: with `ifEmpty`, only while nobody sits at it; with
   *  `expect`, only while exactly those guests sit there, each at that
   *  chair, flagged `?expect=1` so a body lost on the way is refused. */
  deleteTable: (
    authFetch: AuthFetch,
    weddingId: string,
    tableId: string,
    options: { ifEmpty?: boolean; expect?: readonly GuestChair[] } = {},
  ) =>
    send<{ ok: true }>(
      authFetch,
      seatingPath(
        weddingId,
        `/tables/${enc(tableId)}${options.expect ? "?expect=1" : options.ifEmpty ? "?ifEmpty=1" : ""}`,
      ),
      options.expect
        ? { method: "DELETE", body: JSON.stringify({ expect: options.expect }) }
        : { method: "DELETE" },
    ),

  /** Several tables in a plan in one request, all or none, answered in the
   *  order sent. */
  createTables: async (
    authFetch: AuthFetch,
    weddingId: string,
    planId: string,
    tables: ReadonlyArray<{
      name: string;
      capacity: number;
      kind: SeatingTableKind;
      xCm: number | null;
      yCm: number | null;
      rotation: number;
    }>,
  ): Promise<SeatingTable[]> => {
    const answer = await send<{ tables: SeatingTableWire[] }>(
      authFetch,
      seatingPath(weddingId, `/plans/${enc(planId)}/tables/bulk`),
      { method: "POST", body: JSON.stringify({ tables: tables.map(withoutNulls) }) },
    );
    return answer.tables.map(readTable);
  },

  /** Delete several tables of a plan, each only while nobody sits at it:
   *  `kept` names those someone does. */
  deleteTables: (authFetch: AuthFetch, weddingId: string, planId: string, ids: readonly string[]) =>
    send<{ removed: string[]; kept: string[] }>(
      authFetch,
      seatingPath(
        weddingId,
        `/plans/${enc(planId)}/tables?ids=${ids.map(enc).join(",")}&ifEmpty=1`,
      ),
      { method: "DELETE" },
    ),

  /** Move the room, tables and features of a plan, all or nothing. */
  saveLayout: (authFetch: AuthFetch, weddingId: string, planId: string, change: LayoutChange) =>
    send<{ ok: true }>(authFetch, seatingPath(weddingId, `/plans/${enc(planId)}/layout`), {
      method: "PATCH",
      body: JSON.stringify(change),
    }),

  createFeature: (
    authFetch: AuthFetch,
    weddingId: string,
    planId: string,
    spec: Omit<SeatingFeature, "id">,
  ): Promise<{ feature: SeatingFeature }> =>
    send<{ feature: SeatingFeature }>(
      authFetch,
      seatingPath(weddingId, `/plans/${enc(planId)}/features`),
      { method: "POST", body: JSON.stringify(spec) },
    ),

  renameFeature: (authFetch: AuthFetch, weddingId: string, featureId: string, name: string) =>
    send<{ feature: SeatingFeature }>(
      authFetch,
      seatingPath(weddingId, `/features/${enc(featureId)}`),
      { method: "PATCH", body: JSON.stringify({ name }) },
    ),

  deleteFeature: (authFetch: AuthFetch, weddingId: string, featureId: string) =>
    send<{ ok: true }>(authFetch, seatingPath(weddingId, `/features/${enc(featureId)}`), {
      method: "DELETE",
    }),

  reorderTables: (
    authFetch: AuthFetch,
    weddingId: string,
    where: PlanScope,
    orderedIds: readonly string[],
  ) =>
    send<{ ok: true }>(authFetch, seatingPath(weddingId, `${scopePath(where)}/tables/reorder`), {
      method: "PATCH",
      body: JSON.stringify({ orderedIds }),
    }),
};

/**
 * What a plan asks a host to look at, worked out from the guests the chart
 * already holds: guests seated who declined, guests seated whose invitation
 * was withdrawn, and guests who said yes with no seat in this plan. A guest's
 * reply or invitation changing never moves a seat; it shows here, in every
 * plan, until a host moves the guest. Guests who said maybe or have not
 * replied carry a badge and are not listed.
 */
export interface PlanReview {
  declinedSeated: SeatingGuest[];
  withdrawnSeated: SeatingGuest[];
  attendingUnseated: SeatingGuest[];
}

export function planReview(guests: readonly SeatingGuest[]): PlanReview {
  const review: PlanReview = { declinedSeated: [], withdrawnSeated: [], attendingUnseated: [] };
  for (const guest of guests) {
    if (guest.tableId !== null) {
      if (guest.withdrawn) review.withdrawnSeated.push(guest);
      else if (guest.rsvp === "declined") review.declinedSeated.push(guest);
    } else if (!guest.withdrawn && guest.rsvp === "attending") {
      review.attendingUnseated.push(guest);
    }
  }
  return review;
}

/** A name for a new plan that no plan of the event has: "Plan 2", "Plan 3"… */
export function nextPlanName(plans: readonly SeatingPlan[]): string {
  const taken = new Set(plans.map((plan) => plan.name.trim().toLowerCase()));
  let n = plans.length + 1;
  while (taken.has(`plan ${n}`)) n += 1;
  return `Plan ${n}`;
}

/** The name a copy of `name` starts with, inside the API's 80 characters. */
export function copyName(name: string): string {
  return `${name.slice(0, 75).trimEnd()} copy`;
}

export const guestName = (guest: SeatingGuest): string =>
  `${guest.firstName} ${guest.lastName}`.trim();

/**
 * The word a guest's row carries, or `null` for a guest who said yes. Every
 * guest who has not said yes is marked, so a host can see who to chase or
 * move before the chart goes to the venue.
 */
export type RsvpBadge = "Invite withdrawn" | "Declined" | "Maybe" | "No reply";

/** The tone of each reply's chip, on the list and the floor alike. */
export const RSVP_BADGE_TONE = {
  Declined: "danger",
  "Invite withdrawn": "danger",
  Maybe: "accent",
  "No reply": "neutral",
} as const satisfies Record<RsvpBadge, ChipTone>;

export function rsvpBadge(guest: SeatingGuest): RsvpBadge | null {
  if (guest.withdrawn) return "Invite withdrawn";
  if (guest.rsvp === "declined") return "Declined";
  if (guest.rsvp === "maybe") return "Maybe";
  if (guest.rsvp === null) return "No reply";
  return null;
}

/** What a seat change says, for the live region. */
export function seatAnnouncement(
  name: string,
  to: SeatingTable | null,
  from: string | null,
): string {
  if (to === null) return `${name} is no longer seated.`;
  return from === null ? `${name} seated at ${to.name}.` : `${name} moved to ${to.name}.`;
}

const unseatWords = (guests: readonly SeatingGuest[], asking: boolean): string => {
  const called = (guest: SeatingGuest) => (asking ? shortName(guestName(guest)) : guestName(guest));
  const back = guests.filter((guest) => !guest.withdrawn).map(called);
  const gone = guests.filter((guest) => guest.withdrawn).map(called);
  const one = (names: readonly string[], single: string, plural: string) =>
    names.length === 1 ? single : plural;
  return [
    back.length === 0
      ? ""
      : `${nameList(back)} ${asking ? one(back, "goes", "go") : "went"} back to Not seated.`,
    gone.length === 0
      ? ""
      : `${nameList(gone)} ${asking ? "will no longer be" : one(gone, "is no longer", "are no longer")} seated: ${one(gone, "invite", "invites")} withdrawn.`,
  ]
    .filter(Boolean)
    .join(" ");
};

/** What the status line says when the API refuses a floor or seat change
 *  for the wedding's daily limit: nothing was saved. */
export const LAYOUT_BUDGET_WORDS =
  "This wedding has made as many seating changes as it can today, so that one was not saved. Try again tomorrow.";

/** What the status line says when one person sends seating changes faster
 *  than the API takes them: nothing was saved. */
export const TOO_MANY_WORDS = "Too many changes at once, so that one was not saved. Try again.";

/** Who a capacity change sent back to Not seated, as the status line says
 *  it; a withdrawn guest leaves the chart, so is said to be no longer seated. */
export const unseatedMessage = (guests: readonly SeatingGuest[]): string =>
  unseatWords(guests, false);

/** The question asked before a lower capacity sends guests back. */
export const lowerQuestion = (
  tableName: string,
  capacity: number,
  guests: readonly SeatingGuest[],
): string => `Lower ${shortName(tableName)} to ${capacity}? ${unseatWords(guests, true)}`;

/** Names as a sentence lists them: "Ada", "Ada and Bo", "Ada, Bo and Cy";
 *  past six, the first five and how many others. */
export const nameList = (names: readonly string[]): string => {
  if (names.length > 6) return `${names.slice(0, 5).join(", ")} and ${names.length - 5} others`;
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};

/** The chair a guest's row and the print sheet show, from 1, or `null`. */
export const chairLabel = (guest: SeatingGuest): string | null =>
  guest.tableId !== null && guest.seat !== null ? `Seat ${guest.seat + 1}` : null;

/** Guests at a table in chair order, a guest with no chair last, each group
 *  otherwise in the order given. */
export const byChair = (guests: readonly SeatingGuest[]): SeatingGuest[] =>
  guests.toSorted((a, b) => {
    if (a.seat === b.seat) return 0;
    if (a.seat === null) return 1;
    if (b.seat === null) return -1;
    return a.seat - b.seat;
  });

/** What a refused seat change says. */
export function refusalMessage(
  code: string | null,
  name: string,
  tableName: string | null,
): string {
  if (code === "table_full" && tableName) {
    return `${tableName} is full, so ${name} was not seated there.`;
  }
  if (code === "household_withdrawn") {
    return `${name}'s invitation was withdrawn, so they cannot be seated.`;
  }
  if (code === "chair_taken" && tableName) {
    return `Someone took that chair at ${tableName}, so ${name} was not seated there.`;
  }
  if (code === "seat_out_of_range" && tableName) {
    return `${tableName} has fewer chairs now, so ${name} was not seated there.`;
  }
  if (code === "table_not_found") {
    return `${tableName ?? "That table"} was deleted, so ${name} was not seated there.`;
  }
  if (code === "guest_not_found") {
    return `${name} is no longer invited to this event.`;
  }
  if (code === "layout_budget") return LAYOUT_BUDGET_WORDS;
  return `Could not change where ${name} sits. Refresh to see the chart as saved.`;
}
