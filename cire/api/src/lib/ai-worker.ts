import { Duration, Effect, Schema } from "effect";

/** Whose loans for one wedding end. */
export interface AiEndLoansInput {
  readonly group: string;
  readonly profile: string;
}

/** What `CireAi` answers each call that has nothing to report, untyped at run time like every RPC answer. */
export type AiAnswer = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** The Musubi AI Worker's `CireAi`, as cire-api calls it over the binding. */
export interface AiBinding {
  endLoans(input: AiEndLoansInput): Promise<AiAnswer>;
  forgetGroup(input: { readonly group: string }): Promise<AiAnswer>;
}

/** How this tier reaches the Musubi AI Worker, and whether it should. */
export interface AiConfig {
  readonly binding: AiBinding | null;
  /** {@link aiExpected}. */
  readonly expected: boolean;
}

/** No Worker, and none expected. */
export const NO_AI: AiConfig = { binding: null, expected: false };

/**
 * Whether this tier runs the Musubi AI Worker: it is bound, or `AI_EXPECTED`
 * says it should be. A seat or a wedding that goes is queued for the Worker
 * only where this holds. The variable keeps the rows coming when a deploy
 * drops the binding by mistake; a tier with neither, as production is, queues
 * nothing.
 */
export const aiExpected = (env: {
  readonly AI?: unknown;
  readonly AI_EXPECTED?: string | undefined;
}): boolean => (env.AI !== undefined && env.AI !== null) || env.AI_EXPECTED === "true";

/** Why a call to the Musubi AI Worker gave no answer to read. */
export type AiCallFailure = "threw" | "timed_out" | "answer_outside_contract";

const AiRefused = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.String.check(Schema.isPattern(/^[a-z_]{1,40}$/)),
});

/** What a method with nothing to report answers: `error` is the Worker's own code, a fixed word that is safe to log. */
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
