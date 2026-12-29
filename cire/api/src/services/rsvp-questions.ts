import {
  events,
  families,
  guests,
  rsvpAnswers,
  rsvpHouseholdAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
} from "@cire/db";
import type { RsvpQuestionKind, RsvpQuestionScope } from "@cire/db";
import {
  MAX_LIVE_OPTIONS_PER_QUESTION,
  MAX_LIVE_QUESTIONS_PER_EVENT,
  MAX_OPTIONS_PER_QUESTION,
  MAX_QUESTIONS_PER_EVENT,
} from "@cire/dietary";
import { rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  count,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  max,
  ne,
  notExists,
  type SQL,
  sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias, type AnySQLiteColumn, unionAll } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import {
  bound,
  commitBatchResults,
  type Db,
  DbService,
  dbQuery,
  driverErrorText,
  outerColumn,
} from "../db";
import { metricRsvpQuestionChanged, metricRsvpQuestionRefused } from "../metrics";
import { takesOptions } from "../schemas/rsvp-questions";
import { householdAnswerShows, personAnswerShows } from "./rsvp-answers";

/** The event is not one of the wedding's. */
export class RsvpEventNotFound extends Data.TaggedError("RsvpEventNotFound") {}
class RsvpQuestionNotFound extends Data.TaggedError("RsvpQuestionNotFound") {}
class RsvpOptionNotFound extends Data.TaggedError("RsvpOptionNotFound") {}
class RsvpQuestionLimit extends Data.TaggedError("RsvpQuestionLimit") {}
class RsvpQuestionHistoryLimit extends Data.TaggedError("RsvpQuestionHistoryLimit") {}
class RsvpOptionLimit extends Data.TaggedError("RsvpOptionLimit") {}
class RsvpOptionHistoryLimit extends Data.TaggedError("RsvpOptionHistoryLimit") {}
class RsvpMealExists extends Data.TaggedError("RsvpMealExists") {}
class RsvpQuestionAnswered extends Data.TaggedError("RsvpQuestionAnswered") {}
class RsvpOptionAnswered extends Data.TaggedError("RsvpOptionAnswered") {}
class RsvpOptionsNotAllowed extends Data.TaggedError("RsvpOptionsNotAllowed") {}

export interface RsvpQuestionOptionDto {
  id: string;
  label: string;
  sortOrder: number;
  retired: boolean;
  /** Whether any stored answer chose it, whatever each guest's reply now says.
   *  One is enough to lock the label and stop a delete. */
  chosen: boolean;
  /** Answers that chose it and that the couple may read. Never the number
   *  stored: the difference would tell what an answer they may not read says. */
  shownCount: number;
}

export interface RsvpQuestionDto {
  id: string;
  eventId: string;
  kind: RsvpQuestionKind;
  scope: RsvpQuestionScope;
  prompt: string;
  sortOrder: number;
  /** Bumped by every change to the prompt or the options, so a guest's save
   *  made against older wording can be told apart. */
  rev: number;
  retired: boolean;
  /** Answers stored, whatever each guest's reply now says. Any answer locks
   *  the prompt and stops a delete. */
  answerCount: number;
  /** Answers that chose an option since retired and that the couple may read:
   *  the ones to review. */
  retiredSelections: number;
  options: RsvpQuestionOptionDto[];
}

interface QuestionRow {
  id: string;
  eventId: string;
  kind: RsvpQuestionKind;
  scope: RsvpQuestionScope;
  prompt: string;
  sortOrder: number;
  rev: number;
  retiredAt: Temporal.Instant | null;
}

interface OptionRow {
  id: string;
  questionId: string;
  label: string;
  sortOrder: number;
  retiredAt: Temporal.Instant | null;
}

interface CountRow {
  questionId: string;
  optionId: string | null;
  answers: number;
  shown: number;
}

function isSecondLiveMeal(error: unknown): boolean {
  return /UNIQUE constraint failed: rsvp_questions\.event_id(?!,)/.test(driverErrorText(error));
}

