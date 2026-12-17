import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, weddingHosts } from "@cire/db";
import { EmailService, type SendEmailInput } from "@shared/email";
import { createRateLimiter, type RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Layer } from "effect";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { BillingBinding } from "../../src/services/billing";
import type { StripeClient } from "../../src/services/stripe";
import type { Tier } from "../../src/services/tiers";
import { appRequest, jsonBody, recordStatements, setTier } from "../test-helpers";
import { fakeBillingBinding } from "../test-helpers/billing-binding";
import { captureLogs } from "../test-helpers/capture-logs";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const POLLER = "usr_poller";
const STRANGER = "usr_stranger";

const NOW_S = Math.floor(Date.now() / 1000);

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

type ProductsAnswer = Awaited<ReturnType<BillingBinding["products"]>>;
type PurchaseAnswer = Awaited<ReturnType<BillingBinding["purchase"]>>;

const OFFERS: ProductsAnswer = {
  ok: true,
  products: [
    { productId: "wedding_gold", name: "Gold", currency: "AUD", unitAmount: 7900, available: true },
    {
      productId: "wedding_crimson",
      name: "Crimson",
      currency: "AUD",
      unitAmount: 14_900,
      available: true,
    },
    {
      productId: "wedding_crimson_from_gold",
      name: "Crimson, from Gold",
      currency: "AUD",
      unitAmount: 7000,
      available: true,
    },
  ],
};

function billing(
  over: {
    readonly products?: ProductsAnswer;
    readonly purchase?: PurchaseAnswer[];
    readonly purchaseStatus?: BillingBinding["purchaseStatus"];
    readonly completePurchase?: BillingBinding["completePurchase"];
    readonly acknowledgePurchase?: BillingBinding["acknowledgePurchase"];
  } = {},
) {
  let minted = 0;
  const scripted = [...(over.purchase ?? [])];
  const methods: Partial<BillingBinding> = {
    products: async () => over.products ?? OFFERS,
    purchase: async () => {
      const next = scripted.shift();
      if (next !== undefined) return next;
      minted += 1;
      return {
        ok: true,
        sessionId: `cs_${minted}`,
        url: `https://checkout.stripe.com/c/pay/cs_${minted}`,
        reused: false,
        expiresAt: Date.now() + 60_000,
      };
    },
  };
  if (over.purchaseStatus) methods.purchaseStatus = over.purchaseStatus;
  if (over.completePurchase) methods.completePurchase = over.completePurchase;
  if (over.acknowledgePurchase) methods.acknowledgePurchase = over.acknowledgePurchase;
  return fakeBillingBinding(methods);
}

const PLATFORM_SECRET = "whsec_upgrade_test_platform";

const stripeStub = {
  retrievePrice: () => Effect.succeed({ unitAmountMinor: 0, currency: "AUD" }),
} as unknown as StripeClient;

function buildApp({
  binding = billing().binding as BillingBinding | null,
  tier = "ivory",
  selling = true as boolean | null,
  stripe = null,
  platformSecret = null,
  connectSecret = null,
  deployed,
  limiter = createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
  pollLimiter = createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }) as
    | RateLimiterBackend
    | "default",
  mail,
}: {
  binding?: BillingBinding | null;
  tier?: Tier;
  selling?: boolean | null;
  stripe?: StripeClient | null;
  platformSecret?: string | null;
  connectSecret?: string | null;
  deployed?: boolean;
  limiter?: RateLimiterBackend;
  pollLimiter?: RateLimiterBackend | "default";
  mail?: SendEmailInput[];
} = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  const now = new Date();
  for (const [id, profile] of [
    ["whost_editor", EDITOR],
    ["whost_poller", POLLER],
  ] as const) {
    db.insert(weddingHosts)
      .values({
        id,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: profile,
        addedByOsnProfileId: OWNER,
        role: "editor",
        createdAt: now,
      })
      .run();
  }
  setTier(db, BOOTSTRAP_WEDDING_ID, tier);
  const options: Parameters<typeof createApp>[1] = {
    osnTestKey: auth.key,
    organiserOrigin: "https://host.test",
    stripe,
    stripePlatformWebhookSecret: platformSecret,
    stripeWebhookSecret: connectSecret,
    requireDistinctStripeSecrets: deployed,
    upgradeLimiter: limiter,
  };
  if (binding !== null) options.billingBinding = binding;
  if (selling !== null) options.weddingUpgradesEnabled = selling;
  if (pollLimiter !== "default") options.upgradePollLimiter = pollLimiter;
  if (mail !== undefined) {
    options.organiserEmailLookup = async (ids) => ({
      answered: true,
      emails: new Map(ids.map((id) => [id, `${id}@example.test`] as const)),
    });
    options.emailLayer = Layer.succeed(EmailService, {
      send: (input: SendEmailInput) => Effect.sync(() => void mail.push(input)),
    });
  }
  return { app: createApp(db, options), db };
}
type App = ReturnType<typeof buildApp>["app"];

