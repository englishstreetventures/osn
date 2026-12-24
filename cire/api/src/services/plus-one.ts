import { families, guestEvents, guests, rsvpAnswers, rsvps, weddings } from "@cire/db";
import { rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, eq, exists, isNotNull, isNull, ne, notExists, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias } from "drizzle-orm/sqlite-core";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import type { Db, ReturningTail } from "../db";
import {
  DbService,
  bound,
  commitBatchResults,
  commitGroupedBatchesReturning,
  dbQuery,
} from "../db";
import { isRsvpClosed } from "../lib/rsvp-deadline";
import { metricPlusOneBlocked, metricPlusOneChanged, metricPlusOnePermissionSet } from "../metrics";
import type { ConfirmedPlusOne } from "../schemas/plus-one";
import { NO_HOST_RECORD, settleHousehold } from "./rsvp-answers";
import { buildRecordStatement, type PlusOneChangeKind } from "./rsvp-changes";
import type { CapacityExceeded } from "./tiers";
import { capForTier, normaliseTier, roomForOneMoreGuest, tierService } from "./tiers";

class PlusOneHouseholdGone extends Data.TaggedError("PlusOneHouseholdGone") {}
class PlusOnePreview extends Data.TaggedError("PlusOnePreview") {}
class PlusOneRsvpClosed extends Data.TaggedError("PlusOneRsvpClosed") {}
class PlusOneGuestNotFound extends Data.TaggedError("PlusOneGuestNotFound") {}
class PlusOneFamilyNotFound extends Data.TaggedError("PlusOneFamilyNotFound") {}
class PlusOneCannotInvite extends Data.TaggedError("PlusOneCannotInvite") {}
class PlusOneNotAllowed extends Data.TaggedError("PlusOneNotAllowed") {}
class PlusOneNotFound extends Data.TaggedError("PlusOneNotFound") {}
class PlusOneNamed extends Data.TaggedError("PlusOneNamed")<{ named: number }> {}

/** A plus-one as the household reads it back. */
export interface PlusOneRecord {
  guestId: string;
  firstName: string;
  lastName: string;
  /** The guest who brought them. */
  plusOneOf: string;
  /** The events they are invited to — their inviter's. */
  eventIds: string[];
}

/** What a rename did: whether the name moved, and what of the plus-one's went
 *  with it. */
export interface PlusOneRename {
  plusOne: PlusOneRecord;
  changed: boolean;
  dietaryCleared: boolean;
  answersCleared: boolean;
}

interface PlusOneName {
  firstName: string;
  lastName: string;
}

interface PlusOneRow {
  guestId: string;
  firstName: string;
  lastName: string;
  plusOneOf: string | null;
  eventId: string | null;
}

function buildPlusOneReadBack(db: Db, inviterGuestId: string) {
  return db
    .select({
      guestId: guests.id,
      firstName: guests.firstName,
      lastName: guests.lastName,
      plusOneOf: guests.plusOneOfGuestId,
      eventId: guestEvents.eventId,
    })
    .from(guests)
    .leftJoin(guestEvents, eq(guestEvents.guestId, guests.id))
    .where(eq(guests.plusOneOfGuestId, inviterGuestId));
}

function toRecord(rows: readonly PlusOneRow[], inviterGuestId: string): PlusOneRecord | null {
  const [first] = rows;
  if (!first) return null;
  return {
    guestId: first.guestId,
    firstName: first.firstName,
    lastName: first.lastName,
    plusOneOf: first.plusOneOf ?? inviterGuestId,
    eventIds: rows.flatMap((r) => (r.eventId === null ? [] : [r.eventId])),
  };
}

function recordPlusOneChange(
  db: Db,
  input: {
    weddingId: string;
    familyId: string;
    inviterGuestId: string;
    actorGuestId?: string | null;
  },
  kind: PlusOneChangeKind,
  when: SQL,
): BatchItem<"sqlite"> {
  const statement = buildRecordStatement(
    db,
    {
      weddingId: input.weddingId,
      familyId: input.familyId,
      changes: [{ guestId: input.inviterGuestId, eventId: null, kind }],
      actorGuestId: input.actorGuestId ?? null,
    },
    Temporal.Now.instant(),
    when,
  );
  if (!statement) throw new Error("plus-one change produced no statement");
  return statement;
}

