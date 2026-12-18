import { describe, it, expect, beforeAll, spyOn } from "bun:test";

import { BOOTSTRAP_WEDDING_ID } from "@cire/db";
import { DEV_OWNER_PROFILE_ID } from "@cire/db/seed";
import { Elysia } from "elysia";
import type { AnyElysia } from "elysia";
import { SignJWT, generateKeyPair } from "jose";

import type { Db } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { osnAuth, resolveOsnProfileId } from "../../src/middleware/osn-auth";
import { rateLimitMiddleware } from "../../src/middleware/rate-limit";
import { vendorOrgMember } from "../../src/middleware/vendor-org-member";
import { weddingEditor } from "../../src/middleware/wedding-editor";
import { weddingMember } from "../../src/middleware/wedding-member";
import { weddingOwner, weddingOwnerIncludingDeleted } from "../../src/middleware/wedding-owner";
import { weddingRunSheet } from "../../src/middleware/wedding-run-sheet";
import { weddingSeat } from "../../src/middleware/wedding-seat";
import { weddingTier } from "../../src/middleware/wedding-tier";
import type { OsnOrgMembershipResolver } from "../../src/services/osn-bridge";
import { appRequest, jsonBody, recordStatements } from "../test-helpers";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth, OSN_TEST_ISSUER, type OsnTestAuth } from "../test-helpers/osn-token";

const KID = "test-kid-1";

const limiter = (allowed: boolean) => ({ check: () => allowed });

describe("osnAuth", () => {
  let signKey: CryptoKey;
  let verifyKey: CryptoKey;

  beforeAll(async () => {
    const pair = await generateKeyPair("ES256");
    signKey = pair.privateKey;
    verifyKey = pair.publicKey;
  });

  const options = (db?: TestDb) => ({
    jwksUrl: "http://osn.test/.well-known/jwks.json",
    audience: "osn-access",
    _testKey: verifyKey,
    db,
  });

  function buildApp(db?: TestDb, allowed = true) {
    return new Elysia({ aot: false })
      .use(rateLimitMiddleware(limiter(allowed)))
      .use(osnAuth(options(db)))
      .get("/probe", ({ osnProfileId }) => ({ profileId: osnProfileId ?? null }));
  }

  const mint = (audience = "osn-access", profileId = "usr_test123") =>
    new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: KID })
      .setSubject(profileId)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(signKey);

  it("returns 401 without a credential", async () => {
    const res = await appRequest(buildApp(), "/probe");
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
  });

  it("returns 401 on wrong audience", async () => {
    const res = await appRequest(buildApp(), "/probe", {
      headers: { Authorization: `Bearer ${await mint("some-other-aud")}` },
    });
    expect(res.status).toBe(401);
  });

  it("lets a limiter mounted first refuse before the session lookup", async () => {
    const db = createDb(":memory:");
    const token = await seedOrganiserSession(db, "usr_cookie2");
    const statements = recordStatements(db);
    const res = await appRequest(buildApp(db, false), "/probe", {
      headers: { cookie: `cire_org_session=${token}` },
    });
    expect(res.status).toBe(429);
    expect(statements).toEqual([]);
  });

  it("lets a limiter mounted first refuse before the token's keys are fetched", async () => {
    const fetches = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ error: "unavailable" }, { status: 503 }),
    );
    try {
      const send = async (allowed: boolean) => {
        const jwksUrl = `http://osn.test/${crypto.randomUUID()}/jwks.json`;
        const app = new Elysia({ aot: false })
          .use(rateLimitMiddleware(limiter(allowed)))
          .use(osnAuth({ jwksUrl, audience: "osn-access" }))
          .get("/probe", ({ osnProfileId }) => ({ profileId: osnProfileId ?? null }));
        return appRequest(app, "/probe", {
          headers: { Authorization: `Bearer ${await mint()}` },
        });
      };

      expect((await send(false)).status).toBe(429);
      expect(fetches).not.toHaveBeenCalled();
      expect((await send(true)).status).toBe(401);
      expect(fetches).toHaveBeenCalledTimes(1);
    } finally {
      fetches.mockRestore();
    }
  });

  it("falls back to the bearer token when the organiser cookie is dead", async () => {
    const db = createDb(":memory:");
    const res = await appRequest(buildApp(db), "/probe", {
      headers: {
        cookie: "cire_org_session=not-a-live-session-token",
        Authorization: `Bearer ${await mint("osn-access", "usr_bearer1")}`,
      },
    });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ profileId: "usr_bearer1" });
  });

  it("takes the organiser cookie's profile over a bearer token's", async () => {
    const db = createDb(":memory:");
    const token = await seedOrganiserSession(db, "usr_cookie4");
    const res = await appRequest(buildApp(db), "/probe", {
      headers: {
        cookie: `cire_org_session=${token}`,
        Authorization: `Bearer ${await mint("osn-access", "usr_bearer2")}`,
      },
    });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ profileId: "usr_cookie4" });
  });

  it("refuses a dead organiser cookie", async () => {
    const db = createDb(":memory:");
    const res = await appRequest(buildApp(db), "/probe", {
      headers: { cookie: "cire_org_session=not-a-live-session-token" },
    });
    expect(res.status).toBe(401);
  });
});