const base = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/upgrade`;

async function get(app: App, path: string, profileId?: string): Promise<Response> {
  const headers: Record<string, string> = {};
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, { method: "GET", headers });
}

async function startSession(
  app: App,
  profileId: string | undefined,
  body: Record<string, unknown>,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, `${base}/session`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

const platformWebhook = (app: App) =>
  appRequest(app, "/api/stripe/platform-webhook", { method: "POST", body: "{}" });

const purchaseInputs = (calls: ReturnType<typeof fakeBillingBinding>["calls"]) =>
  calls.flatMap((c) => (c.method === "purchase" ? [c.input] : []));

describe("who may start a purchase", () => {
  it("lets the owner", async () => {
    const { app } = buildApp();
    const res = await startSession(app, OWNER, { tier: "gold" });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toMatchObject({
      url: "https://checkout.stripe.com/c/pay/cs_1",
      reused: false,
    });
  });

  it("refuses an editor: naming a card is not ordinary help", async () => {
    const fake = billing();
    const { app } = buildApp({ binding: fake.binding });
    expect((await startSession(app, EDITOR, { tier: "gold" })).status).toBe(403);
    expect(fake.calls).toEqual([]);
  });

  it("refuses a stranger and an unauthenticated caller", async () => {
    const { app } = buildApp();
    expect((await startSession(app, STRANGER, { tier: "gold" })).status).toBe(403);
    expect((await startSession(app, undefined, { tier: "gold" })).status).toBe(401);
  });

  it("lets an editor READ the catalogue", async () => {
    const { app } = buildApp();
    const res = await get(app, `${base}/catalogue`, EDITOR);
    expect(res.status).toBe(200);
  });

  it("refuses the catalogue to a stranger and an unauthenticated caller, asking the Worker nothing", async () => {
    const fake = billing();
    const { app } = buildApp({ binding: fake.binding });
    expect((await get(app, `${base}/catalogue`, STRANGER)).status).toBe(403);
    expect((await get(app, `${base}/catalogue`)).status).toBe(401);
    expect(fake.calls).toEqual([]);
  });
});

describe("what may be bought", () => {
  it("404s anything that is not a paid tier", async () => {
    const { app } = buildApp();
    for (const tier of ["ivory", "vendors", "registry", "capacity_500", "platinum"]) {
      const res = await startSession(app, OWNER, { tier });
      expect(res.status, tier).toBe(404);
      expect(await jsonBody(res)).toEqual({ error: "not_purchasable" });
    }
  });

  it("404s the legacy request shape, which names an entitlement and no tier", async () => {
    const { app } = buildApp();
    expect((await startSession(app, OWNER, { entitlement: "vendors" })).status).toBe(404);
  });

  it("404s a non-string tier rather than trusting the body", async () => {
    const { app } = buildApp();
    expect((await startSession(app, OWNER, { tier: { toString: "gold" } })).status).toBe(404);
    expect((await startSession(app, OWNER, { tier: null })).status).toBe(404);
  });

  it("404s a body whose module is not a short string, and opens no checkout", async () => {
    const fake = billing();
    const { app } = buildApp({ binding: fake.binding });
    for (const module of [42, ["budget"], { name: "budget" }, "m".repeat(33)]) {
      const res = await startSession(app, OWNER, { tier: "gold", module });
      expect(res.status, JSON.stringify(module)).toBe(404);
      expect(await jsonBody(res)).toEqual({ error: "not_purchasable" });
    }
    expect(purchaseInputs(fake.calls)).toEqual([]);
  });

  it("404s a body that is not JSON", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, `${base}/session`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign(OWNER)}`,
      },
      body: "{tier: gold",
    });
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "not_purchasable" });
  });

  it("409s a tier the wedding already holds, or one below it", async () => {
    for (const [held, buying] of [
      ["gold", "gold"],
      ["crimson", "gold"],
      ["crimson", "crimson"],
    ] as const) {
      const { app } = buildApp({ tier: held });
      const res = await startSession(app, OWNER, { tier: buying });
      expect(res.status, `${held} buying ${buying}`).toBe(409);
      expect(await jsonBody(res)).toEqual({ error: "already_held" });
    }
  });

  it("404s with WEDDING_UPGRADES_ENABLED off or unset, and lists nothing", async () => {
    for (const selling of [false, null]) {
      const fake = billing();
      const { app } = buildApp({ binding: fake.binding, selling });
      const res = await startSession(app, OWNER, { tier: "gold" });
      expect(res.status, String(selling)).toBe(404);
      expect(await jsonBody(res)).toEqual({ error: "not_purchasable" });
      expect(await jsonBody(await get(app, `${base}/catalogue`, OWNER))).toEqual({
        tier: "ivory",
        upgrades: [],
      });
      expect(fake.calls, String(selling)).toEqual([]);
    }
  });

  it("502s when the Worker cannot open a page", async () => {
    const { app } = buildApp({
      binding: billing({ purchase: [{ ok: false, error: "unavailable" }] }).binding,
    });
    const res = await startSession(app, OWNER, { tier: "gold" });
    expect(res.status).toBe(502);
    expect(await jsonBody(res)).toEqual({ error: "payment_provider_unavailable" });
  });
});

