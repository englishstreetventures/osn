import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  families,
  registryItems,
  registrySettings,
  weddingInviteCustomisations,
} from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { createDb, DEV_OWNER_PROFILE_ID, seedDb } from "../../src/db/setup";
import { StripeError, type StripeClient } from "../../src/services/stripe";
import type { Tier } from "../../src/services/tiers";
import { appRequest, jsonBody, recordStatements, setTier } from "../test-helpers";
import { instantOf } from "../test-helpers/instant";
import { insertWedding } from "../test-helpers/wedding";

const SLUG = "cire-wedding";
const HOUSEHOLD = "TESTONE-IVY-AA11";
const FOREIGN_WEDDING_ID = "wed_other";
const FOREIGN_HOUSEHOLD = "OTHERWD-ELM-EE55";
const SUMMARY = `/api/invite/${SLUG}/registry/summary`;
const LIST = `/api/invite/${SLUG}/registry`;

const INTRO = "We are saving for a trip to Kyoto.";
const TITLE = "Copper pan";
const DESCRIPTION = "The heavy one";
const LINK = "https://shop.example/pan";

const unused = Effect.fail(new StripeError({ reason: "not used here" }));
const stripe: StripeClient = {
  createAccount: () => unused,
  createAccountLink: () => unused,
  retrieveAccount: () => unused,
  createCheckoutSession: () => unused,
  retrieveCheckoutSession: () => unused,
};

interface Gift {
  readonly id: string;
  readonly sortOrder: number;
  readonly image?: string;
  readonly kind?: "product" | "cash_fund";
}

function buildApp(
  opts: {
    tier?: Tier;
    published?: boolean;
    opened?: boolean;
    takingMoney?: boolean;
    webhookSecret?: string | null;
    intro?: string | null;
    gifts?: readonly Gift[];
  } = {},
) {
  const {
    tier = "gold",
    published = true,
    opened = true,
    takingMoney = false,
    webhookSecret = "whsec_test_connect",
    intro,
    gifts = [{ id: "reg_pan", sortOrder: 0, image: "registry-pan" }],
  } = opts;
  const db = createDb(":memory:");
  seedDb(db);
  const now = new Date();
  const at = instantOf(now);

  insertWedding(db, {
    id: FOREIGN_WEDDING_ID,
    slug: "other-wedding",
    displayName: "Other",
    createdAt: now,
    updatedAt: now,
    owners: ["usr_bob"],
  });
  db.insert(families)
    .values({
      id: "fam_other",
      weddingId: FOREIGN_WEDDING_ID,
      publicId: FOREIGN_HOUSEHOLD,
      familyName: "Elmwood",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  setTier(db, BOOTSTRAP_WEDDING_ID, tier);
  setTier(db, FOREIGN_WEDDING_ID, "gold");

  if (opened) {
    db.insert(registrySettings)
      .values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        published,
        headline: "Gifts",
        message: "Your presence is the present.",
        cashGiftsEnabled: takingMoney,
        stripeChargesEnabled: takingMoney,
        stripeDefaultCurrency: "AUD",
        stripeAccountId: "acct_secret_123",
        stripeConnectedByOsnProfileId: DEV_OWNER_PROFILE_ID,
        createdAt: at,
        updatedAt: at,
      })
      .run();
  }
  if (gifts.length > 0) {
    db.insert(registryItems)
      .values(
        gifts.map((gift) => ({
          id: gift.id,
          weddingId: BOOTSTRAP_WEDDING_ID,
          kind: gift.kind ?? ("product" as const),
          title: TITLE,
          description: DESCRIPTION,
          externalUrl: gift.kind === "cash_fund" ? null : LINK,
          imageKey: gift.image ? `assets/${BOOTSTRAP_WEDDING_ID}/${gift.image}` : null,
          sortOrder: gift.sortOrder,
          createdAt: at,
          updatedAt: at,
        })),
      )
      .run();
  }
  if (intro !== undefined) {
    db.insert(weddingInviteCustomisations)
      .values({ weddingId: BOOTSTRAP_WEDDING_ID, registryBody: intro, updatedAt: now })
      .onConflictDoUpdate({
        target: weddingInviteCustomisations.weddingId,
        set: { registryBody: intro },
      })
      .run();
  }

  const app = createApp(db, {
    stripe,
    stripeWebhookSecret: webhookSecret,
    claimLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
  });
  return { app, db };
}

type App = ReturnType<typeof buildApp>["app"];

async function cookieFor(app: App, publicId = HOUSEHOLD): Promise<string> {
  const res = await appRequest(app, "/api/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ publicId }),
  });
  expect(res.status).toBe(200);
  const token = /cire_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
  expect(token).toBeTruthy();
  return `cire_session=${token}`;
}

async function read(app: App, path = SUMMARY, publicId = HOUSEHOLD): Promise<Response> {
  return appRequest(app, path, { headers: { Cookie: await cookieFor(app, publicId) } });
}

async function names(app: App): Promise<unknown> {
  const res = await read(app);
  expect(res.status).toBe(200);
  return ((await res.json()) as { previewImageNames: unknown }).previewImageNames;
}

