import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  registryItems,
  registrySettings,
  rsvps,
  weddingHosts,
} from "@cire/db";
import { createStaticFlags } from "@shared/feature-flags";
import { createRateLimiter } from "@shared/rate-limit";
import type { HubNamespace } from "@shared/realtime/server";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { createDb, DEV_OWNER_PROFILE_ID, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { createRealtimeRoute } from "../../src/routes/realtime";
import { createAssetsStub } from "../../src/services/invite-assets";
import { StripeError, type StripeClient } from "../../src/services/stripe";
import { appRequest, jsonBody, setTier } from "../test-helpers";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";
import { allowPlusOne, eventIdsOf, guestNamed } from "../test-helpers/plus-one";

const ORIGIN = "https://invite.cire.test";
const HOST_ORIGIN = "https://host.cire.test";
const SLUG = "cire-wedding";
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03,
]);

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const stubStripe: StripeClient = {
  createAccount: () => Effect.fail(new StripeError({ reason: "unused" })),
  createAccountLink: () => Effect.fail(new StripeError({ reason: "unused" })),
  retrieveAccount: () => Effect.fail(new StripeError({ reason: "unused" })),
  createCheckoutSession: () =>
    Effect.succeed({ id: "cs_https_1", url: "https://checkout.stripe.test/https" }),
  retrieveCheckoutSession: () => Effect.fail(new StripeError({ reason: "unused" })),
  createPlatformCheckoutSession: () => Effect.fail(new StripeError({ reason: "unused" })),
  retrievePlatformCheckoutSession: () => Effect.fail(new StripeError({ reason: "unused" })),
  expirePlatformCheckoutSession: () => Effect.fail(new StripeError({ reason: "unused" })),
  createPlatformRefund: () => Effect.fail(new StripeError({ reason: "unused" })),
  findPlatformRefund: () => Effect.fail(new StripeError({ reason: "unused" })),
  retrievePrice: () => Effect.fail(new StripeError({ reason: "unused" })),
};

async function buildHttpsApp(db: TestDb) {
  const assets = createAssetsStub();
  const limiter = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });
  const app = createApp(db, {
    webOrigin: ORIGIN,
    organiserOrigin: HOST_ORIGIN,
    allowedOrigins: [ORIGIN, HOST_ORIGIN],
    osnTestKey: auth.key,
    flags: createStaticFlags({ "cire.account-linking": true }),
    resolveOsnAccountId: async (profileId) => ({ ok: true, accountId: `acc_${profileId}` }),
    assets,
    stripe: stubStripe,
    stripeWebhookSecret: "whsec_https_test",
    claimLimiter: limiter(),
    claimSessionLimiter: limiter(),
    accountLinkLimiter: limiter(),
    rsvpLimiter: limiter(),
    plusOneLimiter: limiter(),
    registryContributeLimiter: limiter(),
  });
  const bearer = await auth.sign(DEV_OWNER_PROFILE_ID);
  const up = await appRequest(
    app,
    `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/invite/image/footer`,
    {
      method: "POST",
      headers: {
        origin: HOST_ORIGIN,
        authorization: `Bearer ${bearer}`,
        "content-type": "image/png",
      },
      body: PNG,
    },
  );
  expect(up.status).toBe(200);
  return app;
}

async function claimHttps(app: ReturnType<typeof createApp>, publicId: string): Promise<string> {
  const res = await appRequest(app, "/api/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ publicId }),
  });
  expect(res.status).toBe(200);
  const hostHeader = res.headers
    .getAll("set-cookie")
    .find((c) => c.startsWith("__Host-cire_session="));
  const token = parseSessionToken(hostHeader ?? null, true);
  expect(token).not.toBeNull();
  return token!;
}

