// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import "@testing-library/jest-dom/vitest";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The billing view, one case per way it can mislead or misfire (F12-F16 in
 * NEW-FEAT.md): what it offers in which state, what a member can press, the
 * currency a lapsed organisation is held to, what it says while Stripe is
 * still confirming, and the free state's words with and without the gate.
 */

const authFetch = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: vi.fn(),
}));

import BillingPanel from "../../src/components/BillingPanel";
import type { BillingRead, BillingSubscription } from "../../src/lib/billing-store";
import type { OrgBilling, PollState, Returning } from "../../src/lib/org-billing";
import fixture from "../fixtures/billing-read.json";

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

const ACCESS = {
  allowed: true,
  reason: "subscription",
  status: "active",
  until: "2027-01-03T12:00:00.000Z",
} as const;
const NO_ACCESS = { allowed: false, reason: "none", status: null, until: null } as const;

/** A read over the fixture's plans (AUD and INR): free, an admin, not enforced, unless told. */
function read(
  over: Omit<Partial<BillingRead>, "status"> & { status?: Partial<BillingRead["status"]> } = {},
) {
  const { status, ...rest } = over;
  return {
    plans: fixture.plans,
    canManage: true,
    enforced: false,
    ...rest,
    status: { subscriptions: [], grants: [], features: { vendor_pro: NO_ACCESS }, ...status },
  } satisfies BillingRead;
}

/** The org view's shared read, as the panel is handed it. */
function billing(
  value: BillingRead,
  extra: { poll?: PollState | null; returning?: Returning | null } = {},
): OrgBilling {
  const [poll] = createSignal(extra.poll ?? null);
  const [returning] = createSignal(extra.returning ?? null);
  return {
    read: () => value,
    loading: () => false,
    problem: () => null,
    poll,
    returning,
    refresh: vi.fn(),
  };
}

const show = (value: OrgBilling) =>
  render(() => <BillingPanel orgId="org_bloom" orgName="Bloom Florals" billing={value} />);

const subscribeButtons = () => screen.queryAllByRole("button", { name: /^Subscribe/ });

/** The plan cards, each a row of the list named by the "Plans" label. */
const planCards = () => {
  const list = screen.queryByRole("list", { name: "Plans" });
  return list ? within(list).getAllByRole("listitem") : [];
};

beforeEach(() => {
  authFetch.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("BillingPanel: plans on offer", () => {
  it("F12 labels tax by currency, AUD with GST and INR with tax where it applies", () => {
    show(billing(read()));
    const cards = planCards();
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText("A$49")).toBeInTheDocument();
    expect(within(cards[0]!).getByText(/\+ GST/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "INR" }));
    const inr = planCards();
    expect(within(inr[0]!).getByText("₹1,999")).toBeInTheDocument();
    expect(within(inr[0]!).getByText(/\+ tax where applicable/)).toBeInTheDocument();
    expect(screen.queryByText(/\+ GST/)).not.toBeInTheDocument();
  });

  it("F12 offers no currency choice when the catalogue lists one currency", () => {
    const audOnly = fixture.plans.map((plan) => ({
      ...plan,
      prices: plan.prices.filter((price) => price.currency === "AUD"),
    }));
    show(billing(read({ plans: audOnly })));
    expect(screen.queryByRole("radio", { name: "INR" })).not.toBeInTheDocument();
    expect(screen.queryByText(/INR|₹/)).not.toBeInTheDocument();
    expect(subscribeButtons()).toHaveLength(2);
  });

  it("draws an empty list as EmptyState, naming the currency a lapsed organisation is held to", () => {
    const audOnly = fixture.plans.map((plan) => ({
      ...plan,
      prices: plan.prices.filter((price) => price.currency === "AUD"),
    }));
    show(
      billing(
        read({
          plans: audOnly,
          status: { subscriptions: [sub({ status: "canceled", currency: "INR" })] },
        }),
      ),
    );
    expect(screen.getByText("No plans on offer")).toBeInTheDocument();
    expect(screen.getByText("None is on offer in INR right now.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Plans" })).not.toBeInTheDocument();
    expect(subscribeButtons()).toHaveLength(0);
  });

  it("draws an empty list with no currency to name when no plan is available", () => {
    show(billing(read({ plans: fixture.plans.map((plan) => ({ ...plan, available: false })) })));
    expect(screen.getByText("No plans on offer")).toBeInTheDocument();
    expect(screen.queryByText(/None is on offer/)).not.toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(subscribeButtons()).toHaveLength(0);
  });

  it("keeps each card, and the Subscribe in it, through a read that changes nothing", () => {
    const [value, setValue] = createSignal(read());
    show({ ...billing(read()), read: value });
    const [first] = subscribeButtons();
    first!.focus();
    setValue(read());
    expect(subscribeButtons()[0]).toBe(first);
    expect(document.activeElement).toBe(first);
  });

  it("F12 draws no card for a plan Stripe has no price for", () => {
    const plans = [{ ...fixture.plans[0]!, available: false }, fixture.plans[1]!];
    show(billing(read({ plans })));
    expect(planCards()).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Subscribe to Vendor Pro, annual/ })).toBeEnabled();
  });

  it.each([
    ["active", sub(), ACCESS],
    ["cancelling", sub({ cancelAtPeriodEnd: true }), ACCESS],
    [
      "past due",
      sub({ status: "past_due", pastDueSince: "2026-12-05T12:00:00.000Z" }),
      { allowed: true, reason: "grace", status: "past_due", until: "2026-12-12T12:00:00.000Z" },
    ],
    ["needing the portal", sub({ status: "unpaid" }), NO_ACCESS],
  ] as const)(
    "F12 offers no plan while %s, only Manage billing",
    (_label, subscription, access) => {
      show(
        billing(
          read({ status: { subscriptions: [subscription], features: { vendor_pro: access } } }),
        ),
      );
      expect(subscribeButtons()).toHaveLength(0);
      expect(planCards()).toHaveLength(0);
      expect(screen.getByRole("button", { name: "Manage billing" })).toBeEnabled();
    },
  );
});

