import { beforeAll, describe, expect, it } from "bun:test";

import {
  directoryVendorPackages,
  directoryVendorPhotos,
  directoryVendors,
  vendors,
  weddingHosts,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { appRequest, recordStatements, setTier } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_owner";
const VIEWER = "usr_viewer";
const HELPER = "usr_helper";
const VENDOR = "usr_vendor";
const WEDDING = "wed_mine";
const ORG = "org_fern";
const LISTING = "dv_fern";
const NOW = Temporal.Instant.from("2026-06-20T04:00:00.000Z");

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const addListing = (db: TestDb, id: string, over: { listed?: string; ownerOrgId?: string } = {}) =>
  db
    .insert(directoryVendors)
    .values({
      id,
      name: id,
      email: `${id}@vendor.test`,
      listed: "live",
      createdAt: NOW,
      updatedAt: NOW,
      ...over,
    })
    .run();

const addPhotos = (db: TestDb, listingId: string, positions: Record<string, number>) => {
  for (const [name, position] of Object.entries(positions)) {
    const id = `dvp_${listingId}_${name}`;
    db.insert(directoryVendorPhotos)
      .values({
        id,
        directoryVendorId: listingId,
        imageKey: `${id}-full`,
        cardImageKey: `${id}-card`,
        altText: `The ${name} photo`,
        position,
        createdAt: NOW,
      })
      .run();
  }
};

const photo = (listingId: string, name: string) => ({
  id: `dvp_${listingId}_${name}`,
  altText: `The ${name} photo`,
});

const addPackages = (db: TestDb, listingId: string) =>
  db
    .insert(directoryVendorPackages)
    .values([
      { id: `dvk_${listingId}_b`, directoryVendorId: listingId, name: "Album", position: 1 },
      {
        id: `dvk_${listingId}_a`,
        directoryVendorId: listingId,
        name: "Full day",
        description: "Ten hours",
        priceMinor: 320_000,
        currency: "AUD",
        priceKind: "from",
        position: 0,
      },
    ])
    .run();

const packagesOn = (listingId: string) => [
  {
    id: `dvk_${listingId}_a`,
    name: "Full day",
    description: "Ten hours",
    price: { amountMinor: 320_000, currency: "AUD", kind: "from" },
  },
  { id: `dvk_${listingId}_b`, name: "Album", description: null, price: null },
];

function setup() {
  const db = createDb(":memory:");
  insertWedding(db, { id: WEDDING, slug: "mine", displayName: "Mine", owners: [OWNER] });
  setTier(db, WEDDING, "crimson");
  db.insert(weddingHosts)
    .values(
      ([VIEWER, HELPER] as const).map((osnProfileId) => ({
        id: `whost_${osnProfileId}`,
        weddingId: WEDDING,
        osnProfileId,
        addedByOsnProfileId: OWNER,
        role: osnProfileId === VIEWER ? ("viewer" as const) : ("helper" as const),
        createdAt: NOW,
      })),
    )
    .run();
  addListing(db, LISTING, { ownerOrgId: ORG });
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership: (orgId, profileId) =>
      Promise.resolve(orgId === ORG && profileId === VENDOR ? "admin" : null),
  });
  const send = async (method: string, path: string, caller: string, body?: unknown) => {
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
  const couple = `/api/organiser/weddings/${WEDDING}`;
  return {
    db,
    send,
    browse: (caller = OWNER) => send("GET", `${couple}/directory?limit=50`, caller),
    open: (id: string, caller = OWNER) => send("GET", `${couple}/directory/${id}/contact`, caller),
    myVendors: () => send("GET", `${couple}/vendors`, OWNER),
    editVendor: (id: string) =>
      send("PATCH", `${couple}/vendors/${id}`, OWNER, { notes: "Rang them" }),
    orderPhotos: (photoIds: string[]) =>
      send("PUT", `/api/vendor/orgs/${ORG}/listing/photos`, VENDOR, { photoIds }),
  };
}

const coversIn = ({ body }: { body: unknown }) =>
  Object.fromEntries(
    (body as { listings: { id: string; cover: unknown }[] }).listings.map((listing) => [
      listing.id,
      listing.cover,
    ]),
  );

