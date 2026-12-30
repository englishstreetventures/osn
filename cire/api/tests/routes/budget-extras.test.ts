import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  budgetExtraDismissals,
  budgetItems,
  vendors,
  weddingHosts,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import type { Tier } from "../../src/services/tiers";
import { appRequest, jsonBody, setTier } from "../test-helpers";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const THEIR_OWNER = "usr_bob";
const OTHER = "wed_other";

const budgetOf = (weddingId: string) => `/api/organiser/weddings/${weddingId}/budget`;
const BASE = budgetOf(BOOTSTRAP_WEDDING_ID);
const EXTRAS = `${BASE}/extras`;

interface Item {
  id: string;
  category: string;
  name: string;
  sortOrder: number;
  extraKey: string | null;
}
interface Extra {
  key: string;
  category: string;
  name: string;
  ask: string;
  state: string;
}

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function setup(tier: Tier = "gold") {
  const db = createDb(":memory:");
  seedDb(db);
  const now = Temporal.Now.instant();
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
    id: OTHER,
    slug: "other-wedding",
    displayName: "Other",
    createdAt: now,
    updatedAt: now,
    owners: [THEIR_OWNER],
  });
  setTier(db, BOOTSTRAP_WEDDING_ID, tier);
  setTier(db, OTHER, "gold");
  const app = createApp(db, { osnTestKey: auth.key });

  const send = async (method: string, path: string, profile?: string, body?: unknown) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (profile) headers.Authorization = `Bearer ${await auth.sign(profile)}`;
    return appRequest(app, path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  const add = (keys: unknown, profile: string | undefined = EDITOR, path = EXTRAS) =>
    send("POST", path, profile, { keys });
  const dismiss = (key: string, profile: string | undefined = EDITOR, path = EXTRAS) =>
    send("POST", `${path}/${key}/dismiss`, profile);
  const budget = async (weddingId = BOOTSTRAP_WEDDING_ID, profile = OWNER) => {
    const res = await send("GET", budgetOf(weddingId), profile);
    expect(res.status).toBe(200);
    return (await res.json()) as { items: Item[]; extras: Extra[] };
  };
  const stateOf = async (key: string, weddingId = BOOTSTRAP_WEDDING_ID, profile = OWNER) =>
    (await budget(weddingId, profile)).extras.find((extra) => extra.key === key)?.state;
  const rows = () => ({
    items: db.select().from(budgetItems).all().length,
    dismissals: db.select().from(budgetExtraDismissals).all().length,
  });
  return { db, send, add, dismiss, budget, stateOf, rows };
}

const added = async (res: Response) => {
  expect(res.status).toBe(200);
  return (await res.json()) as { added: number; items: Item[] };
};

