import { beforeAll, describe, expect, it } from "bun:test";

import {
  directoryVendorCategories,
  directoryVendors,
  vendorAvailability,
  vendorClaims,
} from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { createDirectoryService } from "../../src/services/directory";
import type { ListingDto } from "../../src/services/directory";
import type {
  OsnOrgMembershipResolver,
  OsnProfileOrgsResolver,
} from "../../src/services/osn-bridge";
import { appRequest, recordStatements } from "../test-helpers";
import { instantOf } from "../test-helpers/instant";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const ADMIN = "usr_admin";
const MEMBER = "usr_member";
const STRANGER = "usr_stranger";

const ORG_OK = "org_ok";
const ORG_X = "org_x";

const stubOrgMembership: OsnOrgMembershipResolver = async (orgId, profileId) => {
  if (orgId === ORG_OK && profileId === ADMIN) return "admin";
  if (orgId === ORG_OK && profileId === MEMBER) return "member";
  return null;
};

const stubProfileOrgs: OsnProfileOrgsResolver = async (profileId) => {
  if (profileId !== ADMIN) return [];
  return [
    {
      id: ORG_OK,
      handle: "ok-events",
      name: "OK Events",
      description: null,
      avatarUrl: null,
      ownerId: ADMIN,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ];
};

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function buildApp() {
  const db = createDb(":memory:");
  seedDb(db);
  return createApp(db, {
    osnTestKey: auth.key,
    orgMembership: stubOrgMembership,
    profileOrgs: stubProfileOrgs,
  });
}

function buildAppWithDb() {
  const db = createDb(":memory:");
  seedDb(db);
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership: stubOrgMembership,
    profileOrgs: stubProfileOrgs,
    vendorPortalLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
  });
  return { app, db };
}

async function seedClaimable(db: ReturnType<typeof createDb>) {
  const now = new Date();
  const id = `dv_${crypto.randomUUID()}`;
  db.insert(directoryVendors)
    .values({
      id,
      ownerOrgId: null,
      name: "Claimable",
      listed: "draft",
      createdAt: instantOf(now),
      updatedAt: instantOf(now),
    })
    .run();
  const claim = await Effect.runPromise(
    createDirectoryService()
      .issueClaimForListing({
        id,
        ownerOrgId: null,
        reviewOrgId: null,
        email: "owner@claimable.test",
        name: "Claimable",
        phone: null,
        claimedByProfileId: null,
        leadForwardEmail: null,
      })
      .pipe(Effect.provideService(DbService, db)),
  );
  return { id, token: claim!.claimToken };
}

type App = ReturnType<typeof buildApp>;

