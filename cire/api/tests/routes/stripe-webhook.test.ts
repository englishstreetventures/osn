import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  families,
  registryContributions,
  registryItems,
  registryRetiredAccounts,
  registrySettings,
  weddings,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, DEV_OWNER_PROFILE_ID, seedDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { WEBHOOK_TOLERANCE_SECONDS } from "../../src/services/stripe";
import { appRequest, beforeStatement, jsonBody, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";

const SECRET = "whsec_test";
const ACCOUNT = "acct_connected";
const nowSeconds = () => Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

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

const ITEM_ID = "reg_pan";

function buildApp({ secret = SECRET as string | null } = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  const now = Temporal.Now.instant();
  db.insert(registryItems)
    .values({
      id: ITEM_ID,
      weddingId: BOOTSTRAP_WEDDING_ID,
      kind: "product",
      title: "Copper pan",
      quantityWanted: 1,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(registrySettings)
    .values({
      weddingId: BOOTSTRAP_WEDDING_ID,
      published: true,
      cashGiftsEnabled: false,
      stripeAccountId: ACCOUNT,
      stripeConnectedByOsnProfileId: DEV_OWNER_PROFILE_ID,
      stripeChargesEnabled: false,
      stripePayoutsEnabled: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const familyId = db.select({ id: families.id }).from(families).get()?.id as string;
  const app = createApp(db, { stripeWebhookSecret: secret });
  return { app, db, familyId };
}
type App = ReturnType<typeof buildApp>["app"];

const accountUpdated = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    id: "evt_1",
    type: "account.updated",
    created: nowSeconds(),
    data: {
      object: {
        id: ACCOUNT,
        charges_enabled: true,
        payouts_enabled: true,
        ...overrides,
      },
    },
  });

async function deliver(
  app: App,
  payload: string,
  options: { secret?: string; at?: number; header?: string | null } = {},
): Promise<Response> {
  const at = options.at ?? nowSeconds();
  const header =
    options.header === undefined
      ? `t=${at},v1=${await hmacHex(options.secret ?? SECRET, `${at}.${payload}`)}`
      : options.header;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (header !== null) headers["stripe-signature"] = header;
  return appRequest(app, "/api/stripe/webhook", { method: "POST", headers, body: payload });
}

async function settings(db: ReturnType<typeof buildApp>["db"]) {
  return db
    .select()
    .from(registrySettings)
    .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
    .get();
}

describe("the endpoint exists only when it can be verified", () => {
  it("is not mounted at all without a signing secret", async () => {
    const { app } = buildApp({ secret: null });
    const res = await deliver(app, accountUpdated());
    expect(res.status).toBe(404);
  });

  it("is not mounted on a secret of nothing but whitespace, which anyone could sign with", async () => {
    const blank = "   ";
    const { app, db } = buildApp({ secret: blank });
    const res = await deliver(app, accountUpdated(), { secret: blank });
    expect(res.status).toBe(404);
    expect((await settings(db))?.stripeChargesEnabled).toBe(false);
  });

  it("verifies with the secret as set, whitespace around it ignored", async () => {
    const { app, db } = buildApp({ secret: `  ${SECRET}\n` });
    const res = await deliver(app, accountUpdated());
    expect(res.status).toBe(200);
    expect((await settings(db))?.stripeChargesEnabled).toBe(true);
  });
});

describe("what it refuses", () => {
  it("refuses a body nobody signed", async () => {
    const { app, db } = buildApp();
    const res = await deliver(app, accountUpdated(), { header: null });
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({
      error: "invalid_signature",
      reason: "malformed",
    });
    expect((await settings(db))?.stripeChargesEnabled).toBe(false);
  });

  it("refuses a signature from another secret", async () => {
    const { app, db } = buildApp();
    const res = await deliver(app, accountUpdated(), { secret: "whsec_attacker" });
    expect(res.status).toBe(400);
    expect(((await jsonBody(res)) as { reason: string }).reason).toBe("no-match");
    expect((await settings(db))?.stripeChargesEnabled).toBe(false);
  });

  it("refuses a body changed after it was signed", async () => {
    const { app, db } = buildApp();
    const signed = accountUpdated();
    const at = nowSeconds();
    const header = `t=${at},v1=${await hmacHex(SECRET, `${at}.${signed}`)}`;
    const res = await deliver(app, accountUpdated({ id: "acct_someone_else" }), { header });
    expect(res.status).toBe(400);
    expect((await settings(db))?.stripeChargesEnabled).toBe(false);
  });

  it("refuses a replay from outside the tolerance window", async () => {
    const { app, db } = buildApp();
    const res = await deliver(app, accountUpdated(), {
      at: nowSeconds() - WEBHOOK_TOLERANCE_SECONDS - 60,
    });
    expect(res.status).toBe(400);
    expect(((await jsonBody(res)) as { reason: string }).reason).toBe("too-old");
    expect((await settings(db))?.stripeChargesEnabled).toBe(false);
  });
});

describe("account.updated", () => {
  it("caches what Stripe says the account can do", async () => {
    const { app, db } = buildApp();
    const res = await deliver(app, accountUpdated());
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, matched: true });

    const row = await settings(db);
    expect(row?.stripeChargesEnabled).toBe(true);
    expect(row?.stripePayoutsEnabled).toBe(true);
    expect(row?.stripeAccountUpdatedAt).not.toBeNull();
  });

  it("never touches the couple's own intent", async () => {
    const { app, db } = buildApp();
    await db
      .update(registrySettings)
      .set({ cashGiftsEnabled: true, stripeChargesEnabled: true })
      .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID));

    await deliver(app, accountUpdated({ charges_enabled: false, payouts_enabled: false }));

    const row = await settings(db);
    expect(row?.stripeChargesEnabled).toBe(false);
    expect(row?.cashGiftsEnabled).toBe(true);
    expect(row?.published).toBe(true);
  });

  it("refuses an event older than what the row already holds", async () => {
    const { app, db } = buildApp();
    const late = nowSeconds();

    await deliver(
      app,
      JSON.stringify({
        id: "evt_disable",
        type: "account.updated",
        created: late,
        account: ACCOUNT,
        data: { object: { id: ACCOUNT, charges_enabled: false, payouts_enabled: false } },
      }),
    );
    expect((await settings(db))?.stripeChargesEnabled).toBe(false);

    const res = await deliver(
      app,
      JSON.stringify({
        id: "evt_enable",
        type: "account.updated",
        created: late - 120,
        account: ACCOUNT,
        data: { object: { id: ACCOUNT, charges_enabled: true, payouts_enabled: true } },
      }),
    );

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, matched: false });
    expect((await settings(db))?.stripeChargesEnabled).toBe(false);
  });

  it("applies an event newer than what the row holds", async () => {
    const { app, db } = buildApp();
    const first = nowSeconds() - 300;
    await deliver(
      app,
      JSON.stringify({
        id: "evt_old",
        type: "account.updated",
        created: first,
        account: ACCOUNT,
        data: { object: { id: ACCOUNT, charges_enabled: false, payouts_enabled: false } },
      }),
    );
    await deliver(app, accountUpdated());
    expect((await settings(db))?.stripeChargesEnabled).toBe(true);
  });

  it("writes only the wedding that owns the account", async () => {
    const { app, db } = buildApp();
    const other = "wed_other";
    const otherAccount = "acct_other";
    const stamp = Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000);
    const now = Temporal.Now.instant();
    db.insert(weddings)
      .values({ id: other, slug: "other", displayName: "Other", createdAt: now, updatedAt: now })
      .run();
    db.insert(registrySettings)
      .values({
        weddingId: other,
        stripeAccountId: otherAccount,
        stripeChargesEnabled: false,
        stripePayoutsEnabled: false,
        stripeAccountUpdatedAt: stamp,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const otherRow = () =>
      db.select().from(registrySettings).where(eq(registrySettings.weddingId, other)).get();

    const own = await deliver(app, accountUpdated());
    expect(await jsonBody(own)).toEqual({ received: true, matched: true });
    const stranger = await deliver(
      app,
      accountUpdated({ id: "acct_stranger", charges_enabled: false, payouts_enabled: false }),
    );
    expect(await jsonBody(stranger)).toEqual({ received: true, matched: false });

    const ownRow = await settings(db);
    expect(ownRow?.stripeChargesEnabled).toBe(true);
    expect(ownRow?.stripePayoutsEnabled).toBe(true);
    const row = otherRow();
    expect(row?.stripeChargesEnabled).toBe(false);
    expect(row?.stripePayoutsEnabled).toBe(false);
    expect(row?.stripeAccountUpdatedAt?.epochMilliseconds).toBe(stamp.epochMilliseconds);
  });

  it("acknowledges a signed event whose object is not an account", async () => {
    const { app } = buildApp();
    const payload = JSON.stringify({ id: "evt_2", type: "account.updated", data: { object: {} } });
    const res = await deliver(app, payload);
    expect(res.status).toBe(200);
  });
});

const CONTRIBUTION_ID = "rct_1";

