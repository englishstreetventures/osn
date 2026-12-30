import type { CollisionDetector, Id } from "@shared/sortable";

import {
  guestName,
  nameList,
  type SeatingChart,
  type SeatingGuest,
  type SeatingTable,
} from "./seating-api";

/** Most guests one seats write moves: a swap, a party seated together, or
 *  the undo of either. The API's limit too. */
export const MAX_SEATS_PER_BATCH = 100;

/** Where a guest sits in a plan: a table and a chair at it, a table with
 *  no chair, or nowhere. */
export interface Place {
  tableId: string | null;
  seat: number | null;
}

/** One guest's move in a seats write: to `tableId` and `seat`, from `was`,
 *  where the page last saw them. The API moves nobody unless every guest
 *  is at `was` or already at the target. */
export interface SeatMove extends Place {
  guestId: string;
  was: Place;
}

/** A guest at a table, and their chair there or `null` for none. */
export interface GuestChair {
  guestId: string;
  seat: number | null;
}

/** A run of chairs for a party at one table: neighbours when `together`,
 *  otherwise the lowest free chairs. */
export interface ChairRun {
  seats: number[];
  together: boolean;
}

/** A table a party could sit at, and the chairs it would take there. */
export interface TableSuggestion extends ChairRun {
  table: SeatingTable;
}

/** What a drop of a guest on a chair, or off every table, would write. */
export interface DropPlan {
  kind: "none" | "seat" | "swap" | "replace" | "unseat";
  moves: SeatMove[];
}

/** A party offered the chairs beside a guest just seated. `words` is the
 *  offer as shown; `question` as a screen reader hears it. */
export interface AsideOffer {
  moves: SeatMove[];
  words: string;
  question: string;
}

const CHAIR_ZONE = "chair:";

/** The drop-zone id of a chair: `chair:<tableId>:<seat>`. */
export const chairZoneId = (tableId: string, seat: number): string =>
  `${CHAIR_ZONE}${tableId}:${seat}`;

/** The table and chair a chair zone's id names, or `null` for any other zone. */
export function readChairZone(id: Id): { tableId: string; seat: number } | null {
  const text = String(id);
  if (!text.startsWith(CHAIR_ZONE)) return null;
  const cut = text.lastIndexOf(":");
  const seat = Number(text.slice(cut + 1));
  const tableId = text.slice(CHAIR_ZONE.length, cut);
  return tableId !== "" && Number.isInteger(seat) && seat >= 0 ? { tableId, seat } : null;
}

const holds = (rect: DOMRect, pointer: { x: number; y: number }) =>
  pointer.x >= rect.left &&
  pointer.x <= rect.right &&
  pointer.y >= rect.top &&
  pointer.y <= rect.bottom;

/** The chair under the pointer, else the zone under it, else `null`: a chair
 *  sits on its table's zone, and a drop there means the chair. */
export const chairsFirst = ((_draggable, droppables, pointer) => {
  const under = droppables.filter((zone) => holds(zone.rect, pointer));
  const hit = under.find((zone) => readChairZone(zone.id) !== null) ?? under[0];
  return hit ? { id: hit.id, node: hit.node } : null;
}) satisfies CollisionDetector;

/** Where a guest sits now. */
export const placeOf = (guest: SeatingGuest): Place => ({
  tableId: guest.tableId,
  seat: guest.tableId === null ? null : guest.seat,
});

const tableIndex = new WeakMap<readonly SeatingGuest[], Map<string, SeatingGuest[]>>();

function guestsAt(chart: SeatingChart, tableId: string): readonly SeatingGuest[] {
  let index = tableIndex.get(chart.guests);
  if (!index) {
    index = new Map();
    for (const g of chart.guests) {
      if (g.tableId === null) continue;
      const at = index.get(g.tableId);
      if (at) at.push(g);
      else index.set(g.tableId, [g]);
    }
    tableIndex.set(chart.guests, index);
  }
  return index.get(tableId) ?? [];
}

