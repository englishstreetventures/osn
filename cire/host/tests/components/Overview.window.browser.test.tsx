import { cleanup, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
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
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { renderOrganiserPage } from "../test-support/organiser-page";
import { resetViewCaches } from "../test-support/view-caches";

const SHOTS = "../../../../e2e-artifacts/cire-host/window-shell";

const SMALL_WINDOWS = [
  ["folded", 382, 580],
  ["half a split screen", 385, 571],
  ["folded, on its side", 594, 368],
] as const;

function dayKey(days: number): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const longTask = (id: string, days: number) => ({
  id,
  title: "Look into travel and places to stay for guests coming from afar",
  notes: null,
  dueAt: dayKey(days),
  status: "open",
  sortOrder: 0,
  assigneeIds: [],
});
const payment = (id: string, days: number) => ({
  id,
  budgetItemId: "b_1",
  label: "Second instalment for the marquee",
  amountMinor: 1_250_000,
  dueAt: dayKey(days),
  paidAt: null,
  createdAt: 1,
});
const event = (id: string, name: string, days: number) => ({
  id,
  name,
  slug: id,
  sortOrder: 0,
  startAt: `${dayKey(days)}T03:00:00.000Z`,
  endAt: `${dayKey(days)}T09:00:00.000Z`,
  timezone: "Australia/Sydney",
  address: null,
  description: "",
});

interface Wedding {
  tasks?: readonly unknown[];
  payments?: readonly unknown[];
  events?: readonly unknown[];
  month?: string | null;
  replies?: boolean;
  settingsFail?: boolean;
}

function route(wedding: Wedding = {}) {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  const events = wedding.events ?? [event("ev_1", "Ceremony", 135)];
  authFetch.mockImplementation(async (input: unknown) => {
    const path = String(input).split("?")[0]!;
    if (path.endsWith("/settings")) {
      if (wedding.settingsFail) return json({ error: "internal" }, 500);
      return json({
        wedding: {
          id: "wed_1",
          slug: "rosa-and-viktor",
          displayName: "Rosa & Viktor",
          weddingMonth: wedding.month === undefined ? dayKey(135).slice(0, 7) : wedding.month,
          guestCountEstimate: 220,
          currency: "AUD",
          budgetTotalMinor: 5_000_000,
          rsvpDeadline: null,
          rsvpDeadlineTimezone: null,
        },
      });
    }
    if (path.endsWith("/rsvps")) {
      if (wedding.replies === false) return json({ events: [] });
      return json({
        events: [
          {
            id: "ev_1",
            name: "Ceremony",
            invited: 240,
            attending: 128,
            declined: 24,
            maybe: 8,
            responded: 160,
            noResponse: 80,
          },
        ],
      });
    }
    if (path.endsWith("/events")) return json(events);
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
    if (path.endsWith("/tasks")) return json({ tasks: wedding.tasks ?? [] });
    if (path.endsWith("/vendors")) return json({ vendors: [] });
    if (path.endsWith("/budget")) {
      return json({
        items: [],
        payments: wedding.payments ?? [],
        budgetTotalMinor: 5_000_000,
        currency: "AUD",
      });
    }
    return json({});
  });
}

const strip = () => document.querySelector<HTMLElement>("[data-overview-strip]")!;
const stripWords = () => strip().textContent!.replaceAll(/\s+/g, " ").trim();
const footOfPage = () =>
  document.querySelector("nav[data-tab-bar]")?.getBoundingClientRect().top ?? innerHeight;

async function open(width: number, height: number, wedding?: Wedding) {
  await page.viewport(width, height);
  route(wedding);
  renderOrganiserPage({ module: "overview", sub: "" });
  await vi.waitFor(() => {
    const brief = document.querySelector(".overview-brief");
    if (!brief || brief.closest("[data-skeleton-outline]")) throw new Error("still the outline");
  });
  await screen.findByText("What’s next");
  await document.fonts.ready;
}

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  __resetBudgetCache();
  __resetEventsCache();
  __resetGuestsCache();
  __resetTasksCache();
  __resetVendorsCache();
  resetViewCaches();
});

const LATE = {
  tasks: { tasks: [longTask("t_1", -9), longTask("t_2", -6), longTask("t_3", -3)] },
  payments: { payments: [payment("p_1", -9), payment("p_2", -6), payment("p_3", -3)] },
} as const;

describe("a small window opens on what is late", () => {
  for (const [name, width, height] of SMALL_WINDOWS) {
    for (const kind of ["tasks", "payments"] as const) {
      it(`shows the first three late ${kind} before any scroll, ${name}`, async () => {
        await open(width, height, LATE[kind]);
        const rows = within(await screen.findByRole("list", { name: "Overdue" })).getAllByRole(
          "listitem",
        );
        await page.screenshot({ path: `${SHOTS}/overview-${width}x${height}-${kind}.png` });
        expect(rows).toHaveLength(3);
        expect(window.scrollY).toBe(0);
        expect(rows[2]!.getBoundingClientRect().bottom).toBeLessThanOrEqual(footOfPage());
      });
    }
  }
});

