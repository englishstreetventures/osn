import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  families,
  linkThumbTransforms,
  registryClaims,
  registryContributions,
  registryItems,
  registrySettings,
  weddingHosts,
  weddings,
} from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { CIRE_METRICS } from "../../src/metrics";
import { createAssetsStub, MAX_IMAGE_BYTES } from "../../src/services/invite-assets";
import type {
  ImagesBindingLike,
  ImageTransformHandle,
} from "../../src/services/invite-image-transform";
import type { LinkPreviewOptions } from "../../src/services/link-preview";
import { MONTHLY_THUMB_TRANSFORMS } from "../../src/services/link-thumbnail";
import { organiserSessionService } from "../../src/services/organiser-session";
import type {
  GiftLogEntryDto,
  RegistryItemDto,
  RegistrySnapshot,
} from "../../src/services/registry";
import { StripeError, type StripeClient } from "../../src/services/stripe";
import type { Tier } from "../../src/services/tiers";
import { appRequest, beforeStatement, jsonBody, recordStatements, setTier } from "../test-helpers";
import type { RecordedStatement } from "../test-helpers";
import { captureScrubbed } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const STRANGER = "usr_stranger";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const unreached = () => Effect.fail(new StripeError({ reason: "not used here" }));
const configuredStripe: StripeClient = {
  createAccount: unreached,
  createAccountLink: unreached,
  retrieveAccount: unreached,
  createCheckoutSession: unreached,
  retrieveCheckoutSession: unreached,
};

function buildApp({
  tier = "ivory",
  linkPreview,
  assets,
  images,
  thumbRequireTransform,
  seed,
  stripe = null,
  stripeWebhookSecret = null,
}: {
  tier?: Tier;
  linkPreview?: LinkPreviewOptions;
  assets?: ReturnType<typeof createAssetsStub>;
  images?: ImagesBindingLike;
  thumbRequireTransform?: boolean;
  stripe?: StripeClient | null;
  stripeWebhookSecret?: string | null;
  seed?: (db: ReturnType<typeof createDb>) => void;
} = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  const now = Temporal.Now.instant();
  db.insert(weddingHosts)
    .values({
      id: "whost_editor",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: EDITOR,
      addedByOsnProfileId: OWNER,
      role: "editor",
      createdAt: now,
    })
    .run();
  db.insert(weddingHosts)
    .values({
      id: "whost_viewer",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: VIEWER,
      addedByOsnProfileId: OWNER,
      role: "viewer",
      createdAt: now,
    })
    .run();
  insertWedding(db, {
    id: "wed_other",
    slug: "other-wedding",
    displayName: "Other",
    createdAt: now,
    updatedAt: now,
    owners: ["usr_bob"],
  });

  setTier(db, BOOTSTRAP_WEDDING_ID, tier);

  seed?.(db);

  return createApp(db, {
    osnTestKey: auth.key,
    registryPreviewLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    registryImageLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    registryThumbLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    registryThumbRequireTransform: thumbRequireTransform,
    registryLinkPreviewOptions: linkPreview,
    assets,
    images,
    stripe,
    stripeWebhookSecret,
  });
}
type App = ReturnType<typeof buildApp>;

async function req(
  app: App,
  method: string,
  path: string,
  profileId: string | undefined,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const base = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/registry`;
const ITEM = { title: "Copper pan", priceMinor: 12_000, quantityWanted: 2 };

function seedGifts(db: ReturnType<typeof createDb>, n: number): void {
  const family = db
    .select({ id: families.id })
    .from(families)
    .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
    .get();
  expect(family).toBeDefined();
  const start = Temporal.Now.instant().epochMilliseconds - n * 1_000;
  for (let i = 0; i < n; i += 1) {
    const at = Temporal.Instant.fromEpochMilliseconds(start + i * 1_000);
    db.insert(registryContributions)
      .values({
        id: `rct_${String(i).padStart(4, "0")}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: family!.id,
        status: "succeeded",
        amountMinor: 1_000,
        currency: "AUD",
        createdAt: at,
        updatedAt: at,
      })
      .run();
  }
}

async function seedItem(app: App): Promise<RegistryItemDto> {
  const res = await req(app, "POST", `${base}/items`, EDITOR, ITEM);
  expect(res.status).toBe(200);
  return ((await res.json()) as { item: RegistryItemDto }).item;
}

describe("the registry is a Gold module", () => {
  const routes: Array<[string, string, unknown?]> = [
    ["GET", base],
    ["GET", `${base}/gifts`],
    ["PUT", `${base}/settings`, { published: true }],
    ["POST", `${base}/items`, ITEM],
    ["PATCH", `${base}/items/reorder`, { orderedIds: ["reg_x"] }],
    ["PATCH", `${base}/items/reg_x`, { title: "x" }],
    ["DELETE", `${base}/items/reg_x`],
    ["POST", `${base}/gifts/claim/rcl_x/thanked`, { thanked: true }],
    ["POST", `${base}/gifts/claim/rcl_x/note-hidden`, { hidden: true }],
    ["POST", `${base}/link-preview`, { url: "https://shop.example/pan" }],
    ["POST", `${base}/link-preview/image`, { url: "https://cdn.example/pan.jpg" }],
    ["POST", `${base}/image`],
    ["POST", `${base}/image/from-url`, { url: "https://cdn.example/pan.jpg" }],
    ["GET", `${base}/image/registry-abc`],
  ];

  for (const [method, path, body] of routes) {
    it(`${method} ${path.replace(base, "…")} → 402 payment_required on Ivory`, async () => {
      const res = await req(buildApp(), method, path, OWNER, body);
      expect(res.status).toBe(402);
      expect(await jsonBody(res)).toEqual({ error: "payment_required", tier: "gold" });
    });
  }

  it("opens on Gold and on Crimson", async () => {
    for (const tier of ["gold", "crimson"] as const) {
      expect((await req(buildApp({ tier }), "GET", base, VIEWER)).status, tier).toBe(200);
    }
  });

  it("401 without a token, before the tier gate is consulted", async () => {
    expect((await req(buildApp(), "GET", base, undefined)).status).toBe(401);
  });

  it("a stranger gets 403, not 402 — the role gate runs first", async () => {
    expect((await req(buildApp(), "GET", base, STRANGER)).status).toBe(403);
  });
});

