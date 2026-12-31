import { afterEach, describe, expect, it, setSystemTime } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  families,
  registryContributions,
  registryItems,
  registrySettings,
  weddingHosts,
  weddings,
} from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, DEV_OWNER_PROFILE_ID, seedDb } from "../../src/db/setup";
import { accountErasureService } from "../../src/services/account-erasure";
import { hostCodeService } from "../../src/services/host-code";
import {
  createStripeClient,
  StripeError,
  type CreateCheckoutSessionInput,
  type StripeClient,
} from "../../src/services/stripe";
import { appRequest, jsonBody, recordStatements, setTier, TEST_ORIGIN } from "../test-helpers";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";
import { insertWedding } from "../test-helpers/wedding";

const SLUG = "cire-wedding";
const FAMILY = "TESTONE-IVY-AA11";
const ACCOUNT = "acct_couple";
const FOREIGN_FAMILY = "OTHERWD-ELM-EE55";

function stripeStub(
  options: {
    fail?: boolean;
    reusable?: boolean;
    onCreate?: () => void;
  } = {},
) {
  const sessions: CreateCheckoutSessionInput[] = [];
  const retrieved: string[] = [];
  let minted = 0;
  const client: StripeClient = {
    createAccount: () => Effect.fail(new StripeError({ reason: "not used here" })),
    createAccountLink: () => Effect.fail(new StripeError({ reason: "not used here" })),
    retrieveAccount: () => Effect.fail(new StripeError({ reason: "not used here" })),
    createCheckoutSession(input) {
      sessions.push(input);
      options.onCreate?.();
      if (options.fail) return Effect.fail(new StripeError({ reason: "unreachable" }));
      minted += 1;
      const id = `cs_${minted}`;
      return Effect.succeed({ id, url: `https://checkout.stripe.test/pay/${id}` });
    },
    retrieveCheckoutSession(input) {
      retrieved.push(input.sessionId);
      return Effect.succeed(
        options.reusable === false
          ? null
          : { id: input.sessionId, url: `https://checkout.stripe.test/pay/${input.sessionId}` },
      );
    },
  };
  return { client, sessions, retrieved };
}