function heldChairs(table: SeatingTable, chart: SeatingChart): Set<number> {
  const held = new Set<number>();
  for (const g of guestsAt(chart, table.id)) {
    if (g.seat !== null && g.seat >= 0 && g.seat < table.capacity) held.add(g.seat);
  }
  return held;
}

const roomAt = (table: SeatingTable, chart: SeatingChart) =>
  Math.max(0, table.capacity - guestsAt(chart, table.id).length);

/** The chair a single seat would most likely take: the guest's own at that
 *  table, else the lowest free one, else none. */
export function nextFreeChair(
  table: SeatingTable,
  chart: SeatingChart,
  guestId: string,
): number | null {
  const own = chart.guests.find((g) => g.id === guestId);
  if (own?.tableId === table.id && own.seat !== null) return own.seat;
  const held = heldChairs(table, chart);
  for (let chair = 0; chair < table.capacity; chair += 1) if (!held.has(chair)) return chair;
  return null;
}

/** Whether a table has room for one more guest. */
export const hasRoom = (table: SeatingTable, chart: SeatingChart): boolean =>
  roomAt(table, chart) > 0;

/**
 * What dropping a guest on a chair writes, or on nothing (`null`, off every
 * table): a seat on an empty chair; a swap when a seated guest lands on a
 * held chair, the holder going where the guest was; a replace when an
 * unseated guest does, the holder going to Not seated; an unseat; or
 * nothing on the guest's own chair.
 */
export function dropMoves(
  chart: SeatingChart,
  guestId: string,
  target: { tableId: string; seat: number } | null,
): DropPlan {
  const mover = chart.guests.find((g) => g.id === guestId);
  if (!mover) return { kind: "none", moves: [] };
  const was = placeOf(mover);
  if (target === null) {
    return was.tableId === null
      ? { kind: "none", moves: [] }
      : { kind: "unseat", moves: [{ guestId, tableId: null, seat: null, was }] };
  }
  if (was.tableId === target.tableId && was.seat === target.seat)
    return { kind: "none", moves: [] };
  const into: SeatMove = { guestId, ...target, was };
  const holder = chart.guests.find(
    (g) => g.id !== guestId && g.tableId === target.tableId && g.seat === target.seat,
  );
  if (!holder) return { kind: "seat", moves: [into] };
  const there = placeOf(holder);
  return was.tableId === null
    ? {
        kind: "replace",
        moves: [into, { guestId: holder.id, tableId: null, seat: null, was: there }],
      }
    : { kind: "swap", moves: [into, { guestId: holder.id, ...was, was: there }] };
}

/** A household's name as typed, or, where it has none, its first guest's
 *  full name: the words a heading, a menu line and the pick banner show. */
export function householdName(chart: SeatingChart, householdId: string): string {
  const typed = chart.households.find((h) => h.id === householdId)?.name.trim();
  if (typed) return typed;
  const first = chart.guests.find((g) => g.householdId === householdId);
  return first ? guestName(first) : "";
}

const partyIndex = new WeakMap<readonly SeatingGuest[], Map<string, SeatingGuest[]>>();

/** The household's guests who still need a seat in this plan, in chart
 *  order: no table here, not withdrawn, not declined. */
export function partyOf(chart: SeatingChart, householdId: string): SeatingGuest[] {
  let index = partyIndex.get(chart.guests);
  if (!index) {
    index = new Map();
    for (const g of chart.guests) {
      if (g.householdId === null || g.tableId !== null || g.withdrawn || g.rsvp === "declined") {
        continue;
      }
      const party = index.get(g.householdId);
      if (party) party.push(g);
      else index.set(g.householdId, [g]);
    }
    partyIndex.set(chart.guests, index);
  }
  return [...(index.get(householdId) ?? [])];
}

/** Up to `size` free chairs of a table, clockwise from `start` and
 *  wrapping, no more than the table has room for. */