describe("role gates behind osnAuth and a limiter mounted first", () => {
  const ORG = "org_probe";

  function countingMembership() {
    let calls = 0;
    const resolve: OsnOrgMembershipResolver = async (orgId, profileId) => {
      calls++;
      return orgId === ORG && profileId === DEV_OWNER_PROFILE_ID ? "admin" : null;
    };
    return { resolve, calls: () => calls };
  }

  const gates: {
    name: string;
    plugins: (db: Db, membership: OsnOrgMembershipResolver) => AnyElysia[];
    allowedStatus: number;
    reads: boolean;
  }[] = [
    {
      name: "weddingMember",
      plugins: (db) => [weddingMember(db)],
      allowedStatus: 200,
      reads: true,
    },
    {
      name: "weddingEditor",
      plugins: (db) => [weddingEditor(db)],
      allowedStatus: 200,
      reads: true,
    },
    { name: "weddingOwner", plugins: (db) => [weddingOwner(db)], allowedStatus: 200, reads: true },
    {
      name: "weddingOwnerIncludingDeleted",
      plugins: (db) => [weddingOwnerIncludingDeleted(db)],
      allowedStatus: 200,
      reads: true,
    },
    {
      name: "weddingRunSheet",
      plugins: (db) => [weddingRunSheet(db)],
      allowedStatus: 200,
      reads: true,
    },
    { name: "weddingSeat", plugins: (db) => [weddingSeat(db)], allowedStatus: 200, reads: true },
    {
      name: "weddingTier behind weddingMember",
      plugins: (db) => [weddingMember(db), weddingTier(db, "gold")],
      allowedStatus: 402,
      reads: true,
    },
    {
      name: "vendorOrgMember",
      plugins: (_db, membership) => [vendorOrgMember(ORG, membership)],
      allowedStatus: 200,
      reads: false,
    },
  ];

  async function send(
    plugins: (db: Db, membership: OsnOrgMembershipResolver) => AnyElysia[],
    allowed: boolean,
  ) {
    const db = createDb(":memory:");
    seedBootstrapWedding(db);
    const token = await seedOrganiserSession(db, DEV_OWNER_PROFILE_ID);
    const membership = countingMembership();
    const app = new Elysia({ aot: false })
      .use(rateLimitMiddleware(limiter(allowed)))
      .use(
        osnAuth({ jwksUrl: "http://osn.test/.well-known/jwks.json", audience: "osn-access", db }),
      )
      .group("/weddings/:weddingId", (group) => {
        let gated: AnyElysia = group;
        for (const plugin of plugins(db, membership.resolve)) gated = gated.use(plugin);
        return gated.get("/probe", () => ({ ok: true }));
      });
    const statements = recordStatements(db);
    const res = await appRequest(app, `/weddings/${BOOTSTRAP_WEDDING_ID}/probe`, {
      headers: { cookie: `cire_org_session=${token}` },
    });
    return { res, statements, membershipCalls: membership.calls() };
  }

  for (const { name, plugins, allowedStatus, reads } of gates) {
    it(`${name}: a refused request costs no query and no membership call`, async () => {
      const { res, statements, membershipCalls } = await send(plugins, false);
      expect(res.status).toBe(429);
      expect(statements).toEqual([]);
      expect(membershipCalls).toBe(0);
    });

    it(`${name}: a request let through runs the gate after the session lookup`, async () => {
      const { res, statements, membershipCalls } = await send(plugins, true);
      expect(res.status).toBe(allowedStatus);
      expect(statements[0]?.sql).toMatch(/from "organiser_sessions"/);
      if (reads) {
        expect(statements.slice(1).some((s) => /"wedding_hosts"/.test(s.sql))).toBe(true);
      } else {
        expect(membershipCalls).toBe(1);
      }
    });
  }
});

