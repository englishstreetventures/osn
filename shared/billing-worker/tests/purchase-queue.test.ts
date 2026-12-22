import {
  BillingStorageError,
  type PurchaseChange,
  type PurchaseReconcileReport,
} from "@shared/billing";
import { Temporal } from "@shared/temporal";
import { Effect, Logger } from "effect";
import { describe, expect, it } from "vitest";

import { billingPurchases } from "../src/db/schema";
import {
  handleQueueBatch,
  PURCHASE_LIMITS,
  purchaseChangesHook,
  type PurchaseMessage,
  type PurchaseRunBilling,
} from "../src/purchase-queue";
import { harness } from "./support/harness";
import { fakeQueue, messageBatch } from "./support/queues";
import { recordStatements } from "./support/statements";

const HOUR_MS = 60 * 60 * 1000;

const change = (reference: string, status: PurchaseChange["status"] = "paid"): PurchaseChange => ({
  consumer: "cire",
  reference,
  status,
});

describe("T5: the purchase hook", () => {
  it("sends each change as its reference and status alone, in one batch", async () => {
    const queue = fakeQueue<PurchaseMessage>();
    await Effect.runPromise(
      purchaseChangesHook(queue.binding)([change("upg_1"), change("upg_2", "refunded")]),
    );
    expect(queue.batches).toEqual([
      [
        { reference: "upg_1", status: "paid" },
        { reference: "upg_2", status: "refunded" },
      ],
    ]);
  });

  it("splits more than 100 changes into batches of at most 100", async () => {
    const queue = fakeQueue<PurchaseMessage>();
    const changes = Array.from({ length: 250 }, (_, i) => change(`upg_${i}`));
    await Effect.runPromise(purchaseChangesHook(queue.binding)(changes));
    expect(queue.batches.map((batch) => batch.length)).toEqual([100, 100, 50]);
    expect(queue.batches.flat().map((body) => body.reference)).toEqual(
      changes.map((c) => c.reference),
    );
  });

  it("fails when the queue refuses the send, so billing leaves the change for the re-send", async () => {
    const queue = fakeQueue<PurchaseMessage>();
    queue.fail();
    const outcome = await Effect.runPromise(
      Effect.result(purchaseChangesHook(queue.binding)([change("upg_1")])),
    );
    expect(outcome._tag).toBe("Failure");
  });
});

const REPORT: PurchaseReconcileReport = {
  checked: 0,
  expired: 0,
  paid: 0,
  refunded: 0,
  refundFailed: 0,
  refundedByPerson: 0,
  refundRetried: 0,
  resent: 0,
  stuck: 0,
  failed: 0,
};

function recordingBilling(outcome: "ok" | "fail" | "die" = "ok") {
  const calls: unknown[] = [];
  const billing: PurchaseRunBilling = {
    reconcilePurchases: (input) =>
      Effect.sync(() => calls.push(input)).pipe(
        Effect.andThen(
          outcome === "ok"
            ? Effect.succeed(REPORT)
            : outcome === "fail"
              ? Effect.fail(new BillingStorageError({ operation: "claim", message: "scripted" }))
              : Effect.die(new Error("scripted defect")),
        ),
      ),
  };
  return { billing, calls };
}

const logged = () => {
  const entries: { readonly level: string; readonly message: string }[] = [];
  const layer = Logger.layer([
    Logger.make(({ logLevel, message }) => {
      entries.push({
        level: logLevel,
        message: String(Array.isArray(message) ? message[0] : message),
      });
    }),
  ]);
  return { entries, layer };
};

describe("T7: a batch from a queue the Worker consumes", () => {
  it("with ticks runs the purchases run once, with its limits, and acks every message", async () => {
    const { billing, calls } = recordingBilling();
    const { batch, acked } = messageBatch("billing-tick-dev", [
      { kind: "tick", at: 1 },
      { kind: "tick", at: 2 },
      { kind: "tick", at: 3 },
    ]);
    await Effect.runPromise(handleQueueBatch(billing, batch));
    expect(calls).toEqual([{ checkLimit: 12, resendLimit: 20 }]);
    expect(PURCHASE_LIMITS).toEqual({ check: 12, resend: 20 });
    expect(acked).toEqual({ all: 1, each: 0, retried: 0 });
  });

  it.each(["fail", "die"] as const)(
    "acks every message when the run %ss, so a retry spends no queue read",
    async (outcome) => {
      const { billing, calls } = recordingBilling(outcome);
      const { batch, acked } = messageBatch("billing-tick-dev", [{ kind: "tick", at: 1 }]);
      await expect(Effect.runPromise(handleQueueBatch(billing, batch))).resolves.toBeUndefined();
      expect(calls).toHaveLength(1);
      expect(acked).toEqual({ all: 1, each: 0, retried: 0 });
    },
  );

  it("with no tick runs nothing, acks every message and logs at error", async () => {
    const { billing, calls } = recordingBilling();
    const { entries, layer } = logged();
    const { batch, acked } = messageBatch("billing-events-cire-dev", [
      { reference: "upg_1", status: "paid" },
      { kind: "tock" },
    ]);
    await Effect.runPromise(handleQueueBatch(billing, batch).pipe(Effect.provide(layer)));
    expect(calls).toEqual([]);
    expect(acked).toEqual({ all: 1, each: 0, retried: 0 });
    expect(entries).toEqual([
      { level: "Error", message: "billing_api: a queue batch held no tick" },
    ]);
  });

  it("on a Worker missing its configuration acks every message and runs nothing", async () => {
    const { batch, acked } = messageBatch("billing-tick-dev", [{ kind: "tick", at: 1 }]);
    await Effect.runPromise(handleQueueBatch(null, batch));
    expect(acked).toEqual({ all: 1, each: 0, retried: 0 });
  });
});