describe("adding costs couples often miss", () => {
  it("offers each one as new, with its service, name and question, and no price", async () => {
    const { budget } = setup();
    const { extras } = await budget(BOOTSTRAP_WEDDING_ID, VIEWER);
    expect(extras.length).toBeGreaterThan(0);
    for (const extra of extras) {
      expect(extra).toEqual({
        key: expect.any(String),
        category: expect.any(String),
        name: expect.any(String),
        ask: expect.any(String),
        state: "new",
      });
    }
  });

  it("makes ordinary items of them, with no figures, and marks them added", async () => {
    const { send, add, budget, stateOf } = setup();
    const answer = await added(await add(["corkage", "album-prints"]));
    expect(answer.added).toBe(2);
    const { items, extras } = await budget();
    expect(answer.items).toEqual(items);
    const corkage = extras.find((extra) => extra.key === "corkage")!;
    const item = items.find((line) => line.extraKey === "corkage")!;
    expect(item).toMatchObject({
      category: corkage.category,
      name: corkage.name,
      estimateMinor: null,
      quotedMinor: null,
      actualMinor: null,
      unitPriceMinor: null,
      notes: null,
      vendorId: null,
      eventIds: null,
      headcount: null,
    });
    expect(corkage.state).toBe("added");

    const renamed = await send("PATCH", `${BASE}/items/${item.id}`, EDITOR, {
      name: "Wine",
      category: "catering",
      quotedMinor: 20_000,
    });
    expect(renamed.status).toBe(200);
    expect(await stateOf("corkage")).toBe("added");
  });

  it("makes one item of two people adding it at once, and answers it to both", async () => {
    const { add, budget } = setup();
    const answers = await Promise.all([add(["corkage"], EDITOR), add(["corkage"], OWNER)]);
    const [one, two] = await Promise.all(answers.map(added));
    expect(one!.added + two!.added).toBe(1);
    expect(one!.items).toEqual(two!.items);
    expect((await budget()).items.map((item) => item.extraKey)).toEqual(["corkage"]);
  });

  it("skips one already there, keeping what the couple wrote on it", async () => {
    const { send, add } = setup();
    const [first] = (await added(await add(["corkage"]))).items;
    await send("PATCH", `${BASE}/items/${first!.id}`, EDITOR, {
      name: "Wine",
      perHead: { unitPriceMinor: 1_500 },
    });
    const again = await added(await add(["corkage", "corkage", "venue-overtime"]));
    expect(again.added).toBe(1);
    expect(again.items).toHaveLength(2);
    expect(again.items.find((item) => item.extraKey === "corkage")).toMatchObject({
      id: first!.id,
      name: "Wine",
      unitPriceMinor: 1_500,
      headcount: { expected: expect.any(Number), confirmed: 0 },
    });
  });

  it("puts new items after the service's own, in the list's order", async () => {
    const { send, add, budget } = setup();
    const { extras } = await budget();
    const venue = extras.filter((extra) => extra.category === "venue").map((extra) => extra.key);
    expect(venue.length).toBeGreaterThan(2);
    await send("POST", `${BASE}/items`, EDITOR, { category: "venue", name: "Hall" });
    await send("POST", `${BASE}/items`, EDITOR, { category: "florals", name: "Flowers" });
    await add(venue.toReversed());
    await send("POST", `${BASE}/items`, EDITOR, { category: "venue", name: "Marquee" });
    const inVenue = (await budget()).items.filter((item) => item.category === "venue");
    expect(inVenue.map((item) => item.extraKey ?? item.name)).toEqual([
      "Hall",
      ...venue,
      "Marquee",
    ]);
    expect(new Set(inVenue.map((item) => item.sortOrder)).size).toBe(inVenue.length);
  });

  it("keeps two weddings' extras apart", async () => {
    const { add, dismiss, budget, stateOf } = setup();
    const theirs = `${budgetOf(OTHER)}/extras`;
    await add(["corkage"]);
    await dismiss("insurance");
    expect((await budget(OTHER, THEIR_OWNER)).items).toEqual([]);
    expect(await stateOf("corkage", OTHER, THEIR_OWNER)).toBe("new");
    expect(await stateOf("insurance", OTHER, THEIR_OWNER)).toBe("new");

    expect((await dismiss("corkage", THEIR_OWNER, theirs)).status).toBe(200);
    const both = await added(await add(["corkage", "insurance"], THEIR_OWNER, theirs));
    expect(both.added).toBe(2);
    expect((await budget()).items).toHaveLength(1);
    expect(await stateOf("corkage")).toBe("added");
    expect(await stateOf("insurance")).toBe("dismissed");
  });

  it("refuses a key that is not on the list, no keys, too many and a malformed body", async () => {
    const { add, send, rows } = setup();
    for (const keys of [["corkage", "nonesuch"], [], Array(51).fill("corkage"), "corkage", [42]]) {
      const res = await add(keys);
      expect(res.status, JSON.stringify(keys)).toBe(400);
      expect(await jsonBody(res)).toEqual({ error: "Missing or invalid fields" });
    }
    expect((await send("POST", EXTRAS, EDITOR)).status).toBe(400);
    expect(rows()).toEqual({ items: 0, dismissals: 0 });
    expect((await add(Array(50).fill("corkage"))).status).toBe(200);
  });
});

