import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authFetch = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: vi.fn(),
}));

import { AuthExpiredError } from "@shared/rp-auth";

import BillingPanel from "../../src/components/BillingPanel";
import { redirectToLogin } from "../../src/lib/api";
import type {
  BillingPlan,
  BillingProblem,
  BillingRead,
  BillingSubscription,
  FeatureAccess,
} from "../../src/lib/billing-store";
import type { OrgBilling, PollState, Returning } from "../../src/lib/org-billing";
import { CIRE_API_URL } from "../../src/lib/osn";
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

function billing(
  value: BillingRead | undefined,
  extra: {
    poll?: PollState | null;
    returning?: Returning | null;
    loading?: boolean;
    problem?: BillingProblem | null;
  } = {},
): OrgBilling {
  const [poll] = createSignal(extra.poll ?? null);
  const [returning] = createSignal(extra.returning ?? null);
  return {
    read: () => value,
    loading: () => extra.loading ?? false,
    problem: () => extra.problem ?? null,
    poll,
    returning,
    refresh: vi.fn(),
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const exactly = (text: string) =>
  screen.getByText(
    (_content, el) =>
      el?.textContent === text && [...el.children].every((child) => child.textContent !== text),
  );

const show = (value: OrgBilling) =>
  render(() => <BillingPanel orgId="org_bloom" orgName="Bloom Florals" billing={value} />);

const subscribeButtons = () => screen.queryAllByRole("button", { name: /^Subscribe/ });

const planCards = () => {
  const list = screen.queryByRole("list", { name: "Plans" });
  return list ? within(list).getAllByRole("listitem") : [];
};

beforeEach(() => {
  authFetch.mockReset();
  vi.mocked(redirectToLogin).mockClear();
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
    expect(within(cards[0]!).getByText("a month + GST")).toBeInTheDocument();
    expect(within(cards[1]!).getByText("A$490")).toBeInTheDocument();
    expect(within(cards[1]!).getByText("a year + GST")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "INR" }));
    const inr = planCards();
    expect(within(inr[0]!).getByText("₹1,999")).toBeInTheDocument();
    expect(within(inr[0]!).getByText("a month + tax where applicable")).toBeInTheDocument();
    expect(within(inr[1]!).getByText("a year + tax where applicable")).toBeInTheDocument();
    expect(screen.queryByText(/\+ GST/)).not.toBeInTheDocument();
  });

  it("says a price that includes its tax includes it, and adds nothing", () => {
    const plans: BillingPlan[] = [{ ...fixture.plans[0]!, taxBehavior: "inclusive" }];
    show(billing(read({ plans })));
    expect(within(planCards()[0]!).getByText("a month GST included")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "INR" }));
    expect(within(planCards()[0]!).getByText("a month tax included")).toBeInTheDocument();
    expect(screen.queryByText(/\+ (GST|tax)/)).not.toBeInTheDocument();
  });

  it("draws no card, and no A$0, for a price Stripe holds no amount for", () => {
    const plans: BillingPlan[] = [
      {
        ...fixture.plans[0]!,
        prices: [
          { currency: "AUD", unitAmount: null },
          { currency: "INR", unitAmount: 199900 },
        ],
      },
      fixture.plans[1]!,
    ];
    show(billing(read({ plans })));
    expect(planCards()).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Subscribe to Vendor Pro, annual/ })).toBeEnabled();
    expect(screen.queryByText(/A\$0/)).not.toBeInTheDocument();
  });

  it("offers no currency that only a plan not on offer is priced in", () => {
    const plans: BillingPlan[] = [
      { ...fixture.plans[0]!, available: false },
      {
        ...fixture.plans[1]!,
        prices: fixture.plans[1]!.prices.filter((price) => price.currency === "AUD"),
      },
    ];
    show(billing(read({ plans })));
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(planCards()).toHaveLength(1);
  });

  it("F12 offers no currency choice when the catalogue lists one currency", () => {
    const audOnly = fixture.plans.map((plan) => ({
      ...plan,
      prices: plan.prices.filter((price) => price.currency === "AUD"),
    }));
    show(billing(read({ plans: audOnly })));
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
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
    flush();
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
    expect(subscribeButtons()).toHaveLength(0);
  });

  it("F15 Check again reads once more", () => {
    const value = billing(read(), { poll: "processing", returning: "done" });
    show(value);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(value.refresh).toHaveBeenCalledOnce();
  });

  it("says the vendor is subscribed once a read finds the subscription on", () => {
    show(
      billing(read({ status: { subscriptions: [sub()], features: { vendor_pro: ACCESS } } }), {
        poll: "active",
        returning: "done",
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("You're subscribed to Vendor Pro.");
  });

  it("never says subscribed when the subscription Checkout made is on hold", () => {
    show(
      billing(
        read({
          status: {
            subscriptions: [sub({ status: "unpaid" })],
            features: { vendor_pro: NO_ACCESS },
          },
        }),
        { poll: "active", returning: "done" },
      ),
    );
    expect(screen.queryByText(/You're subscribed/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Manage billing" })).toBeEnabled();
  });

  it("rate-limited while confirming: says so, keeps the plans away, and Check again reads once more", () => {
    const value = billing(read(), { poll: "rate_limited", returning: "done" });
    show(value);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Too many billing requests. Try again in a minute.",
    );
    expect(subscribeButtons()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(value.refresh).toHaveBeenCalledOnce();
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
    answer(
      new Response(JSON.stringify({ error: "billing_unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
    expect(monthly).toBeEnabled();

    authFetch.mockReturnValue(new Promise(() => {}));
    fireEvent.click(monthly!);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(authFetch).toHaveBeenCalledTimes(2);
  });

  it("holds Manage billing too while a Checkout request is out, and marks only the pressed card busy", async () => {
    authFetch.mockReturnValue(new Promise(() => {}));
    show(billing(read({ status: { subscriptions: [sub({ status: "canceled" })] } })));
    const manage = screen.getByRole("button", { name: "Manage billing" });
    const [monthly, annual] = subscribeButtons();
    fireEvent.click(monthly!);
    await waitFor(() => expect(monthly).toHaveTextContent("Opening Stripe…"));
    expect(monthly).toHaveAttribute("aria-busy", "true");
    expect(annual).not.toHaveAttribute("aria-busy");
    expect(annual).toHaveTextContent("Subscribe");
    expect(manage).toBeDisabled();
    fireEvent.click(manage);
    expect(authFetch).toHaveBeenCalledTimes(1);
  });

  it("opens Stripe's portal from Manage billing, saying so while the request is out", async () => {
    const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    let answer: (res: Response) => void = () => {};
    authFetch.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show(billing(read({ status: { subscriptions: [sub()], features: { vendor_pro: ACCESS } } })));
    const manage = screen.getByRole("button", { name: "Manage billing" });
    fireEvent.click(manage);
    await waitFor(() => expect(manage).toHaveTextContent("Opening Stripe…"));
    expect(manage).toHaveAttribute("aria-busy", "true");
    expect(authFetch).toHaveBeenCalledExactlyOnceWith(
      `${CIRE_API_URL}/api/vendor/orgs/org_bloom/billing/portal`,
      { method: "POST" },
    );
    answer(json({ url: "https://billing.stripe.com/p/session/x" }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledExactlyOnceWith("https://billing.stripe.com/p/session/x"),
    );
  });

  it.each([
    ["the session has ended", () => Promise.reject(new AuthExpiredError())],
    ["cire-api answers 401", () => Promise.resolve(json({ error: "unauthorised" }, 401))],
  ])("signs the vendor in again when Subscribe finds %s, with no alert", async (_label, answer) => {
    authFetch.mockImplementation(answer);
    show(billing(read()));
    fireEvent.click(subscribeButtons()[0]!);
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledOnce());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("BillingPanel: before a read answers, or when it fails", () => {
  it("says billing is loading", () => {
    show(billing(undefined, { loading: true }));
    expect(screen.getByRole("status")).toHaveTextContent("Loading billing…");
  });

  it("names a failed read in an alert whose Try again reads once more", () => {
    const value = billing(undefined, {
      problem: {
        kind: "billing_unavailable",
        message: "Billing didn't answer in time. Try again.",
      },
    });
    show(value);
    expect(screen.getByRole("alert").textContent).toBe(
      "Error: Billing didn't answer in time. Try again.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(value.refresh).toHaveBeenCalledOnce();
  });

  it("names a refused read as a warning, with Try again beside it", () => {
    const value = billing(undefined, {
      problem: {
        kind: "rate_limited",
        message: "Too many billing requests. Try again in a minute.",
      },
    });
    show(value);
    expect(screen.getByRole("alert").textContent).toBe(
      "Warning: Too many billing requests. Try again in a minute.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(value.refresh).toHaveBeenCalledOnce();
  });

  it("says plainly where billing is not mounted, with no alert and nothing to retry", () => {
    show(
      billing(undefined, {
        problem: { kind: "not_mounted", message: "Billing isn't available here yet." },
      }),
    );
    expect(screen.getByText("Billing isn't available here yet.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("keeps the last read on screen under a refresh that failed, and says it failed", () => {
    show(
      billing(read({ status: { subscriptions: [sub()], features: { vendor_pro: ACCESS } } }), {
        problem: {
          kind: "billing_unavailable",
          message: "Billing didn't answer in time. Try again.",
        },
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Billing didn't answer in time.");
    expect(exactly("Vendor Pro renews on 1 Jan 2027.")).toBeInTheDocument();
  });
});

describe("BillingPanel: back from Stripe", () => {
  it("keeps one status region mounted through the confirmation, so its outcome is announced", () => {
    const [poll, setPoll] = createSignal<PollState | null>("polling");
    show({ ...billing(read(), { returning: "done" }), poll });
    const [region] = screen.getAllByRole("status");
    expect(region).toHaveTextContent("Confirming your subscription…");

    setPoll("processing");
    flush();
    expect(region).toBeInTheDocument();
    expect(region).toHaveTextContent(/Stripe is still confirming your subscription/);

    setPoll("rate_limited");
    flush();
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
    expect(screen.queryByRole("button", { name: "Manage billing" })).not.toBeInTheDocument();
    expect(screen.queryByText(/by email/)).not.toBeInTheDocument();
    expect(screen.getByText(/arrive as conversations here/)).toBeInTheDocument();
    expect(screen.getByText(/stays in the directory/)).toBeInTheDocument();
  });
});

describe("BillingPanel: what each state says", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(isoToEpochMilliseconds("2026-12-08T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  const TRIAL = { ...ACCESS, reason: "trial", status: "trialing" } as const;
  const GRACE = {
    allowed: true,
    reason: "grace",
    status: "past_due",
    until: "2026-12-12T12:00:00.000Z",
  } as const;
  const trialing = (over: Partial<BillingSubscription> = {}) =>
    sub({ status: "trialing", trialEnd: "2026-12-15T12:00:00.000Z", ...over });
  const holds = (subscription: BillingSubscription, access: FeatureAccess) =>
    read({ status: { subscriptions: [subscription], features: { vendor_pro: access } } });
  const grant = (until: string | null) =>
    read({
      status: {
        grants: [{ featureId: "vendor_pro", expiresAt: until }],
        features: { vendor_pro: { allowed: true, reason: "grant", status: null, until } },
      },
    });

  it.each([
    [
      "free",
      read(),
      "free",
      [
        "With Vendor Pro, couples' enquiries arrive as conversations here, where you reply and send quotes.",
        "Your listing stays in the directory whether or not you subscribe.",
      ],
    ],
    [
      "a monthly trial",
      holds(trialing(), TRIAL),
      "trial",
      [
        "Your Vendor Pro trial runs until 15 Dec 2026.",
        "Then it renews monthly. Cancel any time in Manage billing.",
      ],
    ],
    [
      "a yearly trial",
      holds(trialing({ interval: "year" }), TRIAL),
      "trial",
      ["Then it renews yearly. Cancel any time in Manage billing."],
    ],
    [
      "a trial with no end or interval known",
      holds(trialing({ interval: null, trialEnd: null, currentPeriodEnd: null }), TRIAL),
      "trial",
      ["Your Vendor Pro trial is running.", "Cancel any time in Manage billing."],
    ],
    [
      "a monthly trial with no end known",
      holds(trialing({ trialEnd: null, currentPeriodEnd: null }), TRIAL),
      "trial",
      [
        "Your Vendor Pro trial is running.",
        "After the trial it renews monthly. Cancel any time in Manage billing.",
      ],
    ],
    [
      "a yearly trial with no end known",
      holds(trialing({ interval: "year", trialEnd: null, currentPeriodEnd: null }), TRIAL),
      "trial",
      [
        "Your Vendor Pro trial is running.",
        "After the trial it renews yearly. Cancel any time in Manage billing.",
      ],
    ],
    [
      "active, monthly",
      holds(sub(), ACCESS),
      "vendor pro",
      [
        "Vendor Pro renews on 1 Jan 2027.",
        "Billed monthly. Change the plan, payment details or invoices in Manage billing.",
      ],
    ],
    [
      "active, yearly",
      holds(sub({ interval: "year" }), ACCESS),
      "vendor pro",
      ["Billed yearly. Change the plan, payment details or invoices in Manage billing."],
    ],
    [
      "active with no renewal or interval known",
      holds(sub({ interval: null, currentPeriodEnd: null }), ACCESS),
      "vendor pro",
      ["Vendor Pro is on.", "Change the plan, payment details or invoices in Manage billing."],
    ],
    [
      "cancelling",
      holds(sub({ cancelAtPeriodEnd: true }), ACCESS),
      "ending",
      [
        "Vendor Pro ends on 1 Jan 2027 and won't renew.",
        "To keep it, renew it in Manage billing before then.",
      ],
    ],
    [
      "cancelling with no end known",
      holds(sub({ cancelAtPeriodEnd: true, currentPeriodEnd: null }), ACCESS),
      "ending",
      ["Vendor Pro won't renew.", "To keep it, renew it in Manage billing."],
    ],
    [
      "past due, inside its grace",
      holds(sub({ status: "past_due" }), GRACE),
      "payment due",
      [
        "Your last payment didn't go through. Vendor Pro stays on until 12 Dec 2026: update your payment details in Manage billing to keep it.",
      ],
    ],
    [
      "past due, on a grant",
      holds(sub({ status: "past_due" }), { ...GRACE, reason: "grant", until: null }),
      "payment due",
      ["Your last payment didn't go through. Update your payment details in Manage billing."],
    ],
    [
      "unpaid",
      holds(sub({ status: "unpaid" }), NO_ACCESS),
      "on hold",
      [
        "Vendor Pro is off: a payment is overdue. Pay it in Manage billing to turn Vendor Pro back on.",
      ],
    ],
    [
      "paused",
      holds(sub({ status: "paused" }), NO_ACCESS),
      "on hold",
      ["Vendor Pro is paused. Resume it in Manage billing."],
    ],
    [
      "incomplete",
      holds(sub({ status: "incomplete" }), NO_ACCESS),
      "on hold",
      ["Your first payment hasn't gone through. Finish it in Manage billing."],
    ],
    [
      "past due beyond its grace",
      holds(sub({ status: "past_due" }), NO_ACCESS),
      "on hold",
      [
        "Vendor Pro is off: your last payment didn't go through. Update your payment details in Manage billing.",
      ],
    ],
    [
      "in a status the portal has no words for",
      holds(sub({ status: "something_new" }), NO_ACCESS),
      "on hold",
      ["Vendor Pro is off until the subscription is sorted out in Manage billing."],
    ],
    [
      "lapsed",
      read({ status: { subscriptions: [sub({ status: "canceled" })] } }),
      "ended",
      [
        "Your Vendor Pro subscription has ended.",
        "With Vendor Pro, couples' enquiries arrive as conversations here, where you reply and send quotes.",
      ],
    ],
    [
      "given by Cire until a day",
      grant("2027-03-01T12:00:00.000Z"),
      "vendor pro",
      [
        "Cire has given this organisation Vendor Pro until 1 Mar 2027.",
        "Subscribe to keep it after that.",
      ],
    ],
    [
      "given by Cire with no end",
      grant(null),
      "vendor pro",
      ["Cire has given this organisation Vendor Pro."],
    ],
  ] as const)("%s: its chip and its words", (_label, value, chip, lines) => {
    show(billing(value));
    expect(screen.getByText(chip)).toBeInTheDocument();
    for (const line of lines) expect(exactly(line)).toBeInTheDocument();
  });

  it("gives the renewal day to a machine as well as a reader", () => {
    show(billing(holds(sub(), ACCESS)));
    expect(screen.getByText("1 Jan 2027")).toHaveAttribute("datetime", "2027-01-01T12:00:00.000Z");
  });

  it("offers the plans on a grant, and asks to subscribe only when the grant ends", () => {
    show(billing(grant("2027-03-01T12:00:00.000Z")));
    expect(planCards()).toHaveLength(2);
    cleanup();
    show(billing(grant(null)));
    expect(planCards()).toHaveLength(2);
    expect(screen.queryByText("Subscribe to keep it after that.")).not.toBeInTheDocument();
  });
});
