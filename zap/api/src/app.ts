import { cors } from "@elysiajs/cors";
import type { DeletionRecordStore } from "@shared/db-utils/deletion-records";
import type { DeletionRecordBucket } from "@shared/db-utils/deletion-replay";
import { healthRoutes, observabilityPlugin } from "@shared/observability";
import type { ClientIpOptions } from "@shared/rate-limit";
import { DbLive, type Db } from "@zap/db/service";
import type { Layer } from "effect";
import { Elysia } from "elysia";

import { DEFAULT_VERIFICATION, type OsnTokenVerification } from "./lib/jwks";
import {
  createChatsRoutes,
  createDefaultZapRateLimiters,
  type ZapRateLimiters,
} from "./routes/chats";
import { createDeletionReplayRoutes } from "./routes/deletionReplay";
import { createInternalRoutes } from "./routes/internal";

export const SERVICE_NAME = "zap-api";

interface AppOptions {
  /**
   * DB service layer. Defaults to the bun:sqlite `local` layer (dev + tests);
   * the Workers entry (`index.ts`) passes `makeDbD1Live(env.DB)` for the
   * `dev` / `staging` / `prod` environments.
   */
  dbLayer?: Layer.Layer<Db>;
  /**
   * Where the OSN issuer's access-token signing keys live, and the `iss` its
   * tokens must carry (W1/W2 — ES256 verification via
   * `@shared/osn-auth-client`). Workers supply both from the `OSN_JWKS_URL`
   * and `OSN_ISSUER_URL` bindings; the local dev server falls back to
   * `DEFAULT_VERIFICATION`.
   */
  verification?: OsnTokenVerification;
  /**
   * Per-IP write limiters (Cloudflare-keyed). Defaults to in-memory
   * counters; a deployment that needs a globally-shared throttle wires a
   * durable backend at the composition root.
   */
  rateLimiters?: ZapRateLimiters;
  /**
   * CORS allowlist. Replaces the open reflect-any default. The
   * composition root resolves + fail-closed-validates this. Omitted → the
   * permissive `cors()` default (tests only).
   */
  corsOrigins?: string[];
  /**
   * Where each account erasure is recorded outside the database
   * (`lib/deletion-records.ts`): the `zap-deletion-records` bucket on
   * Workers, memory on the Bun entry and in tests. Absent, every erasure
   * answers 503.
   */
  deletionRecords?: DeletionRecordStore;
  /**
   * The bucket those records are kept in, which the operator's replay reads
   * after a restore of Zap's database (`routes/deletionReplay.ts`):
   * `DELETION_RECORDS` on Workers, memory on the Bun entry. Absent, the
   * replay answers 501.
   */
  deletionRecordBucket?: DeletionRecordBucket | null;
  /**
   * Trusted client-IP extraction policy for per-IP rate limiters. Defaults to
   * `{ trustCloudflare: true }` (Workers edge); local Bun dev passes `{}` so
   * socket peer addresses resolve directly.
   */
  clientIpConfig?: Omit<ClientIpOptions, "socketIp">;
}

/**
 * Compose the Zap Elysia app. Factored out of the entry points so the same
 * graph runs on Bun.serve (`local.ts`, bun:sqlite) and on Cloudflare Workers
 * (`index.ts`, D1) with only the injected DB layer + config differing.
 */
export function createApp(options: AppOptions = {}) {
  const {
    dbLayer = DbLive,
    verification = DEFAULT_VERIFICATION,
    rateLimiters = createDefaultZapRateLimiters(),
    corsOrigins,
    deletionRecords,
    deletionRecordBucket = null,
    clientIpConfig = { trustCloudflare: true },
  } = options;

  return new Elysia({ aot: false })
    .use(corsOrigins ? cors({ origin: corsOrigins, credentials: true }) : cors())
    .use(observabilityPlugin())
    .use(healthRoutes({ serviceName: SERVICE_NAME }))
    .get("/", () => ({ status: "ok", service: SERVICE_NAME }))
    .use(createChatsRoutes(dbLayer, verification, undefined, rateLimiters, clientIpConfig))
    .use(createInternalRoutes(dbLayer, verification, deletionRecords, rateLimiters, clientIpConfig))
    .use(createDeletionReplayRoutes(deletionRecordBucket, dbLayer));
}

export type App = ReturnType<typeof createApp>;