function unanswered(db: Db, questionId: string, optionId?: string): SQL {
  const person = alias(rsvpAnswers, "rq_answered_person");
  const household = alias(rsvpHouseholdAnswers, "rq_answered_household");
  return and(
    notExists(
      db
        .select({ one: sql`1` })
        .from(person)
        .where(
          and(
            eq(person.questionId, questionId),
            optionId === undefined ? undefined : eq(person.optionId, optionId),
          ),
        ),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(household)
        .where(
          and(
            eq(household.questionId, questionId),
            optionId === undefined ? undefined : eq(household.optionId, optionId),
          ),
        ),
    ),
  )!;
}

const ofWedding = (weddingId: string, questionId: string) =>
  and(eq(rsvpQuestions.id, questionId), eq(rsvpQuestions.weddingId, weddingId))!;

const ofEvent = (weddingId: string, eventId: string) =>
  and(eq(rsvpQuestions.eventId, eventId), eq(rsvpQuestions.weddingId, weddingId))!;

function optionOf(
  db: Db,
  weddingId: string,
  questionId: string,
  optionId: string,
  extra?: (option: { retiredAt: AnySQLiteColumn; label: AnySQLiteColumn }) => SQL | undefined,
): SQL {
  const option = alias(rsvpQuestionOptions, "rq_target_option");
  const question = alias(rsvpQuestions, "rq_target_question");
  return exists(
    db
      .select({ one: sql`1` })
      .from(option)
      .innerJoin(question, eq(question.id, option.questionId))
      .where(
        and(
          eq(option.id, optionId),
          eq(option.questionId, questionId),
          eq(question.weddingId, weddingId),
          extra?.(option),
        ),
      ),
  );
}

function liveOptionsBelowCap(db: Db, questionId: string): SQL {
  const live = alias(rsvpQuestionOptions, "rq_live_option");
  return sql`${db
    .select({ n: count() })
    .from(live)
    .where(
      and(eq(live.questionId, questionId), isNull(live.retiredAt)),
    )} < ${MAX_LIVE_OPTIONS_PER_QUESTION}`;
}

const readQuestions = (db: Db, where: SQL) =>
  db
    .select({
      id: rsvpQuestions.id,
      eventId: rsvpQuestions.eventId,
      kind: rsvpQuestions.kind,
      scope: rsvpQuestions.scope,
      prompt: rsvpQuestions.prompt,
      sortOrder: rsvpQuestions.sortOrder,
      rev: rsvpQuestions.rev,
      retiredAt: rsvpQuestions.retiredAt,
    })
    .from(rsvpQuestions)
    .where(where)
    .orderBy(asc(rsvpQuestions.sortOrder), asc(rsvpQuestions.createdAt), asc(rsvpQuestions.id));

const readOptions = (db: Db, questionWhere: SQL) =>
  db
    .select({
      id: rsvpQuestionOptions.id,
      questionId: rsvpQuestionOptions.questionId,
      label: rsvpQuestionOptions.label,
      sortOrder: rsvpQuestionOptions.sortOrder,
      retiredAt: rsvpQuestionOptions.retiredAt,
    })
    .from(rsvpQuestionOptions)
    .innerJoin(rsvpQuestions, eq(rsvpQuestions.id, rsvpQuestionOptions.questionId))
    .where(questionWhere)
    .orderBy(
      asc(rsvpQuestionOptions.sortOrder),
      asc(rsvpQuestionOptions.createdAt),
      asc(rsvpQuestionOptions.id),
    );

const shownOf = (shows: SQL) =>
  sql<number>`total(${families.kind} = 'guest' AND ${families.deactivatedAt} IS NULL AND ${shows})`
    .mapWith(Number)
    .as("shown");

