import { cleanup, render, screen, within } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

/**
 * The billing view in a real engine, in every state it draws: free with the
 * gate enforced and not, trial, active, cancelling, past due, on hold, lapsed
 * and held to its past currency, still confirming after Checkout, and a member
 * who is not an admin — plus the listing view's past-due warning.
 *
 * Each picture is the whole dashboard, at a phone's width and a desktop's,
 * light and dark, written to `e2e-artifacts/cire-billing/vendor/` at the
 * repository root (gitignored). Each also measures what a picture can hide:
 * nothing wider than the screen, the plan cards side by side only where two
 * fit, and every action a pill.
 */

// What the billing read answers in the case being drawn.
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
    }),
  };
});
// Signed in throughout, so this never fires; mocked so a slip cannot navigate
// the test frame away.
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
}));
// The poll's five reads take 23 seconds; the confirming case draws how it ends.
vi.mock("../../src/lib/billing-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/billing-store")>()),
  pollUntilActive: async () => "processing" as const,
}));

import VendorApp from "../../src/components/VendorApp";
import type { BillingRead, BillingSubscription } from "../../src/lib/billing-store";
import { setThemePreference } from "../../src/lib/preferences";
import fixture from "../fixtures/billing-read.json";
import { ORGS } from "../test-support/dashboard";
import { useFallbackFonts } from "../test-support/fonts";

const VIEWPORTS = [
  { name: "390", width: 390, height: 844 },
  { name: "1280", width: 1280, height: 900 },
] as const;
const THEMES = ["light", "dark"] as const;

/** `path` resolves from this file's directory: four levels up is the repo root. */
const shot = (name: string) => `../../../../e2e-artifacts/cire-billing/vendor/${name}.png`;

const ORG = ORGS[0]!;

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();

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

interface Case {
  name: string;
  read: BillingRead;
  /** The address the dashboard opens on; the billing view unless it says. */
  at?: string;
  /** This tab left for Stripe on the organisation's behalf (`lib/billing-trip.ts`), so a return opens it. */
  trip?: true;
  /** Text the drawn state must show, so a picture of the wrong state fails. */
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

/** The page the portal ships, in the fallback faces, once the view has landed. */
async function renderAt(state: Case) {
  useFallbackFonts();
  billingAnswer = state.read;
  if (state.trip) {
    sessionStorage.setItem(
      "cire.vendor.billing-trip",
      JSON.stringify({ orgId: ORG.id, startedAt: Date.now() }),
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
  // The panel grows to the view and fades it up; read it once it has landed.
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

          // Nothing runs off the side of the screen.
          expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(viewport.width);

          // The strip names the view, and every action is a pill.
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

          // The plan cards: side by side on a desktop, one above the other on
          // a phone, and none where the state offers no plan.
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

          await page.viewport(viewport.width, document.documentElement.scrollHeight);
          await page.screenshot({ path: shot(`${state.name}-${viewport.name}-${theme}`) });
        });
      }
    }
  }
});
