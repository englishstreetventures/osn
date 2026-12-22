import { inspect } from "node:util";

import { Effect, Logger, References } from "effect";
import { describe, expect, it } from "vitest";

import { BILLING_METRICS, type PurchaseStorage } from "../../src";
import { createHarness, HOUR, run, T0 } from "../support/billing";
import { chargeJson, signedEvent } from "../support/fake-stripe";
import { counterDelta } from "../support/metrics";
import {
  buy,
  find,
  moveTo,
  paidPurchase,
  ref,
  sellingHarness,
  sessionOf,
  type Harness,
} from "../support/purchases";
import { recordStatements } from "../support/statements";

type Json = Record<string, unknown>;

const deliver = async (h: Harness, event: Parameters<typeof signedEvent>[0]) =>
  run(h.billing.handleWebhook(await signedEvent(event, h.now())));

const capturing = () => {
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
  return { entries, layer };
};

const deliverLogged = async (h: Harness, event: Parameters<typeof signedEvent>[0]) => {
  const logs = capturing();
  const result = await Effect.runPromise(
    h.billing.handleWebhook(await signedEvent(event, h.now())).pipe(Effect.provide(logs.layer)),
  );
  return { result, logged: logs.entries.join("\n") };
};

const started = async (h: Harness, reference = "upg_1") => {
  await run(h.cire.purchase(buy({ reference })));
  return (await find(h, reference))!;
};

const completion = (id: string, session: Json) => ({
  id,
  type: "checkout.session.completed",
  object: session,
});

const expiry = (id: string, session: Json) => ({
  id,
  type: "checkout.session.expired",
  object: { ...session, status: "expired", url: null },
});

const chargeRefunded = (id: string, paymentIntentId: string) => ({
  id,
  type: "charge.refunded",
  object: chargeJson(paymentIntentId),
});

const refundFailed = (id: string, refund: Json) => ({ id, type: "refund.failed", object: refund });

const neverClaimed = (h: Harness, eventId: string) =>
  run(
    h.storage.claimEvent({
      eventId,
      type: "any",
      now: h.now(),
      leaseUntil: h.now().add({ milliseconds: 60_000 }),
    }),
  );

const change = (status: string, reference = "upg_1") => ({ consumer: "cire", reference, status });

const resendable = (h: Harness) =>
  run(
    h.purchases.claimPurchasesToResend({
      now: h.now().add({ milliseconds: HOUR }),
      limit: 10,
      earlyWindowMs: 2 * HOUR,
      earlyGapMs: HOUR / 4,
      lateGapMs: 6 * HOUR,
    }),
  );

describe("purchase events with no products", () => {
  const unsoldEvents = (session: Json) => [
    { id: "evt_1", type: "charge.refunded", object: { id: "ch_1" } },
    chargeRefunded("evt_2", "pi_1"),
    refundFailed("evt_3", { id: "re_1", payment_intent: "pi_1", status: "failed" }),
    completion("evt_4", session),
    expiry("evt_5", session),
    { id: "evt_6", type: "customer.created", object: { id: "cus_1" } },
  ];

  it("acknowledge every purchase event their table holds no purchase for unclaimed, with one indexed read each and no Stripe call", async () => {
    const reads: string[] = [];
    const h = await createHarness({
      wrap: (inner) => ({
        ...inner,
        purchases: new Proxy(inner.purchases!, {
          get(target, key, receiver) {
            reads.push(String(key));
            return Reflect.get(target, key, receiver);
          },
        }),
      }),
    });
    const session = { id: "cs_9", object: "checkout.session", mode: "payment", status: "complete" };
    const events = unsoldEvents(session);
    for (const event of events) {
      const result = await deliver(h, event);
      expect([event.type, result.status, result.body.outcome]).toEqual([
        event.type,
        200,
        "ignored",
      ]);
    }
    expect(h.stripe.calls).toEqual([]);
    expect(reads).toEqual([
      "findPurchaseByPaymentIntent",
      "findPurchaseByPaymentIntent",
      "findPurchaseBySession",
      "findPurchaseBySession",
    ]);
    for (const event of events) expect(await neverClaimed(h, event.id)).toBe("claimed");
  });

  it("acknowledge every purchase event unclaimed over a storage with no purchase table", async () => {
    const h = await createHarness({ wrap: (inner) => ({ ...inner, purchases: undefined }) });
    const session = { id: "cs_9", object: "checkout.session", mode: "payment", status: "complete" };
    const events = unsoldEvents(session);
    for (const event of events) {
      const result = await deliver(h, event);
      expect([event.type, result.status, result.body.outcome]).toEqual([
        event.type,
        200,
        "ignored",
      ]);
    }
    expect(h.stripe.calls).toEqual([]);
    for (const event of events) expect(await neverClaimed(h, event.id)).toBe("claimed");
  });

  it("refuse a purchase event for a purchase the table holds, unclaimed and with no Stripe call, so Stripe delivers it again once products are back", async () => {
    const h = await sellingHarness();
    const row = await paidPurchase(h);
    const unsold = h.rebuild([]);
    const session = await sessionOf(h);
    const intent = String(session.payment_intent);
    const stripeCalls = h.stripe.calls.length;
    const events = [
      chargeRefunded("evt_refunded", intent),
      refundFailed("evt_failed", { id: "re_1", payment_intent: intent, status: "failed" }),
      completion("evt_completed", session),
      expiry("evt_expired", session),
    ];
    for (const event of events) {
      const result = await run(unsold.handleWebhook(await signedEvent(event, h.now())));
      expect([event.type, result.status, result.body.outcome]).toEqual([
        event.type,
        500,
        "selling_off",
      ]);
    }
    expect(h.stripe.calls).toHaveLength(stripeCalls);
    expect(await find(h)).toEqual(row);
    for (const event of events) expect(await neverClaimed(h, event.id)).toBe("claimed");
  });
});

