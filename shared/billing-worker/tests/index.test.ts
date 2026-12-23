import { defineProduct, type AnyProduct } from "@shared/billing";
import { createDrizzleClient, type Db } from "@shared/db-utils";
import { loadConfig } from "@shared/observability/config";
import { Temporal } from "@shared/temporal";
import { sql } from "drizzle-orm";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createWorkerBilling } from "../src/billing";
import type { BillingCatalogue } from "../src/catalogue";
import { billingPurchases, billingWebhookEvents } from "../src/db/schema";
import { createBillingWorker, type Env } from "../src/index";
import { metricCronStep } from "../src/metrics";
import type { PurchaseMessage, TickMessage } from "../src/purchase-queue";
import { customerRef } from "../src/refs";
import { checkout, purchaseStatus, status } from "../src/service";
import {
  CONSUMER,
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
import { eventBody, signedDelivery } from "./support/stripe";

const database = vi.hoisted(() => ({ current: undefined as Db | undefined }));

const logs = vi.hoisted(
  () =>
    [] as {
      readonly level: string;
      readonly message: string;
      readonly annotations: Readonly<Record<string, unknown>>;
    }[],
);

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

vi.mock("../src/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/runtime")>();
  const { Effect: E, Logger, References } = await import("effect");
  const capture = Logger.layer([
    Logger.make(({ logLevel, message, fiber }) => {
      logs.push({
        level: logLevel,
        message: String(Array.isArray(message) ? message[0] : message),
        annotations: { ...fiber.getRef(References.CurrentLogAnnotations) },
      });
    }),
  ]);
  return {
    ...actual,
    makeRunBilling: (serviceName: string) => {
      const run = actual.makeRunBilling(serviceName);
      return <A, Err>(effect: Effect.Effect<A, Err>) => run(effect.pipe(E.provide(capture)));
    },
  };
});

vi.mock("../src/billing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/billing")>();
  return { ...actual, createWorkerBilling: vi.fn(actual.createWorkerBilling) };
});

vi.mock("../src/metrics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/metrics")>();
  return { ...actual, metricCronStep: vi.fn(actual.metricCronStep) };
});

afterEach(() => {
  database.current = undefined;
  logs.length = 0;
  vi.mocked(createWorkerBilling).mockClear();
  vi.mocked(metricCronStep).mockClear();
});

const loggedLine = (level: string, message: string) =>
  vi.waitFor(() => expect(logs).toContainEqual(expect.objectContaining({ level, message })));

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
  OSN_ENV: "dev",
};

const ctx = {};

const sale = (): Env => ({
  BILLING_EVENTS: fakeQueue<PurchaseMessage>().binding,
  BILLING_TICK: fakeQueue<TickMessage>().binding,
  BILLING_PURCHASE_RETURN_ORIGINS: PURCHASE_ORIGIN,
});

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
    ["sk_test_billing_api", "local", true],
    ["sk_test_billing_api", undefined, false],
    ["sk_test_billing_api", "", false],
    ["sk_test_billing_api", "prod", false],
    ["sk_test_billing_api", "Production", false],
    ["sk_test_billing_api", "staging", false],
    ["sk_live_billing_api", undefined, true],
  ])(
    "C1: key %j on OSN_ENV %j with BILLING_CHECKOUT_ENABLED true turns checkout on: %s",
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
  const sellingEnv: Env = { ...complete, ...sale() };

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
    ["sk_test_billing_api", "local", true],
    ["sk_test_billing_api", undefined, false],
    ["sk_test_billing_api", "prod", false],
    ["sk_test_billing_api", "Production", false],
    ["sk_test_billing_api", "staging", false],
    ["sk_live_billing_api", undefined, true],
  ])(
    "T2: key %j on OSN_ENV %j with BILLING_PURCHASE_ENABLED true turns purchase on: %s",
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

  it("logs at error why it left purchase off", async () => {
    const deps = selling({
      ...sellingEnv,
      BILLING_PURCHASE_ENABLED: "true",
      OSN_ENV: "production",
    });
    expect(deps?.purchaseEnabled).toBe(false);
    await loggedLine(
      "Error",
      "billing_api: purchase left off: no live-mode Stripe key outside dev and local",
    );
  });

  it("leaves vendor checkout to its own flag", () => {
    const deps = selling({ ...sellingEnv, BILLING_PURCHASE_ENABLED: "true" });
    expect([deps?.purchaseEnabled, deps?.checkoutEnabled]).toEqual([true, false]);
  });
});

