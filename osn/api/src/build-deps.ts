import type { Db } from "@osn/db/service";
import { generateArcKeyPair, importKeyFromJwk, thumbprintKid } from "@shared/crypto";
import {
  type DeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import type { DeletionRecordBucket } from "@shared/db-utils/deletion-replay";
import type { EmailService } from "@shared/email";
import { parseDeploymentEnvironment } from "@shared/observability/config";
import { createTurnstileVerifier } from "@shared/turnstile";
import { Effect, Layer, ManagedRuntime } from "effect";

import type { AppDeps } from "./app";
import type { CookieSessionConfig } from "./lib/cookie-session";
import type { CoordinationBuilder, CoordinationErrorReporter } from "./lib/coordination";
import { assertCorsOriginsConfigured, resolveCorsOrigins } from "./lib/cors-config";
import {
  type OsnRateLimitBindings,
  selectAuthRateLimiters,
  selectOsnLimiters,
} from "./lib/native-rate-limiters";
import { createOriginGuard } from "./lib/origin-guard";
import {
  createTotpKeyRing,
  generateEphemeralTotpEncryptionKey,
  importTotpEncryptionKey,
} from "./lib/totp-secret-crypto";
import type { AuthConfig } from "./services/auth";
import { appStepUpReturnConfig } from "./services/auth/app-step-up";
import { clientAppOrigins } from "./services/auth/client-links";
import {
  createIssuerNetwork,
  emulatedIssuerFetch,
} from "./services/auth/email-verification-network";
import changeNotices from "./services/change-notices.json";
import { cireOrganiserRevokeConfig } from "./services/cire-organiser-revoke";
import { deletionAppsConfig } from "./services/deletion-apps";
import {
  organisationBillingConfig,
  type OrganisationBillingBinding,
} from "./services/organisation-billing";

export const SERVICE_NAME = "osn-api";

/**
 * The identity instance's name, as its emails and passkey prompts say it.
 * Hard-coded until englishstreetventures/osn#1549 lands.
 */
export const INSTANCE_NAME = "Musubi";

/** The app origins `OSN_ORIGIN` lists, comma-separated: the WebAuthn origins, the first of them the app. */
export const appOrigins = (env: { readonly OSN_ORIGIN?: string }): string[] =>
  (env.OSN_ORIGIN || "http://localhost:5173")
    .split(",")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);

/**
 * Every secret + var this composition root reads, named. Nothing else on the
 * caller's env is touched, so both entries can hand their whole env over: the
 * Bun dev path passes `process.env`; the Cloudflare Workers `fetch`/`scheduled`
 * handlers pass the request-scoped `env` binding (workerd surfaces wrangler
 * `[vars]` + `wrangler secret put` values here — and secrets are reliably ONLY
 * on `env`, never on `process.env`). Both are supersets of this shape, so they
 * pass structurally with no cast. The factory never reaches for `process.env`
 * itself, so it composes identically on either runtime.
 *
 * A type literal rather than an interface on purpose: that keeps it assignable
 * to the loose `Record` views the small env helpers take (`CorsEnv`).
 */
