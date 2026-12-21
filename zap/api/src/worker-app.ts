import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import {
  missingDeletionRecordStore,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { makeDbD1Live } from "@zap/db/service";

import { createApp, type App } from "./app";
import { assertCorsOriginsConfigured, isNonLocalEnv, resolveCorsOrigins } from "./lib/cors-config";
import { DEFAULT_ISSUER_URL, DEFAULT_JWKS_URL } from "./lib/jwks";
import { selectZapRateLimiters, type ZapRateLimitBindings } from "./lib/native-rate-limiters";
import { createDefaultZapRateLimiters } from "./routes/chats";

/**
 * Worker bindings + vars. Mirrors `wrangler.toml` ([[d1_databases]], [vars]);
 * regenerate the full set with `bunx wrangler types` when bindings change.
 * `DB` is optional so a misconfigured deployment fails at the edge with a 503
 * rather than a type lie.
 */
export interface Env extends Partial<ZapRateLimitBindings> {
  DB?: D1Database;
  /**
   * The `zap-deletion-records` R2 bucket: each account erasure is recorded
   * here before Zap erases anything, so a D1 restore cannot lose it. Absent ⇒
   * every erasure answers 503, on every tier.
   */
  DELETION_RECORDS?: R2Bucket;
  /**
   * The bearer of the operator's replay of the deletion records after a
   * restore (`routes/deletionReplay.ts`), read from `process.env` per request.
   * Optional, production only; unset or under 32 characters ⇒ 501.
   */
  ZAP_DELETION_REPLAY_SECRET?: string;
  /**
   * The secret osn-api keys the MAC on its ARC key ids with (the SAME value
   * osn-api holds), read from `process.env` per request by the internal
   * routes. Shorter than 32 characters ⇒ no key id is checked, logged once per
   * app build ({@link warnOfUncheckedKids}).
   */
  OSN_ARC_KID_SECRET?: string;
  /**
   * JWKS endpoint of the OSN issuer that signs access tokens (W1/W2 — ES256
   * verification). Required in deployed envs so the Worker verifies Bearer
   * tokens against the real OSN key set; an unset URL would otherwise leave
   * token verification unanchored.
   */
  OSN_JWKS_URL?: string;
  /** Expected `iss` on access tokens — osn-api's own `OSN_ISSUER_URL`. */
  OSN_ISSUER_URL?: string;
  /** CORS allowlist, comma-separated. */
  ZAP_CORS_ORIGIN?: string;
  /** Environment discriminator — `local` vs anything else. */
  ZAP_ENV?: string;
  OSN_ENV?: string;
}

/**
 * Build the app the Worker serves from its bindings. The AOT capture
 * (`aot-capture.ts`) calls it too, so the captured routes match the shipped ones.
 */
export function buildApp(env: Env): App {
  const nonLocal = isNonLocalEnv({ ZAP_ENV: env.ZAP_ENV, OSN_ENV: env.OSN_ENV });

  const jwksUrl = env.OSN_JWKS_URL;
  if (nonLocal && (!jwksUrl || jwksUrl.startsWith("http://"))) {
    throw new Error("OSN_JWKS_URL must be set and use HTTPS in non-local environments");
  }

  const issuer = env.OSN_ISSUER_URL || DEFAULT_ISSUER_URL;
  if (nonLocal && (!env.OSN_ISSUER_URL || issuer.startsWith("http://"))) {
    throw new Error("OSN_ISSUER_URL must be set and use HTTPS in non-local environments");
  }

  const corsOrigins = resolveCorsOrigins({
    ZAP_CORS_ORIGIN: env.ZAP_CORS_ORIGIN,
    ZAP_ENV: env.ZAP_ENV,
    OSN_ENV: env.OSN_ENV,
  });
  assertCorsOriginsConfigured(corsOrigins, nonLocal);

  return createApp({
    dbLayer: makeDbD1Live(env.DB as D1Database),
    verification: { jwksUrl: jwksUrl ?? DEFAULT_JWKS_URL, issuer },
    rateLimiters: selectZapRateLimiters(env, createDefaultZapRateLimiters()),
    corsOrigins,
    deletionRecords: env.DELETION_RECORDS
      ? r2DeletionRecordStore(env.DELETION_RECORDS)
      : missingDeletionRecordStore(),
    deletionRecordBucket: env.DELETION_RECORDS ?? null,
    clientIpConfig: { trustCloudflare: true },
  });
}
