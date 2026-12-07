import { BillingStorageError } from "@shared/billing";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";

import { CRON_LIMITS, runCron, type CronBilling } from "../src/cron";
import { billingCustomers, billingSubscriptions, billingWebhookEvents } from "../src/db/schema";
import { customerRef } from "../src/refs";
import { harness, ISSUER } from "./support/harness";
import { recordStatements } from "./support/statements";
import { paidInvoiceJson, subscriptionJson } from "./support/stripe";

type Step = "reconcile" | "sweepAccess" | "pruneWebhookEvents";

/**
 * A billing whose cron calls record themselves when they run, and fail when
 * told to (a typed error) or die (a defect, as a driver throw is).
 */
function recordingBilling(
  failing: ReadonlySet<Step> = new Set(),
  dying: ReadonlySet<Step> = new Set(),
) {
  const calls: { readonly step: Step; readonly input: unknown }[] = [];
  const record = <A>(step: Step, input: unknown, answer: A) =>
    Effect.sync(() => calls.push({ step, input })).pipe(
      Effect.andThen(
        dying.has(step)
          ? Effect.die(new Error("scripted defect"))
          : failing.has(step)
            ? Effect.fail(new BillingStorageError({ operation: step, message: "scripted failure" }))
            : Effect.succeed(answer),
      ),
    );
  const billing: CronBilling = {
    reconcile: (input) =>
      record("reconcile", input, { selected: 0, refreshed: 0, missing: 0, failed: 0 }),
    sweepAccess: (input) =>
      record("sweepAccess", input, { visited: 0, applied: 0, busy: 0, failed: 0 }),
    pruneWebhookEvents: (input) => record("pruneWebhookEvents", input, 0),
  };
  return { billing, calls };
}

const NOW = new Date("2026-12-05T04:00:00.000Z");

describe("runCron", () => {
  it("reconciles, then sweeps, then prunes, each with its limit", async () => {
    const { billing, calls } = recordingBilling();
    await Effect.runPromise(runCron(billing, NOW));
    expect(calls).toEqual([
      { step: "reconcile", input: { limit: 2 } },
      { step: "sweepAccess", input: { limit: 3 } },
      {
        step: "pruneWebhookEvents",
        // Thirty days before NOW.
        input: { before: new Date("2026-11-05T04:00:00.000Z"), limit: 100 },
      },
    ]);
  });

  it("runs every step when an earlier one fails, and does not fail itself", async () => {
    const { billing, calls } = recordingBilling(new Set<Step>(["reconcile", "sweepAccess"]));
    await expect(Effect.runPromise(runCron(billing, NOW))).resolves.toBeUndefined();
    expect(calls.map((call) => call.step)).toEqual([
      "reconcile",
      "sweepAccess",
      "pruneWebhookEvents",
    ]);
  });

  it("runs every step when the first dies, and does not fail when the last does", async () => {
    const { billing, calls } = recordingBilling(
      new Set<Step>(["pruneWebhookEvents"]),
      new Set<Step>(["reconcile"]),
    );
    await expect(Effect.runPromise(runCron(billing, NOW))).resolves.toBeUndefined();
    expect(calls.map((call) => call.step)).toEqual([
      "reconcile",
      "sweepAccess",
      "pruneWebhookEvents",
    ]);
  });
});

