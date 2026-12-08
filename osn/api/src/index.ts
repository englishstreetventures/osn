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
  runSecurityEventSweep,
} from "./services/retention";

// ---------------------------------------------------------------------------
// Cloudflare Workers handler for @osn/api. The Worker's module is
// `entry.ts`, which re-exports this handler alongside the `CoordinationStore`
// Durable Object class.
//
// Mirrors `cire/api/src/index.ts` (the proven Elysia-on-Workers template):
// per-isolate `cached`, fail-closed 503 on missing bindings/vars, build from
// the request-scoped `env` binding (NOT module-top `process.env`), and a cron
// `scheduled` handler for the deletion sweeper. The Bun dev server lives in
// `local.ts`. Everything env-driven is read from `env` here so the same
// `createApp` factory composes identically on workerd.
//
// Local `wrangler dev` (OSN_ENV unset/local) needs NO external services: D1
// and the `COORDINATION` Durable Object are miniflare-local.
// ---------------------------------------------------------------------------

/**
 * Worker bindings + vars. Mirrors `wrangler.toml` ([[d1_databases]], [vars],
 * secrets). Bindings/vars are optional in the type because a misconfigured
 * deployment must fail at the edge with a 503, not a type lie — `fetch` checks
 * the required set explicitly below.
 */
