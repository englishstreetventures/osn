import {
  events,
  families,
  guestEvents,
  guests,
  rsvps,
  seatingAssignments,
  seatingCopyBudget,
  seatingFeatures,
  seatingPlans,
  seatingTables,
} from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  ne,
  not,
  notExists,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { bound, commitBatchResults, type Db, DbService, dbQuery, outerColumn } from "../db";
import { utcDay } from "../lib/calendar-day";
import {
  metricSeatingPlanWrite,
  metricSeatingSeatWrite,
  metricSeatingSeatWrites,
  metricSeatingTableWrite,
  metricSeatingTableWrites,
  metricSeatingWriteRefused,
} from "../metrics";
import {
  MAX_COPIED_ROWS_PER_DAY,
  MAX_PLANS_PER_EVENT,
  MAX_TABLES_PER_PLAN,
} from "../schemas/seating";
import {
  BUDGET_ROW_COST,
  budgetHolds,
  chargeLanded,
  chargeLayout,
  chargeOutcome,
  chargeResult,
  clearEarlierDays,
  INDEXED_ROW_COST,
  layoutCharge,
  SEAT_COST,
  SEAT_ENTRY_COST,
  type SeatingLayoutBudget,
  TABLE_CREATE_COST,
  TABLE_RENAME_COST,
} from "./seating-budget";
import { heldChairs, renumber, type SeatRow, sideA } from "./seating-chairs";

class SeatingEventNotFound extends Data.TaggedError("SeatingEventNotFound") {}
/** No such plan at this wedding, or at this event of it. 404-class. */
export class SeatingPlanNotFound extends Data.TaggedError("SeatingPlanNotFound") {}
/** No such table in this plan of this wedding. 404-class. */
export class SeatingTableNotFound extends Data.TaggedError("SeatingTableNotFound") {}
/** No such guest invited to the plan's event at this wedding. 404-class. */
export class SeatingGuestNotFound extends Data.TaggedError("SeatingGuestNotFound") {}
/** The guest's household was withdrawn, so they take no new seat. 409-class. */
export class SeatingHouseholdWithdrawn extends Data.TaggedError("SeatingHouseholdWithdrawn") {}
/** Every seat at the table is taken. 409-class. */
export class SeatingTableFull extends Data.TaggedError("SeatingTableFull") {}
class SeatingTableLimit extends Data.TaggedError("SeatingTableLimit") {}
class SeatingTableNotEmpty extends Data.TaggedError("SeatingTableNotEmpty") {}
class SeatingCapacityBelowSeated extends Data.TaggedError("SeatingCapacityBelowSeated")<{
  readonly wouldUnseat: readonly string[];
}> {}
/** Another guest holds the chair. 409-class. */
export class SeatingChairTaken extends Data.TaggedError("SeatingChairTaken") {}
/** The chair is at or past the table's capacity. 409-class. */
export class SeatingSeatOutOfRange extends Data.TaggedError("SeatingSeatOutOfRange") {}
/** The table's chairs changed since the request read them. 409-class. */
export class SeatingChanged extends Data.TaggedError("SeatingChanged") {}
/** The event already has {@link MAX_PLANS_PER_EVENT} plans. 409-class. */
export class SeatingPlanLimit extends Data.TaggedError("SeatingPlanLimit") {}
class SeatingPlanSelected extends Data.TaggedError("SeatingPlanSelected") {}
class SeatingCopyBudget extends Data.TaggedError("SeatingCopyBudget") {}

/**
 * Most guests one chart read returns. The tier cap (1,000 guests on Crimson,
 * plus-ones and withdrawn households counted) keeps every real event under it;
 * the limit is what bounds the Worker if that ever stops holding.
 */
export const MAX_CHART_GUESTS = 1000;

type RsvpStatus = "attending" | "declined" | "maybe";

export interface SeatingPlanDto {
  id: string;
  name: string;
  /** The event's selected plan: the one the venue file reads. */
  selected: boolean;
  /** The room the plan is laid out in: a width-to-length ratio, and its real
   *  size in centimetres when the couple gave one. */
  room: { ratio: string; widthCm: number | null; lengthCm: number | null };
}

export interface SeatingTableDto {
  id: string;
  name: string;
  capacity: number;
  sortOrder: number;
  kind: string;
  /** The table's centre from the room's top-left, or `null` before it is placed. */
  xCm: number | null;
  yCm: number | null;
  rotation: number;
  /** Chairs on side A of a long table, never more than its capacity; `null`
   *  for any other shape. */
  seatsA: number | null;
}

/** A room feature: a dance floor, a stage, a bar or doors. */
export interface SeatingFeatureDto {
  id: string;
  kind: string;
  name: string;
  xCm: number;
  yCm: number;
  rotation: number;
  widthCm: number;
  lengthCm: number;
}

interface SeatingGuestDto {
  id: string;
  /** The guest's household, one of the chart's `households`. */
  householdId: string;
  firstName: string;
  lastName: string;
  /** The guest's reply to this event, or `null` before they reply. */
  rsvp: RsvpStatus | null;
  /** The household's invitation was withdrawn. Shown only while seated. */
  withdrawn: boolean;
  /** Their table in the plan read, or `null`. */
  tableId: string | null;
  /** Their chair at that table, from 0, or `null` when they hold none. */
  seat: number | null;
}

export interface SeatingChartDto {
  /** The chart sends what the screen and the print sheet show, and no more:
   *  it is read on every event and plan switch, at up to a thousand guests. */
  event: { id: string; name: string };
  /** The event's plans, the selected one first, then oldest first. */
  plans: SeatingPlanDto[];
  /** The plan the tables and seats below are from: the one asked for, or the
   *  selected plan, or `null` for an event with no plan yet. */
  planId: string | null;
  tables: SeatingTableDto[];
  guests: SeatingGuestDto[];
  /** Each household a guest above belongs to, once, in the guests' order. */
  households: Array<{ id: string; name: string }>;
  /** The plan's room features. */
  features: SeatingFeatureDto[];
}

/** Where a seat write left the guest. */
export interface SeatDto {
  guestId: string;
  tableId: string | null;
  seat: number | null;
}

/** A table after a write, and, when its capacity changed, every chair at it
 *  and who went back to Not seated. */
export interface TableUpdateDto {
  table: SeatingTableDto;
  seats?: SeatRow[];
  unseated?: string[];
}

const eventOfWedding = (db: Db, weddingId: string, eventId: string) =>
  db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.id, eventId), eq(events.weddingId, weddingId)));

/**
 * A plan, as an id or as the subquery that names one: the event's own
 * addresses pass `planInUseOf`, so the plan in use is read inside the
 * statement that writes, not in a round trip before it.
 */
type PlanRef = string | SQLWrapper;

const planOfWedding = (db: Db, weddingId: string, planId: PlanRef) =>
  db
    .select({ id: seatingPlans.id })
    .from(seatingPlans)
    .where(and(eq(seatingPlans.id, planId), eq(seatingPlans.weddingId, weddingId)));

const eventOfPlan = (db: Db, weddingId: string, planId: PlanRef) => {
  const p = alias(seatingPlans, "seat_plan_event");
  return db
    .select({ eventId: p.eventId })
    .from(p)
    .where(and(eq(p.id, planId), eq(p.weddingId, weddingId)));
};

const planInUseOf = (db: Db, weddingId: string, eventId: string) =>
  db
    .select({ id: seatingPlans.id })
    .from(seatingPlans)
    .where(
      and(
        eq(seatingPlans.eventId, eventId),
        eq(seatingPlans.weddingId, weddingId),
        eq(seatingPlans.selected, true),
      ),
    );

function tableInPlan(db: Db, weddingId: string, planId: PlanRef, tableId: string): SQL {
  const t = alias(seatingTables, "seat_target");
  return exists(
    db
      .select({ one: sql`1` })
      .from(t)
      .where(and(eq(t.id, tableId), eq(t.planId, planId), eq(t.weddingId, weddingId))),
  );
}

function roomAt(db: Db, tableId: string): SQL {
  const seated = alias(seatingAssignments, "seat_room");
  const table = alias(seatingTables, "seat_room_table");
  return sql`${db.select({ n: count() }).from(seated).where(eq(seated.tableId, tableId))} < ${db
    .select({ capacity: table.capacity })
    .from(table)
    .where(eq(table.id, tableId))}`;
}

function activeGuestOfWedding(db: Db, weddingId: string, guestId: string | SQLWrapper): SQL {
  const g = alias(guests, "seat_guest");
  const f = alias(families, "seat_family");
  return exists(
    db
      .select({ one: sql`1` })
      .from(g)
      .innerJoin(f, eq(f.id, g.familyId))
      .where(
        and(
          eq(g.id, guestId),
          eq(f.weddingId, weddingId),
          eq(f.kind, "guest"),
          isNull(f.deactivatedAt),
        ),
      ),
  );
}

const seatInPlan = (db: Db, weddingId: string, planId: PlanRef, guestId: string) =>
  and(
    eq(seatingAssignments.planId, planId),
    eq(seatingAssignments.guestId, guestId),
    inArray(seatingAssignments.planId, planOfWedding(db, weddingId, planId)),
  );

const planColumns = {
  id: seatingPlans.id,
  name: seatingPlans.name,
  selected: seatingPlans.selected,
  roomRatio: seatingPlans.roomRatio,
  roomWidthCm: seatingPlans.roomWidthCm,
  roomLengthCm: seatingPlans.roomLengthCm,
};
type PlanRow = {
  id: string;
  name: string;
  selected: unknown;
  roomRatio: string;
  roomWidthCm: number | null;
  roomLengthCm: number | null;
};

type TableRow = Omit<SeatingTableDto, "seatsA"> & { seatsA: number | null };
const tableColumns = {
  id: seatingTables.id,
  name: seatingTables.name,
  capacity: seatingTables.capacity,
  sortOrder: seatingTables.sortOrder,
  kind: seatingTables.kind,
  xCm: seatingTables.xCm,
  yCm: seatingTables.yCm,
  rotation: seatingTables.rotation,
  seatsA: seatingTables.seatsA,
};
const asTable = (row: TableRow): SeatingTableDto => ({
  ...row,
  seatsA: sideA(row.kind, row.capacity, row.seatsA),
});

