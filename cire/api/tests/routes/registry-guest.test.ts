import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  families,
  registryClaims,
  registryItems,
  registrySettings,
  weddingHosts,
} from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { and, eq, sql } from "drizzle-orm";
import { Effect, Exit } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, DEV_OWNER_PROFILE_ID, seedDb } from "../../src/db/setup";
import { accountErasureService } from "../../src/services/account-erasure";
import { hostCodeService } from "../../src/services/host-code";
import { createAssetsStub } from "../../src/services/invite-assets";
import type {
  ImagesBindingLike,
  ImageTransformHandle,
  OutputFormat,
} from "../../src/services/invite-image-transform";
import { registryGuestService } from "../../src/services/registry";
import type { HouseholdRegistryDto, PublicRegistryDto } from "../../src/services/registry";
import { StripeError, type StripeClient } from "../../src/services/stripe";
import type { Tier } from "../../src/services/tiers";
import { appRequest, jsonBody, recordStatements, setTier } from "../test-helpers";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";
import { insertWedding } from "../test-helpers/wedding";

const SLUG = "cire-wedding";
const OTHER_WEDDING_ID = "wed_other";
const OTHER_SLUG = "other-wedding";

const FAMILY = "TESTONE-IVY-AA11";
const OTHER_HOUSEHOLD = "TESTTWO-OAK-BB22";
const FOREIGN_FAMILY = "OTHERWD-ELM-EE55";

const PAN = "reg_pan";
const BOWL = "reg_bowl";
const OTHER_ITEM = "reg_other_pan";
const PAN_IMAGE = "registry-pan";

const FUND = "reg_fund";
const FUND_TITLE = "Honeymoon in Kyoto";
const FUND_IMAGE = "registry-fund";
const FUND_TARGET = 987_654;

const configuredStripe: StripeClient = {
  createAccount: () => Effect.fail(new StripeError({ reason: "not used here" })),
  createAccountLink: () => Effect.fail(new StripeError({ reason: "not used here" })),
  retrieveAccount: () => Effect.fail(new StripeError({ reason: "not used here" })),
  createCheckoutSession: () => Effect.fail(new StripeError({ reason: "not used here" })),
  retrieveCheckoutSession: () => Effect.fail(new StripeError({ reason: "not used here" })),
};

const TAKING_MONEY = { cashGiftsEnabled: true, stripeChargesEnabled: true } as const;

const FOREIGN_NOTE = "Bought it in the Boxing Day sale";
const FOREIGN_DISPLAY_NAME = "Auntie Ros";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const TRANSFORMED = new Uint8Array([0xaa, 0xbb, 0xcc]);

function createImagesStub(): ImagesBindingLike & { widths: (number | undefined)[] } {
  const widths: (number | undefined)[] = [];
  return {
    widths,
    input() {
      const handle: ImageTransformHandle = {
        transform(t) {
          widths.push(t.width);
          return handle;
        },
        output(o: { format: OutputFormat }) {
          return Promise.resolve({
            response: () => new Response(TRANSFORMED, { headers: { "Content-Type": o.format } }),
            contentType: () => o.format,
          });
        },
      };
      return handle;
    },
  };
}

function createCacheStub() {
  const store = new Map<string, Response>();
  const calls = { match: 0, put: 0 };
  const def = {
    async match(req: Request | string): Promise<Response | undefined> {
      calls.match += 1;
      const url = typeof req === "string" ? req : req.url;
      const hit = store.get(url);
      return hit ? hit.clone() : undefined;
    },
    async put(req: Request | string, res: Response): Promise<void> {
      calls.put += 1;
      const url = typeof req === "string" ? req : req.url;
      store.set(url, res);
    },
  };
  return { calls, store, caches: { default: def } as unknown as CacheStorage };
}

async function withCaches<T>(stub: CacheStorage, fn: () => Promise<T>): Promise<T> {
  const original = (globalThis as { caches?: CacheStorage }).caches;
  (globalThis as { caches?: CacheStorage }).caches = stub;
  try {
    return await fn();
  } finally {
    (globalThis as { caches?: CacheStorage }).caches = original;
  }
}

