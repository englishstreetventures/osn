import { cors } from "@elysiajs/cors";
import { openapi } from "@elysiajs/openapi";
import { DbLive } from "@osn/db/service";
import type { DeletionRecordStore } from "@shared/db-utils/deletion-records";
import type { DeletionRecordBucket } from "@shared/db-utils/deletion-replay";
import { healthRoutes, observabilityPlugin } from "@shared/observability";
import type { ClientIpOptions } from "@shared/rate-limit";
import type { TurnstileVerifier } from "@shared/turnstile";
import { Elysia } from "elysia";

import type { CookieSessionConfig } from "./lib/cookie-session";
import type { CoordinationStores } from "./lib/coordination";
import { createOriginGuard } from "./lib/origin-guard";
import { createAccountErasureRoutes } from "./routes/account-erasure";
import { createAccountExportRoutes } from "./routes/account-export";
import { createArcJwksRoutes } from "./routes/arc-jwks";
import { createAuthRoutes } from "./routes/auth";
import type { DevLoginConfig } from "./routes/auth/dev-login";
import { createChangeNoticeRoutes } from "./routes/change-notices";
import { createDeletionReplayRoutes } from "./routes/deletion-replay";
import { createDisplayNameSweepRoutes } from "./routes/display-name-sweep";
import { createGraphRoutes } from "./routes/graph";
import { createInternalGraphRoutes } from "./routes/graph-internal";
import { createCoordinationHealthRoutes } from "./routes/health-coordination";
import { createInternalAccountRoutes } from "./routes/internal-account";
import { createOrganisationRoutes } from "./routes/organisation";
import { createInternalOrganisationRoutes } from "./routes/organisation-internal";
import { createProfileRoutes } from "./routes/profile";
import { createRecommendationRoutes } from "./routes/recommendations";
import type { AuthConfig } from "./services/auth";
import { frontendOrigin } from "./services/auth/helpers";
import type { CireOrganiserRevokeConfig } from "./services/cire-organiser-revoke";
import type { DeletionAppsConfig } from "./services/deletion-apps";
import type { OrganisationBillingConfig } from "./services/organisation-billing";

/**
 * Everything the Elysia composition below references. Built once at boot (Bun
 * dev entry / future Workers entry) and handed to `createApp` verbatim — the
 * factory itself never touches `process.env`, so it composes identically on
 * any runtime. The Effect layer graph (`appRuntime`) is shared, never rebuilt
 * per request (CLAUDE.md > Effect runtime).
 */
