import { Effect } from "effect";

import { WorkerDone, askWorker } from "../lib/ask-worker";
import type { AiAccountBinding } from "./ai-account";

const TIDY_TIMEOUT_MS = 10_000;

/**
 * Asks the Musubi AI Worker, which has no cron, to expire its open calls and
 * clear its old ids. A throw, a refusal and no answer within ten seconds are
 * each logged as an error, by a fixed reason or the Worker's own error code
 * and never by the text it threw. Never fails.
 */
export const tidyAi = (ai: Pick<AiAccountBinding, "tidy">): Effect.Effect<void> =>
  askWorker(() => ai.tidy(), WorkerDone, TIDY_TIMEOUT_MS).pipe(
    Effect.flatMap((answer) => (answer.ok ? Effect.void : Effect.fail<string>(answer.error))),
    Effect.catch((reason) => Effect.logError("scheduled Musubi AI tidy failed", { reason })),
    Effect.withSpan("musubi_ai.tidy.request"),
  );
