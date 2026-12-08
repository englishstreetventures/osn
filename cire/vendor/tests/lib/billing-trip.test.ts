// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

import { openPortal, startCheckout } from "../../src/lib/billing-checkout";
import {
  BILLING_TRIP_MAX_AGE_MS,
  rememberBillingTrip,
  takeBillingTrip,
} from "../../src/lib/billing-trip";

/**
 * The record of a trip to Stripe, which alone decides which organisation a
 * return opens (F25, F26, F28, F29 in NEW-FEAT.md). The key is written out here:
 * the portal's keys are `cire.vendor.*` (DESIGN.md §Storage keys).
 */

const KEY = "cire.vendor.billing-trip";
const NOW = Date.parse("2026-12-08T09:00:00Z");
const HOUR = 60 * 60 * 1000;

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

/** sessionStorage as a browser with blocked site data has it: every call throws. */
const refusingStorage = () => {
  const refuse = () => {
    throw new DOMException("blocked", "SecurityError");
  };
  vi.stubGlobal("sessionStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
};

describe("rememberBillingTrip", () => {
  it("writes the organisation and the time it left, under the portal's own key", () => {
    rememberBillingTrip("org_bloom", NOW);
    expect(JSON.parse(sessionStorage.getItem(KEY)!)).toEqual({
      orgId: "org_bloom",
      startedAt: NOW,
    });
  });

  it("F29 writes nothing, and throws nothing, where sessionStorage refuses", () => {
    refusingStorage();
    expect(() => rememberBillingTrip("org_bloom", NOW)).not.toThrow();
  });
});

describe("takeBillingTrip", () => {
  it("answers the organisation of a trip up to a day old, and deletes the record", () => {
    rememberBillingTrip("org_bloom", NOW);
    expect(takeBillingTrip(NOW + BILLING_TRIP_MAX_AGE_MS)).toEqual({ orgId: "org_bloom" });
    expect(sessionStorage.getItem(KEY)).toBeNull();
    // Taken once: the same return cannot be honoured twice.
    expect(takeBillingTrip(NOW + HOUR)).toBeNull();
  });

  it("F25 holds a trip for one day exactly, Checkout's own expiry", () => {
    const DAY = 24 * HOUR;
    rememberBillingTrip("org_bloom", NOW);
    expect(takeBillingTrip(NOW + DAY)).toEqual({ orgId: "org_bloom" });
    rememberBillingTrip("org_bloom", NOW);
    expect(takeBillingTrip(NOW + DAY + 1)).toBeNull();
  });

  it("answers nothing when no trip was noted", () => {
    expect(takeBillingTrip(NOW)).toBeNull();
  });

  it.each([
    ["a day and a moment old", NOW - BILLING_TRIP_MAX_AGE_MS - 1],
    ["dated after now", NOW + 1],
  ])("F25 ignores, and deletes, a record %s", (_label, startedAt) => {
    sessionStorage.setItem(KEY, JSON.stringify({ orgId: "org_bloom", startedAt }));
    expect(takeBillingTrip(NOW)).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it.each([
    ["not JSON", "{org_bloom"],
    ["not an object", JSON.stringify("org_bloom")],
    ["null", "null"],
    ["with no organisation", JSON.stringify({ startedAt: NOW })],
    ["with an empty organisation", JSON.stringify({ orgId: "", startedAt: NOW })],
    ["with a number for the organisation", JSON.stringify({ orgId: 7, startedAt: NOW })],
    ["with no time", JSON.stringify({ orgId: "org_bloom" })],
    ["with the time as text", JSON.stringify({ orgId: "org_bloom", startedAt: String(NOW) })],
  ])("F26 ignores, and deletes, a record %s", (_label, raw) => {
    sessionStorage.setItem(KEY, raw);
    expect(takeBillingTrip(NOW)).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("F29 answers nothing where sessionStorage refuses", () => {
    refusingStorage();
    expect(takeBillingTrip(NOW)).toBeNull();
  });
});

describe("leaving for Stripe", () => {
  const answer =
    (body: unknown, status = 200) =>
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });

  it("F28 notes the organisation as Checkout and the portal leave, and not before", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    const go = vi.fn(() => {
      // Written by the time the page goes, so the return can read it.
      expect(JSON.parse(sessionStorage.getItem(KEY)!)).toEqual({
        orgId: "org_bloom",
        startedAt: NOW,
      });
    });
    await startCheckout(
      answer({ url: "https://checkout.stripe.com/c/pay/cs_1" }),
      "org_bloom",
      "vendor_pro_monthly",
      "AUD",
      go,
    );
    expect(go).toHaveBeenCalledOnce();

    sessionStorage.clear();
    await openPortal(answer({ url: "https://billing.stripe.com/p/session/1" }), "org_bloom", go);
    expect(go).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a refusal", answer({ error: "already_subscribed" }, 409)],
    ["an address that is not Stripe's", answer({ url: "https://evil.example/c" })],
  ])("F28 notes nothing on %s", async (_label, authFetch) => {
    const go = vi.fn();
    await startCheckout(authFetch, "org_bloom", "vendor_pro_monthly", "AUD", go).catch(() => {});
    await openPortal(authFetch, "org_bloom", go).catch(() => {});
    expect(go).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});