function guestExists(db: Db, where: SQL | undefined): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(guests)
      .where(where),
  );
}

/**
 * The statements that name a new plus-one, as ONE group so they commit in one
 * D1 batch:
 *
 *  1. The guest row, copied out of the inviter's row (`INSERT … SELECT`) only
 *     while the rules still hold inside this statement: the inviter is in this
 *     household, has permission, is not a plus-one themselves, and the wedding
 *     has room for one more guest. So a permission revoked, or the last place
 *     under the cap taken by another household, after the caller's read and
 *     before this batch runs writes nothing: D1 runs batches one at a time, and
 *     whichever commits second sees the first. The row is also skipped
 *     (`ON CONFLICT DO NOTHING`) when a plus-one of this inviter already exists
 *     — a double submit that raced past the caller's read. The id is a fresh
 *     UUID, so the one-per-guest index is the only constraint it can meet; the
 *     conflict takes no target because a target cannot name a partial index.
 *     The select keeps its WHERE as its last clause, which is what lets SQLite
 *     read the `ON CONFLICT` as the insert's rather than a join's.
 *  2. The inviter's invitations, copied by reading them in the same batch. The
 *     select reaches the new id only through a JOIN on the row statement 1 just
 *     wrote, so when statement 1 was skipped this copies nothing, rather than
 *     pointing links at a guest that does not exist.
 *  3. The `plus_one_added` change row, written only when the row statement 1
 *     inserts is there — so a skipped insert logs nothing.
 *
 * Exported for the tests that drive the skipped paths directly: bun:sqlite runs
 * statements one at a time, so a real race cannot be staged there.
 */
export function buildCreatePlusOne(
  db: Db,
  input: {
    newId: string;
    inviterGuestId: string;
    familyId: string;
    weddingId: string;
    sortOrder: number;
    name: PlusOneName;
    now: Temporal.Instant;
    /** The household member making the change, for the change log. */
    actorGuestId?: string | null;
  },
): BatchItem<"sqlite">[] {
  const inviter = alias(guests, "inviter");
  const plusOne = alias(guests, "plus_one");
  return [
    db
      .insert(guests)
      .select(
        db
          .select({
            id: bound(input.newId, guests.id),
            familyId: inviter.familyId,
            firstName: bound(input.name.firstName, guests.firstName),
            lastName: bound(input.name.lastName, guests.lastName),
            nickname: sql`NULL`.as("nickname"),
            sortOrder: bound(input.sortOrder, guests.sortOrder),
            externalId: sql`NULL`.as("external_id"),
            source: bound("manual", guests.source),
            plusOneAllowed: bound(false, guests.plusOneAllowed),
            plusOneOfGuestId: inviter.id,
            createdAt: bound(input.now, guests.createdAt),
            updatedAt: bound(input.now, guests.updatedAt),
            email: sql`NULL`.as("email"),
            emailSource: sql`NULL`.as("email_source"),
            emailConsentAt: sql`NULL`.as("email_consent_at"),
            emailConsentVersion: sql`NULL`.as("email_consent_version"),
            emailAttestedByOsnProfileId: sql`NULL`.as("email_attested_by_osn_profile_id"),
            emailHash: sql`NULL`.as("email_hash"),
          })
          .from(inviter)
          .where(
            and(
              eq(inviter.id, input.inviterGuestId),
              eq(inviter.familyId, input.familyId),
              eq(inviter.plusOneAllowed, true),
              isNull(inviter.plusOneOfGuestId),
              roomForOneMoreGuest(input.weddingId),
            ),
          ),
      )
      .onConflictDoNothing(),
    db.insert(guestEvents).select(
      db
        .select({ guestId: plusOne.id, eventId: guestEvents.eventId })
        .from(guestEvents)
        .innerJoin(
          plusOne,
          and(eq(plusOne.id, input.newId), eq(plusOne.plusOneOfGuestId, guestEvents.guestId)),
        )
        .where(eq(guestEvents.guestId, input.inviterGuestId)),
    ),
    recordPlusOneChange(db, input, "plus_one_added", guestExists(db, eq(guests.id, input.newId))),
  ];
}