export function partyChairs(
  table: SeatingTable,
  chart: SeatingChart,
  size: number,
  start: number,
): number[] {
  const held = heldChairs(table, chart);
  const most = Math.min(size, roomAt(table, chart), MAX_SEATS_PER_BATCH);
  const out: number[] = [];
  for (let i = 0; i < table.capacity && out.length < most; i += 1) {
    const chair = (((start + i) % table.capacity) + table.capacity) % table.capacity;
    if (!held.has(chair)) out.push(chair);
  }
  return out;
}

function runsOf(table: SeatingTable, free: (chair: number) => boolean, size: number): number[][] {
  const n = table.capacity;
  const wraps = table.kind !== "top";
  const out: number[][] = [];
  for (let start = 0; start < n; start += 1) {
    if (!wraps && start + size > n) break;
    const seats = Array.from({ length: size }, (_, i) => (start + i) % n);
    if (seats.every(free)) out.push(seats);
  }
  return out;
}

function sideA(table: SeatingTable): number {
  if (table.kind !== "long") return table.capacity;
  return Math.max(0, Math.min(table.seatsA ?? Math.ceil(table.capacity / 2), table.capacity));
}

const oneSide = (seats: readonly number[], a: number) =>
  seats.every((s, i) => i === 0 || s === seats[i - 1]! + 1) &&
  (seats.every((s) => s < a) || seats.every((s) => s >= a));

/**
 * The best chairs at a table for a party of `size`: the neighbouring free
 * chairs that start lowest, wrapping on a round or long table; on a long
 * table, a run on one side while one side holds it. With no such run but
 * enough room, the lowest free chairs, not together. `null` when the table
 * has room for fewer, a guest with no chair counted.
 */
export function bestRun(table: SeatingTable, chart: SeatingChart, size: number): ChairRun | null {
  if (size < 1 || size > roomAt(table, chart)) return null;
  const held = heldChairs(table, chart);
  const free = (chair: number) => !held.has(chair);
  const runs = runsOf(table, free, size);
  const a = sideA(table);
  const best = (table.kind === "long" ? runs.find((r) => oneSide(r, a)) : undefined) ?? runs[0];
  if (best) return { seats: best, together: true };
  const loose = Array.from({ length: table.capacity }, (_, i) => i).filter(free);
  return loose.length < size ? null : { seats: loose.slice(0, size), together: false };
}

/**
 * The plan's tables a household's unseated party fits at, best first: a run
 * of neighbouring chairs; then a table where one of the household already
 * sits; then the tightest fit; then the tables' order. Tables with too
 * little room are left out.
 */
export function rankTables(chart: SeatingChart, householdId: string): TableSuggestion[] {
  const size = partyOf(chart, householdId).length;
  const ranked: Array<TableSuggestion & { family: boolean; left: number }> = [];
  for (const table of chart.tables) {
    const run = bestRun(table, chart, size);
    if (!run) continue;
    const family = guestsAt(chart, table.id).some((g) => g.householdId === householdId);
    ranked.push({ table, ...run, family, left: roomAt(table, chart) - size });
  }
  return ranked
    .toSorted(
      (x, y) =>
        Number(y.together) - Number(x.together) ||
        Number(y.family) - Number(x.family) ||
        x.left - y.left ||
        x.table.sortOrder - y.table.sortOrder,
    )
    .map(({ table, seats, together }) => ({ table, seats, together }));
}

/** The tag under a table while a party is picked: "fits 2", or "2 free,
 *  apart" when no neighbouring chairs hold them. */
export const fitsWords = (run: ChairRun): string =>
  run.together ? `fits ${run.seats.length}` : `${run.seats.length} free, apart`;

/** Seats each guest of a party at the chairs given, in order; a guest past
 *  the last chair stays where they are. */
export const partyMoves = (
  party: readonly SeatingGuest[],
  tableId: string,
  seats: readonly number[],
): SeatMove[] =>
  seats.flatMap((seat, i) => {
    const g = party[i];
    return g ? [{ guestId: g.id, tableId, seat, was: placeOf(g) }] : [];
  });

/** The moves that undo `moves`: each guest back where it was, guarded by
 *  where the move put it. */