function seedPending(
  db: ReturnType<typeof buildApp>["db"],
  familyId: string,
  over: {
    id?: string;
    sessionId?: string | null;
    weddingId?: string;
    status?: string;
    amountMinor?: number;
    currency?: string;
  } = {},
) {
  const now = Temporal.Now.instant();
  db.insert(registryContributions)
    .values({
      id: over.id ?? CONTRIBUTION_ID,
      weddingId: over.weddingId ?? BOOTSTRAP_WEDDING_ID,
      itemId: null,
      familyId,
      status: (over.status ?? "pending") as "pending",
      amountMinor: over.amountMinor ?? 12_500,
      currency: over.currency ?? "AUD",
      stripeCheckoutSessionId: over.sessionId === undefined ? "cs_1" : over.sessionId,
      stripePaymentIntentId: null,
      message: "Enjoy Japan",
      displayName: "The Ashworths",
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

const checkoutCompleted = (
  overrides: {
    account?: string | null;
    session?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
  } = {},
) =>
  JSON.stringify({
    id: "evt_gift",
    type: "checkout.session.completed",
    created: nowSeconds(),
    account: overrides.account === undefined ? ACCOUNT : overrides.account,
    data: {
      object: {
        id: "cs_1",
        payment_intent: "pi_1",
        payment_status: "paid",
        metadata: { contributionId: CONTRIBUTION_ID, ...overrides.metadata },
        ...overrides.session,
      },
    },
  });

async function gifts(db: ReturnType<typeof buildApp>["db"]) {
  return db.select().from(registryContributions).all();
}

describe("checkout.session.completed — settling the row, never inventing one", () => {
  it("settles the pending gift the route wrote", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);

    const res = await deliver(app, checkoutCompleted());

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "settled" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("succeeded");
    expect(gift?.stripePaymentIntentId).toBe("pi_1");
    expect(gift?.message).toBe("Enjoy Japan");
    expect(gift?.displayName).toBe("The Ashworths");
    expect(gift?.primaryAmountMinor).toBeNull();
    expect(gift?.fxRate).toBeNull();
  });

  it("settles once however many times Stripe delivers it", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    const payload = checkoutCompleted();

    expect(await jsonBody(await deliver(app, payload))).toEqual({
      received: true,
      outcome: "settled",
    });
    expect(await jsonBody(await deliver(app, payload))).toEqual({
      received: true,
      outcome: "duplicate",
    });
    expect(await gifts(db)).toHaveLength(1);
  });

  it("settles a gift Stripe charged differently, without rewriting what was agreed", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);

    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await deliver(
        app,
        checkoutCompleted({ session: { amount_total: 9_900, currency: "usd" } }),
      );
    });

    expect(await jsonBody(res!)).toEqual({ received: true, outcome: "settled" });
    expect(logs).toContain("contribution settled at an amount it was not opened at");
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("succeeded");
    expect(gift?.amountMinor).toBe(12_500);
    expect(gift?.currency).toBe("AUD");
  });

  it("does not call a lower-case currency a mismatch", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    const logs = await captureLogs(() =>
      deliver(app, checkoutCompleted({ session: { amount_total: 12_500, currency: "aud" } })),
    );
    expect((await gifts(db))[0]?.status).toBe("succeeded");
    expect(logs).not.toContain("contribution settled at an amount it was not opened at");
  });

  it("leaves an unpaid-but-complete session pending, not as money that arrived", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    await deliver(app, checkoutCompleted({ session: { payment_status: "unpaid" } }));
    expect((await gifts(db))[0]?.status).toBe("pending");
  });

  it("writes nothing for a session cire never created", async () => {
    const { app, db } = buildApp();
    const res = await deliver(
      app,
      checkoutCompleted({ metadata: { contributionId: "rct_forged" } }),
    );
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });
    expect(await gifts(db)).toHaveLength(0);
  });

  it("refuses a gift whose wedding does not own the account it came from", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    const res = await deliver(app, checkoutCompleted({ account: "acct_someone_else" }));
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "rejected" });
    expect((await gifts(db))[0]?.status).toBe("pending");
  });

  it("refuses a settlement aimed at another session", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId, { sessionId: "cs_other" });
    const res = await deliver(app, checkoutCompleted());
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "rejected" });
    expect((await gifts(db))[0]?.status).toBe("pending");
  });

  it("settles by client_reference_id, in preference to metadata", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);

    const res = await deliver(
      app,
      checkoutCompleted({
        session: { client_reference_id: CONTRIBUTION_ID },
        metadata: { contributionId: "rct_forged" },
      }),
    );

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "settled" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it("settles a gift that never got its session attached", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId, { sessionId: null });

    const res = await deliver(app, checkoutCompleted());

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "settled" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("succeeded");
    expect(gift?.stripeCheckoutSessionId).toBe("cs_1");
  });

  it("acknowledges a completed session carrying none of our metadata", async () => {
    const { app, db } = buildApp();
    const payload = JSON.stringify({
      id: "evt_x",
      type: "checkout.session.completed",
      created: nowSeconds(),
      account: ACCOUNT,
      data: { object: { id: "cs_9", metadata: {} } },
    });
    const res = await deliver(app, payload);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });
    expect(await gifts(db)).toHaveLength(0);
  });
});

describe("events this product does not handle", () => {
  it("acknowledges them rather than buying days of retries", async () => {
    const { app, db } = buildApp();
    const payload = JSON.stringify({
      id: "evt_3",
      type: "payment_intent.succeeded",
      data: { object: { id: "pi_1" } },
    });
    const res = await deliver(app, payload);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true });
    expect((await settings(db))?.stripeChargesEnabled).toBe(false);
  });
});

const sessionEvent = (
  type: string,
  overrides: {
    account?: string | null;
    session?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
  } = {},
) =>
  JSON.stringify({
    id: `evt_${type}`,
    type,
    created: nowSeconds(),
    account: overrides.account === undefined ? ACCOUNT : overrides.account,
    data: {
      object: {
        id: "cs_1",
        payment_intent: "pi_1",
        metadata: { contributionId: CONTRIBUTION_ID, ...overrides.metadata },
        ...overrides.session,
      },
    },
  });

const chargeRefunded = (
  overrides: { account?: string | null; charge?: Record<string, unknown> } = {},
) =>
  JSON.stringify({
    id: "evt_refund",
    type: "charge.refunded",
    created: nowSeconds(),
    account: overrides.account === undefined ? ACCOUNT : overrides.account,
    data: {
      object: {
        id: "ch_1",
        payment_intent: "pi_1",
        refunded: true,
        amount: 12_500,
        amount_refunded: 12_500,
        ...overrides.charge,
      },
    },
  });

async function seedSettled(app: App, db: ReturnType<typeof buildApp>["db"], familyId: string) {
  seedPending(db, familyId);
  await deliver(app, checkoutCompleted());
}

describe("checkout.session.async_payment_succeeded — the debit that landed days later", () => {
  it("settles a gift whose bank debit finally cleared", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    await deliver(app, checkoutCompleted({ session: { payment_status: "unpaid" } }));
    expect((await gifts(db))[0]?.status).toBe("pending");

    const res = await deliver(
      app,
      sessionEvent("checkout.session.async_payment_succeeded", {
        session: { payment_status: undefined },
      }),
    );

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "settled" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("succeeded");
    expect(gift?.stripePaymentIntentId).toBe("pi_1");
  });

  it("is a no-op once the gift already settled", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    const res = await deliver(app, sessionEvent("checkout.session.async_payment_succeeded"));
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "duplicate" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });
});

describe("the endings where no money moves", () => {
  for (const type of ["checkout.session.async_payment_failed", "checkout.session.expired"]) {
    it(`marks a pending gift failed on ${type}`, async () => {
      const { app, db, familyId } = buildApp();
      seedPending(db, familyId);

      const res = await deliver(app, sessionEvent(type));

      expect(res.status).toBe(200);
      expect(await jsonBody(res)).toEqual({ received: true, outcome: "failed" });
      const [gift] = await gifts(db);
      expect(gift?.status).toBe("failed");
      expect(gift?.stripeCheckoutSessionId).toBe("cs_1");
    });

    it(`cannot un-settle a gift somebody actually gave (${type})`, async () => {
      const { app, db, familyId } = buildApp();
      await seedSettled(app, db, familyId);

      const res = await deliver(app, sessionEvent(type));

      expect(await jsonBody(res)).toEqual({ received: true, outcome: "ignored" });
      expect((await gifts(db))[0]?.status).toBe("succeeded");
    });
  }

  it("closes an attempt that never got its session attached", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId, { sessionId: null });

    const res = await deliver(app, sessionEvent("checkout.session.expired"));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "failed" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("failed");
    expect(gift?.stripeCheckoutSessionId).toBe("cs_1");
  });

  it("refuses a failure aimed at a wedding that does not own the account", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    const res = await deliver(
      app,
      sessionEvent("checkout.session.expired", { account: "acct_someone_else" }),
    );
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "rejected" });
    expect((await gifts(db))[0]?.status).toBe("pending");
  });

  it("refuses a failure aimed at another session", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId, { sessionId: "cs_other" });
    const res = await deliver(app, sessionEvent("checkout.session.expired"));
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "rejected" });
    expect((await gifts(db))[0]?.status).toBe("pending");
  });

  it("writes nothing for an expiry of a session cire never created", async () => {
    const { app, db } = buildApp();
    const res = await deliver(
      app,
      sessionEvent("checkout.session.expired", { metadata: { contributionId: "rct_forged" } }),
    );
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });
    expect(await gifts(db)).toHaveLength(0);
  });
});

