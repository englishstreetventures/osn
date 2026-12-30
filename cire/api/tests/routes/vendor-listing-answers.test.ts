import { beforeAll, describe, expect, it } from "bun:test";

import {
  directoryVendorPhotos,
  directoryVendors,
  vendorEnquiries,
  vendors,
  weddings,
} from "@cire/db";
import {
  type DeletionRecord,
  DeletionRecordRefused,
  memoryDeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { createDirectoryService } from "../../src/services/directory";
import { createAssetsStub } from "../../src/services/invite-assets";
import { afterBatch, appRequest, beforeStatement, TEST_CF_IP, TEST_ORIGIN } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const ADMIN = "usr_admin";
const COUPLE = "usr_couple";
const ORG = "org_fern";
const LISTING = "dv_fern";
const LISTING_PATH = `/api/vendor/orgs/${ORG}/listing/${LISTING}`;
const IMAGE_KEYS = ["assets/full", "assets/card"] as const;
const WEDDING = "wed_mine";
const COUNTER = "cire.vendor.listing_deleted.count";
const NOW = Temporal.Instant.from("2026-06-20T04:00:00.000Z");

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const addListing = (db: TestDb, row: Partial<typeof directoryVendors.$inferInsert> = {}) =>
  db
    .insert(directoryVendors)
    .values({
      id: LISTING,
      name: LISTING,
      listed: "live",
      createdAt: NOW,
      updatedAt: NOW,
      ...row,
    })
    .run();

const addPhoto = (db: TestDb) =>
  db
    .insert(directoryVendorPhotos)
    .values({
      id: "dvp_1",
      directoryVendorId: LISTING,
      imageKey: IMAGE_KEYS[0],
      cardImageKey: IMAGE_KEYS[1],
      altText: "",
      position: 0,
      createdAt: NOW,
    })
    .run();

function setup(options: Partial<AppOptions> = {}) {
  const db = createDb(":memory:");
  const written: DeletionRecord[] = [];
  const records = memoryDeletionRecordStore();
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership: () => Promise.resolve("admin"),
    vendorPortalLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    deletionRecords: {
      ...records,
      write: (record) =>
        Effect.suspend(() => {
          written.push(record);
          return records.write(record);
        }),
    },
    ...options,
  });
  const send = async (method: string, path: string, caller = ADMIN, body?: unknown) => {
    const response = await appRequest(app, path, {
      method,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${await auth.sign(caller)}`,
      },
      ...(body === undefined ? null : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as unknown };
  };
  return { app, db, written, send, remove: () => send("DELETE", LISTING_PATH) };
}

type Built = ReturnType<typeof setup>;

const refusingStore = () => ({
  ...memoryDeletionRecordStore(),
  write: (record: DeletionRecord) => Effect.fail(new DeletionRecordRefused({ kind: record.kind })),
});

describe("what deleting a listing answers and counts", () => {
  it.each<{
    how: string;
    result: string;
    status: number;
    body: Record<string, unknown>;
    options?: () => Partial<AppOptions>;
    given: (built: Built) => unknown;
  }>([
    {
      how: "one it deletes",
      result: "ok",
      status: 200,
      body: { deleted: true },
      given: ({ db }) => addListing(db, { ownerOrgId: ORG }),
    },
    {
      how: "an organisation with no listing",
      result: "refused",
      status: 404,
      body: { error: "listing_not_found" },
      given: () => undefined,
    },
    {
      how: "a claim that waits",
      result: "refused",
      status: 409,
      body: { error: "listing_awaiting_confirmation" },
      given: ({ db }) => addListing(db, { reviewOrgId: ORG }),
    },
    {
      how: "a record that cannot be written",
      result: "error",
      status: 503,
      body: { error: "Could not delete listing, try again" },
      options: () => ({ deletionRecords: missingDeletionRecordStore() }),
      given: ({ db }) => addListing(db, { ownerOrgId: ORG }),
    },
    {
      how: "a record of the wrong shape",
      result: "error",
      status: 500,
      body: { error: "Could not delete listing" },
      options: () => ({ deletionRecords: refusingStore() }),
      given: ({ db }) => addListing(db, { ownerOrgId: ORG }),
    },
    {
      how: "a database that fails",
      result: "error",
      status: 500,
      body: { error: "Internal error" },
      given: ({ db }) => {
        addListing(db, { ownerOrgId: ORG });
        db.$client.exec("DROP TABLE directory_vendor_photos");
      },
    },
  ])("$how: $status, counted as $result", async ({ result, status, body, options, given }) => {
    const built = setup(options?.());
    given(built);
    const before = await counterValue(COUNTER, { result });
    let answer: unknown;
    const logs = await captureLogs(async () => {
      answer = await built.remove();
    });
    expect(answer).toEqual({ status, body });
    expect(await counterValue(COUNTER, { result })).toBe(before + 1);
    if (body.error === "Internal error") {
      expect(logs).toContain("vendor listing delete failed");
      expect(logs).toContain("directory_vendor_photos");
    }
    if (result === "refused") expect(built.written).toEqual([]);
  });
});

describe("a listing's delete on a Worker", () => {
  it("is handed over whole before the listing goes, and settles with no row and no object left", async () => {
    const assets = createAssetsStub();
    const { app, db, written } = setup({ assets });
    addListing(db, { ownerOrgId: ORG });
    addPhoto(db);
    await Promise.all(
      IMAGE_KEYS.map((key) =>
        assets.put(key, new Uint8Array([1]), { httpMetadata: { contentType: "image/webp" } }),
      ),
    );
    const request = new Request(`http://localhost${LISTING_PATH}`, {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${await auth.sign(ADMIN)}`,
        origin: TEST_ORIGIN,
        "cf-connecting-ip": TEST_CF_IP,
      },
    });
    const held: Promise<unknown>[] = [];
    setExecutionCtx(request, { waitUntil: (work) => void held.push(work) });
    const { promise: heldAtWrite, resolve: writes } = Promise.withResolvers<number>();
    beforeStatement(db, /^delete from "directory_vendors"/i, () => writes(held.length));
    const answering = app.handle(request);
    expect(await heldAtWrite).toBe(1);
    await held[0];
    expect(written).toHaveLength(1);
    expect(db.select().from(directoryVendors).all()).toEqual([]);
    expect(db.select().from(directoryVendorPhotos).all()).toEqual([]);
    expect(assets._store.size).toBe(0);
    expect((await answering).status).toBe(200);
  });
});