describe("registry routes (Gold)", () => {
  it("viewer may read, editor may write, viewer may not write", async () => {
    const app = buildApp({ tier: "gold" });
    expect((await req(app, "GET", base, VIEWER)).status).toBe(200);

    const viewerWrite = await req(app, "POST", `${base}/items`, VIEWER, ITEM);
    expect(viewerWrite.status).toBe(403);
    expect(((await viewerWrite.json()) as { error: string }).error).toBe("read_only_role");

    expect((await req(app, "POST", `${base}/items`, EDITOR, ITEM)).status).toBe(200);
  });

  it("reads back an unpublished, empty registry", async () => {
    const res = await req(buildApp({ tier: "gold" }), "GET", base, OWNER);
    const body = (await res.json()) as RegistrySnapshot;
    expect(body.settings.published).toBe(false);
    expect(body.items).toEqual([]);
    expect(body.settings.stripeConnected).toBe(false);
    expect(body.gifts).toEqual([]);
    expect(body.currency).toBe("AUD");
    expect(body.contributionsPrimaryMinor).toBe(0);
    expect(body.giftSummary).toBeNull();
  });

  for (const [label, deployment, takesPayments] of [
    [
      "a Stripe key and a webhook secret",
      { stripe: configuredStripe, stripeWebhookSecret: "whsec_test_connect" },
      true,
    ],
    [
      "a Stripe key and no webhook secret",
      { stripe: configuredStripe, stripeWebhookSecret: null },
      false,
    ],
    [
      "a Stripe key and a blank webhook secret",
      { stripe: configuredStripe, stripeWebhookSecret: "  " },
      false,
    ],
    ["no Stripe key", { stripe: null, stripeWebhookSecret: "whsec_test_connect" }, false],
  ] as const) {
    it(`says money ${takesPayments ? "can" : "cannot"} be taken on a deployment with ${label}`, async () => {
      const res = await req(buildApp({ tier: "gold", ...deployment }), "GET", base, OWNER);
      expect(res.status).toBe(200);
      const body = (await res.json()) as RegistrySnapshot & { takesPayments: unknown };
      expect(body.takesPayments).toBe(takesPayments);
    });
  }

  it("hands the parting gift summary out on the same GET as the gift log", async () => {
    const kept = {
      sweptOn: "2026-06-17",
      firstGiftOn: "2025-05-11",
      lastGiftOn: "2025-05-20",
      claims: { reserved: 1, purchased: 2 },
      contributions: {
        count: 3,
        totals: [{ currency: "AUD", amountMinor: 17_500, count: 3 }],
        gifts: [
          { on: "2025-05-11", amountMinor: 10_000, currency: "AUD" },
          { on: "2025-05-11", amountMinor: 5_000, currency: "AUD" },
          { on: "2025-05-20", amountMinor: 2_500, currency: "AUD" },
        ],
      },
    };
    const app = buildApp({
      tier: "gold",
      seed: (db) => {
        const now = Temporal.Now.instant();
        db.insert(registrySettings)
          .values({
            weddingId: BOOTSTRAP_WEDDING_ID,
            published: true,
            giftSummaryJson: JSON.stringify(kept),
            giftSummaryAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      },
    });
    const body = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(body.giftSummary).toEqual(kept);
    expect(body.gifts).toEqual([]);
  });

  it("runs the item lifecycle end to end", async () => {
    const app = buildApp({ tier: "gold" });
    const item = await seedItem(app);
    expect(item.title).toBe("Copper pan");
    expect(item.quantityWanted).toBe(2);
    expect(item.quantityClaimed).toBe(0);

    const patched = await req(app, "PATCH", `${base}/items/${item.id}`, EDITOR, {
      title: "Copper saucepan",
      priceMinor: null,
    });
    expect(patched.status).toBe(200);
    expect(((await patched.json()) as { item: RegistryItemDto }).item.priceMinor).toBeNull();

    expect((await req(app, "DELETE", `${base}/items/${item.id}`, EDITOR)).status).toBe(200);
    const after = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(after.items).toEqual([]);
  });

  it("authors a cash fund with a target the couple alone read back", async () => {
    const app = buildApp({ tier: "gold" });
    const fundWrites = (action: "create" | "update" | "remove" = "create") =>
      counterValue(CIRE_METRICS.registryItemWrite, { action, kind: "cash_fund" });
    const before = await fundWrites();
    const updatesBefore = await fundWrites("update");
    const removesBefore = await fundWrites("remove");
    const res = await req(app, "POST", `${base}/items`, EDITOR, {
      kind: "cash_fund",
      title: "Honeymoon in Kyoto",
      description: "Trains, temples and a very good dinner.",
      targetMinor: 500_000,
    });
    expect(res.status).toBe(200);
    const { item } = (await res.json()) as { item: RegistryItemDto };
    expect(item.kind).toBe("cash_fund");
    expect(item.targetMinor).toBe(500_000);
    expect(item.priceMinor).toBeNull();
    expect(item.quantityWanted).toBe(1);
    expect((await fundWrites()) - before).toBe(1);

    const moved = await req(app, "PATCH", `${base}/items/${item.id}`, EDITOR, {
      targetMinor: 650_000,
      title: "Honeymoon",
    });
    expect(moved.status).toBe(200);
    expect((await fundWrites("update")) - updatesBefore).toBe(1);
    const snap = (await (await req(app, "GET", base, VIEWER)).json()) as RegistrySnapshot;
    expect(snap.items).toHaveLength(1);
    expect(snap.items[0]).toMatchObject({
      kind: "cash_fund",
      title: "Honeymoon",
      targetMinor: 650_000,
    });

    const open = await req(app, "POST", `${base}/items`, EDITOR, {
      kind: "cash_fund",
      title: "House deposit",
    });
    expect(open.status).toBe(200);
    expect(((await open.json()) as { item: RegistryItemDto }).item.targetMinor).toBeNull();

    expect((await req(app, "DELETE", `${base}/items/${item.id}`, EDITOR)).status).toBe(200);
    expect((await fundWrites("remove")) - removesBefore).toBe(1);
  });

  it("refuses a field that belongs to the other kind, on create and on edit", async () => {
    const app = buildApp({ tier: "gold" });
    const fund = { kind: "cash_fund", title: "Honeymoon" };
    for (const body of [
      { ...fund, priceMinor: 10_000 },
      { ...fund, externalUrl: "https://shop.example/trip" },
      { ...fund, quantityWanted: 3 },
      { ...fund, category: "Travel" },
      { title: "Copper pan", targetMinor: 10_000 },
      { kind: "product", title: "Copper pan", targetMinor: 10_000 },
      { title: "Copper pan", priceMinor: 10_000, targetMinor: 10_000 },
      { ...fund, priceMinor: 10_000, targetMinor: 10_000 },
    ]) {
      const res = await req(app, "POST", `${base}/items`, EDITOR, body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("invalid_item_fields");
    }

    const created = await req(app, "POST", `${base}/items`, EDITOR, fund);
    const fundId = ((await created.json()) as { item: RegistryItemDto }).item.id;
    const product = await seedItem(app);
    for (const [id, patch] of [
      [fundId, { priceMinor: 10_000 }],
      [fundId, { externalUrl: "https://shop.example/trip" }],
      [fundId, { quantityWanted: 3 }],
      [fundId, { category: "Travel" }],
      [product.id, { targetMinor: 10_000 }],
      [product.id, { priceMinor: 10_000, targetMinor: 10_000 }],
      [fundId, { priceMinor: 10_000, targetMinor: 10_000 }],
    ] as const) {
      const res = await req(app, "PATCH", `${base}/items/${id}`, EDITOR, patch);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("invalid_item_fields");
    }

    const snap = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(snap.items.find((i) => i.id === fundId)).toMatchObject({
      priceMinor: null,
      externalUrl: null,
      quantityWanted: 1,
      category: null,
    });
    expect(snap.items.find((i) => i.id === product.id)?.targetMinor).toBeNull();
  });

  it("never changes an item's kind on edit, and refuses a kind it does not know", async () => {
    const app = buildApp({ tier: "gold" });
    const product = await seedItem(app);
    const patched = await req(app, "PATCH", `${base}/items/${product.id}`, EDITOR, {
      kind: "cash_fund",
      title: "Copper saucepan",
    });
    expect(patched.status).toBe(200);
    expect(((await patched.json()) as { item: RegistryItemDto }).item.kind).toBe("product");

    const unknown = await req(app, "POST", `${base}/items`, EDITOR, { kind: "gift", title: "Pan" });
    expect(unknown.status).toBe(400);
  });

  it("refuses a target that is not a positive whole amount", async () => {
    const app = buildApp({ tier: "gold" });
    for (const targetMinor of [0, -100, 12.5, 9_000_000_000_001]) {
      const res = await req(app, "POST", `${base}/items`, EDITOR, {
        kind: "cash_fund",
        title: "Honeymoon",
        targetMinor,
      });
      expect(res.status).toBe(400);
    }
  });

  it("still 404s an edit naming no item, whatever fields it carries", async () => {
    const app = buildApp({ tier: "gold" });
    for (const patch of [{ targetMinor: 10_000 }, { priceMinor: 10_000 }]) {
      const res = await req(app, "PATCH", `${base}/items/reg_not_mine`, EDITOR, patch);
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: string }).error).toBe("registry_item_not_found");
    }
  });

  it("404s an item id from another wedding", async () => {
    const app = buildApp({ tier: "gold" });
    const item = await seedItem(app);
    const res = await req(app, "PATCH", `${base}/items/reg_not_mine`, EDITOR, { title: "x" });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("registry_item_not_found");
    const snap = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(snap.items[0]!.id).toBe(item.id);
  });

  it("rejects a non-https external URL", async () => {
    const app = buildApp({ tier: "gold" });
    for (const externalUrl of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://shop.example/thing",
      "not a url",
    ]) {
      const res = await req(app, "POST", `${base}/items`, EDITOR, { title: "T", externalUrl });
      expect(res.status).toBe(400);
    }
    const ok = await req(app, "POST", `${base}/items`, EDITOR, {
      title: "T",
      externalUrl: "https://shop.example/thing",
    });
    expect(ok.status).toBe(200);
  });

  it("rejects a malformed body and an out-of-range quantity", async () => {
    const app = buildApp({ tier: "gold" });
    expect((await req(app, "POST", `${base}/items`, EDITOR, { title: "" })).status).toBe(400);
    expect(
      (await req(app, "POST", `${base}/items`, EDITOR, { title: "T", quantityWanted: 0 })).status,
    ).toBe(400);
    expect(
      (await req(app, "POST", `${base}/items`, EDITOR, { title: "T", quantityWanted: 1000 }))
        .status,
    ).toBe(400);
    const raw = await appRequest(app, `${base}/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign(EDITOR)}`,
      },
      body: "{ not json",
    });
    expect(raw.status).toBe(400);
  });

  it("reorders items", async () => {
    const app = buildApp({ tier: "gold" });
    const a = await seedItem(app);
    const bRes = await req(app, "POST", `${base}/items`, EDITOR, { title: "Kettle" });
    const b = ((await bRes.json()) as { item: RegistryItemDto }).item;

    expect(
      (await req(app, "PATCH", `${base}/items/reorder`, EDITOR, { orderedIds: [b.id, a.id] }))
        .status,
    ).toBe(200);
    const snap = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(snap.items.map((i) => i.id)).toEqual([b.id, a.id]);
  });

  it("saves settings but refuses to enable cash gifts without a live Stripe account", async () => {
    const app = buildApp({ tier: "gold" });
    const saved = await req(app, "PUT", `${base}/settings`, EDITOR, {
      published: true,
      message: "No boxed gifts please",
    });
    expect(saved.status).toBe(200);

    const cash = await req(app, "PUT", `${base}/settings`, EDITOR, { cashGiftsEnabled: true });
    expect(cash.status).toBe(409);
    expect(((await cash.json()) as { error: string }).error).toBe("stripe_not_ready");

    const snap = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(snap.settings.published).toBe(true);
    expect(snap.settings.cashGiftsEnabled).toBe(false);
  });

  it("refuses cash gifts priced in a currency Stripe would not settle", async () => {
    const app = buildApp({
      tier: "gold",
      seed: (db) => {
        const now = Temporal.Now.instant();
        db.insert(registrySettings)
          .values({
            weddingId: BOOTSTRAP_WEDDING_ID,
            stripeAccountId: "acct_live",
            stripeConnectedByOsnProfileId: OWNER,
            stripeChargesEnabled: true,
            stripeDefaultCurrency: "USD",
            createdAt: now,
            updatedAt: now,
          })
          .run();
      },
    });

    const cash = await req(app, "PUT", `${base}/settings`, EDITOR, { cashGiftsEnabled: true });
    expect(cash.status).toBe(409);
    expect(((await cash.json()) as { error: string }).error).toBe("currency_mismatch");

    const snap = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(snap.settings.cashGiftsEnabled).toBe(false);
  });

  it("refuses the same through an organiser session cookie, and 401s a dead one", async () => {
    let token: Promise<string> = Promise.resolve("");
    const app = buildApp({
      tier: "gold",
      seed: (db) => {
        const now = Temporal.Now.instant();
        db.insert(registrySettings)
          .values({
            weddingId: BOOTSTRAP_WEDDING_ID,
            stripeAccountId: "acct_live",
            stripeConnectedByOsnProfileId: OWNER,
            stripeChargesEnabled: true,
            stripeDefaultCurrency: null,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        token = seedOrganiserSession(db, EDITOR);
      },
    });
    const put = (cookie: string) =>
      appRequest(app, `${base}/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ cashGiftsEnabled: true }),
      });

    const live = await put(`cire_org_session=${await token}`);
    expect(live.status).toBe(409);
    expect(((await live.json()) as { error: string }).error).toBe("stripe_currency_unknown");
    expect((await put("cire_org_session=not-a-live-session-token")).status).toBe(401);
  });

  it("answers a stale tab turning cash gifts on with settings_changed, not a Stripe code", async () => {
    const app = buildApp({
      tier: "gold",
      seed: (db) => {
        const now = Temporal.Now.instant();
        db.insert(registrySettings)
          .values({
            weddingId: BOOTSTRAP_WEDDING_ID,
            headline: "Theirs",
            stripeAccountId: "acct_live",
            stripeConnectedByOsnProfileId: OWNER,
            stripeChargesEnabled: true,
            stripeDefaultCurrency: "AUD",
            createdAt: now,
            updatedAt: now,
          })
          .run();
      },
    });

    const cash = await req(app, "PUT", `${base}/settings`, EDITOR, {
      cashGiftsEnabled: true,
      headline: "Ours",
      expected: { cashGiftsEnabled: false, headline: "What we saw" },
    });
    expect(cash.status).toBe(409);
    const body = (await cash.json()) as { error: string; settings: { headline: string } };
    expect(body.error).toBe("settings_changed");
    expect(body.settings.headline).toBe("Theirs");
  });

  it("refuses to switch cash gifts on before Stripe names the currency it settles in", async () => {
    const app = buildApp({
      tier: "gold",
      seed: (db) => {
        const now = Temporal.Now.instant();
        db.insert(registrySettings)
          .values({
            weddingId: BOOTSTRAP_WEDDING_ID,
            stripeAccountId: "acct_live",
            stripeConnectedByOsnProfileId: OWNER,
            stripeChargesEnabled: true,
            stripeDefaultCurrency: null,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      },
    });

    const cash = await req(app, "PUT", `${base}/settings`, EDITOR, { cashGiftsEnabled: true });
    expect(cash.status).toBe(409);
    expect(((await cash.json()) as { error: string }).error).toBe("stripe_currency_unknown");

    const snap = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(snap.settings.cashGiftsEnabled).toBe(false);
  });

  it("lets a stale tab change what it touched and nothing else, and refuses a field that moved", async () => {
    const app = buildApp({ tier: "gold" });
    await req(app, "PUT", `${base}/settings`, OWNER, {
      published: true,
      shippingAddress: "1 Example St",
    });

    const owner = await req(app, "PUT", `${base}/settings`, OWNER, {
      published: false,
      shippingAddress: null,
      expected: { published: true, shippingAddress: "1 Example St" },
    });
    expect(owner.status).toBe(200);

    const heading = await req(app, "PUT", `${base}/settings`, EDITOR, {
      headline: "Gifts",
      expected: { headline: null },
    });
    expect(heading.status).toBe(200);
    let snap = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(snap.settings.published).toBe(false);
    expect(snap.settings.shippingAddress).toBeNull();
    expect(snap.settings.headline).toBe("Gifts");

    const address = await req(app, "PUT", `${base}/settings`, EDITOR, {
      shippingAddress: "2 Example St",
      expected: { shippingAddress: "1 Example St" },
    });
    expect(address.status).toBe(409);
    const body = (await address.json()) as {
      error: string;
      settings: RegistrySnapshot["settings"];
    };
    expect(body.error).toBe("settings_changed");
    expect(body.settings.shippingAddress).toBeNull();
    expect(body.settings.published).toBe(false);
    snap = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(snap.settings.shippingAddress).toBeNull();
  });

  it("lets only an owner or editor save the settings", async () => {
    const app = buildApp({ tier: "gold" });
    await req(app, "PUT", `${base}/settings`, OWNER, { published: true });

    expect(
      (await req(app, "PUT", `${base}/settings`, undefined, { published: false })).status,
    ).toBe(401);
    const viewer = await req(app, "PUT", `${base}/settings`, VIEWER, { published: false });
    expect(viewer.status).toBe(403);
    expect(((await viewer.json()) as { error: string }).error).toBe("read_only_role");
    expect((await req(app, "PUT", `${base}/settings`, STRANGER, { published: false })).status).toBe(
      403,
    );

    const snap = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(snap.settings.published).toBe(true);
  });

  it("400s a malformed `expected`, and answers an empty save with the row", async () => {
    const app = buildApp({ tier: "gold" });
    await req(app, "PUT", `${base}/settings`, OWNER, { headline: "Ours" });

    const bad = await req(app, "PUT", `${base}/settings`, EDITOR, {
      published: true,
      expected: { published: "no" },
    });
    expect(bad.status).toBe(400);

    const empty = await req(app, "PUT", `${base}/settings`, EDITOR, {});
    expect(empty.status).toBe(200);
    const body = (await empty.json()) as { settings: RegistrySnapshot["settings"] };
    expect(body.settings.headline).toBe("Ours");
    expect(body.settings.published).toBe(false);
  });

  it("tells a co-host whether an account is connected, never its id or the payouts flag", async () => {
    const app = buildApp({
      tier: "gold",
      seed: (db) => {
        const now = Temporal.Now.instant();
        db.insert(registrySettings)
          .values({
            weddingId: BOOTSTRAP_WEDDING_ID,
            stripeAccountId: "acct_live",
            stripeConnectedByOsnProfileId: OWNER,
            stripeChargesEnabled: true,
            stripePayoutsEnabled: true,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      },
    });

    const read = await req(app, "GET", base, VIEWER);
    const readText = await read.text();
    const snap = JSON.parse(readText) as RegistrySnapshot;
    expect(snap.settings.stripeConnected).toBe(true);
    expect(snap.settings.stripeChargesEnabled).toBe(true);
    expect(readText).not.toContain("acct_live");
    expect(readText).not.toContain("stripePayoutsEnabled");

    const write = await req(app, "PUT", `${base}/settings`, EDITOR, { headline: "Gifts" });
    expect(write.status).toBe(200);
    const writeText = await write.text();
    expect(writeText).not.toContain("acct_live");
    expect(writeText).not.toContain("stripePayoutsEnabled");
    expect(
      (JSON.parse(writeText) as { settings: RegistrySnapshot["settings"] }).settings
        .stripeConnected,
    ).toBe(true);

    const refused = await req(app, "PUT", `${base}/settings`, EDITOR, {
      headline: "Other",
      expected: { headline: "Not what is stored" },
    });
    expect(refused.status).toBe(409);
    const refusedText = await refused.text();
    expect(refusedText).not.toContain("acct_live");
    expect(refusedText).not.toContain("stripePayoutsEnabled");
  });

  it("400s an image key that names another wedding's upload", async () => {
    const app = buildApp({ tier: "gold" });
    const foreign = await req(app, "POST", `${base}/items`, EDITOR, {
      title: "T",
      imageKey: "assets/wed_other/registry-abc",
    });
    expect(foreign.status).toBe(400);
    expect(((await foreign.json()) as { error: string }).error).toBe("image_key_not_in_wedding");

    const own = await req(app, "POST", `${base}/items`, EDITOR, {
      title: "T",
      imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/registry-abc`,
    });
    expect(own.status).toBe(200);

    const item = ((await own.json()) as { item: RegistryItemDto }).item;
    const patched = await req(app, "PATCH", `${base}/items/${item.id}`, EDITOR, {
      imageKey: "assets/wed_other/registry-abc",
    });
    expect(patched.status).toBe(400);
    expect(((await patched.json()) as { error: string }).error).toBe("image_key_not_in_wedding");
  });

  it("refuses a key naming a different slot of the caller's OWN wedding", async () => {
    const app = buildApp({ tier: "gold" });
    const created = await req(app, "POST", `${base}/items`, EDITOR, {
      title: "T",
      imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/hero-0000`,
    });
    expect(created.status).toBe(400);

    const ok = await req(app, "POST", `${base}/items`, EDITOR, { title: "T" });
    expect(ok.status).toBe(200);
    const item = ((await ok.json()) as { item: RegistryItemDto }).item;
    const patched = await req(app, "PATCH", `${base}/items/${item.id}`, EDITOR, {
      imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/story-0000`,
    });
    expect(patched.status).toBe(400);
  });

  it("carries page one of the gift log and says whether another page exists", async () => {
    const empty = buildApp({ tier: "gold" });
    const none = (await (await req(empty, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(none.giftsHasMore).toBe(false);

    const app = buildApp({ tier: "gold", seed: (db) => seedGifts(db, 52) });
    const first = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(first.gifts).toHaveLength(50);
    expect(first.giftsHasMore).toBe(true);
  });

  it("400s an unknown gift kind in the path rather than guessing a table", async () => {
    const app = buildApp({ tier: "gold" });
    const res = await req(app, "POST", `${base}/gifts/wishes/rcl_x/thanked`, EDITOR, {
      thanked: true,
    });
    expect(res.status).toBe(400);
  });

  it("404s a thank-you for a gift that is not this wedding's", async () => {
    const app = buildApp({ tier: "gold" });
    const res = await req(app, "POST", `${base}/gifts/claim/rcl_nope/thanked`, EDITOR, {
      thanked: true,
    });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("registry_gift_not_found");
  });
});

describe("why guests cannot give money (`settings.moneyGiftsBlockedBy`)", () => {
  type Settings = RegistrySnapshot["settings"];
  const paying = { stripe: configuredStripe, stripeWebhookSecret: "whsec_test_connect" } as const;

  const settingsRow =
    (row: {
      cashGiftsEnabled?: boolean;
      stripeChargesEnabled?: boolean;
      stripeDefaultCurrency?: string | null;
      headline?: string;
      weddingCurrency?: string;
      connector?: string | null;
    }) =>
    (db: ReturnType<typeof createDb>) => {
      const now = Temporal.Now.instant();
      db.insert(registrySettings)
        .values({
          weddingId: BOOTSTRAP_WEDDING_ID,
          headline: row.headline ?? null,
          cashGiftsEnabled: row.cashGiftsEnabled ?? false,
          stripeAccountId: "acct_live",
          stripeConnectedByOsnProfileId: row.connector === undefined ? OWNER : row.connector,
          stripeChargesEnabled: row.stripeChargesEnabled ?? true,
          stripeDefaultCurrency:
            row.stripeDefaultCurrency === undefined ? "AUD" : row.stripeDefaultCurrency,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      if (row.weddingCurrency) {
        db.update(weddings)
          .set({ currency: row.weddingCurrency })
          .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
          .run();
      }
    };

  const read = async (app: App, profileId = OWNER): Promise<Settings> =>
    ((await (await req(app, "GET", base, profileId)).json()) as RegistrySnapshot).settings;

  for (const [label, deployment, row, reason] of [
    [
      "everything ready on a site with no webhook secret",
      { stripe: configuredStripe, stripeWebhookSecret: null },
      { cashGiftsEnabled: true },
      "payments_unavailable",
    ],
    [
      "money on, Stripe not charging",
      paying,
      { cashGiftsEnabled: true, stripeChargesEnabled: false },
      "stripe_not_ready",
    ],
    [
      "money on, no settlement currency named",
      paying,
      { cashGiftsEnabled: true, stripeDefaultCurrency: null },
      "stripe_currency_unknown",
    ],
    [
      "money on, an account settling in US dollars",
      paying,
      { cashGiftsEnabled: true, stripeDefaultCurrency: "USD" },
      "currency_mismatch",
    ],
    [
      "money OFF, an account settling in US dollars",
      paying,
      { cashGiftsEnabled: false, stripeDefaultCurrency: "USD" },
      "currency_mismatch",
    ],
    ["money off, an account in the wedding's currency", paying, {}, "cash_gifts_off"],
    ["money on, an account in the wedding's currency", paying, { cashGiftsEnabled: true }, null],
  ] as const) {
    it(`answers ${String(reason)} for ${label}`, async () => {
      const app = buildApp({ tier: "gold", ...deployment, seed: settingsRow(row) });
      expect((await read(app)).moneyGiftsBlockedBy).toBe(reason);
    });
  }

  it("answers a save with the reason for the row it wrote, in the wedding's currency", async () => {
    const app = buildApp({
      tier: "gold",
      ...paying,
      seed: settingsRow({ stripeDefaultCurrency: "JPY", weddingCurrency: "JPY" }),
    });
    const on = await req(app, "PUT", `${base}/settings`, EDITOR, { cashGiftsEnabled: true });
    expect(on.status).toBe(200);
    expect(((await on.json()) as { settings: Settings }).settings.moneyGiftsBlockedBy).toBeNull();

    const off = await req(app, "PUT", `${base}/settings`, EDITOR, { cashGiftsEnabled: false });
    expect(((await off.json()) as { settings: Settings }).settings.moneyGiftsBlockedBy).toBe(
      "cash_gifts_off",
    );
  });

  it("answers a save on a site that cannot take money with that, whatever the row says", async () => {
    const app = buildApp({
      tier: "gold",
      stripe: configuredStripe,
      stripeWebhookSecret: null,
      seed: settingsRow({}),
    });
    const on = await req(app, "PUT", `${base}/settings`, EDITOR, { cashGiftsEnabled: true });
    expect(on.status).toBe(200);
    expect(((await on.json()) as { settings: Settings }).settings.moneyGiftsBlockedBy).toBe(
      "payments_unavailable",
    );
  });

  it("answers an empty save with the reason for the row as it stands", async () => {
    const app = buildApp({
      tier: "gold",
      ...paying,
      seed: settingsRow({
        cashGiftsEnabled: true,
        stripeDefaultCurrency: "JPY",
        weddingCurrency: "JPY",
      }),
    });
    const empty = await req(app, "PUT", `${base}/settings`, EDITOR, {});
    expect(empty.status).toBe(200);
    expect(
      ((await empty.json()) as { settings: Settings }).settings.moneyGiftsBlockedBy,
    ).toBeNull();
  });

  it("carries the reason for the row as it stands on settings_changed", async () => {
    const app = buildApp({
      tier: "gold",
      ...paying,
      seed: settingsRow({
        cashGiftsEnabled: true,
        stripeDefaultCurrency: "JPY",
        weddingCurrency: "JPY",
        headline: "Theirs",
      }),
    });
    const stale = await req(app, "PUT", `${base}/settings`, EDITOR, {
      headline: "Ours",
      expected: { headline: "What we saw" },
    });
    expect(stale.status).toBe(409);
    const body = (await stale.json()) as { error: string; settings: Settings };
    expect(body.error).toBe("settings_changed");
    expect(body.settings.headline).toBe("Theirs");
    expect(body.settings.moneyGiftsBlockedBy).toBeNull();
  });

  for (const [label, row, editorSees, viewerSees] of [
    [
      "money on, an account in US dollars",
      { cashGiftsEnabled: true, stripeDefaultCurrency: "USD" },
      "currency_mismatch",
      "not_offered",
    ],
    [
      "money on, no settlement currency named",
      { cashGiftsEnabled: true, stripeDefaultCurrency: null },
      "stripe_currency_unknown",
      "not_offered",
    ],
    [
      "money off, an account in US dollars",
      { cashGiftsEnabled: false, stripeDefaultCurrency: "USD" },
      "currency_mismatch",
      "cash_gifts_off",
    ],
    [
      "money off, an account in the wedding's currency",
      { cashGiftsEnabled: false },
      "cash_gifts_off",
      "cash_gifts_off",
    ],
    [
      "money off, Stripe not charging",
      { stripeChargesEnabled: false },
      "stripe_not_ready",
      "stripe_not_ready",
    ],
  ] as const) {
    it(`tells an editor ${editorSees} and a viewer ${viewerSees} for ${label}`, async () => {
      const app = buildApp({ tier: "gold", ...paying, seed: settingsRow(row) });
      expect((await read(app, EDITOR)).moneyGiftsBlockedBy).toBe(editorSees);
      const res = await req(app, "GET", base, VIEWER);
      const text = await res.text();
      const settings = (JSON.parse(text) as RegistrySnapshot).settings;
      expect(settings.moneyGiftsBlockedBy).toBe(viewerSees);
      expect(Object.keys(settings)).not.toContain("stripeDefaultCurrency");
      expect(text).not.toContain("USD");
    });
  }

  it("names who connected the account to an owner, and to no editor or viewer", async () => {
    const app = buildApp({ tier: "gold", ...paying, seed: settingsRow({ connector: OWNER }) });
    expect((await read(app, OWNER)).stripeConnectedByOsnProfileId).toBe(OWNER);
    for (const reader of [EDITOR, VIEWER]) {
      const res = await req(app, "GET", base, reader);
      const text = await res.text();
      expect(
        (JSON.parse(text) as RegistrySnapshot).settings.stripeConnectedByOsnProfileId,
        reader,
      ).toBeNull();
      expect(text, reader).not.toContain(OWNER);
    }
  });

  it("names no connector to a viewer whose money reason is rewritten", async () => {
    const app = buildApp({
      tier: "gold",
      ...paying,
      seed: settingsRow({ connector: OWNER, cashGiftsEnabled: true, stripeDefaultCurrency: "USD" }),
    });
    const res = await req(app, "GET", base, VIEWER);
    const text = await res.text();
    const settings = (JSON.parse(text) as RegistrySnapshot).settings;
    expect(settings.moneyGiftsBlockedBy).toBe("not_offered");
    expect(settings.stripeConnectedByOsnProfileId).toBeNull();
    expect(text).not.toContain(OWNER);
  });

  it("names who connected the account in a save's answer to an owner only", async () => {
    const app = buildApp({ tier: "gold", ...paying, seed: settingsRow({ connector: OWNER }) });
    const save = (profileId: string, body: unknown) =>
      req(app, "PUT", `${base}/settings`, profileId, body);

    const asOwner = await save(OWNER, { headline: "From the owner" });
    expect(asOwner.status).toBe(200);
    const ownerBody = (await asOwner.json()) as { settings: Settings };
    expect(ownerBody.settings.stripeConnectedByOsnProfileId).toBe(OWNER);

    const asEditor = await save(EDITOR, { headline: "From the editor" });
    expect(asEditor.status).toBe(200);
    const editorText = await asEditor.text();
    expect(
      (JSON.parse(editorText) as { settings: Settings }).settings.stripeConnectedByOsnProfileId,
    ).toBeNull();
    expect(editorText).not.toContain(OWNER);

    const refused = await save(EDITOR, {
      headline: "Stale",
      expected: { headline: "Not what is stored" },
    });
    expect(refused.status).toBe(409);
    const refusedText = await refused.text();
    expect(refusedText).toContain("settings_changed");
    expect(refusedText).not.toContain(OWNER);
  });

  it("answers a refused money save with the row as it stands and why guests cannot give", async () => {
    const app = buildApp({
      tier: "gold",
      ...paying,
      seed: settingsRow({ stripeDefaultCurrency: "USD" }),
    });
    const refused = await req(app, "PUT", `${base}/settings`, EDITOR, { cashGiftsEnabled: true });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as { error: string; settings: Settings };
    expect(body.error).toBe("currency_mismatch");
    expect(body.settings.cashGiftsEnabled).toBe(false);
    expect(body.settings.moneyGiftsBlockedBy).toBe("currency_mismatch");
  });

  it("answers a money save refused for an unnamed payout currency with the row as it stands", async () => {
    const app = buildApp({
      tier: "gold",
      ...paying,
      seed: settingsRow({ stripeDefaultCurrency: null, headline: "Ours" }),
    });
    const refused = await req(app, "PUT", `${base}/settings`, EDITOR, { cashGiftsEnabled: true });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as { error: string; settings: Settings };
    expect(body.error).toBe("stripe_currency_unknown");
    expect(body.settings.headline).toBe("Ours");
    expect(body.settings.moneyGiftsBlockedBy).toBe("stripe_currency_unknown");
  });
});

describe("POST /registry/gifts/:kind/:giftId/note-hidden", () => {
  const NOTE = "Something the couple would rather not read";
  const notePath = `${base}/gifts/contribution/rct_note/note-hidden`;

  type TestDb = ReturnType<typeof createDb>;

  function seedNote(db: TestDb, id = "rct_note", weddingId = BOOTSTRAP_WEDDING_ID): void {
    const at = Temporal.Now.instant();
    let familyId: string;
    if (weddingId === BOOTSTRAP_WEDDING_ID) {
      const family = db
        .select({ id: families.id })
        .from(families)
        .where(eq(families.weddingId, weddingId))
        .get();
      expect(family).toBeDefined();
      familyId = family!.id;
    } else {
      familyId = `fam_${id}`;
      db.insert(families)
        .values({
          id: familyId,
          weddingId,
          publicId: "OTHER-NOTE-0001",
          familyName: "Elsewhere",
          createdAt: at,
          updatedAt: at,
        })
        .run();
    }
    db.insert(registryContributions)
      .values({
        id,
        weddingId,
        familyId,
        status: "succeeded",
        amountMinor: 5_000,
        currency: "AUD",
        message: NOTE,
        createdAt: at,
        updatedAt: at,
      })
      .run();
  }

  function appWithNote(extra?: (db: TestDb) => void) {
    let handle: TestDb | undefined;
    const app = buildApp({
      tier: "gold",
      seed: (db) => {
        handle = db;
        seedNote(db);
        extra?.(db);
      },
    });
    return { app, db: handle! };
  }

  const hideColumns = (db: TestDb, id = "rct_note") =>
    db
      .select({
        at: registryContributions.noteHiddenAt,
        by: registryContributions.noteHiddenByOsnProfileId,
      })
      .from(registryContributions)
      .where(eq(registryContributions.id, id))
      .get();

  const noteMetric = (action: "note_hidden" | "note_unhidden") =>
    counterValue(CIRE_METRICS.registryGift, { action });

  it("lets an editor hide a note from the log and the next page, and unhide it", async () => {
    const { app, db } = appWithNote();
    const hiddenBefore = await noteMetric("note_hidden");
    const unhiddenBefore = await noteMetric("note_unhidden");

    const hide = await req(app, "POST", notePath, EDITOR, { hidden: true });
    expect(hide.status).toBe(200);
    expect(await jsonBody(hide)).toEqual({ ok: true, note: null, noteHidden: true });
    expect(await noteMetric("note_hidden")).toBe(hiddenBefore + 1);
    expect(hideColumns(db)?.by).toBe(EDITOR);
    expect(hideColumns(db)?.at).toBeInstanceOf(Temporal.Instant);

    const snap = (await (await req(app, "GET", base, VIEWER)).json()) as RegistrySnapshot;
    expect(snap.gifts).toEqual([expect.objectContaining({ note: null, noteHidden: true })]);
    expect(Object.keys(snap.gifts[0]!).toSorted()).toEqual(
      [
        "amountMinor",
        "createdAt",
        "currency",
        "displayName",
        "familyId",
        "familyName",
        "fxRate",
        "id",
        "itemId",
        "itemTitle",
        "kind",
        "note",
        "noteHidden",
        "paidIntoEarlierAccount",
        "primaryAmountMinor",
        "primaryCurrency",
        "quantity",
        "status",
        "thankedAt",
      ].toSorted(),
    );
    const page = await req(app, "GET", `${base}/gifts?offset=0`, VIEWER);
    const pageText = await page.text();
    expect(pageText).toContain('"noteHidden":true');
    expect(pageText).not.toContain(NOTE);
    expect(pageText).not.toContain(EDITOR);

    const show = await req(app, "POST", notePath, OWNER, { hidden: false });
    expect(show.status).toBe(200);
    expect(await jsonBody(show)).toEqual({ ok: true, note: NOTE, noteHidden: false });
    expect(await noteMetric("note_unhidden")).toBe(unhiddenBefore + 1);
    expect(hideColumns(db)).toEqual({ at: null, by: null });
    const again = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(again.gifts).toEqual([expect.objectContaining({ note: NOTE, noteHidden: false })]);
  });

  it("hides for an organiser session cookie and records that session's profile", async () => {
    let token: Promise<string> = Promise.resolve("");
    const { app, db } = appWithNote((seeding) => {
      token = seedOrganiserSession(seeding, EDITOR);
    });
    const res = await appRequest(app, notePath, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: `cire_org_session=${await token}`,
      },
      body: JSON.stringify({ hidden: true }),
    });
    expect(res.status).toBe(200);
    expect(hideColumns(db)?.by).toBe(EDITOR);
  });

  it("refuses every caller who may not hide, and hides nothing for them", async () => {
    const { app, db } = appWithNote();
    const before = await noteMetric("note_hidden");
    const post = (headers: Record<string, string>) =>
      appRequest(app, notePath, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ hidden: true }),
      });

    expect((await post({})).status).toBe(401);
    expect((await post({ cookie: "cire_org_session=not-a-live-session-token" })).status).toBe(401);
    expect((await post({ authorization: "Bearer not-a-jwt" })).status).toBe(401);
    expect((await req(app, "POST", notePath, STRANGER, { hidden: true })).status).toBe(403);
    const viewer = await req(app, "POST", notePath, VIEWER, { hidden: true });
    expect(viewer.status).toBe(403);
    expect(((await viewer.json()) as { error: string }).error).toBe("read_only_role");

    expect(hideColumns(db)).toEqual({ at: null, by: null });
    expect(await noteMetric("note_hidden")).toBe(before);
    const snap = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    expect(snap.gifts[0]).toMatchObject({ note: NOTE, noteHidden: false });
  });

  it("400s an unknown gift kind or a body without a boolean, and counts nothing", async () => {
    const { app, db } = appWithNote();
    const before = await noteMetric("note_hidden");
    const kind = await req(app, "POST", `${base}/gifts/wishes/rct_note/note-hidden`, EDITOR, {
      hidden: true,
    });
    expect(kind.status).toBe(400);
    for (const body of [{ hidden: "yes" }, {}, null]) {
      expect((await req(app, "POST", notePath, EDITOR, body)).status).toBe(400);
    }
    expect(hideColumns(db)?.at).toBeNull();
    expect(await noteMetric("note_hidden")).toBe(before);
  });

  it("404s a gift of the wrong kind", async () => {
    const { app } = appWithNote();
    const res = await req(app, "POST", `${base}/gifts/claim/rct_note/note-hidden`, EDITOR, {
      hidden: true,
    });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("registry_gift_not_found");
  });

  it("404s a failed contribution and never answers with its words", async () => {
    const { app } = appWithNote((db) => {
      db.update(registryContributions)
        .set({ status: "failed" })
        .where(eq(registryContributions.id, "rct_note"))
        .run();
    });
    for (const hidden of [true, false]) {
      const res = await req(app, "POST", notePath, EDITOR, { hidden });
      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain(NOTE);
    }
  });

  it("404s another wedding's gift and leaves it shown", async () => {
    const { app, db } = appWithNote((seeding) => seedNote(seeding, "rct_elsewhere", "wed_other"));
    const before = await noteMetric("note_hidden");
    const res = await req(
      app,
      "POST",
      `${base}/gifts/contribution/rct_elsewhere/note-hidden`,
      EDITOR,
      { hidden: true },
    );
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("registry_gift_not_found");
    expect(hideColumns(db, "rct_elsewhere")).toEqual({ at: null, by: null });
    expect(await noteMetric("note_hidden")).toBe(before);
  });
});

