import { inspect } from "node:util";

import { Temporal } from "@shared/temporal";
import { Effect, Logger, References } from "effect";
import { describe, expect, it } from "vitest";

import { BILLING_METRICS, type PurchaseChange, type PurchaseStorage } from "../../src";
import { APP_ORIGIN, createHarness, DAY, HOUR, run, T0 } from "../support/billing";
import { counterDelta } from "../support/metrics";
import {
  buy,
  find,
  moveTo,
  paidPurchase,
  ref,
  sellingHarness,
  type Harness,
} from "../support/purchases";
import { recordStatements } from "../support/statements";

const LIMITS = { checkLimit: 10, resendLimit: 20 };
const MINUTE = 60_000;

const reconcile = (h: Harness, limits = LIMITS) => run(h.billing.reconcilePurchases(limits));

const reconcileLogged = async (h: Harness, limits = LIMITS) => {
  const entries: string[] = [];
  const layer = Logger.layer([
    Logger.make(({ message, fiber, logLevel }) => {
      entries.push(
        inspect([logLevel, message, fiber.getRef(References.CurrentLogAnnotations)], {
          depth: 8,
        }),
      );
    }),
  ]);
  const report = await Effect.runPromise(
    h.billing.reconcilePurchases(limits).pipe(Effect.provide(layer)),
  );
  return { report, logged: entries.join("\n") };
};

const change = (status: string, reference = "upg_1") => ({ consumer: "cire", reference, status });

const started = async (h: Harness, reference = "upg_1") => {
  await run(h.cire.purchase(buy({ reference })));
  return (await find(h, reference))!;
};

const refundCreates = (h: Harness) => h.stripe.callsTo("POST", "/v1/refunds");
const isRefundCreate = (call: { method: string; path: string }) =>
  call.method === "POST" && call.path === "/v1/refunds";
const stripeDown = () => Response.json({ error: { type: "api_error" } }, { status: 500 });

const failRefundCreates = (h: Harness) =>
  h.stripe.setIntercept((call) => (isRefundCreate(call) ? stripeDown() : undefined));

const loseFirstRefundAnswer = (h: Harness) => {
  let lost = false;
  h.stripe.setIntercept((call) => {
    if (lost || !isRefundCreate(call)) return undefined;
    lost = true;
    h.stripe.answer(call);
    return stripeDown();
  });
};

const refundingAfterFailedCreate = async (h: Harness, reference = "upg_1") => {
  const paid = await paidPurchase(h, reference);
  failRefundCreates(h);
  await run(h.cire.refundPurchase(ref(reference)));
  h.stripe.setIntercept(() => undefined);
  return paid;
};

const refundingWithLostAnswer = async (h: Harness, status?: string) => {
  const paid = await paidPurchase(h);
  if (status !== undefined) h.stripe.refundStatuses.push(status);
  loseFirstRefundAnswer(h);
  await run(h.cire.refundPurchase(ref()));
  h.stripe.setIntercept(() => undefined);
  return paid;
};

const resent = (h: Harness, from: number) =>
  h.changes
    .slice(from)
    .map((c) => c.reference)
    .toSorted();

describe("reconcilePurchases with no products", () => {
  it("touches no purchase storage and calls no Stripe", async () => {
    let purchaseCalls = 0;
    const h = await createHarness({
      wrap: (inner) => ({
        ...inner,
        purchases: new Proxy(inner.purchases!, {
          get(target, key, receiver) {
            purchaseCalls += 1;
            return Reflect.get(target, key, receiver);
          },
        }),
      }),
    });
    const report = await reconcile(h);
    expect(Object.values(report).every((n) => n === 0)).toBe(true);
    expect([purchaseCalls, h.stripe.calls.length]).toEqual([0, 0]);
  });
});