describe("a completed payment page", () => {
  it("moves its purchase to paid with the payment's amounts, and tells the consumer", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!, { amountTax: 718 });
    const transitions = await counterDelta(BILLING_METRICS.purchaseTransitions, {
      from: "open",
      to: "paid",
      trigger: "webhook",
    });
    const result = await deliver(h, completion("evt_1", session));
    expect([result.status, result.body.outcome]).toEqual([200, "processed"]);
    expect(await transitions()).toBe(1);
    const paid = (await find(h))!;
    expect([
      paid.status,
      paid.providerPaymentIntentId,
      paid.amountTotal,
      paid.amountTax,
      paid.amountRefundedByPerson,
      paid.nextCheckAt,
    ]).toEqual(["paid", session.payment_intent, 7900, 718, 0, null]);
    expect(h.changes).toEqual([change("paid")]);
    const readBack = h.stripe.callsTo("GET", `/v1/checkout/sessions/${row.providerSessionId}`);
    expect(readBack.at(-1)!.query.get("expand[0]")).toBe("payment_intent.latest_charge");
  });

  it("writes nothing and logs when the read-back is not paid", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    h.stripe.sessions.get(row.providerSessionId!)!.payment_status = "unpaid";
    const { result, logged } = await deliverLogged(h, completion("evt_1", session));
    expect([result.status, (await find(h))!.status, h.changes]).toEqual([200, "open", []]);
    expect(logged).toContain(row.id);
    expect(logged).toContain("Error");
  });

  it("writes nothing and logs when the read-back has no total", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    h.stripe.sessions.get(row.providerSessionId!)!.amount_total = null;
    const { result, logged } = await deliverLogged(h, completion("evt_1", session));
    expect([result.status, (await find(h))!.status, h.changes]).toEqual([200, "open", []]);
    expect(logged).toContain(row.id);
  });

  it("settles billing's own refund of a purchase whose total read back as zero as refunded", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    h.stripe.sessions.get(row.providerSessionId!)!.amount_total = 0;
    await deliver(h, completion("evt_1", session));
    expect((await find(h))!.amountTotal).toBe(0);
    expect(await run(h.cire.refundPurchase(ref()))).toEqual({ status: "refunded" });
  });

  it("writes nothing when the purchase was closed between the read-back and the write", async () => {
    const h = await sellingHarness({
      wrap: (inner) => {
        const purchases = inner.purchases!;
        const closing: PurchaseStorage = {
          ...purchases,
          transitionPurchase: (input) =>
            input.to === "paid"
              ? purchases
                  .transitionPurchase({
                    id: input.id,
                    from: ["open"],
                    to: "expired",
                    now: T0,
                    sessionId: input.sessionId,
                    set: { nextCheckAt: null },
                  })
                  .pipe(Effect.andThen(purchases.transitionPurchase(input)))
              : purchases.transitionPurchase(input),
        };
        return { ...inner, purchases: closing };
      },
    });
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    await deliver(h, completion("evt_1", session));
    expect([(await find(h))!.status, h.changes]).toEqual(["expired", []]);
  });

  it("writes nothing when the purchase's stored page changed between the read-back and the write", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    recordStatements(h.db, (statement, exec) => {
      if (/^update/i.test(statement.sql) && statement.params.includes("paid")) {
        exec("UPDATE billing_purchases SET provider_session_id = 'cs_other' WHERE id = ?", row.id);
      }
    });
    await deliver(h, completion("evt_1", session));
    const after = (await find(h))!;
    expect([after.status, after.providerSessionId, h.changes]).toEqual(["open", "cs_other", []]);
  });

  it("writes nothing and logs when the read-back names another purchase", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    h.stripe.sessions.get(row.providerSessionId!)!.metadata = { billing_purchase: "bpur_other" };
    const { result, logged } = await deliverLogged(h, completion("evt_1", session));
    expect([result.status, (await find(h))!.status, h.changes]).toEqual([200, "open", []]);
    expect(logged).toContain(row.id);
  });

  it("is ignored with no Stripe call when no purchase holds the session", async () => {
    const h = await sellingHarness();
    const result = await deliver(
      h,
      completion("evt_1", { id: "cs_unknown", object: "checkout.session", mode: "payment" }),
    );
    expect([result.status, result.body.outcome, h.stripe.calls.length]).toEqual([
      200,
      "ignored",
      0,
    ]);
  });

  it("delivered again to a paid purchase writes nothing and tells the consumer again", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    await deliver(h, completion("evt_1", session));
    const paid = (await find(h))!;
    h.advance(HOUR);
    await deliver(h, completion("evt_2", session));
    expect(await find(h)).toEqual(paid);
    expect(h.changes).toEqual([change("paid"), change("paid")]);
  });

  it("writes nothing and logs on an expired purchase", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    await moveTo(h, "upg_1", ["expired"]);
    const { result, logged } = await deliverLogged(h, completion("evt_1", session));
    expect([result.status, (await find(h))!.status, h.changes]).toEqual([200, "expired", []]);
    expect(logged).toContain(row.id);
  });

  it("records a person's partial refund made before completion, and still pays", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    h.stripe.personRefund(String(session.payment_intent), { amount: 1000 });
    const { logged } = await deliverLogged(h, completion("evt_1", session));
    const paid = (await find(h))!;
    expect([paid.status, paid.amountRefundedByPerson, h.changes]).toEqual([
      "paid",
      1000,
      [change("paid")],
    ]);
    expect(logged).toContain(row.id);
  });

  it("settles as refunded_by_person, never paid, when a person refunded it all first", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    h.stripe.personRefund(String(session.payment_intent));
    await deliver(h, completion("evt_1", session));
    expect(h.changes).toEqual([change("refunded_by_person")]);
    const found = (await run(
      h.purchases.findPurchaseByPaymentIntent(String(session.payment_intent)),
    ))!;
    expect(found.id).toBe(row.id);
    const view = await run(h.cire.purchaseStatus(ref()));
    expect([view.status, view.amountTotal, view.amountRefundedByPerson]).toEqual([
      "refunded_by_person",
      7900,
      7900,
    ]);
  });

  it("answers 500 and leaves the purchase open when the refund listing fails, then settles on redelivery", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    h.stripe.personRefund(String(session.payment_intent));
    let broken = true;
    h.stripe.setIntercept((call) =>
      broken && call.path === "/v1/refunds"
        ? Response.json({ error: { type: "api_error" } }, { status: 500 })
        : undefined,
    );
    expect((await deliver(h, completion("evt_1", session))).status).toBe(500);
    expect([(await find(h))!.status, h.changes]).toEqual(["open", []]);
    broken = false;
    expect((await deliver(h, completion("evt_1", session))).status).toBe(200);
    expect((await find(h))!.status).toBe("refunded_by_person");
  });

  it("delivered again after a person's full refund settles a paid purchase as refunded_by_person", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    await deliver(h, completion("evt_1", session));
    h.stripe.personRefund(String(session.payment_intent));
    await deliver(h, completion("evt_2", session));
    expect((await find(h))!.status).toBe("refunded_by_person");
    expect(h.changes).toEqual([change("paid"), change("refunded_by_person")]);
  });

  it("answers 500 and releases the claim when the read-back fails, then processes on redelivery", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    let broken = true;
    h.stripe.setIntercept((call) =>
      broken && call.method === "GET" && call.path.startsWith("/v1/checkout/sessions/")
        ? Response.json({ error: { type: "api_error" } }, { status: 502 })
        : undefined,
    );
    expect((await deliver(h, completion("evt_1", session))).status).toBe(500);
    broken = false;
    expect((await deliver(h, completion("evt_1", session))).body.outcome).toBe("processed");
    expect((await find(h))!.status).toBe("paid");
  });
});

