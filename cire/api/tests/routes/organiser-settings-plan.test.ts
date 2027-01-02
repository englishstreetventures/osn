import { beforeAll, describe, expect, it } from "bun:test";

import { families, guests, weddingHosts, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import type { Tier } from "../../src/services/tiers";
import { appRequest, failStatements, recordStatements, setTier } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { seedPlusOne } from "../test-helpers/plus-one";
import { storedBeforeGuard } from "../test-helpers/stored-before-guard";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_owner";
const CO_HOST = "usr_cohost";
const VIEWER = "usr_viewer";
const STRANGER = "usr_stranger";

const W = "wed_plan";
const OTHER = "wed_other";
const settingsOf = (weddingId: string, query = "") =>
  `/api/organiser/weddings/${weddingId}/settings${query}`;
const PLAN_PATH = settingsOf(W, "?include=plan");
const LIMITS = {
  ivory: { guests: 100, people: 6 },
  gold: { guests: 500, people: 15 },
  crimson: { guests: 1000, people: 40 },
};

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

type App = ReturnType<typeof createApp>;

async function req(
  app: App,
  method: string,
  path: string,
  profileId?: string,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return appRequest(app, path, {
    method,
    headers,
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}

function addHousehold(
  db: TestDb,
  id: string,
  weddingId: string,
  size: number,
  kind?: "host",
): void {
  const now = Temporal.Now.instant();
  db.insert(families)
    .values({
      id,
      weddingId,
      publicId: `CODE-${id}`,
      familyName: id,
      ...(kind && { kind }),
      createdAt: now,
      updatedAt: now,
    })
    .run();
  for (let i = 0; i < size; i++) {
    db.insert(guests)
      .values({
        id: `${id}_${i}`,
        familyId: id,
        firstName: `Guest ${i}`,
        sortOrder: i,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
}

function addSeats(
  db: TestDb,
  weddingId: string,
  role: "editor" | "viewer" | "helper",
  profiles: readonly string[],
): void {
  for (const profile of profiles) {
    db.insert(weddingHosts)
      .values({
        id: `whost_${weddingId}_${profile}`,
        weddingId,
        osnProfileId: profile,
        addedByOsnProfileId: OWNER,
        role,
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }
}

function buildPlanApp() {
  const db = createDb(":memory:");
  seedDb(db);
  insertWedding(db, {
    id: OTHER,
    slug: "other-wedding",
    displayName: "Other Wedding",
    owners: ["usr_bob"],
  });
  insertWedding(db, {
    id: W,
    slug: "plan-wedding",
    displayName: "Plan Wedding",
    owners: [OWNER, "usr_owner_2", "usr_owner_3"],
  });
  addSeats(db, W, "editor", [CO_HOST]);
  addSeats(db, W, "viewer", [VIEWER]);
  addHousehold(db, "fam_plan", W, 2);
  addHousehold(db, "fam_plan_host", W, 1, "host");
  seedPlusOne(db, "fam_plan_0", { firstName: "Plus" });
  return { app: createApp(db, { osnTestKey: auth.key }), db };
}

const planOf = async (app: App, profile: string) => {
  const res = await req(app, "GET", PLAN_PATH, profile);
  expect(res.status).toBe(200);
  return ((await res.json()) as { plan: unknown }).plan;
};

describe("GET …/settings?include=plan", () => {
  it("refuses no token, a stranger, a helper and an unknown wedding", async () => {
    const { app, db } = buildPlanApp();
    addSeats(db, W, "helper", ["usr_helper"]);
    expect((await req(app, "GET", PLAN_PATH)).status).toBe(401);
    expect((await req(app, "GET", PLAN_PATH, STRANGER)).status).toBe(403);
    expect((await req(app, "GET", PLAN_PATH, "usr_helper")).status).toBe(403);
    const missing = settingsOf("wed_missing", "?include=plan");
    expect((await req(app, "GET", missing, OWNER)).status).toBe(404);
  });

  it("answers an owner, an editor and a viewer the same plan beside the profile", async () => {
    const { app } = buildPlanApp();
    for (const profile of [OWNER, CO_HOST, VIEWER]) {
      const res = await req(app, "GET", PLAN_PATH, profile);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        wedding: {
          id: W,
          slug: "plan-wedding",
          displayName: "Plan Wedding",
          country: null,
          weddingMonth: null,
          guestCountEstimate: null,
          currency: "AUD",
          budgetTotalMinor: null,
          rsvpDeadline: null,
          rsvpDeadlineTimezone: null,
          codeStyle: "secure",
        },
        plan: { tier: "ivory", guests: 3, people: 3, limits: LIMITS },
      });
    }
  });

  it("answers a live session cookie, and refuses a dead one", async () => {
    const { app, db } = buildPlanApp();
    const token = await seedOrganiserSession(db, OWNER);
    const get = (session: string) =>
      appRequest(app, PLAN_PATH, { headers: { cookie: `cire_org_session=${session}` } });
    const live = await get(token);
    expect(live.status).toBe(200);
    expect(await live.json()).toMatchObject({ plan: { tier: "ivory", guests: 3, people: 3 } });
    expect((await get("not-a-live-session-token")).status).toBe(401);
  });

  it("reads a stored tier it does not know as Ivory", async () => {
    const { app, db } = buildPlanApp();
    storedBeforeGuard(db.$client, "weddings_tier_values", () => setTier(db, W, "platinum" as Tier));
    expect(await planOf(app, OWNER)).toEqual({
      tier: "ivory",
      guests: 3,
      people: 3,
      limits: LIMITS,
    });
  });

  it("leaves another wedding's guests and seats out of both counts", async () => {
    const { app, db } = buildPlanApp();
    addHousehold(db, "fam_other", OTHER, 4);
    addSeats(db, OTHER, "editor", ["usr_a", "usr_b", "usr_c", "usr_d"]);
    expect(await planOf(app, OWNER)).toMatchObject({ guests: 3, people: 3 });
  });

  it("counts nobody on a wedding with one owner and no guests", async () => {
    const { app } = buildPlanApp();
    const res = await req(app, "GET", settingsOf(OTHER, "?include=plan"), "usr_bob");
    expect(await res.json()).toMatchObject({ plan: { guests: 0, people: 0 } });
  });

  it.each<Tier>(["ivory", "gold", "crimson"])(
    "answers every tier's limits, and the wedding's tier, on %s",
    async (tier) => {
      const { app, db } = buildPlanApp();
      setTier(db, W, tier);
      expect(await planOf(app, OWNER)).toEqual({ tier, guests: 3, people: 3, limits: LIMITS });
    },
  );

  it("answers the true counts of a wedding over both limits", async () => {
    const { app, db } = buildPlanApp();
    addHousehold(db, "fam_many", W, 120);
    addSeats(db, W, "editor", ["usr_a", "usr_b", "usr_c", "usr_d", "usr_e"]);
    expect(await planOf(app, OWNER)).toMatchObject({ tier: "ivory", guests: 123, people: 8 });
  });

  it("reads the profile and the counts in one statement, and counts only when asked", async () => {
    const { app, db } = buildPlanApp();
    const seen = recordStatements(db);
    await planOf(app, OWNER);
    expect(seen.map(({ sql }) => sql.includes('"guests"'))).toEqual([false, true]);
    for (const query of ["", "?include=everything"]) {
      seen.length = 0;
      const res = await req(app, "GET", settingsOf(W, query), OWNER);
      expect(Object.keys((await res.json()) as object)).toEqual(["wedding"]);
      expect(seen).toHaveLength(2);
      expect(seen.filter(({ sql }) => sql.includes('"guests"'))).toEqual([]);
    }
  });

  it("answers a plain 500 when the read fails, and logs which wedding", async () => {
    const { app, db } = buildPlanApp();
    failStatements(db, (sql) => sql.includes('"guests"'));
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await req(app, "GET", PLAN_PATH, OWNER);
    });
    expect(res?.status).toBe(500);
    expect((await res?.json()) as unknown).toEqual({ error: "Internal error" });
    expect(logs).toContain("settings read failed");
    expect(logs).toContain(W);
  });
});

describe("a settings request that fails", () => {
  it.each([
    ["the plan", "GET", "?include=plan", "settings read failed", '"read":"plan"'],
    ["the profile", "GET", "", "settings read failed", '"read":"profile"'],
    ["a save", "PUT", "", "settings save failed", `{"weddingId":"${W}"}`],
  ])("logs which one failed, and which wedding: %s", async (_what, method, query, line, field) => {
    const { app, db } = buildPlanApp();
    failStatements(db, (sql) => /^select .*"budget_total_minor"/i.test(sql));
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      const body = method === "PUT" ? { displayName: "Renamed" } : undefined;
      res = await req(app, method, settingsOf(W, query), OWNER, body);
    });
    expect(res?.status).toBe(500);
    expect((await res?.json()) as unknown).toEqual({ error: "Internal error" });
    expect(logs.split(line)).toHaveLength(2);
    expect(logs).toContain(field);
    expect(logs).toContain(`"weddingId":"${W}"`);
  });
});

describe("the code style in the settings", () => {
  it("answers the code style the wedding holds, on the read and on a save", async () => {
    const { app, db } = buildPlanApp();
    db.update(weddings).set({ codeStyle: "simple" }).where(eq(weddings.id, W)).run();
    const read = await req(app, "GET", settingsOf(W), OWNER);
    const saved = await req(app, "PUT", settingsOf(W), OWNER, { displayName: "Renamed" });
    for (const res of [read, saved]) {
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ wedding: { codeStyle: "simple" } });
    }
  });
});
