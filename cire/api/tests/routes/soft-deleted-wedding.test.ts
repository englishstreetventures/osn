import { beforeAll, describe, expect, it } from "bun:test";

import {
  directoryVendors,
  families,
  registryClaims,
  registryContributions,
  rsvps,
  vendorEnquiries,
  weddings,
} from "@cire/db";
import { memoryDeletionRecordStore } from "@shared/db-utils/deletion-records";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { createAssetsStub } from "../../src/services/invite-assets";
import type { OsnOrgSummary } from "../../src/services/osn-bridge";
import type { StripeClient } from "../../src/services/stripe";
import type { StripeConnectOAuth } from "../../src/services/stripe-connect-oauth";
import type { ZapChatClient } from "../../src/services/zap-bridge";
import { appRequest, jsonBody } from "../test-helpers";
import { type BillingBindingCall, fakeBillingBinding } from "../test-helpers/billing-binding";
import {
  fullWeddingCode,
  fullWeddingKeys,
  fullWeddingStatements,
} from "../test-helpers/full-wedding";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const WID = "wed_net";
const SLUG = `slug-${WID}`;
const OWNER = `usr_owner_${WID}`;
const CODE = fullWeddingCode(WID);
const GUEST = `gst_${WID}`;
const EVENT = `evt_${WID}`;
const ITEM = `ritem_${WID}`;
const ENQUIRY = `enq_${WID}`;
const LISTING = `dv_${WID}`;
const VENDOR_PROFILE = "usr_vendor";
const ORG = "org_vendor";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const LIMITER_OPTIONS = [
  "claimLimiter",
  "claimSessionLimiter",
  "accountLinkLimiter",
  "exportLimiter",
  "rsvpsReadLimiter",
  "changePreviewLimiter",
  "changeApplyLimiter",
  "changeRevertLimiter",
  "giftExportLimiter",
  "archiveLimiter",
  "inviteLimiter",
  "previewLimiter",
  "weddingCreateLimiter",
  "remintLimiter",
  "hostLimiter",
  "weddingLifecycleLimiter",
  "taskWriteLimiter",
  "handleSearchLimiter",
  "cspReportLimiter",
  "vendorPortalLimiter",
  "directoryLimiter",
  "vendorWriteLimiter",
  "vendorListingLimiter",
  "oidcStartLimiter",
  "oidcSessionLimiter",
  "internalRevokeLimiter",
  "digestStopLimiter",
  "guestCommsLinkLimiter",
  "enquiryLimiter",
  "registryPreviewLimiter",
  "registryImageLimiter",
  "registryGuestLimiter",
  "rsvpLimiter",
  "plusOneLimiter",
  "registryContributeLimiter",
  "upgradeLimiter",
  "upgradePollLimiter",
  "unlockCodeLimiter",
  "registryStripeLimiter",
  "stripeOAuthCallbackLimiter",
] as const satisfies readonly (keyof AppOptions)[];

const freshLimiters = (): Partial<AppOptions> =>
  Object.fromEntries(
    LIMITER_OPTIONS.map((name) => [
      name,
      createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    ]),
  );

const unreached = () => Effect.die(new Error("the route net never calls Stripe"));
const stripe: StripeClient = {
  createAccount: unreached,
  createAccountLink: unreached,
  retrieveAccount: unreached,
  createCheckoutSession: unreached,
  retrieveCheckoutSession: unreached,
};
const stripeConnectOAuth: StripeConnectOAuth = {
  clientId: "ca_net",
  redirectUri: "https://api.test/api/organiser/stripe/oauth/callback",
  authorizeUrl: (state) => `https://connect.stripe.com/oauth/authorize?state=${state}`,
  exchangeCode: unreached,
  deauthorize: unreached,
};

type Fixture = {
  db: TestDb;
  app: ReturnType<typeof createApp>;
  cookie: string;
  zapCalls: string[];
  billingCalls: BillingBindingCall[];
};