describe("GET /registry/gifts", () => {
  type GiftPage = { gifts: GiftLogEntryDto[]; giftsHasMore: boolean };

  it("answers a further page with the gift log alone, from the gift-log reads alone", async () => {
    let statements: RecordedStatement[] = [];
    const app = buildApp({
      tier: "gold",
      seed: (db) => {
        seedGifts(db, 52);
        statements = recordStatements(db);
      },
    });
    const res = await req(app, "GET", `${base}/gifts?offset=50`, VIEWER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as GiftPage;
    expect(Object.keys(body).toSorted()).toEqual(["gifts", "giftsHasMore"]);
    expect(body.gifts.map((g) => g.id)).toEqual(["rct_0001", "rct_0000"]);
    expect(body.giftsHasMore).toBe(false);

    const registryReads = statements
      .map((s) => s.sql)
      .filter((sql) => /"registry_[a-z_]+"/.test(sql));
    expect(registryReads).toHaveLength(1);
    expect(registryReads[0]).toContain('from "registry_claims"');
    expect(registryReads[0]).toContain('from "registry_contributions"');
  });

  it("walks the log page by page and says when it has run out", async () => {
    const app = buildApp({ tier: "gold", seed: (db) => seedGifts(db, 52) });
    const first = (await (await req(app, "GET", `${base}/gifts`, OWNER)).json()) as GiftPage;
    expect(first.gifts).toHaveLength(50);
    expect(first.giftsHasMore).toBe(true);
    const next = (await (
      await req(app, "GET", `${base}/gifts?offset=${first.gifts.length}`, OWNER)
    ).json()) as GiftPage;
    expect(next.gifts).toHaveLength(2);
    expect(next.giftsHasMore).toBe(false);
    const ids = new Set([...first.gifts, ...next.gifts].map((g) => g.id));
    expect(ids.size).toBe(52);
  });

  it("reads a junk offset as page one, not as whatever digits it starts with", async () => {
    const app = buildApp({ tier: "gold", seed: (db) => seedGifts(db, 52) });
    const pageOne = (await (await req(app, "GET", `${base}/gifts`, OWNER)).json()) as GiftPage;
    for (const raw of ["abc", "-3", "1e9", "", "2.5", "0x10"]) {
      const res = await req(app, "GET", `${base}/gifts?offset=${raw}`, OWNER);
      expect(res.status).toBe(200);
      expect(((await res.json()) as GiftPage).gifts[0]!.id).toBe(pageOne.gifts[0]!.id);
    }
  });

  it("answers an offset past the end with an empty last page", async () => {
    const app = buildApp({ tier: "gold", seed: (db) => seedGifts(db, 3) });
    const body = (await (
      await req(app, "GET", `${base}/gifts?offset=999999`, OWNER)
    ).json()) as GiftPage;
    expect(body).toEqual({ gifts: [], giftsHasMore: false });
  });

  it("is a member read: a stranger gets 403", async () => {
    const app = buildApp({ tier: "gold" });
    expect((await req(app, "GET", `${base}/gifts`, STRANGER)).status).toBe(403);
    expect((await req(app, "GET", `${base}/gifts`, undefined)).status).toBe(401);
  });

  it("serves a page to an organiser session cookie and refuses a dead one", async () => {
    let token: Promise<string> = Promise.resolve("");
    const app = buildApp({
      tier: "gold",
      seed: (db) => {
        seedGifts(db, 1);
        token = seedOrganiserSession(db, OWNER);
      },
    });
    const live = await appRequest(app, `${base}/gifts`, {
      headers: { cookie: `cire_org_session=${await token}` },
    });
    expect(live.status).toBe(200);
    expect(((await live.json()) as GiftPage).gifts).toHaveLength(1);

    const dead = await appRequest(app, `${base}/gifts`, {
      headers: { cookie: "cire_org_session=not-a-live-session-token" },
    });
    expect(dead.status).toBe(401);
    const forged = await appRequest(app, `${base}/gifts`, {
      headers: { authorization: "Bearer not-a-jwt" },
    });
    expect(forged.status).toBe(401);
  });

  it("answers a failed read with a plain 500, never a partial page", async () => {
    const app = buildApp({
      tier: "gold",
      seed: (db) => {
        seedGifts(db, 3);
        db.$client.exec("DROP TABLE registry_contributions");
      },
    });
    const res = await req(app, "GET", `${base}/gifts?offset=1`, OWNER);
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
  });

  it("marks the gift log uncacheable on both reads that carry it", async () => {
    const app = buildApp({ tier: "gold", seed: (db) => seedGifts(db, 1) });
    for (const path of [base, `${base}/gifts`, `${base}/gifts?offset=1`]) {
      const res = await req(app, "GET", path, OWNER);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });
});

describe("POST /registry/link-preview", () => {
  const previewPath = `${base}/link-preview`;

  function options(handler: (url: string) => Response, addresses = ["93.184.216.34"]) {
    return {
      fetchImpl: ((input: string) => Promise.resolve(handler(input))) as unknown as typeof fetch,
      resolveHost: () => Promise.resolve(addresses),
    } satisfies LinkPreviewOptions;
  }

  const PAGE =
    "<title>Copper saucepan</title>" +
    '<meta property="og:site_name" content="Kitchen Co">' +
    '<meta property="og:image" content="https://cdn.example/pan.jpg">' +
    '<img src="/gallery/pan-2.jpg" width="800">';

  const okOptions = () =>
    options(
      () =>
        new Response(PAGE, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    );

  it("401 without a token", async () => {
    const res = await req(buildApp({ tier: "gold" }), "POST", previewPath, undefined, {
      url: "https://shop.example/pan",
    });
    expect(res.status).toBe(401);
  });

  it("403 for a viewer — a read-only co-host cannot spend our outbound budget", async () => {
    const app = buildApp({ tier: "gold", linkPreview: okOptions() });
    const res = await req(app, "POST", previewPath, VIEWER, { url: "https://shop.example/pan" });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("read_only_role");
  });

  it("403 for a stranger", async () => {
    const app = buildApp({ tier: "gold", linkPreview: okOptions() });
    expect(
      (await req(app, "POST", previewPath, STRANGER, { url: "https://shop.example/pan" })).status,
    ).toBe(403);
  });

  it("returns the title, site name and ranked images", async () => {
    const app = buildApp({ tier: "gold", linkPreview: okOptions() });
    const res = await req(app, "POST", previewPath, EDITOR, { url: "https://shop.example/pan" });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({
      title: "Copper saucepan",
      siteName: "Kitchen Co",
      images: ["https://cdn.example/pan.jpg", "https://shop.example/gallery/pan-2.jpg"],
    });
  });

  it("400s a non-https or malformed url at the boundary, before any fetch", async () => {
    let fetched = 0;
    const app = buildApp({
      tier: "gold",
      linkPreview: {
        fetchImpl: (() => {
          fetched += 1;
          return Promise.reject(new Error("must not fetch"));
        }) as unknown as typeof fetch,
        resolveHost: () => Promise.resolve(["93.184.216.34"]),
      },
    });
    for (const url of [
      "http://shop.example/pan",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "https://user:pw@shop.example/pan",
      "not a url",
      42,
    ]) {
      const res = await req(app, "POST", previewPath, EDITOR, { url });
      expect(res.status).toBe(400);
    }
    expect(fetched).toBe(0);
  });

  it("400s `blocked_url` — with no reason — when the host resolves inward", async () => {
    const app = buildApp({
      tier: "gold",
      linkPreview: options(() => new Response("", { status: 200 }), ["169.254.169.254"]),
    });
    const res = await req(app, "POST", previewPath, EDITOR, { url: "https://rebind.example/pan" });
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "blocked_url" });
  });

  it("502s when the page cannot be fetched", async () => {
    const app = buildApp({
      tier: "gold",
      linkPreview: options(() => new Response("nope", { status: 500 })),
    });
    const res = await req(app, "POST", previewPath, EDITOR, { url: "https://shop.example/pan" });
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe("preview_fetch_failed");
  });

  it("415s a document that is not HTML", async () => {
    const app = buildApp({
      tier: "gold",
      linkPreview: options(
        () =>
          new Response("%PDF-1.7", { status: 200, headers: { "content-type": "application/pdf" } }),
      ),
    });
    const res = await req(app, "POST", previewPath, EDITOR, {
      url: "https://shop.example/pan.pdf",
    });
    expect(res.status).toBe(415);
    expect(((await res.json()) as { error: string }).error).toBe("unsupported_content_type");
  });

  it("422s an HTML page with no usable image", async () => {
    const app = buildApp({
      tier: "gold",
      linkPreview: options(
        () =>
          new Response("<title>Bare</title>", {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      ),
    });
    const res = await req(app, "POST", previewPath, EDITOR, { url: "https://shop.example/pan" });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("no_images_found");
  });

  it("429s past the per-organiser budget, and the budget is per user", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const now = Temporal.Now.instant();
    db.insert(weddingHosts)
      .values({
        id: "whost_editor",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: EDITOR,
        addedByOsnProfileId: OWNER,
        role: "editor",
        createdAt: now,
      })
      .run();
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    const app = createApp(db, {
      osnTestKey: auth.key,
      registryPreviewLimiter: createRateLimiter({ maxRequests: 2, windowMs: 60_000 }),
      registryLinkPreviewOptions: okOptions(),
    });

    const body = { url: "https://shop.example/pan" };
    expect((await req(app, "POST", previewPath, EDITOR, body)).status).toBe(200);
    expect((await req(app, "POST", previewPath, EDITOR, body)).status).toBe(200);
    const limited = await req(app, "POST", previewPath, EDITOR, body);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");

    expect((await req(app, "POST", previewPath, OWNER, body)).status).toBe(200);
    expect((await req(app, "POST", `${base}/items`, EDITOR, ITEM)).status).toBe(200);
  });
});

describe("POST /registry/link-preview/image", () => {
  const thumbPath = `${base}/link-preview/image`;
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
  const WEBP_OUT = new Uint8Array([0xaa, 0xbb]);
  const CANDIDATE = "https://cdn.example/pan.jpg?w=1200&h=1200";

  function remote(
    addresses = ["93.184.216.34"],
    answer: () => Response = () =>
      new Response(PNG, { status: 200, headers: { "content-type": "image/png" } }),
  ) {
    const fetched: string[] = [];
    const options: LinkPreviewOptions = {
      fetchImpl: ((input: string) => {
        fetched.push(String(input));
        return Promise.resolve(answer());
      }) as unknown as typeof fetch,
      resolveHost: () => Promise.resolve(addresses),
    };
    return { fetched, options };
  }

  function imagesStub(fail = false): ImagesBindingLike & { widths: (number | undefined)[] } {
    const widths: (number | undefined)[] = [];
    return {
      widths,
      input() {
        const handle: ImageTransformHandle = {
          transform(t) {
            widths.push(t.width);
            return handle;
          },
          output(o) {
            if (fail) return Promise.reject(new Error("quota"));
            return Promise.resolve({
              response: () => new Response(WEBP_OUT, { headers: { "Content-Type": o.format } }),
              contentType: () => o.format,
            });
          },
        };
        return handle;
      },
    };
  }

  async function thumb(
    app: App,
    profileId: string | undefined,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const all: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "image/webp,image/*",
      ...headers,
    };
    if (profileId) all.Authorization = `Bearer ${await auth.sign(profileId)}`;
    return appRequest(app, thumbPath, { method: "POST", headers: all, body: JSON.stringify(body) });
  }

  it("answers a re-encoded thumbnail for the exact candidate, query string and all", async () => {
    const { fetched, options } = remote();
    const images = imagesStub();
    const app = buildApp({ tier: "gold", linkPreview: options, images });
    const res = await thumb(app, EDITOR, { url: CANDIDATE });
    expect(res.status).toBe(200);
    expect(fetched).toEqual([CANDIDATE]);
    expect(images.widths).toEqual([320]);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(WEBP_OUT);
  });

  it("401 without a session, 403 for a viewer or a stranger", async () => {
    const { fetched, options } = remote();
    const app = buildApp({ tier: "gold", linkPreview: options });
    expect((await thumb(app, undefined, { url: CANDIDATE })).status).toBe(401);
    expect((await thumb(app, VIEWER, { url: CANDIDATE })).status).toBe(403);
    expect((await thumb(app, STRANGER, { url: CANDIDATE })).status).toBe(403);
    expect(fetched).toEqual([]);
  });

  it("403s a request from an origin the API does not serve, before any fetch", async () => {
    const { fetched, options } = remote();
    const app = buildApp({ tier: "gold", linkPreview: options });
    const res = await thumb(app, EDITOR, { url: CANDIDATE }, { Origin: "https://elsewhere.test" });
    expect(res.status).toBe(403);
    expect(fetched).toEqual([]);
  });

  it("400s a missing or non-https url, and a blocked one with no reason", async () => {
    const app = buildApp({ tier: "gold", linkPreview: remote().options });
    expect((await thumb(app, EDITOR, {})).status).toBe(400);
    expect((await thumb(app, EDITOR, { url: 5 })).status).toBe(400);
    expect((await thumb(app, EDITOR, { url: "http://cdn.example/pan.jpg" })).status).toBe(400);

    const inward = buildApp({ tier: "gold", linkPreview: remote(["127.0.0.1"]).options });
    const blocked = await thumb(inward, EDITOR, { url: CANDIDATE });
    expect(blocked.status).toBe(400);
    expect(await jsonBody(blocked)).toEqual({ error: "blocked_url" });
  });

  it("429s once this month's share of the Images quota is spent, before any fetch", async () => {
    const { fetched, options } = remote();
    const app = buildApp({
      tier: "gold",
      linkPreview: options,
      images: imagesStub(),
      seed: (db) =>
        db
          .insert(linkThumbTransforms)
          .values({
            period: epochMillisecondsToIso(Temporal.Now.instant().epochMilliseconds).slice(0, 7),
            used: MONTHLY_THUMB_TRANSFORMS,
          })
          .run(),
    });
    const res = await thumb(app, EDITOR, { url: CANDIDATE });
    expect(res.status).toBe(429);
    expect(await jsonBody(res)).toEqual({ error: "thumbnail_budget_spent" });
    expect(fetched).toEqual([]);
  });

  it("402s a wedding below Gold before any fetch", async () => {
    const { fetched, options } = remote();
    const app = buildApp({ linkPreview: options });
    const res = await thumb(app, EDITOR, { url: CANDIDATE });
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual({ error: "payment_required", tier: "gold" });
    expect(fetched).toEqual([]);
  });

  it.each([
    [
      "an HTML page",
      () => new Response("<html>", { headers: { "content-type": "image/png" } }),
      false,
      415,
      "unsupported_image_type",
    ],
    [
      "an over-cap image",
      () =>
        new Response(PNG, {
          headers: { "content-type": "image/png", "content-length": String(MAX_IMAGE_BYTES + 1) },
        }),
      false,
      413,
      "image_too_large",
    ],
    [
      "an upstream error",
      () => new Response("down", { status: 500 }),
      false,
      502,
      "thumbnail_fetch_failed",
    ],
    [
      "a failed transform",
      () => new Response(PNG, { headers: { "content-type": "image/png" } }),
      true,
      502,
      "thumbnail_failed",
    ],
  ])("maps %s to its status and code", async (_case, answer, failTransform, status, code) => {
    const app = buildApp({
      tier: "gold",
      linkPreview: remote(undefined, answer).options,
      images: imagesStub(failTransform),
    });
    const res = await thumb(app, EDITOR, { url: CANDIDATE });
    expect(res.status).toBe(status);
    expect(await jsonBody(res)).toEqual({ error: code });
  });

  it("stops fetching after repeated failed transforms, and answers as a failed one", async () => {
    const { fetched, options } = remote();
    const app = buildApp({ tier: "gold", linkPreview: options, images: imagesStub(true) });
    for (let i = 0; i < 3; i++) {
      expect((await thumb(app, EDITOR, { url: `${CANDIDATE}&n=${i}` })).status).toBe(502);
    }
    expect(fetched).toHaveLength(3);
    const res = await thumb(app, EDITOR, { url: CANDIDATE });
    expect(res.status).toBe(502);
    expect(await jsonBody(res)).toEqual({ error: "thumbnail_failed" });
    expect(fetched).toHaveLength(3);
    await thumb(app, OWNER, { url: CANDIDATE });
    expect(fetched).toHaveLength(4);
  });

  it("503s in a deployed tier with no Images binding rather than serve the raw bytes", async () => {
    const { fetched, options } = remote();
    const app = buildApp({
      tier: "gold",
      linkPreview: options,
      thumbRequireTransform: true,
    });
    const res = await thumb(app, EDITOR, { url: CANDIDATE });
    expect(res.status).toBe(503);
    expect(await jsonBody(res)).toEqual({ error: "thumbnail_unavailable" });
    expect(fetched).toEqual([]);
  });

  it("has its own budget, apart from the preview's", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    const app = createApp(db, {
      osnTestKey: auth.key,
      registryPreviewLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
      registryThumbLimiter: createRateLimiter({ maxRequests: 2, windowMs: 60_000 }),
      registryLinkPreviewOptions: remote().options,
    });
    expect((await thumb(app, OWNER, { url: CANDIDATE })).status).toBe(200);
    expect((await thumb(app, OWNER, { url: CANDIDATE })).status).toBe(200);
    const limited = await thumb(app, OWNER, { url: CANDIDATE });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
  });
});

