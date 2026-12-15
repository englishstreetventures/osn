import { families, rsvps, guests } from "@cire/db";
import {
  GUEST_DIETARY_CONSENT,
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
  parsePresets,
  PLUS_ONE_DIETARY_ATTESTATION,
  serialisePresets,
  type DietaryPreset,
} from "@cire/dietary";
import { eq, type GetColumnData, getTableColumns, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias, type AnySQLiteColumn, unionAll } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import type { Db, ReturningTail } from "../db";
import {
  DbService,
  dbQuery,
  commitBatchResults,
  commitGroupedBatches,
  commitGroupedBatchesReturning,
  driverErrorText,
  MAX_STATEMENTS_PER_BATCH,
  outerColumn,
} from "../db";
import { metricRsvpAnswerSaved, metricRsvpUpserted } from "../metrics";
import type { RsvpWriter } from "../metrics";
import type { GuestAnswer, RsvpRecord } from "../schemas/rsvp";
import {
  type AnswerWrites,
  answerStatements,
  decodeGuestAnswers,
  guestAnswersJson,
  holdsAnswers,
  storedConsentCovers,
} from "./rsvp-answers";
import {
  buildHostStatusStatement,
  buildRecordStatement,
  pairKey,
  type RsvpChangeInput,
} from "./rsvp-changes";

/** RSVP consent provenance = who recorded the row AND on whose consent
 *  authority the dietary free-text is held (migration 0037). `guest` — the
 *  guest self-submitted and gave their own Art. 9(2)(a) consent.
 *  `organiser_attested` — an organiser recorded a phone/paper RSVP and attests
 *  the guest consented. `inviter_attested` — the household recorded the reply
 *  of the plus-one it brought (migration 0066). Defaults to `guest` for the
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

function refusedInsideTheWrite(
  error: unknown,
): Effect.Effect<never, PlusOneChanged | QuestionChanged> {
  if (isAttestedNameRefusal(error)) return Effect.fail(new PlusOneChanged());
  if (isAnswerGuardRefusal(error)) return Effect.fail(new QuestionChanged());
  return Effect.die(error);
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
 * against the words the box shows now. A member's box is their own consent
 * (`guest`, the own-consent version); a plus-one's is the household's
 * attestation (`inviter_attested`, the attestation version). A record anyone
 * else made — an organiser's phone reply — never pre-ticks either box: a
 * pre-ticked box is not consent (Art. 4(11)), and the person ticking it did not
 * make that record. The claim payload and the RSVP read-back both answer
 * through this, so the two cannot disagree.
 */
export function isDietaryConsentCurrent(row: {
  version: string | null;
  source: ConsentSource;
  isPlusOne: boolean;
}): boolean {
  if (row.isPlusOne) {
    return (
      row.source === "inviter_attested" && row.version === PLUS_ONE_DIETARY_ATTESTATION.version
    );
  }
  return row.source === "guest" && row.version === GUEST_DIETARY_CONSENT.version;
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
  submittedViaLink?: boolean;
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
   * holding no answers clears it either way. With `dietaryConsent` for the
   * dietary-only copy, such a reply keeps a record its own writer made for the
   * RSVP copy, which covers the dietary needs too. Decided inside the write, so
   * an answer written by another save since the caller's read still counts.
   */
  answersConsent?: "keep" | "stamp";
}

function stampedVersion(input: RsvpInput): string {
  return (
    input.consentVersion ??
    dietaryConsentVersionFor(input.consentSource ?? "guest", input.plusOne ?? false)
  );
}

