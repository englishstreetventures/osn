import {
  events,
  families,
  guestEvents,
  guests,
  rsvpAnswers,
  rsvpHouseholdAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  rsvps,
  type RsvpAnswerWriter,
} from "@cire/db";
import type { Temporal } from "@shared/temporal";
import { and, asc, eq, isNull, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Effect } from "effect";

import { outerColumn } from "../db";
import { EffectDbService, type EffectD1Db } from "../db/effect-handle";
import { type CappedCsv, serialiseCsv } from "../lib/csv";
import { startOrder } from "../lib/event-order";
import {
  attendingGuest,
  guestOrder,
  liveMealOf,
  optionCell,
  shownMealAnswer,
} from "./meal-choices";
import { aliased, householdAnswerShows, personAnswerShows } from "./rsvp-answers";
import { RsvpEventNotFound } from "./rsvp-questions";

/**
 * Row ceiling on one read of a wedding's answers: the file over every event,
 * and the portal's view of one. Live questions' answers come first, so a cut
 * drops the answers to questions the couple no longer asks. The read orders
 * and cuts in the database one row past it, and a cut is logged. 4,000 rows of
 * the file take 1.2 times as long to build as the 2,000 gift rows
 * `MAX_GIFT_EXPORT_ROWS` measures (bun, median of 50 runs), so about 7.5 ms of
 * the 10 ms a Worker has.
 */
export const MAX_RSVP_ANSWER_ROWS = 4000;

const HEADER = [
  "Event",
  "Question",
  "Question Retired",
  "Household",
  "Guest",
  "Answer",
  "Answered By",
];

const WRITER_LABEL = {
  guest: "Guest",
  household: "Household",
  organiser: "Organiser",
} as const satisfies Record<RsvpAnswerWriter, string>;

interface Scope {
  readonly weddingId: string;
  readonly eventId?: string;
}

const shown = (column: string): SQL => sql.raw(`"shown"."${column}"`);

function shownAnswers({ weddingId, eventId }: Scope): SQL {
  const question = alias(rsvpQuestions, "shown_question");
  const person = alias(rsvpAnswers, "shown_person");
  const household = alias(rsvpHouseholdAnswers, "shown_household");
  const guest = alias(guests, "shown_guest");
  const family = alias(families, "shown_family");
  const asked =
    eventId === undefined
      ? sql`${question.weddingId} = ${weddingId}`
      : sql`${question.weddingId} = ${weddingId} AND ${question.eventId} = ${eventId}`;
  const stands = sql`${family.weddingId} = ${weddingId} AND ${family.kind} = 'guest' AND ${family.deactivatedAt} IS NULL`;
  const ofQuestion = sql`${question.prompt} AS prompt, ${question.retiredAt} AS question_retired_at, ${question.sortOrder} AS question_sort, ${question.createdAt} AS question_created_at`;
  return sql`(SELECT ${person.questionId} AS question_id, ${person.eventId} AS event_id, ${person.guestId} AS guest_id, ${guest.familyId} AS family_id, ${person.optionId} AS option_id, ${person.textValue} AS text_value, ${person.boolValue} AS bool_value, ${person.answeredBy} AS answered_by, ${ofQuestion}, ${family.familyName} AS family_name, ${guest.firstName} AS first_name, ${guest.lastName} AS last_name, ${guest.sortOrder} AS guest_sort, ${guest.plusOneOfGuestId} AS plus_one_of FROM ${aliased(rsvpQuestions, question)} INNER JOIN ${aliased(rsvpAnswers, person)} ON ${person.questionId} = ${question.id} INNER JOIN ${aliased(guests, guest)} ON ${guest.id} = ${person.guestId} INNER JOIN ${aliased(families, family)} ON ${family.id} = ${guest.familyId} WHERE ${asked} AND ${stands} AND ${personAnswerShows(person, guest)} UNION ALL SELECT ${household.questionId}, ${household.eventId}, NULL, ${household.familyId}, ${household.optionId}, ${household.textValue}, ${household.boolValue}, ${household.answeredBy}, ${ofQuestion}, ${family.familyName}, NULL, NULL, NULL, NULL FROM ${aliased(rsvpQuestions, question)} INNER JOIN ${aliased(rsvpHouseholdAnswers, household)} ON ${household.questionId} = ${question.id} INNER JOIN ${aliased(families, family)} ON ${family.id} = ${household.familyId} WHERE ${asked} AND ${stands} AND ${householdAnswerShows(household)}) AS "shown"`;
}