function buildApp({
  cashGiftsEnabled = true,
  chargesEnabled = true,
  accountId = ACCOUNT as string | null,
  holder = DEV_OWNER_PROFILE_ID as string | null,
  settlementCurrency = "AUD" as string | null,
  published = true,
  stripe,
  webhookSecret = "whsec_test_connect" as string | null,
  defaultContributeLimiter = false,
}: {
  cashGiftsEnabled?: boolean;
  chargesEnabled?: boolean;
  accountId?: string | null;
  holder?: string | null;
  settlementCurrency?: string | null;
  published?: boolean;
  stripe?: StripeClient | null;
  webhookSecret?: string | null;
  defaultContributeLimiter?: boolean;
} = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  const now = Temporal.Now.instant();
  insertWedding(db, {
    id: "wed_other",
    slug: "other-wedding",
    displayName: "Other",
    createdAt: now,
    updatedAt: now,
    owners: ["usr_bob"],
  });
  db.insert(families)
    .values({
      id: "fam_other",
      weddingId: "wed_other",
      publicId: FOREIGN_FAMILY,
      familyName: "Elmwood",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
  db.insert(registrySettings)
    .values({
      weddingId: BOOTSTRAP_WEDDING_ID,
      published,
      cashGiftsEnabled,
      stripeAccountId: accountId,
      stripeConnectedByOsnProfileId: accountId === null ? null : holder,
      stripeChargesEnabled: chargesEnabled,
      stripePayoutsEnabled: chargesEnabled,
      stripeDefaultCurrency: settlementCurrency,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const app = createApp(db, {
    webOrigin: "https://invite.test",
    allowedOrigins: [TEST_ORIGIN, "https://invite.test"],
    stripe: stripe === undefined ? stripeStub().client : stripe,
    stripeWebhookSecret: webhookSecret,
    claimLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
    ...(defaultContributeLimiter
      ? {}
      : { registryContributeLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }) }),
  });
  return { app, db };
}
type App = ReturnType<typeof buildApp>["app"];
type Db = ReturnType<typeof buildApp>["db"];

function insertItem(
  db: Db,
  id: string,
  weddingId: string,
  kind: "product" | "cash_fund" = "product",
  title = kind === "cash_fund" ? "Honeymoon in Kyoto" : "Copper pan",
) {
  const now = Temporal.Now.instant();
  db.insert(registryItems)
    .values({ id, weddingId, kind, title, createdAt: now, updatedAt: now })
    .run();
}

async function guestCookie(app: App, publicId = FAMILY): Promise<string> {
  const res = await appRequest(app, "/api/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ publicId }),
  });
  expect(res.status).toBe(200);
  const token = /__Host-cire_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
  expect(token).toBeTruthy();
  return `__Host-cire_session=${token}`;
}

function contribute(app: App, cookie: string | null, body: unknown, slug = SLUG) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  return appRequest(app, `/api/invite/${slug}/registry/contribute`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("who may give", () => {
  it("hands a claimed guest a checkout URL on Crimson too, which includes the registry", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");
    const cookie = await guestCookie(app);

    const res = await contribute(app, cookie, { amount: "50", currency: "AUD" });

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ url: "https://checkout.stripe.test/pay/cs_1" });
  });

  it("refuses a visitor with no claim", async () => {
    const { app } = buildApp();
    expect((await contribute(app, null, { amount: "50", currency: "AUD" })).status).toBe(401);
  });

  it("refuses a cookie that names no live session, before any row or Stripe call", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    const res = await contribute(app, "cire_session=no-such-session", {
      amount: "50",
      currency: "AUD",
    });
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "Unauthorized" });
    expect(db.select().from(registryContributions).all()).toEqual([]);
    expect(stripe.sessions).toHaveLength(0);
  });

  it("refuses a household of another wedding, as the same 404 everything else gives", async () => {
    const stripe = stripeStub();
    const { app } = buildApp({ stripe: stripe.client });
    const foreign = await guestCookie(app, FOREIGN_FAMILY);
    const res = await contribute(app, foreign, { amount: "50", currency: "AUD" });
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
    expect(stripe.sessions).toHaveLength(0);
  });

  it("refuses the host preview household before Stripe is asked anything", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    const { publicId } = await Effect.runPromise(
      hostCodeService
        .ensureForWedding(BOOTSTRAP_WEDDING_ID, SLUG)
        .pipe(Effect.provideService(DbService, db)),
    );
    const preview = await guestCookie(app, publicId);

    const res = await contribute(app, preview, { amount: "50", currency: "AUD" });

    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "preview_read_only" });
    expect(db.select().from(registryContributions).all()).toEqual([]);
    expect(stripe.sessions).toHaveLength(0);
    expect(stripe.retrieved).toHaveLength(0);
  });

  it("does not exist at all when Stripe is not configured", async () => {
    const { app } = buildApp({ stripe: null });
    const cookie = await guestCookie(app);
    expect((await contribute(app, cookie, { amount: "50", currency: "AUD" })).status).toBe(404);
  });

  for (const [label, webhookSecret] of [
    ["has no Connect webhook secret", null],
    ["has a blank Connect webhook secret", "  "],
  ] as const) {
    it(`does not exist when the deployment holds a Stripe key but ${label}`, async () => {
      const stripe = stripeStub();
      const { app, db } = buildApp({ stripe: stripe.client, webhookSecret });
      const cookie = await guestCookie(app);

      const res = await contribute(app, cookie, { amount: "50", currency: "AUD" });

      expect(res.status).toBe(404);
      expect(stripe.sessions).toHaveLength(0);
      expect(db.select().from(registryContributions).all()).toEqual([]);
    });
  }
});

describe("the address's 20 a minute is spent only by requests with a live guest session", () => {
  function contributeFrom(app: App, ip: string, cookie: string | null) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "cf-connecting-ip": ip,
    };
    if (cookie) headers.Cookie = cookie;
    return appRequest(app, `/api/invite/${SLUG}/registry/contribute`, {
      method: "POST",
      headers,
      body: JSON.stringify({ amount: "50", currency: "AUD" }),
    });
  }

  it("lets a claimed guest give after 21 requests with no claim from the same address", async () => {
    const ip = "198.51.100.81";
    const stripe = stripeStub();
    const { app } = buildApp({ stripe: stripe.client, defaultContributeLimiter: true });

    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await contributeFrom(app, ip, null)).status);
    expect(statuses).toEqual(Array.from({ length: 21 }, () => 401));

    const res = await contributeFrom(app, ip, await guestCookie(app));
    expect(res.status).toBe(200);
    expect(stripe.sessions).toHaveLength(1);
  });

  it("holds a claimed guest to 20 a minute, and asks Stripe nothing for the 21st", async () => {
    const ip = "198.51.100.82";
    const stripe = stripeStub();
    const { app } = buildApp({ stripe: stripe.client, defaultContributeLimiter: true });
    const cookie = await guestCookie(app);

    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) statuses.push((await contributeFrom(app, ip, cookie)).status);
    expect(statuses).toEqual(Array.from({ length: 20 }, () => 200));

    const refused = await contributeFrom(app, ip, cookie);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect(stripe.sessions).toHaveLength(1);
    expect(stripe.retrieved).toHaveLength(19);
  });

  it("counts a household of another wedding against the address, then refuses this wedding's guest", async () => {
    const ip = "198.51.100.83";
    const stripe = stripeStub();
    const { app } = buildApp({ stripe: stripe.client, defaultContributeLimiter: true });
    const foreign = await guestCookie(app, FOREIGN_FAMILY);

    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) statuses.push((await contributeFrom(app, ip, foreign)).status);
    expect(statuses).toEqual(Array.from({ length: 20 }, () => 404));

    const res = await contributeFrom(app, ip, await guestCookie(app));
    expect(res.status).toBe(429);
    expect(stripe.sessions).toHaveLength(0);
  });
});

