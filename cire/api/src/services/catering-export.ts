import {
  events,
  families,
  guestEvents,
  guests,
  rsvpAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  rsvps,
  seatingAssignments,
  seatingPlans,
  seatingTables,
} from "@cire/db";
import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";

import { type Db, outerColumn } from "../db";
import { EffectDbService } from "../db/effect-handle";
import { type CappedCsv, serialiseCsv } from "../lib/csv";
import {
  attendingGuest,
  authorisedDietary,
  dietaryCellsFor,
  guestOrder,
  liveMealOf,
  mealCell,
  optionCell,
  shownMealAnswer,
} from "./meal-choices";

/**
 * Row ceiling on one catering file: 1,000 guests attending four events. The
 * read orders and cuts in the database one row past it, so the Worker never
 * receives a row it will not print, and a cut is logged. 4,000 rows of
 * `catering.csv` take 1.1 times as long to build as the 2,000 gift rows
 * `MAX_GIFT_EXPORT_ROWS` measures (bun, median of 50 runs), so about 7 ms of
 * the 10 ms a Worker has.
 *
 * `catering-totals.csv` counts in SQL over every guest and has a row per dish,
 * so a wedding within the import's 200 events and a question's 20 options never
 * reaches its ceiling.
 */
export const MAX_CATERING_EXPORT_ROWS = 4000;

const CATERING_HEADER = [
  "Event",
  "Table",
  "Household",
  "Guest",
  "Meal",
  "Dietary",
  "Dietary Notes",
];

const TOTALS_HEADER = ["Event", "Status", "Meal", "Guests"];

const cut = <T>(
  rows: readonly T[],
  file: string,
  weddingId: string,
): Effect.Effect<readonly T[]> =>
  rows.length <= MAX_CATERING_EXPORT_ROWS
    ? Effect.succeed(rows)
    : Effect.logWarning(`${file} exceeds the export ceiling; cut`).pipe(
        Effect.annotateLogs({ weddingId, exportCap: MAX_CATERING_EXPORT_ROWS }),
        Effect.as(rows.slice(0, MAX_CATERING_EXPORT_ROWS)),
      );

/** How many rows `cateringCsv` holds uncut, for a caller whose file was cut
 *  (the archive's manifest). */
export const cateringRowCount = (db: Db, weddingId: string) =>
  sql<number>`${db
    .select({ n: count() })
    .from(events)
    .innerJoin(rsvps, eq(rsvps.eventId, events.id))
    .innerJoin(
      guestEvents,
      and(eq(guestEvents.guestId, rsvps.guestId), eq(guestEvents.eventId, rsvps.eventId)),
    )
    .innerJoin(guests, eq(guests.id, rsvps.guestId))
    .innerJoin(families, eq(families.id, guests.familyId))
    .where(and(eq(events.weddingId, weddingId), attendingGuest))}`.mapWith(Number);

