import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, weddingHosts, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, DEV_OWNER_PROFILE_ID, seedDb } from "../../src/db/setup";
import { ONBOARDING_STEPS } from "../../src/schemas/onboarding";
import type { OnboardingStep } from "../../src/schemas/onboarding";
import { appRequest, beforeStatement, failStatements, jsonBody } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";
import { insertWedding } from "../test-helpers/wedding";

const WID = BOOTSTRAP_WEDDING_ID;
const OWNER = DEV_OWNER_PROFILE_ID;
const STRANGER = "usr_stranger";
const LAST_EDITOR = "usr_last_editor";
const LONG_AGO = Temporal.Instant.from("2026-01-02T03:04:05Z");
const METRIC = "cire.onboarding.state_saved";
const ONBOARDING_WRITE = /^update "weddings" set "onboarding_/;

const pathOf = (weddingId: string) => `/api/organiser/weddings/${weddingId}/onboarding`;

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function buildApp(state: { step?: OnboardingStep; completedAt?: Temporal.Instant } = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  for (const role of ["editor", "viewer", "helper"] as const) {
    db.insert(weddingHosts)
      .values({
        id: `whost_${role}`,
        weddingId: WID,
        osnProfileId: `usr_${role}`,
        addedByOsnProfileId: OWNER,
        role,
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }
  db.update(weddings)
    .set({
      updatedAt: LONG_AGO,
      updatedByOsnProfileId: LAST_EDITOR,
      onboardingStep: state.step ?? null,
      onboardingCompletedAt: state.completedAt ?? null,
    })
    .where(eq(weddings.id, WID))
    .run();
  const app = createApp(db, { osnTestKey: auth.key });
  const row = () => db.select().from(weddings).where(eq(weddings.id, WID)).get()!;
  return { app, db, row };
}
type App = ReturnType<typeof buildApp>["app"];

async function save(
  app: App,
  body: unknown,
  { as = OWNER, weddingId = WID }: { as?: string; weddingId?: string } = {},
): Promise<Response> {
  return appRequest(app, pathOf(weddingId), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${await auth.sign(as)}`,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const saveWith = (app: App, credentials: Record<string, string>): Promise<Response> =>
  appRequest(app, pathOf(WID), {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...credentials },
    body: JSON.stringify({ step: "month" }),
  });

async function expectSaved(app: App, body: unknown, setup: { step: OnboardingStep } | null) {
  const res = await save(app, body);
  expect(res.status).toBe(200);
  expect(await jsonBody(res)).toEqual({ setup });
}

describe("PUT …/onboarding with a step", () => {
  it("moves forward and never back, and writes the step alone", async () => {
    const { app, row } = buildApp({ step: "partner" });
    const before = row();

    await expectSaved(app, { step: "month" }, { step: "month" });
    expect(row()).toEqual({ ...before, onboardingStep: "month" });

    await expectSaved(app, { step: "partner" }, { step: "month" });
    expect(row()).toEqual({ ...before, onboardingStep: "month" });
  });

  it("answers the same step again and leaves the row as it was", async () => {
    const { app, row } = buildApp({ step: "month" });
    const before = row();
    await expectSaved(app, { step: "month" }, { step: "month" });
    await expectSaved(app, { step: "month" }, { step: "month" });
    expect(row()).toEqual(before);
  });

  it("walks every step there is, in the order the pages come, and the database takes each", async () => {
    const { app, row } = buildApp({ step: ONBOARDING_STEPS[0] });
    const answered: unknown[] = [];
    const stored: unknown[] = [];
    for (const step of ONBOARDING_STEPS) {
      const res = await save(app, { step });
      expect(res.status, step).toBe(200);
      answered.push(await jsonBody(res));
      stored.push(row().onboardingStep);
    }
    expect(stored).toEqual(["partner", "country", "month", "size", "plan"]);
    expect(answered).toEqual(stored.map((step) => ({ setup: { step } })));
  });

  it("answers the further page when another owner's save lands first", async () => {
    const { app, db, row } = buildApp({ step: "partner" });
    beforeStatement(db, ONBOARDING_WRITE, () => {
      db.update(weddings).set({ onboardingStep: "size" }).where(eq(weddings.id, WID)).run();
    });
    await expectSaved(app, { step: "month" }, { step: "size" });
    expect(row().onboardingStep).toBe("size");
  });

  it("does not reopen a setup another owner finishes first", async () => {
    const { app, db, row } = buildApp({ step: "partner" });
    beforeStatement(db, ONBOARDING_WRITE, () => {
      db.update(weddings)
        .set({ onboardingCompletedAt: LONG_AGO })
        .where(eq(weddings.id, WID))
        .run();
    });
    await expectSaved(app, { step: "month" }, null);
    expect(row()).toMatchObject({ onboardingStep: "partner" });
    expect(row()?.onboardingCompletedAt).toEqual(LONG_AGO);
  });
});

describe("PUT …/onboarding with completed", () => {
  it("ends setup, writing the time alone, and a step sent afterwards does not reopen it", async () => {
    const { app, row } = buildApp({ step: "month" });
    const before = row();
    const startedS = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

    await expectSaved(app, { completed: true }, null);
    const finished = row();
    expect(finished).toEqual({ ...before, onboardingCompletedAt: expect.any(Temporal.Instant) });
    expect(finished.onboardingCompletedAt!.epochMilliseconds / 1000).toBeGreaterThanOrEqual(
      startedS,
    );
    expect(finished.onboardingCompletedAt!.epochMilliseconds).toBeLessThanOrEqual(
      Temporal.Now.instant().epochMilliseconds,
    );

    await expectSaved(app, { step: "plan" }, null);
    expect(row()).toEqual(finished);
  });

  it("keeps the first time when it is sent again", async () => {
    const { app, row } = buildApp({ step: "plan", completedAt: LONG_AGO });
    const before = row();
    await expectSaved(app, { completed: true }, null);
    expect(row()).toEqual(before);
  });
});

describe("PUT …/onboarding and other weddings", () => {
  it.each([
    [{ step: "plan" }, { step: "plan" }],
    [{ completed: true }, null],
  ] as const)(
    "saves %j to the wedding in the path alone, and answers from it",
    async (body, setup) => {
      const { app, db, row } = buildApp({ step: "partner" });
      insertWedding(db, {
        id: "wed_other",
        slug: "other-wedding",
        displayName: "Other",
        onboardingStep: "partner",
        owners: [OWNER],
      });
      const other = () => db.select().from(weddings).where(eq(weddings.id, "wed_other")).get()!;
      const before = { ours: row(), other: other() };

      await expectSaved(app, body, setup);
      expect(row()).not.toEqual(before.ours);
      expect(other()).toEqual(before.other);
    },
  );
});

describe("PUT …/onboarding on a wedding that was never in setup", () => {
  it.each([[{ step: "partner" }], [{ step: "plan" }], [{ completed: true }]])(
    "stays out of it when sent %j",
    async (body) => {
      const { app, row } = buildApp();
      const before = row();
      await expectSaved(app, body, null);
      expect(row()).toEqual(before);
    },
  );
});

describe("who may save setup state", () => {
  it.each(["usr_editor", "usr_viewer", "usr_helper", STRANGER])(
    "refuses %s with 403, writing nothing",
    async (as) => {
      const { app, row } = buildApp({ step: "partner" });
      const before = row();
      for (const body of [{ step: "month" }, { completed: true }]) {
        const res = await save(app, body, { as });
        expect(res.status).toBe(403);
        expect(await jsonBody(res)).toEqual({ error: "forbidden" });
      }
      expect(row()).toEqual(before);
    },
  );

  it("refuses a caller who is not an owner before it reads the body, whatever the body holds", async () => {
    const { app, row } = buildApp({ step: "partner" });
    const before = row();
    for (const body of ["step=month", { step: "later" }, "x".repeat(4096)]) {
      const res = await save(app, body, { as: "usr_editor" });
      expect(res.status).toBe(403);
      expect(await jsonBody(res)).toEqual({ error: "forbidden" });
    }
    expect(row()).toEqual(before);
  });

  it("saves through the session cookie the portal signs in with", async () => {
    const { app, db, row } = buildApp({ step: "partner" });
    const cookie = `cire_org_session=${await seedOrganiserSession(db, OWNER)}`;
    const res = await saveWith(app, { cookie });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ setup: { step: "month" } });
    expect(row().onboardingStep).toBe("month");
  });

  it.each([
    ["no session", async () => ({})],
    ["a dead cookie", async () => ({ cookie: "cire_org_session=not-a-live-session-token" })],
    ["a token that is not one", async () => ({ Authorization: "Bearer not-a-token" })],
    [
      "a token for another audience",
      async () => ({
        Authorization: `Bearer ${await auth.sign(OWNER, { audience: "another-app" })}`,
      }),
    ],
  ] as const)("answers 401 to %s, writing nothing", async (_name, credentials) => {
    const { app, row } = buildApp({ step: "partner" });
    const before = row();
    const res = await saveWith(app, await credentials());
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
    expect(row()).toEqual(before);
  });

  it("answers 404 for a wedding that does not exist", async () => {
    const { app } = buildApp({ step: "partner" });
    const res = await save(app, { step: "month" }, { weddingId: "wed_missing" });
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "wedding_not_found" });
  });
});

describe("what PUT …/onboarding refuses to read", () => {
  it.each([
    ["an unknown step", { step: "later" }],
    ["an empty object", {}],
    ["completed: false", { completed: false }],
    ["a step and completed together", { step: "month", completed: true }],
    ["a body that is not JSON", "step=month"],
  ])("answers 400 to %s, writing nothing", async (_name, body) => {
    const { app, row } = buildApp({ step: "partner" });
    const before = row();
    const res = await save(app, body);
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "Missing or invalid fields" });
    expect(row()).toEqual(before);
  });

  it("answers 413 to a body over 1 KB, writing nothing, and reads one of exactly 1 KB", async () => {
    const { app, row } = buildApp({ step: "partner" });
    const before = row();
    const padded = (bytes: number) => JSON.stringify({ step: "month" }).padEnd(bytes, " ");
    const over = await save(app, padded(1025));
    expect(over.status).toBe(413);
    expect(await jsonBody(over)).toEqual({ error: "Payload too large" });
    expect(row()).toEqual(before);

    await expectSaved(app, padded(1024), { step: "month" });
  });

  it("stops reading a body that declares no length once it is over 1 KB", async () => {
    const { app, row } = buildApp({ step: "partner" });
    const before = row();
    const { body, seen } = countedStream(new Uint8Array(512).fill(0x20), 1_000);
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${await auth.sign(OWNER)}`,
    };
    const res = await appRequest(app, pathOf(WID), {
      ...streamedInit(body, headers),
      method: "PUT",
    });
    expect(res.status).toBe(413);
    expect(await jsonBody(res)).toEqual({ error: "Payload too large" });
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(40);
    expect(row()).toEqual(before);
  });
});

