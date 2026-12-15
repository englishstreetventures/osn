import {
  families,
  guestEvents,
  guests,
  rsvpAnswers,
  rsvpHouseholdAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  rsvps,
  weddings,
  type RsvpAnswerWriter,
  type RsvpQuestionKind,
  type RsvpQuestionScope,
} from "@cire/db";
import { type ConsentSource, rsvpConsentVersionFor } from "@cire/dietary";
import { jsonEachIn } from "@shared/db-utils";
import {
  and,
  count,
  eq,
  getTableName,
  inArray,
  notInArray,
  or,
  type SQL,
  sql,
  type Table,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { Effect, type Types } from "effect";

import { bound, commitBatchResults, DbService, dbQuery, outerColumn, type Db } from "../db";
import type { GuestAnswer } from "../schemas/rsvp";
import { pairKey } from "./rsvp-changes";
import { tierRankSql, TIERS } from "./tiers";

/** One answer's value: a chosen option, a text, or a yes or no. */
export type AnswerValue = { optionId: string } | { textValue: string } | { boolValue: boolean };

/** What a write needs to know of one question to check an answer to it. */
export interface QuestionFacts {
  id: string;
  eventId: string;
  kind: RsvpQuestionKind;
  scope: RsvpQuestionScope;
  rev: number;
  retired: boolean;
  options: ReadonlyArray<{ id: string; retired: boolean }>;
}

/** An answer as stored. `guestId` is null for a household answer. */
export interface StoredAnswer {
  questionId: string;
  eventId: string;
  guestId: string | null;
  optionId: string | null;
  textValue: string | null;
  boolValue: boolean | null;
}

/**
 * The questions a household can be asked and the answers it holds: every
 * question of every event one of its guests is invited to, retired ones
 * included, with every option; its person answers keyed by
 * {@link personKey}; its household answers keyed by question.
 */
export interface AnswerContext {
  questions: ReadonlyMap<string, QuestionFacts>;
  person: ReadonlyMap<string, StoredAnswer>;
  household: ReadonlyMap<string, StoredAnswer>;
}

/** An answer to a person question to write. */
export interface PersonAnswerWrite {
  questionId: string;
  eventId: string;
  guestId: string;
  rev: number;
  kind: RsvpQuestionKind;
  value: AnswerValue;
  answeredBy: RsvpAnswerWriter;
  /** Whether the guest is a plus-one, which decides the consent copy their
   *  reply must hold. */
  plusOne: boolean;
}

/** An answer to a household question to write. */
export interface HouseholdAnswerWrite {
  questionId: string;
  eventId: string;
  rev: number;
  kind: RsvpQuestionKind;
  value: AnswerValue;
  answeredBy: RsvpAnswerWriter;
}

/**
 * Everything one save writes to a household's answers. `pairs` are the
 * replies (by `pairKey`) the answers' checks read, which must commit in the
 * same D1 batch as the answers, before them.
 */
export interface AnswerWrites {
  familyId: string;
  person: readonly PersonAnswerWrite[];
  household: readonly HouseholdAnswerWrite[];
  personClears: readonly { questionId: string; guestId: string }[];
  householdClears: readonly string[];
  pairs: ReadonlySet<string>;
}

/** Why an answer is refused: it is one the writer may not give, or it was
 *  given against wording the couple has since changed. */
export type AnswerRefusal = "answer_invalid" | "question_changed";

/** The key of a person answer in {@link AnswerContext.person}. */
export const personKey = (questionId: string, guestId: string): string =>
  `${questionId}::${guestId}`;

/** An answer request's value, or null for a clear. */
export function answerValueOf(item: {
  optionId?: string;
  textValue?: string;
  boolValue?: boolean;
}): AnswerValue | null {
  if (item.optionId !== undefined) return { optionId: item.optionId };
  if (item.textValue !== undefined) return { textValue: item.textValue };
  if (item.boolValue !== undefined) return { boolValue: item.boolValue };
  return null;
}

/** Whether a stored answer already holds `value` (a clear: whether there is
 *  nothing stored). Such an answer writes nothing and is not checked. */
export function sameAnswer(stored: StoredAnswer | undefined, value: AnswerValue | null): boolean {
  if (value === null) return stored === undefined;
  if (stored === undefined) return false;
  if ("optionId" in value) return stored.optionId === value.optionId;
  if ("textValue" in value) return stored.textValue === value.textValue;
  return stored.boolValue === value.boolValue;
}

/**
 * Check one answer that changes what is stored against its question: the
 * question must be known, the value of its kind, and a chosen option one of
 * its own (`answer_invalid`); the question live and at the rev the page showed,
 * and the option live (`question_changed`). A clear needs only a known
 * question.
 */
export function checkAnswer(
  question: QuestionFacts | undefined,
  rev: number | undefined,
  value: AnswerValue | null,
): AnswerRefusal | null {
  if (question === undefined) return "answer_invalid";
  if (value === null) return null;
  const takesOption = question.kind === "single_choice" || question.kind === "meal";
  const fits = takesOption
    ? "optionId" in value
    : question.kind === "text"
      ? "textValue" in value
      : "boolValue" in value;
  if (!fits) return "answer_invalid";
  const option = "optionId" in value ? question.options.find((o) => o.id === value.optionId) : null;
  if (option === undefined) return "answer_invalid";
  if (question.retired || rev !== question.rev || option?.retired === true) {
    return "question_changed";
  }
  return null;
}

/**
 * `table AS alias` for a raw SQL template, which renders an aliased table as
 * its alias alone.
 */
export const aliased = (table: Table, named: Table): SQL =>
  sql`${table} AS ${sql.identifier(getTableName(named))}`;

function goldFor(familyId: SQL): SQL {
  const family = alias(families, "answer_tier_family");
  const wedding = alias(weddings, "answer_tier_wedding");
  return sql`(SELECT ${tierRankSql(wedding.tier)} FROM ${aliased(families, family)} INNER JOIN ${aliased(weddings, wedding)} ON ${wedding.id} = ${family.weddingId} WHERE ${family.id} = ${familyId}) >= ${TIERS.indexOf("gold")}`;
}

/**
 * The SQL read behind {@link AnswerContext}: three JSON arrays for the
 * household `familyId` names (a column of the outer select). Questions are
 * those of its guests' events in its own wedding; options and answers come
 * whole, since a household holds at most a few dozen.
 */
export function answerContextColumns(familyId: SQL) {
  const question = alias(rsvpQuestions, "ctx_question");
  const option = alias(rsvpQuestionOptions, "ctx_option");
  const invite = alias(guestEvents, "ctx_invite");
  const member = alias(guests, "ctx_member");
  const owner = alias(families, "ctx_family");
  const person = alias(rsvpAnswers, "ctx_person");
  const household = alias(rsvpHouseholdAnswers, "ctx_household");
  const options = sql`json((SELECT json_group_array(json_object('id', ${option.id}, 'retired', ${option.retiredAt} IS NOT NULL)) FROM ${aliased(rsvpQuestionOptions, option)} WHERE ${option.questionId} = ${question.id}))`;
  return {
    questions:
      sql<string>`(SELECT json_group_array(json_object('id', ${question.id}, 'eventId', ${question.eventId}, 'kind', ${question.kind}, 'scope', ${question.scope}, 'rev', ${question.rev}, 'retired', ${question.retiredAt} IS NOT NULL, 'options', ${options})) FROM ${aliased(rsvpQuestions, question)} WHERE ${question.weddingId} = (SELECT ${owner.weddingId} FROM ${aliased(families, owner)} WHERE ${owner.id} = ${familyId}) AND ${question.eventId} IN (SELECT ${invite.eventId} FROM ${aliased(guestEvents, invite)} INNER JOIN ${aliased(guests, member)} ON ${member.id} = ${invite.guestId} WHERE ${member.familyId} = ${familyId}))`.as(
        "answer_questions",
      ),
    person:
      sql<string>`(SELECT json_group_array(json_object('questionId', ${person.questionId}, 'eventId', ${person.eventId}, 'guestId', ${person.guestId}, 'optionId', ${person.optionId}, 'textValue', ${person.textValue}, 'boolValue', ${person.boolValue})) FROM ${aliased(rsvpAnswers, person)} INNER JOIN ${aliased(guests, member)} ON ${member.id} = ${person.guestId} WHERE ${member.familyId} = ${familyId})`.as(
        "answer_person",
      ),
    household:
      sql<string>`(SELECT json_group_array(json_object('questionId', ${household.questionId}, 'eventId', ${household.eventId}, 'guestId', NULL, 'optionId', ${household.optionId}, 'textValue', ${household.textValue}, 'boolValue', ${household.boolValue})) FROM ${aliased(rsvpHouseholdAnswers, household)} WHERE ${household.familyId} = ${familyId})`.as(
        "answer_household",
      ),
  };
}

interface RawStored {
  questionId: string;
  eventId: string;
  guestId: string | null;
  optionId: string | null;
  textValue: string | null;
  boolValue: number | null;
}

interface RawQuestion {
  id: string;
  eventId: string;
  kind: RsvpQuestionKind;
  scope: RsvpQuestionScope;
  rev: number;
  retired: number;
  options: Array<{ id: string; retired: number }>;
}

const stored = (row: RawStored): StoredAnswer => ({
  questionId: row.questionId,
  eventId: row.eventId,
  guestId: row.guestId,
  optionId: row.optionId,
  textValue: row.textValue,
  boolValue: row.boolValue === null ? null : row.boolValue === 1,
});

/** Decode the row {@link answerContextColumns} reads. */
export function decodeAnswerContext(row: {
  questions: string;
  person: string;
  household: string;
}): AnswerContext {
  const questions = (JSON.parse(row.questions) as RawQuestion[]).map((q): QuestionFacts => ({
    id: q.id,
    eventId: q.eventId,
    kind: q.kind,
    scope: q.scope,
    rev: q.rev,
    retired: q.retired === 1,
    options: q.options.map((o) => ({ id: o.id, retired: o.retired === 1 })),
  }));
  const person = (JSON.parse(row.person) as RawStored[]).map(stored);
  const household = (JSON.parse(row.household) as RawStored[]).map(stored);
  return {
    questions: new Map(questions.map((q) => [q.id, q])),
    person: new Map(person.map((a) => [personKey(a.questionId, a.guestId ?? ""), a])),
    household: new Map(household.map((a) => [a.questionId, a])),
  };
}

const answerRow = sql.raw("answer_row");
const field = (name: string): SQL => sql.raw(`json_extract(answer_row.value, '$.${name}')`);

function valueFields(value: AnswerValue) {
  return {
    o: "optionId" in value ? value.optionId : null,
    t: "textValue" in value ? value.textValue : null,
    b: "boolValue" in value ? value.boolValue : null,
  };
}

function liveAt(): SQL {
  const question = alias(rsvpQuestions, "guard_question");
  const option = alias(rsvpQuestionOptions, "guard_option");
  return sql`EXISTS (SELECT 1 FROM ${aliased(rsvpQuestions, question)} WHERE ${question.id} = ${field("q")} AND ${question.eventId} = ${field("e")} AND ${question.retiredAt} IS NULL AND ${question.rev} = ${field("rev")}) AND (${field("o")} IS NULL OR EXISTS (SELECT 1 FROM ${aliased(rsvpQuestionOptions, option)} WHERE ${option.id} = ${field("o")} AND ${option.questionId} = ${field("q")} AND ${option.retiredAt} IS NULL))`;
}

function consentCovers(
  reply: { consentSource: AnySQLiteColumn; dietaryConsentVersion: AnySQLiteColumn },
  plusOne: SQL,
): SQL {
  const sources: ConsentSource[] = ["guest", "inviter_attested", "organiser_attested"];
  return sql`(${sql.join(
    sources.map(
      (source) =>
        sql`(${reply.consentSource} = ${source} AND ${reply.dietaryConsentVersion} = CASE WHEN ${plusOne} THEN ${rsvpConsentVersionFor(source, true)} ELSE ${rsvpConsentVersionFor(source, false)} END)`,
    ),
    sql` OR `,
  )})`;
}

function memberConsentCovers(familyId: string, eventId: SQL): SQL {
  const reply = alias(rsvps, "guard_member_reply");
  const member = alias(guests, "guard_member");
  return sql`EXISTS (SELECT 1 FROM ${aliased(guests, member)} CROSS JOIN ${aliased(rsvps, reply)} ON ${reply.guestId} = ${member.id} WHERE ${member.familyId} = ${familyId} AND ${reply.eventId} = ${eventId} AND ${member.plusOneOfGuestId} IS NULL AND ${consentCovers(reply, sql`0`)})`;
}

function householdAttends(familyId: string, eventId: SQL): SQL {
  const reply = alias(rsvps, "guard_attending_reply");
  const member = alias(guests, "guard_attending_member");
  const invite = alias(guestEvents, "guard_attending_invite");
  return sql`EXISTS (SELECT 1 FROM ${aliased(guests, member)} CROSS JOIN ${aliased(rsvps, reply)} ON ${reply.guestId} = ${member.id} INNER JOIN ${aliased(guestEvents, invite)} ON ${invite.guestId} = ${reply.guestId} AND ${invite.eventId} = ${reply.eventId} WHERE ${member.familyId} = ${familyId} AND ${reply.eventId} = ${eventId} AND ${reply.status} = 'attending')`;
}

/** See {@link answerStatements}. */
export interface AnswerStatements {
  clears: BatchItem<"sqlite">[];
  upserts: BatchItem<"sqlite">[];
}

/**
 * The statements one save's answers take, in two lists: the clears, which go
 * before the replies they ride with, and the upserts, which go after them.
 *
 * Each upsert writes every row of its kind from one bound JSON list. Each row
 * repeats, inside the statement, the checks the caller made on its read: the
 * question still live, at the rev the page showed, its option still live; for
 * a person answer, the guest still invited, their reply attending and holding
 * consent that covers answers; for a household answer, some reply
 * of the household attending and a member's reply holding consent that covers
 * answers. A row failing any of them writes NULL into the NOT NULL
 * `answered_by`, which fails the statement and with it the D1 batch, so the
 * save writes nothing ({@link isAnswerGuardRefusal}). Nothing else writes NULL
 * there: every other value is one of three literals.
 */
export function answerStatements(db: Db, writes: AnswerWrites, now: Date): AnswerStatements {
  const clears: BatchItem<"sqlite">[] = [];
  const upserts: BatchItem<"sqlite">[] = [];
  if (writes.personClears.length > 0) {
    clears.push(
      db
        .delete(rsvpAnswers)
        .where(
          inArray(
            sql`${rsvpAnswers.questionId} || char(31) || ${rsvpAnswers.guestId}`,
            jsonEachIn(writes.personClears.map((c) => `${c.questionId}\u001f${c.guestId}`)),
          ),
        ),
    );
  }
  if (writes.householdClears.length > 0) {
    clears.push(
      db
        .delete(rsvpHouseholdAnswers)
        .where(
          and(
            eq(rsvpHouseholdAnswers.familyId, writes.familyId),
            inArray(rsvpHouseholdAnswers.questionId, jsonEachIn(writes.householdClears)),
          ),
        ),
    );
  }
  if (writes.person.length > 0) {
    const reply = alias(rsvps, "guard_reply");
    const invite = alias(guestEvents, "guard_invite");
    const rows = JSON.stringify(
      writes.person.map((w) => ({
        q: w.questionId,
        e: w.eventId,
        g: w.guestId,
        rev: w.rev,
        ...valueFields(w.value),
        by: w.answeredBy,
        p: w.plusOne ? 1 : 0,
      })),
    );
    const guard = sql`${liveAt()} AND EXISTS (SELECT 1 FROM ${aliased(guestEvents, invite)} WHERE ${invite.guestId} = ${field("g")} AND ${invite.eventId} = ${field("e")}) AND EXISTS (SELECT 1 FROM ${aliased(rsvps, reply)} WHERE ${reply.guestId} = ${field("g")} AND ${reply.eventId} = ${field("e")} AND ${reply.status} = 'attending' AND ${consentCovers(reply, field("p"))})`;
    upserts.push(
      db
        .insert(rsvpAnswers)
        .select(
          db
            .select({
              questionId: sql`${field("q")}`.as("question_id"),
              eventId: sql`${field("e")}`.as("event_id"),
              guestId: sql`${field("g")}`.as("guest_id"),
              optionId: sql`${field("o")}`.as("option_id"),
              textValue: sql`${field("t")}`.as("text_value"),
              boolValue: sql`${field("b")}`.as("bool_value"),
              answeredBy: sql`CASE WHEN ${guard} THEN ${field("by")} END`.as("answered_by"),
              updatedAt: bound(now, rsvpAnswers.updatedAt),
            })
            .from(sql`json_each(${rows}) AS ${answerRow}`)
            .where(sql`1`),
        )
        .onConflictDoUpdate({
          target: [rsvpAnswers.questionId, rsvpAnswers.guestId],
          set: {
            eventId: sql`excluded.event_id`,
            optionId: sql`excluded.option_id`,
            textValue: sql`excluded.text_value`,
            boolValue: sql`excluded.bool_value`,
            answeredBy: sql`excluded.answered_by`,
            updatedAt: sql`excluded.updated_at`,
          },
        }),
    );
  }
  if (writes.household.length > 0) {
    const rows = JSON.stringify(
      writes.household.map((w) => ({
        q: w.questionId,
        e: w.eventId,
        rev: w.rev,
        ...valueFields(w.value),
        by: w.answeredBy,
      })),
    );
    const guard = sql`${liveAt()} AND ${householdAttends(writes.familyId, field("e"))} AND ${memberConsentCovers(writes.familyId, field("e"))}`;
    upserts.push(
      db
        .insert(rsvpHouseholdAnswers)
        .select(
          db
            .select({
              questionId: sql`${field("q")}`.as("question_id"),
              eventId: sql`${field("e")}`.as("event_id"),
              familyId: bound(writes.familyId, rsvpHouseholdAnswers.familyId),
              optionId: sql`${field("o")}`.as("option_id"),
              textValue: sql`${field("t")}`.as("text_value"),
              boolValue: sql`${field("b")}`.as("bool_value"),
              answeredBy: sql`CASE WHEN ${guard} THEN ${field("by")} END`.as("answered_by"),
              updatedAt: bound(now, rsvpHouseholdAnswers.updatedAt),
            })
            .from(sql`json_each(${rows}) AS ${answerRow}`)
            .where(sql`1`),
        )
        .onConflictDoUpdate({
          target: [rsvpHouseholdAnswers.questionId, rsvpHouseholdAnswers.familyId],
          set: {
            eventId: sql`excluded.event_id`,
            optionId: sql`excluded.option_id`,
            textValue: sql`excluded.text_value`,
            boolValue: sql`excluded.bool_value`,
            answeredBy: sql`excluded.answered_by`,
            updatedAt: sql`excluded.updated_at`,
          },
        }),
    );
  }
  return { clears, upserts };
}

/**
 * Whether the reply `guestId` gives for `eventId` holds answers its consent
 * record stands behind: the guest's own, or, for a household member, the
 * household's on that event.
 */
export function holdsAnswers(guestId: string, eventId: string): SQL {
  const person = alias(rsvpAnswers, "held_person");
  const household = alias(rsvpHouseholdAnswers, "held_household");
  const self = alias(guests, "held_guest");
  return sql`(EXISTS (SELECT 1 FROM ${aliased(rsvpAnswers, person)} WHERE ${person.guestId} = ${guestId} AND ${person.eventId} = ${eventId}) OR EXISTS (SELECT 1 FROM ${aliased(rsvpHouseholdAnswers, household)} INNER JOIN ${aliased(guests, self)} ON ${self.familyId} = ${household.familyId} WHERE ${self.id} = ${guestId} AND ${self.plusOneOfGuestId} IS NULL AND ${household.eventId} = ${eventId}))`;
}

/**
 * Whether the reply row being written already holds consent that covers
 * answers for a guest, or a plus-one when `isPlusOne`: the RSVP copy its own
 * writer ticks. The SQL twin of `consentCoversAnswers`.
 */
export function storedConsentCovers(isPlusOne: boolean): SQL {
  return consentCovers(rsvps, isPlusOne ? sql`1` : sql`0`);
}

/**
 * Whether a person answer of the outer query shows: the reply behind it
 * attends and holds a consent record. Every reader of answers, the household's
 * own invite and the couple's alike, goes through this and
 * {@link householdAnswerShows}.
 */
export function personAnswerShows(answer: {
  guestId: AnySQLiteColumn;
  eventId: AnySQLiteColumn;
}): SQL {
  const reply = alias(rsvps, "seen_reply");
  return sql`EXISTS (SELECT 1 FROM ${aliased(rsvps, reply)} WHERE ${reply.guestId} = ${answer.guestId} AND ${reply.eventId} = ${answer.eventId} AND ${reply.status} = 'attending' AND ${reply.dietaryConsentVersion} IS NOT NULL)`;
}

/**
 * Whether a household answer of the outer query shows: someone of the
 * household still invited to the event attends it, and a member's own reply to
 * it, not only a plus-one's, holds a consent record. `CROSS JOIN` makes SQLite
 * start from the household's few guests; left to choose, it reads every reply
 * to the event once per answer.
 */
export function householdAnswerShows(answer: {
  familyId: AnySQLiteColumn;
  eventId: AnySQLiteColumn;
}): SQL {
  const attendingReply = alias(rsvps, "seen_attending_reply");
  const attendingMember = alias(guests, "seen_attending_member");
  const attendingInvite = alias(guestEvents, "seen_attending_invite");
  const consentReply = alias(rsvps, "seen_consent_reply");
  const consentMember = alias(guests, "seen_consent_member");
  return sql`(EXISTS (SELECT 1 FROM ${aliased(guests, attendingMember)} CROSS JOIN ${aliased(rsvps, attendingReply)} ON ${attendingReply.guestId} = ${attendingMember.id} INNER JOIN ${aliased(guestEvents, attendingInvite)} ON ${attendingInvite.guestId} = ${attendingReply.guestId} AND ${attendingInvite.eventId} = ${attendingReply.eventId} WHERE ${attendingMember.familyId} = ${answer.familyId} AND ${attendingReply.eventId} = ${answer.eventId} AND ${attendingReply.status} = 'attending') AND EXISTS (SELECT 1 FROM ${aliased(guests, consentMember)} CROSS JOIN ${aliased(rsvps, consentReply)} ON ${consentReply.guestId} = ${consentMember.id} WHERE ${consentMember.familyId} = ${answer.familyId} AND ${consentReply.eventId} = ${answer.eventId} AND ${consentMember.plusOneOfGuestId} IS NULL AND ${consentReply.dietaryConsentVersion} IS NOT NULL))`;
}

/**
 * The household's answers as it may see them, as one JSON array, or NULL
 * while its wedding is below gold. An answer shows only while its question is
 * live and the replies behind it let it ({@link personAnswerShows},
 * {@link householdAnswerShows}). `familyId` is a column of the outer select.
 */
export function guestAnswersJson(familyId: SQL): SQL<string | null> {
  const person = alias(rsvpAnswers, "seen_person");
  const household = alias(rsvpHouseholdAnswers, "seen_household");
  const question = alias(rsvpQuestions, "seen_question");
  const option = alias(rsvpQuestionOptions, "seen_option");
  const member = alias(guests, "seen_member");
  const answerJson = (row: AnswerColumns, guestId: SQL) =>
    sql`json_object('questionId', ${row.questionId}, 'eventId', ${row.eventId}, 'guestId', ${guestId}, 'optionId', ${row.optionId}, 'textValue', ${row.textValue}, 'boolValue', ${row.boolValue}, 'optionRetired', ${option.retiredAt} IS NOT NULL, 'retiredLabel', CASE WHEN ${option.retiredAt} IS NOT NULL THEN ${option.label} END)`;
  const personRows = sql`SELECT ${answerJson(person, sql`${person.guestId}`)} AS answer FROM ${aliased(rsvpAnswers, person)} INNER JOIN ${aliased(guests, member)} ON ${member.id} = ${person.guestId} INNER JOIN ${aliased(rsvpQuestions, question)} ON ${question.id} = ${person.questionId} LEFT JOIN ${aliased(rsvpQuestionOptions, option)} ON ${option.id} = ${person.optionId} WHERE ${member.familyId} = ${familyId} AND ${question.retiredAt} IS NULL AND ${personAnswerShows(person)}`;
  const householdRows = sql`SELECT ${answerJson(household, sql`NULL`)} AS answer FROM ${aliased(rsvpHouseholdAnswers, household)} INNER JOIN ${aliased(rsvpQuestions, question)} ON ${question.id} = ${household.questionId} LEFT JOIN ${aliased(rsvpQuestionOptions, option)} ON ${option.id} = ${household.optionId} WHERE ${household.familyId} = ${familyId} AND ${question.retiredAt} IS NULL AND ${householdAnswerShows(household)}`;
  return sql<
    string | null
  >`CASE WHEN ${goldFor(familyId)} THEN (SELECT json_group_array(json(answer)) FROM (${personRows} UNION ALL ${householdRows})) END`;
}

interface AnswerColumns {
  questionId: AnySQLiteColumn;
  eventId: AnySQLiteColumn;
  optionId: AnySQLiteColumn;
  textValue: AnySQLiteColumn;
  boolValue: AnySQLiteColumn;
}

interface RawGuestAnswer {
  questionId: string;
  eventId: string;
  guestId: string | null;
  optionId: string | null;
  textValue: string | null;
  boolValue: number | null;
  optionRetired: number;
  retiredLabel: string | null;
}

/** Decode {@link guestAnswersJson}: undefined while the wedding is below gold. */
export function decodeGuestAnswers(json: string | null): GuestAnswer[] | undefined {
  if (json === null) return undefined;
  return (JSON.parse(json) as RawGuestAnswer[]).map((row) => {
    const answer: Types.Mutable<GuestAnswer> = {
      questionId: row.questionId,
      eventId: row.eventId,
      guestId: row.guestId,
      optionId: row.optionId,
      textValue: row.textValue,
      boolValue: row.boolValue === null ? null : row.boolValue === 1,
      optionRetired: row.optionRetired === 1,
    };
    if (row.retiredLabel !== null) answer.retiredLabel = row.retiredLabel;
    return answer;
  });
}

/** One live question as the invite shows it, with its live options. */
export interface GuestQuestion {
  id: string;
  eventId: string;
  kind: RsvpQuestionKind;
  scope: RsvpQuestionScope;
  prompt: string;
  rev: number;
  options: Array<{ id: string; label: string }>;
}

/**
 * The live questions of every event the household's guests are invited to,
 * in each event's order, with their live options in theirs, as one JSON
 * array; NULL while the wedding is below gold. `familyId` is a column of the
 * outer select.
 */
export function guestQuestionsJson(familyId: SQL): SQL<string | null> {
  const question = alias(rsvpQuestions, "asked_question");
  const option = alias(rsvpQuestionOptions, "asked_option");
  const invite = alias(guestEvents, "asked_invite");
  const member = alias(guests, "asked_member");
  const owner = alias(families, "asked_family");
  const options = sql`json((SELECT json_group_array(json_object('id', id, 'label', label)) FROM (SELECT ${option.id} AS id, ${option.label} AS label FROM ${aliased(rsvpQuestionOptions, option)} WHERE ${option.questionId} = ${question.id} AND ${option.retiredAt} IS NULL ORDER BY ${option.sortOrder}, ${option.createdAt}, ${option.id})))`;
  const rows = sql`SELECT json_object('id', ${question.id}, 'eventId', ${question.eventId}, 'kind', ${question.kind}, 'scope', ${question.scope}, 'prompt', ${question.prompt}, 'rev', ${question.rev}, 'options', ${options}) AS asked FROM ${aliased(rsvpQuestions, question)} WHERE ${question.retiredAt} IS NULL AND ${question.weddingId} = (SELECT ${owner.weddingId} FROM ${aliased(families, owner)} WHERE ${owner.id} = ${familyId}) AND ${question.eventId} IN (SELECT ${invite.eventId} FROM ${aliased(guestEvents, invite)} INNER JOIN ${aliased(guests, member)} ON ${member.id} = ${invite.guestId} WHERE ${member.familyId} = ${familyId}) ORDER BY ${question.sortOrder}, ${question.createdAt}, ${question.id}`;
  return sql<
    string | null
  >`CASE WHEN ${goldFor(familyId)} THEN (SELECT json_group_array(json(asked)) FROM (${rows})) END`;
}

/** Decode {@link guestQuestionsJson}: undefined while the wedding is below gold. */
export function decodeGuestQuestions(json: string | null): GuestQuestion[] | undefined {
  if (json === null) return undefined;
  return JSON.parse(json) as GuestQuestion[];
}

/** One answer as a writer sent it. A person answer names its guest, unless
 *  the planner is given the guest every person answer is for. */
export interface AnswerRequest {
  questionId: string;
  guestId?: string;
  rev?: number;
  optionId?: string;
  textValue?: string;
  boolValue?: boolean;
  clear?: true;
}

/** A reply of the same save, after dedup, as the planner reads it. */
export interface PlannedReply {
  guestId: string;
  eventId: string;
  status: "attending" | "declined" | "maybe";
  /** Whether the reply carries consent that covers answers: the box ticked
   *  beside the RSVP copy its writer is shown (`consentCoversAnswers`). */
  covers: boolean;
}

/** What {@link planAnswers} reads. */
export interface AnswerPlanInput {
  familyId: string;
  requests: readonly AnswerRequest[];
  replies: readonly PlannedReply[];
  /** The household's guests, each with whether they are a plus-one. */
  guests: ReadonlyMap<string, { plusOne: boolean }>;
  /** The stored status of each of the household's invitations, by `pairKey`. */
  storedStatus: ReadonlyMap<string, string>;
  context: AnswerContext;
  answeredBy: (guestId: string | null) => RsvpAnswerWriter;
  /** The guest a person answer without `guestId` is for (the organiser's
   *  URL guest); without it such an answer is refused. */
  defaultGuestId?: string;
  /** The guest whose reply a household answer's change is logged on, when
   *  their reply of that event is in the save. */
  actorGuestId?: string | null;
}

/** A save's answers, checked: what to write, the replies that carry an
 *  answer (whose ticked box stamps consent), and the replies whose answers
 *  change (logged as edits). */
export interface AnswerPlan {
  writes: AnswerWrites;
  carrying: ReadonlySet<string>;
  changed: ReadonlySet<string>;
}

/**
 * Check a save's answers against its replies and the household's stored
 * questions and answers, and plan their writes. Refuses `answer_invalid` for
 * an answer the household may not give — to a question it is not asked, of
 * the wrong kind or scope, for a guest whose reply is not in the save or does
 * not attend, or for a household with no reply of that event in the save, or
 * none attending; `question_changed` for one given to wording that has moved
 * on; `consent_required` for one whose reply carries no consent that covers
 * answers (for a household answer, no member's reply of that event does).
 *
 * Only an answer that differs from the stored one is checked against its
 * question and written: an unchanged answer, a retired choice included, is
 * a no-op, though its consent is still required. A request naming one answer
 * twice keeps its last. The SQL repeats each check inside the write.
 */
export function planAnswers(
  input: AnswerPlanInput,
): AnswerPlan | AnswerRefusal | "consent_required" {
  const byAnswer = new Map<string, AnswerRequest>();
  for (const request of input.requests) {
    const key = `${request.questionId}::${request.guestId ?? ""}`;
    byAnswer.delete(key);
    byAnswer.set(key, request);
  }
  const replies = new Map(input.replies.map((r) => [pairKey(r.guestId, r.eventId), r]));
  const attends = (eventId: string): boolean =>
    [...input.guests.keys()].some((guestId) => {
      const key = pairKey(guestId, eventId);
      return (replies.get(key)?.status ?? input.storedStatus.get(key)) === "attending";
    });
  const person: PersonAnswerWrite[] = [];
  const household: HouseholdAnswerWrite[] = [];
  const personClears: { questionId: string; guestId: string }[] = [];
  const householdClears: string[] = [];
  const pairs = new Set<string>();
  const carrying = new Set<string>();
  const changed = new Set<string>();
  let consentMissing = false;

  for (const request of byAnswer.values()) {
    const question = input.context.questions.get(request.questionId);
    if (question === undefined) return "answer_invalid";
    const value = answerValueOf(request);
    if (question.scope === "person") {
      const guestId = request.guestId ?? input.defaultGuestId;
      if (guestId === undefined || !input.guests.has(guestId)) return "answer_invalid";
      const key = pairKey(guestId, question.eventId);
      const reply = replies.get(key);
      if (reply === undefined) return "answer_invalid";
      if (!sameAnswer(input.context.person.get(personKey(question.id, guestId)), value)) {
        const refusal = checkAnswer(question, request.rev, value);
        if (refusal !== null) return refusal;
        changed.add(key);
        if (value === null) {
          personClears.push({ questionId: question.id, guestId });
        } else {
          if (reply.status !== "attending") return "answer_invalid";
          pairs.add(key);
          person.push({
            questionId: question.id,
            eventId: question.eventId,
            guestId,
            rev: question.rev,
            kind: question.kind,
            value,
            answeredBy: input.answeredBy(guestId),
            plusOne: input.guests.get(guestId)?.plusOne === true,
          });
        }
      }
      if (value !== null) {
        carrying.add(key);
        if (!reply.covers) consentMissing = true;
      }
      continue;
    }
    if (request.guestId !== undefined) return "answer_invalid";
    const ofEvent = input.replies.filter((r) => r.eventId === question.eventId);
    const first = ofEvent[0];
    if (first === undefined) return "answer_invalid";
    const members = ofEvent.filter((r) => input.guests.get(r.guestId)?.plusOne !== true);
    if (!sameAnswer(input.context.household.get(question.id), value)) {
      const refusal = checkAnswer(question, request.rev, value);
      if (refusal !== null) return refusal;
      const actor = ofEvent.find((r) => r.guestId === input.actorGuestId) ?? first;
      changed.add(pairKey(actor.guestId, actor.eventId));
      if (value === null) {
        householdClears.push(question.id);
      } else {
        if (!attends(question.eventId)) return "answer_invalid";
        for (const r of ofEvent) pairs.add(pairKey(r.guestId, r.eventId));
        household.push({
          questionId: question.id,
          eventId: question.eventId,
          rev: question.rev,
          kind: question.kind,
          value,
          answeredBy: input.answeredBy(null),
        });
      }
    }
    if (value !== null) {
      for (const r of members) carrying.add(pairKey(r.guestId, r.eventId));
      if (!members.some((r) => r.covers)) consentMissing = true;
    }
  }
  if (consentMissing) return "consent_required";
  return {
    writes: { familyId: input.familyId, person, household, personClears, householdClears, pairs },
    carrying,
    changed,
  };
}

/**
 * Remove the household answers no one is left to give: those of a wedding's
 * households with no guest invited to the question's event any more. A
 * person answer goes with its guest's invitation by the schema's cascade; a
 * household answer has no such key, so whoever removes invitations runs this
 * after them, in the same commit.
 */
export function sweepHouseholdAnswers(db: Db, weddingId: string): BatchItem<"sqlite"> {
  const member = alias(guests, "sweep_member");
  const invite = alias(guestEvents, "sweep_invite");
  return db
    .delete(rsvpHouseholdAnswers)
    .where(
      and(
        inArray(
          rsvpHouseholdAnswers.familyId,
          db.select({ id: families.id }).from(families).where(eq(families.weddingId, weddingId)),
        ),
        sql`NOT EXISTS (SELECT 1 FROM ${aliased(guests, member)} INNER JOIN ${aliased(guestEvents, invite)} ON ${invite.guestId} = ${member.id} WHERE ${member.familyId} = ${outerColumn(rsvpHouseholdAnswers.familyId)} AND ${invite.eventId} = ${outerColumn(rsvpHouseholdAnswers.eventId)})`,
      ),
    );
}

/**
 * How many stored answers a change to the guest list or the schedule would
 * delete: the person answers of removed guests, removed (guest, event)
 * invitations and removed events, and the household answers of removed
 * events and of households left with no guest invited to the event. One batch
 * of two counts, only when the change removes one of the three. `stillInvited` is
 * every (family, event) with a guest invited after the change, or `null` for a
 * change that leaves the guest list as it is. Every list rides as one bound
 * `json_each` parameter.
 */
export function answersLoss(
  weddingId: string,
  removed: {
    guestIds: readonly string[];
    eventIds: readonly string[];
    links: readonly { guestId: string; eventId: string }[];
    stillInvited: readonly { familyId: string; eventId: string }[] | null;
  },
): Effect.Effect<number, never, DbService> {
  return Effect.gen(function* () {
    if (
      removed.guestIds.length === 0 &&
      removed.eventIds.length === 0 &&
      removed.links.length === 0
    ) {
      return 0;
    }
    const db = yield* DbService;
    const pairs = removed.links.map((link) => `${link.guestId}\u001f${link.eventId}`);
    const kept = removed.stillInvited?.map((k) => `${k.familyId}\u001f${k.eventId}`) ?? null;
    const lostHousehold =
      kept === null
        ? inArray(rsvpHouseholdAnswers.eventId, jsonEachIn(removed.eventIds))
        : or(
            inArray(rsvpHouseholdAnswers.eventId, jsonEachIn(removed.eventIds)),
            notInArray(
              sql`${rsvpHouseholdAnswers.familyId} || char(31) || ${rsvpHouseholdAnswers.eventId}`,
              jsonEachIn(kept),
            ),
          );
    const [personRows, householdRows] = (yield* dbQuery(() =>
      commitBatchResults(db, [
        db
          .select({ n: count() })
          .from(rsvpAnswers)
          .innerJoin(guests, eq(guests.id, rsvpAnswers.guestId))
          .innerJoin(families, eq(families.id, guests.familyId))
          .where(
            and(
              eq(families.weddingId, weddingId),
              or(
                inArray(rsvpAnswers.guestId, jsonEachIn(removed.guestIds)),
                inArray(rsvpAnswers.eventId, jsonEachIn(removed.eventIds)),
                inArray(
                  sql`${rsvpAnswers.guestId} || char(31) || ${rsvpAnswers.eventId}`,
                  jsonEachIn(pairs),
                ),
              ),
            ),
          ),
        db
          .select({ n: count() })
          .from(rsvpHouseholdAnswers)
          .innerJoin(families, eq(families.id, rsvpHouseholdAnswers.familyId))
          .where(and(eq(families.weddingId, weddingId), lostHousehold)),
      ]),
    )) as [{ n: number }[], { n: number }[]];
    return Number(personRows[0]?.n ?? 0) + Number(householdRows[0]?.n ?? 0);
  }).pipe(Effect.withSpan("cire.rsvp.answers.loss"));
}

/** The preview's warning for a change that deletes answers to the couple's
 *  questions, or `null` when it deletes none. A revert restores guests and
 *  events from a before-image that holds no answers, so the loss is final. */
export function answersLossWarning(lost: number): string | null {
  if (lost === 0) return null;
  return `This change deletes ${lost} ${lost === 1 ? "answer" : "answers"} to your RSVP questions. Reverting it does not bring them back.`;
}
