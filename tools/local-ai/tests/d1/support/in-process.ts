import type { RunAnswer, RunInput } from "@musubi/ai/contract";
import type { Env } from "@musubi/ai/env";
import { run } from "@musubi/ai/run";
import { runAi } from "@musubi/ai/runtime";

import type { StandIn } from "../../../src/outbound";
import { DEFAULTS, type D1Handle, type LocalAi } from "../../../src/runner";

const outside = globalThis.fetch;

const LOOPBACK: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);

const heldTo =
  (standIn: StandIn) =>
  async (...args: Parameters<typeof fetch>): Promise<Response> => {
    const [target] = args;
    const { hostname } = new URL(target instanceof Request ? target.url : String(target));
    return LOOPBACK.has(hostname) ? outside(...args) : standIn.handle(new Request(...args));
  };

/**
 * The product's own `run`, called in this process on `ai`'s database and
 * stand-in, so a test can read what Miniflare hides: its spans, and what each
 * statement reads. Only Miniflare's own loopback addresses are reached; every
 * other request goes to the stand-in, which refuses all but Anthropic's.
 */
export async function runHere(
  ai: LocalAi,
  input: RunInput,
  database: D1Handle = ai.db,
): Promise<RunAnswer> {
  const env: Env = {
    ...DEFAULTS,
    DB: database as unknown as Env["DB"],
    RL_AI_PROFILE_20_60: { limit: () => Promise.resolve({ success: true }) },
  };
  globalThis.fetch = Object.assign(heldTo(ai.provider), { preconnect: outside.preconnect });
  try {
    return await runAi(run(env, input));
  } finally {
    globalThis.fetch = outside;
  }
}