function cleanName(name: PlusOneName): PlusOneName {
  return { firstName: name.firstName.trim(), lastName: name.lastName.trim() };
}

function readGuestContext(familyId: string, inviterGuestId: string, options: { dietary: boolean }) {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const inviter = alias(guests, "inviter");
    const plusOneRow = alias(guests, "plus_one");
    const rows = yield* dbQuery(() =>
      db
        .select({
          kind: families.kind,
          weddingId: families.weddingId,
          rsvpDeadline: weddings.rsvpDeadline,
          rsvpDeadlineTimezone: weddings.rsvpDeadlineTimezone,
          inviterId: inviter.id,
          inviterSortOrder: inviter.sortOrder,
          inviterAllowed: inviter.plusOneAllowed,
          inviterPlusOneOf: inviter.plusOneOfGuestId,
          plusOneId: plusOneRow.id,
          plusOneFirstName: plusOneRow.firstName,
          plusOneLastName: plusOneRow.lastName,
          plusOneEventId: guestEvents.eventId,
          plusOneHasDietary: options.dietary
            ? sql<number>`EXISTS (SELECT 1 FROM ${rsvps} WHERE ${rsvps.guestId} = ${plusOneRow.id} AND (${rsvps.dietary} <> '' OR ${rsvps.dietaryPresets} <> '' OR ${rsvps.dietaryConsentVersion} IS NOT NULL))`.mapWith(
                Number,
              )
            : sql<number>`0`.mapWith(Number),
          tier: weddings.tier,
        })
        .from(families)
        .innerJoin(weddings, eq(weddings.id, families.weddingId))
        .leftJoin(inviter, and(eq(inviter.id, inviterGuestId), eq(inviter.familyId, families.id)))
        .leftJoin(plusOneRow, eq(plusOneRow.plusOneOfGuestId, inviter.id))
        .leftJoin(guestEvents, eq(guestEvents.guestId, plusOneRow.id))
        .where(eq(families.id, familyId))
        .all(),
    );
    const [household] = rows;

    if (!household) return yield* Effect.fail(new PlusOneHouseholdGone());
    if (household.kind === "host") {
      yield* Effect.sync(() => metricPlusOneBlocked("preview"));
      return yield* Effect.fail(new PlusOnePreview());
    }
    if (
      isRsvpClosed(household.rsvpDeadline, household.rsvpDeadlineTimezone, Temporal.Now.instant())
    ) {
      yield* Effect.sync(() => metricPlusOneBlocked("deadline"));
      return yield* Effect.fail(new PlusOneRsvpClosed());
    }
    if (household.inviterId === null) return yield* Effect.fail(new PlusOneGuestNotFound());
    if (household.inviterPlusOneOf !== null) return yield* Effect.fail(new PlusOneCannotInvite());

    const plusOne: PlusOneRecord | null =
      household.plusOneId === null
        ? null
        : {
            guestId: household.plusOneId,
            firstName: household.plusOneFirstName ?? "",
            lastName: household.plusOneLastName ?? "",
            plusOneOf: inviterGuestId,
            eventIds: rows.flatMap((r) => (r.plusOneEventId === null ? [] : [r.plusOneEventId])),
          };
    return {
      weddingId: household.weddingId,
      plusOneHasDietary: Boolean(household.plusOneHasDietary),
      inviter: {
        sortOrder: household.inviterSortOrder ?? 0,
        plusOneAllowed: household.inviterAllowed === true,
      },
      plusOne,
      cap: capForTier(normaliseTier(household.tier)),
    };
  });
}

