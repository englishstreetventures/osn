import { beforeAll, describe, expect, it } from "bun:test";

import { directoryVendors } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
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
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const MEMBER = "usr_me";
const PLAIN_MEMBER = "usr_plain_member";
const STRANGER = "usr_stranger";

const ORG_OK = "org_ok";
const ORG_X = "org_x";

const stubOrgMembership: OsnOrgMembershipResolver = async (orgId, profileId) => {
  if (orgId === ORG_OK && profileId === MEMBER) return "admin";
  if (orgId === ORG_OK && profileId === PLAIN_MEMBER) return "member";
  return null;
};

const stubProfileOrgs: OsnProfileOrgsResolver = async (profileId) => {
  if (profileId !== MEMBER) return [];
  return [
    {
      id: ORG_OK,
      handle: "ok-events",
      name: "OK Events",
      description: null,
      avatarUrl: null,
      ownerId: MEMBER,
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
      createdAt: now,
      updatedAt: now,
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

describe("vendor portal routes", () => {
  describe("PUT /api/vendor/orgs/:orgId/listing", () => {
    it("401 without a token", async () => {
      const res = await req(buildApp(), "PUT", `/api/vendor/orgs/${ORG_OK}/listing`);
      expect(res.status).toBe(401);
    });

    it("403 not_org_member when caller is not a member of the org", async () => {
      const res = await req(
        buildApp(),
        "PUT",
        `/api/vendor/orgs/${ORG_X}/listing`,
        MEMBER,
        LISTING_BODY,
      );
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("not_org_member");
    });

    it("403 not_org_member for a stranger (non-member) calling org_ok", async () => {
      const res = await req(
        buildApp(),
        "PUT",
        `/api/vendor/orgs/${ORG_OK}/listing`,
        STRANGER,
        LISTING_BODY,
      );
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("not_org_member");
    });

    it("403 forbidden when caller is a plain member (non-admin) of org_ok", async () => {
      const { app, db } = buildAppWithDb();
      const res = await req(
        app,
        "PUT",
        `/api/vendor/orgs/${ORG_OK}/listing`,
        PLAIN_MEMBER,
        LISTING_BODY,
      );
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("forbidden");
      const rows = db
        .select()
        .from(directoryVendors)
        .where(eq(directoryVendors.ownerOrgId, ORG_OK))
        .all();
      expect(rows).toHaveLength(0);
    });

    it("200 and returns the listing for an admin of org_ok", async () => {
      const res = await req(
        buildApp(),
        "PUT",
        `/api/vendor/orgs/${ORG_OK}/listing`,
        MEMBER,
        LISTING_BODY,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { listing: ListingDto };
      expect(body.listing).toBeDefined();
      expect(body.listing.name).toBe("Hillside Blooms");
      expect(body.listing.ownerOrgId).toBe(ORG_OK);
    });
  });

  describe("GET /api/vendor/orgs/:orgId/listing", () => {
    it("401 without a token", async () => {
      const res = await req(buildApp(), "GET", `/api/vendor/orgs/${ORG_OK}/listing`);
      expect(res.status).toBe(401);
    });

    it("403 not_org_member for non-member", async () => {
      const res = await req(buildApp(), "GET", `/api/vendor/orgs/${ORG_X}/listing`, MEMBER);
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("not_org_member");
    });

    it("200 with listing=null when no listing exists yet", async () => {
      const res = await req(buildApp(), "GET", `/api/vendor/orgs/${ORG_OK}/listing`, MEMBER);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { listing: ListingDto | null };
      expect(body.listing).toBeNull();
    });

    it("200 with listing after an upsert, readable by both admin and plain member", async () => {
      const app = buildApp();
      await req(app, "PUT", `/api/vendor/orgs/${ORG_OK}/listing`, MEMBER, LISTING_BODY);
      const res = await req(app, "GET", `/api/vendor/orgs/${ORG_OK}/listing`, MEMBER);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { listing: ListingDto };
      expect(body.listing).toBeDefined();
      expect(body.listing.name).toBe("Hillside Blooms");

      const plainRes = await req(app, "GET", `/api/vendor/orgs/${ORG_OK}/listing`, PLAIN_MEMBER);
      expect(plainRes.status).toBe(200);
      const plainBody = (await plainRes.json()) as { listing: ListingDto };
      expect(plainBody.listing.name).toBe("Hillside Blooms");
    });
  });

  describe("GET /api/vendor/orgs", () => {
    it("401 without a token", async () => {
      const res = await req(buildApp(), "GET", "/api/vendor/orgs");
      expect(res.status).toBe(401);
    });

    it("200 with the caller's orgs", async () => {
      const res = await req(buildApp(), "GET", "/api/vendor/orgs", MEMBER);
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
        req(limitedApp, "POST", `/api/vendor/claims/${token}/consume`, MEMBER, { orgId: ORG_OK });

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
      const session = await seedOrganiserSession(db2, MEMBER);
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
    it("401 without a token", async () => {
      const res = await req(
        buildApp(),
        "POST",
        "/api/vendor/claims/some-token/consume",
        undefined,
        {
          orgId: ORG_OK,
        },
      );
      expect(res.status).toBe(401);
    });

    it("403 not_org_member when caller is not a member of the target org", async () => {
      const res = await req(buildApp(), "POST", "/api/vendor/claims/some-token/consume", MEMBER, {
        orgId: ORG_X,
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("not_org_member");
    });

    it("403 forbidden when caller is a plain member (non-admin) consuming a claim, leaving it unconsumed", async () => {
      const { app, db } = buildAppWithDb();
      const { id, token } = await seedClaimable(db);
      const res = await req(app, "POST", `/api/vendor/claims/${token}/consume`, PLAIN_MEMBER, {
        orgId: ORG_OK,
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("forbidden");
      const row = db
        .select({ reviewOrgId: directoryVendors.reviewOrgId })
        .from(directoryVendors)
        .where(eq(directoryVendors.id, id))
        .get();
      expect(row?.reviewOrgId).toBeNull();
    });

    it("410 claim_invalid for an admin consuming an unknown/invalid token", async () => {
      const res = await req(
        buildApp(),
        "POST",
        "/api/vendor/claims/not-a-real-token/consume",
        MEMBER,
        { orgId: ORG_OK },
      );
      expect(res.status).toBe(410);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("claim_invalid");
    });

    it("200 holds the claim: the listing comes back awaiting confirmation, not live", async () => {
      const { app, db } = buildAppWithDb();
      const { id, token } = await seedClaimable(db);
      const res = await req(app, "POST", `/api/vendor/claims/${token}/consume`, MEMBER, {
        orgId: ORG_OK,
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { listing: ListingDto };
      expect(body.listing.id).toBe(id);
      expect(body.listing.awaitingConfirmation).toBe(true);
      expect(body.listing.listed).toBe("draft");
      expect(body.listing.ownerOrgId).toBeNull();

      const read = await req(app, "GET", `/api/vendor/orgs/${ORG_OK}/listing`, MEMBER);
      expect(((await read.json()) as { listing: ListingDto }).listing.awaitingConfirmation).toBe(
        true,
      );

      const put = await req(app, "PUT", `/api/vendor/orgs/${ORG_OK}/listing`, MEMBER, LISTING_BODY);
      expect(put.status).toBe(409);
      expect((await put.json()) as unknown).toEqual({ error: "listing_awaiting_confirmation" });
      expect(
        db.select().from(directoryVendors).where(eq(directoryVendors.id, id)).get()!.listed,
      ).toBe("draft");
    });
  });
});
