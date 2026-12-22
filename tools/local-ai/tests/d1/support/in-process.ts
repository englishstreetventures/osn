import type { RunAnswer, RunInput } from "@musubi/ai/contract";
import type { Env } from "@musubi/ai/env";
import { run } from "@musubi/ai/run";
import { runAi } from "@musubi/ai/runtime";
import type { Effect } from "effect";

import type { StandIn } from "../../../src/outbound";
import { DEFAULTS, type D1Handle, type LocalAi } from "../../../src/runner";
import "./metrics";

const outside = globalThis.fetch;

const LOOPBACK: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);

let standIn: StandIn | undefined;

const toStandIn = async (...args: Parameters<typeof fetch>): Promise<Response> => {
  const [target] = args;
  const { hostname } = new URL(target instanceof Request ? target.url : String(target));
  if (LOOPBACK.has(hostname)) return outside(...args);
  if (standIn === undefined) throw new Error(`a request to ${hostname} while no case was running`);
  return standIn.handle(new Request(...args));
};

const standInFetch = Object.assign(toStandIn, { preconnect: outside.preconnect });

/** Runs a part of the product on its own runtime in this process, every request but Miniflare's going to `ai`'s stand-in. */
export async function effectHere<Answer>(
  ai: LocalAi,
  effect: Effect.Effect<Answer>,
): Promise<Answer> {
  standIn = ai.provider;
  globalThis.fetch = standInFetch;
  try {
    return await runAi(effect);
  } finally {
    globalThis.fetch = outside;
    standIn = undefined;
  }
}

/**
 * The product's own `run`, called in this process on `ai`'s database and
 * stand-in, so a test can read what Miniflare hides: its spans, and what each
 * statement reads. Only Miniflare's own loopback addresses are reached; every
 * other request goes to the stand-in, which refuses all but Anthropic's. The
 * `fetch` is the same one in every case, so a client that keeps the one it was
 * built with still reaches the stand-in of the case that is running.
 * `bindings` replace the Worker's own.
 */
export async function runHere(
  ai: LocalAi,
  input: RunInput,
  database: D1Handle = ai.db,
  bindings: Partial<Env> = {},
): Promise<RunAnswer> {
  const env: Env = {
    ...DEFAULTS,
    DB: database as unknown as Env["DB"],
    RL_AI_PROFILE_20_60: { limit: () => Promise.resolve({ success: true }) },
    ...bindings,
  };
  return effectHere(ai, run(env, input));
}
