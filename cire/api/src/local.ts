import { memoryDeletionRecordStore } from "@shared/db-utils/deletion-records";
import { makeResendEmailLive } from "@shared/email";
import { Effect } from "effect";

import { createApp } from "./app";
import { runInD1Session } from "./db/d1-session";
import { effectDbFor } from "./db/effect-handle";
import { localD1Binding } from "./db/local-d1";
import {
  applyE2eGiftList,
  applyE2eOrganiser,
  applyE2eOrganiserAssets,
  applyE2eRsvpDeadline,
  createDb,
  repointDevOwnerSeat,
  seedDb,
} from "./db/setup";
import { localBillingBinding } from "./lib/local-billing";
import { localClientAddress } from "./lib/local-client-address";
import { localStripeOrigins } from "./lib/local-stripe";
import { oidcConfigFromEnv } from "./lib/oidc";
import {
  LOCAL_OWNER_NOTICE_MARK_SECRET,
  memoryOwnerNoticeMarkers,
} from "./lib/owner-notice-markers";
import { localResendConfig } from "./lib/resend-email";
import { siteOriginOptions } from "./lib/web-origin";
import { runCireSync } from "./observability";
import { vendorBillingFlags } from "./services/billing";
import { createAssetsStub } from "./services/invite-assets";
import {
  createOrganiserEmailLookupFromEnv,
  createRemovalBridgeFromEnv,
} from "./services/osn-bridge";
import { createR2Stub } from "./services/r2-imports";
import { createStripeClientFromEnv } from "./services/stripe";
import { stripeConnectOAuthFromEnv } from "./services/stripe-connect-oauth";
import { createZapChatClientFromEnv } from "./services/zap-bridge";

// In memory unless CIRE_LOCAL_DB_PATH names a file, which lets another process
// (the E2E suite) read the rows this server writes. The seed runs on every
// boot, so the file must not exist yet.
const db = createDb(process.env.CIRE_LOCAL_DB_PATH || ":memory:");
// One transaction, for the same reason `createDb` applies its DDL in one.
//
// The seed sets no RSVP deadline. The E2E suite names one (a `YYYY-MM-DD`,
// far in the future) so a flow can move the browser's clock past it while this
// server, on the suite clock, still takes replies. A malformed value throws
// here rather than booting a server with no deadline.
//
// The seed has no gift list. `CIRE_E2E_REGISTRY=1` (the E2E suite) adds a
// second wedding on Gold with a published one, for the gift-list flows, and
// `CIRE_E2E_ORGANISER=1` the weddings of the organiser portal's flows and the
// envelope's (`seedE2eOrganiser`).
db.$client.transaction(() => {
  seedDb(db);
  applyE2eRsvpDeadline(db, process.env);
  applyE2eGiftList(db, process.env);
  applyE2eOrganiser(db, process.env);
})();

// Dev convenience: the in-memory seed gives the sample wedding's owner seat to
// the fixed local dev id (usr_dev_bootstrap_owner — see DEV_OWNER_PROFILE_ID in
// db/setup), so the organiser dashboard lists nothing for a real signed-in
// account. Re-point that seat at your OSN profile id via env so the wedding
// shows up. Find yours in osn.db: SELECT id FROM users WHERE handle=...  (this
// is a post-seed override for the running local server; deployed tiers never
// run this seed.) `repointDevOwnerSeat` says what the profile holds afterwards.
const devOwner = process.env.CIRE_DEV_OWNER_PROFILE_ID;
if (devOwner) {
  repointDevOwnerSeat(db, devOwner);
  runCireSync(
    Effect.logInfo("dev: bootstrap wedding owner seat repointed", { osnProfileId: devOwner }),
  );
}

const origins = (process.env.WEB_ORIGIN ?? "http://localhost:4321,http://localhost:4322")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const port = Number(process.env.PORT ?? 8787);

const r2 = createR2Stub();
const assets = createAssetsStub();
await applyE2eOrganiserAssets(assets, process.env);

