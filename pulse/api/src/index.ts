import type { D1Database, ExecutionContext } from "@cloudflare/workers-types";
import { Effect, ManagedRuntime } from "effect";
import { Compiled } from "elysia";

import "./aot-capture";
import { SERVICE_NAME, type App } from "./app";
import { registerNewLeaveAppKey } from "./lib/outbound-arc";
import { makeArcKeyKeeper, type LogRuntime } from "./lib/worker-arc-keys";
import { registerNewGraphKey } from "./services/graphBridge";
import { buildApp, loggerLayerFor, type Env } from "./worker-app";

export type { App, Env };
export { createApp } from "./app";

let cached: { app: App; dbBinding: D1Database; logs: LogRuntime } | undefined;

const keepArcKeysRegistered = makeArcKeyKeeper([
  { name: "graph", register: registerNewGraphKey },
  { name: "leave-app", register: registerNewLeaveAppKey },
]);

const misconfigured = (detail: string): Response =>
  new Response(JSON.stringify({ error: `Worker misconfigured: ${detail}` }), {
    status: 503,
    headers: { "Content-Type": "application/json" },
  });

let keptAppWarned = false;

function warnOfKeptApp(logs: LogRuntime): void {
  if (keptAppWarned) return;
  keptAppWarned = true;
  void logs
    .runPromise(
      Effect.logWarning("pulse-api kept its precompiled app across a changed binding", {
        binding: "DB",
      }).pipe(Effect.annotateLogs({ service: SERVICE_NAME })),
    )
    .catch(() => undefined);
}

function build(env: Env, dbBinding: D1Database): NonNullable<typeof cached> {
  const logs = ManagedRuntime.make(loggerLayerFor(env));
  return { dbBinding, logs, app: buildApp(env, logs) };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!env.DB) return misconfigured("missing DB");

    if (!cached) {
      cached = build(env, env.DB);
    } else if (cached.dbBinding !== env.DB) {
      if (Compiled.hasProgram(cached.app["~programId"])) warnOfKeptApp(cached.logs);
      else cached = build(env, env.DB);
    }

    await keepArcKeysRegistered(cached.logs, (work) => ctx.waitUntil(work));

    return cached.app.fetch(request);
  },
};