describe("the couple must be taking money", () => {
  const cases: Array<[string, Parameters<typeof buildApp>[0]]> = [
    ["they never turned cash gifts on", { cashGiftsEnabled: false }],
    ["Stripe cannot take a charge today", { chargesEnabled: false }],
    ["there is no connected account", { accountId: null }],
    ["the account settles in another currency", { settlementCurrency: "USD" }],
    ["Stripe has not said which currency the account settles in", { settlementCurrency: null }],
  ];

  for (const [label, options] of cases) {
    it(`refuses with a code the page can act on when ${label}`, async () => {
      const stripe = stripeStub();
      const { app } = buildApp({ ...options, stripe: stripe.client });
      const cookie = await guestCookie(app);

      const res = await contribute(app, cookie, { amount: "50", currency: "AUD" });

      expect(res.status).toBe(409);
      expect(await jsonBody(res)).toEqual({ error: "cash_gifts_unavailable" });
      expect(stripe.sessions).toHaveLength(0);
    });
  }

  describe("and the account's holder must hold an owner seat", () => {
    const HOLDER = "usr_gift_holder";

    function seatHolder(db: Db, role: "owner" | "editor") {
      db.insert(weddingHosts)
        .values({
          id: "whost_gift_holder",
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: HOLDER,
          addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
          role,
          createdAt: Temporal.Now.instant(),
        })
        .run();
    }

    async function refused(app: App, stripe: ReturnType<typeof stripeStub>) {
      const res = await contribute(app, await guestCookie(app), { amount: "50", currency: "AUD" });
      expect(res.status).toBe(409);
      expect(await jsonBody(res)).toEqual({ error: "cash_gifts_unavailable" });
      expect(stripe.sessions).toHaveLength(0);
    }

    it("takes the gift while the holder holds an owner seat", async () => {
      const stripe = stripeStub();
      const { app, db } = buildApp({ holder: HOLDER, stripe: stripe.client });
      seatHolder(db, "owner");
      const res = await contribute(app, await guestCookie(app), { amount: "50", currency: "AUD" });
      expect(res.status).toBe(200);
      expect(stripe.sessions).toHaveLength(1);
    });

    it("refuses once the holder's account is erased", async () => {
      const stripe = stripeStub();
      const { app, db } = buildApp({ holder: HOLDER, stripe: stripe.client });
      seatHolder(db, "owner");
      await Effect.runPromise(
        accountErasureService
          .erase({
            accountId: "acc_gift_holder",
            profileIds: [HOLDER],
            aiExpected: false,
            supportExpected: false,
          })
          .pipe(Effect.provideService(DbService, db)),
      );
      await refused(app, stripe);
    });

    it("refuses when nobody is recorded as the holder", async () => {
      const stripe = stripeStub();
      const { app } = buildApp({ holder: null, stripe: stripe.client });
      await refused(app, stripe);
    });

    it("refuses while the holder sits below owner, and takes the gift once they are an owner again", async () => {
      const stripe = stripeStub();
      const { app, db } = buildApp({ holder: HOLDER, stripe: stripe.client });
      seatHolder(db, "editor");
      await refused(app, stripe);

      db.update(weddingHosts)
        .set({ role: "owner" })
        .where(eq(weddingHosts.osnProfileId, HOLDER))
        .run();
      const res = await contribute(app, await guestCookie(app), { amount: "50", currency: "AUD" });
      expect(res.status).toBe(200);
      const [row] = db.select().from(registrySettings).all();
      expect(row?.cashGiftsEnabled).toBe(true);
    });
  });

  it("refuses a household of another wedding as the 404 first, even when cash is off", async () => {
    const stripe = stripeStub();
    const { app } = buildApp({ cashGiftsEnabled: false, stripe: stripe.client });
    const foreign = await guestCookie(app, FOREIGN_FAMILY);
    const res = await contribute(app, foreign, { amount: "50", currency: "AUD" });
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
    expect(stripe.sessions).toHaveLength(0);
  });

  it("refuses an unpublished registry as a 404, like every other guest route", async () => {
    const stripe = stripeStub();
    const { app } = buildApp({ published: false, stripe: stripe.client });
    const cookie = await guestCookie(app);
    const res = await contribute(app, cookie, { amount: "50", currency: "AUD" });
    expect(res.status).toBe(404);
    expect(stripe.sessions).toHaveLength(0);
  });

  it("refuses a registry that was never opened as the same 404", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    db.delete(registrySettings).where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID)).run();
    const cookie = await guestCookie(app);
    const res = await contribute(app, cookie, { amount: "50", currency: "AUD" });
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
    expect(stripe.sessions).toHaveLength(0);
  });
});