// Stripe, key-optional exactly as the Worker is (see index.ts): no
// `STRIPE_SECRET_KEY` and the organiser Connect routes are not mounted, no
// `STRIPE_WEBHOOK_SECRET` and `/api/stripe/webhook` does not exist — and guests
// are offered no money gift, which needs both (the key alone logs a warning at
// boot). No `STRIPE_PLATFORM_WEBHOOK_SECRET` and no tier is for sale (the key
// with a Price id logs a warning at boot). They come from the shell, never from
// a committed file — the webhook secrets in particular are whatever
// `stripe listen` prints for THIS session:
//
//   stripe listen --forward-connect-to localhost:8787/api/stripe/webhook \
//                 --forward-to         localhost:8787/api/stripe/platform-webhook
//   STRIPE_WEBHOOK_SECRET=whsec_… STRIPE_PLATFORM_WEBHOOK_SECRET=whsec_… \
//     bun run --cwd cire/api dev:app
//
// BOTH forwarders, because there are two endpoints and they hear about
// different things. `--forward-connect-to` carries the gift events: those
// happen on the couple's connected account and the handler reads
// `event.account`. `--forward-to` carries the platform's own — an upgrade
// purchase, where cire is the merchant — and that endpoint requires
// `event.account` to be ABSENT.
//
// One `stripe listen` prints ONE signing secret for everything it forwards, so
// locally both variables carry the SAME value. Deployed tiers have two
// dashboard endpoints and therefore two different secrets; that difference is
// what the wrong-secret test pins, and it is a deployed property, not a local
// one. The Worker on a deployed tier sells no tier on one value in both; this
// server does not check.
//
// A stand-in can answer for Stripe: `STRIPE_API_URL` and `STRIPE_CONNECT_URL`,
// loopback origins only (lib/local-stripe.ts), which the E2E suite sets to its
// own. Every call carries the key, so anything else stops this server.
const stripeStandIn = localStripeOrigins({
  STRIPE_API_URL: process.env.STRIPE_API_URL,
  STRIPE_CONNECT_URL: process.env.STRIPE_CONNECT_URL,
});
const stripe = createStripeClientFromEnv(
  { STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY },
  { apiBase: stripeStandIn.apiBase },
);
// Connecting an account the couple already have: the key, the OAuth client id
// and this server's own origin, as the Worker reads them (index.ts).
const stripeOAuth = stripeConnectOAuthFromEnv(
  {
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_CONNECT_CLIENT_ID: process.env.STRIPE_CONNECT_CLIENT_ID,
    CIRE_API_ORIGIN: process.env.CIRE_API_ORIGIN,
  },
  { connectBase: stripeStandIn.connectBase },
);
if (stripeOAuth.gap === "malformed_client_id") {
  runCireSync(
    Effect.logWarning("stripe connect oauth disabled: STRIPE_CONNECT_CLIENT_ID is not a ca_ id"),
  );
}

// Organiser sign-in's JWKS URL. The Worker's boot requires `OSN_JWKS_URL`;
// here an unset one is the issuer's own JWKS path, so the four values that
// name the client are enough to sign an organiser in.
const issuerBase = process.env.OSN_ISSUER_URL?.replace(/\/+$/, "");
const oidcJwksUrl =
  process.env.OSN_JWKS_URL ?? (issuerBase ? `${issuerBase}/.well-known/jwks.json` : undefined);