export interface AppDeps {
  /** Service name threaded through observability + health routes. */
  serviceName: string;
  /**
   * Whether to mount the Elysia `observabilityPlugin` (request id, RED metrics
   * and in-flight gauge). True on the Bun path. The Workers entry passes
   * `false`: the plugin calls `process.hrtime.bigint()` directly on every
   * request (start timestamp + duration), which is not available on workerd
   * without `nodejs_compat`, and even then it is a polyfill we'd rather not
   * depend on for request hot-path timing. Its transitive imports are otherwise
   * workerd-safe (only `@opentelemetry/api`'s no-op meter), so omitting it loses
   * only the auto-emitted metrics, which reach no exporter on workerd anyway.
   * Cloudflare records each request's handler span itself; the redacting logger
   * (the load-bearing PII guard) and `healthRoutes` stay on both paths.
   */
  includeObservabilityPlugin: boolean;
  /**
   * Whether to mount the `@elysiajs/openapi` plugin — the Scalar UI at
   * `/openapi` and the document at `/openapi/json`. True on `local` and on the
   * `dev` tier; false on `staging` and `production`.
   *
   * The document is a complete map of every route, every parameter and every
   * error shape, and nothing reads it at runtime: `shared/openapi/osn.json` is
   * committed, generated clients are built from that file, and the generator
   * boots its own app to produce it. So a deployed public host gains nothing by
   * serving it and loses the cheapest reconnaissance step an attacker has.
   *
   * `buildAppDeps` derives this from `OSN_ENV` and fails closed — a tier string
   * it doesn't recognise is not `dev`, so the docs stay off.
   */
  includeOpenapiPlugin: boolean;
  /** Auth config (rp id/name, origins, issuer, JWT key material, TTLs, pepper). */
  authConfig: AuthConfig;
  /** Cookie session config — drives Secure flag + `__Host-` prefix. */
  cookieConfig: CookieSessionConfig;
  /** Resolved + validated CORS allowlist. */
  corsOrigins: string[];
  /** Origin-header guard derived from `corsOrigins`. */
  originGuard: ReturnType<typeof createOriginGuard>;
  /** DB + email Effect layer (used directly by auth + account-erasure). */
  dbAndEmailLayer: Parameters<typeof createAuthRoutes>[1];
  /** Observability Effect layer (logger/tracing/metrics). */
  observabilityLayer: Parameters<typeof createAuthRoutes>[2];
  /** Shared `ManagedRuntime` — the layer graph, built once. */
  appRuntime: Parameters<typeof createAuthRoutes>[6];
  /**
   * Per-IP auth rate limiters: the coordination bundle's, with the one-minute
   * ones on native bindings where the Worker has them.
   */
  authRateLimiters: CoordinationStores["authRateLimiters"];
  /** Per-user graph write rate limiter. */
  graphRateLimiter: CoordinationStores["graphRateLimiter"];
  /** Per-user org write rate limiter. */
  orgRateLimiter: CoordinationStores["orgRateLimiter"];
  /** Per-IP profile rate limiters. */
  profileRateLimiters: CoordinationStores["profileRateLimiters"];
  /** Per-user recommendation rate limiters. */
  recommendationRateLimiters: CoordinationStores["recommendationRateLimiters"];
  /** Per-account account-export limiter, and the per-IP guard in front of it. */
  accountExportLimiter: CoordinationStores["accountExportLimiter"];
  accountExportIpLimiter: CoordinationStores["accountExportIpLimiter"];
  /** The minute and hour budgets on `GET /.well-known/arc-jwks.json` (`routes/arc-jwks.ts`). */
  arcJwksRateLimiters: CoordinationStores["arcJwksRateLimiters"];
  /** Per-account deletion, restore and status limiters. */
  accountErasureRateLimiters: CoordinationStores["accountErasureRateLimiters"];
  /** Single-use guard for step-up JWTs. */
  stepUpJtiStore: CoordinationStores["stepUpJtiStore"];
  /** Single-use claims on discoverable passkey challenges. */
  passkeyChallengeClaims: CoordinationStores["passkeyChallengeClaims"];
  /** Single-use claims on Email Verification API nonces. */
  emailVerificationNonceClaims: CoordinationStores["emailVerificationNonceClaims"];
  /**
   * The ceremony / pending-state stores, the three lockout counters and the
   * three per-account caps, from the coordination bundle. Spread into the
   * auth config every route factory gets, alongside the step-up guard.
   */
  ceremonyStores: CoordinationStores["ceremonyStores"];
  recoveryLockoutStore: CoordinationStores["recoveryLockoutStore"];
  recoveryOtpLockoutStore: CoordinationStores["recoveryOtpLockoutStore"];
  totpLockoutStore: CoordinationStores["totpLockoutStore"];
  registrationLinkLockoutStore: CoordinationStores["registrationLinkLockoutStore"];
  registrationFirstLinkCap: CoordinationStores["registrationFirstLinkCap"];
  stepUpLinkLockoutStore: CoordinationStores["stepUpLinkLockoutStore"];
  profileSwitchCap: CoordinationStores["profileSwitchCap"];
  emailChangeBeginCap: CoordinationStores["emailChangeBeginCap"];
  recoveryLinkAddressCap: CoordinationStores["recoveryLinkAddressCap"];
  recoveryResendCap: CoordinationStores["recoveryResendCap"];
  recoveryLinkCeiling: CoordinationStores["recoveryLinkCeiling"];
  registrationSendCap: CoordinationStores["registrationSendCap"];
  stepUpLinkCeiling: CoordinationStores["stepUpLinkCeiling"];
  linkResendCap: CoordinationStores["linkResendCap"];
  /** The coordination round trip `GET /health/coordination` runs. */
  healthProbe: CoordinationStores["healthProbe"];
  /** Per-IP limiter in front of it: native where the Worker has the binding. */
  healthProbeLimiter: CoordinationStores["healthProbeLimiter"];
  /**
   * Client-IP trust policy. Derived from `TRUSTED_PROXY_COUNT`. Threaded
   * into the auth + profile route factories so per-IP rate-limit keying + the
   * security-event IP hash are spoofing-safe behind a known proxy topology.
   */
  clientIpConfig: Omit<ClientIpOptions, "socketIp">;
  /**
   * Shared `INTERNAL_SERVICE_SECRET` gating `/graph/internal/register-service`,
   * `/graph/internal/service-keys/:keyId` and
   * `/graph/internal/service-scopes/:serviceId`. Threaded through the factory
   * (not read from `process.env` inside the route) because on workerd secrets
   * live ONLY on the `env` binding. `undefined` ⇒ those endpoints answer 501.
   */
  internalServiceSecret: string | undefined;
  /**
   * `OSN_CHANGE_NOTICE_SECRET`, the bearer of the operator's runs: `POST
   * /internal/change-notices/:noticeId/send`, which mails a change notice to
   * every account, and `POST /internal/display-names/normalise`, which applies
   * the display-name rule to names stored before it. Its own secret, not the
   * shared one above: only this Worker and the production Environment hold
   * it. `undefined`, or under 32 characters ⇒ both routes answer 501.
   */
  changeNoticeSecret: string | undefined;
  /** The parsed change-notice registry file (`services/change-notices.json`). */
  changeNotices: unknown;
  /**
   * `OSN_DELETION_REPLAY_SECRET`, the bearer of `POST
   * /internal/deletion-records/replay`, the operator's replay of the deletion
   * records after a restore of this Worker's database. Its own secret: only
   * this Worker and the production Environment hold it. `undefined`, or under
   * 32 characters ⇒ the route answers 501.
   */
  deletionReplaySecret: string | undefined;
  /** The bucket the deletion records are kept in, which the replay reads; null ⇒ the replay answers 501. */
  deletionRecordBucket: DeletionRecordBucket | null;
  /**
   * Cloudflare Turnstile verifier (bot protection). KEY-OPTIONAL: `null` when
   * the `TURNSTILE_SECRET_KEY` secret is unset ⇒ the register / passkey-login
   * gates are skipped. A verifier ⇒ those gates enforce siteverify, fail-closed.
   * Built once per isolate in the composition root and threaded into
   * `createAuthRoutes`.
   */
  turnstileVerifier: TurnstileVerifier | null;
  /**
   * Passkey-less dev sign-in config. `null` on every tier but `local` / `dev`,
   * and `null` there too unless `DEV_LOGIN_SECRET` is set — in which case the
   * routes are never mounted at all. See `routes/auth/dev-login.ts`.
   */
  devLogin: DevLoginConfig | null;
  /**
   * The back-channel that ends an account's cire organiser sessions on sign
   * out everywhere else, on revoking cire's connection and at an account
   * deletion's soft delete. Built from `CIRE_API_URL`, `CIRE_INTERNAL_REVOKE_SECRET` and
   * `CIRE_OIDC_CLIENT_ID`; with any of them unset or unusable, each such
   * request is skipped with a warning. See `services/cire-organiser-revoke`.
   */
  cireOrganiserRevoke: CireOrganiserRevokeConfig;
  /**
   * Where the account deletion's preview, session end and export reach each
   * app (`PULSE_API_URL`, `ZAP_API_URL`, `CIRE_API_URL`, `OSN_DELETION_ABSENT_APPS`), and the
   * ARC kid secret their calls carry. See `services/deletion-apps`.
   */
  deletionApps: DeletionAppsConfig;
  /**
   * Where each accepted account deletion, cancel and profile deletion is
   * recorded outside the database, so a database restore cannot lose it
   * (`lib/deletion-records.ts`).
   */
  deletionRecords: DeletionRecordStore;
  /**
   * Where a deleted organisation's billing is forgotten: the `BILLING`
   * binding (or the local stand-in) and the issuer its references name. See
   * `services/organisation-billing`.
   */
  organisationBilling: OrganisationBillingConfig;
  /**
   * Elysia ahead-of-time handler compilation. AOT uses `new Function(...)`,
   * which workerd forbids ("Code generation from strings disallowed"). The Bun
   * path leaves this `true` (default, faster); the Workers entry passes `false`.
   */
  aot: boolean;
}

