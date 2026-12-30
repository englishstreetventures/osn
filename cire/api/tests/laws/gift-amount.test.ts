import { describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, registryContributions, registrySettings, weddings } from "@cire/db";
import { CURRENCY_CODES } from "@cire/places";
import { fromStripeAmount, readGift, toStripeAmount } from "@cire/places/gift-amount";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, DEV_OWNER_PROFILE_ID, seedDb } from "../../src/db/setup";
import { minorToDecimal } from "../../src/lib/money";
import { createStripeClient } from "../../src/services/stripe";
import { appRequest, setTier } from "../test-helpers";
import { seeded } from "./bend";
import {
  currencyInputs,
  modelFromStripe,
  modelGift,
  modelRead,
  modelRefunded,
  modelToStripe,
  typedTexts,
} from "./gift-amount-model";

const SECRET = "whsec_laws";
const ACCOUNT = "acct_laws";
const SLUG = "cire-wedding";

describe("the functions and the model", () => {
  it("read every typed text alike, in every currency", () => {
    const apart: unknown[] = [];
    let taken = 0;
    CURRENCY_CODES.forEach((currency, at) => {
      for (const text of typedTexts(currency, at, 60)) {
        const real = readGift(text, currency);
        const modelled = modelRead(text, currency);
        if (real.ok) taken += 1;
        if (!Bun.deepEquals(real, modelled)) apart.push({ currency, text, real, modelled });
      }
    });
    expect(taken).toBeGreaterThan(CURRENCY_CODES.length * 20);
    expect(apart).toEqual([]);
  });

  it("send Stripe the same figure for a gift and print the same amount, in every currency", () => {
    const apart: unknown[] = [];
    CURRENCY_CODES.forEach((currency, at) => {
      for (const text of typedTexts(currency, 1000 + at, 20)) {
        const read = readGift(text, currency);
        const real = read.ok
          ? {
              row: read.minor,
              shown: minorToDecimal(read.minor, currency),
              figure: toStripeAmount(read.minor, currency),
            }
          : null;
        const modelled = modelGift(text, currency);
        if (!Bun.deepEquals(real, modelled)) apart.push({ currency, text, real, modelled });
      }
    });
    expect(apart).toEqual([]);
  });

  it("turn any figure into Stripe's and back alike, in every currency", () => {
    const apart: unknown[] = [];
    CURRENCY_CODES.forEach((currency, at) => {
      const random = seeded(2000 + at);
      const { most } = currencyInputs(currency);
      for (let draw = 0; draw < 40; draw += 1) {
        const n = random.int(10 ** random.int(String(most).length + 1));
        const real = [toStripeAmount(n, currency), fromStripeAmount(n, currency)];
        const modelled = [modelToStripe(n, currency), modelFromStripe(n, currency)];
        if (!Bun.deepEquals(real, modelled)) apart.push({ currency, n, real, modelled });
      }
    });
    expect(apart).toEqual([]);
  });
});

async function sign(payload: string): Promise<string> {
  const at = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${at}.${payload}`),
  );
  return `t=${at},v1=${new Uint8Array(digest).toHex()}`;
}

async function wedding(currency: string) {
  const db = createDb(":memory:");
  seedDb(db);
  setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
  db.update(weddings).set({ currency }).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
  const now = Temporal.Now.instant();
  db.insert(registrySettings)
    .values({
      weddingId: BOOTSTRAP_WEDDING_ID,
      published: true,
      cashGiftsEnabled: true,
      stripeAccountId: ACCOUNT,
      stripeConnectedByOsnProfileId: DEV_OWNER_PROFILE_ID,
      stripeChargesEnabled: true,
      stripePayoutsEnabled: true,
      stripeDefaultCurrency: currency,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const sent: { figure: number; gift: string; session: string }[] = [];
  const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = new URLSearchParams(String(init?.body));
    const session = `cs_${sent.length + 1}`;
    sent.push({
      figure: Number(body.get("line_items[0][price_data][unit_amount]")),
      gift: body.get("client_reference_id") ?? "",
      session,
    });
    return Response.json({ id: session, url: `https://checkout.stripe.test/pay/${session}` });
  }) as unknown as typeof fetch;
  const roomy = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });
  const app = createApp(db, {
    stripe: createStripeClient({ secretKey: "sk_test", fetchImpl }),
    stripeWebhookSecret: SECRET,
    registryContributeLimiter: roomy(),
    claimLimiter: roomy(),
  });
  const claimed = await appRequest(app, "/api/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ publicId: "TESTONE-IVY-AA11" }),
  });
  const cookie = /(\S*cire_session=[^;]+)/.exec(claimed.headers.get("set-cookie") ?? "")?.[1] ?? "";

  return {
    sent,
    async give(amount: string, currency: string) {
      const res = await appRequest(app, `/api/invite/${SLUG}/registry/contribute`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ amount, currency }),
      });
      return res.status;
    },
    async hear(type: string, object: Record<string, unknown>) {
      const payload = JSON.stringify({ id: "evt", type, account: ACCOUNT, data: { object } });
      const res = await appRequest(app, "/api/stripe/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "stripe-signature": await sign(payload) },
        body: payload,
      });
      return ((await res.json()) as { outcome?: string }).outcome;
    },
    rows: () => db.select().from(registryContributions).all(),
  };
}