/** How many rows `answersCsv` holds uncut, for a caller whose file was cut
 *  (the archive's manifest). */
export const shownAnswerCount = (weddingId: string) =>
  sql<number>`(SELECT count(*) FROM ${shownAnswers({ weddingId })})`.mapWith(Number);

const readShown = (db: EffectD1Db, scope: Scope) =>
  db
    .select({
      questionId: sql<string>`${shown("question_id")}`.as("shown_question_id"),
      guestId: sql<string | null>`${shown("guest_id")}`.as("shown_guest_id"),
      familyId: sql<string>`${shown("family_id")}`.as("shown_family_id"),
      firstName: sql<string | null>`${shown("first_name")}`.as("shown_first_name"),
      lastName: sql<string | null>`${shown("last_name")}`.as("shown_last_name"),
      familyName: sql<string>`${shown("family_name")}`.as("shown_family_name"),
      optionId: sql<string | null>`${shown("option_id")}`.as("shown_option_id"),
      textValue: sql<string | null>`${shown("text_value")}`.as("shown_text"),
      boolValue: sql<number | null>`${shown("bool_value")}`.as("shown_bool"),
      answeredBy: sql<RsvpAnswerWriter>`${shown("answered_by")}`.as("shown_by"),
      eventName: events.name,
      prompt: sql<string>`${shown("prompt")}`.as("shown_prompt"),
      questionRetired: sql<number>`${shown("question_retired_at")} IS NOT NULL`.as(
        "shown_question_retired",
      ),
      label: rsvpQuestionOptions.label,
      optionRetiredAt: rsvpQuestionOptions.retiredAt,
    })
    .from(shownAnswers(scope))
    .innerJoin(events, eq(events.id, shown("event_id")))
    .leftJoin(rsvpQuestionOptions, eq(rsvpQuestionOptions.id, shown("option_id")))
    .orderBy(
      sql`${shown("question_retired_at")} IS NOT NULL`,
      ...startOrder,
      asc(shown("question_sort")),
      asc(shown("question_created_at")),
      asc(shown("question_id")),
      asc(shown("family_name")),
      asc(shown("family_id")),
      ...guestOrder({
        sortOrder: shown("guest_sort"),
        plusOneOfGuestId: shown("plus_one_of"),
        id: shown("guest_id"),
      }),
    )
    .limit(MAX_RSVP_ANSWER_ROWS + 1)
    .all()
    .pipe(Effect.orDie);

const valueCell = (row: {
  label: string | null;
  optionRetiredAt: Temporal.Instant | null;
  textValue: string | null;
  boolValue: number | null;
}): string => {
  if (row.label !== null) return optionCell(row.label, row.optionRetiredAt !== null);
  if (row.boolValue !== null) return row.boolValue === 1 ? "Yes" : "No";
  return row.textValue ?? "";
};

/** One answer as the portal lists it. `guestId` and the names beside it are
 *  null for a household's answer, which `familyId` and `familyName` name. */
export interface RsvpAnswerRow {
  questionId: string;
  guestId: string | null;
  familyId: string;
  firstName: string | null;
  lastName: string | null;
  familyName: string;
  optionId: string | null;
  textValue: string | null;
  boolValue: boolean | null;
  /** The chosen option has since been taken off the question. */
  optionRetired: boolean;
  answeredBy: RsvpAnswerWriter;
}

