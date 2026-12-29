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
import type { Temporal } from "@shared/temporal";
import {
  and,
  count,
  eq,
  exists,
  getTableName,
  inArray,
  isNotNull,
  not,
  or,
  type SQL,
  sql,
  type Table,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias, type AnySQLiteColumn, SQLiteDialect } from "drizzle-orm/sqlite-core";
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

const onGold = (tier: SQL): SQL =>
  sql`${tierRankSql(tier)} >= ${sql.raw(String(TIERS.indexOf("gold")))}`;

function goldFor(familyId: string): SQL {
  const family = alias(families, "answer_tier_family");
  const wedding = alias(weddings, "answer_tier_wedding");
  return sql`EXISTS (SELECT 1 FROM ${aliased(families, family)} INNER JOIN ${aliased(weddings, wedding)} ON ${wedding.id} = ${family.weddingId} WHERE ${family.id} = ${familyId} AND ${onGold(sql`${wedding.tier}`)})`;
}

/** The household a read is for: its id, its wedding's id and its wedding's
 *  tier, each a column of the row the read hangs off or a bound value. */
export interface HouseholdRef {
  familyId: SQL;
  weddingId: SQL;
  tier: SQL;
}

/**
 * The SQL read behind {@link AnswerContext}: three JSON arrays for one
 * household, to spread into a select of its row. The questions are those of
 * `questionIds` asked at an event of its guests, in its own wedding, each with
 * every option; a question left out is one the household is not asked. The
 * answers come whole, since a household holds at most a few dozen.
 */
