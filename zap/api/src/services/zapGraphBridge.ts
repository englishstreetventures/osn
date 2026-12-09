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

function isLocalEnv(): boolean {
  return !isNonLocalEnv(process.env) && process.env.NODE_ENV !== "production";
}

function getOsnApiUrl(): string {
  const url = process.env.OSN_API_URL ?? "http://localhost:4000";
  if (!isLocalEnv() && !url.startsWith("https://")) {
    throw new Error(`OSN_API_URL must use https:// outside local development (got: ${url})`);
  }
  return url;
}

interface KeyInit {
  privateKey: CryptoKey;
  keyId: string;
}

function hasStableKey(): boolean {
  return Boolean(process.env.ZAP_API_ARC_PRIVATE_KEY && process.env.ZAP_API_ARC_KEY_ID);
}

let _keyInitPromise: Promise<KeyInit> | null = null;

function initKeys(): Promise<KeyInit> {
  _keyInitPromise ??= (async (): Promise<KeyInit> => {
    const stableJwk = process.env.ZAP_API_ARC_PRIVATE_KEY;
    const stableKid = process.env.ZAP_API_ARC_KEY_ID;
    if (stableJwk && stableKid) {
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

/**
 * Registers the current public key with osn/api so its ARC tokens verify.
 * Returns `false` when `INTERNAL_SERVICE_SECRET` is unset in local development
 * (`isLocalEnv`; the caller logs a warning and boots anyway). Outside it, an
 * unset secret or an origin that is not `https:` throws before a key is made
 * or a request sent, so a misconfigured deploy is caught at boot rather than
 * on the first S2S call.
 */
export async function registerWithOsnApi(): Promise<boolean> {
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
      expiresAt: Math.floor((Date.now() + 24 * 3600 * 1000) / 1000),
    }),
  });
  if (!res.ok) throw new Error(`zap-api failed to register with osn/api: HTTP ${res.status}`);
  return true;
}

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
