import { cleanup, screen, within } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import { __resetBudgetCache } from "../../src/lib/budget-store";
import { renderOrganiserPage } from "../test-support/organiser-page";

const SHOTS = "../../../../e2e-artifacts/cire-host/overview-look";

const VIEWPORTS = [
  { name: "1280", width: 1280, height: 900 },
  { name: "390", width: 390, height: 844 },
] as const;

function dayKey(days: number): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const EVENTS = [
  { id: "ev_1", name: "Sangeet night and welcome dinner", attending: 186 },
  {
    id: "ev_2",
    name: "Ceremony and blessing at the old boathouse down by the river",
    attending: 200,
  },
  { id: "ev_3", name: "Reception", attending: 200 },
  { id: "ev_4", name: "Mehndi afternoon in the garden", attending: 64 },
  { id: "ev_5", name: "Farewell brunch", attending: 120 },
] as const;

const BALANCE = {
  id: "pay_1",
  budgetItemId: "b_1",
  label: "Balance",
  amountMinor: 250_000,
  dueAt: dayKey(30),
  paidAt: null,
  createdAt: 1,
};

const LONG_PAYMENT = {
  ...BALANCE,
  id: "pay_2",
  label: "Second instalment for the boathouse, marquee, lighting and dance floor hire",
  amountMinor: 12_500_000,
  dueAt: dayKey(-3),
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

function route(payments: readonly (typeof BALANCE)[] = [BALANCE]) {
  authFetch.mockImplementation(async (input: unknown) => {
    const path = String(input).split("?")[0]!;
    if (path.endsWith("/settings")) {
      return json({
        wedding: {
          id: "wed_1",
          slug: "rosa-and-viktor",
          displayName: "Rosa & Viktor",
          weddingMonth: dayKey(120).slice(0, 7),
          guestCountEstimate: 220,
          currency: "AUD",
          budgetTotalMinor: 5_000_000,
          rsvpDeadline: null,
          rsvpDeadlineTimezone: null,
        },
      });
    }
    if (path.endsWith("/rsvps")) {
      return json({
        events: EVENTS.map((e) => ({
          id: e.id,
          name: e.name,
          invited: 220,
          attending: e.attending,
          declined: 6,
          maybe: 4,
          responded: e.attending + 10,
          noResponse: 210 - e.attending,
        })),
      });
    }
    if (path.endsWith("/events")) {
      return json(
        EVENTS.map((e, i) => ({
          id: e.id,
          name: e.name,
          slug: e.id,
          sortOrder: i,
          startAt: `${dayKey(110 + i)}T17:00:00.000Z`,
          endAt: `${dayKey(110 + i)}T21:00:00.000Z`,
          timezone: "Australia/Sydney",
          address: null,
          description: "",
        })),
      );
    }
    if (path.endsWith("/guests")) {
      return json([
        {
          guestId: "g_1",
          familyId: "f_1",
          publicId: "p_1",
          familyName: "Okafor",
          firstName: "Ada",
          lastName: "Okafor",
          nickname: null,
        },
      ]);
    }
    if (path.endsWith("/tasks")) return json({ tasks: [] });
    if (path.endsWith("/vendors")) return json({ vendors: [] });
    if (path.endsWith("/budget")) {
      return json({
        items: [],
        payments,
        budgetTotalMinor: 5_000_000,
        currency: "AUD",
      });
    }
    return json({});
  });
}

function cardOf(label: HTMLElement): HTMLElement {
  let el: HTMLElement | null = label.parentElement;
  while (el && Number.parseFloat(getComputedStyle(el).borderTopWidth) === 0) {
    el = el.parentElement;
  }
  if (!el) throw new Error("no card around the label");
  return el;
}

async function motionSettled(): Promise<void> {
  const finite = document
    .getAnimations()
    .filter(
      (a) =>
        a.timeline instanceof DocumentTimeline &&
        a.playState === "running" &&
        a.effect?.getComputedTiming().endTime !== Infinity,
    );
  await Promise.allSettled(finite.map((a) => a.finished));
}

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  __resetBudgetCache();
});