describe("charge.refunded — money that went back", () => {
  it("marks a settled gift refunded, found by its payment intent", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);

    const res = await deliver(app, chargeRefunded());

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "refunded" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("refunded");
    expect(gift?.amountMinor).toBe(12_500);
  });

  it("leaves a partly-refunded gift alone", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);

    const res = await deliver(
      app,
      chargeRefunded({ charge: { refunded: false, amount_refunded: 5_000 } }),
    );

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "partial" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it("refuses a refund from an account the wedding does not own", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    const res = await deliver(app, chargeRefunded({ account: "acct_someone_else" }));
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "rejected" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it("ignores a refund of something that never settled", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    const res = await deliver(app, chargeRefunded());
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });
    expect((await gifts(db))[0]?.status).toBe("pending");
  });

  it("settles once and refunds once, however many times Stripe delivers", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    const payload = chargeRefunded();
    expect(await jsonBody(await deliver(app, payload))).toEqual({
      received: true,
      outcome: "refunded",
    });
    expect(await jsonBody(await deliver(app, payload))).toEqual({
      received: true,
      outcome: "ignored",
    });
    expect((await gifts(db))[0]?.status).toBe("refunded");
  });

  it("acknowledges a refund on a charge with no payment intent", async () => {
    const { app } = buildApp();
    const res = await deliver(app, chargeRefunded({ charge: { payment_intent: null } }));
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });
  });
});

const deauthorized = (overrides: { account?: string | null } = {}) =>
  JSON.stringify({
    id: "evt_deauth",
    type: "account.application.deauthorized",
    created: nowSeconds(),
    account: overrides.account === undefined ? ACCOUNT : overrides.account,
    data: { object: { id: "ca_platform", object: "application", name: "cire" } },
  });

const dispute = (
  type: "charge.dispute.created" | "charge.dispute.closed",
  overrides: { account?: string | null; dispute?: Record<string, unknown> } = {},
) =>
  JSON.stringify({
    id: `evt_${type}`,
    type,
    created: nowSeconds(),
    account: overrides.account === undefined ? ACCOUNT : overrides.account,
    data: {
      object: {
        id: "dp_1",
        charge: "ch_1",
        payment_intent: "pi_1",
        status: type === "charge.dispute.created" ? "needs_response" : "lost",
        ...overrides.dispute,
      },
    },
  });

describe("Stripe's figure, in a currency Stripe counts its own way", () => {
  const MISMATCH = "contribution settled at an amount it was not opened at";
  const LARGER = "refund larger than the gift it is on";

  async function settledIn(currency: string, amountMinor: number) {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId, { currency, amountMinor });
    await deliver(app, checkoutCompleted());
    const refund = async (charge: Record<string, unknown>) => {
      let outcome: unknown;
      const logs = await captureLogs(async () => {
        outcome = (
          (await jsonBody(await deliver(app, chargeRefunded({ charge })))) as {
            outcome: unknown;
          }
        ).outcome;
      });
      const [gift] = await gifts(db);
      return { outcome, logs, status: gift?.status, recorded: gift?.refundedAmountMinor };
    };
    return refund;
  }

  it.each([
    ["ISK", 5000, 500_000, false],
    ["ISK", 5000, 5000, true],
    ["ISK", 5000, 12_345, true],
    ["UGX", 50_000, 5_000_000, false],
    ["MGA", 5_000_000, 50_000, false],
    ["MGA", 5_000_000, 5_000_000, true],
    ["HUF", 500_000, 500_000, false],
  ])(
    "in %s, a gift of %i Stripe says was paid as %i warns: %p",
    async (currency, amountMinor, paid, warns) => {
      const { app, db, familyId } = buildApp();
      seedPending(db, familyId, { currency, amountMinor });
      const logs = await captureLogs(() =>
        deliver(
          app,
          checkoutCompleted({
            session: { amount_total: paid, currency: currency.toLowerCase() },
          }),
        ),
      );
      const [gift] = await gifts(db);
      expect(gift?.status).toBe("succeeded");
      expect(gift?.amountMinor).toBe(amountMinor);
      expect(logs.includes(MISMATCH)).toBe(warns);
    },
  );

  it.each([
    ["ISK", 5000, 250_000, 2500],
    ["UGX", 50_000, 100, 1],
    ["MGA", 5_000_000, 25_000, 2_500_000],
    ["HUF", 500_000, 250_050, 250_050],
  ])(
    "in %s, a gift of %i with %i sent back holds %i as refunded",
    async (currency, amountMinor, back, recorded) => {
      const refund = await settledIn(currency, amountMinor);
      const after = await refund({ refunded: false, amount_refunded: back });
      expect(after).toMatchObject({ outcome: "partial", status: "succeeded", recorded });
      expect(after.logs).not.toContain(LARGER);
    },
  );

  it("records no refund it cannot turn back into the gift's currency, and says so", async () => {
    const refund = await settledIn("ISK", 5000);
    const after = await refund({ refunded: false, amount_refunded: 12_345 });
    expect(after).toMatchObject({ outcome: "partial", status: "succeeded", recorded: null });
    expect(after.logs).toContain("refund is no whole amount of the gift's currency");
  });

  it("still closes a gift refunded in full by a figure it cannot turn back", async () => {
    const refund = await settledIn("ISK", 5000);
    const after = await refund({ refunded: true, amount_refunded: 12_345 });
    expect(after).toMatchObject({ outcome: "refunded", status: "refunded", recorded: null });
    expect(after.logs).toContain("refund is no whole amount of the gift's currency");
  });

  it("records no more than the gift when Stripe says more went back, and says so", async () => {
    const refund = await settledIn("AUD", 12_500);
    const after = await refund({ refunded: true, amount_refunded: 20_000 });
    expect(after).toMatchObject({ outcome: "refunded", status: "refunded", recorded: 12_500 });
    expect(after.logs).toContain(LARGER);
  });

  it("records a refund over the gift once, however often Stripe repeats it", async () => {
    const refund = await settledIn("AUD", 12_500);
    const over = { refunded: false, amount_refunded: 20_000 };
    expect(await refund(over)).toMatchObject({ outcome: "partial", recorded: 12_500 });
    const again = await refund(over);
    expect(again).toMatchObject({ outcome: "partial", recorded: 12_500 });
    expect(again.logs).toContain("partial refund carried no new amount");
  });

  it.each([
    ["a part", { refunded: false, amount_refunded: 3500 }, "partial", "succeeded"],
    ["all", { refunded: true, amount_refunded: 3500 }, "refunded", "refunded"],
  ])(
    "takes no figure from a charge in another currency when %s goes back, and says so",
    async (_much, charge, outcome, status) => {
      const refund = await settledIn("ISK", 5000);
      const after = await refund({ ...charge, currency: "eur" });
      expect(after).toMatchObject({ outcome, status, recorded: null });
      expect(after.logs).toContain("refund is in another currency than the gift");
    },
  );

  it("takes the figure of a charge in the gift's currency, as Stripe writes the code", async () => {
    const refund = await settledIn("ISK", 5000);
    const after = await refund({ refunded: false, amount_refunded: 3500, currency: "isk" });
    expect(after).toMatchObject({ outcome: "partial", recorded: 35 });
    expect(after.logs).not.toContain("another currency");
  });

  it("says nothing of a refund of exactly the gift", async () => {
    const refund = await settledIn("AUD", 12_500);
    const after = await refund({ refunded: true, amount_refunded: 12_500 });
    expect(after).toMatchObject({ outcome: "refunded", recorded: 12_500 });
    expect(after.logs).not.toContain(LARGER);
  });
});

describe("account.application.deauthorized — the couple revoked our access", () => {
  it("clears the account and disarms the guest surface", async () => {
    const { app, db } = buildApp();
    await deliver(app, accountUpdated());
    await db
      .update(registrySettings)
      .set({ cashGiftsEnabled: true })
      .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
      .run();

    const res = await deliver(app, deauthorized());

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, matched: true });
    const row = await settings(db);
    expect(row?.stripeAccountId).toBeNull();
    expect(row?.stripeChargesEnabled).toBe(false);
    expect(row?.stripePayoutsEnabled).toBe(false);
    expect(row?.stripeDeauthorizedAccountId).toBe(ACCOUNT);
    expect(row?.stripeDeauthorizedAt).not.toBeNull();
  });

  it("never touches the couple's own intent", async () => {
    const { app, db } = buildApp();
    await db
      .update(registrySettings)
      .set({ cashGiftsEnabled: true })
      .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
      .run();

    await deliver(app, deauthorized());

    expect((await settings(db))?.cashGiftsEnabled).toBe(true);
  });

  it("cannot be re-opened by an account.updated that was in flight", async () => {
    const { app, db } = buildApp();
    await deliver(app, deauthorized());

    const res = await deliver(app, accountUpdated());

    expect(await jsonBody(res)).toEqual({ received: true, matched: false });
    const row = await settings(db);
    expect(row?.stripeAccountId).toBeNull();
    expect(row?.stripeChargesEnabled).toBe(false);
  });

  it("clears only the wedding that owns the account", async () => {
    const { app, db } = buildApp();
    const other = "wed_other";
    const stamp = Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000);
    const now = Temporal.Now.instant();
    db.insert(weddings)
      .values({ id: other, slug: "other", displayName: "Other", createdAt: now, updatedAt: now })
      .run();
    db.insert(registrySettings)
      .values({
        weddingId: other,
        stripeAccountId: "acct_other",
        stripeChargesEnabled: true,
        stripePayoutsEnabled: true,
        stripeAccountUpdatedAt: stamp,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await deliver(app, deauthorized());

    expect(await jsonBody(res)).toEqual({ received: true, matched: true });
    expect((await settings(db))?.stripeAccountId).toBeNull();
    const row = db
      .select()
      .from(registrySettings)
      .where(eq(registrySettings.weddingId, other))
      .get();
    expect(row?.stripeAccountId).toBe("acct_other");
    expect(row?.stripeChargesEnabled).toBe(true);
    expect(row?.stripePayoutsEnabled).toBe(true);
    expect(row?.stripeDeauthorizedAccountId).toBeNull();
    expect(row?.stripeDeauthorizedAt).toBeNull();
    expect(row?.stripeAccountUpdatedAt?.epochMilliseconds).toBe(stamp.epochMilliseconds);
  });

  it("acknowledges a revocation for an account it does not know", async () => {
    const { app, db } = buildApp();
    const res = await deliver(app, deauthorized({ account: "acct_someone_else" }));
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, matched: false });
    expect((await settings(db))?.stripeAccountId).toBe(ACCOUNT);
  });

  it("acknowledges a revocation with no account on the envelope", async () => {
    const { app } = buildApp();
    const res = await deliver(app, deauthorized({ account: null }));
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true });
  });
});

