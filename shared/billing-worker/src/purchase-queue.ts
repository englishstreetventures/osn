import type { Billing, PurchaseChange, PurchaseStatus } from "@shared/billing";
import { Data, Effect } from "effect";

import { step } from "./cron";

/** One purchase change as the consumer's queue carries it: no consumer, amount, URL or Stripe id. */
export interface PurchaseMessage {
  readonly reference: string;
  readonly status: PurchaseStatus;
}

/** What the cron drops on `BILLING_TICK` to start a purchases run; `at` is the cron's scheduled time, epoch milliseconds. */
export interface TickMessage {
  readonly kind: "tick";
  readonly at: number;
}

/**
 * What one purchases run checks and sends again. Each checked purchase costs
 * at most 2 D1 statements, 3 Stripe calls and 1 queue send, so the run stays
 * inside its own invocation's 50 queries and 50 subrequests.
 */
export const PURCHASE_LIMITS = { check: 12, resend: 20 } as const;

/**
 * The package's purchase gaps, each a minute short of a multiple of the
 * cron's 15 minutes, so a purchase falls due by the tick after its gap even
 * when that run starts a little earlier past its schedule than the last.
 */
export const PURCHASE_TUNING = {
  resendEarlyGapMs: 14 * 60_000,
  openCheckRetryMs: 59 * 60_000,
  refundRetryMs: 59 * 60_000,
  resendLateGapMs: 359 * 60_000,
} as const;

const SEND_BATCH_MAX = 100;

/** A queue refused a send, or could not be reached. */
export class QueueSendFailed extends Data.TaggedError("QueueSendFailed")<{
  readonly queue: "events" | "tick";
}> {}

export type PurchaseRunBilling = Pick<Billing<string, string>, "reconcilePurchases">;

/**
 * The `onPurchaseChanges` hook: sends each change to the consumer's queue as
 * its reference and status alone, at most 100 to a batch. A refused send
 * fails the hook, and billing leaves the change for the cron's re-send.
 */
export const purchaseChangesHook =
  (events: Pick<Queue<PurchaseMessage>, "sendBatch">) =>
  (changes: readonly PurchaseChange[]): Effect.Effect<void, QueueSendFailed> =>
    Effect.forEach(
      Array.from({ length: Math.ceil(changes.length / SEND_BATCH_MAX) }, (_, index) =>
        changes.slice(index * SEND_BATCH_MAX, (index + 1) * SEND_BATCH_MAX),
      ),
      (chunk) =>
        Effect.tryPromise({
          try: () =>
            events.sendBatch(
              chunk.map((change) => ({
                body: { reference: change.reference, status: change.status },
              })),
            ),
          catch: () => new QueueSendFailed({ queue: "events" }),
        }),
      { discard: true },
    );

/** Drops the message that starts a purchases run on `BILLING_TICK`. */
export const sendTick = (
  tick: Pick<Queue<TickMessage>, "send">,
  scheduledTime: number,
): Effect.Effect<void, QueueSendFailed> =>
  Effect.tryPromise({
    try: () => tick.send({ kind: "tick", at: scheduledTime }),
    catch: () => new QueueSendFailed({ queue: "tick" }),
  }).pipe(Effect.asVoid);

const isTick = (body: unknown): boolean =>
  typeof body === "object" && body !== null && (body as { kind?: unknown }).kind === "tick";

/**
 * One batch from a queue the Worker consumes. A batch holding a tick runs
 * the purchases run once, whatever else it holds; one holding none is logged
 * at error. Every message is acked whatever happens, so a failed run costs no
 * queue read: the next tick runs it again.
 */
export const handleQueueBatch = (
  billing: PurchaseRunBilling | null,
  batch: MessageBatch<unknown>,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (!batch.messages.some((message) => isTick(message.body))) {
      yield* Effect.logError("billing_api: a queue batch held no tick").pipe(
        Effect.annotateLogs({ queue: batch.queue, size: batch.messages.length }),
      );
      return;
    }
    if (billing === null) return;
    yield* step(
      "purchases",
      billing.reconcilePurchases({
        checkLimit: PURCHASE_LIMITS.check,
        resendLimit: PURCHASE_LIMITS.resend,
      }),
    );
  }).pipe(Effect.ensuring(Effect.sync(() => batch.ackAll())), Effect.withSpan("billing_api.queue"));