describe("BillingPanel: a member who is not an admin", () => {
  it("F13 sees every button off, the line that an admin manages billing, and sends nothing", () => {
    show(
      billing(read({ canManage: false, status: { subscriptions: [sub({ status: "canceled" })] } })),
    );
    expect(screen.getByText("An organisation admin manages billing.")).toBeInTheDocument();
    const buttons = [...subscribeButtons(), screen.getByRole("button", { name: "Manage billing" })];
    expect(buttons.length).toBeGreaterThan(1);
    for (const button of buttons) {
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(authFetch).not.toHaveBeenCalled();
  });
});

describe("BillingPanel: a lapsed organisation", () => {
  it("F14 holds the plans to the currency it paid in, and says why", () => {
    show(
      billing(read({ status: { subscriptions: [sub({ status: "canceled", currency: "INR" })] } })),
    );
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(
      screen.getByText("Prices are in INR: one billing account holds one currency."),
    ).toBeInTheDocument();
    const cards = planCards();
    expect(within(cards[0]!).getByText("₹1,999")).toBeInTheDocument();
    expect(screen.queryByText(/A\$/)).not.toBeInTheDocument();
  });
});

describe("BillingPanel: after Checkout", () => {
  it("F15 never says the subscription is on while Stripe is still confirming it", () => {
    show(billing(read(), { poll: "processing", returning: "done" }));
    expect(screen.getByText(/Stripe is still confirming your subscription/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check again" })).toBeEnabled();
    expect(screen.queryByText(/renews|You're subscribed/)).not.toBeInTheDocument();
    // The plans stay away, so a second Checkout is not one press off.
    expect(subscribeButtons()).toHaveLength(0);
  });

  it("F15 says it is confirming, and offers no plan, while the poll runs", () => {
    show(billing(read(), { poll: "polling", returning: "done" }));
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("Confirming your subscription");
    expect(subscribeButtons()).toHaveLength(0);
  });

  it("leaves the page for the Checkout URL Stripe answers", async () => {
    const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    authFetch.mockResolvedValue(
      new Response(JSON.stringify({ url: "https://checkout.stripe.com/c/pay/cs_1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    show(billing(read()));
    fireEvent.click(subscribeButtons()[0]!);
    await waitFor(() =>
      expect(assign).toHaveBeenCalledExactlyOnceWith("https://checkout.stripe.com/c/pay/cs_1"),
    );
  });

  it("F15 turns every button off while one request is out, and sends one", async () => {
    let answer: (res: Response) => void = () => {};
    authFetch.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show(billing(read()));
    const [monthly, annual] = subscribeButtons();
    fireEvent.click(monthly!);
    await waitFor(() => expect(monthly).toBeDisabled());
    expect(annual).toBeDisabled();
    fireEvent.click(annual!);
    expect(authFetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(authFetch.mock.calls[0]![1]?.body))).toEqual({
      plan: "vendor_pro_monthly",
      currency: "AUD",
    });
    // billing_unavailable on Checkout says to try again, and gives the buttons back.
    answer(
      new Response(JSON.stringify({ error: "billing_unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
    expect(monthly).toBeEnabled();
  });
});

describe("BillingPanel: back from Stripe", () => {
  it("keeps one status region mounted through the confirmation, so its outcome is announced", () => {
    const [poll, setPoll] = createSignal<PollState | null>("polling");
    show({ ...billing(read(), { returning: "done" }), poll });
    // The region first, then the loading line inside it.
    const [region] = screen.getAllByRole("status");
    expect(region).toHaveTextContent("Confirming your subscription…");

    setPoll("processing");
    expect(region).toBeInTheDocument();
    expect(region).toHaveTextContent(/Stripe is still confirming your subscription/);

    setPoll("rate_limited");
    expect(region).toBeInTheDocument();
    expect(region).toHaveTextContent(/Too many billing requests/);
  });

  it("says after the Stripe portal that changes can take a minute, in a notice whose Refresh reads again", () => {
    const value = billing(
      read({ status: { subscriptions: [sub()], features: { vendor_pro: ACCESS } } }),
      {
        returning: "return",
      },
    );
    show(value);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Changes made in Stripe can take a minute to show here.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(value.refresh).toHaveBeenCalledOnce();
  });

  it("while the poll runs with no read yet, says it is confirming, with no Try again beside it", () => {
    show({
      ...billing(read(), { poll: "polling", returning: "done" }),
      read: () => undefined,
      problem: () => ({ kind: "billing_unavailable", message: "Billing didn't answer in time." }),
    });
    expect(screen.getByRole("status")).toHaveTextContent("Confirming your subscription…");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("draws no status region on a visit that is not a return", () => {
    show(billing(read()));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("BillingPanel: the free state's words", () => {
  it("F16 says enquiries go by email only while the gate is enforced", () => {
    show(billing(read({ enforced: true })));
    expect(screen.getByText(/Couples' enquiries reach you by email/)).toBeInTheDocument();
    cleanup();

    show(billing(read({ enforced: false })));
    expect(screen.queryByText(/by email/)).not.toBeInTheDocument();
    expect(screen.getByText(/arrive as conversations here/)).toBeInTheDocument();
    expect(screen.getByText(/stays in the directory/)).toBeInTheDocument();
  });
});