export type EnvVars = {
  readonly OSN_ENV?: string;
  readonly OSN_RP_ID?: string;
  readonly OSN_RP_NAME?: string;
  readonly OSN_ORIGIN?: string;
  readonly OSN_ISSUER_URL?: string;
  // Read by `resolveCorsOrigins`, which this function hands the whole env to.
  readonly OSN_CORS_ORIGIN?: string;
  readonly OSN_COOKIE_DOMAIN?: string;
  readonly OSN_ACCESS_TOKEN_TTL?: string;
  readonly OSN_REFRESH_TOKEN_TTL?: string;
  readonly OSN_AUTHORIZE_UI_URL?: string;
  // Sign-up accepts a browser Email Verification API token when truthy; off
  // when unset. Read by `emailVerificationConfig` below and nowhere else.
  readonly OSN_EMAIL_VERIFICATION_API?: string;
  // Local E2E only: a loopback stand-in every verifier request goes to.
  readonly OSN_EMAIL_VERIFICATION_EMULATOR_URL?: string;
  readonly TRUSTED_PROXY_COUNT?: string;
  readonly OSN_JWT_PRIVATE_KEY?: string;
  readonly OSN_JWT_PUBLIC_KEY?: string;
  readonly OSN_SESSION_IP_PEPPER?: string;
  readonly OSN_TOTP_ENCRYPTION_KEY?: string;
  // The OUTGOING key during a rotation. Optional in every tier.
  readonly OSN_TOTP_ENCRYPTION_KEY_PREVIOUS?: string;
  readonly OSN_PAIRWISE_SALT?: string;
  readonly INTERNAL_SERVICE_SECRET?: string;
  // Keys the MAC on osn-api's ARC key ids, held for that alone. Required on
  // every deployed tier, at least 32 characters and never equal to
  // INTERNAL_SERVICE_SECRET; read by `deletionAppsConfig`
  // (services/deletion-apps.ts).
  readonly OSN_ARC_KID_SECRET?: string;
  // The bearer of the operator's change-notice run. Unset, or under 32
  // characters, the route answers 501: no notice can be sent.
  readonly OSN_CHANGE_NOTICE_SECRET?: string;
  // The bearer of the operator's replay of deletion records after a restore.
  // Unset, or under 32 characters, the route answers 501.
  readonly OSN_DELETION_REPLAY_SECRET?: string;
  readonly TURNSTILE_SECRET_KEY?: string;
  // Read by the dev sign-in gate below. Unset ⇒ the routes are never mounted.
  readonly DEV_LOGIN_SECRET?: string;
  readonly DEV_LOGIN_RETURN_ORIGINS?: string;
  // The back-channel to cire-api's organiser sessions. Any of the three unset
  // or unusable ⇒ sign out everywhere else and cire's connection revoke skip
  // it, with a warning.
  readonly CIRE_INTERNAL_REVOKE_SECRET?: string;
  readonly CIRE_OIDC_CLIENT_ID?: string;
  // Where the account deletion reaches each app, and which apps this tier does
  // not run. Read by `deletionAppsConfig` (services/deletion-apps.ts), which
  // refuses the boot on a name that is no app.
  readonly PULSE_API_URL?: string;
  readonly ZAP_API_URL?: string;
  // cire-api's origin: where the deletion reaches cire, and where the
  // organiser-session revoke above is sent.
  readonly CIRE_API_URL?: string;
  // cire's organiser portal origin: the one place Musubi may send a person
  // back to after confirming a cire step-up request, and an origin cire's
  // stored manage-your-data link may sit on (`clientAppOrigins`,
  // services/auth/client-links.ts). Read by `appStepUpReturnConfig`
  // (services/auth/app-step-up.ts), which refuses the boot on a value that is
  // not https (or loopback http on a local run).
  readonly CIRE_ORGANISER_ORIGIN?: string;
  readonly OSN_DELETION_ABSENT_APPS?: string;
};

const isNonLocal = (env: EnvVars): boolean => !!env.OSN_ENV && env.OSN_ENV !== "local";

/**
 * Which tiers serve the OpenAPI docs (`/openapi` + `/openapi/json`): `local`
 * and `dev` only. See `AppDeps.includeOpenapiPlugin` for why the deployed
 * public tiers don't.
 *
 * Derived here rather than passed in by the caller because this function
 * already takes the tier the honest way on both runtimes — the Workers entries
 * hand it the request-scoped `env` binding, and `process.env` is empty during
 * module evaluation on workerd, so any decision made at import time would pin
 * every deployed tier to `local`. The generator passes `{}`, reads as `local`,
 * and keeps its document.
 *
 * Fails closed on a tier string neither parser recognises: `isNonLocal` treats
 * anything that isn't exactly `local` as deployed, while
 * `parseDeploymentEnvironment` only answers `dev` for `dev`/`development`. A
 * typo is therefore off, not on.
 */
const servesOpenapiDocs = (env: EnvVars): boolean =>
  !isNonLocal(env) || parseDeploymentEnvironment(env.OSN_ENV) === "dev";

/**
 * Which tiers may mount the passkey-less dev sign-in. An explicit allowlist of
 * raw `OSN_ENV` values rather than a reuse of `servesOpenapiDocs`: the two
 * gates happen to cover the same tiers today, and a later change to what the
 * docs gate allows must not quietly widen a credential bypass. Anything not on
 * this list — a typo, a new tier name, `staging`, `production` — is off.
 *
 * An unset `OSN_ENV` is off too, although `isNonLocal` reads it as local: a
 * Worker that lost its tier var must not gain a passkey-less sign-in. The Bun
 * devloop names `local` for itself (`src/local.ts`, `--devloop`). See
 * `routes/auth/dev-login.ts` for why the route exists at all.
 */
const DEV_LOGIN_TIERS = new Set<string>(["local", "dev", "development"]);
const servesDevLogin = (env: EnvVars): boolean =>
  env.OSN_ENV !== undefined && DEV_LOGIN_TIERS.has(env.OSN_ENV);

