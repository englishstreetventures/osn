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

import { canBatch, commitNamedBatch } from "../lib/batch";
import { bound } from "../lib/bound";
import { now, toDbDate } from "../lib/clock";
import { handleArms } from "../lib/handle-hold";
import { withProfileCrud } from "../metrics";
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
 * How a profile delete ended: its row is `"deleted"`, also when the write
 * failed and a read after it finds no row. When that read finds the row or
 * fails too, whether the row goes is `"unknown"`.
 */
export type ProfileDeleteOutcome = "deleted" | "unknown";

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

export function createProfileService(authService: AuthService) {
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
                profileCount:
                  sql<number>`(SELECT COUNT(*) FROM ${users} WHERE ${users.accountId} = ${accounts.id})`.mapWith(
                    Number,
                  ),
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
                createdAt: bound(ts, users.createdAt),
                updatedAt: bound(ts, users.updatedAt),
              })
              .from(accounts)
              .where(liveAccount(db, accountId)),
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
        return yield* Effect.fail(new AuthError({ message: "Account not found" }));
      }

      return { id, handle, email: account.email, displayName: dn, avatarUrl: null };
    }).pipe(withProfileCrud("create"));

  const deleteProfile = <E = never>(
    accountId: string,
    targetProfileId: string,
    beforeWrite: (deletion: { readonly at: number }) => Effect.Effect<void, E> = () => Effect.void,
    onWritten: (outcome: ProfileDeleteOutcome) => Effect.Effect<void, never, Db> = () =>
      Effect.void,
  ): Effect.Effect<{ defaultProfileId: string }, AuthError | DatabaseError | E, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;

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
            message: "Hand over or delete the organisations this profile owns before deleting it",
          }),
        );
      }
      if (another.length === 0) {
        return yield* Effect.fail(new AuthError({ message: "Cannot delete the last profile" }));
      }

      yield* beforeWrite({ at: now().epochMilliseconds });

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
        profile: db
          .delete(users)
          .where(and(eq(users.id, targetProfileId), otherProfileRemains, ownsNone)),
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
      const { outcome: after } = yield* Effect.tryPromise({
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
            Effect.flatMap((gone) => onWritten(gone ? "deleted" : "unknown")),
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
      yield* onWritten("deleted");
      return { defaultProfileId: first.id };
    }).pipe(withProfileCrud("delete"));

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
      const ts = toDbDate(now());
      const target = alias(users, "target");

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

  return { createProfile, deleteProfile, setDefaultProfile, updateProfile };
}