describe("reconcilePurchases re-sends", () => {
  it("exactly the unacknowledged paid, refunded, refund_failed and refunded_by_person purchases", async () => {
    const h = await sellingHarness();
    const paths = {
      upg_open: [],
      upg_expired: ["expired"],
      upg_paid: ["paid"],
      upg_acked: ["paid"],
      upg_completed: ["paid", "completed"],
      upg_refunding: ["paid", "refunding"],
      upg_refunded: ["paid", "refunding", "refunded"],
      upg_refund_failed: ["paid", "refunding", "refund_failed"],
      upg_person: ["paid", "refunded_by_person"],
    } as const;
    for (const [reference, path] of Object.entries(paths)) {
      await started(h, reference);
      await moveTo(h, reference, path);
    }
    await run(h.cire.acknowledgePurchase({ ...ref("upg_acked"), status: "paid" }));
    h.advance(15 * MINUTE);
    const report = await reconcile(h);
    expect(h.changes.toSorted((a, b) => a.reference.localeCompare(b.reference))).toEqual([
      change("paid", "upg_paid"),
      change("refunded_by_person", "upg_person"),
      change("refund_failed", "upg_refund_failed"),
      change("refunded", "upg_refunded"),
    ]);
    expect([report.resent, report.checked]).toEqual([4, 0]);
  });

  it("15 minutes apart for two hours after the status changed, 6 hours apart after, each boundary due", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    const sentAt = h.now().epochMilliseconds;
    const resendAt = async (ms: number) => {
      h.setNow(Temporal.Instant.fromEpochMilliseconds(sentAt + ms));
      return (await reconcile(h)).resent;
    };
    const counted = await counterDelta(BILLING_METRICS.purchaseResend, { status: "paid" });
    expect(await resendAt(15 * MINUTE - 1)).toBe(0);
    expect(await counted()).toBe(0);
    expect(await resendAt(15 * MINUTE)).toBe(1);
    expect(await counted()).toBe(1);
    expect(await resendAt(2 * HOUR + 15 * MINUTE)).toBe(0);
    expect(await resendAt(6 * HOUR + 15 * MINUTE - 1)).toBe(0);
    expect(await resendAt(6 * HOUR + 15 * MINUTE)).toBe(1);
  });

  it("at most resendLimit purchases, the oldest send first", async () => {
    const h = await sellingHarness();
    for (const reference of ["upg_1", "upg_2", "upg_3"]) {
      await paidPurchase(h, reference);
      h.advance(MINUTE);
    }
    h.advance(HOUR);
    const report = await reconcile(h, { checkLimit: 10, resendLimit: 2 });
    expect([report.resent, resent(h, 0)]).toEqual([2, ["upg_1", "upg_2"]]);
  });

  it("selects and stamps them in one storage call and one statement", async () => {
    let claims = 0;
    const h = await sellingHarness({
      wrap: (inner) => {
        const purchases = inner.purchases!;
        const counted: PurchaseStorage = {
          ...purchases,
          claimPurchasesToResend: (selection) => {
            claims += 1;
            return purchases.claimPurchasesToResend(selection);
          },
        };
        return { ...inner, purchases: counted };
      },
    });
    for (const reference of ["upg_1", "upg_2", "upg_3"]) await paidPurchase(h, reference);
    h.advance(HOUR);
    const statements = recordStatements(h.db);
    const report = await reconcile(h);
    expect([report.resent, claims, statements.length]).toEqual([3, 1, 2]);
  });

  it("logs and counts a purchase still unacknowledged 48 hours after its status changed", async () => {
    const h = await sellingHarness();
    const paid = await paidPurchase(h);
    const stuck = () => counterDelta(BILLING_METRICS.purchaseStuck, { status: "paid" });
    h.setNow(paid.statusChangedAt.add({ milliseconds: 48 * HOUR - 1 }));
    const earlyCount = await stuck();
    const early = await reconcileLogged(h);
    expect([early.report.resent, early.report.stuck, early.logged]).toEqual([1, 0, ""]);
    expect(await earlyCount()).toBe(0);
    h.setNow(paid.statusChangedAt.add({ milliseconds: 54 * HOUR }));
    const lateCount = await stuck();
    const late = await reconcileLogged(h);
    expect([late.report.resent, late.report.stuck]).toEqual([1, 1]);
    expect(await lateCount()).toBe(1);
    expect(late.logged).toContain(paid.id);
    expect(late.logged).toContain("Error");
  });

  it("counts a purchase stuck from exactly 48 hours after its status changed", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    h.advance(48 * HOUR);
    const report = await reconcile(h);
    expect([report.resent, report.stuck]).toEqual([1, 1]);
  });

  it("hands each consumer its own changes, one hook call a consumer", async () => {
    const batches: (readonly PurchaseChange[])[] = [];
    const h = await sellingHarness({
      hooks: {
        onAccess: () => Effect.void,
        onPurchaseChanges: (batch) => Effect.sync(() => void batches.push(batch)),
      },
    });
    for (const reference of ["upg_1", "upg_2"]) await paidPurchase(h, reference);
    await run(
      h.other.purchase({
        reference: "bdg_1",
        productId: "badge",
        successUrl: `${APP_ORIGIN}/done`,
        cancelUrl: `${APP_ORIGIN}/back`,
      }),
    );
    const badge = (await find(h, "bdg_1", "other"))!;
    await run(
      h.purchases.transitionPurchase({ id: badge.id, from: ["open"], to: "paid", now: h.now() }),
    );
    h.advance(15 * MINUTE);
    const report = await reconcile(h);
    expect(report.resent).toBe(3);
    expect(
      batches.map((batch) => batch.map((c) => `${c.consumer} ${c.reference}`)).toSorted(),
    ).toEqual([["cire upg_1", "cire upg_2"], ["other bdg_1"]]);
  });

  it("keeps the stamp and counts the purchase failed when the hook fails", async () => {
    const h = await sellingHarness({
      hooks: { onAccess: () => Effect.void, onPurchaseChanges: () => Effect.fail("queue down") },
    });
    await paidPurchase(h);
    h.advance(15 * MINUTE);
    const report = await reconcile(h);
    expect([report.resent, report.failed]).toEqual([0, 1]);
    expect((await find(h))!.lastNotifiedAt).toEqual(h.now());
    expect((await reconcile(h)).failed).toBe(0);
  });

  it("an acknowledged refund_failed again once it leaves and comes back", async () => {
    const h = await sellingHarness();
    await started(h);
    await moveTo(h, "upg_1", ["paid", "refunding", "refund_failed"]);
    await run(h.cire.acknowledgePurchase({ ...ref(), status: "refund_failed" }));
    h.advance(15 * MINUTE);
    expect((await reconcile(h)).resent).toBe(0);
    await moveTo(h, "upg_1", ["refunded", "refund_failed"]);
    h.advance(15 * MINUTE);
    expect([(await reconcile(h)).resent, h.changes]).toEqual([1, [change("refund_failed")]]);
  });
});