describe("charge.dispute — money held while the bank decides", () => {
  it("holds a settled gift at disputed", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);

    const res = await deliver(app, dispute("charge.dispute.created"));

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "disputed" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("disputed");
    expect(gift?.amountMinor).toBe(12_500);
  });

  it("gives the gift back when the couple win", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    await deliver(app, dispute("charge.dispute.created"));

    const res = await deliver(
      app,
      dispute("charge.dispute.closed", { dispute: { status: "won" } }),
    );

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "restored" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it("refunds it when the couple lose", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    await deliver(app, dispute("charge.dispute.created"));

    const res = await deliver(app, dispute("charge.dispute.closed"));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "refunded" });
    expect((await gifts(db))[0]?.status).toBe("refunded");
  });

  it("refunds a lost dispute whose opening delivery never arrived", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);

    const res = await deliver(app, dispute("charge.dispute.closed"));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "refunded" });
    expect((await gifts(db))[0]?.status).toBe("refunded");
  });

  it("ignores a close that ends an early warning, where no money moved", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);

    const res = await deliver(
      app,
      dispute("charge.dispute.closed", { dispute: { status: "warning_closed" } }),
    );

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "ignored" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it("refuses a dispute from an account the wedding does not own", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    const res = await deliver(app, dispute("charge.dispute.created", { account: "acct_other" }));
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "rejected" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it("holds once, however many times Stripe delivers", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    const payload = dispute("charge.dispute.created");
    expect(await jsonBody(await deliver(app, payload))).toEqual({
      received: true,
      outcome: "disputed",
    });
    expect(await jsonBody(await deliver(app, payload))).toEqual({
      received: true,
      outcome: "ignored",
    });
    expect((await gifts(db))[0]?.status).toBe("disputed");
  });

  it("cannot dispute a gift that never settled", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    const res = await deliver(app, dispute("charge.dispute.created"));
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });
    expect((await gifts(db))[0]?.status).toBe("pending");
  });

  it("acknowledges a dispute with no payment intent to join on", async () => {
    const { app } = buildApp();
    const res = await deliver(
      app,
      dispute("charge.dispute.created", { dispute: { payment_intent: null } }),
    );
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });
  });
});

describe("charge.dispute — events that arrive out of order", () => {
  const DAY = 86_400;
  const FIRST_OPENED = nowSeconds() - 90 * DAY;
  const SECOND_OPENED = nowSeconds() - 20 * DAY;

  const opened = (created: unknown, id = "dp_1") =>
    dispute("charge.dispute.created", { dispute: { id, created } });
  const closed = (status: "won" | "lost", created: unknown, id = "dp_1") =>
    dispute("charge.dispute.closed", { dispute: { id, status, created } });

  async function settled() {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    const send = async (payload: string) => {
      const res = await deliver(app, payload);
      expect(res.status).toBe(200);
      return ((await jsonBody(res)) as { outcome: string }).outcome;
    };
    const gift = async () => {
      const [row] = await gifts(db);
      return {
        status: row?.status,
        wonAt: row?.wonDisputeCreatedAt ? row.wonDisputeCreatedAt.epochMilliseconds / 1000 : null,
      };
    };
    return { db, send, gift };
  }

  it("keeps a won gift when its opening is delivered again", async () => {
    const { send, gift } = await settled();
    expect(await send(opened(FIRST_OPENED))).toBe("disputed");
    expect(await send(closed("won", FIRST_OPENED))).toBe("restored");

    expect(await send(opened(FIRST_OPENED))).toBe("ignored");

    expect(await gift()).toEqual({ status: "succeeded", wonAt: FIRST_OPENED });
  });

  it("keeps a won gift when its opening first arrives after the win", async () => {
    const { send, gift } = await settled();
    expect(await send(closed("won", FIRST_OPENED))).toBe("ignored");
    expect(await gift()).toEqual({ status: "succeeded", wonAt: FIRST_OPENED });

    expect(await send(opened(FIRST_OPENED))).toBe("ignored");

    expect(await gift()).toEqual({ status: "succeeded", wonAt: FIRST_OPENED });
  });

  it("records a win for a dispute opened in the second it is handled", async () => {
    const { send, gift } = await settled();
    const now = nowSeconds();

    await send(closed("won", now));

    expect(await gift()).toEqual({ status: "succeeded", wonAt: now });
  });

  it("holds the gift for a second dispute opened after the first was won", async () => {
    const { send, gift } = await settled();
    await send(opened(FIRST_OPENED));
    await send(closed("won", FIRST_OPENED));

    expect(await send(opened(SECOND_OPENED, "dp_2"))).toBe("disputed");

    expect(await gift()).toEqual({ status: "disputed", wonAt: FIRST_OPENED });
  });

  it.each([
    ["in the order they opened", [FIRST_OPENED, SECOND_OPENED]],
    ["newest first", [SECOND_OPENED, FIRST_OPENED]],
  ] as const)("ignores a late opening of either of two disputes won %s", async (_, wins) => {
    const { send, gift } = await settled();
    for (const created of wins) await send(closed("won", created, `dp_${created}`));

    expect(await send(opened(FIRST_OPENED, `dp_${FIRST_OPENED}`))).toBe("ignored");
    expect(await send(opened(SECOND_OPENED, `dp_${SECOND_OPENED}`))).toBe("ignored");

    expect(await gift()).toEqual({ status: "succeeded", wonAt: SECOND_OPENED });
  });

  it("keeps the gift held when an earlier win is delivered again", async () => {
    const { send, gift } = await settled();
    await send(opened(FIRST_OPENED));
    await send(closed("won", FIRST_OPENED));
    await send(opened(SECOND_OPENED, "dp_2"));

    expect(await send(closed("won", FIRST_OPENED))).toBe("ignored");
    expect(await gift()).toEqual({ status: "disputed", wonAt: FIRST_OPENED });

    expect(await send(closed("won", SECOND_OPENED, "dp_2"))).toBe("restored");
    expect(await gift()).toEqual({ status: "succeeded", wonAt: SECOND_OPENED });
  });

  it("refunds a second dispute that is lost, and stays refunded when its opening is late", async () => {
    const { send, gift } = await settled();
    await send(closed("won", FIRST_OPENED));

    expect(await send(closed("lost", SECOND_OPENED, "dp_2"))).toBe("refunded");
    expect(await send(opened(SECOND_OPENED, "dp_2"))).toBe("ignored");

    expect(await gift()).toEqual({ status: "refunded", wonAt: FIRST_OPENED });
  });

  it("refunds an older dispute that is lost after a newer one was won", async () => {
    const { send, gift } = await settled();
    await send(closed("won", SECOND_OPENED, "dp_2"));

    expect(await send(closed("lost", FIRST_OPENED))).toBe("refunded");

    expect(await gift()).toEqual({ status: "refunded", wonAt: SECOND_OPENED });
  });

  it("writes nothing for a win on a received gift when its opening time is missing", async () => {
    const { db, send } = await settled();
    const statements = recordStatements(db);

    expect(await send(closed("won", undefined))).toBe("ignored");

    expect(statements.filter(({ sql }) => /^update/i.test(sql))).toEqual([]);
  });

  it("records nothing for a dispute that is lost", async () => {
    const { send, gift } = await settled();
    await send(opened(FIRST_OPENED));
    expect(await send(closed("lost", FIRST_OPENED))).toBe("refunded");
    expect(await gift()).toEqual({ status: "refunded", wonAt: null });
  });

  it("keeps a partial refund's amount through a dispute that is won", async () => {
    const { db, send, gift } = await settled();
    await send(chargeRefunded({ charge: { refunded: false, amount_refunded: 2_000 } }));
    await send(opened(FIRST_OPENED));
    await send(closed("won", FIRST_OPENED));

    expect(await send(opened(FIRST_OPENED))).toBe("ignored");

    expect(await gift()).toEqual({ status: "succeeded", wonAt: FIRST_OPENED });
    expect((await gifts(db))[0]?.refundedAmountMinor).toBe(2_000);
  });

  const UNREADABLE = [
    ["missing", undefined],
    ["null", null],
    ["text", String(FIRST_OPENED)],
    ["zero", 0],
    ["a fraction", FIRST_OPENED + 0.5],
    ["in milliseconds", FIRST_OPENED * 1000],
    ["past every date", 1e300],
  ] as const;

  it.each(UNREADABLE)("still holds the gift when the opening time is %s", async (_, created) => {
    const { send, gift } = await settled();
    await send(closed("won", FIRST_OPENED));

    expect(await send(opened(created))).toBe("disputed");

    expect(await gift()).toEqual({ status: "disputed", wonAt: FIRST_OPENED });
  });

  it.each(UNREADABLE)(
    "restores a won gift and records nothing when the opening time is %s",
    async (_, created) => {
      const { send, gift } = await settled();
      await send(opened(FIRST_OPENED));

      expect(await send(closed("won", created))).toBe("restored");
      expect(await gift()).toEqual({ status: "succeeded", wonAt: null });

      expect(await send(closed("won", created))).toBe("ignored");
      expect(await gift()).toEqual({ status: "succeeded", wonAt: null });
      expect(await send(opened(SECOND_OPENED, "dp_2"))).toBe("disputed");
    },
  );
});

