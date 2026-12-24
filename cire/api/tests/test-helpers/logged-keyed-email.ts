import { EmailService, makeLogEmailLive } from "@shared/email";
import { Effect, Layer } from "effect";

/**
 * The transport of a tier with no `RESEND_API_KEY`, which renders each message
 * and logs it, given a keyed batch. The Log transport has none, and the guest
 * comms pipeline reads that as delivery off and composes nothing, so a test
 * that reads the messages themselves needs one.
 */
export function loggedKeyedEmail() {
  const { layer: logged, recorded } = makeLogEmailLive();
  const layer = Layer.effect(
    EmailService,
    Effect.map(EmailService, ({ send }) => ({
      send,
      sendKeyedBatch: (inputs) =>
        Effect.forEach(inputs, (input) => send(input)).pipe(
          Effect.as({ accepted: inputs.length, refused: 0, refusedIndexes: [] }),
        ),
    })),
  ).pipe(Layer.provide(logged));
  return { layer, recorded };
}