function rsvpUpsertRow(input: RsvpInput, now: Date) {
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
    submittedViaLink: submittedByGuestId !== null && (input.submittedViaLink ?? false),
    recordedByOsnProfileId,
    dietaryAttestedByOsnProfileId:
      dietaryConsentVersion !== null && consentSource === "organiser_attested"
        ? recordedByOsnProfileId
        : null,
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

function upsertSet(input: RsvpInput, row: ReturnType<typeof rsvpUpsertRow>) {
  const { set, values } = row;
  const holds = holdsAnswers(input.guestId, input.eventId);
  if (input.dietaryConsent && input.consentVersion !== undefined) return set;
  if (input.dietaryConsent) {
    const covered = sql`${holds} AND ${rsvps.consentSource} = ${set.consentSource} AND ${storedConsentCovers(input.plusOne ?? false)}`;
    const consentAt = values.dietaryConsentAt;
    return {
      ...set,
      dietaryConsentAt: sql`CASE WHEN ${covered} THEN ${rsvps.dietaryConsentAt} ELSE ${consentAt === null ? null : rsvps.dietaryConsentAt.mapToDriverValue(consentAt)} END`,
      dietaryConsentVersion: sql`CASE WHEN ${covered} THEN ${rsvps.dietaryConsentVersion} ELSE ${set.dietaryConsentVersion} END`,
      dietaryAttestedByOsnProfileId: sql`CASE WHEN ${covered} THEN ${rsvps.dietaryAttestedByOsnProfileId} ELSE ${set.dietaryAttestedByOsnProfileId} END`,
    };
  }
  if (input.answersConsent === "stamp") {
    const attester = set.consentSource === "organiser_attested" ? set.recordedByOsnProfileId : null;
    return {
      ...set,
      dietaryConsentAt: sql`CASE WHEN ${holds} THEN ${rsvps.dietaryConsentAt.mapToDriverValue(values.createdAt)} END`,
      dietaryConsentVersion: sql`CASE WHEN ${holds} THEN ${stampedVersion(input)} END`,
      dietaryAttestedByOsnProfileId: sql`CASE WHEN ${holds} THEN ${attester} END`,
    };
  }
  return {
    ...set,
    consentSource: sql`CASE WHEN ${holds} THEN ${rsvps.consentSource} ELSE ${set.consentSource} END`,
    dietaryConsentAt: sql`CASE WHEN ${holds} THEN ${rsvps.dietaryConsentAt} END`,
    dietaryConsentVersion: sql`CASE WHEN ${holds} THEN ${rsvps.dietaryConsentVersion} END`,
    dietaryAttestedByOsnProfileId: sql`CASE WHEN ${holds} THEN ${rsvps.dietaryAttestedByOsnProfileId} END`,
  };
}

function buildRsvpUpsertStatements(
  db: Db,
  inputs: readonly RsvpInput[],
  now: Date,
): BatchItem<"sqlite">[] {
  return inputs.map((input) => {
    const row = rsvpUpsertRow(input, now);
    const { values } = row;
    const set = upsertSet(input, row);
    const status =
      input.attestedName === undefined
        ? values.status
        : sql`CASE WHEN ${namedNow(input.guestId, input.attestedName)} THEN ${values.status} ELSE NULL END`;
    return db
      .insert(rsvps)
      .values({ ...values, status })
      .onConflictDoUpdate({ target: [rsvps.guestId, rsvps.eventId], set });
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

type RsvpRow = Omit<RsvpRecord, "dietaryPresets" | "dietaryConsentCurrent" | "submittedBy"> & {
  dietaryPresets: string;
  dietaryConsentVersion: string | null;
  consentSource: ConsentSource;
  plusOneOf: string | null;
  submittedByGuestId: string | null;
  submittedByFirstName: string | null;
};

function toRsvpRecord(row: RsvpRow): RsvpRecord {
  const {
    dietaryConsentVersion,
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
    dietaryConsentCurrent: isDietaryConsentCurrent({
      version: dietaryConsentVersion,
      source: consentSource,
      isPlusOne: plusOneOf !== null,
    }),
  };
}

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
      consentSource: rsvps.consentSource,
      plusOneOf: guests.plusOneOfGuestId,
      submittedByGuestId: rsvps.submittedByGuestId,
      submittedByFirstName: submitter.firstName,
    })
    .from(rsvps)
    .innerJoin(guests, eq(rsvps.guestId, guests.id))
    .leftJoin(submitter, eq(submitter.id, rsvps.submittedByGuestId))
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
      consentSource: tailColumn(rsvps.consentSource),
      plusOneOf: tailColumn(guests.plusOneOfGuestId),
      submittedByGuestId: tailColumn(rsvps.submittedByGuestId),
      submittedByFirstName: tailColumn(submitter.firstName),
      answers: sql<string | null>`NULL`.as("answers"),
    })
    .from(rsvps)
    .innerJoin(guests, eq(rsvps.guestId, guests.id))
    .leftJoin(submitter, eq(submitter.id, rsvps.submittedByGuestId))
    .where(eq(guests.familyId, familyId));
  const answers = db
    .select({
      guestId: noColumn(rsvps.guestId),
      eventId: noColumn(rsvps.eventId),
      status: noColumn(rsvps.status),
      dietary: noColumn(rsvps.dietary),
      dietaryPresets: noColumn(rsvps.dietaryPresets),
      dietaryConsentVersion: noColumn(rsvps.dietaryConsentVersion),
      consentSource: noColumn(rsvps.consentSource),
      plusOneOf: noColumn(guests.plusOneOfGuestId),
      submittedByGuestId: noColumn(rsvps.submittedByGuestId),
      submittedByFirstName: noColumn(guests.firstName),
      answers: guestAnswersJson(outerColumn(families.id)).as("answers"),
    })
    .from(families)
    .where(eq(families.id, familyId));
  return unionAll(replies, answers) as ReturningTail<TailRow>;
}

