import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, weddings } from "@cire/db";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, DEV_OWNER_PROFILE_ID, seedDb } from "../../src/db/setup";
import { appRequest, jsonBody } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function build() {
  const db = createDb(":memory:");
  seedDb(db);
  const app = createApp(db, { osnTestKey: auth.key });
  const send = async (method: string, path: string, body?: unknown) =>
    appRequest(app, `/api/organiser${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign(DEV_OWNER_PROFILE_ID)}`,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const row = (id: string) => db.select().from(weddings).where(eq(weddings.id, id)).get()!;
  return { db, send, row };
}

describe("a new wedding", () => {
  it("is in setup at the partner page: answered, stored, and listed so", async () => {
    const { send, row } = build();
    const res = await send("POST", "/weddings", { displayName: "Amara & Sam" });
    expect(res.status).toBe(201);
    const { wedding } = (await res.json()) as { wedding: { id: string; setup: unknown } };
    expect(wedding.setup).toEqual({ step: "partner" });
    expect(row(wedding.id)).toMatchObject({
      onboardingStep: "partner",
      onboardingCompletedAt: null,
      country: null,
    });
    const list = (await (await send("GET", "/weddings")).json()) as { weddings: { id: string }[] };
    expect(list.weddings.find((w) => w.id === wedding.id)).toMatchObject({
      setup: { step: "partner" },
    });
  });
});

describe("the country page in setup", () => {
  it.each([
    ["partner", "country", "country"],
    ["country", "partner", "country"],
    ["country", "month", "month"],
    ["month", "country", "month"],
    ["plan", "country", "plan"],
  ] as const)("a wedding at %s sent %s is at %s", async (stored, sent, after) => {
    const { db, send, row } = build();
    db.update(weddings)
      .set({ onboardingStep: stored })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    const res = await send("PUT", `/weddings/${BOOTSTRAP_WEDDING_ID}/onboarding`, { step: sent });
    expect([res.status, await jsonBody(res)]).toEqual([200, { setup: { step: after } }]);
    expect(row(BOOTSTRAP_WEDDING_ID).onboardingStep).toBe(after);
  });
});