describe("GET /api/invite/:slug/registry/summary", () => {
  it("answers 401 with no session, and with a cookie that names none", async () => {
    const { app } = buildApp({ intro: INTRO });
    const none: Record<string, string> = {};
    for (const headers of [none, { Cookie: "cire_session=no-such-session" }]) {
      // oxlint-disable-next-line no-await-in-loop -- one app, asked twice in order
      const res = await appRequest(app, SUMMARY, { headers });
      expect(res.status).toBe(401);
      expect(await jsonBody(res)).toEqual({ error: "Unauthorized" });
    }
  });

  it.each([
    ["a household of another wedding", {}, SUMMARY, FOREIGN_HOUSEHOLD],
    ["an unpublished list", { published: false }, SUMMARY, HOUSEHOLD],
    ["a list never opened", { opened: false }, SUMMARY, HOUSEHOLD],
    ["a wedding below Gold", { tier: "ivory" }, SUMMARY, HOUSEHOLD],
    ["an unknown slug", {}, "/api/invite/no-such-wedding/registry/summary", HOUSEHOLD],
  ] as const)("answers the one 404 for %s", async (_label, opts, path, publicId) => {
    const { app } = buildApp({ ...opts, intro: INTRO });
    const res = await read(app, path, publicId);
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
  });

  it("gives this wedding's household the copy and the picture names, and nothing else", async () => {
    const { app } = buildApp({ intro: INTRO });
    const res = await read(app);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const raw = await res.text();
    expect(JSON.parse(raw)).toEqual({
      headline: "Gifts",
      message: "Your presence is the present.",
      intro: INTRO,
      previewImageNames: ["registry-pan"],
    });
    for (const row of [TITLE, DESCRIPTION, LINK, "reg_pan", BOOTSTRAP_WEDDING_ID, "acct_"]) {
      expect(raw).not.toContain(row);
    }
  });

  it("names the first four pictures in the couple's order, passing over a gift with none", async () => {
    const { app } = buildApp({
      gifts: [
        { id: "reg_f", sortOrder: 5, image: "registry-f" },
        { id: "reg_e", sortOrder: 4, image: "registry-e" },
        { id: "reg_d", sortOrder: 2, image: "registry-d" },
        { id: "reg_c", sortOrder: 2, image: "registry-c" },
        { id: "reg_b", sortOrder: 1 },
        { id: "reg_a", sortOrder: 0, image: "registry-a" },
      ],
    });
    expect(await names(app)).toEqual(["registry-a", "registry-c", "registry-d", "registry-e"]);
  });

  it("names no picture for a list that has none", async () => {
    const { app } = buildApp({ gifts: [{ id: "reg_plain", sortOrder: 0 }] });
    expect(await names(app)).toEqual([]);
  });

  const WITH_FUND: readonly Gift[] = [
    { id: "reg_pan", sortOrder: 1, image: "registry-pan" },
    { id: "reg_fund", sortOrder: 0, image: "registry-fund", kind: "cash_fund" },
  ];

  it("names a cash fund's picture in its place while guests may give to it", async () => {
    const { app } = buildApp({ gifts: WITH_FUND, takingMoney: true });
    expect(await names(app)).toEqual(["registry-fund", "registry-pan"]);
  });

  it.each([
    ["the couple take no money", { takingMoney: false }],
    ["the deployment cannot record a gift", { takingMoney: true, webhookSecret: null }],
  ])("leaves a cash fund's picture out while %s", async (_label, opts) => {
    const { app } = buildApp({ gifts: WITH_FUND, ...opts });
    expect(await names(app)).toEqual(["registry-pan"]);
  });

  it("reads the gate and four rows at most, never the claims", async () => {
    const { app, db } = buildApp();
    const cookie = await cookieFor(app);
    const statements = recordStatements(db);
    expect((await appRequest(app, SUMMARY, { headers: { Cookie: cookie } })).status).toBe(200);
    const reads = statements.filter((s) => !/from "sessions"/.test(s.sql));
    expect(reads).toHaveLength(2);
    expect(reads[1]!.sql).toMatch(/from "registry_items".* limit \?/s);
    expect(reads[1]!.params.at(-1)).toBe(4);
    expect(reads.some((s) => s.sql.includes('"registry_claims"'))).toBe(false);
  });

  it("answers a failed read with a plain 500", async () => {
    const { app, db } = buildApp();
    const cookie = await cookieFor(app);
    db.run(sql`DROP TABLE registry_items`);
    const res = await appRequest(app, SUMMARY, { headers: { Cookie: cookie } });
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
  });
});

describe("the gift section's intro text", () => {
  it.each([
    ["written", INTRO, INTRO],
    ["left empty", null, null],
    ["on a wedding whose invite was never customised", undefined, null],
  ])("reaches both signed-in gift reads as it is stored: %s", async (_label, intro, sent) => {
    const { app } = buildApp({ intro });
    for (const path of [SUMMARY, LIST]) {
      // oxlint-disable-next-line no-await-in-loop -- one app, asked twice in order
      const body = (await (await read(app, path)).json()) as { intro: unknown };
      expect(body.intro).toBe(sent);
    }
  });

  it("is nowhere in the public invite payload, which keeps the eyebrow and heading", async () => {
    const { app, db } = buildApp({ intro: INTRO });
    db.update(weddingInviteCustomisations)
      .set({ registryEyebrow: "With thanks", registryHeading: "Our list" })
      .run();
    const res = await appRequest(app, `/api/invite/${SLUG}`);
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw).not.toContain(INTRO);
    expect((JSON.parse(raw) as { registry: unknown }).registry).toEqual({
      eyebrow: "With thanks",
      heading: "Our list",
    });
  });
});
