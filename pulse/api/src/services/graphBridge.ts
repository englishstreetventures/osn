import { exportKeyToJwk, generateArcKeyPair, getOrCreateArcToken } from "@shared/crypto";
import { Data, Effect, Schema } from "effect";

import { keyLifeMs, rotationPoint } from "../lib/arc-key-life";
import { currentTime } from "../lib/clock";
import { MAX_EVENT_GUESTS } from "../lib/limits";
import { isLocalDevelopment, osnFetch } from "../lib/osn-api-url";

/**
 * Single error type used by all graph-bridge functions. Wraps any failure
 * from the underlying OSN graph HTTP endpoints so callers have one tag to
 * catch instead of a union of errors they don't own.
 */
export class GraphBridgeError extends Data.TaggedError("GraphBridgeError")<{
  readonly cause: unknown;
}> {}

export interface ProfileDisplay {
  id: string;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
}

const HOUR_MS = 3_600_000;
const DEFAULT_KEY_TTL_HOURS = 24;
const DEFAULT_ROTATION_BUFFER_HOURS = 2;
const REGISTRATION_TIMEOUT_MS = 10_000;

interface KeyInit {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  keyId: string;
  expiresAt: number;
  rotateAt: number;
}

async function newKey(): Promise<KeyInit> {
  const pair = await generateArcKeyPair();
  const life = keyLifeMs(process.env.KEY_TTL_HOURS, DEFAULT_KEY_TTL_HOURS);
  const bufferHours = Number.parseFloat(process.env.KEY_ROTATION_BUFFER_HOURS ?? "");
  const buffer =
    (Number.isFinite(bufferHours) && bufferHours > 0
      ? bufferHours
      : DEFAULT_ROTATION_BUFFER_HOURS) * HOUR_MS;
  const now = currentTime().epochMilliseconds;
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    keyId: crypto.randomUUID(),
    expiresAt: now + life,
    rotateAt: rotationPoint(now, life, buffer),
  };
}

let _keyInitPromise: Promise<KeyInit> | null = null;

function initKeys(): Promise<KeyInit> {
  _keyInitPromise ??= newKey();
  return _keyInitPromise;
}

const REGISTERED_SCOPES = "graph:read,graph:resolve-account,step-up:verify,app-enrollment:write";

async function arcAuthHeader(scope: string = "graph:read"): Promise<string> {
  const { privateKey, keyId } = await initKeys();
  const token = await getOrCreateArcToken(privateKey, {
    iss: "pulse-api",
    aud: "osn-api",
    scope,
    kid: keyId,
  });
  return `ARC ${token}`;
}

async function osGet<T>(path: `/${string}`): Promise<T> {
  const res = await osnFetch(path, {
    headers: { authorization: await arcAuthHeader() },
  });
  if (!res.ok) throw new Error(`OSN API GET ${path} returned ${res.status}`);
  return res.json() as Promise<T>;
}