describe("charge.dispute — an inquiry before any dispute", () => {
  const DAY = 86_400;
  const INQUIRED = nowSeconds() - 90 * DAY;
  const DISPUTED = nowSeconds() - 20 * DAY;

  const inquiryOpened = () =>
    dispute("charge.dispute.created", {
      dispute: { status: "warning_needs_response", created: INQUIRED },
    });
  const inquiryClosed = () =>
    dispute("charge.dispute.closed", { dispute: { status: "warning_closed", created: INQUIRED } });

  async function settled() {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    const send = async (payload: string) =>
      ((await jsonBody(await deliver(app, payload))) as { outcome: string }).outcome;
    const status = async () => (await gifts(db))[0]?.status;
    return { db, send, status };
  }

  it("gives the gift back when the inquiry closes", async () => {
    const { send, status } = await settled();
    expect(await send(inquiryOpened())).toBe("disputed");

    expect(await send(inquiryClosed())).toBe("restored");

    expect(await status()).toBe("succeeded");
  });

  it("keeps a received gift when the inquiry's opening arrives after its close", async () => {
    const { send, status } = await settled();
    expect(await send(inquiryClosed())).toBe("ignored");

    expect(await send(inquiryOpened())).toBe("ignored");

    expect(await status()).toBe("succeeded");
  });

  it.each([
    ["lost", "refunded", "refunded"],
    ["won", "restored", "succeeded"],
  ] as const)(
    "holds an inquiry that becomes a full dispute until it is %s",
    async (verdict, outcome, ended) => {
      const { send, status } = await settled();
      await send(inquiryOpened());
      expect(
        await send(
          dispute("charge.dispute.created", {
            dispute: { status: "needs_response", created: INQUIRED },
          }),
        ),
      ).toBe("ignored");
      expect(await status()).toBe("disputed");

      expect(
        await send(
          dispute("charge.dispute.closed", { dispute: { status: verdict, created: INQUIRED } }),
        ),
      ).toBe(outcome);
      expect(await status()).toBe(ended);
    },
  );

  it.each([
    ["lost", "refunded"],
    ["won", "succeeded"],
  ] as const)(
    "holds the gift for a full dispute opened after the inquiry closed, until it is %s",
    async (verdict, ended) => {
      const { send, status } = await settled();
      await send(inquiryOpened());
      await send(inquiryClosed());

      expect(
        await send(
          dispute("charge.dispute.created", { dispute: { id: "dp_2", created: DISPUTED } }),
        ),
      ).toBe("disputed");
      expect(await status()).toBe("disputed");

      await send(
        dispute("charge.dispute.closed", {
          dispute: { id: "dp_2", status: verdict, created: DISPUTED },
        }),
      );
      expect(await status()).toBe(ended);
    },
  );

  it("refunds a gift the couple refund in full while the inquiry is open", async () => {
    const { send, status } = await settled();
    await send(inquiryOpened());

    expect(await send(chargeRefunded())).toBe("refunded");
    expect(await send(inquiryClosed())).toBe("ignored");

    expect(await status()).toBe("refunded");
  });

  it("records a partial refund made while the inquiry is open, and keeps the gift held", async () => {
    const { db, send, status } = await settled();
    await send(inquiryOpened());

    const partial = chargeRefunded({ charge: { refunded: false, amount_refunded: 2_000 } });
    expect(await send(partial)).toBe("partial");

    expect(await status()).toBe("disputed");
    expect((await gifts(db))[0]?.refundedAmountMinor).toBe(2_000);
  });

  it("refunds a gift whose inquiry closes while its refund is being written", async () => {
    const { db, send, status } = await settled();
    await send(inquiryOpened());
    beforeStatement(db, /^update "registry_contributions"/, () =>
      db
        .update(registryContributions)
        .set({ status: "succeeded" })
        .where(eq(registryContributions.id, CONTRIBUTION_ID))
        .run(),
    );

    expect(await send(chargeRefunded())).toBe("refunded");

    expect(await status()).toBe("refunded");
  });
});

describe("the body is bounded as it arrives", () => {
  function streamOf(chunks: readonly Uint8Array[]) {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
  }

  async function deliverStream(app: App, payload: string, chunks: readonly Uint8Array[]) {
    const at = nowSeconds();
    return app.fetch(
      new Request("http://localhost/api/stripe/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": `t=${at},v1=${await hmacHex(SECRET, `${at}.${payload}`)}`,
        },
        body: streamOf(chunks),
        duplex: "half",
      } as RequestInit),
    );
  }

  function padded(bytes: number) {
    return JSON.stringify({
      id: "evt_bound",
      type: "invoice.paid",
      created: nowSeconds(),
      data: { object: { note: "x".repeat(bytes) } },
    });
  }

  it("refuses an oversized body that declares no length", async () => {
    const { app } = buildApp();
    const payload = padded(80 * 1024);
    const res = await deliverStream(app, payload, [new TextEncoder().encode(payload)]);
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "invalid_signature", reason: "malformed" });
  });

  it("counts bytes, not UTF-16 code units", async () => {
    const { app } = buildApp();
    const payload = JSON.stringify({
      id: "evt_wide",
      type: "invoice.paid",
      created: nowSeconds(),
      data: { object: { note: "な".repeat(30_000) } },
    });
    expect(payload.length).toBeLessThan(64 * 1024);
    const bytes = new TextEncoder().encode(payload);
    expect(bytes.byteLength).toBeGreaterThan(64 * 1024);

    const res = await deliverStream(app, payload, [bytes]);
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "invalid_signature", reason: "malformed" });
  });

  it("verifies a signed body whose characters straddle two chunks", async () => {
    const { app } = buildApp();
    const payload = JSON.stringify({
      id: "evt_split",
      type: "invoice.paid",
      created: nowSeconds(),
      data: { object: { note: "な".repeat(64) } },
    });
    const bytes = new TextEncoder().encode(payload);
    const cut = bytes.findIndex((b, i) => i > 0 && (b & 0b1100_0000) === 0b1000_0000);
    expect(cut).toBeGreaterThan(0);

    const res = await deliverStream(app, payload, [bytes.slice(0, cut), bytes.slice(cut)]);
    expect(res.status).toBe(200);
  });

  it("still refuses on the declared length, before a byte is buffered", async () => {
    const { app } = buildApp();
    const res = await deliver(app, padded(80 * 1024));
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "invalid_signature", reason: "malformed" });
  });
});

describe("a soft-deleted wedding's gifts", () => {
  it("still settle: money that moves is recorded, so a restore finds it", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    db.update(weddings)
      .set({ deletedAt: Temporal.Now.instant(), deletedByOsnProfileId: "usr_owner" })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();

    const res = await deliver(app, checkoutCompleted());

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "settled" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });
});

describe("refund and dispute events for a gift cire has no row for", () => {
  it.each([
    ["refund", () => chargeRefunded()],
    ["dispute", () => dispute("charge.dispute.created")],
  ] as const)("acknowledges a %s, and logs and counts it", async (event, payload) => {
    const { app } = buildApp();
    const attrs = { event, account: "express" };
    const before = await counterValue(CIRE_METRICS.registryStripeUnmatched, attrs);
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await deliver(app, payload());
    });
    expect(res?.status).toBe(200);
    expect(await jsonBody(res!)).toEqual({ received: true, outcome: "unknown" });
    expect(await counterValue(CIRE_METRICS.registryStripeUnmatched, attrs)).toBe(before + 1);
    expect(logs).toContain("stripe webhook: money event for a gift cire has no row for");
  });
});

