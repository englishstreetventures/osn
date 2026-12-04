import {
  accounts,
  blocks,
  connections,
  deletionJobs,
  organisations,
  organisationMembers,
  users,
} from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { commitBatch, driverErrorText, rowsChanged } from "@shared/db-utils";
import { and, asc, desc, eq, exists, inArray, isNull, ne, notExists, or, sql } from "drizzle-orm";
import { alias, unionAll } from "drizzle-orm/sqlite-core";
import { Data, Effect, Schema } from "effect";

import { canBatch } from "../lib/batch";
import { bound } from "../lib/bound";
import { handleArms } from "../lib/handle-hold";
import { withProfileCrud } from "../metrics";
import type { AuthService, PublicProfile } from "./auth";
import { DELETED_HANDLE_PREFIX } from "./auth/constants";
import { normaliseDisplayName } from "./display-name";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

class AuthError extends Data.TaggedError("AuthError")<{
  readonly message: string;
}> {}

class DatabaseError extends Data.TaggedError("DatabaseError")<{
  readonly cause: unknown;
}> {}

class ValidationError extends Data.TaggedError("ValidationError")<{
  readonly cause: unknown;
}> {}

/**
 * The account already holds as many profiles as its cap (`accounts.maxProfiles`)
 * allows. Its own tag, not an {@link AuthError}, so the route answers it with
 * its own code (`profile_limit_reached`) while every other refusal stays
 * `invalid_request`.
 */