describe("registry image saves", () => {
  const uploadPath = `${base}/image`;
  const fromUrlPath = `${base}/image/from-url`;

  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
  const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  const HTML = new TextEncoder().encode("<!doctype html><title>nope</title>");

  async function upload(
    app: App,
    bytes: Uint8Array,
    profileId: string | undefined,
    contentType = "image/png",
    contentLength?: string,
  ): Promise<Response> {
    const headers: Record<string, string> = { "Content-Type": contentType };
    if (contentLength !== undefined) headers["Content-Length"] = contentLength;
    if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
    return appRequest(app, uploadPath, { method: "POST", headers, body: bytes });
  }

  function remote(
    body: BodyInit,
    init: ResponseInit = { status: 200, headers: { "content-type": "image/png" } },
    addresses = ["93.184.216.34"],
  ): LinkPreviewOptions {
    return {
      fetchImpl: (() => Promise.resolve(new Response(body, init))) as unknown as typeof fetch,
      resolveHost: () => Promise.resolve(addresses),
    };
  }

  it("stores an upload and hands back a key the item routes accept", async () => {
    const assets = createAssetsStub();
    const app = buildApp({ tier: "gold", assets });
    const res = await upload(app, PNG, EDITOR);
    expect(res.status).toBe(200);
    const saved = (await res.json()) as { imageKey: string; imageUrl: string };
    expect(saved.imageKey).toStartWith(`assets/${BOOTSTRAP_WEDDING_ID}/registry-`);
    expect(assets._store.size).toBe(1);

    const created = await req(app, "POST", `${base}/items`, EDITOR, {
      title: "Copper pan",
      imageKey: saved.imageKey,
    });
    expect(created.status).toBe(200);
    expect(((await created.json()) as { item: RegistryItemDto }).item.imageKey).toBe(
      saved.imageKey,
    );
  });

  it("rejects a disallowed format on its signature, not on the header it claims", async () => {
    const assets = createAssetsStub();
    const app = buildApp({ tier: "gold", assets });
    expect((await upload(app, GIF, EDITOR)).status).toBe(415);
    const lying = await upload(app, HTML, EDITOR);
    expect(lying.status).toBe(415);
    expect(((await lying.json()) as { error: string }).error).toBe("unsupported_image_type");
    expect(assets._store.size).toBe(0);
  });

  it("413s an over-cap upload on the declared length AND on the real one", async () => {
    const assets = createAssetsStub();
    const app = buildApp({ tier: "gold", assets });

    const preCheck = await upload(app, PNG, EDITOR, "image/png", String(MAX_IMAGE_BYTES + 1));
    expect(preCheck.status).toBe(413);

    const oversize = new Uint8Array(MAX_IMAGE_BYTES + 1);
    oversize.set(PNG, 0);
    const real = await appRequest(app, uploadPath, {
      method: "POST",
      headers: {
        "Content-Type": "image/png",
        Authorization: `Bearer ${await auth.sign(EDITOR)}`,
      },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(oversize);
          controller.close();
        },
      }),
      duplex: "half",
    } as RequestInit);
    expect(real.status).toBe(413);
    expect(((await real.json()) as { error: string }).error).toBe("image_too_large");
    expect(assets._store.size).toBe(0);
  });

  it("400s an empty upload body", async () => {
    const app = buildApp({ tier: "gold", assets: createAssetsStub() });
    expect((await upload(app, new Uint8Array(0), EDITOR)).status).toBe(400);
  });

  it("copies a picked candidate into R2 and stores no url", async () => {
    const assets = createAssetsStub();
    const app = buildApp({ tier: "gold", assets, linkPreview: remote(PNG) });
    const res = await req(app, "POST", fromUrlPath, EDITOR, { url: "https://cdn.example/pan.png" });
    expect(res.status).toBe(200);
    const saved = (await res.json()) as { imageKey: string; imageUrl: string };
    expect(saved.imageKey).toStartWith(`assets/${BOOTSTRAP_WEDDING_ID}/registry-`);
    expect(assets._store.size).toBe(1);
    expect(JSON.stringify(saved)).not.toContain("cdn.example");
  });

  it("400s `blocked_url` for a candidate whose host resolves inward", async () => {
    const assets = createAssetsStub();
    const app = buildApp({
      tier: "gold",
      assets,
      linkPreview: remote(PNG, { status: 200 }, ["169.254.169.254"]),
    });
    const res = await req(app, "POST", fromUrlPath, EDITOR, {
      url: "https://rebind.example/pan.png",
    });
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "blocked_url" });
    expect(assets._store.size).toBe(0);
  });

  it("400s a non-https candidate at the boundary, before any fetch", async () => {
    let fetched = 0;
    const app = buildApp({
      tier: "gold",
      assets: createAssetsStub(),
      linkPreview: {
        fetchImpl: (() => {
          fetched += 1;
          return Promise.reject(new Error("must not fetch"));
        }) as unknown as typeof fetch,
        resolveHost: () => Promise.resolve(["93.184.216.34"]),
      },
    });
    for (const url of [
      "http://cdn.example/pan.png",
      "javascript:alert(1)",
      "data:image/png;base64,iVBORw0KGgo=",
      "file:///etc/passwd",
      "https://user:pw@cdn.example/pan.png",
      "not a url",
      42,
    ]) {
      expect((await req(app, "POST", fromUrlPath, EDITOR, { url })).status).toBe(400);
    }
    expect(fetched).toBe(0);
  });

  it("415s a candidate url that serves a document rather than an image", async () => {
    const assets = createAssetsStub();
    const app = buildApp({
      tier: "gold",
      assets,
      linkPreview: remote(HTML, { status: 200, headers: { "content-type": "image/png" } }),
    });
    const res = await req(app, "POST", fromUrlPath, EDITOR, { url: "https://cdn.example/pan.png" });
    expect(res.status).toBe(415);
    expect(((await res.json()) as { error: string }).error).toBe("unsupported_image_type");
    expect(assets._store.size).toBe(0);
  });

  it("502s when the candidate cannot be fetched", async () => {
    const app = buildApp({
      tier: "gold",
      assets: createAssetsStub(),
      linkPreview: remote("gone", { status: 404, headers: { "content-type": "text/plain" } }),
    });
    const res = await req(app, "POST", fromUrlPath, EDITOR, { url: "https://cdn.example/pan.png" });
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe("image_fetch_failed");
  });

  it("401 unauthenticated, 403 for a viewer, 403 for a stranger", async () => {
    const app = buildApp({
      tier: "gold",
      assets: createAssetsStub(),
      linkPreview: remote(PNG),
    });
    expect((await upload(app, PNG, undefined)).status).toBe(401);
    expect(
      (await req(app, "POST", fromUrlPath, undefined, { url: "https://cdn.example/pan.png" }))
        .status,
    ).toBe(401);

    const viewerUpload = await upload(app, PNG, VIEWER);
    expect(viewerUpload.status).toBe(403);
    expect(((await viewerUpload.json()) as { error: string }).error).toBe("read_only_role");
    expect(
      (await req(app, "POST", fromUrlPath, VIEWER, { url: "https://cdn.example/pan.png" })).status,
    ).toBe(403);
    expect((await upload(app, PNG, STRANGER)).status).toBe(403);
  });

  it("429s past the per-organiser image budget, independently of the preview budget", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const now = Temporal.Now.instant();
    db.insert(weddingHosts)
      .values({
        id: "whost_editor",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: EDITOR,
        addedByOsnProfileId: OWNER,
        role: "editor",
        createdAt: now,
      })
      .run();
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    const app = createApp(db, {
      osnTestKey: auth.key,
      assets: createAssetsStub(),
      registryImageLimiter: createRateLimiter({ maxRequests: 2, windowMs: 60_000 }),
      registryPreviewLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
      registryLinkPreviewOptions: remote(PNG),
    });

    expect((await upload(app, PNG, EDITOR)).status).toBe(200);
    expect((await upload(app, PNG, EDITOR)).status).toBe(200);
    const limited = await upload(app, PNG, EDITOR);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");

    expect(
      (await req(app, "POST", `${base}/link-preview`, EDITOR, { url: "https://shop.example/pan" }))
        .status,
    ).not.toBe(429);
    expect((await upload(app, PNG, OWNER)).status).toBe(200);
  });
});

