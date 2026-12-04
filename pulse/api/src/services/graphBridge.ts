import { exportKeyToJwk, generateArcKeyPair, getOrCreateArcToken } from "@shared/crypto";
import { Data, Effect, Schema } from "effect";

import { MAX_EVENT_GUESTS } from "../lib/limits";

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

// ---------------------------------------------------------------------------
// Internal — key management and HTTP helpers
// ---------------------------------------------------------------------------

/**
 * Isolated bridge to the OSN social graph over ARC-authenticated HTTP.
 *
 * This is the only file in `pulse/api` that makes S2S calls to `@osn/api`.
 * Other services call through here so changes to the transport layer stay
 * local to this file — no touching of `rsvps.ts` or routes.
 *
 * Auth strategy (in priority order):
 *   1. `PULSE_API_ARC_PRIVATE_KEY` env var — use a pre-distributed stable
 *      key (production). The matching public key must already be in the
 *      osn/api service_accounts table (e.g. seeded or added via admin).
 *   2. Ephemeral key + self-registration — generate a fresh P-256 key pair
 *      on startup and register the public key via `registerWithOsnApi()`
 *      (which calls `POST /graph/internal/register-service` using the
 *      shared `INTERNAL_SERVICE_SECRET`). No private key in any file.
 */

const OSN_API_URL = process.env.OSN_API_URL ?? "http://localhost:4000";

// Validate the URL scheme in production to prevent ARC tokens being sent
// over plaintext. The check runs once at module load; it never fires in
// tests because NODE_ENV is "test".
if (process.env.NODE_ENV === "production" && !OSN_API_URL.startsWith("https://")) {
  throw new Error(`OSN_API_URL must use https:// in production (got: ${OSN_API_URL})`);
}

// ---------------------------------------------------------------------------
// Key rotation config
// ---------------------------------------------------------------------------

/** How long a newly generated key is valid. Only applies to ephemeral keys. */
const KEY_TTL_MS = parseFloat(process.env.KEY_TTL_HOURS ?? "24") * 3600 * 1000;
/** How early before expiry to rotate. Must be > ARC token TTL (5 min). */
const KEY_ROTATION_BUFFER_MS =
  parseFloat(process.env.KEY_ROTATION_BUFFER_HOURS ?? "2") * 3600 * 1000;

// ---------------------------------------------------------------------------
// Key-pair singleton — Promise-based so concurrent startup callers collapse
// onto a single in-flight generation (fixes the async TOCTOU race).
// ---------------------------------------------------------------------------

interface KeyInit {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  /** UUID that becomes the `kid` JWT header field. */
  keyId: string;
  /** Unix ms when this key expires. */
  expiresAt: number;
}

let _keyInitPromise: Promise<KeyInit> | null = null;

function initKeys(): Promise<KeyInit> {
  _keyInitPromise ??= (async (): Promise<KeyInit> => {
    const pair = await generateArcKeyPair();
    const keyId = crypto.randomUUID();
    const expiresAt = Date.now() + KEY_TTL_MS;
    return { privateKey: pair.privateKey, publicKey: pair.publicKey, keyId, expiresAt };
  })();
  return _keyInitPromise;
}

/**
 * Scopes this key's registration carries.
 *
 * ⚠ This is the FULL pulse-api scope union, not just what the graph bridge
 * itself mints (`graph:read` for connections/profile-displays,
 * `graph:resolve-account` for the profileId → accountId lookup).
 * osn-api stores `allowedScopes` PER SERVICE
 * (`service_accounts` row, upsert = full replace) — not per key — and
 * pulse-api registers TWO keys under the same `serviceId` (this one and the
 * leave-app key in `lib/outbound-arc.ts`). If the two registrations carried
 * disjoint scope sets, whichever landed last (boot race, 24h rotation) would
 * clobber the other's grants and fail-close its S2S calls at random. Both
 * call sites therefore register the same union; keep them in lockstep with
 * `lib/outbound-arc.ts` `ALLOWED_SCOPES`.
 *
 * Tokens are still minted with the MINIMAL scope per call (`arcAuthHeader`
 * below defaults to `graph:read`); the union applies only to the registration.
 */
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

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

async function osGet<T>(path: string): Promise<T> {
  const res = await fetch(`${OSN_API_URL}${path}`, {
    headers: { authorization: await arcAuthHeader() },
  });
  if (!res.ok) throw new Error(`OSN API GET ${path} returned ${res.status}`);
  return res.json() as Promise<T>;
}

async function osPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${OSN_API_URL}${path}`, {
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

// ---------------------------------------------------------------------------
// Startup self-registration (ephemeral key path)
// ---------------------------------------------------------------------------

/**
 * True when the process is running in a local developer environment
 * (`OSN_ENV` unset or `"local"`). Mirrors the convention used elsewhere
 * in osn/api so all services agree on what counts as "local".
 */
function isLocalEnv(): boolean {
  return !process.env.OSN_ENV || process.env.OSN_ENV === "local";
}

/**
 * Registers the current public key with osn/api on startup.
 *
 * Returns `false` when `INTERNAL_SERVICE_SECRET` is unset in a local dev
 * environment — the caller logs a warning and the process continues so
 * developers can boot pulse-api without a fully wired osn/api. Throws in
 * any non-local environment so misconfiguration is caught immediately at
 * boot rather than failing silently on the first S2S call (S-L101).
 */
async function registerWithOsnApi(): Promise<boolean> {
  const secret = process.env.INTERNAL_SERVICE_SECRET;
  if (!secret) {
    if (isLocalEnv()) return false;
    throw new Error(
      "INTERNAL_SERVICE_SECRET must be set — pulse-api cannot register its ARC key without it",
    );
  }

  const { publicKey, keyId, expiresAt } = await initKeys();
  const publicKeyJwk = await exportKeyToJwk(publicKey);
  const res = await fetch(`${OSN_API_URL}/graph/internal/register-service`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${secret}`,
    },
    body: JSON.stringify({
      serviceId: "pulse-api",
      keyId,
      publicKeyJwk,
      allowedScopes: REGISTERED_SCOPES,
      expiresAt: Math.floor(expiresAt / 1000),
    }),
  });

  if (!res.ok) {
    throw new Error(`pulse-api failed to register with osn/api: HTTP ${res.status}`);
  }

  return true;
}

