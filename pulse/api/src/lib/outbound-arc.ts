import { exportKeyToJwk, generateArcKeyPair, getOrCreateArcToken } from "@shared/crypto";
import { Effect, Layer, ManagedRuntime } from "effect";

import { keyLifeMs, rotationPoint } from "./arc-key-life";
import { isLocalDevelopment, osnFetch } from "./osn-api-url";

/**
 * Pulse-api outbound ARC issuer for the leave-app flow.
 *
 * A SEPARATE key from graphBridge's so the two surfaces don't share signing
 * material. ⚠ Note this does NOT buy scope isolation between the keys:
 * osn-api authorises scopes per SERVICE (`service_accounts.allowedScopes`,
 * upsert = full replace), not per key, so both pulse-api registrations must
 * carry the identical scope union or they clobber each other on every boot
 * race / rotation. Keep `ALLOWED_SCOPES` in lockstep with
 * `services/graphBridge.ts` `REGISTERED_SCOPES`.
 *
 * Tokens minted here still carry only the minimal per-call scope
 * (`arcAuthHeader(audience, scope)`).
 *
 * Lifecycle on the Bun host, once `local.ts` calls
 * `registerLeaveAppKeyWithOsnApi` at boot: the key is registered with osn-api
 * and replaced before it expires, and a replacement signs nothing until
 * osn-api has accepted it. A registration that fails, at boot or at a
 * rotation, is tried again with backoff while the current key keeps signing.
 * Unlike graphBridge's key on that host: every failure is retried, in every
 * tier; each try registers a fresh key, so a retry never sends a key whose
 * life an outage has used up; and a registration with no answer in 10 seconds
 * counts as failed.
 *
 * On the Worker, whose timers do not outlive a request, the requests drive the
 * same steps instead: `lib/worker-arc-keys.ts` calls `registerNewLeaveAppKey`.
 */

const SERVICE_ID = "pulse-api";
// Full pulse-api scope union — see the header comment (must equal
// graphBridge's REGISTERED_SCOPES).
const ALLOWED_SCOPES = "graph:read,graph:resolve-account,step-up:verify,app-enrollment:write";

const HOUR_MS = 3_600_000;
const DEFAULT_KEY_TTL_HOURS = 24;
/** A key is replaced this long before it ends, or half way through a shorter life. */
const ROTATION_BUFFER_MS = 2 * HOUR_MS;
/** A registration with no answer by then is abandoned and retried. */
const REGISTRATION_TIMEOUT_MS = 10_000;
/** Retry backoff: doubles from the base on each failure in a row, up to the cap, ± the jitter. */
const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
const RETRY_JITTER_MS = 1_000;

interface KeyInit {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  keyId: string;
  /** Unix ms when osn-api stops accepting the key. */
  expiresAt: number;
  /** Unix ms when it is replaced. */
  rotateAt: number;
}

/** A new key, its life `PULSE_LEAVE_ARC_KEY_TTL_HOURS` read now (`keyLifeMs`). */
async function newKey(): Promise<KeyInit> {
  const pair = await generateArcKeyPair();
  const ttl = keyLifeMs(process.env.PULSE_LEAVE_ARC_KEY_TTL_HOURS, DEFAULT_KEY_TTL_HOURS);
  const now = Date.now();
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    keyId: crypto.randomUUID(),
    expiresAt: now + ttl,
    rotateAt: rotationPoint(now, ttl, ROTATION_BUFFER_MS),
  };
}

/**
 * `INTERNAL_SERVICE_SECRET`, or `undefined` when it is unset in local
 * development. Throws when it is unset on a deployed tier.
 */
function serviceSecret(): string | undefined {
  const secret = process.env.INTERNAL_SERVICE_SECRET;
  if (secret) return secret;
  if (isLocalDevelopment()) return undefined;
  throw new Error(
    "INTERNAL_SERVICE_SECRET must be set — pulse-api cannot register its leave-app ARC key",
  );
}

/** The key that signs. A new key takes its place only once osn-api has accepted it. */
let _keyInitPromise: Promise<KeyInit> | null = null;
/** The one pending rotation or retry; scheduling another replaces it. */
let _timer: ReturnType<typeof setTimeout> | undefined;
/** Registrations failed in a row, for the backoff. */
let _failedAttempts = 0;
/**
 * The host's logger, for the lines the background lifecycle writes: built once
 * from the layer `registerLeaveAppKeyWithOsnApi` is given, not per line.
 */
let _logs: ManagedRuntime.ManagedRuntime<never, never> = ManagedRuntime.make(Layer.empty);

function initKeys(): Promise<KeyInit> {
  _keyInitPromise ??= newKey();
  return _keyInitPromise;
}

export async function arcAuthHeader(audience: string, scope: string): Promise<string> {
  const { privateKey, keyId } = await initKeys();
  const token = await getOrCreateArcToken(privateKey, {
    iss: SERVICE_ID,
    aud: audience,
    scope,
    kid: keyId,
  });
  return `ARC ${token}`;
}

