import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendorCategories,
  directoryVendors,
  vendors,
  weddingHosts,
} from "@cire/db";
import { makeLogEmailLive } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { DrizzleQueryError } from "drizzle-orm/errors";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { isDirectoryDuplicate } from "../../src/routes/vendor-directory";
import type { BillingBinding } from "../../src/services/billing";
import { createDirectoryService } from "../../src/services/directory";
import type { Tier } from "../../src/services/tiers";
import {
  appRequest,
  beforeStatement,
  failLikeD1,
  jsonBody,
  type RecordedStatement,
  recordStatements,
  setTier,
} from "../test-helpers";
import { fakeBillingBinding, vendorProAnswer } from "../test-helpers/billing-binding";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const LA = "dv_live_add";
const LD = "dv_draft_add";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const STRANGER = "usr_stranger";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

interface BuildOptions {
  tier?: Tier;
  extraListings?: number;
  billing?: BillingBinding;
  limit?: number;
}

const limiterOf = (limit: number | undefined) =>
  limit === undefined
    ? {}
    : { directoryLimiter: createRateLimiter({ maxRequests: limit, windowMs: 60_000 }) };

function buildApp(options: BuildOptions = {}) {
  return buildAppAndDb(options).app;
}

function buildAppAndDb({ tier = "crimson", extraListings = 0, billing, limit }: BuildOptions = {}) {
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

  db.insert(directoryVendors)
    .values({
      id: "dv_venue_1",
      name: "Sydney Gardens",
      description: "Beautiful garden venue",
      locationText: "Sydney, NSW",
      listed: "live",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(directoryVendorCategories)
    .values({ directoryVendorId: "dv_venue_1", category: "venue" })
    .run();

  db.insert(directoryVendors)
    .values({
      id: "dv_florals_1",
      name: "Hillside Flowers",
      description: "Seasonal florals",
      locationText: "Melbourne, VIC",
      listed: "live",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(directoryVendorCategories)
    .values({ directoryVendorId: "dv_florals_1", category: "florals" })
    .run();

  for (let i = 0; i < extraListings; i++) {
    db.insert(directoryVendors)
      .values({
        id: `dv_extra_${i}`,
        name: `Extra Vendor ${String(i).padStart(3, "0")}`,
        listed: "live",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(directoryVendorCategories)
      .values({ directoryVendorId: `dv_extra_${i}`, category: "venue" })
      .run();
  }

  db.insert(directoryVendors)
    .values({
      id: "dv_draft_1",
      name: "Draft Vendor",
      listed: "draft",
      createdAt: now,
      updatedAt: now,
    })
    .run();

  setTier(db, BOOTSTRAP_WEDDING_ID, tier);
  setTier(db, "wed_other", "crimson");

  const { layer: logEmailLayer } = makeLogEmailLive();
  const directoryService = createDirectoryService({
    vendorPortalOrigin: "https://vendor.test",
  });

  const app = createApp(db, {
    osnTestKey: auth.key,
    directoryService,
    emailLayer: logEmailLayer,
    ...(billing ? { billingBinding: billing, vendorBillingEnforced: true } : {}),
    ...limiterOf(limit),
  });
  return { app, db };
}

type App = ReturnType<typeof buildApp>;

function browseOffset(statements: RecordedStatement[]): unknown {
  const browse = statements.filter(
    (s) => /from "directory_vendors"/i.test(s.sql) && /limit \?/i.test(s.sql),
  );
  expect(browse).toHaveLength(1);
  return /offset \?/i.test(browse[0]!.sql) ? browse[0]!.params.at(-1) : 0;
}

async function req(app: App, path: string, profileId: string | undefined): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, { method: "GET", headers });
}

const base = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/directory`;

describe("vendor directory browse route", () => {
  it("401 without a token", async () => {
    expect((await req(buildApp(), base, undefined)).status).toBe(401);
  });

  it("weddingMember (viewer) can browse; returns live listings + total", async () => {
    const res = await req(buildApp(), base, VIEWER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { listings: unknown[]; total: number };
    expect(Array.isArray(body.listings)).toBe(true);
    expect(body.total).toBe(2);
    expect(body.listings.length).toBe(2);
  });

  it("owner can browse", async () => {
    const res = await req(buildApp(), base, OWNER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { listings: unknown[]; total: number };
    expect(Array.isArray(body.listings)).toBe(true);
  });

  it("editor can browse", async () => {
    const res = await req(buildApp(), base, EDITOR);
    expect(res.status).toBe(200);
  });

  it("403 for a wedding the caller is not a member of (cross-tenant)", async () => {
    expect((await req(buildApp(), base, STRANGER)).status).toBe(403);
    expect(
      (await req(buildApp(), `/api/organiser/weddings/wed_other/directory`, "usr_bob")).status,
    ).toBe(200);
    const crossRes = await req(buildApp(), `/api/organiser/weddings/wed_other/directory`, OWNER);
    expect(crossRes.status).toBe(403);
  });

  it("category filter passes through to the service", async () => {
    const res = await req(buildApp(), `${base}?category=venue`, VIEWER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { listings: { id: string }[]; total: number };
    expect(body.total).toBe(1);
    expect(body.listings[0].id).toBe("dv_venue_1");
  });

  it("unknown category ignored (treated as no filter — returns all live)", async () => {
    const res = await req(buildApp(), `${base}?category=ufo`, VIEWER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { listings: unknown[]; total: number };
    expect(body.total).toBe(2);
  });

  it("q filter passes through to the service", async () => {
    const res = await req(buildApp(), `${base}?q=hillside`, VIEWER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { listings: { id: string }[]; total: number };
    expect(body.total).toBe(1);
    expect(body.listings[0].id).toBe("dv_florals_1");
  });

  it("location filter passes through to the service", async () => {
    const res = await req(buildApp(), `${base}?location=sydney`, VIEWER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { listings: { id: string }[]; total: number };
    expect(body.total).toBe(1);
    expect(body.listings[0].id).toBe("dv_venue_1");
  });

  it("clamps limit=999 to 50", async () => {
    const res = await req(buildApp({ extraListings: 60 }), `${base}?limit=999`, VIEWER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { listings: unknown[]; total: number };
    expect(body.total).toBe(62);
    expect(body.listings).toHaveLength(50);
  });

  it("limit=0 is raised to the floor of one listing", async () => {
    const res = await req(buildApp({ extraListings: 30 }), `${base}?limit=0`, VIEWER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { listings: unknown[]; total: number };
    expect(body.listings).toHaveLength(1);
  });

  it("a limit that is not a number falls back to the default of 24", async () => {
    const res = await req(buildApp({ extraListings: 30 }), `${base}?limit=many`, VIEWER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { listings: unknown[]; total: number };
    expect(body.listings).toHaveLength(24);
  });

  it("offset=-5 is clamped to 0 (no error)", async () => {
    const { app, db } = buildAppAndDb();
    const statements = recordStatements(db);
    const res = await req(app, `${base}?offset=-5`, VIEWER);
    expect(res.status).toBe(200);
    expect(browseOffset(statements)).toBe(0);
  });

  it("offset far past the 10k ceiling is clamped, not an error (DoS bound)", async () => {
    const { app, db } = buildAppAndDb();
    const statements = recordStatements(db);
    const res = await req(app, `${base}?offset=999999`, VIEWER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { listings: unknown[]; total: number | null };
    expect(body.listings).toHaveLength(0);
    expect(body.total).toBeNull();
    expect(browseOffset(statements)).toBe(10_000);
  });

  it("asks billing nothing for a page of owned listings while the vendor gate is enforced", async () => {
    const { binding, calls } = fakeBillingBinding(vendorProAnswer(false));
    const { app, db } = buildAppAndDb({ billing: binding });
    db.update(directoryVendors)
      .set({ ownerOrgId: "org_gardens" })
      .where(eq(directoryVendors.id, "dv_venue_1"))
      .run();
    const res = await req(app, base, OWNER);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { total: number }).total).toBe(2);
    expect(calls).toEqual([]);
  });

  it("GET /directory → 200 on an Ivory wedding, and on a Gold one", async () => {
    for (const tier of ["ivory", "gold"] as const) {
      const res = await req(buildApp({ tier }), base, OWNER);
      expect(res.status, tier).toBe(200);
      expect(await jsonBody(res), tier).toMatchObject({
        total: 2,
        listings: [{ id: "dv_florals_1" }, { id: "dv_venue_1" }],
      });
    }
  });

  it("GET /directory, a calendar, a contact and an add spend one per-user budget", async () => {
    const app = buildApp({ limit: 3 });
    expect((await req(app, base, OWNER)).status).toBe(200);
    expect((await req(app, `${base}/dv_venue_1/availability`, OWNER)).status).toBe(200);
    expect((await req(app, `${base}/dv_venue_1/contact`, OWNER)).status).toBe(200);
    expect((await req(app, base, OWNER)).status).toBe(429);
    expect((await req(app, `${base}/dv_venue_1/contact`, OWNER)).status).toBe(429);
    expect((await req(app, `${base}/dv_venue_1/availability`, OWNER)).status).toBe(429);
    expect((await postAdd(app, "dv_venue_1", { category: "venue" }, OWNER)).status).toBe(429);
    expect((await req(app, base, EDITOR)).status).toBe(200);
  });
});

function buildWriteFixture({ tier = "crimson", limit }: { tier?: Tier; limit?: number } = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  const now = Temporal.Now.instant();
  db.insert(weddingHosts)
    .values({
      id: "whost_editor_w",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: EDITOR,
      addedByOsnProfileId: OWNER,
      role: "editor",
      createdAt: now,
    })
    .run();
  db.insert(weddingHosts)
    .values({
      id: "whost_viewer_w",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: VIEWER,
      addedByOsnProfileId: OWNER,
      role: "viewer",
      createdAt: now,
    })
    .run();

  db.insert(directoryVendors)
    .values({
      id: LA,
      name: "Apricot Hall",
      description: "A stunning venue",
      email: "hello@apricothall.test",
      phone: "+61400000001",
      locationText: "Sydney, NSW",
      listed: "live",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(directoryVendorCategories).values({ directoryVendorId: LA, category: "venue" }).run();
  db.insert(directoryVendorCategories)
    .values({ directoryVendorId: LA, category: "catering" })
    .run();

  db.insert(directoryVendors)
    .values({
      id: LD,
      name: "Draft Hall",
      listed: "draft",
      createdAt: now,
      updatedAt: now,
    })
    .run();

  setTier(db, BOOTSTRAP_WEDDING_ID, tier);

  const { layer: logEmailLayer } = makeLogEmailLive();
  const directoryService = createDirectoryService({
    vendorPortalOrigin: "https://vendor.test",
  });

  const app = createApp(db, {
    osnTestKey: auth.key,
    directoryService,
    emailLayer: logEmailLayer,
    ...limiterOf(limit),
  });
  return { app, db };
}

function buildWriteApp(options: { tier?: Tier } = {}) {
  return buildWriteFixture(options).app;
}

async function postAdd(
  app: ReturnType<typeof buildWriteApp>,
  directoryVendorId: string,
  body: unknown,
  profileId: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${await auth.sign(profileId)}`,
  };
  return appRequest(
    app,
    `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/directory/${directoryVendorId}/add`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    },
  );
}

describe("GET /directory/:directoryVendorId/contact", () => {
  const contact = (app: ReturnType<typeof buildWriteApp>, id: string, profileId?: string) =>
    req(app, `${base}/${id}/contact`, profileId);

  it.each(["ivory", "gold", "crimson"] as const)(
    "answers the listing's address and phone number on %s, to a viewer too",
    async (tier) => {
      const app = buildWriteApp({ tier });
      for (const profileId of [OWNER, EDITOR, VIEWER]) {
        const res = await contact(app, LA, profileId);
        expect([res.status, await jsonBody(res)]).toEqual([
          200,
          {
            contact: { email: "hello@apricothall.test", phone: "+61400000001" },
            photos: [],
            packages: [],
          },
        ]);
      }
    },
  );

  it("answers null for what the listing does not give", async () => {
    const { app, db } = buildWriteFixture();
    db.update(directoryVendors)
      .set({ email: null, phone: null })
      .where(eq(directoryVendors.id, LA))
      .run();
    expect(await jsonBody(await contact(app, LA, OWNER))).toEqual({
      contact: { email: null, phone: null },
      photos: [],
      packages: [],
    });
  });

  it.each([LD, "dv_missing"])("answers 404 listing_not_found for %s", async (id) => {
    const res = await contact(buildWriteApp(), id, OWNER);
    expect([res.status, await jsonBody(res)]).toEqual([404, { error: "listing_not_found" }]);
  });

  it("refuses a caller with no token, and one with no seat on the wedding", async () => {
    expect((await contact(buildWriteApp(), LA)).status).toBe(401);
    expect((await contact(buildWriteApp(), LA, STRANGER)).status).toBe(403);
  });

  it("answers 500 when the listing cannot be read", async () => {
    const { app, db } = buildWriteFixture();
    db.run("ALTER TABLE directory_vendors RENAME TO directory_vendors_gone");
    const res = await contact(app, LA, OWNER);
    expect([res.status, await jsonBody(res)]).toEqual([500, { error: "Internal error" }]);
  });
});

describe("vendor directory write routes (add-from-directory)", () => {
  it("editor adds a live listing to the CRM, snapshotting contact + chosen category", async () => {
    const app = buildWriteApp();
    const res = await postAdd(app, LA, { category: "venue" }, EDITOR);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { vendor: Record<string, unknown> };
    expect(body.vendor).toBeDefined();
    expect(body.vendor.directoryVendorId).toBe(LA);
    expect(body.vendor.name).toBe("Apricot Hall");
    expect(body.vendor.email).toBe("hello@apricothall.test");
    expect(body.vendor.category).toBe("venue");
    expect(body.vendor.status).toBe("researching");
  });

  it("owner can also add a live listing", async () => {
    const app = buildWriteApp();
    const res = await postAdd(app, LA, { category: "catering" }, OWNER);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { vendor: Record<string, unknown> };
    expect(body.vendor.category).toBe("catering");
    expect(body.vendor.status).toBe("researching");
  });

  it("rejects a category not on the listing (400 invalid_category)", async () => {
    const app = buildWriteApp();
    const res = await postAdd(app, LA, { category: "photography" }, EDITOR);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("invalid_category");
  });

  it("404 listing_not_found for a draft listing", async () => {
    const app = buildWriteApp();
    const res = await postAdd(app, LD, { category: "venue" }, EDITOR);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("listing_not_found");
  });

  it("404 listing_not_found for a missing listing id", async () => {
    const app = buildWriteApp();
    const res = await postAdd(app, "nope", { category: "venue" }, EDITOR);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("listing_not_found");
  });

  it("409 already_in_wedding on a duplicate add", async () => {
    const app = buildWriteApp();
    const first = await postAdd(app, LA, { category: "venue" }, EDITOR);
    expect(first.status).toBe(201);
    const second = await postAdd(app, LA, { category: "venue" }, EDITOR);
    expect(second.status).toBe(409);
    const body = (await second.json()) as { error: string };
    expect(body.error).toBe("already_in_wedding");
  });

  it("answers a duplicate add from the listing read, without trying the insert", async () => {
    const { app, db } = buildWriteFixture();
    expect((await postAdd(app, LA, { category: "venue" }, EDITOR)).status).toBe(201);
    const statements = recordStatements(db);

    const second = await postAdd(app, LA, { category: "venue" }, EDITOR);

    expect(second.status).toBe(409);
    expect(statements.some((s) => /^insert into "vendors"/i.test(s.sql))).toBe(false);
  });

  for (const shape of ["bun:sqlite", "D1"] as const) {
    it(`409 already_in_wedding when a concurrent add wins the insert (${shape})`, async () => {
      const { app, db } = buildWriteFixture();
      if (shape === "D1") failLikeD1(db);
      beforeStatement(db, /^insert into "vendors"/, () => {
        const now = Temporal.Now.instant();
        db.insert(vendors)
          .values({
            id: "ven_rival",
            weddingId: BOOTSTRAP_WEDDING_ID,
            directoryVendorId: LA,
            name: "Apricot Hall",
            category: "venue",
            createdAt: now,
            updatedAt: now,
          })
          .run();
      });

      const res = await postAdd(app, LA, { category: "venue" }, EDITOR);

      expect(res.status).toBe(409);
      expect(await jsonBody(res)).toEqual({ error: "already_in_wedding" });
      const rows = db
        .select({ id: vendors.id })
        .from(vendors)
        .where(eq(vendors.directoryVendorId, LA))
        .all();
      expect(rows).toEqual([{ id: "ven_rival" }]);
    });
  }

  it("500s, not 409, when the insert fails for another reason, as D1 reports it", async () => {
    const { app, db } = buildWriteFixture();
    failLikeD1(db);
    db.$client.exec(
      "CREATE TRIGGER ven_fail BEFORE INSERT ON vendors BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END",
    );

    const res = await postAdd(app, LA, { category: "venue" }, EDITOR);

    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
    const rows = db
      .select({ id: vendors.id })
      .from(vendors)
      .where(eq(vendors.directoryVendorId, LA));
    expect(rows.all()).toEqual([]);
  });

  it("adds on a live session cookie and refuses a dead cookie, no credential or a foreign token", async () => {
    const { app, db } = buildWriteFixture();
    const url = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/directory/${LA}/add`;
    const body = JSON.stringify({ category: "venue" });
    const post = (headers: Record<string, string>) =>
      appRequest(app, url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body,
      });

    expect((await post({})).status).toBe(401);
    expect((await post({ cookie: "cire_org_session=not-a-live-session-token" })).status).toBe(401);
    const foreign = await makeOsnTestAuth();
    expect((await post({ Authorization: `Bearer ${await foreign.sign(EDITOR)}` })).status).toBe(
      401,
    );

    const token = await seedOrganiserSession(db, EDITOR);
    const ok = await post({ cookie: `cire_org_session=${token}` });
    expect(ok.status).toBe(201);
    const { vendor } = (await ok.json()) as { vendor: { directoryVendorId: string } };
    expect(vendor.directoryVendorId).toBe(LA);
  });

  it("checks the category before the duplicate (400, not 409)", async () => {
    const app = buildWriteApp();
    expect((await postAdd(app, LA, { category: "venue" }, EDITOR)).status).toBe(201);
    const res = await postAdd(app, LA, { category: "photography" }, EDITOR);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("invalid_category");
  });

  it("viewer gets 403 read_only_role", async () => {
    const app = buildWriteApp();
    const res = await postAdd(app, LA, { category: "venue" }, VIEWER);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("read_only_role");
  });

  it("POST /directory/:id/add → 402 naming Crimson on a Gold wedding", async () => {
    const app = buildWriteApp({ tier: "gold" });
    const res = await postAdd(app, LA, { category: "venue" }, EDITOR);
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual({ error: "payment_required", tier: "crimson" });
  });

  it("a VIEWER still gets 403 (role wins over 402) on the write route", async () => {
    const app = buildWriteApp({ tier: "ivory" });
    const res = await postAdd(app, LA, { category: "venue" }, VIEWER);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("read_only_role");
  });

  it("POST /directory/:id/add → 402 naming Crimson on an Ivory wedding too, writing nothing", async () => {
    const { app, db } = buildWriteFixture({ tier: "ivory" });
    const res = await postAdd(app, LA, { category: "venue" }, EDITOR);
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual({ error: "payment_required", tier: "crimson" });
    expect(db.select().from(vendors).where(eq(vendors.directoryVendorId, LA)).all()).toEqual([]);
  });

  it("answers a stranger 403, not 402", async () => {
    const res = await postAdd(buildWriteApp({ tier: "gold" }), LA, { category: "venue" }, STRANGER);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden" });
  });

  it("the limiter sits after the gate, so a wedding below Crimson never spends its budget", async () => {
    const { app, db } = buildWriteFixture({ tier: "gold", limit: 1 });
    const add = async () => (await postAdd(app, LA, { category: "venue" }, EDITOR)).status;
    expect(await add()).toBe(402);
    expect(await add()).toBe(402);
    setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");
    expect(await add()).toBe(201);
    expect(await add()).toBe(429);
  });
});

describe("isDirectoryDuplicate", () => {
  const REASON = "UNIQUE constraint failed: vendors.wedding_id, vendors.directory_vendor_id";
  const INSERT =
    'insert into "vendors" ("id", "wedding_id", "directory_vendor_id") values (?, ?, ?)';

  it("reads the index's refusal as bun:sqlite and D1 report it", () => {
    expect(isDirectoryDuplicate(new Error(REASON))).toBe(true);
    const d1 = new DrizzleQueryError(
      INSERT,
      [],
      new Error(`D1_ERROR: ${REASON}: SQLITE_CONSTRAINT`),
    );
    expect(isDirectoryDuplicate(d1)).toBe(true);
  });

  it("leaves every other failure a 500, even under a statement naming the column", () => {
    const onId = new DrizzleQueryError(
      INSERT,
      [],
      new Error("UNIQUE constraint failed: vendors.id"),
    );
    expect(isDirectoryDuplicate(onId)).toBe(false);
    expect(isDirectoryDuplicate(new Error("UNIQUE constraint failed: guests.email"))).toBe(false);
    expect(isDirectoryDuplicate(new Error("NOT NULL constraint failed: vendors.name"))).toBe(false);
    const notNull = new Error("NOT NULL constraint failed: vendors.directory_vendor_id");
    expect(isDirectoryDuplicate(notNull)).toBe(false);
    expect(isDirectoryDuplicate(undefined)).toBe(false);
  });
});