const readCounts = (db: Db, questionWhere: SQL) =>
  unionAll(
    db
      .select({
        questionId: rsvpAnswers.questionId,
        optionId: rsvpAnswers.optionId,
        answers: count().as("answers"),
        shown: shownOf(personAnswerShows(rsvpAnswers, guests)),
      })
      .from(rsvpQuestions)
      .innerJoin(rsvpAnswers, eq(rsvpAnswers.questionId, rsvpQuestions.id))
      .innerJoin(guests, eq(guests.id, rsvpAnswers.guestId))
      .innerJoin(families, eq(families.id, guests.familyId))
      .where(questionWhere)
      .groupBy(rsvpAnswers.questionId, rsvpAnswers.optionId),
    db
      .select({
        questionId: rsvpHouseholdAnswers.questionId,
        optionId: rsvpHouseholdAnswers.optionId,
        answers: count().as("answers"),
        shown: shownOf(householdAnswerShows(rsvpHouseholdAnswers)),
      })
      .from(rsvpQuestions)
      .innerJoin(rsvpHouseholdAnswers, eq(rsvpHouseholdAnswers.questionId, rsvpQuestions.id))
      .innerJoin(families, eq(families.id, rsvpHouseholdAnswers.familyId))
      .where(questionWhere)
      .groupBy(rsvpHouseholdAnswers.questionId, rsvpHouseholdAnswers.optionId),
  );

type QuestionRead = [QuestionRow[], OptionRow[], CountRow[]];

const questionRead = (db: Db, where: SQL): BatchItem<"sqlite">[] => [
  readQuestions(db, where),
  readOptions(db, where),
  readCounts(db, where),
];

function toDtos([questions, options, counts]: QuestionRead): RsvpQuestionDto[] {
  const ofQuestion = new Map<string, number>();
  const shownOption = new Map<string, number>();
  for (const row of counts) {
    ofQuestion.set(row.questionId, (ofQuestion.get(row.questionId) ?? 0) + row.answers);
    if (row.optionId !== null) {
      shownOption.set(row.optionId, (shownOption.get(row.optionId) ?? 0) + row.shown);
    }
  }
  const byQuestion = new Map<string, RsvpQuestionOptionDto[]>();
  for (const row of options) {
    const list = byQuestion.get(row.questionId) ?? [];
    list.push({
      id: row.id,
      label: row.label,
      sortOrder: row.sortOrder,
      retired: row.retiredAt !== null,
      chosen: shownOption.has(row.id),
      shownCount: shownOption.get(row.id) ?? 0,
    });
    byQuestion.set(row.questionId, list);
  }
  return questions.map((row) => {
    const list = byQuestion.get(row.id) ?? [];
    return {
      id: row.id,
      eventId: row.eventId,
      kind: row.kind,
      scope: row.scope,
      prompt: row.prompt,
      sortOrder: row.sortOrder,
      rev: row.rev,
      retired: row.retiredAt !== null,
      answerCount: ofQuestion.get(row.id) ?? 0,
      retiredSelections: list.reduce((n, o) => (o.retired ? n + o.shownCount : n), 0),
      options: list,
    };
  });
}

function writeThenRead(
  db: Db,
  weddingId: string,
  questionId: string,
  statements: Parameters<typeof commitBatchResults>[1],
): Effect.Effect<
  { results: unknown[]; question: RsvpQuestionDto | undefined },
  RsvpMealExists,
  never
> {
  const where = ofWedding(weddingId, questionId);
  return Effect.tryPromise({
    try: () => commitBatchResults(db, [...statements, ...questionRead(db, where)]),
    catch: (error) => error,
  }).pipe(
    Effect.catch((error) =>
      isSecondLiveMeal(error) ? Effect.fail(new RsvpMealExists()) : Effect.die(error),
    ),
    Effect.map((all) => ({
      results: all.slice(0, statements.length),
      question: toDtos(all.slice(statements.length) as QuestionRead)[0],
    })),
  );
}

const refuse = <E>(
  reason: Parameters<typeof metricRsvpQuestionRefused>[0],
  error: E,
): Effect.Effect<never, E> =>
  Effect.sync(() => metricRsvpQuestionRefused(reason)).pipe(Effect.andThen(Effect.fail(error)));

