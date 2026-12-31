import type { D1Database } from "@cloudflare/workers-types";
import { EmailService, makeResendEmailLive, type SendEmailInput } from "@shared/email";
import { parseDeploymentEnvironment } from "@shared/observability/config";
import { installWorkersTracing } from "@shared/observability/tracing";
import { Temporal } from "@shared/temporal";
import { Effect, Layer } from "effect";
import { Compiled } from "elysia";

import "./aot-capture";
import { createD1Db, DbService } from "./db";
import { createSessionRoutedClient, runInD1Session } from "./db/d1-session";
import { aiExpected } from "./lib/ai-worker";
import { claimReviewAlertTarget, sendClaimReviewAlert } from "./lib/claim-review-email";
import { cronRunOf } from "./lib/crons";
import { setExecutionCtx } from "./lib/execution-ctx";
import { sendGiftSummaryEmails } from "./lib/gift-summary-email";
import { guestLinkKeysFor } from "./lib/guest-comms-links";
import { organiserOriginFrom } from "./lib/organiser-origin";
import { createOwnerNotices } from "./lib/owner-notice-email";
import { sendReconcileAlert, type OperatorReconcileAlert } from "./lib/reconcile-alert-email";
import { otherEmailConfig, resendEmailConfig, workerEmailLayer } from "./lib/resend-email";
import { setRunSecrets } from "./lib/run-secret";
import { supportExpected } from "./lib/support-worker";
import {
  DEFAULT_VENDOR_PORTAL_ORIGIN,
  siteOriginOptions,
  webOriginProblem,
} from "./lib/web-origin";
import { runCire } from "./observability";
import { drainAiEndings } from "./services/ai-endings";
import { assetReconcileService } from "./services/asset-reconcile";
import { createBillingClient, createPurchaseClient, vendorBillingFlags } from "./services/billing";
import { sweepChunksFor } from "./services/chunked-sweep";
import {
  claimReviewService,
  type ClaimReviewSweepOptions,
  HANDOFFS_PER_RUN,
  OWED_EMAILS_PER_RUN,
  type PendingClaimsSummary,
  perRunCap,
} from "./services/claim-review";
import { type EmailOutcome, emailOutcomeOf, vendorEnquiriesUrl } from "./services/enquiries";
import { maintenanceSweeps } from "./services/maintenance-sweeps";
import { organiserSessionService } from "./services/organiser-session";
import {
  createOrganiserEmailLookupFromEnv,
  createProfileDisplayResolverFromEnv,
  type OsnOrganiserEmailLookup,
} from "./services/osn-bridge";
import { sweepMayRun, sweepUnlessStopped } from "./services/purge-stop";
import { reconcileDisabled } from "./services/r2-reconcile";
import { sweepRealtimeSubscribeBudget } from "./services/realtime";
import { refundRecordSweep } from "./services/refund-record-sweep";
import { retentionService, type GiftSummaryNotice } from "./services/retention";
import { rsvpChangeService } from "./services/rsvp-changes";
import { rsvpDigestService } from "./services/rsvp-digest";
import { savedAddressMailFrom } from "./services/saved-address-mail";
import { sessionService } from "./services/session";
import { sheetReconcileService } from "./services/sheet-reconcile";
import { createStripeClientFromEnv } from "./services/stripe";
import { stripeConnectOAuthFromEnv } from "./services/stripe-connect-oauth";
import { drainSupportForgets } from "./services/support-forgets";
import { settlePurchaseChanges } from "./services/upgrade-queue";
import { createPurchaseSettler } from "./services/upgrade-settle";
import {
  type RefundNotice,
  type RefundNoticeResult,
  reportRefundsWaiting,
  reportTiersStillHeld,
} from "./services/upgrades";
import { createZapChatClientFromEnv } from "./services/zap-bridge";
import {
  buildWorker,
  isDeployedTier,
  isUnnamedTier,
  logUnnamedTier,
  opsAlertChannelOf,
  originsOf,
  type BuiltWorker,
  type Env,
} from "./worker-app";

export type { BuiltWorker, Env } from "./worker-app";

interface Cached {
  readonly building: Promise<BuiltWorker>;
  built?: BuiltWorker;
  readonly dbBinding: D1Database;
}

const ENQUIRY_EMAIL_PAUSE_MS = 200;

let cached: Cached | undefined;
let keptAppWarned = false;

function warnOfKeptApp(): void {
  if (keptAppWarned) return;
  keptAppWarned = true;
  void runCire(
    Effect.logWarning("cire-api kept its app across a changed binding", {
      binding: "DB",
    }),
  ).catch(() => undefined);
}

