import { Duration, Effect, Schema } from "effect";

/** Why a call to a bound Worker gave no answer to read. */
export type WorkerCallFailure = "threw" | "timed_out" | "answer_outside_contract";

/** The Worker's refusal: `error` is its own code, a fixed word that is safe to log. */
export const WorkerRefused = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.String.check(Schema.isPattern(/^[a-z_]{1,40}$/)),
});

/** What a method with nothing to report answers. */
export const WorkerDone = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true) }),
  WorkerRefused,
]);

/**
 * Makes one call to another Worker over its service binding and decodes what
 * comes back, which no type holds to at run time. Fails with a fixed word, and
 * never with the text the Worker threw, which may name a person.
 */
export const askWorker = <Answer, Raw>(
  call: () => Promise<Raw>,
  answer: Schema.Codec<Answer>,
  timeoutMs: number,
): Effect.Effect<Answer, WorkerCallFailure> =>
  Effect.tryPromise({ try: call, catch: () => "threw" as const }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(timeoutMs),
      orElse: () => Effect.fail("timed_out" as const),
    }),
    Effect.flatMap((raw) =>
      Schema.decodeUnknownEffect(answer)(raw).pipe(
        Effect.mapError(() => "answer_outside_contract" as const),
      ),
    ),
  );