describe("reconcilePurchases checks an open purchase past its page's expiry", () => {
  it("expires it when the page expired or never existed, pays it when paid, and tells the consumer", async () => {
    const h = await sellingHarness();
    const expiring = await started(h, "upg_expired");
    const paying = await started(h, "upg_paid");
    h.stripe.setIntercept((call) =>
      call.method === "POST" && call.path === "/v1/checkout/sessions"
        ? Response.json({ error: { type: "api_error" } }, { status: 500 })
        : undefined,
    );
    await run(Effect.flip(h.cire.purchase(buy({ reference: "upg_none" }))));
    h.stripe.setIntercept(() => undefined);
    h.stripe.sessions.get(expiring.providerSessionId!)!.status = "expired";
    const session = h.stripe.pay(paying.providerSessionId!, { amountTax: 718 });
    h.setNow(expiring.expiresAt);
    const reads = h.stripe.callsTo("GET", /^\/v1\/checkout\/sessions\//).length;
    const report = await reconcile(h);
    expect([report.checked, report.expired, report.paid]).toEqual([3, 2, 1]);
    expect(h.stripe.callsTo("GET", /^\/v1\/checkout\/sessions\//).length - reads).toBe(2);
    expect(h.changes.toSorted((a, b) => a.reference.localeCompare(b.reference))).toEqual([
      change("expired", "upg_expired"),
      change("expired", "upg_none"),
      change("paid", "upg_paid"),
    ]);
    const paid = (await find(h, "upg_paid"))!;
    expect([
      paid.providerPaymentIntentId,
      paid.amountTotal,
      paid.amountTax,
      paid.nextCheckAt,
    ]).toEqual([session.payment_intent, 7900, 718, null]);
  });

  it("settles it as refunded_by_person when a person refunded the payment in full", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    h.stripe.personRefund(String(session.payment_intent));
    h.setNow(row.expiresAt);
    await reconcile(h);
    expect([(await find(h))!.status, h.changes]).toEqual([
      "refunded_by_person",
      [change("refunded_by_person")],
    ]);
  });

  type PageMaker = (h: Harness, row: { providerSessionId: string | null }) => void;
  const unsettledPages: readonly (readonly [string, PageMaker, boolean])[] = [
    [
      "complete but unpaid",
      (h, row) => {
        h.stripe.pay(row.providerSessionId!);
        h.stripe.sessions.get(row.providerSessionId!)!.payment_status = "unpaid";
      },
      true,
    ],
    [
      "complete for another purchase",
      (h, row) => {
        h.stripe.pay(row.providerSessionId!);
        h.stripe.sessions.get(row.providerSessionId!)!.metadata = {
          billing_purchase: "bpur_other",
        };
      },
      true,
    ],
    ["still open", () => undefined, false],
  ];

  it.each(unsettledPages)(
    "writes nothing but its next check, an hour on, when its page reads back %s",
    async (_, make, logs) => {
      const h = await sellingHarness();
      const row = await started(h);
      make(h, row);
      h.setNow(row.expiresAt);
      const { report, logged } = await reconcileLogged(h);
      const after = (await find(h))!;
      expect([after.status, after.nextCheckAt, h.changes]).toEqual([
        "open",
        row.expiresAt.add({ milliseconds: HOUR }),
        [],
      ]);
      expect(report).toMatchObject({ checked: 1, expired: 0, paid: 0, failed: 0 });
      expect(logged.includes(row.id)).toBe(logs);
    },
  );

  it.each(unsettledPages)(
    "stops checking it, logging once, a week after its page expired when its page reads back %s",
    async (_, make) => {
      const h = await sellingHarness();
      const row = await started(h);
      make(h, row);
      h.setNow(row.expiresAt.add({ milliseconds: 7 * DAY - 1 }));
      await reconcile(h);
      expect((await find(h))!.nextCheckAt).not.toBeNull();
      h.setNow(row.expiresAt.add({ milliseconds: 7 * DAY + HOUR }));
      const { logged } = await reconcileLogged(h);
      expect([(await find(h))!.status, (await find(h))!.nextCheckAt]).toEqual(["open", null]);
      expect(logged).toContain("no longer checked");
      expect(logged).toContain(row.id);
      const reads = h.stripe.calls.length;
      h.advance(DAY);
      expect((await reconcile(h)).checked).toBe(0);
      expect(h.stripe.calls.length).toBe(reads);
    },
  );

  it("stops checking it from exactly a week after its page expired", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    unsettledPages[0]![1](h, row);
    h.setNow(row.expiresAt.add({ milliseconds: 7 * DAY }));
    await reconcile(h);
    expect([(await find(h))!.status, (await find(h))!.nextCheckAt]).toEqual(["open", null]);
  });

  it("counts it failed and leaves it open when its page reads back with an unknown status", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    h.stripe.sessions.get(row.providerSessionId!)!.status = null;
    h.setNow(row.expiresAt);
    const report = await reconcile(h);
    expect([report.failed, report.expired, (await find(h))!.status, h.changes]).toEqual([
      1,
      0,
      "open",
      [],
    ]);
  });

  it("pushes its next check before the Stripe call, so a failing purchase waits an hour", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    h.setNow(row.expiresAt);
    let seenNextCheck: Temporal.Instant | null = null;
    h.stripe.setIntercept(async (call) => {
      if (call.method !== "GET" || !call.path.startsWith("/v1/checkout/sessions/"))
        return undefined;
      seenNextCheck = (await run(h.purchases.findPurchaseById(row.id)))!.nextCheckAt;
      return Response.json({ error: { type: "api_error" } }, { status: 502 });
    });
    const { report, logged } = await reconcileLogged(h);
    const pushed = row.expiresAt.add({ milliseconds: HOUR });
    expect([report.failed, seenNextCheck, (await find(h))!.status]).toEqual([1, pushed, "open"]);
    expect(logged).toContain(row.id);
    expect((await reconcile(h)).checked).toBe(0);
  });
});

