import { memoryDeletionRecordStore } from "@shared/db-utils/deletion-records";

import { createAccountErasureRoutes as createAccountErasureRoutesRaw } from "../../src/routes/account-erasure";
import { createArcJwksRoutes as createArcJwksRoutesRaw } from "../../src/routes/arc-jwks";
import {
  createAuthRoutes as createAuthRoutesRaw,
  type AuthRateLimiters,
} from "../../src/routes/auth";
import { createProfileRoutes as createProfileRoutesRaw } from "../../src/routes/profile";

const DEFAULT_TEST_XFF = "127.0.0.1";

function withDefaultXff<App extends { handle: (request: Request) => unknown }>(app: App): App {
  const originalHandle = app.handle.bind(app);
  Object.defineProperty(app, "handle", {
    configurable: true,
    value: (request: Request) => {
      if (!request.headers.has("x-forwarded-for")) {
        const patched = new Request(request, { headers: new Headers(request.headers) });
        patched.headers.set("x-forwarded-for", DEFAULT_TEST_XFF);
        return originalHandle(patched);
      }
      return originalHandle(request);
    },
  });
  return app;
}

/** `createAuthRoutes` with XFF-trusting client-IP config + default-XFF patch. */
export function createAuthRoutes(...args: Parameters<typeof createAuthRoutesRaw>) {
  const [
    authConfig,
    dbLayer,
    loggerLayer,
    rateLimiters,
    cookieConfig,
    clientIpConfig,
    runtime,
    ...rest
  ] = args;
  return withDefaultXff(
    createAuthRoutesRaw(
      authConfig,
      dbLayer,
      loggerLayer,
      rateLimiters,
      cookieConfig,
      clientIpConfig ?? { trustedProxyCount: 1 },
      runtime,
      ...rest,
    ),
  );
}

type ProfileRoutesArgs = Parameters<typeof createProfileRoutesRaw>;

/** `createProfileRoutes` where no Musubi Worker is expected, with XFF-trusting client-IP config + default-XFF patch. */
export function createProfileRoutes(
  authConfig: ProfileRoutesArgs[0],
  dbLayer?: ProfileRoutesArgs[2],
  loggerLayer?: ProfileRoutesArgs[3],
  rateLimiters?: ProfileRoutesArgs[4],
  clientIpConfig?: ProfileRoutesArgs[5],
  runtime?: ProfileRoutesArgs[6],
) {
  return withDefaultXff(
    createProfileRoutesRaw(
      authConfig,
      { aiExpected: false, supportExpected: false },
      dbLayer,
      loggerLayer,
      rateLimiters,
      clientIpConfig ?? { trustedProxyCount: 1 },
      runtime,
    ),
  );
}

/** `createArcJwksRoutes` with XFF-trusting client-IP config + default-XFF patch. */
export function createArcJwksRoutes(...args: Parameters<typeof createArcJwksRoutesRaw>) {
  const [dbLayer, loggerLayer, runtime, limiters, clientIpConfig, appHosts, kidSecrets] = args;
  return withDefaultXff(
    createArcJwksRoutesRaw(
      dbLayer,
      loggerLayer,
      runtime,
      limiters,
      clientIpConfig ?? { trustedProxyCount: 1 },
      appHosts,
      kidSecrets,
    ),
  );
}

/**
 * `createAccountErasureRoutes` recording each deletion and cancel in memory
 * unless the test gives a store: the route refuses every deletion without one.
 */
export function createAccountErasureRoutes(
  ...args: Parameters<typeof createAccountErasureRoutesRaw>
) {
  const [
    authConfig,
    dbLayer,
    loggerLayer,
    rateLimiters,
    cookieConfig,
    clientIpConfig,
    runtime,
    deletionApps,
    cireOrganiserRevoke,
    deletionRecords,
  ] = args;
  return createAccountErasureRoutesRaw(
    authConfig,
    dbLayer,
    loggerLayer,
    rateLimiters,
    cookieConfig,
    clientIpConfig,
    runtime,
    deletionApps,
    cireOrganiserRevoke,
    deletionRecords ?? memoryDeletionRecordStore(),
  );
}

export type { AuthRateLimiters };