export const cateringExportService = {
  /**
   * Who eats what, for the caterer: one row per guest attending each event, in
   * event order, then household and guest order, with the table of the plan in
   * use, the meal they chose and their dietary needs. A guest whose reply holds
   * no consent record still has a row, since they are coming, with `No choice`
   * and no need; one whose record names dietary needs alone has `No choice`
   * and their needs. Withdrawn households and the organiser's preview household
   * are left out.
   */
  cateringCsv(weddingId: string): Effect.Effect<CappedCsv, never, EffectDbService> {
    return Effect.gen(function* () {
      const db = yield* EffectDbService;
      const rows = yield* db
        .select({
          eventName: events.name,
          tableName: seatingTables.name,
          familyName: families.familyName,
          firstName: guests.firstName,
          lastName: guests.lastName,
          mealQuestionId: rsvpQuestions.id,
          mealLabel: rsvpQuestionOptions.label,
          mealRetiredAt: rsvpQuestionOptions.retiredAt,
          ...authorisedDietary,
        })
        .from(events)
        .innerJoin(rsvps, eq(rsvps.eventId, events.id))
        .innerJoin(
          guestEvents,
          and(eq(guestEvents.guestId, rsvps.guestId), eq(guestEvents.eventId, rsvps.eventId)),
        )
        .innerJoin(guests, eq(guests.id, rsvps.guestId))
        .innerJoin(families, eq(families.id, guests.familyId))
        .leftJoin(rsvpQuestions, liveMealOf(outerColumn(events.id)))
        .leftJoin(rsvpAnswers, shownMealAnswer)
        .leftJoin(rsvpQuestionOptions, eq(rsvpQuestionOptions.id, rsvpAnswers.optionId))
        .leftJoin(
          seatingPlans,
          and(eq(seatingPlans.eventId, events.id), eq(seatingPlans.selected, true)),
        )
        .leftJoin(
          seatingAssignments,
          and(
            eq(seatingAssignments.planId, seatingPlans.id),
            eq(seatingAssignments.guestId, rsvps.guestId),
          ),
        )
        .leftJoin(seatingTables, eq(seatingTables.id, seatingAssignments.tableId))
        .where(and(eq(events.weddingId, weddingId), attendingGuest))
        .orderBy(
          asc(events.sortOrder),
          asc(events.id),
          asc(families.familyName),
          asc(guests.familyId),
          ...guestOrder(),
        )
        .limit(MAX_CATERING_EXPORT_ROWS + 1)
        .all()
        .pipe(Effect.orDie);
      const kept = yield* cut(rows, "catering.csv", weddingId);
      const dietaryCells = dietaryCellsFor();
      const csv = serialiseCsv(
        CATERING_HEADER,
        kept.map((row) =>
          [
            row.eventName,
            row.tableName ?? "",
            row.familyName,
            `${row.firstName} ${row.lastName}`.trim(),
            mealCell({ ...row, attending: true }),
          ].concat(dietaryCells(row)),
        ),
      );
      return { csv, cut: rows.length > kept.length };
    }).pipe(Effect.withSpan("cire.catering.csv"));
  },

  /**
   * How many of each meal each event needs: the guests attending, then each
   * dish on the menu with the guests who chose it, each dish since taken off
   * that someone still holds (`Needs review`), and the guests with no choice.
   * The last three add up to the first. An event that asks no meal has the
   * attending row alone. Counted in SQL over every guest, so a wedding whose
   * `catering.csv` is cut still gets whole totals.
   */
  totalsCsv(weddingId: string): Effect.Effect<string, never, EffectDbService> {
    return Effect.gen(function* () {
      const db = yield* EffectDbService;
      const headcount = db
        .select({ eventId: rsvps.eventId, n: count().as("attending") })
        .from(events)
        .innerJoin(rsvps, eq(rsvps.eventId, events.id))
        .innerJoin(
          guestEvents,
          and(eq(guestEvents.guestId, rsvps.guestId), eq(guestEvents.eventId, rsvps.eventId)),
        )
        .innerJoin(guests, eq(guests.id, rsvps.guestId))
        .innerJoin(families, eq(families.id, guests.familyId))
        .where(and(eq(events.weddingId, weddingId), attendingGuest))
        .groupBy(rsvps.eventId)
        .as("headcount");
      const chosen = db
        .select({ optionId: rsvpAnswers.optionId, n: count().as("chosen") })
        .from(rsvpQuestions)
        .innerJoin(rsvpAnswers, eq(rsvpAnswers.questionId, rsvpQuestions.id))
        .innerJoin(
          rsvps,
          and(eq(rsvps.guestId, rsvpAnswers.guestId), eq(rsvps.eventId, rsvpAnswers.eventId)),
        )
        .innerJoin(guests, eq(guests.id, rsvps.guestId))
        .innerJoin(families, eq(families.id, guests.familyId))
        .where(
          and(
            eq(rsvpQuestions.weddingId, weddingId),
            eq(rsvpQuestions.kind, "meal"),
            isNull(rsvpQuestions.retiredAt),
            shownMealAnswer,
            attendingGuest,
          ),
        )
        .groupBy(rsvpAnswers.optionId)
        .as("chosen");
      const rows = yield* db
        .select({
          eventId: events.id,
          eventName: events.name,
          mealQuestionId: rsvpQuestions.id,
          label: rsvpQuestionOptions.label,
          retiredAt: rsvpQuestionOptions.retiredAt,
          attending: headcount.n,
          chosen: chosen.n,
        })
        .from(events)
        .leftJoin(rsvpQuestions, liveMealOf(outerColumn(events.id)))
        .leftJoin(rsvpQuestionOptions, eq(rsvpQuestionOptions.questionId, rsvpQuestions.id))
        .leftJoin(headcount, eq(headcount.eventId, events.id))
        .leftJoin(chosen, eq(chosen.optionId, rsvpQuestionOptions.id))
        .where(eq(events.weddingId, weddingId))
        .orderBy(
          asc(events.sortOrder),
          asc(events.id),
          asc(rsvpQuestionOptions.sortOrder),
          asc(rsvpQuestionOptions.createdAt),
          asc(rsvpQuestionOptions.id),
        )
        .limit(MAX_CATERING_EXPORT_ROWS + 1)
        .all()
        .pipe(Effect.orDie);
      const kept = yield* cut(rows, "catering-totals.csv", weddingId);

      const byEvent = new Map<string, (typeof rows)[number][]>();
      for (const row of kept) {
        const list = byEvent.get(row.eventId);
        if (list) list.push(row);
        else byEvent.set(row.eventId, [row]);
      }
      const lines: string[][] = [];
      for (const options of byEvent.values()) {
        const { eventName, mealQuestionId, attending } = options[0]!;
        const coming = attending ?? 0;
        lines.push([eventName, "Attending", "", String(coming)]);
        if (mealQuestionId === null) continue;
        const line = (status: string, meal: string, guestCount: number) =>
          lines.push([eventName, status, meal, String(guestCount)]);
        let counted = 0;
        for (const { label, retiredAt, chosen: picked } of options) {
          if (label === null || retiredAt !== null) continue;
          counted += picked ?? 0;
          line("Confirmed", optionCell(label, false), picked ?? 0);
        }
        for (const { label, retiredAt, chosen: picked } of options) {
          if (label === null || retiredAt === null || picked === null) continue;
          counted += picked;
          line("Needs review", optionCell(label, true), picked);
        }
        line("No choice", "", coming - counted);
      }
      return serialiseCsv(TOTALS_HEADER, lines);
    }).pipe(Effect.withSpan("cire.catering.totalsCsv"));
  },
};