describe("a listing's cover on a page of the directory", () => {
  it("is its first photo, and follows a new order", async () => {
    const { db, browse, open, orderPhotos } = setup();
    addPhotos(db, LISTING, { third: 2, second: 1, first: 0 });
    addListing(db, "dv_level");
    addPhotos(db, "dv_level", { b: 4, a: 4 });
    expect(coversIn(await browse())).toEqual({
      [LISTING]: photo(LISTING, "first"),
      dv_level: photo("dv_level", "a"),
    });

    const order = ["second", "third", "first"].map((name) => photo(LISTING, name));
    expect((await orderPhotos(order.map(({ id }) => id))).status).toBe(200);
    expect(coversIn(await browse())[LISTING]).toEqual(photo(LISTING, "second"));
    expect((await open(LISTING)).body).toMatchObject({ photos: order });
  });

  it("is null for a listing with no photo, beside one that has some", async () => {
    const { db, browse } = setup();
    addListing(db, "dv_moss");
    addPhotos(db, "dv_moss", { only: 0 });
    expect(coversIn(await browse())).toEqual({
      [LISTING]: null,
      dv_moss: photo("dv_moss", "only"),
    });
  });

  it.each([1, 16, 50])("comes from one read, a row a listing, for %d listings", async (count) => {
    const { db, browse } = setup();
    addPhotos(db, LISTING, { a: 0, b: 1, c: 2 });
    for (let i = 1; i < count; i++) {
      addListing(db, `dv_extra_${i}`);
      addPhotos(db, `dv_extra_${i}`, { a: 0, b: 1, c: 2 });
    }
    const statements = recordStatements(db);
    const covers = Object.values(coversIn(await browse()));
    expect(covers).toHaveLength(count);
    expect(covers).not.toContain(null);
    const reads = statements.filter(({ sql }) => sql.includes("directory_vendor_photos"));
    expect(reads.map(({ rowCounts }) => rowCounts)).toEqual([[count]]);
  });
});

describe("a listing a couple opens", () => {
  it("shows its photos and packages while it is live, and nothing once it is not", async () => {
    const { db, browse, open } = setup();
    addPhotos(db, LISTING, { second: 1, first: 0 });
    addPackages(db, LISTING);
    addListing(db, "dv_moss");
    addPhotos(db, "dv_moss", { only: 0 });
    addPackages(db, "dv_moss");
    expect(await open(LISTING)).toEqual({
      status: 200,
      body: {
        contact: { email: `${LISTING}@vendor.test`, phone: null },
        photos: [photo(LISTING, "first"), photo(LISTING, "second")],
        packages: packagesOn(LISTING),
      },
    });

    db.update(directoryVendors)
      .set({ listed: "draft" })
      .where(eq(directoryVendors.id, LISTING))
      .run();
    expect(await open(LISTING)).toEqual({ status: 404, body: { error: "listing_not_found" } });
    expect(Object.keys(coversIn(await browse()))).toEqual(["dv_moss"]);
  });

  it("shows them to a viewer, and not to a helper", async () => {
    const { db, browse, open } = setup();
    addPhotos(db, LISTING, { only: 0 });
    addPackages(db, LISTING);
    expect((await open(LISTING, VIEWER)).body).toMatchObject({
      photos: [photo(LISTING, "only")],
      packages: packagesOn(LISTING),
    });
    expect(coversIn(await browse(VIEWER))).toEqual({ [LISTING]: photo(LISTING, "only") });
    for (const refused of [await open(LISTING, HELPER), await browse(HELPER)]) {
      expect(refused.status).toBe(403);
      expect(refused.body).not.toHaveProperty("photos");
      expect(refused.body).not.toHaveProperty("listings");
    }
  });
});

describe("a couple's vendor whose listing was deleted", () => {
  it("is the only one marked as gone, and no edit answers the mark", async () => {
    const { db, myVendors, editVendor } = setup();
    addListing(db, "dv_draft", { listed: "draft" });
    addListing(db, "dv_deleted");
    db.insert(vendors)
      .values(
        Object.entries({
          ven_by_hand: null,
          ven_deleted: "dv_deleted",
          ven_draft: "dv_draft",
          ven_live: LISTING,
        }).map(([id, directoryVendorId], sortOrder) => ({
          id,
          weddingId: WEDDING,
          directoryVendorId,
          name: id,
          category: "venue",
          sortOrder,
          createdAt: NOW,
          updatedAt: NOW,
        })),
      )
      .run();
    db.delete(directoryVendors).where(eq(directoryVendors.id, "dv_deleted")).run();

    const { vendors: listed } = (await myVendors()).body as {
      vendors: { id: string; directoryVendorId: string | null; listingGone: boolean }[];
    };
    expect(listed.map((row) => [row.id, row.directoryVendorId, row.listingGone])).toEqual([
      ["ven_by_hand", null, false],
      ["ven_deleted", "dv_deleted", true],
      ["ven_draft", "dv_draft", false],
      ["ven_live", LISTING, false],
    ]);
    const edited = await editVendor("ven_deleted");
    expect(edited.status).toBe(200);
    expect(edited.body).not.toHaveProperty("vendor.listingGone");
  });
});
