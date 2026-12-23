import type { Database } from "bun:sqlite";
import { inspect } from "node:util";

import { Temporal } from "@shared/temporal";
import { eq, sql } from "drizzle-orm";
import { Effect, Logger } from "effect";
import { describe, expect, it } from "vitest";

import { createSqliteBillingStorage } from "../../src/storage/sqlite";
import { createTestStorage } from "../support/db";
import { recordStatements } from "../support/statements";
import { storageContract, subscriptionWrite } from "./contract";

storageContract(
  "bun:sqlite",
  async () => {
    const { db, storage } = await createTestStorage();
    return { storage, raw: async (statement) => void db.run(sql.raw(statement)) };
  },
  { describe, it, expect },
);

describe("the purchase claims' query plans", () => {
  it("read each claim's partial index and never scan the purchases table", async () => {
    const { db, storage } = await createTestStorage();
    const client = (db as unknown as { $client: Database }).$client;
    const recorded = recordStatements(db);
    const now = Temporal.Instant.from("2030-06-01T00:00:00.000Z");
    await Effect.runPromise(
      storage.purchases!.claimPurchasesToResend({
        now,
        limit: 20,
        earlyWindowMs: 7_200_000,
        earlyGapMs: 900_000,
        lateGapMs: 21_600_000,
      }),
    );
    await Effect.runPromise(
      storage.purchases!.claimDuePurchases({ now, limit: 2, openRetryAt: now, refundRetryAt: now }),
    );
    expect(recorded).toHaveLength(2);
    const plans = recorded.map(({ sql: text }) =>
      client
        .query<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${text}`)
        .all()
        .map((row) => row.detail),
    );
    expect(plans[0]!.some((step) => step.includes("billing_purchases_waiting_idx"))).toBe(true);
    expect(plans[1]!.some((step) => step.includes("billing_purchases_due_idx"))).toBe(true);
    for (const plan of plans) {
      expect(plan.filter((step) => /^SCAN billing_purchases(?! USING)/.test(step))).toEqual([]);
    }
  });
});

describe("createBillingSqliteSchema", () => {
  it("prefixes every table and index, so two instances share one database", async () => {
    const { db } = await createTestStorage("billing_");
    const { createBillingSqliteSchema } = await import("../../src/storage/sqlite-schema");
    const { billingDdl } = await import("../support/ddl");
    for (const statement of await billingDdl(createBillingSqliteSchema({ prefix: "other_" }))) {
      db.run(sql.raw(statement));
    }
    const names = db
      .all<{ name: string }>(
        sql`SELECT name FROM sqlite_master WHERE type IN ('table','index') AND name NOT LIKE 'sqlite_%'`,
      )
      .map((row) => row.name);
    expect(names.filter((n) => n.startsWith("other_")).length).toBe(
      names.filter((n) => n.startsWith("billing_")).length,
    );
    expect(names.every((n) => n.startsWith("other_") || n.startsWith("billing_"))).toBe(true);
  });
});

describe("forgetCustomer under a lease lost mid-call", () => {
  it("answers false and leaves every row when the lease is taken as its deletes are built", async () => {
    const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
    const { db, schema, storage } = await createTestStorage();
    const now = Temporal.Instant.from("2030-06-01T00:00:00.000Z");
    const later = (ms: number) => now.add({ milliseconds: ms });
    await run(storage.ensureCustomer("org_1", now));
    await run(storage.upsertSubscription(subscriptionWrite(), now));
    await run(storage.acquireAccess({ customerRef: "org_1", now, until: later(60_000) }));
    let stolen = false;
    const racing = new Proxy(db, {
      get(target, key, receiver) {
        if (key === "delete" && !stolen) {
          stolen = true;
          target
            .update(schema.billingCustomers)
            .set({ accessLockUntil: later(90_000) })
            .where(eq(schema.billingCustomers.customerRef, "org_1"))
            .run();
        }
        return Reflect.get(target, key, receiver);
      },
    });
    const forgetting = createSqliteBillingStorage({ db: racing, schema });
    expect(
      await run(
        forgetting.forgetCustomer({
          customerRef: "org_1",
          token: later(60_000),
          providerCustomerId: null,
        }),
      ),
    ).toBe(false);
    expect(stolen).toBe(true);
    expect(await run(storage.findCustomer("org_1"))).not.toBeNull();
    expect(await run(storage.listSubscriptions("org_1"))).toHaveLength(1);
  });
});

describe("the reconcile selection's query plan", () => {
  it("seeks an index for every branch and never scans the subscriptions table", async () => {
    const { db, storage } = await createTestStorage();
    const client = (db as unknown as { $client: Database }).$client;
    const seen: string[] = [];
    const query = client.query.bind(client);
    client.query = ((text: string) => {
      seen.push(text);
      return query(text);
    }) as typeof client.query;
    const now = Temporal.Instant.from("2030-06-01T00:00:00.000Z");
    await Effect.runPromise(
      storage.listSubscriptionsToReconcile({
        now,
        limit: 10,
        attemptedBefore: now,
        unconfirmedFrom: now,
        unconfirmedTo: now,
      }),
    );
    client.query = query;
    const select = seen.find((text) => text.includes("reconciled_at"));
    expect(select).toBeDefined();
    const plan = client
      .query<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${select}`)
      .all()
      .map((row) => row.detail);
    expect(
      plan.filter((step) => step.startsWith("SEARCH billing_subscriptions USING INDEX")),
    ).toHaveLength(3);
    expect(plan.some((step) => step.startsWith("SCAN billing_subscriptions"))).toBe(false);
  });
});

describe("a failed storage call", () => {
  it("carries the error code, and never the database's message, into the error or a log", async () => {
    const SENTINEL = "org_sentinel_7f3a";
    const { db, schema, storage } = await createTestStorage();
    const failing = createSqliteBillingStorage({
      db: new Proxy(db, {
        get(target, key, receiver) {
          if (key === "select") {
            return () => {
              throw new Error(`Failed query: select … where customer_ref = '${SENTINEL}'`);
            };
          }
          return Reflect.get(target, key, receiver);
        },
      }),
      schema,
    });
    const error = await Effect.runPromise(Effect.flip(failing.findCustomer(SENTINEL)));
    expect([error._tag, error.code]).toEqual(["BillingStorageError", "Error"]);
    const logged: string[] = [];
    await Effect.runPromise(
      Effect.logError("billing: storage failed", error).pipe(
        Effect.provide(
          Logger.layer([
            Logger.make(({ message }) => void logged.push(inspect(message, { depth: 8 }))),
          ]),
        ),
      ),
    );
    expect(logged).toHaveLength(1);
    expect(inspect(error, { depth: 8 }).includes(SENTINEL)).toBe(false);
    expect(logged[0]!.includes(SENTINEL)).toBe(false);

    const refused = await Effect.runPromise(
      Effect.flip(
        storage.upsertGrant(
          {
            customerRef: "org_missing",
            featureId: "workspace",
            source: "comp",
            grantedBy: "ops",
            expiresAt: null,
          },
          Temporal.Now.instant(),
        ),
      ),
    );
    expect(refused.code).toBe("SQLITE_CONSTRAINT_FOREIGNKEY");
  });
});
