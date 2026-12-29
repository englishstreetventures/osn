import { AuthExpiredError } from "@shared/rp-auth";
import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lockedCurrency, openPortal, startCheckout } from "../../src/lib/billing-checkout";
import {
  BadRedirectError,
  type BillingRead,
  type BillingSubscription,
  billingError,
  billingState,
  BillingRequestError,
  fetchBilling,
  pollUntilActive,
} from "../../src/lib/billing-store";
import { CIRE_API_URL } from "../../src/lib/osn";
import fixture from "../fixtures/billing-read.json";

type AuthFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const NOW = isoToEpochMilliseconds("2026-12-08T12:00:00Z");

const sub = (over: Partial<BillingSubscription> = {}): BillingSubscription => ({
  planId: "vendor_pro_monthly",
  status: "active",
  interval: "month",
  currency: "AUD",
  currentPeriodEnd: "2027-01-01T12:00:00.000Z",
  trialEnd: null,
  cancelAtPeriodEnd: false,
  pastDueSince: null,
  currentPeriodPaid: true,
  ...over,
});

const free = (over: Partial<BillingRead["status"]> = {}): BillingRead => ({
  status: {
    subscriptions: [],
    grants: [],
    features: { vendor_pro: { allowed: false, reason: "none", status: null, until: null } },
    ...over,
  },
  plans: fixture.plans,
  canManage: true,
  enforced: false,
});

function recording(...answers: Array<Response | Error>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const authFetch: AuthFetch = async (input, init) => {
    calls.push({ url: String(input), init });
    const next = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (next instanceof Error) throw next;
    return next.clone();
  };
  return { authFetch, calls };
}

