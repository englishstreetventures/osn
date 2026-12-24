import {
  accounts,
  blocks,
  connections,
  deletionJobs,
  oauthAuthorizationCodes,
  oauthConsents,
  organisations,
  organisationMembers,
  users,
} from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { driverErrorText, rowsChanged } from "@shared/db-utils";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  lt,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias, unionAll } from "drizzle-orm/sqlite-core";
import { Data, Effect, Schema } from "effect";

import { canBatch, commitNamedBatch } from "../lib/batch";
import { bound } from "../lib/bound";
import { now, toDbDate } from "../lib/clock";
import { handleArms } from "../lib/handle-hold";
import { withProfileCrud } from "../metrics";
import { queueProfileForgets } from "./ai-forgets";
import type { AuthService, PublicProfile } from "./auth";
import { DELETED_HANDLE_PREFIX } from "./auth/constants";
import { normaliseDisplayName } from "./display-name";
import { dropInvitesOfProfile } from "./organisation-invite-rules";

class AuthError extends Data.TaggedError("AuthError")<{
  readonly message: string;
}> {}

class DatabaseError extends Data.TaggedError("DatabaseError")<{
  readonly cause: unknown;
}> {}

class ValidationError extends Data.TaggedError("ValidationError")<{
  readonly cause: unknown;
}> {}

class ProfileLimitError extends Data.TaggedError("ProfileLimitError")<{}> {}

/**
 * How a profile delete ended. `"deleted"`: its row is gone, because the write
 * landed, or because a read after a failed write finds no row. `"unknown"`:
 * the write failed, and that read finds the row or fails too.
 */
export type ProfileDeleteOutcome = "deleted" | "unknown";

/** What a profile delete that reached its write answers for the apps to be told. */
export interface ProfileDeleteWritten {
  readonly outcome: ProfileDeleteOutcome;
  /**
   * The client ids of the consents that named the profile: those the write
   * deleted or, when the write failed, those a read before it found.
   */
  readonly consentsOf: readonly string[];
  /** The account's other profiles, read before the write. */
  readonly otherProfileIds: readonly string[];
}

function genId(prefix: string): string {
  return prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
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
  "dev_bootstrap",
  "dev_bootstrap_org",
]);

/** That `accountId` names an account that is there, not tombstoned, and has no deletion pending. */
export const liveAccount = (db: DbService["db"], accountId: string) =>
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

const profilesHeld = sql<number>`(SELECT COUNT(*) FROM ${users} WHERE ${users.accountId} = ${accounts.id})`;

/** What this tier's profile service does beyond the database. */
export interface ProfileServiceOptions {
  /** Whether the Musubi AI Worker is expected here (`aiExpected`), so a deleted profile is queued for it. */
  readonly aiExpected?: boolean;
}

