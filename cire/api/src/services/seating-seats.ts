import {
  families,
  guestEvents,
  guests,
  seatingAssignments,
  seatingPlans,
  seatingTables,
} from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, eq, inArray, not, type SQL, sql } from "drizzle-orm";
import { Effect } from "effect";

import { bound, commitBatchResults, DbService, dbQuery, outerColumn } from "../db";
import { metricSeatingSeatWrites, metricSeatingWriteRefused } from "../metrics";
import type { SeatMove } from "../schemas/seating";
import {
  keyPath,
  type SeatDto,
  SeatingChairTaken,
  SeatingChanged,
  SeatingGuestNotFound,
  SeatingHouseholdWithdrawn,
  SeatingPlanNotFound,
  SeatingSeatOutOfRange,
  SeatingTableFull,
  SeatingTableNotFound,
} from "./seating";
import {
  BUDGET_ROW_COST,
  chargeLanded,
  chargeLayout,
  chargeResult,
  clearEarlierDays,
  type LayoutCharge,
  layoutCharge,
  SEAT_ENTRY_COST,
  type SeatingLayoutBudget,
} from "./seating-budget";

type Refusal =
  | SeatingPlanNotFound
  | SeatingTableNotFound
  | SeatingGuestNotFound
  | SeatingHouseholdWithdrawn
  | SeatingSeatOutOfRange
  | SeatingTableFull
  | SeatingChairTaken
  | SeatingChanged;

interface Scope {
  weddingId: string;
  planId: string;
  moves: string;
}

const entry = (alias: string, key: "t" | "s" | "wt" | "ws") =>
  sql.raw(`json_extract(${alias}.value, '$.${key}')`);

function standsAt(scope: Scope, table: SQL, seat: SQL): SQL {
  return sql`CASE WHEN ${table} IS NULL THEN NOT EXISTS (SELECT 1 FROM ${seatingAssignments} AS seat_bat_none WHERE seat_bat_none.plan_id = ${scope.planId} AND seat_bat_none.guest_id = bat_j.key) ELSE EXISTS (SELECT 1 FROM ${seatingAssignments} AS seat_bat_at JOIN ${seatingTables} AS seat_bat_at_table ON seat_bat_at_table.id = seat_bat_at.table_id WHERE seat_bat_at.plan_id = ${scope.planId} AND seat_bat_at.guest_id = bat_j.key AND seat_bat_at.table_id = ${table} AND CASE WHEN ${seat} IS NULL THEN seat_bat_at.seat IS NULL OR seat_bat_at.seat >= seat_bat_at_table.capacity ELSE seat_bat_at.seat = ${seat} END) END`;
}

function refusals(scope: Scope): ReadonlyArray<readonly [SQL, string]> {
  const { weddingId, planId, moves } = scope;
  const t = entry("bat_j", "t");
  const s = entry("bat_j", "s");
  return [
    [
      sql`NOT EXISTS (SELECT 1 FROM ${seatingPlans} AS seat_bat_plan WHERE seat_bat_plan.id = ${planId} AND seat_bat_plan.wedding_id = ${weddingId})`,
      "plan",
    ],
    [
      sql`EXISTS (SELECT 1 FROM json_each(${moves}) AS bat_j WHERE ${t} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${seatingTables} AS seat_bat_table WHERE seat_bat_table.id = ${t} AND seat_bat_table.plan_id = ${planId} AND seat_bat_table.wedding_id = ${weddingId}))`,
      "table",
    ],
    [
      sql`EXISTS (SELECT 1 FROM json_each(${moves}) AS bat_j WHERE NOT EXISTS (SELECT 1 FROM ${guestEvents} AS seat_bat_invite JOIN ${guests} AS seat_bat_guest ON seat_bat_guest.id = seat_bat_invite.guest_id JOIN ${families} AS seat_bat_family ON seat_bat_family.id = seat_bat_guest.family_id WHERE seat_bat_invite.guest_id = bat_j.key AND seat_bat_invite.event_id = (SELECT seat_bat_event.event_id FROM ${seatingPlans} AS seat_bat_event WHERE seat_bat_event.id = ${planId} AND seat_bat_event.wedding_id = ${weddingId}) AND seat_bat_family.wedding_id = ${weddingId} AND seat_bat_family.kind = 'guest'))`,
      "guest",
    ],
    [
      sql`EXISTS (SELECT 1 FROM json_each(${moves}) AS bat_j JOIN ${guests} AS seat_bat_wguest ON seat_bat_wguest.id = bat_j.key JOIN ${families} AS seat_bat_wfamily ON seat_bat_wfamily.id = seat_bat_wguest.family_id WHERE ${t} IS NOT NULL AND seat_bat_wfamily.deactivated_at IS NOT NULL)`,
      "withdrawn",
    ],
    [
      sql`EXISTS (SELECT 1 FROM json_each(${moves}) AS bat_j JOIN ${seatingTables} AS seat_bat_range ON seat_bat_range.id = ${t} WHERE ${s} IS NOT NULL AND ${s} >= seat_bat_range.capacity)`,
      "range",
    ],
    [
      sql`EXISTS (SELECT 1 FROM json_each(${moves}) AS bat_j WHERE NOT (${standsAt(scope, entry("bat_j", "wt"), entry("bat_j", "ws"))} OR ${standsAt(scope, t, s)}))`,
      "changed",
    ],
    [
      sql`EXISTS (SELECT 1 FROM ${seatingTables} AS seat_bat_full JOIN (SELECT ${entry("bat_a", "t")} AS id, count(*) AS n FROM json_each(${moves}) AS bat_a WHERE ${entry("bat_a", "t")} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${seatingAssignments} AS seat_bat_here WHERE seat_bat_here.plan_id = ${planId} AND seat_bat_here.guest_id = bat_a.key AND seat_bat_here.table_id = ${entry("bat_a", "t")}) GROUP BY 1) AS bat_arriving ON bat_arriving.id = seat_bat_full.id WHERE (SELECT count(*) FROM ${seatingAssignments} AS seat_bat_rows WHERE seat_bat_rows.table_id = seat_bat_full.id) - (SELECT count(*) FROM json_each(${moves}) AS bat_l JOIN ${seatingAssignments} AS seat_bat_leaving ON seat_bat_leaving.plan_id = ${planId} AND seat_bat_leaving.guest_id = bat_l.key WHERE seat_bat_leaving.table_id = seat_bat_full.id AND ${entry("bat_l", "t")} IS NOT seat_bat_full.id) + bat_arriving.n > seat_bat_full.capacity)`,
      "full",
    ],
    [
      sql`EXISTS (SELECT 1 FROM json_each(${moves}) AS bat_j JOIN ${seatingAssignments} AS seat_bat_holder ON seat_bat_holder.table_id = ${t} AND seat_bat_holder.seat = ${s} WHERE seat_bat_holder.guest_id NOT IN (SELECT bat_k.key FROM json_each(${moves}) AS bat_k))`,
      "taken",
    ],
  ];
}

