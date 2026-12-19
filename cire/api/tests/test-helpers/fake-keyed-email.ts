import {
  EmailError,
  EmailService,
  type KeyedBatchResult,
  type SendEmailInput,
} from "@shared/email";
import { Effect, Layer } from "effect";

/** What the fake answers one keyed batch: a result, a refusal, a defect, or no answer ever. */
export type KeyedAnswer = KeyedBatchResult | EmailError | "hang" | "die";

/** One keyed batch the fake was handed. */
export interface KeyedCall {
  readonly inputs: readonly SendEmailInput[];
  readonly idempotencyKey: string;
}

/** The answer that accepts every address of a batch. */
export const acceptAll = (inputs: readonly SendEmailInput[]): KeyedAnswer => ({
  accepted: inputs.length,
  refused: 0,
  refusedIndexes: [],
});

/**
 * An `EmailService` with Resend's keyed batch, for the guest comms tests. It
 * records every call and answers each as `answer` says (by call number,
 * from 0); by default it accepts every address. An answer that is a promise
 * holds the batch in flight until it settles, for a test that does something
 * while the provider is being asked. `send` is never expected.
 */
export function fakeKeyedEmail(
  answer: (
    call: number,
    inputs: readonly SendEmailInput[],
  ) => KeyedAnswer | Promise<KeyedAnswer> = (_, inputs) => acceptAll(inputs),
) {
  const calls: KeyedCall[] = [];
  const give = (answered: KeyedAnswer) => {
    if (answered === "hang") return Effect.never;
    if (answered === "die") return Effect.die(new Error("the transport broke"));
    if (answered instanceof EmailError) return Effect.fail(answered);
    return Effect.succeed(answered);
  };
  const layer = Layer.succeed(EmailService, {
    send: () => Effect.die(new Error("guest comms sent one message outside a keyed batch")),
    sendKeyedBatch: (inputs, { idempotencyKey }) => {
      calls.push({ inputs, idempotencyKey });
      const answered = answer(calls.length - 1, inputs);
      return answered instanceof Promise
        ? Effect.promise(() => answered).pipe(Effect.flatMap(give))
        : give(answered);
    },
  });
  return { calls, layer };
}

/** An `EmailService` with no keyed batch, as the Log and Noop transports are. */
export function unkeyedEmail() {
  const sent: SendEmailInput[] = [];
  const layer = Layer.succeed(EmailService, {
    send: (input: SendEmailInput) => Effect.sync(() => void sent.push(input)),
  });
  return { sent, layer };
}