describe("later tasks on a small window", () => {
  const wedding = {
    tasks: [longTask("t_1", -3), longTask("t_2", 20), longTask("t_3", 30)],
    events: [event("ev_1", "Ceremony", 200)],
  };

  for (const [name, width, height] of SMALL_WINDOWS) {
    it(`wait behind a count and take focus when shown, ${name}`, async () => {
      await open(width, height, wedding);
      const more = await screen.findByRole("button", { name: "2 more later" });
      expect(screen.queryByRole("list", { name: "Later" })).toBeNull();
      await userEvent.click(more);
      const rows = within(await screen.findByRole("list", { name: "Later" })).getAllByRole(
        "button",
      );
      expect(rows).toHaveLength(2);
      expect(document.activeElement).toBe(rows[0]);
      expect(screen.queryByRole("button", { name: "2 more later" })).toBeNull();
    });
  }

  it("show at once when nothing stands above them", async () => {
    await open(382, 580, { ...wedding, tasks: wedding.tasks.slice(1) });
    const later = await screen.findByRole("list", { name: "Later" });
    expect(within(later).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /more later/ })).toBeNull();
  });

  it("show at once where there is room", async () => {
    await open(1280, 900, wedding);
    expect(await screen.findByRole("list", { name: "Later" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /more later/ })).toBeNull();
  });
});

describe("the summary strip", () => {
  const states: readonly (readonly [string, Wedding, string])[] = [
    ["days to go", {}, "135 days to Ceremony"],
    ["the day before", { events: [event("ev_1", "Ceremony", 1)] }, "Ceremony is tomorrow"],
    ["the day", { events: [event("ev_1", "Ceremony", 0)] }, "Ceremony is today"],
    ["a month alone", { events: [], month: "2099-03" }, "Wedding month: March 2099"],
    ["no month", { events: [], month: null }, "No wedding month yet"],
    ["a failed read", { events: [], settingsFail: true }, "Couldn't load your wedding month"],
  ];
  for (const [name, wedding, words] of states) {
    it(`says the countdown in one line: ${name}`, async () => {
      await open(382, 580, wedding);
      await expect.poll(stripWords).toContain(words);
      expect(strip().offsetHeight).toBeGreaterThan(0);
      expect(strip().offsetHeight).toBeLessThanOrEqual(80);
      expect(strip().scrollWidth).toBeLessThanOrEqual(strip().clientWidth);
    });
  }

  it("counts the replies, and leaves them out when there are none", async () => {
    await open(382, 580);
    await expect.poll(stripWords).toContain("128 attending");
    expect(stripWords()).toContain("160 of 240 replied");
    cleanup();
    resetViewCaches();
    await open(382, 580, { replies: false });
    await expect.poll(stripWords).toContain("days to Ceremony");
    expect(stripWords()).not.toContain("replied");
  });

  it("offers an owner the month setting", async () => {
    await open(382, 580, { events: [], month: null });
    await userEvent.click(await screen.findByRole("button", { name: "Set the month" }));
    await expect
      .poll(() => screen.queryByRole("heading", { level: 2, name: "Settings" }))
      .not.toBeNull();
  });

  it("gives way to the card in a wide panel, so nothing is read twice", async () => {
    await open(382, 580);
    expect(screen.getAllByRole("progressbar", { name: "RSVP responses" })).toHaveLength(1);
    expect(screen.queryByText("Countdown")?.offsetHeight ?? 0).toBe(0);
    await page.viewport(1440, 900);
    await expect.poll(() => strip().offsetHeight).toBe(0);
    expect(screen.getAllByRole("progressbar", { name: "RSVP responses" })).toHaveLength(1);
    expect(screen.getByText("Countdown").offsetHeight).toBeGreaterThan(0);
  });
});

describe("an unfolded phone", () => {
  for (const [width, height] of [
    [951, 585],
    [669, 867],
  ] as const) {
    it(`leaves the middle of the screen between the two columns, ${width} by ${height}`, async () => {
      await open(width, height, LATE.tasks);
      await screen.findByRole("list", { name: "Overdue" });
      await page.screenshot({ path: `${SHOTS}/overview-${width}x${height}.png` });
      const middle = document.documentElement.clientWidth / 2;
      const boxes = [...document.querySelector(".overview-body")!.children]
        .filter((el) => !el.matches(".overview-brief") || width === 951)
        .map((el) => el.getBoundingClientRect())
        .filter((box) => box.width > 1);
      expect(boxes.length).toBeGreaterThan(2);
      const across = boxes.filter((box) => box.left < middle && box.right > middle);
      expect(across).toEqual([]);
      expect(boxes.some((box) => box.right <= middle)).toBe(true);
      expect(boxes.some((box) => box.left >= middle)).toBe(true);
    });
  }
});

it("starts every card of a column on one line on an unfolded phone", async () => {
  await open(951, 585, LATE.tasks);
  const left = (words: string) =>
    within(document.querySelector<HTMLElement>(".overview-body")!)
      .getByText(words)
      .getBoundingClientRect().left;
  expect(left("Attending by event")).toBeCloseTo(left("Checklist"), 1);
  expect(left("Guests & events")).toBeCloseTo(left("Checklist"), 1);
});
