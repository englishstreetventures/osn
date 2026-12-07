import {
  exportKeyToJwk,
  generateArcKeyPair,
  getOrCreateArcToken,
  importKeyFromJwk,
} from "@shared/crypto";
import { Data, Effect } from "effect";

import { isNonLocalEnv } from "../lib/cors-config";

/**
 * Isolated bridge to the OSN social graph over ARC-authenticated HTTP.
 *
 * This is the only file in `zap/api` that makes S2S calls to `@osn/api`.
 * Other services call through here (via `consent.ts`) so the transport layer
 * stays local — mirrors `pulse/api/src/services/graphBridge.ts`.
 *
 * PROVISIONING NOTE: this requires `zap-api` to be registered as an ARC issuer
 * in the OSN `service_accounts` table (allowed scope `graph:read`, audience
 * `osn-api`). In local dev that happens via self-registration with
 * `INTERNAL_SERVICE_SECRET`; production must seed the public key out-of-band.
 */

export class GraphBridgeError extends Data.TaggedError("GraphBridgeError")<{
  readonly cause: unknown;
}> {}

/**
 * True only in local development: `ZAP_ENV ?? OSN_ENV` is unset or `"local"`,
 * as `isNonLocalEnv` reads the tier, and `NODE_ENV` is not `"production"`.
 * Either one alone marks a deployed tier: the Bun host knows its tier by the
 * var, and a deployed Worker by `NODE_ENV`, which the zap stack's Alchemy
 * bundle compiles in as `"production"`, as `wrangler deploy` does when the
 * shell sets none.
 */
function isLocalEnv(): boolean {
  return !isNonLocalEnv(process.env) && process.env.NODE_ENV !== "production";
}

/**
 * osn-api's origin, for both calls this bridge makes. Read at each call, never
 * while the module loads: workerd fills `process.env` only inside a handler, so
 * a value read at load is always the local default there.
 *
 * Throws for an origin that is not `https:` outside local development
 * (`isLocalEnv`), so neither an ARC token nor `INTERNAL_SERVICE_SECRET` crosses
 * in the clear; neither call follows a redirect, so neither leaves this origin.
 * The caller's own error type carries the throw: `areConnected` fails with
 * `GraphBridgeError`, and `registerWithOsnApi` rejects before it makes a key.
 */
function getOsnApiUrl(): string {
  const url = process.env.OSN_API_URL ?? "http://localhost:4000";
  if (!isLocalEnv() && !url.startsWith("https://")) {
    throw new Error(`OSN_API_URL must use https:// outside local development (got: ${url})`);
  }
  return url;
}

// ---------------------------------------------------------------------------
// Key-pair singleton
//
// Auth strategy (in priority order, mirrors pulse graphBridge):
//   1. `ZAP_API_ARC_PRIVATE_KEY` (+ `ZAP_API_ARC_KEY_ID`) env vars — use a
//      pre-distributed STABLE key (production). The matching public key must
//      already be registered in the osn/api `service_accounts` /
//      `service_account_keys` tables (seeded out-of-band — see
//      `docs/zap-arc-issuer-provisioning.md`). This is the only path that
//      works correctly on Cloudflare Workers: every isolate signs with the
//      same registered key instead of minting a fresh ephemeral key (and a
//      new `service_account_keys` row) per isolate.
//   2. Ephemeral key + self-registration (local dev) — generate a fresh
//      P-256 key pair and register it via `registerWithOsnApi()`.
// ---------------------------------------------------------------------------

interface KeyInit {
  privateKey: CryptoKey;
  keyId: string;
}

/** True when a stable, pre-distributed ARC key is configured (production). */
function hasStableKey(): boolean {
  return Boolean(process.env.ZAP_API_ARC_PRIVATE_KEY && process.env.ZAP_API_ARC_KEY_ID);
}

let _keyInitPromise: Promise<KeyInit> | null = null;

