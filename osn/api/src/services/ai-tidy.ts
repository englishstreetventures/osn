import { Duration, Effect, Schema } from "effect";

import type { AiAccountBinding } from "../worker-app";

const TIDY_TIMEOUT_MS = 10_000;

const TidyAnswer = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true) }),
  Schema.Struct({
    ok: Schema.Literal(false),
    error: Schema.String.check(Schema.isPattern(/^[a-z_]{1,40}$/)),
  }),
]);

/**
 * Asks the Musubi AI Worker, which has no cron, to expire its open calls and
 * clear its old ids. A throw, a refusal and no answer within ten seconds are
 * each logged as an error, by a fixed reason or the Worker's own error code
 * and never by the text it threw. Never fails.
 */
export const tidyAi = (ai: Pick<AiAccountBinding, "tidy">): Effect.Effect<void> =>
  Effect.tryPromise({ try: () => ai.tidy(), catch: () => "threw" }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(TIDY_TIMEOUT_MS),
      orElse: () => Effect.fail("timed_out"),
    }),
    Effect.flatMap((raw) =>
      Schema.decodeUnknownEffect(TidyAnswer)(raw).pipe(
        Effect.mapError(() => "answer_outside_contract"),
      ),
    ),
    Effect.flatMap((answer) => (answer.ok ? Effect.void : Effect.fail(answer.error))),
    Effect.catch((reason) => Effect.logError("scheduled Musubi AI tidy failed", { reason })),
    Effect.withSpan("musubi_ai.tidy.request"),
  );