const bumpRev = (
  db: Db,
  input: { weddingId: string; questionId: string },
  now: Temporal.Instant,
  guard: SQL,
) =>
  db
    .update(rsvpQuestions)
    .set({ rev: sql`${rsvpQuestions.rev} + 1`, updatedAt: now })
    .where(and(ofWedding(input.weddingId, input.questionId), guard));

export const rsvpQuestionsService = {
  /** An event's questions, retired ones included, in the organiser's order,
   *  each with its options and how many answers name it. */
  list(
    weddingId: string,
    eventId: string,
  ): Effect.Effect<RsvpQuestionDto[], RsvpEventNotFound, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const where = ofEvent(weddingId, eventId);
      const [eventRows, ...read] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .select({ id: events.id })
            .from(events)
            .where(and(eq(events.id, eventId), eq(events.weddingId, weddingId))),
          ...questionRead(db, where),
        ]),
      )) as [unknown[], ...QuestionRead];
      if (eventRows.length === 0) return yield* Effect.fail(new RsvpEventNotFound());
      return toDtos(read);
    }).pipe(Effect.withSpan("cire.rsvp_question.list"));
  },

  /**
   * Add a question at the end of the event's order, with the options it
   * starts with. The INSERT carries every rule in its own WHERE — the event
   * is this wedding's, it has room for another live question and for another
   * in all — and the options are written only where the question was, so a
   * refused question writes nothing. A second live meal question is refused
   * by the database's one-live-meal index.
   */
  create(input: {
    weddingId: string;
    eventId: string;
    kind: RsvpQuestionKind;
    scope: RsvpQuestionScope;
    prompt: string;
    options: readonly string[];
  }): Effect.Effect<
    RsvpQuestionDto,
    RsvpEventNotFound | RsvpQuestionLimit | RsvpQuestionHistoryLimit | RsvpMealExists,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, eventId } = input;
      const id = `rq_${crypto.randomUUID()}`;
      const now = Temporal.Now.instant();
      const peers = alias(rsvpQuestions, "rq_peers");
      const live = alias(rsvpQuestions, "rq_live");
      const statements: Parameters<typeof commitBatchResults>[1] = [
        db.insert(rsvpQuestions).select(
          db
            .select({
              id: bound(id, rsvpQuestions.id),
              weddingId: events.weddingId,
              eventId: events.id,
              kind: bound(input.kind, rsvpQuestions.kind),
              scope: bound(input.scope, rsvpQuestions.scope),
              prompt: bound(input.prompt, rsvpQuestions.prompt),
              sortOrder: sql`coalesce(${db
                .select({ last: max(peers.sortOrder) })
                .from(peers)
                .where(eq(peers.eventId, eventId))}, -1) + 1`.as("sort_order"),
              rev: bound(0, rsvpQuestions.rev),
              retiredAt: sql`NULL`.as("retired_at"),
              createdAt: bound(now, rsvpQuestions.createdAt),
              updatedAt: bound(now, rsvpQuestions.updatedAt),
            })
            .from(events)
            .where(
              and(
                eq(events.id, eventId),
                eq(events.weddingId, weddingId),
                sql`${db
                  .select({ n: count() })
                  .from(live)
                  .where(
                    and(eq(live.eventId, eventId), isNull(live.retiredAt)),
                  )} < ${MAX_LIVE_QUESTIONS_PER_EVENT}`,
                sql`${db
                  .select({ n: count() })
                  .from(peers)
                  .where(eq(peers.eventId, eventId))} < ${MAX_QUESTIONS_PER_EVENT}`,
              ),
            ),
        ),
      ];
      if (input.options.length > 0) {
        const rows = JSON.stringify(
          input.options.map((label) => ({ id: `rqo_${crypto.randomUUID()}`, label })),
        );
        statements.push(
          db.insert(rsvpQuestionOptions).select(
            db
              .select({
                id: sql`json_extract(value, '$.id')`.as("id"),
                questionId: rsvpQuestions.id,
                label: sql`json_extract(value, '$.label')`.as("label"),
                sortOrder: sql`key`.as("sort_order"),
                retiredAt: sql`NULL`.as("retired_at"),
                createdAt: bound(now, rsvpQuestionOptions.createdAt),
              })
              .from(rsvpQuestions)
              .innerJoin(sql`json_each(${rows})`, sql`1`)
              .where(eq(rsvpQuestions.id, id)),
          ),
        );
      }
      const { question } = yield* writeThenRead(db, weddingId, id, statements);
      if (question) {
        metricRsvpQuestionChanged("create", input.kind);
        return question;
      }
      const [eventRows, counts] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .select({ id: events.id })
            .from(events)
            .where(and(eq(events.id, eventId), eq(events.weddingId, weddingId))),
          db
            .select({
              live: sql<number>`coalesce(sum(${rsvpQuestions.retiredAt} IS NULL), 0)`.mapWith(
                Number,
              ),
              all: count(),
            })
            .from(rsvpQuestions)
            .where(eq(rsvpQuestions.eventId, eventId)),
        ]),
      )) as [unknown[], Array<{ live: number; all: number }>];
      if (eventRows.length === 0) return yield* Effect.fail(new RsvpEventNotFound());
      const [held] = counts;
      if (held && held.live < MAX_LIVE_QUESTIONS_PER_EVENT && held.all >= MAX_QUESTIONS_PER_EVENT) {
        return yield* refuse("question_history_limit", new RsvpQuestionHistoryLimit());
      }
      return yield* refuse("question_limit", new RsvpQuestionLimit());
    }).pipe(
      Effect.tapError((error) =>
        error._tag === "RsvpMealExists"
          ? Effect.sync(() => metricRsvpQuestionRefused("meal_exists"))
          : Effect.void,
      ),
      Effect.withSpan("cire.rsvp_question.create"),
    );
  },

  /** Change a question's prompt, only while no one has answered it. The prompt
   *  already stored is no change: it raises no `rev` and is never refused. */
  update(input: {
    weddingId: string;
    questionId: string;
    prompt: string;
  }): Effect.Effect<RsvpQuestionDto, RsvpQuestionNotFound | RsvpQuestionAnswered, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, questionId } = input;
      const { results, question } = yield* writeThenRead(db, weddingId, questionId, [
        db
          .update(rsvpQuestions)
          .set({
            prompt: input.prompt,
            rev: sql`${rsvpQuestions.rev} + 1`,
            updatedAt: Temporal.Now.instant(),
          })
          .where(
            and(
              ofWedding(weddingId, questionId),
              ne(rsvpQuestions.prompt, input.prompt),
              unanswered(db, questionId),
            ),
          )
          .returning({ id: rsvpQuestions.id }),
      ]).pipe(Effect.catchTag("RsvpMealExists", (error) => Effect.die(error)));
      if (!question) return yield* Effect.fail(new RsvpQuestionNotFound());
      if ((results[0] as unknown[]).length > 0) {
        metricRsvpQuestionChanged("update", question.kind);
        return question;
      }
      if (question.prompt === input.prompt) return question;
      return yield* refuse("question_answered", new RsvpQuestionAnswered());
    }).pipe(Effect.withSpan("cire.rsvp_question.update"));
  },

  /**
   * Retire a question, hiding it from guests and keeping its answers, or
   * bring it back. Bringing one back needs room among the event's live
   * questions, and a meal question needs the event to have no other live
   * one. Asking for the state it is already in changes nothing.
   */
  setRetired(input: {
    weddingId: string;
    questionId: string;
    retired: boolean;
  }): Effect.Effect<
    RsvpQuestionDto,
    RsvpQuestionNotFound | RsvpQuestionLimit | RsvpMealExists,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, questionId, retired } = input;
      const now = Temporal.Now.instant();
      const live = alias(rsvpQuestions, "rq_live");
      const { results, question } = yield* writeThenRead(db, weddingId, questionId, [
        db
          .update(rsvpQuestions)
          .set({
            retiredAt: retired ? now : null,
            updatedAt: now,
          })
          .where(
            and(
              ofWedding(weddingId, questionId),
              retired
                ? isNull(rsvpQuestions.retiredAt)
                : and(
                    isNotNull(rsvpQuestions.retiredAt),
                    sql`${db
                      .select({ n: count() })
                      .from(live)
                      .where(
                        and(
                          eq(live.eventId, outerColumn(rsvpQuestions.eventId)),
                          isNull(live.retiredAt),
                        ),
                      )} < ${MAX_LIVE_QUESTIONS_PER_EVENT}`,
                  ),
            ),
          )
          .returning({ id: rsvpQuestions.id }),
      ]);
      if (!question) return yield* Effect.fail(new RsvpQuestionNotFound());
      if ((results[0] as unknown[]).length > 0) {
        metricRsvpQuestionChanged(retired ? "retire" : "unretire", question.kind);
        return question;
      }
      if (question.retired === retired) return question;
      return yield* refuse("question_limit", new RsvpQuestionLimit());
    }).pipe(
      Effect.tapError((error) =>
        error._tag === "RsvpMealExists"
          ? Effect.sync(() => metricRsvpQuestionRefused("meal_exists"))
          : Effect.void,
      ),
      Effect.withSpan("cire.rsvp_question.setRetired"),
    );
  },

  /** Delete a question no one has answered. Its options go with it; an
   *  answered question can only be retired. */
  remove(
    weddingId: string,
    questionId: string,
  ): Effect.Effect<void, RsvpQuestionNotFound | RsvpQuestionAnswered, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [removed] = yield* dbQuery(() =>
        db
          .delete(rsvpQuestions)
          .where(and(ofWedding(weddingId, questionId), unanswered(db, questionId)))
          .returning({ kind: rsvpQuestions.kind })
          .all(),
      );
      if (removed) {
        metricRsvpQuestionChanged("remove", removed.kind);
        return;
      }
      const [found] = yield* dbQuery(() =>
        db
          .select({ id: rsvpQuestions.id })
          .from(rsvpQuestions)
          .where(ofWedding(weddingId, questionId))
          .all(),
      );
      if (!found) return yield* Effect.fail(new RsvpQuestionNotFound());
      return yield* refuse("question_answered", new RsvpQuestionAnswered());
    }).pipe(Effect.withSpan("cire.rsvp_question.remove"));
  },

  /**
   * Give the event's questions the order of `orderedIds`, in one statement:
   * each question reads its new place from one bound JSON object keyed by id,
   * and only a question whose place changed is written. An id that is not a
   * question of this event of this wedding matches no row.
   */
  reorder(input: {
    weddingId: string;
    eventId: string;
    orderedIds: readonly string[];
  }): Effect.Effect<void, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      if (input.orderedIds.length === 0) return;
      const places = JSON.stringify(
        Object.fromEntries(input.orderedIds.map((id, place) => [id, place] as const)),
      );
      const path = sql`'$."' || ${outerColumn(rsvpQuestions.id)} || '"'`;
      const place = sql`json_extract(${places}, ${path})`;
      const moved = yield* dbQuery(() =>
        db
          .update(rsvpQuestions)
          .set({ sortOrder: place, updatedAt: Temporal.Now.instant() })
          .where(
            and(
              ofEvent(input.weddingId, input.eventId),
              sql`json_type(${places}, ${path}) IS NOT NULL`,
              sql`${rsvpQuestions.sortOrder} IS NOT ${place}`,
            ),
          )
          .run(),
      );
      if (rowsChanged(moved) > 0) metricRsvpQuestionChanged("reorder", "mixed");
    }).pipe(Effect.withSpan("cire.rsvp_question.reorder"));
  },

  /**
   * Add an option at the end of a choice or meal question's options. The
   * INSERT checks the question is this wedding's, takes options, and has
   * room for another live option and another in all; the question's `rev`
   * moves only where the option was written.
   */
  addOption(input: {
    weddingId: string;
    questionId: string;
    label: string;
  }): Effect.Effect<
    RsvpQuestionDto,
    RsvpQuestionNotFound | RsvpOptionsNotAllowed | RsvpOptionLimit | RsvpOptionHistoryLimit,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, questionId } = input;
      const id = `rqo_${crypto.randomUUID()}`;
      const now = Temporal.Now.instant();
      const peers = alias(rsvpQuestionOptions, "rq_option_peers");
      const { results, question } = yield* writeThenRead(db, weddingId, questionId, [
        db
          .insert(rsvpQuestionOptions)
          .select(
            db
              .select({
                id: bound(id, rsvpQuestionOptions.id),
                questionId: rsvpQuestions.id,
                label: bound(input.label, rsvpQuestionOptions.label),
                sortOrder: sql`coalesce(${db
                  .select({ last: max(peers.sortOrder) })
                  .from(peers)
                  .where(eq(peers.questionId, questionId))}, -1) + 1`.as("sort_order"),
                retiredAt: sql`NULL`.as("retired_at"),
                createdAt: bound(now, rsvpQuestionOptions.createdAt),
              })
              .from(rsvpQuestions)
              .where(
                and(
                  ofWedding(weddingId, questionId),
                  inArray(rsvpQuestions.kind, ["single_choice", "meal"]),
                  liveOptionsBelowCap(db, questionId),
                  sql`${db
                    .select({ n: count() })
                    .from(peers)
                    .where(eq(peers.questionId, questionId))} < ${MAX_OPTIONS_PER_QUESTION}`,
                ),
              ),
          )
          .returning({ id: rsvpQuestionOptions.id }),
        bumpRev(db, input, now, optionOf(db, weddingId, questionId, id)),
      ]).pipe(Effect.catchTag("RsvpMealExists", (error) => Effect.die(error)));
      if (!question) return yield* Effect.fail(new RsvpQuestionNotFound());
      if ((results[0] as unknown[]).length > 0) {
        metricRsvpQuestionChanged("option_add", question.kind);
        return question;
      }
      if (!takesOptions(question.kind)) {
        return yield* refuse("options_not_allowed", new RsvpOptionsNotAllowed());
      }
      const liveCount = question.options.filter((o) => !o.retired).length;
      if (
        liveCount < MAX_LIVE_OPTIONS_PER_QUESTION &&
        question.options.length >= MAX_OPTIONS_PER_QUESTION
      ) {
        return yield* refuse("option_history_limit", new RsvpOptionHistoryLimit());
      }
      return yield* refuse("option_limit", new RsvpOptionLimit());
    }).pipe(Effect.withSpan("cire.rsvp_question.option.add"));
  },

  /** Change an option's label, only while no answer has chosen it. The label
   *  already stored is no change, as a prompt is in {@link update}. */
  updateOption(input: {
    weddingId: string;
    questionId: string;
    optionId: string;
    label: string;
  }): Effect.Effect<
    RsvpQuestionDto,
    RsvpQuestionNotFound | RsvpOptionNotFound | RsvpOptionAnswered,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, questionId, optionId } = input;
      const editable = optionOf(db, weddingId, questionId, optionId, ({ label }) =>
        and(ne(label, input.label), unanswered(db, questionId, optionId)),
      );
      const { results, question } = yield* writeThenRead(db, weddingId, questionId, [
        bumpRev(db, input, Temporal.Now.instant(), editable),
        db
          .update(rsvpQuestionOptions)
          .set({ label: input.label })
          .where(
            and(
              eq(rsvpQuestionOptions.id, optionId),
              eq(rsvpQuestionOptions.questionId, questionId),
              editable,
            ),
          )
          .returning({ id: rsvpQuestionOptions.id }),
      ]).pipe(Effect.catchTag("RsvpMealExists", (error) => Effect.die(error)));
      if (!question) return yield* Effect.fail(new RsvpQuestionNotFound());
      if ((results[1] as unknown[]).length > 0) {
        metricRsvpQuestionChanged("option_update", question.kind);
        return question;
      }
      const option = question.options.find((o) => o.id === optionId);
      if (!option) return yield* Effect.fail(new RsvpOptionNotFound());
      if (option.label === input.label) return question;
      return yield* refuse("option_answered", new RsvpOptionAnswered());
    }).pipe(Effect.withSpan("cire.rsvp_question.option.update"));
  },

  /**
   * Retire an option, keeping the answers that chose it for review, or bring
   * it back, which needs room among the question's live options. Asking for
   * the state it is already in changes nothing.
   */
  setOptionRetired(input: {
    weddingId: string;
    questionId: string;
    optionId: string;
    retired: boolean;
  }): Effect.Effect<
    RsvpQuestionDto,
    RsvpQuestionNotFound | RsvpOptionNotFound | RsvpOptionLimit,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, questionId, optionId, retired } = input;
      const now = Temporal.Now.instant();
      const changes = optionOf(db, weddingId, questionId, optionId, ({ retiredAt }) =>
        retired
          ? isNull(retiredAt)
          : and(isNotNull(retiredAt), liveOptionsBelowCap(db, questionId)),
      );
      const { results, question } = yield* writeThenRead(db, weddingId, questionId, [
        bumpRev(db, input, now, changes),
        db
          .update(rsvpQuestionOptions)
          .set({ retiredAt: retired ? now : null })
          .where(
            and(
              eq(rsvpQuestionOptions.id, optionId),
              eq(rsvpQuestionOptions.questionId, questionId),
              changes,
            ),
          )
          .returning({ id: rsvpQuestionOptions.id }),
      ]).pipe(Effect.catchTag("RsvpMealExists", (error) => Effect.die(error)));
      if (!question) return yield* Effect.fail(new RsvpQuestionNotFound());
      if ((results[1] as unknown[]).length > 0) {
        metricRsvpQuestionChanged(retired ? "option_retire" : "option_unretire", question.kind);
        return question;
      }
      const option = question.options.find((o) => o.id === optionId);
      if (!option) return yield* Effect.fail(new RsvpOptionNotFound());
      if (option.retired === retired) return question;
      return yield* refuse("option_limit", new RsvpOptionLimit());
    }).pipe(Effect.withSpan("cire.rsvp_question.option.setRetired"));
  },

  /** Delete an option no answer has chosen; a chosen one can only be retired. */
  removeOption(input: {
    weddingId: string;
    questionId: string;
    optionId: string;
  }): Effect.Effect<
    RsvpQuestionDto,
    RsvpQuestionNotFound | RsvpOptionNotFound | RsvpOptionAnswered,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, questionId, optionId } = input;
      const removable = optionOf(db, weddingId, questionId, optionId, () =>
        unanswered(db, questionId, optionId),
      );
      const { results, question } = yield* writeThenRead(db, weddingId, questionId, [
        bumpRev(db, input, Temporal.Now.instant(), removable),
        db
          .delete(rsvpQuestionOptions)
          .where(
            and(
              eq(rsvpQuestionOptions.id, optionId),
              eq(rsvpQuestionOptions.questionId, questionId),
              removable,
            ),
          )
          .returning({ id: rsvpQuestionOptions.id }),
      ]).pipe(Effect.catchTag("RsvpMealExists", (error) => Effect.die(error)));
      if (!question) return yield* Effect.fail(new RsvpQuestionNotFound());
      if ((results[1] as unknown[]).length > 0) {
        metricRsvpQuestionChanged("option_remove", question.kind);
        return question;
      }
      const [found] = yield* dbQuery(() =>
        db
          .select({ id: rsvpQuestionOptions.id })
          .from(rsvpQuestionOptions)
          .where(
            and(
              eq(rsvpQuestionOptions.id, optionId),
              eq(rsvpQuestionOptions.questionId, questionId),
            ),
          )
          .all(),
      );
      if (!found) return yield* Effect.fail(new RsvpOptionNotFound());
      return yield* refuse("option_answered", new RsvpOptionAnswered());
    }).pipe(Effect.withSpan("cire.rsvp_question.option.remove"));
  },
};