/**
 * Schedules automatic key rotation before `expiresAtMs`.
 * On failure, retries in 5 minutes.
 */
function scheduleRotation(expiresAtMs: number): void {
  const rotateAt = expiresAtMs - KEY_ROTATION_BUFFER_MS;
  const delay = Math.max(rotateAt - Date.now(), 0);
  setTimeout(() => void rotateKey(), delay).unref?.();
}

/**
 * Allowlist of network-level fetch failure codes. Bun (and Node) surface
 * these on the thrown `Error.code` for DNS / TCP failures; our own thrown
 * HTTP-status errors have no `code` field. Keeping this as an explicit
 * allowlist (rather than "any string code") makes the retry-vs-crash
 * decision auditable and prevents an unrelated `code`-bearing error from
 * accidentally landing in the retry bucket (S-L1).
 */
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

/** Initial delay before the first registration retry. Exposed for tests. */
const REGISTRATION_RETRY_BASE_MS = 5_000;
/**
 * Upper bound on the retry delay. Exponential backoff doubles the delay
 * on each failure and caps here — matches the 5-min cadence that
 * `rotateKey` uses for post-boot rotation failures so both retry paths
 * are pressure-consistent (P-I1).
 */
const REGISTRATION_RETRY_MAX_MS = 5 * 60 * 1000;
/**
 * Symmetric jitter applied to each retry delay (±). Prevents retry
 * clustering if multiple pulse-api-like processes start against the
 * same osn/api restart window (P-I2).
 */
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
      _registrationRetryAttempts = 0; // secret unset — wait for next startup
      return;
    }
    _registrationRetryAttempts = 0;
    const { expiresAt } = await initKeys();
    scheduleRotation(expiresAt);
  } catch (err) {
    // Keep retrying while osn/api is still unreachable. Any other failure
    // is swallowed here — the server is already accepting traffic, so we
    // let the next real S2S call surface the error via GraphBridgeError
    // rather than crashing the process long after boot.
    if (isLocalEnv() && isNetworkError(err)) scheduleRegistrationRetry();
    else _registrationRetryAttempts = 0;
  }
}

async function rotateKey(): Promise<void> {
  try {
    const pair = await generateArcKeyPair();
    const keyId = crypto.randomUUID();
    const expiresAt = Date.now() + KEY_TTL_MS;

    const secret = process.env.INTERNAL_SERVICE_SECRET;
    if (!secret) return; // rotation only works with shared secret

    const publicKeyJwk = await exportKeyToJwk(pair.publicKey);
    const res = await fetch(`${OSN_API_URL}/graph/internal/register-service`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify({
        serviceId: "pulse-api",
        keyId,
        publicKeyJwk,
        allowedScopes: REGISTERED_SCOPES,
        expiresAt: Math.floor(expiresAt / 1000),
      }),
    });
    if (!res.ok) throw new Error(`key rotation failed: HTTP ${res.status}`);

    // Swap singleton AFTER successful registration so no requests use the
    // new key before osn/api knows about it.
    _keyInitPromise = Promise.resolve<KeyInit>({
      privateKey: pair.privateKey,
      publicKey: pair.publicKey,
      keyId,
      expiresAt,
    });

    scheduleRotation(expiresAt);
  } catch {
    // Back-off 5 min on failure with ±30 s jitter to avoid thundering-herd
    // when multiple instances fail simultaneously (P-I100).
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
    const { expiresAt } = await initKeys();
    scheduleRotation(expiresAt);
    return "registered";
  } catch (err) {
    // In local dev, osn/api may not be up yet when pulse-api boots
    // (turbo launches both in parallel). Schedule a background retry
    // instead of crashing so `bun run dev:pulse` is resilient to
    // startup ordering. Non-local envs still fail fast — a missing
    // osn/api in deployment is a misconfiguration, not a race.
    if (isLocalEnv() && isNetworkError(err)) {
      scheduleRegistrationRetry();
      return "pending-retry";
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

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
      const res = await fetch(
        `${OSN_API_URL}/graph/internal/profile-account?profileId=${encodeURIComponent(profileId)}`,
        // Dedicated scope — /profile-account rejects plain graph:read (S-M1).
        { headers: { authorization: await arcAuthHeader("graph:resolve-account") } },
      );
      if (res.status === 404) {
        // Distinguish "profile doesn't exist" from infra failures so the
        // onboarding service can map cleanly to a 401-equivalent rather
        // than a 500. The route still has the JWT-verified profileId so
        // this should be unreachable in practice — surfacing it explicitly
        // is for defence-in-depth.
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

/**
 * One entry of osn-api's `/graph/internal/profile-displays` answer, as Pulse
 * accepts it: string `id` and `handle`, and a display name and avatar that are
 * strings or absent. The answer is copied into Pulse's own rows (a web
 * session's profile columns, an event's creator name), so it is checked here
 * rather than trusted.
 */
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