describe("where Stripe sends the organiser back", () => {
  it("names the module they asked to return to, and the purchase to poll", async () => {
    const fake = billing();
    const { app } = buildApp({ binding: fake.binding });
    const res = await startSession(app, OWNER, { tier: "gold", module: "budget" });
    const { purchaseId } = (await jsonBody(res)) as { purchaseId: string };
    const [sent] = purchaseInputs(fake.calls);
    const success = new URL(sent!.successUrl);
    expect(success.origin).toBe("https://host.test");
    expect(Object.fromEntries(success.searchParams)).toEqual({
      w: BOOTSTRAP_WEDDING_ID,
      m: "budget",
      upgrade: purchaseId,
    });
    expect(Object.fromEntries(new URL(sent!.cancelUrl).searchParams)).toEqual({
      w: BOOTSTRAP_WEDDING_ID,
      m: "budget",
    });
  });

  it("lands on Overview when no module, or one it does not know, is named", async () => {
    for (const body of [{ tier: "gold" }, { tier: "gold", module: "https://evil.example/" }]) {
      const fake = billing();
      const { app } = buildApp({ binding: fake.binding });
      await startSession(app, OWNER, body);
      expect(
        purchaseInputs(fake.calls).map((c) => new URL(c.successUrl).searchParams.get("m")),
      ).toEqual(["overview"]);
    }
  });
});

