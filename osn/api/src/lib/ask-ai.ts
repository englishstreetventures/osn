import { Duration, Effect, Schema } from "effect";

/** Why a call to the Musubi AI Worker gave no answer to read. */
export type AiCallFailure = "threw" | "timed_out" | "answer_outside_contract";

/** The Worker's refusal: `error` is its own code, a fixed word that is safe to log. */
export const AiRefused = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.String.check(Schema.isPattern(/^[a-z_]{1,40}$/)),
});

/** What a method with nothing to report answers. */
export const AiDone = Schema.Union([Schema.Struct({ ok: Schema.Literal(true) }), AiRefused]);

/**
 * Makes one call to the Musubi AI Worker over its service binding and decodes
 * what comes back, which no type holds to at run time. Fails with a fixed
 * word, and never with the text the Worker threw, which may name a person.
 */
export const askAi = <Answer, Raw>(
  call: () => Promise<Raw>,
  answer: Schema.Codec<Answer>,
  timeoutMs: number,
): Effect.Effect<Answer, AiCallFailure> =>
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
