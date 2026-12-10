import { AuthExpiredError } from "@shared/rp-auth";
import { createRoot, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: vi.fn(),
}));

import { redirectToLogin } from "../../src/lib/api";
import type { BillingRead } from "../../src/lib/billing-store";
import { createOrgBilling, isReturning, type Returning } from "../../src/lib/org-billing";
import fixture from "../fixtures/billing-read.json";

type AuthFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const FREE: BillingRead = {
  status: {
    subscriptions: [],
    grants: [],
    features: { vendor_pro: { allowed: false, reason: "none", status: null, until: null } },
  },
  plans: fixture.plans,
  canManage: true,
  enforced: false,
};
const HELD = fixture as BillingRead;

function answering(...answers: Array<Response | Error>) {
  let calls = 0;
  const authFetch: AuthFetch = async () => {
    calls += 1;
    const next = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (next instanceof Error) throw next;
    return next.clone();
  };
  return { authFetch, calls: () => calls };
}

function open(authFetch: AuthFetch, returning: Returning | null = null) {
  let dispose: () => void = () => {};
  const billing = createRoot((d) => {
    dispose = d;
    return createOrgBilling(authFetch, "o1", returning);
  });
  return { billing, dispose };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(redirectToLogin).mockClear();
});
afterEach(() => vi.useRealTimers());

describe("isReturning", () => {
  it("takes the three ways back from Stripe, and nothing else", () => {
    for (const how of ["done", "cancelled", "return"]) expect(isReturning(how)).toBe(true);
    for (const how of [null, "", "DONE", "evil"]) expect(isReturning(how)).toBe(false);
  });
});

describe("createOrgBilling: the one read", () => {
  it("is loading until the first read answers, then holds it", async () => {
    let answer: (res: Response) => void = () => {};
    const { billing } = open(() => new Promise((resolve) => (answer = resolve)));
    expect(billing.loading()).toBe(true);
    expect(billing.read()).toBeUndefined();
    answer(json(FREE));
    await settle();
    expect(billing.loading()).toBe(false);
    expect(billing.read()).toEqual(FREE);
  });

  it("names a failed read without signing in again, and a read that answers clears it", async () => {
    const { authFetch, calls } = answering(json({ error: "billing_unavailable" }, 503), json(FREE));
    const { billing } = open(authFetch);
    await settle();
    expect(billing.problem()?.kind).toBe("billing_unavailable");
    expect(redirectToLogin).not.toHaveBeenCalled();
    billing.refresh();
    await settle();
    expect(calls()).toBe(2);
    expect(billing.problem()).toBeNull();
    expect(billing.read()).toEqual(FREE);
  });

  it("is loading again while a refresh reads, until it answers", async () => {
    const answers: Array<(res: Response) => void> = [];
    const { billing } = open(() => new Promise((resolve) => answers.push(resolve)));
    answers[0]!(json(FREE));
    await settle();
    expect(billing.loading()).toBe(false);
    billing.refresh();
    flush();
    expect(billing.loading()).toBe(true);
    expect(billing.read()).toEqual(FREE);
    answers[1]!(json(FREE));
    await settle();
    expect(billing.loading()).toBe(false);
  });

  it("drops a failure that answers after the organisation closed", async () => {
    let fail: (err: Error) => void = () => {};
    const { billing, dispose } = open(() => new Promise((_resolve, reject) => (fail = reject)));
    dispose();
    fail(new TypeError("Failed to fetch"));
    await settle();
    expect(billing.problem()).toBeNull();
  });
});

describe("createOrgBilling: back from Checkout", () => {
  it("a subscription already held: active, with no poll", async () => {
    const { authFetch, calls } = answering(json(HELD));
    const { billing } = open(authFetch, "done");
    await settle();
    expect(billing.poll()).toBe("active");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls()).toBe(1);
  });

  it("rate-limited on the first read: says so, and polls nothing", async () => {
    const { authFetch, calls } = answering(json({ error: "Too many requests" }, 429));
    const { billing } = open(authFetch, "done");
    await settle();
    expect(billing.poll()).toBe("rate_limited");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls()).toBe(1);
  });

  it("billing not mounted: no poll", async () => {
    const { authFetch, calls } = answering(json({ error: "not_found" }, 404));
    const { billing } = open(authFetch, "done");
    await settle();
    expect(billing.problem()?.kind).toBe("not_mounted");
    expect(billing.poll()).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls()).toBe(1);
  });

  it("an expired session on the first read: signs in again, with no poll", async () => {
    const { authFetch, calls } = answering(new AuthExpiredError());
    const { billing } = open(authFetch, "done");
    await settle();
    expect(redirectToLogin).toHaveBeenCalledOnce();
    expect(billing.poll()).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls()).toBe(1);
  });

  it("not held yet: polls, and the read that finds it replaces the shared one", async () => {
    const { authFetch } = answering(json(FREE), json(HELD));
    const { billing } = open(authFetch, "done");
    await settle();
    expect(billing.poll()).toBe("polling");
    expect(billing.read()).toEqual(FREE);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(billing.poll()).toBe("active");
    expect(billing.read()).toEqual(HELD);
  });

  it("never confirmed: ends processing after the last read", async () => {
    const { authFetch, calls } = answering(json(FREE));
    const { billing } = open(authFetch, "done");
    await vi.advanceTimersByTimeAsync(23_000);
    expect(billing.poll()).toBe("processing");
    expect(calls()).toBe(6);
  });

  it("an expired session mid-poll: signs in again and stops", async () => {
    const { authFetch, calls } = answering(json(FREE), new AuthExpiredError());
    const { billing } = open(authFetch, "done");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(redirectToLogin).toHaveBeenCalledOnce();
    expect(billing.poll()).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls()).toBe(2);
  });

  it("leaving the organisation stops the poll", async () => {
    const { authFetch, calls } = answering(json(FREE));
    const { billing, dispose } = open(authFetch, "done");
    await settle();
    dispose();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls()).toBe(1);
    expect(billing.poll()).toBe("polling");
  });

  it("a return other than done starts no poll", async () => {
    const { authFetch, calls } = answering(json(FREE));
    const { billing } = open(authFetch, "cancelled");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(billing.poll()).toBeNull();
    expect(billing.returning()).toBe("cancelled");
    expect(calls()).toBe(1);
  });

  it("not a member: no poll", async () => {
    const { authFetch, calls } = answering(json({ error: "not_org_member" }, 403));
    const { billing } = open(authFetch, "done");
    await settle();
    expect(billing.problem()?.kind).toBe("not_org_member");
    expect(billing.poll()).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls()).toBe(1);
  });

  it("refresh while the poll runs stops the poll, so only the refresh reads", async () => {
    const { authFetch, calls } = answering(json({ error: "billing_unavailable" }, 503));
    const { billing } = open(authFetch, "done");
    await settle();
    expect(billing.poll()).toBe("polling");
    billing.refresh();
    await settle();
    expect(calls()).toBe(2);
    expect(billing.poll()).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls()).toBe(2);
    expect(billing.poll()).toBeNull();
  });

  it("refresh forgets the return and the poll's end, and reads once more", async () => {
    const { authFetch, calls } = answering(json(HELD));
    const { billing } = open(authFetch, "done");
    await settle();
    expect(billing.poll()).toBe("active");
    billing.refresh();
    await settle();
    expect(billing.poll()).toBeNull();
    expect(billing.returning()).toBeNull();
    expect(calls()).toBe(2);
  });
});
