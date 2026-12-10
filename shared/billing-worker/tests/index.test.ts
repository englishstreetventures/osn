import type { AnyProduct } from "@shared/billing";
import { createDrizzleClient, type Db } from "@shared/db-utils";
import { loadConfig } from "@shared/observability/config";
import { sql } from "drizzle-orm";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BillingCatalogue } from "../src/catalogue";
import { createBillingWorker, type Env } from "../src/index";
import type { PurchaseMessage, TickMessage } from "../src/purchase-queue";
import { customerRef } from "../src/refs";
import { checkout, purchaseStatus, status } from "../src/service";
import {
  PURCHASE_ORIGIN,
  SELLING_CATALOGUE,
  TEST_CATALOGUE,
  testProducts,
  USD_CATALOGUE,
  usdProduct,
} from "./support/catalogue";
import { migrationStatements } from "./support/migrations";
import { fakeQueue, messageBatch } from "./support/queues";
import { recordStatements, type RecordedStatement } from "./support/statements";

const database = vi.hoisted(() => ({ current: undefined as Db | undefined }));

vi.mock("@shared/db-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@shared/db-utils")>();
  return {
    ...actual,
    createD1Db: (d1: D1Database) => database.current ?? actual.createD1Db(d1),
  };
});

vi.mock("@shared/observability/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@shared/observability/config")>();
  return { ...actual, loadConfig: vi.fn(actual.loadConfig) };
});

afterEach(() => {
  database.current = undefined;
});

async function migrated() {
  const db = await createDrizzleClient(":memory:");
  for (const statement of migrationStatements()) db.run(sql.raw(statement));
  return db;
}

const { handler: worker, serviceDepsFor } = createBillingWorker(TEST_CATALOGUE);

const unusedDb = {} as D1Database;

const complete: Env = {
  DB: unusedDb,
  BILLING_STRIPE_SECRET_KEY: "sk_test_billing_api",
  STRIPE_BILLING_WEBHOOK_SECRET: "whsec_billing_api_test",
  BILLING_RETURN_ORIGINS: "https://vendor.cire.example.test",
  BILLING_CHECKOUT_ENABLED: "false",
};

const ctx = {};

describe("a Worker missing its configuration", () => {
  it.each([
    ["DB", { ...complete, DB: undefined }],
    ["BILLING_STRIPE_SECRET_KEY", { ...complete, BILLING_STRIPE_SECRET_KEY: "" }],
    ["STRIPE_BILLING_WEBHOOK_SECRET", { ...complete, STRIPE_BILLING_WEBHOOK_SECRET: undefined }],
    ["BILLING_RETURN_ORIGINS", { ...complete, BILLING_RETURN_ORIGINS: "" }],
    [
      "a return origin that is not an origin",
      { ...complete, BILLING_RETURN_ORIGINS: "https://a.example.test/path" },
    ],
  ])("without %s answers 503 to Stripe and serves no call over the binding", async (_name, env) => {
    const response = await worker.fetch(
      new Request("https://billing.example.test/webhook", { method: "POST", body: "{}" }),
      env,
      ctx,
    );
    expect(response.status).toBe(503);
    expect(serviceDepsFor(env)).toBeNull();
  });
});

describe("a configured Worker", () => {
  it("answers the dev smoke check's unsigned POST /webhook with 400 invalid_signature", async () => {
    const response = await worker.fetch(
      new Request("https://billing.example.test/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      complete,
      ctx,
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ outcome: "invalid_signature" });
  });
});

describe("BILLING_CHECKOUT_ENABLED", () => {
  it.each([
    ["false", false],
    ["", false],
    ["TRUE", false],
    ["1", false],
    [undefined, false],
    ["true", true],
  ])("%s turns checkout on: %s", (value, enabled) => {
    expect(serviceDepsFor({ ...complete, BILLING_CHECKOUT_ENABLED: value })?.checkoutEnabled).toBe(
      enabled,
    );
  });
});