describe("fetchBilling", () => {
  it("F4 reads GET /api/vendor/orgs/<encoded id>/billing", async () => {
    const { authFetch, calls } = recording(json(fixture));
    await fetchBilling(authFetch, "org a/b#c");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${CIRE_API_URL}/api/vendor/orgs/org%20a%2Fb%23c/billing`);
    expect(calls[0]!.init?.method ?? "GET").toBe("GET");
  });

  it("F5 decodes the read cire-api answers, and reads it as a trial", async () => {
    const { authFetch } = recording(json(fixture));
    const read = await fetchBilling(authFetch, "org_bloom");
    expect(read).toEqual(fixture);
    expect(billingState(read, NOW)).toEqual({
      kind: "trial",
      ends: isoToEpochMilliseconds("2026-12-15T00:00:00.000Z"),
      interval: "month",
    });
  });

  it("F6 names each failure: 404 not mounted, 503 billing_unavailable, 429 by status, 401 auth", async () => {
    const kindOf = async (answer: Response | Error) => {
      const { authFetch } = recording(answer);
      const err = await fetchBilling(authFetch, "o1").catch((e: unknown) => e);
      return billingError(err).kind;
    };
    expect(await kindOf(json({ error: "not_found" }, 404))).toBe("not_mounted");
    expect(await kindOf(new Response("Not Found", { status: 404 }))).toBe("not_mounted");
    expect(await kindOf(json({ error: "billing_unavailable" }, 503))).toBe("billing_unavailable");
    expect(await kindOf(json({ error: "Too many requests" }, 429))).toBe("rate_limited");
    expect(await kindOf(new AuthExpiredError())).toBe("auth");
    expect(await kindOf(json({ error: "unauthorised" }, 401))).toBe("auth");
    expect(await kindOf(json({ error: "Internal error" }, 500))).toBe("unknown");
    expect(await kindOf(new TypeError("Failed to fetch"))).toBe("unknown");
  });

  it("F6 gives every refusal code plain words of its own, and no code reaches the screen", () => {
    const codes = [
      "checkout_disabled",
      "already_subscribed",
      "checkout_in_flight",
      "no_billing_customer",
      "forbidden",
      "not_org_member",
      "currency_refused",
      "unknown_plan",
      "plan_unavailable",
      "return_url_refused",
      "invalid_ref",
      "billing_unavailable",
      "rate_limiter_unavailable",
    ];
    for (const code of codes) {
      const status = code === "billing_unavailable" ? 503 : 409;
      const { kind, message } = billingError(new BillingRequestError(status, code));
      expect(kind).toBe(code);
      expect(message).not.toContain("_");
      expect(message.length).toBeGreaterThan(10);
    }
    for (const err of [
      new AuthExpiredError(),
      new BadRedirectError(),
      new BillingRequestError(401, null),
      new BillingRequestError(429, null),
      new BillingRequestError(404, null),
      new BillingRequestError(500, null),
      new TypeError("Failed to fetch"),
    ]) {
      const { message } = billingError(err);
      expect(message).not.toContain("_");
      expect(message.length).toBeGreaterThan(10);
    }
    const strange = billingError(new BillingRequestError(409, "<b>raw_server_code</b>"));
    expect(strange.kind).toBe("unknown");
    expect(strange.message).not.toContain("raw_server_code");
  });
});

describe("startCheckout", () => {
  it("F7 posts { plan, currency } and goes to the Checkout URL Stripe answers", async () => {
    const { authFetch, calls } = recording(json({ url: "https://checkout.stripe.com/c/pay/cs_1" }));
    const go = vi.fn();
    await startCheckout(authFetch, "o1", "vendor_pro_annual", "INR", go);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${CIRE_API_URL}/api/vendor/orgs/o1/billing/checkout`);
    expect(calls[0]!.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      plan: "vendor_pro_annual",
      currency: "INR",
    });
    expect(go).toHaveBeenCalledExactlyOnceWith("https://checkout.stripe.com/c/pay/cs_1");
  });

  it.each([
    ["another host", "https://evil.example/c"],
    ["a host that only ends in Stripe's", "https://checkout.stripe.com.evil.example/c"],
    ["plain http", "http://checkout.stripe.com/c"],
    ["a script", "javascript:alert(1)"],
    ["the portal's host", "https://billing.stripe.com.evil.example/p"],
    ["Stripe's host on another port", "https://checkout.stripe.com:8443/c"],
    ["Stripe's host with a login in it", "https://evil@checkout.stripe.com.evil.example/c"],
    ["no URL", undefined],
  ])("F7 goes nowhere when the answer is %s", async (_label, url) => {
    const { authFetch } = recording(json({ url }));
    const go = vi.fn();
    const err = await startCheckout(authFetch, "o1", "vendor_pro_monthly", "AUD", go).catch(
      (e: unknown) => e,
    );
    expect(billingError(err).kind).toBe("bad_redirect");
    expect(go).not.toHaveBeenCalled();
  });

  it.each([
    ["not JSON", new Response("<html>ok</html>", { status: 200 })],
    ["JSON null", json(null)],
  ])("F7 goes nowhere when the answer is %s", async (_label, answer) => {
    const { authFetch } = recording(answer);
    const go = vi.fn();
    const err = await startCheckout(authFetch, "o1", "vendor_pro_monthly", "AUD", go).catch(
      (e: unknown) => e,
    );
    expect(billingError(err).kind).toBe("bad_redirect");
    expect(go).not.toHaveBeenCalled();
  });

  it("F7 goes nowhere when cire-api refuses", async () => {
    const { authFetch } = recording(json({ error: "already_subscribed" }, 409));
    const go = vi.fn();
    const err = await startCheckout(authFetch, "o1", "vendor_pro_monthly", "AUD", go).catch(
      (e: unknown) => e,
    );
    expect(billingError(err).kind).toBe("already_subscribed");
    expect(go).not.toHaveBeenCalled();
  });
});