/** An attending guest in a meal bucket. */
export interface MealGuest {
  guestId: string;
  firstName: string;
  lastName: string;
  familyName: string;
}

/** The guests attending an event, sorted by the meal they chose: every one is
 *  in exactly one of the three. */
export interface MealBuckets {
  questionId: string;
  attending: number;
  /** Each dish on the menu, in the couple's order, with the guests who chose
   *  it, none included. */
  confirmed: Array<{ optionId: string; label: string; count: number }>;
  /** The guests who hold a dish since taken off the menu. */
  needsReview: Array<MealGuest & { optionId: string; label: string }>;
  noChoice: MealGuest[];
}

/** See {@link rsvpAnswersViewService.view}. */
export interface RsvpAnswersView {
  answers: RsvpAnswerRow[];
  /** False when the ceiling cut `answers`. The meal buckets are never cut. */
  complete: boolean;
  /** Null while the event asks no meal. */
  meal: MealBuckets | null;
}

interface DishRow {
  questionId: string;
  optionId: string | null;
  label: string | null;
  retiredAt: Temporal.Instant | null;
}

type ChoiceRow = MealGuest & { optionId: string | null };

function bucketMeals(dishes: readonly DishRow[], coming: readonly ChoiceRow[]): MealBuckets | null {
  const questionId = dishes[0]?.questionId;
  if (questionId === undefined) return null;
  const counts = new Map<string, number>();
  const removed = new Map<string, string>();
  const confirmed: MealBuckets["confirmed"] = [];
  for (const { optionId, label, retiredAt } of dishes) {
    if (optionId === null || label === null) continue;
    if (retiredAt === null) confirmed.push({ optionId, label, count: 0 });
    else removed.set(optionId, label);
  }
  const needsReview: MealBuckets["needsReview"] = [];
  const noChoice: MealGuest[] = [];
  for (const { optionId, ...guest } of coming) {
    if (optionId === null) {
      noChoice.push(guest);
      continue;
    }
    const label = removed.get(optionId);
    if (label === undefined) counts.set(optionId, (counts.get(optionId) ?? 0) + 1);
    else needsReview.push({ ...guest, optionId, label });
  }
  return {
    questionId,
    attending: coming.length,
    confirmed: confirmed.map(({ optionId, label }) => ({
      optionId,
      label,
      count: counts.get(optionId) ?? 0,
    })),
    needsReview,
    noChoice,
  };
}