// The guest, organiser and vendor origins come from WEB_ORIGIN's three
// entries, read as the Worker reads them. Without the organiser and vendor
// entries `createApp` falls back to its PRODUCTION defaults, so every Stripe
// return URL and vendor claim link minted in local dev would point at the live
// portals, and the CSP collector would label local portal reports `other`.
const appOptions: Parameters<typeof createApp>[1] = {
  ...siteOriginOptions(origins),
  allowedOrigins: origins,
  r2,
  assets,
  // No bucket in a local run: the records of erasure requests, and the marks
  // that an erased payout holder's co-owners were told, are kept in this
  // process and go with it.
  deletionRecords: memoryDeletionRecordStore(),
  // Digested under CIRE_OWNER_NOTICE_MARK_SECRET when set, else the fixed local
  // key, which no deployed tier holds.
  ownerNoticeMarkers: memoryOwnerNoticeMarkers(
    process.env.CIRE_OWNER_NOTICE_MARK_SECRET || LOCAL_OWNER_NOTICE_MARK_SECRET,
  ),
  osnJwksUrl: process.env.OSN_JWKS_URL,
  osnIssuerUrl: process.env.OSN_ISSUER_URL,
  osnAudience: process.env.OSN_AUDIENCE,
  // Organiser sign-in, built by the Worker's own function: all five values
  // (the JWKS URL defaulted above) or none, and none is the usual local state.
  // The E2E stack sets them, against its own osn-api. Named one by one: Bun
  // types `process.env` with no property in common with the env interface,
  // which TypeScript refuses as a weak type.
  oidc: oidcConfigFromEnv(
    {
      OSN_ISSUER_URL: process.env.OSN_ISSUER_URL,
      OSN_JWKS_URL: oidcJwksUrl,
      CIRE_API_ORIGIN: process.env.CIRE_API_ORIGIN,
      CIRE_OIDC_CLIENT_ID: process.env.CIRE_OIDC_CLIENT_ID,
      CIRE_OIDC_CLIENT_SECRET: process.env.CIRE_OIDC_CLIENT_SECRET,
    },
    origins,
  ),
  // osn-api's organiser-session revoke, as the Worker reads it: unset, the route
  // answers 503. The E2E stack sets it, to the value it gives its osn-api.
  internalRevokeSecret: process.env.CIRE_INTERNAL_REVOKE_SECRET ?? null,
  // The operator's erasure route, as the Worker reads it: unset, it answers 503.
  operatorErasureSecret: process.env.CIRE_OPERATOR_ERASURE_SECRET ?? null,
  // osn-api's ARC kids, as the Worker checks them: unset, none is checked. The
  // E2E stack sets it, to the value it gives its osn-api.
  osnArcKidSecret: process.env.OSN_ARC_KID_SECRET,
  stripe,
  stripeConnectOAuth: stripeOAuth.oauth,
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? null,
  stripePlatformWebhookSecret: process.env.STRIPE_PLATFORM_WEBHOOK_SECRET ?? null,
  upgradePrices: {
    gold: process.env.STRIPE_UPGRADE_PRICE_GOLD,
    crimson: process.env.STRIPE_UPGRADE_PRICE_CRIMSON,
    crimsonFromGold: process.env.STRIPE_UPGRADE_PRICE_CRIMSON_FROM_GOLD,
  },
  stripeAccountCountry: process.env.STRIPE_ACCOUNT_COUNTRY,
};
// Mail leaves this dev server only for a local Resend emulator; the rule and
// its refusal of a bad override live in lib/resend-email.ts.
const localResend = localResendConfig({
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  RESEND_API_URL: process.env.RESEND_API_URL,
});
if (localResend) {
  appOptions.emailLayer = makeResendEmailLive(localResend);
  // The owners' addresses for the owner notices, from osn-api over ARC, as the
  // Worker finds them (index.ts): all three values or no lookup, and no
  // lookup sends no notice. The E2E stack sets them, with a key its osn-api
  // holds the public half of.
  const lookup = await createOrganiserEmailLookupFromEnv({
    osnApiUrl: process.env.OSN_API_URL,
    arcPrivateKeyJwk: process.env.CIRE_API_ARC_PRIVATE_KEY,
    arcKeyId: process.env.CIRE_API_ARC_KEY_ID,
  });
  if (lookup) appOptions.organiserEmailLookup = lookup;
}

// A host's removal of their Cire data reaches osn-api with the same ARC key the
// lookups above use; unset, its routes answer 503. The E2E stack sets it.
const removalBridge = await createRemovalBridgeFromEnv({
  osnApiUrl: process.env.OSN_API_URL,
  arcPrivateKeyJwk: process.env.CIRE_API_ARC_PRIVATE_KEY,
  arcKeyId: process.env.CIRE_API_ARC_KEY_ID,
});
if (removalBridge) appOptions.accountRemovalBridge = removalBridge;