describe("what reaches Stripe, and what does not", () => {
  it("prices the gift in the wedding's own currency, read by the registry gate", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client, settlementCurrency: "NZD" });
    db.update(weddings).set({ currency: "NZD" }).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
    const cookie = await guestCookie(app);

    expect((await contribute(app, cookie, { amount: "50", currency: "NZD" })).status).toBe(200);
    expect(stripe.sessions[0]?.currency).toBe("NZD");
    const [row] = db
      .select({ currency: registryContributions.currency })
      .from(registryContributions)
      .all();
    expect(row?.currency).toBe("NZD");
  });

  it("is a direct charge on the couple's account, in the wedding's currency", async () => {
    const stripe = stripeStub();
    const { app } = buildApp({ stripe: stripe.client });
    const cookie = await guestCookie(app);

    await contribute(app, cookie, {
      amount: "125",
      currency: "AUD",
      message: "For the honeymoon",
      displayName: "The Ashworths",
    });

    const session = stripe.sessions[0];
    expect(session?.accountId).toBe(ACCOUNT);
    expect(session?.amountMinor).toBe(12_500);
    expect(session?.currency).toBe("AUD");
    expect(session?.productName).toBe("Wedding gift");
    expect(session?.successUrl).toBe(
      "https://invite.test/cire/registry?slug=cire-wedding&gift=thanks",
    );
    expect(session?.cancelUrl).toBe(
      "https://invite.test/cire/registry?slug=cire-wedding&gift=cancelled",
    );
  });

  it("sends Stripe one opaque id and nothing about the guest or the fund", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    insertItem(db, "reg_fund", BOOTSTRAP_WEDDING_ID, "cash_fund", "Honeymoon in Kyoto");
    const cookie = await guestCookie(app);

    await contribute(app, cookie, {
      amount: "125",
      currency: "AUD",
      itemId: "reg_fund",
      message: "For the honeymoon",
      displayName: "The Ashworths",
    });

    const metadata = stripe.sessions[0]?.metadata ?? {};
    expect(Object.keys(metadata)).toEqual(["contributionId"]);
    expect(String(metadata.contributionId)).toMatch(/^rct_/);
    expect(stripe.sessions[0]?.clientReferenceId).toBe(String(metadata.contributionId));
    const serialised = JSON.stringify(stripe.sessions[0]);
    expect(serialised).not.toContain("For the honeymoon");
    expect(serialised).not.toContain("The Ashworths");
    expect(serialised).not.toContain(BOOTSTRAP_WEDDING_ID);
    expect(serialised).not.toContain("Kyoto");
    expect(serialised).not.toContain("reg_fund");
    expect(stripe.sessions[0]?.productName).toBe("Wedding gift");
  });

  it("writes the gift as pending BEFORE Stripe is asked for a page", async () => {
    let duringCreate: Array<{ id: string; status: string; sessionId: string | null }> = [];
    const stripe = stripeStub({
      onCreate: () => {
        duringCreate = db
          .select({
            id: registryContributions.id,
            status: registryContributions.status,
            sessionId: registryContributions.stripeCheckoutSessionId,
          })
          .from(registryContributions)
          .all();
      },
    });
    const built = buildApp({ stripe: stripe.client });
    const { app } = built;
    const db = built.db;
    const cookie = await guestCookie(app);

    await contribute(app, cookie, {
      amount: "50",
      currency: "AUD",
      message: "x",
      displayName: "Y",
    });

    expect(duringCreate).toHaveLength(1);
    expect(duringCreate[0]?.status).toBe("pending");
    expect(duringCreate[0]?.sessionId).toBeNull();
    expect(duringCreate[0]?.id).toMatch(/^rct_/);

    const rows = await db.select().from(registryContributions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(duringCreate[0]?.id);
    expect(rows[0]?.status).toBe("pending");
    expect(rows[0]?.stripeCheckoutSessionId).toBe("cs_1");
    expect(rows[0]?.id).toBe(String(stripe.sessions[0]?.metadata.contributionId));
    expect(rows[0]?.stripePaymentIntentId).toBeNull();
  });

  it("gives to a cash fund of this wedding, and keeps the fund's name with the gift", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    insertItem(db, "reg_fund", BOOTSTRAP_WEDDING_ID, "cash_fund", "Honeymoon in Kyoto");
    const cookie = await guestCookie(app);

    const res = await contribute(app, cookie, {
      amount: "50",
      currency: "AUD",
      itemId: "reg_fund",
    });

    expect(res.status).toBe(200);
    const rows = await db.select().from(registryContributions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.itemId).toBe("reg_fund");
    expect(rows[0]?.itemTitle).toBe("Honeymoon in Kyoto");
  });

  const notAFund: Array<[string, (db: Db) => void, string]> = [
    ["a gift to reserve", (db) => insertItem(db, "reg_pan", BOOTSTRAP_WEDDING_ID), "reg_pan"],
    [
      "another wedding's fund",
      (db) => insertItem(db, "reg_other_fund", "wed_other", "cash_fund"),
      "reg_other_fund",
    ],
    ["no item at all", () => {}, "reg_no_such_item"],
  ];

  for (const [label, seed, itemId] of notAFund) {
    it(`refuses ${label} before any row or Stripe call`, async () => {
      const stripe = stripeStub();
      const { app, db } = buildApp({ stripe: stripe.client });
      seed(db);
      const cookie = await guestCookie(app);

      const res = await contribute(app, cookie, { amount: "50", currency: "AUD", itemId });

      expect(res.status).toBe(409);
      expect(await jsonBody(res)).toEqual({ error: "fund_unavailable" });
      expect(db.select().from(registryContributions).all()).toEqual([]);
      expect(stripe.sessions).toHaveLength(0);
      expect(stripe.retrieved).toHaveLength(0);
    });
  }

  it("answers that money is off before it says anything about the fund", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ cashGiftsEnabled: false, stripe: stripe.client });
    insertItem(db, "reg_fund", BOOTSTRAP_WEDDING_ID, "cash_fund");
    const cookie = await guestCookie(app);

    for (const itemId of ["reg_fund", "reg_no_such_item"]) {
      const res = await contribute(app, cookie, { amount: "50", currency: "AUD", itemId });
      expect(res.status).toBe(409);
      expect(await jsonBody(res)).toEqual({ error: "cash_gifts_unavailable" });
    }
    expect(stripe.sessions).toHaveLength(0);
  });

  it("treats an empty item id as no item at all", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    const cookie = await guestCookie(app);

    const res = await contribute(app, cookie, { amount: "50", currency: "AUD", itemId: "" });

    expect(res.status).toBe(200);
    const rows = await db.select().from(registryContributions).all();
    expect(rows[0]?.itemId).toBeNull();
    expect(rows[0]?.itemTitle).toBeNull();
  });

  it("checks the household and the fund inside the registry gate's one statement", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    insertItem(db, "reg_fund", BOOTSTRAP_WEDDING_ID, "cash_fund");
    const cookie = await guestCookie(app);
    const statements = recordStatements(db);

    expect(
      (await contribute(app, cookie, { amount: "50", currency: "AUD", itemId: "reg_fund" })).status,
    ).toBe(200);

    const gate = statements.filter(
      (s) => s.sql.includes('"weddings"') && !/from "sessions"/.test(s.sql),
    );
    expect(gate).toHaveLength(1);
    expect(gate[0]!.sql).toContain('"families"');
    expect(gate[0]!.sql).toContain('"registry_items"');
    const standalone = statements.filter(
      (s) => /from "(families|registry_items)"/.test(s.sql) && !s.sql.includes('"weddings"'),
    );
    expect(standalone).toEqual([]);
  });

  it("answers 413 to a body over 8 KB and asks Stripe nothing, and reads one of exactly 8 KB", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    const headers = { "Content-Type": "application/json", Cookie: await guestCookie(app) };
    const send = (bytes: number) =>
      appRequest(app, `/api/invite/${SLUG}/registry/contribute`, {
        method: "POST",
        headers,
        body: JSON.stringify({ amount: "50", currency: "AUD" }).padEnd(bytes, " "),
      });

    const over = await send(8 * 1024 + 1);
    expect(over.status).toBe(413);
    expect(await jsonBody(over)).toEqual({ error: "Payload too large" });
    expect(await db.select().from(registryContributions).all()).toEqual([]);
    expect(stripe.sessions).toEqual([]);

    expect((await send(8 * 1024)).status).toBe(200);
  });

  it("stops reading a gift that declares no length once it is over 8 KB", async () => {
    const { app } = buildApp({ stripe: stripeStub().client });
    const { body, seen } = countedStream(new Uint8Array(1024).fill(0x20), 1000);
    const headers = { "Content-Type": "application/json", Cookie: await guestCookie(app) };
    const res = await appRequest(app, `/api/invite/${SLUG}/registry/contribute`, {
      ...streamedInit(body, headers),
      method: "POST",
    });
    expect(res.status).toBe(413);
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(40);
  });

  it("collapses a double-tap and separates everything else", async () => {
    const stripe = stripeStub({ reusable: false });
    const { app } = buildApp({ stripe: stripe.client });
    const cookie = await guestCookie(app);

    await contribute(app, cookie, { amount: "50", currency: "AUD", message: "aaa" });
    await contribute(app, cookie, { amount: "50", currency: "AUD", message: "aaa" });
    await contribute(app, cookie, { amount: "50", currency: "AUD", message: "bbb" });
    await contribute(app, cookie, { amount: "90", currency: "AUD", message: "aaa" });

    const keys = stripe.sessions.map((s) => s.idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[0]);
    for (const key of keys) expect(key).toMatch(/^cire-gift-[0-9a-f]{32}$/);
  });

  it("answers 502 when Stripe will not play, and closes the attempt it opened", async () => {
    const { app, db } = buildApp({ stripe: stripeStub({ fail: true }).client });
    const cookie = await guestCookie(app);
    const res = await contribute(app, cookie, { amount: "50", currency: "AUD" });
    expect(res.status).toBe(502);
    expect(await jsonBody(res)).toEqual({ error: "stripe_unavailable" });
    const rows = await db.select().from(registryContributions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("failed");
    expect(rows[0]?.stripeCheckoutSessionId).toBeNull();
  });

  it("gives a double-tap one payment page and one gift", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    const cookie = await guestCookie(app);

    const first = await contribute(app, cookie, { amount: "50", currency: "AUD", message: "aaa" });
    const second = await contribute(app, cookie, { amount: "50", currency: "AUD", message: "aaa" });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    expect(stripe.sessions).toHaveLength(1);
    expect(stripe.retrieved).toEqual(["cs_1"]);

    const rows = await db.select().from(registryContributions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.stripeCheckoutSessionId).toBe("cs_1");
  });

  it.each([
    ["five minutes on", 300_000, 1],
    ["a second past five minutes", 301_000, 2],
  ])("the same gift given again %s", async (_when, wait, pages) => {
    const start = Temporal.Instant.from("2026-11-19T10:00:00Z");
    setSystemTime(start.epochMilliseconds);
    try {
      const stripe = stripeStub();
      const { app, db } = buildApp({ stripe: stripe.client });
      const cookie = await guestCookie(app);
      await contribute(app, cookie, { amount: "50", currency: "AUD", message: "aaa" });

      setSystemTime(start.epochMilliseconds + wait);
      const again = await contribute(app, cookie, {
        amount: "50",
        currency: "AUD",
        message: "aaa",
      });

      expect(again.status).toBe(200);
      expect(stripe.sessions).toHaveLength(pages);
      expect(stripe.retrieved).toHaveLength(2 - pages);
      expect(db.select().from(registryContributions).all()).toHaveLength(pages);
    } finally {
      setSystemTime();
    }
  });

  it("never hands a fund gift the page of a general one, or the reverse", async () => {
    for (const order of [
      [null, "reg_fund"],
      ["reg_fund", null],
    ] as const) {
      const stripe = stripeStub();
      const { app, db } = buildApp({ stripe: stripe.client });
      insertItem(db, "reg_fund", BOOTSTRAP_WEDDING_ID, "cash_fund", "Honeymoon in Kyoto");
      const cookie = await guestCookie(app);

      for (const itemId of order) {
        const res = await contribute(app, cookie, {
          amount: "50",
          currency: "AUD",
          message: "aaa",
          itemId,
        });
        expect(res.status).toBe(200);
      }

      expect(stripe.sessions).toHaveLength(2);
      expect(stripe.retrieved).toEqual([]);
      const rows = db.select().from(registryContributions).all();
      expect(rows.map((r) => [r.itemId, r.itemTitle]).toSorted()).toEqual(
        [
          [null, null],
          ["reg_fund", "Honeymoon in Kyoto"],
        ].toSorted(),
      );
    }
  });

  it("never hands back a page priced in a currency the gate no longer approves", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    const cookie = await guestCookie(app);
    const first = await contribute(app, cookie, { amount: "50", currency: "AUD", message: "aaa" });
    expect(first.status).toBe(200);

    db.update(registrySettings)
      .set({ stripeDefaultCurrency: "NZD" })
      .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
      .run();
    db.update(weddings).set({ currency: "NZD" }).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
    const second = await contribute(app, cookie, { amount: "50", currency: "NZD", message: "aaa" });

    expect(second.status).toBe(200);
    expect(stripe.retrieved).toEqual([]);
    expect(stripe.sessions.map((session) => session.currency)).toEqual(["AUD", "NZD"]);
    expect(await second.json()).not.toEqual(await first.json());
  });

  it("closes every payment page within the hour", async () => {
    const stripe = stripeStub();
    const { app } = buildApp({ stripe: stripe.client });
    const before = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
    await contribute(app, await guestCookie(app), { amount: "50", currency: "AUD" });
    const expiresAt = stripe.sessions[0]?.expiresAt ?? 0;
    expect(expiresAt).toBeGreaterThan(before);
    expect(expiresAt).toBeLessThanOrEqual(
      Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) + 60 * 60,
    );
    expect(expiresAt).toBeGreaterThanOrEqual(before + 30 * 60);
  });

  it("never reuses an attempt that never got a payment page", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    const cookie = await guestCookie(app);
    const familyId = db
      .select({ id: families.id })
      .from(families)
      .where(eq(families.publicId, FAMILY))
      .get()?.id;
    expect(familyId).toBeTruthy();
    const now = Temporal.Now.instant();
    db.insert(registryContributions)
      .values({
        id: "rct_orphan",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: null,
        familyId: familyId as string,
        status: "pending",
        amountMinor: 5000,
        currency: "AUD",
        stripeCheckoutSessionId: null,
        stripeAccountId: ACCOUNT,
        message: null,
        displayName: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await contribute(app, cookie, { amount: "50", currency: "AUD" });

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ url: "https://checkout.stripe.test/pay/cs_1" });
    expect(stripe.sessions).toHaveLength(1);
    expect(stripe.retrieved).toEqual([]);
    const rows = await db.select().from(registryContributions).all();
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === "rct_orphan")?.stripeCheckoutSessionId).toBeNull();
  });

  const moveWeddingTo = (db: Db, account: string) =>
    db
      .update(registrySettings)
      .set({ stripeAccountId: account })
      .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
      .run();

  it("never hands back a page on an account the wedding has since left, nor asks the new one for it", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    const cookie = await guestCookie(app);
    expect(
      (await contribute(app, cookie, { amount: "50", currency: "AUD", message: "aaa" })).status,
    ).toBe(200);
    const [first] = db.select().from(registryContributions).all();
    expect(first?.stripeAccountId).toBe(ACCOUNT);
    expect(first?.stripeAccountType).toBeNull();

    moveWeddingTo(db, "acct_next");
    const second = await contribute(app, cookie, { amount: "50", currency: "AUD", message: "aaa" });

    expect(second.status).toBe(200);
    expect(await jsonBody(second)).toEqual({ url: "https://checkout.stripe.test/pay/cs_2" });
    expect(stripe.retrieved).toEqual([]);
    expect(stripe.sessions.map((session) => session.accountId)).toEqual([ACCOUNT, "acct_next"]);
    const rows = db.select().from(registryContributions).all();
    expect(rows.map((row) => row.stripeAccountId).toSorted()).toEqual([ACCOUNT, "acct_next"]);
  });

  it("records a gift on a Standard account as Standard", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    db.update(registrySettings)
      .set({ stripeAccountType: "standard" })
      .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
      .run();

    expect(
      (await contribute(app, await guestCookie(app), { amount: "50", currency: "AUD" })).status,
    ).toBe(200);

    const [gift] = db.select().from(registryContributions).all();
    expect(gift?.stripeAccountId).toBe(ACCOUNT);
    expect(gift?.stripeAccountType).toBe("standard");
  });

  it("keys two attempts apart when only the account differs", async () => {
    setSystemTime(Temporal.Instant.from("2026-11-19T10:01:00Z").epochMilliseconds);
    try {
      const stripe = stripeStub({ reusable: false });
      const { app, db } = buildApp({ stripe: stripe.client });
      const cookie = await guestCookie(app);

      await contribute(app, cookie, { amount: "50", currency: "AUD", message: "aaa" });
      await contribute(app, cookie, { amount: "50", currency: "AUD", message: "aaa" });
      moveWeddingTo(db, "acct_next");
      await contribute(app, cookie, { amount: "50", currency: "AUD", message: "aaa" });

      const keys = stripe.sessions.map((s) => s.idempotencyKey);
      expect(keys).toHaveLength(3);
      expect(keys[1]).toBe(keys[0]);
      expect(keys[2]).not.toBe(keys[0]);
    } finally {
      setSystemTime();
    }
  });
});

