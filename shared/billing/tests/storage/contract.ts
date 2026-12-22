import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import type { PurchaseStatus } from "../../src/products";
import type {
  BillingStorage,
  PurchaseInsert,
  PurchaseRecord,
  PurchaseStorage,
  SubscriptionWrite,
} from "../../src/storage/port";

export interface ContractHarness {
  readonly storage: BillingStorage;
  /** Runs one SQL statement as written, past the adapter. */
  readonly raw: (statement: string) => Promise<void>;
}

/**
 * The test runner's own functions. vitest runs the suite on bun:sqlite and
 * `bun test` runs it on Miniflare, which vitest cannot boot; both expose this
 * subset with the same meaning.
 */
interface Expectation {
  toBe(value: unknown): void;
  toEqual(value: unknown): void;
  toMatch(pattern: RegExp): void;
  toBeNull(): void;
  toHaveLength(length: number): void;
}
export interface Runner {
  readonly describe: (name: string, body: () => void) => void;
  readonly it: (name: string, body: () => Promise<void>) => void;
  readonly expect: (actual: unknown) => Expectation;
}

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
const T0 = Temporal.Instant.from("2030-06-01T00:00:00.000Z").epochMilliseconds;
const at = (ms: number) => Temporal.Instant.fromEpochMilliseconds(T0 + ms);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const subscriptionWrite = (over: Partial<SubscriptionWrite> = {}): SubscriptionWrite => ({
  providerSubscriptionId: "sub_1",
  customerRef: "org_1",
  planId: "monthly",
  providerPriceId: "price_1",
  interval: "month",
  status: "active",
  currency: "AUD",
  currentPeriodStart: at(0),
  currentPeriodEnd: at(30 * DAY),
  trialEnd: null,
  cancelAtPeriodEnd: false,
  fetchStartedAt: at(0),
  ...over,
});

export const purchaseInsert = (over: Partial<PurchaseInsert> = {}): PurchaseInsert => ({
  id: "bpur_1",
  consumer: "cire",
  reference: "upg_1",
  productId: "wedding_gold",
  currency: "AUD",
  priceId: "price_gold",
  returnHash: "0123456789abcdef",
  automaticTax: true,
  expiresAt: at(23 * HOUR),
  now: at(0),
  ...over,
});

async function purchaseIn(
  purchases: PurchaseStorage,
  id: string,
  path: readonly PurchaseStatus[],
  when: number,
): Promise<PurchaseRecord> {
  let row = await run(
    purchases.insertPurchase(
      purchaseInsert({ id, reference: `ref_${id}`, now: at(when - 60_000) }),
    ),
  );
  await run(purchases.setPurchaseSession({ id, sessionId: `cs_${id}` }));
  for (const to of path) {
    const next = await run(
      purchases.transitionPurchase({ id, from: [row.status], to, now: at(when) }),
    );
    if (next === null) throw new Error(`could not move ${id} to ${to}`);
    row = next;
  }
  return row;
}

