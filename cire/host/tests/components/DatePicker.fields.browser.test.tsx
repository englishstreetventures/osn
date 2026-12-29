import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_me" }),
}));

import BudgetView from "../../src/components/BudgetView";
import ChecklistView from "../../src/components/ChecklistView";
import DatePicker from "../../src/components/DatePicker";
import RegistrySettingsView from "../../src/components/RegistrySettingsView";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import {
  __resetRegistryCache,
  type RegistrySettings,
  setCachedRegistry,
} from "../../src/lib/registry-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { createChecklistServer, taskRow, WEDDING } from "../test-support/checklist-server";
import { dateButton, dayName } from "../test-support/date-picker";
import { PanelShell } from "../test-support/panel-shell";
import { settle } from "../test-support/picture-each";
import { createVendorBudgetServer, lineRow } from "../test-support/vendor-budget-server";

const isoOf = (date: Date) => {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};
const later = (from: Date, days: number) =>
  isoOf(new Date(from.getFullYear(), from.getMonth(), from.getDate() + days));
const nextMonth = (from: Date) => isoOf(new Date(from.getFullYear(), from.getMonth() + 1, 15));

const TODAY = new Date();
const STORED = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + 5);

const SETTINGS: RegistrySettings = {
  weddingId: WEDDING,
  published: false,
  headline: null,
  message: null,
  cashGiftsEnabled: false,
  shippingAddress: "1 Example St",
  shippingVisibleFrom: isoOf(STORED),
  stripeConnected: false,
  stripeConnectedByOsnProfileId: null,
  stripeAccountType: null,
  stripeChargesEnabled: false,
  moneyGiftsBlockedBy: null,
  payoutHolderAbsent: false,
  stripeAccountGeneration: 0,
  updatedAt: null,
};

interface DateField {
  from: Date;
  label: string;
  show: () => Promise<unknown>;
  send?: () => Promise<unknown>;
  stored: () => unknown;
}

const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));

let checklist: ReturnType<typeof createChecklistServer>;
let budget: ReturnType<typeof createVendorBudgetServer>;
const saved: Record<string, unknown>[] = [];

const showTask = async () => {
  authFetch.mockImplementation(checklist.authFetch);
  render(() => <ChecklistView weddingId={WEDDING} canEdit />);
  await userEvent.click(await screen.findByRole("button", { name: "Book the venue" }));
};
const lastWrite = () => checklist.writes().at(-1)?.[1] as Record<string, unknown> | undefined;

const FIELDS: Record<string, DateField> = {
  "a payment": {
    from: TODAY,
    label: "Due",
    show: async () => {
      authFetch.mockImplementation(budget.authFetch);
      render(() => <BudgetView weddingId={WEDDING} canEdit canManage />);
      await userEvent.click(await screen.findByRole("button", { name: "Flowers" }));
      await userEvent.fill(screen.getByLabelText("Payment"), "Balance");
      await userEvent.fill(screen.getByLabelText("Amount"), "250");
    },
    send: () => press("Add payment"),
    stored: () => budget.state.payments.at(-1)?.dueAt,
  },
  "a new task": {
    from: TODAY,
    label: "Due",
    show: async () => {
      authFetch.mockImplementation(checklist.authFetch);
      render(() => <ChecklistView weddingId={WEDDING} canEdit />);
      await userEvent.click(await screen.findByRole("button", { name: "Add task" }));
      const form = screen.getByRole("form", { name: "Add a task" });
      await userEvent.fill(within(form).getByLabelText("Task"), "Hire the marquee");
    },
    send: () =>
      userEvent.click(
        within(screen.getByRole("form", { name: "Add a task" })).getByRole("button", {
          name: "Add task",
        }),
      ),
    stored: () => lastWrite()?.dueAt,
  },
  "an open task": {
    from: STORED,
    label: "Due",
    show: showTask,
    stored: () => lastWrite()?.dueAt,
  },
  "the registry's address": {
    from: STORED,
    label: "Hide the address until",
    show: async () => {
      setCachedRegistry(WEDDING, {
        settings: SETTINGS,
        items: [],
        gifts: [],
        giftsHasMore: false,
        giftSummary: null,
        currency: "AUD",
        contributionsPrimaryMinor: 0,
        contributionsOtherCurrencyCount: 0,
        takesPayments: false,
        connectsExistingStripe: false,
      });
      authFetch.mockImplementation(async (_url: string, init?: RequestInit) => {
        if (init?.body) saved.push(JSON.parse(String(init.body)));
        return Response.json({ settings: SETTINGS });
      });
      render(() => <RegistrySettingsView weddingId={WEDDING} canEdit canManage />);
      await screen.findByRole("button", { name: "Save settings" });
    },
    send: () => press("Save settings"),
    stored: () => saved.at(-1)?.shippingVisibleFrom,
  },
  "a run time": {
    from: TODAY,
    label: "Date",
    show: async () => {
      await showTask();
      await press(/^Set a time/);
      const dialog = await screen.findByRole("dialog", { name: "Set task time" });
      await userEvent.fill(within(dialog).getByLabelText("Time"), "10:30");
    },
    send: () => press("Save"),
    stored: () => (lastWrite()?.runTime as { at: string } | undefined)?.at.slice(0, 10),
  },
};