/** Truthy strings that turn an on/off variable on. Anything else, unset included, is off. */
const isOn = (raw: string | undefined): boolean =>
  raw !== undefined && ["true", "1", "yes", "on"].includes(raw.trim().toLowerCase());

/**
 * `OSN_EMAIL_VERIFICATION_API` — whether sign-up accepts a browser Email
 * Verification API token. The one place the variable is read: off (absent)
 * unless it reads true, so a deployed tier is off until its vars say so.
 *
 * `OSN_EMAIL_VERIFICATION_EMULATOR_URL` sends every verifier request to a
 * stand-in issuer instead, for the local E2E stack. A stand-in answers DNS and
 * holds the keys, so it would let any address verify: it is accepted only when
 * `OSN_ENV` is exactly `local` and the origin is loopback, and the boot fails
 * otherwise rather than ignore it. Neither message repeats the value.
 */
export function emailVerificationConfig(env: EnvVars): AuthConfig["emailVerification"] {
  const emulator = env.OSN_EMAIL_VERIFICATION_EMULATOR_URL?.trim() || undefined;
  if (emulator !== undefined) {
    if (env.OSN_ENV !== "local") {
      throw new Error(
        "OSN_EMAIL_VERIFICATION_EMULATOR_URL is for the local E2E stack only and needs " +
          'OSN_ENV="local" — unset it.',
      );
    }
    let url: URL | null = null;
    try {
      url = new URL(emulator);
    } catch {
      url = null;
    }
    const loopback =
      url !== null &&
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      url.pathname === "/";
    if (!loopback) {
      throw new Error("OSN_EMAIL_VERIFICATION_EMULATOR_URL must be a loopback http origin.");
    }
  }
  if (!isOn(env.OSN_EMAIL_VERIFICATION_API)) return undefined;
  return {
    network: createIssuerNetwork(
      emulator === undefined ? undefined : emulatedIssuerFetch(emulator),
    ),
  };
}

/**
 * `DEV_LOGIN_RETURN_ORIGINS` — comma-separated origins a dev-login `return_to`
 * may point at. Unset or empty ⇒ no redirect target is ever accepted, so the
 * open-redirect surface is closed by default and each origin is an explicit
 * operator decision.
 */
const parseDevLoginReturnOrigins = (raw: string | undefined): readonly string[] =>
  (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

// ---------------------------------------------------------------------------
// JWT key pair — ES256 (ECDSA P-256)
//
// In production, OSN_JWT_PRIVATE_KEY and OSN_JWT_PUBLIC_KEY must be set to
// base64-encoded JWK JSON. Generate once with:
//   node -e "const {subtle}=globalThis.crypto; subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']).then(async k=>{const {exportJWK}=await import('jose');console.log('private:',btoa(JSON.stringify(await exportJWK(k.privateKey))));console.log('public:',btoa(JSON.stringify(await exportJWK(k.publicKey))))})"
//
// In local dev without these vars, an ephemeral key pair is generated (tokens
// are invalidated on restart — acceptable for local development).
// ---------------------------------------------------------------------------

export async function loadJwtKeyPair(env: EnvVars) {
  const { exportJWK } = await import("jose");
  const rawPriv = env.OSN_JWT_PRIVATE_KEY;
  const rawPub = env.OSN_JWT_PUBLIC_KEY;

  // Use OSN_ENV (the project's canonical env discriminator) rather than
  // NODE_ENV. A staging deploy with NODE_ENV=development would silently fall
  // through to an ephemeral key pair and issue tokens that can't survive restarts.
  if (isNonLocal(env) && (!rawPriv || !rawPub)) {
    throw new Error(
      "OSN_JWT_PRIVATE_KEY and OSN_JWT_PUBLIC_KEY must be set in non-local environments",
    );
  }

  if (rawPriv && rawPub) {
    // `importKeyFromJwk` parses a JSON string itself and validates the result
    // as an ES256 JWK, so the base64 payload goes in unparsed — the shape check
    // belongs to the importer, not to this loader.
    const privateKey = await importKeyFromJwk(atob(rawPriv));
    // A JWK without the private scalar (e.g. the PUBLIC key pasted into
    // the private slot) imports fine but with verify-only usages — every token
    // mint would then fail at request time. Catch the misconfiguration at boot.
    if (!privateKey.usages.includes("sign")) {
      throw new Error(
        'OSN_JWT_PRIVATE_KEY does not import as a signing key (missing "sign" usage — is it the public JWK?)',
      );
    }
    const publicKey = await importKeyFromJwk(atob(rawPub));
    const kid = await thumbprintKid(publicKey);
    const jwtPublicKeyJwk = await exportJWK(publicKey);
    return { privateKey, publicKey, kid, jwtPublicKeyJwk };
  }

  // Ephemeral dev pair — warn via Effect logger after observability is ready.
  const { privateKey, publicKey } = await generateArcKeyPair();
  const kid = await thumbprintKid(publicKey);
  const jwtPublicKeyJwk = await exportJWK(publicKey);
  return { privateKey, publicKey, kid, jwtPublicKeyJwk, ephemeral: true };
}

// ---------------------------------------------------------------------------
// Client-IP trust policy
//
// Controls how the rate limiter (and session-IP persistence) derives the
// caller's keying IP. `x-forwarded-for` is only trusted when this service
// actually sits behind a known number of reverse proxies — otherwise a
// client can forge the header and either evade or amplify per-IP limits.
//
//   TRUSTED_PROXY_COUNT  Integer ≥ 0. Number of trusted reverse proxies in
//                        front of @osn/api. The keying IP is taken N entries
//                        from the RIGHT of `x-forwarded-for` (spoofing-safe).
//                        Default 0 → direct mode.
// ---------------------------------------------------------------------------

const DEFAULT_REFRESH_TOKEN_TTL_SEC = 2_592_000;

/**
 * `OSN_REFRESH_TOKEN_TTL`: the session lifetime in whole seconds, 30 days when
 * unset or blank. Anything else throws at boot: the value sets every session's
 * expiry and how long a rotation record proves reuse, so a typo must stop the
 * deploy rather than fall back quietly.
 */
export function parseRefreshTokenTtl(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_REFRESH_TOKEN_TTL_SEC;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(
      `OSN_REFRESH_TOKEN_TTL must be a whole number of seconds above 0 (got ${JSON.stringify(raw)})`,
    );
  }
  return n;
}

