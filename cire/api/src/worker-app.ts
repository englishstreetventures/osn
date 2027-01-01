import type { D1Database } from "@cloudflare/workers-types";
import {
  missingDeletionRecordStore,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { createFeatureFlags } from "@shared/feature-flags";
import { parseDeploymentEnvironment } from "@shared/observability/config";
import { createWorkersRateLimiter } from "@shared/rate-limit";
import type { WorkersRateLimitBinding } from "@shared/rate-limit";
import type { TopicHub } from "@shared/realtime/hub";
import { createTurnstileVerifier } from "@shared/turnstile";
import { Effect } from "effect";

import { type AppOptions, createApp } from "./app";
import { createD1Db } from "./db";
import { createSessionRoutedClient, runInD1Session } from "./db/d1-session";
import { effectDbFor } from "./db/effect-handle";
import { parseWeddingIdList } from "./lib/account-linking";
import { type AiBinding, aiExpected } from "./lib/ai-worker";
import { type OpsAlertChannel, opsAlertChannel } from "./lib/guest-mail-alert";
import { oidcConfigFromEnv } from "./lib/oidc";
import { ownerNoticeMarkersFor, workerMarkSecret } from "./lib/owner-notice-markers";
import { registryOutboundLimiters, supportLimiters } from "./lib/registry-limiters";
import { otherEmailConfig, resendEmailConfig, workerEmailLayer } from "./lib/resend-email";
import { runSecretOf } from "./lib/run-secret";
import {
  type SupportBinding,
  supportBotCheck,
  supportExpected,
  supportOpen,
} from "./lib/support-worker";
import { siteOriginOptions } from "./lib/web-origin";
import { runCire } from "./observability";
import { createRealtimeRoute, type RealtimeRoute } from "./routes/realtime";
import { type BillingBinding, sellsWeddingUpgrades, vendorBillingFlags } from "./services/billing";
import {
  createAccountResolverFromEnv,
  createBlockCheckFromEnv,
  createConnectionSearchResolverFromEnv,
  createHandleResolverFromEnv,
  createHandleSearchResolverFromEnv,
  createOrganiserEmailLookupFromEnv,
  createRemovalBridgeFromEnv,
  createOrgMembershipResolverFromEnv,
  createProfileDisplayResolverFromEnv,
  createProfileOrgsResolverFromEnv,
} from "./services/osn-bridge";
import { createStripeClientFromEnv } from "./services/stripe";
import { stripeConnectOAuthFromEnv } from "./services/stripe-connect-oauth";
import { createZapChatClientFromEnv } from "./services/zap-bridge";

export interface Env {
  OSN_ENV?: string;
  DB?: D1Database;
  SHEETS?: R2Bucket;
  ASSETS?: R2Bucket;
  DELETION_RECORDS?: R2Bucket;
  CIRE_OWNER_NOTICE_MARK_SECRET?: string;
  /** Seals the guest email unsubscribe and confirm links; without it no guest email goes. */
  CIRE_GUEST_LINK_SECRET?: string;
  IMAGES?: ImagesBinding;
  WEB_ORIGIN: string;
  /** The marketing site's origin, for the privacy notice an erasure's kept item links, and for the support form there. */
  MARKETING_ORIGIN?: string;
  OSN_JWKS_URL: string;
  OSN_AUDIENCE: string;
  OSN_ISSUER_URL: string;
  CIRE_API_ORIGIN?: string;
  CIRE_OIDC_CLIENT_ID?: string;
  CIRE_OIDC_CLIENT_SECRET?: string;
  OSN_API_URL?: string;
  CIRE_API_ARC_PRIVATE_KEY?: string;
  CIRE_API_ARC_KEY_ID?: string;
  CIRE_INTERNAL_REVOKE_SECRET?: string;
  CIRE_OPERATOR_ERASURE_SECRET?: string;
  CIRE_DELETION_REPLAY_SECRET?: string;
  CIRE_AI_PROBE_SECRET?: string;
  OSN_ARC_KID_SECRET?: string;
  ZAP_API_URL?: string;
  BILLING?: BillingBinding;
  /** The Musubi AI Worker's `CireAi`. */
  AI?: AiBinding;
  /** `"true"` where the tier runs that Worker, so a dropped binding keeps its queue (`lib/ai-worker.ts`). */
  AI_EXPECTED?: string;
  /** The Musubi support Worker's `CireSupport`. */
  SUPPORT?: SupportBinding;
  /** `"true"` where the tier runs that Worker, so a dropped binding keeps its queue (`lib/support-worker.ts`). */
  SUPPORT_EXPECTED?: string;
  /** `"true"` lets a person ask for help (`lib/support-worker.ts`). */
  SUPPORT_OPEN?: string;
  VENDOR_BILLING_CHECKOUT_ENABLED?: string;
  VENDOR_BILLING_ENFORCED?: string;
  VENDOR_BILLING_INR_ENABLED?: string;
  CLAIM_RATE_LIMITER?: WorkersRateLimitBinding;
  CLAIM_SESSION_RATE_LIMITER?: WorkersRateLimitBinding;
  REGISTRY_PREVIEW_RATE_LIMITER?: WorkersRateLimitBinding;
  REGISTRY_IMAGE_RATE_LIMITER?: WorkersRateLimitBinding;
  REGISTRY_THUMB_RATE_LIMITER?: WorkersRateLimitBinding;
  REGISTRY_GUEST_RATE_LIMITER?: WorkersRateLimitBinding;
  SUPPORT_RATE_LIMITER?: WorkersRateLimitBinding;
  SUPPORT_OPEN_RATE_LIMITER?: WorkersRateLimitBinding;
  REALTIME_HUB?: DurableObjectNamespace<TopicHub>;
  TURNSTILE_SECRET_KEY?: string;
  /** Turnstile's secret for the open support form alone, which is shut on a deployed tier without it. */
  SUPPORT_TURNSTILE_SECRET_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_CONNECT_CLIENT_ID?: string;
  WEDDING_UPGRADES_ENABLED?: string;
  STRIPE_ACCOUNT_COUNTRY?: string;
  RESEND_API_KEY?: string;
  RESEND_API_URL?: string;
  /** `true` lets a deployed tier send more than guest email through Resend. */
  CIRE_OTHER_EMAIL_ENABLED?: string;
  CIRE_OPS_EMAIL?: string;
  /** The sender of the operator's alerts through `OPS_EMAIL`. */
  CIRE_OPS_EMAIL_FROM?: string;
  /** Cloudflare's email service, for the alert that Resend is failing. */
  OPS_EMAIL?: OpsAlertChannel["binding"];
  GROWTHBOOK_CLIENT_KEY?: string;
  GROWTHBOOK_API_HOST?: string;
  KV_GB_PAYLOAD?: KVNamespace;
  CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS?: unknown;
  CIRE_R2_RECONCILE_DISABLED?: unknown;
  /** Waiting enquiries the daily run hands off, a whole number from 1 to 100; 10 when unset. */
  ENQUIRY_HANDOFFS_PER_RUN?: string;
  /** Owed enquiry emails the daily run sends, a whole number from 1 to 100; 5 when unset. */
  ENQUIRY_OWED_EMAILS_PER_RUN?: string;
}

// WARNING: read OSN_ENV from the env binding, never process.env, which workerd leaves empty during module evaluation.
/** Whether `env` names a deployed tier rather than local development. */
export const isDeployedTier = (env: Env): boolean => env.OSN_ENV !== "local";

/** Whether `env` is deployed but names no tier OSN_ENV knows. */
export const isUnnamedTier = (env: Env): boolean =>
  env.OSN_ENV !== "local" && parseDeploymentEnvironment(env.OSN_ENV) === "local";

/** Logs that the Worker serves as a deployed tier with no tier named. */
export const logUnnamedTier = () =>
  runCire(
    Effect.logError("OSN_ENV is absent or names no tier: serving as a deployed tier", {
      detail:
        "set OSN_ENV to local, dev, staging or production; until then logs use the local format and no operator alert is sent",
    }),
  );

/** Where `env`'s operator hears that guest email is failing, if anywhere. */
export const opsAlertChannelOf = (env: Env): OpsAlertChannel | null =>
  opsAlertChannel({ ...env, tier: parseDeploymentEnvironment(env.OSN_ENV) });

/** The origins `WEB_ORIGIN` lists. */
export const originsOf = (env: Env): string[] =>
  env.WEB_ORIGIN.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

/** What {@link buildWorker} builds once per isolate. */
export interface BuiltWorker {
  readonly app: ReturnType<typeof createApp>;
  readonly realtime: RealtimeRoute;
}

/**
 * Build the app and the realtime route for this isolate from the `env`
 * binding and its database. `fetch` checks the required vars and bindings
 * before this runs.
 */
export async function buildWorker(env: Env, d1: D1Database): Promise<BuiltWorker> {
  const origins = originsOf(env);
  if (isUnnamedTier(env)) await logUnnamedTier();
  const db = createD1Db(createSessionRoutedClient(d1, "fetch"));
  const resolveOsnAccountId =
    (await createAccountResolverFromEnv({
      osnApiUrl: env.OSN_API_URL,
      arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
      arcKeyId: env.CIRE_API_ARC_KEY_ID,
    })) ?? undefined;
  const resolveOsnProfileByHandle =
    (await createHandleResolverFromEnv({
      osnApiUrl: env.OSN_API_URL,
      arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
      arcKeyId: env.CIRE_API_ARC_KEY_ID,
    })) ?? undefined;
  const osnBlockCheck =
    (await createBlockCheckFromEnv({
      osnApiUrl: env.OSN_API_URL,
      arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
      arcKeyId: env.CIRE_API_ARC_KEY_ID,
    })) ?? undefined;
  const resolveOsnProfileDisplays =
    (await createProfileDisplayResolverFromEnv({
      osnApiUrl: env.OSN_API_URL,
      osnIssuerUrl: env.OSN_ISSUER_URL,
      arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
      arcKeyId: env.CIRE_API_ARC_KEY_ID,
    })) ?? undefined;
  const resolveOsnHandleSearch =
    (await createHandleSearchResolverFromEnv({
      osnApiUrl: env.OSN_API_URL,
      arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
      arcKeyId: env.CIRE_API_ARC_KEY_ID,
    })) ?? undefined;
  const resolveOsnConnectionSearch =
    (await createConnectionSearchResolverFromEnv({
      osnApiUrl: env.OSN_API_URL,
      arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
      arcKeyId: env.CIRE_API_ARC_KEY_ID,
    })) ?? undefined;
  const orgMembership = await createOrgMembershipResolverFromEnv({
    osnApiUrl: env.OSN_API_URL,
    arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
    arcKeyId: env.CIRE_API_ARC_KEY_ID,
  });
  const profileOrgs = await createProfileOrgsResolverFromEnv({
    osnApiUrl: env.OSN_API_URL,
    arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
    arcKeyId: env.CIRE_API_ARC_KEY_ID,
  });
  const resend = resendEmailConfig(env, isDeployedTier(env));
  if (resend.problem) {
    await runCire(
      Effect.logError("email disabled: Resend misconfigured", { detail: resend.problem }),
    );
  }
  const otherEmail = otherEmailConfig(env, resend.config, isDeployedTier(env));
  const emailLayer = workerEmailLayer(otherEmail, isDeployedTier(env));
  const enquiryZapClient = await createZapChatClientFromEnv({
    zapApiUrl: env.ZAP_API_URL,
    arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
    arcKeyId: env.CIRE_API_ARC_KEY_ID,
  });
  const edgeLimiter = env.CLAIM_RATE_LIMITER
    ? createWorkersRateLimiter(env.CLAIM_RATE_LIMITER)
    : undefined;
  const sessionEdgeLimiter = env.CLAIM_SESSION_RATE_LIMITER
    ? createWorkersRateLimiter(env.CLAIM_SESSION_RATE_LIMITER)
    : undefined;
  const registryLimiters = registryOutboundLimiters(env, isDeployedTier(env));
  const registryGuestEdgeLimiter = env.REGISTRY_GUEST_RATE_LIMITER
    ? createWorkersRateLimiter(env.REGISTRY_GUEST_RATE_LIMITER)
    : undefined;
  const turnstileVerifier = createTurnstileVerifier(env.TURNSTILE_SECRET_KEY);
  const stripe = createStripeClientFromEnv(env);
  const oauth = stripeConnectOAuthFromEnv(env);
  if (oauth.gap === "malformed_client_id") {
    await runCire(
      Effect.logWarning("stripe connect oauth disabled: STRIPE_CONNECT_CLIENT_ID is not a ca_ id", {
        detail: "set the client id from Stripe's Connect OAuth settings and redeploy",
      }),
    );
  }
  const flags = createFeatureFlags({
    clientKey: env.GROWTHBOOK_CLIENT_KEY,
    apiHost: env.GROWTHBOOK_API_HOST,
    kv: env.KV_GB_PAYLOAD,
  });
  const memberStepExclusion = parseWeddingIdList(env.CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS);
  if (memberStepExclusion.weddings.size > 0 || memberStepExclusion.malformed > 0) {
    const counts = {
      listed: memberStepExclusion.weddings.size,
      malformed: memberStepExclusion.malformed,
    };
    await runCire(
      memberStepExclusion.malformed > 0
        ? Effect.logWarning("member step exclusion has malformed entries", counts)
        : Effect.logInfo("member step exclusion loaded", counts),
    );
  }
  const oidc = oidcConfigFromEnv(env, origins);
  if (!oidc && isDeployedTier(env)) {
    await runCire(
      Effect.logError("OIDC client config incomplete — organiser sign-in disabled", {
        detail:
          "set OSN_ISSUER_URL, OSN_JWKS_URL, CIRE_API_ORIGIN, CIRE_OIDC_CLIENT_ID and the CIRE_OIDC_CLIENT_SECRET secret",
      }),
    );
  }
  const billingFlags = vendorBillingFlags(env);
  const appOptions: AppOptions = {
    effectDb: effectDbFor(d1, "fetch"),
    allowedOrigins: origins,
    marketingOrigin: env.MARKETING_ORIGIN,
    claimLimiter: edgeLimiter,
    accountLinkLimiter: edgeLimiter,
    inviteLimiter: edgeLimiter,
    r2: env.SHEETS,
    assets: env.ASSETS,
    images: env.IMAGES,
    deletionRecords: env.DELETION_RECORDS
      ? r2DeletionRecordStore(env.DELETION_RECORDS)
      : missingDeletionRecordStore(),
    deletionRecordBucket: env.DELETION_RECORDS ?? null,
    ownerNoticeMarkers: ownerNoticeMarkersFor(
      env.DELETION_RECORDS,
      env.CIRE_OWNER_NOTICE_MARK_SECRET,
    ),
    vendorInviteSecret: workerMarkSecret(env.CIRE_OWNER_NOTICE_MARK_SECRET),
    registryThumbRequireTransform: isDeployedTier(env),
    osnJwksUrl: env.OSN_JWKS_URL,
    osnIssuerUrl: env.OSN_ISSUER_URL,
    osnAudience: env.OSN_AUDIENCE,
    oidc,
    internalRevokeSecret: env.CIRE_INTERNAL_REVOKE_SECRET ?? null,
    operatorErasureSecret: runSecretOf("CIRE_OPERATOR_ERASURE_SECRET"),
    deletionReplaySecret: runSecretOf("CIRE_DELETION_REPLAY_SECRET"),
    aiProbe: { tier: env.OSN_ENV, secret: runSecretOf("CIRE_AI_PROBE_SECRET") },
    osnArcKidSecret: env.OSN_ARC_KID_SECRET,
    derivedKeySecret: env.CIRE_OIDC_CLIENT_SECRET ?? null,
    guestLinkSecret: env.CIRE_GUEST_LINK_SECRET ?? null,
    apiOrigin: env.CIRE_API_ORIGIN,
    deployed: isDeployedTier(env),
    opsAlert: opsAlertChannelOf(env),
    resolveOsnAccountId,
    memberStepExcludedWeddings: memberStepExclusion.weddings,
    resolveOsnProfileByHandle,
    osnBlockCheck,
    resolveOsnProfileDisplays,
    organiserEmailLookup: otherEmail
      ? ((await createOrganiserEmailLookupFromEnv({
          osnApiUrl: env.OSN_API_URL,
          arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
          arcKeyId: env.CIRE_API_ARC_KEY_ID,
        })) ?? undefined)
      : undefined,
    accountRemovalBridge:
      (await createRemovalBridgeFromEnv({
        osnApiUrl: env.OSN_API_URL,
        arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
        arcKeyId: env.CIRE_API_ARC_KEY_ID,
      })) ?? undefined,
    resolveOsnHandleSearch,
    resolveOsnConnectionSearch,
    turnstileVerifier,
    stripe,
    stripeConnectOAuth: oauth.oauth,
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET ?? null,
    weddingUpgradesEnabled: sellsWeddingUpgrades(env),
    fromPrimary: (read) => runInD1Session(d1, read),
    stripeAccountCountry: env.STRIPE_ACCOUNT_COUNTRY,
    flags,
    orgMembership,
    profileOrgs,
    emailLayer,
    guestEmailLayer: workerEmailLayer(resend.config, isDeployedTier(env)),
    enquiryZapClient,
    enquiryEmailLayer: emailLayer,
    billingBinding: env.BILLING,
    ai: { binding: env.AI ?? null, expected: aiExpected(env) },
    support: {
      binding: env.SUPPORT ?? null,
      expected: supportExpected(env),
      open: supportOpen(env),
    },
    supportTurnstileVerifier: createTurnstileVerifier(env.SUPPORT_TURNSTILE_SECRET_KEY),
    supportBotCheck: supportBotCheck(env),
    deployedTier: isDeployedTier(env),
    vendorBillingCheckoutEnabled: billingFlags.checkoutEnabled,
    vendorBillingEnforced: billingFlags.enforced,
    vendorBillingInrEnabled: billingFlags.inrEnabled,
  };
  Object.assign(appOptions, siteOriginOptions(origins));
  if (sessionEdgeLimiter) appOptions.claimSessionLimiter = sessionEdgeLimiter;
  Object.assign(appOptions, registryLimiters, supportLimiters(env, isDeployedTier(env)));
  if (registryGuestEdgeLimiter) appOptions.registryGuestLimiter = registryGuestEdgeLimiter;
  if (env.REALTIME_HUB) appOptions.realtimeHub = env.REALTIME_HUB;
  if (!env.REALTIME_HUB && isDeployedTier(env)) {
    await runCire(
      Effect.logError("REALTIME_HUB binding missing in a deployed tier", {
        detail:
          "push is off: /realtime answers 503 and host changes reach open tabs on their next refetch",
      }),
    );
  }
  return { app: createApp(db, appOptions), realtime: createRealtimeRoute(db, appOptions) };
}
