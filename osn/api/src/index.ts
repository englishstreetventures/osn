import type { D1Database, ExecutionContext, ScheduledController } from "@cloudflare/workers-types";
import { makeDbD1Live, type Db } from "@osn/db/service";
import type { CoordinationNamespace } from "@shared/coordination";
import { sweepStopState } from "@shared/db-utils/deletion-replay";
import type { EmailService } from "@shared/email";
import { installWorkersTracing } from "@shared/observability/tracing";
import { Effect, Layer } from "effect";
import { Compiled } from "elysia";

import "./aot-capture";
import { appOrigins, INSTANCE_NAME } from "./build-deps";
import { withBackgroundSink } from "./lib/background";
import { now } from "./lib/clock";
import { selectEmailLayer } from "./lib/email-layer";
import { USER_TIERS } from "./lib/native-rate-limiters";
import { publishOutboundKeyInBackground } from "./lib/outbound-arc";
import { setRunSecrets } from "./lib/run-secret";
import { osnLoggerLayer, runOsn } from "./observability";
import * as accountErasure from "./services/account-erasure";
import { aiExpected, drainAiForgets } from "./services/ai-forgets";
import { tidyAi } from "./services/ai-tidy";
import { frontendOrigin, setRuntimeTier } from "./services/auth/helpers";
import { runExpiredAuthCodeSweep } from "./services/auth/oidc";
import { rotatedSweepMaxChunks, runRotatedSessionSweep } from "./services/auth/tokens";
import { deletionAppsConfig, type DeletionAppsConfig } from "./services/deletion-apps";
import {
  billingForgetMaxPasses,
  drainOrganisationBillingQueue,
  organisationBillingConfig,
} from "./services/organisation-billing";
import {
  runEmailChangeSweep,
  runHandleHoldSweep,
  runOrganisationInviteSweep,
  runSecurityEventSweep,
} from "./services/retention";
import { tidySupport } from "./services/support-account";
import { drainSupportForgets, supportExpected } from "./services/support-forgets";
import { buildAll, isNonLocal, type BuiltWorker, type Env } from "./worker-app";

export { buildAll, type BuiltWorker, type Env } from "./worker-app";

interface Cached {
  readonly building: Promise<BuiltWorker>;
  built?: BuiltWorker;
  readonly dbBinding: D1Database;
  readonly coordinationBinding: CoordinationNamespace;
}

let cached: Cached | undefined;
let keptAppWarned = false;

function changedBinding(
  entry: Cached,
  db: D1Database,
  coordination: CoordinationNamespace,
): "DB" | "COORDINATION" | null {
  if (entry.dbBinding !== db) return "DB";
  if (entry.coordinationBinding !== coordination) return "COORDINATION";
  return null;
}

function warnOfKeptApp(binding: "DB" | "COORDINATION"): void {
  if (keptAppWarned) return;
  keptAppWarned = true;
  void runOsn(
    Effect.logWarning("osn-api kept its precompiled app across a changed binding", { binding }),
  ).catch(() => undefined);
}

// WARNING: a precompiled app's manifest is claimed once per isolate; every request must share one build.
function workerFor(
  env: Env,
  db: D1Database,
  coordination: CoordinationNamespace,
): Promise<BuiltWorker> {
  const current = cached;
  if (current !== undefined) {
    const changed = changedBinding(current, db, coordination);
    if (changed === null) return current.building;
    if (current.built === undefined || Compiled.hasProgram(current.built.app["~programId"])) {
      warnOfKeptApp(changed);
      return current.building;
    }
  }
  const entry: Cached = {
    building: buildAll(env),
    dbBinding: db,
    coordinationBinding: coordination,
  };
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

const misconfigured = (detail: string): Response =>
  new Response(JSON.stringify({ error: `Worker misconfigured: ${detail}` }), {
    status: 503,
    headers: { "Content-Type": "application/json" },
  });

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

    let worker: BuiltWorker;
    try {
      worker = await workerFor(env, env.DB, env.COORDINATION);
    } catch (error) {
      return misconfigured(error instanceof Error ? error.message : "build failed");
    }

    const requestId = resolveRequestId(request);
    const forwarded = new Request(request, { headers: new Headers(request.headers) });
    forwarded.headers.set("x-request-id", requestId);
    setRunSecrets(forwarded, env);

    const { app, publishOutboundKey } = worker;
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
    // WARNING: keep both out of `started`; the last sweep waits for everything there, so an unanswered call would hold it back.
    if (env.AI) ctx.waitUntil(runOsn(tidyAi(env.AI)));
    if (env.SUPPORT) ctx.waitUntil(runOsn(tidySupport(env.SUPPORT)));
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
      sweepStopState(stopBucket, now().epochMilliseconds).pipe(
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
              accountErasure
                .runHardDeleteSweep({
                  batchSize: maxJobs,
                  notices,
                  aiExpected: aiExpected(env),
                  supportExpected: supportExpected(env),
                })
                .pipe(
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
                  Effect.andThen(drainAiForgets(env.AI ?? null)),
                  Effect.andThen(drainSupportForgets(env.SUPPORT ?? null)),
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