describe("reconcilePurchases retries a refund", () => {
  it("creates it under the purchase's key when Stripe holds none, and settles it", async () => {
    const h = await sellingHarness();
    const paid = await refundingAfterFailedCreate(h);
    h.advance(HOUR);
    const report = await reconcile(h);
    expect([report.refundRetried, report.refunded]).toEqual([1, 1]);
    expect(refundCreates(h).map((c) => c.headers.get("idempotency-key"))).toEqual([
      `billing-refund-${paid.id}`,
      `billing-refund-${paid.id}`,
    ]);
    expect([(await find(h))!.status, h.changes]).toEqual(["refunded", [change("refunded")]]);
  });

  it("adopts a refund whose create answer was lost, with no second create", async () => {
    const h = await sellingHarness();
    await refundingWithLostAnswer(h);
    expect((await find(h))!.status).toBe("refunding");
    h.advance(HOUR);
    const report = await reconcile(h);
    expect([report.refundRetried, refundCreates(h).length]).toEqual([0, 1]);
    expect([(await find(h))!.status, h.changes]).toEqual(["refunded", [change("refunded")]]);
  });

  it("records an adopted refund that is still pending, counting the adoption once", async () => {
    const h = await sellingHarness();
    await refundingWithLostAnswer(h, "pending");
    const adopted = await counterDelta(BILLING_METRICS.refundOutcomes, { outcome: "adopted" });
    for (let visit = 0; visit < 2; visit += 1) {
      h.advance(HOUR);
      expect((await reconcile(h)).checked).toBe(1);
    }
    expect(await adopted()).toBe(1);
    const row = (await find(h))!;
    expect([row.status, row.providerRefundId, refundCreates(h).length]).toEqual([
      "refunding",
      h.stripe.refunds[0]!.id,
      1,
    ]);
  });

  it("settles as refunded_by_person with no create when a person refunded it all first", async () => {
    const h = await sellingHarness();
    const paid = await refundingAfterFailedCreate(h);
    h.stripe.personRefund(paid.providerPaymentIntentId!);
    h.advance(HOUR);
    await reconcile(h);
    expect([(await find(h))!.status, refundCreates(h).length, h.changes]).toEqual([
      "refunded_by_person",
      1,
      [change("refunded_by_person")],
    ]);
  });

  it("moves to refund_failed when the listing shows its own refund failed", async () => {
    const h = await sellingHarness();
    await refundingWithLostAnswer(h, "failed");
    h.advance(HOUR);
    const report = await reconcile(h);
    const row = (await find(h))!;
    expect([report.refundFailed, row.status, row.nextCheckAt, refundCreates(h).length]).toEqual([
      1,
      "refund_failed",
      null,
      1,
    ]);
    expect(h.changes).toEqual([change("refund_failed")]);
  });

  it("waits, with no create, while its own refund requires action", async () => {
    const h = await sellingHarness();
    await refundingWithLostAnswer(h, "requires_action");
    h.advance(HOUR);
    await reconcile(h);
    const row = (await find(h))!;
    expect([row.status, row.nextCheckAt, refundCreates(h).length, h.changes]).toEqual([
      "refunding",
      h.now().add({ milliseconds: HOUR }),
      1,
      [],
    ]);
  });

  it("settles a pending refund once it succeeds", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    h.stripe.refundStatuses.push("pending");
    await run(h.cire.refundPurchase(ref()));
    h.stripe.setRefundStatus(String(h.stripe.refunds[0]!.id), "succeeded");
    h.advance(HOUR);
    await reconcile(h);
    expect([(await find(h))!.status, refundCreates(h).length, h.changes]).toEqual([
      "refunded",
      1,
      [change("refunded")],
    ]);
  });
});