describe("an expired payment page", () => {
  it("expires its open purchase once and tells the consumer once", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.sessions.get(row.providerSessionId!)!;
    await deliver(h, expiry("evt_1", session));
    const expired = (await find(h))!;
    expect([expired.status, h.changes]).toEqual(["expired", [change("expired")]]);
    h.advance(HOUR);
    await deliver(h, expiry("evt_2", session));
    expect([await find(h), h.changes.length]).toEqual([expired, 1]);
  });

  it("changes nothing on a paid purchase", async () => {
    const h = await sellingHarness();
    const paid = await paidPurchase(h);
    await deliver(h, expiry("evt_1", h.stripe.sessions.get(paid.providerSessionId!)!));
    expect([(await find(h))!.status, h.changes]).toEqual(["paid", []]);
  });

  it("is ignored with no Stripe call when no purchase holds the session", async () => {
    const h = await sellingHarness();
    const result = await deliver(
      h,
      expiry("evt_1", { id: "cs_unknown", object: "checkout.session", mode: "payment" }),
    );
    expect([result.body.outcome, h.stripe.calls.length]).toEqual(["ignored", 0]);
  });
});

const pendingRefund = async (h: Harness) => {
  const paid = await paidPurchase(h);
  h.stripe.refundStatuses.push("pending");
  await run(h.cire.refundPurchase(ref()));
  return { paid, refund: h.stripe.refunds[0]! };
};

