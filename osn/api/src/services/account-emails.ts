import { accounts, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { jsonEachIn } from "@shared/db-utils";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { Data, Effect } from "effect";

class AccountEmailDbError extends Data.TaggedError("AccountEmailDbError")<{
  readonly cause: unknown;
}> {}

/**
 * Hard ceiling on ids per call: it bounds how much address material one token
 * can pull per request. The route enforces it in TypeBox so an over-cap body is
 * rejected before any row is read; this slice is the belt to that braces.
 */
export const MAX_EMAIL_LOOKUP_IDS = 100;

/** One answered pair. Only ever built for a live account with an address. */
export interface ProfileEmail {
  readonly profileId: string;
  readonly email: string;
}

/**
 * Resolves profile ids to the address of the account that owns each.
 *
 * Deduplicates and caps before touching the database — a caller repeating one
 * id 100 times gets one row back, and pays for one.
 */
export const lookupProfileEmails = (
  profileIds: readonly string[],
): Effect.Effect<readonly ProfileEmail[], AccountEmailDbError, Db> =>
  Effect.gen(function* () {
    const ids = [...new Set(profileIds)].slice(0, MAX_EMAIL_LOOKUP_IDS);
    if (ids.length === 0) return [];

    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ profileId: users.id, email: accounts.email })
          .from(users)
          .innerJoin(accounts, eq(users.accountId, accounts.id))
          .where(and(inArray(users.id, jsonEachIn(ids)), isNull(accounts.deletedAt))),
      catch: (cause) => new AccountEmailDbError({ cause }),
    });

    return rows.filter((r) => r.email.length > 0);
  });