beforeEach(async () => {
  for (const reset of [
    __resetBudgetCache,
    __resetEventsCache,
    __resetHostsCache,
    __resetRegistryCache,
    __resetSettingsCache,
    __resetTasksCache,
    __resetVendorsCache,
  ])
    reset();
  saved.length = 0;
  checklist = createChecklistServer([taskRow({ dueAt: isoOf(STORED), title: "Book the venue" })]);
  budget = createVendorBudgetServer();
  budget.state.items = [lineRow({ name: "Flowers" })];
  await page.viewport(1280, 900);
});

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  document.documentElement.style.fontSize = "";
});

const calendar = () => screen.findByRole("grid");
const calendarGone = () => waitFor(() => expect(screen.queryByRole("grid")).toBeNull());
const day = (iso: string) => screen.getByRole("gridcell", { name: dayName(iso) });

async function pickNextMonth(field: DateField): Promise<string> {
  const chosen = nextMonth(field.from);
  await userEvent.click(dateButton(field.label));
  await calendar();
  await press("Next month");
  await userEvent.click(day(chosen));
  await calendarGone();
  return chosen;
}

describe.each(Object.entries(FIELDS))("the date of %s", (_name, field) => {
  it("is chosen in the calendar with the mouse, and stored", async () => {
    await field.show();
    expect(document.querySelector("input[type=date]")).toBeNull();
    const chosen = await pickNextMonth(field);
    await field.send?.();
    await waitFor(() => expect(field.stored()).toBe(chosen));
  });

  it("is chosen with the keys, and stored", async () => {
    await field.show();
    dateButton(field.label).focus();
    await userEvent.keyboard("{Enter}");
    await calendar();
    await waitFor(() => expect(document.activeElement).toBe(day(later(field.from, 0))));
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(document.activeElement).toBe(day(later(field.from, 1))));
    await userEvent.keyboard("{Enter}");
    await calendarGone();
    await waitFor(() => expect(document.activeElement).toBe(dateButton(field.label)));
    await field.send?.();
    await waitFor(() => expect(field.stored()).toBe(later(field.from, 1)));
  });
});

describe("Clear date", () => {
  it.each(["a payment", "a new task", "an open task", "the registry's address"])(
    "sends no date for %s",
    async (name) => {
      const field = FIELDS[name]!;
      await field.show();
      await pickNextMonth(field);
      await userEvent.click(dateButton(field.label));
      await calendar();
      await press("Clear date");
      await calendarGone();
      await field.send?.();
      await waitFor(() => expect(field.stored()).toBeNull());
    },
  );

  it("leaves a run time asking for one", async () => {
    const field = FIELDS["a run time"]!;
    await field.show();
    await pickNextMonth(field);
    await userEvent.click(dateButton(field.label));
    await calendar();
    await press("Clear date");
    await field.send?.();
    expect(await screen.findByText("Pick a date and a time.")).toBeTruthy();
    expect(checklist.writes()).toEqual([]);
  });
});

describe("a date the server refuses", () => {
  it("says why under the picker, and the task keeps the date it had", async () => {
    checklist.answer((request) =>
      request.method === "PATCH" ? Response.json({ error: "no" }, { status: 500 }) : undefined,
    );
    await showTask();
    await pickNextMonth(FIELDS["an open task"]!);
    const button = await waitFor(() => {
      const found = dateButton("Due");
      expect(found.getAttribute("aria-describedby")).toBeTruthy();
      return found;
    });
    const why = document.getElementById(button.getAttribute("aria-describedby")!)!;
    expect(why.textContent).toMatch(/save/i);
    expect(why.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      button.getBoundingClientRect().bottom,
    );
    await waitFor(() =>
      expect(button.getAttribute("aria-label")).toBe(`Due: ${dayName(isoOf(STORED))}`),
    );
  });
});