describe("refund.failed", () => {
  it("moves a refunding purchase to refund_failed when its own refund failed", async () => {
    const h = await sellingHarness();
    const { refund } = await pendingRefund(h);
    const failed = h.stripe.setRefundStatus(String(refund.id), "failed");
    await deliver(h, refundFailed("evt_1", failed));
    const row = (await find(h))!;
    expect([row.status, row.nextCheckAt, h.changes]).toEqual([
      "refund_failed",
      null,
      [change("refund_failed")],
    ]);
    const again = recordStatements(h.db);
    await deliver(h, refundFailed("evt_2", failed));
    expect(again.filter((s) => /purchases/.test(s.sql) && /^update/i.test(s.sql))).toEqual([]);
    expect([await find(h), h.changes]).toEqual([
      row,
      [change("refund_failed"), change("refund_failed")],
    ]);
  });

  it("is ignored when its own refund now reads back as succeeded", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    await run(h.cire.refundPurchase(ref()));
    const refund = h.stripe.refunds[0]!;
    const result = await deliver(h, refundFailed("evt_1", { ...refund, status: "failed" }));
    expect([result.body.outcome, (await find(h))!.status, h.changes]).toEqual([
      "ignored",
      "refunded",
      [change("refunded")],
    ]);
  });

  it("is ignored with a warning when Stripe no longer has the refund", async () => {
    const h = await sellingHarness();
    const paid = await paidPurchase(h);
    const { result, logged } = await deliverLogged(
      h,
      refundFailed("evt_1", {
        id: "re_missing",
        object: "refund",
        payment_intent: paid.providerPaymentIntentId,
        status: "failed",
      }),
    );
    expect([result.status, result.body.outcome, await find(h)]).toEqual([200, "ignored", paid]);
    expect(logged).toContain("Warn");
  });

  it("moves a refunded purchase to refund_failed when the bank returned its refund", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    await run(h.cire.refundPurchase(ref()));
    const returned = h.stripe.setRefundStatus(String(h.stripe.refunds[0]!.id), "failed");
    await deliver(h, refundFailed("evt_1", returned));
    expect([(await find(h))!.status, h.changes]).toEqual([
      "refund_failed",
      [change("refunded"), change("refund_failed")],
    ]);
  });

  it("is ignored with a warning when the failed refund is not the purchase's", async () => {
    const h = await sellingHarness();
    const paid = await paidPurchase(h);
    const person = h.stripe.personRefund(paid.providerPaymentIntentId!, { amount: 100 });
    const failed = h.stripe.setRefundStatus(String(person.id), "failed");
    const { result, logged } = await deliverLogged(h, refundFailed("evt_1", failed));
    expect([result.body.outcome, (await find(h))!.status]).toEqual(["ignored", "paid"]);
    expect(logged).toContain("Warn");
  });

  it("logs an error and changes nothing when a person's refund fails on a refunded_by_person purchase", async () => {
    const h = await sellingHarness();
    const paid = await paidPurchase(h);
    const person = h.stripe.personRefund(paid.providerPaymentIntentId!);
    await deliver(h, chargeRefunded("evt_1", paid.providerPaymentIntentId!));
    const failed = h.stripe.setRefundStatus(String(person.id), "failed");
    const { logged } = await deliverLogged(h, refundFailed("evt_2", failed));
    expect((await find(h))!.status).toBe("refunded_by_person");
    expect(logged).toContain("Error");
    expect(logged).toContain(paid.id);
  });
});