/**
 * Pure application factory. Composes the Elysia app from pre-built dependencies
 * — knows nothing about `process.env`, the runtime, or how `deps` were built.
 * The env-driven wiring lives in `buildAppDeps` (`build-deps.ts`), fed by the
 * two entry points (`local.ts`, `index.ts`).
 */
export function createApp(deps: AppDeps) {
  const {
    serviceName,
    includeObservabilityPlugin,
    includeOpenapiPlugin,
    authConfig,
    cookieConfig,
    corsOrigins,
    originGuard,
    dbAndEmailLayer,
    observabilityLayer,
    appRuntime,
    authRateLimiters,
    graphRateLimiter,
    orgRateLimiter,
    profileRateLimiters,
    recommendationRateLimiters,
    accountExportLimiter,
    accountExportIpLimiter,
    arcJwksRateLimiters,
    accountErasureRateLimiters,
    stepUpJtiStore,
    passkeyChallengeClaims,
    emailVerificationNonceClaims,
    ceremonyStores,
    recoveryLockoutStore,
    recoveryOtpLockoutStore,
    totpLockoutStore,
    registrationLinkLockoutStore,
    registrationFirstLinkCap,
    stepUpLinkLockoutStore,
    profileSwitchCap,
    emailChangeBeginCap,
    recoveryLinkAddressCap,
    recoveryResendCap,
    recoveryLinkCeiling,
    registrationSendCap,
    stepUpLinkCeiling,
    linkResendCap,
    healthProbe,
    healthProbeLimiter,
    clientIpConfig,
    internalServiceSecret,
    changeNoticeSecret,
    changeNotices,
    deletionReplaySecret,
    deletionRecordBucket,
    turnstileVerifier,
    devLogin,
    cireOrganiserRevoke,
    deletionApps,
    deletionRecords,
    organisationBilling,
    aot,
  } = deps;

  // `aot: false` disables Elysia's ahead-of-time handler compilation, which
  // uses `new Function(...)` — forbidden on workerd ("Code generation from
  // strings disallowed"). The Workers path passes `false`; the Bun path keeps
  // AOT on (default). Mirrors cire's Workers app. The flag propagates to the
  // route plugins composed via `.use()` below.
  const base = new Elysia({ aot })
    // `maxAge` is in seconds. A waiting sign-up tab polls the same URL every few
    // seconds; a cached preflight halves its requests. A narrowed allow-list
    // reaches a browser within ten minutes.
    //
    // `exposeHeaders` names every response header an app reads across the
    // origin: the export's file name (`@osn/client`'s `exportAccount`) and a
    // refused grant's `Retry-After` (`@osn/client`'s renewal pause). The
    // plugin's default exposes only the names of the request's headers.
    .use(
      cors({
        origin: corsOrigins,
        credentials: true,
        maxAge: 600,
        exposeHeaders: ["Content-Disposition", "Retry-After"],
      }),
    )
    .onBeforeHandle(originGuard);

  // The per-request observability plugin is gated behind a deps flag: the Bun
  // path mounts it; the Workers path omits it (see `includeObservabilityPlugin`
  // in AppDeps for why — `process.hrtime` on the request hot path). `healthRoutes`
  // and the redacting logger remain on both paths regardless.
  const withObservability = includeObservabilityPlugin ? base.use(observabilityPlugin()) : base;

  const withRoot = withObservability
    .use(healthRoutes({ serviceName }))
    .use(
      createCoordinationHealthRoutes(
        healthProbe,
        healthProbeLimiter,
        internalServiceSecret,
        clientIpConfig,
      ),
    )
    .get("/", () => ({ status: "ok", service: "osn-auth" }));

  // The docs are gated the same way, and mounted in the same position in the
  // chain either way: the plugin renders from the finished route table, so the
  // document is identical wherever it sits, but keeping the position fixed
  // keeps the committed spec byte-stable.
  const withDocs = includeOpenapiPlugin
    ? withRoot.use(
        openapi({
          documentation: {
            info: { title: "OSN Identity API", version: "1.0.0" },
            components: {
              securitySchemes: {
                bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
              },
            },
          },
          // Only exact strings work here. The option is typed to accept a RegExp
          // as well, but the plugin matches with `excludePaths.includes(path)`, so
          // a pattern silently matches nothing. The ARC-gated internal prefixes
          // are therefore dropped in `scripts/generate-openapi.ts` instead.
          //
          // `staticFile: false` because the plugin's static-asset heuristic is
          // "the path contains a dot", which silently drops
          // `/.well-known/openid-configuration` and `/.well-known/jwks.json` —
          // the two endpoints every relying party reads first. No route here
          // serves a file, so nothing else changes.
          exclude: {
            paths: ["/", "/health", "/health/coordination", "/ready"],
            staticFile: false,
          },
        }),
      )
    : withRoot;

  // The coordination stores join the auth config, and every route factory
  // gets this one. A factory given the bare `authConfig` builds an auth
  // service on in-memory defaults, whose step-up guard is then single-use
  // per isolate rather than across every isolate.
  const sharedAuthConfig: AuthConfig = {
    ...authConfig,
    stepUpJtiStore,
    passkeyChallengeClaims,
    emailVerificationNonceClaims,
    ceremonyStores,
    recoveryLockoutStore,
    recoveryOtpLockoutStore,
    totpLockoutStore,
    registrationLinkLockoutStore,
    registrationFirstLinkCap,
    stepUpLinkLockoutStore,
    profileSwitchCap,
    emailChangeBeginCap,
    recoveryLinkAddressCap,
    recoveryResendCap,
    recoveryLinkCeiling,
    registrationSendCap,
    stepUpLinkCeiling,
    linkResendCap,
  };

  return withDocs
    .use(
      createAuthRoutes(
        sharedAuthConfig,
        dbAndEmailLayer,
        observabilityLayer,
        authRateLimiters,
        cookieConfig,
        clientIpConfig,
        appRuntime,
        turnstileVerifier,
        devLogin,
        cireOrganiserRevoke,
      ),
    )
    .use(
      createGraphRoutes(sharedAuthConfig, DbLive, observabilityLayer, graphRateLimiter, appRuntime),
    )
    .use(createInternalGraphRoutes(DbLive, appRuntime, internalServiceSecret, observabilityLayer))
    .use(
      createOrganisationRoutes(
        sharedAuthConfig,
        dbAndEmailLayer,
        observabilityLayer,
        orgRateLimiter,
        appRuntime,
        organisationBilling,
      ),
    )
    .use(createInternalOrganisationRoutes(DbLive, appRuntime))
    .use(
      createProfileRoutes(
        sharedAuthConfig,
        DbLive,
        observabilityLayer,
        profileRateLimiters,
        clientIpConfig,
        appRuntime,
        deletionRecords,
      ),
    )
    .use(
      createRecommendationRoutes(
        sharedAuthConfig,
        DbLive,
        observabilityLayer,
        recommendationRateLimiters,
        appRuntime,
      ),
    )
    .use(
      createAccountErasureRoutes(
        sharedAuthConfig,
        dbAndEmailLayer,
        observabilityLayer,
        accountErasureRateLimiters,
        cookieConfig,
        clientIpConfig,
        appRuntime,
        deletionApps,
        cireOrganiserRevoke,
        deletionRecords,
      ),
    )
    .use(
      createAccountExportRoutes(
        sharedAuthConfig,
        cookieConfig,
        DbLive,
        observabilityLayer,
        accountExportLimiter,
        accountExportIpLimiter,
        clientIpConfig,
        appRuntime,
        deletionApps,
      ),
    )
    .use(
      createArcJwksRoutes(
        DbLive,
        observabilityLayer,
        appRuntime,
        arcJwksRateLimiters,
        clientIpConfig,
        Object.values(deletionApps.urls).map((url) => new URL(url).hostname),
        deletionApps.arc,
      ),
    )
    .use(createInternalAccountRoutes(sharedAuthConfig, DbLive, appRuntime))
    .use(
      createChangeNoticeRoutes(
        {
          secret: changeNoticeSecret,
          registry: changeNotices,
          appUrl: frontendOrigin(sharedAuthConfig),
          instanceName: sharedAuthConfig.instanceName,
        },
        dbAndEmailLayer,
        observabilityLayer,
        appRuntime,
      ),
    )
    .use(
      createDisplayNameSweepRoutes(
        { secret: changeNoticeSecret },
        DbLive,
        observabilityLayer,
        appRuntime,
      ),
    )
    .use(
      createDeletionReplayRoutes(
        {
          secret: deletionReplaySecret,
          bucket: deletionRecordBucket,
          authConfig: sharedAuthConfig,
        },
        DbLive,
        observabilityLayer,
        appRuntime,
      ),
    );
}

export type App = ReturnType<typeof createApp>;
