import { r2DeletionRecordStore } from "@shared/db-utils/deletion-records";
import { memoryDeletionRecordBucket } from "@shared/db-utils/deletion-replay";
import { makeResendEmailLive } from "@shared/email";
import { Effect } from "effect";

import { createApp } from "./app";
import { DbService } from "./db";
import { runInD1Session } from "./db/d1-session";
import { effectDbFor } from "./db/effect-handle";
import { localD1Binding } from "./db/local-d1";
import { applyE2eOrganiserAssets, createDb, repointDevOwnerSeat, seedLocalDb } from "./db/setup";
import { LOCAL_GUEST_LINK_SECRET } from "./lib/guest-comms-links";
import { localAiBinding } from "./lib/local-ai";
import { localBillingBinding } from "./lib/local-billing";
import { createLocalBillingEvents } from "./lib/local-billing-events";
import { localChangeLimiters } from "./lib/local-change-limits";
import { localClientAddress } from "./lib/local-client-address";
import { localStripeOrigins } from "./lib/local-stripe";
import { localSupportBinding } from "./lib/local-support";
import { oidcConfigFromEnv } from "./lib/oidc";
import { DEFAULT_ORGANISER_ORIGIN } from "./lib/organiser-origin";
import { createOwnerNotices } from "./lib/owner-notice-email";
import {
  LOCAL_OWNER_NOTICE_MARK_SECRET,
  memoryOwnerNoticeMarkers,
} from "./lib/owner-notice-markers";
import { localResendConfig } from "./lib/resend-email";
import { supportBotCheck, supportOpen, supportTurnstileVerifier } from "./lib/support-worker";
import { siteOriginOptions } from "./lib/web-origin";
import { runCire, runCireSync } from "./observability";
import { createPurchaseClient, sellsWeddingUpgrades, vendorBillingFlags } from "./services/billing";
import { createAssetsStub } from "./services/invite-assets";
import {
  createBlockCheckFromEnv,
  createHandleResolverFromEnv,
  createOrganiserEmailLookupFromEnv,
  createOrgMembershipResolverFromEnv,
  createProfileDisplayResolverFromEnv,
  createProfileOrgsResolverFromEnv,
  createRemovalBridgeFromEnv,
} from "./services/osn-bridge";
import { createR2Stub } from "./services/r2-imports";
import { createStripeClientFromEnv } from "./services/stripe";
import { stripeConnectOAuthFromEnv } from "./services/stripe-connect-oauth";
import { createPurchaseSettler } from "./services/upgrade-settle";
import { createZapChatClientFromEnv } from "./services/zap-bridge";

const db = createDb(process.env.CIRE_LOCAL_DB_PATH || ":memory:");
const mintedCodes = db.$client.transaction(() => seedLocalDb(db, process.env))();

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

const stripeStandIn = localStripeOrigins({
  STRIPE_API_URL: process.env.STRIPE_API_URL,
  STRIPE_CONNECT_URL: process.env.STRIPE_CONNECT_URL,
});
const stripe = createStripeClientFromEnv(
  { STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY },
  { apiBase: stripeStandIn.apiBase },
);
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

const issuerBase = process.env.OSN_ISSUER_URL?.replace(/\/+$/, "");
const oidcJwksUrl =
  process.env.OSN_JWKS_URL ?? (issuerBase ? `${issuerBase}/.well-known/jwks.json` : undefined);

const deletionRecordBucket = memoryDeletionRecordBucket();

const ownerNoticeMarkSecret =
  process.env.CIRE_OWNER_NOTICE_MARK_SECRET || LOCAL_OWNER_NOTICE_MARK_SECRET;