export const featureColumns = {
  id: seatingFeatures.id,
  kind: seatingFeatures.kind,
  name: seatingFeatures.name,
  xCm: seatingFeatures.xCm,
  yCm: seatingFeatures.yCm,
  rotation: seatingFeatures.rotation,
  widthCm: seatingFeatures.widthCm,
  lengthCm: seatingFeatures.lengthCm,
};

const capacityOf = (db: Db, tableId: string) => {
  const t = alias(seatingTables, "seat_cap");
  return db.select({ capacity: t.capacity }).from(t).where(eq(t.id, tableId));
};

function chairHeldByAnother(db: Db, tableId: string, guestId: string, seat: SQLWrapper): SQL {
  const other = alias(seatingAssignments, "seat_holder");
  return exists(
    db
      .select({ one: sql`1` })
      .from(other)
      .where(and(eq(other.tableId, tableId), eq(other.seat, seat), ne(other.guestId, guestId))),
  );
}

function nextFreeChair(tableId: string, guestId: string): SQL {
  return sql`(SELECT min(free_chair.c) FROM (SELECT 0 AS c UNION ALL SELECT seat_held.seat + 1 FROM ${seatingAssignments} AS seat_held WHERE seat_held.table_id = ${tableId} AND seat_held.seat IS NOT NULL) AS free_chair WHERE free_chair.c < (SELECT seat_cap.capacity FROM ${seatingTables} AS seat_cap WHERE seat_cap.id = ${tableId}) AND free_chair.c NOT IN (SELECT seat_holder.seat FROM ${seatingAssignments} AS seat_holder WHERE seat_holder.table_id = ${tableId} AND seat_holder.seat IS NOT NULL AND seat_holder.guest_id <> ${guestId}))`;
}

export const keyPath = (column: SQL) => sql`'$."' || ${column} || '"'`;

function diagnoseSeat(
  db: Db,
  input: { weddingId: string; planId: PlanRef; guestId: string; tableId: string; seat?: number },
): Effect.Effect<
  never,
  | SeatingPlanNotFound
  | SeatingTableNotFound
  | SeatingGuestNotFound
  | SeatingHouseholdWithdrawn
  | SeatingTableFull
  | SeatingChairTaken
  | SeatingSeatOutOfRange
> {
  return Effect.gen(function* () {
    const holder = alias(seatingAssignments, "seat_holder");
    const [planRows, tableRows, guestRows, holderRows] = (yield* dbQuery(() =>
      commitBatchResults(db, [
        planOfWedding(db, input.weddingId, input.planId),
        db
          .select({ id: seatingTables.id, capacity: seatingTables.capacity })
          .from(seatingTables)
          .where(
            and(
              eq(seatingTables.id, input.tableId),
              eq(seatingTables.planId, input.planId),
              eq(seatingTables.weddingId, input.weddingId),
            ),
          ),
        db
          .select({ kind: families.kind, deactivatedAt: families.deactivatedAt })
          .from(guestEvents)
          .innerJoin(guests, eq(guests.id, guestEvents.guestId))
          .innerJoin(families, eq(families.id, guests.familyId))
          .where(
            and(
              eq(guestEvents.guestId, input.guestId),
              eq(guestEvents.eventId, eventOfPlan(db, input.weddingId, input.planId)),
              eq(families.weddingId, input.weddingId),
            ),
          ),
        db
          .select({ guestId: holder.guestId })
          .from(holder)
          .where(
            and(
              eq(holder.tableId, input.tableId),
              eq(holder.seat, input.seat ?? -1),
              ne(holder.guestId, input.guestId),
            ),
          ),
      ]),
    )) as [
      unknown[],
      Array<{ capacity: number }>,
      Array<{ kind: string; deactivatedAt: unknown }>,
      unknown[],
    ];
    if (planRows.length === 0) return yield* Effect.fail(new SeatingPlanNotFound());
    const table = tableRows[0];
    if (!table) return yield* Effect.fail(new SeatingTableNotFound());
    const guest = guestRows[0];
    if (!guest || guest.kind !== "guest") return yield* Effect.fail(new SeatingGuestNotFound());
    if (guest.deactivatedAt !== null && guest.deactivatedAt !== undefined) {
      metricSeatingWriteRefused("household_withdrawn");
      return yield* Effect.fail(new SeatingHouseholdWithdrawn());
    }
    if (input.seat !== undefined && input.seat >= table.capacity) {
      metricSeatingWriteRefused("seat_out_of_range");
      return yield* Effect.fail(new SeatingSeatOutOfRange());
    }
    if (holderRows.length > 0) {
      metricSeatingWriteRefused("chair_taken");
      return yield* Effect.fail(new SeatingChairTaken());
    }
    metricSeatingWriteRefused("table_full");
    return yield* Effect.fail(new SeatingTableFull());
  });
}

interface TableLayoutInput {
  kind?: "round" | "long" | "top";
  xCm?: number;
  yCm?: number;
  rotation?: number;
}

/** A table put back: its long side's chairs and its place in the order. */
interface TableRestoreInput {
  seatsA?: number;
  sortOrder?: number;
}

function insertTable(
  db: Db,
  input: { weddingId: string; planId: PlanRef; name: string; capacity: number } & TableLayoutInput &
    TableRestoreInput,
  landed: SQL,
  id = `stb_${crypto.randomUUID()}`,
) {
  const kind = input.kind ?? "round";
  const now = Temporal.Now.instant();
  const peers = alias(seatingTables, "seat_peers");
  return db
    .insert(seatingTables)
    .select(
      db
        .select({
          id: bound(id, seatingTables.id),
          weddingId: seatingPlans.weddingId,
          eventId: seatingPlans.eventId,
          planId: seatingPlans.id,
          name: bound(input.name, seatingTables.name),
          capacity: bound(input.capacity, seatingTables.capacity),
          sortOrder:
            input.sortOrder === undefined
              ? sql`coalesce(${db
                  .select({ last: max(peers.sortOrder) })
                  .from(peers)
                  .where(eq(peers.planId, input.planId))}, -1) + 1`.as("sort_order")
              : bound(input.sortOrder, seatingTables.sortOrder),
          kind: bound(kind, seatingTables.kind),
          xCm: bound(input.xCm ?? null, seatingTables.xCm),
          yCm: bound(input.yCm ?? null, seatingTables.yCm),
          rotation: bound(input.rotation ?? 0, seatingTables.rotation),
          seatsA: bound(
            kind === "long" ? (input.seatsA ?? Math.ceil(input.capacity / 2)) : null,
            seatingTables.seatsA,
          ),
          createdAt: bound(now, seatingTables.createdAt),
          updatedAt: bound(now, seatingTables.updatedAt),
        })
        .from(seatingPlans)
        .where(
          and(
            eq(seatingPlans.id, input.planId),
            eq(seatingPlans.weddingId, input.weddingId),
            sql`${db
              .select({ n: count() })
              .from(peers)
              .where(eq(peers.planId, input.planId))} < ${MAX_TABLES_PER_PLAN}`,
            landed,
          ),
        ),
    )
    .returning(tableColumns);
}

const tableCount = (db: Db, planId: PlanRef) => {
  const peers = alias(seatingTables, "seat_count_peers");
  return db.select({ n: count() }).from(peers).where(eq(peers.planId, planId));
};

const planExists = (db: Db, weddingId: string, planId: PlanRef) => {
  const plan = alias(seatingPlans, "seat_plan_here");
  return exists(
    db
      .select({ one: sql`1` })
      .from(plan)
      .where(and(eq(plan.id, planId), eq(plan.weddingId, weddingId))),
  );
};

const planHasRoom = (db: Db, weddingId: string, planId: PlanRef, adding: number) =>
  and(
    planExists(db, weddingId, planId),
    sql`(${tableCount(db, planId)}) + ${adding} <= ${MAX_TABLES_PER_PLAN}`,
  )!;

type TableSpec = { name: string; capacity: number } & TableLayoutInput;

const specRow = (spec: TableSpec) => {
  const kind = spec.kind ?? "round";
  return {
    id: `stb_${crypto.randomUUID()}`,
    name: spec.name,
    capacity: spec.capacity,
    kind,
    x: spec.xCm ?? null,
    y: spec.yCm ?? null,
    r: spec.rotation ?? 0,
    a: kind === "long" ? Math.ceil(spec.capacity / 2) : null,
  };
};

const asPlan = (row: PlanRow): SeatingPlanDto => ({
  id: row.id,
  name: row.name,
  selected: Boolean(row.selected),
  room: { ratio: row.roomRatio, widthCm: row.roomWidthCm, lengthCm: row.roomLengthCm },
});

