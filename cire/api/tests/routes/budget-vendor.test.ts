import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, budgetItems, vendors, weddingHosts } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { BudgetItemDto } from "../../src/services/budget";
import type { Tier } from "../../src/services/tiers";
import { appRequest, jsonBody, setTier } from "../test-helpers";
import { instantOf } from "../test-helpers/instant";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const STRANGER = "usr_stranger";
const BASE = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;
const ADD = `${BASE}/vendors/ven_mine/budget-lines`;
const LINK = `${BASE}/budget/items/bit_mine/vendor`;

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function setup(tier: Tier = "crimson") {
  const db = createDb(":memory:");
  seedDb(db);
  const now = new Date();
  for (const [profile, role] of [
    [EDITOR, "editor"],
    [VIEWER, "viewer"],
  ] as const) {
    db.insert(weddingHosts)
      .values({
        id: `whost_${role}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: profile,
        addedByOsnProfileId: OWNER,
        role,
        createdAt: now,
      })
      .run();
  }
  insertWedding(db, {
    id: "wed_other",
    slug: "other-wedding",
    displayName: "Other",
    createdAt: now,
    updatedAt: now,
    owners: ["usr_bob"],
  });
  setTier(db, BOOTSTRAP_WEDDING_ID, tier);
  setTier(db, "wed_other", "crimson");
  for (const [suffix, weddingId] of [
    ["mine", BOOTSTRAP_WEDDING_ID],
    ["theirs", "wed_other"],
  ] as const) {
    db.insert(vendors)
      .values({
        id: `ven_${suffix}`,
        weddingId,
        name: "Bower & Bloom",
        category: "florals",
        quotedMinor: 480_000,
        createdAt: instantOf(now),
        updatedAt: instantOf(now),
      })
      .run();
    db.insert(budgetItems)
      .values({
        id: `bit_${suffix}`,
        weddingId,
        category: "florals",
        name: "Flowers",
        quotedMinor: 420_000,
        createdAt: instantOf(now),
        updatedAt: instantOf(now),
      })
      .run();
  }
  const app = createApp(db, {
    osnTestKey: auth.key,
    vendorWriteLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
  });
  const req = async (method: string, path: string, profile?: string, body?: unknown) =>
    appRequest(app, path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(profile && { Authorization: `Bearer ${await auth.sign(profile)}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const linked = () =>
    db
      .select({ id: budgetItems.id, vendorId: budgetItems.vendorId })
      .from(budgetItems)
      .all()
      .filter((row) => row.vendorId !== null);
  return { app, db, req, linked };
}
const both = (req: ReturnType<typeof setup>["req"], profile?: string) =>
  Promise.all([
    req("POST", ADD, profile, {}),
    req("PUT", LINK, profile, { vendorId: "ven_mine", from: null }),
  ]);

describe("linking a budget line to a vendor over HTTP", () => {
  it("adds once: 201 with the line, then 200 with the same one", async () => {
    const { req } = setup();
    const first = await req("POST", ADD, EDITOR, {});
    expect(first.status).toBe(201);
    const made = (await first.json()) as { item: BudgetItemDto; created: boolean };
    expect(made).toMatchObject({ created: true, item: { vendorId: "ven_mine" } });
    const second = await req("POST", ADD, EDITOR, {});
    expect(second.status).toBe(200);
    expect(await jsonBody(second)).toMatchObject({ created: false, item: { id: made.item.id } });
  });

  it("adds a further line under the name it is sent, up to 200 characters", async () => {
    const { req, linked } = setup();
    await req("POST", ADD, EDITOR, {});
    const name = "x".repeat(200);
    const further = await req("POST", ADD, EDITOR, { name });
    expect(further.status).toBe(201);
    expect(await jsonBody(further)).toMatchObject({
      created: true,
      item: { name, quotedMinor: null, vendorId: "ven_mine" },
    });
    expect(linked()).toHaveLength(2);
  });

  it("takes a live session cookie on both writes, and refuses a dead one", async () => {
    const { app, db, linked } = setup();
    const send = (method: string, path: string, token: string, body: unknown) =>
      appRequest(app, path, {
        method,
        headers: { "Content-Type": "application/json", cookie: `cire_org_session=${token}` },
        body: JSON.stringify(body),
      });
    const link = { vendorId: "ven_mine", from: null };
    const dead = "not-a-live-session-token";
    expect((await send("POST", ADD, dead, {})).status).toBe(401);
    expect((await send("PUT", LINK, dead, link)).status).toBe(401);
    expect(linked()).toEqual([]);

    const live = await seedOrganiserSession(db, EDITOR);
    expect((await send("POST", ADD, live, {})).status).toBe(201);
    expect((await send("PUT", LINK, live, link)).status).toBe(200);
    expect(linked()).toHaveLength(2);
  });

  it("still sends the link's id to a wedding that has gone down to Gold", async () => {
    const { db, req } = setup();
    await req("PUT", LINK, EDITOR, { vendorId: "ven_mine", from: null });
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    expect(await jsonBody(await req("GET", `${BASE}/budget`, VIEWER))).toMatchObject({
      items: [{ id: "bit_mine", vendorId: "ven_mine" }],
    });
  });

  it("links and unlinks a line", async () => {
    const { req, linked } = setup();
    const on = await req("PUT", LINK, EDITOR, { vendorId: "ven_mine", from: null });
    expect(on.status).toBe(200);
    expect(await jsonBody(on)).toMatchObject({ item: { id: "bit_mine", vendorId: "ven_mine" } });
    expect(linked()).toEqual([{ id: "bit_mine", vendorId: "ven_mine" }]);
    const off = await req("PUT", LINK, EDITOR, { vendorId: null, from: "ven_mine" });
    expect(off.status).toBe(200);
    expect(linked()).toEqual([]);
  });

  it("answers another wedding's vendor as one that does not exist", async () => {
    const { req, linked } = setup();
    for (const id of ["ven_theirs", "ven_none"]) {
      const added = await req("POST", `${BASE}/vendors/${id}/budget-lines`, EDITOR, {});
      expect(added.status).toBe(404);
      expect(await jsonBody(added)).toEqual({ error: "vendor_not_found" });
      const put = await req("PUT", LINK, EDITOR, { vendorId: id, from: null });
      expect(put.status).toBe(404);
      expect(await jsonBody(put)).toEqual({ error: "vendor_not_found" });
    }
    expect(linked()).toEqual([]);
  });

  it("answers another wedding's line as one that does not exist", async () => {
    const { req, linked } = setup();
    for (const id of ["bit_theirs", "bit_none"]) {
      const put = await req("PUT", `${BASE}/budget/items/${id}/vendor`, EDITOR, {
        vendorId: "ven_mine",
        from: null,
      });
      expect(put.status).toBe(404);
      expect(await jsonBody(put)).toEqual({ error: "budget_item_not_found" });
    }
    expect(linked()).toEqual([]);
  });

  it("answers 409 for a line that has gone to a third vendor", async () => {
    const { req, linked } = setup();
    await req("PUT", LINK, EDITOR, { vendorId: "ven_mine", from: null });
    const put = await req("PUT", LINK, EDITOR, { vendorId: null, from: "ven_gone" });
    expect(put.status).toBe(409);
    expect(await jsonBody(put)).toEqual({ error: "line_has_another_vendor" });
    expect(linked()).toHaveLength(1);
  });

  it("refuses a body that does not say what it replaces, or whose name is empty", async () => {
    const { req, linked } = setup();
    for (const body of [{ vendorId: "ven_mine" }, { from: null }, { vendorId: "", from: null }]) {
      expect((await req("PUT", LINK, EDITOR, body)).status).toBe(400);
    }
    expect((await req("POST", ADD, EDITOR, { name: "" })).status).toBe(400);
    expect((await req("POST", ADD, EDITOR, { name: "x".repeat(201) })).status).toBe(400);
    expect(linked()).toEqual([]);
  });

  it("is for an owner or editor: 401, then 403, before 402", async () => {
    const { req, linked } = setup("gold");
    for (const res of await both(req)) expect(res.status).toBe(401);
    for (const res of await both(req, STRANGER)) expect(res.status).toBe(403);
    for (const res of await both(req, VIEWER)) {
      expect(res.status).toBe(403);
      expect(await jsonBody(res)).toEqual({ error: "read_only_role" });
    }
    expect(linked()).toEqual([]);
  });

  it("is a Crimson thing: 402 on Gold, where the line still reads and edits as it did", async () => {
    const { db, req, linked } = setup();
    await req("PUT", LINK, EDITOR, { vendorId: "ven_mine", from: null });
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    for (const res of await both(req, EDITOR)) {
      expect(res.status).toBe(402);
      expect(await jsonBody(res)).toEqual({ error: "payment_required", tier: "crimson" });
    }
    const patched = await req("PATCH", `${BASE}/budget/items/bit_mine`, EDITOR, {
      actualMinor: 410_000,
    });
    expect(patched.status).toBe(200);
    const read = (await (await req("GET", `${BASE}/budget`, VIEWER)).json()) as {
      items: BudgetItemDto[];
    };
    expect(read.items).toHaveLength(1);
    expect(read.items[0]).toMatchObject({ quotedMinor: 420_000, actualMinor: 410_000 });
    expect(linked()).toEqual([{ id: "bit_mine", vendorId: "ven_mine" }]);
  });
});
