import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendorCategories,
  directoryVendors,
  vendorClaims,
  vendors,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq, isNull } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import {
  createDirectoryService,
  ListingAwaitingConfirmation,
  OrgAlreadyHasListing,
} from "../../src/services/directory";
import { beforeStatement } from "../test-helpers";
import { inviteTags } from "../test-helpers/vendor-invite-tags";

const ORG = "org_one";
const BODY = {
  name: "Saved Listing",
  description: null,
  email: "saved@example.com",
  phone: null,
  website: null,
  instagram: null,
  locationText: null,
  priceBand: null,
  priceMinMinor: null,
  priceMaxMinor: null,
  categories: ["florals"],
};

const directory = createDirectoryService();

function setup() {
  const db = createDb(":memory:");
  seedDb(db);
  const run = <A, E>(effect: Effect.Effect<A, E, DbService>) =>
    Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));
  const addListing = (id: string, org: { ownerOrgId?: string; reviewOrgId?: string }) => {
    const now = Temporal.Now.instant();
    db.insert(directoryVendors)
      .values({ id, name: "Rival Listing", ...org, createdAt: now, updatedAt: now })
      .run();
  };
  const listings = () => db.select().from(directoryVendors).all();
  return { db, run, addListing, listings };
}

describe("one listing per organisation", () => {
  it("gives each organisation's first save a listing id of its own", async () => {
    const { run, listings } = setup();

    const first = await run(directory.upsertListingForOrg(ORG, BODY));
    const second = await run(directory.upsertListingForOrg("org_two", BODY));

    expect([first.id, second.id]).toEqual([
      expect.stringMatching(/^dv_.+/),
      expect.stringMatching(/^dv_.+/),
    ]);
    expect(listings().map((row) => row.id)).toEqual([first.id, second.id]);
  });

  it("updates the listing another save made between a first save's read and its write", async () => {
    const { db, run, addListing, listings } = setup();
    beforeStatement(db, /^insert into "directory_vendors"/, () => {
      addListing("dv_rival", { ownerOrgId: ORG });
    });

    const saved = await run(directory.upsertListingForOrg(ORG, BODY));

    expect(saved).toMatchObject({ id: "dv_rival", name: "Saved Listing", listed: "live" });
    expect(listings()).toMatchObject([{ id: "dv_rival", name: "Saved Listing", ownerOrgId: ORG }]);
    expect(db.select().from(directoryVendorCategories).all()).toEqual([
      { directoryVendorId: "dv_rival", category: "florals" },
    ]);
  });

  it("refuses a first save when the organisation's claim is recorded before its write", async () => {
    const { db, run, addListing, listings } = setup();
    beforeStatement(db, /^insert into "directory_vendors"/, () => {
      addListing("dv_claimed", { reviewOrgId: ORG });
    });

    const refused = await run(Effect.flip(directory.upsertListingForOrg(ORG, BODY)));

    expect(refused).toBeInstanceOf(ListingAwaitingConfirmation);
    expect(listings()).toMatchObject([{ id: "dv_claimed", listed: "draft", ownerOrgId: null }]);
    expect(db.select().from(directoryVendorCategories).all()).toEqual([]);
  });

  it("refuses a claim when the organisation gains a listing before the claim is recorded", async () => {
    const { db, run, addListing, listings } = setup();
    const now = Temporal.Now.instant();
    db.insert(vendors)
      .values({
        id: "ven_claimed",
        weddingId: BOOTSTRAP_WEDDING_ID,
        name: "Claimed Vendor",
        category: "florals",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const { claimToken, directoryVendorId } = await run(
      directory.seedFromCrm(BOOTSTRAP_WEDDING_ID, "ven_claimed", BODY, inviteTags()),
    );
    const spare = await run(
      directory.issueClaimForListing({
        id: directoryVendorId,
        ownerOrgId: null,
        reviewOrgId: null,
        email: BODY.email,
        name: BODY.name,
        phone: null,
        claimedByProfileId: null,
        leadForwardEmail: null,
      }),
    );
    beforeStatement(db, /^update "directory_vendors"/, () => {
      addListing("dv_own", { ownerOrgId: ORG });
    });

    const refused = await run(Effect.flip(directory.consumeClaim(claimToken, ORG, "usr_one")));

    expect(refused).toBeInstanceOf(OrgAlreadyHasListing);
    expect(listings().find((row) => row.id === directoryVendorId)).toMatchObject({
      reviewOrgId: null,
      reviewProfileId: null,
      reviewRequestedAt: null,
    });
    expect(
      db.select().from(vendorClaims).where(isNull(vendorClaims.consumedAt)).all(),
    ).toHaveLength(1);
    const later = await run(directory.consumeClaim(spare!.claimToken, "org_two", "usr_two"));
    expect(later.id).toBe(directoryVendorId);
    expect(
      db.select().from(directoryVendors).where(eq(directoryVendors.reviewOrgId, "org_two")).all(),
    ).toHaveLength(1);
  });
});