describe("charge.refunded", () => {
  it("moves a refunding purchase to refunded when its own refund succeeded", async () => {
    const h = await sellingHarness();
    const { paid, refund } = await pendingRefund(h);
    h.stripe.setRefundStatus(String(refund.id), "succeeded");
    await deliver(h, chargeRefunded("evt_1", paid.providerPaymentIntentId!));
    const refunded = (await find(h))!;
    expect([refunded.status, h.changes]).toEqual(["refunded", [change("refunded")]]);
    const listings = h.stripe.callsTo("GET", "/v1/refunds").length;
    await deliver(h, chargeRefunded("evt_2", paid.providerPaymentIntentId!));
    expect([await find(h), h.stripe.callsTo("GET", "/v1/refunds").length]).toEqual([
      refunded,
      listings,
    ]);
    expect(h.changes).toEqual([change("refunded"), change("refunded")]);
  });

  it("on a purchase billing refunded tells the consumer again without listing refunds", async () => {
    const h = await sellingHarness();
    const paid = await paidPurchase(h);
    await run(h.cire.refundPurchase(ref()));
    const calls = h.stripe.calls.length;
    const result = await deliver(h, chargeRefunded("evt_1", paid.providerPaymentIntentId!));
    expect([result.body.outcome, h.stripe.calls.length - calls]).toEqual(["processed", 0]);
    expect(h.changes).toEqual([change("refunded"), change("refunded")]);
  });

  it("moves a refund_failed purchase to refunded when its own refund succeeds late", async () => {
    const h = await sellingHarness();
    const { paid, refund } = await pendingRefund(h);
    await moveTo(h, "upg_1", ["refund_failed"]);
    h.stripe.setRefundStatus(String(refund.id), "succeeded");
    await deliver(h, chargeRefunded("evt_1", paid.providerPaymentIntentId!));
    expect([(await find(h))!.status, h.changes]).toEqual(["refunded", [change("refunded")]]);
  });

  const fullPersonRefund = async (h: Harness, setup: () => Promise<void>) => {
    const paid = await paidPurchase(h);
    await setup();
    h.stripe.personRefund(paid.providerPaymentIntentId!, { amount: 7900 });
    await deliver(h, chargeRefunded("evt_person", paid.providerPaymentIntentId!));
    const row = (await find(h))!;
    return [row.status, row.amountRefundedByPerson, h.changes.at(-1)];
  };

  it("settles a paid purchase a person refunded in full as refunded_by_person", async () => {
    const h = await sellingHarness();
    expect(await fullPersonRefund(h, async () => undefined)).toEqual([
      "refunded_by_person",
      7900,
      change("refunded_by_person"),
    ]);
  });

  it("settles a completed purchase a person refunded in full as refunded_by_person", async () => {
    const h = await sellingHarness();
    expect(
      await fullPersonRefund(h, async () => void (await run(h.cire.completePurchase(ref())))),
    ).toEqual(["refunded_by_person", 7900, change("refunded_by_person")]);
  });

  it("settles a refunding purchase a person refunded in full as refunded_by_person", async () => {
    const h = await sellingHarness();
    expect(
      await fullPersonRefund(h, async () => {
        h.stripe.refundStatuses.push("pending");
        await run(h.cire.refundPurchase(ref()));
      }),
    ).toEqual(["refunded_by_person", 7900, change("refunded_by_person")]);
  });

  it("settles a refund_failed purchase a person refunded in full as refunded_by_person", async () => {
    const h = await sellingHarness();
    expect(
      await fullPersonRefund(h, async () => {
        h.stripe.refundStatuses.push("failed");
        await run(h.cire.refundPurchase(ref()));
      }),
    ).toEqual(["refunded_by_person", 7900, change("refunded_by_person")]);
  });

  it("records a person's partial refund, raises it, and leaves the status", async () => {
    const h = await sellingHarness();
    const paid = await paidPurchase(h);
    const intent = paid.providerPaymentIntentId!;
    h.stripe.personRefund(intent, { amount: 1000 });
    const partial = () =>
      counterDelta(BILLING_METRICS.refundOutcomes, { outcome: "person_partial" });
    const firstCount = await partial();
    const first = await deliverLogged(h, chargeRefunded("evt_1", intent));
    expect(await firstCount()).toBe(1);
    expect(first.logged).toContain(paid.id);
    expect([(await find(h))!.status, (await find(h))!.amountRefundedByPerson]).toEqual([
      "paid",
      1000,
    ]);
    h.stripe.personRefund(intent, { amount: 500 });
    const raiseCount = await partial();
    await deliver(h, chargeRefunded("evt_2", intent));
    expect(await raiseCount()).toBe(1);
    const raised = (await find(h))!;
    expect([raised.status, raised.amountRefundedByPerson, h.changes]).toEqual(["paid", 1500, []]);
    const againCount = await partial();
    const again = await deliverLogged(h, chargeRefunded("evt_3", intent));
    expect(await againCount()).toBe(0);
    expect([await find(h), again.logged, h.changes]).toEqual([raised, "", []]);
  });

  it("classifies on the first page and logs when the refunds run past one page", async () => {
    const h = await sellingHarness();
    const paid = await paidPurchase(h);
    const intent = paid.providerPaymentIntentId!;
    for (let i = 0; i < 101; i += 1) h.stripe.personRefund(intent, { amount: 10 });
    const truncated = await counterDelta(BILLING_METRICS.refundOutcomes, {
      outcome: "listing_truncated",
    });
    const { result, logged } = await deliverLogged(h, chargeRefunded("evt_1", intent));
    expect([result.status, await truncated()]).toEqual([200, 1]);
    const row = (await find(h))!;
    expect([row.status, row.amountRefundedByPerson]).toEqual(["paid", 1000]);
    expect(logged).toContain(paid.id);
    expect(logged).toContain("Error");
  });

  it("is ignored with no refund listing for a payment no purchase holds", async () => {
    const h = await sellingHarness();
    const result = await deliver(h, chargeRefunded("evt_1", "pi_unknown"));
    expect(result.body.outcome).toBe("ignored");
    expect(h.stripe.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /v1/payment_intents/pi_unknown",
    ]);
  });

  it("is ignored for a payment that names a purchase no longer open", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    await moveTo(h, "upg_1", ["expired"]);
    const result = await deliver(h, chargeRefunded("evt_1", String(session.payment_intent)));
    expect([result.status, result.body.outcome]).toEqual([200, "ignored"]);
    expect(h.stripe.callsTo("GET", "/v1/refunds")).toHaveLength(0);
  });

  it("answers 500 while the payment's purchase is still being paid, and settles on redelivery", async () => {
    let duringPaidWrite: (() => Promise<void>) | null = null;
    const h = await sellingHarness({
      wrap: (inner) => {
        const purchases = inner.purchases!;
        const held: PurchaseStorage = {
          ...purchases,
          transitionPurchase: (input) => {
            const before = input.to === "paid" ? duringPaidWrite : null;
            duringPaidWrite = null;
            return before === null
              ? purchases.transitionPurchase(input)
              : Effect.promise(before).pipe(Effect.andThen(purchases.transitionPurchase(input)));
          },
        };
        return { ...inner, purchases: held };
      },
    });
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    const intent = String(session.payment_intent);
    const early: { status?: number } = {};
    duringPaidWrite = async () => {
      h.stripe.personRefund(intent);
      early.status = (await deliver(h, chargeRefunded("evt_refund", intent))).status;
    };
    await deliver(h, completion("evt_1", session));
    expect([early.status, (await find(h))!.status]).toEqual([500, "paid"]);
    const again = await deliver(h, chargeRefunded("evt_refund", intent));
    expect([again.body.outcome, (await find(h))!.status]).toEqual([
      "processed",
      "refunded_by_person",
    ]);
    expect(h.changes).toEqual([change("paid"), change("refunded_by_person")]);
  });

  it("from a connected account is refused", async () => {
    const h = await sellingHarness();
    const result = await deliver(h, { ...chargeRefunded("evt_1", "pi_1"), account: "acct_1" });
    expect(result.body.outcome).toBe("refused_connect");
  });
});

