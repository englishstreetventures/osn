import { Effect } from "effect";

import type { DbService } from "../db";
import { metricUpgradeQueueMessage } from "../metrics";
import type { PurchaseSettler } from "./upgrade-settle";

const REFERENCE = /^[\w-]{1,128}$/;

const referenceOf = (body: unknown): string | null => {
  const reference =
    typeof body === "object" && body !== null && "reference" in body ? body.reference : null;
  return typeof reference === "string" && REFERENCE.test(reference) ? reference : null;
};

const settleMessage = (
  settler: PurchaseSettler,
  message: Message<unknown>,
): Effect.Effect<void, never, DbService> =>
  Effect.gen(function* () {
    const reference = referenceOf(message.body);
    if (reference === null) {
      yield* Effect.logError("a purchase change could not be read", { messageId: message.id });
      metricUpgradeQueueMessage("malformed");
      message.ack();
      return;
    }
    const answer = yield* settler.settle(reference);
    metricUpgradeQueueMessage(answer === "done" ? "settled" : "retried");
    if (answer === "done") message.ack();
    else message.retry();
  }).pipe(Effect.withSpan("cire.upgrade.queue.settle"));

/**
 * Settles one batch of the billing Worker's purchase changes, one message at
 * a time. A message says only which purchase changed: the settle reads where
 * it stands now, so messages may come twice or out of order. Each is acked
 * once settled, or handed back to the queue when another try may finish it;
 * one nobody can read is logged and acked.
 */
export const settlePurchaseChanges = (
  settler: PurchaseSettler,
  batch: MessageBatch<unknown>,
): Effect.Effect<void, never, DbService> =>
  Effect.forEach(batch.messages, (message) => settleMessage(settler, message), { discard: true });