describe("GET /registry/image/:name", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

  async function uploadOne(app: App): Promise<string> {
    const res = await appRequest(app, `${base}/image`, {
      method: "POST",
      headers: {
        "Content-Type": "image/png",
        Authorization: `Bearer ${await auth.sign(EDITOR)}`,
      },
      body: PNG,
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { imageKey: string }).imageKey;
  }

  function nameOf(key: string): string {
    return key.slice(key.lastIndexOf("/") + 1);
  }

  it("serves the bytes to any member, viewer included", async () => {
    const app = buildApp({ tier: "gold", assets: createAssetsStub() });
    const key = await uploadOne(app);
    const res = await req(app, "GET", `${base}/image/${nameOf(key)}`, VIEWER);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(res.headers.get("etag")).toBeTruthy();
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  });

  it("revalidates a kept copy through the member and tier gates", async () => {
    let db: ReturnType<typeof createDb> | undefined;
    const app = buildApp({
      tier: "gold",
      assets: createAssetsStub(),
      seed: (handle) => {
        db = handle;
      },
    });
    const path = `${base}/image/${nameOf(await uploadOne(app))}`;
    const first = await req(app, "GET", path, VIEWER);
    const etag = first.headers.get("etag") ?? "";
    expect(etag).not.toBe("");

    const revalidate = async (profileId: string | undefined) => {
      const headers: Record<string, string> = { "If-None-Match": etag };
      if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
      return appRequest(app, path, { headers });
    };

    const kept = await revalidate(VIEWER);
    expect(kept.status).toBe(304);
    expect(kept.headers.get("cache-control")).toBe("private, max-age=3600");

    expect((await revalidate(undefined)).status).toBe(401);
    expect((await revalidate(STRANGER)).status).toBe(403);
    setTier(db!, BOOTSTRAP_WEDDING_ID, "ivory");
    expect((await revalidate(VIEWER)).status).toBe(402);
  });

  it("revalidates through the session cookie, and refuses it once the session is revoked", async () => {
    let db: ReturnType<typeof createDb> | undefined;
    let token: Promise<string> = Promise.resolve("");
    const app = buildApp({
      tier: "gold",
      assets: createAssetsStub(),
      seed: (handle) => {
        db = handle;
        token = seedOrganiserSession(handle, VIEWER);
      },
    });
    const path = `${base}/image/${nameOf(await uploadOne(app))}`;
    const cookie = `cire_org_session=${await token}`;

    const first = await appRequest(app, path, { headers: { cookie } });
    expect(first.status).toBe(200);
    const etag = first.headers.get("etag") ?? "";
    expect(etag).not.toBe("");

    const kept = await appRequest(app, path, { headers: { cookie, "If-None-Match": etag } });
    expect(kept.status).toBe(304);
    expect(kept.headers.get("cache-control")).toBe("private, max-age=3600");

    const forged = await appRequest(app, path, {
      headers: { cookie: "cire_org_session=not-a-live-session-token", "If-None-Match": etag },
    });
    expect(forged.status).toBe(401);

    await Effect.runPromise(
      organiserSessionService.revoke(await token).pipe(Effect.provideService(DbService, db!)),
    );
    const signedOut = await appRequest(app, path, { headers: { cookie, "If-None-Match": etag } });
    expect(signedOut.status).toBe(401);
  });

  it("404s a name that is not a registry key, and never leaves the wedding's prefix", async () => {
    const assets = createAssetsStub();
    const app = buildApp({ tier: "gold", assets });
    const key = await uploadOne(app);
    assets._store.set("assets/wed_other/registry-secret", {
      bytes: PNG.buffer.slice(0) as ArrayBuffer,
      contentType: "image/png",
    });
    for (const name of [
      "../wed_other/registry-secret",
      "..%2Fwed_other%2Fregistry-secret",
      "hero-1234",
      "registry-secret/../../wed_other/registry-secret",
    ]) {
      const res = await req(app, "GET", `${base}/image/${name}`, EDITOR);
      expect(res.status).toBe(404);
    }
    expect((await req(app, "GET", `${base}/image/${nameOf(key)}`, EDITOR)).status).toBe(200);
  });

  it("404s a well-formed name with no object behind it", async () => {
    const app = buildApp({ tier: "gold", assets: createAssetsStub() });
    const res = await req(app, "GET", `${base}/image/registry-does-not-exist`, EDITOR);
    expect(res.status).toBe(404);
  });

  it("401 unauthenticated, 403 for a stranger", async () => {
    const app = buildApp({ tier: "gold", assets: createAssetsStub() });
    const key = await uploadOne(app);
    expect((await req(app, "GET", `${base}/image/${nameOf(key)}`, undefined)).status).toBe(401);
    expect((await req(app, "GET", `${base}/image/${nameOf(key)}`, STRANGER)).status).toBe(403);
  });
});

