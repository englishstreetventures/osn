import { exportKeyToJwk, generateArcKeyPair, getOrCreateArcToken } from "@shared/crypto";
import { Effect, Layer, ManagedRuntime } from "effect";

import { keyLifeMs, rotationPoint } from "./arc-key-life";
import { currentTime, momentAt, toIso } from "./clock";
import { isLocalDevelopment, osnFetch } from "./osn-api-url";

const SERVICE_ID = "pulse-api";
const ALLOWED_SCOPES = "graph:read,graph:resolve-account,step-up:verify,app-enrollment:write";

const HOUR_MS = 3_600_000;
const DEFAULT_KEY_TTL_HOURS = 24;
const ROTATION_BUFFER_MS = 2 * HOUR_MS;
const REGISTRATION_TIMEOUT_MS = 10_000;
const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
const RETRY_JITTER_MS = 1_000;

interface KeyInit {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  keyId: string;
  expiresAt: number;
  rotateAt: number;
}

async function newKey(): Promise<KeyInit> {
  const pair = await generateArcKeyPair();
  const ttl = keyLifeMs(process.env.PULSE_LEAVE_ARC_KEY_TTL_HOURS, DEFAULT_KEY_TTL_HOURS);
  const now = currentTime().epochMilliseconds;
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    keyId: crypto.randomUUID(),
    expiresAt: now + ttl,
    rotateAt: rotationPoint(now, ttl, ROTATION_BUFFER_MS),
  };
}

function serviceSecret(): string | undefined {
  const secret = process.env.INTERNAL_SERVICE_SECRET;
  if (secret) return secret;
  if (isLocalDevelopment()) return undefined;
  throw new Error(
    "INTERNAL_SERVICE_SECRET must be set — pulse-api cannot register its leave-app ARC key",
  );
}

let _keyInitPromise: Promise<KeyInit> | null = null;
let _timer: ReturnType<typeof setTimeout> | undefined;
let _failedAttempts = 0;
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

async function rotateKey(): Promise<void> {
  const secret = process.env.INTERNAL_SERVICE_SECRET;
  if (!secret) return;
  try {
    const key = await newKey();
    await register(secret, key);
    _keyInitPromise = Promise.resolve(key);
    _failedAttempts = 0;
    schedule(key.rotateAt - currentTime().epochMilliseconds);
    report(
      Effect.logInfo("pulse-api: leave-app ARC key rotated").pipe(
        Effect.annotateLogs({ expires_at: toIso(momentAt(key.expiresAt)) }),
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
    schedule(key.rotateAt - currentTime().epochMilliseconds);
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