function stripeOverHttp() {
  const bodies: URLSearchParams[] = [];
  const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(new URLSearchParams(String(init?.body)));
    return Response.json({ id: "cs_1", url: "https://checkout.stripe.test/pay/cs_1" });
  }) as unknown as typeof fetch;
  return { client: createStripeClient({ secretKey: "sk_test", fetchImpl }), bodies };
}

function takeMoneyIn(db: Db, currency: string) {
  db.update(weddings).set({ currency }).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
  db.update(registrySettings)
    .set({ stripeDefaultCurrency: currency })
    .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
    .run();
}

const gifts = (db: Db) =>
  db
    .select({ amountMinor: registryContributions.amountMinor })
    .from(registryContributions)
    .all()
    .map((row) => row.amountMinor);

describe("the amount", () => {
  const RealNumberFormat = Intl.NumberFormat;
  afterEach(() => {
    Intl.NumberFormat = RealNumberFormat;
  });

  it.each([
    ["HUF", "5000", 500_000, "500000"],
    ["ISK", "5000", 5000, "500000"],
    ["UGX", "50000", 50_000, "5000000"],
    ["MGA", "50000", 5_000_000, "50000"],
    ["JPY", "5000", 5000, "5000"],
    ["AUD", "50", 5000, "5000"],
    ["AUD", "12.345", 1235, "1235"],
    ["KWD", "5.125", 5125, "5125"],
    ["AUD", `${"0".repeat(30)}50`, 5000, "5000"],
  ])(
    "in %s, %s typed is kept as %i and sent to Stripe as %s, whatever the runtime's decimals",
    async (currency, amount, kept, sent) => {
      Intl.NumberFormat = class extends RealNumberFormat {
        constructor(locale?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
          super(locale, { ...options, minimumFractionDigits: 0, maximumFractionDigits: 0 });
        }
      } as typeof Intl.NumberFormat;
      const stripe = stripeOverHttp();
      const { app, db } = buildApp({ stripe: stripe.client });
      takeMoneyIn(db, currency);

      const res = await contribute(app, await guestCookie(app), { amount, currency });

      expect(res.status).toBe(200);
      expect(gifts(db)).toEqual([kept]);
      expect(stripe.bodies).toHaveLength(1);
      expect(stripe.bodies[0]?.get("line_items[0][price_data][unit_amount]")).toBe(sent);
      expect(stripe.bodies[0]?.get("line_items[0][price_data][currency]")).toBe(
        currency.toLowerCase(),
      );
    },
  );

  it.each([
    ["AUD", ["4.99", "10000.01", "0", ""]],
    ["HUF", ["50", "499.99", "1000000.01"]],
    ["JPY", ["499", "1000001"]],
    ["AUD", ["-50", "1,000", "5e3", "0x64", "$50", "5.0.0", `${"0".repeat(31)}50`]],
  ])("refuses in %s: %j", async (currency, amounts) => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    takeMoneyIn(db, currency);
    const cookie = await guestCookie(app);

    const statuses: number[] = [];
    for (const amount of amounts) {
      statuses.push((await contribute(app, cookie, { amount, currency })).status);
    }

    expect(statuses).toEqual(amounts.map(() => 400));
    expect(gifts(db)).toEqual([]);
    expect(stripe.sessions).toHaveLength(0);
  });

  it("refuses a body with no typed amount or no currency", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    const cookie = await guestCookie(app);
    const bodies = [
      null,
      {},
      { amountMinor: 5000 },
      { amountMinor: 5000, currency: "AUD" },
      { amount: 50, currency: "AUD" },
      { amount: "50" },
      { amount: "50", currency: "aud" },
      { amount: "50", currency: "" },
    ];

    const statuses: number[] = [];
    for (const body of bodies) statuses.push((await contribute(app, cookie, body)).status);

    expect(statuses).toEqual(bodies.map(() => 400));
    expect(gifts(db)).toEqual([]);
    expect(stripe.sessions).toHaveLength(0);
  });

  it("refuses an amount typed in a currency the couple have since left", async () => {
    const stripe = stripeStub();
    const { app, db } = buildApp({ stripe: stripe.client });
    const cookie = await guestCookie(app);
    takeMoneyIn(db, "HUF");

    const res = await contribute(app, cookie, { amount: "5000", currency: "AUD" });

    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "currency_changed" });
    expect(gifts(db)).toEqual([]);
    expect(stripe.sessions).toHaveLength(0);
  });
});