function buildApp(
  opts: {
    tier?: Tier;
    opened?: boolean;
    published?: boolean;
    shippingAddress?: string | null;
    shippingVisibleFrom?: string | null;
    cashGiftsEnabled?: boolean;
    stripeChargesEnabled?: boolean;
    stripeDefaultCurrency?: string | null;
    holder?: string | null;
    images?: ImagesBindingLike;
    stripe?: StripeClient | null;
    webhookSecret?: string | null;
  } = {},
) {
  const {
    tier = "gold",
    opened = true,
    published = true,
    shippingAddress = null,
    shippingVisibleFrom = null,
    cashGiftsEnabled = false,
    stripeChargesEnabled = false,
    stripeDefaultCurrency = "AUD",
    holder = DEV_OWNER_PROFILE_ID,
    images,
    stripe = configuredStripe,
    webhookSecret = "whsec_test_connect",
  } = opts;
  const db = createDb(":memory:");
  seedDb(db);
  const assets = createAssetsStub();
  const now = Temporal.Now.instant();

  insertWedding(db, {
    id: OTHER_WEDDING_ID,
    slug: OTHER_SLUG,
    displayName: "Other",
    createdAt: now,
    updatedAt: now,
    owners: ["usr_bob"],
  });
  db.insert(families)
    .values({
      id: "fam_other",
      weddingId: OTHER_WEDDING_ID,
      publicId: FOREIGN_FAMILY,
      familyName: "Elmwood",
      createdAt: now,
      updatedAt: now,
    })
    .run();

  setTier(db, BOOTSTRAP_WEDDING_ID, tier);
  setTier(db, OTHER_WEDDING_ID, "gold");

  if (opened) {
    db.insert(registrySettings)
      .values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        published,
        headline: "Gifts",
        message: "Your presence is the present.",
        cashGiftsEnabled,
        stripeChargesEnabled,
        stripeDefaultCurrency,
        shippingAddress,
        shippingVisibleFrom,
        stripeAccountId: "acct_secret_123",
        stripeConnectedByOsnProfileId: holder,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
  db.insert(registrySettings)
    .values({
      weddingId: OTHER_WEDDING_ID,
      published: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  db.insert(registryItems)
    .values([
      {
        id: PAN,
        weddingId: BOOTSTRAP_WEDDING_ID,
        title: "Copper pan",
        description: "The heavy one",
        imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`,
        imageCrop: null,
        externalUrl: "https://shop.example/pan",
        priceMinor: 12_000,
        quantityWanted: 2,
        category: "Kitchen",
        sortOrder: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: BOWL,
        weddingId: BOOTSTRAP_WEDDING_ID,
        title: "Mixing bowl",
        quantityWanted: 1,
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: OTHER_ITEM,
        weddingId: OTHER_WEDDING_ID,
        title: "Other pan",
        quantityWanted: 5,
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: FUND,
        weddingId: BOOTSTRAP_WEDDING_ID,
        kind: "cash_fund",
        title: FUND_TITLE,
        description: "Trains, temples and a very good dinner.",
        imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/${FUND_IMAGE}`,
        targetMinor: FUND_TARGET,
        sortOrder: 2,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  const [neighbour] = db
    .select({ id: families.id })
    .from(families)
    .where(eq(families.publicId, OTHER_HOUSEHOLD))
    .all();
  db.insert(registryClaims)
    .values({
      id: "rcl_neighbour",
      weddingId: BOOTSTRAP_WEDDING_ID,
      itemId: PAN,
      familyId: (neighbour as { id: string }).id,
      quantity: 1,
      status: "reserved",
      note: FOREIGN_NOTE,
      displayName: FOREIGN_DISPLAY_NAME,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const app = createApp(db, {
    assets,
    images,
    stripe,
    stripeWebhookSecret: webhookSecret,
    registryGuestLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
    claimLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
  });
  return { app, assets, db };
}

type App = ReturnType<typeof buildApp>["app"];

async function guestCookie(app: App, publicId = FAMILY): Promise<string> {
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

const guestBase = (slug = SLUG) => `/api/invite/${slug}/registry`;

function claim(app: App, cookie: string, body: unknown, slug = SLUG, itemId = PAN) {
  return appRequest(app, `${guestBase(slug)}/items/${itemId}/claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(body),
  });
}

function release(app: App, cookie: string, slug = SLUG, itemId = PAN) {
  return appRequest(app, `${guestBase(slug)}/items/${itemId}/claim`, {
    method: "DELETE",
    headers: { Cookie: cookie },
  });
}

async function mine(app: App, cookie: string, slug = SLUG): Promise<HouseholdRegistryDto> {
  const res = await appRequest(app, `${guestBase(slug)}/mine`, { headers: { Cookie: cookie } });
  expect(res.status).toBe(200);
  return (await res.json()) as HouseholdRegistryDto;
}

async function listView(app: App, cookie: string, slug = SLUG): Promise<PublicRegistryDto> {
  const res = await appRequest(app, guestBase(slug), { headers: { Cookie: cookie } });
  expect(res.status).toBe(200);
  return (await res.json()) as PublicRegistryDto;
}

describe("the guest registry is one 404, whatever the reason", () => {
  const scenarios = [
    ["an unknown slug", () => buildApp(), "no-such-wedding"],
    ["a wedding below Gold", () => buildApp({ tier: "ivory" }), SLUG],
    ["an unpublished registry", () => buildApp({ published: false }), SLUG],
    ["a registry never opened", () => buildApp({ opened: false }), SLUG],
  ] as const;

  for (const [label, make, slug] of scenarios) {
    it(`${label} → the same 404 on the public image route`, async () => {
      const { app } = make();
      const res = await appRequest(app, `${guestBase(slug)}/image/${PAN_IMAGE}`);
      expect(res.status).toBe(404);
      expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
    });

    it(`${label} → the same 404 on every session-gated route`, async () => {
      const { app } = make();
      const cookie = await guestCookie(app);

      for (const path of [guestBase(slug), `${guestBase(slug)}/mine`]) {
        const read = await appRequest(app, path, { headers: { Cookie: cookie } });
        expect(read.status).toBe(404);
        expect(await jsonBody(read)).toEqual({ error: "registry_not_found" });
      }

      const claimed = await claim(app, cookie, { quantity: 1 }, slug);
      expect(claimed.status).toBe(404);
      expect(await jsonBody(claimed)).toEqual({ error: "registry_not_found" });

      const released = await release(app, cookie, slug);
      expect(released.status).toBe(404);
      expect(await jsonBody(released)).toEqual({ error: "registry_not_found" });
    });
  }

  it("reads a household's list with the household check inside the gate", async () => {
    const { app, db } = buildApp();
    const cookie = await guestCookie(app);
    const statements = recordStatements(db);
    await listView(app, cookie);
    const registryReads = statements.filter(
      (s) => /"registry_|"weddings"/.test(s.sql) && !/from "sessions"/.test(s.sql),
    );
    expect(registryReads).toHaveLength(3);
    expect(registryReads[0]!.sql).toContain('"families"');
    const householdOnly = statements.filter(
      (s) => /from "families"/.test(s.sql) && !s.sql.includes('"weddings"'),
    );
    expect(householdOnly).toEqual([]);
  });

  it("decides all of it in one statement", async () => {
    for (const [opts, slug, visible] of [
      [{}, SLUG, true],
      [{ opened: false }, SLUG, false],
      [{ tier: "ivory" }, SLUG, false],
      [{}, "no-such-wedding", false],
    ] as const) {
      const { db } = buildApp(opts);
      const statements = recordStatements(db);
      const exit = await Effect.runPromiseExit(
        registryGuestService.visibleWeddingId(slug).pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isSuccess(exit)).toBe(visible);
      expect(statements).toHaveLength(1);
    }
  });

  it("401s the session-gated routes with no cookie at all, before the slug is read", async () => {
    const { app } = buildApp();
    expect((await appRequest(app, guestBase())).status).toBe(401);
    expect((await appRequest(app, `${guestBase()}/mine`)).status).toBe(401);
    const res = await appRequest(app, `${guestBase()}/items/${PAN}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quantity: 1 }),
    });
    expect(res.status).toBe(401);
    expect(
      (await appRequest(app, `${guestBase()}/items/${PAN}/claim`, { method: "DELETE" })).status,
    ).toBe(401);
  });

  it("401s both writes for a cookie that names no live session, and writes nothing", async () => {
    const { app, db } = buildApp();
    const dead = "cire_session=no-such-session";
    const before = db.select().from(registryClaims).all();
    const reserve = await claim(app, dead, { quantity: 1 });
    expect(reserve.status).toBe(401);
    expect(await jsonBody(reserve)).toEqual({ error: "Unauthorized" });
    const free = await release(app, dead);
    expect(free.status).toBe(401);
    expect(await jsonBody(free)).toEqual({ error: "Unauthorized" });
    expect(db.select().from(registryClaims).all()).toEqual(before);
  });
});

describe("GET /api/invite/:slug/registry (sessionAuth)", () => {
  it("answers a failed read with a plain 500, never a partial list", async () => {
    const { app, db } = buildApp(TAKING_MONEY);
    const cookie = await guestCookie(app);
    db.run(sql`DROP TABLE registry_claims`);
    const res = await appRequest(app, guestBase(), { headers: { Cookie: cookie } });
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
  });

  it("opens on Crimson as on Gold: a tier above Gold includes the registry", async () => {
    const { app, assets } = buildApp({ tier: "crimson" });
    const cookie = await guestCookie(app);
    const body = await listView(app, cookie);
    expect(body.items.map((i) => i.id)).toEqual([BOWL, PAN]);
    expect((await mine(app, cookie)).claims).toEqual([]);
    expect((await claim(app, cookie, { quantity: 1 })).status).toBe(200);

    assets._store.set(`assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`, {
      bytes: PNG.buffer.slice(0) as ArrayBuffer,
      contentType: "image/png",
    });
    expect((await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`)).status).toBe(200);
  });

  it("returns the couple's copy and the list in sort order, to a household of this wedding", async () => {
    const { app } = buildApp();
    const body = await listView(app, await guestCookie(app));
    expect(body.headline).toBe("Gifts");
    expect(body.message).toBe("Your presence is the present.");
    expect(body.cashGiftsEnabled).toBe(false);
    expect(body.currency).toBe("AUD");
    expect(body.items.map((i) => i.id)).toEqual([BOWL, PAN]);
  });

  it("is never cached — a stale list has two households buying the same pan", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, guestBase(), {
      headers: { Cookie: await guestCookie(app) },
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("reports the claimed total as an aggregate and nothing else about it", async () => {
    const { app } = buildApp();
    const body = await listView(app, await guestCookie(app));
    const pan = body.items.find((i) => i.id === PAN);
    expect(pan?.quantityWanted).toBe(2);
    expect(pan?.quantityClaimed).toBe(1);
    expect(body.items.find((i) => i.id === BOWL)?.quantityClaimed).toBe(0);

    expect(Object.keys(pan ?? {}).toSorted()).toEqual(
      [
        "category",
        "description",
        "externalUrl",
        "id",
        "imageCrop",
        "imageName",
        "kind",
        "priceMinor",
        "quantityClaimed",
        "quantityWanted",
        "sortOrder",
        "title",
      ].toSorted(),
    );
    expect(pan?.imageName).toBe(PAN_IMAGE);
  });

  it("leaks no claimant, note, gift log, Stripe id or shipping address", async () => {
    const { app } = buildApp({ shippingAddress: "12 Wattle St, Fitzroy" });
    const raw = await (
      await appRequest(app, guestBase(), { headers: { Cookie: await guestCookie(app) } })
    ).text();
    for (const secret of [
      FOREIGN_NOTE,
      FOREIGN_DISPLAY_NAME,
      "acct_secret_123",
      "12 Wattle St",
      "rcl_neighbour",
      BOOTSTRAP_WEDDING_ID,
    ]) {
      expect(raw).not.toContain(secret);
    }
    const body = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(body).toSorted()).toEqual(
      ["cashGiftsEnabled", "currency", "funds", "headline", "intro", "items", "message"].toSorted(),
    );
  });
});

describe("GET /api/invite/:slug/registry/summary (sessionAuth)", () => {
  it.each([
    ["another wedding's folder", `assets/${OTHER_WEDDING_ID}/${PAN_IMAGE}`],
    ["a file that is no gift picture", `assets/${BOOTSTRAP_WEDDING_ID}/hero-1`],
  ])("passes over a gift whose stored picture is in %s", async (_label, imageKey) => {
    const { app, db } = buildApp();
    db.update(registryItems).set({ imageKey }).where(eq(registryItems.id, PAN)).run();
    db.update(registryItems)
      .set({ imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/registry-bowl` })
      .where(eq(registryItems.id, BOWL))
      .run();
    const res = await appRequest(app, `${guestBase()}/summary`, {
      headers: { Cookie: await guestCookie(app) },
    });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toMatchObject({ previewImageNames: ["registry-bowl"] });
  });
});

describe("cash funds, as a guest sees them", () => {
  it("lists a fund apart from the gifts, with its name, picture and words and nothing else", async () => {
    const { app } = buildApp(TAKING_MONEY);
    const res = await appRequest(app, guestBase(), {
      headers: { Cookie: await guestCookie(app) },
    });
    const raw = await res.text();
    const body = JSON.parse(raw) as PublicRegistryDto;

    expect(body.items.map((i) => i.id)).toEqual([BOWL, PAN]);
    expect(body.funds).toHaveLength(1);
    const [fund] = body.funds;
    expect(Object.keys(fund ?? {}).toSorted()).toEqual(
      ["description", "groupGift", "id", "imageCrop", "imageName", "sortOrder", "title"].toSorted(),
    );
    expect(fund?.groupGift).toBe(false);
    expect(fund?.id).toBe(FUND);
    expect(fund?.title).toBe(FUND_TITLE);
    expect(fund?.imageName).toBe(FUND_IMAGE);
    expect(raw).not.toContain(String(FUND_TARGET));
  });

  const notTakingMoney = [
    ["the couple never turned money gifts on", { stripeChargesEnabled: true }],
    ["Stripe cannot take a charge", { cashGiftsEnabled: true }],
    ["the account settles in another currency", { ...TAKING_MONEY, stripeDefaultCurrency: "USD" }],
    ["the deployment has no Stripe key", { ...TAKING_MONEY, stripe: null }],
    [
      "the deployment has a Stripe key and no webhook secret",
      { ...TAKING_MONEY, webhookSecret: null },
    ],
    ["nobody is recorded as the account's holder", { ...TAKING_MONEY, holder: null }],
    ["the account's holder holds no seat here", { ...TAKING_MONEY, holder: "usr_long_gone" }],
  ] as const;

  async function offersNoMoney(app: ReturnType<typeof buildApp>["app"]) {
    const res = await appRequest(app, guestBase(), {
      headers: { Cookie: await guestCookie(app) },
    });
    const raw = await res.text();
    const body = JSON.parse(raw) as PublicRegistryDto;
    expect(body.cashGiftsEnabled).toBe(false);
    expect(body.funds).toEqual([]);
    expect(raw).not.toContain(FUND_TITLE);
    expect(body.items.map((i) => i.id)).toEqual([BOWL, PAN]);
  }

  for (const [label, opts] of notTakingMoney) {
    it(`offers no fund when ${label}`, async () => {
      await offersNoMoney(buildApp(opts).app);
    });
  }

  describe("while the account's holder holds no owner seat", () => {
    const HOLDER = "usr_gift_holder";

    function seatHolder(db: ReturnType<typeof buildApp>["db"], role: "owner" | "editor") {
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

    it("offers money and the fund while the holder is an owner", async () => {
      const { app, db } = buildApp({ ...TAKING_MONEY, holder: HOLDER });
      seatHolder(db, "owner");
      const body = await listView(app, await guestCookie(app));
      expect(body.cashGiftsEnabled).toBe(true);
      expect(body.funds.map((f) => f.id)).toEqual([FUND]);
    });

    it("offers no fund once the holder sits below owner", async () => {
      const { app, db } = buildApp({ ...TAKING_MONEY, holder: HOLDER });
      seatHolder(db, "editor");
      await offersNoMoney(app);
    });

    it("offers no fund once the holder's account is erased", async () => {
      const { app, db } = buildApp({ ...TAKING_MONEY, holder: HOLDER });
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
      await offersNoMoney(app);
    });
  });

  it("cannot be reserved: a fund answers as no gift at all, and nothing is written", async () => {
    const { app, db } = buildApp(TAKING_MONEY);
    const cookie = await guestCookie(app);
    const before = db.select().from(registryClaims).all();

    const res = await claim(app, cookie, { quantity: 1 }, SLUG, FUND);

    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_item_not_found" });
    expect(db.select().from(registryClaims).all()).toEqual(before);
  });

  it("serves a fund's picture only while the fund is offered", async () => {
    const store = (assets: ReturnType<typeof buildApp>["assets"]) =>
      assets._store.set(`assets/${BOOTSTRAP_WEDDING_ID}/${FUND_IMAGE}`, {
        bytes: PNG.buffer.slice(0) as ArrayBuffer,
        contentType: "image/png",
      });
    const path = `${guestBase()}/image/${FUND_IMAGE}`;

    const open = buildApp(TAKING_MONEY);
    store(open.assets);
    expect((await appRequest(open.app, path)).status).toBe(200);

    for (const opts of [
      { stripeChargesEnabled: true },
      { ...TAKING_MONEY, stripe: null },
      { ...TAKING_MONEY, webhookSecret: null },
    ]) {
      const closed = buildApp(opts);
      store(closed.assets);
      const res = await appRequest(closed.app, path);
      expect(res.status).toBe(404);
      expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
    }
  });

  it("keeps serving a gift's picture that a hidden fund shares", async () => {
    const { app, assets, db } = buildApp();
    db.update(registryItems)
      .set({ imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}` })
      .where(eq(registryItems.id, FUND))
      .run();
    assets._store.set(`assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`, {
      bytes: PNG.buffer.slice(0) as ArrayBuffer,
      contentType: "image/png",
    });

    expect((await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`)).status).toBe(200);
  });
});

describe("whether a guest may give money", () => {
  it("is false when the account settles in another currency", async () => {
    const { app } = buildApp({
      cashGiftsEnabled: true,
      stripeChargesEnabled: true,
      stripeDefaultCurrency: "USD",
    });
    const body = await listView(app, await guestCookie(app));
    expect(body.cashGiftsEnabled).toBe(false);
  });

  it("is false when Stripe has not said which currency the account settles in", async () => {
    const { app } = buildApp({
      cashGiftsEnabled: true,
      stripeChargesEnabled: true,
      stripeDefaultCurrency: null,
    });
    const body = await listView(app, await guestCookie(app));
    expect(body.cashGiftsEnabled).toBe(false);
  });

  it("reads a lower-case settlement currency as the same currency", async () => {
    const { app } = buildApp({
      cashGiftsEnabled: true,
      stripeChargesEnabled: true,
      stripeDefaultCurrency: "aud",
    });
    const body = await listView(app, await guestCookie(app));
    expect(body.cashGiftsEnabled).toBe(true);
  });
});

describe("GET /api/invite/:slug/registry/mine", () => {
  it("returns this household's own claims and nobody else's", async () => {
    const { app } = buildApp();
    const cookie = await guestCookie(app);
    expect((await mine(app, cookie)).claims).toEqual([]);

    expect((await claim(app, cookie, { quantity: 1, note: "ours" })).status).toBe(200);
    expect((await mine(app, cookie)).claims).toEqual([
      { itemId: PAN, quantity: 1, status: "reserved", note: "ours", displayName: null },
    ]);
  });

  it("still shows a household its own note after the couple hid it", async () => {
    const { app, db } = buildApp();
    const cookie = await guestCookie(app);
    expect((await claim(app, cookie, { quantity: 1, note: "ours" })).status).toBe(200);
    db.update(registryClaims)
      .set({
        noteHiddenAt: Temporal.Now.instant(),
        noteHiddenByOsnProfileId: "usr_dev_bootstrap_owner",
      })
      .run();
    expect((await mine(app, cookie)).claims).toEqual([
      { itemId: PAN, quantity: 1, status: "reserved", note: "ours", displayName: null },
    ]);
  });

  it("is never cached", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, `${guestBase()}/mine`, {
      headers: { Cookie: await guestCookie(app) },
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("the shipping address is earned, not published", () => {
  it("ships to a household with a live claim once no embargo stands", async () => {
    const { app } = buildApp({ shippingAddress: "12 Wattle St, Fitzroy" });
    const cookie = await guestCookie(app);
    expect((await mine(app, cookie)).shippingAddress).toBeUndefined();

    expect((await claim(app, cookie, { quantity: 1 })).status).toBe(200);
    expect((await mine(app, cookie)).shippingAddress).toBe("12 Wattle St, Fitzroy");
  });

  it("withholds it until the couple's date has passed, then hands it over", async () => {
    const future = epochMillisecondsToIso(
      Temporal.Now.instant().epochMilliseconds + 30 * 86_400_000,
    ).slice(0, 10);
    const past = epochMillisecondsToIso(
      Temporal.Now.instant().epochMilliseconds - 30 * 86_400_000,
    ).slice(0, 10);

    const embargoed = buildApp({
      shippingAddress: "12 Wattle St, Fitzroy",
      shippingVisibleFrom: future,
    });
    const embargoedCookie = await guestCookie(embargoed.app);
    expect((await claim(embargoed.app, embargoedCookie, { quantity: 1 })).status).toBe(200);
    expect((await mine(embargoed.app, embargoedCookie)).shippingAddress).toBeUndefined();

    const lifted = buildApp({
      shippingAddress: "12 Wattle St, Fitzroy",
      shippingVisibleFrom: past,
    });
    const liftedCookie = await guestCookie(lifted.app);
    expect((await claim(lifted.app, liftedCookie, { quantity: 1 })).status).toBe(200);
    expect((await mine(lifted.app, liftedCookie)).shippingAddress).toBe("12 Wattle St, Fitzroy");
  });

  it("counts the named day itself as lifted, not as one more day of waiting", async () => {
    const today = epochMillisecondsToIso(Temporal.Now.instant().epochMilliseconds).slice(0, 10);
    const { app } = buildApp({
      shippingAddress: "12 Wattle St, Fitzroy",
      shippingVisibleFrom: today,
    });
    const cookie = await guestCookie(app);
    expect((await claim(app, cookie, { quantity: 1 })).status).toBe(200);
    expect((await mine(app, cookie)).shippingAddress).toBe("12 Wattle St, Fitzroy");
  });

  it("takes it back when the household releases its last claim", async () => {
    const { app } = buildApp({ shippingAddress: "12 Wattle St, Fitzroy" });
    const cookie = await guestCookie(app);
    expect((await claim(app, cookie, { quantity: 1 })).status).toBe(200);
    expect((await release(app, cookie)).status).toBe(200);
    expect((await mine(app, cookie)).shippingAddress).toBeUndefined();
  });

  it("never ships an address the couple never set", async () => {
    const { app } = buildApp();
    const cookie = await guestCookie(app);
    expect((await claim(app, cookie, { quantity: 1 })).status).toBe(200);
    expect((await mine(app, cookie)).shippingAddress).toBeUndefined();
  });
});

describe("claim → purchased → release, over HTTP", () => {
  it("runs the round trip, and a release is a tombstone the re-claim reuses", async () => {
    const { app, db } = buildApp();
    const cookie = await guestCookie(app);

    expect((await claim(app, cookie, { quantity: 1, displayName: "The Testfamilys" })).status).toBe(
      200,
    );
    expect((await mine(app, cookie)).claims[0]?.status).toBe("reserved");
    expect((await listView(app, cookie)).items.find((i) => i.id === PAN)?.quantityClaimed).toBe(2);

    const purchased = await claim(app, cookie, { quantity: 1, status: "purchased" });
    expect(purchased.status).toBe(200);
    expect(await jsonBody(purchased)).toEqual({ ok: true });
    const afterPurchase = await mine(app, cookie);
    expect(afterPurchase.claims[0]?.status).toBe("purchased");
    expect(afterPurchase.claims[0]?.displayName).toBeNull();

    expect((await release(app, cookie)).status).toBe(200);
    expect((await mine(app, cookie)).claims).toEqual([]);
    expect((await listView(app, cookie)).items.find((i) => i.id === PAN)?.quantityClaimed).toBe(1);

    const [family] = db
      .select({ id: families.id })
      .from(families)
      .where(eq(families.publicId, FAMILY))
      .all();
    const rows = db
      .select({ id: registryClaims.id, status: registryClaims.status })
      .from(registryClaims)
      .where(
        and(
          eq(registryClaims.itemId, PAN),
          eq(registryClaims.familyId, (family as { id: string }).id),
        ),
      )
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("released");
    const tombstoneId = rows[0]?.id;

    expect((await claim(app, cookie, { quantity: 1 })).status).toBe(200);
    const after = db
      .select({ id: registryClaims.id, status: registryClaims.status })
      .from(registryClaims)
      .where(
        and(
          eq(registryClaims.itemId, PAN),
          eq(registryClaims.familyId, (family as { id: string }).id),
        ),
      )
      .all();
    expect(after).toHaveLength(1);
    expect(after[0]?.id).toBe(tombstoneId as string);
    expect(after[0]?.status).toBe("reserved");
  });

  it("409s an over-claim, counting what other households already hold", async () => {
    const { app } = buildApp();
    const cookie = await guestCookie(app);
    const res = await claim(app, cookie, { quantity: 2 });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "item_fully_claimed" });

    expect((await claim(app, cookie, { quantity: 1 })).status).toBe(200);
  });

  it("404s an item id that belongs to no item, with the item-shaped code", async () => {
    const { app } = buildApp();
    const cookie = await guestCookie(app);
    const res = await claim(app, cookie, { quantity: 1 }, SLUG, "reg_nope");
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_item_not_found" });
  });
});

describe("guest claim request bodies", () => {
  it("400s a quantity outside 1..99, at either end", async () => {
    const { app } = buildApp();
    const cookie = await guestCookie(app);
    for (const quantity of [0, -1, 100, 1.5, "1"]) {
      const res = await claim(app, cookie, { quantity });
      expect(res.status).toBe(400);
      expect(await jsonBody(res)).toEqual({ error: "Missing or invalid fields" });
    }
  });

  it("400s a malformed body rather than surfacing a framework parse error", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, `${guestBase()}/items/${PAN}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: await guestCookie(app) },
      body: "{not json",
    });
    expect(res.status).toBe(400);
  });

  it("answers 413 to a body over 8 KB, claiming nothing, and reads one of exactly 8 KB", async () => {
    const { app } = buildApp();
    const cookie = await guestCookie(app);
    const send = (bytes: number) =>
      appRequest(app, `${guestBase()}/items/${PAN}/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: "{}".padEnd(bytes, " "),
      });

    const over = await send(8 * 1024 + 1);
    expect(over.status).toBe(413);
    expect(await jsonBody(over)).toEqual({ error: "Payload too large" });
    expect((await mine(app, cookie)).claims).toEqual([]);

    expect((await send(8 * 1024)).status).toBe(200);
  });

  it("stops reading a claim that declares no length once it is over 8 KB", async () => {
    const { app } = buildApp();
    const { body, seen } = countedStream(new Uint8Array(1024).fill(0x20), 1000);
    const headers = { "Content-Type": "application/json", Cookie: await guestCookie(app) };
    const res = await appRequest(app, `${guestBase()}/items/${PAN}/claim`, {
      ...streamedInit(body, headers),
      method: "POST",
    });
    expect(res.status).toBe(413);
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(40);
  });

  it("defaults an empty body to one reserved, and bounds the free text", async () => {
    const { app } = buildApp();
    const cookie = await guestCookie(app);
    expect((await claim(app, cookie, {})).status).toBe(200);
    expect((await mine(app, cookie)).claims[0]).toEqual({
      itemId: PAN,
      quantity: 1,
      status: "reserved",
      note: null,
      displayName: null,
    });

    expect((await claim(app, cookie, { note: "x".repeat(1001) })).status).toBe(400);
    expect((await claim(app, cookie, { displayName: "x".repeat(121) })).status).toBe(400);
    expect((await claim(app, cookie, { status: "released" })).status).toBe(400);
  });
});

describe("a cookie for one wedding buys nothing on another", () => {
  it("cannot claim another wedding's item", async () => {
    const { app } = buildApp();
    const foreign = await guestCookie(app, FOREIGN_FAMILY);
    const res = await claim(app, foreign, { quantity: 1 });
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
  });

  it("cannot release another wedding's claim", async () => {
    const { app } = buildApp();
    const local = await guestCookie(app);
    expect((await claim(app, local, { quantity: 1 })).status).toBe(200);

    const foreign = await guestCookie(app, FOREIGN_FAMILY);
    const res = await release(app, foreign);
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
    expect((await mine(app, local)).claims).toHaveLength(1);
  });

  it("cannot read another wedding's list at all", async () => {
    const { app } = buildApp();
    const foreign = await guestCookie(app, FOREIGN_FAMILY);
    const res = await appRequest(app, guestBase(), { headers: { Cookie: foreign } });
    expect(res.status).toBe(404);
    const raw = await res.text();
    expect(JSON.parse(raw)).toEqual({ error: "registry_not_found" });
    expect(raw).not.toContain("Your presence is the present.");
  });

  it("cannot read its own household on another wedding's slug either", async () => {
    const { app } = buildApp({ shippingAddress: "12 Wattle St, Fitzroy" });
    const local = await guestCookie(app);
    expect((await claim(app, local, { quantity: 1 })).status).toBe(200);

    const foreign = await guestCookie(app, FOREIGN_FAMILY);
    const res = await appRequest(app, `${guestBase()}/mine`, { headers: { Cookie: foreign } });
    expect(res.status).toBe(404);
    const raw = await res.text();
    expect(JSON.parse(raw)).toEqual({ error: "registry_not_found" });
    expect(raw).not.toContain("12 Wattle St");
  });

  it("works the other way round too — the bootstrap cookie is useless next door", async () => {
    const { app } = buildApp();
    const local = await guestCookie(app);
    const res = await claim(app, local, { quantity: 1 }, OTHER_SLUG, OTHER_ITEM);
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
  });
});

describe("a host preview session reads the gift list and writes nothing", () => {
  type TestDb = ReturnType<typeof buildApp>["db"];

  async function previewCookie(app: App, db: TestDb) {
    const { publicId } = await Effect.runPromise(
      hostCodeService
        .ensureForWedding(BOOTSTRAP_WEDDING_ID, SLUG)
        .pipe(Effect.provideService(DbService, db)),
    );
    const [host] = db
      .select({ id: families.id })
      .from(families)
      .where(eq(families.publicId, publicId))
      .all();
    return { cookie: await guestCookie(app, publicId), hostId: (host as { id: string }).id };
  }

  function hostClaims(db: TestDb, hostId: string) {
    return db
      .select({ status: registryClaims.status, quantity: registryClaims.quantity })
      .from(registryClaims)
      .where(eq(registryClaims.familyId, hostId))
      .all();
  }

  function holdAsHost(db: TestDb, hostId: string) {
    const now = Temporal.Now.instant();
    db.insert(registryClaims)
      .values({
        id: "rcl_host",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: BOWL,
        familyId: hostId,
        quantity: 1,
        status: "reserved",
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  it("reads the list and its own household, which says it is a preview", async () => {
    const { app, db } = buildApp();
    const { cookie } = await previewCookie(app, db);
    const list = await listView(app, cookie);
    expect(list.items.map((i) => i.id)).toEqual([BOWL, PAN]);
    expect(await mine(app, cookie)).toEqual({ claims: [], preview: true });
    expect("preview" in (await mine(app, await guestCookie(app)))).toBe(false);
  });

  it("cannot reserve a gift", async () => {
    const { app, db } = buildApp();
    const { cookie, hostId } = await previewCookie(app, db);
    const res = await claim(app, cookie, { quantity: 1 });
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "preview_read_only" });
    expect(hostClaims(db, hostId)).toEqual([]);
  });

  it("cannot mark a gift purchased", async () => {
    const { app, db } = buildApp();
    const { cookie, hostId } = await previewCookie(app, db);
    const res = await claim(app, cookie, { quantity: 1, status: "purchased" });
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "preview_read_only" });
    expect(hostClaims(db, hostId)).toEqual([]);
  });

  it("cannot change a reservation its household already holds", async () => {
    const { app, db } = buildApp();
    const { cookie, hostId } = await previewCookie(app, db);
    holdAsHost(db, hostId);
    const res = await claim(app, cookie, { quantity: 2, status: "purchased" }, SLUG, BOWL);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "preview_read_only" });
    expect(hostClaims(db, hostId)).toEqual([{ status: "reserved", quantity: 1 }]);
  });

  it("cannot release a gift, even one its household already holds", async () => {
    const { app, db } = buildApp();
    const { cookie, hostId } = await previewCookie(app, db);
    holdAsHost(db, hostId);
    const res = await release(app, cookie, SLUG, BOWL);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "preview_read_only" });
    expect(hostClaims(db, hostId)).toEqual([{ status: "reserved", quantity: 1 }]);

    const guest = await release(app, await guestCookie(app), SLUG, BOWL);
    expect(guest.status).toBe(404);
    expect(await jsonBody(guest)).toEqual({ error: "registry_item_not_found" });
  });
});

