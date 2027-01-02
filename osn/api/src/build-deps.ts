import type { Db } from "@osn/db/service";
import {
  generateArcKeyPair,
  importKeyFromJwk,
  importPublicKeyFromJwk,
  subtleSignAlgorithmOf,
  thumbprintKid,
} from "@shared/crypto";
import {
  type DeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import type { DeletionRecordBucket } from "@shared/db-utils/deletion-replay";
import type { EmailService } from "@shared/email";
import { parseDeploymentEnvironment } from "@shared/observability/config";
import type { Temporal } from "@shared/temporal";
import { createTurnstileVerifier } from "@shared/turnstile";
import type { COSEAlgorithmIdentifier } from "@simplewebauthn/server";
import { Effect, Layer, ManagedRuntime } from "effect";

import type { AppDeps } from "./app";
import { duration } from "./lib/clock";
import type { CookieSessionConfig } from "./lib/cookie-session";
import type { CoordinationBuilder, CoordinationErrorReporter } from "./lib/coordination";
import { assertCorsOriginsConfigured, resolveCorsOrigins } from "./lib/cors-config";
import {
  type OsnRateLimitBindings,
  selectAuthRateLimiters,
  selectOsnLimiters,
} from "./lib/native-rate-limiters";
import { createOriginGuard } from "./lib/origin-guard";
import type { RunSecret } from "./lib/run-secret";
import {
  createTotpKeyRing,
  generateEphemeralTotpEncryptionKey,
  importTotpEncryptionKey,
} from "./lib/totp-secret-crypto";
import type { AiAccountBinding } from "./services/ai-account";
import { aiExpected } from "./services/ai-forgets";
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
import type { SupportBinding } from "./services/support-account";
import { supportExpected } from "./services/support-forgets";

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
  readonly OSN_CORS_ORIGIN?: string;
  readonly OSN_COOKIE_DOMAIN?: string;
  readonly OSN_ACCESS_TOKEN_TTL?: string;
  readonly OSN_REFRESH_TOKEN_TTL?: string;
  readonly OSN_AUTHORIZE_UI_URL?: string;
  readonly OSN_EMAIL_VERIFICATION_API?: string;
  readonly OSN_EMAIL_VERIFICATION_EMULATOR_URL?: string;
  readonly TRUSTED_PROXY_COUNT?: string;
  readonly OSN_JWT_PRIVATE_KEY?: string;
  readonly OSN_JWT_PUBLIC_KEY?: string;
  readonly OSN_SESSION_IP_PEPPER?: string;
  readonly OSN_SESSION_IP_PEPPER_PREVIOUS?: string;
  readonly OSN_TOTP_ENCRYPTION_KEY?: string;
  readonly OSN_TOTP_ENCRYPTION_KEY_PREVIOUS?: string;
  readonly OSN_PAIRWISE_SALT?: string;
  readonly INTERNAL_SERVICE_SECRET?: string;
  readonly OSN_ARC_KID_SECRET?: string;
  readonly OSN_CHANGE_NOTICE_SECRET?: string;
  readonly OSN_DELETION_REPLAY_SECRET?: string;
  readonly TURNSTILE_SECRET_KEY?: string;
  readonly DEV_LOGIN_SECRET?: string;
  readonly DEV_LOGIN_RETURN_ORIGINS?: string;
  readonly CIRE_INTERNAL_REVOKE_SECRET?: string;
  readonly CIRE_OIDC_CLIENT_ID?: string;
  readonly PULSE_API_URL?: string;
  readonly ZAP_API_URL?: string;
  readonly CIRE_API_URL?: string;
  readonly CIRE_ORGANISER_ORIGIN?: string;
  readonly OSN_DELETION_ABSENT_APPS?: string;
  readonly OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS?: string;
  readonly AI_EXPECTED?: string;
  readonly SUPPORT_EXPECTED?: string;
};

const isNonLocal = (env: EnvVars): boolean => !!env.OSN_ENV && env.OSN_ENV !== "local";

const servesOpenapiDocs = (env: EnvVars): boolean =>
  !isNonLocal(env) || parseDeploymentEnvironment(env.OSN_ENV) === "dev";

const DEV_LOGIN_TIERS = new Set<string>(["local", "dev", "development"]);
const servesDevLogin = (env: EnvVars): boolean =>
  env.OSN_ENV !== undefined && DEV_LOGIN_TIERS.has(env.OSN_ENV);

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

