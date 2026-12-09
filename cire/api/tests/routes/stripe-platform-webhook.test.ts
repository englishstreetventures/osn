import { describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, weddingUpgradePurchases } from "@cire/db";
import { EmailService, type SendEmailInput } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import { Effect, Layer } from "effect";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { StripeError, type StripeClient } from "../../src/services/stripe";
import { jsonBody } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";

const PLATFORM_SECRET = "whsec_platform";
const CONNECT_SECRET = "whsec_connect";
const nowSeconds = () => Math.floor(Date.now() / 1000);

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface RefundLog {
  calls: { paymentIntentId: string; idempotencyKey: string }[];
  refuse: string | null;
}

function stripeStub(refunds: RefundLog): StripeClient {
  return {
    retrievePrice: () => Effect.succeed({ unitAmountMinor: 4900, currency: "AUD" }),
    createPlatformCheckoutSession: () =>
      Effect.succeed({ id: "cs_1", url: "https://pay.test/cs_1" }),
    retrievePlatformCheckoutSession: () => Effect.succeed({ status: "expired" as const }),
    expirePlatformCheckoutSession: () => Effect.void,
    createPlatformRefund: (input: { paymentIntentId: string; idempotencyKey: string }) => {
      refunds.calls.push({
        paymentIntentId: input.paymentIntentId,
        idempotencyKey: input.idempotencyKey,
      });
      return refunds.refuse === null
        ? Effect.succeed({ id: `re_${refunds.calls.length}` })
        : Effect.fail(new StripeError({ reason: "rejected", status: 400, code: refunds.refuse }));
    },
  } as unknown as StripeClient;
}

function buildApp({
  platformSecret = PLATFORM_SECRET as string | null,
  mail = undefined as { sent: SendEmailInput[]; lookup: Promise<void> } | undefined,
} = {}) {
  const refunds: RefundLog = { calls: [], refuse: null };
  const db = createDb(":memory:");
  seedDb(db);
  const app = createApp(db, {
    webOrigin: "http://localhost:4321",
    allowedOrigins: ["http://localhost:4321"],
    organiserOrigin: "https://host.test",
    stripe: stripeStub(refunds),
    stripePlatformWebhookSecret: platformSecret,
    stripeWebhookSecret: CONNECT_SECRET,
    upgradePrices: { crimson: "price_c" },
    upgradeLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
    ...(mail === undefined
      ? {}
      : {
          organiserEmailLookup: async (ids: readonly string[]) => {
            await mail.lookup;
            return {
              answered: true,
              emails: new Map(ids.map((id) => [id, `${id}@example.test`] as const)),
            };
          },
          emailLayer: Layer.succeed(EmailService, {
            send: (input: SendEmailInput) => Effect.sync(() => void mail.sent.push(input)),
          }),
        }),
  });
  return { app, db, refunds };
}
type App = ReturnType<typeof buildApp>["app"];