function report(log: Effect.Effect<void>): void {
  void _logs
    .runPromise(log.pipe(Effect.annotateLogs({ service: SERVICE_ID })))
    .catch(() => undefined);
}

/**
 * Registers `key` with osn-api under the full scope union. Throws on any
 * failure, no answer within `REGISTRATION_TIMEOUT_MS` included.
 */
async function register(secret: string, key: KeyInit): Promise<void> {
  const publicKeyJwk = await exportKeyToJwk(key.publicKey);
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(new Error(`no answer in ${REGISTRATION_TIMEOUT_MS} ms`)),
    REGISTRATION_TIMEOUT_MS,
  );
  try {
    const res = await osnFetch("/graph/internal/register-service", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify({
        serviceId: SERVICE_ID,
        keyId: key.keyId,
        publicKeyJwk,
        allowedScopes: ALLOWED_SCOPES,
        expiresAt: Math.floor(key.expiresAt / 1_000),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`pulse-api leave-app key registration failed: HTTP ${res.status}`);
    }
  } finally {
    clearTimeout(timeout);
  }
}

function schedule(delayMs: number): void {
  clearTimeout(_timer);
  _timer = setTimeout(() => void rotateKey(), Math.max(delayMs, 0));
  _timer.unref?.();
}

function scheduleRetry(err: unknown): void {
  const base = Math.min(RETRY_BASE_MS * 2 ** _failedAttempts, RETRY_MAX_MS);
  const delay = base + (Math.random() - 0.5) * 2 * RETRY_JITTER_MS;
  _failedAttempts += 1;
  schedule(delay);
  report(
    Effect.logWarning("pulse-api: leave-app ARC key registration failed; retrying", err).pipe(
      Effect.annotateLogs({ attempt: _failedAttempts, retry_in_ms: Math.round(delay) }),
    ),
  );
}

/**
 * Makes and registers a new key, which then signs in place of the current one.
 * On failure the current key keeps signing and a retry, with another new key,
 * is scheduled.
 */
async function rotateKey(): Promise<void> {
  const secret = process.env.INTERNAL_SERVICE_SECRET;
  if (!secret) return;
  try {
    const key = await newKey();
    await register(secret, key);
    _keyInitPromise = Promise.resolve(key);
    _failedAttempts = 0;
    schedule(key.rotateAt - Date.now());
    report(
      Effect.logInfo("pulse-api: leave-app ARC key rotated").pipe(
        Effect.annotateLogs({ expires_at: new Date(key.expiresAt).toISOString() }),
      ),
    );
  } catch (err) {
    scheduleRetry(err);
  }
}

type LeaveAppKeyStatus = "registered" | "skipped-secret-unset" | "pending-retry";

/**
 * Registers the leave-app key with osn-api and keeps it registered. Call once,
 * at boot; `loggerLayer` is the host's logger, for the lines written now and
 * by the rotations and retries after.
 *
 *   - `"registered"`: osn-api accepted the key; its rotation is scheduled.
 *   - `"skipped-secret-unset"`: `INTERNAL_SERVICE_SECRET` is unset in local
 *     development; nothing is sent, then or later.
 *   - `"pending-retry"`: the registration failed and is logged; a retry is
 *     scheduled.
 *
 * Throws only when `INTERNAL_SERVICE_SECRET` is unset outside local
 * development (`isLocalDevelopment`).
 */
export async function registerLeaveAppKeyWithOsnApi(
  loggerLayer: Layer.Layer<never>,
): Promise<LeaveAppKeyStatus> {
  _logs = ManagedRuntime.make(loggerLayer);
  const secret = serviceSecret();
  if (!secret) return "skipped-secret-unset";
  _failedAttempts = 0;
  try {
    const key = await initKeys();
    await register(secret, key);
    schedule(key.rotateAt - Date.now());
    return "registered";
  } catch (err) {
    scheduleRetry(err);
    return "pending-retry";
  }
}

/**
 * Makes a new leave-app key and registers it with osn-api; once osn-api
 * accepts it, it signs in place of the key before. For the Worker, whose
 * timers do not outlive a request: `lib/worker-arc-keys.ts` decides when to
 * call it, and the Bun host uses `registerLeaveAppKeyWithOsnApi` instead.
 *
 * Resolves with the new key's end and rotation point (Unix ms), or
 * `undefined`, sending nothing, when `INTERNAL_SERVICE_SECRET` is unset in
 * local development. Rejects on any failure, no answer within 10 seconds
 * included, and when the secret is unset on a deployed tier; the key before
 * keeps signing.
 */
export async function registerNewLeaveAppKey(): Promise<
  { readonly expiresAt: number; readonly rotateAt: number } | undefined
> {
  const secret = serviceSecret();
  if (!secret) return undefined;
  const key = await newKey();
  await register(secret, key);
  _keyInitPromise = Promise.resolve(key);
  return { expiresAt: key.expiresAt, rotateAt: key.rotateAt };
}
