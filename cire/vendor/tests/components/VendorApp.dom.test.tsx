import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let mockSession: () => { profile: { id: string } } | null | undefined = () => ({
  profile: { id: "p1" },
});
let mockSessionError: () => "network" | "server" | "rate_limited" | null = () => null;
const mockRefresh = vi.fn().mockResolvedValue(undefined);

vi.mock("@shared/rp-auth/solid", () => {
  const readCalendar = async () => Response.json({ availability: null });
  return {
    AuthProvider: (props: any) => props.children,
    useAuth: () => ({
      session: () => mockSession(),
      sessionError: () => mockSessionError(),
      activeProfileId: () => "p-vendor",
      authFetch: vi.fn(readCalendar),
      logout: vi.fn(),
      refresh: mockRefresh,
    }),
  };
});
vi.mock("../../src/lib/vendor-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/vendor-store")>();
  return {
    ...actual,
    listMyOrgs: vi.fn(),
    fetchListing: vi.fn().mockResolvedValue({ listing: null, canEdit: true }),
  };
});
vi.mock("../../src/lib/enquiries-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/enquiries-store")>();
  return {
    ...actual,
    listEnquiries: vi.fn(),
    getEnquiryMessages: vi
      .fn()
      .mockResolvedValue({ messages: [], ended: false, quotedMinor: null }),
  };
});
vi.mock("../../src/lib/billing-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/billing-store")>();
  return { ...actual, fetchBilling: vi.fn(), pollUntilActive: vi.fn() };
});
vi.mock("../../src/components/OrgView", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/components/OrgView")>();
  return { ...actual, loadBillingPanel: vi.fn(actual.loadBillingPanel) };
});
vi.mock("../../src/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/api")>();
  return {
    ...actual,
    redirectToLogin: vi.fn(),
    signOutToLogin: vi.fn(async () => {}),
  };
});

import { AuthExpiredError } from "@shared/rp-auth";

import { loadBillingPanel } from "../../src/components/OrgView";
import VendorApp from "../../src/components/VendorApp";
import { redirectToLogin, signOutToLogin } from "../../src/lib/api";
import {
  type BillingRead,
  BillingRequestError,
  fetchBilling,
  pollUntilActive,
} from "../../src/lib/billing-store";
import { listEnquiries, type VendorEnquiryListItem } from "../../src/lib/enquiries-store";
import {
  fetchListing,
  type Listing,
  listMyOrgs,
  type OrgSummary,
  seedClaimedListing,
} from "../../src/lib/vendor-store";

const CLAIMED_LISTING_KEY = "cire.vendor.claimed-listing";
const BILLING_TRIP_KEY = "cire.vendor.billing-trip";

const noteTrip = (orgId: string, startedAt = epochMilliseconds()) =>
  sessionStorage.setItem(BILLING_TRIP_KEY, JSON.stringify({ orgId, startedAt }));

const claimedListing: Listing = {
  id: "dv1",
  ownerOrgId: "o1",
  name: "Rosewood Barn",
  description: null,
  email: "hello@rosewood.example",
  phone: "0400 000 000",
  website: null,
  instagram: null,
  locationText: "Hunter Valley",
  priceBand: "$$",
  priceMinMinor: null,
  priceMaxMinor: null,
  listed: "live",
  categories: ["venue"],
  createdAt: 1,
  updatedAt: 2,
};

const enquiry = (id: string, weddingName: string, lastMessageAt: number) =>
  ({
    id,
    weddingId: `w_${id}`,
    directoryVendorId: "dv1",
    vendorId: "v1",
    status: "open",
    canReply: true,
    willEmail: false,
    routing: "thread",
    emailed: false,
    quotedMinor: null,
    currency: "AUD",
    lastMessageAt,
    createdAt: 0,
    updatedAt: 0,
    vendorName: "Vendor",
    category: "venue",
    weddingName,
  }) satisfies VendorEnquiryListItem;

const billingRead = (status: Partial<BillingRead["status"]> = {}): BillingRead => ({
  status: {
    subscriptions: [],
    grants: [],
    features: { vendor_pro: { allowed: false, reason: "none", status: null, until: null } },
    ...status,
  },
  plans: [],
  canManage: true,
  enforced: false,
});