describe("T8: one purchases run at its limits", () => {
  async function filled() {
    const h = await harness({ selling: true });
    const now = Temporal.Now.instant();
    const base = {
      consumer: "cire",
      productId: "wedding_gold",
      currency: "AUD",
      amountTotal: 7900,
      amountTax: 718,
      priceId: "price_wedding_gold",
      returnHash: "0000000000000000",
      automaticTax: true,
      expiresAt: now.subtract({ milliseconds: 2 * 24 * HOUR_MS }),
      createdAt: now.subtract({ milliseconds: 3 * 24 * HOUR_MS }),
    } as const;
    for (let i = 0; i <= PURCHASE_LIMITS.check; i += 1) {
      const id = `bpur_refund_${i}`;
      await h.db.insert(billingPurchases).values({
        ...base,
        id,
        reference: `upg_refund_${i}`,
        providerSessionId: `cs_refund_${i}`,
        providerPaymentIntentId: `pi_refund_${i}`,
        status: "refunding",
        acknowledgedStatus: "paid",
        statusChangedAt: now.subtract({ milliseconds: 2 * HOUR_MS }),
        refundRequestedAt: now.subtract({ milliseconds: 2 * HOUR_MS }),
        nextCheckAt: now.add({ milliseconds: i * 60_000 - HOUR_MS }),
      });
      h.stripe.addPaymentIntent(`pi_refund_${i}`, id, 7900);
      h.stripe.personRefund(`pi_refund_${i}`, 100);
    }
    for (let i = 0; i <= PURCHASE_LIMITS.resend; i += 1) {
      await h.db.insert(billingPurchases).values({
        ...base,
        id: `bpur_waiting_${i}`,
        reference: `upg_waiting_${i}`,
        providerSessionId: `cs_waiting_${i}`,
        providerPaymentIntentId: `pi_waiting_${i}`,
        status: "paid",
        statusChangedAt: now.subtract({ milliseconds: 24 * HOUR_MS }),
        lastNotifiedAt: now.add({ milliseconds: i * 60_000 - 7 * HOUR_MS }),
      });
    }
    h.stripe.setIntercept((call) => {
      if (call.method !== "POST" || call.path !== "/v1/refunds") return undefined;
      h.stripe.answer(call);
      return Response.json(
        { error: { code: "charge_already_refunded", message: "scripted" } },
        { status: 400 },
      );
    });
    return h;
  }

  it("stays inside 50 D1 queries and 50 external subrequests, with every send counted apart", async () => {
    const h = await filled();
    const statements = recordStatements(h.db);
    const { batch, acked } = messageBatch("billing-tick-dev", [
      { kind: "tick", at: Temporal.Now.instant().epochMilliseconds },
    ]);
    await Effect.runPromise(handleQueueBatch(h.billing, batch));
    const run = [...statements];

    const rows = await h.db.select().from(billingPurchases);
    expect(rows.filter((row) => row.status === "refunded")).toHaveLength(PURCHASE_LIMITS.check);
    expect(run).toHaveLength(1 + 2 * PURCHASE_LIMITS.check + 1);
    expect(run.length).toBeLessThanOrEqual(50);
    expect(h.stripe.calls).toHaveLength(3 * PURCHASE_LIMITS.check);
    expect(h.stripe.calls.length).toBeLessThanOrEqual(50);
    expect(h.events.batches).toHaveLength(PURCHASE_LIMITS.check + 1);
    expect(h.events.batches.at(-1)).toHaveLength(PURCHASE_LIMITS.resend);
    expect(acked.all).toBe(1);
  });
});