describe("resolveOsnProfileId", () => {
  let auth: OsnTestAuth;
  let baseOptions: { jwksUrl: string; audience: string; issuer: string; _testKey: CryptoKey };

  beforeAll(async () => {
    auth = await makeOsnTestAuth();
    baseOptions = {
      jwksUrl: "http://osn.test/.well-known/jwks.json",
      audience: "osn-access",
      issuer: OSN_TEST_ISSUER,
      _testKey: auth.key,
    };
  });

  const request = (headers: Record<string, string>) =>
    new Request("https://api.example.test/realtime/x", { headers });

  it("is undefined with neither", async () => {
    expect(await resolveOsnProfileId(request({}), baseOptions)).toBeUndefined();
  });

  it("enforces strict __Host-cire_org_session when secureCookies is true", async () => {
    const db = createDb(":memory:");
    const token = await seedOrganiserSession(db, "usr_secure_org");
    const bearer = await auth.sign("usr_bearer_fallback");
    const secureOpts = { ...baseOptions, db, secureCookies: true };

    expect(
      await resolveOsnProfileId(
        request({ cookie: `__Host-cire_org_session=${token}` }),
        secureOpts,
      ),
    ).toBe("usr_secure_org");
    expect(
      await resolveOsnProfileId(request({ cookie: `cire_org_session=${token}` }), secureOpts),
    ).toBeUndefined();
    expect(
      await resolveOsnProfileId(
        request({
          cookie: "__Host-cire_org_session=dead-token",
          authorization: `Bearer ${bearer}`,
        }),
        secureOpts,
      ),
    ).toBe("usr_bearer_fallback");
    expect(
      await resolveOsnProfileId(
        request({
          cookie: `cire_org_session=${token}`,
          authorization: `Bearer ${bearer}`,
        }),
        secureOpts,
      ),
    ).toBe("usr_bearer_fallback");

    const secureApp = new Elysia({ aot: false })
      .use(osnAuth(secureOpts))
      .get("/me", ({ osnProfileId }) => ({ osnProfileId }));

    const ok = await appRequest(secureApp, "/me", {
      headers: { cookie: `__Host-cire_org_session=${token}` },
    });
    expect(ok.status).toBe(200);
    expect(await jsonBody(ok)).toEqual({ osnProfileId: "usr_secure_org" });

    const refusedLegacy = await appRequest(secureApp, "/me", {
      headers: { cookie: `cire_org_session=${token}` },
    });
    expect(refusedLegacy.status).toBe(401);

    const bearerOverLegacy = await appRequest(secureApp, "/me", {
      headers: {
        cookie: `cire_org_session=${token}`,
        authorization: `Bearer ${bearer}`,
      },
    });
    expect(bearerOverLegacy.status).toBe(200);
    expect(await jsonBody(bearerOverLegacy)).toEqual({ osnProfileId: "usr_bearer_fallback" });
  });
});