const PAST_DUE = billingRead({
  subscriptions: [
    {
      planId: "vendor_pro_monthly",
      status: "past_due",
      interval: "month",
      currency: "AUD",
      currentPeriodEnd: "2027-01-01T12:00:00.000Z",
      trialEnd: null,
      cancelAtPeriodEnd: false,
      pastDueSince: "2026-12-05T12:00:00.000Z",
      currentPeriodPaid: false,
    },
  ],
  features: {
    vendor_pro: {
      allowed: true,
      reason: "grace",
      status: "past_due",
      until: "2099-12-12T12:00:00.000Z",
    },
  },
});

const org = (id: string, name: string): OrgSummary => ({
  id,
  handle: name.toLowerCase(),
  name,
  description: null,
  avatarUrl: null,
  ownerId: "p1",
  createdAt: "",
  updatedAt: "",
});
const ACME = org("o1", "Acme");
const BRAMBLE = org("o2", "Bramble");

beforeEach(() => {
  vi.mocked(listMyOrgs).mockResolvedValue([ACME, BRAMBLE]);
  vi.mocked(fetchBilling).mockImplementation(() =>
    Promise.reject(new BillingRequestError(404, null)),
  );
  vi.mocked(pollUntilActive).mockImplementation(() => new Promise(() => {}));
});