describe("reconcilePurchases gives up on a refund", () => {
  it("13 days after it was asked for, when Stripe holds no refund of its own", async () => {
    const h = await sellingHarness();
    await refundingAfterFailedCreate(h, "upg_1");
    h.advance(1);
    await refundingAfterFailedCreate(h, "upg_2");
    failRefundCreates(h);
    const first = (await find(h, "upg_1"))!;
    h.setNow(first.refundRequestedAt!.add({ milliseconds: 13 * DAY }));
    const gaveUp = await counterDelta(BILLING_METRICS.refundOutcomes, { outcome: "gave_up" });
    const { report, logged } = await reconcileLogged(h);
    expect(await gaveUp()).toBe(1);
    const [givenUp, retried] = [(await find(h, "upg_1"))!, (await find(h, "upg_2"))!];
    expect([givenUp.status, givenUp.nextCheckAt, retried.status]).toEqual([
      "refund_failed",
      null,
      "refunding",
    ]);
    expect([report.refundFailed, report.refundRetried]).toEqual([1, 1]);
    expect(h.changes).toEqual([change("refund_failed")]);
    expect(logged).toContain(first.id);
  });

  it("keeps watching its own refund still pending at 13 days", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    h.stripe.refundStatuses.push("pending");
    await run(h.cire.refundPurchase(ref()));
    const asked = (await find(h))!.refundRequestedAt!;
    h.setNow(asked.add({ milliseconds: 13 * DAY }));
    await reconcile(h);
    const row = (await find(h))!;
    expect([row.status, row.nextCheckAt, h.changes]).toEqual([
      "refund_failed",
      h.now().add({ milliseconds: HOUR }),
      [change("refund_failed")],
    ]);
  });

  it("moves to refunded when that watched refund later succeeds", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    h.stripe.refundStatuses.push("pending");
    await run(h.cire.refundPurchase(ref()));
    const asked = (await find(h))!.refundRequestedAt!;
    h.setNow(asked.add({ milliseconds: 13 * DAY }));
    await reconcile(h);
    h.stripe.setRefundStatus(String(h.stripe.refunds[0]!.id), "succeeded");
    h.advance(HOUR);
    const report = await reconcile(h);
    const row = (await find(h))!;
    expect([report.refunded, row.status, row.nextCheckAt]).toEqual([1, "refunded", null]);
    expect(h.changes).toEqual([change("refund_failed"), change("refunded")]);
  });

  it("stops watching it once that watched refund fails", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    h.stripe.refundStatuses.push("pending");
    await run(h.cire.refundPurchase(ref()));
    const asked = (await find(h))!.refundRequestedAt!;
    h.setNow(asked.add({ milliseconds: 13 * DAY }));
    await reconcile(h);
    await run(h.cire.acknowledgePurchase({ ...ref(), status: "refund_failed" }));
    h.stripe.setRefundStatus(String(h.stripe.refunds[0]!.id), "failed");
    h.advance(HOUR);
    await reconcile(h);
    const row = (await find(h))!;
    expect([row.status, row.nextCheckAt, h.changes]).toEqual([
      "refund_failed",
      null,
      [change("refund_failed")],
    ]);
    h.advance(HOUR);
    expect((await reconcile(h)).checked).toBe(0);
  });

  it("gives up on nothing when the refund succeeded between its read and its write", async () => {
    let racing = true;
    const h = await sellingHarness({
      wrap: (inner) => {
        const purchases = inner.purchases!;
        const succeeding: PurchaseStorage = {
          ...purchases,
          transitionPurchase: (input) => {
            if (input.to !== "refund_failed" || !racing) return purchases.transitionPurchase(input);
            racing = false;
            return purchases
              .transitionPurchase({ id: input.id, from: ["refunding"], to: "refunded", now: T0 })
              .pipe(Effect.andThen(purchases.transitionPurchase(input)));
          },
        };
        return { ...inner, purchases: succeeding };
      },
    });
    await refundingAfterFailedCreate(h);
    failRefundCreates(h);
    const asked = (await find(h))!.refundRequestedAt!;
    h.setNow(asked.add({ milliseconds: 13 * DAY }));
    const gaveUp = await counterDelta(BILLING_METRICS.refundOutcomes, { outcome: "gave_up" });
    const report = await reconcile(h);
    expect([report.refundFailed, await gaveUp(), (await find(h))!.status]).toEqual([
      0,
      0,
      "refunded",
    ]);
    expect(h.changes.filter((c) => c.status === "refund_failed")).toEqual([]);
  });

  it("stops watching it 30 days after the refund was asked for", async () => {
    const h = await sellingHarness();
    for (const reference of ["upg_1", "upg_2"]) {
      await paidPurchase(h, reference);
      h.stripe.refundStatuses.push("pending");
      await run(h.cire.refundPurchase(ref(reference)));
      h.advance(1);
    }
    const asked = (await find(h, "upg_1"))!.refundRequestedAt!;
    h.setNow(asked.add({ milliseconds: 13 * DAY + 1 }));
    await reconcile(h);
    for (const reference of ["upg_1", "upg_2"]) {
      await run(h.cire.acknowledgePurchase({ ...ref(reference), status: "refund_failed" }));
    }
    h.setNow(asked.add({ milliseconds: 30 * DAY }));
    const { logged } = await reconcileLogged(h);
    const [stopped, watched] = [(await find(h, "upg_1"))!, (await find(h, "upg_2"))!];
    expect([stopped.status, stopped.nextCheckAt, watched.status]).toEqual([
      "refund_failed",
      null,
      "refund_failed",
    ]);
    expect(watched.nextCheckAt).toEqual(h.now().add({ milliseconds: HOUR }));
    expect(logged).toContain(stopped.id);
    expect(logged).not.toContain(watched.id);
  });
});