describe("openPortal", () => {
  it("F8 posts to the portal route and goes to the portal URL Stripe answers", async () => {
    const { authFetch, calls } = recording(json({ url: "https://billing.stripe.com/p/session/1" }));
    const go = vi.fn();
    await openPortal(authFetch, "o1", go);
    expect(calls[0]!.url).toBe(`${CIRE_API_URL}/api/vendor/orgs/o1/billing/portal`);
    expect(calls[0]!.init?.method).toBe("POST");
    expect(go).toHaveBeenCalledExactlyOnceWith("https://billing.stripe.com/p/session/1");
  });

  it("F8 goes nowhere for an address that is not Stripe's, or a refusal", async () => {
    for (const answer of [
      json({ url: "javascript:alert(1)" }),
      json({ url: "https://evil.example/p" }),
      json({ error: "no_billing_customer" }, 409),
    ]) {
      const { authFetch } = recording(answer);
      const go = vi.fn();
      await openPortal(authFetch, "o1", go).catch(() => {});
      expect(go).not.toHaveBeenCalled();
    }
  });
});

describe("pollUntilActive", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const DELAYS = [1_000, 2_000, 4_000, 8_000, 8_000];

  it("F9 ends active once a subscription that is not over appears, and reads no more", async () => {
    const { authFetch, calls } = recording(
      json(free()),
      json(free({ subscriptions: [sub({ status: "trialing" })] })),
    );
    const seen: BillingRead[] = [];
    const done = pollUntilActive(authFetch, "o1", {
      delays: DELAYS,
      onRead: (read) => seen.push(read),
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await done).toBe("active");
    expect(calls).toHaveLength(2);
    expect(seen).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(2);
  });

  it("F9 ends processing after the last delay, five reads in about 23 seconds", async () => {
    const { authFetch, calls } = recording(json(free()));
    const done = pollUntilActive(authFetch, "o1", { delays: DELAYS });
    await vi.advanceTimersByTimeAsync(22_999);
    expect(calls).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(await done).toBe("processing");
    expect(calls).toHaveLength(5);
  });

  it("F9 ends rate_limited at once on a 429, and reads no more", async () => {
    const { authFetch, calls } = recording(json({ error: "Too many requests" }, 429));
    const done = pollUntilActive(authFetch, "o1", { delays: DELAYS });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await done).toBe("rate_limited");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
  });

  it("F9 reads nothing once aborted", async () => {
    const { authFetch, calls } = recording(json(free()));
    const abort = new AbortController();
    const done = pollUntilActive(authFetch, "o1", { delays: DELAYS, signal: abort.signal });
    await vi.advanceTimersByTimeAsync(1_000);
    abort.abort();
    await vi.advanceTimersByTimeAsync(60_000);
    await done;
    expect(calls).toHaveLength(1);
  });

  it("F9 does not end active on a failed read, nor on a comp grant alone", async () => {
    const granted = free({
      grants: [{ featureId: "vendor_pro", expiresAt: null }],
      features: { vendor_pro: { allowed: true, reason: "grant", status: null, until: null } },
    });
    const { authFetch, calls } = recording(
      json({ error: "billing_unavailable" }, 503),
      new TypeError("Failed to fetch"),
      json(granted),
    );
    const done = pollUntilActive(authFetch, "o1", { delays: DELAYS });
    await vi.advanceTimersByTimeAsync(23_000);
    expect(await done).toBe("processing");
    expect(calls).toHaveLength(5);
  });

  it("F9 does not end active on a subscription that is over", async () => {
    const { authFetch } = recording(json(free({ subscriptions: [sub({ status: "canceled" })] })));
    const done = pollUntilActive(authFetch, "o1", { delays: DELAYS });
    await vi.advanceTimersByTimeAsync(23_000);
    expect(await done).toBe("processing");
  });

  it("F9 hands an expired session to the caller", async () => {
    const { authFetch, calls } = recording(new AuthExpiredError());
    const done = pollUntilActive(authFetch, "o1", { delays: DELAYS }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(billingError(await done).kind).toBe("auth");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
  });
});

