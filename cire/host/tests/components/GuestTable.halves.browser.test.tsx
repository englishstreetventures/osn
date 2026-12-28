import { screen, waitFor, within } from "@tools/solid-testing";
import { describe, expect, it, vi } from "vitest";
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

import { setCachedGuests } from "../../src/lib/guests-store";
import { GUESTS_300 } from "../test-support/guests-300";
import {
  bringHousehold,
  drawn,
  frames,
  household,
  loaded,
  numberOf,
  panelTo,
  rect,
  render,
  rowLine,
  useGuestsStack,
  viewBar,
  whenStill,
} from "../test-support/guests-stack";
import { rangeTotal } from "../test-support/reveal";

useGuestsStack("halves", authFetch);

const REM = 16;
const TWO_ACROSS = 95.5 * REM;
const ONE_ACROSS = 90 * REM;

async function open(width = 1920, height = 900) {
  await page.viewport(width, height);
  render({ module: "guests", sub: "list" });
  await loaded("list");
}

const bar = (group: Element) => group.querySelector("[data-household-bar]")!;
const leftOf = (n: number) => rect(household(n)!).left;
const topOf = (n: number) => rect(household(n)!).top;
const range = () => {
  const line = [...document.querySelectorAll(".sr-only")].find((el) =>
    el.textContent!.startsWith("Showing households"),
  )!;
  const [, first, last] = /(\d+)–(\d+) of/.exec(line.textContent!)!;
  return [Number(first), Number(last)];
};

describe("two households across", () => {
  it("run across, then down, on the page as in the document", async () => {
    await open();
    expect(drawn().slice(0, 6).map(numberOf)).toEqual([0, 1, 2, 3, 4, 5]);
    expect([topOf(1), topOf(3)]).toEqual([topOf(0), topOf(2)]);
    expect([leftOf(2), leftOf(3)]).toEqual([leftOf(0), leftOf(1)]);
    expect(leftOf(1)).toBeGreaterThanOrEqual(rect(household(0)!).right - 1);
  });

  it("leave no gap and never lie over one another, however many are in each", async () => {
    await open();
    await bringHousehold(120);
    const rows = [...new Set(drawn().map((group) => rect(group).top))].toSorted((a, b) => a - b);
    const foots = rows.map((top) =>
      Math.max(
        ...drawn()
          .filter((group) => rect(group).top === top)
          .map((group) => rect(group).bottom),
      ),
    );
    expect(rows.length).toBeGreaterThan(3);
    for (const [i, top] of rows.slice(1).entries()) {
      expect(Math.abs(top - foots[i]!)).toBeLessThanOrEqual(1);
    }
  });

  it("stand under heads that keep their columns", async () => {
    await open();
    const lefts = (scope: Element, cells: string) =>
      [...scope.querySelectorAll(cells)].map((cell) => Math.round(rect(cell).left));
    const heads = lefts(document.querySelector("[data-head-strip]")!, "th");
    const cells = [0, 1].flatMap((n) => lefts(household(n)!, "tbody tr:first-child td"));
    expect(heads).toHaveLength(8);
    expect(cells).toEqual(heads);
  });

  it("each keep their name in view while either has guests to show", async () => {
    await open();
    await bringHousehold(100, 90);
    const [short, long] = [household(100)!, household(101)!];
    expect(rect(bar(short)).top).toBeCloseTo(rowLine(short), 0);
    expect(rect(bar(long)).top).toBeCloseTo(rowLine(long), 0);
  });

  it("are counted as households, not as rows", async () => {
    await open();
    expect(rangeTotal("households")).toBe(300);
    expect(range()).toEqual([1, drawn().length]);
  });

  it("leave the last one alone on the left, and count it", async () => {
    await open();
    await userEvent.fill(within(viewBar()).getByRole("searchbox"), "LIND-KITE");
    await waitFor(() => expect(rangeTotal("households")).toBe(25));
    window.scrollTo(0, document.documentElement.scrollHeight);
    await whenStill();
    expect(range()[1]).toBe(25);
    expect(leftOf(297)).toBe(leftOf(273));
  });

  it("need the room for two tables, and one table for less", async () => {
    await open();
    await panelTo(TWO_ACROSS);
    expect(leftOf(1)).not.toBe(leftOf(0));
    await panelTo(94 * REM - 1);
    expect(leftOf(1)).toBe(leftOf(0));
  });
});

describe("a window changing between one and two across", () => {
  it("keeps the household the reader was on", async () => {
    await open();
    await panelTo(ONE_ACROSS);
    await bringHousehold(101);
    await panelTo(TWO_ACROSS);
    await whenStill();
    expect(topOf(101)).toBeCloseTo(rowLine(household(101)!), 0);
    await panelTo(ONE_ACROSS);
    await whenStill();
    expect(topOf(100)).toBeCloseTo(rowLine(household(100)!), 0);
  });

  it("keeps the keyboard on the control it was on", async () => {
    await open();
    await bringHousehold(100);
    const copy = () => within(household(103)!).getByRole("button", { name: "Copy message" });
    copy().focus();
    await panelTo(ONE_ACROSS);
    await whenStill();
    expect(document.activeElement).toBe(copy());
    await panelTo(TWO_ACROSS);
    await whenStill();
    expect(document.activeElement).toBe(copy());
  });
});

describe("a household taken off the list above the reader", () => {
  it("leaves the keyboard on the control it was on", async () => {
    await open();
    await bringHousehold(100);
    const copy = () => within(household(103)!).getByRole("button", { name: "Copy message" });
    copy().focus();
    setCachedGuests(
      "wed_1",
      GUESTS_300.filter((guest) => guest.familyId !== "fam_3"),
    );
    await waitFor(() => expect(rangeTotal("households")).toBe(299));
    await frames(4);
    expect(document.activeElement).toBe(copy());
  });
});

describe("Households on a phone", () => {
  it("opens on the count and the download, on one line, and keeps the links", async () => {
    await open(390, 844);
    const shown = (els: HTMLElement[]) => els.filter((el) => el.getClientRects().length > 0);
    const [count, ...moreCounts] = shown(screen.getAllByText(/^\d+ guests across 300 households$/));
    const [download, ...moreDownloads] = shown(
      screen.getAllByRole("button", { name: "Download guests CSV" }),
    );
    expect([moreCounts, moreDownloads]).toEqual([[], []]);
    expect(rect(count!).top).toBeLessThan(rect(download!).bottom);
    expect(rect(count!).bottom).toBeGreaterThan(rect(download!).top);
    expect(screen.getByRole("link", { name: /Invite, Codes/ })).toBeVisible();
    expect(screen.getAllByRole("heading", { name: "Households, invites & RSVPs" })).toHaveLength(1);
  });
});