describe("the calendar in a run time's popover", () => {
  const popover = () => screen.queryByRole("dialog", { name: "Set task time" });

  it("closes alone on Escape", async () => {
    await FIELDS["a run time"]!.show();
    await userEvent.click(dateButton("Date"));
    await calendar();
    await userEvent.keyboard("{Escape}");
    await calendarGone();
    expect(popover()).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(dateButton("Date")));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(popover()).toBeNull());
  });

  it("leaves the popover open as a day is chosen", async () => {
    const field = FIELDS["a run time"]!;
    await field.show();
    const chosen = await pickNextMonth(field);
    expect(popover()).not.toBeNull();
    expect(dateButton("Date").getAttribute("aria-label")).toBe(`Date: ${dayName(chosen)}`);
  });

  it("is drawn whole over it on a phone", async () => {
    await page.viewport(390, 844);
    await FIELDS["a run time"]!.show();
    await userEvent.click(dateButton("Date"));
    const grid = await calendar();
    await Promise.all(document.getAnimations().map((run) => run.finished));
    for (const cell of within(grid).getAllByRole("gridcell")) {
      const at = cell.getBoundingClientRect();
      expect(at.left).toBeGreaterThanOrEqual(0);
      expect(at.right).toBeLessThanOrEqual(390);
      expect(
        cell.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2)),
      ).toBe(true);
    }
  });
});

describe("a short date", () => {
  it("is said in full to a screen reader", () => {
    render(() => <DatePicker label="Due" words="short" value="2026-12-30" onChange={() => {}} />);
    expect(dateButton("Due").textContent).toBe("30 Dec 2026");
    expect(dateButton("Due").getAttribute("aria-label")).toBe("Due: Wednesday 30 December 2026");
  });

  it.each(["a payment", "a new task", "an open task", "a run time"])(
    "is never cut in %s, in a 320px window with text at 200%",
    async (name) => {
      const field = FIELDS[name]!;
      await field.show();
      await pickNextMonth(field);
      await page.viewport(320, 800);
      document.documentElement.style.fontSize = "32px";
      await document.fonts.ready;
      const button = dateButton(field.label);
      await vi.waitUntil(() => button.getBoundingClientRect().right <= 320);
      const words = document.createRange();
      words.selectNodeContents(button.querySelector("span")!);
      const edge = button.getBoundingClientRect();
      expect(button.textContent).toMatch(/^15 \S+ \d{4}$/);
      expect(edge.right).toBeLessThanOrEqual(320);
      expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth);
      expect(button.scrollHeight).toBeLessThanOrEqual(button.clientHeight);
      for (const line of words.getClientRects()) {
        expect(line.left).toBeGreaterThanOrEqual(edge.left);
        expect(line.right).toBeLessThanOrEqual(edge.right);
      }
    },
  );
});

describe("the calendar on a phone that unfolds", () => {
  const openDue = async () => {
    authFetch.mockImplementation(checklist.authFetch);
    render(() => (
      <PanelShell>
        <ChecklistView weddingId={WEDDING} canEdit />
      </PanelShell>
    ));
    await userEvent.click(await screen.findByRole("button", { name: "Book the venue" }));
    await userEvent.click(dateButton("Due"));
    return (await calendar()).closest<HTMLElement>('[role="dialog"]')!;
  };

  it("stays open over the page, beside its button, with the focus on its day", async () => {
    await page.viewport(390, 844);
    const panel = await openDue();
    const held = document.activeElement;
    await page.viewport(951, 844);
    await waitFor(() => {
      expect(screen.getByRole("complementary").contains(dateButton("Due"))).toBe(true);
      const button = dateButton("Due").getBoundingClientRect();
      expect(Math.abs(panel.getBoundingClientRect().left - button.left)).toBeLessThan(2);
    });
    expect(panel.matches(":popover-open")).toBe(true);
    expect(document.activeElement).toBe(held);
  });

  it("keeps Clear date in reach in a window too short for the month", async () => {
    await page.viewport(951, 440);
    const panel = await openDue();
    await settle();
    const box = panel.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(440);
    const clear = screen.getByRole("button", { name: "Clear date" });
    clear.scrollIntoView({ block: "nearest" });
    expect(clear.getBoundingClientRect().bottom).toBeLessThanOrEqual(box.bottom);
  });
});
