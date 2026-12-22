import { Temporal } from "@shared/temporal";
import { sql } from "drizzle-orm";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { subscriptionWrite } from "../storage/contract";
import { APP_ORIGIN, counting, createHarness, DAY, flip, run, T0 } from "../support/billing";

type Harness = Awaited<ReturnType<typeof createHarness>>;

const later = (ms: number) => T0.add({ milliseconds: ms });
const activeUntil = (h: Harness, end: Temporal.Instant, fetched = h.now()) =>
  run(
    h.storage.upsertSubscription(
      subscriptionWrite({ currentPeriodEnd: end, fetchStartedAt: fetched }),
      h.now(),
    ),
  );

describe("applying access", () => {
  it("re-runs the hook when a write lands during it, so the last call is current", async () => {
    let calls = 0;
    const seen: boolean[] = [];
    const h: Harness = await createHarness({
      tuning: { accessBudgetMs: 2_000 },
      hooks: {
        onAccess: (decision) =>
          Effect.gen(function* () {
            seen.push(decision.features.workspace.allowed);
            if (calls++ === 0) {
              yield* h.storage.upsertSubscription(
                subscriptionWrite({ status: "canceled", fetchStartedAt: later(1) }),
                h.now(),
              );
            }
          }),
      },
    });
    await run(h.storage.ensureCustomer("org_1", h.now()));
    await activeUntil(h, later(10 * DAY));
    await run(
      h.billing.grant({
        customerRef: "org_1",
        featureId: "reports",
        source: "comp",
        grantedBy: "ops",
        expiresAt: null,
      }),
    );
    expect(seen).toEqual([true, false]);
  });

  it("gives up with AccessBusy when writes keep landing past the budget, leaving the row due", async () => {
    const h: Harness = await createHarness({
      hooks: {
        onAccess: () =>
          h.storage
            .upsertSubscription(
              subscriptionWrite({ fetchStartedAt: Temporal.Now.instant() }),
              h.now(),
            )
            .pipe(Effect.orDie),
      },
      tuning: { accessBudgetMs: 30 },
    });
    await run(h.storage.ensureCustomer("org_1", h.now()));
    const error = await flip(
      h.billing.grant({
        customerRef: "org_1",
        featureId: "workspace",
        source: "comp",
        grantedBy: "ops",
        expiresAt: null,
      }),
    );
    expect(error._tag).toBe("AccessBusy");
    expect(
      (await run(h.storage.findCustomer("org_1")))!.nextAccessBoundaryAt!.epochMilliseconds,
    ).toBeLessThanOrEqual(h.now().epochMilliseconds);
  });

  it("takes over the lease of a holder that died", async () => {
    const h = await createHarness();
    await run(h.storage.ensureCustomer("org_1", h.now()));
    await run(
      h.storage.acquireAccess({ customerRef: "org_1", now: h.now(), until: later(30_000) }),
    );
    h.advance(30_000);
    await run(
      h.billing.grant({
        customerRef: "org_1",
        featureId: "workspace",
        source: "comp",
        grantedBy: "ops",
        expiresAt: null,
      }),
    );
    expect(h.decisions.at(-1)!.features.workspace.reason).toBe("grant");
  });

  it("waits for a live lease, and applies once its holder frees it", async () => {
    const h = await createHarness({ tuning: { accessBudgetMs: 2_000 } });
    await run(h.storage.ensureCustomer("org_1", h.now()));
    const lease = await run(
      h.storage.acquireAccess({ customerRef: "org_1", now: h.now(), until: later(30_000) }),
    );
    expect(lease).not.toBeNull();
    setTimeout(
      () =>
        void run(
          h.storage.releaseAccess({
            customerRef: "org_1",
            token: later(30_000),
            dueAt: h.now(),
            retry: null,
          }),
        ),
      20,
    );
    await run(
      h.billing.grant({
        customerRef: "org_1",
        featureId: "workspace",
        source: "comp",
        grantedBy: "ops",
        expiresAt: null,
      }),
    );
    expect(h.decisions).toHaveLength(1);
  });

  it("takes a lease it waits for from exactly the moment it runs out", async () => {
    const h = await createHarness({ tuning: { accessBudgetMs: 2_000 } });
    await run(h.storage.ensureCustomer("org_1", h.now()));
    await run(
      h.storage.acquireAccess({ customerRef: "org_1", now: h.now(), until: later(30_000) }),
    );
    setTimeout(() => h.advance(30_000), 20);
    await run(
      h.billing.grant({
        customerRef: "org_1",
        featureId: "workspace",
        source: "comp",
        grantedBy: "ops",
        expiresAt: null,
      }),
    );
    expect(h.decisions).toHaveLength(1);
  });

  it("fails busy, and leaves the row due, when a live lease is never freed", async () => {
    const h = await createHarness({ tuning: { accessBudgetMs: 10 } });
    await run(h.storage.ensureCustomer("org_1", h.now()));
    await run(
      h.billing.grant({
        customerRef: "org_1",
        featureId: "workspace",
        source: "comp",
        grantedBy: "ops",
        expiresAt: null,
      }),
    );

    await run(
      h.storage.acquireAccess({ customerRef: "org_1", now: h.now(), until: later(30_000) }),
    );
    expect(
      (await flip(h.billing.revokeGrant({ customerRef: "org_1", featureId: "workspace" })))._tag,
    ).toBe("AccessBusy");
    h.advance(30_000);
    expect(await run(h.storage.listDueCustomers(h.now(), 10))).toEqual(["org_1"]);
  });

  it("stops waiting once another holder's completed application covers its write", async () => {
    const h = await createHarness();
    await run(h.storage.ensureCustomer("org_1", h.now()));
    const held = (ms: number) => ({ customerRef: "org_1", now: h.now(), until: later(ms) });
    const leased = (await run(h.storage.acquireAccess(held(30_000))))!.version;
    const granting = run(
      h.billing.grant({
        customerRef: "org_1",
        featureId: "workspace",
        source: "comp",
        grantedBy: "ops",
        expiresAt: null,
      }),
    );
    for (let i = 0; i < 200; i += 1) {
      if ((await run(h.storage.findCustomer("org_1")))!.accessVersion > leased) break;
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    await run(
      Effect.gen(function* () {
        yield* h.storage.releaseAccess({
          customerRef: "org_1",
          token: later(30_000),
          dueAt: h.now(),
          retry: null,
        });
        const lease = yield* h.storage.acquireAccess(held(60_000));
        yield* h.storage.completeAccess({
          customerRef: "org_1",
          token: later(60_000),
          version: lease!.version,
          boundary: null,
        });
        yield* h.storage.acquireAccess(held(90_000));
      }),
    );
    await granting;
    expect(h.decisions).toHaveLength(0);
  });

  it("frees the lease and leaves the row due when the hook fails", async () => {
    const h = await createHarness({
      hooks: { onAccess: () => Effect.fail("listing table locked") },
    });
    await run(h.storage.ensureCustomer("org_1", h.now()));
    const error = await flip(
      h.billing.grant({
        customerRef: "org_1",
        featureId: "workspace",
        source: "comp",
        grantedBy: "ops",
        expiresAt: null,
      }),
    );
    const row = (await run(h.storage.findCustomer("org_1")))!;
    expect([error._tag, "reason" in error ? error.reason : null, row.accessLockUntil]).toEqual([
      "AccessHookError",
      "failed",
      null,
    ]);
    expect(await run(h.storage.listDueCustomers(h.now(), 10))).toEqual(["org_1"]);
  });

  it("keeps the lease until it expires when the hook outlives its timeout, and aborts the hook", async () => {
    let signal: AbortSignal | undefined;
    const h = await createHarness({
      hooks: {
        onAccess: (_decision, context) =>
          Effect.sync(() => (signal = context.signal)).pipe(Effect.andThen(Effect.never)),
      },
      tuning: { hookTimeoutMs: 10 },
    });
    await run(h.storage.ensureCustomer("org_1", h.now()));
    const error = await flip(
      h.billing.grant({
        customerRef: "org_1",
        featureId: "workspace",
        source: "comp",
        grantedBy: "ops",
        expiresAt: null,
      }),
    );
    const row = (await run(h.storage.findCustomer("org_1")))!;
    expect([error._tag, "reason" in error ? error.reason : null, signal?.aborted]).toEqual([
      "AccessHookError",
      "timeout",
      true,
    ]);
    expect(row.accessLockUntil).not.toBeNull();
    expect(await run(h.storage.listDueCustomers(h.now(), 10))).toEqual([]);
    h.advance(30_000);
    expect(await run(h.storage.listDueCustomers(h.now(), 10))).toEqual(["org_1"]);
  });

  it("polls a busy lease by reading the row alone, backing off, until its budget runs out", async () => {
    const calls = new Map<string, number>();
    const h = await createHarness({
      wrap: counting(calls),
      tuning: { backoffMs: 1, accessBudgetMs: 75 },
    });
    await run(h.storage.ensureCustomer("org_1", h.now()));
    await run(
      h.storage.acquireAccess({ customerRef: "org_1", now: h.now(), until: later(30_000) }),
    );
    expect(
      (
        await flip(
          h.billing.grant({
            customerRef: "org_1",
            featureId: "workspace",
            source: "comp",
            grantedBy: "ops",
            expiresAt: null,
          }),
        )
      )._tag,
    ).toBe("AccessBusy");
    expect(calls.get("acquireAccess")).toBe(1);
    expect((calls.get("findCustomer") ?? 0) <= 9).toBe(true);
  });
});

describe("grants", () => {
  it("creates the customer row, applies, and sets the boundary to the grant's expiry", async () => {
    const h = await createHarness();
    await run(
      h.billing.grant({
        customerRef: "org_new",
        featureId: "workspace",
        source: "comp",
        grantedBy: "ops",
        expiresAt: later(5 * DAY),
      }),
    );
    const row = (await run(h.storage.findCustomer("org_new")))!;
    expect([row.nextAccessBoundaryAt, h.decisions[0]!.features.workspace.allowed]).toEqual([
      later(5 * DAY),
      true,
    ]);
    expect(
      await run(h.billing.revokeGrant({ customerRef: "org_new", featureId: "workspace" })),
    ).toBe(true);
    expect([
      h.decisions.at(-1)!.features.workspace.allowed,
      (await run(h.storage.findCustomer("org_new")))!.nextAccessBoundaryAt,
    ]).toEqual([false, null]);
  });

  it("refuses a feature no plan declares", async () => {
    const h = await createHarness();
    const error = await flip(
      h.billing.grant({
        customerRef: "org_1",
        featureId: "nope" as "workspace",
        source: "comp",
        grantedBy: "ops",
        expiresAt: null,
      }),
    );
    expect(error._tag).toBe("UnknownFeature");
  });
});

describe("check and status", () => {
  it("answer from the database alone", async () => {
    const h = await createHarness();
    await run(h.storage.ensureCustomer("org_1", h.now()));
    await activeUntil(h, later(10 * DAY));
    expect(await run(h.billing.check("org_1", "workspace"))).toEqual({
      allowed: true,
      reason: "subscription",
      status: "active",
      until: later(12 * DAY),
    });
    expect((await run(h.billing.check("org_1", "reports"))).allowed).toBe(false);
    await run(h.billing.status("org_1"));
    expect(h.stripe.calls).toHaveLength(0);
  });

  it.each(["'2099-01-01T00:00:00Z'", "4070908800000000000"])(
    "deny a grant whose stored expiry is %s, not a count of milliseconds",
    async (stored) => {
      const h = await createHarness();
      await run(
        h.billing.grant({
          customerRef: "org_1",
          featureId: "workspace",
          source: "comp",
          grantedBy: "ops",
          expiresAt: later(DAY),
        }),
      );
      expect((await run(h.billing.check("org_1", "workspace"))).allowed).toBe(true);
      h.db.run(sql.raw(`UPDATE "billing_grants" SET "expires_at" = ${stored}`));
      expect((await run(h.billing.check("org_1", "workspace"))).allowed).toBe(false);
    },
  );
});

describe("forgetCustomer", () => {
  const grantWorkspace = (h: Awaited<ReturnType<typeof createHarness>>) =>
    run(
      h.billing.grant({
        customerRef: "org_1",
        featureId: "workspace",
        source: "comp",
        grantedBy: "ops",
        expiresAt: null,
      }),
    );

  it("tells the hook every feature is denied, above every earlier version, then deletes the rows", async () => {
    const mirror = { appliedVersion: -1, allowed: false, rowAtHook: true };
    const h = await createHarness({
      hooks: {
        onAccess: (decision) =>
          Effect.gen(function* () {
            mirror.rowAtHook = (yield* h.storage.findCustomer("org_1")) !== null;
            if (mirror.appliedVersion < decision.version) {
              mirror.appliedVersion = decision.version;
              mirror.allowed = decision.features.workspace.allowed;
            }
          }).pipe(Effect.orDie),
      },
    });
    await grantWorkspace(h);
    expect(mirror.allowed).toBe(true);

    expect(await run(h.billing.forgetCustomer({ customerRef: "org_1" }))).toBe(true);
    expect([mirror.allowed, mirror.rowAtHook]).toEqual([false, true]);
    expect(await run(h.storage.findCustomer("org_1"))).toBeNull();
    expect((await run(h.billing.check("org_1", "workspace"))).allowed).toBe(false);
    expect(await run(h.billing.forgetCustomer({ customerRef: "org_1" }))).toBe(false);
    expect(h.stripe.calls).toEqual([]);

    h.advance(1_000);
    await grantWorkspace(h);
    expect(mirror.allowed).toBe(true);
  });

  const customerAtStripe = async (h: Harness) => {
    await run(
      h.billing.checkout({
        customerRef: "org_1",
        planId: "monthly",
        currency: "AUD",
        successUrl: `${APP_ORIGIN}/done`,
        cancelUrl: `${APP_ORIGIN}/billing`,
      }),
    );
    await activeUntil(h, later(10 * DAY));
    await grantWorkspace(h);
    return (await run(h.storage.findCustomer("org_1")))!.providerCustomerId!;
  };

  const rowsOf = async (h: Harness) => ({
    customer: (await run(h.storage.findCustomer("org_1"))) !== null,
    subscriptions: (await run(h.storage.listSubscriptions("org_1"))).length,
    grants: (await run(h.storage.listGrants("org_1"))).length,
  });

  it("deletes the Stripe customer while its rows still stand, then the rows", async () => {
    const h = await createHarness();
    const stripeId = await customerAtStripe(h);
    const rowsAtDelete: Awaited<ReturnType<typeof rowsOf>>[] = [];
    h.stripe.setIntercept(async (call) => {
      if (call.method === "DELETE") rowsAtDelete.push(await rowsOf(h));
      return undefined;
    });

    expect(await run(h.billing.forgetCustomer({ customerRef: "org_1" }))).toBe(true);
    expect(h.stripe.callsTo("DELETE", `/v1/customers/${stripeId}`)).toHaveLength(1);
    expect(rowsAtDelete).toEqual([{ customer: true, subscriptions: 1, grants: 1 }]);
    expect(h.stripe.customers.has(stripeId)).toBe(false);
    expect(await rowsOf(h)).toEqual({ customer: false, subscriptions: 0, grants: 0 });
  });

  it("keeps every row and frees the lease when Stripe fails the delete, so a retry finishes", async () => {
    const h = await createHarness();
    const stripeId = await customerAtStripe(h);
    h.stripe.setIntercept((call) =>
      call.method === "DELETE" ? new Response("upstream down", { status: 503 }) : undefined,
    );
    expect((await flip(h.billing.forgetCustomer({ customerRef: "org_1" })))._tag).toBe(
      "BillingProviderError",
    );
    expect(await rowsOf(h)).toEqual({ customer: true, subscriptions: 1, grants: 1 });
    expect(h.stripe.customers.has(stripeId)).toBe(true);

    h.stripe.setIntercept(() => undefined);
    expect(await run(h.billing.forgetCustomer({ customerRef: "org_1" }))).toBe(true);
    expect(h.stripe.customers.has(stripeId)).toBe(false);
    expect(await rowsOf(h)).toEqual({ customer: false, subscriptions: 0, grants: 0 });
  });

  it("counts a Stripe customer already gone as deleted", async () => {
    const h = await createHarness();
    const stripeId = await customerAtStripe(h);
    h.stripe.customers.delete(stripeId);
    expect(await run(h.billing.forgetCustomer({ customerRef: "org_1" }))).toBe(true);
    expect(h.stripe.callsTo("DELETE", `/v1/customers/${stripeId}`)).toHaveLength(1);
    expect(await rowsOf(h)).toEqual({ customer: false, subscriptions: 0, grants: 0 });
  });

  it("deletes the Stripe customer a checkout records between the erasure's read and its deletes", async () => {
    let raced = false;
    const h: Harness = await createHarness({
      wrap: (storage) => ({
        ...storage,
        forgetCustomer: (input) =>
          Effect.gen(function* () {
            if (!raced) {
              raced = true;
              const row = (yield* storage.findCustomer(input.customerRef))!;
              h.stripe.customers.add("cus_raced");
              yield* storage.setProviderCustomerId(row.id, "cus_raced");
            }
            return yield* storage.forgetCustomer(input);
          }),
      }),
    });
    await grantWorkspace(h);

    expect(await run(h.billing.forgetCustomer({ customerRef: "org_1" }))).toBe(true);
    expect(raced).toBe(true);
    expect(h.stripe.callsTo("DELETE", "/v1/customers/cus_raced")).toHaveLength(1);
    expect(await run(h.storage.findCustomerByProviderId("cus_raced"))).toBeNull();
    expect(await rowsOf(h)).toEqual({ customer: false, subscriptions: 0, grants: 0 });
  });

  it("deletes nothing while another process holds the lease, and fails busy", async () => {
    const h = await createHarness({ tuning: { accessBudgetMs: 10 } });
    await grantWorkspace(h);
    const decisions = h.decisions.length;
    await run(
      h.storage.acquireAccess({ customerRef: "org_1", now: h.now(), until: later(30_000) }),
    );
    expect((await flip(h.billing.forgetCustomer({ customerRef: "org_1" })))._tag).toBe(
      "AccessBusy",
    );
    expect((await run(h.storage.listGrants("org_1"))).length).toBe(1);
    expect(h.decisions.length).toBe(decisions);
  });
});