export function storageContract(
  name: string,
  setup: () => Promise<ContractHarness>,
  { describe, it, expect }: Runner,
) {
  describe(`PurchaseStorage contract: ${name}`, () => {
    const fresh = async () => {
      const harness = await setup();
      if (harness.storage.purchases === undefined) throw new Error("no purchases table");
      return { purchases: harness.storage.purchases, raw: harness.raw };
    };
    const ids = (rows: readonly PurchaseRecord[]) => rows.map((row) => row.id).toSorted();

    it("agrees on one row when two inserts for one reference race", async () => {
      const { purchases } = await fresh();
      const [a, b] = await Promise.all([
        run(purchases.insertPurchase(purchaseInsert({ id: "bpur_a" }))),
        run(
          purchases.insertPurchase(purchaseInsert({ id: "bpur_b", productId: "wedding_crimson" })),
        ),
      ]);
      expect([a.id, a.productId]).toEqual([b.id, b.productId]);
      expect([a.status, a.nextCheckAt, a.lastNotifiedAt]).toEqual(["open", at(23 * HOUR), null]);
      expect(
        (await run(purchases.findPurchase({ consumer: "cire", reference: "upg_1" })))!.id,
      ).toBe(a.id);
    });

    it("keeps one reference under two consumers as two purchases", async () => {
      const { purchases } = await fresh();
      const cire = await run(purchases.insertPurchase(purchaseInsert({ id: "bpur_c" })));
      const other = await run(
        purchases.insertPurchase(purchaseInsert({ id: "bpur_o", consumer: "other" })),
      );
      expect([cire.id, other.id]).toEqual(["bpur_c", "bpur_o"]);
      expect(
        (await run(purchases.findPurchase({ consumer: "other", reference: "upg_1" })))!.id,
      ).toBe("bpur_o");
      expect(
        await run(purchases.findPurchase({ consumer: "nobody", reference: "upg_1" })),
      ).toBeNull();
    });

    it("moves a purchase only from a listed status and its session, writing its paired columns and stamps", async () => {
      const { purchases } = await fresh();
      await run(purchases.insertPurchase(purchaseInsert()));
      await run(purchases.setPurchaseSession({ id: "bpur_1", sessionId: "cs_1" }));
      const move = (over: Partial<Parameters<PurchaseStorage["transitionPurchase"]>[0]>) =>
        run(
          purchases.transitionPurchase({
            id: "bpur_1",
            from: ["open"],
            to: "paid",
            now: at(HOUR),
            sessionId: "cs_1",
            set: {
              providerPaymentIntentId: "pi_1",
              amountTotal: 7900,
              amountTax: 718,
              amountRefundedByPerson: 100,
            },
            ...over,
          }),
        );
      expect(await move({ from: ["paid"] })).toBeNull();
      expect(await move({ sessionId: "cs_other" })).toBeNull();
      expect(await move({ sessionId: null, to: "expired", set: {} })).toBeNull();
      expect((await run(purchases.findPurchaseById("bpur_1")))!.status).toBe("open");
      await run(purchases.insertPurchase(purchaseInsert({ id: "bpur_2", reference: "upg_2" })));
      expect((await move({ id: "bpur_2", sessionId: null, to: "expired", set: {} }))!.status).toBe(
        "expired",
      );

      const paid = (await move({}))!;
      expect([
        paid.status,
        paid.statusChangedAt,
        paid.lastNotifiedAt,
        paid.acknowledgedStatus,
        paid.providerPaymentIntentId,
        paid.amountTotal,
        paid.amountTax,
        paid.amountRefundedByPerson,
      ]).toEqual(["paid", at(HOUR), at(HOUR), null, "pi_1", 7900, 718, 100]);
      expect((await run(purchases.findPurchaseByPaymentIntent("pi_1")))!.id).toBe("bpur_1");

      const refunding = await run(
        purchases.transitionPurchase({
          id: "bpur_1",
          from: ["paid"],
          to: "refunding",
          now: at(2 * HOUR),
          set: {
            acknowledgedStatus: "paid",
            refundRequestedAt: at(2 * HOUR),
            nextCheckAt: at(3 * HOUR),
          },
        }),
      );
      expect([
        refunding!.acknowledgedStatus,
        refunding!.refundRequestedAt,
        refunding!.nextCheckAt,
      ]).toEqual(["paid", at(2 * HOUR), at(3 * HOUR)]);
      const failed = await run(
        purchases.transitionPurchase({
          id: "bpur_1",
          from: ["refunding"],
          to: "refund_failed",
          now: at(4 * HOUR),
          set: { nextCheckAt: null },
        }),
      );
      expect([failed!.acknowledgedStatus, failed!.nextCheckAt]).toEqual([null, null]);
      await run(
        purchases.acknowledgePurchase({
          consumer: "cire",
          reference: "upg_1",
          status: "refund_failed",
        }),
      );
      const refunded = await run(
        purchases.transitionPurchase({
          id: "bpur_1",
          from: ["refunding", "refund_failed"],
          to: "refunded",
          now: at(5 * HOUR),
        }),
      );
      expect([refunded!.status, refunded!.acknowledgedStatus]).toEqual(["refunded", null]);
    });

    it("sets a purchase's session only while it has none or the same one, and only while open", async () => {
      const { purchases } = await fresh();
      await run(purchases.insertPurchase(purchaseInsert()));
      const set = (sessionId: string) =>
        run(purchases.setPurchaseSession({ id: "bpur_1", sessionId }));
      expect(await set("cs_1")).toBe(true);
      expect(await set("cs_1")).toBe(true);
      expect(await set("cs_2")).toBe(false);
      expect((await run(purchases.findPurchaseBySession("cs_1")))!.id).toBe("bpur_1");
      expect(await run(purchases.findPurchaseBySession("cs_2"))).toBeNull();

      await run(purchases.insertPurchase(purchaseInsert({ id: "bpur_2", reference: "upg_2" })));
      await run(
        purchases.transitionPurchase({ id: "bpur_2", from: ["open"], to: "expired", now: at(1) }),
      );
      expect(await run(purchases.setPurchaseSession({ id: "bpur_2", sessionId: "cs_9" }))).toBe(
        false,
      );
    });

    it("lands an acknowledgement only on its consumer's reference, while the status equals it, once", async () => {
      const { purchases } = await fresh();
      await purchaseIn(purchases, "bpur_1", ["paid"], 0);
      const ack = (status: PurchaseStatus, consumer = "cire") =>
        run(purchases.acknowledgePurchase({ consumer, reference: "ref_bpur_1", status }));
      expect(await ack("refunded")).toBe(false);
      expect(await ack("paid", "other")).toBe(false);
      expect(await ack("paid")).toBe(true);
      expect(await ack("paid")).toBe(false);
      expect((await run(purchases.findPurchaseById("bpur_1")))!.acknowledgedStatus).toBe("paid");
    });

    it("finds a consumer's purchases under several references in one read", async () => {
      const { purchases } = await fresh();
      await run(purchases.insertPurchase(purchaseInsert({ id: "bpur_1" })));
      await run(purchases.insertPurchase(purchaseInsert({ id: "bpur_2", reference: "upg_2" })));
      await run(
        purchases.insertPurchase(
          purchaseInsert({ id: "bpur_o", consumer: "other", reference: "upg_3" }),
        ),
      );
      const found = (references: readonly string[]) =>
        run(purchases.findPurchases({ consumer: "cire", references }));
      expect(ids(await found(["upg_1", "upg_2", "upg_3", "upg_9"]))).toEqual(["bpur_1", "bpur_2"]);
      expect(ids(await found(["upg_2"]))).toEqual(["bpur_2"]);
      expect(await found([])).toEqual([]);
    });

    it("forgets a purchase only outside open and refunding, and only its consumer's", async () => {
      const { purchases } = await fresh();
      const paths: Record<string, readonly PurchaseStatus[]> = {
        open: [],
        refunding: ["paid", "refunding"],
        expired: ["expired"],
        paid: ["paid"],
        completed: ["paid", "completed"],
        refunded: ["paid", "refunding", "refunded"],
        refund_failed: ["paid", "refunding", "refund_failed"],
        refunded_by_person: ["paid", "refunded_by_person"],
      };
      for (const [id, path] of Object.entries(paths)) await purchaseIn(purchases, id, path, 0);
      const forget = (id: string, consumer = "cire") =>
        run(purchases.forgetPurchase({ consumer, reference: `ref_${id}` }));
      expect(await forget("paid", "other")).toBe(false);
      const forgotten: Record<string, boolean> = {};
      for (const id of Object.keys(paths)) forgotten[id] = await forget(id);
      expect(forgotten).toEqual({
        open: false,
        refunding: false,
        expired: true,
        paid: true,
        completed: true,
        refunded: true,
        refund_failed: true,
        refunded_by_person: true,
      });
      const left = await run(
        purchases.findPurchases({
          consumer: "cire",
          references: Object.keys(paths).map((id) => `ref_${id}`),
        }),
      );
      expect(ids(left)).toEqual(["open", "refunding"]);
      expect(await forget("paid")).toBe(false);
    });

    it("only ever raises the amount a person refunded", async () => {
      const { purchases } = await fresh();
      await purchaseIn(purchases, "bpur_1", ["paid"], 0);
      const record = (amount: number) =>
        run(purchases.recordPersonRefund({ id: "bpur_1", amount }));
      expect([await record(100), await record(50), await record(100), await record(200)]).toEqual([
        true,
        false,
        false,
        true,
      ]);
      expect((await run(purchases.findPurchaseById("bpur_1")))!.amountRefundedByPerson).toBe(200);
    });

    it("records a refund attempt only while refunding, and never swaps one refund id for another", async () => {
      const { purchases } = await fresh();
      await purchaseIn(purchases, "bpur_1", ["paid"], 0);
      const attempt = (refundId: string | null) =>
        run(purchases.recordRefundAttempt({ id: "bpur_1", refundId, nextCheckAt: at(2 * HOUR) }));
      expect(await attempt(null)).toBe(false);
      await run(
        purchases.transitionPurchase({ id: "bpur_1", from: ["paid"], to: "refunding", now: at(1) }),
      );
      expect([await attempt(null), await attempt("re_1"), await attempt("re_2")]).toEqual([
        true,
        true,
        false,
      ]);
      const row = (await run(purchases.findPurchaseById("bpur_1")))!;
      expect([row.providerRefundId, row.refundAttempts, row.nextCheckAt]).toEqual([
        "re_1",
        2,
        at(2 * HOUR),
      ]);
    });

    it("claims the purchases waiting on their consumer, by gap, oldest send first, stamping each", async () => {
      const { purchases } = await fresh();
      const m = 60_000;
      await purchaseIn(purchases, "late_due", ["paid"], -3 * HOUR);
      await purchaseIn(purchases, "late_not_due", ["paid"], -3 * HOUR + m);
      await purchaseIn(purchases, "early_due", ["paid"], 150 * m);
      await purchaseIn(purchases, "early_not_due", ["paid"], 166 * m);
      await purchaseIn(purchases, "early_edge", ["paid", "refunding", "refunded"], 165 * m);
      await purchaseIn(purchases, "person", ["paid", "refunded_by_person"], -10 * HOUR);
      await purchaseIn(purchases, "acked", ["paid", "refunding", "refund_failed"], -10 * HOUR);
      await run(
        purchases.acknowledgePurchase({
          consumer: "cire",
          reference: "ref_acked",
          status: "refund_failed",
        }),
      );
      await purchaseIn(purchases, "completed", ["paid", "completed"], -10 * HOUR);
      await purchaseIn(purchases, "refunding", ["paid", "refunding"], -10 * HOUR);
      await purchaseIn(purchases, "expired", ["expired"], -10 * HOUR);
      await purchaseIn(purchases, "open", [], -10 * HOUR);
      const claim = (limit: number) =>
        run(
          purchases.claimPurchasesToResend({
            now: at(3 * HOUR),
            limit,
            earlyWindowMs: 2 * HOUR,
            earlyGapMs: 15 * m,
            lateGapMs: 6 * HOUR,
          }),
        );
      const first = await claim(2);
      expect(ids(first)).toEqual(["late_due", "person"]);
      expect(first.map((row) => row.lastNotifiedAt)).toEqual([at(3 * HOUR), at(3 * HOUR)]);
      expect(ids(await claim(10))).toEqual(["early_due", "early_edge"]);
      expect(await claim(10)).toEqual([]);
    });

    it("claims due open and refund rows, earliest first, pushing each by its status", async () => {
      const { purchases } = await fresh();
      await purchaseIn(purchases, "open", [], 0);
      const refunding = await purchaseIn(purchases, "refunding", ["paid"], 0);
      await run(
        purchases.transitionPurchase({
          id: refunding.id,
          from: ["paid"],
          to: "refunding",
          now: at(1),
          set: { nextCheckAt: at(2 * HOUR) },
        }),
      );
      for (const [id, nextCheckAt] of [
        ["watched", at(HOUR)],
        ["settled", null],
      ] as const) {
        await purchaseIn(purchases, id, ["paid", "refunding"], 0);
        await run(
          purchases.transitionPurchase({
            id,
            from: ["refunding"],
            to: "refund_failed",
            now: at(2),
            set: { nextCheckAt },
          }),
        );
      }
      await purchaseIn(purchases, "paid", ["paid"], 0);
      await purchaseIn(purchases, "expired", ["expired"], 0);
      const claim = (limit: number) =>
        run(
          purchases.claimDuePurchases({
            now: at(24 * HOUR),
            limit,
            openRetryAt: at(25 * HOUR),
            refundRetryAt: at(26 * HOUR),
          }),
        );
      const first = await claim(1);
      expect([first[0]!.id, first[0]!.nextCheckAt]).toEqual(["watched", at(26 * HOUR)]);
      const rest = await claim(10);
      expect(ids(rest)).toEqual(["open", "refunding"]);
      expect(rest.map((row) => [row.id, row.nextCheckAt]).toSorted()).toEqual([
        ["open", at(25 * HOUR)],
        ["refunding", at(26 * HOUR)],
      ]);
      expect(await claim(10)).toEqual([]);
    });

    it("stops a purchase's checks only while it holds the named status", async () => {
      const { purchases } = await fresh();
      const row = await purchaseIn(purchases, "watched", ["paid", "refunding"], 0);
      await run(
        purchases.transitionPurchase({
          id: row.id,
          from: ["refunding"],
          to: "refund_failed",
          now: at(1),
          set: { nextCheckAt: at(HOUR) },
        }),
      );
      expect(await run(purchases.stopPurchaseChecks({ id: row.id, status: "refunding" }))).toBe(
        false,
      );
      expect((await run(purchases.findPurchaseById(row.id)))!.nextCheckAt).toEqual(at(HOUR));
      expect(await run(purchases.stopPurchaseChecks({ id: row.id, status: "refund_failed" }))).toBe(
        true,
      );
      const stopped = (await run(purchases.findPurchaseById(row.id)))!;
      expect([stopped.status, stopped.nextCheckAt, stopped.statusChangedAt]).toEqual([
        "refund_failed",
        null,
        at(1),
      ]);
    });

    it("refuses a status or an acknowledged status outside the eight", async () => {
      const { raw } = await fresh();
      const insert = (id: string, status: string, acknowledged: string) =>
        raw(
          `INSERT INTO billing_purchases (id, consumer, reference, product_id, currency, price_id, return_hash, automatic_tax, status, acknowledged_status, expires_at, status_changed_at, created_at) VALUES ('${id}', 'cire', '${id}', 'p', 'AUD', 'price', 'h', 1, '${status}', ${acknowledged}, 0, 0, 0)`,
        );
      const refused = async (statement: Promise<void>) => {
        try {
          await statement;
          return false;
        } catch {
          return true;
        }
      };
      expect(await refused(insert("bpur_ok", "paid", "'paid'"))).toBe(false);
      expect(await refused(insert("bpur_s", "bogus", "NULL"))).toBe(true);
      expect(await refused(insert("bpur_a", "paid", "'bogus'"))).toBe(true);
    });
  });

  describe(`BillingStorage contract: ${name}`, () => {
    const fresh = async () => {
      const harness = await setup();
      await run(harness.storage.ensureCustomer("org_1", at(0)));
      return harness.storage;
    };

    it("ensureCustomer creates one row however often it is called", async () => {
      const storage = await fresh();
      const [a, b] = await Promise.all([
        run(storage.ensureCustomer("org_1", at(1))),
        run(storage.ensureCustomer("org_1", at(2))),
      ]);
      expect(a.id).toBe(b.id);
      expect(a.id).toMatch(/^bcus_/);
      expect(a.accessVersion).toBe(0);
    });

    it("sets the provider customer id only while it is unset", async () => {
      const storage = await fresh();
      const customer = await run(storage.findCustomer("org_1"));
      expect(await run(storage.setProviderCustomerId(customer!.id, "cus_1"))).toBe(true);
      expect(await run(storage.setProviderCustomerId(customer!.id, "cus_2"))).toBe(false);
      expect((await run(storage.findCustomerByProviderId("cus_1")))?.customerRef).toBe("org_1");
      expect(await run(storage.findCustomerByProviderId("cus_2"))).toBeNull();
    });

    it("claims a checkout only against the nonce it read, and stores its session only under that nonce", async () => {
      const storage = await fresh();
      const { id } = (await run(storage.findCustomer("org_1")))!;
      const claim = (expectedNonce: string | null, nonce: string) =>
        run(
          storage.claimCheckout({
            customerId: id,
            expectedNonce,
            nonce,
            planId: "monthly",
            currency: "AUD",
            now: at(5),
          }),
        );
      expect(await claim(null, "n1")).toBe(true);
      expect(await claim(null, "n2")).toBe(false);
      expect(
        await run(storage.setCheckoutSession({ customerId: id, nonce: "n2", sessionId: "cs_x" })),
      ).toBe(false);
      expect(
        await run(storage.setCheckoutSession({ customerId: id, nonce: "n1", sessionId: "cs_1" })),
      ).toBe(true);
      expect((await run(storage.findCustomer("org_1")))!.pendingCheckout).toEqual({
        sessionId: "cs_1",
        planId: "monthly",
        currency: "AUD",
        nonce: "n1",
        startedAt: at(5),
      });
      expect(await claim("n1", "n3")).toBe(true);
      expect((await run(storage.findCustomer("org_1")))!.pendingCheckout?.sessionId).toBeNull();

      await run(storage.setCheckoutSession({ customerId: id, nonce: "n3", sessionId: "cs_3" }));
      await run(storage.clearCheckout({ customerId: id, sessionId: "cs_other" }));
      expect((await run(storage.findCustomer("org_1")))!.pendingCheckout?.sessionId).toBe("cs_3");
      await run(storage.clearCheckout({ customerId: id, sessionId: "cs_3" }));
      expect((await run(storage.findCustomer("org_1")))!.pendingCheckout).toBeNull();

      await claim(null, "n4");
      await run(storage.abandonCheckout({ customerId: id, nonce: "n9" }));
      expect((await run(storage.findCustomer("org_1")))!.pendingCheckout?.nonce).toBe("n4");
      await run(storage.abandonCheckout({ customerId: id, nonce: "n4" }));
      expect((await run(storage.findCustomer("org_1")))!.pendingCheckout).toBeNull();

      await claim(null, "n5");
      const previous = {
        sessionId: "cs_paid",
        planId: "monthly",
        currency: "AUD",
        nonce: "n3",
        startedAt: at(5),
      };
      await run(storage.abandonCheckout({ customerId: id, nonce: "n5", restore: previous }));
      expect((await run(storage.findCustomer("org_1")))!.pendingCheckout).toEqual(previous);
    });

    it("never lets an older fetch overwrite a newer one, and lets an equal one through", async () => {
      const storage = await fresh();
      await run(
        storage.upsertSubscription(
          subscriptionWrite({ status: "active", fetchStartedAt: at(10) }),
          at(10),
        ),
      );
      await run(
        storage.upsertSubscription(
          subscriptionWrite({ status: "canceled", fetchStartedAt: at(9) }),
          at(11),
        ),
      );
      expect((await run(storage.findSubscription("sub_1")))!.status).toBe("active");
      await run(
        storage.upsertSubscription(
          subscriptionWrite({ status: "past_due", fetchStartedAt: at(10) }),
          at(12),
        ),
      );
      expect((await run(storage.findSubscription("sub_1")))!.status).toBe("past_due");
      await run(
        storage.upsertSubscription(
          subscriptionWrite({ status: "canceled", fetchStartedAt: at(20) }),
          at(20),
        ),
      );
      expect((await run(storage.findSubscription("sub_1")))!.status).toBe("canceled");
    });

    it("answers the status change a subscription write made, and null when it made none", async () => {
      const storage = await fresh();
      const write = (status: string, fetched: number) =>
        run(
          storage.changeSubscription(
            subscriptionWrite({ status, fetchStartedAt: at(fetched) }),
            at(fetched),
          ),
        );
      expect(await write("active", 10)).toEqual({ from: null, to: "active" });
      expect(await write("active", 11)).toBeNull();
      expect(await write("canceled", 10)).toBeNull();
      expect(await write("past_due", 11)).toEqual({ from: "active", to: "past_due" });
      const stored = (await run(storage.findSubscription("sub_1")))!;
      expect([stored.status, stored.pastDueSince]).toEqual(["past_due", at(11)]);
    });

    it("keeps the first moment a customer used a trial", async () => {
      const storage = await fresh();
      const { id } = (await run(storage.findCustomer("org_1")))!;
      await run(storage.markTrialUsed(id, at(1)));
      await run(storage.markTrialUsed(id, at(2)));
      expect((await run(storage.findCustomer("org_1")))!.trialUsedAt).toEqual(at(1));
    });

    it("reads a stored fraction cut to the millisecond, and a stored value that is no moment as the epoch", async () => {
      const { storage, raw } = await setup();
      const grant = { customerRef: "org_1", featureId: "workspace" };
      await run(storage.ensureCustomer("org_1", at(0)));
      await run(
        storage.upsertGrant(
          { ...grant, source: "comp", grantedBy: "ops", expiresAt: at(1) },
          at(0),
        ),
      );
      for (const [stored, read] of [
        ["1798761600000.5", 1_798_761_600_000],
        ["'2027-01-01T00:00:00Z'", 0],
        ["1798761600000000000", 0],
      ] as const) {
        await raw(`UPDATE "billing_grants" SET "expires_at" = ${stored}`);
        const [held] = await run(storage.listGrants("org_1"));
        expect([stored, held!.expiresAt]).toEqual([
          stored,
          Temporal.Instant.fromEpochMilliseconds(read),
        ]);
      }
    });

    it("marks the customer dirty on every write access depends on, from a NULL boundary too", async () => {
      const storage = await fresh();
      const before = (await run(storage.findCustomer("org_1")))!;
      expect(before.nextAccessBoundaryAt).toBeNull();

      await run(storage.upsertSubscription(subscriptionWrite({ fetchStartedAt: at(1) }), at(100)));
      let customer = (await run(storage.findCustomer("org_1")))!;
      expect(customer.accessVersion > before.accessVersion).toBe(true);
      expect(customer.nextAccessBoundaryAt).toEqual(at(100));
      let last = customer.accessVersion;

      await run(
        storage.recordPaidPeriod({
          providerSubscriptionId: "sub_1",
          customerRef: "org_1",
          start: at(0),
          end: at(30 * DAY),
          now: at(200),
        }),
      );
      customer = (await run(storage.findCustomer("org_1")))!;
      expect(customer.accessVersion > last).toBe(true);
      expect(customer.nextAccessBoundaryAt).toEqual(at(100));
      last = customer.accessVersion;

      await run(
        storage.upsertGrant(
          {
            customerRef: "org_1",
            featureId: "workspace",
            source: "comp",
            grantedBy: "ops",
            expiresAt: null,
          },
          at(300),
        ),
      );
      customer = (await run(storage.findCustomer("org_1")))!;
      expect(customer.accessVersion > last).toBe(true);
      last = customer.accessVersion;
      await run(storage.deleteGrant("org_1", "workspace", at(400)));
      customer = (await run(storage.findCustomer("org_1")))!;
      expect(customer.accessVersion > last).toBe(true);

      const lease = await run(
        storage.acquireAccess({ customerRef: "org_1", now: at(500), until: at(500 + HOUR) }),
      );
      expect(
        await run(
          storage.completeAccess({
            customerRef: "org_1",
            token: at(500 + HOUR),
            version: lease!.version,
            boundary: at(10 * DAY),
          }),
        ),
      ).toBe(true);
      await run(storage.upsertSubscription(subscriptionWrite({ fetchStartedAt: at(2) }), at(600)));
      expect((await run(storage.findCustomer("org_1")))!.nextAccessBoundaryAt).toEqual(at(600));
    });

    it("keeps past_due_since across refreshes and clears it once the subscription leaves past_due", async () => {
      const storage = await fresh();
      await run(
        storage.upsertSubscription(
          subscriptionWrite({ status: "past_due", fetchStartedAt: at(10) }),
          at(10),
        ),
      );
      await run(
        storage.upsertSubscription(
          subscriptionWrite({ status: "past_due", fetchStartedAt: at(20) }),
          at(20),
        ),
      );
      expect((await run(storage.findSubscription("sub_1")))!.pastDueSince).toEqual(at(10));
      await run(
        storage.upsertSubscription(
          subscriptionWrite({ status: "active", fetchStartedAt: at(30) }),
          at(30),
        ),
      );
      expect((await run(storage.findSubscription("sub_1")))!.pastDueSince).toBeNull();
    });

    it("only ever moves the paid period forward", async () => {
      const storage = await fresh();
      await run(storage.upsertSubscription(subscriptionWrite(), at(0)));
      const record = (start: number, end: number) =>
        run(
          storage.recordPaidPeriod({
            providerSubscriptionId: "sub_1",
            customerRef: "org_1",
            start: at(start),
            end: at(end),
            now: at(1),
          }),
        );
      await record(30 * DAY, 60 * DAY);
      await record(0, 30 * DAY);
      const sub = (await run(storage.findSubscription("sub_1")))!;
      expect([sub.paidPeriodStart, sub.paidPeriodEnd]).toEqual([at(30 * DAY), at(60 * DAY)]);
    });

    it("claims an event once, holds it under a lease, and lets an expired or released claim be retaken", async () => {
      const storage = await fresh();
      const claim = (now: number) =>
        run(
          storage.claimEvent({
            eventId: "evt_1",
            type: "invoice.paid",
            now: at(now),
            leaseUntil: at(now + 60_000),
          }),
        );
      expect(await claim(0)).toBe("claimed");
      expect(await claim(1_000)).toBe("held");
      expect(await claim(61_000)).toBe("claimed");
      await run(storage.releaseEvent("evt_1", at(121_000)));
      expect(await claim(62_000)).toBe("claimed");
      await run(storage.finishEvent("evt_1", "processed", at(122_000)));
      expect(await claim(500_000)).toBe("done");
    });

    it("lets only the current claim release or finish an event", async () => {
      const storage = await fresh();
      const claim = (now: number) =>
        run(
          storage.claimEvent({
            eventId: "evt_1",
            type: "invoice.paid",
            now: at(now),
            leaseUntil: at(now + 60_000),
          }),
        );
      expect(await claim(0)).toBe("claimed");
      expect(await claim(61_000)).toBe("claimed");
      await run(storage.releaseEvent("evt_1", at(60_000)));
      expect(await claim(62_000)).toBe("held");
      await run(storage.finishEvent("evt_1", "processed", at(60_000)));
      expect(await claim(63_000)).toBe("held");
      await run(storage.finishEvent("evt_1", "processed", at(121_000)));
      expect(await claim(500_000)).toBe("done");
    });

    it("replaces a grant, and deletes it", async () => {
      const storage = await fresh();
      const grant = {
        customerRef: "org_1",
        featureId: "workspace",
        source: "comp" as const,
        grantedBy: "ops",
      };
      await run(storage.upsertGrant({ ...grant, expiresAt: at(DAY) }, at(0)));
      await run(storage.upsertGrant({ ...grant, expiresAt: null }, at(1)));
      expect(await run(storage.listGrants("org_1"))).toEqual([{ ...grant, expiresAt: null }]);
      expect(await run(storage.deleteGrant("org_1", "workspace", at(2)))).toBe(true);
      expect(await run(storage.deleteGrant("org_1", "workspace", at(3)))).toBe(false);
      expect(await run(storage.listGrants("org_1"))).toEqual([]);
    });

    it("hands the access lease to one holder at a time and refuses a stale completion", async () => {
      const storage = await fresh();
      const lease = await run(
        storage.acquireAccess({ customerRef: "org_1", now: at(0), until: at(60_000) }),
      );
      const first = lease!.version;
      expect(first > 0).toBe(true);
      expect(
        await run(storage.acquireAccess({ customerRef: "org_1", now: at(1), until: at(60_001) })),
      ).toBeNull();

      await run(storage.upsertSubscription(subscriptionWrite(), at(2)));
      expect(
        await run(
          storage.completeAccess({
            customerRef: "org_1",
            token: at(60_000),
            version: first,
            boundary: null,
          }),
        ),
      ).toBe(false);
      await run(
        storage.releaseAccess({
          customerRef: "org_1",
          token: at(60_000),
          dueAt: at(3),
          retry: null,
        }),
      );

      const second = (await run(
        storage.acquireAccess({ customerRef: "org_1", now: at(4), until: at(60_004) }),
      ))!.version;
      expect(second > first).toBe(true);
      expect(
        await run(
          storage.completeAccess({
            customerRef: "org_1",
            token: at(60_000),
            version: second,
            boundary: null,
          }),
        ),
      ).toBe(false);
      expect(
        await run(
          storage.completeAccess({
            customerRef: "org_1",
            token: at(60_004),
            version: second,
            boundary: at(DAY),
          }),
        ),
      ).toBe(true);
      const done = (await run(storage.findCustomer("org_1")))!;
      expect([done.nextAccessBoundaryAt, done.accessAppliedVersion, done.accessLockUntil]).toEqual([
        at(DAY),
        second,
        null,
      ]);
    });

    it("lets a lease past its expiry be taken over", async () => {
      const storage = await fresh();
      const first = await run(
        storage.acquireAccess({ customerRef: "org_1", now: at(0), until: at(60_000) }),
      );
      await run(storage.markAccessDue({ customerRef: "org_1", dueAt: at(10), retry: null }));
      expect((await run(storage.findCustomer("org_1")))!.nextAccessBoundaryAt).toEqual(at(10));
      const second = await run(
        storage.acquireAccess({ customerRef: "org_1", now: at(60_000), until: at(120_000) }),
      );
      expect(second!.version > first!.version).toBe(true);
    });

    it("lists due customers earliest first, within the limit, never a NULL boundary or a held lease", async () => {
      const storage = await fresh();
      for (const [ref, due] of [
        ["org_a", 30],
        ["org_b", 10],
        ["org_c", 20],
        ["org_d", 99_999],
        ["org_e", 5],
      ] as const) {
        await run(storage.ensureCustomer(ref, at(0)));
        await run(storage.markAccessDue({ customerRef: ref, dueAt: at(due), retry: null }));
      }
      await run(storage.acquireAccess({ customerRef: "org_e", now: at(0), until: at(2_000) }));
      expect(await run(storage.listDueCustomers(at(1_000), 2))).toEqual(["org_b", "org_c"]);
      expect(await run(storage.listDueCustomers(at(1_000), 10))).toEqual([
        "org_b",
        "org_c",
        "org_a",
      ]);
      expect(await run(storage.listDueCustomers(at(2_000), 1))).toEqual(["org_e"]);
    });

    it("moves a retried row's boundary to the retry time unless a write landed meanwhile; a plain release only ever earlier", async () => {
      const storage = await fresh();
      await run(storage.markAccessDue({ customerRef: "org_1", dueAt: at(10), retry: null }));
      await run(storage.markAccessDue({ customerRef: "org_1", dueAt: at(50), retry: null }));
      expect((await run(storage.findCustomer("org_1")))!.nextAccessBoundaryAt).toEqual(at(10));
      const release = async (now: number, landed: boolean) => {
        const lease = await run(
          storage.acquireAccess({ customerRef: "org_1", now: at(now), until: at(now + 60_000) }),
        );
        if (landed)
          await run(
            storage.upsertSubscription(subscriptionWrite({ fetchStartedAt: at(now) }), at(now)),
          );
        await run(
          storage.releaseAccess({
            customerRef: "org_1",
            token: at(now + 60_000),
            dueAt: at(now),
            retry: { until: at(HOUR), version: lease!.version },
          }),
        );
        return (await run(storage.findCustomer("org_1")))!.nextAccessBoundaryAt;
      };
      expect(await release(20, false)).toEqual(at(HOUR));
      expect(await release(30, true)).toEqual(at(30));
    });

    it("selects for reconcile: past period or unconfirmed recent period, never terminal, oldest attempt first", async () => {
      const storage = await fresh();
      const now = 100 * DAY;
      const write = (id: string, over: Partial<SubscriptionWrite>) =>
        run(
          storage.upsertSubscription(
            subscriptionWrite({ providerSubscriptionId: id, ...over }),
            at(0),
          ),
        );
      await write("sub_past", { currentPeriodEnd: at(now - DAY) });
      await write("sub_trial_past", {
        status: "trialing",
        currentPeriodEnd: at(now + DAY),
        trialEnd: at(now - DAY),
      });
      await write("sub_trial_future", {
        status: "trialing",
        currentPeriodEnd: at(now - DAY),
        trialEnd: at(now + DAY),
      });
      await write("sub_canceled", { status: "canceled", currentPeriodEnd: at(now - DAY) });
      await write("sub_current", {
        currentPeriodStart: at(now - 10 * DAY),
        currentPeriodEnd: at(now + 20 * DAY),
      });
      await write("sub_unconfirmed", {
        currentPeriodStart: at(now - 3 * HOUR),
        currentPeriodEnd: at(now + 30 * DAY),
      });
      await write("sub_too_new", {
        currentPeriodStart: at(now - HOUR),
        currentPeriodEnd: at(now + 30 * DAY),
      });
      await write("sub_confirmed", {
        currentPeriodStart: at(now - 3 * HOUR),
        currentPeriodEnd: at(now + 30 * DAY),
      });
      await run(
        storage.recordPaidPeriod({
          providerSubscriptionId: "sub_confirmed",
          customerRef: "org_1",
          start: at(now - 3 * HOUR),
          end: at(now + 30 * DAY),
          now: at(1),
        }),
      );
      await write("sub_attempted", { currentPeriodEnd: at(now - DAY) });
      await run(storage.markReconciled("sub_attempted", at(now - 10 * 60_000)));
      await write("sub_old_attempt", { currentPeriodEnd: at(now - DAY) });
      await run(storage.markReconciled("sub_old_attempt", at(now - 2 * HOUR)));

      const selection = {
        now: at(now),
        attemptedBefore: at(now - HOUR),
        unconfirmedFrom: at(now - 7 * DAY),
        unconfirmedTo: at(now - 2 * HOUR),
      };
      const ids = (
        await run(storage.listSubscriptionsToReconcile({ ...selection, limit: 10 }))
      ).map((s) => s.providerSubscriptionId);
      expect(ids.toSorted()).toEqual([
        "sub_old_attempt",
        "sub_past",
        "sub_trial_past",
        "sub_unconfirmed",
      ]);
      expect(ids.at(-1)).toBe("sub_old_attempt");
      expect(
        await run(storage.listSubscriptionsToReconcile({ ...selection, limit: 2 })),
      ).toHaveLength(2);
    });

    it("prunes every event received before the cutoff, finished or not", async () => {
      const storage = await fresh();
      await run(
        storage.claimEvent({ eventId: "evt_old_done", type: "x", now: at(0), leaseUntil: at(1) }),
      );
      await run(storage.finishEvent("evt_old_done", "processed", at(1)));
      await run(
        storage.claimEvent({ eventId: "evt_old_stuck", type: "x", now: at(0), leaseUntil: at(1) }),
      );
      await run(
        storage.claimEvent({
          eventId: "evt_new",
          type: "x",
          now: at(DAY),
          leaseUntil: at(DAY + 1),
        }),
      );
      expect(await run(storage.pruneEvents(at(HOUR), 1))).toBe(1);
      expect(await run(storage.pruneEvents(at(HOUR), 10))).toBe(1);
      expect(await run(storage.pruneEvents(at(HOUR), 10))).toBe(0);
      expect(
        await run(
          storage.claimEvent({
            eventId: "evt_new",
            type: "x",
            now: at(DAY),
            leaseUntil: at(DAY + 1),
          }),
        ),
      ).toBe("held");
    });

    it("refuses a subscription or a grant for a customer it has no row for", async () => {
      const storage = await fresh();
      const subscription = await Effect.runPromiseExit(
        storage.upsertSubscription(subscriptionWrite({ customerRef: "org_missing" }), at(0)),
      );
      const grant = await Effect.runPromiseExit(
        storage.upsertGrant(
          {
            customerRef: "org_missing",
            featureId: "workspace",
            source: "comp",
            grantedBy: "ops",
            expiresAt: null,
          },
          at(0),
        ),
      );
      expect([subscription._tag, grant._tag]).toEqual(["Failure", "Failure"]);
    });

    it("forgets a customer's grants, subscriptions and row, and no one else's, only under its lease", async () => {
      const storage = await fresh();
      const kept = await run(storage.ensureCustomer("org_2", at(0)));
      const gone = (await run(storage.findCustomer("org_1")))!;
      await run(storage.setProviderCustomerId(gone.id, "cus_1"));
      for (const ref of ["org_1", "org_2"]) {
        await run(
          storage.upsertSubscription(
            subscriptionWrite({ providerSubscriptionId: `sub_${ref}`, customerRef: ref }),
            at(1),
          ),
        );
        await run(
          storage.upsertGrant(
            {
              customerRef: ref,
              featureId: "workspace",
              source: "comp",
              grantedBy: "ops",
              expiresAt: null,
            },
            at(2),
          ),
        );
      }
      const forget = (token: Temporal.Instant, providerCustomerId: string | null) =>
        run(storage.forgetCustomer({ customerRef: "org_1", token, providerCustomerId }));
      const left = async () => [
        (await run(storage.listGrants("org_1"))).length,
        (await run(storage.listSubscriptions("org_1"))).length,
        (await run(storage.findCustomer("org_1"))) !== null,
      ];
      expect(await forget(at(60_000), "cus_1")).toBe(false);
      expect(await left()).toEqual([1, 1, true]);

      await run(storage.acquireAccess({ customerRef: "org_1", now: at(3), until: at(60_003) }));
      expect(await forget(at(60_003), null)).toBe(false);
      expect(await forget(at(60_003), "cus_other")).toBe(false);
      expect(await left()).toEqual([1, 1, true]);

      expect(await forget(at(60_003), "cus_1")).toBe(true);
      expect([
        await run(storage.findCustomer("org_1")),
        await run(storage.findCustomerByProviderId("cus_1")),
        await run(storage.listSubscriptions("org_1")),
        await run(storage.listGrants("org_1")),
      ]).toEqual([null, null, [], []]);
      expect((await run(storage.findCustomer("org_2")))!.id).toBe(kept.id);
      expect((await run(storage.listSubscriptions("org_2"))).length).toBe(1);
      expect((await run(storage.listGrants("org_2"))).length).toBe(1);
    });

    it("starts a customer created again after erasure above every version the erased row gave", async () => {
      const storage = await fresh();
      for (let i = 0; i < 5; i += 1) {
        await run(storage.upsertSubscription(subscriptionWrite({ fetchStartedAt: at(i) }), at(i)));
      }
      const lease = await run(
        storage.acquireAccess({ customerRef: "org_1", now: at(10), until: at(60_010) }),
      );
      await run(
        storage.forgetCustomer({
          customerRef: "org_1",
          token: at(60_010),
          providerCustomerId: null,
        }),
      );
      await run(storage.ensureCustomer("org_1", at(1_000)));
      const again = await run(
        storage.acquireAccess({ customerRef: "org_1", now: at(1_000), until: at(61_000) }),
      );
      expect(again!.version > lease!.version).toBe(true);
    });
  });
}