function writeName(
  plusOne: PlusOneRecord,
  scope: SQL | undefined,
  clean: PlusOneName,
  clear:
    | {
        dietary: true;
        sawDietary: boolean;
        record: (when: SQL) => BatchItem<"sqlite">;
      }
    | {
        dietary: false;
      },
): Effect.Effect<PlusOneRename, PlusOneNotFound, DbService> {
  return Effect.gen(function* () {
    if (plusOne.firstName === clean.firstName && plusOne.lastName === clean.lastName) {
      return { plusOne, changed: false, dietaryCleared: false, answersCleared: false };
    }
    const db = yield* DbService;
    const rename = db
      .update(guests)
      .set({
        firstName: clean.firstName,
        lastName: clean.lastName,
        updatedAt: Temporal.Now.instant(),
      })
      .where(and(eq(guests.id, plusOne.guestId), scope));

    if (!clear.dietary) {
      const result = yield* dbQuery(() => rename.run());
      if (rowsChanged(result) === 0) return yield* Effect.fail(new PlusOneNotFound());
      return {
        plusOne: { ...plusOne, ...clean },
        changed: true,
        dietaryCleared: false,
        answersCleared: false,
      };
    }

    const nameDiffers = guestExists(
      db,
      and(
        eq(guests.id, plusOne.guestId),
        scope,
        or(ne(guests.firstName, clean.firstName), ne(guests.lastName, clean.lastName)),
      ),
    );
    const clearDietary = db
      .update(rsvps)
      .set({
        dietary: "",
        dietaryPresets: "",
        dietaryConsentAt: null,
        dietaryConsentVersion: null,
        dietaryAttestedByOsnProfileId: null,
        ...NO_HOST_RECORD,
      })
      .where(
        and(
          eq(rsvps.guestId, plusOne.guestId),
          or(
            ne(rsvps.dietary, ""),
            ne(rsvps.dietaryPresets, ""),
            isNotNull(rsvps.dietaryConsentVersion),
            isNotNull(rsvps.dietaryConsentAt),
            isNotNull(rsvps.hostAttestedVersion),
          ),
          nameDiffers,
        ),
      );
    const clearAnswers = db
      .delete(rsvpAnswers)
      .where(and(eq(rsvpAnswers.guestId, plusOne.guestId), nameDiffers));
    const [clearedDietary, clearedAnswers, recorded, renamed] = yield* dbQuery(() =>
      commitBatchResults(db, [clearDietary, clearAnswers, clear.record(nameDiffers), rename]),
    );
    if (rowsChanged(renamed) === 0) return yield* Effect.fail(new PlusOneNotFound());
    return {
      plusOne: { ...plusOne, ...clean },
      changed: rowsChanged(recorded) > 0,
      dietaryCleared: clear.sawDietary && rowsChanged(clearedDietary) > 0,
      answersCleared: rowsChanged(clearedAnswers) > 0,
    };
  });
}

type PermissionScope = { kind: "guest"; guestId: string } | { kind: "household"; familyId: string };

function plusOnesIn(
  table: { familyId: AnySQLiteColumn; plusOneOfGuestId: AnySQLiteColumn },
  scope: PermissionScope,
): SQL | undefined {
  return scope.kind === "guest"
    ? eq(table.plusOneOfGuestId, scope.guestId)
    : and(eq(table.familyId, scope.familyId), isNotNull(table.plusOneOfGuestId));
}

function everyPlusOneConfirmed(
  db: Db,
  scope: PermissionScope,
  confirmed: readonly ConfirmedPlusOne[],
): SQL {
  const plusOne = alias(guests, "plus_one");
  const list = JSON.stringify(
    confirmed.map(({ guestId, firstName, lastName }) => ({ guestId, firstName, lastName })),
  );
  const onList = sql`(${plusOne.id}, ${plusOne.firstName}, ${plusOne.lastName}) IN (SELECT json_extract(value, '$.guestId'), json_extract(value, '$.firstName'), json_extract(value, '$.lastName') FROM json_each(${list}))`;
  return notExists(
    db
      .select({ one: sql`1` })
      .from(plusOne)
      .where(and(plusOnesIn(plusOne, scope), sql`(${onList}) IS NOT 1`)),
  );
}