const ONE_OF_EACH_KIND = [
  ...new Map(
    CURRENCY_CODES.map((currency) => {
      const { least, iso, stripe } = currencyInputs(currency);
      return [`${iso} ${stripe} ${least}`, currency] as const;
    }),
  ).values(),
];

describe("a gift through the route and the webhook, and the model", () => {
  it("covers every kind of currency there is", () => {
    expect(ONE_OF_EACH_KIND.length).toBeGreaterThan(10);
  });

  it.each(ONE_OF_EACH_KIND)(
    "keep one amount from the typed text to the last refund, in %s",
    async (currency) => {
      const { sent, give, hear, rows } = await wedding(currency);
      const apart: unknown[] = [];
      let recordedRefunds = 0;

      for (const seed of [3000, 3001, 3002, 3003]) {
        const random = seeded(seed);
        const texts = typedTexts(currency, seed, 30).filter((text) => text.length <= 32);
        const refused = random.pick(texts.filter((text) => modelGift(text, currency) === null));
        const text = random.pick(texts.filter((typed) => modelGift(typed, currency) !== null));
        const expected = modelGift(text, currency)!;
        const before = { calls: sent.length, rows: rows().length };

        const statuses = [await give(refused, currency), await give(text, currency)];
        const call = sent.at(-1);
        const row = () => rows().find((gift) => gift.id === call?.gift);
        const opened = {
          statuses,
          calls: sent.length - before.calls,
          rows: rows().length - before.rows,
          row: row()?.amountMinor,
          figure: call?.figure,
        };
        const wanted = {
          statuses: [400, 200],
          calls: 1,
          rows: 1,
          row: expected.row,
          figure: expected.figure,
        };
        if (!Bun.deepEquals(opened, wanted)) apart.push({ refused, text, opened, wanted });

        const intent = `pi_${seed}`;
        const settled = await hear("checkout.session.completed", {
          id: call?.session,
          client_reference_id: call?.gift,
          payment_intent: intent,
          payment_status: "paid",
          amount_total: expected.figure,
          currency: currency.toLowerCase(),
          metadata: {},
        });
        if (settled !== "settled") apart.push({ text, settled });

        const notices: number[] = [];
        const length = 1 + random.int(4);
        for (let step = 0; step < length; step += 1) {
          const whole = random.int(Math.ceil(expected.row * 1.3)) + 1;
          const stray = random.int(Math.ceil(expected.figure * 1.3)) + 1;
          notices.push(random.chance(0.7) ? modelToStripe(whole, currency) : stray);
          await hear("charge.refunded", {
            payment_intent: intent,
            refunded: step === length - 1 && random.chance(0.5),
            amount_refunded: notices.at(-1),
          });
          const recorded = row()?.refundedAmountMinor ?? 0;
          const modelled = modelRefunded(notices, expected.row, currency);
          if (recorded > 0) recordedRefunds += 1;
          if (recorded !== modelled) {
            apart.push({ row: expected.row, notices: [...notices], recorded, modelled });
          }
        }
        if (row()?.amountMinor !== expected.row) apart.push({ text, moved: row() });
      }

      expect(apart).toEqual([]);
      expect(recordedRefunds).toBeGreaterThan(0);
    },
  );
});