async function req(
  app: App,
  method: string,
  path: string,
  profileId?: string,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const LISTING_BODY = {
  name: "Hillside Blooms",
  categories: ["florals"],
  description: "Beautiful floral arrangements",
  email: "contact@hillsideblooms.com",
  phone: null,
  website: null,
  instagram: null,
  locationText: null,
  priceBand: null,
  priceMinMinor: null,
  priceMaxMinor: null,
};

const DEAD_SESSION = `cire_org_session=${"0".repeat(64)}`;

const listingRows = (db: ReturnType<typeof createDb>) => [
  db.select().from(directoryVendors).all(),
  db.select().from(directoryVendorCategories).all(),
  db.select().from(vendorClaims).all(),
];

describe("vendor portal routes", () => {
  describe("PUT /api/vendor/orgs/:orgId/listing", () => {
    it("401 with no credential or a session that is not live, changing no row", async () => {
      const { app, db } = buildAppWithDb();
      const save = (headers: Record<string, string> = {}) =>
        appRequest(app, `/api/vendor/orgs/${ORG_OK}/listing`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(LISTING_BODY),
        });
      const before = listingRows(db);
      expect((await save()).status).toBe(401);
      expect((await save({ cookie: DEAD_SESSION })).status).toBe(401);
      expect(listingRows(db)).toEqual(before);

      const live = `cire_org_session=${await seedOrganiserSession(db, ADMIN)}`;
      expect((await save({ cookie: live })).status).toBe(200);
    });

    it.each([
      { caller: "an admin of another org", org: ORG_X, profileId: ADMIN },
      { caller: "a stranger", org: ORG_OK, profileId: STRANGER },
    ])("403 not_org_member, changing no row, for $caller", async ({ org, profileId }) => {
      const { app, db } = buildAppWithDb();
      const save = (orgId: string, caller: string, name: string) =>
        req(app, "PUT", `/api/vendor/orgs/${orgId}/listing`, caller, { ...LISTING_BODY, name });
      expect((await save(ORG_OK, ADMIN, "Hillside Blooms")).status).toBe(200);
      const before = listingRows(db);
      const res = await save(org, profileId, "Renamed by an outsider");
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("not_org_member");
      expect(listingRows(db)).toEqual(before);
    });

    it("403 forbidden, changing no row, for a member who is not an admin", async () => {
      const { app, db } = buildAppWithDb();
      const path = `/api/vendor/orgs/${ORG_OK}/listing`;
      const save = (profileId: string, name: string) =>
        req(app, "PUT", path, profileId, { ...LISTING_BODY, name });
      const refuses = async () => {
        const before = listingRows(db);
        const res = await save(MEMBER, "Renamed by a member");
        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({ error: "forbidden" });
        expect(listingRows(db)).toEqual(before);
      };
      await refuses();
      expect((await save(ADMIN, "Hillside Blooms")).status).toBe(200);
      await refuses();
    });

    it("200 and returns the listing for an admin of org_ok", async () => {
      const res = await req(
        buildApp(),
        "PUT",
        `/api/vendor/orgs/${ORG_OK}/listing`,
        ADMIN,
        LISTING_BODY,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { listing: ListingDto };
      expect(body.listing).toBeDefined();
      expect(body.listing.name).toBe("Hillside Blooms");
      expect(body.listing.ownerOrgId).toBe(ORG_OK);
    });
  });

  it("saving a listing and redeeming a claim are 413 for a body past 64 KB, changing no row", async () => {
    const { app, db } = buildAppWithDb();
    const { token } = await seedClaimable(db);
    const before = listingRows(db);
    const padding = "a".repeat(65_536);
    for (const [method, path, body] of [
      ["PUT", `/api/vendor/orgs/${ORG_OK}/listing`, LISTING_BODY],
      ["POST", `/api/vendor/claims/${token}/consume`, { orgId: ORG_OK }],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop
      const res = await req(app, method, path, ADMIN, { ...body, padding });
      expect(res.status).toBe(413);
      // eslint-disable-next-line no-await-in-loop
      expect(await res.json()).toEqual({ error: "Payload too large" });
    }
    expect(listingRows(db)).toEqual(before);
  });

  describe("GET /api/vendor/orgs/:orgId/listing", () => {
    it("401 without a token", async () => {
      const res = await req(buildApp(), "GET", `/api/vendor/orgs/${ORG_OK}/listing`);
      expect(res.status).toBe(401);
    });

    it("403 not_org_member for non-member", async () => {
      const res = await req(buildApp(), "GET", `/api/vendor/orgs/${ORG_X}/listing`, ADMIN);
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("not_org_member");
    });

    it("200 with listing=null when no listing exists yet", async () => {
      const res = await req(buildApp(), "GET", `/api/vendor/orgs/${ORG_OK}/listing`, ADMIN);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { listing: ListingDto | null };
      expect(body.listing).toBeNull();
    });

    it("200 with listing after an upsert", async () => {
      const app = buildApp();
      await req(app, "PUT", `/api/vendor/orgs/${ORG_OK}/listing`, ADMIN, LISTING_BODY);
      const res = await req(app, "GET", `/api/vendor/orgs/${ORG_OK}/listing`, ADMIN);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { listing: ListingDto };
      expect(body.listing).toBeDefined();
      expect(body.listing.name).toBe("Hillside Blooms");
    });
  });

  describe("a member who is not an admin", () => {
    it("reads the listing with canEdit false, where an admin reads true, with and without one", async () => {
      const { app } = buildAppWithDb();
      const path = `/api/vendor/orgs/${ORG_OK}/listing`;
      const read = async (profileId: string) => {
        const res = await req(app, "GET", path, profileId);
        expect(res.status).toBe(200);
        return (await res.json()) as { listing: ListingDto | null; canEdit: boolean };
      };
      expect(await read(ADMIN)).toEqual({ listing: null, canEdit: true });
      expect(await read(MEMBER)).toEqual({ listing: null, canEdit: false });

      expect((await req(app, "PUT", path, ADMIN, LISTING_BODY)).status).toBe(200);
      const admin = await read(ADMIN);
      expect(admin).toMatchObject({ listing: { name: "Hillside Blooms" }, canEdit: true });
      expect(await read(MEMBER)).toEqual({ listing: admin.listing, canEdit: false });
    });

    it("still keeps the calendar", async () => {
      const { app, db } = buildAppWithDb();
      await req(app, "PUT", `/api/vendor/orgs/${ORG_OK}/listing`, ADMIN, LISTING_BODY);
      const date = Temporal.Now.plainDateISO("UTC").add({ days: 30 }).toString();
      const res = await req(app, "PATCH", `/api/vendor/orgs/${ORG_OK}/availability`, MEMBER, {
        changes: [{ date, status: "booked" }],
      });
      expect(res.status).toBe(200);
      expect(db.select().from(vendorAvailability).all()).toMatchObject([
        { date, status: "booked" },
      ]);
    });
  });

  describe("GET /api/vendor/orgs", () => {
    it("401 without a token", async () => {
      const res = await req(buildApp(), "GET", "/api/vendor/orgs");
      expect(res.status).toBe(401);
    });

    it("200 with the caller's orgs", async () => {
      const res = await req(buildApp(), "GET", "/api/vendor/orgs", ADMIN);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { organisations: { id: string; name: string }[] };
      expect(body.organisations).toHaveLength(1);
      expect(body.organisations[0]!.id).toBe(ORG_OK);
      expect(body.organisations[0]!.name).toBe("OK Events");
    });

    it("200 with an empty list for a caller who belongs to no org", async () => {
      const res = await req(buildApp(), "GET", "/api/vendor/orgs", STRANGER);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { organisations: unknown[] };
      expect(body.organisations).toHaveLength(0);
    });
  });

  describe("GET /api/vendor/claims/:token", () => {
    it("404 for an unknown token (no auth required)", async () => {
      const res = await req(buildApp(), "GET", "/api/vendor/claims/invalid-token-xyz");
      expect(res.status).toBe(404);
    });

    it("200 with listing summary for a valid token (no auth required)", async () => {
      const { app, db } = buildAppWithDb();
      const { id, token } = await seedClaimable(db);
      const res = await req(app, "GET", `/api/vendor/claims/${token}`);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ listing: { directoryVendorId: id, name: "Claimable" } });
      expect(text).not.toContain("owner@claimable.test");
      expect(text).not.toContain(token);
      const [claim] = db.select().from(vendorClaims).all();
      const sevenDays = Date.now() + 7 * 24 * 60 * 60 * 1000;
      expect(Math.abs(claim!.expiresAt.epochMilliseconds - sevenDays)).toBeLessThan(60_000);
    });
  });

  describe("rate limiting", () => {
    it("applies rate limiting on vendor portal routes", async () => {
      const tightLimiter = createRateLimiter({ maxRequests: 1, windowMs: 60_000 });
      const db2 = createDb(":memory:");
      seedDb(db2);
      const limitedApp = createApp(db2, {
        osnTestKey: auth.key,
        orgMembership: stubOrgMembership,
        vendorPortalLimiter: tightLimiter,
      });
      const first = await req(limitedApp, "GET", `/api/vendor/claims/any-token`);
      expect(first.status).toBe(404);
      const second = await req(limitedApp, "GET", `/api/vendor/claims/any-token`);
      expect(second.status).toBe(429);
    });

    it("limits the claim consume before the org check and any D1 statement", async () => {
      const db2 = createDb(":memory:");
      seedDb(db2);
      const first = await seedClaimable(db2);
      const second = await seedClaimable(db2);
      let orgChecks = 0;
      const countingMembership: OsnOrgMembershipResolver = async (orgId, profileId) => {
        orgChecks++;
        return stubOrgMembership(orgId, profileId);
      };
      const limitedApp = createApp(db2, {
        osnTestKey: auth.key,
        orgMembership: countingMembership,
        profileOrgs: stubProfileOrgs,
        vendorPortalLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      });
      const consume = (token: string) =>
        req(limitedApp, "POST", `/api/vendor/claims/${token}/consume`, ADMIN, { orgId: ORG_OK });

      expect((await consume(first.token)).status).toBe(200);
      expect(orgChecks).toBe(1);

      const statements = recordStatements(db2);
      const limited = await consume(second.token);
      expect(limited.status).toBe(429);
      expect(limited.headers.get("retry-after")).toBe("60");
      expect(orgChecks).toBe(1);
      expect(statements).toHaveLength(0);
      const listing = db2
        .select({ reviewOrgId: directoryVendors.reviewOrgId })
        .from(directoryVendors)
        .where(eq(directoryVendors.id, second.id))
        .get();
      expect(listing?.reviewOrgId).toBeNull();
    });

    it("limits a cookie-signed consume before the session read and anything else", async () => {
      const db2 = createDb(":memory:");
      seedDb(db2);
      const first = await seedClaimable(db2);
      const second = await seedClaimable(db2);
      const session = await seedOrganiserSession(db2, ADMIN);
      let orgChecks = 0;
      const countingMembership: OsnOrgMembershipResolver = async (orgId, profileId) => {
        orgChecks++;
        return stubOrgMembership(orgId, profileId);
      };
      const limitedApp = createApp(db2, {
        osnTestKey: auth.key,
        orgMembership: countingMembership,
        profileOrgs: stubProfileOrgs,
        vendorPortalLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      });
      const consume = (token: string) =>
        appRequest(limitedApp, `/api/vendor/claims/${token}/consume`, {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie: `cire_org_session=${session}` },
          body: JSON.stringify({ orgId: ORG_OK }),
        });

      expect((await consume(first.token)).status).toBe(200);
      const statements = recordStatements(db2);
      const limited = await consume(second.token);
      expect(limited.status).toBe(429);
      expect(orgChecks).toBe(1);
      expect(statements).toHaveLength(0);
    });
  });

  describe("POST /api/vendor/claims/:token/consume", () => {
    it("401 with no credential or a session that is not live, leaving the token for an admin to use", async () => {
      const { app, db } = buildAppWithDb();
      const { token } = await seedClaimable(db);
      const consume = (headers: Record<string, string> = {}) =>
        appRequest(app, `/api/vendor/claims/${token}/consume`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify({ orgId: ORG_OK }),
        });
      const before = listingRows(db);
      expect((await consume()).status).toBe(401);
      expect((await consume({ cookie: DEAD_SESSION })).status).toBe(401);
      expect(listingRows(db)).toEqual(before);

      const live = `cire_org_session=${await seedOrganiserSession(db, ADMIN)}`;
      expect((await consume({ cookie: live })).status).toBe(200);
    });

    it.each([
      { caller: "an admin of another org", org: ORG_X, profileId: ADMIN },
      { caller: "a stranger", org: ORG_OK, profileId: STRANGER },
    ])(
      "403 not_org_member for $caller, leaving the token for an admin to use",
      async ({ org, profileId }) => {
        const { app, db } = buildAppWithDb();
        const { id, token } = await seedClaimable(db);
        const consume = (caller: string, orgId: string) =>
          req(app, "POST", `/api/vendor/claims/${token}/consume`, caller, { orgId });
        const before = listingRows(db);
        const refused = await consume(profileId, org);
        expect(refused.status).toBe(403);
        const body = (await refused.json()) as { error: string };
        expect(body.error).toBe("not_org_member");
        expect(listingRows(db)).toEqual(before);

        const taken = await consume(ADMIN, ORG_OK);
        expect(taken.status).toBe(200);
        expect((await taken.json()) as unknown).toMatchObject({
          listing: { id, awaitingConfirmation: true },
        });
      },
    );

    it("403 forbidden for a member who is not an admin, leaving the token for an admin to use", async () => {
      const { app, db } = buildAppWithDb();
      const { id, token } = await seedClaimable(db);
      const consume = (profileId: string) =>
        req(app, "POST", `/api/vendor/claims/${token}/consume`, profileId, { orgId: ORG_OK });
      const before = listingRows(db);
      const refused = await consume(MEMBER);
      expect(refused.status).toBe(403);
      expect(await refused.json()).toEqual({ error: "forbidden" });
      expect(listingRows(db)).toEqual(before);

      const taken = await consume(ADMIN);
      expect(taken.status).toBe(200);
      expect((await taken.json()) as unknown).toMatchObject({
        listing: { id, awaitingConfirmation: true },
      });
    });

    it("410 claim_invalid for an admin consuming an unknown/invalid token", async () => {
      const res = await req(
        buildApp(),
        "POST",
        "/api/vendor/claims/not-a-real-token/consume",
        ADMIN,
        { orgId: ORG_OK },
      );
      expect(res.status).toBe(410);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("claim_invalid");
    });

    it("200 holds the claim: the listing comes back awaiting confirmation, not live", async () => {
      const { app, db } = buildAppWithDb();
      const { id, token } = await seedClaimable(db);
      const res = await req(app, "POST", `/api/vendor/claims/${token}/consume`, ADMIN, {
        orgId: ORG_OK,
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { listing: ListingDto };
      expect(body.listing.id).toBe(id);
      expect(body.listing.awaitingConfirmation).toBe(true);
      expect(body.listing.listed).toBe("draft");
      expect(body.listing.ownerOrgId).toBeNull();

      const read = await req(app, "GET", `/api/vendor/orgs/${ORG_OK}/listing`, ADMIN);
      expect(((await read.json()) as { listing: ListingDto }).listing.awaitingConfirmation).toBe(
        true,
      );

      const put = await req(app, "PUT", `/api/vendor/orgs/${ORG_OK}/listing`, ADMIN, LISTING_BODY);
      expect(put.status).toBe(409);
      expect((await put.json()) as unknown).toEqual({ error: "listing_awaiting_confirmation" });
      expect(
        db.select().from(directoryVendors).where(eq(directoryVendors.id, id)).get()!.listed,
      ).toBe("draft");
    });
  });
});