describe("deleting an item reaps its image", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

  it("removes the R2 object, because D1's cascade stops at the row", async () => {
    const assets = createAssetsStub();
    const app = buildApp({ tier: "gold", assets });
    const uploaded = await appRequest(app, `${base}/image`, {
      method: "POST",
      headers: {
        "Content-Type": "image/png",
        Authorization: `Bearer ${await auth.sign(EDITOR)}`,
      },
      body: PNG,
    });
    const { imageKey } = (await uploaded.json()) as { imageKey: string };
    const created = await req(app, "POST", `${base}/items`, EDITOR, { title: "Pan", imageKey });
    const item = ((await created.json()) as { item: RegistryItemDto }).item;
    expect(assets._store.has(imageKey)).toBe(true);

    expect((await req(app, "DELETE", `${base}/items/${item.id}`, EDITOR)).status).toBe(200);
    expect(assets._store.has(imageKey)).toBe(false);
  });

  it("keeps the object while a second item still points at it", async () => {
    const assets = createAssetsStub();
    const app = buildApp({ tier: "gold", assets });
    const uploaded = await appRequest(app, `${base}/image`, {
      method: "POST",
      headers: {
        "Content-Type": "image/png",
        Authorization: `Bearer ${await auth.sign(EDITOR)}`,
      },
      body: PNG,
    });
    const { imageKey } = (await uploaded.json()) as { imageKey: string };
    const items: RegistryItemDto[] = [];
    for (const title of ["Pan", "Same pan"]) {
      const created = await req(app, "POST", `${base}/items`, EDITOR, { title, imageKey });
      items.push(((await created.json()) as { item: RegistryItemDto }).item);
    }

    expect((await req(app, "DELETE", `${base}/items/${items[0]!.id}`, EDITOR)).status).toBe(200);
    expect(assets._store.has(imageKey)).toBe(true);

    expect((await req(app, "DELETE", `${base}/items/${items[1]!.id}`, EDITOR)).status).toBe(200);
    expect(assets._store.has(imageKey)).toBe(false);
  });

  it("answers before the object goes, on a Worker, and logs one that will not go through the redacting logger", async () => {
    const assets = createAssetsStub();
    const imageKey = `assets/${BOOTSTRAP_WEDDING_ID}/registry-pan`;
    const { promise: r2Answers, reject: refuse } = Promise.withResolvers<void>();
    Object.assign(assets, { delete: () => r2Answers });
    const now = Temporal.Now.instant();
    const app = buildApp({
      tier: "gold",
      assets,
      seed: (db) =>
        db
          .insert(registryItems)
          .values({
            id: "ritem_pan",
            weddingId: BOOTSTRAP_WEDDING_ID,
            title: "Pan",
            imageKey,
            createdAt: now,
            updatedAt: now,
          })
          .run(),
    });
    const request = new Request(`http://localhost${base}/items/ritem_pan`, {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${await auth.sign(EDITOR)}`,
        origin: "http://localhost:4321",
      },
    });
    const handedOver: Promise<unknown>[] = [];
    setExecutionCtx(request, { waitUntil: (work) => void handedOver.push(work) });
    const { logs, scrubbed } = await captureScrubbed("reason", async () => {
      expect((await app.handle(request)).status).toBe(200);
      expect(handedOver).toHaveLength(1);
      refuse(new Error("R2 is away"));
      await Promise.all(handedOver);
    });
    expect(logs).toContain("r2 cleanup chunk failed");
    expect(logs).not.toContain("R2 is away");
    expect(scrubbed).toBe(1);
  });

  it("hands a removal to the Worker whole before the item goes, its object included", async () => {
    const assets = createAssetsStub();
    const imageKey = `assets/${BOOTSTRAP_WEDDING_ID}/registry-pan`;
    await assets.put(imageKey, PNG, { httpMetadata: { contentType: "image/png" } });
    const held: Promise<unknown>[] = [];
    const { promise: heldAtWrite, resolve: writes } = Promise.withResolvers<number>();
    const now = Temporal.Now.instant();
    const app = buildApp({
      tier: "gold",
      assets,
      seed: (db) => {
        db.insert(registryItems)
          .values({
            id: "ritem_pan",
            weddingId: BOOTSTRAP_WEDDING_ID,
            title: "Pan",
            imageKey,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        beforeStatement(db, /^delete from "registry_items"/i, () => writes(held.length));
      },
    });
    const request = new Request(`http://localhost${base}/items/ritem_pan`, {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${await auth.sign(EDITOR)}`,
        origin: "http://localhost:4321",
      },
    });
    setExecutionCtx(request, { waitUntil: (work) => void held.push(work) });
    const answering = app.handle(request);
    expect(await heldAtWrite).toBe(1);
    await held[0];
    expect(assets._store.size).toBe(0);
    await answering;
  });
});

