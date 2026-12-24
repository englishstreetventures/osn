import { guests, rsvpAnswers, rsvpHouseholdAnswers, rsvpQuestions, rsvps } from "@cire/db";
import type { Temporal } from "@shared/temporal";
import { or, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias } from "drizzle-orm/sqlite-core";

import { bound, type Db } from "../db";
import { REMOVAL_KINDS, type RemovalKind } from "../schemas/rsvp";
import { aliased, householdMayCome, leavesEvent, type SavedReply } from "./rsvp-answers";

/** One reply of one household: who it is about and the event it is to. */
export interface ReplyRef {
  guestId: string;
  familyId: SQL | string;
  eventId: string;
}

function householdText({ familyId, eventId }: Omit<ReplyRef, "guestId">): SQL<string> {
  const held = alias(rsvpHouseholdAnswers, "basis_household");
  return sql`(SELECT json_group_array(json(answer)) FROM (SELECT json_array(${held.questionId}, ${held.optionId}, ${held.textValue}, ${held.boolValue}) AS answer FROM ${aliased(rsvpHouseholdAnswers, held)} WHERE ${held.familyId} = ${familyId} AND ${held.eventId} = ${eventId} ORDER BY ${held.questionId}))`;
}

function replyText({ guestId, eventId }: Omit<ReplyRef, "familyId">): SQL<string> {
  const guest = alias(guests, "basis_guest");
  const reply = alias(rsvps, "basis_reply");
  const held = alias(rsvpAnswers, "basis_person");
  const person = sql`(SELECT json_group_array(json(answer)) FROM (SELECT json_array(${held.questionId}, ${held.optionId}, ${held.textValue}, ${held.boolValue}) AS answer FROM ${aliased(rsvpAnswers, held)} WHERE ${held.guestId} = ${guest.id} AND ${held.eventId} = ${eventId} ORDER BY ${held.questionId}))`;
  const household = householdText({ familyId: sql`${guest.familyId}`, eventId });
  return sql`(SELECT json_array(trim(${guest.firstName} || ' ' || ${guest.lastName}), ${reply.status}, ${reply.dietary}, ${reply.dietaryPresets}, ${reply.dietaryConsentVersion}, ${reply.hostAttestedVersion}, json(${person}), json(CASE WHEN ${guest.plusOneOfGuestId} IS NULL THEN ${household} END)) FROM ${aliased(guests, guest)} LEFT JOIN ${aliased(rsvps, reply)} ON ${reply.guestId} = ${guest.id} AND ${reply.eventId} = ${eventId} WHERE ${guest.id} = ${guestId})`;
}

const othersMayCome = ({ guestId, familyId, eventId }: ReplyRef): SQL<number> =>
  householdMayCome([{ guestId, eventId, status: "declined" }], {
    familyId: sql`${familyId}`,
    eventId: sql`${eventId}`,
  }) as SQL<number>;

function heldJson({ guestId, familyId, eventId }: ReplyRef): SQL<string> {
  const reply = alias(rsvps, "held_reply");
  const person = alias(rsvpAnswers, "held_answer");
  const question = alias(rsvpQuestions, "held_question");
  const household = alias(rsvpHouseholdAnswers, "held_household_answer");
  const dietary = sql`SELECT 'dietary' AS kind, NULL AS question_id FROM ${aliased(rsvps, reply)} WHERE ${reply.guestId} = ${guestId} AND ${reply.eventId} = ${eventId} AND (${reply.dietary} <> '' OR ${reply.dietaryPresets} <> '')`;
  const persons = sql`SELECT CASE WHEN ${question.kind} = 'meal' THEN 'meal' ELSE 'answers' END, ${person.questionId} FROM ${aliased(rsvpAnswers, person)} INNER JOIN ${aliased(rsvpQuestions, question)} ON ${question.id} = ${person.questionId} WHERE ${person.guestId} = ${guestId} AND ${person.eventId} = ${eventId}`;
  const households = sql`SELECT 'household_answers', ${household.questionId} FROM ${aliased(rsvpHouseholdAnswers, household)} WHERE ${household.familyId} = ${familyId} AND ${household.eventId} = ${eventId}`;
  return sql`(SELECT json_group_array(json_object('kind', kind, 'questionId', question_id)) FROM (${dietary} UNION ALL ${persons} UNION ALL ${households}))`;
}

/**
 * What is stored for one reply, as columns to spread into a select: everything
 * a save made over it must find unchanged, and everything it could delete. The
 * household's answers are built apart only when `leaves` says the save could
 * take them ({@link replyAsRead}), and are NULL otherwise. The answers a couple
 * may not read count like any other, so nothing here may reach a response but
 * the kinds {@link removedBy} names and a hash of `replyText`.
 */
export const replyFactColumns = (ref: ReplyRef, leaves: boolean) => ({
  replyText: replyText(ref).as("basis_text"),
  householdText: (leaves ? householdText(ref) : sql<string | null>`NULL`).as(
    "basis_household_text",
  ),
  othersMayCome: othersMayCome(ref).mapWith(Number).as("basis_others_may_come"),
  held: heldJson(ref).as("basis_held"),
});

/** Something stored for a reply, by what it is. Only an answer has a question. */
interface Held {
  kind: RemovalKind;
  questionId: string | null;
}

/** {@link replyFactColumns}, read. */
export interface ReplyFacts {
  replyText: string;
  /** The household's answers, or null in a read that could not need them. */
  householdText: string | null;
  /** Whether anyone else of the household may come to the event. */
  othersMayCome: boolean;
  held: readonly Held[];
}