export const seatingService = {
  /**
   * One plan of one event: the event, every plan it has, the plan's tables in
   * order, and every guest the event holds with their seat in that plan. The
   * plan is `planId`, or the selected plan when none is named.
   */
  chart(
    weddingId: string,
    eventId: string,
    planId?: string,
  ): Effect.Effect<SeatingChartDto, SeatingEventNotFound | SeatingPlanNotFound, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const viewed: SQLWrapper =
        planId !== undefined ? sql`${planId}` : planInUseOf(db, weddingId, eventId);
      const [eventRows, planRows, tableRows, guestRows, featureRows] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .select({
              id: events.id,
              name: events.name,
            })
            .from(events)
            .where(and(eq(events.id, eventId), eq(events.weddingId, weddingId))),
          db
            .select(planColumns)
            .from(seatingPlans)
            .where(and(eq(seatingPlans.eventId, eventId), eq(seatingPlans.weddingId, weddingId)))
            .orderBy(
              desc(seatingPlans.selected),
              asc(seatingPlans.createdAt),
              asc(seatingPlans.id),
            ),
          db
            .select(tableColumns)
            .from(seatingTables)
            .where(
              and(
                eq(seatingTables.planId, viewed),
                eq(seatingTables.eventId, eventId),
                eq(seatingTables.weddingId, weddingId),
              ),
            )
            .orderBy(
              asc(seatingTables.sortOrder),
              asc(seatingTables.createdAt),
              asc(seatingTables.id),
            ),
          db
            .select({
              id: guests.id,
              householdId: guests.familyId,
              householdName: families.familyName,
              firstName: guests.firstName,
              lastName: guests.lastName,
              rsvp: rsvps.status,
              deactivatedAt: families.deactivatedAt,
              tableId: seatingAssignments.tableId,
              seat: seatingAssignments.seat,
            })
            .from(guestEvents)
            .innerJoin(guests, eq(guests.id, guestEvents.guestId))
            .innerJoin(
              families,
              and(
                eq(families.id, guests.familyId),
                eq(families.weddingId, weddingId),
                eq(families.kind, "guest"),
              ),
            )
            .leftJoin(
              rsvps,
              and(eq(rsvps.guestId, guestEvents.guestId), eq(rsvps.eventId, guestEvents.eventId)),
            )
            .leftJoin(
              seatingAssignments,
              and(
                eq(seatingAssignments.planId, viewed),
                eq(seatingAssignments.guestId, guestEvents.guestId),
                eq(seatingAssignments.eventId, guestEvents.eventId),
              ),
            )
            .where(
              and(
                eq(guestEvents.eventId, eventId),
                or(isNull(families.deactivatedAt), isNotNull(seatingAssignments.tableId)),
              ),
            )
            .orderBy(
              asc(families.familyName),
              asc(guests.familyId),
              asc(guests.sortOrder),
              asc(guests.id),
            )
            .limit(MAX_CHART_GUESTS + 1),
          db
            .select(featureColumns)
            .from(seatingFeatures)
            .where(
              and(eq(seatingFeatures.planId, viewed), eq(seatingFeatures.weddingId, weddingId)),
            )
            .orderBy(asc(seatingFeatures.createdAt), asc(seatingFeatures.id)),
        ]),
      )) as [
        SeatingChartDto["event"][],
        PlanRow[],
        TableRow[],
        Array<
          Omit<SeatingGuestDto, "withdrawn"> & { householdName: string; deactivatedAt: unknown }
        >,
        SeatingFeatureDto[],
      ];
      const event = eventRows[0];
      if (!event) return yield* Effect.fail(new SeatingEventNotFound());
      const plans = planRows.map(asPlan);
      const read =
        planId !== undefined
          ? plans.find((plan) => plan.id === planId)
          : plans.find((plan) => plan.selected);
      if (planId !== undefined && !read) return yield* Effect.fail(new SeatingPlanNotFound());
      if (guestRows.length > MAX_CHART_GUESTS) {
        yield* Effect.logWarning("seating chart read past its guest ceiling").pipe(
          Effect.annotateLogs({ weddingId, eventId, ceiling: MAX_CHART_GUESTS }),
        );
      }
      const shown = guestRows.slice(0, MAX_CHART_GUESTS);
      const atTable = new Map<string, Array<{ guestId: string; seat: number | null }>>();
      for (const row of shown) {
        if (row.tableId === null) continue;
        const rows = atTable.get(row.tableId) ?? [];
        rows.push({ guestId: row.id, seat: row.seat });
        atTable.set(row.tableId, rows);
      }
      const households = new Map<string, string>();
      for (const row of shown) {
        if (!households.has(row.householdId)) households.set(row.householdId, row.householdName);
      }
      const chairs = new Map<string, number>();
      for (const table of tableRows) {
        const rows = atTable.get(table.id) ?? [];
        for (const [guestId, seat] of heldChairs(rows, table.capacity)) chairs.set(guestId, seat);
      }
      return {
        event,
        plans,
        planId: read?.id ?? null,
        tables: tableRows.map(asTable),
        guests: shown.map((row): SeatingGuestDto => ({
          id: row.id,
          householdId: row.householdId,
          firstName: row.firstName,
          lastName: row.lastName,
          rsvp: row.rsvp,
          withdrawn: row.deactivatedAt !== null && row.deactivatedAt !== undefined,
          tableId: row.tableId,
          seat: chairs.get(row.id) ?? null,
        })),
        households: [...households].map(([id, name]) => ({ id, name })),
        features: featureRows,
      };
    }).pipe(Effect.withSpan("cire.seating.chart"));
  },

  /**
   * A new plan at the event: blank, or a copy of `copyFrom` — another plan of
   * the same event — with every table (name, seats, place in the order) and
   * every seat, under new ids. The event's first plan is selected.
   *
   * A copy reads the source's table ids, then writes the plan, its tables and
   * its seats in one batch, which D1 runs as one transaction. The plan's INSERT
   * carries every rule in its own WHERE — the event is this wedding's, it has
   * room for another plan, the source is a plan of it, and the source's tables
   * and seats fit in what the wedding may still copy today — and the tables,
   * seats and the day's count are written only where the new plan exists, so a
   * refused copy writes nothing. A table added to the source between the read
   * and the batch is not in the map of new ids, so neither it nor its seats are
   * copied.
   */
  createPlan(input: {
    weddingId: string;
    eventId: string;
    name: string;
    copyFrom?: string;
  }): Effect.Effect<
    SeatingPlanDto,
    SeatingEventNotFound | SeatingPlanNotFound | SeatingPlanLimit | SeatingCopyBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, eventId, copyFrom } = input;
      const id = `spl_${crypto.randomUUID()}`;
      const now = Temporal.Now.instant();
      const day = utcDay(now);
      const peers = alias(seatingPlans, "plan_peers");
      const source = alias(seatingPlans, "plan_source");
      const spent = alias(seatingCopyBudget, "copy_spent");
      const costTables = alias(seatingTables, "copy_cost_table");
      const costSeats = alias(seatingAssignments, "copy_cost_seat");
      const costFeatures = alias(seatingFeatures, "copy_cost_feature");
      const copyCost = (from: string) =>
        sql`${db
          .select({ n: count() })
          .from(costTables)
          .where(
            and(eq(costTables.planId, from), eq(costTables.weddingId, weddingId)),
          )} + ${db.select({ n: count() }).from(costSeats).where(eq(costSeats.planId, from))} + ${db
          .select({ n: count() })
          .from(costFeatures)
          .where(and(eq(costFeatures.planId, from), eq(costFeatures.weddingId, weddingId)))}`;
      const room = alias(seatingPlans, "plan_room");
      const roomOf = (column: typeof room.roomRatio | typeof room.roomWidthCm, fallback: SQL) =>
        copyFrom === undefined
          ? fallback
          : sql`coalesce((${db
              .select({ value: column })
              .from(room)
              .where(and(eq(room.id, copyFrom), eq(room.weddingId, weddingId)))}), ${fallback})`;

      const planInsert = db
        .insert(seatingPlans)
        .select(
          db
            .select({
              id: bound(id, seatingPlans.id),
              weddingId: events.weddingId,
              eventId: events.id,
              name: bound(input.name, seatingPlans.name),
              selected: sql`${notExists(
                db
                  .select({ one: sql`1` })
                  .from(peers)
                  .where(and(eq(peers.eventId, eventId), eq(peers.selected, true))),
              )}`.as("selected"),
              createdAt: bound(now, seatingPlans.createdAt),
              updatedAt: bound(now, seatingPlans.updatedAt),
              roomRatio: sql`${roomOf(room.roomRatio, sql`'3:2'`)}`.as("room_ratio"),
              roomWidthCm: sql`${roomOf(room.roomWidthCm, sql`NULL`)}`.as("room_width_cm"),
              roomLengthCm: sql`${roomOf(room.roomLengthCm, sql`NULL`)}`.as("room_length_cm"),
            })
            .from(events)
            .where(
              and(
                eq(events.id, eventId),
                eq(events.weddingId, weddingId),
                sql`${db
                  .select({ n: count() })
                  .from(peers)
                  .where(eq(peers.eventId, eventId))} < ${MAX_PLANS_PER_EVENT}`,
                copyFrom === undefined
                  ? undefined
                  : exists(
                      db
                        .select({ one: sql`1` })
                        .from(source)
                        .where(
                          and(
                            eq(source.id, copyFrom),
                            eq(source.eventId, eventId),
                            eq(source.weddingId, weddingId),
                          ),
                        ),
                    ),
                copyFrom === undefined
                  ? undefined
                  : sql`coalesce(${db
                      .select({ copied: spent.copied })
                      .from(spent)
                      .where(
                        and(eq(spent.day, day), eq(spent.weddingId, weddingId)),
                      )}, 0) + ${copyCost(copyFrom)} <= ${MAX_COPIED_ROWS_PER_DAY}`,
              ),
            ),
        )
        .returning(planColumns);

      let created: PlanRow[];
      if (copyFrom === undefined) {
        created = yield* dbQuery(() => planInsert.all());
      } else {
        const sourceTables = yield* dbQuery(() =>
          db
            .select({ id: seatingTables.id })
            .from(seatingTables)
            .where(and(eq(seatingTables.planId, copyFrom), eq(seatingTables.weddingId, weddingId)))
            .all(),
        );
        const tableMap = JSON.stringify(
          Object.fromEntries(sourceTables.map((t) => [t.id, `stb_${crypto.randomUUID()}`])),
        );
        const planWritten = exists(
          db
            .select({ one: sql`1` })
            .from(source)
            .where(eq(source.id, id)),
        );
        const fromTable = alias(seatingTables, "copy_table");
        const fromSeat = alias(seatingAssignments, "copy_seat");
        const fromFeature = alias(seatingFeatures, "copy_feature");
        const tablePath = keyPath(outerColumn(fromTable.id));
        const seatPath = keyPath(outerColumn(fromSeat.tableId));
        const [, plans] = (yield* dbQuery(() =>
          commitBatchResults(db, [
            db.delete(seatingCopyBudget).where(lt(seatingCopyBudget.day, day)),
            planInsert,
            db
              .insert(seatingCopyBudget)
              .select(
                db
                  .select({
                    weddingId: source.weddingId,
                    day: bound(day, seatingCopyBudget.day),
                    copied: sql`${copyCost(copyFrom)}`.as("copied"),
                  })
                  .from(source)
                  .where(eq(source.id, id)),
              )
              .onConflictDoUpdate({
                target: [seatingCopyBudget.day, seatingCopyBudget.weddingId],
                set: { copied: sql`${seatingCopyBudget.copied} + excluded.copied` },
              }),
            db.insert(seatingTables).select(
              db
                .select({
                  id: sql`json_extract(${tableMap}, ${tablePath})`.as("id"),
                  weddingId: fromTable.weddingId,
                  eventId: fromTable.eventId,
                  planId: bound(id, seatingTables.planId),
                  name: fromTable.name,
                  capacity: fromTable.capacity,
                  sortOrder:
                    sql`row_number() over (order by ${fromTable.sortOrder}, ${fromTable.createdAt}, ${fromTable.id}) - 1`.as(
                      "sort_order",
                    ),
                  createdAt: bound(now, seatingTables.createdAt),
                  updatedAt: bound(now, seatingTables.updatedAt),
                  kind: fromTable.kind,
                  xCm: fromTable.xCm,
                  yCm: fromTable.yCm,
                  rotation: fromTable.rotation,
                  seatsA: fromTable.seatsA,
                  renumberToken: sql`NULL`.as("renumber_token"),
                })
                .from(fromTable)
                .where(
                  and(
                    eq(fromTable.planId, copyFrom),
                    eq(fromTable.weddingId, weddingId),
                    sql`json_type(${tableMap}, ${tablePath}) IS NOT NULL`,
                    planWritten,
                  ),
                ),
            ),
            db.insert(seatingAssignments).select(
              db
                .select({
                  tableId: sql`json_extract(${tableMap}, ${seatPath})`.as("table_id"),
                  planId: bound(id, seatingAssignments.planId),
                  eventId: fromSeat.eventId,
                  guestId: fromSeat.guestId,
                  createdAt: bound(now, seatingAssignments.createdAt),
                  seat: fromSeat.seat,
                })
                .from(fromSeat)
                .where(
                  and(
                    eq(fromSeat.planId, copyFrom),
                    sql`json_type(${tableMap}, ${seatPath}) IS NOT NULL`,
                    planWritten,
                  ),
                ),
            ),
            db.insert(seatingFeatures).select(
              db
                .select({
                  id: sql`'sft_' || lower(hex(randomblob(16)))`.as("id"),
                  weddingId: fromFeature.weddingId,
                  planId: bound(id, seatingFeatures.planId),
                  kind: fromFeature.kind,
                  name: fromFeature.name,
                  xCm: fromFeature.xCm,
                  yCm: fromFeature.yCm,
                  rotation: fromFeature.rotation,
                  widthCm: fromFeature.widthCm,
                  lengthCm: fromFeature.lengthCm,
                  createdAt: bound(now, seatingFeatures.createdAt),
                  updatedAt: bound(now, seatingFeatures.updatedAt),
                })
                .from(fromFeature)
                .where(
                  and(
                    eq(fromFeature.planId, copyFrom),
                    eq(fromFeature.weddingId, weddingId),
                    planWritten,
                  ),
                ),
            ),
          ]),
        )) as [unknown, PlanRow[]];
        created = plans;
      }

      const plan = created[0];
      if (plan) {
        metricSeatingPlanWrite(copyFrom === undefined ? "create" : "duplicate");
        return asPlan(plan);
      }
      const [eventRows, sourceRows, planCount] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          eventOfWedding(db, weddingId, eventId),
          db
            .select({ id: seatingPlans.id })
            .from(seatingPlans)
            .where(
              and(
                eq(seatingPlans.id, copyFrom ?? ""),
                eq(seatingPlans.eventId, eventId),
                eq(seatingPlans.weddingId, weddingId),
              ),
            ),
          db.select({ n: count() }).from(seatingPlans).where(eq(seatingPlans.eventId, eventId)),
        ]),
      )) as [unknown[], unknown[], Array<{ n: number }>];
      if (eventRows.length === 0) return yield* Effect.fail(new SeatingEventNotFound());
      if (copyFrom !== undefined && sourceRows.length === 0) {
        return yield* Effect.fail(new SeatingPlanNotFound());
      }
      if (copyFrom !== undefined && (planCount[0]?.n ?? 0) < MAX_PLANS_PER_EVENT) {
        metricSeatingWriteRefused("copy_budget");
        return yield* Effect.fail(new SeatingCopyBudget());
      }
      metricSeatingWriteRefused("plan_limit");
      return yield* Effect.fail(new SeatingPlanLimit());
    }).pipe(Effect.withSpan("cire.seating.createPlan"));
  },

  /** Rename a plan. Whether it is selected is left as it is. */
  renamePlan(input: {
    weddingId: string;
    planId: string;
    name: string;
  }): Effect.Effect<SeatingPlanDto, SeatingPlanNotFound, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [renamed] = yield* dbQuery(() =>
        db
          .update(seatingPlans)
          .set({ name: input.name, updatedAt: Temporal.Now.instant() })
          .where(
            and(eq(seatingPlans.id, input.planId), eq(seatingPlans.weddingId, input.weddingId)),
          )
          .returning(planColumns)
          .all(),
      );
      if (!renamed) return yield* Effect.fail(new SeatingPlanNotFound());
      metricSeatingPlanWrite("rename");
      return asPlan(renamed);
    }).pipe(Effect.withSpan("cire.seating.renamePlan"));
  },

  /** Delete a plan that is not selected. Its tables, and their seats, cascade
   *  with it; no other plan changes. */
  removePlan(
    weddingId: string,
    planId: string,
  ): Effect.Effect<void, SeatingPlanNotFound | SeatingPlanSelected, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [removed] = yield* dbQuery(() =>
        db
          .delete(seatingPlans)
          .where(
            and(
              eq(seatingPlans.id, planId),
              eq(seatingPlans.weddingId, weddingId),
              eq(seatingPlans.selected, false),
            ),
          )
          .returning({ id: seatingPlans.id })
          .all(),
      );
      if (removed) {
        metricSeatingPlanWrite("remove");
        return;
      }
      const [found] = yield* dbQuery(() => planOfWedding(db, weddingId, planId).all());
      if (!found) return yield* Effect.fail(new SeatingPlanNotFound());
      metricSeatingWriteRefused("plan_selected");
      return yield* Effect.fail(new SeatingPlanSelected());
    }).pipe(Effect.withSpan("cire.seating.removePlan"));
  },

  /**
   * Make `planId` the event's selected plan, in one batch that D1 runs as one
   * transaction. The selected plan is cleared only when `planId` is a plan of
   * this event of this wedding, then `planId` is selected. Two statements,
   * because SQLite checks the one-selected index row by row, and a single
   * UPDATE could select the new plan before clearing the old one.
   */
  selectPlan(input: {
    weddingId: string;
    eventId: string;
    planId: string;
  }): Effect.Effect<void, SeatingPlanNotFound, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, eventId, planId } = input;
      const now = Temporal.Now.instant();
      const target = alias(seatingPlans, "plan_target");
      const ofEvent = and(eq(seatingPlans.eventId, eventId), eq(seatingPlans.weddingId, weddingId));
      const [, selected] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .update(seatingPlans)
            .set({ selected: false, updatedAt: now })
            .where(
              and(
                ofEvent,
                eq(seatingPlans.selected, true),
                ne(seatingPlans.id, planId),
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(target)
                    .where(
                      and(
                        eq(target.id, planId),
                        eq(target.eventId, eventId),
                        eq(target.weddingId, weddingId),
                      ),
                    ),
                ),
              ),
            ),
          db
            .update(seatingPlans)
            .set({ selected: true, updatedAt: now })
            .where(and(ofEvent, eq(seatingPlans.id, planId)))
            .returning({ id: seatingPlans.id }),
        ]),
      )) as [unknown, unknown[]];
      if (selected.length === 0) return yield* Effect.fail(new SeatingPlanNotFound());
      metricSeatingPlanWrite("select");
    }).pipe(Effect.withSpan("cire.seating.selectPlan"));
  },

  /** Add a table at the end of the plan's order. */
  createTable(
    input: {
      weddingId: string;
      planId: string;
      name: string;
      capacity: number;
    } & TableLayoutInput,
  ): Effect.Effect<
    SeatingTableDto,
    SeatingPlanNotFound | SeatingTableLimit | SeatingLayoutBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const charge = layoutCharge(input.weddingId);
      const [, charged, created] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          chargeLayout(db, charge, {
            cost: TABLE_CREATE_COST,
            outcome: chargeOutcome(
              charge,
              planHasRoom(db, input.weddingId, input.planId, 1),
              [[sql`NOT ${planExists(db, input.weddingId, input.planId)}`, "plan"]],
              "limit",
            ),
          }),
          insertTable(db, input, chargeLanded(db, charge)),
        ]),
      )) as [unknown, Array<{ token: string | null }>, TableRow[]];
      const outcome = yield* chargeResult(charge, charged);
      if (outcome === "plan") return yield* Effect.fail(new SeatingPlanNotFound());
      if (outcome === "limit") {
        metricSeatingWriteRefused("table_limit");
        return yield* Effect.fail(new SeatingTableLimit());
      }
      const table = created[0];
      if (!table) return yield* Effect.die(new Error("charged table create wrote no row"));
      metricSeatingTableWrite("create");
      return asTable(table);
    }).pipe(Effect.withSpan("cire.seating.createTable"));
  },

  /**
   * Put a deleted table back, as `createTable` makes one but with its long
   * side's chairs and its place in the order, and seat its guests again, in
   * one batch, which D1 runs as one transaction. Each guest is seated only
   * while they are invited to the plan's event, their household is active
   * and they hold no seat in the plan; anyone else is left out and named in
   * `notReseated`. Charged the table and five a guest.
   */
  restoreTable(
    input: {
      weddingId: string;
      planId: string;
      name: string;
      capacity: number;
      seats: ReadonlyArray<{ guestId: string; seat: number | null }>;
    } & TableLayoutInput &
      TableRestoreInput,
  ): Effect.Effect<
    { table: SeatingTableDto; notReseated: string[] },
    SeatingPlanNotFound | SeatingTableLimit | SeatingLayoutBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, planId } = input;
      const charge = layoutCharge(weddingId);
      const landed = chargeLanded(db, charge);
      const id = `stb_${crypto.randomUUID()}`;
      const guestIds = input.seats.map((row) => row.guestId);
      const chairs = JSON.stringify(
        Object.fromEntries(input.seats.map((row) => [row.guestId, row.seat])),
      );
      const made = alias(seatingTables, "seat_back_table");
      const existing = alias(seatingAssignments, "seat_back_existing");
      const [, charged, created, reseated] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          chargeLayout(db, charge, {
            cost: TABLE_CREATE_COST + SEAT_ENTRY_COST * input.seats.length,
            outcome: chargeOutcome(
              charge,
              planHasRoom(db, weddingId, planId, 1),
              [[sql`NOT ${planExists(db, weddingId, planId)}`, "plan"]],
              "limit",
            ),
          }),
          insertTable(db, input, landed, id),
          db
            .insert(seatingAssignments)
            .select(
              db
                .select({
                  tableId: bound(id, seatingAssignments.tableId),
                  planId: bound(planId, seatingAssignments.planId),
                  eventId: guestEvents.eventId,
                  guestId: guestEvents.guestId,
                  createdAt: bound(Temporal.Now.instant(), seatingAssignments.createdAt),
                  seat: sql`json_extract(${chairs}, ${keyPath(sql`${guestEvents.guestId}`)})`.as(
                    "seat",
                  ),
                })
                .from(guestEvents)
                .where(
                  and(
                    inArray(guestEvents.guestId, jsonEachIn(guestIds)),
                    eq(guestEvents.eventId, eventOfPlan(db, weddingId, planId)),
                    activeGuestOfWedding(db, weddingId, guestEvents.guestId),
                    notExists(
                      db
                        .select({ one: sql`1` })
                        .from(existing)
                        .where(
                          and(
                            eq(existing.planId, planId),
                            eq(existing.guestId, guestEvents.guestId),
                          ),
                        ),
                    ),
                    exists(
                      db
                        .select({ one: sql`1` })
                        .from(made)
                        .where(and(eq(made.id, id), eq(made.planId, planId))),
                    ),
                    landed,
                  ),
                ),
            )
            .returning({ guestId: seatingAssignments.guestId }),
        ]),
      )) as [unknown, Array<{ token: string | null }>, TableRow[], Array<{ guestId: string }>];
      const outcome = yield* chargeResult(charge, charged);
      if (outcome === "plan") return yield* Effect.fail(new SeatingPlanNotFound());
      if (outcome === "limit") {
        metricSeatingWriteRefused("table_limit");
        return yield* Effect.fail(new SeatingTableLimit());
      }
      const table = created[0];
      if (!table) return yield* Effect.die(new Error("charged table restore wrote no row"));
      metricSeatingTableWrite("create");
      metricSeatingSeatWrites("seat", reseated.length);
      const back = new Set(reseated.map((row) => row.guestId));
      return {
        table: asTable(table),
        notReseated: guestIds.filter((guestId) => !back.has(guestId)),
      };
    }).pipe(
      Effect.withSpan("cire.seating.restoreTable", {
        attributes: { seats: input.seats.length },
      }),
    );
  },

  /**
   * Make several tables in one plan at once, in the order given, each as
   * `createTable` makes one: one INSERT over the list, only while the plan has
   * room for all of them, so a list that does not fit is refused whole.
   */
  createTables(input: {
    weddingId: string;
    planId: string;
    tables: readonly TableSpec[];
  }): Effect.Effect<
    SeatingTableDto[],
    SeatingPlanNotFound | SeatingTableLimit | SeatingLayoutBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, planId } = input;
      const charge = layoutCharge(weddingId);
      const now = Temporal.Now.instant();
      const rows = input.tables.map(specRow);
      const specs = JSON.stringify(rows);
      const field = (name: string) => sql`json_extract(lay_new.value, ${`$.${name}`})`;
      const sortBase = alias(seatingTables, "seat_bulk_peers");
      const home = alias(seatingPlans, "seat_bulk_plan");
      const [, charged, created] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          chargeLayout(db, charge, {
            cost: INDEXED_ROW_COST * rows.length + BUDGET_ROW_COST,
            outcome: chargeOutcome(
              charge,
              planHasRoom(db, weddingId, planId, rows.length),
              [[sql`NOT ${planExists(db, weddingId, planId)}`, "plan"]],
              "limit",
            ),
          }),
          db
            .insert(seatingTables)
            .select(
              db
                .select({
                  id: sql`${field("id")}`.as("id"),
                  weddingId: bound(weddingId, seatingTables.weddingId),
                  eventId: sql`(${db
                    .select({ eventId: home.eventId })
                    .from(home)
                    .where(and(eq(home.id, planId), eq(home.weddingId, weddingId)))})`.as(
                    "event_id",
                  ),
                  planId: bound(planId, seatingTables.planId),
                  name: sql`${field("name")}`.as("name"),
                  capacity: sql`${field("capacity")}`.as("capacity"),
                  sortOrder: sql`coalesce((${db
                    .select({ last: max(sortBase.sortOrder) })
                    .from(sortBase)
                    .where(eq(sortBase.planId, planId))}), -1) + 1 + lay_new.key`.as("sort_order"),
                  kind: sql`${field("kind")}`.as("kind"),
                  xCm: sql`${field("x")}`.as("x_cm"),
                  yCm: sql`${field("y")}`.as("y_cm"),
                  rotation: sql`${field("r")}`.as("rotation"),
                  seatsA: sql`${field("a")}`.as("seats_a"),
                  createdAt: bound(now, seatingTables.createdAt),
                  updatedAt: bound(now, seatingTables.updatedAt),
                })
                .from(sql`json_each(${specs}) AS lay_new`)
                .where(
                  and(planHasRoom(db, weddingId, planId, rows.length), chargeLanded(db, charge)),
                ),
            )
            .returning(tableColumns),
        ]),
      )) as [unknown, Array<{ token: string | null }>, TableRow[]];
      const outcome = yield* chargeResult(charge, charged);
      if (outcome === "plan") return yield* Effect.fail(new SeatingPlanNotFound());
      if (outcome === "limit") {
        metricSeatingWriteRefused("table_limit");
        return yield* Effect.fail(new SeatingTableLimit());
      }
      if (created.length !== rows.length) {
        return yield* Effect.die(new Error("charged bulk table create wrote a short list"));
      }
      const byId = new Map(created.map((row) => [row.id, row]));
      metricSeatingTableWrites("create", created.length);
      return rows.map((row) => asTable(byId.get(row.id)!));
    }).pipe(
      Effect.withSpan("cire.seating.createTables", {
        attributes: { tables: input.tables.length },
      }),
    );
  },

  /**
   * Rename a table or change its capacity. A capacity left as it is changes
   * no chair. A new capacity renumbers the table's chairs (see `renumber`):
   * it reads the table and its guests, works out every chair, and writes them
   * in one batch, which D1 runs as one transaction. The batch's first
   * statement writes the table only where its capacity, shape, split and
   * every guest's chair are still what was read, and stamps a random token;
   * each later statement runs only where that token is stamped, so a table
   * that changed in between writes nothing and answers `SeatingChanged`.
   *
   * A capacity below the guests at the table unseats some. Without `unseat`
   * that is refused, naming who would go; with it, the list must be exactly
   * them.
   *
   * Charged to the wedding's layout budget: one for a read with nothing to
   * change, two for the first batch of a rename or a capacity change, and a
   * capacity change's renumber again, five a guest at the table, before it
   * writes.
   */
  updateTable(input: {
    weddingId: string;
    tableId: string;
    name?: string;
    capacity?: number;
    unseat?: readonly string[];
  }): Effect.Effect<
    TableUpdateDto,
    SeatingTableNotFound | SeatingCapacityBelowSeated | SeatingChanged | SeatingLayoutBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const ofWedding = and(
        eq(seatingTables.id, input.tableId),
        eq(seatingTables.weddingId, input.weddingId),
      );
      const now = Temporal.Now.instant();
      const charge = layoutCharge(input.weddingId);
      const landed = chargeLanded(db, charge);
      const here = alias(seatingTables, "seat_table_edit");
      const firstCharge = (cost: number) =>
        chargeLayout(db, charge, {
          cost,
          outcome: chargeOutcome(
            charge,
            exists(
              db
                .select({ one: sql`1` })
                .from(here)
                .where(and(eq(here.id, input.tableId), eq(here.weddingId, input.weddingId))),
            ),
            [],
            "gone",
          ),
        });
      const found = (charged: Array<{ token: string | null }>) =>
        chargeResult(charge, charged).pipe(
          Effect.flatMap((outcome) =>
            outcome === "ok" ? Effect.void : Effect.fail(new SeatingTableNotFound()),
          ),
        );
      if (input.name === undefined && input.capacity === undefined) {
        const [, charged, rows] = (yield* dbQuery(() =>
          commitBatchResults(db, [
            clearEarlierDays(db, charge),
            firstCharge(BUDGET_ROW_COST),
            db.select(tableColumns).from(seatingTables).where(ofWedding),
          ]),
        )) as [unknown, Array<{ token: string | null }>, TableRow[]];
        yield* found(charged);
        const row = rows[0];
        if (!row) return yield* Effect.die(new Error("charged table read found no row"));
        return { table: asTable(row) };
      }
      const named: Partial<typeof seatingTables.$inferInsert> = {
        updatedAt: now,
        name: input.name,
      };
      const rename = (where: SQL | undefined) =>
        db.update(seatingTables).set(named).where(where).returning(tableColumns);
      if (input.capacity === undefined) {
        const [, charged, renamedRows] = (yield* dbQuery(() =>
          commitBatchResults(db, [
            clearEarlierDays(db, charge),
            firstCharge(TABLE_RENAME_COST),
            rename(and(ofWedding, landed)),
          ]),
        )) as [unknown, Array<{ token: string | null }>, TableRow[]];
        yield* found(charged);
        const updated = renamedRows[0];
        if (!updated) return yield* Effect.die(new Error("charged table rename wrote no row"));
        metricSeatingTableWrite("update");
        return { table: asTable(updated) };
      }
      const capacity = input.capacity;

      const sameCapacity = and(ofWedding, eq(seatingTables.capacity, capacity), landed);
      const changing = alias(seatingTables, "seat_changing");
      const [, charged, renamed, tableRows, seatRows] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          firstCharge(TABLE_RENAME_COST),
          rename(sameCapacity),
          db
            .select({
              capacity: seatingTables.capacity,
              kind: seatingTables.kind,
              seatsA: seatingTables.seatsA,
            })
            .from(seatingTables)
            .where(ofWedding),
          db
            .select({ guestId: seatingAssignments.guestId, seat: seatingAssignments.seat })
            .from(seatingAssignments)
            .where(
              and(
                eq(seatingAssignments.tableId, input.tableId),
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(changing)
                    .where(and(eq(changing.id, input.tableId), ne(changing.capacity, capacity))),
                ),
              ),
            ),
        ]),
      )) as [
        unknown,
        Array<{ token: string | null }>,
        TableRow[],
        Array<{ capacity: number; kind: string; seatsA: number | null }>,
        SeatRow[],
      ];
      yield* found(charged);
      const sameRow = renamed[0];
      if (sameRow) {
        metricSeatingTableWrite("update");
        return { table: asTable(sameRow) };
      }
      const read = tableRows[0];
      if (!read) return yield* Effect.fail(new SeatingTableNotFound());

      const plan = renumber(read, seatRows, capacity);
      if (plan.unseated.length > 0 && input.unseat === undefined) {
        metricSeatingWriteRefused("capacity_below_seated");
        return yield* Effect.fail(new SeatingCapacityBelowSeated({ wouldUnseat: plan.unseated }));
      }
      const asked = new Set(input.unseat ?? []);
      if (
        asked.size !== plan.unseated.length ||
        plan.unseated.some((guestId) => !asked.has(guestId))
      ) {
        metricSeatingWriteRefused("seating_changed");
        return yield* Effect.fail(new SeatingChanged());
      }

      const before = new Map(seatRows.map((row) => [row.guestId, row.seat]));
      const moving = plan.seats.filter((row) => before.get(row.guestId) !== row.seat);
      const chairMap = JSON.stringify(
        Object.fromEntries(moving.map((row) => [row.guestId, row.seat])),
      );
      const snapshot = JSON.stringify(seatRows.map((row) => [row.guestId, row.seat]));
      const renumberCharge = layoutCharge(input.weddingId);
      const token = crypto.randomUUID();
      const renumbered: Partial<typeof seatingTables.$inferInsert> = {
        ...named,
        capacity,
        renumberToken: token,
        seatsA: plan.seatsA,
      };
      const snap = alias(seatingAssignments, "seat_snap");
      const gate = alias(seatingTables, "seat_gate");
      const stamped = exists(
        db
          .select({ one: sql`1` })
          .from(gate)
          .where(and(eq(gate.id, input.tableId), eq(gate.renumberToken, token))),
      );
      const atTable = eq(seatingAssignments.tableId, input.tableId);
      const movingIds = moving.map((row) => row.guestId);
      const statements = [
        chargeLayout(db, renumberCharge, {
          cost: SEAT_ENTRY_COST * seatRows.length,
          outcome: sql`${renumberCharge.token}`,
        }),
        db
          .update(seatingTables)
          .set(renumbered)
          .where(
            and(
              ofWedding,
              chargeLanded(db, renumberCharge),
              eq(seatingTables.capacity, read.capacity),
              eq(seatingTables.kind, read.kind),
              sql`${outerColumn(seatingTables.seatsA)} IS ${read.seatsA}`,
              sql`${db
                .select({ n: count() })
                .from(snap)
                .where(eq(snap.tableId, input.tableId))} = ${seatRows.length}`,
              notExists(
                db
                  .select({ one: sql`1` })
                  .from(snap)
                  .where(
                    and(
                      eq(snap.tableId, input.tableId),
                      sql`NOT EXISTS (SELECT 1 FROM json_each(${snapshot}) AS was_chair WHERE json_extract(was_chair.value, '$[0]') = ${snap.guestId} AND json_extract(was_chair.value, '$[1]') IS ${snap.seat})`,
                    ),
                  ),
              ),
            ),
          )
          .returning(tableColumns),
        ...(plan.unseated.length === 0
          ? []
          : [
              db
                .delete(seatingAssignments)
                .where(
                  and(
                    atTable,
                    inArray(seatingAssignments.guestId, jsonEachIn(plan.unseated)),
                    stamped,
                  ),
                ),
            ]),
        ...(movingIds.length === 0
          ? []
          : [
              db
                .update(seatingAssignments)
                .set({ seat: null })
                .where(
                  and(atTable, inArray(seatingAssignments.guestId, jsonEachIn(movingIds)), stamped),
                ),
              db
                .update(seatingAssignments)
                .set({
                  seat: sql`json_extract(${chairMap}, ${keyPath(outerColumn(seatingAssignments.guestId))})`,
                })
                .where(
                  and(atTable, inArray(seatingAssignments.guestId, jsonEachIn(movingIds)), stamped),
                ),
            ]),
      ];
      const [renumberCharged, updated] = (yield* dbQuery(() =>
        commitBatchResults(db, [...statements]),
      )) as [Array<{ token: string | null }>, TableRow[], ...unknown[]];
      yield* chargeResult(renumberCharge, renumberCharged);
      const table = updated[0];
      if (!table) {
        const [still] = yield* dbQuery(() =>
          db.select({ id: seatingTables.id }).from(seatingTables).where(ofWedding).all(),
        );
        if (!still) return yield* Effect.fail(new SeatingTableNotFound());
        metricSeatingWriteRefused("seating_changed");
        return yield* Effect.fail(new SeatingChanged());
      }
      metricSeatingTableWrite("renumber");
      for (const _ of plan.unseated) metricSeatingSeatWrite("unseat");
      return { table: asTable(table), seats: plan.seats, unseated: plan.unseated };
    }).pipe(Effect.withSpan("cire.seating.updateTable"));
  },

  /** Delete a table. Its guests become unseated in its plan: their seats
   *  cascade with it. With `ifEmpty`, only a table nobody sits at; with
   *  `expect`, only while exactly those guests sit there, each at that chair
   *  (`null` matching no chair or one past the capacity). Charged to the
   *  wedding's layout budget, with each cascaded seat. */
  removeTable(
    weddingId: string,
    tableId: string,
    options: {
      ifEmpty?: boolean;
      expect?: ReadonlyArray<{ guestId: string; seat: number | null }>;
    } = {},
  ): Effect.Effect<
    void,
    SeatingTableNotFound | SeatingTableNotEmpty | SeatingChanged | SeatingLayoutBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const charge = layoutCharge(weddingId);
      const ofWedding = and(eq(seatingTables.id, tableId), eq(seatingTables.weddingId, weddingId));
      const here = alias(seatingTables, "seat_table_here");
      const tableHere = exists(
        db
          .select({ one: sql`1` })
          .from(here)
          .where(and(eq(here.id, tableId), eq(here.weddingId, weddingId))),
      );
      const seated = alias(seatingAssignments, "seat_sitting");
      const empty = notExists(
        db
          .select({ one: sql`1` })
          .from(seated)
          .where(eq(seated.tableId, tableId)),
      );
      const named = options.expect;
      const asNamed =
        named === undefined
          ? undefined
          : sql`(SELECT count(*) FROM ${seatingAssignments} AS seat_named WHERE seat_named.table_id = ${tableId}) = ${named.length} AND NOT EXISTS (SELECT 1 FROM ${seatingAssignments} AS seat_named_row JOIN ${seatingTables} AS seat_named_cap ON seat_named_cap.id = seat_named_row.table_id WHERE seat_named_row.table_id = ${tableId} AND NOT EXISTS (SELECT 1 FROM json_each(${JSON.stringify(named.map((row) => ({ g: row.guestId, s: row.seat })))}) AS bat_named WHERE json_extract(bat_named.value, '$.g') = seat_named_row.guest_id AND CASE WHEN json_extract(bat_named.value, '$.s') IS NULL THEN seat_named_row.seat IS NULL OR seat_named_row.seat >= seat_named_cap.capacity ELSE seat_named_row.seat = json_extract(bat_named.value, '$.s') END))`;
      const cascaded = alias(seatingAssignments, "seat_cascaded");
      const seats = sql`CASE WHEN ${tableHere} THEN ${INDEXED_ROW_COST} * (${db
        .select({ n: count() })
        .from(cascaded)
        .where(eq(cascaded.tableId, tableId))}) ELSE 0 END`;
      const [, charged, removed] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          chargeLayout(db, charge, {
            cost: INDEXED_ROW_COST + BUDGET_ROW_COST,
            extra: options.ifEmpty ? undefined : seats,
            outcome: chargeOutcome(
              charge,
              options.ifEmpty
                ? and(tableHere, empty)!
                : asNamed
                  ? and(tableHere, asNamed)!
                  : tableHere,
              [[sql`NOT ${tableHere}`, "gone"]],
              asNamed ? "changed" : "busy",
            ),
          }),
          db
            .delete(seatingTables)
            .where(and(ofWedding, chargeLanded(db, charge)))
            .returning({ id: seatingTables.id }),
        ]),
      )) as [unknown, Array<{ token: string | null }>, Array<{ id: string }>];
      const outcome = yield* chargeResult(charge, charged);
      if (outcome === "gone") return yield* Effect.fail(new SeatingTableNotFound());
      if (outcome === "busy") {
        metricSeatingWriteRefused("table_not_empty");
        return yield* Effect.fail(new SeatingTableNotEmpty());
      }
      if (outcome === "changed") {
        metricSeatingWriteRefused("seating_changed");
        return yield* Effect.fail(new SeatingChanged());
      }
      if (removed.length === 0) {
        return yield* Effect.die(new Error("charged table delete removed no row"));
      }
      metricSeatingTableWrite("remove");
    }).pipe(Effect.withSpan("cire.seating.removeTable"));
  },

  /**
   * Delete the empty tables among `tableIds` in one plan, in one statement
   * that also checks nobody sits at each. Answers which went and which stay
   * because someone sits there; an id in neither is not a table of this plan.
   * Charged to the wedding's layout budget for every id named.
   */
  removeTables(input: {
    weddingId: string;
    planId: string;
    tableIds: readonly string[];
  }): Effect.Effect<
    { removed: string[]; kept: string[] },
    SeatingPlanNotFound | SeatingLayoutBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, planId, tableIds } = input;
      const charge = layoutCharge(weddingId);
      const landed = chargeLanded(db, charge);
      const inPlan = and(
        inArray(seatingTables.id, jsonEachIn(tableIds)),
        eq(seatingTables.planId, planId),
        eq(seatingTables.weddingId, weddingId),
      );
      const seated = alias(seatingAssignments, "seat_sitting");
      const [, charged, removed, kept] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          chargeLayout(db, charge, {
            cost: INDEXED_ROW_COST * tableIds.length + BUDGET_ROW_COST,
            outcome: chargeOutcome(charge, planExists(db, weddingId, planId), [], "plan"),
          }),
          db
            .delete(seatingTables)
            .where(
              and(
                inPlan,
                notExists(
                  db
                    .select({ one: sql`1` })
                    .from(seated)
                    .where(eq(seated.tableId, outerColumn(seatingTables.id))),
                ),
                landed,
              ),
            )
            .returning({ id: seatingTables.id }),
          db.select({ id: seatingTables.id }).from(seatingTables).where(and(inPlan, landed)),
        ]),
      )) as [
        unknown,
        Array<{ token: string | null }>,
        Array<{ id: string }>,
        Array<{ id: string }>,
      ];
      const outcome = yield* chargeResult(charge, charged);
      if (outcome !== "ok") return yield* Effect.fail(new SeatingPlanNotFound());
      const gone = new Set(removed.map((row) => row.id));
      const stay = new Set(kept.map((row) => row.id));
      metricSeatingTableWrites("remove", gone.size);
      if (stay.size > 0) metricSeatingWriteRefused("table_not_empty");
      return {
        removed: tableIds.filter((id) => gone.has(id)),
        kept: tableIds.filter((id) => stay.has(id)),
      };
    }).pipe(
      Effect.withSpan("cire.seating.removeTables", {
        attributes: { tables: input.tableIds.length },
      }),
    );
  },

  /**
   * Give the plan's tables the order of `orderedIds`. One statement, so the
   * order lands whole or not at all: each table reads its new place from one
   * bound JSON object keyed by id, and only a table whose place changed is
   * written, so a keyboard step writes the two tables it swaps. An id that is
   * not a table in this plan of this wedding matches no row. Charged to the
   * wedding's layout budget, one a table named and one for the count, and
   * written only where that charge landed.
   */
  reorderTables(
    weddingId: string,
    planId: string | SQLWrapper,
    orderedIds: readonly string[],
  ): Effect.Effect<void, SeatingLayoutBudget, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const charge = layoutCharge(weddingId);
      const places = JSON.stringify(
        Object.fromEntries(orderedIds.map((id, place) => [id, place] as const)),
      );
      const path = keyPath(outerColumn(seatingTables.id));
      const place = sql`json_extract(${places}, ${path})`;
      const [, charged] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          chargeLayout(db, charge, {
            cost: orderedIds.length + BUDGET_ROW_COST,
            outcome: sql`${charge.token}`,
          }),
          db
            .update(seatingTables)
            .set({ sortOrder: place, updatedAt: Temporal.Now.instant() })
            .where(
              and(
                eq(seatingTables.planId, planId),
                eq(seatingTables.weddingId, weddingId),
                sql`json_type(${places}, ${path}) IS NOT NULL`,
                sql`${seatingTables.sortOrder} IS NOT ${place}`,
                chargeLanded(db, charge),
              ),
            ),
        ]),
      )) as [unknown, Array<{ token: string | null }>, unknown];
      yield* chargeResult(charge, charged);
      if (orderedIds.length > 0) metricSeatingTableWrite("reorder");
    }).pipe(
      Effect.withSpan("cire.seating.reorderTables", {
        attributes: { tables: orderedIds.length },
      }),
    );
  },

  /**
   * Put a guest at a table of the plan, move them to another, change their
   * chair, or (with `tableId: null`) clear their seat in the plan. No other
   * plan changes.
   *
   * `seat` names the chair. Without it a guest new to the table takes its
   * lowest free chair, and a guest already there keeps theirs, or takes the
   * lowest free one when they hold none.
   *
   * A seat or a move is one batch — one transaction on D1 — of three
   * statements: a conditional UPDATE that moves an existing seat or changes
   * its chair, a conditional INSERT that seats a guest with none, and the seat
   * after. Each write carries every rule in its own WHERE (the table is this
   * plan's, it has room for a guest new to it, the chair is in range and no
   * other guest holds it, the household is active; a new seat also needs the
   * guest invited to the plan's event, which a guest who already holds one in
   * the plan is), so a refused write changes nothing and the guest keeps the
   * seat they had. Only the refusal path reads again, to say why.
   *
   * `planId` may be the subquery `planInUseOf`, so the event's own address
   * seats in its plan in use in the same batch; with no such plan it reads as
   * a plan not found.
   *
   * Charged to the wedding's layout budget first, landed or refused; past the
   * day's ceiling it writes nothing and answers `SeatingLayoutBudget` before
   * any other refusal.
   */
  seat(input: {
    weddingId: string;
    planId: PlanRef;
    guestId: string;
    tableId: string | null;
    seat?: number;
  }): Effect.Effect<
    SeatDto,
    | SeatingPlanNotFound
    | SeatingTableNotFound
    | SeatingGuestNotFound
    | SeatingHouseholdWithdrawn
    | SeatingTableFull
    | SeatingChairTaken
    | SeatingSeatOutOfRange
    | SeatingLayoutBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, planId, guestId, tableId } = input;
      const charge = layoutCharge(weddingId);
      const landed = chargeLanded(db, charge);
      const charging = [
        clearEarlierDays(db, charge),
        chargeLayout(db, charge, { cost: SEAT_COST, outcome: sql`${charge.token}` }),
      ] as const;

      if (tableId === null) {
        const [, charged, planRows, removed] = (yield* dbQuery(() =>
          commitBatchResults(db, [
            ...charging,
            planOfWedding(db, weddingId, planId),
            db
              .delete(seatingAssignments)
              .where(and(seatInPlan(db, weddingId, planId, guestId), landed))
              .returning({ tableId: seatingAssignments.tableId }),
          ]),
        )) as [unknown, Array<{ token: string | null }>, unknown[], Array<{ tableId: string }>];
        yield* chargeResult(charge, charged);
        if (planRows.length === 0) return yield* Effect.fail(new SeatingPlanNotFound());
        if (removed.length > 0) metricSeatingSeatWrite("unseat");
        return { guestId, tableId: null, seat: null };
      }

      const now = Temporal.Now.instant();
      const existing = alias(seatingAssignments, "seat_existing");
      const capacity = capacityOf(db, tableId);
      const currentSeat = outerColumn(seatingAssignments.seat);
      const chosen = input.seat;
      const chair = chosen === undefined ? nextFreeChair(tableId, guestId) : sql`${chosen}`;
      const chairFits =
        chosen === undefined
          ? sql`${chair} IS NOT NULL`
          : and(
              sql`${chosen} < (${capacity})`,
              not(chairHeldByAnother(db, tableId, guestId, chair)),
            );
      const changesChair =
        chosen === undefined
          ? sql`(${currentSeat} IS NULL OR ${currentSeat} >= (${capacity}))`
          : sql`${currentSeat} IS NOT ${chosen}`;
      const [, charged, ...results] = yield* dbQuery(() =>
        commitBatchResults(db, [
          ...charging,
          db
            .select({ tableId: seatingAssignments.tableId })
            .from(seatingAssignments)
            .where(seatInPlan(db, weddingId, planId, guestId)),
          db
            .update(seatingAssignments)
            .set({ tableId, seat: chair })
            .where(
              and(
                eq(seatingAssignments.planId, planId),
                eq(seatingAssignments.guestId, guestId),
                or(
                  and(ne(seatingAssignments.tableId, tableId), roomAt(db, tableId)),
                  and(eq(seatingAssignments.tableId, tableId), changesChair),
                ),
                chairFits,
                tableInPlan(db, weddingId, planId, tableId),
                activeGuestOfWedding(db, weddingId, guestId),
                landed,
              ),
            )
            .returning({ tableId: seatingAssignments.tableId }),
          db
            .insert(seatingAssignments)
            .select(
              db
                .select({
                  tableId: bound(tableId, seatingAssignments.tableId),
                  planId:
                    typeof planId === "string"
                      ? bound(planId, seatingAssignments.planId)
                      : sql`${planId}`.as("plan_id"),
                  eventId: guestEvents.eventId,
                  guestId: guestEvents.guestId,
                  createdAt: bound(now, seatingAssignments.createdAt),
                  seat: sql`${chair}`.as("seat"),
                })
                .from(guestEvents)
                .where(
                  and(
                    eq(guestEvents.guestId, guestId),
                    eq(guestEvents.eventId, eventOfPlan(db, weddingId, planId)),
                    activeGuestOfWedding(db, weddingId, guestId),
                    tableInPlan(db, weddingId, planId, tableId),
                    roomAt(db, tableId),
                    chairFits,
                    notExists(
                      db
                        .select({ one: sql`1` })
                        .from(existing)
                        .where(and(eq(existing.planId, planId), eq(existing.guestId, guestId))),
                    ),
                    landed,
                  ),
                ),
            )
            .onConflictDoNothing()
            .returning({ tableId: seatingAssignments.tableId }),
          db
            .select({
              tableId: seatingAssignments.tableId,
              seat: seatingAssignments.seat,
              capacity: sql<number>`(${capacity})`,
            })
            .from(seatingAssignments)
            .where(seatInPlan(db, weddingId, planId, guestId)),
        ]),
      );
      yield* chargeResult(charge, charged as Array<{ token: string | null }>);
      const from = (results[0] as Array<{ tableId: string }>)[0]?.tableId;
      const changed = (results[1] as unknown[]).length > 0;
      const seated = (results[2] as unknown[]).length > 0;
      const after = (
        results[3] as Array<{ tableId: string; seat: number | null; capacity: number }>
      )[0];
      const sat =
        after !== undefined &&
        after.tableId === tableId &&
        after.seat !== null &&
        after.seat < after.capacity &&
        (input.seat === undefined || after.seat === input.seat);
      if (!sat) {
        return yield* diagnoseSeat(db, { weddingId, planId, guestId, tableId, seat: input.seat });
      }
      if (seated) metricSeatingSeatWrite("seat");
      else if (changed) metricSeatingSeatWrite(from === tableId ? "chair" : "move");
      return { guestId, tableId, seat: after.seat };
    }).pipe(Effect.withSpan("cire.seating.seat"));
  },

  /**
   * Add a table to the event's plan in use, making that plan, "Plan 1", when
   * the event has none. One batch, which D1 runs as one transaction: the plan
   * written only where the event is this wedding's and has no plan in use (the
   * partial unique index refuses a second, and the conflict is ignored) and
   * the wedding's layout budget has room, then the charge against that budget,
   * which also says why a refused add was refused, then the table, as
   * `createTable` writes it, into the plan in use read inside its own INSERT.
   */
  createTableAtEvent(
    input: {
      weddingId: string;
      eventId: string;
      name: string;
      capacity: number;
    } & TableLayoutInput,
  ): Effect.Effect<
    SeatingTableDto,
    SeatingEventNotFound | SeatingTableLimit | SeatingLayoutBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, eventId } = input;
      const now = Temporal.Now.instant();
      const inUse = alias(seatingPlans, "plan_in_use");
      const charge = layoutCharge(weddingId);
      const cost = INDEXED_ROW_COST + BUDGET_ROW_COST;
      const planInUse = planInUseOf(db, weddingId, eventId);
      const [, made, charged, created] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          db
            .insert(seatingPlans)
            .select(
              db
                .select({
                  id: bound(`spl_${crypto.randomUUID()}`, seatingPlans.id),
                  weddingId: events.weddingId,
                  eventId: events.id,
                  name: bound("Plan 1", seatingPlans.name),
                  selected: bound(true, seatingPlans.selected),
                  createdAt: bound(now, seatingPlans.createdAt),
                  updatedAt: bound(now, seatingPlans.updatedAt),
                })
                .from(events)
                .where(
                  and(
                    eq(events.id, eventId),
                    eq(events.weddingId, weddingId),
                    notExists(
                      db
                        .select({ one: sql`1` })
                        .from(inUse)
                        .where(and(eq(inUse.eventId, eventId), eq(inUse.selected, true))),
                    ),
                    budgetHolds(db, charge, cost),
                  ),
                ),
            )
            .onConflictDoNothing()
            .returning({ id: seatingPlans.id }),
          chargeLayout(db, charge, {
            cost,
            outcome: chargeOutcome(
              charge,
              planHasRoom(db, weddingId, planInUse, 1),
              [[sql`NOT ${planExists(db, weddingId, planInUse)}`, "event"]],
              "limit",
            ),
          }),
          insertTable(db, { ...input, planId: planInUse }, chargeLanded(db, charge)),
        ]),
      )) as [unknown, unknown[], Array<{ token: string | null }>, TableRow[]];
      if (made.length > 0) metricSeatingPlanWrite("create");
      const outcome = yield* chargeResult(charge, charged);
      if (outcome === "event") return yield* Effect.fail(new SeatingEventNotFound());
      if (outcome === "limit") {
        metricSeatingWriteRefused("table_limit");
        return yield* Effect.fail(new SeatingTableLimit());
      }
      const table = created[0];
      if (!table) return yield* Effect.die(new Error("charged table create wrote no row"));
      metricSeatingTableWrite("create");
      return asTable(table);
    }).pipe(Effect.withSpan("cire.seating.createTableAtEvent"));
  },

  /** `reorderTables` on the event's plan in use; nothing for an event that is
   *  not this wedding's or has no plan. */
  reorderTablesAtEvent(
    weddingId: string,
    eventId: string,
    orderedIds: readonly string[],
  ): Effect.Effect<void, SeatingLayoutBudget, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      yield* seatingService.reorderTables(
        weddingId,
        planInUseOf(db, weddingId, eventId),
        orderedIds,
      );
    });
  },

  /** `seat` in the event's plan in use, read inside the seat's own batch. An
   *  event with no plan seats nobody: clearing a seat there is a no-op, and a
   *  table is not found. Only a refusal reads again, to say why. */
  seatAtEvent(input: {
    weddingId: string;
    eventId: string;
    guestId: string;
    tableId: string | null;
    seat?: number;
  }): Effect.Effect<
    SeatDto,
    | SeatingEventNotFound
    | SeatingTableNotFound
    | SeatingGuestNotFound
    | SeatingHouseholdWithdrawn
    | SeatingTableFull
    | SeatingChairTaken
    | SeatingSeatOutOfRange
    | SeatingLayoutBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, eventId, guestId, tableId } = input;
      return yield* seatingService
        .seat({
          weddingId,
          planId: planInUseOf(db, weddingId, eventId),
          guestId,
          tableId,
          seat: input.seat,
        })
        .pipe(
          Effect.catchTag("SeatingPlanNotFound", () =>
            Effect.gen(function* () {
              const [event] = yield* dbQuery(() => eventOfWedding(db, weddingId, eventId).all());
              if (!event) return yield* Effect.fail(new SeatingEventNotFound());
              if (tableId === null) return { guestId, tableId: null, seat: null };
              return yield* Effect.fail(new SeatingTableNotFound());
            }),
          ),
        );
    }).pipe(Effect.withSpan("cire.seating.seatAtEvent"));
  },
};