// Vendor billing's three switches, read as the Worker reads them (index.ts):
// each on only as the exact text `true`. `bun run dev` sets none.
const billingFlags = vendorBillingFlags({
  VENDOR_BILLING_CHECKOUT_ENABLED: process.env.VENDOR_BILLING_CHECKOUT_ENABLED,
  VENDOR_BILLING_ENFORCED: process.env.VENDOR_BILLING_ENFORCED,
  VENDOR_BILLING_INR_ENABLED: process.env.VENDOR_BILLING_INR_ENABLED,
});
appOptions.vendorBillingCheckoutEnabled = billingFlags.checkoutEnabled;
appOptions.vendorBillingEnforced = billingFlags.enforced;
appOptions.vendorBillingInrEnabled = billingFlags.inrEnabled;

// The `BILLING` binding, answered by a stand-in over HTTP: `BILLING_HTTP_URL`,
// a loopback origin only (lib/local-billing.ts), which the E2E suite sets to
// its own. Unset, nothing is bound, and an enforced gate finds billing
// unavailable.
const billingBinding = localBillingBinding({ BILLING_HTTP_URL: process.env.BILLING_HTTP_URL });
if (billingBinding) {
  appOptions.billingBinding = billingBinding;
  runCireSync(Effect.logInfo("dev: billing binding answered by a local stand-in"));
}

// Vendor chat, as the Worker builds it (index.ts), only when
// `CIRE_LOCAL_VENDOR_CHAT` is `true`: the E2E suite sets it, with ZAP_API_URL
// at its Zap stand-in. `bun run dev` sets ZAP_API_URL too, but not the switch,
// so its enquiries to a claimed vendor still answer 503 as they always have.
if (process.env.CIRE_LOCAL_VENDOR_CHAT === "true") {
  const zap = await createZapChatClientFromEnv({
    zapApiUrl: process.env.ZAP_API_URL,
    arcPrivateKeyJwk: process.env.CIRE_API_ARC_PRIVATE_KEY,
    arcKeyId: process.env.CIRE_API_ARC_KEY_ID,
  });
  if (zap) {
    appOptions.enquiryZapClient = zap;
    runCireSync(Effect.logInfo("dev: vendor chat bound"));
  } else {
    runCireSync(
      Effect.logWarning(
        "dev: CIRE_LOCAL_VENDOR_CHAT is on but ZAP_API_URL or the ARC key is missing; no vendor chat",
      ),
    );
  }
}

// The local D1 binding runs over the same bun connection as `db`, so the Effect
// handle and the promise handle see one database, as they do in the test suite.
const localBinding = localD1Binding(db.$client);
appOptions.effectDb = effectDbFor(localBinding, "fetch");

const app = createApp(db, appOptions);

// Only the E2E stack sets this: it keeps the client address a request sends,
// so an organiser's claim can come from the organiser's own address.
const keepSentClientAddress = process.env.CIRE_E2E_CLIENT_ADDRESS === "1";

// Unset, the server listens on every interface, as `bun run dev` always has.
// The E2E stack names a loopback address: its webhook secrets are committed
// placeholders, which must sign nothing another machine sends.
const hostname = process.env.CIRE_LOCAL_HOSTNAME || undefined;

const server = Bun.serve({
  port,
  hostname,
  // Both parameters are contextually typed by `Bun.serve`; naming `Bun.Server`
  // here would need its WebSocket type argument, which this server has not got.
  fetch(request, srv) {
    // Local dev has no Cloudflare edge, so the socket peer stands in for
    // `cf-connecting-ip`, which the fail-closed rate limiter needs on every
    // gated route. Prod (index.ts) is unaffected: Cloudflare sets the real
    // header at the edge. When a sent address is kept: `localClientAddress`.
    const ip = srv.requestIP(request)?.address ?? "127.0.0.1";
    const headers = localClientAddress(request.headers, ip, keepSentClientAddress);
    // Each request runs in its own D1 session, as a Worker request does, so
    // the Effect handle's queries are routed and no lost-session warning fires.
    return runInD1Session(localBinding, () => app.fetch(new Request(request, { headers })));
  },
});
runCireSync(Effect.logInfo("cire-api dev server listening", { port: server.port }));
