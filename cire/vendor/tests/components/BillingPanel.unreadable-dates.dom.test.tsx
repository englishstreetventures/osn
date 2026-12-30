import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch: vi.fn() }) }));

import BillingPanel from "../../src/components/BillingPanel";
import type { BillingRead } from "../../src/lib/billing-store";
import type { OrgBilling } from "../../src/lib/org-billing";

afterEach(cleanup);

const show = (status: BillingRead["status"]) => {
  const billing: OrgBilling = {
    read: () => ({ status, plans: [], canManage: true, enforced: false }),
    loading: () => false,
    problem: () => null,
    poll: () => null,
    returning: () => null,
    refresh: vi.fn(),
  };
  render(() => <BillingPanel orgId="org_bloom" orgName="Bloom Florals" billing={billing} />);
};

const access = (reason: "subscription" | "grant", until: string | null) => ({
  vendor_pro: { allowed: true, reason, status: null, until },
});

it.each([
  ["text that is no time", "soon"],
  [
    "the epoch, which the billing Worker sends for a time it could not read",
    "1970-01-01T00:00:00.000Z",
  ],
])("names no renewal day for %s", (_what, end) => {
  show({
    subscriptions: [
      {
        planId: "vendor_pro_monthly",
        status: "active",
        interval: "month",
        currency: "AUD",
        currentPeriodEnd: end,
        trialEnd: null,
        cancelAtPeriodEnd: false,
        pastDueSince: null,
        currentPeriodPaid: true,
      },
    ],
    grants: [],
    features: access("subscription", end),
  });
  expect(screen.getByText("Vendor Pro is on.")).toBeTruthy();
});

it.each([["soon"], ["1970-01-01T00:00:00.000Z"]])(
  "reads a grant that ends at %s as over, never as one with no end",
  (end) => {
    show({
      subscriptions: [],
      grants: [{ featureId: "vendor_pro", expiresAt: end }],
      features: access("grant", end),
    });
    expect(screen.queryByText(/Cire has given this organisation/)).toBeNull();
    expect(screen.getByText("free")).toBeTruthy();
  },
);