export function createProfileService(
  authService: AuthService,
  options: ProfileServiceOptions = {},
) {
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
      if (RESERVED_HANDLES.has(handle) || handle.startsWith(DELETED_HANDLE_PREFIX)) {
        return yield* Effect.fail(new AuthError({ message: "Handle is reserved" }));
      }
      const dn = yield* normaliseDisplayName(displayName).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );

      const { db } = yield* Db;

      const [accountRows, spokenFor] = yield* Effect.tryPromise({
        try: () => {
          const [profile, organisation, hold] = handleArms(
            db,
            authService.heldHandleDigest,
            handle,
          );
          return Promise.all([
            db
              .select({
                maxProfiles: accounts.maxProfiles,
                email: accounts.email,
                profileCount: profilesHeld.mapWith(Number),
              })
              .from(accounts)
              .where(eq(accounts.id, accountId))
              .limit(1),
            unionAll(profile, organisation, hold),
          ]);
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
      const account = accountRows[0];
      if (!account) {
        return yield* Effect.fail(new AuthError({ message: "Account not found" }));
      }

      const id = genId("usr_");
      const ts = toDbDate(now());
      const afterEveryOther = sql<Date>`max(${sql.param(ts, users.createdAt)}, coalesce((SELECT max(${users.createdAt}) + 1 FROM ${users} WHERE ${users.accountId} = ${accountId}), 0))`;

      if (account.profileCount >= account.maxProfiles) {
        return yield* Effect.fail(new ProfileLimitError());
      }
      if (spokenFor.length > 0) {
        return yield* Effect.fail(new AuthError({ message: "Handle already taken" }));
      }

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
                createdAt: afterEveryOther.as(users.createdAt.name),
                updatedAt: afterEveryOther.as(users.updatedAt.name),
              })
              .from(accounts)
              .where(and(liveAccount(db, accountId), lt(profilesHeld, accounts.maxProfiles))),
          ),
        catch: (cause) => {
          const msg = driverErrorText(cause);
          if (msg.includes("UNIQUE constraint failed")) {
            return new AuthError({ message: "Handle already taken" });
          }
          return new DatabaseError({ cause });
        },
      });
      if (rowsChanged(inserted) === 0) {
        const live = yield* Effect.tryPromise({
          try: () =>
            db
              .select({ id: accounts.id })
              .from(accounts)
              .where(liveAccount(db, accountId))
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        return yield* Effect.fail(
          live.length > 0
            ? new ProfileLimitError()
            : new AuthError({ message: "Account not found" }),
        );
      }

      return { id, handle, email: account.email, displayName: dn, avatarUrl: null };
    }).pipe(withProfileCrud("create"));

  const deleteProfile = (
    accountId: string,
    targetProfileId: string,
    onWritten: (written: ProfileDeleteWritten) => Effect.Effect<void, never, Db> = () =>
      Effect.void,
  ): Effect.Effect<{ defaultProfileId: string }, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;

      const [profile, ownedOrgs, others, consents] = yield* Effect.all(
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
                .where(and(eq(users.accountId, accountId), ne(users.id, targetProfileId))),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () =>
              db
                .select({ clientId: oauthConsents.clientId })
                .from(oauthConsents)
                .where(
                  and(
                    eq(oauthConsents.accountId, accountId),
                    eq(oauthConsents.profileId, targetProfileId),
                  ),
                ),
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
            message: "Hand over or delete the organisations this profile owns before deleting it",
          }),
        );
      }
      if (others.length === 0) {
        return yield* Effect.fail(new AuthError({ message: "Cannot delete the last profile" }));
      }

      const clientIdsOf = (rows: readonly { readonly clientId: string }[]) =>
        rows.map(({ clientId }) => clientId);
      const otherProfileIds = others.map(({ id }) => id);

      const other = alias(users, "other");
      const otherProfileRemains = exists(
        db
          .select({ id: other.id })
          .from(other)
          .where(and(eq(other.accountId, accountId), ne(other.id, targetProfileId))),
      );
      const ownsNone = notExists(
        db
          .select({ id: organisations.id })
          .from(organisations)
          .where(eq(organisations.ownerId, targetProfileId)),
      );
      const current = alias(users, "current_default");
      const oldest = alias(users, "oldest");
      const going = and(eq(users.id, targetProfileId), otherProfileRemains, ownsNone);
      const statements = {
        connections: db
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
        blocks: db
          .delete(blocks)
          .where(
            and(
              or(eq(blocks.blockerId, targetProfileId), eq(blocks.blockedId, targetProfileId)),
              otherProfileRemains,
              ownsNone,
            ),
          ),
        memberships: db
          .delete(organisationMembers)
          .where(
            and(eq(organisationMembers.profileId, targetProfileId), otherProfileRemains, ownsNone),
          ),
        invites: dropInvitesOfProfile(db, targetProfileId, and(otherProfileRemains, ownsNone)),
        consents: db
          .delete(oauthConsents)
          .where(
            and(
              eq(oauthConsents.accountId, accountId),
              eq(oauthConsents.profileId, targetProfileId),
              otherProfileRemains,
              ownsNone,
            ),
          )
          .returning({ clientId: oauthConsents.clientId }),
        codes: db
          .delete(oauthAuthorizationCodes)
          .where(
            and(
              eq(oauthAuthorizationCodes.accountId, accountId),
              eq(oauthAuthorizationCodes.profileId, targetProfileId),
              otherProfileRemains,
              ownsNone,
            ),
          ),
        queueAiForget: queueProfileForgets(db, options.aiExpected === true ? going : sql`0`, now()),
        profile: db.delete(users).where(going),
        newDefault: db
          .update(users)
          .set({ isDefault: true, updatedAt: toDbDate(now()) })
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
        outcome: db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.accountId, accountId))
          .orderBy(
            desc(sql`${users.id} = ${targetProfileId}`),
            desc(users.isDefault),
            asc(users.createdAt),
            asc(users.id),
          )
          .limit(1),
      };
      const { outcome: after, consents: deletedConsents } = yield* Effect.tryPromise({
        try: () => commitNamedBatch(db, statements),
        catch: (cause) => new DatabaseError({ cause }),
      }).pipe(
        Effect.tapError(() =>
          Effect.tryPromise(async () => {
            const rows = await db
              .select({ id: users.id })
              .from(users)
              .where(eq(users.id, targetProfileId))
              .limit(1);
            return rows.length === 0;
          }).pipe(
            Effect.catch(() => Effect.succeed(false)),
            Effect.flatMap((gone) =>
              onWritten({
                outcome: gone ? "deleted" : "unknown",
                consentsOf: clientIdsOf(consents),
                otherProfileIds,
              }),
            ),
          ),
        ),
      );
      const first = after[0];
      if (!first || first.id === targetProfileId) {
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
              message: "Hand over or delete the organisations this profile owns before deleting it",
            }),
          );
        }
        return yield* Effect.fail(new AuthError({ message: "Cannot delete the last profile" }));
      }
      yield* onWritten({
        outcome: "deleted",
        consentsOf: clientIdsOf(deletedConsents),
        otherProfileIds,
      });
      return { defaultProfileId: first.id };
    }).pipe(withProfileCrud("delete"));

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

      const write = db
        .update(users)
        .set({ displayName: dn, updatedAt: toDbDate(now()) })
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

  return { createProfile, deleteProfile, updateProfile };
}