const parseDevLoginReturnOrigins = (raw: string | undefined): readonly string[] =>
  (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

export async function loadJwtKeyPair(env: EnvVars) {
  const { exportJWK } = await import("jose");
  const rawPriv = env.OSN_JWT_PRIVATE_KEY;
  const rawPub = env.OSN_JWT_PUBLIC_KEY;

  if (isNonLocal(env) && (!rawPriv || !rawPub)) {
    throw new Error(
      "OSN_JWT_PRIVATE_KEY and OSN_JWT_PUBLIC_KEY must be set in non-local environments",
    );
  }

  if (rawPriv && rawPub) {
    const privateKey = await importKeyFromJwk(atob(rawPriv));
    if (!privateKey.usages.includes("sign")) {
      throw new Error(
        'OSN_JWT_PRIVATE_KEY does not import as a signing key (missing "sign" usage — is it the public JWK?)',
      );
    }
    const publicKey = await importPublicKeyFromJwk(atob(rawPub));
    const probe = new TextEncoder().encode("osn-jwt-key-pair");
    const signAlgorithm = subtleSignAlgorithmOf(privateKey);
    const verifyAlgorithm = subtleSignAlgorithmOf(publicKey);
    if (signAlgorithm.name !== verifyAlgorithm.name) {
      throw new Error("OSN_JWT_PRIVATE_KEY and OSN_JWT_PUBLIC_KEY are not one key pair");
    }
    const signature = await crypto.subtle.sign(signAlgorithm, privateKey, probe);
    if (!(await crypto.subtle.verify(verifyAlgorithm, publicKey, signature, probe))) {
      throw new Error("OSN_JWT_PRIVATE_KEY and OSN_JWT_PUBLIC_KEY are not one key pair");
    }
    const kid = await thumbprintKid(publicKey);
    const jwtPublicKeyJwk = await exportJWK(publicKey);
    return { privateKey, publicKey, kid, jwtPublicKeyJwk };
  }

  const { privateKey, publicKey } = await generateArcKeyPair();
  const kid = await thumbprintKid(publicKey);
  const jwtPublicKeyJwk = await exportJWK(publicKey);
  return { privateKey, publicKey, kid, jwtPublicKeyJwk, ephemeral: true };
}

const DEFAULT_ACCESS_TOKEN_TTL = duration({ minutes: 5 });

const DEFAULT_REFRESH_TOKEN_TTL = duration({ hours: 30 * 24 });

const parseTtlSeconds = (
  variable: string,
  raw: string | undefined,
  fallback: Temporal.Duration,
): number => {
  if (raw === undefined || raw.trim() === "") return fallback.total("seconds");
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(
      `${variable} must be a whole number of seconds above 0 (got ${JSON.stringify(raw)})`,
    );
  }
  return n;
};

/**
 * `OSN_ACCESS_TOKEN_TTL`: an access token's lifetime in whole seconds, 5
 * minutes when unset or blank. Anything else throws at boot: the value is
 * every access token's `exp` and the `expires_in` a grant answers, so a typo
 * must stop the deploy rather than sign tokens with a lifetime nobody chose.
 */
export function parseAccessTokenTtl(raw: string | undefined): number {
  return parseTtlSeconds("OSN_ACCESS_TOKEN_TTL", raw, DEFAULT_ACCESS_TOKEN_TTL);
}

/**
 * `OSN_REFRESH_TOKEN_TTL`: the session lifetime in whole seconds, 30 days when
 * unset or blank. Anything else throws at boot: the value sets every session's
 * expiry and how long a rotation record proves reuse, so a typo must stop the
 * deploy rather than fall back quietly.
 */
