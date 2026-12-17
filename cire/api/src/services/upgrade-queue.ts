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

/** What a purchase change asks of whoever delivered it: take it off, or deliver it again later. */
export type ChangeAnswer = "ack" | "retry";

/**
 * Settles the purchase one change names, whoever delivered it: the queue, or
 * the local billing Worker over HTTP. `id` names the delivery in the log. A
 * change with no readable reference is logged, counted and answered `ack`,
 * since no later try could read it either.
 */
export const settleChange = (
  settler: PurchaseSettler,
  body: unknown,
  id: string,
): Effect.Effect<ChangeAnswer, never, DbService> =>
  Effect.gen(function* () {
    const reference = referenceOf(body);
    if (reference === null) {
      yield* Effect.logError("a purchase change could not be read", { messageId: id });
      metricUpgradeQueueMessage("malformed");
      return "ack" as const;
    }
    const { answer } = yield* settler.settle(reference);
    metricUpgradeQueueMessage(answer === "done" ? "settled" : "retried");
    return answer === "done" ? ("ack" as const) : ("retry" as const);
  }).pipe(Effect.withSpan("cire.upgrade.queue.settle"));

const settleMessage = (
  settler: PurchaseSettler,
  message: Message<unknown>,
): Effect.Effect<void, never, DbService> =>
  settleChange(settler, message.body, message.id).pipe(
    Effect.map((answer) => (answer === "ack" ? message.ack() : message.retry())),
  );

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
