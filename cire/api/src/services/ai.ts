import { Data, Effect, Schema } from "effect";

import type { AiBinding, AiPaidBy, AiRunInput, AiWhoPaysInput } from "../lib/ai-worker";
import { askWorker, type WorkerCallFailure } from "../lib/ask-worker";
import { metricAiCall } from "../metrics";

/** How long a call may take: the Worker gives the model 25 seconds of it. */
export const AI_CALL_TIMEOUT_MS = 30_000;

const REFUSALS = [
  "no_payer",
  "limit_reached",
  "too_large",
  "rate_limited",
  "ai_off",
  "duplicate",
  "declined",
  "unavailable",
  "bad_request",
] as const;

/** Why the Musubi AI Worker did not do a call, in its own words. */
export type AiRefusal = (typeof REFUSALS)[number];

/**
 * A call that came to nothing. `unavailable` is also a Worker that is not
 * bound, threw, did not answer in time, or answered outside its contract. The
 * Worker may still charge a `run` that ended that way, so `callId` is the id it
 * was sent under, for its caller to look up and never to log. Null for
 * `whoPays`, which charges nothing.
 */
export class AiRefused extends Data.TaggedError("AiRefused")<{
  readonly reason: AiRefusal;
  readonly callId: string | null;
}> {}

const Refused = Schema.Struct({ ok: Schema.Literal(false), error: Schema.Literals(REFUSALS) });

const PaidBy = Schema.Literals(["included", "own", "shared"]) satisfies Schema.Codec<AiPaidBy>;

const RunAnswer = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), output: Schema.Unknown, paidBy: PaidBy }),
  Refused,
]);

const WhoPaysAnswer = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), paidBy: PaidBy }),
  Refused,
]);

/** The feature's output, who paid, and the id the Worker keeps the call under. */
export interface AiRan {
  readonly callId: string;
  readonly output: unknown;
  readonly paidBy: AiPaidBy;
}

type Answer<Ok> = (Ok & { readonly ok: true }) | (typeof Refused)["Type"];

const calling = <Ok, Raw>(
  method: "run" | "whoPays",
  callId: string | null,
  call: (() => Promise<Raw>) | null,
  answer: Schema.Codec<Answer<Ok>>,
  timeoutMs: number,
): Effect.Effect<Ok & { readonly ok: true }, AiRefused> => {
  const asked: Effect.Effect<Answer<Ok>, WorkerCallFailure | "not_bound"> = call === null
    ? Effect.fail("not_bound")
    : askWorker(call, answer, timeoutMs);
  return asked.pipe(
    Effect.catch((reason) =>
      Effect.logError("Musubi AI call failed", { method, reason }).pipe(
        Effect.as({ ok: false, error: "unavailable" } as const),
      ),
    ),
    Effect.tap((answered) => {
      const outcome = answered.ok ? "ok" : answered.error;
      metricAiCall(method, outcome);
      return Effect.annotateCurrentSpan({ outcome });
    }),
    Effect.flatMap((answered) =>
      answered.ok
        ? Effect.succeed(answered)
        : Effect.fail(new AiRefused({ reason: answered.error, callId })),
    ),
  );
};

/**
 * cire-api's calls to the Musubi AI Worker: `run` runs one feature under a new
 * call id, and `whoPays` says who would pay for the feature's largest input
 * before anyone runs it. Each fails with an
 * {@link AiRefused}, never with the text of an error, which may name a person.
 * A call that got no answer it could read also logs one error with a fixed
 * reason and no id.
 */
export const createAiClient = (
  binding: Pick<AiBinding, "run" | "whoPays"> | null,
  timeoutMs: number = AI_CALL_TIMEOUT_MS,
) => ({
  run: (input: Omit<AiRunInput, "callId">): Effect.Effect<AiRan, AiRefused> =>
    Effect.suspend(() => {
      const callId = crypto.randomUUID();
      return calling(
        "run",
        callId,
        binding && (() => binding.run({ ...input, callId })),
        RunAnswer,
        timeoutMs,
      ).pipe(Effect.map(({ output, paidBy }) => ({ callId, output, paidBy })));
    }).pipe(Effect.withSpan("cire.ai.run", { attributes: { feature: input.feature } })),
  whoPays: (input: AiWhoPaysInput): Effect.Effect<{ readonly paidBy: AiPaidBy }, AiRefused> =>
    calling(
      "whoPays",
      null,
      binding && (() => binding.whoPays(input)),
      WhoPaysAnswer,
      timeoutMs,
    ).pipe(
      Effect.map(({ paidBy }) => ({ paidBy })),
      Effect.withSpan("cire.ai.who_pays", { attributes: { feature: input.feature } }),
    ),
});