function outcome(charge: LayoutCharge, scope: Scope): SQL {
  const whens = refusals(scope).map(
    ([when, reason]) => sql` WHEN ${when} THEN ${`${charge.token}!${reason}`}`,
  );
  return sql`CASE${sql.join(whens)} ELSE ${charge.token} END`;
}

function refusal(reason: string): Refusal | undefined {
  switch (reason) {
    case "plan":
      return new SeatingPlanNotFound();
    case "table":
      return new SeatingTableNotFound();
    case "guest":
      return new SeatingGuestNotFound();
    case "withdrawn":
      metricSeatingWriteRefused("household_withdrawn");
      return new SeatingHouseholdWithdrawn();
    case "range":
      metricSeatingWriteRefused("seat_out_of_range");
      return new SeatingSeatOutOfRange();
    case "full":
      metricSeatingWriteRefused("table_full");
      return new SeatingTableFull();
    case "taken":
      metricSeatingWriteRefused("chair_taken");
      return new SeatingChairTaken();
    case "changed":
      metricSeatingWriteRefused("seating_changed");
      return new SeatingChanged();
    default:
      return undefined;
  }
}

export const seatingSeatsService = {
  /**
   * Move several guests of one plan at once — a swap, a turn round a table,
   * a party seated together, or the undo of any of them — in one batch,
   * which D1 runs as one transaction, all or nothing.
   *
   * The batch's charge against the wedding's daily layout budget, five a
   * guest and one for the count, also judges every rule in order: the plan
   * is this wedding's, each table is a table of it, each guest is invited to
   * its event, no withdrawn guest takes a seat, each chair is below its
   * table's capacity, every guest stands at `was` or already at the target,
   * no table ends with more guests than chairs (guests with no chair
   * counted), and no chair is held by a guest outside the batch. The first
   * that fails names the refusal, so a batch read from a stale chart says
   * so rather than naming a full table or a taken chair that follows from
   * it; the charge stands either way. The writes
   * run only where the charge landed: unseat, clear every chair that
   * changes, set each target, seat the guests new to the plan, and read
   * back. A guest already at the target is left alone, so a retry of a
   * batch that landed writes nothing.
   */
  seatMany(input: {
    weddingId: string;
    planId: string;
    seats: readonly SeatMove[];
  }): Effect.Effect<SeatDto[], Refusal | SeatingLayoutBudget, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, planId, seats } = input;
      const moves = JSON.stringify(
        Object.fromEntries(
          seats.map((m) => [
            m.guestId,
            { t: m.tableId, s: m.seat, wt: m.was.tableId, ws: m.was.seat },
          ]),
        ),
      );
      const scope = { weddingId, planId, moves };
      const charge = layoutCharge(weddingId);
      const landed = chargeLanded(db, charge);
      const now = Temporal.Now.instant();
      const member = (column: SQL, field: "t" | "s") =>
        sql`json_extract(${moves}, ${keyPath(column)} || ${`.${field}`})`;
      const rowGuest = outerColumn(seatingAssignments.guestId);
      const rowTable = outerColumn(seatingAssignments.tableId);
      const rowSeat = outerColumn(seatingAssignments.seat);
      const target = member(rowGuest, "t");
      const targetSeat = member(rowGuest, "s");
      const atTarget = sql`${rowTable} = ${target} AND CASE WHEN ${targetSeat} IS NULL THEN ${rowSeat} IS NULL OR ${rowSeat} >= (SELECT seat_bat_cap.capacity FROM ${seatingTables} AS seat_bat_cap WHERE seat_bat_cap.id = ${rowTable}) ELSE ${rowSeat} IS ${targetSeat} END`;
      const chosen = (seated: boolean) =>
        sql`(SELECT bat_m.key FROM json_each(${moves}) AS bat_m WHERE ${entry("bat_m", "t")} IS ${sql.raw(seated ? "NOT NULL" : "NULL")})`;
      const inPlan = eq(seatingAssignments.planId, planId);
      const changing = and(
        inPlan,
        inArray(seatingAssignments.guestId, chosen(true)),
        not(atTarget),
        landed,
      );
      const newGuest = outerColumn(guestEvents.guestId);

      const [, charged, unseated, lifted, , seatedRows, after] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          chargeLayout(db, charge, {
            cost: SEAT_ENTRY_COST * seats.length + BUDGET_ROW_COST,
            outcome: outcome(charge, scope),
          }),
          db
            .delete(seatingAssignments)
            .where(and(inPlan, inArray(seatingAssignments.guestId, chosen(false)), landed))
            .returning({ guestId: seatingAssignments.guestId }),
          db.update(seatingAssignments).set({ seat: null }).where(changing).returning({
            guestId: seatingAssignments.guestId,
            tableId: seatingAssignments.tableId,
          }),
          db
            .update(seatingAssignments)
            .set({ tableId: sql`${target}`, seat: sql`${targetSeat}` })
            .where(changing)
            .returning({ guestId: seatingAssignments.guestId }),
          db
            .insert(seatingAssignments)
            .select(
              db
                .select({
                  tableId: sql`${member(newGuest, "t")}`.as("table_id"),
                  planId: bound(planId, seatingAssignments.planId),
                  eventId: guestEvents.eventId,
                  guestId: guestEvents.guestId,
                  createdAt: bound(now, seatingAssignments.createdAt),
                  seat: sql`${member(newGuest, "s")}`.as("seat"),
                })
                .from(guestEvents)
                .where(
                  and(
                    inArray(guestEvents.guestId, chosen(true)),
                    sql`${guestEvents.eventId} = (SELECT seat_bat_home.event_id FROM ${seatingPlans} AS seat_bat_home WHERE seat_bat_home.id = ${planId} AND seat_bat_home.wedding_id = ${weddingId})`,
                    sql`NOT EXISTS (SELECT 1 FROM ${seatingAssignments} AS seat_bat_had WHERE seat_bat_had.plan_id = ${planId} AND seat_bat_had.guest_id = ${newGuest})`,
                    landed,
                  ),
                ),
            )
            .returning({ guestId: seatingAssignments.guestId }),
          db
            .select({
              guestId: seatingAssignments.guestId,
              tableId: seatingAssignments.tableId,
              seat: seatingAssignments.seat,
            })
            .from(seatingAssignments)
            .where(
              and(
                inPlan,
                inArray(seatingAssignments.guestId, jsonEachIn(seats.map((m) => m.guestId))),
              ),
            ),
        ]),
      )) as [
        unknown,
        Array<{ token: string | null }>,
        Array<{ guestId: string }>,
        Array<{ guestId: string; tableId: string }>,
        unknown,
        Array<{ guestId: string }>,
        Array<{ guestId: string; tableId: string; seat: number | null }>,
      ];
      const result = yield* chargeResult(charge, charged);
      const refused = refusal(result);
      if (refused) return yield* Effect.fail(refused);

      const sits = new Map(after.map((row) => [row.guestId, row]));
      const landedAll = seats.every((m) => {
        const row = sits.get(m.guestId);
        if (m.tableId === null) return row === undefined;
        return (
          row !== undefined && row.tableId === m.tableId && (m.seat === null || row.seat === m.seat)
        );
      });
      if (!landedAll) return yield* Effect.die(new Error("charged seats batch did not land"));

      const to = new Map(seats.map((m) => [m.guestId, m.tableId]));
      const moved = lifted.filter((row) => to.get(row.guestId) !== row.tableId).length;
      metricSeatingSeatWrites("seat", seatedRows.length);
      metricSeatingSeatWrites("move", moved);
      metricSeatingSeatWrites("chair", lifted.length - moved);
      metricSeatingSeatWrites("unseat", unseated.length);
      return seats.map((m) => ({
        guestId: m.guestId,
        tableId: m.tableId,
        seat: m.tableId === null ? null : m.seat,
      }));
    }).pipe(
      Effect.withSpan("cire.seating.seatMany", { attributes: { guests: input.seats.length } }),
    );
  },
};