describe("a Standard account's own business on the gift endpoint", () => {
  const standard = (db: ReturnType<typeof buildApp>["db"]) =>
    db
      .update(registrySettings)
      .set({ stripeAccountType: "standard" })
      .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
      .run();

  it("settles no gift that stored no session, whatever id the session names", async () => {
    const { app, db, familyId } = buildApp();
    standard(db);
    seedPending(db, familyId, { sessionId: null });
    const res = await deliver(app, checkoutCompleted({ session: { id: "cs_couple_made" } }));
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "rejected" });
    expect((await gifts(db))[0]?.status).toBe("pending");
  });

  it("closes no gift that stored no session when a session of the account's ends", async () => {
    const { app, db, familyId } = buildApp();
    standard(db);
    seedPending(db, familyId, { sessionId: null });
    const ended = JSON.parse(checkoutCompleted({ session: { id: "cs_couple_made" } })) as Record<
      string,
      unknown
    >;
    for (const type of ["checkout.session.expired", "checkout.session.async_payment_failed"]) {
      const res = await deliver(app, JSON.stringify({ ...ended, type }));
      expect(await jsonBody(res)).toEqual({ received: true, outcome: "rejected" });
    }
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("pending");
    expect(gift?.stripeCheckoutSessionId ?? null).toBeNull();
  });

  it("still closes a Standard gift whose session it stored", async () => {
    const { app, db, familyId } = buildApp();
    standard(db);
    seedPending(db, familyId);
    const ended = JSON.parse(checkoutCompleted()) as Record<string, unknown>;
    const res = await deliver(app, JSON.stringify({ ...ended, type: "checkout.session.expired" }));
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "failed" });
  });

  it("still settles a Standard gift whose session it stored", async () => {
    const { app, db, familyId } = buildApp();
    standard(db);
    seedPending(db, familyId);
    expect(await jsonBody(await deliver(app, checkoutCompleted()))).toEqual({
      received: true,
      outcome: "settled",
    });
  });

  it.each([
    ["refund", () => chargeRefunded()],
    ["dispute", () => dispute("charge.dispute.created")],
  ] as const)("counts a %s on its own charge without raising it", async (event, payload) => {
    const { app, db } = buildApp();
    standard(db);
    const attrs = { event, account: "standard" };
    const before = await counterValue(CIRE_METRICS.registryStripeUnmatched, attrs);
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await deliver(app, payload());
    });
    expect(await jsonBody(res!)).toEqual({ received: true, outcome: "unknown" });
    expect(await counterValue(CIRE_METRICS.registryStripeUnmatched, attrs)).toBe(before + 1);
    expect(logs).not.toContain("stripe webhook: money event for a gift cire has no row for");
    expect(logs).toContain("money event on a Standard account's own charge");
  });

  it("acknowledges an ended session naming no gift of cire's before any read", async () => {
    const { app, db } = buildApp();
    const statements = recordStatements(db);
    const ended = JSON.parse(
      checkoutCompleted({
        session: { client_reference_id: "order_1001" },
        metadata: { contributionId: "order_1001" },
      }),
    ) as Record<string, unknown>;
    const res = await deliver(app, JSON.stringify({ ...ended, type: "checkout.session.expired" }));
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });
    expect(statements).toEqual([]);
  });

  it("acknowledges a session naming no gift of cire's before any read", async () => {
    const { app, db } = buildApp();
    const statements = recordStatements(db);
    const res = await deliver(
      app,
      checkoutCompleted({
        session: { client_reference_id: "order_1001" },
        metadata: { contributionId: "order_1001" },
      }),
    );
    expect(await jsonBody(res)).toEqual({ received: true, outcome: "unknown" });
    expect(statements).toEqual([]);
  });
});

describe("one account taking gifts for two weddings", () => {
  const PARTY = "wed_party";
  const PARTY_FAMILY = "fam_party";

  function shareAccount(db: ReturnType<typeof buildApp>["db"]) {
    const now = Temporal.Now.instant();
    db.insert(weddings)
      .values({ id: PARTY, slug: "party", displayName: "Party", createdAt: now, updatedAt: now })
      .run();
    db.insert(registrySettings)
      .values({
        weddingId: PARTY,
        published: true,
        cashGiftsEnabled: true,
        stripeAccountId: ACCOUNT,
        stripeChargesEnabled: false,
        stripePayoutsEnabled: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(families)
      .values({
        id: PARTY_FAMILY,
        weddingId: PARTY,
        publicId: "PARTY-FAMILY-01",
        familyName: "Okafor",
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  const row = (db: ReturnType<typeof buildApp>["db"], weddingId: string) =>
    db.select().from(registrySettings).where(eq(registrySettings.weddingId, weddingId)).get();

  it("caches what Stripe says on every wedding that names the account", async () => {
    const { app, db } = buildApp();
    shareAccount(db);

    const res = await deliver(app, accountUpdated());

    expect(await jsonBody(res)).toEqual({ received: true, matched: true });
    for (const weddingId of [BOOTSTRAP_WEDDING_ID, PARTY]) {
      expect(row(db, weddingId)?.stripeChargesEnabled, weddingId).toBe(true);
      expect(row(db, weddingId)?.stripePayoutsEnabled, weddingId).toBe(true);
    }
  });

  it("clears the account from every wedding when Stripe revokes it", async () => {
    const { app, db } = buildApp();
    shareAccount(db);

    const res = await deliver(app, deauthorized());

    expect(await jsonBody(res)).toEqual({ received: true, matched: true });
    for (const weddingId of [BOOTSTRAP_WEDDING_ID, PARTY]) {
      const cleared = row(db, weddingId);
      expect(cleared?.stripeAccountId, weddingId).toBeNull();
      expect(cleared?.stripeConnectedByOsnProfileId, weddingId).toBeNull();
      expect(cleared?.stripeChargesEnabled, weddingId).toBe(false);
      expect(cleared?.stripeDeauthorizedAccountId, weddingId).toBe(ACCOUNT);
      expect(cleared?.cashGiftsEnabled, weddingId).toBe(weddingId === PARTY);
    }
  });

  it("settles a gift on either wedding, and refunds the other's", async () => {
    const { app, db, familyId } = buildApp();
    shareAccount(db);
    await seedSettled(app, db, familyId);
    seedPending(db, PARTY_FAMILY, { id: "rct_party", sessionId: "cs_party", weddingId: PARTY });

    const settled = await deliver(
      app,
      checkoutCompleted({
        session: { id: "cs_party", payment_intent: "pi_party" },
        metadata: { contributionId: "rct_party" },
      }),
    );
    expect(await jsonBody(settled)).toEqual({ received: true, outcome: "settled" });

    const refunded = await deliver(app, chargeRefunded());
    expect(await jsonBody(refunded)).toEqual({ received: true, outcome: "refunded" });

    const byId = new Map((await gifts(db)).map((g) => [g.id, g]));
    expect(byId.get("rct_party")?.status).toBe("succeeded");
    expect(byId.get("rct_party")?.weddingId).toBe(PARTY);
    expect(byId.get(CONTRIBUTION_ID)?.status).toBe("refunded");
  });

  it("keeps the account on the other wedding when one wedding is deleted", async () => {
    const { app, db } = buildApp();
    shareAccount(db);
    db.delete(weddings).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
    expect(row(db, BOOTSTRAP_WEDDING_ID)).toBeUndefined();

    const res = await deliver(app, accountUpdated());

    expect(await jsonBody(res)).toEqual({ received: true, matched: true });
    expect(row(db, PARTY)?.stripeAccountId).toBe(ACCOUNT);
    expect(row(db, PARTY)?.stripeChargesEnabled).toBe(true);
  });
});

describe("deliveries that race each other", () => {
  const UPDATE = /^update "registry_contributions"/;
  const setRow = (db: ReturnType<typeof buildApp>["db"], set: Record<string, unknown>) =>
    db
      .update(registryContributions)
      .set(set)
      .where(eq(registryContributions.id, CONTRIBUTION_ID))
      .run();

  it("leaves a gift settled when an unpaid completion races the debit that cleared", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    beforeStatement(db, UPDATE, () => setRow(db, { status: "succeeded" }));

    const res = await deliver(app, checkoutCompleted({ session: { payment_status: "unpaid" } }));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "duplicate" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it("leaves a gift settled when an expiry races its settlement", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    beforeStatement(db, UPDATE, () => setRow(db, { status: "succeeded" }));

    const res = await deliver(app, sessionEvent("checkout.session.expired"));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "ignored" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it.each([
    ["a settle", () => checkoutCompleted(), "settle"],
    ["an expiry", () => sessionEvent("checkout.session.expired"), "expiry"],
  ] as const)(
    "leaves a gift settled when %s adopting its session races its settlement",
    async (_, payload, writer) => {
      const { app, db, familyId } = buildApp();
      seedPending(db, familyId, { sessionId: null });
      beforeStatement(db, UPDATE, () => setRow(db, { status: "succeeded" }));

      let res: Response | undefined;
      const logs = await captureLogs(async () => {
        res = await deliver(app, payload());
      });

      expect(await jsonBody(res!)).toEqual({ received: true, outcome: "rejected" });
      const [gift] = await gifts(db);
      expect(gift?.status).toBe("succeeded");
      expect(gift?.stripeCheckoutSessionId).toBeNull();
      expect(logs).toContain(
        `${writer} found the gift already off pending while adopting its checkout session`,
      );
      expect(logs).not.toContain("lost the race to adopt a checkout session");
    },
  );

  it("never records a smaller refund over a larger one that landed first", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    await deliver(app, chargeRefunded({ charge: { refunded: false, amount_refunded: 2_000 } }));
    beforeStatement(db, UPDATE, () => setRow(db, { refundedAmountMinor: 8_000 }));

    await deliver(app, chargeRefunded({ charge: { refunded: false, amount_refunded: 5_000 } }));

    const [gift] = await gifts(db);
    expect(gift?.refundedAmountMinor).toBe(8_000);
    expect(gift?.status).toBe("succeeded");
  });

  it("refunds a gift in full when a dispute opened while the refund was being written", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    beforeStatement(db, UPDATE, () => setRow(db, { status: "disputed" }));

    const res = await deliver(app, chargeRefunded());

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "refunded" });
    expect((await gifts(db))[0]?.status).toBe("refunded");
  });

  const partialRefund = () =>
    chargeRefunded({ charge: { refunded: false, amount_refunded: 2_000 } });

  it("ignores a refund when the dispute was lost while it was being written", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    beforeStatement(db, UPDATE, () => setRow(db, { status: "refunded" }));

    const res = await deliver(app, partialRefund());

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "ignored" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("refunded");
    expect(gift?.refundedAmountMinor).toBeNull();
  });

  it("records a partial refund when a dispute opened while it was being written", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    beforeStatement(db, UPDATE, () => setRow(db, { status: "disputed" }));

    const res = await deliver(app, partialRefund());

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "partial" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("disputed");
    expect(gift?.refundedAmountMinor).toBe(2_000);
  });

  it.each([
    ["a full refund", chargeRefunded, "refunded", 12_500],
    ["a partial refund", partialRefund, "succeeded", 2_000],
  ] as const)(
    "keeps %s that raced the dispute's opening once the dispute is won",
    async (_, refund, ended, amount) => {
      const { app, db, familyId } = buildApp();
      await seedSettled(app, db, familyId);
      beforeStatement(db, UPDATE, () => setRow(db, { status: "disputed" }));
      await deliver(app, refund());

      await deliver(app, dispute("charge.dispute.closed", { dispute: { status: "won" } }));

      const [gift] = await gifts(db);
      expect(gift?.status).toBe(ended);
      expect(gift?.refundedAmountMinor).toBe(amount);
    },
  );

  it("refunds a gift whose dispute opened while its lost close was being written", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    beforeStatement(db, UPDATE, () => setRow(db, { status: "disputed" }));

    const res = await deliver(app, dispute("charge.dispute.closed"));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "refunded" });
    expect((await gifts(db))[0]?.status).toBe("refunded");
  });

  it.each([
    ["won", "refunded"],
    ["lost", "failed"],
  ] as const)("a dispute that closes %s leaves a %s gift as it is", async (status, ended) => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    setRow(db, { status: ended });

    const res = await deliver(app, dispute("charge.dispute.closed", { dispute: { status } }));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "ignored" });
    expect((await gifts(db))[0]?.status).toBe(ended);
  });

  it("does not call a gift disputed when a refund took hold of it first", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    beforeStatement(db, UPDATE, () => setRow(db, { status: "refunded" }));

    const res = await deliver(app, dispute("charge.dispute.created"));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "ignored" });
    expect((await gifts(db))[0]?.status).toBe("refunded");
  });

  const OPENED = nowSeconds() - 90 * 86_400;
  const openedAt = Temporal.Instant.fromEpochMilliseconds(OPENED * 1000);

  it("keeps a gift whose dispute was won while its late opening was being written", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    beforeStatement(db, UPDATE, () => setRow(db, { wonDisputeCreatedAt: openedAt }));

    const res = await deliver(
      app,
      dispute("charge.dispute.created", { dispute: { created: OPENED } }),
    );

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "ignored" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it("restores a gift whose dispute opened while its win was being written", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    beforeStatement(db, UPDATE, () => setRow(db, { status: "disputed" }));

    const res = await deliver(
      app,
      dispute("charge.dispute.closed", { dispute: { status: "won", created: OPENED } }),
    );

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "restored" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("succeeded");
    expect(gift?.wonDisputeCreatedAt?.epochMilliseconds).toBe(openedAt.epochMilliseconds);
  });

  it("keeps the newer win when an older one was read before it landed", async () => {
    const { app, db, familyId } = buildApp();
    await seedSettled(app, db, familyId);
    const newer = openedAt.add({ hours: 24 });
    beforeStatement(db, UPDATE, () => setRow(db, { wonDisputeCreatedAt: newer }));

    const res = await deliver(
      app,
      dispute("charge.dispute.closed", { dispute: { status: "won", created: OPENED } }),
    );

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "ignored" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("succeeded");
    expect(gift?.wonDisputeCreatedAt?.epochMilliseconds).toBe(newer.epochMilliseconds);
  });
});