function writePermission(
  scope: PermissionScope,
  allowed: boolean,
  confirmed: readonly ConfirmedPlusOne[],
): Effect.Effect<{ removed: number }, PlusOneNamed, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const now = Temporal.Now.instant();
    const targets =
      scope.kind === "guest"
        ? eq(guests.id, scope.guestId)
        : and(eq(guests.familyId, scope.familyId), isNull(guests.plusOneOfGuestId));

    if (allowed) {
      yield* dbQuery(() =>
        db.update(guests).set({ plusOneAllowed: true, updatedAt: now }).where(targets).run(),
      );
      return { removed: 0 };
    }

    const guard = everyPlusOneConfirmed(db, scope, confirmed);
    const deleting = confirmed.length > 0;
    const results = yield* dbQuery(() =>
      commitBatchResults(db, [
        db.update(guests).set({ plusOneAllowed: false, updatedAt: now }).where(and(targets, guard)),
        ...(deleting
          ? [
              db
                .delete(guests)
                .where(and(plusOnesIn(guests, scope), guard))
                .returning({ id: guests.id }),
              ...settleHousehold(
                db,
                scope.kind === "household"
                  ? scope.familyId
                  : sql`(SELECT ${guests.familyId} FROM ${guests} WHERE ${guests.id} = ${scope.guestId})`,
              ),
            ]
          : []),
        db.select({ id: guests.id }).from(guests).where(plusOnesIn(guests, scope)),
      ]),
    );
    const left = results[results.length - 1] as readonly { id: string }[];
    if (left.length > 0) return yield* Effect.fail(new PlusOneNamed({ named: left.length }));
    return { removed: deleting ? (results[1] as readonly { id: string }[]).length : 0 };
  });
}

function refusedInsideTheWrite(
  familyId: string,
  inviterGuestId: string,
): Effect.Effect<
  never,
  | PlusOneHouseholdGone
  | PlusOnePreview
  | PlusOneRsvpClosed
  | PlusOneGuestNotFound
  | PlusOneCannotInvite
  | PlusOneNotAllowed
  | CapacityExceeded,
  DbService
> {
  return Effect.gen(function* () {
    const now = yield* readGuestContext(familyId, inviterGuestId, { dietary: false });
    if (!now.inviter.plusOneAllowed) {
      yield* Effect.sync(() => metricPlusOneBlocked("not_allowed"));
      return yield* Effect.fail(new PlusOneNotAllowed());
    }
    yield* tierService
      .assertGuestCapacity(now.weddingId, 1, now.cap)
      .pipe(Effect.tapError(() => Effect.sync(() => metricPlusOneBlocked("capacity"))));
    return yield* Effect.die(new Error("plus-one insert skipped with every rule holding"));
  });
}