describe("T3: what a Worker sells", () => {
  const { serviceDepsFor: selling } = createBillingWorker(SELLING_CATALOGUE);

  it.each([
    [
      "no events queue",
      { ...sale(), BILLING_EVENTS: undefined },
      { events: false, tick: true, returnOrigins: 1 },
    ],
    [
      "no tick queue",
      { ...sale(), BILLING_TICK: undefined },
      { events: true, tick: false, returnOrigins: 1 },
    ],
    [
      "no purchase return origin",
      { ...sale(), BILLING_PURCHASE_RETURN_ORIGINS: undefined },
      { events: true, tick: true, returnOrigins: 0 },
    ],
    [
      "a blank purchase return origin list",
      { ...sale(), BILLING_PURCHASE_RETURN_ORIGINS: " , " },
      { events: true, tick: true, returnOrigins: 0 },
    ],
  ])(
    "with %s, sells nothing, still serves the vendor calls, and logs why at info",
    async (_label, extra, annotations) => {
      const deps = selling({ ...complete, BILLING_PURCHASE_ENABLED: "true", ...extra });
      expect(deps).not.toBeNull();
      expect(deps?.purchases).toBeNull();
      await vi.waitFor(() =>
        expect(logs).toContainEqual({
          level: "Info",
          message: "billing_api: purchases off; selling nothing",
          annotations,
        }),
      );
    },
  );

  it("with both queues and a return origin, sells the catalogue's products", () => {
    const deps = selling({
      ...complete,
      ...sale(),
      BILLING_PURCHASE_RETURN_ORIGINS: `${PURCHASE_ORIGIN}, https://host.cire.other.test`,
    });
    expect(deps?.purchases).not.toBeNull();
  });

  it("from a catalogue with no products, sells nothing whatever is bound", () => {
    const deps = serviceDepsFor({ ...complete, ...sale() });
    expect(deps?.purchases).toBeNull();
  });
});

describe("products the Worker cannot build", () => {
  const sellingEnv = (origins: string): Env => ({
    ...complete,
    ...sale(),
    BILLING_CHECKOUT_ENABLED: "true",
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
    await loggedLine("Error", "billing_api: products refused; selling nothing");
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
    await loggedLine("Error", "billing_api: products refused; selling nothing");
  });

  it("builds again without products when billing refuses them, so vendor calls still work and purchases answer purchases_off", async () => {
    database.current = await migrated();
    const clashing: BillingCatalogue<typeof SELLING_CATALOGUE.plans, readonly AnyProduct[]> = {
      ...SELLING_CATALOGUE,
      purchases: {
        consumer: CONSUMER,
        products: (origins) => [
          defineProduct({
            kind: "one_time",
            id: "wedding_silver",
            name: "Silver",
            consumer: CONSUMER,
            lookupKey: "vendor_pro_monthly_v1",
            price: { currency: "AUD", amount: 4900, taxBehavior: "inclusive" },
            returnOrigins: origins,
            tax: { automatic: true },
            paymentMethods: ["card"],
          }),
        ],
      },
    };
    const deps = createBillingWorker(clashing).serviceDepsFor(sellingEnv(PURCHASE_ORIGIN));
    if (deps === null) throw new Error("a product billing refused took vendor billing down");
    expect(vi.mocked(createWorkerBilling).mock.calls.map(([, config]) => config.purchases)).toEqual(
      [expect.objectContaining({ products: expect.any(Array) }), undefined],
    );
    expect(deps.purchases).toBeNull();
    const ref = customerRef("https://id.musubi.example.test", "org_vendor");
    expect(await status(deps, ref)).toMatchObject({ ok: true, customerRef: ref });
    expect(await purchaseStatus(deps, { reference: "upg_1" })).toEqual({
      ok: false,
      error: "purchases_off",
    });
    await loggedLine("Error", "billing_api: products refused; selling nothing");
  });
});

describe("the purchase timings a Worker builds with", () => {
  it("fall due a minute before the next 15-minute tick, so a run never waits a second tick", () => {
    const deps = createBillingWorker(SELLING_CATALOGUE).serviceDepsFor({ ...complete, ...sale() });
    expect(deps?.purchases).not.toBeNull();
    expect(vi.mocked(createWorkerBilling).mock.calls.map(([, , overrides]) => overrides)).toEqual([
      {
        tuning: {
          resendEarlyGapMs: 14 * 60_000,
          openCheckRetryMs: 59 * 60_000,
          refundRetryMs: 59 * 60_000,
          resendLateGapMs: 359 * 60_000,
        },
      },
    ]);
  });
});