export const invertMoves = (moves: readonly SeatMove[]): SeatMove[] =>
  moves.map((m) => ({
    guestId: m.guestId,
    tableId: m.was.tableId,
    seat: m.was.seat,
    was: { tableId: m.tableId, seat: m.seat },
  }));

/** The guests with each moved guest at its target. */
export const applyMoves = (
  guests: readonly SeatingGuest[],
  moves: ReadonlyArray<{ guestId: string; tableId: string | null; seat: number | null }>,
): SeatingGuest[] => {
  const to = new Map(moves.map((m) => [m.guestId, m]));
  return guests.map((g) => {
    const m = to.get(g.id);
    return m ? { ...g, tableId: m.tableId, seat: m.tableId === null ? null : m.seat } : g;
  });
};

/** How many of a party could not be seated at the table chosen. */
export const leftoverWords = (count: number): string =>
  `${count} still to seat: choose another table.`;

const at = (chart: SeatingChart, place: Place) => {
  const name = chart.tables.find((t) => t.id === place.tableId)?.name ?? "a table";
  return place.seat === null ? name : `${name}, seat ${place.seat + 1}`;
};

/** The name of a seat change, for its undo step and the status line. */
export function movesLabel(chart: SeatingChart, moves: readonly SeatMove[]): string {
  const name = (id: string) => {
    const g = chart.guests.find((x) => x.id === id);
    return g ? guestName(g) : "A guest";
  };
  const [first, second] = moves;
  if (!first) return "No change";
  if (moves.length === 1) {
    if (first.tableId === null) return `Took ${name(first.guestId)} off ${at(chart, first.was)}`;
    return first.was.tableId === null
      ? `Seated ${name(first.guestId)} at ${at(chart, first)}`
      : `Moved ${name(first.guestId)} to ${at(chart, first)}`;
  }
  if (
    moves.length === 2 &&
    second &&
    second.tableId === first.was.tableId &&
    second.seat === first.was.seat &&
    first.tableId === second.was.tableId &&
    first.seat === second.was.seat
  ) {
    return `Swapped ${name(first.guestId)} and ${name(second.guestId)}`;
  }
  if (moves.length === 2 && second && second.tableId === null && first.was.tableId === null) {
    return `Seated ${name(first.guestId)} in place of ${name(second.guestId)}`;
  }
  const tables = new Set(moves.map((m) => m.tableId));
  if (tables.size === 1 && first.tableId !== null) {
    return `Seated ${nameList(moves.map((m) => name(m.guestId)))} at ${at(chart, { tableId: first.tableId, seat: null })}`;
  }
  return `Moved ${moves.length} guests`;
}

/**
 * The offer to seat the rest of a guest's household beside them, after the
 * guest was seated at a chair: the next free chairs clockwise from theirs,
 * for as many as fit. `null` when nobody of the household is left to seat,
 * or the guest has no household or chair.
 */
export function asideOffer(chart: SeatingChart, guestId: string): AsideOffer | null {
  const seated = chart.guests.find((g) => g.id === guestId);
  if (!seated?.householdId || seated.tableId === null || seated.seat === null) return null;
  const table = chart.tables.find((t) => t.id === seated.tableId);
  const party = partyOf(chart, seated.householdId);
  if (!table || party.length === 0) return null;
  const seats = partyChairs(table, chart, party.length, (seated.seat + 1) % table.capacity);
  if (seats.length === 0) return null;
  const moves = partyMoves(party, table.id, seats);
  const household = chart.households.find((h) => h.id === seated.householdId)?.name;
  const beside = `beside ${seated.firstName}`;
  const words =
    seats.length < party.length
      ? `Seat ${seats.length} of ${party.length} more ${beside}`
      : party.length === 1
        ? `Seat ${party[0]!.firstName} ${beside}`
        : household
          ? `Seat ${party.length} more of the ${household} household ${beside}`
          : `Seat ${party.length} more ${beside}`;
  return { moves, words, question: `${words}?` };
}
