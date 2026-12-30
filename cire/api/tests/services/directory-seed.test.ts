import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendorCategories,
  directoryVendors,
  vendorClaims,
  vendors,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { createDirectoryService } from "../../src/services/directory";
import { inviteTags } from "../test-helpers/vendor-invite-tags";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("directoryService.seedFromCrm rows", () => {
  it("writes each field to its own column, and leaves the rest of the vendor alone", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const added = Temporal.Instant.from("2026-01-05T00:00:00Z");
    const vendor = {
      id: "ven_seed",
      weddingId: BOOTSTRAP_WEDDING_ID,
      directoryVendorId: null,
      name: "CRM name",
      category: "florals",
      status: "booked" as const,
      contactName: "Contact",
      email: "crm@example.com",
      phone: "0400 000 001",
      notes: "Notes",
      quotedMinor: 5,
      sortOrder: 3,
      createdAt: added,
      updatedAt: added,
    };
    const neighbour = { ...vendor, id: "ven_neighbour" };
    db.insert(vendors).values([vendor, neighbour]).run();

    const from = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000;
    const { directoryVendorId } = await Effect.runPromise(
      createDirectoryService()
        .seedFromCrm(
          BOOTSTRAP_WEDDING_ID,
          vendor.id,
          {
            name: "Listing name",
            description: "Description",
            email: "listing@example.com",
            phone: "0400 000 002",
            website: "https://listing.example",
            instagram: "@listing",
            locationText: "Location",
            priceBand: "$$",
            priceMinMinor: 100,
            priceMaxMinor: 200,
            categories: ["florals", "venue"],
          },
          inviteTags(),
        )
        .pipe(Effect.provideService(DbService, db)),
    );
    const until = Temporal.Now.instant().epochMilliseconds;

    const [listing, ...otherListings] = db.select().from(directoryVendors).all();
    expect(otherListings).toEqual([]);
    expect(listing).toEqual({
      id: directoryVendorId,
      ownerOrgId: null,
      name: "Listing name",
      description: "Description",
      email: "listing@example.com",
      phone: "0400 000 002",
      website: "https://listing.example",
      instagram: "@listing",
      locationText: "Location",
      priceBand: "$$",
      priceMinMinor: 100,
      priceMaxMinor: 200,
      listed: "draft",
      leadForwardEmail: null,
      claimedByProfileId: null,
      reviewOrgId: null,
      reviewProfileId: null,
      reviewRequestedAt: null,
      createdAt: expect.any(Temporal.Instant),
      updatedAt: expect.any(Temporal.Instant),
    });
    const at = listing!.createdAt.epochMilliseconds;
    expect(at).toBeGreaterThanOrEqual(from);
    expect(at).toBeLessThanOrEqual(until);
    expect(listing!.updatedAt.epochMilliseconds).toBe(at);

    expect(
      db
        .select()
        .from(directoryVendorCategories)
        .all()
        .toSorted((a, b) => a.category.localeCompare(b.category)),
    ).toEqual([
      { directoryVendorId, category: "florals" },
      { directoryVendorId, category: "venue" },
    ]);
    expect(db.select().from(vendorClaims).all()).toEqual([
      {
        id: expect.stringMatching(/^clm_/),
        directoryVendorId,
        tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        email: "listing@example.com",
        createdAt: Temporal.Instant.fromEpochMilliseconds(at),
        expiresAt: Temporal.Instant.fromEpochMilliseconds(at + 7 * DAY_MS),
        consumedAt: null,
      },
    ]);
    expect(
      db
        .select()
        .from(vendors)
        .all()
        .toSorted((a, b) => b.id.localeCompare(a.id)),
    ).toEqual([
      { ...vendor, directoryVendorId, updatedAt: Temporal.Instant.fromEpochMilliseconds(at) },
      neighbour,
    ]);
  });
});
