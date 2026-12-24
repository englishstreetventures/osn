import { it, expect, describe } from "@effect/vitest";
import { Effect } from "effect";

import { walletOf } from "../../src/services/ai-wallets";
import { createTestLayerWithSqlite } from "../helpers/db";

type Sqlite = ReturnType<typeof createTestLayerWithSqlite>["sqlite"];

const seedAccount = (sqlite: Sqlite, name: string, deletedAt: number | null = null): void => {
  sqlite.run(
    "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at, deleted_at) VALUES (?, ?, ?, 0, 0, ?)",
    [`acc_${name}`, `${name}@example.com`, `pku_${name}`, deletedAt],
  );
};

const requestDeletion = (sqlite: Sqlite, name: string): void => {
  sqlite.run(
    "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at) VALUES (?, 1, 2)",
    [`acc_${name}`],
  );
};

const wallets = (sqlite: Sqlite) =>
  sqlite
    .query("SELECT account_id AS account, wallet_id AS wallet FROM ai_wallets ORDER BY account_id")
    .all() as { account: string; wallet: string }[];

describe("walletOf", () => {
  it.effect("opens one random wallet an account, and answers the same one after", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    seedAccount(sqlite, "alice");
    seedAccount(sqlite, "bob");
    return Effect.gen(function* () {
      const first = yield* walletOf("acc_alice");
      expect(first).toMatch(/^wal_[0-9a-f]{32}$/);
      expect(yield* walletOf("acc_alice")).toBe(first);
      const other = yield* walletOf("acc_bob");
      expect(other).not.toBe(first);
      expect(wallets(sqlite)).toEqual([
        { account: "acc_alice", wallet: first },
        { account: "acc_bob", wallet: other },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("answers two requests at once with the same wallet", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    seedAccount(sqlite, "alice");
    return Effect.gen(function* () {
      const [one, two] = yield* Effect.all([walletOf("acc_alice"), walletOf("acc_alice")], {
        concurrency: "unbounded",
      });
      expect(one).toBe(two);
      expect(wallets(sqlite)).toEqual([{ account: "acc_alice", wallet: one }]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses an account that is pending deletion, tombstoned or not there", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    seedAccount(sqlite, "pending");
    requestDeletion(sqlite, "pending");
    seedAccount(sqlite, "tombstoned", 1);
    return Effect.gen(function* () {
      for (const account of ["acc_pending", "acc_tombstoned", "acc_nobody"]) {
        const refused = yield* Effect.flip(walletOf(account));
        expect(refused._tag).toBe("WalletRefused");
      }
      expect(wallets(sqlite)).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses an account that has a wallet once its deletion is pending", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    seedAccount(sqlite, "alice");
    return Effect.gen(function* () {
      const wallet = yield* walletOf("acc_alice");
      requestDeletion(sqlite, "alice");
      expect((yield* Effect.flip(walletOf("acc_alice")))._tag).toBe("WalletRefused");
      expect(wallets(sqlite)).toEqual([{ account: "acc_alice", wallet }]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("never stops a delete of the account by code that does not know the table", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    seedAccount(sqlite, "alice");
    return Effect.gen(function* () {
      yield* walletOf("acc_alice");
      sqlite.run("DELETE FROM accounts WHERE id = 'acc_alice'");
      expect(wallets(sqlite)).toEqual([]);
    }).pipe(Effect.provide(layer));
  });
});
