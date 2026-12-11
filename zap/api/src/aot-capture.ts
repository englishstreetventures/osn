import type { D1Database, R2Bucket } from "@cloudflare/workers-types";

import { buildApp, type Env } from "./worker-app";

const CAPTURE_ORIGIN = "https://capture.invalid";

function captureEnv(): Env {
  return {
    DB: {} as D1Database,
    DELETION_RECORDS: {} as R2Bucket,
    ZAP_DELETION_REPLAY_SECRET: crypto.randomUUID().repeat(2),
    OSN_ARC_KID_SECRET: crypto.randomUUID().repeat(2),
    OSN_JWKS_URL: `${CAPTURE_ORIGIN}/.well-known/jwks.json`,
    OSN_ISSUER_URL: CAPTURE_ORIGIN,
    ZAP_CORS_ORIGIN: CAPTURE_ORIGIN,
    ZAP_ENV: __AOT_STAGE__,
  };
}

/**
 * The app the Elysia AOT build plugin captures. Built through the Worker's own
 * {@link buildApp} with throwaway values, so its routes and hooks have the
 * shape the deployed Worker builds. Undefined in every shipped bundle.
 */
export const app =
  typeof __AOT_CAPTURE__ !== "undefined" && __AOT_CAPTURE__ ? buildApp(captureEnv()) : undefined;
