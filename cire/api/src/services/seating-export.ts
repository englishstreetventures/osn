import {
  events,
  families,
  guests,
  rsvpAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  rsvps,
  seatingAssignments,
  seatingPlans,
  seatingTables,
} from "@cire/db";
import type { Temporal } from "@shared/temporal";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { outerColumn } from "../db";
import { EffectDbService } from "../db/effect-handle";
import { serialiseCsv } from "../lib/csv";
import {
  authorisedDietary,
  dietaryCellsFor,
  guestOrder,
  liveMealOf,
  mealCell,
  shownMealAnswer,
} from "./meal-choices";

/**
 * Row ceiling on one seating export.
 *
 * Every seated guest at every event is one row, so a file can outgrow any one
 * chart: 1,000 guests seated at four events is 4,000 rows. The number comes
 * from the CPU budget, as the gift export's does (`MAX_GIFT_EXPORT_ROWS` in
 * `gift-export.ts`, whose comment carries the Workers measurement: about 6 ms
 * for 2,000 fourteen-cell rows against the 10 ms Workers Free allows). Built
 * side by side with 2,000 gift rows, 4,000 rows of the venue file, nine cells
 * with the meal and the dietary needs, took 1.4 times as long, and 4,000 of the
 * every-plan file, eight cells, 1.3 times (bun, median of 50 runs): about
 * 8.5 ms and 8 ms against the 10 ms.
 *
 * The ceiling bounds the read as well as the file: the query orders and cuts
 * in the database at one row past it, so the Worker never receives a row it
 * will not print. A cut is logged, never silent. The every-plan file can pass
 * it at one event (five plans of 1,000 guests): it prints the plans in use
 * first, so a cut drops plans not in use, and both places that offer it say
 * when it holds fewer (the archive's manifest, the locked Seating card).
 */
export const MAX_SEATING_EXPORT_ROWS = 4000;

/**
 * How many rows `allPlansCsv` holds uncut: one per seat and one per table
 * nobody sits at, in every plan of every event. A subquery for a caller's
 * one-statement count (the archive's manifest, `module-rows`). It reaches the
 * tables through the wedding's events, whose ids lead
 * `seating_tables_event_id_uniq`: the seating tables have no index on the
 * wedding.
 */
export const allPlansRowCount = (weddingId: string) =>
  sql<number>`(SELECT count(*) FROM ${seatingTables} LEFT JOIN ${seatingAssignments} ON ${seatingAssignments.tableId} = ${seatingTables.id} WHERE ${seatingTables.eventId} IN (SELECT ${events.id} FROM ${events} WHERE ${events.weddingId} = ${weddingId}))`.mapWith(
    Number,
  );

const chairShown = sql<
  number | null
>`CASE WHEN ${seatingAssignments.seat} < ${seatingTables.capacity} THEN ${seatingAssignments.seat} + 1 END`;

const HEADER = [
  "Event",
  "Table",
  "Seat",
  "Capacity",
  "Guest",
  "Household",
  "RSVP",
  "Meal",
  "Dietary",
  "Dietary Notes",
];

const PLANS_HEADER = [
  "Event",
  "Plan",
  "In Use",
  "Table",
  "Seat",
  "Capacity",
  "Guest",
  "Household",
  "RSVP",
];

const RSVP_LABEL = {
  attending: "Attending",
  declined: "Declined",
  maybe: "Maybe",
} as const satisfies Record<"attending" | "declined" | "maybe", string>;

interface PlanSeatRow {
  eventName: string;
  planName: string | null;
  selected: boolean | null;
  tableName: string;
  seat: number | null;
  capacity: number;
  firstName: string | null;
  lastName: string | null;
  familyName: string | null;
  status: keyof typeof RSVP_LABEL | null;
  deactivatedAt: Temporal.Instant | null;
}

const replyLabel = (row: {
  deactivatedAt: Temporal.Instant | null;
  status: keyof typeof RSVP_LABEL | null;
}): string =>
  row.deactivatedAt !== null
    ? "Invite withdrawn"
    : row.status === null
      ? "No reply"
      : RSVP_LABEL[row.status];