async function fixture(deleted: boolean): Promise<Fixture> {
  const db = createDb(":memory:");
  for (const statement of fullWeddingStatements(WID)) db.run(statement);
  const now = Temporal.Now.instant();
  db.update(directoryVendors)
    .set({ ownerOrgId: ORG, claimedByProfileId: VENDOR_PROFILE })
    .where(eq(directoryVendors.id, LISTING))
    .run();
  db.update(vendorEnquiries)
    .set({ status: "open", zapChatId: "chat_existing" })
    .where(eq(vendorEnquiries.id, ENQUIRY))
    .run();

  const zapCalls: string[] = [];
  const zap: ZapChatClient = {
    provisionC2bChat: async () => {
      zapCalls.push("provision");
      return { chatId: "chat_new" };
    },
    addC2bMember: async () => {
      zapCalls.push("join");
    },
    sendC2bMessage: async () => {
      zapCalls.push("send");
      return { messageId: "msg_1", createdAt: Temporal.Now.instant().epochMilliseconds };
    },
    listC2bMessages: async () => {
      zapCalls.push("list");
      return { messages: [] };
    },
  };
  const billing = fakeBillingBinding();
  const assets = createAssetsStub();
  for (const key of fullWeddingKeys(WID).assets) {
    await assets.put(key, new Uint8Array([137, 80, 78, 71]), {
      httpMetadata: { contentType: "image/png" },
    });
  }

  const app = createApp(db, {
    deletionRecords: memoryDeletionRecordStore(),
    ...freshLimiters(),
    osnTestKey: auth.key,
    stripe,
    stripeConnectOAuth,
    stripeWebhookSecret: "whsec_net",
    billingBinding: billing.binding,
    weddingUpgradesEnabled: true,
    assets,
    enquiryZapClient: zap,
    orgMembership: async (orgId, profileId) =>
      orgId === ORG && profileId === VENDOR_PROFILE ? "member" : null,
    profileOrgs: async (profileId) =>
      profileId === VENDOR_PROFILE ? [{ id: ORG } as unknown as OsnOrgSummary] : [],
  });

  const claimed = await appRequest(app, "/api/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ publicId: CODE }),
  });
  expect(claimed.status).toBe(200);
  const cookie = `cire_session=${parseSessionToken(claimed.headers.get("Set-Cookie"), false)}`;

  if (deleted) {
    db.update(weddings)
      .set({ deletedAt: now, deletedByOsnProfileId: OWNER })
      .where(eq(weddings.id, WID))
      .run();
  }
  return { db, app, cookie, zapCalls, billingCalls: billing.calls };
}

function snapshot(f: Fixture): string {
  const { db } = f;
  return JSON.stringify({
    opened: db.select({ id: families.id, at: families.firstOpenedAt }).from(families).all(),
    rsvps: db.select().from(rsvps).all(),
    claims: db.select().from(registryClaims).all(),
    gifts: db.select().from(registryContributions).all(),
    enquiries: db.select().from(vendorEnquiries).all(),
    zap: f.zapCalls,
    billing: f.billingCalls,
  });
}

async function send(
  f: Fixture,
  method: string,
  path: string,
  opts: { cookie?: boolean; as?: string; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.Cookie = f.cookie;
  if (opts.as) headers.Authorization = `Bearer ${await auth.sign(opts.as)}`;
  const init: RequestInit = { method, headers };
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(opts.body);
  }
  return appRequest(f.app, path, init);
}

type Row = {
  request: (f: Fixture) => Promise<Response>;
  live: (res: Response, f: Fixture) => Promise<void> | void;
  deleted: (res: Response, f: Fixture) => Promise<void> | void;
};

const status = (code: number) => (res: Response) => {
  expect(res.status).toBe(code);
};
const pastTheGate = (refusal: number) => (res: Response) => {
  expect(res.status).not.toBe(refusal);
  expect(res.status).toBeLessThan(500);
};
const body = (code: number, expected: unknown) => async (res: Response) => {
  expect(res.status).toBe(code);
  expect(await jsonBody(res)).toEqual(expected as never);
};
const UNAUTHORIZED = body(401, { error: "Unauthorized" });