describe("GET /api/invite/:slug/registry/image/:name", () => {
  function plant(assets: ReturnType<typeof createAssetsStub>, key: string) {
    assets._store.set(key, { bytes: PNG.buffer.slice(0) as ArrayBuffer, contentType: "image/png" });
  }

  it("serves a published registry's image to anyone, no cookie", async () => {
    const { app, assets } = buildApp();
    plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`);
    const res = await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  });

  it("tells a Worker-cache hit the same hour the miss carried", async () => {
    const cache = createCacheStub();
    await withCaches(cache.caches, async () => {
      const images = createImagesStub();
      const { app, assets } = buildApp({ images });
      plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`);

      const miss = await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`);
      expect(miss.headers.get("cache-control")).toBe("public, max-age=3600");
      const hit = await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`);
      expect(hit.status).toBe(200);
      expect(images.widths).toHaveLength(1);
      expect(hit.headers.get("cache-control")).toBe("public, max-age=3600");
    });
  });

  const closings = [
    [
      "the list is unpublished",
      (db: ReturnType<typeof buildApp>["db"]) =>
        db
          .update(registrySettings)
          .set({ published: false })
          .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
          .run(),
    ],
    [
      "the wedding drops below Gold",
      (db: ReturnType<typeof buildApp>["db"]) => setTier(db, BOOTSTRAP_WEDDING_ID, "ivory"),
    ],
    [
      "the gift is deleted",
      (db: ReturnType<typeof buildApp>["db"]) =>
        db.delete(registryItems).where(eq(registryItems.id, PAN)).run(),
    ],
  ] as const;

  for (const [label, close] of closings) {
    it(`stops serving the moment ${label}, though the Worker cache holds the bytes`, async () => {
      const cache = createCacheStub();
      await withCaches(cache.caches, async () => {
        const images = createImagesStub();
        const { app, assets, db } = buildApp({ images });
        plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`);

        expect((await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`)).status).toBe(200);
        expect(cache.store.size).toBe(1);

        close(db);
        const res = await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`);
        expect(res.status).toBe(404);
        expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
        expect(cache.store.size).toBe(1);
      });
    });
  }

  it("refuses every name that is not a registry key, and never leaves the prefix", async () => {
    const { app, assets } = buildApp();
    plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`);
    plant(assets, `assets/${OTHER_WEDDING_ID}/registry-secret`);
    for (const name of [
      "..%2Fwed_other%2Fregistry-secret",
      "hero-1234",
      "registry-",
      "registry-abc.jpg",
    ]) {
      const res = await appRequest(app, `${guestBase()}/image/${name}`);
      expect(res.status).toBe(404);
      expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
    }
    for (const name of [
      "../wed_other/registry-secret",
      "registry-secret/../../wed_other/registry-secret",
    ]) {
      expect((await appRequest(app, `${guestBase()}/image/${name}`)).status).toBe(404);
    }
    expect((await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`)).status).toBe(200);
  });

  it("404s a listed name with no object behind it, same body as everything else", async () => {
    const { app, db } = buildApp();
    db.update(registryItems)
      .set({ imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/registry-missing` })
      .where(eq(registryItems.id, BOWL))
      .run();
    const res = await appRequest(app, `${guestBase()}/image/registry-missing`);
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
  });

  it("404s an object no item of this wedding names, though R2 still holds it", async () => {
    const { app, assets, db } = buildApp();
    plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/registry-orphan`);
    expect((await appRequest(app, `${guestBase()}/image/registry-orphan`)).status).toBe(404);

    plant(assets, `assets/${OTHER_WEDDING_ID}/registry-elsewhere`);
    plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/registry-elsewhere`);
    db.update(registryItems)
      .set({ imageKey: `assets/${OTHER_WEDDING_ID}/registry-elsewhere` })
      .where(eq(registryItems.id, BOWL))
      .run();
    const res = await appRequest(app, `${guestBase()}/image/registry-elsewhere`);
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
  });

  it("404s this wedding's image when only another wedding's item names it", async () => {
    const { app, assets, db } = buildApp();
    plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/registry-cross`);
    db.update(registryItems)
      .set({ imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/registry-cross` })
      .where(eq(registryItems.id, OTHER_ITEM))
      .run();
    const res = await appRequest(app, `${guestBase()}/image/registry-cross`);
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "registry_not_found" });
  });

  it("stops serving a replaced picture's old name, over a warm Worker cache", async () => {
    const cache = createCacheStub();
    await withCaches(cache.caches, async () => {
      const { app, assets, db } = buildApp({ images: createImagesStub() });
      plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`);
      expect((await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`)).status).toBe(200);

      plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/registry-pan-new`);
      db.update(registryItems)
        .set({ imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/registry-pan-new` })
        .where(eq(registryItems.id, PAN))
        .run();

      expect((await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`)).status).toBe(404);
      expect((await appRequest(app, `${guestBase()}/image/registry-pan-new`)).status).toBe(200);
    });
  });

  it("revalidates with a 304 only after the gate, never instead of it", async () => {
    const { app, assets, db } = buildApp();
    plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`);
    const url = `${guestBase()}/image/${PAN_IMAGE}`;
    const first = await appRequest(app, url);
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);

    const again = { headers: { "If-None-Match": etag! } };
    const fresh = await appRequest(app, url, again);
    expect(fresh.status).toBe(304);
    expect(fresh.headers.get("cache-control")).toBe("public, max-age=3600");

    db.delete(registryItems).where(eq(registryItems.id, PAN)).run();
    const gone = await appRequest(app, url, again);
    expect(gone.status).toBe(404);
    expect(await jsonBody(gone)).toEqual({ error: "registry_not_found" });
  });

  it("gates each request with one statement, through the image index", async () => {
    const { app, assets, db } = buildApp();
    plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`);
    const statements = recordStatements(db);
    expect((await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`)).status).toBe(200);
    expect(statements).toHaveLength(1);
    const plan = (
      db.$client.query(`EXPLAIN QUERY PLAN ${statements[0]!.sql}`).all() as Array<{
        detail: string;
      }>
    )
      .map((r) => r.detail)
      .join("\n");
    expect(plan).toMatch(
      /SEARCH registry_items USING (COVERING )?INDEX registry_items_wedding_image_idx \(wedding_id=\? AND image_key=\?\)/,
    );
    expect(plan).not.toMatch(/SCAN registry_items/);
  });

  it("ignores the client ?v= for cache keying — looping ?v= re-bills nothing", async () => {
    const cache = createCacheStub();
    await withCaches(cache.caches, async () => {
      const images = createImagesStub();
      const { app, assets } = buildApp({ images });
      plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`);

      const accept = { accept: "image/avif,image/webp,*/*" };
      const first = await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}?v=1`, {
        headers: accept,
      });
      expect(first.status).toBe(200);
      expect(new Uint8Array(await first.arrayBuffer())).toEqual(TRANSFORMED);
      expect(images.widths).toHaveLength(1);
      expect(cache.store.size).toBe(1);

      for (const v of [2, 3, 4, 5]) {
        const res = await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}?v=${v}`, {
          headers: accept,
        });
        expect(res.status).toBe(200);
        expect(new Uint8Array(await res.arrayBuffer())).toEqual(TRANSFORMED);
      }
      expect(images.widths).toHaveLength(1);
      expect(cache.store.size).toBe(1);
    });
  });

  it("keys the cache per image name, so two gifts never share one entry", async () => {
    const cache = createCacheStub();
    await withCaches(cache.caches, async () => {
      const images = createImagesStub();
      const { app, assets, db } = buildApp({ images });
      db.update(registryItems)
        .set({ imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/registry-bowl` })
        .where(eq(registryItems.id, BOWL))
        .run();
      plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/${PAN_IMAGE}`);
      plant(assets, `assets/${BOOTSTRAP_WEDDING_ID}/registry-bowl`);

      await appRequest(app, `${guestBase()}/image/${PAN_IMAGE}`);
      await appRequest(app, `${guestBase()}/image/registry-bowl`);
      expect(cache.store.size).toBe(2);
    });
  });
});