export function parseTrustedProxyCount(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return 0;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(
      `TRUSTED_PROXY_COUNT must be a non-negative integer (got ${JSON.stringify(raw)})`,
    );
  }
  return n;
}

/**
 * The {@link AppDeps} struct `createApp` consumes, plus the runtime-handles a
 * composition root uses after the app is built (the ephemeral-key warning flag
 * + the trusted-proxy startup-warning predicates). The Bun entry also
 * threads its full observability layer back out for its startup banner.
 */
export interface BuiltDeps {
  deps: AppDeps;
  jwtEphemeral: boolean | undefined;
  /** True in a non-local deployment (drives the trusted-proxy + key warnings). */
  envNonLocal: boolean;
  /** True when TRUSTED_PROXY_COUNT was never set (trusted-proxy startup warning). */
  trustedProxyCountUnconfigured: boolean;
}

/**
 * Runtime-specific handles a caller has already built (they differ between the
 * Bun and Workers entries) and hands to {@link buildAppDeps}:
 *
 * - `coordination` — builds the shared-state bundle. Bun: the in-memory one;
 *   Workers: the one on the `COORDINATION` Durable Object binding.
 * - `dbAndEmailLayer` — Bun: `DbLive` (bun:sqlite) merged with the email layer;
 *   Workers: `makeDbD1Live(env.DB)` merged with the email layer.
 * - `observabilityLayer` — Bun: the full `initObservability()` layer (OTel SDK);
 *   Workers: `osnLoggerLayer` (redacting logger + Workers trace mirror,
 *   workerd-safe).
 * - `includeObservabilityPlugin` — Bun: true; Workers: false (see AppDeps).
 */
export interface BuildParts {
  /**
   * Called once, after the app runtime exists, with the reporter every failed
   * store call goes to. See `lib/coordination`.
   */
  coordination: CoordinationBuilder;
  dbAndEmailLayer: Layer.Layer<Db | EmailService>;
  observabilityLayer: Layer.Layer<never>;
  includeObservabilityPlugin: boolean;
  /**
   * Client-IP trust policy selector. When `true`, per-IP
   * keying trusts Cloudflare's `cf-connecting-ip` header EXCLUSIVELY (never
   * falls back to the spoofable `x-forwarded-for`). The Workers entry sets this
   * for non-local tiers (osn-api runs behind Cloudflare on id.musubi.social);
   * the Bun entry leaves it `false` so local dev keeps socket-peer keying. When
   * `true`, `TRUSTED_PROXY_COUNT` is ignored (Cloudflare attribution wins).
   */
  trustCloudflare?: boolean;
  /**
   * Cloudflare Workers native Rate Limiting bindings. Present only on the
   * Workers runtime when the `[[ratelimits]]` bindings are declared; the Bun
   * entry omits them. When present, the 60s-window per-IP auth limiters are
   * built from these (global + atomic edge enforcement) instead of the
   * coordination bundle's. Absent ⇒ every limiter stays on the bundle.
   */
  rateLimitBindings?: Partial<OsnRateLimitBindings>;
  /**
   * Where each accepted account deletion, cancel and profile deletion is
   * recorded outside the database: the `DELETION_RECORDS` bucket on Workers,
   * memory on the Bun entry. Absent ⇒ every such request is refused (503), so
   * a composition that forgets it records nothing it accepted.
   */
  deletionRecords?: DeletionRecordStore;
  /**
   * The bucket those records are kept in, which the operator's replay reads
   * after a database restore: `DELETION_RECORDS` on Workers, memory on the Bun
   * entry. Absent ⇒ the replay answers 501.
   */
  deletionRecordBucket?: DeletionRecordBucket | null;
  /**
   * The billing Worker's `forget`: the `BILLING` service binding on Workers,
   * the loopback stand-in `BILLING_HTTP_URL` names on the Bun entry. Absent ⇒
   * nothing is forgotten and every queued forget waits.
   */
  billing?: OrganisationBillingBinding | null;
}