describe("billingState", () => {
  const access = (
    allowed: boolean,
    reason: "subscription" | "trial" | "grace" | "grant" | "none",
    status: string | null,
    until: string | null,
  ) => ({ vendor_pro: { allowed, reason, status, until } });

  it("F10 free: nothing ever subscribed and no grant", () => {
    expect(billingState(free(), NOW)).toEqual({ kind: "free" });
  });

  it("F10 trial, and active with its renewal and interval", () => {
    expect(
      billingState(
        free({
          subscriptions: [sub({ status: "trialing", trialEnd: "2026-12-20T12:00:00.000Z" })],
          features: access(true, "trial", "trialing", "2026-12-22T12:00:00.000Z"),
        }),
        NOW,
      ),
    ).toEqual({
      kind: "trial",
      ends: isoToEpochMilliseconds("2026-12-20T12:00:00.000Z"),
      interval: "month",
    });
    expect(
      billingState(
        free({
          subscriptions: [sub({ interval: "year" })],
          features: access(true, "subscription", "active", "2027-01-03T12:00:00.000Z"),
        }),
        NOW,
      ),
    ).toEqual({
      kind: "active",
      renews: isoToEpochMilliseconds("2027-01-01T12:00:00.000Z"),
      interval: "year",
    });
  });

  it("F10 cancelling: active or trial set to end, with the day it ends", () => {
    const features = access(true, "subscription", "active", "2027-01-03T12:00:00.000Z");
    expect(
      billingState(free({ subscriptions: [sub({ cancelAtPeriodEnd: true })], features }), NOW),
    ).toEqual({ kind: "cancelling", ends: isoToEpochMilliseconds("2027-01-01T12:00:00.000Z") });
    expect(
      billingState(
        free({
          subscriptions: [
            sub({
              status: "trialing",
              cancelAtPeriodEnd: true,
              trialEnd: "2026-12-20T12:00:00.000Z",
            }),
          ],
          features: access(true, "trial", "trialing", "2026-12-22T12:00:00.000Z"),
        }),
        NOW,
      ),
    ).toEqual({ kind: "cancelling", ends: isoToEpochMilliseconds("2026-12-20T12:00:00.000Z") });
  });

  it("F10 past due: the grace end from the feature only when the reason is grace", () => {
    const pastDue = sub({ status: "past_due", pastDueSince: "2026-12-05T12:00:00.000Z" });
    expect(
      billingState(
        free({
          subscriptions: [pastDue],
          features: access(true, "grace", "past_due", "2026-12-12T12:00:00.000Z"),
        }),
        NOW,
      ),
    ).toEqual({ kind: "past_due", graceEnds: isoToEpochMilliseconds("2026-12-12T12:00:00.000Z") });
    expect(
      billingState(
        free({
          subscriptions: [pastDue],
          grants: [{ featureId: "vendor_pro", expiresAt: "2027-03-01T00:00:00.000Z" }],
          features: access(true, "grant", "past_due", "2027-03-01T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toEqual({ kind: "past_due", graceEnds: null });
  });

  it.each(["unpaid", "paused", "incomplete", "something_new"])(
    "F10 needs the portal: a %s subscription",
    (status) => {
      expect(
        billingState(
          free({ subscriptions: [sub({ status })], features: access(false, "none", status, null) }),
          NOW,
        ),
      ).toEqual({ kind: "needs_portal", status });
    },
  );

  it("F10 needs the portal: past due beyond its grace, or active with no access left", () => {
    expect(
      billingState(
        free({
          subscriptions: [sub({ status: "past_due", pastDueSince: "2026-11-01T00:00:00.000Z" })],
          features: access(false, "none", "past_due", null),
        }),
        NOW,
      ),
    ).toEqual({ kind: "needs_portal", status: "past_due" });
    expect(
      billingState(
        free({ subscriptions: [sub()], features: access(false, "none", "active", null) }),
        NOW,
      ),
    ).toEqual({ kind: "needs_portal", status: "active" });
  });

  it.each(["soon", "1970-01-01T00:00:00.000Z"])(
    "F10 gives no date for a held subscription's %s",
    (unreadable) => {
      const on = access(true, "subscription", "active", "2027-01-03T12:00:00.000Z");
      const held = (over: Partial<BillingSubscription>, features = on) =>
        billingState(free({ subscriptions: [sub(over)], features }), NOW);
      expect(held({ status: "trialing", trialEnd: unreadable })).toEqual({
        kind: "trial",
        ends: null,
        interval: "month",
      });
      expect(held({ currentPeriodEnd: unreadable })).toEqual({
        kind: "active",
        renews: null,
        interval: "month",
      });
      expect(held({ cancelAtPeriodEnd: true, currentPeriodEnd: unreadable })).toEqual({
        kind: "cancelling",
        ends: null,
      });
      expect(held({ status: "past_due" }, access(true, "grace", "past_due", unreadable))).toEqual({
        kind: "past_due",
        graceEnds: null,
      });
    },
  );

  it("F10 lapsed: every subscription over", () => {
    expect(
      billingState(
        free({
          subscriptions: [sub({ status: "canceled" }), sub({ status: "incomplete_expired" })],
        }),
        NOW,
      ),
    ).toEqual({ kind: "lapsed" });
  });

  it("F10 granted: a live grant and no subscription that is not over", () => {
    expect(
      billingState(
        free({
          subscriptions: [sub({ status: "canceled" })],
          grants: [{ featureId: "vendor_pro", expiresAt: "2027-03-01T00:00:00.000Z" }],
          features: access(true, "grant", "canceled", "2027-03-01T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toEqual({ kind: "granted", until: isoToEpochMilliseconds("2027-03-01T00:00:00.000Z") });
    expect(
      billingState(
        free({
          grants: [{ featureId: "vendor_pro", expiresAt: null }],
          features: access(true, "grant", null, null),
        }),
        NOW,
      ),
    ).toEqual({ kind: "granted", until: null });
    expect(
      billingState(
        free({
          grants: [{ featureId: "vendor_pro", expiresAt: epochMillisecondsToIso(NOW) }],
          features: access(true, "grant", null, epochMillisecondsToIso(NOW)),
        }),
        NOW,
      ),
    ).toEqual({ kind: "free" });
    expect(
      billingState(
        free({
          grants: [{ featureId: "vendor_pro", expiresAt: "2026-12-01T00:00:00.000Z" }],
          features: access(true, "grant", null, "2026-12-01T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toEqual({ kind: "free" });
  });

  it("F10 a read with no vendor_pro answer reads as no access", () => {
    expect(billingState(free({ features: {} }), NOW)).toEqual({ kind: "free" });
    expect(billingState(free({ features: {}, subscriptions: [sub()] }), NOW)).toEqual({
      kind: "needs_portal",
      status: "active",
    });
  });
});

describe("lockedCurrency", () => {
  it("F11 null with no subscription, or with one that is not over", () => {
    expect(lockedCurrency(free())).toBeNull();
    expect(lockedCurrency(free({ subscriptions: [sub({ currency: "INR" })] }))).toBeNull();
    expect(
      lockedCurrency(
        free({
          subscriptions: [sub({ status: "canceled" }), sub({ status: "unpaid", currency: "AUD" })],
        }),
      ),
    ).toBeNull();
  });

  it("F11 the past currency when every subscription is over", () => {
    expect(
      lockedCurrency(
        free({
          subscriptions: [
            sub({ status: "canceled", currency: "INR" }),
            sub({ status: "incomplete_expired", currency: "INR" }),
          ],
        }),
      ),
    ).toBe("INR");
  });
});

describe("what the store does not take on trust", () => {
  it("reads an answer with no status or no plans as a failure, never as a free organisation", async () => {
    for (const body of [{ plans: fixture.plans }, { status: free().status }]) {
      const { authFetch } = recording(json(body));
      const err = await fetchBilling(authFetch, "o1").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BillingRequestError);
      expect(billingError(err).kind).toBe("unknown");
    }
  });

  it("reads canManage and enforced as true only when cire-api answers exactly true", async () => {
    const { status, plans } = free();
    for (const extra of [{}, { canManage: "true", enforced: 1 }]) {
      const { authFetch } = recording(json({ status, plans, ...extra }));
      const read = await fetchBilling(authFetch, "o1");
      expect(read.canManage).toBe(false);
      expect(read.enforced).toBe(false);
    }
    const { authFetch } = recording(json({ status, plans, canManage: true, enforced: true }));
    const read = await fetchBilling(authFetch, "o1");
    expect(read.canManage).toBe(true);
    expect(read.enforced).toBe(true);
  });

  it("hands the caller's signal to the read, so leaving the organisation stops it", async () => {
    const { authFetch, calls } = recording(json(free()));
    const abort = new AbortController();
    await fetchBilling(authFetch, "o1", abort.signal);
    expect(calls[0]!.init?.signal).toBe(abort.signal);
  });

  it("sends Checkout's choice as JSON, which cire-api's body parser needs", async () => {
    const { authFetch, calls } = recording(json({ url: "https://checkout.stripe.com/c/pay/cs_1" }));
    await startCheckout(authFetch, "o1", "vendor_pro_monthly", "AUD", vi.fn());
    expect(new Headers(calls[0]!.init?.headers).get("Content-Type")).toBe("application/json");
  });

  it.each([
    ["not a string", 42],
    ["not a URL", "billing.stripe.com/p/session/1"],
  ])("goes nowhere when the URL is %s", async (_label, url) => {
    const { authFetch } = recording(json({ url }));
    const go = vi.fn();
    const err = await openPortal(authFetch, "o1", go).catch((e: unknown) => e);
    expect(billingError(err).kind).toBe("bad_redirect");
    expect(go).not.toHaveBeenCalled();
  });

  it("sends a held subscription in a status it has no words for to the portal", () => {
    const read = free({
      subscriptions: [sub({ status: "paused" })],
      features: {
        vendor_pro: { allowed: true, reason: "subscription", status: "paused", until: null },
      },
    });
    expect(billingState(read, NOW)).toEqual({ kind: "needs_portal", status: "paused" });
  });
});

describe("pollUntilActive: its schedule and its abort", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reads after 1, 2, 4, 8 and 8 seconds when given no delays", async () => {
    const { authFetch, calls } = recording(json(free()));
    const done = pollUntilActive(authFetch, "o1");
    const reads: number[] = [];
    for (const step of [999, 1, 2_000, 4_000, 8_000, 8_000]) {
      // oxlint-disable-next-line no-await-in-loop -- each step advances the clock the next one reads
      await vi.advanceTimersByTimeAsync(step);
      reads.push(calls.length);
    }
    expect(reads).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await done).toBe("processing");
  });

  it("ends processing at once when aborted mid-wait, and reads nothing", async () => {
    const { authFetch, calls } = recording(json(free()));
    const abort = new AbortController();
    let outcome: string | undefined;
    void pollUntilActive(authFetch, "o1", { delays: [8_000], signal: abort.signal }).then(
      (value) => (outcome = value),
    );
    await vi.advanceTimersByTimeAsync(100);
    abort.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(outcome).toBe("processing");
    expect(calls).toHaveLength(0);
  });

  it("ends processing with no read when the signal is already aborted", async () => {
    const { authFetch, calls } = recording(json(free()));
    const abort = new AbortController();
    abort.abort();
    let outcome: string | undefined;
    void pollUntilActive(authFetch, "o1", { delays: [8_000], signal: abort.signal }).then(
      (value) => (outcome = value),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(outcome).toBe("processing");
    expect(calls).toHaveLength(0);
  });
});
