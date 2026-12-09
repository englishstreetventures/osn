import { describe, expect, it } from "bun:test";

import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { accountLinkService } from "../../src/services/account-link";
import { accountRemovalService } from "../../src/services/account-removal";

interface Captured {
  sql: string;
  params: unknown[];
}

function capture(db: TestDb): Captured[] {
  const client = db.$client;
  const prepare = client.prepare.bind(client);
  const seen: Captured[] = [];
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (sql: string) => {
      const statement = prepare(sql);
      for (const method of ["all", "values", "run", "get"] as const) {
        const original = statement[method].bind(statement) as (...p: unknown[]) => unknown;
        Object.defineProperty(statement, method, {
          configurable: true,
          value: (...params: unknown[]) => {
            seen.push({ sql, params });
            return original(...params);
          },
        });
      }
      return statement;
    },
  });
  return seen;
}

function fullScans(db: TestDb, statements: readonly Captured[]): string[] {
  const scans: string[] = [];
  for (const { sql, params } of statements) {
    if (!/guest_account_links/.test(sql)) continue;
    const plan = db.$client
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...(params as never[])) as Array<{ detail: string }>;
    for (const { detail } of plan) {
      if (/^SCAN (guest_account_links|weddings)\b/.test(detail)) {
        scans.push(`${detail}  ←  ${sql.slice(0, 80)}`);
      }
    }
  }
  return scans;
}

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

describe("a guest's links are reached by an index", () => {
  it("F40: in the preview's two scopes, the count and the removal", async () => {
    const db = createDb(":memory:");
    const seen = capture(db);
    const input = { accountId: "acc_g", profileIds: ["usr_g1", "usr_g2"] };
    await run(db, accountRemovalService.guestPlan(null, ["usr_g1"]));
    await run(db, accountRemovalService.guestPlan(input.accountId, input.profileIds));
    await run(db, accountLinkService.countForAccount(input));
    await run(db, accountLinkService.removeForAccount(input));

    expect(seen.filter(({ sql }) => /guest_account_links/.test(sql)).length).toBeGreaterThanOrEqual(
      4,
    );
    expect(fullScans(db, seen)).toEqual([]);
  });
});