describe("the catalogue", () => {
  it("offers an Ivory wedding both tiers at the Worker's prices, and names the tier it is on", async () => {
    const { app } = buildApp();
    const res = await get(app, `${base}/catalogue`, OWNER);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({
      tier: "ivory",
      upgrades: [
        {
          tier: "gold",
          fromTier: "ivory",
          title: "Gold",
          blurb: "Your budget, checklist, gift registry and seating chart, for up to 500 guests.",
          amountMinor: 7900,
          currency: "AUD",
        },
        {
          tier: "crimson",
          fromTier: "ivory",
          title: "Crimson",
          blurb:
            "Everything in Gold, plus vendors and premium invite designs, for up to 1,000 guests.",
          amountMinor: 14_900,
          currency: "AUD",
        },
      ],
    });
  });

  it("502s when the Worker cannot be reached", async () => {
    const { app } = buildApp({
      binding: billing({ products: { ok: false, error: "unavailable" } }).binding,
    });
    const res = await get(app, `${base}/catalogue`, OWNER);
    expect(res.status).toBe(502);
    expect(await jsonBody(res)).toEqual({ error: "payment_provider_unavailable" });
  });
});

describe("polling a purchase", () => {
  it("reports its status and tier to a member", async () => {
    const { app } = buildApp();
    const started = (await jsonBody(await startSession(app, OWNER, { tier: "gold" }))) as {
      purchaseId: string;
    };
    const res = await get(app, `${base}/purchases/${started.purchaseId}`, EDITOR);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ purchase: { status: "pending", tier: "gold" } });
  });

  it("404s a purchase id that is not this wedding's", async () => {
    const { app } = buildApp();
    expect((await get(app, `${base}/purchases/upg_nope`, OWNER)).status).toBe(404);
  });

  it("refuses a stranger and an unauthenticated caller before any settle", async () => {
    const fake = billing();
    const { app } = buildApp({ binding: fake.binding });
    const started = (await jsonBody(await startSession(app, OWNER, { tier: "gold" }))) as {
      purchaseId: string;
    };
    const before = fake.calls.length;
    expect((await get(app, `${base}/purchases/${started.purchaseId}`, STRANGER)).status).toBe(403);
    expect((await get(app, `${base}/purchases/${started.purchaseId}`)).status).toBe(401);
    expect(fake.calls.slice(before)).toEqual([]);
  });

  it("29. has its own limiter, 30 a minute by default, which leaves the start's alone", async () => {
    const { app } = buildApp({
      limiter: createRateLimiter({ maxRequests: 2, windowMs: 60_000 }),
      pollLimiter: "default",
    });
    const statuses: number[] = [];
    for (let poll = 0; poll < 31; poll += 1) {
      statuses.push((await get(app, `${base}/purchases/upg_nope`, POLLER)).status);
    }
    expect(statuses.slice(0, 30).every((status) => status === 404)).toBe(true);
    expect(statuses[30]).toBe(429);
    expect((await get(app, `${base}/catalogue`, POLLER)).status).toBe(200);
  });

  it("29. eight polls of a return leave the start's limiter untouched", async () => {
    const { app } = buildApp({
      limiter: createRateLimiter({ maxRequests: 2, windowMs: 60_000 }),
    });
    for (let poll = 0; poll < 8; poll += 1) {
      expect((await get(app, `${base}/purchases/upg_nope`, OWNER)).status).toBe(404);
    }
    expect((await get(app, `${base}/catalogue`, OWNER)).status).toBe(200);
    expect((await startSession(app, OWNER, { tier: "gold" })).status).toBe(200);
  });
});

describe("where the routes mount", () => {
  it("30. has no upgrade routes without BILLING, even with Stripe and a platform secret", async () => {
    const { app } = buildApp({
      binding: null,
      stripe: stripeStub,
      platformSecret: PLATFORM_SECRET,
    });
    for (const res of [
      await get(app, `${base}/catalogue`, OWNER),
      await startSession(app, OWNER, { tier: "gold" }),
      await get(app, `${base}/purchases/upg_any`, OWNER),
    ]) {
      expect(res.status).toBe(404);
      expect(await jsonBody(res)).toEqual({ error: "Not found" });
    }
    expect((await platformWebhook(app)).status).toBe(400);
  });

  it("31. mounts the upgrade routes on BILLING alone, with no platform webhook", async () => {
    const { app } = buildApp();
    expect((await get(app, `${base}/catalogue`, OWNER)).status).toBe(200);
    expect((await platformWebhook(app)).status).toBe(404);
  });

  it("mounts no platform webhook with Stripe but no platform secret, or a blank one", async () => {
    for (const platformSecret of [null, "   "]) {
      const { app } = buildApp({ stripe: stripeStub, platformSecret });
      expect((await platformWebhook(app)).status, String(platformSecret)).toBe(404);
    }
  });
});

