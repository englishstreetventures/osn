import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

let billingAnswer: unknown = null;

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION, dashboardFetch } = await import("../test-support/dashboard");
  const authFetch = async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input));
    if (pathname.endsWith("/billing")) {
      return new Response(JSON.stringify(billingAnswer), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return dashboardFetch(input);
  };
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch,
      logout: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
}));
vi.mock("../../src/lib/billing-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/billing-store")>()),
  pollUntilActive: async () => "processing" as const,
}));

import VendorApp from "../../src/components/VendorApp";
import type { BillingPlan, BillingRead, BillingSubscription } from "../../src/lib/billing-store";
import { setThemePreference } from "../../src/lib/preferences";
import fixture from "../fixtures/billing-read.json";
import { ORGS } from "../test-support/dashboard";
import { useFallbackFonts } from "../test-support/fonts";

const VIEWPORTS = [
  { name: "390", width: 390, height: 844 },
  { name: "1280", width: 1280, height: 900 },
] as const;
const THEMES = ["light", "dark"] as const;

const shot = (name: string) => `../../../../e2e-artifacts/cire-billing/vendor/${name}.png`;

const ORG = ORGS[0]!;

const NOW = isoToEpochMilliseconds("2026-12-08T09:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => epochMillisecondsToIso(NOW + days * DAY);

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(NOW);
});
afterAll(() => vi.useRealTimers());

const sub = (over: Partial<BillingSubscription> = {}): BillingSubscription => ({
  planId: "vendor_pro_monthly",
  status: "active",
  interval: "month",
  currency: "AUD",
  currentPeriodEnd: inDays(24),
  trialEnd: null,
  cancelAtPeriodEnd: false,
  pastDueSince: null,
  currentPeriodPaid: true,
  ...over,
});

type Access = NonNullable<BillingRead["status"]["features"]["vendor_pro"]>;
const access = (over: Partial<Access> = {}): Access => ({
  allowed: true,
  reason: "subscription",
  status: "active",
  until: inDays(26),
  ...over,
});
const NONE: Access = { allowed: false, reason: "none", status: null, until: null };

function answer(
  over: Omit<Partial<BillingRead>, "status"> & { status?: Partial<BillingRead["status"]> } = {},
): BillingRead {
  const { status, ...rest } = over;
  return {
    plans: fixture.plans,
    canManage: true,
    enforced: false,
    ...rest,
    status: { subscriptions: [], grants: [], features: { vendor_pro: NONE }, ...status },
  };
}

function withdrawn(plan: BillingPlan): BillingPlan {
  return { ...plan, available: false };
}

interface Case {
  name: string;
  read: BillingRead;
  at?: string;
  trip?: true;
  shows: RegExp;
  plans: boolean;
}

const BILLING = `/#/orgs/${ORG.id}/billing`;

const CASES: Case[] = [
  { name: "free", read: answer(), shows: /arrive as conversations here/, plans: true },
  {
    name: "free-enforced",
    read: answer({ enforced: true }),
    shows: /reach you by email/,
    plans: true,
  },
  {
    name: "trial",
    read: answer({
      status: {
        subscriptions: [
          sub({ status: "trialing", trialEnd: inDays(12), currentPeriodPaid: false }),
        ],
        features: { vendor_pro: access({ reason: "trial", status: "trialing" }) },
      },
    }),
    shows: /trial runs until/,
    plans: false,
  },
  {
    name: "active",
    read: answer({
      status: { subscriptions: [sub()], features: { vendor_pro: access() } },
    }),
    shows: /renews on/,
    plans: false,
  },
  {
    name: "cancelling",
    read: answer({
      status: {
        subscriptions: [sub({ cancelAtPeriodEnd: true })],
        features: { vendor_pro: access() },
      },
    }),
    shows: /won't renew/,
    plans: false,
  },
  {
    name: "past-due",
    read: answer({
      status: {
        subscriptions: [sub({ status: "past_due", pastDueSince: inDays(-2) })],
        features: { vendor_pro: access({ reason: "grace", status: "past_due", until: inDays(5) }) },
      },
    }),
    shows: /stays on until/,
    plans: false,
  },
  {
    name: "needs-portal",
    read: answer({
      status: {
        subscriptions: [sub({ status: "unpaid" })],
        features: { vendor_pro: { ...NONE, status: "unpaid" } },
      },
    }),
    shows: /payment is overdue/,
    plans: false,
  },
  {
    name: "lapsed-locked",
    read: answer({
      status: { subscriptions: [sub({ status: "canceled", currency: "INR" })] },
    }),
    shows: /one billing account holds one currency/,
    plans: true,
  },
  {
    name: "granted",
    read: answer({
      status: {
        grants: [{ featureId: "vendor_pro", expiresAt: inDays(40) }],
        features: { vendor_pro: access({ reason: "grant", status: null, until: inDays(40) }) },
      },
    }),
    shows: /Cire has given this organisation Vendor Pro until/,
    plans: true,
  },
  {
    name: "no-plans",
    read: answer({ plans: fixture.plans.map(withdrawn) }),
    shows: /No plans on offer/,
    plans: false,
  },
  {
    name: "portal-return",
    read: answer({
      status: { subscriptions: [sub()], features: { vendor_pro: access() } },
    }),
    at: "/?billing=return",
    trip: true,
    shows: /can take a minute to show here/,
    plans: false,
  },
  {
    name: "still-processing",
    read: answer(),
    at: "/?billing=done",
    trip: true,
    shows: /still confirming/,
    plans: false,
  },
  {
    name: "member",
    read: answer({
      canManage: false,
      status: { subscriptions: [sub({ status: "canceled" })] },
    }),
    shows: /An organisation admin manages billing/,
    plans: true,
  },
  {
    name: "listing-past-due",
    read: answer({
      status: {
        subscriptions: [sub({ status: "past_due", pastDueSince: inDays(-2) })],
        features: { vendor_pro: access({ reason: "grace", status: "past_due", until: inDays(5) }) },
      },
    }),
    at: `/#/orgs/${ORG.id}`,
    shows: /payment didn't go through/,
    plans: false,
  },
];