function initKeys(): Promise<KeyInit> {
  _keyInitPromise ??= (async (): Promise<KeyInit> => {
    const stableJwk = process.env.ZAP_API_ARC_PRIVATE_KEY;
    const stableKid = process.env.ZAP_API_ARC_KEY_ID;
    if (stableJwk && stableKid) {
      // Pre-distributed stable private key (production). Imported once per
      // isolate; the public half is already in the OSN service-account registry.
      const privateKey = await importKeyFromJwk(stableJwk);
      return { privateKey, keyId: stableKid };
    }
    const pair = await generateArcKeyPair();
    return { privateKey: pair.privateKey, keyId: crypto.randomUUID() };
  })();
  return _keyInitPromise;
}

async function arcAuthHeader(): Promise<string> {
  const { privateKey, keyId } = await initKeys();
  const token = await getOrCreateArcToken(privateKey, {
    iss: "zap-api",
    aud: "osn-api",
    scope: "graph:read",
    kid: keyId,
  });
  return `ARC ${token}`;
}

// ---------------------------------------------------------------------------
// Startup self-registration (ephemeral key path)
// ---------------------------------------------------------------------------

/**
 * Registers the current public key with osn/api so its ARC tokens verify.
 * Returns `false` when `INTERNAL_SERVICE_SECRET` is unset in local development
 * (`isLocalEnv`; the caller logs a warning and boots anyway). Outside it, an
 * unset secret or an origin that is not `https:` throws before a key is made
 * or a request sent, so a misconfigured deploy is caught at boot rather than
 * on the first S2S call.
 */
export async function registerWithOsnApi(): Promise<boolean> {
  // Stable pre-distributed key: nothing to self-register — the public key is
  // already in the OSN registry. `initKeys()` will load it from env.
  if (hasStableKey()) return true;

  const secret = process.env.INTERNAL_SERVICE_SECRET;
  if (!secret) {
    if (isLocalEnv()) return false;
    throw new Error(
      "INTERNAL_SERVICE_SECRET must be set — zap-api cannot register its ARC key without it",
    );
  }

  const osnApiUrl = getOsnApiUrl();
  const pair = await generateArcKeyPair();
  const keyId = crypto.randomUUID();
  _keyInitPromise = Promise.resolve({ privateKey: pair.privateKey, keyId });

  const publicKeyJwk = await exportKeyToJwk(pair.publicKey);
  const res = await fetch(`${osnApiUrl}/graph/internal/register-service`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
    redirect: "manual",
    body: JSON.stringify({
      serviceId: "zap-api",
      keyId,
      publicKeyJwk,
      allowedScopes: "graph:read",
      // 24h; local dev re-registers on each boot.
      expiresAt: Math.floor((Date.now() + 24 * 3600 * 1000) / 1000),
    }),
  });
  if (!res.ok) throw new Error(`zap-api failed to register with osn/api: HTTP ${res.status}`);
  return true;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * True iff `viewerProfileId` and `targetProfileId` are an accepted connection
 * in the OSN social graph. Uses the per-pair `/graph/internal/connection-status`
 * endpoint (status `"connected"`) — one round-trip per pair, no list scan.
 * Self-pairs are trivially "connected".
 *
 * Fails with `GraphBridgeError` on any HTTP / network failure — callers MUST
 * treat that as fail-closed (reject), never as "allowed".
 */
export const areConnected = (
  viewerProfileId: string,
  targetProfileId: string,
): Effect.Effect<boolean, GraphBridgeError> =>
  viewerProfileId === targetProfileId
    ? Effect.succeed(true)
    : Effect.tryPromise({
        try: async () => {
          const qs = new URLSearchParams({
            viewerId: viewerProfileId,
            targetId: targetProfileId,
          });
          const res = await fetch(
            `${getOsnApiUrl()}/graph/internal/connection-status?${qs.toString()}`,
            { headers: { authorization: await arcAuthHeader() }, redirect: "manual" },
          );
          if (!res.ok) {
            throw new Error(`OSN API GET /graph/internal/connection-status returned ${res.status}`);
          }
          const data = (await res.json()) as { status: string };
          return data.status === "connected";
        },
        catch: (cause) => new GraphBridgeError({ cause }),
      });
