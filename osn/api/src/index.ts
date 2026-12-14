import type {
  D1Database,
  ExecutionContext,
  R2Bucket,
  ScheduledController,
} from "@cloudflare/workers-types";
import { makeDbD1Live, type Db } from "@osn/db/service";
import type { CoordinationNamespace } from "@shared/coordination";
import {
  missingDeletionRecordStore,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { sweepStopState } from "@shared/db-utils/deletion-replay";
import type { EmailService } from "@shared/email";
import { installWorkersTracing } from "@shared/observability/tracing";
import type { WorkersRateLimitBinding } from "@shared/rate-limit";
import { Effect, Layer } from "effect";

import { createApp, type App } from "./app";
import { appOrigins, buildAppDeps, INSTANCE_NAME } from "./build-deps";
import { withBackgroundSink } from "./lib/background";
import { createDurableCoordination } from "./lib/coordination/durable";
import { selectEmailLayer } from "./lib/email-layer";
import { readOsnRateLimitBindings, USER_TIERS } from "./lib/native-rate-limiters";
import { publishOutboundKeyInBackground } from "./lib/outbound-arc";
import { osnLoggerLayer, runOsn } from "./observability";
import * as accountErasure from "./services/account-erasure";
import { frontendOrigin, setRuntimeTier } from "./services/auth/helpers";
import { runExpiredAuthCodeSweep } from "./services/auth/oidc";
import { rotatedSweepMaxChunks, runRotatedSessionSweep } from "./services/auth/tokens";
import { deletionAppsConfig, type DeletionAppsConfig } from "./services/deletion-apps";
import {
  billingForgetMaxPasses,
  drainOrganisationBillingQueue,
  organisationBillingConfig,
  type OrganisationBillingBinding,
} from "./services/organisation-billing";
import {
  runEmailChangeSweep,
  runHandleHoldSweep,
  runOrganisationInviteSweep,
  runSecurityEventSweep,
} from "./services/retention";

/**
 * Worker bindings + vars. Mirrors `wrangler.toml` ([[d1_databases]], [vars],
 * secrets). Bindings/vars are optional in the type because a misconfigured
 * deployment must fail at the edge with a 503, not a type lie — `fetch` checks
 * the required set explicitly below.
 */
export interface Env {
  DB?: D1Database;
  COORDINATION?: CoordinationNamespace;
  DELETION_RECORDS?: R2Bucket;
  BILLING?: OrganisationBillingBinding;
  RL_AUTH_IP_5_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_10_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_20_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_30_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_60_60?: WorkersRateLimitBinding;
  RL_USER_20_60?: WorkersRateLimitBinding;
  RL_USER_60_60?: WorkersRateLimitBinding;
  OSN_ENV?: string;
  OSN_RP_ID?: string;
  OSN_RP_NAME?: string;
  OSN_ORIGIN?: string;
  OSN_ISSUER_URL?: string;
  OSN_CORS_ORIGIN?: string;
  OSN_COOKIE_DOMAIN?: string;
  OSN_ACCESS_TOKEN_TTL?: string;
  OSN_REFRESH_TOKEN_TTL?: string;
  OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS?: string;
  OSN_EMAIL_FROM?: string;
  OSN_EMAIL_OPTIONAL?: string;
  OSN_AUTHORIZE_UI_URL?: string;
  OSN_EMAIL_VERIFICATION_API?: string;
  OSN_EMAIL_VERIFICATION_EMULATOR_URL?: string;
  PULSE_API_URL?: string;
  ZAP_API_URL?: string;
  CIRE_API_URL?: string;
  CIRE_ORGANISER_ORIGIN?: string;
  OSN_DELETION_ABSENT_APPS?: string;
  OSN_DELETION_FANOUT_MAX_JOBS?: string;
  OSN_BILLING_FORGET_MAX_PASSES?: string;
  CIRE_OIDC_CLIENT_ID?: string;
  TRUSTED_PROXY_COUNT?: string;
  CIRE_INTERNAL_REVOKE_SECRET?: string;
  OSN_JWT_PRIVATE_KEY?: string;
  OSN_JWT_PUBLIC_KEY?: string;
  OSN_SESSION_IP_PEPPER?: string;
  OSN_SESSION_IP_PEPPER_PREVIOUS?: string;
  OSN_TOTP_ENCRYPTION_KEY?: string;
  OSN_TOTP_ENCRYPTION_KEY_PREVIOUS?: string;
  OSN_PAIRWISE_SALT?: string;
  RESEND_API_KEY?: string;
  RESEND_API_URL?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_EMAIL_API_TOKEN?: string;
  INTERNAL_SERVICE_SECRET?: string;
  OSN_ARC_KID_SECRET?: string;
  OSN_CHANGE_NOTICE_SECRET?: string;
  OSN_DELETION_REPLAY_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  DEV_LOGIN_SECRET?: string;
  DEV_LOGIN_RETURN_ORIGINS?: string;
}

const isNonLocal = (env: Env): boolean => !!env.OSN_ENV && env.OSN_ENV !== "local";

let cached:
  | (BuiltWorker & { dbBinding: D1Database; coordinationBinding: CoordinationNamespace })
  | undefined;

/** What {@link buildAll} builds once per isolate. */
export interface BuiltWorker {
  readonly app: App;
  /**
   * Starts the write of the isolate's outbound ARC key when one is due, on
   * the app's runtime, and answers it for `ctx.waitUntil`; null when none is
   * due (`publishOutboundKeyInBackground`).
   */
  readonly publishOutboundKey: () => Promise<void> | null;
}

const misconfigured = (detail: string): Response =>
  new Response(JSON.stringify({ error: `Worker misconfigured: ${detail}` }), {
    status: 503,
    headers: { "Content-Type": "application/json" },
  });

/**
 * Build the full app graph for this isolate from the `env` binding. Does what
 * `local.ts`'s Bun composition root does, but FROM `env` and with the
 * workerd-safe runtime handles: the coordination stores on `env.COORDINATION`,
 * `makeDbD1Live(env.DB)`, the redacting `osnLoggerLayer`, and the per-request
 * observability plugin OFF (see AppDeps). `fetch` asserts both bindings are
 * present before this runs.
 */
export async function buildAll(env: Env): Promise<BuiltWorker> {
  const coordinationBinding = env.COORDINATION as CoordinationNamespace;

  const emailLayer = selectEmailLayer(env, osnLoggerLayer);

  const dbAndEmailLayer = Layer.merge(makeDbD1Live(env.DB as D1Database), emailLayer);

  const built = await buildAppDeps(env, {
    coordination: (onError) => createDurableCoordination(coordinationBinding, onError),
    dbAndEmailLayer,
    observabilityLayer: osnLoggerLayer,
    includeObservabilityPlugin: false,
    trustCloudflare: isNonLocal(env),
    rateLimitBindings: readOsnRateLimitBindings(env),
    deletionRecords: env.DELETION_RECORDS
      ? r2DeletionRecordStore(env.DELETION_RECORDS)
      : missingDeletionRecordStore(),
    deletionRecordBucket: env.DELETION_RECORDS ?? null,
    billing: env.BILLING ?? null,
  });

  const { appRuntime, deletionApps } = built.deps;
  if (!appRuntime) throw new Error("the app runtime was not built");
  return {
    app: createApp(built.deps),
    publishOutboundKey: () =>
      publishOutboundKeyInBackground(deletionApps.arc, (effect) => appRuntime.runPromise(effect)),
  };
}

/**
 * The observability plugin sanitizes the inbound `x-request-id` and echoes it
 * back on Bun. On the Workers path it's off, so re-apply
 * the same guard at the entry: only echo a client-supplied id when it matches
 * the strict format; otherwise mint a fresh one. Never echo a client-controlled
 * value back untouched (log / header / terminal injection).
 */
export const REQUEST_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;

export function resolveRequestId(request: Request): string {
  const raw = request.headers.get("x-request-id");
  if (raw !== null && REQUEST_ID_RE.test(raw)) return raw;
  return `req_${crypto.randomUUID().replace(/-/g, "")}`;
}

/**
 * Hand-typed handler rather than `ExportedHandler<Env>`. workerd's own
 * `Request`/`Response` types (from `@cloudflare/workers-types`) diverge
 * structurally from the DOM/Bun globals that Elysia's `app.fetch` speaks
 * (`webSocket`, `cf`, `getSetCookie`, …). Annotating `fetch` with the global
 * `Request`/`Response` keeps the Elysia hand-off type-clean; the workerd runtime
 * passes a superset at call time, so this is sound. `scheduled` uses the real
 * workers types since it touches no DOM Request/Response.
 */
export interface OsnWorkerHandler {
  /**
   * `ctx` is OPTIONAL, and that is deliberate.
   *
   * workerd always passes an `ExecutionContext` as the third argument, and this
   * handler needs it: its `tracing` is what mirrors the request's Effect spans
   * into the Worker's Cloudflare trace, and `waitUntil` keeps background sends
   * running after the response (`withBackgroundSink`).
   *
   * Making it optional rather than required keeps every two-argument caller
   * compiling and running — `osn/api/tests/index-fetch.test.ts`
   * drives the real `handler.fetch(req, env)` with no context at all. Those
   * callers get no trace mirror and no background sink; a deployed Worker
   * always has the context.
   */
  fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response>;
  scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void>;
}

export const handler: OsnWorkerHandler = {
  async fetch(request, env, ctx) {
    installWorkersTracing(ctx?.tracing);

    setRuntimeTier(env.OSN_ENV);

    const missing = [
      !env.DB && "DB",
      !env.COORDINATION && "COORDINATION",
      ...USER_TIERS.map((tier) => isNonLocal(env) && !env[tier] && tier),
      isNonLocal(env) && !env.OSN_ISSUER_URL && "OSN_ISSUER_URL",
      isNonLocal(env) && !env.OSN_CORS_ORIGIN && "OSN_CORS_ORIGIN",
      isNonLocal(env) && !env.OSN_RP_ID && "OSN_RP_ID",
    ].filter(Boolean);
    if (missing.length > 0 || !env.DB || !env.COORDINATION) {
      return misconfigured(`missing ${missing.join(", ")}`);
    }

    if (!cached || cached.dbBinding !== env.DB || cached.coordinationBinding !== env.COORDINATION) {
      try {
        const worker = await buildAll(env);
        cached = { ...worker, dbBinding: env.DB, coordinationBinding: env.COORDINATION };
      } catch (error) {
        return misconfigured(error instanceof Error ? error.message : "build failed");
      }
    }

    const requestId = resolveRequestId(request);
    const forwarded = new Request(request, { headers: new Headers(request.headers) });
    forwarded.headers.set("x-request-id", requestId);

    const { app, publishOutboundKey } = cached;
    const response = await withBackgroundSink(ctx, async () => app.fetch(forwarded));
    const out = new Response(response.body, response);
    out.headers.set("x-request-id", requestId);

    if (ctx) {
      const publishing = publishOutboundKey();
      if (publishing) ctx.waitUntil(publishing);
    }

    return out;
  },

  async scheduled(_event, env, ctx) {
    installWorkersTracing(ctx.tracing);
    setRuntimeTier(env.OSN_ENV);
    if (!env.DB) return;
    const dbLayer = makeDbD1Live(env.DB);
    const running: Promise<unknown>[] = [];
    const started = (work: Promise<unknown>) => {
      running.push(work);
      ctx.waitUntil(work);
    };
    const stopBucket =
      env.DELETION_RECORDS ??
      (isNonLocal(env) ? { head: () => Promise.reject(new Error("no bucket bound")) } : undefined);
    const stopped: Promise<boolean> = runOsn(
      sweepStopState(stopBucket, Date.now()).pipe(
        Effect.tap((stop) =>
          !stop.stopped
            ? Effect.void
            : stop.ageDays === null
              ? Effect.logError("deletion sweep stop unreadable; the deletion sweeps wait")
              : stop.ageDays >= 1
                ? Effect.logError("deletion sweeps stopped", { age_days: stop.ageDays })
                : Effect.logWarning("deletion sweeps stopped", { age_days: stop.ageDays }),
        ),
        Effect.map((stop) => stop.stopped),
      ),
    );
    const maxJobsSetting = accountErasure.deletionSweepMaxJobs(env.OSN_DELETION_FANOUT_MAX_JOBS);
    const maxJobs =
      maxJobsSetting === "invalid"
        ? accountErasure.DELETION_SWEEP_DEFAULT_MAX_JOBS
        : maxJobsSetting;
    let deletionApps: DeletionAppsConfig | null = null;
    try {
      deletionApps = deletionAppsConfig(env);
    } catch (error) {
      await runOsn(
        Effect.logError("scheduled fan-out skipped: the deletion app settings are wrong", {
          reason: error instanceof Error ? error.message : "invalid",
        }),
      );
    }

    if (deletionApps !== null) {
      const config = deletionApps;
      const publishing = publishOutboundKeyInBackground(config.arc, (effect) =>
        runOsn(effect.pipe(Effect.provide(dbLayer))),
      );
      if (publishing) started(publishing);
    }

    if (deletionApps !== null) {
      const config = deletionApps;
      started(
        stopped.then((stop) =>
          stop
            ? undefined
            : runOsn(
                Effect.gen(function* () {
                  if (maxJobsSetting === "invalid") {
                    yield* Effect.logWarning(
                      "OSN_DELETION_FANOUT_MAX_JOBS is not a whole number from 1 to 200; sweeping with the default",
                    );
                  }
                  return yield* accountErasure.runFanOutRetrySweep({ config, maxJobs });
                }).pipe(
                  Effect.catch((err) =>
                    Effect.logError("scheduled fan-out retry sweep failed", {
                      reason: String(err),
                    }),
                  ),
                  Effect.provide(dbLayer),
                ),
              ),
        ),
      );
    }

    let hardDeleteLayer: Layer.Layer<Db | EmailService> | Layer.Layer<Db> = dbLayer;
    try {
      hardDeleteLayer = Layer.merge(dbLayer, selectEmailLayer(env, osnLoggerLayer));
    } catch (error) {
      await runOsn(
        Effect.logError("scheduled hard delete runs without mail: the email transport is wrong", {
          reason: error instanceof Error ? error.message : "invalid",
        }),
      );
    }
    const notices = {
      appUrl: frontendOrigin({ authorizeUiUrl: env.OSN_AUTHORIZE_UI_URL, origin: appOrigins(env) }),
      instanceName: INSTANCE_NAME,
    };
    const billing = organisationBillingConfig(env, env.BILLING ?? null);
    const billingPasses = billingForgetMaxPasses(env.OSN_BILLING_FORGET_MAX_PASSES);
    started(
      stopped.then((stop) =>
        stop
          ? undefined
          : runOsn(
              accountErasure.runHardDeleteSweep({ batchSize: maxJobs, notices }).pipe(
                Effect.catch((err) =>
                  Effect.logError("scheduled hard-delete sweep failed", { reason: String(err) }),
                ),
                Effect.andThen(
                  Effect.gen(function* () {
                    if (billingPasses === "invalid") {
                      yield* Effect.logWarning(
                        "OSN_BILLING_FORGET_MAX_PASSES is not a whole number from 1 to 3; draining one pass",
                      );
                    }
                    return yield* drainOrganisationBillingQueue(billing, {
                      maxPasses: billingPasses === "invalid" ? 1 : billingPasses,
                    });
                  }),
                ),
                Effect.provide(hardDeleteLayer),
              ),
            ),
      ),
    );

    started(
      runOsn(
        runExpiredAuthCodeSweep().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled OIDC code sweep failed", { reason: String(err) }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    const sweepChunks = rotatedSweepMaxChunks(env.OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS);
    started(
      runOsn(
        Effect.gen(function* () {
          if (sweepChunks === "invalid") {
            yield* Effect.logWarning(
              "OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS is not a whole number from 1 to 200; sweeping with the default",
            );
          }
          return yield* runRotatedSessionSweep({
            maxChunks: sweepChunks === "invalid" ? undefined : sweepChunks,
          });
        }).pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled rotated-session sweep failed", { reason: String(err) }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    started(
      runOsn(
        runSecurityEventSweep().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled security-event sweep failed", { reason: String(err) }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    started(
      runOsn(
        runEmailChangeSweep().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled email-change sweep failed", { reason: String(err) }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    started(
      runOsn(
        runHandleHoldSweep().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled handle-hold sweep failed", { reason: String(err) }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    ctx.waitUntil(
      Promise.allSettled(running).then(() =>
        runOsn(
          runOrganisationInviteSweep().pipe(
            Effect.catch((err) =>
              Effect.logError("scheduled organisation-invite sweep failed", {
                reason: String(err),
              }),
            ),
            Effect.provide(dbLayer),
          ),
        ),
      ),
    );
  },
};

export default handler;
