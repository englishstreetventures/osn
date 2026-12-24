import { Duration, Effect, Schema } from "effect";

/** Whose loan to which wedding ends, and which purged weddings are forgotten: at most 200 of each, and one in all. */
export interface AiEndAccessInput {
  readonly loans: readonly { readonly group: string; readonly profile: string }[];
  readonly groups: readonly string[];
}

/** What `CireAi` answers each call that has nothing to report, untyped at run time like every RPC answer. */
export type AiAnswer = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** Whose AI a call spends: the wedding's own, the person's, or a loan to the wedding. */
export type AiPaidBy = "included" | "own" | "shared";

/** Whether a feature may run, and for whom. `asked` is false for a suggestion nobody requested. */
export interface AiWhoPaysInput {
  readonly profile: string;
  readonly group: string;
  readonly feature: string;
  readonly asked: boolean;
}

/** One call of a feature, under an id that makes a second send a duplicate. */
export interface AiRunInput extends AiWhoPaysInput {
  readonly callId: string;
  readonly input: unknown;
}

type AiRefusal = { readonly ok: false; readonly error: string };

/** What `run` answers, untyped at run time like every RPC answer. */
export type AiRunAnswer =
  | { readonly ok: true; readonly output: unknown; readonly paidBy: string }
  | AiRefusal;

/** What `whoPays` answers, untyped at run time too. */
export type AiWhoPaysAnswer = { readonly ok: true; readonly paidBy: string } | AiRefusal;

/** The Musubi AI Worker's `CireAi`, as cire-api calls it over the binding. */
export interface AiBinding {
  run(input: AiRunInput): Promise<AiRunAnswer>;
  whoPays(input: AiWhoPaysInput): Promise<AiWhoPaysAnswer>;
  endAccess(input: AiEndAccessInput): Promise<AiAnswer>;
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