describe("a gift keeps the account it was paid into", () => {
  const PAID_INTO = ACCOUNT;
  const NOW_NAMED = "acct_now_named";
  const UNRELATED = "acct_unrelated";

  type Db = ReturnType<typeof buildApp>["db"];

  const moveWeddingTo = (
    db: Db,
    account: string,
    type: "express" | "standard" | null = null,
  ): void => {
    db.update(registrySettings)
      .set({ stripeAccountId: account, stripeAccountType: type })
      .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
      .run();
  };

  const recordGiftAccount = (
    db: Db,
    account: string | null,
    type: "express" | "standard" | null = null,
  ): void => {
    db.update(registryContributions)
      .set({ stripeAccountId: account, stripeAccountType: type })
      .where(eq(registryContributions.id, CONTRIBUTION_ID))
      .run();
  };

  async function receivedThenMoved(app: App, db: Db, familyId: string) {
    seedPending(db, familyId);
    recordGiftAccount(db, PAID_INTO, "express");
    expect(await jsonBody(await deliver(app, checkoutCompleted()))).toEqual({
      received: true,
      outcome: "settled",
    });
    moveWeddingTo(db, NOW_NAMED);
  }

  it("refunds a gift on the account it was paid into after the wedding moved", async () => {
    const { app, db, familyId } = buildApp();
    await receivedThenMoved(app, db, familyId);

    const res = await deliver(app, chargeRefunded({ account: PAID_INTO }));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "refunded" });
    expect((await gifts(db))[0]?.status).toBe("refunded");
  });

  it("holds and then closes a dispute on the account it was paid into after the wedding moved", async () => {
    const { app, db, familyId } = buildApp();
    await receivedThenMoved(app, db, familyId);

    const opened = await deliver(app, dispute("charge.dispute.created", { account: PAID_INTO }));
    expect(await jsonBody(opened)).toEqual({ received: true, outcome: "disputed" });
    expect((await gifts(db))[0]?.status).toBe("disputed");

    const closed = await deliver(app, dispute("charge.dispute.closed", { account: PAID_INTO }));
    expect(await jsonBody(closed)).toEqual({ received: true, outcome: "refunded" });
    expect((await gifts(db))[0]?.status).toBe("refunded");
  });

  it("settles a delayed debit on the account it was paid into after the wedding moved", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    recordGiftAccount(db, PAID_INTO, "express");
    moveWeddingTo(db, NOW_NAMED);

    const res = await deliver(
      app,
      sessionEvent("checkout.session.async_payment_succeeded", { account: PAID_INTO }),
    );

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "settled" });
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it.each(["checkout.session.expired", "checkout.session.async_payment_failed"])(
    "closes a gift on the account it was paid into after the wedding moved (%s)",
    async (type) => {
      const { app, db, familyId } = buildApp();
      seedPending(db, familyId);
      recordGiftAccount(db, PAID_INTO, "express");
      moveWeddingTo(db, NOW_NAMED);

      const res = await deliver(app, sessionEvent(type, { account: PAID_INTO }));

      expect(await jsonBody(res)).toEqual({ received: true, outcome: "failed" });
      expect((await gifts(db))[0]?.status).toBe("failed");
    },
  );

  it.each([
    ["the account the wedding names now", NOW_NAMED],
    ["an unrelated account", UNRELATED],
  ] as const)("lets no event from %s move a gift paid into another", async (_label, from) => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    recordGiftAccount(db, PAID_INTO, "express");
    moveWeddingTo(db, NOW_NAMED);
    for (const payload of [
      checkoutCompleted({ account: from }),
      sessionEvent("checkout.session.async_payment_succeeded", { account: from }),
      sessionEvent("checkout.session.expired", { account: from }),
    ]) {
      expect(await jsonBody(await deliver(app, payload))).toEqual({
        received: true,
        outcome: "rejected",
      });
    }
    expect((await gifts(db))[0]?.status).toBe("pending");

    moveWeddingTo(db, PAID_INTO);
    await deliver(app, checkoutCompleted());
    moveWeddingTo(db, NOW_NAMED);
    for (const payload of [
      chargeRefunded({ account: from }),
      dispute("charge.dispute.created", { account: from }),
      dispute("charge.dispute.closed", { account: from }),
    ]) {
      expect(await jsonBody(await deliver(app, payload))).toEqual({
        received: true,
        outcome: "rejected",
      });
    }
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it("matches a gift with no recorded account through the account the wedding names", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    recordGiftAccount(db, null);

    expect(await jsonBody(await deliver(app, checkoutCompleted()))).toEqual({
      received: true,
      outcome: "settled",
    });
    expect(await jsonBody(await deliver(app, chargeRefunded()))).toEqual({
      received: true,
      outcome: "refunded",
    });
    expect((await gifts(db))[0]?.status).toBe("refunded");
  });

  it("lets no account the wedding does not name move a gift with no recorded account", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId);
    recordGiftAccount(db, null);
    for (const payload of [
      checkoutCompleted({ account: UNRELATED }),
      sessionEvent("checkout.session.expired", { account: UNRELATED }),
    ]) {
      expect(await jsonBody(await deliver(app, payload))).toEqual({
        received: true,
        outcome: "rejected",
      });
    }
    expect((await gifts(db))[0]?.status).toBe("pending");

    await deliver(app, checkoutCompleted());
    for (const payload of [
      chargeRefunded({ account: UNRELATED }),
      dispute("charge.dispute.created", { account: UNRELATED }),
    ]) {
      expect(await jsonBody(await deliver(app, payload))).toEqual({
        received: true,
        outcome: "rejected",
      });
    }
    expect((await gifts(db))[0]?.status).toBe("succeeded");
  });

  it("adopts no session for a gift with no recorded account on a Standard wedding", async () => {
    const { app, db, familyId } = buildApp();
    moveWeddingTo(db, ACCOUNT, "standard");
    seedPending(db, familyId, { sessionId: null });
    recordGiftAccount(db, null);

    const res = await deliver(app, checkoutCompleted({ session: { id: "cs_couple_made" } }));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "rejected" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("pending");
    expect(gift?.stripeCheckoutSessionId ?? null).toBeNull();
  });

  it("adopts no session for a Standard gift after its wedding moved to an Express account", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId, { sessionId: null });
    recordGiftAccount(db, PAID_INTO, "standard");
    moveWeddingTo(db, NOW_NAMED, "express");

    const completed = checkoutCompleted({ session: { id: "cs_couple_made" } });
    const settle = await deliver(app, completed);
    const expired = await deliver(
      app,
      JSON.stringify({
        ...(JSON.parse(completed) as Record<string, unknown>),
        type: "checkout.session.expired",
      }),
    );

    expect(await jsonBody(settle)).toEqual({ received: true, outcome: "rejected" });
    expect(await jsonBody(expired)).toEqual({ received: true, outcome: "rejected" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("pending");
    expect(gift?.stripeCheckoutSessionId ?? null).toBeNull();
  });

  it("adopts no session for a gift whose recorded type is missing when a wedding names its account as Standard", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId, { sessionId: null });
    recordGiftAccount(db, PAID_INTO, null);
    moveWeddingTo(db, PAID_INTO, "standard");

    const res = await deliver(app, checkoutCompleted({ session: { id: "cs_couple_made" } }));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "rejected" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("pending");
    expect(gift?.stripeCheckoutSessionId ?? null).toBeNull();
  });

  it("reads a gift's unrecorded type as Express, whatever the wedding's account is now", async () => {
    const { app, db, familyId } = buildApp();
    seedPending(db, familyId, { sessionId: null });
    recordGiftAccount(db, PAID_INTO, null);
    moveWeddingTo(db, NOW_NAMED, "standard");

    const res = await deliver(app, checkoutCompleted({ account: PAID_INTO }));

    expect(await jsonBody(res)).toEqual({ received: true, outcome: "settled" });
    const [gift] = await gifts(db);
    expect(gift?.status).toBe("succeeded");
    expect(gift?.stripeCheckoutSessionId).toBe("cs_1");
  });
});

