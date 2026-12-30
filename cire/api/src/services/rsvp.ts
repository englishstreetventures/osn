import { families, guestAccountLinks, guests, rsvps, weddings } from "@cire/db";
import {
  consentCoversAnswers,
  GUEST_DIETARY_CONSENT,
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
  parsePresets,
  PLUS_ONE_DIETARY_ATTESTATION,
  serialisePresets,
  type DietaryPreset,
} from "@cire/dietary";
import { Temporal } from "@shared/temporal";
import { and, eq, type GetColumnData, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias, type AnySQLiteColumn, unionAll } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import type { Db, ReturningTail } from "../db";
import {
  DbService,
  dbQuery,
  commitBatchResults,
  commitGroupedBatchesReturning,
  driverErrorText,
  MAX_STATEMENTS_PER_BATCH,
  outerColumn,
} from "../db";
import { metricRsvpAnswerSaved, metricRsvpUpserted } from "../metrics";
import type { RsvpWriter } from "../metrics";
import type { GuestAnswer, RsvpRecord } from "../schemas/rsvp";
import { savedToldToCaterer } from "./meal-choices";
import { refuseIfMoved, type ReplyAsRead } from "./reply-basis";
import {
  type AnswerStatements,
  type AnswerWrites,
  answersOnConsent,
  answersOnFirstRecord,
  answersOnHostRecord,
  answerStatements,
  DECLINE_STATEMENTS,
  declineStatements,
  decodeGuestAnswers,
  guestAnswersJson,
  heldAnswers,
  type ConsentSet,
  consentTime,
  hostTickSet,
  leavesEvent,
  NO_HOST_RECORD,
  restsOnWordOf,
  type SavedReply,
} from "./rsvp-answers";
import {
  buildHostStatusStatement,
  buildRecordStatement,
  pairKey,
  type RsvpChangeInput,
} from "./rsvp-changes";

/** RSVP consent provenance = who made the row's first consent record, and with
 *  no record who wrote the row (migration 0037). `guest` — the
 *  guest self-submitted and gave their own Art. 9(2)(a) consent.
 *  `organiser_attested` — an organiser recorded a phone/paper RSVP and attests
 *  the guest consented. `inviter_attested` — the household recorded the reply
 *  of the plus-one it brought (migration 0066). A host's attestation over a
 *  guest's or household's record is held beside it, in the `host_attested_*`
 *  columns, and leaves this as it is. Defaults to `guest` for the
 *  invite write path. Read off the column, so the enum has one home. */
export type ConsentSource = (typeof rsvps.$inferSelect)["consentSource"];

/** Dietary data on a plus-one's reply attested for a name the row no longer
 *  carries: the page or the portal showed the box for someone the household
 *  has since renamed (or removed). 409-class, so the writer reloads rather than
 *  attest for someone else. Raised by the organiser's write and the
 *  household's alike. */
export class PlusOneChanged extends Data.TaggedError("PlusOneChanged") {}

/** An answer refused inside the write: its question, option, invitation,
 *  reply or consent changed after the caller's read. 409-class, so the writer
 *  reloads and answers what the couple asks now. */
export class QuestionChanged extends Data.TaggedError("QuestionChanged") {}

/** Dietary data ticked under a copy that names no answers, over a reply whose
 *  answers stand on a record another kind of writer made. Taking the tick would
 *  put that record aside and leave the answers with none. 422-class, so the
 *  writer reloads and ticks the copy that names both. */
export class ConsentOutdated extends Data.TaggedError("ConsentOutdated") {}

/** A reply written over a stored one that has changed since the writer read it:
 *  a part the invite's page left alone (see `RsvpInput.onFile`), or anything an
 *  organiser's form was opened on (`refuseIfMoved`). 409-class, so the writer
 *  reads it again and sees what changed. */
export class ReplyChanged extends Data.TaggedError("ReplyChanged") {}

/** A save whose answers, and the replies they must commit beside, do not fit
 *  one D1 batch. 400-class: the save is refused whole rather than split. */
export class TooManyAnswers extends Data.TaggedError("TooManyAnswers") {}