export function parseRefreshTokenTtl(raw: string | undefined): number {
  return parseTtlSeconds("OSN_REFRESH_TOKEN_TTL", raw, DEFAULT_REFRESH_TOKEN_TTL);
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
 * Parses `OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS`, a comma-separated list of
 * negative COSE algorithm identifiers (e.g. `"-8,-7,-257,-49"`). Returns
 * `undefined` when unset or blank so `@simplewebauthn/server` uses its default.
 * Throws at boot on any malformed or non-negative entry.
 */
export function parseWebAuthnSupportedAlgorithmIds(
  raw: string | undefined,
): readonly COSEAlgorithmIdentifier[] | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const parts = raw.split(",");
  const ids: COSEAlgorithmIdentifier[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed === "") {
      throw new Error(
        `OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS must be a comma-separated list of negative COSE algorithm IDs (got ${JSON.stringify(raw)})`,
      );
    }
    const n = Number(trimmed);
    if (!Number.isSafeInteger(n) || n >= 0) {
      throw new Error(
        `OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS must contain negative integer COSE algorithm IDs (got ${JSON.stringify(raw)})`,
      );
    }
    if (!ids.includes(n)) ids.push(n);
  }
  return ids;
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
   * the local billing Worker `BILLING_HTTP_URL` names on the Bun entry. Absent ⇒
   * nothing is forgotten and every queued forget waits.
   */
  billing?: OrganisationBillingBinding | null;
  /** The Musubi AI Worker: the `AI` service binding on Workers, the local one `AI_HTTP_URL` names on the Bun entry. Absent ⇒ `GET /health/ai` answers 503. */
  ai?: AiAccountBinding | null;
  /** The Musubi support Worker: the `SUPPORT` service binding on Workers, the local one `SUPPORT_HTTP_URL` names on the Bun entry. Absent ⇒ `GET /health/support` answers 503. */
  support?: SupportBinding | null;
  /** The bearer of `POST /internal/ai/wallet`, read for each request on Workers. Absent ⇒ the route answers 501. */
  aiOperatorSecret?: RunSecret;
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

  const sessionIpPepper = env.OSN_SESSION_IP_PEPPER || undefined;
  if (envNonLocal && (!sessionIpPepper || sessionIpPepper.length < 32)) {
    throw new Error(
      "OSN_SESSION_IP_PEPPER must be set to at least 32 bytes in non-local environments",
    );
  }
  const sessionIpPepperPrevious = env.OSN_SESSION_IP_PEPPER_PREVIOUS || undefined;
  if (envNonLocal && sessionIpPepperPrevious !== undefined && sessionIpPepperPrevious.length < 32) {
    throw new Error(
      "OSN_SESSION_IP_PEPPER_PREVIOUS must be at least 32 bytes when set in non-local environments",
    );
  }

  const issuerUrl = env.OSN_ISSUER_URL || "http://localhost:4000";

  if (envNonLocal && !env.OSN_ORIGIN) {
    throw new Error("OSN_ORIGIN must be set in non-local environments (WebAuthn origin allowlist)");
  }

  const pairwiseSalt = env.OSN_PAIRWISE_SALT;
  if (envNonLocal && (!pairwiseSalt || pairwiseSalt.length < 32)) {
    throw new Error("OSN_PAIRWISE_SALT must be set to at least 32 bytes in non-local environments");
  }

  if (envNonLocal && !env.OSN_TOTP_ENCRYPTION_KEY) {
    throw new Error(
      "OSN_TOTP_ENCRYPTION_KEY must be set to 32 base64-encoded random bytes in non-local environments",
    );
  }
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
    accessTokenTtl: parseAccessTokenTtl(env.OSN_ACCESS_TOKEN_TTL),
    refreshTokenTtl: parseRefreshTokenTtl(env.OSN_REFRESH_TOKEN_TTL),
    sessionIpPepper,
    sessionIpPepperPrevious,
    totpEncryptionKeys,
    pairwiseSalt,
    authorizeUiUrl: env.OSN_AUTHORIZE_UI_URL,
    emailVerification: emailVerificationConfig(env),
    appStepUpReturn,
    clientAppOrigins: clientAppOrigins(env.CIRE_OIDC_CLIENT_ID, appStepUpReturn),
    cireOidcClientId: env.CIRE_OIDC_CLIENT_ID?.trim() || undefined,
    supportedAlgorithmIDs: parseWebAuthnSupportedAlgorithmIds(
      env.OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS,
    ),
  };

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

  const authRateLimiters = rateLimitBindings
    ? selectAuthRateLimiters(rateLimitBindings, stores.authRateLimiters)
    : stores.authRateLimiters;
  const minuteLimiters = rateLimitBindings ? selectOsnLimiters(rateLimitBindings, stores) : stores;

  const trustedProxyCount = trustCloudflare ? 0 : parseTrustedProxyCount(env.TRUSTED_PROXY_COUNT);
  const trustedProxyCountUnconfigured = !trustCloudflare && env.TRUSTED_PROXY_COUNT === undefined;
  const clientIpConfig = trustCloudflare
    ? ({ trustCloudflare: true } as const)
    : ({ trustedProxyCount } as const);

  const cookieConfig: CookieSessionConfig = {
    secure: envNonLocal,
    markerDomain: env.OSN_COOKIE_DOMAIN,
  };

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
    orgRateLimiters: minuteLimiters.orgRateLimiters,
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
    ai: parts.ai ?? null,
    support: parts.support ?? null,
    aiOperator: { tier: env.OSN_ENV, secret: parts.aiOperatorSecret ?? null },
    aiExpected: aiExpected({ AI: parts.ai, AI_EXPECTED: env.AI_EXPECTED }),
    supportExpected: supportExpected({
      SUPPORT: parts.support,
      SUPPORT_EXPECTED: env.SUPPORT_EXPECTED,
    }),
    clientIpConfig,
    internalServiceSecret: env.INTERNAL_SERVICE_SECRET,
    changeNoticeSecret: env.OSN_CHANGE_NOTICE_SECRET,
    changeNotices,
    deletionReplaySecret: env.OSN_DELETION_REPLAY_SECRET,
    deletionRecordBucket,
    turnstileVerifier: createTurnstileVerifier(env.TURNSTILE_SECRET_KEY),
    devLogin:
      servesDevLogin(env) && env.DEV_LOGIN_SECRET
        ? {
            secret: env.DEV_LOGIN_SECRET,
            allowedReturnOrigins: parseDevLoginReturnOrigins(env.DEV_LOGIN_RETURN_ORIGINS),
          }
        : null,
    cireOrganiserRevoke: cireOrganiserRevokeConfig(env),
    deletionApps: deletionAppsConfig(env),
    deletionRecords,
    organisationBilling: organisationBillingConfig(env, parts.billing ?? null),
  };

  return {
    deps,
    jwtEphemeral,
    envNonLocal,
    trustedProxyCountUnconfigured,
  };
}
