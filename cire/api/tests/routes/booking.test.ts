import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, budgetItems, tasks, vendors, weddingHosts } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import type { HubNamespace } from "@shared/realtime/server";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { BookingReceipt } from "../../src/services/booking";
import { taskTemplatesService } from "../../src/services/task-templates";
import type { Tier } from "../../src/services/tiers";
import { appRequest, jsonBody, setTier } from "../test-helpers";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const STRANGER = "usr_stranger";
const BASE = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/vendors`;
const QUOTE = 900_000;
const SEEN = { quotedMinor: QUOTE };
const RECEIPT: BookingReceipt = { status: "quoted", bookedAt: 0, line: null, task: null };
const PAST_ANY_DATE = 8_640_000_000_000_001;

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

async function setup(options: { tier?: Tier; limit?: number } = {}) {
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
    id: "wed_other",
    slug: "other-wedding",
    displayName: "Other",
    createdAt: now,
    updatedAt: now,
    owners: ["usr_bob"],
  });
  setTier(db, BOOTSTRAP_WEDDING_ID, options.tier ?? "crimson");
  setTier(db, "wed_other", "crimson");
  for (const [id, weddingId, category] of [
    ["ven_hall", BOOTSTRAP_WEDDING_ID, "venue"],
    ["ven_band", BOOTSTRAP_WEDDING_ID, "music_entertainment"],
    ["ven_theirs", "wed_other", "venue"],
  ] as const) {
    db.insert(vendors)
      .values({
        id,
        weddingId,
        name: "Rosewood Hall",
        category,
        status: "quoted",
        quotedMinor: QUOTE,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
  await Effect.runPromise(
    taskTemplatesService
      .apply({ weddingId: BOOTSTRAP_WEDDING_ID, templateId: "starter", keys: ["book-venues"] })
      .pipe(Effect.provideService(DbService, db)),
  );
  const published: { name: string; kind: string }[] = [];
  const realtimeHub: HubNamespace = {
    getByName: (name) => ({
      publish: async (signal) => {
        published.push({ name, kind: signal.kind });
        return 1;
      },
      fetch: async () => new Response(null, { status: 426 }),
    }),
  };
  const app = createApp(db, {
    osnTestKey: auth.key,
    vendorWriteLimiter: createRateLimiter({
      maxRequests: options.limit ?? 1_000,
      windowMs: 60_000,
    }),
    realtimeHub,
  });
  const send = (path: string, body: string, headers: Record<string, string>) =>
    appRequest(app, `${BASE}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body,
    });
  const post = async (path: string, body: unknown, profile?: string) =>
    send(
      path,
      JSON.stringify(body),
      profile ? { Authorization: `Bearer ${await auth.sign(profile)}` } : {},
    );
  const held = () => ({
    statuses: db
      .select({ status: vendors.status })
      .from(vendors)
      .all()
      .map((v): string => v.status),
    items: db.select().from(budgetItems).all().length,
    task: db.select().from(tasks).where(eq(tasks.templateItem, "book-venues")).get()!
      .status as string,
  });
  return { db, send, post, held, published };
}

const UNTOUCHED = { statuses: ["quoted", "quoted", "quoted"], items: 0, task: "open" };