describe("GET /weddings and setup", () => {
  async function listed(app: App, as: string): Promise<Record<string, unknown>> {
    const res = await appRequest(app, "/api/organiser/weddings", {
      headers: { Authorization: `Bearer ${await auth.sign(as)}` },
    });
    expect(res.status).toBe(200);
    const { weddings: list } = (await res.json()) as { weddings: Record<string, unknown>[] };
    const wedding = list.find((w) => w.id === WID);
    expect(wedding).toBeDefined();
    return wedding!;
  }

  it("sends the step to an owner of a wedding in setup, and to no other seat", async () => {
    const { app } = buildApp({ step: "size" });
    expect((await listed(app, OWNER)).setup).toEqual({ step: "size" });
    for (const as of ["usr_editor", "usr_viewer", "usr_helper"]) {
      expect(await listed(app, as), as).not.toHaveProperty("setup");
    }
  });

  it("sends an owner nothing once setup is finished, or where it never began", async () => {
    const finished = buildApp({ step: "plan", completedAt: LONG_AGO });
    expect(await listed(finished.app, OWNER)).not.toHaveProperty("setup");
    const never = buildApp();
    expect(await listed(never.app, OWNER)).not.toHaveProperty("setup");
  });
});

describe("counting and logging a save", () => {
  it.each([
    ["step", { step: "month" }],
    ["completed", { completed: true }],
  ] as const)("counts a saved %s as ok", async (kind, body) => {
    const { app } = buildApp({ step: "partner" });
    const before = await counterValue(METRIC, { result: "ok", kind });
    expect((await save(app, body)).status).toBe(200);
    expect(await counterValue(METRIC, { result: "ok", kind })).toBe(before + 1);
  });

  it.each([
    ["step", { step: "month" }],
    ["completed", { completed: true }],
  ] as const)(
    "counts a failed %s as error, logs it, and answers a bare 500",
    async (kind, body) => {
      const { app, db, row } = buildApp({ step: "partner" });
      const before = row();
      const counted = {
        ok: await counterValue(METRIC, { result: "ok", kind }),
        error: await counterValue(METRIC, { result: "error", kind }),
      };
      const failing = failStatements(db, (sql) => ONBOARDING_WRITE.test(sql));

      let res: Response | undefined;
      const logs = await captureLogs(async () => {
        res = await save(app, body);
      });
      failing.restore();

      expect(failing.failed()).toBe(1);
      expect(res!.status).toBe(500);
      expect(await jsonBody(res!)).toEqual({ error: "internal" });
      expect(logs).toContain("onboarding save failed");
      expect(logs).toContain(WID);
      expect(await counterValue(METRIC, { result: "error", kind })).toBe(counted.error + 1);
      expect(await counterValue(METRIC, { result: "ok", kind })).toBe(counted.ok);
      expect(row()).toEqual(before);
    },
  );

  it("answers a bare 500 and logs the wedding when the save breaks in a way it does not name", async () => {
    const { app, db } = buildApp({ step: "partner" });
    Object.defineProperty(db, "update", {
      value: () => {
        throw new Error("unforeseen");
      },
    });
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await save(app, { step: "month" });
    });
    expect(res!.status).toBe(500);
    expect(await jsonBody(res!)).toEqual({ error: "internal" });
    expect(logs).toContain("onboarding handler defect");
    expect(logs).toContain(WID);
  });
});
