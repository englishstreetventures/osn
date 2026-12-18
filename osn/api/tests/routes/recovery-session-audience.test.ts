import { passkeys, sessions } from "@osn/db/schema";
import type { Db } from "@osn/db/service";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";

import { now, toDbDate, toEpochSeconds } from "../../src/lib/clock";
import { buildSessionCookies } from "../../src/lib/cookie-session";
import { createGraphRoutes } from "../../src/routes/graph";
import { createOrganisationRoutes } from "../../src/routes/organisation";
import { createRecommendationRoutes } from "../../src/routes/recommendations";
import { createAuthService } from "../../src/services/auth";
import { ACCESS_TOKEN_AUDIENCE } from "../../src/services/auth/constants";
import { NO_ORGANISATION_BILLING } from "../../src/services/organisation-billing";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayerWithSqlite } from "../helpers/db";
import { createAuthRoutes } from "../helpers/routes";
import { mintStepUpToken } from "../helpers/step-up-session";

vi.mock("@simplewebauthn/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@simplewebauthn/server")>();
  return {
    ...actual,
    verifyRegistrationResponse: vi.fn(async () => ({
      verified: true,
      registrationInfo: {
        credential: {
          id: `cred-${Math.random().toString(16).slice(2, 10)}`,
          publicKey: new Uint8Array([1, 2, 3, 4]),
          counter: 0,
          transports: undefined,
        },
        aaguid: "00000000-0000-0000-0000-000000000000",
        credentialBackedUp: false,
        credentialDeviceType: "singleDevice",
      },
    })),
  };
});

const COOKIE_CONFIG = { secure: false } as const;

const FAKE_ATTESTATION = {
  id: "x",
  rawId: "x",
  response: {},
  type: "public-key",
  clientExtensionResults: {},
};

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