function seedPurchase(
  db: ReturnType<typeof createDb>,
  product: (typeof weddingUpgradePurchases.$inferInsert)["entitlement"] = "crimson",
  id = "upg_1",
) {
  const now = new Date();
  const tierProduct = product === "gold" || product === "crimson";
  db.insert(weddingUpgradePurchases)
    .values({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      entitlement: product,
      fromTier: "ivory",
      status: "pending",
      checkoutSessionId: "cs_1",
      priceId: tierProduct ? "price_c" : null,
      priceAmountMinor: tierProduct ? 4900 : null,
      priceCurrency: tierProduct ? "AUD" : null,
      createdByOsnProfileId: "usr_dev_bootstrap_owner",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return id;
}

async function deliver(
  app: App,
  body: Record<string, unknown>,
  {
    secret = PLATFORM_SECRET,
    path = "/api/stripe/platform-webhook",
    waitUntil = undefined as ((promise: Promise<unknown>) => void) | undefined,
  } = {},
): Promise<Response> {
  const text = JSON.stringify(body);
  const at = nowSeconds();
  const request = new Request(`http://localhost${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "stripe-signature": `t=${at},v1=${await hmacHex(secret, `${at}.${text}`)}`,
    },
    body: text,
  });
  if (waitUntil !== undefined) setExecutionCtx(request, { waitUntil });
  return app.fetch(request);
}

const completed = (extra: Record<string, unknown> = {}) => ({
  id: "evt_1",
  type: "checkout.session.completed",
  created: nowSeconds(),
  data: {
    object: {
      id: "cs_1",
      client_reference_id: "upg_1",
      payment_status: "paid",
      amount_total: 4900,
      currency: "aud",
      payment_intent: "pi_1",
    },
  },
  ...extra,
});

const tierOf = (db: ReturnType<typeof createDb>) =>
  db.$client
    .query("SELECT tier, tier_source, tier_granted_by FROM weddings WHERE id = ?")
    .get(BOOTSTRAP_WEDDING_ID);
const IVORY = { tier: "ivory", tier_source: null, tier_granted_by: null };

describe("granting from a verified delivery", () => {
  it("moves the wedding to the tier bought and records the sale", async () => {
    const { app, db } = buildApp();
    seedPurchase(db);

    const res = await deliver(app, completed());
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "granted" });
    expect(tierOf(db)).toEqual({
      tier: "crimson",
      tier_source: "purchase",
      tier_granted_by: "stripe:upg_1",
    });
    expect(db.$client.query("SELECT COUNT(*) AS n FROM platform_sales").get()).toEqual({ n: 1 });
  });

  it("settles a legacy per-module purchase into the tier that replaced it", async () => {
    const { app, db } = buildApp();
    seedPurchase(db, "registry");

    const res = await deliver(app, completed());
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "granted" });
    expect(tierOf(db)).toMatchObject({ tier: "gold" });
  });

  it("refunds a payment whose purchase names no tier", async () => {
    const { app, db, refunds } = buildApp();
    seedPurchase(db, "ai");

    const res = await deliver(app, completed());
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "auto_refunded" });
    expect(refunds.calls).toEqual([
      { paymentIntentId: "pi_1", idempotencyKey: "cire-upgrade-refund-upg_1" },
    ]);
    expect(tierOf(db)).toEqual(IVORY);
    expect(db.$client.query("SELECT COUNT(*) AS n FROM platform_sales").get()).toEqual({ n: 0 });
  });

  it("grants a payment of another amount than the Price, from the purchase's own session", async () => {
    const { app, db } = buildApp();
    seedPurchase(db);
    const event = completed();
    Object.assign(event.data.object as Record<string, unknown>, {
      amount_total: 5390,
      currency: "usd",
    });

    const res = await deliver(app, event);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "granted" });
    expect(tierOf(db)).toMatchObject({ tier: "crimson", tier_granted_by: "stripe:upg_1" });
    expect(db.$client.query("SELECT amount_minor, currency FROM platform_sales").get()).toEqual({
      amount_minor: 5390,
      currency: "USD",
    });
  });

  it("is idempotent across redeliveries", async () => {
    const { app, db } = buildApp();
    seedPurchase(db);

    await deliver(app, completed());
    const second = await deliver(app, completed());
    expect(await jsonBody(second)).toEqual({ received: true, outcome: "replayed" });
    expect(db.$client.query("SELECT COUNT(*) AS n FROM platform_sales").get()).toEqual({ n: 1 });
  });

  it("closes a pending purchase when the session expires", async () => {
    const { app, db } = buildApp();
    seedPurchase(db);

    const res = await deliver(app, {
      ...completed(),
      type: "checkout.session.expired",
    });
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "closed" });
    expect(tierOf(db)).toEqual(IVORY);
    expect(
      db.$client.query("SELECT status FROM wedding_upgrade_purchases WHERE id = 'upg_1'").get(),
    ).toEqual({ status: "expired" });
  });
});

describe("what must never grant", () => {
  it("refuses a delivery signed with the CONNECT endpoint's secret", async () => {
    const { app, db } = buildApp();
    seedPurchase(db);

    const res = await deliver(app, completed(), { secret: CONNECT_SECRET });
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "invalid_signature", reason: "no-match" });
    expect(tierOf(db)).toEqual(IVORY);
  });

  it("grants nothing for an event carrying a connected account", async () => {
    const { app, db } = buildApp();
    seedPurchase(db);

    const res = await deliver(app, completed({ account: "acct_someone" }));
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "not_platform" });
    expect(tierOf(db)).toEqual(IVORY);
  });

  it("grants nothing for a session that names no purchase of ours", async () => {
    const { app, db, refunds } = buildApp();
    seedPurchase(db);

    const res = await deliver(app, {
      id: "evt_x",
      type: "checkout.session.completed",
      created: nowSeconds(),
      data: { object: { id: "cs_other", payment_status: "paid" } },
    });
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });
    expect(tierOf(db)).toEqual(IVORY);
    expect(refunds.calls).toEqual([]);
  });

  it("grants and refunds nothing for a paid session naming our purchase that is not its own", async () => {
    const { app, db, refunds } = buildApp();
    seedPurchase(db);
    const event = completed();
    Object.assign(event.data.object as Record<string, unknown>, {
      id: "cs_payment_link",
      payment_intent: "pi_foreign",
    });

    const res = await deliver(app, event);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });
    expect(tierOf(db)).toEqual(IVORY);
    expect(refunds.calls).toEqual([]);
    expect(db.$client.query("SELECT COUNT(*) AS n FROM platform_sales").get()).toEqual({ n: 0 });
  });

  it("answers 200 and grants nothing for a purchase an operator refunded", async () => {
    const { app, db } = buildApp();
    seedPurchase(db);
    await deliver(app, completed());
    db.$client.exec(
      "UPDATE wedding_upgrade_purchases SET status = 'refunded' WHERE id = 'upg_1';" +
        " UPDATE weddings SET tier = 'ivory', tier_source = 'comp', tier_granted_by = 'script:ops'" +
        ` WHERE id = '${BOOTSTRAP_WEDDING_ID}';`,
    );

    const res = await deliver(app, completed());
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "refunded" });
    expect(tierOf(db)).toEqual({
      tier: "ivory",
      tier_source: "comp",
      tier_granted_by: "script:ops",
    });
  });

  it("grants nothing on an unsigned delivery", async () => {
    const { app, db } = buildApp();
    seedPurchase(db);
    const res = await app.fetch(
      new Request("http://localhost/api/stripe/platform-webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(completed()),
      }),
    );
    expect(res.status).toBe(400);
    expect(tierOf(db)).toEqual(IVORY);
  });

  it("refuses a body past the size bound", async () => {
    const { app } = buildApp();
    const fat = "x".repeat(70 * 1024);
    const res = await app.fetch(
      new Request("http://localhost/api/stripe/platform-webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=deadbeef" },
        body: JSON.stringify({ fat }),
      }),
    );
    expect(res.status).toBe(400);
  });
});

describe("mounting", () => {
  it("does not exist without a signing secret", async () => {
    const { app } = buildApp({ platformSecret: null });
    const res = await deliver(app, completed());
    expect(res.status).toBe(404);
  });

  it("does not exist on a secret of nothing but whitespace, which anyone could sign with", async () => {
    const blank = "   ";
    const { app, db } = buildApp({ platformSecret: blank });
    seedPurchase(db);
    const res = await deliver(app, completed(), { secret: blank });
    expect(res.status).toBe(404);
    expect(tierOf(db)).toEqual(IVORY);
  });

  it("leaves the Connect endpoint alone", async () => {
    const { app, db } = buildApp();
    seedPurchase(db);
    const res = await deliver(app, completed(), {
      secret: CONNECT_SECRET,
      path: "/api/stripe/webhook",
    });
    expect(res.status).toBe(200);
    expect(tierOf(db)).toEqual(IVORY);
  });
});

describe("a payment for a wedding deleted while its checkout was open", () => {
  const deleteWedding = (db: ReturnType<typeof createDb>) =>
    db.$client
      .query("UPDATE weddings SET deleted_at = unixepoch() WHERE id = ?")
      .run(BOOTSTRAP_WEDDING_ID);
  const purchaseRow = (db: ReturnType<typeof createDb>) =>
    db.$client
      .query("SELECT status, refund_id FROM wedding_upgrade_purchases WHERE id = 'upg_1'")
      .get();

  it("is refunded through Stripe, and grants and records no sale", async () => {
    const { app, db, refunds } = buildApp();
    seedPurchase(db);
    deleteWedding(db);

    const res = await deliver(app, completed());

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "auto_refunded" });
    expect(refunds.calls).toEqual([
      { paymentIntentId: "pi_1", idempotencyKey: "cire-upgrade-refund-upg_1" },
    ]);
    expect(purchaseRow(db)).toEqual({ status: "auto_refunded", refund_id: "re_1" });
    expect(tierOf(db)).toEqual(IVORY);
    expect(db.$client.query("SELECT COUNT(*) AS n FROM platform_sales").get()).toEqual({ n: 0 });
  });

  it("answers before the owners are mailed, and mails them through the request's waitUntil", async () => {
    let answerLookup = () => {};
    const lookup = new Promise<void>((resolve) => {
      answerLookup = resolve;
    });
    const sent: SendEmailInput[] = [];
    const { app, db } = buildApp({ mail: { sent, lookup } });
    seedPurchase(db);
    deleteWedding(db);
    const kept: Promise<unknown>[] = [];

    const res = await deliver(app, completed(), { waitUntil: (p) => void kept.push(p) });

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "auto_refunded" });
    expect(kept).toHaveLength(1);
    expect(sent).toEqual([]);
    answerLookup();
    await Promise.all(kept);
    expect(sent.map((m) => [m.template, m.to])).toEqual([
      ["upgrade-refund", "usr_dev_bootstrap_owner@example.test"],
    ]);
    expect(
      db.$client
        .query(
          "SELECT owners_notified_at IS NOT NULL AS told FROM platform_refunds WHERE purchase_id = 'upg_1'",
        )
        .get(),
    ).toEqual({ told: 1 });
  });

  it("acknowledges a refund Stripe refuses, keeping the purchase refunding for the next attempt", async () => {
    const { app, db, refunds } = buildApp();
    seedPurchase(db);
    deleteWedding(db);
    refunds.refuse = "balance_insufficient";

    const res = await deliver(app, completed());
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "refund_failed" });
    expect(purchaseRow(db)).toEqual({ status: "refunding", refund_id: null });

    refunds.refuse = null;
    const again = await deliver(app, completed());
    expect(again.status).toBe(200);
    expect(await jsonBody(again)).toEqual({ received: true, outcome: "auto_refunded" });
    expect(purchaseRow(db)).toEqual({ status: "auto_refunded", refund_id: "re_2" });
    expect(tierOf(db)).toEqual(IVORY);
  });
});

describe("a refund the bank returned", () => {
  const OURS = "upg_0f8fad5b-d9cb-469f-a165-70867728950e";
  const refundFailed = (refundId: string, purchaseId = OURS) => ({
    id: "evt_rf",
    type: "refund.failed",
    created: nowSeconds(),
    data: {
      object: {
        id: refundId,
        object: "refund",
        status: "failed",
        payment_intent: "pi_1",
        metadata: { purchaseId },
      },
    },
  });

  it("marks our refund failed, and leaves a refund that is not ours alone", async () => {
    const { app, db } = buildApp();
    seedPurchase(db, "crimson", OURS);
    db.$client
      .query("UPDATE weddings SET deleted_at = unixepoch() WHERE id = ?")
      .run(BOOTSTRAP_WEDDING_ID);
    const paid = completed();
    (paid.data.object as Record<string, unknown>).client_reference_id = OURS;
    await deliver(app, paid);

    const other = await deliver(app, refundFailed("re_someone_else"));
    expect(await jsonBody(other)).toEqual({ received: true, outcome: "ignored" });

    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await deliver(app, refundFailed("re_1"));
    });
    expect(res?.status).toBe(200);
    expect(await jsonBody(res as Response)).toEqual({ received: true, outcome: "recorded" });
    expect(logs).toContain("pi_1");
    expect(
      db.$client.query("SELECT status FROM wedding_upgrade_purchases WHERE id = ?").get(OURS),
    ).toEqual({ status: "refund_failed" });
  });

  it("reads a failed refund naming a purchase id cire never mints as not ours", async () => {
    const { app } = buildApp();
    for (const purchaseId of ["upg_1", "order_42", `${OURS}x`]) {
      const logs = await captureLogs(async () => {
        const res = await deliver(app, refundFailed("re_x", purchaseId));
        expect(await jsonBody(res), purchaseId).toEqual({ received: true, outcome: "unknown" });
      });
      expect(logs, purchaseId).not.toContain("upgrade refund failed at the bank");
    }
  });

  it("acknowledges a failed refund that names no purchase, or carries no refund at all", async () => {
    const { app } = buildApp();
    const event = refundFailed("re_x");
    (event.data.object as Record<string, unknown>).metadata = {};
    const res = await deliver(app, event);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });

    const bare = await deliver(app, { ...refundFailed("re_x"), data: {} });
    expect(bare.status).toBe(200);
    expect(await jsonBody(bare)).toEqual({ received: true, outcome: "unknown" });

    const { data: _data, ...noData } = refundFailed("re_x");
    const none = await deliver(app, noData);
    expect(none.status).toBe(200);
    expect(await jsonBody(none)).toEqual({ received: true, outcome: "unknown" });
  });

  it("acknowledges an event it does not handle, and touches no purchase", async () => {
    const { app, db } = buildApp();
    seedPurchase(db);
    const res = await deliver(app, { ...refundFailed("re_1"), type: "charge.succeeded" });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true });
    expect(
      db.$client.query("SELECT status FROM wedding_upgrade_purchases WHERE id = 'upg_1'").get(),
    ).toEqual({ status: "pending" });
  });
});