export function answerContextColumns(
  { familyId, weddingId }: Pick<HouseholdRef, "familyId" | "weddingId">,
  questionIds: readonly string[],
) {
  const question = alias(rsvpQuestions, "ctx_question");
  const option = alias(rsvpQuestionOptions, "ctx_option");
  const invite = alias(guestEvents, "ctx_invite");
  const member = alias(guests, "ctx_member");
  const person = alias(rsvpAnswers, "ctx_person");
  const household = alias(rsvpHouseholdAnswers, "ctx_household");
  const options = sql`json((SELECT json_group_array(json_object('id', ${option.id}, 'retired', ${option.retiredAt} IS NOT NULL)) FROM ${aliased(rsvpQuestionOptions, option)} WHERE ${option.questionId} = ${question.id}))`;
  return {
    questions:
      sql<string>`(SELECT json_group_array(json_object('id', ${question.id}, 'eventId', ${question.eventId}, 'kind', ${question.kind}, 'scope', ${question.scope}, 'rev', ${question.rev}, 'retired', ${question.retiredAt} IS NOT NULL, 'options', ${options})) FROM ${aliased(rsvpQuestions, question)} WHERE ${inArray(question.id, jsonEachIn([...new Set(questionIds)]))} AND ${question.weddingId} = ${weddingId} AND ${question.eventId} IN (SELECT ${invite.eventId} FROM ${aliased(guestEvents, invite)} INNER JOIN ${aliased(guests, member)} ON ${member.id} = ${invite.guestId} WHERE ${member.familyId} = ${familyId}))`.as(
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

/** {@link answerContextColumns} for a save that sends no answer. */
export const NO_ANSWER_CONTEXT = {
  questions: sql<string>`'[]'`.as("answer_questions"),
  person: sql<string>`'[]'`.as("answer_person"),
  household: sql<string>`'[]'`.as("answer_household"),
};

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

const CONSENT_SOURCES: readonly ConsentSource[] = [
  "guest",
  "inviter_attested",
  "organiser_attested",
];

const literal = (constant: string): SQL => sql.raw(`'${constant}'`);

function versionTicked(source: ConsentSource, plusOne: SQL | boolean): SQL {
  const [forGuest, forPlusOne] = [false, true].map((about) =>
    literal(rsvpConsentVersionFor(source, about)),
  ) as [SQL, SQL];
  if (typeof plusOne === "boolean") return plusOne ? forPlusOne : forGuest;
  return rsvpConsentVersionFor(source, false) === rsvpConsentVersionFor(source, true)
    ? forGuest
    : sql`CASE WHEN ${plusOne} THEN ${forPlusOne} ELSE ${forGuest} END`;
}

function firstRecordCovers(
  reply: { consentSource: AnySQLiteColumn; dietaryConsentVersion: AnySQLiteColumn },
  plusOne: SQL | boolean,
): SQL {
  return sql`(${sql.join(
    CONSENT_SOURCES.map(
      (source) =>
        sql`(${reply.consentSource} = ${literal(source)} AND ${reply.dietaryConsentVersion} = ${versionTicked(source, plusOne)})`,
    ),
    sql` OR `,
  )})`;
}

const hostRecordCovers = (
  reply: { hostAttestedVersion: AnySQLiteColumn },
  plusOne: SQL | boolean,
): SQL =>
  sql`${reply.hostAttestedVersion} IS NOT NULL AND ${reply.hostAttestedVersion} = ${versionTicked("organiser_attested", plusOne)}`;

/**
 * Whether `reply` holds consent that covers answers, in either of its two
 * records: the first, made under the RSVP copy its own writer (`consentSource`)
 * ticks for the person it is about, a guest or a plus-one, or a host's
 * attestation beside it, made under the organiser's. `plusOne` is the answer
 * where the caller knows it, or the SQL that tells. The SQL twin of
 * `consentCoversAnswers`, and the one test every writer and every reader of
 * answers goes through. Its constants are written into the statement, not bound:
 * one read may hold this many times over, and D1 takes at most 100 values.
 */
export function consentCovers(
  reply: {
    consentSource: AnySQLiteColumn;
    dietaryConsentVersion: AnySQLiteColumn;
    hostAttestedVersion: AnySQLiteColumn;
  },
  plusOne: SQL | boolean,
): SQL {
  return sql`(${firstRecordCovers(reply, plusOne)} OR (${hostRecordCovers(reply, plusOne)}))`;
}

function memberConsentCovers(familyId: string, eventId: SQL): SQL {
  const reply = alias(rsvps, "guard_member_reply");
  const member = alias(guests, "guard_member");
  return sql`EXISTS (SELECT 1 FROM ${aliased(guests, member)} CROSS JOIN ${aliased(rsvps, reply)} ON ${reply.guestId} = ${member.id} WHERE ${member.familyId} = ${familyId} AND ${reply.eventId} = ${eventId} AND ${member.plusOneOfGuestId} IS NULL AND ${consentCovers(reply, false)})`;
}

function householdAttends(familyId: string, eventId: SQL): SQL {
  const reply = alias(rsvps, "guard_attending_reply");
  const member = alias(guests, "guard_attending_member");
  const invite = alias(guestEvents, "guard_attending_invite");
  return sql`EXISTS (SELECT 1 FROM ${aliased(guests, member)} CROSS JOIN ${aliased(rsvps, reply)} ON ${reply.guestId} = ${member.id} INNER JOIN ${aliased(guestEvents, invite)} ON ${invite.guestId} = ${reply.guestId} AND ${invite.eventId} = ${reply.eventId} WHERE ${member.familyId} = ${familyId} AND ${reply.eventId} = ${eventId} AND ${reply.status} = 'attending')`;
}

/** The statements of a save that run before its replies' and after them. See
 *  {@link answerStatements}. */
export interface AnswerStatements {
  before: BatchItem<"sqlite">[];
  after: BatchItem<"sqlite">[];
}

/**
 * The statements one save's answers take: the clears, which run before the
 * replies they ride with, then the upserts, which run after them, and last, on
 * a save that clears a household answer, {@link dropSpentConsent} for the rest
 * of the household, whose replies may not be in the save.
 *
 * Each upsert writes every row of its kind from one bound JSON list. Each row
 * repeats, inside the statement, the checks the caller made on its read: the
 * wedding still on gold; the question still live, at the rev the page showed,
 * its option still live; for a person answer, the guest still invited, their
 * reply attending and holding consent that covers answers; for a household
 * answer, some reply of the household attending and a member's reply holding
 * consent that covers answers. A row failing any of them writes NULL into the
 * NOT NULL `answered_by`, which fails the statement and with it the D1 batch,
 * so the save writes nothing ({@link isAnswerGuardRefusal}). Nothing else writes
 * NULL there: every other value is one of three literals.
 */
export function answerStatements(
  db: Db,
  writes: AnswerWrites,
  now: Temporal.Instant,
): AnswerStatements {
  const before: BatchItem<"sqlite">[] = [];
  const after: BatchItem<"sqlite">[] = [];
  const stillGold = goldFor(writes.familyId);
  if (writes.personClears.length > 0) {
    before.push(
      db
        .delete(rsvpAnswers)
        .where(
          and(
            inArray(
              rsvpAnswers.guestId,
              jsonEachIn([...new Set(writes.personClears.map((c) => c.guestId))]),
            ),
            inArray(
              sql`${rsvpAnswers.questionId} || char(31) || ${rsvpAnswers.guestId}`,
              jsonEachIn(writes.personClears.map((c) => `${c.questionId}\u001f${c.guestId}`)),
            ),
          ),
        ),
    );
  }
  if (writes.householdClears.length > 0) {
    before.push(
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
    const guard = sql`${stillGold} AND ${liveAt()} AND EXISTS (SELECT 1 FROM ${aliased(guestEvents, invite)} WHERE ${invite.guestId} = ${field("g")} AND ${invite.eventId} = ${field("e")}) AND EXISTS (SELECT 1 FROM ${aliased(rsvps, reply)} WHERE ${reply.guestId} = ${field("g")} AND ${reply.eventId} = ${field("e")} AND ${reply.status} = 'attending' AND ${consentCovers(reply, field("p"))})`;
    after.push(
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
    const guard = sql`${stillGold} AND ${liveAt()} AND ${householdAttends(writes.familyId, field("e"))} AND ${memberConsentCovers(writes.familyId, field("e"))}`;
    after.push(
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
  if (writes.householdClears.length > 0) {
    after.push(
      dropSpentConsent(
        db,
        and(
          inArray(
            rsvps.guestId,
            db.select({ id: guests.id }).from(guests).where(eq(guests.familyId, writes.familyId)),
          ),
          inArray(
            rsvps.eventId,
            db
              .select({ id: rsvpQuestions.eventId })
              .from(rsvpQuestions)
              .where(inArray(rsvpQuestions.id, jsonEachIn(writes.householdClears))),
          ),
        ),
      ),
    );
  }
  return { before, after };
}

const fixedText = (fragment: SQL): SQL =>
  sql.raw(new SQLiteDialect().sqlToQuery(fragment.inlineParams()).sql);

function holdsAnswers(): SQL {
  const person = alias(rsvpAnswers, "held_person");
  const household = alias(rsvpHouseholdAnswers, "held_household");
  const self = alias(guests, "held_guest");
  return sql`(EXISTS (SELECT 1 FROM ${aliased(rsvpAnswers, person)} WHERE ${person.guestId} = ${rsvps.guestId} AND ${person.eventId} = ${rsvps.eventId}) OR EXISTS (SELECT 1 FROM ${aliased(rsvpHouseholdAnswers, household)} INNER JOIN ${aliased(guests, self)} ON ${self.familyId} = ${household.familyId} WHERE ${self.id} = ${rsvps.guestId} AND ${self.plusOneOfGuestId} IS NULL AND ${household.eventId} = ${rsvps.eventId}))`;
}

/**
 * Whether the `rsvps` row a statement reads or writes holds answers its consent
 * record stands behind: the guest's own, or, for a household member, the
 * household's on that event. Every reply of a save repeats this text, so it is
 * rendered once, here, and binds nothing.
 */
export const heldAnswers: SQL = fixedText(holdsAnswers());

function ofPlusOne(): SQL {
  const self = alias(guests, "written_guest");
  return sql`EXISTS (SELECT 1 FROM ${aliased(guests, self)} WHERE ${self.id} = ${rsvps.guestId} AND ${self.plusOneOfGuestId} IS NOT NULL)`;
}

/**
 * Whether that row holds answers on a record that covers them, either of its
 * two, for a guest, for a plus-one, or for whichever of the two each row is
 * about. A no keeps its records only while this holds. Rendered once, as
 * {@link heldAnswers} is.
 */
export const answersOnConsent = {
  guest: fixedText(sql`(${consentCovers(rsvps, false)} AND ${holdsAnswers()})`),
  plusOne: fixedText(sql`(${consentCovers(rsvps, true)} AND ${holdsAnswers()})`),
  either: fixedText(sql`(${consentCovers(rsvps, ofPlusOne())} AND ${holdsAnswers()})`),
} as const;

/** {@link answersOnConsent}, by the reply's first record alone. */
export const answersOnFirstRecord = {
  guest: fixedText(sql`(${firstRecordCovers(rsvps, false)} AND ${holdsAnswers()})`),
  plusOne: fixedText(sql`(${firstRecordCovers(rsvps, true)} AND ${holdsAnswers()})`),
} as const;

/** {@link answersOnConsent}, by the host's attestation beside the first record
 *  alone. */
export const answersOnHostRecord = {
  guest: fixedText(sql`(${hostRecordCovers(rsvps, false)} AND ${holdsAnswers()})`),
  plusOne: fixedText(sql`(${hostRecordCovers(rsvps, true)} AND ${holdsAnswers()})`),
} as const;

const guestMadeRecord = sql`(${rsvps.dietaryConsentVersion} IS NOT NULL AND ${rsvps.consentSource} <> 'organiser_attested')`;

/** A consent record's time, as the column stores it. */
export const consentTime = (at: Temporal.Instant) => rsvps.dietaryConsentAt.mapToDriverValue(at);

/** The consent columns of a stored reply, as an upsert sets them. */
export interface ConsentSet {
  consentSource: SQL;
  dietaryConsentAt: SQL;
  dietaryConsentVersion: SQL;
  dietaryAttestedByOsnProfileId: SQL;
  hostAttestedAt: SQL;
  hostAttestedVersion: SQL;
  hostAttestedByOsnProfileId: SQL;
}

/**
 * The consent columns an organiser's tick leaves on a stored reply, on every
 * path an organiser records one by. A first record the guest or their household
 * made stays as it is, and the tick goes beside it, over an earlier host's.
 * With no first record, or an organiser's, the tick is the first record and
 * nothing stands beside it.
 *
 * `dietaryOnly` names the person when the tick is of a copy that names no
 * answers: it then takes no record that covers answers from under them. An
 * organiser's own stays, whichever of the two it is, and a guest's or
 * household's that covers them refuses the write, by NULL in the NOT NULL
 * `consent_source` (`isConsentOverwriteRefusal`).
 */
export function hostTickSet(
  tick: { version: string; at: Temporal.Instant; by: string | null },
  dietaryOnly?: "guest" | "plusOne",
): ConsentSet {
  const { version, by } = tick;
  const at = consentTime(tick.at);
  const firstCovers = dietaryOnly === undefined ? sql`0` : answersOnFirstRecord[dietaryOnly];
  const hostCovers = dietaryOnly === undefined ? sql`0` : answersOnHostRecord[dietaryOnly];
  const first = (column: AnySQLiteColumn, ticked: string | number | null) =>
    sql`CASE WHEN ${guestMadeRecord} OR ${firstCovers} THEN ${column} ELSE ${ticked} END`;
  const beside = (column: AnySQLiteColumn, ticked: string | number | null) =>
    sql`CASE WHEN ${hostCovers} THEN ${column} WHEN ${guestMadeRecord} THEN ${ticked} END`;
  return {
    consentSource: sql`CASE WHEN ${guestMadeRecord} AND ${firstCovers} THEN NULL WHEN ${guestMadeRecord} THEN ${rsvps.consentSource} ELSE 'organiser_attested' END`,
    dietaryConsentAt: first(rsvps.dietaryConsentAt, at),
    dietaryConsentVersion: first(rsvps.dietaryConsentVersion, version),
    dietaryAttestedByOsnProfileId: first(rsvps.dietaryAttestedByOsnProfileId, by),
    hostAttestedAt: beside(rsvps.hostAttestedAt, at),
    hostAttestedVersion: beside(rsvps.hostAttestedVersion, version),
    hostAttestedByOsnProfileId: beside(rsvps.hostAttestedByOsnProfileId, by),
  };
}

/**
 * On whose word the joined reply's data rests, as the couple is told it: an
 * organiser's once a host has attested any of it, the first record or not, and
 * otherwise the writer the first record names.
 */
export const restsOnWordOf =
  sql<ConsentSource>`CASE WHEN ${rsvps.hostAttestedVersion} IS NULL THEN ${rsvps.consentSource} ELSE 'organiser_attested' END`.as(
    "rests_on_word_of",
  );

const unlessDeclined = (column: AnySQLiteColumn): SQL<string> =>
  sql<string>`CASE WHEN ${rsvps.status} = 'declined' THEN '' ELSE ${column} END`;

/**
 * The joined reply's dietary needs as the couple's screens get them: blank on a
 * no, whatever is stored. Decided in SQL, so the Worker never holds a need
 * nobody will cook for.
 */
export const dietaryUnlessDeclined = {
  dietary: unlessDeclined(rsvps.dietary).as("dietary_unless_declined"),
  dietaryPresets: unlessDeclined(rsvps.dietaryPresets).as("presets_unless_declined"),
};

/** A reply with no host's attestation beside its first consent record. */
export const NO_HOST_RECORD = {
  hostAttestedAt: null,
  hostAttestedVersion: null,
  hostAttestedByOsnProfileId: null,
} as const;

function replyWriter(): SQL {
  const versions = [false, true].flatMap((plusOne) =>
    CONSENT_SOURCES.map((source) => rsvpConsentVersionFor(source, plusOne)),
  );
  return sql`CASE WHEN ${rsvps.hostAttestedVersion} IS NOT NULL OR ${inArray(rsvps.dietaryConsentVersion, jsonEachIn([...new Set(versions)]))} THEN CASE WHEN ${rsvps.recordedByOsnProfileId} IS NOT NULL THEN 'organiser_attested' WHEN ${ofPlusOne()} THEN 'inviter_attested' ELSE 'guest' END ELSE ${rsvps.consentSource} END`;
}

const WRITER_OF_REPLY: SQL = fixedText(replyWriter());

/**
 * Null the consent record of every reply in `scope` with nothing left under it,
 * and with it the host's attestation beside it: no dietary need, and no answer
 * that either covers. A record is proof of what someone agreed to have stored,
 * so it goes with the last thing it stood for; a dietary-only record never
 * stood for an answer. `consent_source` then names who wrote the reply: while a
 * record that covers answers stands, it names whoever made the record, and a
 * later reply by somebody else keeps it. A record of a dietary-only copy keeps
 * the source it has, since those go back to before a reply said who recorded it.
 */
export function dropSpentConsent(db: Db, scope: SQL | undefined): BatchItem<"sqlite"> {
  return db
    .update(rsvps)
    .set({
      consentSource: WRITER_OF_REPLY,
      dietaryConsentAt: null,
      dietaryConsentVersion: null,
      dietaryAttestedByOsnProfileId: null,
      ...NO_HOST_RECORD,
    })
    .where(
      and(
        scope,
        or(isNotNull(rsvps.dietaryConsentVersion), isNotNull(rsvps.hostAttestedVersion)),
        eq(rsvps.dietary, ""),
        eq(rsvps.dietaryPresets, ""),
        not(answersOnConsent.either),
      ),
    );
}

/** A reply of a save, as the removal of answers nobody is coming for reads
 *  it. `plusOne` says it is a plus-one's. */
export interface SavedReply {
  guestId: string;
  eventId: string;
  status: "attending" | "declined" | "maybe";
  plusOne?: boolean;
}

const mayCome = (reply: SavedReply): boolean =>
  reply.plusOne === true ? reply.status === "attending" : reply.status !== "declined";

/** Whether `reply` can leave an event with nobody of its household who may come:
 *  a no, or a plus-one's reply that is not a yes. */
export const leavesEvent = (reply: SavedReply): boolean => !mayCome(reply);

/** A household at an event, as the columns of an outer row or bound values. */
export interface HouseholdAt {
  familyId: SQL;
  eventId: SQL;
}

/**
 * Whether anyone of the household may come to the event once `saved` is stored:
 * an invited member who has not said no, or an invited plus-one who has said
 * yes. A reply of `saved` counts over the stored one.
 */
export function householdMayCome(saved: readonly SavedReply[], at: HouseholdAt): SQL {
  const member = alias(guests, "coming_member");
  const invite = alias(guestEvents, "coming_invite");
  const reply = alias(rsvps, "coming_reply");
  const key = sql`${member.id} || char(31) || ${invite.eventId}`;
  const said = (coming: boolean): SQL =>
    inArray(
      key,
      jsonEachIn(
        saved
          .filter((r) => mayCome(r) === coming)
          .map(({ guestId, eventId }) => `${guestId}\u001f${eventId}`),
      ),
    );
  const onFile = sql`CASE WHEN ${member.plusOneOfGuestId} IS NULL THEN ${reply.status} IS NOT 'declined' ELSE ${reply.status} = 'attending' END`;
  const comes =
    saved.length === 0
      ? onFile
      : sql`CASE WHEN ${said(true)} THEN 1 WHEN ${said(false)} THEN 0 ELSE ${onFile} END`;
  return sql`EXISTS (SELECT 1 FROM ${aliased(guests, member)} CROSS JOIN ${aliased(guestEvents, invite)} ON ${invite.guestId} = ${member.id} LEFT JOIN ${aliased(rsvps, reply)} ON ${reply.guestId} = ${member.id} AND ${reply.eventId} = ${invite.eventId} WHERE ${member.familyId} = ${at.familyId} AND ${invite.eventId} = ${at.eventId} AND ${comes})`;
}

const ofAnswer: HouseholdAt = {
  familyId: outerColumn(rsvpHouseholdAnswers.familyId),
  eventId: outerColumn(rsvpHouseholdAnswers.eventId),
};

function settleAnswers(db: Db, scope: SQL | undefined): BatchItem<"sqlite"> {
  return db
    .delete(rsvpHouseholdAnswers)
    .where(and(scope, or(not(householdMayCome([], ofAnswer)), not(householdConsents(ofAnswer)))));
}

function cannotCome(): SQL {
  const invite = alias(guestEvents, "left_invite");
  return sql`(${rsvps.status} = 'declined' OR NOT EXISTS (SELECT 1 FROM ${aliased(guestEvents, invite)} WHERE ${invite.guestId} = ${outerColumn(rsvps.guestId)} AND ${invite.eventId} = ${outerColumn(rsvps.eventId)}))`;
}

function dropSpentByLeavers(
  db: Db,
  familyId: SQL | string,
  scope: SQL | undefined,
): BatchItem<"sqlite"> {
  return dropSpentConsent(
    db,
    and(
      inArray(
        rsvps.guestId,
        db.select({ id: guests.id }).from(guests).where(eq(guests.familyId, familyId)),
      ),
      scope,
      cannotCome(),
    ),
  );
}

/** The most statements {@link declineStatements} adds to a batch. */
export const DECLINE_STATEMENTS = 3;

/**
 * The statements that take away the answers of a household leaving an event,
 * for the batch that stores the replies it leaves by. Before the replies'
 * upserts: the answers each of `declined` holds at its event, and the answers
 * the household holds at each event of `settles` once nobody of it may come
 * there. After them: the consent record with nothing left under it
 * ({@link dropSpentConsent}) of any of its replies there that is a no, or is by
 * a guest no longer invited. It may be on a reply the save does not write.
 *
 * Nobody may come once every member invited has said no and no plus-one
 * invited is coming. A member who is undecided, or has not answered, keeps the
 * household's answers; a plus-one does only by coming, so `settles` names each
 * event {@link leavesEvent} holds for a reply to. The test counts `saved`,
 * every reply of the save to those events, over what is stored, so it can run
 * ahead of the upserts: each of them then finds no answer held, and writes its
 * consent record and source by its ordinary rule.
 */
export function declineStatements(
  db: Db,
  input: {
    familyId: SQL | string;
    declined: readonly Pick<SavedReply, "guestId" | "eventId">[];
    settles: readonly string[];
    saved: readonly SavedReply[];
  },
): AnswerStatements {
  const { familyId, declined, settles, saved } = input;
  const before: BatchItem<"sqlite">[] = [];
  const after: BatchItem<"sqlite">[] = [];
  if (declined.length > 0) {
    before.push(
      db
        .delete(rsvpAnswers)
        .where(
          and(
            inArray(rsvpAnswers.guestId, jsonEachIn([...new Set(declined.map((r) => r.guestId))])),
            inArray(
              sql`${rsvpAnswers.guestId} || char(31) || ${rsvpAnswers.eventId}`,
              jsonEachIn(declined.map((r) => `${r.guestId}\u001f${r.eventId}`)),
            ),
          ),
        ),
    );
  }
  if (settles.length > 0) {
    const events = jsonEachIn(settles);
    before.push(
      db.delete(rsvpHouseholdAnswers).where(
        and(
          eq(rsvpHouseholdAnswers.familyId, familyId),
          inArray(rsvpHouseholdAnswers.eventId, events),
          not(
            householdMayCome(
              saved.filter((r) => settles.includes(r.eventId)),
              ofAnswer,
            ),
          ),
        ),
      ),
    );
    after.push(dropSpentByLeavers(db, familyId, inArray(rsvps.eventId, events)));
  }
  return { before, after };
}

/**
 * What removing a household's plus-one leaves behind, as two statements for
 * the batch that removes them, after it: the household's answers at every event
 * nobody of it may come to now, by the rule of {@link declineStatements}, or
 * where no member's reply holds consent that covers them; then the consent
 * records that rule leaves with nothing under them.
 */
export function settleHousehold(db: Db, familyId: SQL | string): BatchItem<"sqlite">[] {
  return [
    settleAnswers(db, eq(rsvpHouseholdAnswers.familyId, familyId)),
    dropSpentByLeavers(db, familyId, undefined),
  ];
}

function personReply(
  answer: { guestId: AnySQLiteColumn; eventId: AnySQLiteColumn },
  guest: { plusOneOfGuestId: AnySQLiteColumn },
  comes: boolean,
): SQL {
  const reply = alias(rsvps, "seen_reply");
  const attends = comes ? sql` AND ${reply.status} = 'attending'` : sql``;
  return sql`EXISTS (SELECT 1 FROM ${aliased(rsvps, reply)} WHERE ${reply.guestId} = ${answer.guestId} AND ${reply.eventId} = ${answer.eventId}${attends} AND ${consentCovers(reply, sql`${guest.plusOneOfGuestId} IS NOT NULL`)})`;
}

function householdConsents(answer: {
  familyId: AnySQLiteColumn | SQL;
  eventId: AnySQLiteColumn | SQL;
}): SQL {
  const reply = alias(rsvps, "seen_consent_reply");
  const member = alias(guests, "seen_consent_member");
  return sql`EXISTS (SELECT 1 FROM ${aliased(guests, member)} CROSS JOIN ${aliased(rsvps, reply)} ON ${reply.guestId} = ${member.id} WHERE ${member.familyId} = ${answer.familyId} AND ${reply.eventId} = ${answer.eventId} AND ${member.plusOneOfGuestId} IS NULL AND ${consentCovers(reply, false)})`;
}

/**
 * Whether the couple may read a person answer of the outer query: the reply
 * behind it attends and holds consent that covers answers
 * ({@link consentCovers}) for `guest`, the joined row of the person it is
 * about. Every reader the couple has goes through this and
 * {@link householdAnswerShows}. The household's own invite asks for the consent
 * alone ({@link guestAnswersJson}).
 */
export function personAnswerShows(
  answer: { guestId: AnySQLiteColumn; eventId: AnySQLiteColumn },
  guest: { plusOneOfGuestId: AnySQLiteColumn },
): SQL {
  return personReply(answer, guest, true);
}

/**
 * Whether the couple may read a household answer of the outer query: someone of
 * the household still invited to the event attends it, and a member's own reply
 * to it, not only a plus-one's, holds consent that covers answers. `CROSS JOIN`
 * makes SQLite start from the household's few guests; left to choose, it reads
 * every reply to the event once per answer.
 */
export function householdAnswerShows(answer: {
  familyId: AnySQLiteColumn;
  eventId: AnySQLiteColumn;
}): SQL {
  const reply = alias(rsvps, "seen_attending_reply");
  const member = alias(guests, "seen_attending_member");
  const invite = alias(guestEvents, "seen_attending_invite");
  return sql`(EXISTS (SELECT 1 FROM ${aliased(guests, member)} CROSS JOIN ${aliased(rsvps, reply)} ON ${reply.guestId} = ${member.id} INNER JOIN ${aliased(guestEvents, invite)} ON ${invite.guestId} = ${reply.guestId} AND ${invite.eventId} = ${reply.eventId} WHERE ${member.familyId} = ${answer.familyId} AND ${reply.eventId} = ${answer.eventId} AND ${reply.status} = 'attending') AND ${householdConsents(answer)})`;
}

/**
 * The household's own answers, as one JSON array, or NULL for a household with
 * none whose wedding is below gold. An answer is in it while the reply behind
 * it holds consent that covers answers (for a household answer, a member's own
 * reply, not only a plus-one's), whatever that reply's status and whether or
 * not its question is still asked: a household can see, and clear, whatever is
 * held for it, the answers behind a maybe included, which the couple is not
 * shown ({@link personAnswerShows}). One whose question is retired, or whose
 * wedding is below gold, comes with `asked` false and the question's wording,
 * since the page is sent no such question.
 */
export function guestAnswersJson({ familyId, tier }: Omit<HouseholdRef, "weddingId">) {
  const rows = answerRows(tier, {
    person: (answer, member) =>
      sql`${member.familyId} = ${familyId} AND ${personReply(answer, member, false)}`,
    household: (answer) => sql`${answer.familyId} = ${familyId} AND ${householdConsents(answer)}`,
  });
  return sql<
    string | null
  >`(SELECT CASE WHEN ${onGold(tier)} OR count(*) > 0 THEN json_group_array(json(answer)) END FROM (${rows}))`;
}

/**
 * One guest's answers at one event and their household's there, as the couple
 * may read them ({@link personAnswerShows}, {@link householdAnswerShows}), in
 * the order the questions are asked, as one JSON array. Each is shaped as
 * {@link guestAnswersJson} shapes it.
 */
export function recordedAnswersJson({
  guestId,
  familyId,
  eventId,
  tier,
}: HouseholdAt & { guestId: SQL; tier: SQL }): SQL<string> {
  const rows = answerRows(tier, {
    person: (answer, member) =>
      sql`${answer.guestId} = ${guestId} AND ${answer.eventId} = ${eventId} AND ${personAnswerShows(answer, member)}`,
    household: (answer) =>
      sql`${answer.familyId} = ${familyId} AND ${answer.eventId} = ${eventId} AND ${householdAnswerShows(answer)}`,
  });
  return sql<string>`(SELECT json_group_array(json(answer)) FROM (SELECT answer FROM (${rows}) ORDER BY asked_order, asked_at, asked_id))`;
}

const seenPerson = alias(rsvpAnswers, "seen_person");
const seenHousehold = alias(rsvpHouseholdAnswers, "seen_household");
const seenMember = alias(guests, "seen_member");

function answerRows(
  tier: SQL,
  where: {
    person: (answer: typeof seenPerson, member: typeof seenMember) => SQL;
    household: (answer: typeof seenHousehold) => SQL;
  },
): SQL {
  const question = alias(rsvpQuestions, "seen_question");
  const option = alias(rsvpQuestionOptions, "seen_option");
  const asked = sql`(${question.retiredAt} IS NULL AND ${onGold(tier)})`;
  const answerOf = (row: AnswerColumns, guestId: SQL) =>
    sql`SELECT json_object('questionId', ${row.questionId}, 'eventId', ${row.eventId}, 'guestId', ${guestId}, 'optionId', ${row.optionId}, 'textValue', ${row.textValue}, 'boolValue', ${row.boolValue}, 'optionRetired', ${option.retiredAt} IS NOT NULL, 'retiredLabel', CASE WHEN ${option.retiredAt} IS NOT NULL OR NOT ${asked} THEN ${option.label} END, 'asked', ${asked}, 'prompt', CASE WHEN NOT ${asked} THEN ${question.prompt} END) AS answer, ${question.sortOrder} AS asked_order, ${question.createdAt} AS asked_at, ${question.id} AS asked_id`;
  const personRows = sql`${answerOf(seenPerson, sql`${seenPerson.guestId}`)} FROM ${aliased(rsvpAnswers, seenPerson)} INNER JOIN ${aliased(guests, seenMember)} ON ${seenMember.id} = ${seenPerson.guestId} INNER JOIN ${aliased(rsvpQuestions, question)} ON ${question.id} = ${seenPerson.questionId} LEFT JOIN ${aliased(rsvpQuestionOptions, option)} ON ${option.id} = ${seenPerson.optionId} WHERE ${where.person(seenPerson, seenMember)}`;
  const householdRows = sql`${answerOf(seenHousehold, sql`NULL`)} FROM ${aliased(rsvpHouseholdAnswers, seenHousehold)} INNER JOIN ${aliased(rsvpQuestions, question)} ON ${question.id} = ${seenHousehold.questionId} LEFT JOIN ${aliased(rsvpQuestionOptions, option)} ON ${option.id} = ${seenHousehold.optionId} WHERE ${where.household(seenHousehold)}`;
  return sql`${personRows} UNION ALL ${householdRows}`;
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
  asked: number;
  prompt: string | null;
}

/** Decode {@link guestAnswersJson}: undefined for its NULL. */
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
      asked: row.asked === 1,
    };
    if (row.retiredLabel !== null) answer.retiredLabel = row.retiredLabel;
    if (row.prompt !== null) answer.prompt = row.prompt;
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
 * array; NULL while the wedding is below gold.
 */
export function guestQuestionsJson({
  familyId,
  weddingId,
  tier,
}: HouseholdRef): SQL<string | null> {
  const invite = alias(guestEvents, "asked_invite");
  const member = alias(guests, "asked_member");
  return liveQuestionsJson(
    tier,
    (question) =>
      sql`${question.weddingId} = ${weddingId} AND ${question.eventId} IN (SELECT ${invite.eventId} FROM ${aliased(guestEvents, invite)} INNER JOIN ${aliased(guests, member)} ON ${member.id} = ${invite.guestId} WHERE ${member.familyId} = ${familyId})`,
  );
}

/** The live questions of one event, as {@link guestQuestionsJson} sends them.
 *  The `+` keeps the wedding's index out of the plan, so the read starts from
 *  the event's few questions. */
export const eventQuestionsJson = ({
  eventId,
  weddingId,
  tier,
}: Pick<HouseholdRef, "weddingId" | "tier"> & { eventId: SQL }): SQL<string | null> =>
  liveQuestionsJson(
    tier,
    (question) => sql`${question.eventId} = ${eventId} AND +${question.weddingId} = ${weddingId}`,
  );

const askedQuestion = alias(rsvpQuestions, "asked_question");

function liveQuestionsJson(
  tier: SQL,
  where: (question: typeof askedQuestion) => SQL,
): SQL<string | null> {
  const question = askedQuestion;
  const option = alias(rsvpQuestionOptions, "asked_option");
  const options = sql`json((SELECT json_group_array(json_object('id', id, 'label', label)) FROM (SELECT ${option.id} AS id, ${option.label} AS label FROM ${aliased(rsvpQuestionOptions, option)} WHERE ${option.questionId} = ${question.id} AND ${option.retiredAt} IS NULL ORDER BY ${option.sortOrder}, ${option.createdAt}, ${option.id})))`;
  const rows = sql`SELECT json_object('id', ${question.id}, 'eventId', ${question.eventId}, 'kind', ${question.kind}, 'scope', ${question.scope}, 'prompt', ${question.prompt}, 'rev', ${question.rev}, 'options', ${options}) AS asked FROM ${aliased(rsvpQuestions, question)} WHERE ${question.retiredAt} IS NULL AND ${where(question)} ORDER BY ${question.sortOrder}, ${question.createdAt}, ${question.id}`;
  return sql<
    string | null
  >`CASE WHEN ${onGold(tier)} THEN (SELECT json_group_array(json(asked)) FROM (${rows})) END`;
}

/** Decode {@link guestQuestionsJson} or {@link eventQuestionsJson}: undefined
 *  while the wedding is below gold. */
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

/** Whether a save gives an answer, and not only clears them. Giving one takes a
 *  gold wedding; clearing is open at every tier, so whoever gave an answer can
 *  always take it back. */
export const givesAnswer = (requests: readonly AnswerRequest[]): boolean =>
  requests.some((request) => answerValueOf(request) !== null);

/** A save's answers, checked: what to write, the replies that carry an
 *  answer (whose ticked box stamps consent), the replies whose own stored
 *  answers are cleared (which, like those that carry one, name their
 *  plus-one), and the replies whose answers change (logged as edits). */
export interface AnswerPlan {
  writes: AnswerWrites;
  carrying: ReadonlySet<string>;
  clearing: ReadonlySet<string>;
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
 * a no-op, though its consent is still required, and for a guest the save
 * declines it is refused like any other, since a no takes their answers away
 * ({@link declineStatements}). A request naming one answer twice keeps its
 * last. The SQL repeats each check inside the write.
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
  const clearing = new Set<string>();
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
          clearing.add(key);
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
        if (reply.status === "declined") return "answer_invalid";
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
    clearing,
    changed,
  };
}

/**
 * What un-inviting or removing guests leaves behind, as two statements for one
 * batch after the invitations are written: the household answers at every event
 * nobody of the household may come to now, by the rule of
 * {@link declineStatements}, which a household with no guest invited there
 * meets, or where no member's reply holds consent that covers them, as when the
 * guest who gave it is taken off the list; then the consent record of
 * every reply with nothing left under it ({@link dropSpentConsent}) that is a no
 * or is by a guest not invited to its event. A person answer goes with its
 * guest's invitation by the schema's cascade; these two have no such key.
 *
 * Each finds its rows by what is stored, not by what the change removed, so
 * every change runs both, and one that failed part-way is finished by the next.
 * A wedding that asks no question reads none of its replies here.
 */
export function settleUninvited(db: Db, weddingId: string): BatchItem<"sqlite">[] {
  const asked = eq(rsvpQuestions.weddingId, weddingId);
  return [
    settleAnswers(
      db,
      inArray(
        rsvpHouseholdAnswers.questionId,
        db.select({ id: rsvpQuestions.id }).from(rsvpQuestions).where(asked),
      ),
    ),
    dropSpentConsent(
      db,
      and(
        inArray(
          rsvps.eventId,
          db.select({ id: rsvpQuestions.eventId }).from(rsvpQuestions).where(asked),
        ),
        cannotCome(),
      ),
    ),
  ];
}

interface HouseholdHeld {
  familyId: string;
  eventId: string;
  n: number;
}

interface HouseholdMember {
  guestId: string;
  plusOneOf: string | null;
  status: string | null;
  consents: number;
}

/**
 * How many stored answers a change to the guest list or the schedule would
 * delete: the person answers of removed guests, removed (guest, event)
 * invitations and removed events, and the household answers of removed events
 * and of every household {@link settleUninvited} would take them from: one with
 * nobody left who may come, or with no member's consent left behind them. One
 * batch of two reads, only when the change removes one of the three or moves a
 * guest. `moved` holds each guest who goes to another household, plus-ones
 * among them, with that household: a third read gives their replies, which count
 * there and no longer where they were.
 * `stillInvited` is every invitation as the change leaves it, or `null` for a
 * change that leaves the guest list as it is, which reads no guest or reply. It
 * has no bound, so it is matched here and never sent.
 */
export function answersLoss(
  weddingId: string,
  removed: {
    guestIds: readonly string[];
    eventIds: readonly string[];
    links: readonly { guestId: string; eventId: string }[];
    stillInvited: readonly { guestId: string; familyId: string; eventId: string }[] | null;
    moved?: ReadonlyMap<string, string>;
  },
): Effect.Effect<number, never, DbService> {
  return Effect.gen(function* () {
    if (
      removed.guestIds.length === 0 &&
      removed.eventIds.length === 0 &&
      removed.links.length === 0 &&
      (removed.moved?.size ?? 0) === 0
    ) {
      return 0;
    }
    const moved = removed.moved ?? new Map<string, string>();
    const db = yield* DbService;
    const pairs = removed.links.map((link) => `${link.guestId}\u001f${link.eventId}`);
    const held = db
      .select({
        familyId: rsvpHouseholdAnswers.familyId,
        eventId: rsvpHouseholdAnswers.eventId,
        n: count().as("n"),
      })
      .from(rsvpQuestions)
      .innerJoin(rsvpHouseholdAnswers, eq(rsvpHouseholdAnswers.questionId, rsvpQuestions.id))
      .where(eq(rsvpQuestions.weddingId, weddingId))
      .groupBy(rsvpHouseholdAnswers.familyId, rsvpHouseholdAnswers.eventId);
    const perHousehold = held.as("loss_held");
    const [personRows, heldRows, movedRows = []] = (yield* dbQuery(() =>
      commitBatchResults(db, [
        db
          .select({ n: count() })
          .from(rsvpAnswers)
          .where(
            and(
              or(
                inArray(rsvpAnswers.guestId, jsonEachIn(removed.guestIds)),
                inArray(rsvpAnswers.eventId, jsonEachIn(removed.eventIds)),
                and(
                  inArray(
                    rsvpAnswers.guestId,
                    jsonEachIn([...new Set(removed.links.map((link) => link.guestId))]),
                  ),
                  inArray(
                    sql`${rsvpAnswers.guestId} || char(31) || ${rsvpAnswers.eventId}`,
                    jsonEachIn(pairs),
                  ),
                ),
              ),
              exists(
                db
                  .select({ one: sql`1` })
                  .from(guests)
                  .innerJoin(families, eq(families.id, guests.familyId))
                  .where(
                    and(
                      eq(guests.id, outerColumn(rsvpAnswers.guestId)),
                      eq(families.weddingId, weddingId),
                    ),
                  ),
              ),
            ),
          ),
        removed.stillInvited === null
          ? held
          : db
              .select({
                familyId: perHousehold.familyId,
                eventId: perHousehold.eventId,
                n: perHousehold.n,
                guestId: guests.id,
                plusOneOf: guests.plusOneOfGuestId,
                status: rsvps.status,
                consents: sql<number>`coalesce(${consentCovers(rsvps, false)}, 0)`,
              })
              .from(perHousehold)
              .leftJoin(guests, eq(guests.familyId, perHousehold.familyId))
              .leftJoin(
                rsvps,
                and(eq(rsvps.guestId, guests.id), eq(rsvps.eventId, perHousehold.eventId)),
              ),
        ...(moved.size === 0
          ? []
          : [
              db
                .select({
                  guestId: guests.id,
                  plusOneOf: guests.plusOneOfGuestId,
                  eventId: rsvps.eventId,
                  status: rsvps.status,
                  consents: sql<number>`coalesce(${consentCovers(rsvps, false)}, 0)`,
                })
                .from(guests)
                .innerJoin(rsvps, eq(rsvps.guestId, guests.id))
                .where(inArray(guests.id, jsonEachIn([...moved.keys()]))),
            ]),
      ]),
    )) as [
      { n: number }[],
      (HouseholdHeld & Partial<HouseholdMember>)[],
      (HouseholdMember & { eventId: string })[]?,
    ];
    const households = new Map(heldRows.map((r) => [pairKey(r.familyId, r.eventId), r]));
    const memberRows = [
      ...heldRows.filter((r): r is HouseholdHeld & HouseholdMember =>
        Boolean(r.guestId && !moved.has(r.guestId)),
      ),
      ...movedRows.map(({ guestId, plusOneOf, eventId, status, consents }) => ({
        familyId: moved.get(guestId) ?? "",
        guestId,
        plusOneOf,
        eventId,
        status,
        consents,
      })),
    ];
    const removedEvents = new Set(removed.eventIds);
    const removedGuests = new Set(removed.guestIds);
    const replies = new Map(memberRows.map((m) => [pairKey(m.guestId, m.eventId), m]));
    const consenting = new Set(
      memberRows
        .filter(
          (m) => m.plusOneOf === null && Number(m.consents) === 1 && !removedGuests.has(m.guestId),
        )
        .map((m) => pairKey(m.familyId, m.eventId)),
    );
    const coming = new Set(
      removed.stillInvited
        ?.filter(({ guestId, eventId }) => {
          const reply = replies.get(pairKey(guestId, eventId));
          if (reply === undefined || reply.plusOneOf === null) return reply?.status !== "declined";
          return reply.status === "attending";
        })
        .map((invite) => pairKey(invite.familyId, invite.eventId)),
    );
    const loses = ({ familyId, eventId }: { familyId: string; eventId: string }): boolean => {
      if (removedEvents.has(eventId)) return true;
      if (removed.stillInvited === null) return false;
      const key = pairKey(familyId, eventId);
      return !coming.has(key) || !consenting.has(key);
    };
    return [...households.values()].reduce(
      (lost, row) => (loses(row) ? lost + Number(row.n) : lost),
      Number(personRows[0]?.n ?? 0),
    );
  }).pipe(Effect.withSpan("cire.rsvp.answers.loss"));
}

/** The preview's warning for a change that deletes answers to the couple's
 *  questions, or `null` when it deletes none. A revert restores guests and
 *  events from a before-image that holds no answers, so the loss is final. */
export function answersLossWarning(lost: number): string | null {
  if (lost === 0) return null;
  return `This change deletes ${lost} ${lost === 1 ? "answer" : "answers"} to your RSVP questions. Reverting it does not bring them back.`;
}