async function osPost<T>(path: `/${string}`, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await osnFetch(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: await arcAuthHeader(),
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(`OSN API POST ${path} returned ${res.status}`);
  return res.json() as Promise<T>;
}

function serviceSecret(): string | undefined {
  const secret = process.env.INTERNAL_SERVICE_SECRET;
  if (secret) return secret;
  if (isLocalDevelopment()) return undefined;
  throw new Error(
    "INTERNAL_SERVICE_SECRET must be set — pulse-api cannot register its ARC key without it",
  );
}

async function register(secret: string, key: KeyInit, signal?: AbortSignal): Promise<void> {
  const publicKeyJwk = await exportKeyToJwk(key.publicKey);
  const res = await osnFetch("/graph/internal/register-service", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${secret}`,
    },
    body: JSON.stringify({
      serviceId: "pulse-api",
      keyId: key.keyId,
      publicKeyJwk,
      allowedScopes: REGISTERED_SCOPES,
      expiresAt: Math.floor(key.expiresAt / 1000),
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`pulse-api failed to register with osn/api: HTTP ${res.status}`);
  }
}

async function registerWithOsnApi(): Promise<boolean> {
  const secret = serviceSecret();
  if (!secret) return false;
  await register(secret, await initKeys());
  return true;
}

/**
 * Makes a new graph-bridge key and registers it with osn-api; once osn-api
 * accepts it, it signs in place of the key before. For the Worker, whose
 * timers do not outlive a request: `lib/worker-arc-keys.ts` decides when to
 * call it, and the Bun host uses `startKeyRotation` instead.
 *
 * Resolves with the new key's end and rotation point (Unix ms), or
 * `undefined`, sending nothing, when `INTERNAL_SERVICE_SECRET` is unset in
 * local development. Rejects on any failure, no answer within 10 seconds
 * included, and when the secret is unset on a deployed tier; the key before
 * keeps signing.
 */
export async function registerNewGraphKey(): Promise<
  { readonly expiresAt: number; readonly rotateAt: number } | undefined
> {
  const secret = serviceSecret();
  if (!secret) return undefined;
  const key = await newKey();
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(new Error(`no answer in ${REGISTRATION_TIMEOUT_MS} ms`)),
    REGISTRATION_TIMEOUT_MS,
  );
  try {
    await register(secret, key, controller.signal);
  } finally {
    clearTimeout(timeout);
  }
  _keyInitPromise = Promise.resolve(key);
  return { expiresAt: key.expiresAt, rotateAt: key.rotateAt };
}

const MAX_TIMER_MS = 2 ** 31 - 1;

function scheduleRotation(rotateAtMs: number): void {
  const delay = Math.min(Math.max(rotateAtMs - currentTime().epochMilliseconds, 0), MAX_TIMER_MS);
  setTimeout(() => void rotateKey(), delay).unref?.();
}

const NETWORK_ERROR_CODES = new Set([
  "ConnectionRefused",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" && NETWORK_ERROR_CODES.has(code);
}

const REGISTRATION_RETRY_BASE_MS = 5_000;
const REGISTRATION_RETRY_MAX_MS = 5 * 60 * 1000;
const REGISTRATION_RETRY_JITTER_MS = 1_000;

let _registrationRetryAttempts = 0;

function scheduleRegistrationRetry(): void {
  const exp = REGISTRATION_RETRY_BASE_MS * 2 ** _registrationRetryAttempts;
  const base = Math.min(exp, REGISTRATION_RETRY_MAX_MS);
  const jitter = (Math.random() - 0.5) * 2 * REGISTRATION_RETRY_JITTER_MS;
  _registrationRetryAttempts += 1;
  setTimeout(() => void retryRegistration(), base + jitter).unref?.();
}

async function retryRegistration(): Promise<void> {
  try {
    const registered = await registerWithOsnApi();
    if (!registered) {
      _registrationRetryAttempts = 0;
      return;
    }
    _registrationRetryAttempts = 0;
    const { rotateAt } = await initKeys();
    scheduleRotation(rotateAt);
  } catch (err) {
    if (isLocalDevelopment() && isNetworkError(err)) scheduleRegistrationRetry();
    else _registrationRetryAttempts = 0;
  }
}

async function rotateKey(): Promise<void> {
  try {
    const secret = process.env.INTERNAL_SERVICE_SECRET;
    if (!secret) return;

    const key = await newKey();
    await register(secret, key);

    _keyInitPromise = Promise.resolve(key);

    scheduleRotation(key.rotateAt);
  } catch {
    setTimeout(() => void rotateKey(), 5 * 60 * 1000 + Math.random() * 30_000).unref?.();
  }
}

/**
 * Outcome of `startKeyRotation`. Three states because connection failures
 * in local dev are legitimate (osn/api not up yet) and should be
 * distinguishable from both success and "secret unset" in caller logs.
 */
type KeyRotationStatus = "registered" | "skipped-secret-unset" | "pending-retry";

/**
 * Registers the service's ephemeral public key with osn/api and schedules
 * automatic key rotation. Call once at startup.
 *
 * Return values:
 *   - `"registered"` — registration succeeded and rotation is scheduled.
 *   - `"skipped-secret-unset"` — `INTERNAL_SERVICE_SECRET` is unset in a
 *     local dev environment. The caller should warn the developer that
 *     S2S calls will fail until the secret is configured.
 *   - `"pending-retry"` — osn/api was unreachable (ConnectionRefused /
 *     DNS / reset) during a local dev boot. A background retry is
 *     scheduled so pulse-api can come up while osn/api is still
 *     starting; the caller should surface a warning but not exit.
 *
 * Throws in any non-local environment, or on non-network errors (HTTP
 * 4xx/5xx, invalid JWK) — misconfiguration must be surfaced immediately
 * at boot rather than failing silently on the first S2S call.
 */
export async function startKeyRotation(): Promise<KeyRotationStatus> {
  _registrationRetryAttempts = 0;
  try {
    const registered = await registerWithOsnApi();
    if (!registered) return "skipped-secret-unset";
    const { rotateAt } = await initKeys();
    scheduleRotation(rotateAt);
    return "registered";
  } catch (err) {
    if (isLocalDevelopment() && isNetworkError(err)) {
      scheduleRegistrationRetry();
      return "pending-retry";
    }
    throw err;
  }
}

/**
 * The set of profile IDs `profileId` is connected to (accepted connections only).
 * Returns a `Set` for O(1) membership checks in the RSVP visibility filter.
 *
 * Bounded by `MAX_EVENT_GUESTS` — the platform's hard cap on event guest
 * count. See `lib/limits.ts` for rationale.
 */
export const getConnectionIds = (profileId: string): Effect.Effect<Set<string>, GraphBridgeError> =>
  Effect.tryPromise({
    try: async () => {
      const data = await osGet<{ connectionIds: string[] }>(
        `/graph/internal/connections?profileId=${encodeURIComponent(profileId)}&limit=${MAX_EVENT_GUESTS}`,
      );
      return new Set(data.connectionIds);
    },
    catch: (cause) => new GraphBridgeError({ cause }),
  });

/**
 * Resolves the OSN accountId that owns `profileId`. Used by the onboarding
 * service to key its `pulse_account_onboarding` table by account so a user
 * with multiple OSN profiles only onboards once.
 *
 * Privacy invariant: accountId is intentionally absent from access-token
 * claims and any user-facing API response (osn/api/tests/privacy.test.ts).
 * It crosses the trust boundary only over ARC (server-to-server, encrypted)
 * and is persisted only in `pulse_profile_accounts` — never sent to clients.
 *
 * The result is cached locally in `pulse_profile_accounts` so this hits the
 * network at most once per profile.
 */
export class ProfileNotFoundError extends Data.TaggedError("ProfileNotFoundError")<{
  readonly profileId: string;
}> {}

export const getAccountIdForProfile = (
  profileId: string,
): Effect.Effect<string, ProfileNotFoundError | GraphBridgeError> =>
  Effect.tryPromise({
    try: async () => {
      const res = await osnFetch(
        `/graph/internal/profile-account?profileId=${encodeURIComponent(profileId)}`,
        {
          headers: { authorization: await arcAuthHeader("graph:resolve-account") },
        },
      );
      if (res.status === 404) {
        throw new ProfileNotFoundError({ profileId });
      }
      if (!res.ok) {
        throw new Error(`OSN API GET /graph/internal/profile-account returned ${res.status}`);
      }
      const data = (await res.json()) as { accountId: string };
      return data.accountId;
    },
    catch: (cause) => {
      if (cause instanceof ProfileNotFoundError) return cause;
      return new GraphBridgeError({ cause });
    },
  });

const isProfileDisplayWire = Schema.is(
  Schema.Struct({
    id: Schema.String,
    handle: Schema.String,
    displayName: Schema.optional(Schema.NullOr(Schema.String)),
    avatarUrl: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);

/**
 * Fetches display metadata for a batch of OSN profile IDs: the RSVP service
 * joins names and avatars onto RSVP rows, event and series creation records
 * the creator's name, and the web session refreshes its profile columns. An
 * entry that is not the shape above is dropped, as if osn-api did not know
 * the profile. The avatar URL is passed on as osn-api gives it; Pulse web
 * shows only an `https:` one (`safeAvatarUrl`).
 *
 * Interrupting the effect (a timeout) aborts the request.
 *
 * Returns a Map keyed by profile ID for efficient lookup during join.
 */
export const getProfileDisplays = (
  profileIds: string[],
): Effect.Effect<Map<string, ProfileDisplay>, GraphBridgeError> =>
  profileIds.length === 0
    ? Effect.succeed(new Map())
    : Effect.tryPromise({
        try: async (signal) => {
          const data = await osPost<{ profiles?: unknown }>(
            "/graph/internal/profile-displays",
            { profileIds },
            signal,
          );
          const entries = Array.isArray(data.profiles) ? data.profiles : [];
          return new Map(
            entries.filter(isProfileDisplayWire).map((p): [string, ProfileDisplay] => [
              p.id,
              {
                id: p.id,
                handle: p.handle,
                displayName: p.displayName ?? null,
                avatarUrl: p.avatarUrl ?? null,
              },
            ]),
          );
        },
        catch: (cause) => new GraphBridgeError({ cause }),
      });