export interface Env {
  DB?: D1Database;
  // The `CoordinationStore` Durable Object namespace: every rate limiter,
  // ceremony store, step-up token guard and lockout counter that must be
  // shared across isolates. Required in every tier; absent ⇒ 503.
  COORDINATION?: CoordinationNamespace;
  // The `osn-deletion-records` R2 bucket: each accepted account deletion, its
  // cancel and each profile deletion is recorded here before it is written, so
  // a D1 restore cannot lose it. Absent ⇒ those requests answer 503.
  DELETION_RECORDS?: R2Bucket;
  // The billing Worker's forget-only `BillingErasure` entrypoint (service
  // binding). A deleted organisation's billing is forgotten through it.
  // Absent ⇒ every queued forget waits, logged as an error on a deployed tier.
  BILLING?: OrganisationBillingBinding;
  // Cloudflare Workers native Rate Limiting bindings. Declared as
  // `[[ratelimits]]` blocks in wrangler.toml (one per 60s budget tier), mirrored
  // into every named env. Present ONLY on the Workers runtime; when present the
  // 60s-window per-IP auth limiters run on these (global + atomic edge) instead
  // of the coordination store. Absent ⇒ those limiters stay on the store.
  RL_AUTH_IP_5_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_10_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_20_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_30_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_60_60?: WorkersRateLimitBinding;
  // Per-user native bindings for graph and organisation writes and the two
  // recommendation endpoints. Required outside local: absent ⇒ 503, rather
  // than spending a store call per keystroke.
  RL_USER_20_60?: WorkersRateLimitBinding;
  RL_USER_60_60?: WorkersRateLimitBinding;
  // Non-secret vars (wrangler `[vars]`)
  OSN_ENV?: string;
  OSN_RP_ID?: string;
  OSN_RP_NAME?: string;
  OSN_ORIGIN?: string;
  OSN_ISSUER_URL?: string;
  OSN_CORS_ORIGIN?: string;
  // `Domain` for the readable `osn_has_session` marker only — never for the
  // session cookie, which stays `__Host-` prefixed and host-only. Needed
  // because the issuer and the app are different hosts; set it to the app's
  // apex, not this Worker's host. Unset ⇒ marker is host-only (correct for
  // localhost, where issuer and app share a host).
  OSN_COOKIE_DOMAIN?: string;
  OSN_ACCESS_TOKEN_TTL?: string;
  OSN_REFRESH_TOKEN_TTL?: string;
  // The rotated-session sweep's chunks per cron run (`rotatedSweepMaxChunks`).
  // Unset: 10, a Workers Free tier's share. Staging and production set 100.
  OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS?: string;
  OSN_EMAIL_FROM?: string;
  // Explicit opt-in: when truthy AND the Cloudflare email creds are absent in a
  // non-local env, osn-api boots with a no-op email transport (transactional
  // mail discarded, not delivered) instead of throwing. Unset = fail-closed.
  OSN_EMAIL_OPTIONAL?: string;
  // Where `/authorize` sends the browser when a request needs the user —
  // sign-in, profile choice, or consent. Unset falls back to `/authorize` on
  // the first configured origin.
  OSN_AUTHORIZE_UI_URL?: string;
  // Sign-up accepts a browser Email Verification API token when truthy. Unset
  // (every tier today) = off. Read once, in `build-deps.ts`.
  OSN_EMAIL_VERIFICATION_API?: string;
  // Local E2E only; a deployed tier refuses to boot with it. See `build-deps.ts`.
  OSN_EMAIL_VERIFICATION_EMULATOR_URL?: string;
  // Where the account deletion reaches each app, and the apps this tier does
  // not run (comma-separated). `deletionAppsConfig` reads them.
  PULSE_API_URL?: string;
  ZAP_API_URL?: string;
  // cire-api's origin: the deletion reaches cire here, and so does the
  // organiser-session revoke (bearer: CIRE_INTERNAL_REVOKE_SECRET below).
  CIRE_API_URL?: string;
  // cire's organiser portal: where Musubi sends a person back after they
  // confirm a cire step-up request. `appStepUpReturnConfig` reads it.
  CIRE_ORGANISER_ORIGIN?: string;
  OSN_DELETION_ABSENT_APPS?: string;
  // Jobs one deletion fan-out pass reaches, and accounts one hard-delete pass
  // erases. Unset: 4, inside Workers Free's 50 queries a cron run. Production
  // sets 50.
  OSN_DELETION_FANOUT_MAX_JOBS?: string;
  // Passes of the billing forget queue one cron run makes, 8 forgets each,
  // while each pass is full and the billing Worker takes its calls. Unset: 1,
  // inside Workers Free's 50 queries a cron run. Production sets 3.
  OSN_BILLING_FORGET_MAX_PASSES?: string;
  // cire's OIDC client id. Every cire organiser-session revoke needs it: it
  // finds the account's profiles that signed in to cire by their consent to
  // this client.
  CIRE_OIDC_CLIENT_ID?: string;
  TRUSTED_PROXY_COUNT?: string;
  // Secrets (`wrangler secret put`) — present ONLY on `env`, never process.env.
  // Shared with cire-api, which must hold the same value. KEY-OPTIONAL.
  CIRE_INTERNAL_REVOKE_SECRET?: string;
  OSN_JWT_PRIVATE_KEY?: string;
  OSN_JWT_PUBLIC_KEY?: string;
  OSN_SESSION_IP_PEPPER?: string;
  // AES-GCM key (32 random bytes, base64) that TOTP shared secrets are
  // encrypted under at rest. REQUIRED in every non-local tier — osn-api refuses
  // to boot without it rather than storing a second factor in plain text.
  // `wrangler secret put OSN_TOTP_ENCRYPTION_KEY --env <tier>`.
  OSN_TOTP_ENCRYPTION_KEY?: string;
  // The OUTGOING key while a rotation drains. OPTIONAL in every tier: set it to
  // the old key BEFORE installing a new OSN_TOTP_ENCRYPTION_KEY, and delete it
  // once every credential has re-encrypted. Rows written under either key
  // verify while both are set. A malformed value still fails the boot.
  OSN_TOTP_ENCRYPTION_KEY_PREVIOUS?: string;
  // HMAC key behind every pairwise OIDC `sub`. Permanent: rotating it changes
  // every subject a relying party has on file. `wrangler secret put
  // OSN_PAIRWISE_SALT`.
  OSN_PAIRWISE_SALT?: string;
  // Preferred email transport (Resend HTTP API). When set in a non-local env,
  // ResendEmailLive is selected over Cloudflare email + the degraded opt-in.
  // `wrangler secret put RESEND_API_KEY`. See `lib/email-layer`.
  RESEND_API_KEY?: string;
  // Local emulation only: a loopback origin for a Resend emulator. Never set in
  // a deployed tier — osn-api refuses to boot with it there. See `lib/email-layer`.
  RESEND_API_URL?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_EMAIL_API_TOKEN?: string;
  INTERNAL_SERVICE_SECRET?: string;
  // Keys the MAC on osn-api's ARC key ids, held for that alone. REQUIRED in
  // every non-local tier, at least 32 characters, never INTERNAL_SERVICE_SECRET's
  // value; zap-api and cire-api hold the same value. `deletionAppsConfig` reads it.
  OSN_ARC_KID_SECRET?: string;
  // The operator's change-notice run (routes/change-notices.ts). Optional.
  OSN_CHANGE_NOTICE_SECRET?: string;
  // The operator's replay of deletion records after a restore
  // (routes/deletion-replay.ts). Optional, production only.
  OSN_DELETION_REPLAY_SECRET?: string;
  // Turnstile bot-protection secret (KEY-OPTIONAL). When set, `/register/begin`
  // and `/login/passkey/begin` require a valid Turnstile token (fail-closed).
  // Unset ⇒ those gates are skipped. `wrangler secret put TURNSTILE_SECRET_KEY`.
  TURNSTILE_SECRET_KEY?: string;
  // Passkey-less dev sign-in (`GET /dev/login`). Mounted ONLY when the tier is
  // local/dev AND this is set; unset ⇒ the route is a 404. Never set it on
  // staging or production — the tier gate would ignore it, but do not rely on
  // that. Deployed dev reads the `dev` GitHub Environment's DEV_LOGIN_SECRET,
  // which the musubi stack (musubi/infra) uploads on every dev deploy.
  DEV_LOGIN_SECRET?: string;
  // Comma-separated origins a dev-login `return_to` may redirect to. Unset ⇒
  // no redirect target is accepted (400). A plain var, not a secret.
  DEV_LOGIN_RETURN_ORIGINS?: string;
}