/** A household's replies after a save, and its answers as it may see them
 *  (absent while its wedding is below gold). */
export interface RsvpList {
  rsvps: RsvpRecord[];
  answers?: GuestAnswer[];
}

export const rsvpService = {
  /**
   * Upsert one RSVP. Caller MUST validate `guestId` belongs to the claimed
   * family before invoking — this method does not re-check ownership. The
   * route handler builds the family-guest set once and validates the whole
   * batch up front, so a per-call SELECT here would be redundant.
   *
   * Thin wrapper over {@link submitRsvps} (a single-element batch) so the
   * one-pair and bulk paths share one implementation and stay semantically
   * identical.
   */
  submitRsvp(input: RsvpInput): Effect.Effect<void, never, DbService> {
    return rsvpService.submitRsvps([input]);
  },

  /**
   * Upsert a batch of RSVPs (one per guest×event pair) in as few D1 round-trips
   * as D1's per-batch statement ceiling allows. Caller MUST have validated
   * every `guestId` belongs to the claimed family AND every (guestId, eventId)
   * is a real invitation before invoking — this method does not re-check (the
   * route validates the whole batch up front).
   *
   * Each pair becomes its own `INSERT … ON CONFLICT DO UPDATE`, passed to
   * {@link commitGroupedBatches} as a singleton group per statement — mirroring
   * `applyImport`'s write set and respecting the sync/async bridge:
   *  - D1 (production): chunked into batches of at most `MAX_STATEMENTS_PER_BATCH`,
   *    since D1 refuses a larger batch outright.
   *  - bun:sqlite (tests/local, no `.batch()`): statements run sequentially
   *    in-process — same per-pair upserts, no network cost.
   * Either way the per-pair upsert semantics + dietary-consent stamping are
   * unchanged. An empty batch is a no-op (no statements, no metrics). Per-pair
   * `metricRsvpUpserted` is preserved so the observability shape is identical to
   * N single submits. The whole batch shares one `now` (a single submit always
   * did too, and it's captured before chunking so every chunk stamps the same
   * `createdAt` / dietary-consent evidence); a re-submit that clears dietary
   * still nulls the consent record. Whole-set atomicity is deliberately given
   * up beyond `MAX_STATEMENTS_PER_BATCH` (each pair is an idempotent upsert on
   * `(guestId, eventId)`, safe to re-apply on retry).
   */
  submitRsvps(inputs: readonly RsvpInput[]): Effect.Effect<void, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      if (inputs.length === 0) return;

      const now = new Date();
      const statements = buildRsvpUpsertStatements(db, inputs, now);

      yield* dbQuery(() =>
        commitGroupedBatches(
          db,
          statements.map((s) => [s]),
        ),
      );
      for (const input of inputs) {
        const writer = writerOf(input.consentSource ?? "guest");
        yield* Effect.sync(() => metricRsvpUpserted(input.status, writer, "ok"));
      }
    }).pipe(Effect.withSpan("cire.rsvp.submit"));
  },

  /**
   * Upsert one reply only while its guest's row carries `name` (first and last
   * name joined by a space, trimmed), and say whether it was written. Same
   * precondition as {@link submitRsvps}.
   *
   * One `INSERT … SELECT … WHERE EXISTS (…) ON CONFLICT DO UPDATE`, and SQLite
   * runs one statement as one transaction, so the name tested is the name the
   * row carries when the reply lands. A rename committed after the caller's
   * read refuses the write instead of storing an answer given for one person
   * under another's name. Stored names are trimmed on write, so SQLite's
   * `trim()` only ever meets the joining space.
   */
  submitRsvpIfNamed(input: RsvpInput, name: string): Effect.Effect<boolean, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const row = rsvpUpsertRow(input, new Date());
      const { values } = row;
      const set = upsertSet(input, row);
      const named = namedNow(input.guestId, name);

      const encoded = {
        id: sql`${values.id}`,
        guestId: sql`${values.guestId}`,
        eventId: sql`${values.eventId}`,
        status: sql`${values.status}`,
        dietary: sql`${values.dietary}`,
        dietaryPresets: sql`${values.dietaryPresets}`,
        dietaryConsentAt:
          values.dietaryConsentAt === null
            ? sql`NULL`
            : sql`${rsvps.dietaryConsentAt.mapToDriverValue(values.dietaryConsentAt)}`,
        dietaryConsentVersion: sql`${values.dietaryConsentVersion}`,
        consentSource: sql`${values.consentSource}`,
        submittedByGuestId: sql`${values.submittedByGuestId}`,
        submittedViaLink: sql`${rsvps.submittedViaLink.mapToDriverValue(values.submittedViaLink)}`,
        recordedByOsnProfileId: sql`${values.recordedByOsnProfileId}`,
        dietaryAttestedByOsnProfileId: sql`${values.dietaryAttestedByOsnProfileId}`,
        createdAt: sql`${rsvps.createdAt.mapToDriverValue(values.createdAt)}`,
      } satisfies Record<keyof typeof rsvps.$inferSelect, SQL>;
      const selectList = Object.keys(getTableColumns(rsvps)).map((key) => {
        if (!Object.hasOwn(encoded, key)) throw new Error(`rsvps column "${key}" has no value`);
        return encoded[key as keyof typeof encoded];
      });

      const written = yield* dbQuery(() =>
        db
          .insert(rsvps)
          .select(sql`SELECT ${sql.join(selectList, sql`, `)} WHERE ${named}`)
          .onConflictDoUpdate({ target: [rsvps.guestId, rsvps.eventId], set })
          .returning({ id: rsvps.id })
          .all(),
      );
      if (written.length === 0) return false;
      const writer = writerOf(input.consentSource ?? "guest");
      yield* Effect.sync(() => metricRsvpUpserted(input.status, writer, "ok"));
      return true;
    }).pipe(Effect.withSpan("cire.rsvp.submitIfNamed"));
  },

  /**
   * An organiser's status-only reply: write `status` and leave the stored
   * dietary answer and its consent record as they are, whoever gave them. Same
   * precondition as {@link submitRsvps} — the caller has checked the guest and
   * the invitation.
   *
   * One upsert. With no prior reply it inserts an organiser-attested row
   * holding no dietary data. Over a prior reply it sets the status, and keeps
   * `consent_source` while the row holds any dietary data or consent record
   * (that column is then the data's consent basis, given by whoever wrote it);
   * a row holding none is repointed to `organiser_attested`, the writer of
   * what it now holds. The dietary columns are never written.
   * `recorded_by_osn_profile_id` always names this organiser; the attester of
   * a kept consent record stays, and a row holding no record names none.
   *
   * The same D1 batch writes a `host_status_set` change-log row naming this
   * organiser, after the upsert, so the status and its record commit together
   * or not at all. `familyId` must be the guest's household in `weddingId`.
   * Returns the row as stored.
   *
   * `answers`, when given, commit in the same batch: their clears before the
   * upsert, their writes after it, each refusing the whole batch with
   * {@link QuestionChanged} when its own checks fail. When they write an
   * answer, `consentVersion` names the organiser's attestation: the reply keeps
   * a stored consent record that already covers answers, and otherwise takes
   * the attestation, made now by this organiser. When they only clear, the
   * reply's consent record goes with the last thing it stood for: it stays
   * while the reply holds dietary data or {@link holdsAnswers} finds another
   * answer. `attestedName` guards a plus-one's write as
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
    attestedName?: string;
    answers?: {
      writes: AnswerWrites;
      consentVersion: string | null;
      plusOne: boolean;
    };
  }): Effect.Effect<
    {
      status: RsvpInput["status"];
      dietary: string;
      dietaryPresets: DietaryPreset[];
      consentSource: ConsentSource;
    },
    QuestionChanged | PlusOneChanged,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = new Date();
      const { clears, upserts } = input.answers
        ? answerStatements(db, input.answers.writes, now)
        : { clears: [], upserts: [] };
      const recordStands =
        clears.length === 0
          ? sql`${rsvps.dietaryConsentVersion} IS NOT NULL`
          : holdsAnswers(input.guestId, input.eventId);
      const holds = sql`${rsvps.dietary} <> '' OR ${rsvps.dietaryPresets} <> '' OR ${recordStands}`;
      const attest = input.answers?.consentVersion ?? null;
      const covered = storedConsentCovers(input.answers?.plusOne ?? false);
      const consentRecord =
        attest === null
          ? clears.length === 0
            ? {}
            : {
                dietaryConsentAt: sql`CASE WHEN ${holds} THEN ${rsvps.dietaryConsentAt} END`,
                dietaryConsentVersion: sql`CASE WHEN ${holds} THEN ${rsvps.dietaryConsentVersion} END`,
              }
          : {
              dietaryConsentAt: sql`CASE WHEN ${covered} THEN ${rsvps.dietaryConsentAt} ELSE ${rsvps.dietaryConsentAt.mapToDriverValue(now)} END`,
              dietaryConsentVersion: sql`CASE WHEN ${covered} THEN ${rsvps.dietaryConsentVersion} ELSE ${attest} END`,
              consentSource: sql`CASE WHEN ${covered} THEN ${rsvps.consentSource} ELSE 'organiser_attested' END`,
              dietaryAttestedByOsnProfileId: sql`CASE WHEN ${covered} THEN ${rsvps.dietaryAttestedByOsnProfileId} ELSE ${input.recordedByOsnProfileId} END`,
            };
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
            submittedByGuestId: null,
            submittedViaLink: false,
            consentSource: sql`CASE WHEN ${holds} THEN ${rsvps.consentSource} ELSE 'organiser_attested' END`,
            recordedByOsnProfileId: input.recordedByOsnProfileId,
            dietaryAttestedByOsnProfileId: sql`CASE WHEN ${holds} THEN ${rsvps.dietaryAttestedByOsnProfileId} ELSE NULL END`,
            ...consentRecord,
          },
        })
        .returning({
          status: rsvps.status,
          dietary: rsvps.dietary,
          dietaryPresets: rsvps.dietaryPresets,
          consentSource: rsvps.consentSource,
        });
      const record = buildHostStatusStatement(
        db,
        {
          weddingId: input.weddingId,
          familyId: input.familyId,
          guestId: input.guestId,
          eventId: input.eventId,
          osnProfileId: input.recordedByOsnProfileId,
        },
        now,
      );
      const results = yield* Effect.tryPromise({
        try: () => commitBatchResults(db, [...clears, upsert, ...upserts, record]),
        catch: (error) => error,
      }).pipe(Effect.catch(refusedInsideTheWrite));
      const rows = results[clears.length] as readonly {
        status: RsvpInput["status"];
        dietary: string;
        dietaryPresets: string;
        consentSource: ConsentSource;
      }[];
      const row = rows[0];
      if (!row) return yield* Effect.die(new Error("rsvp upsert returned no row"));
      yield* Effect.sync(() => metricRsvpUpserted(input.status, "organiser", "ok"));
      yield* countAnswers(input.answers?.writes);
      return {
        status: row.status,
        dietary: row.dietary,
        dietaryPresets: parsePresets(row.dietaryPresets),
        consentSource: row.consentSource,
      };
    }).pipe(Effect.withSpan("cire.rsvp.recordStatus"));
  },

  /**
   * An organiser's full reply with answers: the reply's upsert and the
   * answers' statements in one D1 batch, the clears first, so the reply and
   * its answers commit together or not at all. A reply carrying an
   * `attestedName` refuses the batch with {@link PlusOneChanged} when the name
   * has moved; an answer whose own checks fail, with {@link QuestionChanged}.
   * Same precondition as {@link submitRsvps}.
   */
  recordReply(
    input: RsvpInput,
    answers: AnswerWrites,
  ): Effect.Effect<void, PlusOneChanged | QuestionChanged, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = new Date();
      const { clears, upserts } = answerStatements(db, answers, now);
      yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            ...clears,
            ...buildRsvpUpsertStatements(db, [input], now),
            ...upserts,
          ]),
        catch: (error) => error,
      }).pipe(Effect.catch(refusedInsideTheWrite));
      const writer = writerOf(input.consentSource ?? "guest");
      yield* Effect.sync(() => metricRsvpUpserted(input.status, writer, "ok"));
      yield* countAnswers(answers);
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
   * {@link submitRsvps} and {@link getRsvpsForFamily} folded into one commit:
   * the read-back rides as the trailing statement in the same
   * `db.batch()` array as the upserts instead of a second round-trip after
   * it. Same ownership precondition as `submitRsvps` — the caller must have
   * already validated every `guestId` belongs to `familyId` and every
   * (guestId, eventId) is a real invitation. The read-back is keyed only on
   * the authenticated `familyId` passed in, never on anything in `inputs`.
   *
   * Same `now`/chunking/atomicity trade as `submitRsvps` — see its doc
   * comment. An empty `inputs` list still runs the read-back and returns
   * the family's current rows (an empty upsert set is a legal chunk).
   *
   * `changeLog`, when given, writes the household's RSVP changes as one
   * statement after the upserts and before the read-back, stamped with the
   * same `now`. Up to 49 pairs that is the replies' own batch; past that the
   * upserts fill earlier batches and the change row rides the last, so a
   * failure there loses the log entry, never invents one for a reply that did
   * not land.
   *
   * A body naming one pair twice stores its last reply, so only that one is
   * written. Replies carrying an `attestedName` are written first, led by one
   * per guest, so the first D1 batch tests every attested name: a name that
   * moved before the save began fails that batch before any reply or change
   * row of the save commits, and the save fails {@link PlusOneChanged}. Only a
   * rename landing between two batches of one save — a save of more than 49
   * statements — can still refuse a later batch after earlier ones committed,
   * leaving the change row unwritten, the ceiling's trade above. bun:sqlite
   * runs the statements one at a time with no transaction, so there the
   * refusal undoes nothing already written.
   *
   * `answers`, when given, also commit in that first batch, as one group: their
   * clears, the attested-name leads, the replies of `answers.pairs` that the
   * answers' checks read, then the answers' writes. An answer whose own checks
   * fail refuses the batch with {@link QuestionChanged}, so a refused answer
   * leaves nothing of the save behind. A group too big for one batch fails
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
  ): Effect.Effect<RsvpList, PlusOneChanged | QuestionChanged | TooManyAnswers, DbService> {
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
      const leading = new Set(leads.values());
      const first = new Set([
        ...leading,
        ...replies.filter((r) => answers?.pairs.has(pairKey(r.guestId, r.eventId)) === true),
      ]);
      const rest = [
        ...replies.filter((r) => r.attestedName !== undefined && !first.has(r)),
        ...replies.filter((r) => r.attestedName === undefined && !first.has(r)),
      ];

      const now = new Date();
      const opening = buildRsvpUpsertStatements(db, [...first], now);
      const later = buildRsvpUpsertStatements(db, rest, now).map((s) => [s]);
      let groups: BatchItem<"sqlite">[][];
      if (answers) {
        const { clears, upserts } = answerStatements(db, answers, now);
        const group = [...clears, ...opening, ...upserts];
        if (group.length > MAX_STATEMENTS_PER_BATCH)
          return yield* Effect.fail(new TooManyAnswers());
        groups = [group, ...later];
      } else {
        groups = [...opening.map((s) => [s]), ...later];
      }
      const record = changeLog ? buildRecordStatement(db, { ...changeLog, familyId }, now) : null;
      if (record) groups.push([record]);

      const rows = yield* Effect.tryPromise({
        try: () =>
          commitGroupedBatchesReturning<TailRow>(
            db,
            groups,
            buildFamilyRepliesAndAnswers(db, familyId),
          ),
        catch: (error) => error,
      }).pipe(Effect.catch(refusedInsideTheWrite));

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