const REQUESTS: Record<string, Row> = {
  "POST /api/claim/": {
    request: (f) => send(f, "POST", "/api/claim", { body: { publicId: CODE } }),
    live: status(200),
    deleted: body(401, { error: "Invalid credentials" }),
  },
  "GET /api/claim/session": {
    request: (f) => send(f, "GET", `/api/claim/session?slug=${SLUG}`, { cookie: true }),
    live: status(200),
    deleted: async (res) => {
      await UNAUTHORIZED(res);
      expect(res.headers.get("Set-Cookie")).toBeNull();
    },
  },
  "POST /api/rsvp/": {
    request: (f) =>
      send(f, "POST", "/api/rsvp", {
        cookie: true,
        body: { rsvps: [{ guestId: GUEST, eventId: EVENT, status: "declined" }] },
      }),
    live: status(200),
    deleted: UNAUTHORIZED,
  },
  "POST /api/claim/member": {
    request: (f) =>
      send(f, "POST", "/api/claim/member", { cookie: true, body: { guestId: GUEST } }),
    live: pastTheGate(401),
    deleted: UNAUTHORIZED,
  },
  "DELETE /api/claim/member": {
    request: (f) => send(f, "DELETE", "/api/claim/member", { cookie: true }),
    live: status(204),
    deleted: UNAUTHORIZED,
  },
  "PUT /api/claim/member/email": {
    request: (f) =>
      send(f, "PUT", "/api/claim/member/email", {
        cookie: true,
        body: { memberGuestId: GUEST, email: "ada@example.test", consentVersion: "x" },
      }),
    live: pastTheGate(401),
    deleted: UNAUTHORIZED,
  },
  "DELETE /api/claim/member/email": {
    request: (f) =>
      send(f, "DELETE", "/api/claim/member/email", {
        cookie: true,
        body: { memberGuestId: GUEST },
      }),
    live: pastTheGate(401),
    deleted: UNAUTHORIZED,
  },
  "PUT /api/plus-one/:guestId": {
    request: (f) =>
      send(f, "PUT", `/api/plus-one/${GUEST}`, { cookie: true, body: { firstName: "Bo" } }),
    live: pastTheGate(401),
    deleted: UNAUTHORIZED,
  },
  "DELETE /api/plus-one/:guestId": {
    request: (f) => send(f, "DELETE", `/api/plus-one/${GUEST}`, { cookie: true }),
    live: pastTheGate(401),
    deleted: UNAUTHORIZED,
  },
  "GET /api/invite/:slug": {
    request: (f) => send(f, "GET", `/api/invite/${SLUG}`),
    live: status(200),
    deleted: status(404),
  },
  "POST /api/invite/resolve": {
    request: (f) => send(f, "POST", "/api/invite/resolve", { body: { slug: SLUG } }),
    live: status(200),
    deleted: status(404),
  },
  "GET /api/invite/:slug/image/:slot": {
    request: (f) => send(f, "GET", `/api/invite/${SLUG}/image/hero`),
    live: status(200),
    deleted: status(404),
  },
  "GET /api/invite/:slug/event/:eventId/image": {
    request: (f) => send(f, "GET", `/api/invite/${SLUG}/event/${EVENT}/image`),
    live: status(200),
    deleted: status(404),
  },
  "GET /api/invite/:slug/registry/image/:name": {
    request: (f) => send(f, "GET", `/api/invite/${SLUG}/registry/image/registry-1`),
    live: status(200),
    deleted: body(404, { error: "registry_not_found" }),
  },
  "GET /api/invite/:slug/registry": {
    request: (f) => send(f, "GET", `/api/invite/${SLUG}/registry`, { cookie: true }),
    live: status(200),
    deleted: UNAUTHORIZED,
  },
  "GET /api/invite/:slug/registry/summary": {
    request: (f) => send(f, "GET", `/api/invite/${SLUG}/registry/summary`, { cookie: true }),
    live: status(200),
    deleted: UNAUTHORIZED,
  },
  "GET /api/invite/:slug/registry/mine": {
    request: (f) => send(f, "GET", `/api/invite/${SLUG}/registry/mine`, { cookie: true }),
    live: status(200),
    deleted: UNAUTHORIZED,
  },
  "POST /api/invite/:slug/registry/items/:itemId/claim": {
    request: (f) =>
      send(f, "POST", `/api/invite/${SLUG}/registry/items/${ITEM}/claim`, {
        cookie: true,
        body: { quantity: 1 },
      }),
    live: pastTheGate(401),
    deleted: UNAUTHORIZED,
  },
  "DELETE /api/invite/:slug/registry/items/:itemId/claim": {
    request: (f) =>
      send(f, "DELETE", `/api/invite/${SLUG}/registry/items/${ITEM}/claim`, { cookie: true }),
    live: pastTheGate(401),
    deleted: UNAUTHORIZED,
  },
  "POST /api/invite/:slug/registry/contribute": {
    request: (f) =>
      send(f, "POST", `/api/invite/${SLUG}/registry/contribute`, {
        cookie: true,
        body: { amount: "50", currency: "AUD" },
      }),
    live: pastTheGate(401),
    deleted: UNAUTHORIZED,
  },
  "DELETE /api/account/link/:guestId": {
    request: (f) => send(f, "DELETE", `/api/account/link/${GUEST}`, { cookie: true }),
    live: pastTheGate(401),
    deleted: UNAUTHORIZED,
  },
  "POST /api/account/link/": {
    request: (f) =>
      send(f, "POST", "/api/account/link", {
        cookie: true,
        as: "usr_guest_account",
        body: { guestId: GUEST },
      }),
    live: body(503, { error: "Account linking is not available" }),
    deleted: status(401),
  },
  "GET /api/vendor/enquiries": {
    request: (f) => send(f, "GET", "/api/vendor/enquiries", { as: VENDOR_PROFILE }),
    live: async (res) => {
      expect(res.status).toBe(200);
      const { enquiries } = (await jsonBody(res)) as { enquiries: { id: string }[] };
      expect(enquiries.map((e) => e.id)).toContain(ENQUIRY);
    },
    deleted: async (res) => {
      expect(res.status).toBe(200);
      const { enquiries } = (await jsonBody(res)) as { enquiries: { id: string }[] };
      expect(enquiries.map((e) => e.id)).not.toContain(ENQUIRY);
    },
  },
  "GET /api/vendor/enquiries/:id/messages": {
    request: (f) =>
      send(f, "GET", `/api/vendor/enquiries/${ENQUIRY}/messages`, { as: VENDOR_PROFILE }),
    live: status(200),
    deleted: status(404),
  },
  "POST /api/vendor/enquiries/:id/messages": {
    request: (f) =>
      send(f, "POST", `/api/vendor/enquiries/${ENQUIRY}/messages`, {
        as: VENDOR_PROFILE,
        body: { message: "We are free." },
      }),
    live: status(201),
    deleted: status(404),
  },
  "POST /api/vendor/enquiries/:id/quote": {
    request: (f) =>
      send(f, "POST", `/api/vendor/enquiries/${ENQUIRY}/quote`, {
        as: VENDOR_PROFILE,
        body: { amountMinor: 120_000, currency: "AUD", seenMinor: null },
      }),
    live: status(201),
    deleted: status(404),
  },
};

