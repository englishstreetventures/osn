import { Effect } from "effect";

import { UNAVAILABLE, type RunAnswer, type RunInput } from "./contract";
import type { Env } from "./env";

/** Runs one call of a feature: finds its payer, holds the money, calls the model and charges the cost. */
export const run = (_env: Env, _input: RunInput): Effect.Effect<RunAnswer> =>
  Effect.succeed(UNAVAILABLE);
