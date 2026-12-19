import { Layer, ManagedRuntime } from "effect";

import { buildApp, type Env } from "./worker-app";

function captureEnv(): Env {
  const secrets = Object.fromEntries(
    __AOT_SECRETS__.map((name) => [name, crypto.randomUUID().repeat(2)]),
  );
  return {
    ...__AOT_VARS__,
    ...secrets,
    ...Object.fromEntries(__AOT_BINDINGS__.map((name) => [name, {}])),
  } as Env;
}

/**
 * The app the Elysia AOT build plugin captures. Built through the Worker's own
 * {@link buildApp} with throwaway values, so its routes and hooks have the
 * shape the deployed Worker builds. Undefined in every shipped bundle.
 */
export const app =
  typeof __AOT_CAPTURE__ !== "undefined" && __AOT_CAPTURE__
    ? buildApp(captureEnv(), ManagedRuntime.make(Layer.empty))
    : undefined;