type PlanCount = { planId: string | null; n: number };

/** What a guest-list change would take off the seating plans. */
interface SeatingLoss {
  /** Seats, counted in every plan: a guest seated in two plans is two. */
  seats: number;
  /** Tables, counted in every plan. */
  tables: number;
  /** How many plans lose a seat or a table. */
  plans: number;
}

/**
 * How many seats and tables a change to the guest list or the schedule would
 * remove, in every plan: the seats of removed guests, of removed (guest,
 * event) invitations and of removed events, and the removed events' tables.
 * One batch of two reads, each counted by plan, only when the change removes
 * one of the three; a plan losing both is one plan. Every list
 * rides as one bound `json_each` parameter, so a change of any size stays
 * inside D1's 100-parameter limit; a pair is `guest_id` and `event_id` joined
 * by the unit separator, which no id contains.
 */
export function seatingLoss(
  weddingId: string,
  removed: {
    guestIds: readonly string[];
    eventIds: readonly string[];
    links: readonly { guestId: string; eventId: string }[];
  },
): Effect.Effect<SeatingLoss, never, DbService> {
  return Effect.gen(function* () {
    if (
      removed.guestIds.length === 0 &&
      removed.eventIds.length === 0 &&
      removed.links.length === 0
    ) {
      return { seats: 0, tables: 0, plans: 0 };
    }
    const db = yield* DbService;
    const pairs = removed.links.map((link) => `${link.guestId}\u001f${link.eventId}`);
    const weddingEvents = () =>
      db.select({ id: events.id }).from(events).where(eq(events.weddingId, weddingId));
    const lostSeat = and(
      inArray(seatingAssignments.eventId, weddingEvents()),
      or(
        inArray(seatingAssignments.guestId, jsonEachIn(removed.guestIds)),
        inArray(seatingAssignments.eventId, jsonEachIn(removed.eventIds)),
        inArray(
          sql`${seatingAssignments.guestId} || char(31) || ${seatingAssignments.eventId}`,
          jsonEachIn(pairs),
        ),
      ),
    );
    const lostTable = and(
      inArray(seatingTables.eventId, jsonEachIn(removed.eventIds)),
      eq(seatingTables.weddingId, weddingId),
    );
    const [seatsByPlan, tablesByPlan] = (yield* dbQuery(() =>
      commitBatchResults(db, [
        db
          .select({ planId: seatingAssignments.planId, n: count() })
          .from(seatingAssignments)
          .where(lostSeat)
          .groupBy(seatingAssignments.planId),
        db
          .select({ planId: seatingTables.planId, n: count() })
          .from(seatingTables)
          .where(lostTable)
          .groupBy(seatingTables.planId),
      ]),
    )) as [PlanCount[], PlanCount[]];
    const sum = (rows: PlanCount[]) => rows.reduce((total, row) => total + Number(row.n), 0);
    return {
      seats: sum(seatsByPlan),
      tables: sum(tablesByPlan),
      plans: new Set([...seatsByPlan, ...tablesByPlan].map((row) => row.planId)).size,
    };
  }).pipe(Effect.withSpan("cire.seating.loss"));
}

/** The preview's warning for a change that takes seats or tables off the
 *  seating plans, or `null` when it takes neither. A revert restores guests
 *  and events from a before-image that holds no seating, so the loss is final. */
export function seatingLossWarning(loss: SeatingLoss): string | null {
  const parts: string[] = [];
  if (loss.seats > 0) parts.push(`clears ${loss.seats} ${loss.seats === 1 ? "seat" : "seats"}`);
  if (loss.tables > 0) {
    parts.push(`removes ${loss.tables} ${loss.tables === 1 ? "table" : "tables"}`);
  }
  if (parts.length === 0) return null;
  const from = loss.plans > 1 ? `${loss.plans} seating plans` : "the seating chart";
  return `This change ${parts.join(" and ")} from ${from}. Reverting it does not bring them back.`;
}