describe("an account a wedding retired", () => {
  const RETIRED = "acct_retired";

  function retiredRow(
    db: ReturnType<typeof buildApp>["db"],
    id: string,
    over: { type?: "express" | "standard" | null; connectedAt?: Temporal.Instant | null } = {},
  ) {
    db.insert(registryRetiredAccounts)
      .values({
        id,
        weddingId: BOOTSTRAP_WEDDING_ID,
        stripeAccountId: RETIRED,
        stripeAccountType: over.type === undefined ? "standard" : over.type,
        stripeConnectedAt: over.connectedAt ? over.connectedAt : null,
        retiredAt: Temporal.Now.instant(),
        reason: "replaced",
      })
      .run();
  }

  const releasedAt = (db: ReturnType<typeof buildApp>["db"]) =>
    Object.fromEntries(
      db
        .select({ id: registryRetiredAccounts.id, releasedAt: registryRetiredAccounts.releasedAt })
        .from(registryRetiredAccounts)
        .all()
        .map((r) => [r.id, r.releasedAt?.epochMilliseconds ?? null]),
    );

  const deauthorizedAt = (created: number) =>
    JSON.stringify({
      id: `evt_deauth_${created}`,
      type: "account.application.deauthorized",
      created,
      account: RETIRED,
      data: { object: { id: "ca_platform", object: "application", name: "cire" } },
    });

  it("counts a Standard account's own refund without raising it", async () => {
    const { app, db } = buildApp();
    retiredRow(db, "rra_one");
    const attrs = { event: "refund", account: "standard" };
    const before = await counterValue(CIRE_METRICS.registryStripeUnmatched, attrs);
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await deliver(app, chargeRefunded({ account: RETIRED }));
    });
    expect(await jsonBody(res!)).toEqual({ received: true, outcome: "unknown" });
    expect(await counterValue(CIRE_METRICS.registryStripeUnmatched, attrs)).toBe(before + 1);
    expect(logs).toContain("money event on a Standard account's own charge");
    expect(logs).not.toContain("stripe webhook: money event for a gift cire has no row for");
  });

  it("counts an account nothing names or retired as unknown", async () => {
    const { app } = buildApp();
    const attrs = { event: "refund", account: "unknown" };
    const before = await counterValue(CIRE_METRICS.registryStripeUnmatched, attrs);
    await deliver(app, chargeRefunded({ account: "acct_nobody_knows" }));
    expect(await counterValue(CIRE_METRICS.registryStripeUnmatched, attrs)).toBe(before + 1);
  });

  it("still raises a missing gift on a retired Express account", async () => {
    const { app, db } = buildApp();
    retiredRow(db, "rra_one", { type: null });
    const attrs = { event: "dispute", account: "express" };
    const before = await counterValue(CIRE_METRICS.registryStripeUnmatched, attrs);
    const logs = await captureLogs(async () => {
      await deliver(app, dispute("charge.dispute.created", { account: RETIRED }));
    });
    expect(await counterValue(CIRE_METRICS.registryStripeUnmatched, attrs)).toBe(before + 1);
    expect(logs).toContain("stripe webhook: money event for a gift cire has no row for");
  });

  it("releases the rows connected before Stripe's deauthorization, and not one connected after", async () => {
    const { app, db } = buildApp();
    const created = nowSeconds();
    retiredRow(db, "rra_before", {
      connectedAt: Temporal.Instant.fromEpochMilliseconds((created - 86_400) * 1000),
    });
    retiredRow(db, "rra_unknown", { connectedAt: null });
    retiredRow(db, "rra_after", {
      connectedAt: Temporal.Instant.fromEpochMilliseconds((created + 3_600) * 1000),
    });

    const res = await deliver(app, deauthorizedAt(created));
    expect(await jsonBody(res)).toEqual({ received: true, matched: false });
    expect(releasedAt(db)).toEqual({
      rra_before: created * 1000,
      rra_unknown: created * 1000,
      rra_after: null,
    });

    const later = created + 7_200;
    await deliver(app, deauthorizedAt(later));
    expect(releasedAt(db)).toEqual({
      rra_before: created * 1000,
      rra_unknown: created * 1000,
      rra_after: later * 1000,
    });
  });

  it("releases a row with no connect time as of 1970 when created is no moment", async () => {
    const { app, db } = buildApp();
    retiredRow(db, "rra_unknown", { connectedAt: null });
    retiredRow(db, "rra_known", {
      connectedAt: Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000),
    });

    await deliver(app, deauthorizedAt(1e300));

    expect(releasedAt(db)).toEqual({ rra_unknown: 0, rra_known: null });
  });
});

describe("an event from the second a stored time falls in", () => {
  const STORED = 1_700_000_000;
  const enable = (created: number) =>
    JSON.stringify({
      id: "evt_same_second",
      type: "account.updated",
      created,
      data: { object: { id: ACCOUNT, charges_enabled: true } },
    });
  const revoke = (created: number) =>
    JSON.stringify({
      id: "evt_same_second",
      type: "account.application.deauthorized",
      created,
      account: ACCOUNT,
      data: { object: {} },
    });

  it.each([
    [STORED, true],
    [STORED - 1, false],
  ])("account.updated created at %i: applied %p", async (created, applied) => {
    const { app, db } = buildApp();
    db.$client.query("UPDATE registry_settings SET stripe_account_updated_at = ?").run(STORED);

    const res = await deliver(app, enable(created));

    expect(await jsonBody(res)).toEqual({ received: true, matched: applied });
    expect((await settings(db))?.stripeChargesEnabled).toBe(applied);
  });

  it.each([
    [STORED, null, STORED],
    [STORED - 1, ACCOUNT, null],
  ])("a revocation created at %i leaves account %p", async (created, account, released) => {
    const { app, db } = buildApp();
    db.$client.query("UPDATE registry_settings SET stripe_connected_at = ?").run(STORED);
    db.$client
      .query(
        `INSERT INTO registry_retired_accounts
           (id, wedding_id, stripe_account_id, stripe_connected_at, retired_at, reason)
         VALUES ('rra_same', ?, ?, ?, ?, 'replaced')`,
      )
      .run(BOOTSTRAP_WEDDING_ID, ACCOUNT, STORED, STORED);

    await deliver(app, revoke(created));

    expect((await settings(db))?.stripeAccountId).toBe(account);
    expect(
      db.$client.query("SELECT released_at AS at FROM registry_retired_accounts").get(),
    ).toEqual({ at: released });
  });
});

describe("an event whose created is no moment", () => {
  const state = (db: ReturnType<typeof buildApp>["db"]) =>
    db.$client
      .query(
        `SELECT stripe_account_id AS account, stripe_charges_enabled AS charges,
                stripe_connected_at AS connected, stripe_account_updated_at AS heard
         FROM registry_settings WHERE wedding_id = ?`,
      )
      .get(BOOTSTRAP_WEDDING_ID);

  it.each([
    ["account.updated", { data: { object: { id: ACCOUNT, charges_enabled: true } } }],
    ["account.application.deauthorized", { account: ACCOUNT, data: { object: {} } }],
  ])("%s is answered, and changes no account with a recorded time", async (type, event) => {
    const { app, db } = buildApp();
    db.$client
      .query(
        "UPDATE registry_settings SET stripe_connected_at = 1700000000, stripe_account_updated_at = 1700000001",
      )
      .run();
    const before = state(db);
    const res = await deliver(
      app,
      JSON.stringify({ id: "evt_far", type, created: 1e300, ...event }),
    );
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ received: true, matched: false });
    expect(state(db)).toEqual(before);
  });
});