describe("whether the account's holder is an owner (`settings.payoutHolderAbsent`)", () => {
  type Settings = RegistrySnapshot["settings"];
  const paying = { stripe: configuredStripe, stripeWebhookSecret: "whsec_test_connect" } as const;

  const account = (connector?: string) => (db: ReturnType<typeof createDb>) => {
    const now = Temporal.Now.instant();
    db.insert(registrySettings)
      .values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        stripeAccountId: "acct_live",
        stripeConnectedByOsnProfileId: connector ?? null,
        stripeChargesEnabled: true,
        stripeDefaultCurrency: "AUD",
        createdAt: now,
        updatedAt: now,
      })
      .run();
  };

  const read = async (app: App, profileId = OWNER): Promise<Settings> =>
    ((await (await req(app, "GET", base, profileId)).json()) as RegistrySnapshot).settings;

  it("tells an owner the holder is an owner when the holder holds an owner seat", async () => {
    const app = buildApp({ tier: "gold", ...paying, seed: account(OWNER) });
    expect((await read(app)).payoutHolderAbsent).toBe(false);
  });

  it("tells an owner the holder is absent when the holder sits below owner", async () => {
    const app = buildApp({ tier: "gold", ...paying, seed: account(EDITOR) });
    expect((await read(app)).payoutHolderAbsent).toBe(true);
  });

  it("tells an owner the holder is absent when nobody is recorded", async () => {
    const app = buildApp({ tier: "gold", ...paying, seed: account() });
    expect((await read(app)).payoutHolderAbsent).toBe(true);
  });

  it("says no one is absent where there is no account", async () => {
    const app = buildApp({ tier: "gold", ...paying });
    expect((await read(app)).payoutHolderAbsent).toBe(false);
  });

  it("closes money gifts while the holder is absent, ahead of every reason but the deployment", async () => {
    for (const seed of [
      account(EDITOR),
      account(),
      (db: ReturnType<typeof createDb>) => {
        account(EDITOR)(db);
        db.update(registrySettings).set({ stripeChargesEnabled: false }).run();
      },
    ]) {
      const app = buildApp({ tier: "gold", ...paying, seed });
      expect((await read(app)).moneyGiftsBlockedBy).toBe("payout_holder_absent");
    }
    const none = buildApp({ tier: "gold", ...paying });
    expect((await read(none)).moneyGiftsBlockedBy).toBe("stripe_not_ready");
    const unpaid = buildApp({ tier: "gold", seed: account(EDITOR) });
    expect((await read(unpaid)).moneyGiftsBlockedBy).toBe("payments_unavailable");
  });

  it("refuses an owner turning money gifts on while the holder is absent, and lets them turn it off", async () => {
    const app = buildApp({ tier: "gold", ...paying, seed: account(EDITOR) });
    const on = await req(app, "PUT", `${base}/settings`, OWNER, { cashGiftsEnabled: true });
    expect(on.status).toBe(409);
    const refused = (await on.json()) as { error: string; settings: Settings };
    expect(refused.error).toBe("payout_holder_absent");
    expect(refused.settings.moneyGiftsBlockedBy).toBe("payout_holder_absent");
    expect(refused.settings.cashGiftsEnabled).toBe(false);
    expect((await read(app)).cashGiftsEnabled).toBe(false);

    const headline = await req(app, "PUT", `${base}/settings`, OWNER, { headline: "Ours" });
    expect(headline.status).toBe(200);
    expect(((await headline.json()) as { settings: Settings }).settings).toMatchObject({
      payoutHolderAbsent: true,
      moneyGiftsBlockedBy: "payout_holder_absent",
    });

    const switchedOn = buildApp({
      tier: "gold",
      ...paying,
      seed: (db) => {
        account(EDITOR)(db);
        db.update(registrySettings).set({ cashGiftsEnabled: true }).run();
      },
    });
    const off = await req(switchedOn, "PUT", `${base}/settings`, OWNER, {
      cashGiftsEnabled: false,
    });
    expect(off.status).toBe(200);
    expect(((await off.json()) as { settings: Settings }).settings.cashGiftsEnabled).toBe(false);
  });

  it("tells an editor and a viewer nothing about whose account it is", async () => {
    const app = buildApp({ tier: "gold", ...paying, seed: account(EDITOR) });
    for (const reader of [EDITOR, VIEWER]) {
      const settings = await read(app, reader);
      expect(settings.payoutHolderAbsent).toBeNull();
      expect(settings.stripeConnectedByOsnProfileId).toBeNull();
    }
    const saved = await req(app, "PUT", `${base}/settings`, EDITOR, { headline: "Ours" });
    expect(((await saved.json()) as { settings: Settings }).settings.payoutHolderAbsent).toBeNull();
  });

  it("shows an editor and a viewer an absent holder's account as one still being set up", async () => {
    for (const cashGiftsEnabled of [true, false]) {
      const app = buildApp({
        tier: "gold",
        ...paying,
        seed: (db) => {
          account(EDITOR)(db);
          db.update(registrySettings).set({ cashGiftsEnabled }).run();
        },
      });
      for (const reader of [EDITOR, VIEWER]) {
        expect(await read(app, reader)).toMatchObject({
          stripeConnected: true,
          stripeChargesEnabled: false,
          stripeConnectedByOsnProfileId: null,
          payoutHolderAbsent: null,
          moneyGiftsBlockedBy: "stripe_not_ready",
        });
      }
    }
  });

  it("refuses an editor turning money gifts on as an account still being set up", async () => {
    const app = buildApp({ tier: "gold", ...paying, seed: account(EDITOR) });
    const on = await req(app, "PUT", `${base}/settings`, EDITOR, { cashGiftsEnabled: true });
    expect(on.status).toBe(409);
    const refused = (await on.json()) as { error: string; settings: Settings };
    expect(refused.error).toBe("stripe_not_ready");
    expect(refused.settings).toMatchObject({
      stripeChargesEnabled: false,
      payoutHolderAbsent: null,
      moneyGiftsBlockedBy: "stripe_not_ready",
    });
  });

  it("passes a reason that comes first through to an editor unchanged", async () => {
    const app = buildApp({ tier: "gold", seed: account(EDITOR) });
    expect(await read(app, EDITOR)).toMatchObject({
      stripeChargesEnabled: false,
      moneyGiftsBlockedBy: "payments_unavailable",
    });
  });

  describe("when the account or its holder changes between the save's read and its write", () => {
    const PARTNER = "usr_partner";
    type Statement = readonly [sql: string, ...params: string[]];

    const heldByPartner = (db: ReturnType<typeof createDb>) => {
      const now = Temporal.Now.instant();
      for (const [id, weddingId] of [
        ["whost_partner", BOOTSTRAP_WEDDING_ID],
        ["whost_partner_other", "wed_other"],
      ] as const) {
        db.insert(weddingHosts)
          .values({
            id,
            weddingId,
            osnProfileId: PARTNER,
            addedByOsnProfileId: OWNER,
            role: "owner",
            createdAt: now,
          })
          .run();
      }
      account(PARTNER)(db);
    };

    const switchOn = async (between: readonly Statement[]) => {
      let db: ReturnType<typeof createDb> | undefined;
      const app = buildApp({
        tier: "gold",
        ...paying,
        seed: (handle) => {
          heldByPartner(handle);
          db = handle;
        },
      });
      const client = db!.$client;
      const prepare = client.prepare.bind(client);
      let ran = 0;
      Object.defineProperty(client, "query", {
        configurable: true,
        value: (sql: string) => {
          if (
            between.length > 0 &&
            ran === 0 &&
            sql.startsWith('insert into "registry_settings"')
          ) {
            ran += 1;
            for (const [statement, ...params] of between) prepare(statement).run(...params);
          }
          return prepare(sql);
        },
      });
      const res = await req(app, "PUT", `${base}/settings`, OWNER, { cashGiftsEnabled: true });
      Reflect.deleteProperty(client, "query");
      const stored = db!
        .select({ on: registrySettings.cashGiftsEnabled })
        .from(registrySettings)
        .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
        .get();
      return { res, ran, storedOn: stored?.on };
    };

    const expectRefused = async (
      outcome: Awaited<ReturnType<typeof switchOn>>,
      error: "payout_holder_absent" | "stripe_not_ready",
    ) => {
      expect(outcome.ran).toBe(1);
      expect(outcome.res.status).toBe(409);
      const refused = (await outcome.res.json()) as { error: string; settings: Settings };
      expect(refused.error).toBe(error);
      expect(refused.settings.moneyGiftsBlockedBy).toBe(error);
      expect(refused.settings.cashGiftsEnabled).toBe(false);
      expect(outcome.storedOn).toBe(false);
    };

    const SEAT_GONE: Statement = [
      "DELETE FROM wedding_hosts WHERE wedding_id = ? AND osn_profile_id = ?",
      BOOTSTRAP_WEDDING_ID,
      PARTNER,
    ];

    it("lets the switch on while nothing changes", async () => {
      const outcome = await switchOn([]);
      expect(outcome.res.status).toBe(200);
      const saved = (await outcome.res.json()) as { settings: Settings };
      expect(saved.settings).toMatchObject({ cashGiftsEnabled: true, moneyGiftsBlockedBy: null });
      expect(outcome.storedOn).toBe(true);
    });

    it("refuses it when the holder's seat goes, as an erasure's first batch leaves it", async () => {
      await expectRefused(await switchOn([SEAT_GONE]), "payout_holder_absent");
    });

    it("refuses it when the holder is erased, seat and record both", async () => {
      await expectRefused(
        await switchOn([
          SEAT_GONE,
          [
            "UPDATE registry_settings SET stripe_connected_by_osn_profile_id = NULL WHERE stripe_connected_by_osn_profile_id = ?",
            PARTNER,
          ],
        ]),
        "payout_holder_absent",
      );
    });

    it("refuses it when Stripe's deauthorization detaches the account", async () => {
      await expectRefused(
        await switchOn([
          [
            "UPDATE registry_settings SET stripe_account_id = NULL, stripe_connected_by_osn_profile_id = NULL, stripe_account_type = NULL, stripe_connected_at = NULL, stripe_charges_enabled = 0, stripe_payouts_enabled = 0 WHERE stripe_account_id = ?",
            "acct_live",
          ],
        ]),
        "stripe_not_ready",
      );
    });

    it("refuses it when Stripe stops taking charges on the account", async () => {
      await expectRefused(
        await switchOn([
          [
            "UPDATE registry_settings SET stripe_charges_enabled = 0 WHERE stripe_account_id = ?",
            "acct_live",
          ],
        ]),
        "stripe_not_ready",
      );
    });

    it("refuses it when the account is cleared and the charges flag left on", async () => {
      await expectRefused(
        await switchOn([
          [
            "UPDATE registry_settings SET stripe_account_id = NULL WHERE stripe_account_id = ?",
            "acct_live",
          ],
        ]),
        "stripe_not_ready",
      );
    });
  });
});