const isNonLocal = (env: Env): boolean => !!env.OSN_ENV && env.OSN_ENV !== "local";

// The Elysia app graph + the coordination stores + the shared Effect runtime
// (built inside `buildAppDeps`) are heavy to compose, so build them ONCE per
// isolate and cache — NOT per request. `env` bindings are stable within an
// isolate; the guard on the binding identities rebuilds defensively if that
// ever changes. Nothing in the request path (`cached.app.fetch`) reconstructs
// any of them.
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

  // Email transport — same selection as the Bun path, from `env`. Fail-closed by
  // default in non-local; boots with a no-op transport (loud warning) ONLY when
  // the operator has explicitly set OSN_EMAIL_OPTIONAL. See `lib/email-layer`.
  const emailLayer = selectEmailLayer(env, osnLoggerLayer);

  // D1-backed DB layer for this isolate. `env.DB` presence is asserted in
  // `fetch` before `buildAll` runs.
  const dbAndEmailLayer = Layer.merge(makeDbD1Live(env.DB as D1Database), emailLayer);

  // `buildAppDeps` names the string-valued vars/secrets it reads, and `Env` is a
  // superset of them, so it takes the whole binding as-is; `env.DB` (a non-string
  // binding) is consumed above for the D1 layer.
  const built = await buildAppDeps(env, {
    // Every isolate shares these through the Durable Object, so a limiter, a
    // ceremony or a single-use claim holds across the whole Worker.
    coordination: (onError) => createDurableCoordination(coordinationBinding, onError),
    dbAndEmailLayer,
    observabilityLayer: osnLoggerLayer,
    // Workers entry omits the per-request observability plugin: it calls
    // `process.hrtime.bigint()` on every request, which is not available on
    // workerd. `healthRoutes` + the redacting logger stay on (see AppDeps). The
    // plugin's x-request-id sanitization is applied below instead.
    includeObservabilityPlugin: false,
    // Behind Cloudflare in every deployed tier, trust `cf-connecting-ip`
    // exclusively for per-IP keying (never the spoofable XFF). Local `wrangler
    // dev` (OSN_ENV unset/"local") has no real CF in front, so keep the legacy
    // socket/XFF path there — `cf-connecting-ip` would be absent and every
    // request would resolve to UNRESOLVED_IP → deny.
    trustCloudflare: isNonLocal(env),
    // The native Workers rate-limit bindings, when declared. Absent ⇒ those
    // limiters stay on the coordination store.
    rateLimitBindings: readOsnRateLimitBindings(env),
    // No bucket bound ⇒ a store that refuses every write, whatever the tier:
    // a deletion is refused rather than accepted unrecorded.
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
    // Mirror this invocation's Effect spans into its Cloudflare trace. First,
    // before anything can open a span; without a context it clears instead.
    installWorkersTracing(ctx?.tracing);

    // Tell the auth helpers which tier this is, from the binding rather than
    // `process.env`. The dev-OTP log line is gated on it, and a `process.env`
    // that reads empty on workerd would put a live OTP code in the log sink.
    setRuntimeTier(env.OSN_ENV);

    // Fail closed at the edge if any required binding/var is missing, rather
    // than letting createApp fall back to localhost dev defaults in a
    // misconfigured deployment.
    const missing = [
      !env.DB && "DB",
      // Every tier: without it there is no shared limiter, ceremony store or
      // single-use guard, and no per-isolate stand-in is safe to run instead.
      !env.COORDINATION && "COORDINATION",
      // The per-user limiters run only on these in a deployed tier.
      ...USER_TIERS.map((tier) => isNonLocal(env) && !env[tier] && tier),
      // In a deployed tier the issuer/CORS/RP must be set explicitly — the
      // localhost defaults are local-dev only. `buildAppDeps` itself throws on
      // the security-critical missing secrets (JWT keys, IP pepper, CF email);
      // surfacing those as a 503 happens via the try/catch below.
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
        // A misconfigured deploy (missing secret / bad key) fails LOUD as a
        // 503 rather than serving a downgraded app.
        return misconfigured(error instanceof Error ? error.message : "build failed");
      }
    }

    // Sanitize + echo the request id (the observability plugin does this on
    // Bun; it's off on Workers). Inject the sanitized value on the way in so
    // any downstream logging sees the safe id, and echo it on the response.
    const requestId = resolveRequestId(request);
    const forwarded = new Request(request, { headers: new Headers(request.headers) });
    forwarded.headers.set("x-request-id", requestId);

    // Everything the request forks through `forkBackground` is collected here
    // and handed to `waitUntil` below, so an outbound send that outlives the
    // response still runs on workerd. With no `ctx` this is a pass-through.
    const { app, publishOutboundKey } = cached;
    const response = await withBackgroundSink(ctx, async () => app.fetch(forwarded));
    // Response from Elysia may have immutable headers; clone to set ours.
    const out = new Response(response.body, response);
    out.headers.set("x-request-id", requestId);

    // The isolate's outbound ARC key is written after its first request,
    // whatever the route, and its replacement after the first request once
    // due; the answer above never waits for it, and a failed write never
    // reaches it. Only a caller with no `ctx` (a test) skips this: workerd
    // drops a promise `waitUntil` does not hold.
    if (ctx) {
      const publishing = publishOutboundKey();
      if (publishing) ctx.waitUntil(publishing);
    }

    return out;
  },

  // Cron-triggered maintenance. Replaces the Bun `setInterval` deletion sweeper
  // (account-erasure fan-out retry + hard-delete). Configured by the
  // `[triggers] crons` entry in wrangler.toml (every 6h — matching the Bun
  // SWEEPER_INTERVAL default). Every sweep below is its own `waitUntil` +
  // `Effect.catch`, so a failure in one never aborts another and the isolate
  // stays alive until each settles. All of them share the invocation's D1
  // query allowance (50 on Workers Free); the deletion sweeps' per-run cap,
  // `OSN_DELETION_FANOUT_MAX_JOBS`, is what keeps them inside it.
  //
  // The fan-out signs its calls with this isolate's outbound ARC key, which it
  // publishes first (`lib/outbound-arc.ts`); apps verify against the published
  // set, so no registration with each app is needed. Every run whose deletion
  // app settings parse also writes the key when one is due, whatever the
  // sweeps find, as every request does.
  async scheduled(_event, env, ctx) {
    installWorkersTracing(ctx.tracing);
    setRuntimeTier(env.OSN_ENV);
    if (!env.DB) return;
    const dbLayer = makeDbD1Live(env.DB);
    // The deletion sweeps wait while the operator's stop object is in the
    // deletion-record bucket: put there before a database restore and lifted
    // once the replay of the deletion records has held every job the restore
    // brought back (`wiki/compliance/backup-dr.md`). A bucket that fails, or
    // does not answer within 5 seconds, stops them too. Only those two sweeps
    // wait on the answer; every other sweep starts at once.
    // A deployed tier that lost its bucket binding reads as a bucket that
    // cannot answer: stopped. Only a local run, which binds none, sweeps.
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
      // Beside the fan-out, which shares this write when it has a call to make.
      const publishing = publishOutboundKeyInBackground(config.arc, (effect) =>
        runOsn(effect.pipe(Effect.provide(dbLayer))),
      );
      if (publishing) ctx.waitUntil(publishing);
    }

    if (deletionApps !== null) {
      const config = deletionApps;
      ctx.waitUntil(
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

    // The hard delete mails the account's address and each organisation's
    // new owner once it has removed the account. The transport is chosen as
    // the routes' is; a tier whose transport cannot be built still erases,
    // with no mail, and says so once.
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
    // Then the billing forget of every organisation a deletion queued, the
    // hard delete's just now among them: up to the tier's passes of the
    // queue, after the hard delete in the same chain, waiting on the same stop.
    const billing = organisationBillingConfig(env, env.BILLING ?? null);
    const billingPasses = billingForgetMaxPasses(env.OSN_BILLING_FORGET_MAX_PASSES);
    ctx.waitUntil(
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

    // Reap OIDC authorization codes that were minted and never exchanged. A
    // redeemed code deletes itself; only abandoned or endpoint-spammed codes
    // outlive their 60s TTL, and left unswept they grow without bound.
    ctx.waitUntil(
      runOsn(
        runExpiredAuthCodeSweep().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled OIDC code sweep failed", { reason: String(err) }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    // Reap expired rotation records. Every refresh writes one, and nothing
    // else removes a record whose token was never replayed; the sweep is
    // bounded per run, by this tier's chunk cap, so a backlog drains over
    // several ticks.
    const sweepChunks = rotatedSweepMaxChunks(env.OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS);
    ctx.waitUntil(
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

    // Retention sweeps (`wiki/compliance/retention.md`): security events past
    // 12 months, email-change records past 90 days, and handle holds past
    // their release. Each deletes at most two chunks of 500 a run.
    ctx.waitUntil(
      runOsn(
        runSecurityEventSweep().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled security-event sweep failed", { reason: String(err) }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    ctx.waitUntil(
      runOsn(
        runEmailChangeSweep().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled email-change sweep failed", { reason: String(err) }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    ctx.waitUntil(
      runOsn(
        runHandleHoldSweep().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled handle-hold sweep failed", { reason: String(err) }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );
  },
};

export default handler;