export const rsvpAnswersViewService = {
  /**
   * One event's answers for the portal, retired questions' last, and its
   * attending guests sorted by meal. Answers show only while the reply behind
   * them attends and holds consent that covers answers, so a guest who changes
   * to a no leaves the view and comes back with their answers if they change
   * again. A guest whose reply holds no such consent is in `noChoice`.
   */
  view(
    weddingId: string,
    eventId: string,
  ): Effect.Effect<RsvpAnswersView, RsvpEventNotFound, EffectDbService> {
    return Effect.gen(function* () {
      const db = yield* EffectDbService;
      const [eventRows, rows, dishes, coming] = yield* Effect.all(
        [
          db
            .select({ id: events.id })
            .from(events)
            .where(and(eq(events.id, eventId), eq(events.weddingId, weddingId)))
            .all()
            .pipe(Effect.orDie),
          readShown(db, { weddingId, eventId }),
          db
            .select({
              questionId: rsvpQuestions.id,
              optionId: rsvpQuestionOptions.id,
              label: rsvpQuestionOptions.label,
              retiredAt: rsvpQuestionOptions.retiredAt,
            })
            .from(rsvpQuestions)
            .leftJoin(rsvpQuestionOptions, eq(rsvpQuestionOptions.questionId, rsvpQuestions.id))
            .where(
              and(
                eq(rsvpQuestions.eventId, eventId),
                eq(rsvpQuestions.weddingId, weddingId),
                eq(rsvpQuestions.kind, "meal"),
                isNull(rsvpQuestions.retiredAt),
              ),
            )
            .orderBy(
              asc(rsvpQuestionOptions.sortOrder),
              asc(rsvpQuestionOptions.createdAt),
              asc(rsvpQuestionOptions.id),
            )
            .all()
            .pipe(Effect.orDie),
          db
            .select({
              guestId: guests.id,
              firstName: guests.firstName,
              lastName: guests.lastName,
              familyName: families.familyName,
              optionId: rsvpAnswers.optionId,
            })
            .from(rsvps)
            .innerJoin(
              guestEvents,
              and(eq(guestEvents.guestId, rsvps.guestId), eq(guestEvents.eventId, rsvps.eventId)),
            )
            .innerJoin(guests, eq(guests.id, rsvps.guestId))
            .innerJoin(families, eq(families.id, guests.familyId))
            .innerJoin(rsvpQuestions, liveMealOf(outerColumn(rsvps.eventId)))
            .leftJoin(rsvpAnswers, shownMealAnswer)
            .where(
              and(eq(rsvps.eventId, eventId), eq(families.weddingId, weddingId), attendingGuest),
            )
            .orderBy(asc(families.familyName), asc(families.id), ...guestOrder())
            .all()
            .pipe(Effect.orDie),
        ],
        { concurrency: "unbounded" },
      );
      if (eventRows.length === 0) return yield* Effect.fail(new RsvpEventNotFound());

      const complete = rows.length <= MAX_RSVP_ANSWER_ROWS;
      if (!complete) {
        yield* Effect.logWarning("rsvp answers view exceeds its ceiling; cut").pipe(
          Effect.annotateLogs({ weddingId, rowCap: MAX_RSVP_ANSWER_ROWS }),
        );
      }
      return {
        answers: rows.slice(0, MAX_RSVP_ANSWER_ROWS).map((row) => ({
          questionId: row.questionId,
          guestId: row.guestId,
          familyId: row.familyId,
          firstName: row.firstName,
          lastName: row.lastName,
          familyName: row.familyName,
          optionId: row.optionId,
          textValue: row.textValue,
          boolValue: row.boolValue === null ? null : row.boolValue === 1,
          optionRetired: row.optionRetiredAt !== null,
          answeredBy: row.answeredBy,
        })),
        complete,
        meal: bucketMeals(dishes, coming),
      };
    }).pipe(Effect.withSpan("cire.rsvp-answers.view"));
  },

  /**
   * Every answer to the couple's questions as a CSV: `rsvp-answers.csv`, and
   * `rsvp-question-answers.csv` in the whole-wedding archive. One row per
   * answer, the Guest cell blank for a household's, with the same rule on what
   * shows as {@link rsvpAnswersViewService.view}. Live questions first, then in
   * event and question order.
   */
  answersCsv(weddingId: string): Effect.Effect<CappedCsv, never, EffectDbService> {
    return Effect.gen(function* () {
      const db = yield* EffectDbService;
      const rows = yield* readShown(db, { weddingId });
      const cut = rows.length > MAX_RSVP_ANSWER_ROWS;
      if (cut) {
        yield* Effect.logWarning("rsvp-answers.csv exceeds the export ceiling; cut").pipe(
          Effect.annotateLogs({ weddingId, exportCap: MAX_RSVP_ANSWER_ROWS }),
        );
      }
      const csv = serialiseCsv(
        HEADER,
        rows
          .slice(0, MAX_RSVP_ANSWER_ROWS)
          .map((row) => [
            row.eventName,
            row.prompt,
            row.questionRetired === 1 ? "Yes" : "No",
            row.familyName,
            `${row.firstName ?? ""} ${row.lastName ?? ""}`.trim(),
            valueCell(row),
            WRITER_LABEL[row.answeredBy],
          ]),
      );
      return { csv, cut };
    }).pipe(Effect.withSpan("cire.rsvp-export.answersCsv"));
  },
};