describe("one cron invocation on the Worker's database", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
  /** The package's poll of a busy lease: one read of the customer row by its reference. */
  const POLL =
    /^select .* from "billing_customers" where "billing_customers"\."customer_ref" = \?/i;

  /**
   * A database that fills every limit, with one row more than each: due,
   * unconfirmed subscriptions whose invoice Stripe calls paid (the dearest
   * reconcile path), customers past their access boundary, and webhook claims
   * past their retention. Billing runs on the Worker's own timings.
   */
  async function filled(options: { readonly busy?: number } = {}) {
    const h = await harness();
    const now = new Date();
    const periodStart = new Date(now.getTime() - DAY_MS);
    const periodEnd = new Date(now.getTime() + 29 * DAY_MS);
    for (let i = 0; i <= CRON_LIMITS.reconcile; i += 1) {
      await h.db.insert(billingCustomers).values({
        id: `bcus_r${i}`,
        customerRef: customerRef(ISSUER, `org_r${i}`),
        providerCustomerId: `cus_r${i}`,
        createdAt: periodStart,
        // A lease another invocation holds, past this one's polling budget.
        accessLockUntil: i < (options.busy ?? 0) ? new Date(now.getTime() + 60_000) : null,
      });
      await h.db.insert(billingSubscriptions).values({
        providerSubscriptionId: `sub_r${i}`,
        customerRef: customerRef(ISSUER, `org_r${i}`),
        planId: "vendor_pro_monthly",
        providerPriceId: "price_vendor_pro_monthly",
        interval: "month",
        status: "active",
        currency: "AUD",
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        fetchStartedAt: periodStart,
      });
      const period = { periodStart: seconds(periodStart), periodEnd: seconds(periodEnd) };
      h.stripe.subscriptions.set(
        `sub_r${i}`,
        subscriptionJson({
          id: `sub_r${i}`,
          customer: `cus_r${i}`,
          latestInvoice: `in_r${i}`,
          ...period,
        }),
      );
      h.stripe.invoices.set(
        `in_r${i}`,
        paidInvoiceJson({ id: `in_r${i}`, subscription: `sub_r${i}`, ...period }),
      );
    }
    for (let i = 0; i <= CRON_LIMITS.sweep; i += 1) {
      await h.db.insert(billingCustomers).values({
        id: `bcus_s${i}`,
        customerRef: customerRef(ISSUER, `org_s${i}`),
        createdAt: periodStart,
        nextAccessBoundaryAt: new Date(now.getTime() - 60_000),
      });
    }
    for (let i = 0; i <= CRON_LIMITS.prune; i += 1) {
      await h.db.insert(billingWebhookEvents).values({
        eventId: `evt_${i}`,
        type: "invoice.paid",
        outcome: "processed",
        receivedAt: new Date(now.getTime() - 31 * DAY_MS),
      });
    }
    return { ...h, now };
  }

  /**
   * One cron run on a fake clock. A busy lease's polls then wait the Worker's
   * own pauses (100 ms doubling to 800 ms, inside a 3 s budget) in no real
   * time, so a slow runner cannot change how many polls fit. Only the pause
   * (`setTimeout`) and the budget's clock (`performance.now`) are faked;
   * Effect's scheduler yields on `setImmediate`, which stays real, so fibers
   * keep running. The clock moves 50 ms at a time until the run settles, and
   * the run fails here if it has not settled after 15 s of faked time.
   */
  async function runOnFakeClock(billing: CronBilling, now: Date) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const run = Effect.runPromise(runCron(billing, now));
      // An object, not a `let`: the callbacks below set it between loop turns.
      const state = { settled: false };
      run.then(
        () => (state.settled = true),
        () => (state.settled = true),
      );
      for (let elapsed = 0; !state.settled && elapsed < 15_000; elapsed += 50) {
        await vi.advanceTimersByTimeAsync(50);
      }
      if (!state.settled)
        throw new Error("the cron run was still pending after 15 s of faked time");
      await run;
    } finally {
      vi.useRealTimers();
    }
  }

  it("stays inside the 50 D1 queries one Workers Free invocation may make", async () => {
    const h = await filled();
    const statements = recordStatements(h.db);
    await Effect.runPromise(runCron(h.billing, h.now));
    // 1 reconcile selection; per subscription 9 (its reconcile mark, the
    // stored subscription and the paid period, 2 each, then the lease, the
    // two reads and the lease's completion); 1 sweep listing; per customer 4
    // (the lease, the two reads, the completion); 1 prune.
    expect(statements).toHaveLength(33);
    expect(statements.length).toBeLessThanOrEqual(50);
    expect(h.stripe.calls).toHaveLength(4);
  });

  it.each([1, 2])("stays inside them with %i lease(s) busy until the last poll", async (busy) => {
    const h = await filled({ busy });
    const polls = new Map<unknown, number>();
    const statements = recordStatements(h.db, (statement, exec) => {
      if (!POLL.test(statement.sql)) return;
      const customer = statement.params[0];
      const count = (polls.get(customer) ?? 0) + 1;
      polls.set(customer, count);
      // The holder lets go just before the seventh poll, the last the budget
      // allows (the next case): every poll is spent, and the full pass still runs.
      if (count === 7 && typeof customer === "string") {
        exec(
          "UPDATE billing_customers SET access_lock_until = NULL WHERE customer_ref = ?",
          customer,
        );
      }
    });
    await runOnFakeClock(h.billing, h.now);
    expect([...polls.values()]).toEqual(Array.from({ length: busy }, () => 7));
    // Each busy customer adds its refused lease and seven polls: 8 more.
    expect(statements).toHaveLength(33 + 8 * busy);
    expect(statements.length).toBeLessThanOrEqual(50);
  });

  it("gives a busy lease up after its seventh poll, and still runs the full pass", async () => {
    const h = await filled({ busy: 1 });
    const polls = new Map<unknown, number>();
    const statements = recordStatements(h.db, (statement) => {
      if (!POLL.test(statement.sql)) return;
      const customer = statement.params[0];
      polls.set(customer, (polls.get(customer) ?? 0) + 1);
    });
    await runOnFakeClock(h.billing, h.now);
    // The holder never lets go: the Worker's budget allows no eighth poll.
    expect([...polls.values()]).toEqual([7]);
    // The refused lease and seven polls stand in for the lease, the two reads
    // and the completion: 4 more.
    expect(statements).toHaveLength(33 + 4);
  });
});