/** Decode the row {@link replyFactColumns} reads. */
export const decodeReplyFacts = (row: {
  replyText: string;
  householdText: string | null;
  othersMayCome: number;
  held: string;
}): ReplyFacts => ({
  replyText: row.replyText,
  householdText: row.householdText,
  othersMayCome: row.othersMayCome === 1,
  held: JSON.parse(row.held) as Held[],
});

/** The kinds `held` holds, each once, in one order. */
export const kindsOf = (held: readonly Held[]): RemovalKind[] =>
  REMOVAL_KINDS.filter((kind) => held.some((item) => item.kind === kind));

/**
 * The kinds of data storing `reply` would delete without being asked to, by the
 * rule of `declineStatements`: a no takes the guest's dietary needs and answers,
 * and any reply that leaves nobody of the household who may come takes the
 * household's answers. What is held counts whatever the stored status or
 * consent, answers the couple cannot see included. An answer in `cleared` is
 * one the same save takes away by name, so it is left out.
 */
export function removedBy(
  facts: ReplyFacts,
  reply: SavedReply,
  cleared: ReadonlySet<string> = new Set(),
): RemovalKind[] {
  const leftEmpty = leavesEvent(reply) && !facts.othersMayCome;
  return kindsOf(
    facts.held.filter(
      ({ kind, questionId }) =>
        (kind === "household_answers" ? leftEmpty : reply.status === "declined") &&
        !(questionId !== null && cleared.has(questionId)),
    ),
  );
}

/** What a save read of the reply it is made over, each part to be tested when
 *  it is written. A part left out is not tested. */
export interface ReplyAsRead {
  /** The reply, to be found unchanged. */
  replyText?: string;
  /** Nobody else of the household could come, and still nobody may. */
  nobodyElse?: true;
  /** The household's answers the save counted as going, an empty list for none.
   *  The write may delete those and no others. */
  householdCounted?: string;
}

const NO_ANSWERS = "[]";

/**
 * The parts of `facts` the write of `reply` tests again. `named` says the save
 * named the basis it was made over: the whole reply is then tested. Whatever
 * the reply would delete is tested named or not, so nothing goes that this save
 * did not count. A no tests the whole reply. Any reply that could leave nobody
 * of the household coming tests that the answers it would take from it are the
 * ones it counted: those held at the read when nobody else could come then, and
 * none when somebody could. One that did count some also tests that nobody else
 * may come still.
 */
export function replyAsRead(facts: ReplyFacts, reply: SavedReply, named: boolean): ReplyAsRead {
  const asRead: ReplyAsRead = {};
  if (named || reply.status === "declined") asRead.replyText = facts.replyText;
  if (!leavesEvent(reply)) return asRead;
  const counted = facts.othersMayCome ? NO_ANSWERS : facts.householdText;
  if (counted !== null) asRead.householdCounted = counted;
  if (!facts.othersMayCome && facts.held.some(({ kind }) => kind === "household_answers")) {
    asRead.nobodyElse = true;
  }
  return asRead;
}

/**
 * The statement that refuses a batch when a part of `asRead` does not hold of
 * what is stored now, or null when there is none to test. It inserts a row with
 * NULL in the NOT NULL `rsvps.dietary` (`isReplyChangedRefusal`), and no row at
 * all while every part holds. It must be the batch's first: D1 rolls a refused
 * batch back whole, but bun:sqlite runs the statements one by one.
 */
export function refuseIfMoved(
  db: Db,
  ref: ReplyRef,
  asRead: ReplyAsRead,
  now: Temporal.Instant,
): BatchItem<"sqlite"> | null {
  const moved: SQL[] = [];
  if (asRead.replyText !== undefined) moved.push(sql`${replyText(ref)} IS NOT ${asRead.replyText}`);
  if (asRead.householdCounted !== undefined) {
    moved.push(
      sql`(NOT ${othersMayCome(ref)} AND ${householdText(ref)} NOT IN (${NO_ANSWERS}, ${asRead.householdCounted}))`,
    );
  }
  if (asRead.nobodyElse === true) moved.push(othersMayCome(ref));
  if (moved.length === 0) return null;
  return db.insert(rsvps).select(
    db
      .select({
        id: bound(crypto.randomUUID(), rsvps.id),
        guestId: bound(ref.guestId, rsvps.guestId),
        eventId: bound(ref.eventId, rsvps.eventId),
        status: bound("maybe", rsvps.status),
        dietary: sql`NULL`.as("dietary"),
        dietaryPresets: bound("", rsvps.dietaryPresets),
        dietaryConsentAt: sql`NULL`.as("dietary_consent_at"),
        dietaryConsentVersion: sql`NULL`.as("dietary_consent_version"),
        consentSource: bound("organiser_attested", rsvps.consentSource),
        submittedByGuestId: sql`NULL`.as("submitted_by_guest_id"),
        submittedViaLink: bound(false, rsvps.submittedViaLink),
        recordedByOsnProfileId: sql`NULL`.as("recorded_by_osn_profile_id"),
        dietaryAttestedByOsnProfileId: sql`NULL`.as("dietary_attested_by_osn_profile_id"),
        hostAttestedAt: sql`NULL`.as("host_attested_at"),
        hostAttestedVersion: sql`NULL`.as("host_attested_version"),
        hostAttestedByOsnProfileId: sql`NULL`.as("host_attested_by_osn_profile_id"),
        createdAt: bound(now, rsvps.createdAt),
      })
      .from(sql`(SELECT 1)`)
      .where(or(...moved)),
  );
}