class ProfileLimitError extends Data.TaggedError("ProfileLimitError")<{}> {}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function genId(prefix: string): string {
  return prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

function now(): Date {
  return new Date();
}

const HandleSchema = Schema.String.check(
  Schema.makeFilter((s) =>
    /^[a-z0-9_]{1,30}$/.test(s)
      ? undefined
      : "Handle must be 1–30 characters: lowercase letters, numbers, underscores only",
  ),
);

const RESERVED_HANDLES = new Set([
  "me",
  "admin",
  "api",
  "support",
  "help",
  "osn",
  "pulse",
  "messaging",
  "auth",
  "login",
  "logout",
  "register",
  "signup",
  "signin",
  "about",
  "terms",
  "privacy",
  "status",
  "null",
  "undefined",
  // The dev sign-in principal — see `routes/auth/dev-login.ts` and the copy of
  // this set in `services/auth/constants.ts`.
  "dev_bootstrap",
  // Its organisation. Org creation consults this same set, so neither name can
  // be squatted before provisioning runs.
  "dev_bootstrap_org",
]);

/**
 * The account row while its deletion is not pending: no tombstone, and no
 * deletion job. A soft delete writes its job before its tombstone, and a
 * cancel removes the job before it clears the tombstone, so on bun:sqlite,
 * which runs each of those batches a statement at a time, a write guarded by
 * this lands wholly before the deletion or wholly after its cancel.
 */
const liveAccount = (db: DbService["db"], accountId: string) =>
  and(
    eq(accounts.id, accountId),
    isNull(accounts.deletedAt),
    notExists(
      db
        .select({ one: sql`1` })
        .from(deletionJobs)
        .where(eq(deletionJobs.accountId, accountId)),
    ),
  );

// ---------------------------------------------------------------------------
// Profile service factory
// ---------------------------------------------------------------------------

export function createProfileService(authService: AuthService) {
  /**
   * Creates a new profile under the given account.
   * Enforces `maxProfiles` limit and validates handle availability
   * against both user and organisation handles (shared namespace).
   */
  const createProfile = (
    accountId: string,
    handle: string,
    displayName?: string,
  ): Effect.Effect<
    PublicProfile,
    AuthError | ProfileLimitError | ValidationError | DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      yield* Schema.decodeUnknownEffect(HandleSchema)(handle).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );
      // The prefix is the form the soft delete gives a profile (`isReservedHandle`).
      if (RESERVED_HANDLES.has(handle) || handle.startsWith(DELETED_HANDLE_PREFIX)) {
        return yield* Effect.fail(new AuthError({ message: "Handle is reserved" }));
      }
      const dn = yield* normaliseDisplayName(displayName).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );

      const { db } = yield* Db;

      // Pre-check: account exists + get email/maxProfiles (needed outside txn for return value)
      const accountRows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ maxProfiles: accounts.maxProfiles, email: accounts.email })
            .from(accounts)
            .where(eq(accounts.id, accountId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const account = accountRows[0];
      if (!account) {
        return yield* Effect.fail(new AuthError({ message: "Account not found" }));
      }

      const id = genId("usr_");
      const ts = now();

      // Check-and-insert. D1 has no interactive transaction, so the pre-checks
      // run as one read and the create as one write. The UNIQUE constraint on
      // users.handle (mirrored against organisations.handle) is the authoritative,
      // race-safe guard — a concurrent create racing the same handle
      // hits the constraint and is mapped to "Handle already taken" below. The
      // maxProfiles count check is best-effort: a rare simultaneous double-create
      // could exceed the cap by one, which is not security-sensitive. A handle
      // a deleted account holds answers as a taken one.
      const [profileCount, spokenFor] = yield* Effect.tryPromise({
        try: () => {
          const [profile, organisation, hold] = handleArms(
            db,
            authService.heldHandleDigest,
            handle,
          );
          return Promise.all([
            db
              .select({ count: sql<number>`COUNT(*)` })
              .from(users)
              .where(eq(users.accountId, accountId)),
            unionAll(profile, organisation, hold),
          ]);
        },
        catch: (cause) => new DatabaseError({ cause }),
      });

      // The cap before the handle: at the cap a person told the handle is
      // taken would change it and be refused again.
      if (profileCount[0]!.count >= account.maxProfiles) {
        return yield* Effect.fail(new ProfileLimitError());
      }
      if (spokenFor.length > 0) {
        return yield* Effect.fail(new AuthError({ message: "Handle already taken" }));
      }

      // Selected from the account row while its deletion is not pending: a
      // soft delete that commits after the reads above, whose redaction and
      // holds cannot see this profile, leaves nothing for this insert to write.
      const inserted = yield* Effect.tryPromise({
        try: () =>
          db.insert(users).select(
            db
              .select({
                id: bound(id, users.id),
                accountId: bound(accountId, users.accountId),
                handle: bound(handle, users.handle),
                displayName: bound(dn, users.displayName),
                isDefault: bound(false, users.isDefault),
                createdAt: bound(ts, users.createdAt),
                updatedAt: bound(ts, users.updatedAt),
              })
              .from(accounts)
              .where(liveAccount(db, accountId)),
          ),
        catch: (cause) => {
          // UNIQUE constraint is the final safety net against a handle race.
          const msg = driverErrorText(cause);
          if (msg.includes("UNIQUE constraint failed")) {
            return new AuthError({ message: "Handle already taken" });
          }
          return new DatabaseError({ cause });
        },
      });
      if (rowsChanged(inserted) === 0) {
        return yield* Effect.fail(new AuthError({ message: "Account not found" }));
      }

      return { id, handle, email: account.email, displayName: dn, avatarUrl: null };
    }).pipe(withProfileCrud("create"));

  /**
   * Deletes a profile and cascade-deletes all owned social graph data.
   * Cannot delete the last profile on an account or a profile that owns
   * an organisation (the organisation must be deleted first).
   *
   * Returns the account's default profile once this one is gone: the default
   * as it was, or, when the deleted profile was the default or the account
   * had none, the oldest remaining profile, made the default here. A client
   * that deleted the profile it was acting as names this one in its next
   * grant.
   *
   * Cross-DB data (Pulse RSVPs, Zap chat members) is not cleaned up here —
   * orphaned rows are inert. A `profile.deleted` domain event will handle
   * cross-service cleanup in a later phase.
   */
  const deleteProfile = <E = never>(
    accountId: string,
    targetProfileId: string,
    /**
     * Runs once the delete is accepted — every refusal below has passed — and
     * before anything is written; its failure fails the delete with nothing
     * written. The route records the deletion here; a caller re-applying a
     * recorded one passes none.
     */
    beforeWrite: (deletion: { readonly at: number }) => Effect.Effect<void, E> = () => Effect.void,
  ): Effect.Effect<{ defaultProfileId: string }, AuthError | DatabaseError | E, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;

      // Parallel pre-checks: the target, the organisations it owns, and
      // whether the account has another profile. All are keyed on what the
      // caller sent, so they run together and the refusals below apply in
      // order afterwards.
      const [profile, ownedOrgs, another] = yield* Effect.all(
        [
          authService.findProfileById(targetProfileId),
          Effect.tryPromise({
            try: () =>
              db
                .select({ id: organisations.id })
                .from(organisations)
                .where(eq(organisations.ownerId, targetProfileId))
                .limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () =>
              db
                .select({ id: users.id })
                .from(users)
                .where(and(eq(users.accountId, accountId), ne(users.id, targetProfileId)))
                .limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
        ],
        { concurrency: "unbounded" },
      );

      if (!profile) {
        return yield* Effect.fail(new AuthError({ message: "Profile not found" }));
      }
      if (profile.accountId !== accountId) {
        return yield* Effect.fail(
          new AuthError({ message: "Profile does not belong to this account" }),
        );
      }
      if (ownedOrgs.length > 0) {
        return yield* Effect.fail(
          new AuthError({
            message: "Delete the organisations this profile owns before deleting it",
          }),
        );
      }
      if (another.length === 0) {
        return yield* Effect.fail(new AuthError({ message: "Cannot delete the last profile" }));
      }

      yield* beforeWrite({ at: Date.now() });

      // D1 has no interactive transaction, so another delete or default
      // change can land between the reads above and this batch. Each
      // statement therefore carries its own condition rather than a fact read
      // earlier:
      //  - every delete runs only while the account has another profile, so
      //    two deletes at once never leave it with none, and a delete that
      //    finds itself the last removes nothing;
      //  - and only while the profile owns no organisation: an organisation
      //    passes to another member by succession (the hard delete of its
      //    owner's account, or a decline) between the read above and this
      //    batch, and a profile that has just become an owner is not deleted;
      //  - the promotion runs only while the account has no default, and
      //    makes its oldest profile the default, so the account ends with
      //    exactly one whichever request lands first.
      // Child rows go before the profile row (FK safety). Atomic batch on
      // D1; sequential on bun:sqlite, where each statement still checks.
      // The batch ends with a read of what it did: the target first if it is
      // still there (it was the account's last profile), otherwise the
      // account's default.
      const others = alias(users, "others");
      const otherProfileRemains = exists(
        db
          .select({ id: others.id })
          .from(others)
          .where(and(eq(others.accountId, accountId), ne(others.id, targetProfileId))),
      );
      const ownsNone = notExists(
        db
          .select({ id: organisations.id })
          .from(organisations)
          .where(eq(organisations.ownerId, targetProfileId)),
      );
      const current = alias(users, "current_default");
      const oldest = alias(users, "oldest");
      const writes = [
        db
          .delete(connections)
          .where(
            and(
              or(
                eq(connections.requesterId, targetProfileId),
                eq(connections.addresseeId, targetProfileId),
              ),
              otherProfileRemains,
              ownsNone,
            ),
          ),
        db
          .delete(blocks)
          .where(
            and(
              or(eq(blocks.blockerId, targetProfileId), eq(blocks.blockedId, targetProfileId)),
              otherProfileRemains,
              ownsNone,
            ),
          ),
        db
          .delete(organisationMembers)
          .where(
            and(eq(organisationMembers.profileId, targetProfileId), otherProfileRemains, ownsNone),
          ),
        db.delete(users).where(and(eq(users.id, targetProfileId), otherProfileRemains, ownsNone)),
        db
          .update(users)
          .set({ isDefault: true, updatedAt: now() })
          .where(
            and(
              inArray(
                users.id,
                db
                  .select({ id: oldest.id })
                  .from(oldest)
                  .where(eq(oldest.accountId, accountId))
                  .orderBy(asc(oldest.createdAt), asc(oldest.id))
                  .limit(1),
              ),
              notExists(
                db
                  .select({ id: current.id })
                  .from(current)
                  .where(and(eq(current.accountId, accountId), eq(current.isDefault, true))),
              ),
            ),
          ),
      ] as const;
      const outcome = db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.accountId, accountId))
        .orderBy(
          desc(sql`${users.id} = ${targetProfileId}`),
          desc(users.isDefault),
          asc(users.createdAt),
          asc(users.id),
        )
        .limit(1);
      const after = yield* Effect.tryPromise({
        try: async () => {
          if (canBatch(db)) return (await db.batch([...writes, outcome]))[5];
          await commitBatch(db, [...writes]);
          return await outcome;
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
      const first = after[0];
      if (!first || first.id === targetProfileId) {
        // Nothing was deleted: refused as the checks would refuse now.
        const ownsNow = yield* Effect.tryPromise({
          try: () =>
            db
              .select({ id: organisations.id })
              .from(organisations)
              .where(eq(organisations.ownerId, targetProfileId))
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        if (ownsNow.length > 0) {
          return yield* Effect.fail(
            new AuthError({
              message: "Delete the organisations this profile owns before deleting it",
            }),
          );
        }
        return yield* Effect.fail(new AuthError({ message: "Cannot delete the last profile" }));
      }
      return { defaultProfileId: first.id };
    }).pipe(withProfileCrud("delete"));

  /**
   * Changes which profile is the default for an account. The default profile
   * is used when issuing tokens via `refreshTokens()`.
   */
  const setDefaultProfile = (
    accountId: string,
    targetProfileId: string,
  ): Effect.Effect<PublicProfile, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const profile = yield* authService.findProfileById(targetProfileId);
      if (!profile) {
        return yield* Effect.fail(new AuthError({ message: "Profile not found" }));
      }
      if (profile.accountId !== accountId) {
        return yield* Effect.fail(
          new AuthError({ message: "Profile does not belong to this account" }),
        );
      }

      const { db } = yield* Db;
      const ts = now();
      const target = alias(users, "target");

      // Clear the current default then set the new one, and read back
      // whether the target is the default now. The clear runs only while the
      // target is still the account's, so a delete of the target landing
      // first leaves the old default in place rather than none, and the read
      // then finds no target: refused, not answered as done. Atomic batch on
      // D1; sequential on bun:sqlite.
      const writes = [
        db
          .update(users)
          .set({ isDefault: false, updatedAt: ts })
          .where(
            and(
              eq(users.accountId, accountId),
              eq(users.isDefault, true),
              exists(
                db
                  .select({ id: target.id })
                  .from(target)
                  .where(and(eq(target.id, targetProfileId), eq(target.accountId, accountId))),
              ),
            ),
          ),
        db
          .update(users)
          .set({ isDefault: true, updatedAt: ts })
          .where(and(eq(users.id, targetProfileId), eq(users.accountId, accountId))),
      ] as const;
      const outcome = db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, targetProfileId),
            eq(users.accountId, accountId),
            eq(users.isDefault, true),
          ),
        )
        .limit(1);
      const after = yield* Effect.tryPromise({
        try: async () => {
          if (canBatch(db)) return (await db.batch([...writes, outcome]))[2];
          await commitBatch(db, [...writes]);
          return await outcome;
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (after.length === 0) {
        return yield* Effect.fail(new AuthError({ message: "Profile not found" }));
      }

      return {
        id: profile.id,
        handle: profile.handle,
        email: profile.email,
        displayName: profile.displayName,
        avatarUrl: profile.avatarUrl,
      };
    }).pipe(withProfileCrud("set_default"));

  /**
   * Changes a profile's display name: trimmed, at most
   * `DISPLAY_NAME_MAX_LENGTH`, and none at all for a name of spaces. Answers
   * the profile as it now stands.
   *
   * The write names its owner and the account's live state in its WHERE, so a
   * profile of another account, one that does not exist, and one whose
   * account's deletion went pending after the caller was resolved are all
   * refused with the same `AuthError` and nothing written — the refusal says
   * nothing about which profiles exist.
   */
  const updateProfile = (
    accountId: string,
    targetProfileId: string,
    displayName: string,
  ): Effect.Effect<PublicProfile, AuthError | ValidationError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const dn = yield* normaliseDisplayName(displayName).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );
      const { db } = yield* Db;
      const live = liveAccount(db, accountId);
      const owned = and(eq(users.id, targetProfileId), eq(users.accountId, accountId));

      // The write, then a read of the profile as it now stands under the same
      // conditions. Atomic batch on D1; sequential on bun:sqlite, where the
      // write's own count decides: a read that matches only because a cancel
      // landed between the two answers nothing it wrote.
      const write = db
        .update(users)
        .set({ displayName: dn, updatedAt: now() })
        .where(and(owned, exists(db.select({ id: accounts.id }).from(accounts).where(live))));
      const outcome = db
        .select({
          id: users.id,
          handle: users.handle,
          email: accounts.email,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
        })
        .from(users)
        .innerJoin(accounts, eq(users.accountId, accounts.id))
        .where(and(owned, live))
        .limit(1);
      const [written, after] = yield* Effect.tryPromise({
        try: async () => {
          if (canBatch(db)) return await db.batch([write, outcome]);
          const ran = await write;
          return [ran, await outcome] as const;
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
      const row = after[0];
      if (rowsChanged(written) === 0 || !row) {
        return yield* Effect.fail(new AuthError({ message: "Profile not found" }));
      }
      return row;
    }).pipe(withProfileCrud("update"));

  return { createProfile, deleteProfile, setDefaultProfile, updateProfile };
}
