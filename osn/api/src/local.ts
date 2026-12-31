import { readFileSync } from "node:fs";

import { DbLive } from "@osn/db/service";
import { r2DeletionRecordStore } from "@shared/db-utils/deletion-records";
import { memoryDeletionRecordBucket } from "@shared/db-utils/deletion-replay";
import { initObservability, PrettyLoggerLive } from "@shared/observability";
import { Effect, Layer, ManagedRuntime } from "effect";

import { createApp, type App } from "./app";
import { buildAppDeps, type BuiltDeps, SERVICE_NAME } from "./build-deps";
import { createInMemoryCoordination } from "./lib/coordination/memory";
import { selectEmailLayer } from "./lib/email-layer";
import { localAiBinding } from "./lib/local-ai";
import { localBillingBinding } from "./lib/local-billing";
import { keepSentClientAddress, type RequestAddress } from "./lib/local-client-address";
import { localSupportBinding } from "./lib/local-support";
import { DELETION_SWEEP_DEFAULT_MAX_JOBS, deletionSweepMaxJobs } from "./services/account-erasure";
import { frontendOrigin } from "./services/auth/helpers";
import { runLocalSweeps } from "./services/sweeps";

export { SERVICE_NAME };
export const port = Number(process.env.PORT) || 4000;

/**
 * Bun composition root: read every `process.env`-driven input, initialise the
 * FULL observability layer (OTel SDK) + the in-memory coordination stores + the
 * email transport, then hand them to the shared {@link buildAppDeps} (which is
 * runtime-agnostic and shared with the Workers `index.ts` entry). The Effect
 * layer graph is built ONCE inside `buildAppDeps` into a shared `ManagedRuntime`
 * (CLAUDE.md > Effect runtime).
 */
export async function buildAppDeps_Bun(): Promise<
  BuiltDeps & { observabilityLayer: Layer.Layer<never> }
> {
  const { layer: observabilityLayer } = initObservability({ serviceName: SERVICE_NAME });

  const env: Readonly<Record<string, string | undefined>> =
    process.argv.includes("--devloop") && process.env.OSN_ENV === undefined
      ? { ...process.env, OSN_ENV: "local" }
      : process.env;

  const emailLayer = selectEmailLayer(env, observabilityLayer);
  const bucket = memoryDeletionRecordBucket();

  const built = await buildAppDeps(env, {
    coordination: () => createInMemoryCoordination(),
    dbAndEmailLayer: Layer.merge(DbLive, emailLayer),
    observabilityLayer,
    includeObservabilityPlugin: true,
    deletionRecords: r2DeletionRecordStore(bucket),
    deletionRecordBucket: bucket,
    billing: localBillingBinding(env),
    ai: localAiBinding(env),
    support: localSupportBinding(env),
    aiOperatorSecret: env.OSN_AI_OPERATOR_SECRET ?? null,
  });
  const noticesFile = env.OSN_CHANGE_NOTICES_FILE;
  if (noticesFile && !built.envNonLocal) {
    built.deps.changeNotices = JSON.parse(readFileSync(noticesFile, "utf8"));
  }
  return { ...built, observabilityLayer };
}

/**
 * Bun-only startup side effects: bind the port, warn about ephemeral keys, and
 * start the account-erasure sweeper. Kept
 * out of `app.ts` (the pure factory) and out of the Workers path entirely (the
 * Workers entry moves the sweeper to a cron `scheduled` handler).
 */
export function startBunServer(
  app: App,
  built: Pick<
    BuiltDeps,
    "deps" | "jwtEphemeral" | "envNonLocal" | "trustedProxyCountUnconfigured"
  > & {
    observabilityLayer: Layer.Layer<never>;
  },
): void {
  const { observabilityLayer, jwtEphemeral, envNonLocal, trustedProxyCountUnconfigured } = built;

  const hostname = process.env.OSN_LOCAL_HOSTNAME || undefined;
  // WARNING: Bun closes a connection idle for ten seconds by default, and a client that reuses one as it closes gets ECONNRESET; 255 is the longest it allows.
  app.listen({ hostname, port, reusePort: false, idleTimeout: 255 });
  const keepSentAddress = process.env.OSN_E2E_CLIENT_ADDRESS === "1" && !envNonLocal;
  if (keepSentAddress && app.server) {
    const server = app.server;
    const socketPeer = server.requestIP.bind(server);
    const peer = (request: Request): RequestAddress => socketPeer(request);
    server.requestIP = keepSentClientAddress(peer);
  }
  void Effect.runPromise(
    Effect.gen(function* () {
      if (jwtEphemeral) {
        yield* Effect.logWarning(
          "Using ephemeral JWT key pair — tokens will be invalidated on restart. Set OSN_JWT_PRIVATE_KEY and OSN_JWT_PUBLIC_KEY for persistent keys.",
        );
      }
      if (envNonLocal && trustedProxyCountUnconfigured) {
        yield* Effect.logWarning(
          "TRUSTED_PROXY_COUNT is unset — rate limiting will key off the socket peer (direct mode). If @osn/api sits behind a reverse proxy / load balancer, set TRUSTED_PROXY_COUNT to the number of trusted hops so x-forwarded-for is honoured spoof-safely.",
        );
      }
      if (keepSentAddress) {
        yield* Effect.logWarning(
          "OSN_E2E_CLIENT_ADDRESS=1: rate limits key on a sent cf-connecting-ip. For the E2E stack only.",
        );
      }
      yield* Effect.logInfo("osn-app listening");
    }).pipe(
      Effect.annotateLogs({ port: String(port), service: SERVICE_NAME }),
      Effect.provide(PrettyLoggerLive),
      Effect.provide(observabilityLayer),
    ),
  );

  const SWEEPER_INTERVAL_MS =
    Number(process.env.OSN_DELETION_SWEEPER_INTERVAL_MS) || 6 * 60 * 60 * 1_000;
  const maxJobs = deletionSweepMaxJobs(process.env.OSN_DELETION_FANOUT_MAX_JOBS);
  const notices = {
    appUrl: frontendOrigin(built.deps.authConfig),
    instanceName: built.deps.authConfig.instanceName,
  };
  const sweepRuntime =
    built.deps.appRuntime ?? ManagedRuntime.make(Layer.merge(DbLive, observabilityLayer));
  let sweeping = false;
  const runSweep = (): void => {
    if (sweeping) return;
    sweeping = true;
    void sweepRuntime
      .runPromise(
        runLocalSweeps(
          built.deps.deletionApps,
          maxJobs === "invalid" ? DELETION_SWEEP_DEFAULT_MAX_JOBS : maxJobs,
          notices,
          built.deps.organisationBilling,
          { binding: built.deps.ai, expected: built.deps.aiExpected },
          { binding: built.deps.support, expected: built.deps.supportExpected },
        ),
      )
      .catch(() => undefined)
      .finally(() => {
        sweeping = false;
      });
  };
  setInterval(runSweep, SWEEPER_INTERVAL_MS).unref?.();
}

const built = await buildAppDeps_Bun();
export const app = createApp(built.deps);
export type { App };

if (process.env.NODE_ENV !== "test") {
  startBunServer(app, {
    deps: built.deps,
    observabilityLayer: built.observabilityLayer,
    jwtEphemeral: built.jwtEphemeral,
    envNonLocal: built.envNonLocal,
    trustedProxyCountUnconfigured: built.trustedProxyCountUnconfigured,
  });
}