// WARNING: a precompiled app's manifest is claimed once per isolate; every request must share one build.
function workerFor(env: Env, d1: D1Database): Promise<BuiltWorker> {
  const current = cached;
  if (current !== undefined) {
    if (current.dbBinding === d1) return current.building;
    if (current.built === undefined || Compiled.hasProgram(current.built.app["~programId"])) {
      warnOfKeptApp();
      return current.building;
    }
  }
  const entry: Cached = { building: buildWorker(env, d1), dbBinding: d1 };
  cached = entry;
  entry.building.then(
    (built) => {
      entry.built = built;
      return built;
    },
    () => {
      if (cached === entry) cached = undefined;
      return undefined;
    },
  );
  return entry.building;
}

const misconfigured = (detail: string) =>
  new Response(JSON.stringify({ error: `Worker misconfigured: ${detail}` }), {
    status: 503,
    headers: { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" },
  });

const emailLookupFrom = (env: Env): Promise<OsnOrganiserEmailLookup | null> =>
  createOrganiserEmailLookupFromEnv({
    osnApiUrl: env.OSN_API_URL,
    arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
    arcKeyId: env.CIRE_API_ARC_KEY_ID,
  });

const refundNotifier = (
  env: Env,
  lookupOnce: () => Promise<OsnOrganiserEmailLookup | null>,
): ((refund: RefundNotice) => Effect.Effect<RefundNoticeResult, never, DbService>) | undefined => {
  const deployed = isDeployedTier(env);
  const config = otherEmailConfig(env, resendEmailConfig(env, deployed).config, deployed);
  if (config === null) return undefined;
  return (refund) =>
    Effect.promise(lookupOnce).pipe(
      Effect.flatMap((lookup) =>
        lookup === null
          ? Effect.succeed<RefundNoticeResult>("not_sent")
          : createOwnerNotices({
              lookup,
              emailLayer: makeResendEmailLive(config),
              portalUrl: organiserOriginFrom(env.WEB_ORIGIN).replace(/\/+$/, ""),
            }).refundIssued(refund),
      ),
    );
};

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

    if (!env.CLAIM_RATE_LIMITER && isDeployedTier(env)) {
      await runCire(
        Effect.logError("CLAIM_RATE_LIMITER binding missing in a deployed tier", {
          detail:
            "refusing to serve with the per-isolate in-memory claim limiter as the only brute-force defence",
        }),
      );
      return misconfigured("missing CLAIM_RATE_LIMITER binding");
    }

    const { app, realtime } = await workerFor(env, env.DB);

    setExecutionCtx(request, ctx);
    setRunSecrets(request, env);
    const response = await runInD1Session(env.DB, () => realtime(request) ?? app.fetch(request));

    return response;
  },

  async scheduled(event, env, ctx) {
    installWorkersTracing(ctx.tracing);
    if (!env.DB) return;
    const db = createD1Db(createSessionRoutedClient(env.DB, "scheduled"));
    const dbLayer = Layer.succeed(DbService, db);

    const d1 = env.DB;
    const runSweep = <Result>(name: string, body: () => Promise<Result>) => {
      const run = async () => runInD1Session(d1, body);
      ctx.waitUntil(
        run().catch(async (cause: unknown) => {
          await runCire(Effect.logError(`scheduled ${name} failed`, { reason: String(cause) }));
          throw cause;
        }),
      );
    };

    const scheduledAt = Temporal.Instant.fromEpochMilliseconds(event.scheduledTime);
    const cronRun = cronRunOf(event.cron, scheduledAt);
    if (cronRun === "unknown") {
      runSweep("report of an unknown trigger", () =>
        runCire(Effect.logError("scheduled: a trigger this version does not know")),
      );
      return;
    }
    if (cronRun === "hourly") {
      const problem = webOriginProblem(env.WEB_ORIGIN ?? "", () => isDeployedTier(env));
      const [webOrigin] = originsOf(env);
      if (problem !== null || webOrigin === undefined) {
        runSweep("guest email run", () =>
          runCire(
            Effect.logError("scheduled guest email run skipped: WEB_ORIGIN misconfigured", {
              detail: problem,
            }),
          ),
        );
        return;
      }
      const { config } = resendEmailConfig(env, isDeployedTier(env));
      const mail = savedAddressMailFrom({
        linkKeys: guestLinkKeysFor(env.CIRE_GUEST_LINK_SECRET),
        apiOrigin: env.CIRE_API_ORIGIN,
        webOrigin,
        emailLayer: workerEmailLayer(config, isDeployedTier(env)),
        restoreStop: { bucket: env.DELETION_RECORDS, deployed: isDeployedTier(env) },
        alert: opsAlertChannelOf(env),
      });
      runSweep("guest email run", () =>
        runCire(mail.drain(scheduledAt).pipe(Effect.provide(dbLayer))),
      );
      return;
    }
    if (cronRun === "hand_back") {
      const mayRun = Effect.suspend(() =>
        sweepMayRun({
          bucket: env.DELETION_RECORDS,
          deployed: isDeployedTier(env),
          nowMs: Temporal.Now.instant().epochMilliseconds,
        }),
      );
      if (aiExpected(env)) {
        runSweep("Musubi AI endings", () =>
          runCire(drainAiEndings(env.AI ?? null, { mayRun }).pipe(Effect.provide(dbLayer))),
        );
      }
      if (supportExpected(env)) {
        runSweep("Musubi support forgets", () =>
          runCire(
            drainSupportForgets(env.SUPPORT ?? null, { mayRun }).pipe(Effect.provide(dbLayer)),
          ),
        );
      }
      const deauthorize = stripeConnectOAuthFromEnv(env).oauth?.deauthorize;
      const handBackStripe = createStripeClientFromEnv(env);
      if (deauthorize && handBackStripe) {
        runSweep("retired account hand-back", () =>
          runCire(
            maintenanceSweeps
              .handBackRetiredAccounts(Temporal.Now.instant(), {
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

    const sweepChunks = sweepChunksFor(parseDeploymentEnvironment(env.OSN_ENV));

    runSweep("session sweep", () =>
      runCire(
        sessionService.sweepExpired(Temporal.Now.instant(), sweepChunks).pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled session sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    runSweep("organiser session sweep", () =>
      runCire(
        organiserSessionService.sweepExpired(Temporal.Now.instant(), sweepChunks).pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled organiser session sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    const resend = resendEmailConfig(env, isDeployedTier(env));
    const resendConfig = otherEmailConfig(env, resend.config, isDeployedTier(env));
    const organiserEmailLookup = await emailLookupFrom(env);
    const giftSummaryNotifier =
      organiserEmailLookup && resendConfig
        ? (notices: readonly GiftSummaryNotice[]) =>
            sendGiftSummaryEmails(notices, organiserEmailLookup).pipe(
              Effect.provide(makeResendEmailLive(resendConfig)),
            )
        : undefined;

    runSweep("guest-data retention sweep", () =>
      runCire(
        retentionService
          .sweepExpiredGuestData(
            Temporal.Now.instant(),
            { sheets: env.SHEETS },
            giftSummaryNotifier,
          )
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

    runSweep("vendor-claim sweep", () =>
      runCire(
        maintenanceSweeps.sweepExpiredVendorClaims(Temporal.Now.instant(), sweepChunks).pipe(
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
    const capFrom = async (
      name: "ENQUIRY_HANDOFFS_PER_RUN" | "ENQUIRY_OWED_EMAILS_PER_RUN",
      byDefault: number,
    ): Promise<number> => {
      const cap = perRunCap(env[name], byDefault);
      if (cap !== "invalid") return cap;
      await runCire(
        Effect.logWarning(`${name} is not a whole number from 1 to 100; using the default`, {
          default: byDefault,
        }),
      );
      return byDefault;
    };
    const sweepOptions: ClaimReviewSweepOptions = {
      limit: await capFrom("ENQUIRY_HANDOFFS_PER_RUN", HANDOFFS_PER_RUN),
      owedEmailLimit: await capFrom("ENQUIRY_OWED_EMAILS_PER_RUN", OWED_EMAILS_PER_RUN),
      emailPauseMs: ENQUIRY_EMAIL_PAUSE_MS,
      gate: {
        billing: env.BILLING ? createBillingClient(env.BILLING, env.OSN_ISSUER_URL) : null,
        enforced: vendorBillingFlags(env).enforced,
      },
      resolveDisplays:
        (await createProfileDisplayResolverFromEnv({
          osnApiUrl: env.OSN_API_URL,
          arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
          arcKeyId: env.CIRE_API_ARC_KEY_ID,
        })) ?? undefined,
    };
    if (alertOperator) sweepOptions.alertOperator = alertOperator;
    if (resendConfig) {
      const transport = makeResendEmailLive(resendConfig);
      const sendEmail = (msg: SendEmailInput): Effect.Effect<EmailOutcome> =>
        EmailService.pipe(
          Effect.flatMap((email) => email.send(msg)),
          Effect.as<EmailOutcome>("taken"),
          Effect.provide(transport),
          Effect.catch((error) =>
            Effect.logWarning("cire.claimReview: an enquiry email was not sent", {
              reason: error.reason,
            }).pipe(Effect.as(emailOutcomeOf(error))),
          ),
        );
      const { vendorPortalOrigin = DEFAULT_VENDOR_PORTAL_ORIGIN } = siteOriginOptions(
        originsOf(env),
      );
      sweepOptions.vendorMail = {
        sendEmail,
        enquiriesUrl: vendorEnquiriesUrl(vendorPortalOrigin),
      };
      if (organiserEmailLookup)
        sweepOptions.emailOnly = { lookup: organiserEmailLookup, sendEmail };
    }
    runSweep("vendor claim review sweep", () =>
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

    runSweep("stale-preview sweep", () =>
      runCire(
        maintenanceSweeps
          .sweepStalePreviews(Temporal.Now.instant(), { sheets: env.SHEETS }, sweepChunks)
          .pipe(
            Effect.catch((err) =>
              Effect.logError("scheduled stale-preview sweep failed", { reason: err.reason }),
            ),
            Effect.provide(dbLayer),
          ),
      ),
    );

    runSweep("refund record sweep", () =>
      runCire(
        refundRecordSweep.sweepExpiredRefundRecords(Temporal.Now.instant()).pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled refund record sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    runSweep("wedding purge", () =>
      runCire(
        sweepUnlessStopped(
          Effect.suspend(() =>
            maintenanceSweeps.purgeDeletedWeddings(
              Temporal.Now.instant(),
              { sheets: env.SHEETS, assets: env.ASSETS },
              { deauthorize: stripeConnectOAuthFromEnv(env).oauth?.deauthorize },
              {
                aiExpected: aiExpected(env),
                support: { binding: env.SUPPORT ?? null, expected: supportExpected(env) },
              },
            ),
          ).pipe(
            Effect.asVoid,
            Effect.catch((err) =>
              Effect.logError("scheduled wedding purge failed", { reason: err.reason }),
            ),
            Effect.provide(dbLayer),
          ),
          {
            bucket: env.DELETION_RECORDS,
            deployed: isDeployedTier(env),
            nowMs: Temporal.Now.instant().epochMilliseconds,
          },
        ),
      ),
    );

    runSweep("count of waiting refunds", () =>
      runCire(
        reportRefundsWaiting.pipe(
          Effect.catchDefect((cause) =>
            Effect.logError("scheduled count of waiting refunds failed", { cause: String(cause) }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );
    runSweep("count of refunded upgrades that hold their tier", () =>
      runCire(
        reportTiersStillHeld.pipe(
          Effect.catchDefect((cause) =>
            Effect.logError("scheduled count of refunded upgrades that hold their tier failed", {
              cause: String(cause),
            }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    runSweep("rsvp change sweep", () =>
      runCire(
        rsvpChangeService.sweepExpired(Temporal.Now.instant(), sweepChunks).pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled rsvp change sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );
    runSweep("declined dietary sweep", () =>
      runCire(
        maintenanceSweeps.sweepDeclinedDietary().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled declined dietary sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );
    runSweep("realtime budget sweep", () =>
      runCire(
        sweepRealtimeSubscribeBudget(Temporal.Now.instant(), sweepChunks).pipe(
          Effect.catch(() => Effect.logError("scheduled realtime budget sweep failed")),
          Effect.provide(dbLayer),
        ),
      ),
    );

    runSweep("vendor invite count sweep", () =>
      runCire(
        maintenanceSweeps.sweepVendorInviteCounts().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled vendor invite count sweep failed", { reason: err.reason }),
          ),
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
      runSweep("rsvp digest", () =>
        runCire(
          rsvpDigestService
            .sendDailyDigests({
              organiserOrigin,
              lookup: organiserEmailLookup,
              stopLinks,
              restoreStop: { bucket: env.DELETION_RECORDS, deployed: isDeployedTier(env) },
            })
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
      runSweep("cire-assets reconciliation", () =>
        runCire(
          assetReconcileService
            .reconcileOrphans(env.ASSETS, Temporal.Now.instant(), { alertOperator: alertReconcile })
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
      runSweep("cire-sheets reconciliation", () =>
        runCire(
          sheetReconcileService
            .reconcileOrphans(env.SHEETS, Temporal.Now.instant(), { alertOperator: alertReconcile })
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

  async queue(batch, env, ctx) {
    installWorkersTracing(ctx.tracing);
    const d1 = env.DB;
    if (!d1 || !env.BILLING) {
      await runCire(
        Effect.logError("purchase changes handed back to the queue: a binding is missing", {
          missing: d1 ? "BILLING" : "DB",
        }),
      );
      batch.retryAll();
      return;
    }
    const db = createD1Db(createSessionRoutedClient(d1, "queue"));
    let lookup: Promise<OsnOrganiserEmailLookup | null> | undefined;
    const settler = createPurchaseSettler({
      purchases: createPurchaseClient(env.BILLING),
      notifyRefund: refundNotifier(env, () => (lookup ??= emailLookupFrom(env))),
      fromPrimary: (read) => runInD1Session(d1, read),
    });
    await runInD1Session(d1, () =>
      runCire(settlePurchaseChanges(settler, batch).pipe(Effect.provideService(DbService, db))),
    );
  },
};

export default handler;
