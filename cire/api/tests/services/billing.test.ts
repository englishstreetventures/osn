import { describe, expect, it } from "bun:test";

import { Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { CIRE_METRICS } from "../../src/metrics";
import {
  askVendorPro,
  type BillingBinding,
  BillingRefused,
  createBillingClient,
  vendorBillingFlags,
} from "../../src/services/billing";
import { fakeBillingBinding } from "../test-helpers/billing-binding";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";

/**
 * The billing client over the `BILLING` service binding. Each case is one way
 * a call can fail or answer, listed before the client was written; the
 * enquiry path and the routes build on these answers.
 */

const ISSUER = "https://id.musubi.test";
const ORG = "org_bloom";

const holds = (b: BillingBinding | undefined, issuer = ISSUER) =>
  Effect.runPromise(createBillingClient(b, issuer).holdsVendorPro(ORG));

describe("createBillingClient: holdsVendorPro", () => {
  it("answers yes when the Worker allows vendor_pro", async () => {
    const { binding: b, calls } = fakeBillingBinding({
      check: async () => ({
        ok: true,
        allowed: true,
        reason: "subscription",
        status: "active",
        until: null,
      }),
    });
    expect(await holds(b)).toBe("yes");
    expect(calls).toEqual([
      { method: "check", input: { ref: `${ISSUER}:${ORG}`, feature: "vendor_pro" } },
    ]);
  });

  it("answers no when the Worker denies it", async () => {
    const { binding: b } = fakeBillingBinding({
      check: async () => ({ ok: true, allowed: false, reason: "none", status: null, until: null }),
    });
    expect(await holds(b)).toBe("no");
  });

  it("answers unavailable when the Worker refuses the call", async () => {
    const { binding: b } = fakeBillingBinding({});
    expect(await holds(b)).toBe("unavailable");
  });

  it("answers unavailable when the call throws", async () => {
    const { binding: b } = fakeBillingBinding({
      check: () => Promise.reject(new Error("binding gone")),
    });
    expect(await holds(b)).toBe("unavailable");
  });

  it("answers unavailable, after its timeout, when the call never settles", async () => {
    const { binding: b } = fakeBillingBinding({ check: () => new Promise(() => {}) });
    const answer = await Effect.runPromise(
      Effect.gen(function* () {
        const asking = yield* Effect.forkChild(createBillingClient(b, ISSUER).holdsVendorPro(ORG));
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        yield* TestClock.adjust("2999 millis");
        expect(asking.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust("1 millis");
        return yield* Fiber.join(asking);
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(answer).toBe("unavailable");
  });

  it("answers unavailable, calling nothing, when the issuer is not a URL", async () => {
    const { binding: b, calls } = fakeBillingBinding({
      check: async () => ({
        ok: true,
        allowed: true,
        reason: "subscription",
        status: "active",
        until: null,
      }),
    });
    expect(await holds(b, "id.musubi.test")).toBe("unavailable");
    expect(calls).toEqual([]);
  });

  it("answers unavailable when no binding is bound", async () => {
    expect(await holds(undefined)).toBe("unavailable");
  });

  it("writes no log line of its own for any failure", async () => {
    const logs = await captureLogs(async () => {
      await holds(
        fakeBillingBinding({ check: async () => ({ ok: false, error: "invalid_ref" }) }).binding,
      );
      await holds(
        fakeBillingBinding({ check: () => Promise.reject(new Error(`${ISSUER}:${ORG}`)) }).binding,
      );
      await holds(undefined);
    });
    expect(logs).toBe("");
  });
});

describe("askVendorPro", () => {
  const allowed = {
    ok: true,
    allowed: true,
    reason: "subscription",
    status: "active",
    until: null,
  } as const;

  it("asks once more when the first call fails at once", async () => {
    let asked = 0;
    const { binding: b, calls } = fakeBillingBinding({
      check: () => {
        asked += 1;
        return asked === 1 ? Promise.reject(new Error("binding blip")) : Promise.resolve(allowed);
      },
    });
    expect(await Effect.runPromise(askVendorPro(createBillingClient(b, ISSUER), ORG))).toBe("yes");
    expect(calls).toHaveLength(2);
  });

  it("does not ask again after a call that timed out: one call, unavailable after one timeout", async () => {
    const { binding: b, calls } = fakeBillingBinding({ check: () => new Promise(() => {}) });
    const settled = await Effect.runPromise(
      Effect.gen(function* () {
        const asking = yield* Effect.forkChild(askVendorPro(createBillingClient(b, ISSUER), ORG));
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        yield* TestClock.adjust("3000 millis");
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        return asking.pollUnsafe();
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(settled && Exit.isSuccess(settled) && settled.value).toBe("unavailable");
    expect(calls).toHaveLength(1);
  });

  it("gives the second call only what is left of the first call's time", async () => {
    let failFirst: (error: Error) => void = () => {};
    const { binding: b, calls } = fakeBillingBinding({
      check: () =>
        calls.length === 1
          ? new Promise((_, reject) => {
              failFirst = reject;
            })
          : new Promise(() => {}),
    });
    const [early, settled] = await Effect.runPromise(
      Effect.gen(function* () {
        const asking = yield* Effect.forkChild(askVendorPro(createBillingClient(b, ISSUER), ORG));
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        yield* TestClock.adjust("1000 millis");
        failFirst(new Error("binding blip"));
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        // Two seconds were left when the first call failed; one has gone.
        yield* TestClock.adjust("1999 millis");
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        const beforeTheEnd = asking.pollUnsafe();
        yield* TestClock.adjust("1 millis");
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        return [beforeTheEnd, asking.pollUnsafe()] as const;
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(calls).toHaveLength(2);
    expect(early).toBeUndefined();
    expect(settled && Exit.isSuccess(settled) && settled.value).toBe("unavailable");
  });
});

describe("createBillingClient: checkout and portal", () => {
  const urls = {
    successUrl: "https://vendor.cire.test/billing?checkout=done",
    cancelUrl: "https://vendor.cire.test/billing?checkout=cancelled",
  };

  it("sends the reference <issuer origin>:<org id>, whatever path or trailing slash the issuer carries", async () => {
    for (const issuer of [ISSUER, `${ISSUER}/`, `${ISSUER}/oidc/`]) {
      const { binding: b, calls } = fakeBillingBinding({
        checkout: async () => ({ ok: true, url: "https://stripe.test/c", reused: false }),
        portal: async () => ({ ok: true, url: "https://stripe.test/p" }),
      });
      const client = createBillingClient(b, issuer);
      await Effect.runPromise(
        client.checkout(ORG, { plan: "vendor_pro_monthly", currency: "AUD", ...urls }),
      );
      await Effect.runPromise(client.portal(ORG, "https://vendor.cire.test/billing"));
      expect(calls).toEqual([
        {
          method: "checkout",
          input: { ref: `${ISSUER}:${ORG}`, plan: "vendor_pro_monthly", currency: "AUD", ...urls },
        },
        {
          method: "portal",
          input: { ref: `${ISSUER}:${ORG}`, returnUrl: "https://vendor.cire.test/billing" },
        },
      ]);
    }
  });

  it("fails BillingRefused with the Worker's reason, and with unavailable when the call throws", async () => {
    const refused = await Effect.runPromise(
      Effect.flip(
        createBillingClient(
          fakeBillingBinding({ checkout: async () => ({ ok: false, error: "already_subscribed" }) })
            .binding,
          ISSUER,
        ).checkout(ORG, { plan: "vendor_pro_monthly", currency: "AUD", ...urls }),
      ),
    );
    expect(refused).toBeInstanceOf(BillingRefused);
    expect(refused).toMatchObject({ method: "checkout", reason: "already_subscribed" });
    const thrown = await Effect.runPromise(
      Effect.flip(
        createBillingClient(
          fakeBillingBinding({ portal: () => Promise.reject(new Error("down")) }).binding,
          ISSUER,
        ).portal(ORG, "https://vendor.cire.test/billing"),
      ),
    );
    expect(thrown).toMatchObject({ method: "portal", reason: "unavailable" });
  });
});

describe("createBillingClient: what it counts", () => {
  type Outcome = "ok" | "refused" | "unavailable";
  const count = (method: string, outcome: Outcome) =>
    counterValue(CIRE_METRICS.billingCalls, { method, outcome });

  it("counts each call once, by method and outcome", async () => {
    const { binding: b } = fakeBillingBinding({
      check: async () => ({
        ok: true,
        allowed: false,
        reason: "none",
        status: null,
        until: null,
      }),
      status: async () => ({ ok: false, error: "invalid_ref" }),
      catalogue: () => Promise.reject(new Error("down")),
    });
    const client = createBillingClient(b, ISSUER);
    const cases = [
      ["check", "ok"],
      ["status", "refused"],
      ["catalogue", "unavailable"],
    ] as const;
    const before = await Promise.all(cases.map(([method, outcome]) => count(method, outcome)));

    expect(await Effect.runPromise(client.holdsVendorPro(ORG))).toBe("no");
    expect(await Effect.runPromise(Effect.flip(client.status(ORG)))).toMatchObject({
      method: "status",
      reason: "invalid_ref",
    });
    expect(await Effect.runPromise(Effect.flip(client.catalogue()))).toMatchObject({
      method: "catalogue",
      reason: "unavailable",
    });

    const after = await Promise.all(cases.map(([method, outcome]) => count(method, outcome)));
    expect(after).toEqual(before.map((n) => n + 1));
  });
});

describe("vendorBillingFlags", () => {
  it("turns a flag on only for the exact text true", () => {
    expect(
      vendorBillingFlags({
        VENDOR_BILLING_CHECKOUT_ENABLED: "true",
        VENDOR_BILLING_ENFORCED: "true",
        VENDOR_BILLING_INR_ENABLED: "true",
      }),
    ).toEqual({ checkoutEnabled: true, enforced: true, inrEnabled: true });
    for (const off of [undefined, "", "false", "TRUE", "1", " true"]) {
      expect(
        vendorBillingFlags({
          VENDOR_BILLING_CHECKOUT_ENABLED: off,
          VENDOR_BILLING_ENFORCED: off,
          VENDOR_BILLING_INR_ENABLED: off,
        }),
      ).toEqual({ checkoutEnabled: false, enforced: false, inrEnabled: false });
    }
  });

  it("reads each flag from its own variable", () => {
    expect(vendorBillingFlags({ VENDOR_BILLING_CHECKOUT_ENABLED: "true" })).toEqual({
      checkoutEnabled: true,
      enforced: false,
      inrEnabled: false,
    });
    expect(vendorBillingFlags({ VENDOR_BILLING_ENFORCED: "true" })).toEqual({
      checkoutEnabled: false,
      enforced: true,
      inrEnabled: false,
    });
    expect(vendorBillingFlags({ VENDOR_BILLING_INR_ENABLED: "true" })).toEqual({
      checkoutEnabled: false,
      enforced: false,
      inrEnabled: true,
    });
  });
});
