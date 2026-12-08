import {
  missingDeletionRecordStore,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { sweepStopState } from "@shared/db-utils/deletion-replay";
import { EmailService, makeResendEmailLive } from "@shared/email";
import { createFeatureFlags } from "@shared/feature-flags";
import { parseDeploymentEnvironment } from "@shared/observability/config";
import { installWorkersTracing } from "@shared/observability/tracing";
import { createWorkersRateLimiter } from "@shared/rate-limit";
import type { WorkersRateLimitBinding } from "@shared/rate-limit";
import type { TopicHub } from "@shared/realtime/hub";
import { createTurnstileVerifier } from "@shared/turnstile";
import { Effect, Layer } from "effect";

import { type AppOptions, createApp } from "./app";
import { createD1Db, DbService } from "./db";
import { createSessionRoutedClient, runInD1Session } from "./db/d1-session";
import { effectDbFor } from "./db/effect-handle";
import { parseWeddingIdList } from "./lib/account-linking";
import { claimReviewAlertTarget, sendClaimReviewAlert } from "./lib/claim-review-email";
import { HAND_BACK_CRON } from "./lib/crons";
import { setExecutionCtx } from "./lib/execution-ctx";
import { sendGiftSummaryEmails } from "./lib/gift-summary-email";
import { oidcConfigFromEnv } from "./lib/oidc";
import { organiserOriginFrom } from "./lib/organiser-origin";
import { createOwnerNotices } from "./lib/owner-notice-email";
import { ownerNoticeMarkersFor } from "./lib/owner-notice-markers";
import { sendReconcileAlert, type OperatorReconcileAlert } from "./lib/reconcile-alert-email";
import { registryOutboundLimiters } from "./lib/registry-limiters";
import { resendEmailConfig, workerEmailLayer } from "./lib/resend-email";
import { siteOriginOptions, webOriginProblem } from "./lib/web-origin";
import { runCire } from "./observability";
import { createRealtimeRoute, type RealtimeRoute } from "./routes/realtime";
import { assetReconcileService } from "./services/asset-reconcile";
import { type BillingBinding, createBillingClient, vendorBillingFlags } from "./services/billing";
import {
  claimReviewService,
  type ClaimReviewSweepOptions,
  type PendingClaimsSummary,
} from "./services/claim-review";
import { maintenanceSweeps } from "./services/maintenance-sweeps";
import { organiserSessionService } from "./services/organiser-session";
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
import { reconcileDisabled } from "./services/r2-reconcile";
import { sweepRealtimeSubscribeBudget } from "./services/realtime";
import { retentionService, type GiftSummaryNotice } from "./services/retention";
import { rsvpChangeService } from "./services/rsvp-changes";
import { rsvpDigestService } from "./services/rsvp-digest";
import { sessionService } from "./services/session";
import { sheetReconcileService } from "./services/sheet-reconcile";
import { createStripeClientFromEnv } from "./services/stripe";
import { stripeConnectOAuthFromEnv } from "./services/stripe-connect-oauth";
import { createUpgradeCatalogue } from "./services/upgrade-catalogue";
import { createUpgradeService } from "./services/upgrades";
import { createZapChatClientFromEnv } from "./services/zap-bridge";

export interface Env {
  OSN_ENV?: string;
  DB?: D1Database;
  SHEETS?: R2Bucket;
  ASSETS?: R2Bucket;
  DELETION_RECORDS?: R2Bucket;
  CIRE_OWNER_NOTICE_MARK_SECRET?: string;
  IMAGES?: ImagesBinding;
  WEB_ORIGIN: string;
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
  OSN_ARC_KID_SECRET?: string;
  ZAP_API_URL?: string;
  BILLING?: BillingBinding;
  VENDOR_BILLING_CHECKOUT_ENABLED?: string;
  VENDOR_BILLING_ENFORCED?: string;
  VENDOR_BILLING_INR_ENABLED?: string;
  CLAIM_RATE_LIMITER?: WorkersRateLimitBinding;
  CLAIM_SESSION_RATE_LIMITER?: WorkersRateLimitBinding;
  REGISTRY_PREVIEW_RATE_LIMITER?: WorkersRateLimitBinding;
  REGISTRY_IMAGE_RATE_LIMITER?: WorkersRateLimitBinding;
  REGISTRY_THUMB_RATE_LIMITER?: WorkersRateLimitBinding;
  REGISTRY_GUEST_RATE_LIMITER?: WorkersRateLimitBinding;
  REALTIME_HUB?: DurableObjectNamespace<TopicHub>;
  TURNSTILE_SECRET_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_CONNECT_CLIENT_ID?: string;
  STRIPE_PLATFORM_WEBHOOK_SECRET?: string;
  STRIPE_UPGRADE_PRICE_GOLD?: string;
  STRIPE_UPGRADE_PRICE_CRIMSON?: string;
  STRIPE_UPGRADE_PRICE_CRIMSON_FROM_GOLD?: string;
  STRIPE_ACCOUNT_COUNTRY?: string;
  RESEND_API_KEY?: string;
  RESEND_API_URL?: string;
  CIRE_OPS_EMAIL?: string;
  GROWTHBOOK_CLIENT_KEY?: string;
  GROWTHBOOK_API_HOST?: string;
  KV_GB_PAYLOAD?: KVNamespace;
  CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS?: unknown;
  CIRE_R2_RECONCILE_DISABLED?: unknown;
}

let cached:
  | { app: ReturnType<typeof createApp>; realtime: RealtimeRoute; dbBinding: D1Database }
  | undefined;

const misconfigured = (detail: string) =>
  new Response(JSON.stringify({ error: `Worker misconfigured: ${detail}` }), {
    status: 503,
    headers: { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" },
  });

// WARNING: read OSN_ENV from the env binding, never process.env, which workerd leaves empty during module evaluation.
const isDeployedTier = (env: Env): boolean => env.OSN_ENV !== "local";

const isUnnamedTier = (env: Env): boolean =>
  env.OSN_ENV !== "local" && parseDeploymentEnvironment(env.OSN_ENV) === "local";

const logUnnamedTier = () =>
  runCire(
    Effect.logError("OSN_ENV is absent or names no tier: serving as a deployed tier", {
      detail:
        "set OSN_ENV to local, dev, staging or production; until then logs use the local format and no operator alert is sent",
    }),
  );

const handler: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    installWorkersTracing(ctx.tracing);

    const missing = [
      !env.DB && "DB",
      !env.WEB_ORIGIN && "WEB_ORIGIN",
      !env.OSN_JWKS_URL && "OSN_JWKS_URL",
      !env.OSN_ISSUER_URL && "OSN_ISSUER_URL",
      !env.OSN_AUDIENCE && "OSN_AUDIENCE",
    ].filter(Boolean);
    if (missing.length > 0 || !env.DB) {
      return misconfigured(`missing ${missing.join(", ")}`);
    }

    const originProblem = webOriginProblem(env.WEB_ORIGIN, () => isDeployedTier(env));
    if (originProblem) {
      return misconfigured(originProblem);
    }
    const origins = env.WEB_ORIGIN.split(",")
      .map((o) => o.trim())
      .filter(Boolean);

    if (!env.CLAIM_RATE_LIMITER && isDeployedTier(env)) {
      await runCire(
        Effect.logError("CLAIM_RATE_LIMITER binding missing in a deployed tier", {
          detail:
            "refusing to serve with the per-isolate in-memory claim limiter as the only brute-force defence",
        }),
      );
      return misconfigured("missing CLAIM_RATE_LIMITER binding");
    }

    if (!cached || cached.dbBinding !== env.DB) {
      if (isUnnamedTier(env)) await logUnnamedTier();
      const db = createD1Db(createSessionRoutedClient(env.DB, "fetch"));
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
      const emailLayer = workerEmailLayer(resend.config, isDeployedTier(env));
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
          Effect.logWarning(
            "stripe connect oauth disabled: STRIPE_CONNECT_CLIENT_ID is not a ca_ id",
            { detail: "set the client id from Stripe's Connect OAuth settings and redeploy" },
          ),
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
        effectDb: effectDbFor(env.DB, "fetch"),
        allowedOrigins: origins,
        claimLimiter: edgeLimiter,
        accountLinkLimiter: edgeLimiter,
        inviteLimiter: edgeLimiter,
        r2: env.SHEETS,
        assets: env.ASSETS,
        images: env.IMAGES,
        deletionRecords: env.DELETION_RECORDS
          ? r2DeletionRecordStore(env.DELETION_RECORDS)
          : missingDeletionRecordStore(),
        ownerNoticeMarkers: ownerNoticeMarkersFor(
          env.DELETION_RECORDS,
          env.CIRE_OWNER_NOTICE_MARK_SECRET,
        ),
        registryThumbRequireTransform: isDeployedTier(env),
        osnJwksUrl: env.OSN_JWKS_URL,
        osnIssuerUrl: env.OSN_ISSUER_URL,
        osnAudience: env.OSN_AUDIENCE,
        oidc,
        internalRevokeSecret: env.CIRE_INTERNAL_REVOKE_SECRET ?? null,
        operatorErasureSecret: env.CIRE_OPERATOR_ERASURE_SECRET ?? null,
        osnArcKidSecret: env.OSN_ARC_KID_SECRET,
        digestStopSecret: env.CIRE_OIDC_CLIENT_SECRET ?? null,
        resolveOsnAccountId,
        memberStepExcludedWeddings: memberStepExclusion.weddings,
        resolveOsnProfileByHandle,
        osnBlockCheck,
        resolveOsnProfileDisplays,
        organiserEmailLookup: resend.config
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
        stripePlatformWebhookSecret: env.STRIPE_PLATFORM_WEBHOOK_SECRET ?? null,
        requireDistinctStripeSecrets: isDeployedTier(env),
        upgradePrices: {
          gold: env.STRIPE_UPGRADE_PRICE_GOLD,
          crimson: env.STRIPE_UPGRADE_PRICE_CRIMSON,
          crimsonFromGold: env.STRIPE_UPGRADE_PRICE_CRIMSON_FROM_GOLD,
        },
        stripeAccountCountry: env.STRIPE_ACCOUNT_COUNTRY,
        flags,
        orgMembership,
        profileOrgs,
        emailLayer,
        enquiryZapClient,
        enquiryEmailLayer: emailLayer,
        billingBinding: env.BILLING,
        vendorBillingCheckoutEnabled: billingFlags.checkoutEnabled,
        vendorBillingEnforced: billingFlags.enforced,
        vendorBillingInrEnabled: billingFlags.inrEnabled,
      };
      Object.assign(appOptions, siteOriginOptions(origins));
      if (sessionEdgeLimiter) appOptions.claimSessionLimiter = sessionEdgeLimiter;
      Object.assign(appOptions, registryLimiters);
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
      cached = {
        dbBinding: env.DB,
        app: createApp(db, appOptions),
        realtime: createRealtimeRoute(db, appOptions),
      };
    }

    setExecutionCtx(request, ctx);
    const { app, realtime } = cached;
    const response = await runInD1Session(env.DB, () => realtime(request) ?? app.fetch(request));

    return response;
  },

  async scheduled(event, env, ctx) {
    installWorkersTracing(ctx.tracing);
    if (!env.DB) return;
    const db = createD1Db(createSessionRoutedClient(env.DB, "scheduled"));
    const dbLayer = Layer.succeed(DbService, db);

    const d1 = env.DB;
    const runSweep = <Result>(body: () => Promise<Result>) =>
      ctx.waitUntil(runInD1Session(d1, body));

    if (event.cron === HAND_BACK_CRON) {
      const deauthorize = stripeConnectOAuthFromEnv(env).oauth?.deauthorize;
      const handBackStripe = createStripeClientFromEnv(env);
      if (deauthorize && handBackStripe) {
        runSweep(() =>
          runCire(
            maintenanceSweeps
              .handBackRetiredAccounts(new Date(), {
                deauthorize,
                retrieveAccount: (accountId) => handBackStripe.retrieveAccount(accountId),
              })
              .pipe(
                Effect.catch((err) =>
                  Effect.logError("scheduled retired account hand-back failed", {
                    reason: err.reason,
                  }),
                ),
                Effect.provide(dbLayer),
              ),
          ),
        );
      }
      return;
    }

    runSweep(() =>
      runCire(
        sessionService.sweepExpired().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled session sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    runSweep(() =>
      runCire(
        organiserSessionService.sweepExpired().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled organiser session sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    const resend = resendEmailConfig(env, isDeployedTier(env));
    const resendConfig = resend.config;
    const organiserEmailLookup = await createOrganiserEmailLookupFromEnv({
      osnApiUrl: env.OSN_API_URL,
      arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
      arcKeyId: env.CIRE_API_ARC_KEY_ID,
    });
    const giftSummaryNotifier =
      organiserEmailLookup && resendConfig
        ? (notices: readonly GiftSummaryNotice[]) =>
            sendGiftSummaryEmails(notices, organiserEmailLookup).pipe(
              Effect.provide(makeResendEmailLive(resendConfig)),
            )
        : undefined;

    runSweep(() =>
      runCire(
        retentionService
          .sweepExpiredGuestData(new Date(), { sheets: env.SHEETS }, giftSummaryNotifier)
          .pipe(
            Effect.catch((err) =>
              Effect.logError("scheduled guest-data retention sweep failed", {
                reason: err.reason,
              }),
            ),
            Effect.provide(dbLayer),
          ),
      ),
    );

    runSweep(() =>
      runCire(
        maintenanceSweeps.sweepExpiredVendorClaims().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled vendor-claim sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    const handoffZap = await createZapChatClientFromEnv({
      zapApiUrl: env.ZAP_API_URL,
      arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
      arcKeyId: env.CIRE_API_ARC_KEY_ID,
    });
    const alertTarget = claimReviewAlertTarget({
      CIRE_OPS_EMAIL: env.CIRE_OPS_EMAIL,
      RESEND_API_KEY: resendConfig?.apiKey,
      tier: parseDeploymentEnvironment(env.OSN_ENV),
    });
    const alertOperator =
      alertTarget && resendConfig
        ? (summary: PendingClaimsSummary) =>
            sendClaimReviewAlert({ ...alertTarget, summary }).pipe(
              Effect.provide(makeResendEmailLive(resendConfig)),
            )
        : undefined;
    const sweepOptions: ClaimReviewSweepOptions = {
      gate: {
        billing: env.BILLING ? createBillingClient(env.BILLING, env.OSN_ISSUER_URL) : null,
        enforced: vendorBillingFlags(env).enforced,
      },
    };
    if (alertOperator) sweepOptions.alertOperator = alertOperator;
    if (organiserEmailLookup && resendConfig) {
      const transport = makeResendEmailLive(resendConfig);
      sweepOptions.emailOnly = {
        lookup: organiserEmailLookup,
        sendEmail: (msg) =>
          EmailService.pipe(
            Effect.flatMap((email) => email.send(msg)),
            Effect.as(true),
            Effect.provide(transport),
            Effect.catch((error) =>
              Effect.logWarning("cire.claimReview: an email enquiry was not sent", {
                reason: error.reason,
              }).pipe(Effect.as(false)),
            ),
          ),
      };
    }
    runSweep(() =>
      runCire(
        claimReviewService.sweep(handoffZap, sweepOptions).pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled vendor claim review sweep failed", {
              reason: err.reason,
            }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    runSweep(() =>
      runCire(
        maintenanceSweeps.sweepStalePreviews(new Date(), { sheets: env.SHEETS }).pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled stale-preview sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    const stopBucket =
      env.DELETION_RECORDS ??
      (isDeployedTier(env)
        ? { head: () => Promise.reject(new Error("no bucket bound")) }
        : undefined);
    runSweep(() =>
      runCire(
        sweepStopState(stopBucket, Date.now()).pipe(
          Effect.flatMap((stop) =>
            !stop.stopped
              ? maintenanceSweeps
                  .purgeDeletedWeddings(
                    new Date(),
                    { sheets: env.SHEETS, assets: env.ASSETS },
                    { deauthorize: stripeConnectOAuthFromEnv(env).oauth?.deauthorize },
                  )
                  .pipe(
                    Effect.asVoid,
                    Effect.catch((err) =>
                      Effect.logError("scheduled wedding purge failed", { reason: err.reason }),
                    ),
                    Effect.provide(dbLayer),
                  )
              : stop.ageDays === null
                ? Effect.logError("deletion sweep stop unreadable; the wedding purge waits")
                : stop.ageDays >= 1
                  ? Effect.logError("deletion sweeps stopped", { age_days: stop.ageDays })
                  : Effect.logWarning("deletion sweeps stopped", { age_days: stop.ageDays }),
          ),
        ),
      ),
    );

    const upgradeStripe = createStripeClientFromEnv(env);
    if (upgradeStripe) {
      const refundNotices =
        organiserEmailLookup && resendConfig
          ? createOwnerNotices({
              lookup: organiserEmailLookup,
              emailLayer: makeResendEmailLive(resendConfig),
              portalUrl: organiserOriginFrom(env.WEB_ORIGIN).replace(/\/+$/, ""),
            })
          : undefined;
      const upgrades = createUpgradeService({
        stripe: upgradeStripe,
        catalogue: createUpgradeCatalogue({ stripe: upgradeStripe, prices: {} }),
        notifyRefund: refundNotices?.refundIssued,
      });
      runSweep(() =>
        runCire(
          upgrades.reconcile().pipe(
            Effect.catchDefect((cause) =>
              Effect.logError("scheduled upgrade reconcile failed", { cause: String(cause) }),
            ),
            Effect.provide(dbLayer),
          ),
        ),
      );
    }

    runSweep(() =>
      runCire(
        rsvpChangeService.sweepExpired(new Date()).pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled rsvp change sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );
    runSweep(() =>
      runCire(
        sweepRealtimeSubscribeBudget(new Date()).pipe(
          Effect.catch(() => Effect.logError("scheduled realtime budget sweep failed")),
          Effect.provide(dbLayer),
        ),
      ),
    );

    const digestOriginProblem = webOriginProblem(env.WEB_ORIGIN ?? "", () => isDeployedTier(env));
    if (digestOriginProblem) {
      await runCire(
        Effect.logError("scheduled rsvp digest skipped: WEB_ORIGIN misconfigured", {
          detail: digestOriginProblem,
        }),
      );
    }
    if (organiserEmailLookup && resendConfig && !digestOriginProblem) {
      const organiserOrigin = organiserOriginFrom(env.WEB_ORIGIN);
      const apiOrigin = env.CIRE_API_ORIGIN?.replace(/\/+$/, "");
      const stopLinks =
        apiOrigin && env.CIRE_OIDC_CLIENT_SECRET
          ? { apiOrigin, secret: env.CIRE_OIDC_CLIENT_SECRET }
          : undefined;
      runSweep(() =>
        runCire(
          rsvpDigestService
            .sendDailyDigests({ organiserOrigin, lookup: organiserEmailLookup, stopLinks })
            .pipe(
              Effect.catch((err) =>
                Effect.logError("scheduled rsvp digest failed", { reason: err.reason }),
              ),
              Effect.provide(dbLayer),
              Effect.provide(makeResendEmailLive(resendConfig)),
            ),
        ),
      );
    }

    const reconcilersOff = reconcileDisabled(env.CIRE_R2_RECONCILE_DISABLED);
    const alertReconcile =
      alertTarget && resendConfig
        ? (alert: OperatorReconcileAlert) =>
            sendReconcileAlert({ ...alertTarget, alert }).pipe(
              Effect.provide(makeResendEmailLive(resendConfig)),
            )
        : undefined;

    if (!reconcilersOff) {
      runSweep(() =>
        runCire(
          assetReconcileService
            .reconcileOrphans(env.ASSETS, new Date(), { alertOperator: alertReconcile })
            .pipe(
              Effect.catch((err) =>
                Effect.logError("scheduled cire-assets reconciliation failed", {
                  reason: err.reason,
                }),
              ),
              Effect.provide(dbLayer),
            ),
        ),
      );
    }

    if (!reconcilersOff) {
      runSweep(() =>
        runCire(
          sheetReconcileService
            .reconcileOrphans(env.SHEETS, new Date(), { alertOperator: alertReconcile })
            .pipe(
              Effect.catch((err) =>
                Effect.logError("scheduled cire-sheets reconciliation failed", {
                  reason: err.reason,
                }),
              ),
              Effect.provide(dbLayer),
            ),
        ),
      );
    }

    if (reconcilersOff) {
      await runCire(
        Effect.logWarning(
          "r2 reconcile disabled by CIRE_R2_RECONCILE_DISABLED — no orphan objects deleted",
          { buckets: ["assets", "sheets"] },
        ),
      );
      if (alertReconcile) await runCire(alertReconcile({ kind: "disabled" }));
    }

    if (resend.problem) {
      await runCire(
        Effect.logError("email disabled: Resend misconfigured", { detail: resend.problem }),
      );
    }
    if (isUnnamedTier(env)) await logUnnamedTier();
  },
};

export default handler;