describe("purchase events on a Worker that sells nothing", () => {
  const unsold: Env = { ...complete, ...sale(), BILLING_EVENTS: undefined };

  const refunded = (paymentIntent: string) =>
    signedDelivery(
      eventBody({
        id: `evt_${paymentIntent}`,
        type: "charge.refunded",
        object: {
          id: `ch_${paymentIntent}`,
          object: "charge",
          payment_intent: paymentIntent,
          amount_refunded: 7900,
        },
      }),
      Temporal.Now.instant(),
    );

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function withCompletedPurchase() {
    const db = await migrated();
    database.current = db;
    const now = Temporal.Now.instant();
    await db.insert(billingPurchases).values({
      id: "bpur_completed",
      consumer: CONSUMER,
      reference: "upg_completed",
      productId: "wedding_gold",
      currency: "AUD",
      priceId: "price_wedding_gold",
      returnHash: "0000000000000000",
      automaticTax: true,
      status: "completed",
      acknowledgedStatus: "paid",
      providerSessionId: "cs_completed",
      providerPaymentIntentId: "pi_completed",
      amountTotal: 7900,
      amountTax: 718,
      expiresAt: now,
      statusChangedAt: now,
      createdAt: now,
    });
    const fetch = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetch);
    return { db, fetch };
  }

  it("answer a refund of a stored purchase with a 500 and claim nothing, so Stripe sends it again", async () => {
    const { db, fetch } = await withCompletedPurchase();
    const { handler, serviceDepsFor: deps } = createBillingWorker(SELLING_CATALOGUE);
    expect(deps(unsold)?.purchases).toBeNull();
    const response = await handler.fetch(await refunded("pi_completed"), unsold, ctx);
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ outcome: "selling_off" });
    expect(await db.select().from(billingWebhookEvents)).toEqual([]);
    expect((await db.select().from(billingPurchases)).map((row) => row.status)).toEqual([
      "completed",
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("answer a refund no stored purchase holds with 200 ignored, after one read and no Stripe call", async () => {
    const { db, fetch } = await withCompletedPurchase();
    const statements = recordStatements(db);
    const response = await createBillingWorker(SELLING_CATALOGUE).handler.fetch(
      await refunded("pi_vendor_invoice"),
      unsold,
      ctx,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ outcome: "ignored" });
    expect(statements.filter((statement) => statement.sql.includes("billing_purchases"))).toEqual([
      expect.objectContaining({ params: expect.arrayContaining(["pi_vendor_invoice"]) }),
    ]);
    expect(await db.select().from(billingWebhookEvents)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("T6: scheduled", () => {
  const SCHEDULED = Temporal.Instant.from("2026-12-10T04:15:00.000Z").epochMilliseconds;
  const controller = { scheduledTime: SCHEDULED, cron: "*/15 * * * *" } as ScheduledController;

  async function run(env: Env) {
    database.current = await migrated();
    await createBillingWorker(SELLING_CATALOGUE).handler.scheduled(controller, env, ctx);
  }

  const tickSteps = () => vi.mocked(metricCronStep).mock.calls.filter(([step]) => step === "tick");

  it("drops one tick on BILLING_TICK, naming the scheduled time, on a Worker that sells", async () => {
    const tick = fakeQueue<TickMessage>();
    await run({ ...complete, ...sale(), BILLING_TICK: tick.binding });
    expect(tick.sent).toEqual([{ kind: "tick", at: SCHEDULED }]);
    expect(tickSteps()).toEqual([["tick", "ok"]]);
  });

  it("drops none on a Worker that sells nothing", async () => {
    const tick = fakeQueue<TickMessage>();
    await run({ ...complete, ...sale(), BILLING_EVENTS: undefined, BILLING_TICK: tick.binding });
    expect(tick.sent).toEqual([]);
    expect(tickSteps()).toEqual([]);
  });

  it("counts no tick step on a Worker with its events queue and no tick queue", async () => {
    await run({ ...complete, ...sale(), BILLING_TICK: undefined });
    expect(tickSteps()).toEqual([]);
    expect(vi.mocked(metricCronStep).mock.calls.map(([step]) => step)).toEqual([
      "reconcile",
      "sweep",
      "prune",
    ]);
  });

  it("does not fail when the tick send throws", async () => {
    const tick = fakeQueue<TickMessage>();
    tick.fail();
    await expect(
      run({ ...complete, ...sale(), BILLING_TICK: tick.binding }),
    ).resolves.toBeUndefined();
    expect(tickSteps()).toEqual([["tick", "error"]]);
  });
});

describe("T7: the queue handler", () => {
  const sellingEnv = (): Env => ({ ...complete, ...sale() });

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
