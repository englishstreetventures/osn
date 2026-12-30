import { describe, expect, it } from "bun:test";

import {
  directoryVendorPackages,
  directoryVendorPhotos,
  directoryVendors,
  vendorEnquiries,
  vendors,
} from "@cire/db";
import {
  memoryDeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { CIRE_METRICS } from "../../src/metrics";
import { createAssetsStub } from "../../src/services/invite-assets";
import { appRequest, beforeStatement, failStatements, jsonBody } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

const SECRET = "operator-listing-".repeat(3);
const WRONG = "wrong-bearer-".repeat(4);
const PATH = "/internal/delete-vendor-listing";
const LISTING = "dv_fern";
const OTHER = "dv_moss";
const NOW = Temporal.Instant.from("2026-12-30T04:00:00.000Z");

type Listing = Partial<typeof directoryVendors.$inferInsert>;

const keysOf = (id: string) => [`assets/${id}/photo-card`, `assets/${id}/photo-full`] as const;

function fill(db: TestDb, assets: ReturnType<typeof createAssetsStub>, id: string, row: Listing) {
  const [cardImageKey, imageKey] = keysOf(id);
  db.insert(directoryVendors)
    .values({ id, name: id, listed: "live", createdAt: NOW, updatedAt: NOW, ...row })
    .run();
  db.insert(directoryVendorPhotos)
    .values({
      id: `dvp_${id}`,
      directoryVendorId: id,
      imageKey,
      cardImageKey,
      position: 0,
      createdAt: NOW,
    })
    .run();
  db.insert(directoryVendorPackages)
    .values({ id: `dvk_${id}`, directoryVendorId: id, name: "Full day", position: 0 })
    .run();
  db.insert(vendors)
    .values({
      id: `ven_${id}`,
      weddingId: "wed_mine",
      directoryVendorId: id,
      name: id,
      category: "photography",
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  db.insert(vendorEnquiries)
    .values({
      id: `enq_${id}`,
      weddingId: "wed_mine",
      directoryVendorId: id,
      vendorId: `ven_${id}`,
      pendingBody: "Are you free?",
      createdBy: "usr_couple",
      lastMessageAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  for (const key of [cardImageKey, imageKey]) {
    void assets.put(key, new Uint8Array([1]), { httpMetadata: { contentType: "image/webp" } });
  }
}

const everything = (db: TestDb) => ({
  listings: db.select().from(directoryVendors).orderBy(directoryVendors.id).all(),
  photos: db.select().from(directoryVendorPhotos).all(),
  packages: db.select().from(directoryVendorPackages).all(),
  enquiries: db.select().from(vendorEnquiries).orderBy(vendorEnquiries.id).all(),
});

function setup(options: AppOptions = {}, listing: Listing = { ownerOrgId: "org_fern" }) {
  const db = createDb(":memory:");
  const assets = createAssetsStub();
  insertWedding(db, {
    id: "wed_mine",
    slug: "mine",
    displayName: "Alex & Sam",
    owners: ["usr_couple"],
    createdAt: NOW,
  });
  fill(db, assets, LISTING, listing);
  fill(db, assets, OTHER, { ownerOrgId: "org_moss" });
  const records = memoryDeletionRecordStore();
  const app = createApp(db, {
    operatorErasureSecret: SECRET,
    deletionRecords: records,
    assets,
    ...options,
  });
  const before = { rows: everything(db), objects: [...assets._store.keys()] };
  const untouched = () => {
    expect(everything(db)).toEqual(before.rows);
    expect([...assets._store.keys()]).toEqual(before.objects);
    expect(records.records()).toEqual([]);
  };
  return { db, assets, records, app, untouched };
}

const asking = (body: unknown, headers: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

const ask = (
  app: ReturnType<typeof createApp>,
  body: unknown = { listingId: LISTING },
  headers: Record<string, string> = { authorization: `Bearer ${SECRET}` },
) => appRequest(app, PATH, asking(body, headers));

async function counted(result: string, call: () => Promise<Response>) {
  const count = () => counterValue(CIRE_METRICS.operatorErasureRequests, { result });
  const before = await count();
  const response = await call();
  return {
    status: response.status,
    body: await jsonBody(response),
    rose: (await count()) - before,
    response,
  };
}

describe("who may have an operator's delete of a listing", () => {
  it.each([
    ["no secret is set", null],
    ["the secret is under 32 characters", "x".repeat(31)],
  ])("nobody while %s", async (_label, secret) => {
    const { app, untouched } = setup({ operatorErasureSecret: secret });
    const headers = { authorization: `Bearer ${secret ?? SECRET}` };
    expect(await counted("disabled", () => ask(app, undefined, headers))).toMatchObject({
      status: 503,
      body: { error: "unavailable" },
      rose: 1,
    });
    untouched();
  });

  it.each([
    ["no bearer", {}],
    ["a wrong bearer", { authorization: `Bearer ${WRONG}` }],
    ["the secret with no scheme", { authorization: SECRET }],
  ])("not a caller with %s", async (_label, headers) => {
    const { app, untouched } = setup();
    expect(await counted("unauthorised", () => ask(app, undefined, headers))).toMatchObject({
      status: 401,
      body: { error: "unauthorised" },
      rose: 1,
    });
    untouched();
  });

  it("not a refused caller past the limiter, which the operator never spends", async () => {
    let checks = 0;
    const limiter: RateLimiterBackend = {
      check: () => {
        checks += 1;
        return Promise.resolve(false);
      },
    };
    const { app, untouched } = setup({ operatorErasureLimiter: limiter });
    const refused = await ask(app, undefined, { authorization: `Bearer ${WRONG}` });
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    untouched();
    expect((await ask(app)).status).toBe(200);
    expect(checks).toBe(1);
  });
});

describe("what an operator's delete of a listing refuses", () => {
  it.each<[string, unknown]>([
    ["no body", null],
    ["no listing", {}],
    ["an id of another kind", { listingId: "org_fern" }],
    ["a character no id has", { listingId: "dv_fern'" }],
    ["an id of 128 characters", { listingId: `dv_${"a".repeat(125)}` }],
  ])("%s", async (_label, body) => {
    const { app, untouched } = setup();
    expect(await counted("invalid", () => ask(app, body))).toMatchObject({
      status: 400,
      body: { error: "invalid_request" },
      rose: 1,
    });
    untouched();
  });

  it.each([
    ["a short id", "dv_gone"],
    ["the longest id, 127 characters", `dv_${"a".repeat(124)}`],
  ])("a listing that is not there, by %s", async (_label, listingId) => {
    const { app, untouched } = setup();
    expect(await counted("unknown_listing", () => ask(app, { listingId }))).toMatchObject({
      status: 404,
      body: { error: "listing_not_found" },
      rose: 1,
    });
    untouched();
  });

  const CLAIMED = { reviewOrgId: "org_claimant", reviewProfileId: "usr_claimant" };

  it("a listing whose claim waits for an operator", async () => {
    const { app, untouched } = setup({}, { ownerOrgId: null, listed: "draft", ...CLAIMED });
    expect(await counted("claim_waiting", () => ask(app))).toMatchObject({
      status: 409,
      body: { error: "listing_awaiting_confirmation" },
      rose: 1,
    });
    untouched();
  });

  it("a listing claimed as the delete runs, and takes its record back", async () => {
    const { db, assets, app, records } = setup({}, { ownerOrgId: null, listed: "draft" });
    beforeStatement(db, /^update "vendor_enquiries"/i, () => {
      db.update(directoryVendors).set(CLAIMED).where(eq(directoryVendors.id, LISTING)).run();
    });
    const answer = await ask(app);
    expect([answer.status, await jsonBody(answer)]).toEqual([404, { error: "listing_not_found" }]);
    expect(records.records()).toEqual([]);
    expect(everything(db).listings).toHaveLength(2);
    expect(everything(db).enquiries.map(({ status }) => status)).toEqual(["open", "open"]);
    expect(assets._store.size).toBe(4);
  });

  it("to run when the delete cannot be recorded first", async () => {
    const { app, untouched } = setup({ deletionRecords: missingDeletionRecordStore() });
    expect(await counted("not_recorded", () => ask(app))).toMatchObject({
      status: 503,
      body: { error: "deletion_not_recorded" },
      rose: 1,
    });
    untouched();
  });

  it("nothing it can name when the database fails, and logs no id", async () => {
    const { db, app } = setup();
    failStatements(db, (sql) => /^delete from "directory_vendors"/i.test(sql));
    const logs = await captureLogs(async () => {
      expect(await counted("error", () => ask(app))).toMatchObject({
        status: 500,
        body: { error: "internal_error" },
        rose: 1,
      });
    });
    expect(logs).toContain("operator listing delete failed");
    expect(logs).not.toContain(LISTING);
    expect(everything(db).listings).toHaveLength(2);
  });

  it("with the reason in the log, and the listing's id in no part of it", async () => {
    const { db, app } = setup();
    db.$client.exec("DROP TABLE directory_vendor_photos");
    const logs = await captureLogs(async () => {
      expect(await ask(app)).toMatchObject({ status: 500 });
    });
    expect(logs).toContain("operator listing delete failed");
    expect(logs).toContain("directory_vendor_photos");
    expect(logs).not.toContain(LISTING);
  });
});

describe("what an operator's delete of a listing does", () => {
  it.each<[string, Listing]>([
    ["an organisation owns", { ownerOrgId: "org_fern" }],
    ["nobody has claimed", { ownerOrgId: null, listed: "draft" }],
  ])("takes one %s as its own delete does, and no other", async (_label, listing) => {
    const { db, assets, app, records } = setup({}, listing);
    const deleted = await counterValue(CIRE_METRICS.vendorListingDeleted, { result: "ok" });
    expect(await counted("done", () => ask(app))).toMatchObject({
      status: 200,
      body: { deleted: true },
      rose: 1,
    });
    const left = everything(db);
    expect(left.listings.map(({ id }) => id)).toEqual([OTHER]);
    expect(left.photos.map(({ id }) => id)).toEqual([`dvp_${OTHER}`]);
    expect(left.packages.map(({ id }) => id)).toEqual([`dvk_${OTHER}`]);
    expect(left.enquiries.map(({ id, status }) => [id, status])).toEqual([
      [`enq_${LISTING}`, "closed"],
      [`enq_${OTHER}`, "open"],
    ]);
    expect([...assets._store.keys()].toSorted()).toEqual([...keysOf(OTHER)]);
    expect(records.records()).toEqual([
      { v: 1, kind: "vendor_listing_deleted", at: expect.any(Number), listingId: LISTING },
    ]);
    expect(await counterValue(CIRE_METRICS.vendorListingDeleted, { result: "ok" })).toBe(
      deleted + 1,
    );
  });

  it("is handed to the Worker whole before the listing goes, its objects included", async () => {
    const { db, assets, app } = setup();
    const request = new Request(
      `http://localhost${PATH}`,
      asking({ listingId: LISTING }, { authorization: `Bearer ${SECRET}` }),
    );
    const held: Promise<unknown>[] = [];
    setExecutionCtx(request, { waitUntil: (work) => void held.push(work) });
    const { promise: heldAtWrite, resolve: writes } = Promise.withResolvers<number>();
    beforeStatement(db, /^delete from "directory_vendors"/i, () => writes(held.length));
    const answering = app.handle(request);
    expect(await heldAtWrite).toBe(1);
    await held[0];
    expect([...assets._store.keys()].toSorted()).toEqual([...keysOf(OTHER)]);
    await answering;
  });
});