describe("checkout on production without a live-mode key", () => {
  it.each([
    ["sk_test_billing_api", "production", false],
    ["rk_test_billing_api", "production", false],
    [" sk_live_billing_api", "production", false],
    ["﻿sk_live_billing_api", "production", false],
    ["xk_live_billing_api", "production", false],
    ["sk_live", "production", false],
    ["sk_live_billing_api", "production", true],
    ["rk_live_billing_api", "production", true],
    ["sk_test_billing_api", "dev", true],
    ["sk_test_billing_api", undefined, true],
  ])(
    "C1: key %j on OSN_ENV %s with BILLING_CHECKOUT_ENABLED true turns checkout on: %s",
    (key, osnEnv, enabled) => {
      const env: Env = {
        ...complete,
        BILLING_STRIPE_SECRET_KEY: key,
        BILLING_CHECKOUT_ENABLED: "true",
        OSN_ENV: osnEnv,
      };
      expect(serviceDepsFor(env)?.checkoutEnabled).toBe(enabled);
    },
  );
});

describe("a Worker built from a catalogue unlike Cire's", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const usd = createBillingWorker(USD_CATALOGUE);
  const open: Env = { ...complete, BILLING_CHECKOUT_ENABLED: "true" };

  it("refuses a checkout in a currency only Cire's catalogue lists, before Stripe is called", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetch);
    const deps = usd.serviceDepsFor(open);
    if (deps === null) throw new Error("the USD catalogue's Worker served nothing");
    expect(
      await checkout(deps, {
        ref: customerRef("https://id.musubi.example.test", "org_studio"),
        plan: "studio_monthly",
        currency: "AUD",
        successUrl: "https://vendor.cire.example.test/billing/done",
        cancelUrl: "https://vendor.cire.example.test/billing",
      }),
    ).toEqual({ ok: false, error: "currency_refused" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("names its own service in the observability config its logs are built from", async () => {
    const deps = createBillingWorker(USD_CATALOGUE).serviceDepsFor(complete);
    if (deps === null) throw new Error("the USD catalogue's Worker served nothing");
    await deps.run(Effect.void);
    expect(loadConfig).toHaveBeenCalledWith({ serviceName: "billing-worker-usd" });
  });

  it("builds from a catalogue that sells products, with no events queue bound, and serves vendor calls", async () => {
    const studio: BillingCatalogue<typeof USD_CATALOGUE.plans, readonly AnyProduct[]> = {
      ...USD_CATALOGUE,
      purchases: { consumer: "studio", products: (origins) => [usdProduct(origins)] },
    };
    const fetch = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetch);
    const deps = createBillingWorker(studio).serviceDepsFor({
      ...open,
      BILLING_PURCHASE_RETURN_ORIGINS: "https://studio.example.test",
    });
    if (deps === null) throw new Error("a catalogue with products but no queue served nothing");
    expect(deps.purchases).toBeNull();
    expect(
      await checkout(deps, {
        ref: customerRef("https://id.musubi.example.test", "org_studio"),
        plan: "studio_monthly",
        currency: "AUD",
        successUrl: "https://vendor.cire.example.test/billing/done",
        cancelUrl: "https://vendor.cire.example.test/billing",
      }),
    ).toEqual({ ok: false, error: "currency_refused" });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("BILLING_PURCHASE_ENABLED", () => {
  const { serviceDepsFor: selling } = createBillingWorker(SELLING_CATALOGUE);
  const events = fakeQueue<PurchaseMessage>();
  const sellingEnv: Env = {
    ...complete,
    BILLING_EVENTS: events.binding,
    BILLING_PURCHASE_RETURN_ORIGINS: PURCHASE_ORIGIN,
  };

  it.each([
    ["false", false],
    ["", false],
    ["TRUE", false],
    ["1", false],
    [undefined, false],
    ["true", true],
  ])("T1: %s turns purchase on: %s", (value, enabled) => {
    expect(selling({ ...sellingEnv, BILLING_PURCHASE_ENABLED: value })?.purchaseEnabled).toBe(
      enabled,
    );
  });

  it.each([
    ["sk_test_billing_api", "production", false],
    ["rk_test_billing_api", "production", false],
    ["sk_live", "production", false],
    ["sk_live_billing_api", "production", true],
    ["rk_live_billing_api", "production", true],
    ["sk_test_billing_api", "dev", true],
    ["sk_test_billing_api", undefined, true],
  ])(
    "T2: key %j on OSN_ENV %s with BILLING_PURCHASE_ENABLED true turns purchase on: %s",
    (key, osnEnv, enabled) => {
      const env: Env = {
        ...sellingEnv,
        BILLING_STRIPE_SECRET_KEY: key,
        BILLING_PURCHASE_ENABLED: "true",
        OSN_ENV: osnEnv,
      };
      expect(selling(env)?.purchaseEnabled).toBe(enabled);
    },
  );

  it("leaves vendor checkout to its own flag", () => {
    const deps = selling({ ...sellingEnv, BILLING_PURCHASE_ENABLED: "true" });
    expect([deps?.purchaseEnabled, deps?.checkoutEnabled]).toEqual([true, false]);
  });
});

describe("T3: what a Worker sells", () => {
  const { serviceDepsFor: selling } = createBillingWorker(SELLING_CATALOGUE);

  it.each([
    ["no events queue", { BILLING_PURCHASE_RETURN_ORIGINS: PURCHASE_ORIGIN }],
    ["no purchase return origin", { BILLING_EVENTS: fakeQueue<PurchaseMessage>().binding }],
    [
      "a blank purchase return origin list",
      {
        BILLING_EVENTS: fakeQueue<PurchaseMessage>().binding,
        BILLING_PURCHASE_RETURN_ORIGINS: " , ",
      },
    ],
  ])("with %s, sells nothing and still serves the vendor calls", (_label, extra) => {
    const deps = selling({ ...complete, BILLING_PURCHASE_ENABLED: "true", ...extra });
    expect(deps).not.toBeNull();
    expect(deps?.purchases).toBeNull();
  });

  it("with the queue and a return origin, sells the catalogue's products", () => {
    const deps = selling({
      ...complete,
      BILLING_EVENTS: fakeQueue<PurchaseMessage>().binding,
      BILLING_PURCHASE_RETURN_ORIGINS: `${PURCHASE_ORIGIN}, https://host.cire.other.test`,
    });
    expect(deps?.purchases).not.toBeNull();
  });

  it("from a catalogue with no products, sells nothing whatever is bound", () => {
    const deps = serviceDepsFor({
      ...complete,
      BILLING_EVENTS: fakeQueue<PurchaseMessage>().binding,
      BILLING_PURCHASE_RETURN_ORIGINS: PURCHASE_ORIGIN,
    });
    expect(deps?.purchases).toBeNull();
  });
});

describe("products the Worker cannot build", () => {
  const sellingEnv = (origins: string): Env => ({
    ...complete,
    BILLING_CHECKOUT_ENABLED: "true",
    BILLING_EVENTS: fakeQueue<PurchaseMessage>().binding,
    BILLING_PURCHASE_RETURN_ORIGINS: origins,
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("C8: a purchase origin that is not https leaves checkout, status and the webhook working, and purchases off", async () => {
    database.current = await migrated();
    const fetch = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetch);
    const built = createBillingWorker(SELLING_CATALOGUE);
    const env = sellingEnv("http://evil.example");
    const deps = built.serviceDepsFor(env);
    if (deps === null) throw new Error("a bad purchase origin took vendor billing down");
    const ref = customerRef("https://id.musubi.example.test", "org_vendor");
    expect(
      await checkout(deps, {
        ref,
        plan: "vendor_pro_monthly",
        currency: "EUR",
        successUrl: "https://vendor.cire.example.test/billing/done",
        cancelUrl: "https://vendor.cire.example.test/billing",
      }),
    ).toEqual({ ok: false, error: "currency_refused" });
    expect(await status(deps, ref)).toMatchObject({
      ok: true,
      customerRef: ref,
      subscriptions: [],
    });
    expect(await purchaseStatus(deps, { reference: "upg_1" })).toEqual({
      ok: false,
      error: "purchases_off",
    });
    const webhook = await built.handler.fetch(
      new Request("https://billing.example.test/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      env,
      ctx,
    );
    expect(webhook.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("T11: a product naming another consumer than the catalogue's leaves purchases off and vendor billing on", async () => {
    database.current = await migrated();
    const stray: BillingCatalogue<typeof SELLING_CATALOGUE.plans, readonly AnyProduct[]> = {
      ...SELLING_CATALOGUE,
      purchases: {
        consumer: "cire",
        products: (origins) => [...testProducts(origins), usdProduct(origins)],
      },
    };
    const deps = createBillingWorker(stray).serviceDepsFor(sellingEnv(PURCHASE_ORIGIN));
    if (deps === null) throw new Error("a stray product took vendor billing down");
    expect(deps.purchases).toBeNull();
    const ref = customerRef("https://id.musubi.example.test", "org_vendor");
    expect(await status(deps, ref)).toMatchObject({ ok: true, customerRef: ref });
  });
});

describe("T6: scheduled", () => {
  const SCHEDULED = Date.parse("2026-12-10T04:15:00.000Z");
  const controller = { scheduledTime: SCHEDULED, cron: "*/15 * * * *" } as ScheduledController;

  async function run(env: Env) {
    database.current = await migrated();
    await createBillingWorker(SELLING_CATALOGUE).handler.scheduled(controller, env, ctx);
  }

  it("drops one tick on BILLING_TICK, naming the scheduled time, on a Worker that sells", async () => {
    const tick = fakeQueue<TickMessage>();
    await run({
      ...complete,
      BILLING_EVENTS: fakeQueue<PurchaseMessage>().binding,
      BILLING_PURCHASE_RETURN_ORIGINS: PURCHASE_ORIGIN,
      BILLING_TICK: tick.binding,
    });
    expect(tick.sent).toEqual([{ kind: "tick", at: SCHEDULED }]);
  });

  it("drops none on a Worker that sells nothing", async () => {
    const tick = fakeQueue<TickMessage>();
    await run({
      ...complete,
      BILLING_PURCHASE_RETURN_ORIGINS: PURCHASE_ORIGIN,
      BILLING_TICK: tick.binding,
    });
    expect(tick.sent).toEqual([]);
  });

  it("does not fail when the tick send throws", async () => {
    const tick = fakeQueue<TickMessage>();
    tick.fail();
    await expect(
      run({
        ...complete,
        BILLING_EVENTS: fakeQueue<PurchaseMessage>().binding,
        BILLING_PURCHASE_RETURN_ORIGINS: PURCHASE_ORIGIN,
        BILLING_TICK: tick.binding,
      }),
    ).resolves.toBeUndefined();
  });
});

describe("T7: the queue handler", () => {
  const sellingEnv = (): Env => ({
    ...complete,
    BILLING_EVENTS: fakeQueue<PurchaseMessage>().binding,
    BILLING_PURCHASE_RETURN_ORIGINS: PURCHASE_ORIGIN,
  });

  const purchaseStatements = (statements: readonly RecordedStatement[]) =>
    statements.filter((statement) => statement.sql.includes("billing_purchases"));

  it("runs the purchases run once for a tick batch and acks every message", async () => {
    const db = await migrated();
    database.current = db;
    const statements = recordStatements(db);
    const { batch, acked } = messageBatch("billing-tick-dev", [
      { kind: "tick", at: 1 },
      { kind: "tick", at: 2 },
    ]);
    await createBillingWorker(SELLING_CATALOGUE).handler.queue(batch, sellingEnv(), ctx);
    expect(purchaseStatements(statements)).toHaveLength(2);
    expect(acked).toEqual({ all: 1, each: 0, retried: 0 });
  });

  it("runs nothing for a batch with no tick, or on a Worker that sells nothing, and acks both", async () => {
    const db = await migrated();
    database.current = db;
    const statements = recordStatements(db);
    const handler = createBillingWorker(SELLING_CATALOGUE).handler;
    const stray = messageBatch("billing-events-cire-dev", [{ reference: "upg_1", status: "paid" }]);
    await handler.queue(stray.batch, sellingEnv(), ctx);
    const unsold = messageBatch("billing-tick-dev", [{ kind: "tick", at: 1 }]);
    await handler.queue(unsold.batch, complete, ctx);
    const unconfigured = messageBatch("billing-tick-dev", [{ kind: "tick", at: 1 }]);
    await handler.queue(unconfigured.batch, {}, ctx);
    expect(purchaseStatements(statements)).toEqual([]);
    expect([stray.acked.all, unsold.acked.all, unconfigured.acked.all]).toEqual([1, 1, 1]);
  });
});
