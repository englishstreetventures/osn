import { describe, expect, it } from "bun:test";

import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import {
  type BillingBinding,
  BillingRefused,
  createBillingClient,
} from "../../src/services/billing";
import { captureLogs } from "../test-helpers/capture-logs";

/**
 * The billing client over the `BILLING` service binding. Each case is one way
 * a call can fail or answer, listed before the client was written; the
 * enquiry path and the routes build on these answers.
 */

const ISSUER = "https://id.musubi.test";
const ORG = "org_bloom";

interface Calls {
  check: Array<[string, string]>;
  checkout: unknown[];
  portal: unknown[];
}

/** Every method's answer when a case names none: the Worker could not say. */
const UNAVAILABLE = { ok: false, error: "unavailable" } as const;

/** A binding answering as `over` says, and `unavailable` elsewhere, recording what it was asked. */
function binding(over: Partial<BillingBinding>): { b: BillingBinding; calls: Calls } {
  const calls: Calls = { check: [], checkout: [], portal: [] };
  const b: BillingBinding = {
    check: (ref, feature) => {
      calls.check.push([ref, feature]);
      return over.check ? over.check(ref, feature) : Promise.resolve(UNAVAILABLE);
    },
    status: (ref) => (over.status ? over.status(ref) : Promise.resolve(UNAVAILABLE)),
    checkout: (input) => {
      calls.checkout.push(input);
      return over.checkout ? over.checkout(input) : Promise.resolve(UNAVAILABLE);
    },
    portal: (input) => {
      calls.portal.push(input);
      return over.portal ? over.portal(input) : Promise.resolve(UNAVAILABLE);
    },
    catalogue: () => (over.catalogue ? over.catalogue() : Promise.resolve(UNAVAILABLE)),
  };
  return { b, calls };
}

const holds = (b: BillingBinding | undefined, issuer = ISSUER) =>
  Effect.runPromise(createBillingClient(b, issuer).holdsVendorPro(ORG));

describe("createBillingClient: holdsVendorPro", () => {
  it("answers yes when the Worker allows vendor_pro", async () => {
    const { b, calls } = binding({
      check: async () => ({
        ok: true,
        allowed: true,
        reason: "subscription",
        status: "active",
        until: null,
      }),
    });
    expect(await holds(b)).toBe("yes");
    expect(calls.check).toEqual([[`${ISSUER}:${ORG}`, "vendor_pro"]]);
  });

  it("answers no when the Worker denies it", async () => {
    const { b } = binding({
      check: async () => ({ ok: true, allowed: false, reason: "none", status: null, until: null }),
    });
    expect(await holds(b)).toBe("no");
  });

  it("answers unavailable when the Worker refuses the call", async () => {
    const { b } = binding({});
    expect(await holds(b)).toBe("unavailable");
  });

  it("answers unavailable when the call throws", async () => {
    const { b } = binding({ check: () => Promise.reject(new Error("binding gone")) });
    expect(await holds(b)).toBe("unavailable");
  });

  it("answers unavailable, after its timeout, when the call never settles", async () => {
    const { b } = binding({ check: () => new Promise(() => {}) });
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

  it("answers unavailable when no binding is bound", async () => {
    expect(await holds(undefined)).toBe("unavailable");
  });

  it("writes no log line of its own for any failure", async () => {
    const logs = await captureLogs(async () => {
      await holds(binding({ check: async () => ({ ok: false, error: "invalid_ref" }) }).b);
      await holds(binding({ check: () => Promise.reject(new Error(`${ISSUER}:${ORG}`)) }).b);
      await holds(undefined);
    });
    expect(logs).toBe("");
  });
});

describe("createBillingClient: checkout and portal", () => {
  const urls = {
    successUrl: "https://vendor.cire.test/billing?checkout=done",
    cancelUrl: "https://vendor.cire.test/billing?checkout=cancelled",
  };

  it("sends the reference <issuer origin>:<org id>, whatever path or trailing slash the issuer carries", async () => {
    for (const issuer of [ISSUER, `${ISSUER}/`, `${ISSUER}/oidc/`]) {
      const { b, calls } = binding({
        checkout: async () => ({ ok: true, url: "https://stripe.test/c", reused: false }),
        portal: async () => ({ ok: true, url: "https://stripe.test/p" }),
      });
      const client = createBillingClient(b, issuer);
      await Effect.runPromise(
        client.checkout(ORG, { plan: "vendor_pro_monthly", currency: "AUD", ...urls }),
      );
      await Effect.runPromise(client.portal(ORG, "https://vendor.cire.test/billing"));
      expect(calls.checkout).toEqual([
        { ref: `${ISSUER}:${ORG}`, plan: "vendor_pro_monthly", currency: "AUD", ...urls },
      ]);
      expect(calls.portal).toEqual([
        { ref: `${ISSUER}:${ORG}`, returnUrl: "https://vendor.cire.test/billing" },
      ]);
    }
  });

  it("fails BillingRefused with the Worker's reason, and with unavailable when the call throws", async () => {
    const refused = await Effect.runPromise(
      Effect.flip(
        createBillingClient(
          binding({ checkout: async () => ({ ok: false, error: "already_subscribed" }) }).b,
          ISSUER,
        ).checkout(ORG, { plan: "vendor_pro_monthly", currency: "AUD", ...urls }),
      ),
    );
    expect(refused).toBeInstanceOf(BillingRefused);
    expect(refused).toMatchObject({ method: "checkout", reason: "already_subscribed" });
    const thrown = await Effect.runPromise(
      Effect.flip(
        createBillingClient(
          binding({ portal: () => Promise.reject(new Error("down")) }).b,
          ISSUER,
        ).portal(ORG, "https://vendor.cire.test/billing"),
      ),
    );
    expect(thrown).toMatchObject({ method: "portal", reason: "unavailable" });
  });
});
