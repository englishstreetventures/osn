import { cleanup, screen, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => null,
  markRsvpChangesSeen: async () => {},
}));

import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetHouseholdsCache } from "../../src/lib/households-store";
import type { RsvpQuestion } from "../../src/lib/rsvp-questions-api";
import { setBrowserText } from "../test-support/browser-text";
import { lettersOf, lettersShown, pastTheScreen } from "../test-support/cut-text";
import { useFallbackFonts } from "../test-support/fonts";
import { FULL } from "../test-support/guests-stack";
import {
  type PageOptions,
  type PageRoutes,
  renderOrganiserPage,
  routeFetch,
} from "../test-support/organiser-page";
import { usePhoneScrollbar } from "../test-support/phone-scrollbar";
import { lineRow, NO_BUDGET, paymentRow } from "../test-support/vendor-budget-server";
import { resetViewCaches } from "../test-support/view-caches";

afterEach(async () => {
  cleanup();
  authFetch.mockReset();
  resetViewCaches();
  __resetBudgetCache();
  __resetGuestsCache();
  __resetEventsCache();
  __resetHouseholdsCache();
  window.scrollTo(0, 0);
  document.documentElement.removeAttribute("style");
  await setBrowserText(16);
});

const NARROW = [
  { width: 390, text: 20 },
  { width: 390, text: 24 },
  { width: 390, text: 32 },
  { width: 320, text: 32 },
];

async function openPage(width: number, text: number, routes: PageRoutes, opts: PageOptions) {
  await page.viewport(width, 844);
  await setBrowserText(text);
  useFallbackFonts();
  usePhoneScrollbar();
  routeFetch(authFetch, routes);
  const view = renderOrganiserPage(opts);
  await document.fonts.ready;
  return view;
}

const open = (width: number, text: number, sub: string, onSearch = () => {}) =>
  openPage(width, text, FULL, { module: "guests", sub, onSearch });

const viewBar = () => document.querySelector<HTMLElement>("[data-view-bar]")!;
const barRoom = () =>
  getComputedStyle(viewBar().querySelector("*")!).getPropertyValue("--bar-h").trim();

async function replies(): Promise<HTMLElement[]> {
  return vi.waitFor(() => {
    const rows = [...document.querySelectorAll<HTMLElement>("li[data-row-key]")];
    if (rows.length < 3) throw new Error("no replies drawn yet");
    return rows;
  });
}

describe("the Guests page on a phone, at the reader's text size", () => {
  it.each([{ width: 390, text: 16 }, { width: 320, text: 16 }, ...NARROW])(
    "at $width px wide and $text px text, the tab bar shows each word whole, side by side",
    async ({ width, text }) => {
      await open(width, text, "list");
      const more = screen.getByRole("button", { name: /open wedding navigation/ });
      const list = more.closest("ul")!;
      const tabs = [...list.querySelectorAll("button")].map((tab) => tab.getBoundingClientRect());
      expect(tabs).toHaveLength(5);
      const words = [...list.querySelectorAll<HTMLElement>("button > span:last-of-type")];
      const boxes = words.map((word) => {
        const range = document.createRange();
        range.selectNodeContents(word);
        return range.getBoundingClientRect();
      });
      boxes.forEach((box, i) => {
        const word = words[i]!.textContent;
        expect(lettersShown(words[i]!), `${word} is whole`).toBe(lettersOf(word));
        expect(box.left, `${word} starts after the one before`).toBeGreaterThanOrEqual(
          i === 0 ? 0 : boxes[i - 1]!.right,
        );
      });
      expect(boxes.at(-1)!.right).toBeLessThanOrEqual(width);
    },
  );

  it("sticks the view bar under the top bar at 16 px text", async () => {
    await open(390, 16, "rsvps");
    await replies();
    expect(getComputedStyle(viewBar()).position).toBe("sticky");
    await expect.poll(() => parseFloat(barRoom())).toBeGreaterThan(40);
  });

  it.each(NARROW)(
    "at $width px wide and $text px text, the view bar scrolls away and leaves no room for itself",
    async ({ width, text }) => {
      await open(width, text, "rsvps");
      await replies();
      expect(getComputedStyle(viewBar()).position).toBe("static");
      await expect.poll(barRoom).toBe("0px");
      expect(pastTheScreen(viewBar())).toEqual([]);
      const search = within(viewBar()).getByRole("searchbox").getBoundingClientRect();
      expect(search.width).toBeGreaterThan(viewBar().getBoundingClientRect().width * 0.9);
    },
  );

  it.each([{ width: 390, text: 16 }, ...NARROW])(
    "at $width px wide and $text px text, the sort shows the longest of its choices whole",
    async ({ width, text }) => {
      await open(width, text, "rsvps");
      await replies();
      const sort = within(viewBar()).getByRole<HTMLSelectElement>("combobox", {
        name: "Sort guests",
      });
      const style = getComputedStyle(sort);
      const word = document.body.appendChild(document.createElement("span"));
      word.style.cssText = `position: fixed; white-space: nowrap; font: ${style.font}; letter-spacing: ${style.letterSpacing}`;
      const widths = [...sort.options].map((choice) => {
        word.textContent = choice.label;
        return word.getBoundingClientRect().width;
      });
      word.remove();
      expect(Math.max(...widths)).toBeGreaterThan(0);
      const room =
        sort.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      expect(room).toBeGreaterThanOrEqual(Math.max(...widths));
    },
  );

  it.each(NARROW)(
    "at $width px wide and $text px text, a reply shows its guest's whole name and its Edit button",
    async ({ width, text }) => {
      await open(width, text, "rsvps");
      for (const row of (await replies()).slice(0, 6)) {
        const name = row.querySelector<HTMLElement>("[data-name]")!;
        expect(lettersShown(name)).toBe(lettersOf(name.textContent));
        const edit = within(row).getByRole("button", { name: /^Edit reply for/ });
        expect(edit.getBoundingClientRect().right).toBeLessThanOrEqual(width);
      }
    },
  );

  it.each(NARROW)(
    "at $width px wide and $text px text, a household's name is whole and its bar scrolls with it",
    async ({ width, text }) => {
      await open(width, text, "list");
      const bars = await vi.waitFor(() => {
        const found = [...document.querySelectorAll<HTMLElement>("[data-household-bar]")];
        if (found.length < 3) throw new Error("no households drawn yet");
        return found;
      });
      for (const bar of bars.slice(0, 5)) {
        expect(getComputedStyle(bar).position).toBe("static");
        const name = bar.querySelector<HTMLElement>("span[id]")!;
        expect(lettersShown(name)).toBe(lettersOf(name.textContent));
        expect(pastTheScreen(bar)).toEqual([]);
      }
    },
  );

  it("opens Search from the More menu where the top bar has no room for it", async () => {
    const onSearch = vi.fn();
    await open(390, 24, "list", onSearch);
    screen.getByRole("button", { name: /open wedding navigation/ }).click();
    flush();
    const row = await screen.findByRole("button", { name: "Search" });
    expect(row.checkVisibility()).toBe(true);
    row.click();
    flush();
    expect(onSearch).toHaveBeenCalledOnce();
  });

  it("leaves Search to the top bar at 16 px text", async () => {
    await open(390, 16, "list");
    screen.getByRole("button", { name: /open wedding navigation/ }).click();
    flush();
    await screen.findByRole("navigation", { name: "All wedding modules" });
    expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
  });
});