const appOptions: Parameters<typeof createApp>[1] = {
  ...siteOriginOptions(origins),
  allowedOrigins: origins,
  marketingOrigin: process.env.MARKETING_ORIGIN,
  ...localChangeLimiters(process.env.CIRE_E2E_UNMETERED_CHANGES === "1"),
  r2,
  assets,
  deletionRecords: r2DeletionRecordStore(deletionRecordBucket),
  deletionRecordBucket,
  ownerNoticeMarkers: memoryOwnerNoticeMarkers(ownerNoticeMarkSecret),
  vendorInviteSecret: ownerNoticeMarkSecret,
  guestLinkSecret: process.env.CIRE_GUEST_LINK_SECRET || LOCAL_GUEST_LINK_SECRET,
  apiOrigin: process.env.CIRE_API_ORIGIN,
  osnJwksUrl: process.env.OSN_JWKS_URL,
  osnIssuerUrl: process.env.OSN_ISSUER_URL,
  osnAudience: process.env.OSN_AUDIENCE,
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
  derivedKeySecret: process.env.CIRE_OIDC_CLIENT_SECRET ?? null,
  internalRevokeSecret: process.env.CIRE_INTERNAL_REVOKE_SECRET ?? null,
  operatorErasureSecret: process.env.CIRE_OPERATOR_ERASURE_SECRET ?? null,
  deletionReplaySecret: process.env.CIRE_DELETION_REPLAY_SECRET,
  aiProbe: {
    tier: process.env.OSN_ENV ?? "local",
    secret: process.env.CIRE_AI_PROBE_SECRET ?? null,
  },
  osnArcKidSecret: process.env.OSN_ARC_KID_SECRET,
  stripe,
  stripeConnectOAuth: stripeOAuth.oauth,
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? null,
  weddingUpgradesEnabled: sellsWeddingUpgrades({
    WEDDING_UPGRADES_ENABLED: process.env.WEDDING_UPGRADES_ENABLED,
  }),
  stripeAccountCountry: process.env.STRIPE_ACCOUNT_COUNTRY,
};
const localResend = localResendConfig({
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  RESEND_API_URL: process.env.RESEND_API_URL,
});
if (localResend) {
  appOptions.emailLayer = makeResendEmailLive(localResend);
  const lookup = await createOrganiserEmailLookupFromEnv({
    osnApiUrl: process.env.OSN_API_URL,
    arcPrivateKeyJwk: process.env.CIRE_API_ARC_PRIVATE_KEY,
    arcKeyId: process.env.CIRE_API_ARC_KEY_ID,
  });
  if (lookup) appOptions.organiserEmailLookup = lookup;
}

const removalBridge = await createRemovalBridgeFromEnv({
  osnApiUrl: process.env.OSN_API_URL,
  arcPrivateKeyJwk: process.env.CIRE_API_ARC_PRIVATE_KEY,
  arcKeyId: process.env.CIRE_API_ARC_KEY_ID,
});
if (removalBridge) appOptions.accountRemovalBridge = removalBridge;

const resolveDisplays = await createProfileDisplayResolverFromEnv({
  osnApiUrl: process.env.OSN_API_URL,
  osnIssuerUrl: process.env.OSN_ISSUER_URL,
  arcPrivateKeyJwk: process.env.CIRE_API_ARC_PRIVATE_KEY,
  arcKeyId: process.env.CIRE_API_ARC_KEY_ID,
});
if (resolveDisplays) appOptions.resolveOsnProfileDisplays = resolveDisplays;

const osnReads = {
  osnApiUrl: process.env.OSN_API_URL,
  arcPrivateKeyJwk: process.env.CIRE_API_ARC_PRIVATE_KEY,
  arcKeyId: process.env.CIRE_API_ARC_KEY_ID,
};
const resolveHandle = await createHandleResolverFromEnv(osnReads);
if (resolveHandle) appOptions.resolveOsnProfileByHandle = resolveHandle;
const blockCheck = await createBlockCheckFromEnv(osnReads);
if (blockCheck) appOptions.osnBlockCheck = blockCheck;
appOptions.orgMembership = await createOrgMembershipResolverFromEnv(osnReads);
appOptions.profileOrgs = await createProfileOrgsResolverFromEnv(osnReads);