/**
 * Read every env-driven input, build the Effect layer graph ONCE into a shared
 * `ManagedRuntime`, build the coordination bundle with an error reporter that
 * logs through that runtime, and package it all into the {@link AppDeps}
 * struct `createApp` consumes. Pure with respect to the runtime: the caller
 * decides the coordination backend, the DB/email layers, and the observability
 * layer; this function only wires them together. So the same code path serves
 * both the Bun dev server and the Cloudflare Workers isolate.
 *
 * Async only because {@link loadJwtKeyPair} may dynamically import `jose`; all
 * other wiring is synchronous.
 */
export async function buildAppDeps(env: EnvVars, parts: BuildParts): Promise<BuiltDeps> {
  const {
    coordination,
    dbAndEmailLayer,
    observabilityLayer,
    includeObservabilityPlugin,
    trustCloudflare = false,
    rateLimitBindings,
    deletionRecords = missingDeletionRecordStore(),
    deletionRecordBucket = null,
  } = parts;

  // Build the application layer graph ONCE into a long-lived runtime and thread
  // it through every route factory. Rebuilding the graph per request would
  // restart the full observability layer (and, on Bun, reopen the bun:sqlite
  // connection) every call. A single shared runtime collapses that to a
  // one-time boot cost. On Workers this runtime is cached per isolate, not per
  // request. Built first so every log line below, at boot or later from a store
  // callback, runs through it rather than providing a layer per call.
  const appRuntime = ManagedRuntime.make(Layer.merge(dbAndEmailLayer, observabilityLayer));

  const jwt = await loadJwtKeyPair(env);
  const {
    privateKey: jwtPrivateKey,
    publicKey: jwtPublicKey,
    kid: jwtKid,
    jwtPublicKeyJwk,
    ephemeral: jwtEphemeral,
  } = jwt;

  const envNonLocal = isNonLocal(env);

  // The server pepper keys the IP hash on each security event, the digests in
  // services/auth/server-mac.ts and the handle-hold digest (`sessionIpPepper`
  // in services/auth/config.ts). Fail loudly if it's missing in a non-local
  // deployment.
  const sessionIpPepper = env.OSN_SESSION_IP_PEPPER;
  if (envNonLocal && (!sessionIpPepper || sessionIpPepper.length < 32)) {
    throw new Error(
      "OSN_SESSION_IP_PEPPER must be set to at least 32 bytes in non-local environments",
    );
  }

  // Default issuer URL: workerd has no `PORT`; the Bun path used `:${port}`.
  // Non-local always sets OSN_ISSUER_URL explicitly, so the localhost default
  // only ever applies to local dev (Bun :4000 / `wrangler dev` :8787).
  const issuerUrl = env.OSN_ISSUER_URL || "http://localhost:4000";

  // Mirror the CORS boot assertion (`assertCorsOriginsConfigured`) for
  // the WebAuthn origin. A non-local deploy that forgets OSN_ORIGIN would
  // otherwise silently fall back to the localhost dev origin below and every
  // real passkey ceremony would fail closed — login broken, no boot-time
  // signal. Fail loudly at startup instead.
  if (envNonLocal && !env.OSN_ORIGIN) {
    throw new Error("OSN_ORIGIN must be set in non-local environments (WebAuthn origin allowlist)");
  }

  // The HMAC key behind every pairwise `sub` an OIDC relying party has ever
  // seen. Rotating it re-identifies every user at every client — their accounts
  // over there simply stop resolving — so it is set once and kept, and a
  // non-local deploy that forgets it must fail at boot rather than mint
  // subjects under a default nobody can reproduce later.
  const pairwiseSalt = env.OSN_PAIRWISE_SALT;
  if (envNonLocal && (!pairwiseSalt || pairwiseSalt.length < 32)) {
    throw new Error("OSN_PAIRWISE_SALT must be set to at least 32 bytes in non-local environments");
  }

  // The AES-GCM key TOTP shared secrets are encrypted under at rest. Same
  // posture as the JWT signing pair: required in a deployed tier, ephemeral in
  // local dev so the devloop needs no provisioned secret. An ephemeral key
  // means credentials enrolled locally stop decrypting after a restart, which
  // is the bargain local dev already makes with its ephemeral signing key.
  //
  // A malformed value throws in EVERY tier — `importTotpEncryptionKey` checks
  // the decoded length — so a mistyped key is loud where it is set rather than
  // quiet until somebody enrols.
  if (envNonLocal && !env.OSN_TOTP_ENCRYPTION_KEY) {
    throw new Error(
      "OSN_TOTP_ENCRYPTION_KEY must be set to 32 base64-encoded random bytes in non-local environments",
    );
  }
  // The decoded length goes to the operator's log rather than into the thrown
  // message: that message becomes the body of an unauthenticated 503, and the
  // length is a property of the secret's value.
  const reportTotpKeyLength = (envName: string) => (decodedBytes: number) => {
    void appRuntime.runPromise(
      Effect.logError(`${envName} decodes to the wrong length`).pipe(
        Effect.annotateLogs({ decodedBytes }),
      ),
    );
  };
  const totpEncryptionKey = env.OSN_TOTP_ENCRYPTION_KEY
    ? await importTotpEncryptionKey(env.OSN_TOTP_ENCRYPTION_KEY, {
        onInvalidLength: reportTotpKeyLength("OSN_TOTP_ENCRYPTION_KEY"),
      })
    : await generateEphemeralTotpEncryptionKey();

  // The outgoing key during a rotation: OPTIONAL in every tier, including
  // deployed ones, because most of the time no rotation is in flight. What it
  // is not is lenient — a malformed value throws here exactly as the current
  // key does. Ignoring it instead would let a rotation look staged while every
  // credential not yet re-encrypted quietly stopped verifying; a boot failure
  // is loud, is seen on the deploy that caused it, and is undone by removing
  // the secret. See `lib/totp-secret-crypto.ts` for how the two are ordered.
  const totpPreviousEncryptionKey = env.OSN_TOTP_ENCRYPTION_KEY_PREVIOUS
    ? await importTotpEncryptionKey(env.OSN_TOTP_ENCRYPTION_KEY_PREVIOUS, {
        envName: "OSN_TOTP_ENCRYPTION_KEY_PREVIOUS",
        onInvalidLength: reportTotpKeyLength("OSN_TOTP_ENCRYPTION_KEY_PREVIOUS"),
      })
    : undefined;

  const totpEncryptionKeys = createTotpKeyRing(totpEncryptionKey, totpPreviousEncryptionKey);

  const instanceName = INSTANCE_NAME;
  const appStepUpReturn = appStepUpReturnConfig(env);

  const authConfig = {
    rpId: env.OSN_RP_ID || "localhost",
    rpName: env.OSN_RP_NAME || instanceName,
    instanceName,
    origin: appOrigins(env),
    issuerUrl,
    jwtPrivateKey,
    jwtPublicKey,
    jwtKid,
    jwtPublicKeyJwk,
    accessTokenTtl: Number(env.OSN_ACCESS_TOKEN_TTL) || 300,
    refreshTokenTtl: parseRefreshTokenTtl(env.OSN_REFRESH_TOKEN_TTL),
    sessionIpPepper,
    totpEncryptionKeys,
    pairwiseSalt,
    // Where a `/authorize` request that needs the user is sent. Unset falls
    // back to `/authorize` on the first configured origin, which is right for
    // local dev and wrong the moment the consent screen lives anywhere else.
    authorizeUiUrl: env.OSN_AUTHORIZE_UI_URL,
    emailVerification: emailVerificationConfig(env),
    appStepUpReturn,
    // A stored manage-your-data link may also sit on cire's portal origin, for
    // cire's client only (services/auth/client-links.ts).
    clientAppOrigins: clientAppOrigins(env.CIRE_OIDC_CLIENT_ID, appStepUpReturn),
  };

  // Every failed store call, once, after any retry: the store's name, the
  // operation and the failure's kind, never a key, a value or the error's
  // message. Logged through the shared runtime.
  const reportCoordinationError: CoordinationErrorReporter = (store, op, detail) => {
    void appRuntime.runPromise(
      Effect.logError("coordination store call failed").pipe(
        Effect.annotateLogs({
          store,
          op,
          durationMs: detail.durationMs,
          retried: detail.retried,
          kind: detail.kind,
        }),
      ),
    );
  };
  const stores = coordination(reportCoordinationError);

  // The 60s-window per-IP auth limiters move onto the Cloudflare Workers native
  // Rate Limiting binding when it's present, keyed `"<endpoint>:" + ip` so
  // endpoints sharing a budget tier don't share a bucket. A budget whose window
  // is longer than a minute stays on the coordination bundle — the native
  // binding only supports period 10 or 60s — and so does a 60s slot whose tier
  // binding is missing. Absent the bindings (Bun) every limiter stays there.
  const authRateLimiters = rateLimitBindings
    ? selectAuthRateLimiters(rateLimitBindings, stores.authRateLimiters)
    : stores.authRateLimiters;
  // The same for the one-minute graph, organisation, recommendation and
  // profile limiters, so a keystroke-rate endpoint never costs a store call.
  const minuteLimiters = rateLimitBindings ? selectOsnLimiters(rateLimitBindings, stores) : stores;

  // Client-IP trust policy. Behind Cloudflare (the non-local
  // Workers runtime — osn-api serves id.musubi.social), trust
  // `cf-connecting-ip` EXCLUSIVELY: `getClientIp({ trustCloudflare: true })`
  // never falls back to the spoofable `x-forwarded-for`, closing the per-IP
  // rate-limit bypass where an attacker forges XFF to rotate past the auth
  // limits. `TRUSTED_PROXY_COUNT` is the legacy XFF path, used ONLY when not
  // behind Cloudflare (e.g. local Bun dev keeps socket-peer keying with
  // trustedProxyCount = 0). Unresolved IPs still deny (429) — never bucket-share
  // — at the call sites via `isUnresolvedIp`.
  const trustedProxyCount = trustCloudflare ? 0 : parseTrustedProxyCount(env.TRUSTED_PROXY_COUNT);
  // The trusted-proxy startup warning only applies to the XFF/proxy path; under
  // Cloudflare attribution the proxy count is irrelevant, so never warn there.
  const trustedProxyCountUnconfigured = !trustCloudflare && env.TRUSTED_PROXY_COUNT === undefined;
  const clientIpConfig = trustCloudflare
    ? ({ trustCloudflare: true } as const)
    : ({ trustedProxyCount } as const);

  // Cookie session config — Secure flag + __Host- prefix in non-local envs.
  // `OSN_COOKIE_DOMAIN` widens ONLY the JS-readable session marker (never the
  // session cookie itself) to the registrable domain, so an app on
  // `musubi.social` can see the marker set by `id.musubi.social`.
  const cookieConfig: CookieSessionConfig = {
    secure: envNonLocal,
    markerDomain: env.OSN_COOKIE_DOMAIN,
  };

  // Restrict CORS to the known app origin. The fail-closed invariant
  // lives in `./lib/cors-config`. `cookieConfig.secure` is the single
  // non-local predicate — a deploy that forgets both `OSN_ENV` and
  // `OSN_CORS_ORIGIN` still fails closed at `assertCorsOriginsConfigured`.
  const corsOrigins = resolveCorsOrigins(env, cookieConfig.secure);
  assertCorsOriginsConfigured(corsOrigins, cookieConfig.secure);
  const originGuard = createOriginGuard({ allowedOrigins: new Set(corsOrigins) });

  const deps: AppDeps = {
    serviceName: SERVICE_NAME,
    includeObservabilityPlugin,
    includeOpenapiPlugin: servesOpenapiDocs(env),
    authConfig,
    cookieConfig,
    corsOrigins,
    originGuard,
    dbAndEmailLayer,
    observabilityLayer,
    appRuntime,
    authRateLimiters,
    graphRateLimiter: minuteLimiters.graphRateLimiter,
    orgRateLimiter: minuteLimiters.orgRateLimiter,
    profileRateLimiters: minuteLimiters.profileRateLimiters,
    recommendationRateLimiters: minuteLimiters.recommendationRateLimiters,
    accountExportLimiter: stores.accountExportLimiter,
    accountExportIpLimiter: minuteLimiters.accountExportIpLimiter,
    arcJwksRateLimiters: minuteLimiters.arcJwksRateLimiters,
    accountErasureRateLimiters: minuteLimiters.accountErasureRateLimiters,
    stepUpJtiStore: stores.stepUpJtiStore,
    passkeyChallengeClaims: stores.passkeyChallengeClaims,
    emailVerificationNonceClaims: stores.emailVerificationNonceClaims,
    ceremonyStores: stores.ceremonyStores,
    recoveryLockoutStore: stores.recoveryLockoutStore,
    recoveryOtpLockoutStore: stores.recoveryOtpLockoutStore,
    totpLockoutStore: stores.totpLockoutStore,
    registrationLinkLockoutStore: stores.registrationLinkLockoutStore,
    registrationFirstLinkCap: stores.registrationFirstLinkCap,
    stepUpLinkLockoutStore: stores.stepUpLinkLockoutStore,
    profileSwitchCap: stores.profileSwitchCap,
    emailChangeBeginCap: stores.emailChangeBeginCap,
    recoveryLinkAddressCap: stores.recoveryLinkAddressCap,
    recoveryResendCap: stores.recoveryResendCap,
    recoveryLinkCeiling: stores.recoveryLinkCeiling,
    registrationSendCap: stores.registrationSendCap,
    stepUpLinkCeiling: stores.stepUpLinkCeiling,
    linkResendCap: stores.linkResendCap,
    healthProbe: stores.healthProbe,
    healthProbeLimiter: minuteLimiters.healthProbeLimiter,
    clientIpConfig,
    // Gates the S2S service-registration endpoints. On workerd this is a
    // wrangler secret, surfaced via the `env` binding; on Bun it's process.env.
    internalServiceSecret: env.INTERNAL_SERVICE_SECRET,
    // The operator's change-notice run: its own secret, held by this Worker and
    // the production Environment alone, and the registry of notices it may send.
    changeNoticeSecret: env.OSN_CHANGE_NOTICE_SECRET,
    changeNotices,
    // The operator's replay of deletion records after a database restore: its
    // own secret, held by this Worker and the production Environment alone.
    deletionReplaySecret: env.OSN_DELETION_REPLAY_SECRET,
    deletionRecordBucket,
    // Turnstile bot protection (KEY-OPTIONAL). `TURNSTILE_SECRET_KEY` is a
    // wrangler secret (`env` on workerd, process.env on Bun). Unset ⇒ `null` ⇒
    // the register / passkey-login gates are skipped (flow unchanged). Set ⇒ a
    // fail-closed verifier enforces siteverify on those endpoints. The secret is
    // read here and never logged or placed in any other dep.
    turnstileVerifier: createTurnstileVerifier(env.TURNSTILE_SECRET_KEY),
    // Passkey-less dev sign-in (KEY-OPTIONAL, tier-gated). Both gates must
    // hold or this is `null` and the routes are never mounted — a 404, not a
    // 401 that admits the surface exists. `return_to` origins come from their
    // own var: the portals that want a redirect are not the origins that make
    // credentialed fetches here, and reusing `OSN_CORS_ORIGIN` would mean
    // widening the CSRF origin guard to add a redirect target.
    devLogin:
      servesDevLogin(env) && env.DEV_LOGIN_SECRET
        ? {
            secret: env.DEV_LOGIN_SECRET,
            allowedReturnOrigins: parseDevLoginReturnOrigins(env.DEV_LOGIN_RETURN_ORIGINS),
          }
        : null,
    // KEY-OPTIONAL in every tier: cire-api holds the same secret, and until
    // both sides hold it the revoke is skipped (osn-api unset) or refused (cire
    // unset), each logged. The secret is never a reason to refuse the boot; a
    // `CIRE_API_URL` the deletion cannot use is (below).
    cireOrganiserRevoke: cireOrganiserRevokeConfig(env),
    // Throws on a deployed tier without an OSN_ARC_KID_SECRET of at least 32
    // characters, on one equal to INTERNAL_SERVICE_SECRET, or on a name in
    // OSN_DELETION_ABSENT_APPS that is no app: the Worker answers 503.
    deletionApps: deletionAppsConfig(env),
    deletionRecords,
    // Reads OSN_ISSUER_URL with no default: a reference must name the customer
    // cire-api made, from the same issuer.
    organisationBilling: organisationBillingConfig(env, parts.billing ?? null),
    // AOT and the observability plugin co-vary by runtime: both ON for Bun,
    // both OFF for workerd (AOT's `new Function` is forbidden there). The
    // `includeObservabilityPlugin` flag is the single Bun-vs-Workers
    // discriminator the caller already supplies.
    aot: includeObservabilityPlugin,
  };

  return {
    deps,
    jwtEphemeral,
    envNonLocal,
    trustedProxyCountUnconfigured,
  };
}