describe("a listing that changes hands while it is deleted", () => {
  it("stays, with its enquiries open and its photos, and none of its objects are named", async () => {
    const { db } = setup();
    insertWedding(db, { id: WEDDING, slug: "mine", displayName: "Mine", owners: [COUPLE] });
    addListing(db, { ownerOrgId: ORG });
    addPhoto(db);
    db.insert(vendors)
      .values({
        id: "ven_1",
        weddingId: WEDDING,
        directoryVendorId: LISTING,
        name: "Fern",
        category: "photography",
        createdAt: NOW,
        updatedAt: NOW,
      })
      .run();
    db.insert(vendorEnquiries)
      .values({
        id: "enq_1",
        weddingId: WEDDING,
        directoryVendorId: LISTING,
        vendorId: "ven_1",
        createdBy: COUPLE,
        lastMessageAt: NOW,
        createdAt: NOW,
        updatedAt: NOW,
      })
      .run();
    const remove = (beforeWrite?: () => Effect.Effect<void>) =>
      Effect.runPromise(
        createDirectoryService()
          .deleteListingForOrg(ORG, LISTING, beforeWrite ? { beforeWrite } : {})
          .pipe(
            Effect.catchTag("ListingNotFound", ({ _tag }) => Effect.succeed(_tag)),
            Effect.provideService(DbService, db),
          ),
      );
    const own = (ownerOrgId: string) =>
      db.update(directoryVendors).set({ ownerOrgId }).where(eq(directoryVendors.id, LISTING)).run();

    expect(await remove(() => Effect.sync(() => void own("org_moss")))).toBe("ListingNotFound");
    expect(db.select().from(directoryVendors).all()).toHaveLength(1);
    expect(db.select().from(directoryVendorPhotos).all()).toHaveLength(1);
    expect(db.select().from(vendorEnquiries).get()?.status).toBe("open");

    own(ORG);
    expect(await remove()).toEqual({
      listingId: LISTING,
      imageKeys: [...IMAGE_KEYS],
    });
    expect(db.select().from(vendorEnquiries).get()?.status).toBe("closed");
  });
});

describe("what the other listing routes answer", () => {
  it("tells someone outside the organisation nothing of its listing or its calendar", async () => {
    const built = setup({ orgMembership: () => Promise.resolve(null) });
    addListing(built.db, { ownerOrgId: ORG });
    for (const read of ["listing", "availability"]) {
      // oxlint-disable-next-line no-await-in-loop
      const answer = await built.send("GET", `/api/vendor/orgs/${ORG}/${read}`);
      expect([read, answer]).toEqual([read, { status: 403, body: { error: "not_org_member" } }]);
    }
  });

  it("answers a save that names no listing with the claim that refused it, though the claim is approved before the answer", async () => {
    const { db, send } = setup();
    addListing(db, { reviewOrgId: ORG });
    afterBatch(db, () => {
      db.update(directoryVendors).set({ ownerOrgId: ORG, reviewOrgId: null }).run();
    });
    const save = { name: "Fern Studio", categories: ["photography"] };
    expect(await send("PUT", `/api/vendor/orgs/${ORG}/listing`, ADMIN, save)).toEqual({
      status: 409,
      body: { error: "listing_awaiting_confirmation" },
    });
    expect(db.select().from(directoryVendors).get()).toMatchObject({
      name: LISTING,
      ownerOrgId: ORG,
      reviewOrgId: null,
    });
  });

  it("answers a couple an empty page where the directory has no listing", async () => {
    const { db, send } = setup();
    insertWedding(db, { id: WEDDING, slug: "mine", displayName: "Mine", owners: [COUPLE] });
    db.update(weddings).set({ tier: "crimson" }).run();
    const page = await send("GET", `/api/organiser/weddings/${WEDDING}/directory`, COUPLE);
    expect(page).toMatchObject({ status: 200, body: { listings: [] } });
  });

  it("answers a listing just claimed with no photos and no packages", async () => {
    const { db } = setup();
    insertWedding(db, { id: WEDDING, slug: "mine", displayName: "Mine", owners: [COUPLE] });
    db.insert(vendors)
      .values({
        id: "ven_1",
        weddingId: WEDDING,
        name: "Fern",
        category: "music",
        createdAt: NOW,
        updatedAt: NOW,
      })
      .run();
    const directory = createDirectoryService();
    const claimed = await Effect.runPromise(
      Effect.gen(function* () {
        const { claimToken } = yield* directory.seedFromCrm(WEDDING, "ven_1", {
          name: "Fern",
          description: null,
          email: "fern@vendor.test",
          phone: null,
          website: null,
          instagram: null,
          locationText: null,
          priceBand: null,
          priceMinMinor: null,
          priceMaxMinor: null,
          categories: ["music"],
        });
        return yield* directory.consumeClaim(claimToken, ORG, ADMIN);
      }).pipe(Effect.provideService(DbService, db)),
    );
    expect(claimed).toMatchObject({ name: "Fern", photos: [], packages: [] });
  });
});