export const plusOneService = {
  /**
   * Name the plus-one of `inviterGuestId`, or rename the one already named.
   * `created` says which. A new plus-one takes a place under the wedding's
   * guest cap, and is invited to the inviter's events.
   *
   * A rename that changes the name clears the plus-one's dietary answers,
   * their consent record and their answers to the couple's questions: the
   * household may be naming someone else (or a second device, showing no
   * plus-one yet, "adds" one over whoever is there), and the answers and the
   * household's attestation were about the person before. `dietaryCleared` and
   * `answersCleared` say whether anything was cleared, so the invite can drop
   * its own copy. The clears test the name inside the write, so the same rename
   * sent twice keeps what was given after the first.
   *
   * `actorFor` names the household member the change log records, given the
   * household's wedding (the member step can be off for one); none by default.
   */
  save(
    familyId: string,
    inviterGuestId: string,
    name: PlusOneName,
    actorFor: (weddingId: string) => string | null = () => null,
  ): Effect.Effect<
    {
      plusOne: PlusOneRecord;
      created: boolean;
      dietaryCleared: boolean;
      answersCleared: boolean;
    },
    | PlusOneHouseholdGone
    | PlusOnePreview
    | PlusOneRsvpClosed
    | PlusOneGuestNotFound
    | PlusOneCannotInvite
    | PlusOneNotAllowed
    | CapacityExceeded,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const context = yield* readGuestContext(familyId, inviterGuestId, { dietary: true });
      if (!context.inviter.plusOneAllowed) {
        yield* Effect.sync(() => metricPlusOneBlocked("not_allowed"));
        return yield* Effect.fail(new PlusOneNotAllowed());
      }
      const clean = cleanName(name);
      const actorGuestId = actorFor(context.weddingId);
      const change = { weddingId: context.weddingId, familyId, inviterGuestId, actorGuestId };

      if (context.plusOne !== null) {
        const renamed = yield* writeName(context.plusOne, eq(guests.familyId, familyId), clean, {
          dietary: true,
          sawDietary: context.plusOneHasDietary,
          record: (when) => recordPlusOneChange(db, change, "plus_one_renamed", when),
        }).pipe(Effect.catchTag("PlusOneNotFound", () => Effect.fail(new PlusOneGuestNotFound())));
        if (renamed.changed) yield* Effect.sync(() => metricPlusOneChanged("renamed", "guest"));
        return {
          plusOne: renamed.plusOne,
          created: false,
          dietaryCleared: renamed.dietaryCleared,
          answersCleared: renamed.answersCleared,
        };
      }

      const newId = crypto.randomUUID();
      const rows = yield* dbQuery(() =>
        commitGroupedBatchesReturning<PlusOneRow>(
          db,
          [
            buildCreatePlusOne(db, {
              newId,
              inviterGuestId,
              familyId,
              weddingId: context.weddingId,
              sortOrder: context.inviter.sortOrder,
              name: clean,
              now: Temporal.Now.instant(),
              actorGuestId,
            }),
          ],
          buildPlusOneReadBack(db, inviterGuestId) as ReturningTail<PlusOneRow>,
        ),
      );
      const plusOne = toRecord(rows, inviterGuestId);
      if (!plusOne) return yield* refusedInsideTheWrite(familyId, inviterGuestId);
      const created = plusOne.guestId === newId;
      if (created) yield* Effect.sync(() => metricPlusOneChanged("added", "guest"));
      return { plusOne, created, dietaryCleared: false, answersCleared: false };
    }).pipe(Effect.withSpan("cire.plus_one.save"));
  },

  /**
   * Remove the plus-one of `inviterGuestId`, with their replies and invitations
   * (the FK cascade). `removed: false` when there was none — the call is
   * idempotent. Needs no permission: a guest may always take a plus-one back.
   * The change row and the delete are one batch, the row written only while
   * there is a plus-one for the delete to take. The household's answers to the
   * couple's questions go in it too at any event nobody else may come to
   * ({@link settleHousehold}). `actorFor` as for `save`.
   */
  remove(
    familyId: string,
    inviterGuestId: string,
    actorFor: (weddingId: string) => string | null = () => null,
  ): Effect.Effect<
    { removed: boolean },
    | PlusOneHouseholdGone
    | PlusOnePreview
    | PlusOneRsvpClosed
    | PlusOneGuestNotFound
    | PlusOneCannotInvite,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const context = yield* readGuestContext(familyId, inviterGuestId, { dietary: false });
      if (context.plusOne === null) return { removed: false };
      const theirs = and(
        eq(guests.plusOneOfGuestId, inviterGuestId),
        eq(guests.familyId, familyId),
      );
      const results = yield* dbQuery(() =>
        commitBatchResults(db, [
          recordPlusOneChange(
            db,
            {
              weddingId: context.weddingId,
              familyId,
              inviterGuestId,
              actorGuestId: actorFor(context.weddingId),
            },
            "plus_one_removed",
            guestExists(db, theirs),
          ),
          db.delete(guests).where(theirs).returning({ id: guests.id }),
          ...settleHousehold(db, familyId),
        ]),
      );
      const removed = (results[1] as readonly { id: string }[]).length > 0;
      if (removed) yield* Effect.sync(() => metricPlusOneChanged("removed", "guest"));
      return { removed };
    }).pipe(Effect.withSpan("cire.plus_one.remove"));
  },

  /**
   * Correct the name of the plus-one `inviterGuestId` brought, as an editor.
   * Not gated by the RSVP deadline or the permission: after the deadline the
   * household can no longer rename them, and a controller must still be able
   * to correct a name (Art. 16). A correction keeps the plus-one's dietary
   * answer and their answers to the couple's questions, and the result says so.
   */
  renameAsOrganiser(input: {
    weddingId: string;
    inviterGuestId: string;
    name: PlusOneName;
  }): Effect.Effect<PlusOneRename, PlusOneNotFound, DbService> {
    const { weddingId, inviterGuestId } = input;
    return Effect.gen(function* () {
      const db = yield* DbService;
      const clean = cleanName(input.name);
      const rows: PlusOneRow[] = yield* dbQuery(() =>
        db
          .select({
            guestId: guests.id,
            firstName: guests.firstName,
            lastName: guests.lastName,
            plusOneOf: guests.plusOneOfGuestId,
            eventId: guestEvents.eventId,
          })
          .from(guests)
          .innerJoin(families, eq(guests.familyId, families.id))
          .leftJoin(guestEvents, eq(guestEvents.guestId, guests.id))
          .where(
            and(
              eq(guests.plusOneOfGuestId, inviterGuestId),
              eq(families.weddingId, weddingId),
              eq(families.kind, "guest"),
            ),
          )
          .all(),
      );
      const current = toRecord(rows, inviterGuestId);
      if (!current) return yield* Effect.fail(new PlusOneNotFound());
      const renamed = yield* writeName(current, undefined, clean, { dietary: false });
      if (renamed.changed) yield* Effect.sync(() => metricPlusOneChanged("renamed", "organiser"));
      return renamed;
    }).pipe(Effect.withSpan("cire.plus_one.renameAsOrganiser"));
  },

  /**
   * Set one guest's permission. Turning it off is refused with
   * {@link PlusOneNamed} while their plus-one is named, unless `removePlusOnes`
   * confirms that plus-one, in which case they go in the same batch as the
   * switch (see {@link writePermission}).
   */
  setGuestPermission(input: {
    weddingId: string;
    guestId: string;
    allowed: boolean;
    removePlusOnes: readonly ConfirmedPlusOne[];
  }): Effect.Effect<
    { guestId: string; plusOneAllowed: boolean; plusOneRemoved: boolean },
    PlusOneGuestNotFound | PlusOneCannotInvite | PlusOneNamed,
    DbService
  > {
    const { weddingId, guestId, allowed } = input;
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select({ plusOneOf: guests.plusOneOfGuestId })
          .from(guests)
          .innerJoin(families, eq(guests.familyId, families.id))
          .where(
            and(
              eq(guests.id, guestId),
              eq(families.weddingId, weddingId),
              eq(families.kind, "guest"),
            ),
          )
          .all(),
      );
      if (!row) return yield* Effect.fail(new PlusOneGuestNotFound());
      if (row.plusOneOf !== null) return yield* Effect.fail(new PlusOneCannotInvite());

      const { removed } = yield* writePermission(
        { kind: "guest", guestId },
        allowed,
        input.removePlusOnes,
      );
      yield* Effect.sync(() => {
        metricPlusOnePermissionSet("guest", allowed);
        if (removed > 0) metricPlusOneChanged("removed", "organiser");
      });
      return { guestId, plusOneAllowed: allowed, plusOneRemoved: removed > 0 };
    }).pipe(Effect.withSpan("cire.plus_one.setGuestPermission"));
  },

  /**
   * Set the permission for every member of a household (its plus-ones, who
   * cannot bring one, are skipped). The same removal rule as
   * {@link setGuestPermission}, household-wide: turning it off is refused while
   * any plus-one in the household is named whom `removePlusOnes` does not
   * confirm.
   */
  setHouseholdPermission(input: {
    weddingId: string;
    familyId: string;
    allowed: boolean;
    removePlusOnes: readonly ConfirmedPlusOne[];
  }): Effect.Effect<
    { familyId: string; plusOneAllowed: boolean; guestsUpdated: number; plusOnesRemoved: number },
    PlusOneFamilyNotFound | PlusOneNamed,
    DbService
  > {
    const { weddingId, familyId, allowed } = input;
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db
          .select({ memberId: guests.id, plusOneOf: guests.plusOneOfGuestId })
          .from(families)
          .leftJoin(guests, eq(guests.familyId, families.id))
          .where(
            and(
              eq(families.id, familyId),
              eq(families.weddingId, weddingId),
              ne(families.kind, "host"),
            ),
          )
          .all(),
      );
      if (rows.length === 0) return yield* Effect.fail(new PlusOneFamilyNotFound());
      const guestsUpdated = rows.filter((r) => r.memberId !== null && r.plusOneOf === null).length;

      const { removed } = yield* writePermission(
        { kind: "household", familyId },
        allowed,
        input.removePlusOnes,
      );
      yield* Effect.sync(() => {
        metricPlusOnePermissionSet("household", allowed);
        if (removed > 0) metricPlusOneChanged("removed", "organiser", removed);
      });
      return { familyId, plusOneAllowed: allowed, guestsUpdated, plusOnesRemoved: removed };
    }).pipe(Effect.withSpan("cire.plus_one.setHouseholdPermission"));
  },
};