describe("booking a vendor over HTTP", () => {
  it("books, answers all three changes, and takes them back with the receipt it gave", async () => {
    const { post, held } = await setup();
    const answered = await post("ven_hall/book", SEEN, EDITOR);
    expect(answered.status).toBe(200);
    const booking = (await answered.json()) as { undo: BookingReceipt };
    expect(booking).toMatchObject({
      booked: true,
      vendor: { id: "ven_hall", status: "booked" },
      line: { change: "made", item: { vendorId: "ven_hall", quotedMinor: QUOTE } },
      task: { title: "Visit and book your venues", status: "done" },
    });
    expect(held()).toEqual({ statuses: ["booked", "quoted", "quoted"], items: 1, task: "done" });

    const second = await post("ven_hall/book", SEEN, EDITOR);
    expect(second.status).toBe(200);
    expect(await jsonBody(second)).toMatchObject({ booked: false, undo: null });

    const undone = await post("ven_hall/unbook", booking.undo, EDITOR);
    expect(undone.status).toBe(200);
    expect(await jsonBody(undone)).toMatchObject({ vendor: { status: "quoted" }, kept: [] });
    expect(held()).toEqual(UNTOUCHED);
  });

  it("tells the wedding's other tabs of a task it changed, and of nothing else", async () => {
    const { post, published } = await setup();
    await post("ven_band/book", SEEN, EDITOR);
    expect(published).toHaveLength(0);
    const answered = await post("ven_hall/book", SEEN, EDITOR);
    const signal = { name: `cire:wedding:${BOOTSTRAP_WEDDING_ID}`, kind: "tasks-changed" };
    expect(published).toEqual([signal]);
    const { undo } = (await answered.json()) as { undo: BookingReceipt };
    await post("ven_hall/book", SEEN, EDITOR);
    expect(published).toHaveLength(1);
    await post("ven_hall/unbook", undo, EDITOR);
    expect(published).toEqual([signal, signal]);
  });

  it.each([
    ["nobody signed in", undefined, 401],
    ["a viewer", VIEWER, 403],
    ["someone with no seat", STRANGER, 403],
  ])("refuses %s, on both routes", async (_who, profile, status) => {
    const { post, held } = await setup();
    const answers = [
      await post("ven_hall/book", SEEN, profile),
      await post("ven_hall/unbook", RECEIPT, profile),
    ];
    expect(answers.map((answer) => answer.status)).toEqual([status, status]);
    expect(held()).toEqual(UNTOUCHED);
  });

  it.each([
    ["an editor's live cookie", "live", [200, 409]],
    ["a cookie that names no session", "dead", [401, 401]],
    ["a token that does not verify", "forged", [401, 401]],
  ] as const)("answers %s, on both routes", async (_what, credential, statuses) => {
    const { db, send, held } = await setup();
    const headers: Record<string, string> =
      credential === "forged"
        ? { Authorization: "Bearer not.a.token" }
        : {
            cookie: `cire_org_session=${credential === "live" ? await seedOrganiserSession(db, EDITOR) : "not-a-live-session-token"}`,
          };
    const answers = [
      await send("ven_hall/book", JSON.stringify(SEEN), headers),
      await send("ven_hall/unbook", JSON.stringify(RECEIPT), headers),
    ];
    expect(answers.map((answer) => answer.status)).toEqual([...statuses]);
    if (credential !== "live") expect(held()).toEqual(UNTOUCHED);
  });

  it("answers a write that fails with a plain 500, and changes nothing, on both routes", async () => {
    const { db, post, held } = await setup();
    const { undo } = (await (await post("ven_hall/book", SEEN, EDITOR)).json()) as {
      undo: BookingReceipt;
    };
    const before = held();
    db.$client.run(
      `CREATE TRIGGER refuse_booking BEFORE UPDATE ON vendors BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    for (const answer of [
      await post("ven_band/book", SEEN, EDITOR),
      await post("ven_hall/unbook", undo, EDITOR),
    ]) {
      expect(answer.status).toBe(500);
      expect(await jsonBody(answer)).toEqual({ error: "Internal error" });
    }
    expect(held()).toEqual(before);
  });

  it("answers 400 to a body that is not JSON, on both routes", async () => {
    const { send, held } = await setup();
    const headers = { Authorization: `Bearer ${await auth.sign(EDITOR)}` };
    expect((await send("ven_hall/book", "{", headers)).status).toBe(400);
    expect((await send("ven_hall/unbook", "{", headers)).status).toBe(400);
    expect(held()).toEqual(UNTOUCHED);
  });

  it("refuses a wedding whose plan has no Vendors, on both routes", async () => {
    const { post, held } = await setup({ tier: "gold" });
    expect((await post("ven_hall/book", SEEN, OWNER)).status).toBe(402);
    expect((await post("ven_hall/unbook", RECEIPT, OWNER)).status).toBe(402);
    expect(held()).toEqual(UNTOUCHED);
  });

  it("spends the vendor limit, on both routes", async () => {
    const { post } = await setup({ limit: 1 });
    expect((await post("ven_hall/book", SEEN, EDITOR)).status).toBe(200);
    expect((await post("ven_band/book", SEEN, EDITOR)).status).toBe(429);
    expect((await post("ven_hall/unbook", RECEIPT, EDITOR)).status).toBe(429);
  });

  it("answers 404 for a vendor that is not this wedding's, on both routes", async () => {
    const { post, held } = await setup();
    for (const id of ["ven_theirs", "ven_none"]) {
      for (const answer of [
        await post(`${id}/book`, SEEN, EDITOR),
        await post(`${id}/unbook`, RECEIPT, EDITOR),
      ]) {
        expect(answer.status).toBe(404);
        expect(await jsonBody(answer)).toEqual({ error: "vendor_not_found" });
      }
    }
    expect(held()).toEqual(UNTOUCHED);
  });

  it("answers 409 for a quote the page did not show, and for a booking that is not there", async () => {
    const { post, held } = await setup();
    for (const answer of [
      await post("ven_hall/book", { quotedMinor: 1 }, EDITOR),
      await post("ven_hall/unbook", RECEIPT, EDITOR),
    ]) {
      expect(answer.status).toBe(409);
      expect(await jsonBody(answer)).toEqual({ error: "booking_changed" });
    }
    expect(held()).toEqual(UNTOUCHED);
  });

  it.each([
    ["book", {}],
    ["book", { quotedMinor: "900000" }],
    ["book", { quotedMinor: -1 }],
    ["book", { quotedMinor: 1.5 }],
    ["unbook", {}],
    ["unbook", { ...RECEIPT, status: "booked" }],
    ["unbook", { ...RECEIPT, status: "sold" }],
    ["unbook", { ...RECEIPT, bookedAt: 1.5 }],
    ["unbook", { ...RECEIPT, bookedAt: 9e18 }],
    ["unbook", { ...RECEIPT, bookedAt: PAST_ANY_DATE }],
    ["unbook", { ...RECEIPT, task: { id: "tsk_1", completedAt: PAST_ANY_DATE } }],
    ["unbook", { ...RECEIPT, task: { id: "", completedAt: 0 } }],
    [
      "unbook",
      {
        ...RECEIPT,
        line: { id: "bit_1", change: "made", quotedMinor: 1, was: null, at: PAST_ANY_DATE },
      },
    ],
    ["unbook", { ...RECEIPT, task: { id: "x".repeat(65), completedAt: 0 } }],
    [
      "unbook",
      { ...RECEIPT, line: { id: "bit_1", change: "sold", quotedMinor: 1, was: null, at: 0 } },
    ],
    [
      "unbook",
      { ...RECEIPT, line: { id: "bit_1", change: "made", quotedMinor: -1, was: null, at: 0 } },
    ],
  ])("answers 400 to %s with %j", async (route, body) => {
    const { post, held } = await setup();
    const answer = await post(`ven_hall/${route}`, body, EDITOR);
    expect(answer.status).toBe(400);
    expect(held()).toEqual(UNTOUCHED);
  });
});