function namedNow(guestId: string, name: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${guests} WHERE ${guests.id} = ${guestId} AND trim(${guests.firstName} || ' ' || ${guests.lastName}) = ${name.trim()})`;
}

/**
 * Whether a failed write is a reply refused by its attested name (see
 * `RsvpInput.attestedName`): the guard writes NULL into the NOT NULL
 * `rsvps.status`, and nothing else ever does — every other write takes the
 * status from a validated literal.
 */
export function isAttestedNameRefusal(error: unknown): boolean {
  return driverErrorText(error).includes("NOT NULL constraint failed: rsvps.status");
}

/**
 * Whether a failed write is an answer refused by its own checks (see
 * `answerStatements`): the guard writes NULL into the NOT NULL `answered_by`
 * of either answer table, and nothing else ever does.
 */
export function isAnswerGuardRefusal(error: unknown): boolean {
  return /NOT NULL constraint failed: rsvp_(household_)?answers\.answered_by/.test(
    driverErrorText(error),
  );
}

/**
 * Whether a failed write is a dietary-only tick refused over another writer's
 * record (see {@link ConsentOutdated}): the upsert writes NULL into the NOT
 * NULL `rsvps.consent_source`, and nothing else ever does.
 */
export function isConsentOverwriteRefusal(error: unknown): boolean {
  return driverErrorText(error).includes("NOT NULL constraint failed: rsvps.consent_source");
}

/**
 * Whether a failed write is a reply refused because what it replaces is no
 * longer what its writer read (see `RsvpInput.onFile` and `refuseIfMoved`): each
 * guard writes NULL into the NOT NULL `rsvps.dietary`, and nothing else ever
 * does.
 */
export function isReplyChangedRefusal(error: unknown): boolean {
  return /NOT NULL constraint failed: rsvps\.dietary(?![\w])/.test(driverErrorText(error));
}

type RefusedInside = PlusOneChanged | QuestionChanged | ConsentOutdated | ReplyChanged;

function refusedInsideTheWrite(error: unknown): Effect.Effect<never, RefusedInside> {
  if (isAttestedNameRefusal(error)) return Effect.fail(new PlusOneChanged());
  if (isAnswerGuardRefusal(error)) return Effect.fail(new QuestionChanged());
  if (isConsentOverwriteRefusal(error)) return Effect.fail(new ConsentOutdated());
  if (isReplyChangedRefusal(error)) return Effect.fail(new ReplyChanged());
  return Effect.die(error);
}

const commitOrRefuse = <A>(commit: () => Promise<A>): Effect.Effect<A, RefusedInside> =>
  Effect.tryPromise({ try: commit, catch: (error) => error }).pipe(
    Effect.catch(refusedInsideTheWrite),
  );

function statementsFor(
  db: Db,
  writes: AnswerWrites | undefined,
  now: Temporal.Instant,
  decline: Parameters<typeof declineStatements>[1],
): AnswerStatements {
  const answers = writes === undefined ? null : answerStatements(db, writes, now);
  const noes = declineStatements(db, decline);
  return {
    before: [...(answers?.before ?? []), ...noes.before],
    after: [...(answers?.after ?? []), ...noes.after],
  };
}

const declineOf = (
  familyId: SQL | string,
  reply: SavedReply,
): Parameters<typeof declineStatements>[1] => {
  return {
    familyId,
    declined: reply.status === "declined" ? [reply] : [],
    settles: leavesEvent(reply) ? [reply.eventId] : [],
    saved: [reply],
  };
};

async function commitReply<Row>(
  db: Db,
  statements: AnswerStatements & { upsert: BatchItem<"sqlite"> },
  guard: BatchItem<"sqlite"> | null,
): Promise<Row | undefined> {
  const ahead = [...(guard === null ? [] : [guard]), ...statements.before];
  const results = await commitBatchResults(db, [...ahead, statements.upsert, ...statements.after]);
  return (results[ahead.length] as readonly Row[])[0];
}

function packByEvent(replies: readonly RsvpInput[]): RsvpInput[][] {
  const room = MAX_STATEMENTS_PER_BATCH - DECLINE_STATEMENTS;
  const byEvent = new Map<string, RsvpInput[]>();
  for (const reply of replies) {
    byEvent.set(reply.eventId, [...(byEvent.get(reply.eventId) ?? []), reply]);
  }
  const groups: RsvpInput[][] = [];
  for (const ofEvent of byEvent.values()) {
    const filling = groups.at(-1);
    if (filling !== undefined && filling.length + ofEvent.length <= room) {
      filling.push(...ofEvent);
      continue;
    }
    for (let at = 0; at < ofEvent.length; at += room) groups.push(ofEvent.slice(at, at + room));
  }
  return groups;
}

function countAnswers(writes: AnswerWrites | undefined): Effect.Effect<void> {
  return Effect.sync(() => {
    for (const write of [...(writes?.person ?? []), ...(writes?.household ?? [])]) {
      metricRsvpAnswerSaved(write.kind, write.answeredBy);
    }
  });
}

/**
 * The consent version a reply is stamped with, chosen by who recorded it and,
 * for an organiser, whom it is about: each writer ticks its own words, and the
 * row names the version of those words — the guest's own-consent copy, the
 * household's attestation for its plus-one, or the organiser's attestation for
 * a phone or paper reply, which speaks of the guest or, on a plus-one's reply,
 * of the plus-one. The one place a version is chosen.
 */
export function dietaryConsentVersionFor(source: ConsentSource, isPlusOne = false): string {
  switch (source) {
    case "inviter_attested":
      return PLUS_ONE_DIETARY_ATTESTATION.version;
    case "organiser_attested":
      return isPlusOne
        ? ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version
        : ORGANISER_DIETARY_ATTESTATION.version;
    case "guest":
      return GUEST_DIETARY_CONSENT.version;
  }
}

/**
 * Whether a stored consent record may open the invite's box for this person
 * already ticked: it must have been made by the writer that box speaks for,
 * against the words the box shows now, the RSVP copy that names dietary needs,
 * meals and answers. A member's box is their own consent (`guest`); a
 * plus-one's is the household's attestation (`inviter_attested`). A record of
 * the older dietary-only wording is not current, since it agreed to less than
 * the box now says. A record anyone else made — an organiser's phone reply —
 * never pre-ticks either box: a pre-ticked box is not consent (Art. 4(11)), and
 * the person ticking it did not make that record. Nor does their own record
 * while a host's attestation stands beside it (`hostVersion`), since part of
 * what the box covers rests on the host's word. The claim payload and the
 * RSVP read-back both answer through this, so the two cannot disagree.
 */
export function isConsentCurrent(row: {
  version: string | null;
  source: ConsentSource;
  hostVersion: string | null;
  isPlusOne: boolean;
}): boolean {
  return (
    row.hostVersion === null &&
    row.source === (row.isPlusOne ? "inviter_attested" : "guest") &&
    consentCoversAnswers(row.version, row.source, row.isPlusOne)
  );
}

function writerOf(source: ConsentSource): RsvpWriter {
  return source === "organiser_attested" ? "organiser" : "guest";
}

/** One guest×event RSVP to upsert. */
export interface RsvpInput {
  guestId: string;
  eventId: string;
  status: "attending" | "declined" | "maybe";
  dietary: string;
  dietaryPresets: readonly DietaryPreset[];
  dietaryConsent: boolean;
  consentSource?: ConsentSource;
  plusOne?: boolean;
  submittedByGuestId?: string | null;
  /**
   * The account the sender is signed in with, when it is the one their link
   * names. The write marks the reply `submitted_via_link` only while that link
   * still stands, so a link removed since the caller's read leaves no mark.
   */
  submittedViaAccountId?: string | null;
  recordedByOsnProfileId?: string | null;
  attestedName?: string;
  /** The consent version a ticked box stamps, when the writer named the words
   *  it showed; otherwise the dietary-only copy {@link dietaryConsentVersionFor}
   *  picks. */
  consentVersion?: string;
  /**
   * Without `dietaryConsent`: what a reply that holds answers does with its
   * consent record — keep it as stored (the default), or stamp it afresh
   * (`"stamp"`, a box ticked over a reply that brings no new data). A reply
   * holding no answers clears it either way, and a no keeps one only where it
   * covers the answers held. A host's attestation beside the record is kept and
   * cleared with it. With `dietaryConsent` for the dietary-only copy, such a
   * reply keeps a record its own writer made for the RSVP copy, which covers the
   * dietary needs too, and refuses the tick with {@link ConsentOutdated} over a
   * first record another kind of writer made for it. An organiser's tick follows
   * {@link hostTickSet}. Decided inside the write, so an answer written by
   * another save since the caller's read still counts.
   */
  answersConsent?: "keep" | "stamp";
  /**
   * The stored columns this reply was written over, as the caller read them:
   * each part named must still hold that value when the row is written, or the
   * write is refused with {@link ReplyChanged}. A part left out is written
   * whatever is stored, and a pair with no stored row passes.
   */
  onFile?: {
    status?: string | undefined;
    dietary?: string | undefined;
    dietaryPresets?: string | undefined;
  };
}

function stampedVersion(input: RsvpInput): string {
  return (
    input.consentVersion ??
    dietaryConsentVersionFor(input.consentSource ?? "guest", input.plusOne ?? false)
  );
}

const stillLinked = (guestId: string | null, osnAccountId: string | null): SQL | false =>
  guestId !== null &&
  osnAccountId !== null &&
  sql`EXISTS (SELECT 1 FROM ${guestAccountLinks} WHERE ${guestAccountLinks.guestId} = ${guestId} AND ${guestAccountLinks.osnAccountId} = ${osnAccountId})`;

function rsvpUpsertRow(input: RsvpInput, now: Temporal.Instant) {
  const consentSource: ConsentSource = input.consentSource ?? "guest";
  const dietaryConsentAt = input.dietaryConsent ? now : null;
  const dietaryConsentVersion = input.dietaryConsent ? stampedVersion(input) : null;
  const submittedByGuestId = input.submittedByGuestId ?? null;
  const recordedByOsnProfileId = input.recordedByOsnProfileId ?? null;
  const set = {
    status: input.status,
    dietary: input.dietary,
    dietaryPresets: serialisePresets(input.dietaryPresets),
    dietaryConsentAt,
    dietaryConsentVersion,
    consentSource,
    submittedByGuestId,
    submittedViaLink: stillLinked(submittedByGuestId, input.submittedViaAccountId ?? null),
    recordedByOsnProfileId,
    dietaryAttestedByOsnProfileId:
      dietaryConsentVersion !== null && consentSource === "organiser_attested"
        ? recordedByOsnProfileId
        : null,
    ...NO_HOST_RECORD,
  };
  return {
    values: {
      id: crypto.randomUUID(),
      guestId: input.guestId,
      eventId: input.eventId,
      ...set,
      createdAt: now,
    },
    set,
  };
}

const RECORD_COLUMNS = [
  "dietaryConsentAt",
  "dietaryConsentVersion",
  "dietaryAttestedByOsnProfileId",
  "hostAttestedAt",
  "hostAttestedVersion",
  "hostAttestedByOsnProfileId",
] as const;

const whileHeld = (stands: SQL, consent: ConsentSet, writer: ConsentSource): ConsentSet => {
  const kept = { ...consent };
  for (const column of RECORD_COLUMNS) {
    kept[column] = sql`CASE WHEN ${stands} THEN ${consent[column]} END`;
  }
  kept.consentSource = sql`CASE WHEN ${stands} THEN ${consent.consentSource} ELSE ${writer} END`;
  return kept;
};

const AS_STORED: ConsentSet = {
  consentSource: sql`${rsvps.consentSource}`,
  dietaryConsentAt: sql`${rsvps.dietaryConsentAt}`,
  dietaryConsentVersion: sql`${rsvps.dietaryConsentVersion}`,
  dietaryAttestedByOsnProfileId: sql`${rsvps.dietaryAttestedByOsnProfileId}`,
  hostAttestedAt: sql`${rsvps.hostAttestedAt}`,
  hostAttestedVersion: sql`${rsvps.hostAttestedVersion}`,
  hostAttestedByOsnProfileId: sql`${rsvps.hostAttestedByOsnProfileId}`,
};

function consentSet(input: RsvpInput, now: Temporal.Instant): Partial<ConsentSet> {
  const person = input.plusOne ? "plusOne" : "guest";
  const writer: ConsentSource = input.consentSource ?? "guest";
  const byHost = writer === "organiser_attested";
  const version = stampedVersion(input);
  const at = consentTime(now);
  const tick = { version, at: now, by: input.recordedByOsnProfileId ?? null };
  if (input.dietaryConsent && input.consentVersion !== undefined) {
    return byHost ? hostTickSet(tick) : {};
  }
  if (input.dietaryConsent) {
    if (byHost) return hostTickSet(tick, person);
    const covered = answersOnFirstRecord[person];
    const besides = answersOnHostRecord[person];
    return {
      consentSource: sql`CASE WHEN ${covered} AND ${rsvps.consentSource} <> ${writer} THEN NULL ELSE ${writer} END`,
      dietaryConsentAt: sql`CASE WHEN ${covered} THEN ${rsvps.dietaryConsentAt} ELSE ${at} END`,
      dietaryConsentVersion: sql`CASE WHEN ${covered} THEN ${rsvps.dietaryConsentVersion} ELSE ${version} END`,
      dietaryAttestedByOsnProfileId: sql`CASE WHEN ${covered} THEN ${rsvps.dietaryAttestedByOsnProfileId} END`,
      hostAttestedAt: sql`CASE WHEN ${besides} THEN ${rsvps.hostAttestedAt} END`,
      hostAttestedVersion: sql`CASE WHEN ${besides} THEN ${rsvps.hostAttestedVersion} END`,
      hostAttestedByOsnProfileId: sql`CASE WHEN ${besides} THEN ${rsvps.hostAttestedByOsnProfileId} END`,
    };
  }
  if (input.answersConsent === "stamp") {
    if (byHost) return whileHeld(heldAnswers, hostTickSet(tick), writer);
    return {
      dietaryConsentAt: sql`CASE WHEN ${heldAnswers} THEN ${at} END`,
      dietaryConsentVersion: sql`CASE WHEN ${heldAnswers} THEN ${version} END`,
    };
  }
  const stands = input.status === "declined" ? answersOnConsent[person] : heldAnswers;
  return whileHeld(stands, AS_STORED, writer);
}

function stillOnFile({ guestId, eventId, onFile = {} }: RsvpInput): SQL | undefined {
  const moved = [
    onFile.status === undefined ? undefined : sql`${rsvps.status} <> ${onFile.status}`,
    onFile.dietary === undefined ? undefined : sql`${rsvps.dietary} <> ${onFile.dietary}`,
    onFile.dietaryPresets === undefined
      ? undefined
      : sql`${rsvps.dietaryPresets} <> ${onFile.dietaryPresets}`,
  ].filter((test) => test !== undefined);
  if (moved.length === 0) return undefined;
  return sql`NOT EXISTS (SELECT 1 FROM ${rsvps} WHERE ${rsvps.guestId} = ${guestId} AND ${rsvps.eventId} = ${eventId} AND (${sql.join(moved, sql` OR `)}))`;
}

function rsvpUpsert(db: Db, input: RsvpInput, now: Temporal.Instant) {
  const row = rsvpUpsertRow(input, now);
  const { values } = row;
  const unmoved = stillOnFile(input);
  const dietary =
    unmoved === undefined ? values.dietary : sql`CASE WHEN ${unmoved} THEN ${values.dietary} END`;
  const status =
    input.attestedName === undefined
      ? values.status
      : sql`CASE WHEN ${namedNow(input.guestId, input.attestedName)} THEN ${values.status} ELSE NULL END`;
  return db
    .insert(rsvps)
    .values({ ...values, status, dietary })
    .onConflictDoUpdate({
      target: [rsvps.guestId, rsvps.eventId],
      set: { ...row.set, ...consentSet(input, now) },
    });
}

/**
 * A reply without its "Answered by" — the shape it has wherever the member
 * step is off: a host preview, and a household of an excluded wedding while
 * account linking is off for it.
 */
export function withoutSubmitter<T extends { submittedBy?: unknown }>(
  row: T,
): Omit<T, "submittedBy"> {
  const { submittedBy: _submittedBy, ...rest } = row;
  return rest;
}

type RsvpRow = Omit<RsvpRecord, "dietaryPresets" | "consentCurrent" | "submittedBy"> & {
  dietaryPresets: string;
  dietaryConsentVersion: string | null;
  hostAttestedVersion: string | null;
  consentSource: ConsentSource;
  plusOneOf: string | null;
  submittedByGuestId: string | null;
  submittedByFirstName: string | null;
};

function toRsvpRecord(row: RsvpRow): RsvpRecord {
  const {
    dietaryConsentVersion,
    hostAttestedVersion,
    consentSource,
    plusOneOf,
    submittedByGuestId,
    submittedByFirstName,
    ...rest
  } = row;
  return {
    ...rest,
    submittedBy:
      submittedByGuestId !== null && submittedByFirstName !== null
        ? { guestId: submittedByGuestId, firstName: submittedByFirstName }
        : null,
    dietaryPresets: parsePresets(row.dietaryPresets),
    consentCurrent: isConsentCurrent({
      version: dietaryConsentVersion,
      source: consentSource,
      hostVersion: hostAttestedVersion,
      isPlusOne: plusOneOf !== null,
    }),
  };
}

const senderInHousehold = (submitter: {
  id: AnySQLiteColumn;
  familyId: AnySQLiteColumn;
}): SQL | undefined =>
  and(eq(submitter.id, rsvps.submittedByGuestId), eq(submitter.familyId, guests.familyId));

function buildFamilyRsvpsQuery(db: Db, familyId: string) {
  const submitter = alias(guests, "submitter");
  return db
    .select({
      guestId: rsvps.guestId,
      eventId: rsvps.eventId,
      status: rsvps.status,
      dietary: rsvps.dietary,
      dietaryPresets: rsvps.dietaryPresets,
      dietaryConsentVersion: rsvps.dietaryConsentVersion,
      hostAttestedVersion: rsvps.hostAttestedVersion,
      consentSource: rsvps.consentSource,
      plusOneOf: guests.plusOneOfGuestId,
      submittedByGuestId: rsvps.submittedByGuestId,
      submittedByFirstName: submitter.firstName,
    })
    .from(rsvps)
    .innerJoin(guests, eq(rsvps.guestId, guests.id))
    .leftJoin(submitter, senderInHousehold(submitter))
    .where(eq(guests.familyId, familyId));
}

type TailRow = { [K in keyof RsvpRow]: RsvpRow[K] | null } & { answers: string | null };
type ReplyRow = RsvpRow & { answers: string | null };

const isReplyRow = (row: TailRow): row is ReplyRow => row.guestId !== null;

const tailColumn = <C extends AnySQLiteColumn>(column: C) =>
  sql<GetColumnData<C> | null>`${column}`.as(column.name);
const noColumn = <C extends AnySQLiteColumn>(column: C) =>
  sql<GetColumnData<C> | null>`NULL`.as(column.name);

// WARNING: alias both halves by the same names; D1's batch path keys a union's rows by name, and a mismatch drops a column.
function buildFamilyRepliesAndAnswers(db: Db, familyId: string) {
  const submitter = alias(guests, "submitter");
  const replies = db
    .select({
      guestId: tailColumn(rsvps.guestId),
      eventId: tailColumn(rsvps.eventId),
      status: tailColumn(rsvps.status),
      dietary: tailColumn(rsvps.dietary),
      dietaryPresets: tailColumn(rsvps.dietaryPresets),
      dietaryConsentVersion: tailColumn(rsvps.dietaryConsentVersion),
      hostAttestedVersion: tailColumn(rsvps.hostAttestedVersion),
      consentSource: tailColumn(rsvps.consentSource),
      plusOneOf: tailColumn(guests.plusOneOfGuestId),
      submittedByGuestId: tailColumn(rsvps.submittedByGuestId),
      submittedByFirstName: tailColumn(submitter.firstName),
      answers: sql<string | null>`NULL`.as("answers"),
    })
    .from(rsvps)
    .innerJoin(guests, eq(rsvps.guestId, guests.id))
    .leftJoin(submitter, senderInHousehold(submitter))
    .where(eq(guests.familyId, familyId));
  const answers = db
    .select({
      guestId: noColumn(rsvps.guestId),
      eventId: noColumn(rsvps.eventId),
      status: noColumn(rsvps.status),
      dietary: noColumn(rsvps.dietary),
      dietaryPresets: noColumn(rsvps.dietaryPresets),
      dietaryConsentVersion: noColumn(rsvps.dietaryConsentVersion),
      hostAttestedVersion: noColumn(rsvps.hostAttestedVersion),
      consentSource: noColumn(rsvps.consentSource),
      plusOneOf: noColumn(guests.plusOneOfGuestId),
      submittedByGuestId: noColumn(rsvps.submittedByGuestId),
      submittedByFirstName: noColumn(guests.firstName),
      answers: guestAnswersJson({
        familyId: outerColumn(families.id),
        tier: outerColumn(weddings.tier),
      }).as("answers"),
    })
    .from(families)
    .innerJoin(weddings, eq(weddings.id, families.weddingId))
    .where(eq(families.id, familyId));
  return unionAll(replies, answers) as ReturningTail<TailRow>;
}

/** A household's replies after a save, and its answers as it may see them
 *  (absent for a household with none whose wedding is below gold). */
export interface RsvpList {
  rsvps: RsvpRecord[];
  answers?: GuestAnswer[];
}

export const rsvpService = {
  /**
   * An organiser's reply that brings no dietary need: a yes or a maybe that
   * leaves them alone, and every no. A yes or a maybe writes `status` and leaves
   * the stored dietary answer and its consent record as they are, whoever gave
   * them; a no empties the dietary answer. The caller has checked that the guest
   * is in `familyId`, a household of `weddingId`, and is invited to the event;
   * this does not check again.
   *
   * One upsert. With no prior reply it inserts an organiser-attested row
   * holding no dietary data. Over a prior reply, a yes or a maybe keeps
   * `consent_source` while the row holds any dietary data or consent record
   * (that column is then the data's consent basis, given by whoever wrote it);
   * a row holding none is repointed to `organiser_attested`, the writer of
   * what it now holds. `recorded_by_osn_profile_id` always names this organiser;
   * the attester of a kept consent record stays, as does a host's attestation
   * beside it, and a row holding no record names none.
   *
   * A no also takes the guest's answers to the couple's questions there, and,
   * like a plus-one's maybe, the household's once nobody of it may come, in the
   * same batch ({@link declineStatements}). Its consent record, and a host's
   * beside it, stay only while either covers an answer still held, the
   * household's on a member's reply ({@link answersOnConsent}), and go otherwise.
   *
   * The same D1 batch writes a `host_status_set` change-log row naming this
   * organiser, after the upsert, so the status and its record commit together
   * or not at all. `familyId` must be the guest's household in `weddingId`.
   * Returns the row as stored.
   *
   * `asRead` is what the caller read of the reply: the batch refuses with
   * {@link ReplyChanged}, writing and deleting nothing, when a part of it has
   * changed since ({@link refuseIfMoved}).
   *
   * `answers`, when given, commit in the same batch: their clears before the
   * upsert, their writes after it, each refusing the whole batch with
   * {@link QuestionChanged} when its own checks fail. When they write an
   * answer, `consentVersion` names the organiser's attestation, made now by this
   * organiser and stored by {@link hostTickSet}. When they only clear, the
   * reply's consent record goes with the last thing it stood for: on a yes or a
   * maybe it stays while the reply holds dietary data or another answer
   * ({@link heldAnswers}). `attestedName` guards a plus-one's write as
   * `RsvpInput.attestedName` does, refusing the batch with
   * {@link PlusOneChanged}.
   */
  recordStatus(input: {
    weddingId: string;
    familyId: string;
    guestId: string;
    eventId: string;
    status: RsvpInput["status"];
    recordedByOsnProfileId: string;
    plusOne: boolean;
    attestedName?: string;
    asRead?: ReplyAsRead;
    answers?: {
      writes: AnswerWrites;
      consentVersion: string | null;
    };
  }): Effect.Effect<
    {
      status: RsvpInput["status"];
      dietary: string;
      dietaryPresets: DietaryPreset[];
      consentSource: ConsentSource;
      toldToCaterer: boolean;
    },
    RefusedInside,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = Temporal.Now.instant();
      const { before, after } = statementsFor(
        db,
        input.answers?.writes,
        now,
        declineOf(input.familyId, input),
      );
      const person = input.plusOne ? "plusOne" : "guest";
      const declines = input.status === "declined";
      const stands = declines
        ? answersOnConsent[person]
        : sql`${rsvps.dietary} <> '' OR ${rsvps.dietaryPresets} <> '' OR ${
            input.answers === undefined
              ? sql`${rsvps.dietaryConsentVersion} IS NOT NULL`
              : heldAnswers
          }`;
      const attest = input.answers?.consentVersion ?? null;
      const consentRecord =
        attest === null
          ? whileHeld(stands, AS_STORED, "organiser_attested")
          : hostTickSet({ version: attest, at: now, by: input.recordedByOsnProfileId });
      const upsert = db
        .insert(rsvps)
        .values({
          id: crypto.randomUUID(),
          guestId: input.guestId,
          eventId: input.eventId,
          status:
            input.attestedName === undefined
              ? input.status
              : sql`CASE WHEN ${namedNow(input.guestId, input.attestedName)} THEN ${input.status} END`,
          dietary: "",
          dietaryPresets: "",
          dietaryConsentAt: attest === null ? null : now,
          dietaryConsentVersion: attest,
          consentSource: "organiser_attested",
          submittedByGuestId: null,
          submittedViaLink: false,
          recordedByOsnProfileId: input.recordedByOsnProfileId,
          dietaryAttestedByOsnProfileId: attest === null ? null : input.recordedByOsnProfileId,
          createdAt: now,
        })
        .onConflictDoUpdate({
          target: [rsvps.guestId, rsvps.eventId],
          set: {
            status: input.status,
            dietary: declines ? "" : sql`${rsvps.dietary}`,
            dietaryPresets: declines ? "" : sql`${rsvps.dietaryPresets}`,
            submittedByGuestId: null,
            submittedViaLink: false,
            recordedByOsnProfileId: input.recordedByOsnProfileId,
            ...consentRecord,
          },
        })
        .returning({
          status: rsvps.status,
          dietary: rsvps.dietary,
          dietaryPresets: rsvps.dietaryPresets,
          consentSource: restsOnWordOf,
          toldToCaterer: savedToldToCaterer,
        });
      const record = buildHostStatusStatement(
        db,
        {
          weddingId: input.weddingId,
          guestId: input.guestId,
          eventId: input.eventId,
          osnProfileId: input.recordedByOsnProfileId,
        },
        now,
      );
      const guard = refuseIfMoved(db, input, input.asRead ?? {}, now);
      const row = yield* commitOrRefuse(() =>
        commitReply<{
          status: RsvpInput["status"];
          dietary: string;
          dietaryPresets: string;
          consentSource: ConsentSource;
          toldToCaterer: boolean;
        }>(db, { before, upsert, after: [...after, record] }, guard),
      );
      if (!row) return yield* Effect.die(new Error("rsvp upsert returned no row"));
      yield* Effect.sync(() => metricRsvpUpserted(input.status, "organiser", "ok"));
      yield* countAnswers(input.answers?.writes);
      return {
        status: row.status,
        dietary: row.dietary,
        dietaryPresets: parsePresets(row.dietaryPresets),
        consentSource: row.consentSource,
        toldToCaterer: row.toldToCaterer,
      };
    }).pipe(Effect.withSpan("cire.rsvp.recordStatus"));
  },

  /**
   * An organiser's reply that brings the dietary answer, a yes or a maybe, with
   * the answers given beside it: the reply's upsert and the answers' statements
   * in one D1 batch, the clears first, so the reply and its answers commit
   * together or not at all. A no goes to {@link rsvpService.recordStatus},
   * which logs it and stores no dietary need. A reply carrying
   * an `attestedName` refuses the batch with {@link PlusOneChanged} when the
   * row no longer carries that name; an answer whose own checks fail, with
   * {@link QuestionChanged}; dietary data ticked under a copy that names no
   * answers, over another writer's record, with {@link ConsentOutdated}; a part
   * of `asRead` that has changed since the caller read it, with
   * {@link ReplyChanged}.
   *
   * A plus-one's maybe takes the household's answers there with it once nobody
   * of it may come ({@link declineStatements}), in that batch too.
   *
   * The caller has checked that the guest is in the household and invited to
   * the event; this does not check again. Returns what the write decides: on
   * whose word the row's data rests after the save ({@link restsOnWordOf}), and
   * whether the caterer may be told its needs ({@link savedToldToCaterer}).
   */
  recordReply(
    input: RsvpInput,
    answers?: AnswerWrites,
    asRead: ReplyAsRead = {},
  ): Effect.Effect<
    { consentSource: ConsentSource; toldToCaterer: boolean },
    RefusedInside,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = Temporal.Now.instant();
      const { guestId, eventId } = input;
      const familyId = sql`(SELECT ${guests.familyId} FROM ${guests} WHERE ${guests.id} = ${guestId})`;
      const statements = statementsFor(db, answers, now, declineOf(familyId, input));
      const upsert = rsvpUpsert(db, input, now).returning({
        consentSource: restsOnWordOf,
        toldToCaterer: savedToldToCaterer,
      });
      const guard = refuseIfMoved(db, { guestId, eventId, familyId }, asRead, now);
      const row = yield* commitOrRefuse(() =>
        commitReply<{ consentSource: ConsentSource; toldToCaterer: boolean }>(
          db,
          { ...statements, upsert },
          guard,
        ),
      );
      if (!row) return yield* Effect.die(new Error("rsvp upsert returned no row"));
      const writer = writerOf(input.consentSource ?? "guest");
      yield* Effect.sync(() => metricRsvpUpserted(input.status, writer, "ok"));
      yield* countAnswers(answers);
      return row;
    }).pipe(Effect.withSpan("cire.rsvp.recordReply"));
  },

  getRsvpsForFamily(familyId: string): Effect.Effect<RsvpRecord[], never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const rows = yield* dbQuery(() => buildFamilyRsvpsQuery(db, familyId).all());

      return rows.map(toRsvpRecord);
    }).pipe(Effect.withSpan("cire.rsvp.list"));
  },

  /**
   * Upsert a household's replies, one per guest and event, and read the
   * household back, in one commit: the read-back rides as the last statement
   * of the same `db.batch()` array. The caller has checked that every
   * `guestId` belongs to `familyId` and every (guest, event) pair is a real
   * invitation; this does not check again. The read-back is keyed only on the
   * authenticated `familyId`, never on anything in `inputs`, and an empty
   * `inputs` still runs it.
   *
   * Each pair is its own upsert, sent in D1 batches of at most
   * `MAX_STATEMENTS_PER_BATCH`, which commit one by one: past that size a save
   * is not atomic, and each upsert is safe to send again. Every statement
   * shares one `now`, so every reply and consent record of a save carries one
   * time.
   *
   * `changeLog`, when given, writes the household's RSVP changes as one
   * statement after the upserts and before the read-back, stamped with the
   * same `now`. Up to 49 pairs, or 46 in a save that holds a no, that is the
   * replies' own batch; past that the upserts fill earlier batches and the
   * change row rides the last, so a failure there loses the log entry, never
   * invents one for a reply that did not land.
   *
   * A no takes the guest's answers to the couple's questions at that event, and,
   * like a plus-one's reply that is not a yes ({@link leavesEvent}), the
   * household's there once nobody of it may come, counting the save's own
   * replies ({@link declineStatements}). Those deletes commit with the replies
   * they follow from: every reply of the save to such an event is in one batch
   * with them, so a save that stops part-way leaves no event with its noes
   * stored and its answers kept, or the reverse. An event with more than 47 such
   * replies cannot fit one: each batch then takes its own guests' answers, and
   * the last takes the household's. A plus-one's reply that leads its attested
   * name commits in the first batch, whatever its event, and the replies to the
   * events left share that batch when they all fit in it.
   *
   * A body naming one pair twice stores its last reply, so only that one is
   * written, and only that one can be a no. One reply per guest carrying an
   * `attestedName` is written first, so the first D1 batch tests every attested
   * name: a name that moved before the save began fails that batch before any
   * reply or change row of the save commits, and the save fails
   * {@link PlusOneChanged}. Only a rename landing between two batches of one
   * save, one of more than 49 statements, can still refuse a later batch after
   * earlier ones committed, leaving the change row unwritten, the ceiling's
   * trade above. A refused batch leaves nothing of itself written. The same
   * holds for a tick refused with {@link ConsentOutdated} and a reply refused
   * with {@link ReplyChanged}, which the caller checks on its own read first.
   *
   * `answers`, when given, also commit in that first batch, as one group: their
   * clears, the attested-name leads, the replies of `answers.pairs` that the
   * answers' checks read, then the answers' writes ({@link answerStatements}).
   * An answer whose own checks fail refuses the batch with
   * {@link QuestionChanged}, so a refused answer leaves nothing of the save
   * behind. A group too big for one batch fails
   * {@link TooManyAnswers} before anything is sent.
   *
   * Returns the household's replies and, from the same tail statement, its
   * answers as it may see them.
   */
  submitRsvpsAndList(
    inputs: readonly RsvpInput[],
    familyId: string,
    changeLog?: {
      weddingId: string;
      changes: readonly RsvpChangeInput[];
      actorGuestId?: string | null;
    },
    answers?: AnswerWrites,
  ): Effect.Effect<
    RsvpList,
    PlusOneChanged | QuestionChanged | ConsentOutdated | ReplyChanged | TooManyAnswers,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const lastByPair = new Map<string, RsvpInput>();
      for (const input of inputs) {
        const key = pairKey(input.guestId, input.eventId);
        lastByPair.delete(key);
        lastByPair.set(key, input);
      }
      const replies = [...lastByPair.values()];
      const leads = new Map<string, RsvpInput>();
      for (const reply of replies) {
        if (reply.attestedName !== undefined && !leads.has(reply.guestId)) {
          leads.set(reply.guestId, reply);
        }
      }
      const first = new Set([
        ...leads.values(),
        ...replies.filter((r) => answers?.pairs.has(pairKey(r.guestId, r.eventId)) === true),
      ]);
      const leftAt = new Set(replies.filter(leavesEvent).map((r) => r.eventId));
      const rest = replies.filter((r) => !first.has(r));
      const apart = rest.filter((r) => !leftAt.has(r.eventId));
      const leaving = rest.filter((r) => leftAt.has(r.eventId));

      const now = Temporal.Now.instant();
      const groupsOf = (together: readonly RsvpInput[][]) => {
        const lastFor = new Map(together.flatMap((g, i) => g.map((r) => [r.eventId, i] as const)));
        return together.map((group, i) => {
          const { before, after } = statementsFor(db, i === 0 ? answers : undefined, now, {
            familyId,
            declined: group.filter((r) => r.status === "declined"),
            settles: [...leftAt].filter((eventId) => lastFor.get(eventId) === i),
            saved: replies,
          });
          return [...before, ...group.map((reply) => rsvpUpsert(db, reply, now)), ...after];
        });
      };
      const whole = groupsOf([[...first, ...leaving]]);
      const groups = whole.every((group) => group.length <= MAX_STATEMENTS_PER_BATCH)
        ? whole.filter((group) => group.length > 0)
        : groupsOf([
            ...(answers === undefined ? packByEvent([...first]) : [[...first]]),
            ...packByEvent(leaving),
          ]);
      if (answers !== undefined && (groups[0]?.length ?? 0) > MAX_STATEMENTS_PER_BATCH) {
        return yield* Effect.fail(new TooManyAnswers());
      }
      const namedFirst = apart.toSorted(
        (a, b) => Number(a.attestedName === undefined) - Number(b.attestedName === undefined),
      );
      for (const reply of namedFirst) groups.push([rsvpUpsert(db, reply, now)]);
      const record = changeLog ? buildRecordStatement(db, changeLog, now) : null;
      if (record) groups.push([record]);

      const rows = yield* commitOrRefuse(() =>
        commitGroupedBatchesReturning<TailRow>(
          db,
          groups,
          buildFamilyRepliesAndAnswers(db, familyId),
        ),
      );

      for (const reply of replies) {
        const writer = writerOf(reply.consentSource ?? "guest");
        yield* Effect.sync(() => metricRsvpUpserted(reply.status, writer, "ok"));
      }
      yield* countAnswers(answers);

      const seen = decodeGuestAnswers(rows.find((row) => !isReplyRow(row))?.answers ?? null);
      const listed: RsvpRecord[] = rows
        .filter(isReplyRow)
        .map(({ answers: _answers, ...row }) => toRsvpRecord(row));
      return seen === undefined ? { rsvps: listed } : { rsvps: listed, answers: seen };
    }).pipe(Effect.withSpan("cire.rsvp.submitAndList"));
  },
};