const NOT_WEDDING_SCOPED: Record<string, string> = {
  "POST /api/csp-report/": "a browser's CSP report; names no wedding",
  "POST /api/realtime/fallback": "a portal tab's report that push stopped; names no wedding",
  "POST /internal/revoke-organiser-sessions": "revokes one OSN profile's organiser sessions",
  "POST /internal/account-deletion-preview":
    "osn-api's ARC call: lists live weddings by the account's profiles, never by a wedding id it is given",
  "POST /internal/account-deleted":
    "osn-api's ARC call: erases an account's seats and attribution across weddings, deleted ones included, by profile",
  "POST /internal/account-export":
    "osn-api's ARC call: lists the seats an account's profiles hold, by profile, never by a wedding id it is given",
  "POST /internal/erase-cire-data":
    "an operator's erasure of an account's seats and attribution across weddings, deleted ones included, by profile, never by a wedding id it is given",
  "POST /internal/deletion-records/replay":
    "an operator's replay of the deletion records after a restore: reaches the weddings the records list, deleted ones included, by design, never a wedding id the body gives",
  "POST /internal/ai/probe":
    "an operator's test call to the Musubi AI Worker on dev: in a random group, never a wedding",
  "GET /api/rsvp-digest/stop":
    "a signed, seat-scoped digest preference; harmless on a deleted wedding and kept for a restore",
  "POST /api/rsvp-digest/stop":
    "a signed, seat-scoped digest preference; harmless on a deleted wedding and kept for a restore",
  "GET /api/guest-comms/unsubscribe":
    "a sealed, seat-scoped guest email preference; harmless on a deleted wedding and kept for a restore",
  "POST /api/guest-comms/unsubscribe":
    "a sealed, seat-scoped guest email preference; harmless on a deleted wedding and kept for a restore",
  "GET /api/guest-comms/confirm":
    "a sealed, seat-scoped guest email preference; harmless on a deleted wedding and kept for a restore",
  "POST /api/guest-comms/confirm":
    "a sealed, seat-scoped guest email preference; harmless on a deleted wedding and kept for a restore",
  "GET /api/auth/oidc/start": "organiser sign-in",
  "GET /api/auth/oidc/callback": "organiser sign-in",
  "GET /api/auth/session": "organiser sign-in",
  "POST /api/auth/signout": "organiser sign-out",
  "POST /api/claim/signout": "revokes the presented guest token; signing out is always allowed",
  "GET /api/vendor/claims/:token": "reads a listing claim token, not a wedding",
  "POST /api/vendor/claims/:token/consume":
    "puts a listing under operator review and reaches no wedding; the hand-off of buffered enquiries is the daily claim-review sweep, which skips a deleted wedding (tests/services/claim-review.test.ts)",
  "GET /api/vendor/orgs": "a vendor's own orgs",
  "GET /api/vendor/orgs/:orgId/listing": "a vendor org's own listing",
  "PUT /api/vendor/orgs/:orgId/listing": "a vendor org's own listing",
  "GET /api/vendor/orgs/:orgId/availability": "a vendor org's own calendar",
  "PATCH /api/vendor/orgs/:orgId/availability": "a vendor org's own calendar",
  "POST /api/stripe/webhook":
    "money settles into a soft-deleted wedding by decision; tests/routes/stripe-webhook.test.ts",
  "GET /api/organiser/stripe/oauth/callback":
    "Stripe's redirect, which names a wedding only through a state its start minted, and refuses a deleted one before the exchange; tests/routes/registry-stripe-oauth.test.ts",
  "GET /api/organiser/weddings":
    "the caller's own list; its live/deleted split is tests/services/weddings.test.ts",
  "POST /api/organiser/weddings": "creates a new wedding",
  "GET /api/organiser/handle-search": "profile autocomplete; names no wedding",
  "POST /api/organiser/account/removal/preview":
    "the caller's own seats, a deleted wedding's included by design: the removal takes its last seat; tests/routes/organiser-account.test.ts",
  "POST /api/organiser/account/removal/confirmation":
    "asks osn-api for a step-up request; names no wedding",
  "DELETE /api/organiser/account":
    "removes the caller's own seats on every wedding, a deleted one's included by design; tests/routes/organiser-account.test.ts",
  "POST /api/organiser/account/guest-removal/preview":
    "the caller's own guest links, a deleted wedding's included by design: they belong to the person; tests/routes/organiser-account.test.ts",
  "DELETE /api/organiser/account/guest-links":
    "removes the caller's own guest links on every wedding, a deleted one's included by design; tests/routes/organiser-account.test.ts",
  "GET /api/support/open": "whether the open form takes a request; names no wedding",
  "POST /api/support/open":
    "refuses a deleted wedding its slug names; tests/routes/support-open.test.ts",
  "GET /api/support/": "the caller's own unread answers; names no wedding",
  "GET /api/support/tickets": "the caller's own tickets, which stay theirs; names no wedding",
  "POST /api/support/tickets":
    "refuses a deleted wedding its body names; tests/routes/support.test.ts",
  "GET /api/support/tickets/:id": "the caller's own ticket, which stays theirs",
  "POST /api/support/tickets/:id/messages": "the caller's own ticket, which stays theirs",
  "POST /api/support/tickets/:id/close": "the caller's own ticket, which stays theirs",
  "POST /api/organiser/weddings/:weddingId/restore":
    "the one organiser route that must reach a deleted wedding; tests/routes/wedding-lifecycle.test.ts",
};

