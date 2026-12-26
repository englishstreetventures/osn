import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, screen, within } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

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
import { backdrop, over } from "../test-support/painted";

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
  delete document.documentElement.dataset.theme;
});

for (const viewport of VIEWPORTS) {
  it(`opens on its first card, with no title drawn over it, at ${viewport.name}`, async () => {
    await page.viewport(viewport.width, viewport.height);
    route();
    renderOrganiserPage({ module: "overview", sub: "" });
    await screen.findByText(/Next: Balance/);
    await motionSettled();
    await page.screenshot({ path: `${SHOTS}/page-top-${viewport.name}.png` });

    const main = document.querySelector("main")!;
    const pageTop =
      main.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(main).paddingTop);
    const view = document.getElementById("subpanel-overview")!;
    expect(Math.abs(view.getBoundingClientRect().top - pageTop)).toBeLessThanOrEqual(1);
    const heading = screen.getByRole("heading", { level: 2, name: "Overview" });
    expect(heading.getBoundingClientRect().height).toBeLessThanOrEqual(1);
  });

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
}

for (const width of [320, 390, 1280]) {
  it(`groups What's next by urgency and keeps every name and amount readable, at ${width}`, async () => {
    await page.viewport(width, 844);
    route([
      LONG_PAYMENT,
      { ...BALANCE, id: "pay_3", label: "Sixth day", dueAt: dayKey(6) },
      {
        ...BALANCE,
        id: "pay_4",
        label: "Seventh day",
        amountMinor: 1_500_000_000_000,
        dueAt: dayKey(7),
      },
      BALANCE,
    ]);
    renderOrganiserPage({ module: "overview", sub: "" });

    const overdue = await screen.findByRole("list", { name: "Overdue" });
    const card = cardOf(await screen.findByText("What\u2019s next"));
    if (width < 480) {
      await userEvent.click(within(card).getByRole("button", { name: "2 more later" }));
    }
    await motionSettled();
    card.scrollIntoView({ block: "center" });
    await page.screenshot({ path: `${SHOTS}/whats-next-${width}.png`, element: card });

    const lists = within(card).getAllByRole("list");
    const names = (list: HTMLElement) =>
      within(list)
        .getAllByRole("listitem")
        .map((row) => row.querySelector("time")!.previousElementSibling as HTMLElement);
    expect(lists[0]).toBe(overdue);
    expect(lists.map((list) => names(list).map((name) => name.textContent))).toEqual([
      [LONG_PAYMENT.label],
      ["Sixth day"],
      ["Seventh day", "Balance"],
    ]);

    const edge = card.getBoundingClientRect().right;
    expect(edge).toBeLessThanOrEqual(document.documentElement.clientWidth);
    const inner = edge - Number.parseFloat(getComputedStyle(card).paddingRight) + 0.5;
    for (const name of lists.flatMap(names)) {
      expect(name.getBoundingClientRect().width).toBeGreaterThanOrEqual(128);
      const amount = within(name.closest("button")!).getByText(/^A\$[\d,]+$/);
      expect(amount.getBoundingClientRect().right).toBeLessThanOrEqual(inner);
    }
    const [long] = names(overdue);
    const lineHeight = Number.parseFloat(getComputedStyle(long!).lineHeight);
    expect(long!.getBoundingClientRect().height).toBeLessThanOrEqual(lineHeight * 2 + 1);
    const longest = within(card).getByText("A$15,000,000,000");
    const amountTop = longest.getBoundingClientRect().top;
    const dateBottom = longest
      .closest("button")!
      .querySelector("time")!
      .getBoundingClientRect().bottom;
    expect(amountTop >= dateBottom).toBe(width === 320);
  });
}

for (const theme of ["dark", "light"] as const) {
  it(`reads at ${WCAG_TEXT_MIN}:1 on the Overdue ground, ${theme}`, async () => {
    document.documentElement.dataset.theme = theme;
    route([LONG_PAYMENT]);
    renderOrganiserPage({ module: "overview", sub: "" });
    const overdue = await screen.findByRole("list", { name: "Overdue" });
    await motionSettled();
    const words = [
      screen.getByText("Overdue"),
      within(overdue).getByText(LONG_PAYMENT.label),
      overdue.querySelector("time")!,
      within(overdue).getByText("A$125,000"),
    ];
    const tooFaint = words
      .map((word) => {
        const ground = backdrop(word);
        const ink = over(getComputedStyle(word).color, ground);
        return { word: word.textContent, ratio: contrastRatio(ink, ground)! };
      })
      .filter(({ ratio }) => ratio < WCAG_TEXT_MIN);
    expect(tooFaint).toEqual([]);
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
  const lists = within(card).getAllByRole("list");
  expect(lists).toHaveLength(1);
  expect(within(card).getByRole("list", { name: "Later" })).toBe(lists[0]);
});