describe("Cire HTTPS strict __Host- cookie wiring across routes", () => {
  it("account-link POST and DELETE enforce __Host- cookies and rotate to __Host-cire_session", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const app = await buildHttpsApp(db);
    const guestToken = await claimHttps(app, "TESTONE-IVY-AA11");
    const orgToken = await seedOrganiserSession(db, "usr_https_link");
    const ada = guestNamed(db, "Ada");

    const chooseRes = await appRequest(app, "/api/claim/member", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        origin: ORIGIN,
        cookie: `__Host-cire_session=${guestToken}`,
      },
      body: JSON.stringify({ guestId: ada.id }),
    });
    expect(chooseRes.status).toBe(200);

    expect(
      (
        await appRequest(app, "/api/account/link", {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: `cire_session=${guestToken}; __Host-cire_org_session=${orgToken}`,
          },
        })
      ).status,
    ).toBe(401);

    expect(
      (
        await appRequest(app, "/api/account/link", {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: `__Host-cire_session=${guestToken}; cire_org_session=${orgToken}`,
          },
        })
      ).status,
    ).toBe(401);

    const linked = await appRequest(app, "/api/account/link", {
      method: "POST",
      headers: {
        origin: ORIGIN,
        cookie: `__Host-cire_session=${guestToken}; __Host-cire_org_session=${orgToken}`,
      },
    });
    expect(linked.status).toBe(201);
    const rotatedHeaders = linked.headers.getAll("set-cookie");
    const rotatedHost = rotatedHeaders.find((c) => c.startsWith("__Host-cire_session="));
    const clearedLegacy = rotatedHeaders.find((c) => c.startsWith("cire_session=;"));
    expect(rotatedHost).toContain("Secure");
    expect(clearedLegacy).toContain("Max-Age=0");
    expect(clearedLegacy).toContain("Secure");
    const rotatedToken = parseSessionToken(rotatedHost ?? null, true)!;
    expect(rotatedToken).not.toBe(guestToken);

    expect(
      (
        await appRequest(app, `/api/account/link/${ada.id}`, {
          method: "DELETE",
          headers: {
            origin: ORIGIN,
            cookie: `cire_session=${rotatedToken}; __Host-cire_org_session=${orgToken}`,
          },
        })
      ).status,
    ).toBe(401);

    const refusedLegacyOrgUnlink = await appRequest(app, `/api/account/link/${ada.id}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        cookie: `__Host-cire_session=${rotatedToken}; cire_org_session=${orgToken}`,
      },
    });
    expect(refusedLegacyOrgUnlink.status).toBe(403);
    expect(await jsonBody(refusedLegacyOrgUnlink)).toEqual({ error: "not_linked_account" });

    const okUnlink = await appRequest(app, `/api/account/link/${ada.id}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        cookie: `__Host-cire_session=${rotatedToken}; __Host-cire_org_session=${orgToken}`,
      },
    });
    expect(okUnlink.status).toBe(200);
  });

  it("rsvp POST enforces __Host-cire_session and reads __Host-cire_org_session for submittedViaLink", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const app = await buildHttpsApp(db);
    const guestToken = await claimHttps(app, "TESTONE-IVY-AA11");
    const orgToken = await seedOrganiserSession(db, "usr_https_rsvp");
    const ada = guestNamed(db, "Ada");
    const eventId = eventIdsOf(db, ada.id)[0]!;

    await appRequest(app, "/api/claim/member", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        origin: ORIGIN,
        cookie: `__Host-cire_session=${guestToken}`,
      },
      body: JSON.stringify({ guestId: ada.id }),
    });
    const linkRes = await appRequest(app, "/api/account/link", {
      method: "POST",
      headers: {
        origin: ORIGIN,
        cookie: `__Host-cire_session=${guestToken}; __Host-cire_org_session=${orgToken}`,
      },
    });
    expect(linkRes.status).toBe(201);
    const activeToken = parseSessionToken(
      linkRes.headers.getAll("set-cookie").find((c) => c.startsWith("__Host-cire_session=")) ??
        null,
      true,
    )!;

    const rsvpBody = JSON.stringify({
      rsvps: [{ guestId: ada.id, eventId, status: "attending" }],
    });

    expect(
      (
        await appRequest(app, "/api/rsvp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            origin: ORIGIN,
            cookie: `cire_session=${activeToken}`,
          },
          body: rsvpBody,
        })
      ).status,
    ).toBe(401);

    const withLegacyOrg = await appRequest(app, "/api/rsvp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        origin: ORIGIN,
        cookie: `__Host-cire_session=${activeToken}; cire_org_session=${orgToken}`,
      },
      body: rsvpBody,
    });
    expect(withLegacyOrg.status).toBe(200);
    const rowAfterLegacyOrg = db
      .select({ submittedViaLink: rsvps.submittedViaLink })
      .from(rsvps)
      .where(eq(rsvps.guestId, ada.id))
      .get();
    expect(rowAfterLegacyOrg?.submittedViaLink).toBe(false);

    const withHostOrg = await appRequest(app, "/api/rsvp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        origin: ORIGIN,
        cookie: `__Host-cire_session=${activeToken}; __Host-cire_org_session=${orgToken}`,
      },
      body: JSON.stringify({
        rsvps: [{ guestId: ada.id, eventId, status: "declined" }],
      }),
    });
    expect(withHostOrg.status).toBe(200);
    const rowAfterHostOrg = db
      .select({ submittedViaLink: rsvps.submittedViaLink })
      .from(rsvps)
      .where(eq(rsvps.guestId, ada.id))
      .get();
    expect(rowAfterHostOrg?.submittedViaLink).toBe(true);
  });

  it("plus-one PUT and DELETE enforce __Host-cire_session over HTTPS", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const app = await buildHttpsApp(db);
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    const token = await claimHttps(app, "TESTTWO-OAK-BB22");

    expect(
      (
        await appRequest(app, `/api/plus-one/${bo.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            origin: ORIGIN,
            cookie: `cire_session=${token}`,
          },
          body: JSON.stringify({ firstName: "Sam", lastName: "Lee" }),
        })
      ).status,
    ).toBe(401);

    const putOk = await appRequest(app, `/api/plus-one/${bo.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        origin: ORIGIN,
        cookie: `__Host-cire_session=${token}`,
      },
      body: JSON.stringify({ firstName: "Sam", lastName: "Lee" }),
    });
    expect(putOk.status).toBe(200);

    expect(
      (
        await appRequest(app, `/api/plus-one/${bo.id}`, {
          method: "DELETE",
          headers: { origin: ORIGIN, cookie: `cire_session=${token}` },
        })
      ).status,
    ).toBe(401);

    const delOk = await appRequest(app, `/api/plus-one/${bo.id}`, {
      method: "DELETE",
      headers: { origin: ORIGIN, cookie: `__Host-cire_session=${token}` },
    });
    expect(delOk.status).toBe(200);
  });

  it("registry-guest and registry-contribute enforce __Host-cire_session over HTTPS", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    const now = new Date();
    db.insert(registrySettings)
      .values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        published: true,
        cashGiftsEnabled: true,
        stripeAccountId: "acct_https_1",
        stripeConnectedByOsnProfileId: DEV_OWNER_PROFILE_ID,
        stripeChargesEnabled: true,
        stripeDefaultCurrency: "AUD",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(registryItems)
      .values([
        {
          id: "reg_https_item",
          weddingId: BOOTSTRAP_WEDDING_ID,
          title: "Cast Iron Pan",
          quantityWanted: 1,
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "reg_https_fund",
          weddingId: BOOTSTRAP_WEDDING_ID,
          kind: "cash_fund",
          title: "Honeymoon Fund",
          targetMinor: 100_000,
          quantityWanted: 1,
          sortOrder: 1,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const app = await buildHttpsApp(db);
    const token = await claimHttps(app, "TESTONE-IVY-AA11");

    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/registry`, {
          headers: { cookie: `cire_session=${token}` },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/registry`, {
          headers: { cookie: `__Host-cire_session=${token}` },
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/registry/mine`, {
          headers: { cookie: `cire_session=${token}` },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/registry/mine`, {
          headers: { cookie: `__Host-cire_session=${token}` },
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/registry/items/reg_https_item/claim`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            origin: ORIGIN,
            cookie: `cire_session=${token}`,
          },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/registry/items/reg_https_item/claim`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            origin: ORIGIN,
            cookie: `__Host-cire_session=${token}`,
          },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/registry/items/reg_https_item/claim`, {
          method: "DELETE",
          headers: { origin: ORIGIN, cookie: `cire_session=${token}` },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/registry/items/reg_https_item/claim`, {
          method: "DELETE",
          headers: { origin: ORIGIN, cookie: `__Host-cire_session=${token}` },
        })
      ).status,
    ).toBe(200);

    const contributeBody = JSON.stringify({
      itemId: "reg_https_fund",
      amountMinor: 5000,
      currency: "AUD",
      displayName: "Ada",
    });
    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/registry/contribute`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            origin: ORIGIN,
            cookie: `cire_session=${token}`,
          },
          body: contributeBody,
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/registry/contribute`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            origin: ORIGIN,
            cookie: "__Host-cire_session=no-such-session",
          },
          body: contributeBody,
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/registry/contribute`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            origin: ORIGIN,
            cookie: `__Host-cire_session=${token}`,
          },
          body: contributeBody,
        })
      ).status,
    ).toBe(200);
  });

  it("invite session-gated footer image and realtime subscribe enforce __Host- cookies over HTTPS", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const app = await buildHttpsApp(db);
    const guestToken = await claimHttps(app, "TESTONE-IVY-AA11");

    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/image/footer`, {
          headers: { cookie: `cire_session=${guestToken}` },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await appRequest(app, `/api/invite/${SLUG}/image/footer`, {
          headers: { cookie: `__Host-cire_session=${guestToken}` },
        })
      ).status,
    ).toBe(200);

    const orgToken = await seedOrganiserSession(db, DEV_OWNER_PROFILE_ID);
    const hub: HubNamespace = {
      getByName: () => ({
        fetch: async () => new Response(null, { status: 101 }),
        publish: async () => 0,
      }),
    };
    const rtRoute = createRealtimeRoute(db, {
      webOrigin: ORIGIN,
      organiserOrigin: HOST_ORIGIN,
      osnTestKey: auth.key,
      realtimeHub: hub,
      realtimeIpLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
      realtimeLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
    });
    const rtPath = `/realtime/${encodeURIComponent(`cire:wedding:${BOOTSTRAP_WEDDING_ID}`)}`;
    const rtReq = (cookie: string) =>
      new Request(`https://api.cire.test${rtPath}`, {
        headers: {
          "cf-connecting-ip": "203.0.113.20",
          upgrade: "websocket",
          origin: HOST_ORIGIN,
          cookie,
        },
      });

    expect((await rtRoute(rtReq(`cire_org_session=${orgToken}`)))?.status).toBe(401);
    expect((await rtRoute(rtReq(`__Host-cire_org_session=${orgToken}`)))?.status).toBe(101);

    const [hostRow] = db
      .select({ id: weddingHosts.id })
      .from(weddingHosts)
      .where(eq(weddingHosts.weddingId, BOOTSTRAP_WEDDING_ID))
      .all();
    expect(hostRow).toBeDefined();
  });
});