const ORGANISER_PREFIX = "/api/organiser/weddings/:weddingId";

async function mountedRoutes(): Promise<{ method: string; path: string }[]> {
  const { app } = await fixture(false);
  return app.routes
    .filter((route) => route.method !== "OPTIONS")
    .map((route) => ({ method: route.method, path: route.path }));
}

describe("a soft-deleted wedding, across every mounted route", () => {
  it("has every route outside the organiser prefix classified, and no stale entry", async () => {
    const routes = await mountedRoutes();
    const keys = new Set(routes.map((r) => `${r.method} ${r.path}`));
    const unclassified = routes
      .filter(
        (r) => !(r.path.startsWith(ORGANISER_PREFIX) && r.path !== `${ORGANISER_PREFIX}/restore`),
      )
      .map((r) => `${r.method} ${r.path}`)
      .filter((key) => !(key in REQUESTS) && !(key in NOT_WEDDING_SCOPED));
    expect(unclassified).toEqual([]);
    const stale = [...Object.keys(REQUESTS), ...Object.keys(NOT_WEDDING_SCOPED)].filter(
      (key) => !keys.has(key),
    );
    expect(stale).toEqual([]);
  });

  for (const [route, row] of Object.entries(REQUESTS)) {
    it(`${route}: reaches the live wedding, and refuses the deleted one changing nothing`, async () => {
      const live = await fixture(false);
      await row.live(await row.request(live), live);

      const gone = await fixture(true);
      const before = snapshot(gone);
      await row.deleted(await row.request(gone), gone);
      expect(snapshot(gone)).toBe(before);
    });
  }

  it("answers every organiser route but restore with the gate's wedding_not_found", async () => {
    const f = await fixture(true);
    const organiserRoutes = f.app.routes.filter(
      (route) =>
        route.method !== "OPTIONS" &&
        route.path.startsWith(ORGANISER_PREFIX) &&
        route.path !== `${ORGANISER_PREFIX}/restore`,
    );
    expect(organiserRoutes.length).toBeGreaterThan(90);
    expect(organiserRoutes.map((route) => `${route.method} ${route.path}`)).toEqual(
      expect.arrayContaining([
        `GET ${ORGANISER_PREFIX}/upgrade/catalogue`,
        `POST ${ORGANISER_PREFIX}/upgrade/session`,
        `GET ${ORGANISER_PREFIX}/upgrade/purchases/:purchaseId`,
      ]),
    );
    const wrong: string[] = [];
    for (const route of organiserRoutes) {
      const path = route.path.replace(":weddingId", WID).replace(/:[^/]+/g, "x");
      const res = await send(f, route.method, path, { as: OWNER });
      const answer = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
      if (
        res.status !== 404 ||
        (answer as { error?: string } | null)?.error !== "wedding_not_found"
      ) {
        wrong.push(`${route.method} ${route.path} → ${res.status} ${JSON.stringify(answer)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(f.billingCalls).toEqual([]);
  });

  it("lets the owner through the organiser routes while the wedding is live", async () => {
    const f = await fixture(false);
    const settings = await send(f, "GET", `/api/organiser/weddings/${WID}/settings`, { as: OWNER });
    expect(settings.status).toBe(200);
  });
});