describe("dismissing a cost", () => {
  it("remembers it, and says the same when asked twice", async () => {
    const { dismiss, stateOf, rows } = setup();
    for (let i = 0; i < 2; i += 1) {
      const res = await dismiss("corkage");
      expect(res.status).toBe(200);
      expect(await jsonBody(res)).toEqual({ ok: true });
    }
    expect(await stateOf("corkage")).toBe("dismissed");
    expect(await stateOf("insurance")).toBe("new");
    expect(rows()).toEqual({ items: 0, dismissals: 1 });
  });

  it("is forgotten for the one that is then added, and only for it", async () => {
    const { add, dismiss, stateOf, rows } = setup();
    await dismiss("corkage");
    await dismiss("insurance");
    expect((await added(await add(["corkage"]))).added).toBe(1);
    expect(await stateOf("corkage")).toBe("added");
    expect(await stateOf("insurance")).toBe("dismissed");
    expect(rows()).toEqual({ items: 1, dismissals: 1 });
  });

  it("refuses one that is on the budget, and one that is not on the list", async () => {
    const { add, dismiss, stateOf, rows } = setup();
    await add(["corkage"]);
    const held = await dismiss("corkage");
    expect(held.status).toBe(409);
    expect(await jsonBody(held)).toEqual({ error: "extra_on_budget" });
    const unknown = await dismiss("nonesuch");
    expect(unknown.status).toBe(404);
    expect(await jsonBody(unknown)).toEqual({ error: "extra_not_found" });
    expect(await stateOf("corkage")).toBe("added");
    expect(rows()).toEqual({ items: 1, dismissals: 0 });
  });

  it("is what deleting its item does, and deleting any other item does not", async () => {
    const { send, add, stateOf, rows } = setup();
    const typed = await send("POST", `${BASE}/items`, EDITOR, {
      category: "venue",
      name: "Corkage",
    });
    const { item } = (await typed.json()) as { item: Item };
    expect(item.extraKey).toBeNull();
    const [extra] = (await added(await add(["corkage"]))).items;

    const theirs = await send("DELETE", `${budgetOf(OTHER)}/items/${extra!.id}`, THEIR_OWNER);
    expect(theirs.status).toBe(404);
    expect((await send("DELETE", `${BASE}/items/${item.id}`, EDITOR)).status).toBe(200);
    expect(rows()).toEqual({ items: 1, dismissals: 0 });

    expect((await send("DELETE", `${BASE}/items/${extra!.id}`, EDITOR)).status).toBe(200);
    expect(await stateOf("corkage")).toBe("dismissed");
    expect(rows()).toEqual({ items: 0, dismissals: 1 });
  });
});

describe("who may add and dismiss", () => {
  it.each([
    ["nobody signed in", undefined, "gold", 401, undefined],
    ["a viewer", VIEWER, "gold", 403, { error: "read_only_role" }],
    [
      "an editor of an Ivory wedding",
      EDITOR,
      "ivory",
      402,
      { error: "payment_required", tier: "gold" },
    ],
    ["a viewer of an Ivory wedding", VIEWER, "ivory", 403, { error: "read_only_role" }],
  ] as const)("refuses %s, on both routes", async (_who, profile, tier, status, answer) => {
    const { send, rows } = setup(tier);
    for (const [path, body] of [
      [EXTRAS, { keys: ["corkage"] }],
      [`${EXTRAS}/corkage/dismiss`, undefined],
    ] as const) {
      const res = await send("POST", path, profile, body);
      expect(res.status, path).toBe(status);
      if (answer) expect(await jsonBody(res)).toEqual(answer);
    }
    expect(rows()).toEqual({ items: 0, dismissals: 0 });
  });
});

describe("what adding one leaves alone", () => {
  it("is not taken for the vendor's own line when they are booked", async () => {
    const { db, send, add, budget } = setup("crimson");
    const now = Temporal.Now.instant();
    db.insert(vendors)
      .values({
        id: "ven_hall",
        weddingId: BOOTSTRAP_WEDDING_ID,
        name: "Rosewood Hall",
        category: "venue",
        status: "quoted",
        quotedMinor: 900_000,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    await add(["corkage"]);
    const res = await send(
      "POST",
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/vendors/ven_hall/book`,
      EDITOR,
      { quotedMinor: 900_000 },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ booked: true, line: { change: "made" } });
    const { items } = await budget();
    expect(items.map((item) => [item.extraKey, item.name])).toEqual([
      ["corkage", expect.any(String)],
      [null, "Rosewood Hall"],
    ]);
    const corkage = db.select().from(budgetItems).where(eq(budgetItems.extraKey, "corkage")).get();
    expect(corkage).toMatchObject({ vendorId: null, quotedMinor: null });
  });
});

describe("cire.budget.extras.changed", () => {
  it("counts the items made and the costs newly dismissed, not repeats", async () => {
    const { add, dismiss } = setup();
    const count = (action: string) => counterValue(CIRE_METRICS.budgetExtrasChanged, { action });
    const before = { added: await count("added"), dismissed: await count("dismissed") };
    await add(["corkage", "insurance"]);
    await add(["corkage"]);
    await dismiss("postage");
    await dismiss("postage");
    await dismiss("corkage");
    expect({ added: await count("added"), dismissed: await count("dismissed") }).toEqual({
      added: before.added + 2,
      dismissed: before.dismissed + 1,
    });
  });
});