describe("purchase events and the consumer hook", () => {
  const hooks: readonly {
    name: string;
    outcome: string;
    hook: () => Effect.Effect<void, unknown>;
  }[] = [
    { name: "fails", outcome: "failed", hook: () => Effect.fail("queue down") },
    { name: "times out", outcome: "timeout", hook: () => Effect.never },
  ];
  it.each(hooks)(
    "still answer 200 when the hook $name, leaving a waiting purchase for the re-send",
    async ({ hook, outcome }) => {
      const h = await sellingHarness({
        hooks: { onAccess: () => Effect.void, onPurchaseChanges: hook },
        tuning: { purchaseHookTimeoutMs: 20 },
      });
      const paidRow = await started(h);
      const expiringRow = await started(h, "upg_2");
      const notified = await counterDelta(BILLING_METRICS.purchaseNotify, {
        source: "transition",
        outcome,
      });
      const paid = await deliverLogged(
        h,
        completion("evt_1", h.stripe.pay(paidRow.providerSessionId!)),
      );
      const expired = await deliver(
        h,
        expiry("evt_2", h.stripe.sessions.get(expiringRow.providerSessionId!)!),
      );
      expect([paid.result.status, expired.status]).toEqual([200, 200]);
      expect(await notified()).toBe(2);
      expect(paid.logged).toContain(paidRow.id);
      expect((await resendable(h)).map((row) => row.reference)).toEqual(["upg_1"]);
    },
  );

  it("skip the hook when the budget is spent, leaving the purchase waiting", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    h.stripe.setHold((call) => {
      if (call.method === "GET" && call.path.startsWith("/v1/checkout/sessions/"))
        h.advance(17_000);
      return undefined;
    });
    const deferred = await counterDelta(BILLING_METRICS.purchaseNotify, {
      source: "transition",
      outcome: "deferred",
    });
    const result = await deliver(h, completion("evt_1", session));
    expect([result.status, (await find(h))!.status, h.changes]).toEqual([200, "paid", []]);
    expect(await deferred()).toBe(1);
    expect((await resendable(h)).map((r) => r.reference)).toEqual(["upg_1"]);
  });

  it("answer 500 and change nothing when the budget is spent before the refund listing", async () => {
    const h = await sellingHarness();
    const row = await started(h);
    const session = h.stripe.pay(row.providerSessionId!);
    h.stripe.personRefund(String(session.payment_intent));
    h.stripe.setHold((call) => {
      if (call.method === "GET" && call.path.startsWith("/v1/checkout/sessions/"))
        h.advance(18_001);
      return undefined;
    });
    const result = await deliver(h, completion("evt_1", session));
    expect([result.status, (await find(h))!.status]).toEqual([500, "open"]);
    expect(h.stripe.callsTo("GET", "/v1/refunds")).toHaveLength(0);
    expect(await neverClaimed(h, "evt_1")).toBe("claimed");
  });

  it("acknowledge an event type they do not handle", async () => {
    const h = await sellingHarness();
    const result = await deliver(h, { id: "evt_1", type: "customer.created", object: { id: "x" } });
    expect([result.status, result.body.outcome]).toEqual([200, "ignored"]);
  });
});