describe("where one value signs for both webhooks", () => {
  const SAME = "whsec_one_value_for_both";
  const ERROR =
    "platform webhook not mounted: STRIPE_PLATFORM_WEBHOOK_SECRET is the same value as STRIPE_WEBHOOK_SECRET";

  it("mounts no platform webhook on a deployed tier, and says why once, naming no value", async () => {
    let app!: App;
    const logs = await captureLogs(() => {
      app = buildApp({
        stripe: stripeStub,
        platformSecret: SAME,
        connectSecret: ` ${SAME} `,
        deployed: true,
      }).app;
    });
    expect(logs.split(ERROR).length - 1).toBe(1);
    expect(logs).toContain("each Stripe endpoint signs with its own secret");
    expect(logs).not.toContain(SAME);
    expect((await platformWebhook(app)).status).toBe(404);
    expect((await get(app, `${base}/catalogue`, OWNER)).status).toBe(200);
  });

  it("mounts the platform webhook with two values on a deployed tier, and with one value locally", async () => {
    for (const opts of [
      { connectSecret: "whsec_connect_endpoint", deployed: true },
      { connectSecret: PLATFORM_SECRET },
    ]) {
      let app!: App;
      const logs = await captureLogs(() => {
        app = buildApp({ stripe: stripeStub, platformSecret: PLATFORM_SECRET, ...opts }).app;
      });
      expect(logs, JSON.stringify(opts)).not.toContain(ERROR);
      expect((await platformWebhook(app)).status, JSON.stringify(opts)).toBe(400);
    }
  });

  it("reads two missing secrets as missing, not as one value", async () => {
    let app!: App;
    const logs = await captureLogs(() => {
      app = buildApp({
        stripe: stripeStub,
        platformSecret: null,
        connectSecret: "  ",
        deployed: true,
      }).app;
    });
    expect(logs).not.toContain(ERROR);
    expect((await platformWebhook(app)).status).toBe(404);
  });
});