const billingFlags = vendorBillingFlags({
  VENDOR_BILLING_CHECKOUT_ENABLED: process.env.VENDOR_BILLING_CHECKOUT_ENABLED,
  VENDOR_BILLING_ENFORCED: process.env.VENDOR_BILLING_ENFORCED,
  VENDOR_BILLING_INR_ENABLED: process.env.VENDOR_BILLING_INR_ENABLED,
});
appOptions.vendorBillingCheckoutEnabled = billingFlags.checkoutEnabled;
appOptions.vendorBillingEnforced = billingFlags.enforced;
appOptions.vendorBillingInrEnabled = billingFlags.inrEnabled;

const billingBinding = localBillingBinding({ BILLING_HTTP_URL: process.env.BILLING_HTTP_URL });
if (billingBinding) {
  appOptions.billingBinding = billingBinding;
  runCireSync(Effect.logInfo("dev: billing binding answered by a local billing Worker"));
}

const aiBinding = localAiBinding({ AI_HTTP_URL: process.env.AI_HTTP_URL });
if (aiBinding) {
  appOptions.ai = { binding: aiBinding, expected: true };
  runCireSync(Effect.logInfo("dev: AI binding answered by a local Musubi AI Worker"));
}

const supportBinding = localSupportBinding({ SUPPORT_HTTP_URL: process.env.SUPPORT_HTTP_URL });
if (supportBinding) {
  appOptions.support = {
    binding: supportBinding,
    expected: true,
    open: supportOpen({ SUPPORT_OPEN: process.env.SUPPORT_OPEN }),
  };
  const botCheck = {
    OSN_ENV: process.env.OSN_ENV ?? "local",
    SUPPORT_TURNSTILE_SECRET_KEY: process.env.SUPPORT_TURNSTILE_SECRET_KEY,
  };
  appOptions.supportTurnstileVerifier = supportTurnstileVerifier(botCheck);
  appOptions.supportBotCheck = supportBotCheck(botCheck);
  runCireSync(Effect.logInfo("dev: support binding answered by a local Musubi support Worker"));
}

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

const localBinding = localD1Binding(db.$client);
appOptions.effectDb = effectDbFor(localBinding, "fetch");

const app = createApp(db, appOptions);

const ownerNotices =
  appOptions.organiserEmailLookup && appOptions.emailLayer
    ? createOwnerNotices({
        lookup: appOptions.organiserEmailLookup,
        emailLayer: appOptions.emailLayer,
        portalUrl: (appOptions.organiserOrigin ?? DEFAULT_ORGANISER_ORIGIN).replace(/\/+$/, ""),
      })
    : undefined;
const billingEvents = billingBinding
  ? createLocalBillingEvents({
      settler: createPurchaseSettler({
        purchases: createPurchaseClient(billingBinding),
        notifyRefund: ownerNotices?.refundIssued,
      }),
      run: (effect) =>
        runInD1Session(localBinding, () =>
          runCire(effect.pipe(Effect.provideService(DbService, db))),
        ),
      apiOrigin: process.env.CIRE_API_ORIGIN,
    })
  : null;

const keepSentClientAddress = process.env.CIRE_E2E_CLIENT_ADDRESS === "1";

const hostname = process.env.CIRE_LOCAL_HOSTNAME || undefined;

const server = Bun.serve({
  port,
  hostname,
  // WARNING: Bun closes a connection idle for ten seconds by default, and a client that reuses one as it closes gets ECONNRESET; 255 is the longest it allows.
  idleTimeout: 255,
  async fetch(request, srv) {
    const peer = srv.requestIP(request)?.address ?? null;
    const change = billingEvents
      ? await billingEvents(request, { peer, port: srv.port ?? port })
      : null;
    if (change !== null) return change;
    const headers = localClientAddress(request.headers, peer ?? "127.0.0.1", keepSentClientAddress);
    return runInD1Session(localBinding, () => app.fetch(new Request(request, { headers })));
  },
});
runCireSync(Effect.logInfo("cire-api dev server listening", { port: server.port }));
for (const { code, household, slug } of mintedCodes) {
  const page = `${origins[0] ?? ""}/${slug}`;
  // WARNING: a claim code goes in log text, past the redactor, only because this file never ships.
  runCireSync(Effect.logInfo(`dev: claim code ${code} for ${household} at ${page}`));
}
