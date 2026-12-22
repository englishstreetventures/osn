import type { RunAnswer, RunInput } from "@musubi/ai/contract";
import type { Env } from "@musubi/ai/env";
import { run } from "@musubi/ai/run";
import { runAi } from "@musubi/ai/runtime";

import type { StandIn } from "../../../src/outbound";
import { DEFAULTS, type D1Handle, type LocalAi } from "../../../src/runner";

let standIn: StandIn | undefined;
const outside = globalThis.fetch;

const toStandIn = async (...args: Parameters<typeof fetch>): Promise<Response> => {
  const request = new Request(...args);
  const anthropic = new URL(request.url).hostname === "api.anthropic.com";
  return standIn !== undefined && anthropic ? standIn.handle(request) : outside(...args);
};

/**
 * The product's own `run`, called in this process on `ai`'s database and
 * stand-in, so a test can read what Miniflare hides: its spans, and what each
 * statement reads.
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
  standIn = ai.provider;
  globalThis.fetch = Object.assign(toStandIn, { preconnect: outside.preconnect });
  try {
    return await runAi(run(env, input));
  } finally {
    globalThis.fetch = outside;
    standIn = undefined;
  }
}