function brokenWords(el: Element): string[] {
  const text = el.firstChild as Text;
  return [...text.data.matchAll(/\S+/g)]
    .filter((word) => {
      const range = document.createRange();
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      return range.getClientRects().length > 1;
    })
    .map((word) => word[0]);
}

describe("a budget line's payments on a phone, at the reader's text size", () => {
  const budget = {
    ...NO_BUDGET,
    items: [lineRow()],
    payments: [
      paymentRow({ dueAt: "2020-01-10" }),
      paymentRow({ id: "pay_2", label: "Second instalment", amountMinor: 1_234_500 }),
    ],
  };

  it.each([{ width: 320, text: 16 }, { width: 320, text: 20 }, ...NARROW])(
    "at $width px wide and $text px text, a payment's name stands by its tick and its amount by its remove button",
    async ({ width, text }) => {
      await openPage(width, text, { budget }, { module: "budget", sub: "" });
      (await screen.findByRole("button", { name: "Flowers" })).click();
      flush();
      const heading = await screen.findByRole("heading", { name: "Payments" });
      expect(brokenWords(heading)).toEqual([]);
      const rows = [...document.querySelectorAll<HTMLElement>("[data-payment]")];
      expect(rows).toHaveLength(2);
      for (const [i, { label, amount }] of [
        { label: "Deposit", amount: "A$1,000" },
        { label: "Second instalment", amount: "A$12,345" },
      ].entries()) {
        const row = within(rows[i]!);
        const name = row.getByText(label);
        const price = row.getByText(amount);
        expect(brokenWords(name)).toEqual([]);
        expect(brokenWords(price)).toEqual([]);
        expect(pastTheScreen(rows[i]!)).toEqual([]);

        const tick = row.getByRole("checkbox").getBoundingClientRect();
        const words = name.parentElement!.getBoundingClientRect();
        expect(words.left).toBeGreaterThanOrEqual(tick.right);
        expect(words.top).toBeLessThan(tick.top);
        expect(words.bottom).toBeGreaterThan(tick.bottom);

        const remove = row
          .getByRole("button", { name: `Delete payment: ${label}` })
          .getBoundingClientRect();
        const paid = price.getBoundingClientRect();
        expect(remove.left).toBeGreaterThanOrEqual(paid.right);
        expect((remove.top + remove.bottom) / 2).toBeCloseTo((paid.top + paid.bottom) / 2, 0);
        expect(remove.right).toBeCloseTo(rows[i]!.getBoundingClientRect().right, 0);
      }
    },
  );
});

describe("a question's actions on a phone, at the reader's text size", () => {
  const question: RsvpQuestion = {
    id: "q_song",
    eventId: "evt_1",
    kind: "single_choice",
    scope: "person",
    prompt: "Which sitting would you like?",
    sortOrder: 0,
    rev: 0,
    retired: false,
    answerCount: 0,
    retiredSelections: 0,
    options: ["Early", "Late"].map((label, sortOrder) => ({
      id: label,
      label,
      sortOrder,
      retired: false,
      chosen: false,
      shownCount: 0,
    })),
  };

  it.each(NARROW)(
    "at $width px wide and $text px text, stay in its row",
    async ({ width, text }) => {
      await openPage(
        width,
        text,
        { events: [{ id: "evt_1", name: "Ceremony" }], questions: { questions: [question] } },
        { module: "guests", sub: "questions", pageEvent: "evt_1" },
      );
      const retire = await screen.findByRole("button", { name: /^Retire “/ });
      const row = retire.closest<HTMLElement>("[data-question]")!;
      const edge = row.getBoundingClientRect().right;
      const actions = [within(row).getByRole("button", { name: /^Edit “/ }), retire];
      for (const action of actions) {
        expect(action.getBoundingClientRect().right).toBeLessThanOrEqual(edge + 0.5);
      }
      expect(pastTheScreen(row)).toEqual([]);
    },
  );
});