async function renderAt(state: Case) {
  useFallbackFonts();
  billingAnswer = state.read;
  if (state.trip) {
    sessionStorage.setItem(
      "cire.vendor.billing-trip",
      JSON.stringify({ orgId: ORG.id, startedAt: epochMilliseconds() }),
    );
  }
  history.replaceState(null, "", state.at ?? BILLING);
  render(() => (
    <div class="@container/frame">
      <VendorApp />
    </div>
  ));
  await screen.findByText(state.shows, {}, { timeout: 5_000 });
  await document.fonts.ready;
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
}

const pill = (el: Element) => {
  const radius = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius);
  return radius >= el.getBoundingClientRect().height / 2;
};

afterEach(() => {
  cleanup();
  setThemePreference("system");
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.removeAttribute("style");
  history.replaceState(null, "", "/");
});

describe("the vendor billing view, drawn", () => {
  for (const state of CASES) {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        it(`${state.name}, ${viewport.name}px ${theme}`, async () => {
          await page.viewport(viewport.width, viewport.height);
          setThemePreference(theme);
          await renderAt(state);
          expect(document.documentElement.dataset.theme).toBe(theme);

          expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(viewport.width);

          const strip = screen.getByRole("group", { name: ORG.name });
          const current = within(strip).getByRole("button", { current: "page" });
          expect(current.textContent).toBe(
            state.name.startsWith("listing") ? "Listing" : "Billing",
          );
          for (const button of screen.queryAllByRole("button", {
            name: /^(Subscribe|Manage billing)/,
          })) {
            expect(pill(button)).toBe(true);
          }

          const list = screen.queryByRole("list", { name: "Plans" });
          const [a, b] = (list ? within(list).getAllByRole("listitem") : []).map((card) =>
            card.getBoundingClientRect(),
          );
          const layout =
            !a || !b
              ? "none"
              : Math.round(a.top) === Math.round(b.top)
                ? "row"
                : b.top >= a.bottom
                  ? "column"
                  : "overlap";
          expect(layout).toBe(!state.plans ? "none" : viewport.width >= 1280 ? "row" : "column");
          for (const card of list ? within(list).getAllByRole("listitem") : []) {
            expect(getComputedStyle(card).borderTopLeftRadius).toBe("6px");
          }

          await page.viewport(viewport.width, document.documentElement.scrollHeight);
          await page.screenshot({ path: shot(`${state.name}-${viewport.name}-${theme}`) });
        });
      }
    }
  }
});

describe("a return for an organisation the vendor is not in", () => {
  it("lands on the picker, with the address clean", async () => {
    billingAnswer = answer();
    sessionStorage.setItem(
      "cire.vendor.billing-trip",
      JSON.stringify({ orgId: "org_gone", startedAt: epochMilliseconds() }),
    );
    history.replaceState(null, "", "/?billing=done");
    render(() => <VendorApp />);

    expect(
      await screen.findByRole("button", { name: new RegExp(ORG.name) }, { timeout: 5_000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Loading your organisations…")).not.toBeInTheDocument();
    expect(location.search).toBe("");
    expect(location.hash).toBe("");
  });
});
