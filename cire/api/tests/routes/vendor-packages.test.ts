import { beforeAll, describe, expect, it } from "bun:test";

import { directoryVendorPackages, directoryVendors } from "@cire/db";
import type { PackagePriceKind } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { asc } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import type { OsnOrgMembershipResolver } from "../../src/services/osn-bridge";
import { appRequest, beforeStatement } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const ADMIN = "usr_admin";
const MEMBER = "usr_member";
const ORG = "org_fern";
const LISTING = "dv_fern";
const OTHER_LISTING = "dv_moss";
const NOW = Temporal.Instant.from("2026-06-20T04:00:00.000Z");

const membership: OsnOrgMembershipResolver = (orgId, profileId) => {
  if (orgId !== ORG) return Promise.resolve(null);
  if (profileId === ADMIN) return Promise.resolve("admin");
  return Promise.resolve(profileId === MEMBER ? "member" : null);
};

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

interface SentPackage {
  name: string;
  description: string | null;
  price: { amountMinor: number; currency: string; kind: PackagePriceKind } | null;
}

const FULL_DAY: SentPackage = {
  name: "Full day",
  description: "Ten hours, two photographers",
  price: { amountMinor: 320_000, currency: "AUD", kind: "fixed" },
};
const HALF_DAY: SentPackage = {
  name: "Half day",
  description: null,
  price: { amountMinor: 0, currency: "JPY", kind: "from" },
};
const ALBUM: SentPackage = { name: "Album", description: "Forty pages", price: null };
const BY_HEAD: SentPackage = {
  name: "By the head",
  description: null,
  price: { amountMinor: 9_000_000_000_000, currency: "AUD", kind: "per_person" },
};

const storedRow = (listingId: string, sent: SentPackage, position: number) => ({
  id: `dvk_${listingId}_${position}`,
  directoryVendorId: listingId,
  name: sent.name,
  description: sent.description,
  priceMinor: sent.price?.amountMinor ?? null,
  currency: sent.price?.currency ?? null,
  priceKind: sent.price?.kind ?? null,
  position,
});

const addListing = (db: TestDb, id: string, org: { ownerOrgId?: string; reviewOrgId?: string }) =>
  db
    .insert(directoryVendors)
    .values({ id, name: id, listed: "live", createdAt: NOW, updatedAt: NOW, ...org })
    .run();

function setup() {
  const db = createDb(":memory:");
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership: membership,
    vendorPortalLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
  });
  addListing(db, LISTING, { ownerOrgId: ORG });
  addListing(db, OTHER_LISTING, { ownerOrgId: "org_moss" });
  db.insert(directoryVendorPackages)
    .values([
      storedRow(LISTING, HALF_DAY, 1),
      storedRow(LISTING, FULL_DAY, 0),
      storedRow(OTHER_LISTING, ALBUM, 0),
    ])
    .run();
  const stored = () => ({
    names: db
      .select({ id: directoryVendors.id, name: directoryVendors.name })
      .from(directoryVendors)
      .orderBy(asc(directoryVendors.id))
      .all(),
    packages: db
      .select()
      .from(directoryVendorPackages)
      .orderBy(
        asc(directoryVendorPackages.directoryVendorId),
        asc(directoryVendorPackages.position),
      )
      .all(),
  });
  return { db, app, stored };
}

