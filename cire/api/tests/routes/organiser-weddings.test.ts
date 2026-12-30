import { describe, it, expect, beforeAll } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  budgetItems,
  events,
  families,
  guestEvents,
  guests,
  payments,
  registryClaims,
  registryContributions,
  registryItems,
  rsvps,
  sessions,
  tasks,
  weddingEntitlements,
  weddingHosts,
  weddings,
} from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import type { Db } from "../../src/db";
import { effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { organiserSessionService } from "../../src/services/organiser-session";
import { appRequest, failStatements, jsonBody, recordStatements, setTier } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { guestNamed, seedPlusOne } from "../test-helpers/plus-one";
import { insertWedding } from "../test-helpers/wedding";

const BOOTSTRAP_OWNER = "usr_dev_bootstrap_owner";
const OTHER_WEDDING_ID = "wed_other";
const OTHER_OWNER = "usr_bob";

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function buildApp(opts: { withoutEffect?: boolean } = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  seedOtherWedding(db);
  const app = createApp(db, {
    effectDb: opts.withoutEffect ? undefined : effectDbFor(localD1Binding(db.$client), "fetch"),
    osnTestKey: auth.key,
    weddingCreateLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
    exportLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
    rsvpsReadLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
    giftExportLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
    previewLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
    remintLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
  });
  return { db, app };
}

function seedOtherWedding(db: TestDb) {
  const now = Temporal.Now.instant();
  insertWedding(db, {
    id: OTHER_WEDDING_ID,
    slug: "other-wedding",
    displayName: "Other Wedding",
    createdAt: now,
    updatedAt: now,
    owners: [OTHER_OWNER],
  });
  db.insert(events)
    .values({
      id: "evt_other",
      weddingId: OTHER_WEDDING_ID,
      slug: "other-party",
      name: "Other Party",
      description: "",
      startAt: "2027-01-01T16:00:00+10:00",
      endAt: "2027-01-01T22:00:00+10:00",
      timezone: "Australia/Sydney",
      sortOrder: 0,
    })
    .run();
  db.insert(families)
    .values({
      id: "fam_other",
      weddingId: OTHER_WEDDING_ID,
      publicId: "OTHER-ZZZ-0000",
      familyName: "Other",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(guests)
    .values({
      id: "gst_other",
      familyId: "fam_other",
      firstName: "Olive",
      lastName: "Other",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function seedOrganiserSession(db: Db, osnProfileId: string): Promise<string> {
  return Effect.runPromise(
    organiserSessionService
      .create(
        {
          osnProfileId,
          osnSub: `pw_${osnProfileId}`,
          email: `${osnProfileId}@example.test`,
          handle: osnProfileId,
          displayName: "Organiser",
          avatarUrl: null,
        },
        Temporal.Now.instant(),
      )
      .pipe(
        Effect.provideService(DbService, db),
        Effect.map((session) => session.token),
      ),
  );
}

async function get(app: ReturnType<typeof buildApp>["app"], path: string, profileId?: string) {
  const headers: Record<string, string> = {};
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, { headers });
}

describe("GET /api/organiser/weddings", () => {
  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    const res = await get(app, "/api/organiser/weddings");
    expect(res.status).toBe(401);
  });

  it("returns 401 for a token from a different issuer", async () => {
    const { app } = buildApp();
    const token = await auth.sign(BOOTSTRAP_OWNER, { issuer: "https://id.evil.invalid" });
    const res = await appRequest(app, "/api/organiser/weddings", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(401);
  });

  it("returns 401 for an expired token", async () => {
    const { app } = buildApp();
    const token = await auth.sign(BOOTSTRAP_OWNER, { expiresIn: "-120s" });
    const res = await appRequest(app, "/api/organiser/weddings", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
  });

  it("returns 401 for a token minted for another audience", async () => {
    const { app } = buildApp();
    const token = await auth.sign(BOOTSTRAP_OWNER, { audience: "osn-refresh" });
    const res = await appRequest(app, "/api/organiser/weddings", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
  });

  it("lists only the caller's weddings", async () => {
    const { app } = buildApp();
    const res = await get(app, "/api/organiser/weddings", BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { weddings: { id: string }[] };
    expect(body.weddings.map((w) => w.id)).toEqual([BOOTSTRAP_WEDDING_ID]);
  });

  it("returns an empty list for a profile owning nothing", async () => {
    const { app } = buildApp();
    const res = await get(app, "/api/organiser/weddings", "usr_nobody");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { weddings: unknown[] };
    expect(body.weddings).toEqual([]);
  });

  type Listed = { id: string; tier: string; entitlements: string[]; guestCap: number };
  async function listed(app: ReturnType<typeof buildApp>["app"]): Promise<Listed> {
    const res = await get(app, "/api/organiser/weddings", BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { weddings: Listed[] };
    return body.weddings.find((x) => x.id === BOOTSTRAP_WEDDING_ID)!;
  }

  function grant(db: TestDb, entitlement: "premium_templates" | "vendors" | "capacity_500") {
    db.insert(weddingEntitlements)
      .values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        entitlement,
        source: "comp",
        grantedAt: Temporal.Now.instant(),
        grantedBy: "usr_admin",
        providerRef: null,
      })
      .run();
  }

  it("returns tier ivory, no entitlements and guestCap 100 for a wedding on the free tier", async () => {
    const { app } = buildApp();
    expect(await listed(app)).toMatchObject({ tier: "ivory", entitlements: [], guestCap: 100 });
  });

  it("returns the tier, its guest cap and the legacy keys it stands for", async () => {
    const { db, app } = buildApp();
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    expect(await listed(app)).toMatchObject({
      tier: "gold",
      entitlements: ["registry", "capacity_500"],
      guestCap: 500,
    });
    setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");
    expect(await listed(app)).toMatchObject({
      tier: "crimson",
      entitlements: ["vendors", "registry", "capacity_1000", "premium_templates"],
      guestCap: 1000,
    });
  });

  it("adds a held premium_templates row below Crimson", async () => {
    const { db, app } = buildApp();
    grant(db, "premium_templates");
    expect((await listed(app)).entitlements).toEqual(["premium_templates"]);
  });

  it("ignores every legacy entitlement row other than premium_templates", async () => {
    const { db, app } = buildApp();
    grant(db, "vendors");
    grant(db, "capacity_500");
    expect(await listed(app)).toMatchObject({ tier: "ivory", entitlements: [], guestCap: 100 });
  });

  it("returns the tier for a co-hosted wedding too", async () => {
    const { db, app } = buildApp();
    setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");
    db.insert(weddingHosts)
      .values({
        id: "whost_list_tier",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_cohost_tier",
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "viewer",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const res = await get(app, "/api/organiser/weddings", "usr_cohost_tier");
    const body = (await res.json()) as { weddings: Listed[] };
    expect(body.weddings).toEqual([
      expect.objectContaining({ id: BOOTSTRAP_WEDDING_ID, tier: "crimson", guestCap: 1000 }),
    ]);
  });
});

function pastCreationBound(db: TestDb, opts: { noEvents?: boolean } = {}): string {
  const fourYearsAgo = Temporal.Now.zonedDateTimeISO("UTC").subtract({ years: 4 }).toInstant();
  db.update(weddings)
    .set({ createdAt: fourYearsAgo })
    .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
    .run();
  if (opts.noEvents) {
    db.delete(events).where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID)).run();
    return "";
  }
  const [first] = db
    .select({ id: events.id, name: events.name })
    .from(events)
    .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID))
    .orderBy(events.sortOrder, events.id)
    .limit(1)
    .all();
  db.update(events).set({ startAt: "TBD" }).where(eq(events.id, first!.id)).run();
  return first!.name;
}

describe("GET /api/organiser/weddings: the guest-data bound", () => {
  type Bound = { state: string; reason: string; events: string[]; eventCount: number };
  async function boundFor(
    app: ReturnType<typeof buildApp>["app"],
    profileId: string,
  ): Promise<Bound | undefined> {
    const res = await get(app, "/api/organiser/weddings", profileId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { weddings: { id: string; guestDataBound?: Bound }[] };
    const wedding = body.weddings.find((w) => w.id === BOOTSTRAP_WEDDING_ID);
    expect(wedding).toBeDefined();
    return wedding!.guestDataBound;
  }

  it("tells an owner and an editor, naming the event, and not a viewer or a helper", async () => {
    const { db, app } = buildApp();
    const name = pastCreationBound(db);
    for (const [profile, role] of [
      ["usr_bound_editor", "editor"],
      ["usr_bound_viewer", "viewer"],
      ["usr_bound_helper", "helper"],
    ] as const) {
      db.insert(weddingHosts)
        .values({
          id: `whost_${profile}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: profile,
          addedByOsnProfileId: BOOTSTRAP_OWNER,
          role,
          createdAt: Temporal.Now.instant(),
        })
        .run();
    }

    const told = { state: "passed", reason: "unreadable-date", events: [name], eventCount: 1 };
    expect(await boundFor(app, BOOTSTRAP_OWNER)).toMatchObject(told);
    expect(await boundFor(app, "usr_bound_editor")).toMatchObject(told);
    expect(await boundFor(app, "usr_bound_viewer")).toBeUndefined();
    expect(await boundFor(app, "usr_bound_helper")).toBeUndefined();
  });

  it("says nothing of a wedding whose events all read, however old", async () => {
    const { db, app } = buildApp();
    const fourYearsAgo = Temporal.Now.zonedDateTimeISO("UTC").subtract({ years: 4 }).toInstant();
    db.update(weddings)
      .set({ createdAt: fourYearsAgo })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    expect(await boundFor(app, BOOTSTRAP_OWNER)).toBeUndefined();
  });

  it("tells an owner signed in by session cookie, and refuses a dead cookie", async () => {
    const { db, app } = buildApp();
    const name = pastCreationBound(db);
    const token = await seedOrganiserSession(db, BOOTSTRAP_OWNER);

    const live = await appRequest(app, "/api/organiser/weddings", {
      headers: { cookie: `cire_org_session=${token}` },
    });
    expect(live.status).toBe(200);
    const body = (await live.json()) as { weddings: { id: string; guestDataBound?: Bound }[] };
    expect(body.weddings.find((w) => w.id === BOOTSTRAP_WEDDING_ID)?.guestDataBound).toMatchObject({
      state: "passed",
      events: [name],
    });

    const dead = await appRequest(app, "/api/organiser/weddings", {
      headers: { cookie: "cire_org_session=not-a-live-session-token" },
    });
    expect(dead.status).toBe(401);
    expect(await jsonBody(dead)).toEqual({ error: "unauthorised" });
  });
});

describe("GET /api/organiser/weddings cost", () => {
  it("costs two statements", async () => {
    const { app, db } = buildApp();
    const statements = recordStatements(db);
    const res = await get(app, "/api/organiser/weddings", BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(statements).toHaveLength(2);
  });

  it("costs two statements for a wedding warned for having no events", async () => {
    const { app, db } = buildApp();
    pastCreationBound(db, { noEvents: true });
    const statements = recordStatements(db);
    const res = await get(app, "/api/organiser/weddings", BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(statements).toHaveLength(2);
  });

  it("costs three statements for a wedding warned for an event it cannot date", async () => {
    const { app, db } = buildApp();
    pastCreationBound(db);
    const statements = recordStatements(db);
    const res = await get(app, "/api/organiser/weddings", BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(statements).toHaveLength(3);
  });
});

describe("POST /api/organiser/weddings", () => {
  async function createWedding(
    app: ReturnType<typeof buildApp>["app"],
    body: unknown,
    profileId?: string,
  ) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
    return appRequest(app, "/api/organiser/weddings", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  }

  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    const res = await createWedding(app, { displayName: "Nadia & Sam" });
    expect(res.status).toBe(401);
  });

  it("creates a wedding owned by the caller and returns it", async () => {
    const { app, db } = buildApp();
    const res = await createWedding(app, { displayName: "Nadia & Sam" }, "usr_newcomer");
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      wedding: { id: string; slug: string; displayName: string };
    };
    expect(body.wedding.displayName).toBe("Nadia & Sam");
    expect(body.wedding.id).toMatch(/^wed_[0-9a-f]{32}$/);
    expect(body.wedding.slug).toMatch(/^nadia-sam-[0-9a-f]{6}$/);

    const [row] = db.select().from(weddings).where(eq(weddings.id, body.wedding.id)).all();
    expect(row!.codeStyle).toBe("secure");
    const seats = db
      .select()
      .from(weddingHosts)
      .where(eq(weddingHosts.weddingId, body.wedding.id))
      .all();
    expect(seats.map((h) => [h.osnProfileId, h.role, h.addedByOsnProfileId])).toEqual([
      ["usr_newcomer", "owner", "usr_newcomer"],
    ]);
    expect(row!.tier).toBe("ivory");
    expect(body.wedding).toMatchObject({ tier: "ivory", entitlements: [], guestCap: 100 });
  });

  it("persists the chosen 'simple' code style", async () => {
    const { app, db } = buildApp();
    const res = await createWedding(
      app,
      { displayName: "Simple Style", codeStyle: "simple" },
      "usr_simple",
    );
    expect(res.status).toBe(201);
    const id = ((await res.json()) as { wedding: { id: string } }).wedding.id;
    const [row] = db.select().from(weddings).where(eq(weddings.id, id)).all();
    expect(row!.codeStyle).toBe("simple");
  });

  it("returns 400 for an invalid codeStyle", async () => {
    const { app } = buildApp();
    const res = await createWedding(
      app,
      { displayName: "Bad Style", codeStyle: "ultra" },
      "usr_bad",
    );
    expect(res.status).toBe(400);
  });

  it("appears in the caller's wedding list after creation", async () => {
    const { app } = buildApp();
    const created = await createWedding(app, { displayName: "Second One" }, "usr_multi");
    const id = ((await created.json()) as { wedding: { id: string } }).wedding.id;

    await createWedding(app, { displayName: "Third One" }, "usr_multi");

    const list = await get(app, "/api/organiser/weddings", "usr_multi");
    const body = (await list.json()) as { weddings: { id: string }[] };
    expect(body.weddings).toHaveLength(2);
    expect(body.weddings.map((w) => w.id)).toContain(id);
  });

  it("trims the display name and still derives a clean slug", async () => {
    const { app } = buildApp();
    const res = await createWedding(app, { displayName: "  Pádraig's Big Day  " }, "usr_trim");
    expect(res.status).toBe(201);
    const body = (await res.json()) as { wedding: { slug: string; displayName: string } };
    expect(body.wedding.displayName).toBe("Pádraig's Big Day");
    expect(body.wedding.slug).toMatch(/^padraig-s-big-day-[0-9a-f]{6}$/);
  });

  it("returns 400 for a missing displayName", async () => {
    const { app } = buildApp();
    const res = await createWedding(app, {}, "usr_x");
    expect(res.status).toBe(400);
  });

  it("returns 400 for a blank displayName", async () => {
    const { app } = buildApp();
    const res = await createWedding(app, { displayName: "   " }, "usr_x");
    expect(res.status).toBe(400);
  });

  it("returns 400 for an over-long displayName", async () => {
    const { app } = buildApp();
    const res = await createWedding(app, { displayName: "x".repeat(121) }, "usr_x");
    expect(res.status).toBe(400);
  });

  it("returns 400 for malformed JSON", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, "/api/organiser/weddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign("usr_x")}`,
      },
      body: "{not json",
    });
    expect(res.status).toBe(400);
  });

  it("falls back to a 'wedding' slug base when the name has no slug-safe chars", async () => {
    const { app } = buildApp();
    const res = await createWedding(app, { displayName: "🎉💍" }, "usr_emoji");
    expect(res.status).toBe(201);
    const body = (await res.json()) as { wedding: { slug: string } };
    expect(body.wedding.slug).toMatch(/^wedding-[0-9a-f]{6}$/);
  });

  it("429s once the per-IP create limit is exceeded", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const app = createApp(db, {
      osnTestKey: auth.key,
      weddingCreateLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    const first = await createWedding(app, { displayName: "One" }, "usr_spammer");
    expect(first.status).toBe(201);
    const second = await createWedding(app, { displayName: "Two" }, "usr_spammer");
    expect(second.status).toBe(429);
  });
});

describe("GET /api/organiser/weddings/:weddingId/guests", () => {
  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    const res = await get(app, `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests`);
    expect(res.status).toBe(401);
  });

  it("returns the guest list scoped to the wedding for its owner", async () => {
    const { app } = buildApp();
    const res = await get(
      app,
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests`,
      BOOTSTRAP_OWNER,
    );
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { firstName: string }[];
    expect(rows).toHaveLength(6);
    expect(rows.find((r) => r.firstName === "Olive")).toBeUndefined();
  });

  it("scopes to the other wedding for its owner", async () => {
    const { app } = buildApp();
    const res = await get(app, `/api/organiser/weddings/${OTHER_WEDDING_ID}/guests`, OTHER_OWNER);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { firstName: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.firstName).toBe("Olive");
  });

  it("returns 403 for a non-owner", async () => {
    const { app } = buildApp();
    const res = await get(
      app,
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests`,
      OTHER_OWNER,
    );
    expect(res.status).toBe(403);
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await get(app, "/api/organiser/weddings/wed_nope/guests", BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });
});

describe("GET /api/organiser/weddings/:weddingId/households", () => {
  const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/households`;

  function seedEmptyHousehold(db: TestDb) {
    db.insert(families)
      .values({
        id: "fam_codeonly",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "CODEONLY-0001",
        familyName: "Code Only",
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
      })
      .run();
  }

  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    expect((await get(app, path)).status).toBe(401);
  });

  it("includes a household that holds no guests, with a zero count", async () => {
    const { app, db } = buildApp();
    seedEmptyHousehold(db);
    const res = await get(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { familyId: string; guestCount: number }[];
    const empty = rows.find((r) => r.familyId === "fam_codeonly");
    expect(empty).toBeDefined();
    expect(empty!.guestCount).toBe(0);
    expect(rows.filter((r) => r.guestCount > 0).length).toBeGreaterThan(0);
  });

  it("gives when a household's code was shared, first opened and switched off", async () => {
    const { app, db } = buildApp();
    seedEmptyHousehold(db);
    const at = {
      codeSharedAt: Temporal.Instant.from("2026-10-01T08:00:00Z"),
      firstOpenedAt: Temporal.Instant.from("2026-10-02T08:00:00Z"),
      deactivatedAt: Temporal.Instant.from("2026-10-03T08:00:00Z"),
    };
    db.update(families).set(at).where(eq(families.id, "fam_codeonly")).run();
    const rows = (await (await get(app, path, BOOTSTRAP_OWNER)).json()) as { familyId: string }[];
    expect(rows.find((r) => r.familyId === "fam_codeonly")).toMatchObject({
      codeSharedAt: at.codeSharedAt.epochMilliseconds,
      firstOpenedAt: at.firstOpenedAt.epochMilliseconds,
      deactivatedAt: at.deactivatedAt.epochMilliseconds,
    });
  });

  it("excludes the host-preview family and the other wedding's households", async () => {
    const { app, db } = buildApp();
    db.insert(families)
      .values({
        id: "fam_host_preview",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "HOST-PREVIEW-1",
        familyName: "Host preview",
        kind: "host",
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
      })
      .run();
    const rows = (await (await get(app, path, BOOTSTRAP_OWNER)).json()) as { familyId: string }[];
    expect(rows.some((r) => r.familyId === "fam_host_preview")).toBe(false);
    expect(rows.some((r) => r.familyId === "fam_other")).toBe(false);
  });

  it("returns 403 for a non-member and 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    expect((await get(app, path, OTHER_OWNER)).status).toBe(403);
    expect(
      (await get(app, "/api/organiser/weddings/wed_nope/households", BOOTSTRAP_OWNER)).status,
    ).toBe(404);
  });

  it("returns households oldest-first with epoch-ms timestamps", async () => {
    const { app, db } = buildApp();
    const shared = Temporal.Instant.from("2026-07-01T10:00:00Z");
    const cut = Temporal.Instant.from("2026-07-02T11:30:00Z");
    db.insert(families)
      .values({
        id: "fam_newer",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "NEWER-0002",
        familyName: "Newer",
        createdAt: Temporal.Instant.from("2026-07-10T00:00:00Z"),
        updatedAt: Temporal.Instant.from("2026-07-10T00:00:00Z"),
      })
      .run();
    db.insert(families)
      .values({
        id: "fam_older",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "OLDER-0001",
        familyName: "Older",
        codeSharedAt: shared,
        deactivatedAt: cut,
        createdAt: Temporal.Instant.from("2026-01-01T00:00:00Z"),
        updatedAt: Temporal.Instant.from("2026-01-01T00:00:00Z"),
      })
      .run();

    const rows = (await (await get(app, path, BOOTSTRAP_OWNER)).json()) as {
      familyId: string;
      codeSharedAt: number | null;
      deactivatedAt: number | null;
    }[];

    const older = rows.findIndex((r) => r.familyId === "fam_older");
    const newer = rows.findIndex((r) => r.familyId === "fam_newer");
    expect(older).toBeLessThan(newer);

    const row = rows[older]!;
    expect(row.codeSharedAt).toBe(shared.epochMilliseconds);
    expect(row.deactivatedAt).toBe(cut.epochMilliseconds);
  });

  it("is marked uncacheable — the payload carries claim codes", async () => {
    const { app } = buildApp();
    const res = await get(app, path, BOOTSTRAP_OWNER);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const guestsRes = await get(
      app,
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests`,
      BOOTSTRAP_OWNER,
    );
    expect(guestsRes.headers.get("cache-control")).toBe("no-store");
  });
});

describe("GET /api/organiser/weddings/:weddingId/events", () => {
  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    const res = await get(app, `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/events`);
    expect(res.status).toBe(401);
  });

  it("returns events scoped to the wedding for its owner", async () => {
    const { app } = buildApp();
    const res = await get(app, `/api/organiser/weddings/${OTHER_WEDDING_ID}/events`, OTHER_OWNER);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { id: string }[];
    expect(rows.map((r) => r.id)).toEqual(["evt_other"]);
  });

  it("is marked uncacheable — the events editor seeds a draft from it", async () => {
    const { app } = buildApp();
    const res = await get(app, `/api/organiser/weddings/${OTHER_WEDDING_ID}/events`, OTHER_OWNER);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 403 for a non-owner", async () => {
    const { app } = buildApp();
    const res = await get(app, `/api/organiser/weddings/${OTHER_WEDDING_ID}/events`, "usr_nobody");
    expect(res.status).toBe(403);
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await get(app, "/api/organiser/weddings/wed_nope/events", BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });

  it("scopes event image paths by the gate's slug, reading the wedding row once", async () => {
    const { db, app } = buildApp();
    db.update(events)
      .set({ eventImageKey: "events/evt_other/v7.webp" })
      .where(eq(events.id, "evt_other"))
      .run();
    const statements = recordStatements(db);
    const res = await get(app, `/api/organiser/weddings/${OTHER_WEDDING_ID}/events`, OTHER_OWNER);
    expect(res.status).toBe(200);
    const [row] = (await res.json()) as { imageUrl: string | null }[];
    expect(row!.imageUrl).toContain("other-wedding");
    expect(statements.filter((s) => /\bfrom "weddings"/.test(s.sql))).toHaveLength(1);
  });
});

async function post(
  app: ReturnType<typeof buildApp>["app"],
  path: string,
  profileId?: string,
  body?: unknown,
) {
  const headers: Record<string, string> = {};
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, {
    method: "POST",
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe("POST /api/organiser/weddings/:weddingId/families/:familyId/regenerate-code (C2)", () => {
  async function postRegen(
    app: ReturnType<typeof buildApp>["app"],
    weddingId: string,
    familyId: string,
    profileId?: string,
  ) {
    const headers: Record<string, string> = {};
    if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
    return appRequest(
      app,
      `/api/organiser/weddings/${weddingId}/families/${familyId}/regenerate-code`,
      {
        method: "POST",
        headers,
      },
    );
  }

  function aBootstrapFamily(db: TestDb): { id: string; publicId: string } {
    const row = db
      .select({ id: families.id, publicId: families.publicId })
      .from(families)
      .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
      .all()[0];
    if (!row) throw new Error("no bootstrap family seeded");
    return row;
  }

  it("returns 401 without a token", async () => {
    const { db, app } = buildApp();
    const fam = aBootstrapFamily(db);
    const res = await postRegen(app, BOOTSTRAP_WEDDING_ID, fam.id);
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-owner", async () => {
    const { db, app } = buildApp();
    const fam = aBootstrapFamily(db);
    const res = await postRegen(app, BOOTSTRAP_WEDDING_ID, fam.id, OTHER_OWNER);
    expect(res.status).toBe(403);
  });

  it("rotates the code (old code replaced) for the wedding owner", async () => {
    const { db, app } = buildApp();
    const fam = aBootstrapFamily(db);
    const res = await postRegen(app, BOOTSTRAP_WEDDING_ID, fam.id, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { familyId: string; publicId: string };
    expect(body.familyId).toBe(fam.id);
    expect(body.publicId).not.toBe(fam.publicId);
    const stored = db
      .select({ publicId: families.publicId })
      .from(families)
      .where(eq(families.id, fam.id))
      .all()[0];
    expect(stored!.publicId).toBe(body.publicId);
    expect(body.publicId.split("-")).toHaveLength(4);
  });

  it("revokes all of the family's sessions atomically", async () => {
    const { db, app } = buildApp();
    const fam = aBootstrapFamily(db);
    const now = Temporal.Now.instant();
    const future = Temporal.Instant.fromEpochMilliseconds(now.epochMilliseconds + 60_000);
    db.insert(sessions)
      .values({
        id: "s1",
        familyId: fam.id,
        token: "h1",
        expiresAt: future,
        createdAt: now,
      })
      .run();
    db.insert(sessions)
      .values({
        id: "s2",
        familyId: fam.id,
        token: "h2",
        expiresAt: future,
        createdAt: now,
      })
      .run();
    expect(db.select().from(sessions).where(eq(sessions.familyId, fam.id)).all()).toHaveLength(2);

    const res = await postRegen(app, BOOTSTRAP_WEDDING_ID, fam.id, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(db.select().from(sessions).where(eq(sessions.familyId, fam.id)).all()).toHaveLength(0);
  });

  it("returns 404 when the family does not belong to the wedding (cross-tenant guard)", async () => {
    const { app } = buildApp();
    const res = await postRegen(app, BOOTSTRAP_WEDDING_ID, "fam_other", BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });
});

describe("POST /api/organiser/weddings/:weddingId/preview-code", () => {
  const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/preview-code`;

  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    const res = await post(app, path);
    expect(res.status).toBe(401);
  });

  it("mints a HOST-* preview code + returns the wedding slug for the path-routed link", async () => {
    const { app } = buildApp();
    const res = await post(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { publicId: string; slug: string };
    expect(body.publicId).toMatch(/^HOST-[A-F0-9]{32}$/);
    expect(body.slug).toBe("cire-wedding");
  });

  it("is idempotent — the same owner gets the same code", async () => {
    const { app } = buildApp();
    const first = (await (await post(app, path, BOOTSTRAP_OWNER)).json()) as { publicId: string };
    const second = (await (await post(app, path, BOOTSTRAP_OWNER)).json()) as { publicId: string };
    expect(second.publicId).toBe(first.publicId);
  });

  it("returns 403 for a non-member", async () => {
    const { app } = buildApp();
    const res = await post(app, path, OTHER_OWNER);
    expect(res.status).toBe(403);
  });

  it("lets a viewer co-host preview (weddingMember gate — previewing is the read experience)", async () => {
    const { db, app } = buildApp();
    db.insert(weddingHosts)
      .values({
        id: "whost_preview_viewer",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_preview_viewer",
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "viewer",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const res = await post(app, path, "usr_preview_viewer");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { publicId: string };
    expect(body.publicId).toMatch(/^HOST-/);
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await post(app, "/api/organiser/weddings/wed_nope/preview-code", BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });

  it("takes the preview link's slug from the gate, reading the wedding row once", async () => {
    const { db, app } = buildApp();
    const statements = recordStatements(db);
    const res = await post(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { slug: string }).slug).toBe("cire-wedding");
    expect(statements.filter((s) => /\bfrom "weddings"/.test(s.sql))).toHaveLength(1);
  });

  it("does not leak the host preview family into the organiser guest roster", async () => {
    const { app } = buildApp();
    const minted = await post(app, path, BOOTSTRAP_OWNER);
    expect(minted.status).toBe(200);

    const res = await get(
      app,
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests`,
      BOOTSTRAP_OWNER,
    );
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { firstName: string; publicId: string }[];
    expect(rows).toHaveLength(6);
    expect(rows.find((r) => r.firstName === "Wedding")).toBeUndefined();
    expect(rows.find((r) => r.publicId.startsWith("HOST-"))).toBeUndefined();
  });
});

describe("POST /api/organiser/weddings/:weddingId/remint (C3)", () => {
  async function postRemint(
    app: ReturnType<typeof buildApp>["app"],
    weddingId: string,
    body: unknown,
    profileId?: string,
  ) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
    return appRequest(app, `/api/organiser/weddings/${weddingId}/remint`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  }

  function guestFamilyCodes(db: TestDb, weddingId: string) {
    return db
      .select({ id: families.id, publicId: families.publicId })
      .from(families)
      .where(eq(families.weddingId, weddingId))
      .all();
  }

  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    const res = await postRemint(app, BOOTSTRAP_WEDDING_ID, { codeStyle: "simple" });
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-owner", async () => {
    const { app } = buildApp();
    const res = await postRemint(app, BOOTSTRAP_WEDDING_ID, { codeStyle: "simple" }, OTHER_OWNER);
    expect(res.status).toBe(403);
  });

  it("returns 400 for an invalid codeStyle", async () => {
    const { app } = buildApp();
    const res = await postRemint(app, BOOTSTRAP_WEDDING_ID, { codeStyle: "nope" }, BOOTSTRAP_OWNER);
    expect(res.status).toBe(400);
  });

  it("flips the style and rotates every guest family's code for the owner", async () => {
    const { db, app } = buildApp();
    const before = guestFamilyCodes(db, BOOTSTRAP_WEDDING_ID);
    expect(before.length).toBeGreaterThan(0);

    const res = await postRemint(
      app,
      BOOTSTRAP_WEDDING_ID,
      { codeStyle: "simple" },
      BOOTSTRAP_OWNER,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { codeStyle: string; reminted: number };
    expect(body.codeStyle).toBe("simple");
    expect(body.reminted).toBe(before.length);

    const [w] = db
      .select({ codeStyle: weddings.codeStyle })
      .from(weddings)
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .all();
    expect(w!.codeStyle).toBe("simple");

    const after = guestFamilyCodes(db, BOOTSTRAP_WEDDING_ID);
    const beforeById = new Map(before.map((f) => [f.id, f.publicId]));
    for (const f of after) {
      expect(f.publicId).not.toBe(beforeById.get(f.id));
      expect(f.publicId.split("-")).toHaveLength(3);
    }
  });

  it("clears code_shared_at and revokes sessions on remint", async () => {
    const { db, app } = buildApp();
    const fam = guestFamilyCodes(db, BOOTSTRAP_WEDDING_ID)[0]!;
    const now = Temporal.Now.instant();
    db.update(families).set({ codeSharedAt: now }).where(eq(families.id, fam.id)).run();
    db.insert(sessions)
      .values({
        id: "s_remint",
        familyId: fam.id,
        token: "h_remint",
        expiresAt: Temporal.Instant.fromEpochMilliseconds(now.epochMilliseconds + 60_000),
        createdAt: now,
      })
      .run();

    const res = await postRemint(
      app,
      BOOTSTRAP_WEDDING_ID,
      { codeStyle: "secure" },
      BOOTSTRAP_OWNER,
    );
    expect(res.status).toBe(200);

    const [after] = db
      .select({ codeSharedAt: families.codeSharedAt })
      .from(families)
      .where(eq(families.id, fam.id))
      .all();
    expect(after!.codeSharedAt).toBeNull();
    expect(db.select().from(sessions).where(eq(sessions.familyId, fam.id)).all()).toHaveLength(0);
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await postRemint(app, "wed_nope", { codeStyle: "simple" }, BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });
});

describe("POST /api/organiser/weddings/:weddingId/families/:familyId/mark-shared", () => {
  function aBootstrapFamily(db: TestDb): { id: string; publicId: string } {
    const row = db
      .select({ id: families.id, publicId: families.publicId })
      .from(families)
      .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
      .all()[0];
    if (!row) throw new Error("no bootstrap family seeded");
    return row;
  }

  async function postMark(
    app: ReturnType<typeof buildApp>["app"],
    weddingId: string,
    fam: { id: string; publicId?: string },
    profileId?: string,
  ) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
    return appRequest(app, `/api/organiser/weddings/${weddingId}/families/${fam.id}/mark-shared`, {
      method: "POST",
      headers,
      body: JSON.stringify({ publicId: fam.publicId }),
    });
  }

  it("returns 401 without a token", async () => {
    const { db, app } = buildApp();
    const res = await postMark(app, BOOTSTRAP_WEDDING_ID, aBootstrapFamily(db));
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-owner", async () => {
    const { db, app } = buildApp();
    const res = await postMark(app, BOOTSTRAP_WEDDING_ID, aBootstrapFamily(db), OTHER_OWNER);
    expect(res.status).toBe(403);
  });

  it("sets code_shared_at for the owner and surfaces it in the guest list", async () => {
    const { db, app } = buildApp();
    const fam = aBootstrapFamily(db);
    const res = await postMark(app, BOOTSTRAP_WEDDING_ID, fam, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { familyId: string; codeSharedAt: number };
    expect(body.familyId).toBe(fam.id);
    expect(body.codeSharedAt).toBeGreaterThan(0);

    const [stored] = db
      .select({ codeSharedAt: families.codeSharedAt })
      .from(families)
      .where(eq(families.id, fam.id))
      .all();
    expect(stored!.codeSharedAt).not.toBeNull();

    const list = await get(
      app,
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests`,
      BOOTSTRAP_OWNER,
    );
    const rows = (await list.json()) as { codeSharedAt: number | null }[];
    expect(rows.some((r) => r.codeSharedAt !== null)).toBe(true);
  });

  it("surfaces firstOpenedAt on the guest list — null by default, epoch-ms once opened", async () => {
    const { db, app } = buildApp();
    const fam = aBootstrapFamily(db);

    const before = await get(
      app,
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests`,
      BOOTSTRAP_OWNER,
    );
    const beforeRows = (await before.json()) as { firstOpenedAt: number | null }[];
    expect(beforeRows.every((r) => r.firstOpenedAt === null)).toBe(true);

    db.update(families)
      .set({ firstOpenedAt: Temporal.Now.instant() })
      .where(eq(families.id, fam.id))
      .run();

    const after = await get(
      app,
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests`,
      BOOTSTRAP_OWNER,
    );
    const afterRows = (await after.json()) as { firstOpenedAt: number | null }[];
    expect(afterRows.some((r) => typeof r.firstOpenedAt === "number")).toBe(true);
  });

  it("returns 404 when the family does not belong to the wedding", async () => {
    const { app } = buildApp();
    const other = { id: "fam_other", publicId: "OTHER-CODE" };
    const res = await postMark(app, BOOTSTRAP_WEDDING_ID, other, BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });

  it("returns 409 for a code the household no longer has, and 400 for none, marking nothing", async () => {
    const { db, app } = buildApp();
    const { id } = aBootstrapFamily(db);
    const answers = [
      await postMark(app, BOOTSTRAP_WEDDING_ID, { id, publicId: "OLD-CODE" }, BOOTSTRAP_OWNER),
      await postMark(app, BOOTSTRAP_WEDDING_ID, { id }, BOOTSTRAP_OWNER),
    ];
    expect(answers.map(({ status }) => status)).toEqual([409, 400]);
    expect(await answers[0]!.json()).toEqual({ error: "code_changed" });
    const [stored] = db
      .select({ codeSharedAt: families.codeSharedAt })
      .from(families)
      .where(eq(families.id, id))
      .all();
    expect(stored!.codeSharedAt).toBeNull();
  });

  it("answers a failed marking write with 500, not as a replaced code", async () => {
    const { db, app } = buildApp();
    const fam = aBootstrapFamily(db);
    const failure = failStatements(db, (sql) => /^update "families"/i.test(sql));

    const res = await postMark(app, BOOTSTRAP_WEDDING_ID, fam, BOOTSTRAP_OWNER);

    expect(failure.failed()).toBe(1);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Could not mark shared" });
  });

  it("answers a failed read on a refusal with 500, not as a replaced code", async () => {
    const { db, app } = buildApp();
    const { id } = aBootstrapFamily(db);
    const failure = failStatements(db, (sql) => /^select "id" from "families"/i.test(sql));

    const res = await postMark(
      app,
      BOOTSTRAP_WEDDING_ID,
      { id, publicId: "OLD-CODE" },
      BOOTSTRAP_OWNER,
    );

    expect(failure.failed()).toBe(1);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal error" });
  });
});

describe("per-IP budgets on preview-code, remint and mark-shared", () => {
  const base = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;

  function appWith(limiters: {
    previewLimiter?: ReturnType<typeof createRateLimiter>;
    remintLimiter?: ReturnType<typeof createRateLimiter>;
  }) {
    const db = createDb(":memory:");
    seedDb(db);
    const app = createApp(db, { osnTestKey: auth.key, ...limiters });
    const family = db
      .select({ id: families.id, publicId: families.publicId })
      .from(families)
      .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
      .all()[0];
    if (!family) throw new Error("no bootstrap family seeded");
    return { app, familyId: family.id, publicId: family.publicId };
  }

  it("remint and mark-shared share one budget, and a failed sign-in spends it", async () => {
    const { app, familyId, publicId } = appWith({
      remintLimiter: createRateLimiter({ maxRequests: 2, windowMs: 60_000 }),
    });
    expect((await post(app, `${base}/remint`)).status).toBe(401);
    expect(
      (await post(app, `${base}/families/${familyId}/mark-shared`, BOOTSTRAP_OWNER, { publicId }))
        .status,
    ).toBe(200);
    expect((await post(app, `${base}/remint`, BOOTSTRAP_OWNER)).status).toBe(429);
  });

  it("preview-code: a failed sign-in spends the budget", async () => {
    const { app } = appWith({
      previewLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    expect((await post(app, `${base}/preview-code`)).status).toBe(401);
    expect((await post(app, `${base}/preview-code`, BOOTSTRAP_OWNER)).status).toBe(429);
  });
});

describe("POST /api/organiser/weddings/:weddingId/families/:familyId/deactivate + reactivate", () => {
  const COHOST = "usr_cohost_deact";

  function aBootstrapFamily(db: TestDb): { id: string; publicId: string } {
    const row = db
      .select({ id: families.id, publicId: families.publicId })
      .from(families)
      .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
      .all()[0];
    if (!row) throw new Error("no bootstrap family seeded");
    return row;
  }

  function seedCohost(db: TestDb) {
    db.insert(weddingHosts)
      .values({
        id: "whost_deact",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: COHOST,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "host",
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }

  async function toggle(
    app: ReturnType<typeof buildApp>["app"],
    weddingId: string,
    familyId: string,
    action: "deactivate" | "reactivate",
    profileId?: string,
  ) {
    const headers: Record<string, string> = {};
    if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
    return appRequest(app, `/api/organiser/weddings/${weddingId}/families/${familyId}/${action}`, {
      method: "POST",
      headers,
    });
  }

  it("returns 401 without a token", async () => {
    const { db, app } = buildApp();
    const res = await toggle(app, BOOTSTRAP_WEDDING_ID, aBootstrapFamily(db).id, "deactivate");
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-member", async () => {
    const { db, app } = buildApp();
    const res = await toggle(
      app,
      BOOTSTRAP_WEDDING_ID,
      aBootstrapFamily(db).id,
      "deactivate",
      OTHER_OWNER,
    );
    expect(res.status).toBe(403);
  });

  it("deactivates a family for the owner and surfaces deactivatedAt on the guest list", async () => {
    const { db, app } = buildApp();
    const fam = aBootstrapFamily(db);
    const res = await toggle(app, BOOTSTRAP_WEDDING_ID, fam.id, "deactivate", BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { familyId: string; deactivatedAt: number | null };
    expect(body.familyId).toBe(fam.id);
    expect(body.deactivatedAt).toBeGreaterThan(0);

    const [stored] = db
      .select({ deactivatedAt: families.deactivatedAt })
      .from(families)
      .where(eq(families.id, fam.id))
      .all();
    expect(stored!.deactivatedAt).not.toBeNull();

    const list = await get(
      app,
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests`,
      BOOTSTRAP_OWNER,
    );
    const rows = (await list.json()) as { familyId: string; deactivatedAt: number | null }[];
    expect(rows.some((r) => r.familyId === fam.id && r.deactivatedAt !== null)).toBe(true);
  });

  it("reactivates a deactivated family (clears the marker)", async () => {
    const { db, app } = buildApp();
    const fam = aBootstrapFamily(db);
    await toggle(app, BOOTSTRAP_WEDDING_ID, fam.id, "deactivate", BOOTSTRAP_OWNER);
    const res = await toggle(app, BOOTSTRAP_WEDDING_ID, fam.id, "reactivate", BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { deactivatedAt: number | null };
    expect(body.deactivatedAt).toBeNull();
    const [stored] = db
      .select({ deactivatedAt: families.deactivatedAt })
      .from(families)
      .where(eq(families.id, fam.id))
      .all();
    expect(stored!.deactivatedAt).toBeNull();
  });

  it("403s a co-host on deactivate AND reactivate (code management is owner-only)", async () => {
    const { db, app } = buildApp();
    seedCohost(db);
    const fam = aBootstrapFamily(db);
    const res = await toggle(app, BOOTSTRAP_WEDDING_ID, fam.id, "deactivate", COHOST);
    expect(res.status).toBe(403);
    const [stored] = db
      .select({ deactivatedAt: families.deactivatedAt })
      .from(families)
      .where(eq(families.id, fam.id))
      .all();
    expect(stored!.deactivatedAt).toBeNull();

    await toggle(app, BOOTSTRAP_WEDDING_ID, fam.id, "deactivate", BOOTSTRAP_OWNER);
    const react = await toggle(app, BOOTSTRAP_WEDDING_ID, fam.id, "reactivate", COHOST);
    expect(react.status).toBe(403);
    const [still] = db
      .select({ deactivatedAt: families.deactivatedAt })
      .from(families)
      .where(eq(families.id, fam.id))
      .all();
    expect(still!.deactivatedAt).not.toBeNull();
  });

  it("returns 404 when the family does not belong to the wedding", async () => {
    const { app } = buildApp();
    const res = await toggle(app, BOOTSTRAP_WEDDING_ID, "fam_other", "deactivate", BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });
});

describe("GET /api/organiser/weddings/:weddingId/rsvps.csv", () => {
  const COHOST = "usr_cohost";
  const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/rsvps.csv`;

  function seedCohost(db: TestDb) {
    db.insert(weddingHosts)
      .values({
        id: "whost_export",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: COHOST,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "host",
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }

  function seedOneRsvp(db: TestDb) {
    const guest = db.select({ id: guests.id }).from(guests).all()[0]!;
    const link = db
      .select({ eventId: guestEvents.eventId })
      .from(guestEvents)
      .where(eq(guestEvents.guestId, guest.id))
      .all()[0]!;
    db.insert(rsvps)
      .values({
        id: "rsvp_export",
        guestId: guest.id,
        eventId: link.eventId,
        status: "attending",
        dietary: "Gluten free",
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }

  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    const res = await get(app, path);
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-member (neither owner nor co-host)", async () => {
    const { app } = buildApp();
    const res = await get(app, path, OTHER_OWNER);
    expect(res.status).toBe(403);
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await get(app, "/api/organiser/weddings/wed_nope/rsvps.csv", BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });

  it("serves a CSV download for the owner with the right headers", async () => {
    const { db, app } = buildApp();
    seedOneRsvp(db);
    const res = await get(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const disposition = res.headers.get("content-disposition") ?? "";
    expect(disposition).toContain("attachment");
    expect(disposition).toContain("cire-rsvps-cire-wedding.csv");
    expect(res.headers.get("cache-control")).toContain("no-store");

    const body = await res.text();
    const columns = body.split("\r\n")[0]!.split(",");

    expect(columns.slice(0, 4)).toEqual([
      "Family Code",
      "Family Name",
      "Guest First Name",
      "Guest Last Name",
    ]);
    expect(columns.slice(-2)).toEqual(["Recorded By", "Plus-one Of"]);
    expect(columns).not.toContain("Dietary Requirements");
    const middle = columns.slice(4, -2);
    expect(middle.length % 2).toBe(0);
    expect(middle.length).toBeGreaterThan(0);
    for (let i = 0; i < middle.length; i += 2) {
      expect(middle[i + 1]).toBe(`${middle[i]} Dietary`);
    }

    expect(body).toContain("Attending");
    expect(body).toContain("Gluten free");
  });

  it("refuses an editor co-host with 403 forbidden: exports are owners' only", async () => {
    const { db, app } = buildApp();
    seedCohost(db);
    const res = await get(app, path, COHOST);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden" });
  });
});

describe("GET /api/organiser/weddings/:weddingId/guests.csv", () => {
  const COHOST = "usr_cohost_guestscsv";
  const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests.csv`;

  function seedCohost(db: TestDb) {
    db.insert(weddingHosts)
      .values({
        id: "whost_guestscsv",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: COHOST,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "host",
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }

  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    const res = await get(app, path);
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-member (neither owner nor co-host)", async () => {
    const { app } = buildApp();
    const res = await get(app, path, OTHER_OWNER);
    expect(res.status).toBe(403);
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await get(app, "/api/organiser/weddings/wed_nope/guests.csv", BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });

  it("serves a CSV download for the owner with the right headers", async () => {
    const { app } = buildApp();
    const res = await get(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const disposition = res.headers.get("content-disposition") ?? "";
    expect(disposition).toContain("attachment");
    expect(disposition).toContain("cire-guests-cire-wedding.csv");
    expect(res.headers.get("cache-control")).toContain("no-store");

    const body = await res.text();
    const header = body.split("\r\n")[0]!;
    expect(header).toContain("Family Code");
    expect(header).toContain("Code Status");
    expect(body).toContain("Ada");
    expect(body).not.toContain("Olive");
  });

  it("refuses an editor co-host with 403 forbidden: exports are owners' only", async () => {
    const { db, app } = buildApp();
    seedCohost(db);
    const res = await get(app, path, COHOST);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden" });
  });
});

describe("GET /api/organiser/weddings/:weddingId/events.csv", () => {
  const COHOST = "usr_cohost_eventscsv";
  const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/events.csv`;

  function seedCohost(db: TestDb) {
    db.insert(weddingHosts)
      .values({
        id: "whost_eventscsv",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: COHOST,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "host",
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }

  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    const res = await get(app, path);
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-member (neither owner nor co-host)", async () => {
    const { app } = buildApp();
    const res = await get(app, path, OTHER_OWNER);
    expect(res.status).toBe(403);
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await get(app, "/api/organiser/weddings/wed_nope/events.csv", BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });

  it("serves a CSV download for the owner with the right headers", async () => {
    const { app } = buildApp();
    const res = await get(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const disposition = res.headers.get("content-disposition") ?? "";
    expect(disposition).toContain("attachment");
    expect(disposition).toContain("cire-events-cire-wedding.csv");
    expect(res.headers.get("cache-control")).toContain("no-store");

    const body = await res.text();
    const header = body.split("\r\n")[0]!;
    expect(header).toContain("Event Name");
    expect(header).toContain("Invited Guests");
    expect(body).toContain("Catholic Ceremony");
    expect(body).not.toContain("Other Party");
  });

  it("refuses an editor co-host with 403 forbidden: exports are owners' only", async () => {
    const { db, app } = buildApp();
    seedCohost(db);
    const res = await get(app, path, COHOST);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden" });
  });
});

describe("organiser CSV exports read the wedding row once", () => {
  const exportsByFilename = [
    ["rsvps.csv", "cire-rsvps-cire-wedding.csv"],
    ["guests.csv", "cire-guests-cire-wedding.csv"],
    ["events.csv", "cire-events-cire-wedding.csv"],
    ["gifts.csv", "cire-gifts-cire-wedding.csv"],
    ["tasks.csv", "cire-tasks-cire-wedding.csv"],
    ["run-sheet.csv", "cire-run-sheet-cire-wedding.csv"],
    ["rsvp-answers.csv", "cire-rsvp-answers-cire-wedding.csv"],
    ["catering.csv", "cire-catering-cire-wedding.csv"],
    ["catering-totals.csv", "cire-catering-totals-cire-wedding.csv"],
    ["export/events.csv", "cire-export-events-cire-wedding.csv"],
    ["export/guests.csv", "cire-export-guests-cire-wedding.csv"],
  ] as const;

  for (const [route, filename] of exportsByFilename) {
    it(`${route} names the file from the gate's read`, async () => {
      const { db, app } = buildApp();
      setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
      const statements = recordStatements(db);
      const res = await get(
        app,
        `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/${route}`,
        BOOTSTRAP_OWNER,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-disposition")).toContain(`filename="${filename}"`);
      const weddingReads = statements.filter((s) => /\bfrom "weddings"/.test(s.sql));
      expect(weddingReads).toHaveLength(1);
    });
  }
});

describe("GET /api/organiser/weddings/:weddingId/gifts.csv", () => {
  const COHOST = "usr_cohost_giftscsv";
  const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/gifts.csv`;

  function seedCohost(db: Db) {
    db.insert(weddingHosts)
      .values({
        id: "whost_giftscsv",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: COHOST,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "host",
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }

  function seedGifts(db: Db) {
    const now = Temporal.Now.instant();
    db.insert(families)
      .values({
        id: "fam_gifts",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "GIFT-AAA-0001",
        familyName: "Marchetti",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(registryItems)
      .values({
        id: "ritem_pan",
        weddingId: BOOTSTRAP_WEDDING_ID,
        title: "Copper Pan",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(registryClaims)
      .values({
        id: "rclaim_pan",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: "ritem_pan",
        familyId: "fam_gifts",
        quantity: 2,
        status: "purchased",
        note: "Bought the pair",
        displayName: "Auntie Ros",
        createdAt: Temporal.Instant.fromEpochMilliseconds(now.epochMilliseconds - 60_000),
        updatedAt: now,
      })
      .run();
    db.insert(registryContributions)
      .values({
        id: "rcon_cash",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: null,
        familyId: "fam_gifts",
        status: "succeeded",
        amountMinor: 12_500,
        currency: "AUD",
        message: "For the honeymoon",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(registryContributions)
      .values({
        id: "rcon_failed",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: null,
        familyId: "fam_gifts",
        status: "failed",
        amountMinor: 9_900,
        currency: "AUD",
        message: "Card declined here",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(registryItems)
      .values({
        id: "ritem_other",
        weddingId: OTHER_WEDDING_ID,
        title: "Someone Elses Kettle",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(registryClaims)
      .values({
        id: "rclaim_other",
        weddingId: OTHER_WEDDING_ID,
        itemId: "ritem_other",
        familyId: "fam_other",
        quantity: 1,
        status: "reserved",
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    const res = await get(app, path);
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-member (neither owner nor co-host)", async () => {
    const { app } = buildApp();
    const res = await get(app, path, OTHER_OWNER);
    expect(res.status).toBe(403);
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await get(app, "/api/organiser/weddings/wed_nope/gifts.csv", BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });

  it("serves a CSV download for the owner with the right headers", async () => {
    const { db, app } = buildApp();
    seedGifts(db);
    const res = await get(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const disposition = res.headers.get("content-disposition") ?? "";
    expect(disposition).toContain("attachment");
    expect(disposition).toContain("cire-gifts-cire-wedding.csv");
    expect(res.headers.get("cache-control")).toContain("no-store");

    const body = await res.text();
    const header = body.split("\r\n")[0]!;
    expect(header).toContain("Kind");
    expect(header).toContain("Amount In Your Currency");
    expect(header).not.toContain("Household Code");
    expect(body).not.toContain("GIFT-AAA-0001");

    const lines = body.split("\r\n");
    expect(lines[1]).toContain("Cash gift");
    expect(lines[1]).toContain("125.00");
    expect(lines[1]).toContain("For the honeymoon");
    expect(lines[2]).toContain("Gift list");
    expect(lines[2]).toContain("Copper Pan");
    expect(lines[2]).toContain("Auntie Ros");

    expect(body).not.toContain("Card declined here");
    expect(body).not.toContain("Someone Elses Kettle");
  });

  it("exports the couple's gifts for a wedding below Gold", async () => {
    const { db, app } = buildApp();
    seedGifts(db);
    const [wedding] = db
      .select({ tier: weddings.tier })
      .from(weddings)
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .all();
    expect(wedding!.tier).toBe("ivory");

    const res = await get(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("Copper Pan");
    expect(body).toContain("For the honeymoon");
  });

  it("answers a failed read with a plain 500, never part of a file", async () => {
    const { db, app } = buildApp();
    seedGifts(db);
    db.$client.exec("DROP TABLE registry_contributions");
    const res = await get(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
    expect(res.headers.get("content-disposition")).toBeNull();
  });

  it("serves the CSV to an organiser session cookie", async () => {
    const { db, app } = buildApp();
    const token = await seedOrganiserSession(db, BOOTSTRAP_OWNER);
    const res = await appRequest(app, path, { headers: { cookie: `cire_org_session=${token}` } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain(
      'filename="cire-gifts-cire-wedding.csv"',
    );
  });

  it("refuses a session cookie that names no live session", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, path, {
      headers: { cookie: "cire_org_session=not-a-live-session-token" },
    });
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
  });

  it("refuses a bearer token that does not verify", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, path, { headers: { authorization: "Bearer not-a-jwt" } });
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
  });

  it("serves a header-only CSV when the couple have had no gifts", async () => {
    const { app } = buildApp();
    const res = await get(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(
      "Kind,Item,Household,Given As,Quantity,Status,Note,Amount,Currency," +
        "Amount In Your Currency,Your Currency,Exchange Rate,Thanked At,Received At",
    );
  });

  it("refuses an editor co-host with 403 forbidden: exports are owners' only", async () => {
    const { db, app } = buildApp();
    seedCohost(db);
    const res = await get(app, path, COHOST);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden" });
  });

  it("refuses a viewer co-host with 403 forbidden too", async () => {
    const { db, app } = buildApp();
    db.insert(weddingHosts)
      .values({
        id: "whost_giftscsv_viewer",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_viewer_giftscsv",
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "viewer",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const res = await get(app, path, "usr_viewer_giftscsv");
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden" });
  });
});

describe("the budget and checklist exports for a wedding below Gold", () => {
  const COHOST = "usr_cohost_planning";
  const VIEWER = "usr_viewer_planning";
  const base = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;

  function seedSeat(db: Db, osnProfileId: string, role: "editor" | "viewer") {
    db.insert(weddingHosts)
      .values({
        id: `whost_${osnProfileId}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role,
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }

  function seedPlanning(db: Db) {
    const now = Temporal.Now.instant();
    db.insert(budgetItems)
      .values([
        {
          id: "bit_hall",
          weddingId: BOOTSTRAP_WEDDING_ID,
          category: "venue",
          name: "Town hall",
          quotedMinor: 450_000,
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "bit_flowers",
          weddingId: BOOTSTRAP_WEDDING_ID,
          category: "florals",
          name: "Peonies",
          estimateMinor: 80_000,
          notes: "=ask the florist",
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "bit_other",
          weddingId: OTHER_WEDDING_ID,
          category: "venue",
          name: "Someone elses barn",
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    db.insert(payments)
      .values({
        id: "pay_hall",
        budgetItemId: "bit_hall",
        label: "Deposit",
        amountMinor: 100_000,
        dueAt: "2026-12-01",
        createdAt: now,
      })
      .run();
    db.insert(tasks)
      .values([
        {
          id: "tsk_rings",
          weddingId: BOOTSTRAP_WEDDING_ID,
          title: "Choose rings",
          timeframeBucket: "6m",
          sortOrder: 0,
          createdAt: now,
        },
        {
          id: "tsk_venue",
          weddingId: BOOTSTRAP_WEDDING_ID,
          title: "Book the venue",
          timeframeBucket: "12m",
          status: "done",
          sortOrder: 0,
          createdAt: now,
          completedAt: now,
        },
        {
          id: "tsk_other",
          weddingId: OTHER_WEDDING_ID,
          title: "Someone elses task",
          timeframeBucket: "6m",
          sortOrder: 0,
          createdAt: now,
        },
      ])
      .run();
  }

  function tierOf(db: TestDb): string {
    const [wedding] = db
      .select({ tier: weddings.tier })
      .from(weddings)
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .all();
    return wedding!.tier;
  }

  it("hands an Ivory owner their budget lines and payments, which the module refuses", async () => {
    const { db, app } = buildApp();
    seedPlanning(db);
    expect(tierOf(db)).toBe("ivory");

    const locked = await get(app, `${base}/budget`, BOOTSTRAP_OWNER);
    expect(locked.status).toBe(402);

    const res = await get(app, `${base}/budget.csv`, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain(
      'attachment; filename="cire-budget-cire-wedding.csv"',
    );
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect((await res.text()).split("\r\n")).toEqual([
      "Kind,Category,Item,Vendor,Estimate,Quoted,Actual,Price Per Guest,Guests,Payment,Amount,Due,Paid At,Currency,Notes",
      "Budget line,Venue,Town hall,,,4500.00,,,,,,,,AUD,",
      "Payment,Venue,Town hall,,,,,,,Deposit,1000.00,2026-12-01,,AUD,",
      "Budget line,Florals,Peonies,,800.00,,,,,,,,,AUD,'=ask the florist",
    ]);
  });

  it("hands an Ivory owner their tasks, which the module refuses", async () => {
    const { db, app } = buildApp();
    seedPlanning(db);
    expect(tierOf(db)).toBe("ivory");

    const locked = await get(app, `${base}/tasks`, BOOTSTRAP_OWNER);
    expect(locked.status).toBe(402);

    const res = await get(app, `${base}/tasks.csv`, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain(
      'attachment; filename="cire-tasks-cire-wedding.csv"',
    );
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = await res.text();
    const [header, first, second, ...rest] = body.split("\r\n");
    expect(header).toBe("Timeframe,Task,Status,Due,Completed At,Notes");
    expect(first).toStartWith("12+ months out,Book the venue,Done,,20");
    expect(second).toBe("6 months out,Choose rings,Open,,,");
    expect(rest).toEqual([]);
    expect(body).not.toContain("Someone elses task");
  });

  it("tells an Ivory owner how many rows each file holds", async () => {
    const { db, app } = buildApp();
    seedPlanning(db);
    const res = await get(app, `${base}/module-rows`, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await jsonBody(res)).toEqual({ budgetLines: 2, tasks: 2, gifts: 0, seats: 0 });
  });

  it("counts the gifts gifts.csv would print, and not a payment that failed", async () => {
    const { db, app } = buildApp();
    const now = Temporal.Now.instant();
    db.insert(families)
      .values({
        id: "fam_rows",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "ROWS-AAA-0001",
        familyName: "Rows",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(registryItems)
      .values({
        id: "ritem_rows",
        weddingId: BOOTSTRAP_WEDDING_ID,
        title: "Teapot",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(registryClaims)
      .values({
        id: "rclaim_rows",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: "ritem_rows",
        familyId: "fam_rows",
        quantity: 1,
        status: "purchased",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    for (const [id, status] of [
      ["rcon_rows_ok", "succeeded"],
      ["rcon_rows_failed", "failed"],
    ] as const) {
      db.insert(registryContributions)
        .values({
          id,
          weddingId: BOOTSTRAP_WEDDING_ID,
          familyId: "fam_rows",
          status,
          amountMinor: 5_000,
          currency: "AUD",
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    const res = await get(app, `${base}/module-rows`, BOOTSTRAP_OWNER);
    expect(await jsonBody(res)).toEqual({ budgetLines: 0, tasks: 0, gifts: 2, seats: 0 });
    const file = await get(app, `${base}/gifts.csv`, BOOTSTRAP_OWNER);
    expect((await file.text()).split("\r\n").slice(1)).toHaveLength(2);
  });

  it("still serves the files once the wedding is on Gold", async () => {
    const { db, app } = buildApp();
    seedPlanning(db);
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    const budget = await get(app, `${base}/budget.csv`, BOOTSTRAP_OWNER);
    expect(budget.status).toBe(200);
    expect(await budget.text()).toContain("Town hall");
  });

  it("serves header-only files and zero counts to a wedding that never used either", async () => {
    const { app } = buildApp();
    const budget = await get(app, `${base}/budget.csv`, BOOTSTRAP_OWNER);
    expect(await budget.text()).toBe(
      "Kind,Category,Item,Vendor,Estimate,Quoted,Actual,Price Per Guest,Guests,Payment,Amount,Due,Paid At,Currency,Notes",
    );
    const checklist = await get(app, `${base}/tasks.csv`, BOOTSTRAP_OWNER);
    expect(await checklist.text()).toBe("Timeframe,Task,Status,Due,Completed At,Notes");
    const counts = await get(app, `${base}/module-rows`, BOOTSTRAP_OWNER);
    expect(await jsonBody(counts)).toEqual({ budgetLines: 0, tasks: 0, gifts: 0, seats: 0 });
  });

  for (const route of ["/budget.csv", "/tasks.csv", "/module-rows"] as const) {
    it(`${route}: 401 without a token`, async () => {
      const { app } = buildApp();
      const res = await get(app, `${base}${route}`);
      expect(res.status).toBe(401);
    });

    it(`${route}: 403 for a non-member`, async () => {
      const { app } = buildApp();
      const res = await get(app, `${base}${route}`, OTHER_OWNER);
      expect(res.status).toBe(403);
    });

    it(`${route}: 404 for an unknown wedding`, async () => {
      const { app } = buildApp();
      const res = await get(app, `/api/organiser/weddings/wed_nope${route}`, BOOTSTRAP_OWNER);
      expect(res.status).toBe(404);
    });

    it(`${route}: 403 forbidden for an editor and a viewer co-host`, async () => {
      const { db, app } = buildApp();
      seedPlanning(db);
      seedSeat(db, COHOST, "editor");
      seedSeat(db, VIEWER, "viewer");
      for (const caller of [COHOST, VIEWER]) {
        const res = await get(app, `${base}${route}`, caller);
        expect(res.status).toBe(403);
        expect(await jsonBody(res)).toEqual({ error: "forbidden" });
      }
    });
  }

  it("answers a failed budget read with a plain 500, never part of a file", async () => {
    const { db, app } = buildApp();
    seedPlanning(db);
    db.$client.exec("DROP TABLE payments");
    const res = await get(app, `${base}/budget.csv`, BOOTSTRAP_OWNER);
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
    expect(res.headers.get("content-disposition")).toBeNull();
  });

  it("answers a failed task read with a plain 500, never part of a file", async () => {
    const { db, app } = buildApp();
    seedPlanning(db);
    db.$client.exec("DROP TABLE tasks");
    const res = await get(app, `${base}/tasks.csv`, BOOTSTRAP_OWNER);
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
    expect(res.headers.get("content-disposition")).toBeNull();
  });

  for (const route of ["/budget.csv", "/tasks.csv", "/module-rows"] as const) {
    it(`${route}: takes the organiser session cookie, and refuses bad credentials`, async () => {
      const { db, app } = buildApp();
      const token = await seedOrganiserSession(db, BOOTSTRAP_OWNER);
      const live = await appRequest(app, `${base}${route}`, {
        headers: { cookie: `cire_org_session=${token}` },
      });
      expect(live.status).toBe(200);

      const dead = await appRequest(app, `${base}${route}`, {
        headers: { cookie: "cire_org_session=not-a-live-session-token" },
      });
      expect(dead.status).toBe(401);
      expect(await jsonBody(dead)).toEqual({ error: "unauthorised" });

      const forged = await appRequest(app, `${base}${route}`, {
        headers: { authorization: "Bearer not-a-jwt" },
      });
      expect(forged.status).toBe(401);
      expect(await jsonBody(forged)).toEqual({ error: "unauthorised" });
    });
  }

  it("costs budget.csv two wedding reads, and module-rows two statements", async () => {
    const { db, app } = buildApp();
    seedPlanning(db);

    const budgetStatements = recordStatements(db);
    expect((await get(app, `${base}/budget.csv`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect(budgetStatements.filter((s) => /\bfrom "weddings"/.test(s.sql))).toHaveLength(2);

    const { db: countDb, app: countApp } = buildApp();
    const countStatements = recordStatements(countDb);
    expect((await get(countApp, `${base}/module-rows`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect(countStatements).toHaveLength(2);
    expect(countStatements.filter((s) => /\bcount\(/.test(s.sql))).toHaveLength(1);
  });

  it("answers a failed count with a plain 500", async () => {
    const { db, app } = buildApp();
    db.$client.exec("DROP TABLE tasks");
    const res = await get(app, `${base}/module-rows`, BOOTSTRAP_OWNER);
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
  });
});

describe("GET /api/organiser/weddings/:weddingId/rsvps (read-only JSON view)", () => {
  const COHOST = "usr_cohost_view";
  const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/rsvps`;

  function seedCohost(db: TestDb) {
    db.insert(weddingHosts)
      .values({
        id: "whost_view",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: COHOST,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "host",
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }

  function seedOneRsvp(db: TestDb) {
    const guest = db.select({ id: guests.id }).from(guests).all()[0]!;
    const link = db
      .select({ eventId: guestEvents.eventId })
      .from(guestEvents)
      .where(eq(guestEvents.guestId, guest.id))
      .all()[0]!;
    db.insert(rsvps)
      .values({
        id: "rsvp_view",
        guestId: guest.id,
        eventId: link.eventId,
        status: "attending",
        dietary: "Nut allergy",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    return { guestId: guest.id, eventId: link.eventId };
  }

  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    const res = await get(app, path);
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-member", async () => {
    const { app } = buildApp();
    const res = await get(app, path, OTHER_OWNER);
    expect(res.status).toBe(403);
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await get(app, "/api/organiser/weddings/wed_nope/rsvps", BOOTSTRAP_OWNER);
    expect(res.status).toBe(404);
  });

  it("returns the grouped RSVP view for the owner, no-store", async () => {
    const { db, app } = buildApp();
    const planted = seedOneRsvp(db);
    const res = await get(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as {
      events: {
        id: string;
        attending: number;
        responded: number;
        guests: { guestId: string; status: string; dietary: string }[];
      }[];
    };
    const event = body.events.find((e) => e.id === planted.eventId)!;
    expect(event.attending).toBe(1);
    expect(event.responded).toBe(1);
    const row = event.guests.find((g) => g.guestId === planted.guestId)!;
    expect(row.status).toBe("attending");
    expect(row.dietary).toBe("Nut allergy");
  });

  it("serves the view for a co-host too (weddingMember gate)", async () => {
    const { db, app } = buildApp();
    seedCohost(db);
    const res = await get(app, path, COHOST);
    expect(res.status).toBe(200);
  });

  it("carries a plus-one's link and their inviter's name over HTTP", async () => {
    const { db, app } = buildApp();
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const res = await get(app, path, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      events: {
        unresponded: { guestId: string; plusOneOf: string | null; plusOneOfName: string | null }[];
      }[];
    };
    const entries = body.events.flatMap((e) => e.unresponded);
    const sam = entries.find((g) => g.guestId === samId);
    expect(sam).toMatchObject({ plusOneOf: bo.id, plusOneOfName: "Bo Sampleton" });
    expect(entries.find((g) => g.guestId === bo.id)).toMatchObject({
      plusOneOf: null,
      plusOneOfName: null,
    });
  });
});

describe("GET /api/organiser/weddings/:weddingId/export/{events,guests}.csv", () => {
  const COHOST = "usr_cohost_stateexport";
  const eventsPath = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/export/events.csv`;
  const guestsPath = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/export/guests.csv`;

  function seedCohost(db: TestDb) {
    db.insert(weddingHosts)
      .values({
        id: "whost_stateexport",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: COHOST,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "host",
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }

  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    expect((await get(app, eventsPath)).status).toBe(401);
    expect((await get(app, guestsPath)).status).toBe(401);
  });

  it("returns 403 for a non-member (neither owner nor co-host)", async () => {
    const { app } = buildApp();
    expect((await get(app, eventsPath, OTHER_OWNER)).status).toBe(403);
    expect((await get(app, guestsPath, OTHER_OWNER)).status).toBe(403);
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await get(
      app,
      "/api/organiser/weddings/wed_nope/export/events.csv",
      BOOTSTRAP_OWNER,
    );
    expect(res.status).toBe(404);
  });

  it("serves the events sheet in the import schema with the download contract", async () => {
    const { app } = buildApp();
    const res = await get(app, eventsPath, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const disposition = res.headers.get("content-disposition") ?? "";
    expect(disposition).toContain("attachment");
    expect(disposition).toContain("cire-export-events-cire-wedding.csv");
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = await res.text();
    expect(body.split("\r\n")[0]).toBe(
      "Event Name,Start,Timezone,End,Location,Address,City,Country,Description,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL,Run of Show,Getting There,Children,Plus-Ones,Guest Policy Note",
    );
    expect(body).not.toContain("Other Party");
  });

  it("serves the guests sheet scoped to the wedding, without claim codes at import fidelity", async () => {
    const { db, app } = buildApp();
    const res = await get(app, guestsPath, BOOTSTRAP_OWNER);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("Ada");
    expect(body).not.toContain("Olive");
    const codes = db
      .select({ publicId: families.publicId })
      .from(families)
      .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
      .all();
    for (const c of codes) expect(body).not.toContain(c.publicId);
  });

  it("appends the snapshot columns under ?fidelity=full", async () => {
    const { app } = buildApp();
    const eventsRes = await get(app, `${eventsPath}?fidelity=full`, BOOTSTRAP_OWNER);
    expect((await eventsRes.text()).split("\r\n")[0]!.endsWith(",Event ID")).toBe(true);
    const guestsRes = await get(app, `${guestsPath}?fidelity=full`, BOOTSTRAP_OWNER);
    expect((await guestsRes.text()).split("\r\n")[0]!.endsWith(",Family Code,Guest ID")).toBe(true);
  });

  it("refuses an editor co-host both sheets with 403: exports are owners' only", async () => {
    const { db, app } = buildApp();
    seedCohost(db);
    expect((await get(app, eventsPath, COHOST)).status).toBe(403);
    expect((await get(app, guestsPath, COHOST)).status).toBe(403);
  });
});

describe("CSV export per-user rate limit", () => {
  it("429s once the per-user export limit is exceeded", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    seedOtherWedding(db);
    const app = createApp(db, {
      effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
      osnTestKey: auth.key,
      exportLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/rsvps.csv`;
    const first = await get(app, path, BOOTSTRAP_OWNER);
    expect(first.status).toBe(200);
    const second = await get(app, path, BOOTSTRAP_OWNER);
    expect(second.status).toBe(429);
  });

  for (const route of ["budget.csv", "tasks.csv", "module-rows"] as const) {
    it(`429s ${route} once the per-user export limit is spent`, async () => {
      const db = createDb(":memory:");
      seedDb(db);
      const app = createApp(db, {
        effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
        osnTestKey: auth.key,
        exportLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      });
      const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/${route}`;
      expect((await get(app, path, BOOTSTRAP_OWNER)).status).toBe(200);
      expect((await get(app, path, BOOTSTRAP_OWNER)).status).toBe(429);
    });
  }

  it("spends the same allowance on the row count as on the download it describes", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const app = createApp(db, {
      effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
      osnTestKey: auth.key,
      exportLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    const base = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;
    expect((await get(app, `${base}/module-rows`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect((await get(app, `${base}/budget.csv`, BOOTSTRAP_OWNER)).status).toBe(429);
  });

  it("does NOT limit a different user's exports (buckets are per-user)", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    seedOtherWedding(db);
    const app = createApp(db, {
      effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
      osnTestKey: auth.key,
      exportLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    const ownerPath = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/rsvps.csv`;
    const otherPath = `/api/organiser/weddings/${OTHER_WEDDING_ID}/rsvps.csv`;
    expect((await get(app, ownerPath, BOOTSTRAP_OWNER)).status).toBe(200);
    expect((await get(app, ownerPath, BOOTSTRAP_OWNER)).status).toBe(429);
    expect((await get(app, otherPath, OTHER_OWNER)).status).toBe(200);
  });
});

describe("the dashboard's RSVP read and its own per-user limit", () => {
  const base = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;

  function limitedApp(limits: { exportMax: number; rsvpsMax: number }) {
    const db = createDb(":memory:");
    seedDb(db);
    seedOtherWedding(db);
    return createApp(db, {
      effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
      osnTestKey: auth.key,
      exportLimiter: createRateLimiter({ maxRequests: limits.exportMax, windowMs: 60_000 }),
      rsvpsReadLimiter: createRateLimiter({ maxRequests: limits.rsvpsMax, windowMs: 60_000 }),
    });
  }

  it("429s /rsvps once its own allowance is spent", async () => {
    const app = limitedApp({ exportMax: 1_000, rsvpsMax: 2 });
    expect((await get(app, `${base}/rsvps`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect((await get(app, `${base}/rsvps`, BOOTSTRAP_OWNER)).status).toBe(200);
    const refused = await get(app, `${base}/rsvps`, BOOTSTRAP_OWNER);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect(await jsonBody(refused)).toEqual({ error: "Too many requests" });
  });

  it("spends none of the export allowance on /rsvps", async () => {
    const app = limitedApp({ exportMax: 1, rsvpsMax: 1_000 });
    for (let i = 0; i < 3; i++) {
      expect((await get(app, `${base}/rsvps`, BOOTSTRAP_OWNER)).status).toBe(200);
    }
    expect((await get(app, `${base}/rsvps.csv`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect((await get(app, `${base}/rsvps.csv`, BOOTSTRAP_OWNER)).status).toBe(429);
  });

  it("keeps reading /rsvps once the export allowance is spent", async () => {
    const app = limitedApp({ exportMax: 1, rsvpsMax: 1_000 });
    expect((await get(app, `${base}/module-rows`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect((await get(app, `${base}/budget.csv`, BOOTSTRAP_OWNER)).status).toBe(429);
    expect((await get(app, `${base}/rsvps`, BOOTSTRAP_OWNER)).status).toBe(200);
  });

  it("gives each caller one allowance across weddings, not one per wedding", async () => {
    const cohost = "usr_rsvps_cohost";
    const secondWedding = "wed_rsvps_second";
    const db = createDb(":memory:");
    seedDb(db);
    insertWedding(db, {
      id: secondWedding,
      slug: "rsvps-second",
      displayName: "RSVPs Second",
      owners: [BOOTSTRAP_OWNER],
    });
    db.insert(weddingHosts)
      .values({
        id: "whost_rsvps_cohost",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: cohost,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "host",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const app = createApp(db, {
      effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
      osnTestKey: auth.key,
      rsvpsReadLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    expect((await get(app, `${base}/rsvps`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect((await get(app, `${base}/rsvps`, BOOTSTRAP_OWNER)).status).toBe(429);
    expect((await get(app, `${base}/rsvps`, cohost)).status).toBe(200);
    const second = `/api/organiser/weddings/${secondWedding}/rsvps`;
    expect((await get(app, second, BOOTSTRAP_OWNER)).status).toBe(429);
  });

  it("admits sixty reads a minute by default", async () => {
    const owner = "usr_rsvps_default_limit";
    const weddingId = "wed_rsvps_default_limit";
    const db = createDb(":memory:");
    seedDb(db);
    insertWedding(db, {
      id: weddingId,
      slug: "rsvps-default-limit",
      displayName: "RSVPs Default Limit",
      owners: [owner],
    });
    const app = createApp(db, {
      effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
      osnTestKey: auth.key,
    });
    const path = `/api/organiser/weddings/${weddingId}/rsvps`;
    for (let i = 0; i < 60; i++) expect((await get(app, path, owner)).status).toBe(200);
    expect((await get(app, path, owner)).status).toBe(429);
  });
});

describe("the gift export's own per-user limit", () => {
  const base = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;

  function limitedApp(limits: { exportMax: number; giftMax: number }) {
    const db = createDb(":memory:");
    seedDb(db);
    seedOtherWedding(db);
    const app = createApp(db, {
      effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
      osnTestKey: auth.key,
      exportLimiter: createRateLimiter({ maxRequests: limits.exportMax, windowMs: 60_000 }),
      giftExportLimiter: createRateLimiter({ maxRequests: limits.giftMax, windowMs: 60_000 }),
    });
    return app;
  }

  it("counts each gift download against the shared export allowance too", async () => {
    const app = limitedApp({ exportMax: 1, giftMax: 5 });
    expect((await get(app, `${base}/guests.csv`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect((await get(app, `${base}/gifts.csv`, BOOTSTRAP_OWNER)).status).toBe(429);
  });

  it("spends nothing from the shared allowance on a gift download it refuses", async () => {
    const app = limitedApp({ exportMax: 2, giftMax: 1 });
    expect((await get(app, `${base}/gifts.csv`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect((await get(app, `${base}/gifts.csv`, BOOTSTRAP_OWNER)).status).toBe(429);
    expect((await get(app, `${base}/guests.csv`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect((await get(app, `${base}/guests.csv`, BOOTSTRAP_OWNER)).status).toBe(429);
  });

  it("429s the gift export once its own allowance is spent", async () => {
    const app = limitedApp({ exportMax: 1_000, giftMax: 2 });
    expect((await get(app, `${base}/gifts.csv`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect((await get(app, `${base}/gifts.csv`, BOOTSTRAP_OWNER)).status).toBe(200);
    const refused = await get(app, `${base}/gifts.csv`, BOOTSTRAP_OWNER);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect(refused.headers.get("content-disposition")).toBeNull();
    expect(await jsonBody(refused)).toEqual({ error: "Too many requests" });
  });

  it("keys the allowance on the caller, not the address", async () => {
    const app = limitedApp({ exportMax: 1_000, giftMax: 1 });
    expect((await get(app, `${base}/gifts.csv`, BOOTSTRAP_OWNER)).status).toBe(200);
    expect((await get(app, `${base}/gifts.csv`, BOOTSTRAP_OWNER)).status).toBe(429);
    const other = `/api/organiser/weddings/${OTHER_WEDDING_ID}/gifts.csv`;
    expect((await get(app, other, OTHER_OWNER)).status).toBe(200);
  });

  it("admits three gift exports a minute by default", async () => {
    const owner = "usr_gift_default_limit";
    const weddingId = "wed_gift_default_limit";
    const db = createDb(":memory:");
    seedDb(db);
    insertWedding(db, {
      id: weddingId,
      slug: "gift-default-limit",
      displayName: "Gift Default Limit",
      owners: [owner],
    });
    const app = createApp(db, {
      effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
      osnTestKey: auth.key,
    });
    const path = `/api/organiser/weddings/${weddingId}/gifts.csv`;
    for (let i = 0; i < 3; i++) expect((await get(app, path, owner)).status).toBe(200);
    expect((await get(app, path, owner)).status).toBe(429);
  });
});

describe("the wedding exports when the app has no Effect handle", () => {
  it.each([
    "rsvps.csv",
    "guests.csv",
    "events.csv",
    "gifts.csv",
    "seating.csv",
    "rsvp-answers.csv",
    "catering.csv",
    "catering-totals.csv",
    "rsvps",
  ])("%s answers 500 and logs the failed export", async (exportName) => {
    const { app } = buildApp({ withoutEffect: true });
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await get(
        app,
        `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/${exportName}`,
        BOOTSTRAP_OWNER,
      );
    });
    expect(res!.status).toBe(500);
    expect(res!.headers.get("content-disposition")).toBeNull();
    expect(logs).toContain("csv export failed");
    expect(logs).toContain(`"export":"${exportName}"`);
    expect(logs).not.toContain("unhandled request error");
  });
});