describe("the osn-recovery audience at the route boundary", () => {
  let layer: ReturnType<typeof createTestLayerWithSqlite>["layer"];
  let db: ReturnType<typeof createTestLayerWithSqlite>["db"];
  let auth: ReturnType<typeof createAuthService>;
  let authApp: ReturnType<typeof createAuthRoutes>;
  let graphApp: ReturnType<typeof createGraphRoutes>;
  let orgApp: ReturnType<typeof createOrganisationRoutes>;
  let recsApp: ReturnType<typeof createRecommendationRoutes>;

  beforeEach(() => {
    const harness = createTestLayerWithSqlite();
    layer = harness.layer;
    db = harness.db;
    auth = createAuthService(config);
    authApp = createAuthRoutes(config, layer);
    graphApp = createGraphRoutes(config, layer);
    orgApp = createOrganisationRoutes(
      config,
      layer,
      undefined,
      undefined,
      undefined,
      NO_ORGANISATION_BILLING,
    );
    recsApp = createRecommendationRoutes(config, layer);
  });

  const runWithLayer = <A>(eff: Effect.Effect<A, unknown, Db>): Promise<A> =>
    Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, never, never>);

  async function tokensFor(email: string, handle: string) {
    const user = await runWithLayer(auth.registerProfile(email, handle));
    const ordinary = await runWithLayer(
      auth.issueTokens(user.id, user.accountId, user.email, user.handle, user.displayName),
    );
    const restricted = await runWithLayer(
      auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      ),
    );
    return {
      user,
      ordinary: ordinary.accessToken,
      restricted: restricted.accessToken,
      restrictedRefresh: restricted.refreshToken,
    };
  }

  const cookieHeaderFor = (refreshToken: string): string =>
    buildSessionCookies(refreshToken, COOKIE_CONFIG)
      .map((c) => c.split(";")[0])
      .join("; ");

  const seedPasskey = (accountId: string, id: string, credentialId: string) =>
    runWithLayer(
      Effect.promise(() =>
        db.insert(passkeys).values({
          id,
          accountId,
          credentialId,
          publicKey: "AQIDBA==",
          counter: 0,
          transports: null,
          createdAt: toDbDate(now()),
          label: null,
          lastUsedAt: null,
          aaguid: null,
          backupEligible: false,
          backupState: false,
          updatedAt: toEpochSeconds(now()),
        }),
      ),
    );

  it("graph refuses a recovery bearer", async () => {
    const { ordinary, restricted } = await tokensFor("ra-graph@example.com", "ragraph");
    const url = "http://localhost/graph/connections";

    const refused = await graphApp.handle(
      new Request(url, { headers: { Authorization: `Bearer ${restricted}` } }),
    );
    expect(refused.status).toBe(401);

    const allowed = await graphApp.handle(
      new Request(url, { headers: { Authorization: `Bearer ${ordinary}` } }),
    );
    expect(allowed.status).toBe(200);
  });

  it("organisation refuses a recovery bearer", async () => {
    const { ordinary, restricted } = await tokensFor("ra-org@example.com", "raorg");
    const url = "http://localhost/organisations";

    const refused = await orgApp.handle(
      new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${restricted}`, "Content-Type": "application/json" },
        body: JSON.stringify({ handle: "ra_org_one", name: "Org One" }),
      }),
    );
    expect(refused.status).toBe(401);

    const allowed = await orgApp.handle(
      new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${ordinary}`, "Content-Type": "application/json" },
        body: JSON.stringify({ handle: "ra_org_two", name: "Org Two" }),
      }),
    );
    expect(allowed.status).toBe(201);
  });

  it("recommendations refuses a recovery bearer", async () => {
    const { ordinary, restricted } = await tokensFor("ra-recs@example.com", "rarecs");
    const url = "http://localhost/recommendations/connections";

    const refused = await recsApp.handle(
      new Request(url, { headers: { Authorization: `Bearer ${restricted}` } }),
    );
    expect(refused.status).toBe(401);

    const allowed = await recsApp.handle(
      new Request(url, { headers: { Authorization: `Bearer ${ordinary}` } }),
    );
    expect(allowed.status).toBe(200);
  });

  it("POST /profiles/switch refuses a recovery bearer", async () => {
    const { user, ordinary, restricted } = await tokensFor("ra-switch@example.com", "raswitch");
    await seedPasskey(user.accountId, "pk_raswitch0001", "ra-switch-credential");
    const body = JSON.stringify({ profile_id: user.id });

    const refused = await authApp.handle(
      new Request("http://localhost/profiles/switch", {
        method: "POST",
        headers: { Authorization: `Bearer ${restricted}`, "Content-Type": "application/json" },
        body,
      }),
    );
    expect(refused.status).toBe(401);

    const allowed = await authApp.handle(
      new Request("http://localhost/profiles/switch", {
        method: "POST",
        headers: { Authorization: `Bearer ${ordinary}`, "Content-Type": "application/json" },
        body,
      }),
    );
    expect(allowed.status).toBe(200);
  });

  it("POST /login/cross-device/:id/approve refuses a recovery bearer", async () => {
    const { user, ordinary, restricted } = await tokensFor("ra-cdl@example.com", "racdl");
    await seedPasskey(user.accountId, "pk_racdl0000001", "ra-cdl-credential");

    const begun = await authApp.handle(
      new Request("http://localhost/login/cross-device/begin", { method: "POST" }),
    );
    const { requestId, cdlSecret } = (await begun.json()) as {
      requestId: string;
      cdlSecret: string;
    };
    expect(typeof cdlSecret).toBe("string");
    const url = `http://localhost/login/cross-device/${requestId}/approve`;
    const secret = cdlSecret;

    const refused = await authApp.handle(
      new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${restricted}`, "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      }),
    );
    expect(refused.status).toBe(401);

    const stepUpToken = await runWithLayer(
      mintStepUpToken(auth, user.accountId, "passkey", "cross_device_approve"),
    );
    const allowed = await authApp.handle(
      new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${ordinary}`, "Content-Type": "application/json" },
        body: JSON.stringify({ secret, step_up_token: stepUpToken }),
      }),
    );
    expect(allowed.status).toBe(200);
  });

  it("/passkey/register/begin takes a recovery bearer past the step-up gate", async () => {
    const { user, ordinary, restricted } = await tokensFor("ra-enrol@example.com", "raenrol");
    await seedPasskey(user.accountId, "pk_raenrol00001", "ra-enrol-credential");
    const url = "http://localhost/passkey/register/begin";
    const body = JSON.stringify({ profileId: user.id });

    const refused = await authApp.handle(
      new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${ordinary}`, "Content-Type": "application/json" },
        body,
      }),
    );
    expect(refused.status).toBe(400);

    const allowed = await authApp.handle(
      new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${restricted}`, "Content-Type": "application/json" },
        body,
      }),
    );
    expect(allowed.status).toBe(200);
    expect((await allowed.json()) as { challenge?: string }).toHaveProperty("challenge");
  });

  it("a recovery bearer still cannot reach the step-up ceremony it bypasses", async () => {
    const { user, ordinary, restricted } = await tokensFor("ra-stepup@example.com", "rastepup");
    await seedPasskey(user.accountId, "pk_rastepup0001", "ra-stepup-credential");
    const url = "http://localhost/step-up/passkey/begin";

    const refused = await authApp.handle(
      new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${restricted}`, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(refused.status).toBe(401);

    const allowed = await authApp.handle(
      new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${ordinary}`, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(allowed.status).toBe(200);
    const options = (await allowed.json()) as {
      options?: { challenge?: string; allowCredentials?: { id: string }[] };
    };
    expect(options.options?.challenge).toBeTruthy();
    expect(options.options?.allowCredentials?.map((c) => c.id)).toEqual(["ra-stepup-credential"]);
  });

  it("a recovery bearer cannot begin a step-up by emailed link either", async () => {
    const { ordinary, restricted } = await tokensFor("ra-stepup-link@example.com", "rastepuplink");
    const url = "http://localhost/step-up/email/begin";
    const body = JSON.stringify({ purpose: "account_export" });

    const refused = await authApp.handle(
      new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${restricted}`, "Content-Type": "application/json" },
        body,
      }),
    );
    expect(refused.status).toBe(401);

    const allowed = await authApp.handle(
      new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${ordinary}`, "Content-Type": "application/json" },
        body,
      }),
    );
    expect(allowed.status).toBe(200);
    expect((await allowed.json()) as { requestId?: string }).toHaveProperty("requestId");
  });

  it("/passkey/register/complete lifts the restriction on a recovery caller", async () => {
    const { user, restricted, restrictedRefresh } = await tokensFor(
      "ra-complete@example.com",
      "racomplete",
    );
    await seedPasskey(user.accountId, "pk_racomplete01", "ra-complete-credential");
    const headers = {
      Authorization: `Bearer ${restricted}`,
      "Content-Type": "application/json",
      cookie: cookieHeaderFor(restrictedRefresh),
    };

    const begun = await authApp.handle(
      new Request("http://localhost/passkey/register/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({ profileId: user.id }),
      }),
    );
    expect(begun.status).toBe(200);

    const completed = await authApp.handle(
      new Request("http://localhost/passkey/register/complete", {
        method: "POST",
        headers,
        body: JSON.stringify({ profileId: user.id, attestation: FAKE_ATTESTATION }),
      }),
    );
    expect(completed.status).toBe(200);
    expect((await completed.json()) as { passkeyId?: string }).toHaveProperty("passkeyId");

    const rows = await runWithLayer(
      Effect.promise(() =>
        db
          .select()
          .from(sessions)
          .where(eq(sessions.id, auth.hashSessionToken(restrictedRefresh)))
          .limit(1),
      ),
    );
    expect(rows[0]?.restrictedUntil).toBeNull();
    expect(rows[0]?.restrictedAmr).toBeNull();

    const granted = await authApp.handle(
      new Request("http://localhost/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: cookieHeaderFor(restrictedRefresh),
        },
        body: JSON.stringify({ grant_type: "refresh_token" }),
      }),
    );
    expect(granted.status).toBe(200);
    const { access_token } = (await granted.json()) as { access_token: string };
    const claims = JSON.parse(
      Buffer.from(access_token.split(".")[1]!, "base64url").toString("utf8"),
    ) as { aud?: string };
    expect(claims.aud).toBe(ACCESS_TOKEN_AUDIENCE);
  });

  it("/passkey/register/complete answers 409 when it cannot name the caller's session", async () => {
    const { user, restricted, restrictedRefresh } = await tokensFor(
      "ra-stale@example.com",
      "rastale",
    );
    const begun = await authApp.handle(
      new Request("http://localhost/passkey/register/begin", {
        method: "POST",
        headers: { Authorization: `Bearer ${restricted}`, "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: user.id }),
      }),
    );
    expect(begun.status).toBe(200);

    await runWithLayer(
      Effect.promise(() =>
        db.delete(sessions).where(eq(sessions.id, auth.hashSessionToken(restrictedRefresh))),
      ),
    );

    const completed = await authApp.handle(
      new Request("http://localhost/passkey/register/complete", {
        method: "POST",
        headers: { Authorization: `Bearer ${restricted}`, "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: user.id, attestation: FAKE_ATTESTATION }),
      }),
    );
    expect(completed.status).toBe(409);
    expect((await completed.json()) as { error?: string }).toMatchObject({
      error: "session_stale",
    });
  });
});