async function send(
  app: ReturnType<typeof setup>["app"],
  method: "GET" | "PUT",
  caller: string,
  body?: unknown,
) {
  const response = await appRequest(app, `/api/vendor/orgs/${ORG}/listing`, {
    method,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${await auth.sign(caller)}`,
    },
    ...(body === undefined ? null : { body: JSON.stringify(body) }),
  });
  const answer = (await response.json()) as {
    error?: string;
    listing?: { name: string; packages: (SentPackage & { id: string })[] };
  };
  return { status: response.status, ...answer };
}

const saved = (fields: { packages?: unknown } = {}) => ({
  name: "Fern Studio",
  categories: ["photography"],
  ...fields,
});

const withoutIds = (packages: (SentPackage & { id: string })[] | undefined) =>
  packages?.map(({ id: _id, ...sent }) => sent);

describe("the packages on a listing", () => {
  const price = FULL_DAY.price!;
  it.each<[string, unknown]>([
    ["a seventh package", Array.from({ length: 7 }, () => FULL_DAY)],
    ["an empty name", [FULL_DAY, { ...ALBUM, name: "" }]],
    ["a name of 101 characters", [{ ...ALBUM, name: "a".repeat(101) }]],
    ["a description of 1,001 characters", [{ ...ALBUM, description: "a".repeat(1_001) }]],
    ["a negative amount", [{ ...FULL_DAY, price: { ...price, amountMinor: -1 } }]],
    ["part of a minor unit", [{ ...FULL_DAY, price: { ...price, amountMinor: 0.5 } }]],
    [
      "a price with no currency",
      [{ ...FULL_DAY, price: { amountMinor: price.amountMinor, kind: price.kind } }],
    ],
    ["a currency that is no code", [{ ...FULL_DAY, price: { ...price, currency: "dollars" } }]],
    ["an unknown kind of price", [{ ...FULL_DAY, price: { ...price, kind: "per_hour" } }]],
  ])("refuses %s, and changes nothing", async (_what, packages) => {
    const { app, stored } = setup();
    const before = stored();
    expect(await send(app, "PUT", ADMIN, saved({ packages }))).toEqual({
      status: 400,
      error: "Missing or invalid fields",
    });
    expect(stored()).toEqual(before);
  });

  it("stay as they are when a save does not name them", async () => {
    const { app, stored } = setup();
    const { packages } = stored();
    const answer = await send(app, "PUT", ADMIN, saved());
    expect(answer.listing).toMatchObject({
      name: "Fern Studio",
      packages: [
        { id: `dvk_${LISTING}_0`, ...FULL_DAY },
        { id: `dvk_${LISTING}_1`, ...HALF_DAY },
      ],
    });
    expect(stored().packages).toEqual(packages);
  });

  it("all go when a save names none, and another listing keeps its own", async () => {
    const { app, stored } = setup();
    const answer = await send(app, "PUT", ADMIN, saved({ packages: [] }));
    expect(answer.listing?.packages).toEqual([]);
    expect(stored().packages).toEqual([storedRow(OTHER_LISTING, ALBUM, 0)]);
  });

  it("read back in the order they were sent, each with its own price or none", async () => {
    const { app, stored } = setup();
    const first = await send(app, "GET", ADMIN);
    expect(withoutIds(first.listing?.packages)).toEqual([FULL_DAY, HALF_DAY]);

    const longest = { name: "é".repeat(100), description: "é".repeat(1_000), price: null };
    const sent = [BY_HEAD, ALBUM, HALF_DAY, longest, FULL_DAY, ALBUM];
    const answer = await send(app, "PUT", ADMIN, saved({ packages: sent }));
    const answered = answer.listing!.packages;
    expect(withoutIds(answered)).toEqual(sent);
    const ids = answered.map((one) => one.id);
    expect(new Set([...ids, ...first.listing!.packages.map((one) => one.id)]).size).toBe(8);
    expect(ids.every((id) => /^dvk_.{36}$/.test(id))).toBe(true);
    expect((await send(app, "GET", MEMBER)).listing?.packages).toEqual(answered);
    expect(stored().packages).toHaveLength(7);
  });

  it("read back at the length they were sent when half of an emoji was cut off, and save again", async () => {
    const { app } = setup();
    const cut = {
      name: `${"a".repeat(99)}\ud83c`,
      description: `\udf38${"b".repeat(999)}`,
      price: null,
    };
    const answer = await send(app, "PUT", ADMIN, saved({ packages: [cut] }));
    const read = withoutIds((await send(app, "GET", ADMIN)).listing?.packages);
    expect(read).toEqual([
      { name: `${"a".repeat(99)}\ufffd`, description: `\ufffd${"b".repeat(999)}`, price: null },
    ]);
    expect(withoutIds(answer.listing?.packages)).toEqual(read);
    const again = await send(app, "PUT", ADMIN, saved({ packages: read }));
    expect(withoutIds(again.listing?.packages)).toEqual(read);
  });

  it("change for an admin, and not for a member who is not one", async () => {
    const { app, stored } = setup();
    const before = stored();
    const change = saved({ packages: [ALBUM] });
    expect(await send(app, "PUT", MEMBER, change)).toEqual({ status: 403, error: "forbidden" });
    expect(stored()).toEqual(before);
    expect(withoutIds((await send(app, "PUT", ADMIN, change)).listing?.packages)).toEqual([ALBUM]);
  });

  it("stay as they are while a claim of the organisation waits", async () => {
    const { db, app, stored } = setup();
    const { packages } = stored();
    beforeStatement(db, /^insert into "directory_vendor_packages"/, () => {
      addListing(db, "dv_claimed", { reviewOrgId: ORG });
    });
    for (const change of [[ALBUM], []]) {
      expect(await send(app, "PUT", ADMIN, saved({ packages: change }))).toEqual({
        status: 409,
        error: "listing_awaiting_confirmation",
      });
    }
    expect(stored().packages).toEqual(packages);
  });
});
