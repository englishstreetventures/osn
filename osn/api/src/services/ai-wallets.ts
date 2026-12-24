import { accounts, aiWallets } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { and, eq, exists } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitNamedBatch } from "../lib/batch";
import { bound } from "../lib/bound";
import { now } from "../lib/clock";
import { DatabaseError } from "./auth/errors";
import { liveAccount } from "./profile";

/** The account is not there, is tombstoned, or has a deletion pending, so it opens no wallet. */
export class WalletRefused extends Data.TaggedError("WalletRefused")<{}> {}

/**
 * The account's Musubi AI wallet id, opened the first time it is asked for.
 * The id is random and made from no other, and is the only name the AI Worker
 * is given for the account. Two requests at once get the same one: the insert
 * and the read are one batch, and the second insert finds the first's row.
 */
export const walletOf = (
  accountId: string,
): Effect.Effect<string, WalletRefused | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const live = db.select({ id: accounts.id }).from(accounts).where(liveAccount(db, accountId));
    const { held } = yield* Effect.tryPromise({
      try: () =>
        commitNamedBatch(db, {
          open: db
            .insert(aiWallets)
            .select(
              db
                .select({
                  accountId: bound(accountId, aiWallets.accountId),
                  walletId: bound(
                    `wal_${crypto.randomUUID().replace(/-/g, "")}`,
                    aiWallets.walletId,
                  ),
                  createdAt: bound(now().epochMilliseconds, aiWallets.createdAt),
                })
                .from(accounts)
                .where(liveAccount(db, accountId)),
            )
            .onConflictDoNothing(),
          held: db
            .select({ walletId: aiWallets.walletId })
            .from(aiWallets)
            .where(and(eq(aiWallets.accountId, accountId), exists(live))),
        }),
      catch: (cause) => new DatabaseError({ cause }),
    });
    const wallet = held[0];
    if (wallet === undefined) return yield* Effect.fail(new WalletRefused());
    return wallet.walletId;
  }).pipe(Effect.withSpan("musubi_ai.wallet.open"));