describe("32. what one request may cost on Workers Free", () => {
  const STATEMENTS = 50;
  const WORKER_CALLS = 32;

  const seedOpen = (db: ReturnType<typeof buildApp>["db"]) => {
    db.$client
      .query(
        `INSERT INTO wedding_upgrade_purchases
           (id, wedding_id, entitlement, from_tier, status, checkout_session_id,
            price_amount_minor, price_currency, created_by_osn_profile_id, created_at, updated_at,
            billing_shape)
         VALUES ('upg_open', ?, 'gold', 'ivory', 'pending', 'cs_open', 7900, 'AUD', ?, ?, ?,
           'billing_worker')`,
      )
      .run(BOOTSTRAP_WEDDING_ID, OWNER, NOW_S - 600, NOW_S - 600);
    db.$client.exec(
      "CREATE TRIGGER upg_no_grant BEFORE UPDATE ON wedding_upgrade_purchases WHEN NEW.status = 'succeeded' BEGIN SELECT RAISE(IGNORE); END",
    );
  };

  const paid: BillingBinding["purchaseStatus"] = async ({ reference }) => ({
    ok: true,
    reference,
    productId: "wedding_gold",
    status: "paid",
    acknowledgedStatus: null,
    currency: "AUD",
    amountTotal: 7900,
    amountTax: null,
    amountRefundedByPerson: 0,
    expiresAt: Date.now(),
  });

  it("starts within both limits where a settle lands nothing and the page is replaced", async () => {
    const fake = billing({
      purchase: [{ ok: false, error: "reference_used" }],
      purchaseStatus: paid,
    });
    const { app, db } = buildApp({ binding: fake.binding });
    seedOpen(db);
    const statements = recordStatements(db);

    const res = await startSession(app, OWNER, { tier: "gold" });
    const { purchaseId } = (await jsonBody(res)) as { purchaseId: string };

    expect(res.status).toBe(200);
    expect(purchaseInputs(fake.calls).map((c) => [c.reference, c.replaces])).toEqual([
      ["upg_open", undefined],
      [purchaseId, "upg_open"],
    ]);
    expect(statements.length).toBeLessThanOrEqual(STATEMENTS);
    expect(fake.calls.length).toBeLessThanOrEqual(WORKER_CALLS);
    expect({ statements: statements.length, workerCalls: fake.calls.length }).toEqual({
      statements: 17,
      workerCalls: 6,
    });
  });

  it("polls within both limits where the settle lands nothing", async () => {
    const fake = billing({ purchaseStatus: paid });
    const { app, db } = buildApp({ binding: fake.binding });
    seedOpen(db);
    const statements = recordStatements(db);

    const res = await get(app, `${base}/purchases/upg_open`, OWNER);

    expect(await jsonBody(res)).toEqual({ purchase: { status: "pending", tier: "gold" } });
    expect(statements.length).toBeLessThanOrEqual(STATEMENTS);
    expect(fake.calls.length).toBeLessThanOrEqual(WORKER_CALLS);
    expect({ statements: statements.length, workerCalls: fake.calls.length }).toEqual({
      statements: 14,
      workerCalls: 3,
    });
  });

  const refundedAlready = (db: ReturnType<typeof buildApp>["db"]) =>
    db.$client
      .query(
        `INSERT INTO platform_refunds
           (id, purchase_id, entitlement, amount_minor, currency, reason, status,
            created_at, updated_at, billing_shape)
         VALUES ('rfd_open', 'upg_open', 'gold', 7900, 'AUD', 'already_held', 'auto_refunded',
           ?, ?, 'billing_worker')`,
      )
      .run(NOW_S - 600, NOW_S - 600);

  const refunded: BillingBinding["purchaseStatus"] = async (input) => ({
    ...(await paid(input)),
    status: "refunded",
  });

  const neverAcknowledged: BillingBinding["acknowledgePurchase"] = async () => ({
    ok: true,
    status: "refunded",
    acknowledged: false,
  });

  it("starts within both limits where the settle makes every call it may, then the page is replaced", async () => {
    const fake = billing({
      purchase: [{ ok: false, error: "reference_used" }],
      purchaseStatus: refunded,
      acknowledgePurchase: neverAcknowledged,
    });
    const { app, db } = buildApp({ binding: fake.binding });
    seedOpen(db);
    refundedAlready(db);
    const statements = recordStatements(db);

    const res = await startSession(app, OWNER, { tier: "gold" });

    expect(res.status).toBe(200);
    expect(fake.calls.map((c) => c.method)).toEqual([
      "products",
      "purchase",
      "purchaseStatus",
      "acknowledgePurchase",
      "purchaseStatus",
      "acknowledgePurchase",
      "purchaseStatus",
      "acknowledgePurchase",
      "purchase",
    ]);
    expect(statements.length).toBeLessThanOrEqual(STATEMENTS);
    expect(fake.calls.length).toBeLessThanOrEqual(WORKER_CALLS);
    expect({ statements: statements.length, workerCalls: fake.calls.length }).toEqual({
      statements: 8,
      workerCalls: 9,
    });
  });

  it("polls within both limits where the settle's third grant lands", async () => {
    const fake = billing({
      purchaseStatus: paid,
      completePurchase: async () => ({ ok: true, status: "completed" }),
    });
    const { app, db } = buildApp({ binding: fake.binding });
    seedOpen(db);
    db.$client.exec(
      `DROP TRIGGER upg_no_grant;
       CREATE TABLE grant_tries (n INTEGER);
       CREATE TRIGGER upg_third_grant BEFORE UPDATE ON wedding_upgrade_purchases
         WHEN NEW.status = 'succeeded' AND (SELECT count(*) FROM grant_tries) < 2
         BEGIN INSERT INTO grant_tries VALUES (1); SELECT RAISE(IGNORE); END;`,
    );
    const statements = recordStatements(db);

    const res = await get(app, `${base}/purchases/upg_open`, OWNER);

    expect(await jsonBody(res)).toEqual({ purchase: { status: "succeeded", tier: "gold" } });
    expect(statements.length).toBeLessThanOrEqual(STATEMENTS);
    expect(fake.calls.length).toBeLessThanOrEqual(WORKER_CALLS);
    expect({ statements: statements.length, workerCalls: fake.calls.length }).toEqual({
      statements: 15,
      workerCalls: 4,
    });
  });

  it("polls within both limits where the settle makes every call it may", async () => {
    const fake = billing({ purchaseStatus: refunded, acknowledgePurchase: neverAcknowledged });
    const { app, db } = buildApp({ binding: fake.binding });
    seedOpen(db);
    refundedAlready(db);
    const statements = recordStatements(db);

    const res = await get(app, `${base}/purchases/upg_open`, OWNER);

    expect(await jsonBody(res)).toEqual({ purchase: { status: "pending", tier: "gold" } });
    expect(statements.length).toBeLessThanOrEqual(STATEMENTS);
    expect(fake.calls.length).toBeLessThanOrEqual(WORKER_CALLS);
    expect({ statements: statements.length, workerCalls: fake.calls.length }).toEqual({
      statements: 5,
      workerCalls: 6,
    });
  });

  it("mails the owners when the poll's settle finds the refund landed", async () => {
    const mail: SendEmailInput[] = [];
    const fake = billing({
      purchaseStatus: refunded,
      acknowledgePurchase: async () => ({ ok: true, status: "refunded", acknowledged: true }),
    });
    const { app, db } = buildApp({ binding: fake.binding, mail });
    seedOpen(db);
    refundedAlready(db);
    db.$client.exec("UPDATE platform_refunds SET status = 'refunding'");

    const res = await get(app, `${base}/purchases/upg_open`, OWNER);

    expect(res.status).toBe(200);
    expect(mail.map((m) => m.template)).toEqual(["upgrade-refund"]);
    expect(fake.calls.map((c) => c.method)).toEqual(["purchaseStatus", "acknowledgePurchase"]);
    expect(
      db.$client.query("SELECT owners_notified_at IS NOT NULL AS told FROM platform_refunds").get(),
    ).toEqual({ told: 1 });
  });

  it("32b. never calls purchase more than twice in one start, and answers each path", async () => {
    const PROCESSING = { status: 409, body: { error: "processing" } };
    const untouched = [["upg_open", "pending"]];
    for (const [refusals, answer, left] of [
      [[{ ok: false, error: "reference_used" }], { status: 200 }, null],
      [[{ ok: false, error: "purchase_unsettled" }], PROCESSING, untouched],
      [
        [
          { ok: false, error: "retry_changed" },
          { ok: false, error: "purchase_unsettled" },
        ],
        PROCESSING,
        untouched,
      ],
      [
        [
          { ok: false, error: "reference_used" },
          { ok: false, error: "purchase_unsettled" },
        ],
        PROCESSING,
        untouched,
      ],
    ] as [PurchaseAnswer[], { status: number; body?: { error: string } }, string[][] | null][]) {
      const label = JSON.stringify(refusals);
      const fake = billing({ purchase: refusals, purchaseStatus: paid });
      const { app, db } = buildApp({ binding: fake.binding });
      seedOpen(db);
      const res = await startSession(app, OWNER, { tier: "gold" });
      expect(purchaseInputs(fake.calls).length, label).toBeLessThanOrEqual(2);
      expect(res.status, label).toBe(answer.status);
      if (answer.body !== undefined) expect(await jsonBody(res), label).toEqual(answer.body);
      const held = db.$client
        .query("SELECT id, status FROM wedding_upgrade_purchases ORDER BY created_at, id")
        .values();
      if (left !== null) expect(held, label).toEqual(left);
      else
        expect(
          held.map(([, status]) => status),
          label,
        ).toEqual(["expired", "pending"]);
    }
  });
});