describe("reconcilePurchases Stripe calls", () => {
  it("are at most three for a refund a person makes between the listing and the create", async () => {
    const h = await sellingHarness();
    const paid = await refundingAfterFailedCreate(h);
    let refunded = false;
    h.stripe.setIntercept((call) => {
      if (refunded || call.method !== "GET" || call.path !== "/v1/refunds") return undefined;
      refunded = true;
      const listing = h.stripe.answer(call);
      h.stripe.personRefund(paid.providerPaymentIntentId!);
      return listing;
    });
    h.advance(HOUR);
    const calls = h.stripe.calls.length;
    const report = await reconcile(h);
    expect(h.stripe.calls.slice(calls).map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /v1/refunds",
      "POST /v1/refunds",
      "GET /v1/refunds",
    ]);
    expect([report.refundedByPerson, (await find(h))!.status]).toEqual([1, "refunded_by_person"]);
  });
});

describe("reconcilePurchases statements", () => {
  it("run at most two per checked purchase plus one for each claim, with both limits full", async () => {
    const h = await sellingHarness();
    for (const reference of ["upg_1", "upg_2"]) {
      const paid = await refundingAfterFailedCreate(h, reference);
      h.stripe.personRefund(paid.providerPaymentIntentId!, { amount: 1000 });
    }
    for (const reference of ["upg_3", "upg_4"]) await paidPurchase(h, reference);
    h.advance(HOUR);
    const statements = recordStatements(h.db);
    const limits = { checkLimit: 2, resendLimit: 2 };
    const report = await reconcile(h, limits);
    expect([report.checked, report.refunded, report.resent]).toEqual([2, 2, 2]);
    expect(statements.length).toBe(2 + 2 * limits.checkLimit);
  });
});