for (const viewport of VIEWPORTS) {
  it(`keeps each event's attending count on one line under the card's one label, at ${viewport.name}`, async () => {
    await page.viewport(viewport.width, viewport.height);
    route();
    renderOrganiserPage({ module: "overview", sub: "" });

    const byEventCard = cardOf(
      within(await screen.findByRole("list", { name: "Attending by event" })).getByText(
        EVENTS[0].name,
      ),
    );
    const budgetCard = cardOf(await screen.findByText(/Next: Balance/));
    await motionSettled();

    const shoot = async (name: string, element: HTMLElement) => {
      element.scrollIntoView({ block: "center" });
      await page.screenshot({ path: `${SHOTS}/${name}-${viewport.name}.png`, element });
    };
    await shoot("page-head", document.querySelector<HTMLElement>("main header")!);
    await shoot("rsvps-card", byEventCard);
    await shoot("budget-card", budgetCard);

    const list = within(byEventCard).getByRole("list", { name: "Attending by event" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(EVENTS.length);

    expect(byEventCard.getBoundingClientRect().right).toBeLessThanOrEqual(
      document.documentElement.clientWidth,
    );
    const inner = byEventCard.getBoundingClientRect();
    const padRight = Number.parseFloat(getComputedStyle(byEventCard).paddingRight);
    for (const [i, row] of rows.entries()) {
      const name = within(row).getByText(EVENTS[i]!.name);
      const count = row.lastElementChild as HTMLElement;
      expect(count.textContent?.trim()).toBe(String(EVENTS[i]!.attending));
      const lineHeight = Number.parseFloat(getComputedStyle(count).lineHeight);
      expect(count.getBoundingClientRect().height).toBeLessThan(lineHeight * 1.5);
      expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(
        count.getBoundingClientRect().left,
      );
      expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(inner.right - padRight + 0.5);
      expect(count.getBoundingClientRect().right).toBeLessThanOrEqual(inner.right - padRight + 0.5);
    }
    const longest = within(rows[1]!).getByText(EVENTS[1].name);
    expect(longest.scrollWidth).toBeGreaterThan(longest.clientWidth);
  });

  it(`cuts a long What's next name short and keeps its overdue mark and amount in the card, at ${viewport.name}`, async () => {
    await page.viewport(viewport.width, viewport.height);
    route([LONG_PAYMENT, BALANCE]);
    renderOrganiserPage({ module: "overview", sub: "" });

    const label = await screen.findByText(LONG_PAYMENT.label);
    const card = cardOf(await screen.findByText("What\u2019s next"));
    await motionSettled();
    card.scrollIntoView({ block: "center" });
    await page.screenshot({ path: `${SHOTS}/whats-next-${viewport.name}.png`, element: card });

    const rows = within(card).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    const edge =
      card.getBoundingClientRect().right -
      Number.parseFloat(getComputedStyle(card).paddingRight) +
      0.5;
    expect(edge).toBeLessThanOrEqual(document.documentElement.clientWidth);
    for (const row of rows) {
      const amount = within(row).getByText(/^A\$[\d,]+$/);
      expect(amount.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
    }
    expect(within(rows[0]!).getByText("overdue").getBoundingClientRect().right).toBeLessThanOrEqual(
      edge,
    );
    expect(label.scrollWidth).toBeGreaterThan(label.clientWidth);
  });
}

it("lists a payment under What's next when only the budget has still to load", async () => {
  await page.viewport(390, 844);
  route();
  renderOrganiserPage({ module: "overview", sub: "" });
  await screen.findByText(/Next: Balance/);
  cleanup();
  __resetBudgetCache();

  renderOrganiserPage({ module: "overview", sub: "" });
  await screen.findByText(/Next: Balance/);
  const card = cardOf(await screen.findByText("What\u2019s next"));
  expect(await within(card).findByText("Balance")).toBeTruthy();
});