beforeAll(async () => {
  await import("../../src/components/ProfileMenu");
  await import("../../src/components/VendorEnquiryThread");
}, 30_000);

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
  mockSession = () => ({ profile: { id: "p1" } });
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("VendorApp", () => {
  it("signs out to a plain sign-in page, with nothing to resume", async () => {
    render(() => <VendorApp />);
    await waitFor(() => expect(screen.getByText("Acme")).toBeInTheDocument());
    const trigger = screen.getByRole("button", { name: /account menu/i });
    fireEvent.pointerEnter(trigger);
    await waitFor(
      () =>
        expect(screen.getByRole("button", { name: /account menu/i })).toHaveAttribute(
          "aria-expanded",
        ),
      { timeout: 4_000 },
    );
    fireEvent.pointerDown(screen.getByRole("button", { name: /account menu/i }), { button: 0 });
    fireEvent.click(await screen.findByRole("menuitem", { name: /sign out/i }));
    await waitFor(() => expect(signOutToLogin).toHaveBeenCalledTimes(1));
    expect(redirectToLogin).not.toHaveBeenCalled();
  });

  it("redirects to login and does not render the org picker when unauthenticated", async () => {
    mockSession = () => null;
    render(() => <VendorApp />);
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
    expect(screen.queryByText("Acme")).not.toBeInTheDocument();
  });

  describe("claim handoff", () => {
    it("moves the claim's seed out of sessionStorage as the page loads, then hands it to that org's editor", async () => {
      seedClaimedListing("o1", claimedListing);
      history.replaceState(null, "", "/#/orgs/o1");

      render(() => <VendorApp />);

      expect(sessionStorage.getItem(CLAIMED_LISTING_KEY)).toBeNull();

      await waitFor(() => expect(screen.getByDisplayValue("Rosewood Barn")).toBeInTheDocument());
      expect(document.querySelector("[data-skeleton-outline]")).toBeNull();
      expect(fetchListing).not.toHaveBeenCalled();
    });

    it("moves the seed out of sessionStorage even when the vendor is signed out", async () => {
      mockSession = () => null;
      seedClaimedListing("o1", claimedListing);

      render(() => <VendorApp />);

      expect(sessionStorage.getItem(CLAIMED_LISTING_KEY)).toBeNull();
      await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
    });

    it("falls back to fetching when there was no claim", async () => {
      render(() => <VendorApp />);

      fireEvent.click(await screen.findByRole("button", { name: /Acme/ }));

      await waitFor(() => expect(fetchListing).toHaveBeenCalledWith(expect.anything(), "o1"));
    });
  });

  describe("view tabs", () => {
    const page = { enquiries: [enquiry("e1", "Alex & Sam", 1_000)], nextCursor: null };

    it("opens the inbox from the Enquiries tab, and keeps it in the address bar", async () => {
      vi.mocked(listEnquiries).mockResolvedValue(page);

      render(() => <VendorApp />);
      await screen.findByText("Acme");
      fireEvent.click(screen.getByRole("button", { name: "Enquiries" }));
      expect(screen.getByRole("heading", { name: "Your inbox" })).toBeInTheDocument();

      expect(await screen.findByRole("button", { name: /Alex & Sam/ })).toBeInTheDocument();
      expect(screen.queryByText("Acme")).not.toBeInTheDocument();
      expect(location.hash).toBe("#/enquiries");
    });

    it("goes back to the listings from the Listings tab, and clears the inbox from the address bar", async () => {
      vi.mocked(listEnquiries).mockResolvedValue(page);
      history.replaceState(null, "", "/#/enquiries");

      render(() => <VendorApp />);
      await screen.findByRole("button", { name: /Alex & Sam/ });
      fireEvent.click(screen.getByRole("button", { name: "Listings" }));
      expect(screen.getByText("Loading your organisations…")).toBeInTheDocument();

      expect(await screen.findByText("Acme")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Alex & Sam/ })).not.toBeInTheDocument();
      expect(location.hash).toBe("");
    });

    it("shows the inbox, not the last thread, when the vendor comes back to it", async () => {
      vi.mocked(listEnquiries).mockResolvedValue(page);
      history.replaceState(null, "", "/#/enquiries");

      render(() => <VendorApp />);
      fireEvent.click(await screen.findByRole("button", { name: /Alex & Sam/ }));
      await screen.findByRole("button", { name: /Back to enquiries/ });
      fireEvent.click(screen.getByRole("button", { name: "Listings" }));
      fireEvent.click(screen.getByRole("button", { name: "Enquiries" }));
      expect(screen.getByRole("heading", { name: "Your inbox" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Back to enquiries/ })).not.toBeInTheDocument();

      expect(await screen.findByRole("button", { name: /Alex & Sam/ })).toBeInTheDocument();
    });
  });

  describe("billing", () => {
    const billingTab = () => screen.getByRole("button", { name: "Billing" });

    it("F17 F24 back from Checkout this tab started, strips ?billing in one replaceState, opens billing and confirms", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead());
      noteTrip("o1");
      history.replaceState(null, "", "/?billing=done&x=1");
      const replace = vi.spyOn(history, "replaceState");
      const push = vi.spyOn(history, "pushState");

      render(() => <VendorApp />);

      expect(replace).toHaveBeenCalledTimes(1);
      expect(replace).toHaveBeenCalledWith(null, "", "/?x=1#/orgs/o1/billing");
      expect(location.search).toBe("?x=1");
      expect(location.hash).toBe("#/orgs/o1/billing");
      expect(sessionStorage.getItem(BILLING_TRIP_KEY)).toBeNull();

      expect(await screen.findByText("Confirming your subscription…")).toBeInTheDocument();
      expect(pollUntilActive).toHaveBeenCalledWith(expect.anything(), "o1", expect.anything());
      expect(billingTab()).toHaveAttribute("aria-current", "page");
      expect(push).not.toHaveBeenCalled();
      expect(replace).toHaveBeenCalledTimes(1);
    });

    it("F18 back from a cancelled Checkout, opens billing and says so, with no poll", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead());
      noteTrip("o1");
      history.replaceState(null, "", "/?billing=cancelled");

      render(() => <VendorApp />);

      expect(await screen.findByText("Checkout closed. Nothing was charged.")).toBeInTheDocument();
      expect(location.pathname).toBe("/");
      expect(location.search).toBe("");
      expect(location.hash).toBe("#/orgs/o1/billing");
      expect(pollUntilActive).not.toHaveBeenCalled();
    });

    it("F19 back for an organisation the vendor is not in, shows the picker with the parameter gone", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead());
      noteTrip("zz");
      history.replaceState(null, "", "/?billing=done");

      render(() => <VendorApp />);

      expect(await screen.findByRole("button", { name: /Acme/ })).toBeInTheDocument();
      expect(location.search).toBe("");
      expect(location.hash).toBe("");
      expect(fetchBilling).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        "zz",
        expect.any(AbortSignal),
      );
      expect(vi.mocked(fetchBilling).mock.calls[0]![2]!.aborted).toBe(true);
      expect(pollUntilActive).not.toHaveBeenCalled();
      expect(listMyOrgs).toHaveBeenCalledTimes(1);
    });

    it("reads an organisation's billing beside the list call that confirms it, once", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead());
      let list: (orgs: OrgSummary[]) => void = () => {};
      vi.mocked(listMyOrgs).mockReturnValueOnce(new Promise((resolve) => (list = resolve)));
      history.replaceState(null, "", "/#/orgs/o1/billing");

      render(() => <VendorApp />);

      expect(fetchBilling).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        "o1",
        expect.any(AbortSignal),
      );
      list([ACME]);
      expect(await screen.findByText(/arrive as conversations here/)).toBeInTheDocument();
      expect(fetchBilling).toHaveBeenCalledTimes(1);
      expect(vi.mocked(fetchBilling).mock.calls[0]![2]!.aborted).toBe(false);
    });

    it("F23 a ?billing=done this tab did not start opens nothing, reads nothing and confirms nothing", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead());
      history.replaceState(null, "", "/?billing=done");

      render(() => <VendorApp />);

      expect(location.search).toBe("");
      expect(location.hash).toBe("");
      expect(await screen.findByRole("button", { name: /Acme/ })).toBeInTheDocument();
      expect(fetchBilling).not.toHaveBeenCalled();
      expect(pollUntilActive).not.toHaveBeenCalled();
      expect(screen.queryByText(/Confirming|still confirming/)).not.toBeInTheDocument();
    });

    it("F23 a ?billing=done beside an organisation's own address is a plain visit: one read, no poll", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead());
      history.replaceState(null, "", "/?billing=done#/orgs/o1/billing");

      render(() => <VendorApp />);

      expect(location.search).toBe("");
      expect(location.hash).toBe("#/orgs/o1/billing");
      expect(await screen.findByText(/arrive as conversations here/)).toBeInTheDocument();
      expect(fetchBilling).toHaveBeenCalledTimes(1);
      expect(pollUntilActive).not.toHaveBeenCalled();
      expect(screen.queryByText(/Confirming|still confirming/)).not.toBeInTheDocument();
    });

    it("F25 a trip noted more than a day ago is not honoured, and is deleted", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead());
      noteTrip("o1", epochMilliseconds() - 25 * 60 * 60 * 1000);
      history.replaceState(null, "", "/?billing=done");

      render(() => <VendorApp />);

      expect(sessionStorage.getItem(BILLING_TRIP_KEY)).toBeNull();
      expect(location.hash).toBe("");
      expect(await screen.findByRole("button", { name: /Acme/ })).toBeInTheDocument();
      expect(fetchBilling).not.toHaveBeenCalled();
      expect(pollUntilActive).not.toHaveBeenCalled();
    });

    it("F27 a ?billing= word Stripe never sends opens nothing, and spends the trip", async () => {
      noteTrip("o1");
      history.replaceState(null, "", "/?billing=evil");

      render(() => <VendorApp />);

      expect(sessionStorage.getItem(BILLING_TRIP_KEY)).toBeNull();
      expect(location.search).toBe("");
      expect(location.hash).toBe("");
      expect(await screen.findByRole("button", { name: /Acme/ })).toBeInTheDocument();
      expect(fetchBilling).not.toHaveBeenCalled();
    });

    it("keeps the trip on a visit with no ?billing=, so Back from Stripe and Forward to pay still lands", async () => {
      noteTrip("o1");
      history.replaceState(null, "", "/#/orgs/o1");

      render(() => <VendorApp />);

      expect(await screen.findByRole("button", { name: "Save listing" })).toBeInTheDocument();
      expect(sessionStorage.getItem(BILLING_TRIP_KEY)).not.toBeNull();
    });

    it("F20 a reload on #/orgs/o1/billing opens o1's billing, and the listing shares its read", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead({ subscriptions: [] }));
      history.replaceState(null, "", "/#/orgs/o1/billing");

      render(() => <VendorApp />);

      expect(await screen.findByText(/arrive as conversations here/)).toBeInTheDocument();
      expect(billingTab()).toHaveAttribute("aria-current", "page");
      expect(fetchBilling).toHaveBeenCalledWith(expect.anything(), "o1", expect.anything());

      fireEvent.click(screen.getByRole("button", { name: "Listing" }));
      expect(location.hash).toBe("#/orgs/o1");
      expect(await screen.findByRole("button", { name: "Save listing" })).toBeInTheDocument();
      fireEvent.click(billingTab());
      expect(location.hash).toBe("#/orgs/o1/billing");
      expect(await screen.findByText(/arrive as conversations here/)).toBeInTheDocument();
      expect(fetchBilling).toHaveBeenCalledTimes(1);
    });

    it("hides the listing while billing shows, and keeps an edit not yet saved through the trip", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead({ subscriptions: [] }));
      history.replaceState(null, "", "/#/orgs/o1");

      render(() => <VendorApp />);

      expect(await screen.findByRole("button", { name: "Save listing" })).toBeInTheDocument();
      fireEvent.input(screen.getByLabelText("Description"), {
        target: { value: "Not saved yet" },
      });
      fireEvent.click(billingTab());
      expect(await screen.findByText(/arrive as conversations here/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Save listing" })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Listing" }));
      expect(await screen.findByRole("button", { name: "Save listing" })).toBeInTheDocument();
      expect(screen.getByLabelText("Description")).toHaveValue("Not saved yet");
    });

    it("F21 warns on the listing view when a payment is past due, and opens billing from it", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(PAST_DUE);
      history.replaceState(null, "", "/#/orgs/o1");

      render(() => <VendorApp />);

      expect(
        await screen.findByText(/Your last Vendor Pro payment didn't go through/),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Open billing" }));
      expect(billingTab()).toHaveAttribute("aria-current", "page");
      expect(await screen.findByRole("button", { name: "Manage billing" })).toBeInTheDocument();
    });

    it("F21 says on the listing view when Vendor Pro is off until billing is sorted out", async () => {
      vi.mocked(fetchBilling).mockResolvedValue({
        ...PAST_DUE,
        status: {
          ...PAST_DUE.status,
          subscriptions: [{ ...PAST_DUE.status.subscriptions[0]!, status: "unpaid" }],
          features: {
            vendor_pro: { allowed: false, reason: "none", status: "unpaid", until: null },
          },
        },
      });
      history.replaceState(null, "", "/#/orgs/o1");

      render(() => <VendorApp />);

      expect(
        await screen.findByText(/Vendor Pro is off until billing is sorted out/),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Open billing" }));
      expect(billingTab()).toHaveAttribute("aria-current", "page");
    });

    it("goes back to every organisation from an organisation's billing", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead());
      history.replaceState(null, "", "/#/orgs/o1/billing");

      render(() => <VendorApp />);

      fireEvent.click(await screen.findByRole("button", { name: /All organisations/ }));
      expect(await screen.findByRole("button", { name: /Acme/ })).toBeInTheDocument();
      expect(location.hash).toBe("");
    });

    it("F21 shows nothing about billing on the listing view where billing is not mounted", async () => {
      history.replaceState(null, "", "/#/orgs/o1");

      render(() => <VendorApp />);

      expect(await screen.findByRole("button", { name: "Save listing" })).toBeInTheDocument();
      await waitFor(() => expect(fetchBilling).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByText(/Vendor Pro|isn't available/)).not.toBeInTheDocument();
    });

    it("follows Back between an organisation's two views, and to another organisation's billing", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead());
      history.replaceState(null, "", "/#/orgs/o1/billing");

      render(() => <VendorApp />);
      expect(await screen.findByText(/arrive as conversations here/)).toBeInTheDocument();

      history.replaceState(null, "", "/#/orgs/o1");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      flush();
      expect(screen.getByRole("button", { name: "Listing" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(await screen.findByRole("button", { name: "Save listing" })).toBeInTheDocument();
      expect(fetchBilling).toHaveBeenCalledTimes(1);

      history.replaceState(null, "", "/#/orgs/o2/billing");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      flush();
      expect(await screen.findByRole("heading", { name: "Bramble" })).toBeInTheDocument();
      expect(billingTab()).toHaveAttribute("aria-current", "page");
      expect(fetchBilling).toHaveBeenCalledTimes(2);
      expect(fetchBilling).toHaveBeenLastCalledWith(
        expect.anything(),
        "o2",
        expect.any(AbortSignal),
      );
    });

    it("leaves the open organisation while another's address is read, reading its billing beside the list call", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead());
      history.replaceState(null, "", "/#/orgs/o1");

      render(() => <VendorApp />);
      expect(await screen.findByRole("button", { name: "Save listing" })).toBeInTheDocument();

      let list: (orgs: OrgSummary[]) => void = () => {};
      vi.mocked(listMyOrgs).mockReturnValueOnce(new Promise((resolve) => (list = resolve)));
      history.replaceState(null, "", "/#/orgs/o2/billing");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      flush();
      expect(screen.getByText("Loading your organisations…")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Save listing" })).not.toBeInTheDocument();
      expect(fetchBilling).toHaveBeenLastCalledWith(
        expect.anything(),
        "o2",
        expect.any(AbortSignal),
      );

      list([ACME, BRAMBLE]);
      expect(await screen.findByRole("heading", { name: "Bramble" })).toBeInTheDocument();
      expect(fetchBilling).toHaveBeenCalledTimes(2);
    });

    it("fetches the billing view's chunk once an organisation's address is read, not on a plain visit", async () => {
      render(() => <VendorApp />);
      expect(await screen.findByRole("button", { name: /Acme/ })).toBeInTheDocument();
      expect(loadBillingPanel).not.toHaveBeenCalled();

      vi.mocked(listMyOrgs).mockReturnValueOnce(new Promise(() => {}));
      history.replaceState(null, "", "/#/orgs/o1");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      flush();
      expect(screen.getByText("Loading your organisations…")).toBeInTheDocument();
      expect(loadBillingPanel).toHaveBeenCalledOnce();
    });

    it("opens nothing for an address that only starts like an organisation's billing", async () => {
      history.replaceState(null, "", "/#/orgs/o1/billingX");

      render(() => <VendorApp />);

      expect(await screen.findByRole("button", { name: /Acme/ })).toBeInTheDocument();
      expect(fetchBilling).not.toHaveBeenCalled();
    });

    it("opening straight on billing reads no listing until the Listing view is asked for", async () => {
      vi.mocked(fetchBilling).mockResolvedValue(billingRead());
      history.replaceState(null, "", "/#/orgs/o1/billing");

      render(() => <VendorApp />);

      expect(await screen.findByText(/arrive as conversations here/)).toBeInTheDocument();
      expect(fetchListing).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Listing" }));
      await waitFor(() => expect(fetchListing).toHaveBeenCalledWith(expect.anything(), "o1"));
    });

    it("signs the vendor in again when the billing read finds the session expired", async () => {
      vi.mocked(fetchBilling).mockRejectedValue(new AuthExpiredError());
      history.replaceState(null, "", "/#/orgs/o1/billing");

      render(() => <VendorApp />);

      await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
    });
  });

  describe("enquiries", () => {
    it("keeps the pages it loaded through a visit to a thread", async () => {
      const pageOne = { enquiries: [enquiry("e2", "Alex & Sam", 2_000)], nextCursor: "2.e2" };
      const pageTwo = { enquiries: [enquiry("e1", "Kim & Lee", 1_000)], nextCursor: null };
      vi.mocked(listEnquiries).mockImplementation(async (_fetch, cursor) =>
        cursor === undefined ? pageOne : pageTwo,
      );
      history.replaceState(null, "", "/#/enquiries");

      render(() => <VendorApp />);
      fireEvent.click(await screen.findByRole("button", { name: "Load more enquiries" }));
      fireEvent.click(await screen.findByRole("button", { name: /Kim & Lee/ }));
      fireEvent.click(await screen.findByRole("button", { name: /Back to enquiries/ }));

      expect(await screen.findByRole("button", { name: /Kim & Lee/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Alex & Sam/ })).toBeInTheDocument();
      expect(vi.mocked(listEnquiries).mock.calls.map((call) => call[1])).toEqual([
        undefined,
        "2.e2",
        undefined,
        "2.e2",
      ]);
    });
  });

  describe("session outage handling", () => {
    afterEach(() => {
      mockSession = () => ({ profile: { id: "p1" } });
      mockSessionError = () => null;
      mockRefresh.mockReset().mockResolvedValue(undefined);
    });

    it("shows a retryable outage notice inside <main>, keeps it in place through one check at a time, announces the next failure, and recovers", async () => {
      const [sessionSig, setSessionSig] = createSignal<
        { profile: { id: string } } | null | undefined
      >(undefined);
      const [errSig, setErrSig] = createSignal<"network" | "rate_limited" | "server" | null>(
        "server",
      );
      mockSession = () => sessionSig();
      mockSessionError = () => errSig();

      let finishRefresh!: () => void;
      mockRefresh.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishRefresh = resolve;
          }),
      );

      render(() => <VendorApp />);

      expect(screen.getByRole("main")).toBeTruthy();
      const alert = screen.getByRole("alert");
      const firstWords = alert.lastElementChild;
      expect(alert.textContent).toMatch(/temporarily unavailable/i);
      expect(alert.textContent).not.toMatch(/please/i);
      expect(redirectToLogin).not.toHaveBeenCalled();

      const btn = screen.getByRole("button", { name: "Try again" });
      fireEvent.click(btn);
      expect(screen.getByRole("button", { name: "Checking…" })).toBe(btn);
      expect(screen.getByRole("alert")).toBe(alert);
      fireEvent.click(btn);
      await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));

      setErrSig("rate_limited");
      finishRefresh();
      await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBe(btn));
      expect(screen.getByRole("alert")).toBe(alert);
      expect(alert.textContent).toBe(
        "Warning: Too many tries for now. Wait a minute, then try again.",
      );
      expect(alert.lastElementChild).not.toBe(firstWords);

      mockRefresh.mockImplementationOnce(async () => {
        setErrSig(null);
        setSessionSig({ profile: { id: "p1" } });
      });
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByText("Acme")).toBeInTheDocument();
    });
  });
});