describe("gifts paid into an earlier account (`paidIntoEarlierAccount`)", () => {
  const seedLog =
    (current: string | null, gifts: Array<{ id: string; account: string | null }>) =>
    (db: ReturnType<typeof createDb>) => {
      const now = Temporal.Now.instant();
      db.insert(registrySettings)
        .values({
          weddingId: BOOTSTRAP_WEDDING_ID,
          stripeAccountId: current,
          stripeConnectedByOsnProfileId: current === null ? null : OWNER,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      const family = db
        .select({ id: families.id })
        .from(families)
        .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
        .get();
      gifts.forEach((gift, i) => {
        const at = Temporal.Instant.fromEpochMilliseconds(
          now.epochMilliseconds - (gifts.length - i) * 1_000,
        );
        db.insert(registryContributions)
          .values({
            id: gift.id,
            weddingId: BOOTSTRAP_WEDDING_ID,
            familyId: family!.id,
            status: "succeeded",
            amountMinor: 1_000,
            currency: "AUD",
            createdAt: at,
            updatedAt: at,
          })
          .run();
        db.update(registryContributions)
          .set({ stripeAccountId: gift.account })
          .where(eq(registryContributions.id, gift.id))
          .run();
      });
    };

  const marks = async (app: App) => {
    const body = (await (await req(app, "GET", base, OWNER)).json()) as RegistrySnapshot;
    return Object.fromEntries(body.gifts.map((g) => [g.id, g.paidIntoEarlierAccount]));
  };

  it("marks a gift on another account, and no gift on the current one or on none", async () => {
    const app = buildApp({
      tier: "gold",
      seed: seedLog("acct_now", [
        { id: "rct_earlier", account: "acct_before" },
        { id: "rct_current", account: "acct_now" },
        { id: "rct_unknown", account: null },
      ]),
    });
    expect(await marks(app)).toEqual({
      rct_earlier: true,
      rct_current: false,
      rct_unknown: false,
    });
  });

  it("marks every gift that recorded an account once the wedding names none", async () => {
    const app = buildApp({
      tier: "gold",
      seed: seedLog(null, [
        { id: "rct_earlier", account: "acct_before" },
        { id: "rct_unknown", account: null },
      ]),
    });
    expect(await marks(app)).toEqual({ rct_earlier: true, rct_unknown: false });
  });

  it("never marks a claim, and marks the same on a later page of the log", async () => {
    const app = buildApp({
      tier: "gold",
      seed: (db) => {
        seedLog("acct_now", [{ id: "rct_earlier", account: "acct_before" }])(db);
        const now = Temporal.Now.instant();
        const family = db
          .select({ id: families.id })
          .from(families)
          .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
          .get();
        db.insert(registryItems)
          .values({
            id: "reg_pan",
            weddingId: BOOTSTRAP_WEDDING_ID,
            title: "Copper pan",
            quantityWanted: 1,
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        db.insert(registryClaims)
          .values({
            id: "rcl_pan",
            weddingId: BOOTSTRAP_WEDDING_ID,
            itemId: "reg_pan",
            familyId: family!.id,
            quantity: 1,
            status: "reserved",
            createdAt: now,
            updatedAt: now,
          })
          .run();
      },
    });
    expect(await marks(app)).toEqual({ rct_earlier: true, rcl_pan: false });
    const page = (await (await req(app, "GET", `${base}/gifts?offset=1`, OWNER)).json()) as {
      gifts: GiftLogEntryDto[];
    };
    expect(page.gifts.map((g) => [g.id, g.paidIntoEarlierAccount])).toEqual([
      ["rct_earlier", true],
    ]);
  });
});
