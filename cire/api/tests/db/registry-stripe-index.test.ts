import { describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, registrySettings, weddingHosts, weddings } from "@cire/db";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { registryService } from "../../src/services/registry";
import { instantOf } from "../test-helpers/instant";
import { ownerSeat } from "../test-helpers/wedding";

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
    const plan = db.$client
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...(params as never[])) as Array<{ detail: string }>;
    for (const { detail } of plan) {
      if (
        /^SCAN (registry_settings|wedding_hosts|src|seat|mine|theirs|ts|mine_seat)\b/.test(detail)
      ) {
        scans.push(`${detail}  ←  ${sql.slice(0, 80)}`);
      }
    }
  }
  return scans;
}

const OWNER = "usr_dev_bootstrap_owner";
const SOURCE = "wed_index_source";
const SHARED = "acct_index_shared";

function seeded(): TestDb {
  const db = createDb(":memory:");
  seedDb(db);
  const now = new Date();
  db.insert(weddings)
    .values({
      id: SOURCE,
      slug: "index-source",
      displayName: "Source",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(weddingHosts)
    .values(ownerSeat(SOURCE, OWNER, now))
    .run();
  db.insert(registrySettings)
    .values({
      weddingId: SOURCE,
      stripeAccountId: SHARED,
      stripeConnectedByOsnProfileId: OWNER,
      stripeChargesEnabled: true,
      stripePayoutsEnabled: true,
      stripeDefaultCurrency: "AUD",
      createdAt: instantOf(now),
      updatedAt: instantOf(now),
    })
    .run();
  return db;
}

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromiseExit(effect.pipe(Effect.provideService(DbService, db)));

describe("Stripe account statements reach their rows by an index", () => {
  it("for the list, the reuse, its refusal, and both webhook writes", async () => {
    const db = seeded();
    const seen = capture(db);

    await run(db, registryService.reusableStripeAccounts(BOOTSTRAP_WEDDING_ID, OWNER));
    await run(
      db,
      registryService.adoptStripeAccount(BOOTSTRAP_WEDDING_ID, SOURCE, OWNER, {
        takesPayments: true,
      }),
    );
    await run(
      db,
      registryService.adoptStripeAccount(BOOTSTRAP_WEDDING_ID, SOURCE, OWNER, {
        takesPayments: true,
      }),
    );
    await run(
      db,
      registryService.applyStripeAccountState({
        id: SHARED,
        chargesEnabled: false,
        payoutsEnabled: false,
      }),
    );
    await run(db, registryService.detachStripeAccount({ accountId: SHARED }));

    expect(seen.length).toBeGreaterThanOrEqual(6);
    expect(fullScans(db, seen)).toEqual([]);
  });
});
