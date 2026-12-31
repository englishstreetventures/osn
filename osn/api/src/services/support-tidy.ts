import { Effect } from "effect";

import { WorkerDone, askWorker } from "../lib/ask-worker";

type SupportAnswer = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** What osn-api asks of the Musubi support Worker's `MusubiSupport`, over the `SUPPORT` service binding. */
export interface SupportBinding {
  /** Reads the Worker's database once. */
  health(): Promise<SupportAnswer>;
  /** Deletes what the Worker has kept past its time, and sends the emails that wait. */
  tidy(): Promise<SupportAnswer>;
}

const TIDY_TIMEOUT_MS = 10_000;

/**
 * Asks the Musubi support Worker, which has no cron, for its scheduled work. A
 * throw, a refusal and no answer within ten seconds are each logged as an
 * error, by a fixed reason or the Worker's own error code and never by the text
 * it threw. Never fails.
 */
export const tidySupport = (support: Pick<SupportBinding, "tidy">): Effect.Effect<void> =>
  askWorker(() => support.tidy(), WorkerDone, TIDY_TIMEOUT_MS).pipe(
    Effect.flatMap((answer) => (answer.ok ? Effect.void : Effect.fail<string>(answer.error))),
    Effect.catch((reason) => Effect.logError("scheduled Musubi support tidy failed", { reason })),
    Effect.withSpan("musubi_support.tidy.request"),
  );
