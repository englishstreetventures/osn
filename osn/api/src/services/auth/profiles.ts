import { accounts, users } from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { and, desc, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";

import { DatabaseError } from "./errors";
import {
  identifierAsTyped,
  looksLikeEmail,
  MAX_IDENTIFIER_LENGTH,
  normaliseIdentifier,
} from "./helpers";
import type { ProfileWithEmail } from "./types";

/**
 * The query `findProfileById` runs, unrun: the profile, with its account's
 * email and last recovery, for an account not deleted or scheduled for
 * deletion. A statement, so a caller can send it in a batch with others.
 *
 * Flat, and no column name appears twice. D1 answers a batched select keyed
 * by column name, so a select of both tables whole would fold `accounts.id`
 * into the profile's `id` and the account's other columns over the profile's.
 */
export const selectProfileById = (db: DbService["db"], profileId: string) =>
  db
    .select({
      ...getTableColumns(users),
      email: accounts.email,
      lastRecoveredAt: accounts.lastRecoveredAt,
    })
    .from(users)
    .innerJoin(accounts, eq(users.accountId, accounts.id))
    .where(and(eq(users.id, profileId), isNull(accounts.deletedAt)))
    .limit(1);

export function createProfilesModule() {
  const findProfileByEmail = (
    email: string,
  ): Effect.Effect<ProfileWithEmail | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ profile: users, account: accounts })
            .from(users)
            .innerJoin(accounts, eq(users.accountId, accounts.id))
            .where(eq(accounts.email, email))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const row = result[0];
      if (!row) return null;
      return {
        ...row.profile,
        email: row.account.email,
        lastRecoveredAt: row.account.lastRecoveredAt,
        accountDeletedAt: row.account.deletedAt,
      };
    });

  const findProfileBySignInEmail = (
    normalised: string,
    asTyped: string,
  ): Effect.Effect<ProfileWithEmail | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const candidates = asTyped === normalised ? [normalised] : [asTyped, normalised];
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ profile: users, account: accounts })
            .from(users)
            .innerJoin(accounts, eq(users.accountId, accounts.id))
            .where(inArray(accounts.email, candidates))
            .orderBy(desc(sql`${accounts.email} = ${asTyped}`), desc(users.isDefault))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const row = rows[0];
      if (!row) return null;
      return {
        ...row.profile,
        email: row.account.email,
        lastRecoveredAt: row.account.lastRecoveredAt,
        accountDeletedAt: row.account.deletedAt,
      };
    });

  const findProfileByHandle = (
    handle: string,
  ): Effect.Effect<ProfileWithEmail | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ profile: users, account: accounts })
            .from(users)
            .innerJoin(accounts, eq(users.accountId, accounts.id))
            .where(eq(users.handle, handle))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const row = result[0];
      if (!row) return null;
      return {
        ...row.profile,
        email: row.account.email,
        lastRecoveredAt: row.account.lastRecoveredAt,
        accountDeletedAt: row.account.deletedAt,
      };
    });

  const findProfileById = (
    profileId: string,
  ): Effect.Effect<ProfileWithEmail | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const result = yield* Effect.tryPromise({
        try: () => selectProfileById(db, profileId),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return result[0] ?? null;
    });

  const findProfileByIdIncludingTombstoned = (
    profileId: string,
  ): Effect.Effect<ProfileWithEmail | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ profile: users, account: accounts })
            .from(users)
            .innerJoin(accounts, eq(users.accountId, accounts.id))
            .where(eq(users.id, profileId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const row = result[0];
      if (!row) return null;
      return {
        ...row.profile,
        email: row.account.email,
        lastRecoveredAt: row.account.lastRecoveredAt,
        accountDeletedAt: row.account.deletedAt,
      };
    });

  const findAccountById = (
    accountId: string,
  ): Effect.Effect<
    { id: string; deletedAt: number | null; processingRestrictedAt: number | null } | null,
    DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: accounts.id,
              deletedAt: accounts.deletedAt,
              processingRestrictedAt: accounts.processingRestrictedAt,
            })
            .from(accounts)
            .where(eq(accounts.id, accountId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rows[0] ?? null;
    });

  const resolveIdentifier = (
    identifier: string,
  ): Effect.Effect<ProfileWithEmail | null, DatabaseError, Db> => {
    const normalised = normaliseIdentifier(identifier);
    const asTyped = identifierAsTyped(identifier);
    if (normalised.length > MAX_IDENTIFIER_LENGTH || asTyped.length > MAX_IDENTIFIER_LENGTH) {
      return Effect.succeed(null);
    }
    return looksLikeEmail(normalised)
      ? findProfileBySignInEmail(normalised, asTyped)
      : findProfileByHandle(normalised);
  };

  const findDefaultProfile = (
    accountId: string,
  ): Effect.Effect<ProfileWithEmail | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ profile: users, account: accounts })
            .from(users)
            .innerJoin(accounts, eq(users.accountId, accounts.id))
            .where(eq(users.accountId, accountId))
            .orderBy(desc(users.isDefault))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const row = result[0];
      if (!row) return null;
      return {
        ...row.profile,
        email: row.account.email,
        lastRecoveredAt: row.account.lastRecoveredAt,
        accountDeletedAt: row.account.deletedAt,
      };
    });

  return {
    findProfileByEmail,
    findProfileByHandle,
    findProfileById,
    findProfileByIdIncludingTombstoned,
    findAccountById,
    resolveIdentifier,
    findDefaultProfile,
  };
}

export type ProfilesModule = ReturnType<typeof createProfilesModule>;
