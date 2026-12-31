import { DbLive } from "@pulse/db/service";
import { initObservability, makeLoggerLayer, PrettyLoggerLive } from "@shared/observability";
import type { ClientIpOptions } from "@shared/rate-limit";
import { Effect } from "effect";

import { createApp, SERVICE_NAME, type AppOptions } from "./app";
import { assertCorsOriginsConfigured, resolveCorsOrigins } from "./lib/cors-config";
import { buildPulseOidcConfig } from "./lib/oidc";
import { registerLeaveAppKeyWithOsnApi } from "./lib/outbound-arc";
import { makeMemoryRateLimiters } from "./lib/rate-limit";
import * as accountErasure from "./services/accountErasure";
import { startKeyRotation } from "./services/graphBridge";

const { config: observabilityConfig, layer: observabilityLayer } = initObservability({
  serviceName: SERVICE_NAME,
});

const nonLocal = process.env.OSN_ENV && process.env.OSN_ENV !== "local";

const jwksUrl = process.env.OSN_JWKS_URL ?? "http://localhost:4000/.well-known/jwks.json";
if (nonLocal && jwksUrl.startsWith("http://")) {
  throw new Error("OSN_JWKS_URL must use HTTPS in non-local environments");
}

const issuerUrl = process.env.OSN_ISSUER_URL ?? "http://localhost:4000";
if (nonLocal && issuerUrl.startsWith("http://")) {
  throw new Error("OSN_ISSUER_URL must use HTTPS in non-local environments");
}

const rateLimiters = makeMemoryRateLimiters();

function parseTrustedProxyCount(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return 0;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(
      `PULSE_TRUSTED_PROXY_COUNT must be a non-negative integer (got ${JSON.stringify(raw)})`,
    );
  }
  return n;
}
const trustedProxyCount = parseTrustedProxyCount(process.env.PULSE_TRUSTED_PROXY_COUNT);
const trustedProxyCountUnconfigured = process.env.PULSE_TRUSTED_PROXY_COUNT === undefined;
const clientIpConfig: Omit<ClientIpOptions, "socketIp"> = { trustedProxyCount };

const corsOrigins = resolveCorsOrigins(process.env, !!nonLocal);
assertCorsOriginsConfigured(corsOrigins, !!nonLocal);

const oidc = buildPulseOidcConfig(
  {
    OSN_ISSUER_URL: process.env.OSN_ISSUER_URL,
    OSN_JWKS_URL: process.env.OSN_JWKS_URL,
    PULSE_API_ORIGIN: process.env.PULSE_API_ORIGIN,
    OSN_OIDC_CLIENT_ID: process.env.OSN_OIDC_CLIENT_ID,
    OSN_OIDC_CLIENT_SECRET: process.env.OSN_OIDC_CLIENT_SECRET,
  },
  corsOrigins,
);
if (nonLocal && !oidc) {
  void Effect.runPromise(
    Effect.logError(
      "pulse-api: OIDC sign-in disabled — set OSN_ISSUER_URL, OSN_JWKS_URL, PULSE_API_ORIGIN, OSN_OIDC_CLIENT_ID and OSN_OIDC_CLIENT_SECRET to enable it",
    ).pipe(Effect.provide(PrettyLoggerLive), Effect.provide(observabilityLayer)),
  ).catch(() => undefined);
}

const appOptions: AppOptions = {
  verification: { jwksUrl, issuer: issuerUrl },
  rateLimiters,
  clientIpConfig,
  corsOrigins,
  oidc,
  secureCookies: !!nonLocal,
};
if (process.env.PULSE_LOGIN_URL) appOptions.loginFallbackUrl = process.env.PULSE_LOGIN_URL;

const app = createApp(appOptions);

const port = process.env.PORT || 3001;

if (nonLocal && trustedProxyCountUnconfigured) {
  void Effect.runPromise(
    Effect.logWarning(
      "PULSE_TRUSTED_PROXY_COUNT is unset — per-IP rate limiting will key off the socket peer (direct mode). If @pulse/api sits behind a reverse proxy / load balancer, set PULSE_TRUSTED_PROXY_COUNT to the number of trusted hops so x-forwarded-for is honoured spoof-safely.",
    ).pipe(Effect.provide(PrettyLoggerLive), Effect.provide(observabilityLayer)),
  ).catch(() => undefined);
}

const hostname = process.env.PULSE_LOCAL_HOSTNAME || undefined;

// WARNING: Bun closes a connection idle for ten seconds by default, and a client that reuses one as it closes gets ECONNRESET; 255 is the longest it allows.
app.listen({ hostname, port, reusePort: false, idleTimeout: 255 });

void startKeyRotation()
  .then((status) => {
    if (status === "registered") return;
    const warning =
      status === "skipped-secret-unset"
        ? "pulse-api: ARC key registration skipped — INTERNAL_SERVICE_SECRET is unset. " +
          "S2S calls to osn/api will fail until you set INTERNAL_SERVICE_SECRET in pulse/api/.env " +
          "(matching the value in osn/api/.env)."
        : "pulse-api: osn/api is not reachable yet — retrying ARC key registration in the background. " +
          "This is expected when pulse-api starts before osn/api (e.g. under `bun run dev:pulse`).";
    return Effect.runPromise(
      Effect.logWarning(warning).pipe(
        Effect.annotateLogs({ service: SERVICE_NAME }),
        Effect.provide(PrettyLoggerLive),
        Effect.provide(observabilityLayer),
      ),
    ).catch(() => undefined);
  })
  .catch((err: unknown) => {
    void Effect.runPromise(
      Effect.logError("pulse-api: failed to start ARC key rotation", err).pipe(
        Effect.annotateLogs({ service: SERVICE_NAME }),
        Effect.provide(PrettyLoggerLive),
        Effect.provide(observabilityLayer),
      ),
    )
      .catch(() => {})
      .finally(() => process.exit(1));
  });

void Effect.runPromise(
  Effect.logInfo("pulse-api listening (local / bun:sqlite)").pipe(
    Effect.annotateLogs({ port: String(port), service: SERVICE_NAME }),
    Effect.provide(PrettyLoggerLive),
    Effect.provide(observabilityLayer),
  ),
);

void registerLeaveAppKeyWithOsnApi(makeLoggerLayer(observabilityConfig)).catch((err: unknown) => {
  void Effect.runPromise(
    Effect.logError("pulse-api: failed to register the leave-app ARC key", err).pipe(
      Effect.annotateLogs({ service: SERVICE_NAME }),
      Effect.provide(PrettyLoggerLive),
      Effect.provide(observabilityLayer),
    ),
  ).catch(() => undefined);
});

const SWEEPER_INTERVAL_MS =
  Number(process.env.PULSE_DELETION_SWEEPER_INTERVAL_MS) || 6 * 60 * 60 * 1_000;
let sweeping = false;
const runSweep = (): void => {
  if (sweeping) return;
  sweeping = true;
  void Effect.runPromise(
    accountErasure.runLeaveSweeps().pipe(Effect.provide(DbLive)) as Effect.Effect<
      unknown,
      never,
      never
    >,
  )
    .catch(() => undefined)
    .finally(() => {
      sweeping = false;
    });
};
setInterval(runSweep, SWEEPER_INTERVAL_MS).unref?.();