interface SeatRow {
  eventName: string;
  tableName: string;
  seat: number | null;
  capacity: number;
  firstName: string;
  lastName: string;
  familyName: string;
  status: keyof typeof RSVP_LABEL | null;
  deactivatedAt: Temporal.Instant | null;
  mealQuestionId: string | null;
  mealLabel: string | null;
  mealRetiredAt: Temporal.Instant | null;
  dietary: string;
  dietaryPresets: string;
}

export const seatingExportService = {
  /**
   * The wedding's seating chart as one CSV for the venue: every guest seated
   * in each event's selected plan, in event order, then table order, then
   * chair (a guest with none last), then household and guest order. Seated guests only — the file is who sits
   * where — and no other plan: the venue gets the plan the couple chose. A
   * guest whose household was
   * withdrawn after being seated prints with the reply `Invite withdrawn`, so
   * the file says what the chart shows. The host-preview household can never
   * be seated, and is filtered here as well.
   *
   * The venue serves the tables, so each row ends with the guest's meal and
   * dietary needs, as `catering.csv` prints them: the meal of a guest who is
   * attending, and needs only where the reply holds a consent record and is not
   * a no. A withdrawn guest's row holds neither.
   */
  seatingCsv(weddingId: string): Effect.Effect<string, never, EffectDbService> {
    return Effect.gen(function* () {
      const db = yield* EffectDbService;
      const dietaryCells = dietaryCellsFor();
      const rows = (yield* db
        .select({
          eventName: events.name,
          tableName: seatingTables.name,
          seat: chairShown,
          capacity: seatingTables.capacity,
          firstName: guests.firstName,
          lastName: guests.lastName,
          familyName: families.familyName,
          status: rsvps.status,
          deactivatedAt: families.deactivatedAt,
          mealQuestionId: rsvpQuestions.id,
          mealLabel: rsvpQuestionOptions.label,
          mealRetiredAt: rsvpQuestionOptions.retiredAt,
          ...authorisedDietary,
        })
        .from(events)
        .innerJoin(
          seatingPlans,
          and(eq(seatingPlans.eventId, events.id), eq(seatingPlans.selected, true)),
        )
        .innerJoin(
          seatingTables,
          and(
            eq(seatingTables.planId, seatingPlans.id),
            sql`+${seatingTables.eventId} = ${events.id}`,
          ),
        )
        .innerJoin(seatingAssignments, eq(seatingAssignments.tableId, seatingTables.id))
        .innerJoin(guests, eq(guests.id, seatingAssignments.guestId))
        .innerJoin(families, and(eq(families.id, guests.familyId), eq(families.kind, "guest")))
        .leftJoin(
          rsvps,
          and(
            eq(rsvps.guestId, seatingAssignments.guestId),
            eq(rsvps.eventId, seatingAssignments.eventId),
          ),
        )
        .leftJoin(rsvpQuestions, liveMealOf(outerColumn(events.id)))
        .leftJoin(rsvpAnswers, shownMealAnswer)
        .leftJoin(rsvpQuestionOptions, eq(rsvpQuestionOptions.id, rsvpAnswers.optionId))
        .where(eq(events.weddingId, weddingId))
        .orderBy(
          asc(events.sortOrder),
          asc(events.id),
          asc(seatingTables.sortOrder),
          asc(seatingTables.createdAt),
          asc(seatingTables.id),
          sql`${chairShown} IS NULL`,
          asc(chairShown),
          asc(families.familyName),
          asc(guests.familyId),
          ...guestOrder(),
        )
        .limit(MAX_SEATING_EXPORT_ROWS + 1)
        .all()
        .pipe(Effect.orDie)) as SeatRow[];
      if (rows.length > MAX_SEATING_EXPORT_ROWS) {
        yield* Effect.logWarning("seating.csv exceeds the export ceiling; cut").pipe(
          Effect.annotateLogs({ weddingId, exportCap: MAX_SEATING_EXPORT_ROWS }),
        );
      }
      return serialiseCsv(
        HEADER,
        rows.slice(0, MAX_SEATING_EXPORT_ROWS).map((row) =>
          [
            row.eventName,
            row.tableName,
            row.seat === null ? "" : String(row.seat),
            String(row.capacity),
            `${row.firstName} ${row.lastName}`.trim(),
            row.familyName,
            replyLabel(row),
            mealCell({
              ...row,
              attending: row.status === "attending" && row.deactivatedAt === null,
            }),
          ].concat(dietaryCells(row)),
        ),
      );
    }).pipe(Effect.withSpan("cire.seating.exportCsv"));
  },

  /**
   * Every seating plan of every event, in use or not: the whole-wedding
   * archive's `seating-plans.csv` (`services/wedding-archive.ts`), and
   * `seating.csv?plans=all`, the file a wedding below Gold takes its seating
   * back with from the locked Seating card. The venue file above prints only
   * the plans in use, and a plan the couple set aside is theirs too. One row
   * per seated guest, and one with no guest for a table nobody sits at, so the
   * layout survives as well as who sits where. Every event's plan in use
   * first, then every other plan; within each, event order, each event's plans
   * oldest first, then table and household order. The same ceiling as the
   * venue file, cut one row past it in the read, so a cut drops plans not in
   * use first.
   */
  allPlansCsv(weddingId: string): Effect.Effect<string, never, EffectDbService> {
    return Effect.gen(function* () {
      const db = yield* EffectDbService;
      const rows = (yield* db
        .select({
          eventName: events.name,
          planName: seatingPlans.name,
          selected: seatingPlans.selected,
          tableName: seatingTables.name,
          seat: chairShown,
          capacity: seatingTables.capacity,
          firstName: guests.firstName,
          lastName: guests.lastName,
          familyName: families.familyName,
          status: rsvps.status,
          deactivatedAt: families.deactivatedAt,
        })
        .from(seatingTables)
        .innerJoin(
          events,
          and(eq(events.id, seatingTables.eventId), eq(events.weddingId, seatingTables.weddingId)),
        )
        .leftJoin(seatingPlans, eq(seatingPlans.id, seatingTables.planId))
        .leftJoin(seatingAssignments, eq(seatingAssignments.tableId, seatingTables.id))
        .leftJoin(guests, eq(guests.id, seatingAssignments.guestId))
        .leftJoin(families, and(eq(families.id, guests.familyId), eq(families.kind, "guest")))
        .leftJoin(
          rsvps,
          and(
            eq(rsvps.guestId, seatingAssignments.guestId),
            eq(rsvps.eventId, seatingAssignments.eventId),
          ),
        )
        .where(eq(seatingTables.weddingId, weddingId))
        .orderBy(
          desc(seatingPlans.selected),
          asc(events.sortOrder),
          asc(events.id),
          asc(seatingPlans.createdAt),
          asc(seatingPlans.id),
          asc(seatingTables.sortOrder),
          asc(seatingTables.createdAt),
          asc(seatingTables.id),
          sql`${chairShown} IS NULL`,
          asc(chairShown),
          asc(families.familyName),
          asc(guests.familyId),
          ...guestOrder(),
        )
        .limit(MAX_SEATING_EXPORT_ROWS + 1)
        .all()
        .pipe(Effect.orDie)) as PlanSeatRow[];
      if (rows.length > MAX_SEATING_EXPORT_ROWS) {
        yield* Effect.logWarning("seating-plans.csv exceeds the export ceiling; cut").pipe(
          Effect.annotateLogs({ weddingId, exportCap: MAX_SEATING_EXPORT_ROWS }),
        );
      }
      return serialiseCsv(
        PLANS_HEADER,
        rows.slice(0, MAX_SEATING_EXPORT_ROWS).map((row) => {
          const seated = row.firstName !== null && row.familyName !== null;
          return [
            row.eventName,
            row.planName ?? "",
            row.selected ? "Yes" : "No",
            row.tableName,
            seated && row.seat !== null ? String(row.seat) : "",
            String(row.capacity),
            seated ? `${row.firstName} ${row.lastName ?? ""}`.trim() : "",
            seated ? (row.familyName ?? "") : "",
            seated ? replyLabel(row) : "",
          ];
        }),
      );
    }).pipe(Effect.withSpan("cire.seating.exportAllPlansCsv"));
  },
};
