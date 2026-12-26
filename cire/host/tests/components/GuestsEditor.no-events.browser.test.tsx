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
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => null,
  markRsvpChangesSeen: async () => {},
}));
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
  CIRE_MARKETING_URL: "https://cire.test",
}));
vi.mock("@cire/invite-designs", () => ({
  DESIGNS: [{ id: "classic", name: "Classic", tier: "free" }],
  DEFAULT_DESIGN_ID: "classic",
}));

import { __resetGuestsCache } from "../../src/lib/guests-store";
import { GUESTS_300 } from "../test-support/guests-300";
import {
  expectPass,
  FULL,
  loaded,
  onTop,
  panelTo,
  rect,
  render,
  SIZES,
  useGuestsStack,
  whenStill,
} from "../test-support/guests-stack";

useGuestsStack("no-events", authFetch);

const listed = GUESTS_300.filter((g) => !g.plusOneOf);
const NONE = [listed[1]!, listed[400]!].map((g) => g.guestId);
const guests = GUESTS_300.map((g) =>
  NONE.includes(g.guestId) ? Object.assign({}, g, { events: [] }) : g,
);

const NONE_300 = new Set(listed.slice(0, 300).map((g) => g.guestId));
const guests300 = GUESTS_300.map((g) =>
  NONE_300.has(g.guestId) ? Object.assign({}, g, { events: [] }) : g,
);

const inBar = () => page.getByRole("button", { name: /^\d+ with no event/ });
const aboveList = () => page.getByRole("button", { name: "Show next guest with no event" }).first();
const inRow = () =>
  page.getByRole("table").getByRole("button", { name: "Show next guest with no event" });
const marks = () => [...document.querySelectorAll<HTMLElement>("[data-no-event]")];
const sentence = () => document.querySelector("[data-no-event-count] p")?.textContent ?? null;

const root = document.documentElement;
const onScreen = (el: Element) =>
  rect(el).left >= 0 && rect(el).right <= root.clientWidth && onTop(el);

function expectClear(label: string) {
  const tabs = rect(document.querySelector<HTMLElement>("[data-view-bar] [role=tablist]")!);
  const controls = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-view-bar] button:not([role=tab]), [data-view-bar] [role=radiogroup]",
    ),
  ];
  expectPass(
    `${label}: every control is clear of the sub-tabs, on screen and on top`,
    controls.length > 1 &&
      controls.every(
        (el) => (rect(el).left >= tabs.right || rect(el).top >= tabs.bottom) && onScreen(el),
      ),
    `tabs end ${tabs.right}; ${controls.map((el) => `${el.ariaLabel ?? el.textContent} ${rect(el).left}–${rect(el).right}`).join(", ")}`,
  );
}

describe("a guest invited to no event, among 300 households", () => {
  for (const [width, height] of [[1440, 900], ...SIZES] as const) {
    it(`at ${width}: the count goes to the next one, its mark and its first box on screen`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "edit" }, { ...FULL, guests });
      await loaded("edit");
      const counter = width === 1440 ? inBar : aboveList;
      await expect.element(counter()).toBeVisible();
      const above = (words: string) => (width === 1440 ? null : words);
      expect(sentence()).toBe(above("2 guests are invited to no event."));

      for (const turn of [1, 2]) {
        await userEvent.click(turn === 1 ? counter() : inRow());
        const who = listed.find((g) => g.guestId === NONE[turn - 1])!;
        await vi.waitFor(() =>
          expect(
            document.activeElement
              ?.closest("tr")
              ?.querySelector<HTMLInputElement>("input[aria-label='First name']")?.value,
          ).toBe(who.firstName),
        );
        await whenStill();
        expect(document.activeElement!.matches(":focus-visible")).toBe(true);
        const row = document.activeElement!.closest("tr")!;
        const mark = marks().find((m) => m.dataset.noEvent === row.dataset.guestKey)!;
        for (const [what, el] of [
          ["box", document.activeElement!],
          ["mark", mark.querySelector<HTMLElement>("[data-status-label]")!],
          ["next button", inRow().element()],
        ] as const) {
          const box = rect(el);
          expectPass(
            `no event ${width}, turn ${turn}: the ${what} is on screen`,
            onScreen(el),
            `${box.left}–${box.right}, ${box.top}–${box.bottom}`,
          );
        }
        expect(mark.textContent!.includes(`${who.firstName} ${who.lastName}`)).toBe(width === 390);
      }

      await userEvent.click(document.activeElement!);
      await vi.waitFor(() => expect(marks().length).toBeLessThan(2));
      expect(sentence()).toBe(above("1 guest is invited to no event."));
      await userEvent.click(inRow());
      await whenStill();
      await userEvent.click(document.activeElement!);
      await vi.waitFor(() => expect(marks()).toHaveLength(0));
      expect(counter().query()).toBeNull();
      expect(inRow().query()).toBeNull();
      expect(sentence()).toBe(above("Every guest is invited to an event."));
    });
  }

  it("at 320: the row's button stays on screen beside a long name", async () => {
    await page.viewport(320, 640);
    const long = guests.map((g) =>
      NONE.includes(g.guestId) ? Object.assign({}, g, { lastName: "Papadopoulos".repeat(6) }) : g,
    );
    render({ module: "guests", sub: "edit" }, { ...FULL, guests: long });
    await loaded("edit");
    await userEvent.click(aboveList());
    await expect.element(inRow()).toBeVisible();
    await whenStill();
    const line = inRow().element().closest("tr")!;
    for (const el of [inRow().element(), line.querySelector("[data-status-label]")!]) {
      expectPass(
        `no event 320: ${el.textContent} is on screen`,
        onScreen(el),
        `${rect(el).left}–${rect(el).right}`,
      );
    }
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
  });

  it("at 1280: a row and the lines under it share one hover ground", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" }, { ...FULL, guests });
    await loaded("edit");
    await userEvent.click(page.getByRole("button", { name: "Add guest" }).first());
    await vi.waitFor(() => expect(document.querySelector("[aria-invalid=true]")).toBeTruthy());
    const group = document.querySelector("[aria-invalid=true]")!.closest("tbody")!;
    const grounds = () =>
      [...group.rows].map((row) => getComputedStyle(row.cells[0]!).backgroundColor);
    await userEvent.hover(document.querySelector("[data-view-bar] [role=tablist]")!);
    const rest = grounds()[0];
    expect(grounds()).toEqual([rest, rest, rest]);
    for (const row of group.rows) {
      await userEvent.hover(row.cells[0]!);
      const lit = grounds();
      expect(lit[0]).not.toBe(rest);
      expect(new Set(lit).size).toBe(1);
    }
  });

  it.each([
    ["none", GUESTS_300],
    ["300", guests300],
  ] as const)("the bar's controls never meet its sub-tabs, with %s counted", async (what, rows) => {
    await page.viewport(1439, 900);
    render({ module: "guests", sub: "edit" }, { ...FULL, guests: rows });
    await loaded("edit");
    for (const rem of [68, 67, 61, 57, 56, 50, 45, 40, 39, 36, 20, 19]) {
      for (const px of [rem * 16 + 1, rem * 16 - 1]) {
        await panelTo(px);
        await whenStill();
        expectClear(`bar, ${what}, panel ${px}`);
      }
    }
    for (const width of [1024, 900, 672, 390, 375, 360, 320]) {
      document.querySelector<HTMLElement>("main")!.style.removeProperty("--shell-measure");
      await page.viewport(width, 800);
      await whenStill();
      expectClear(`bar, ${what}, window ${width}`);
      expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
    }
  });

  for (const [sub, rows] of [
    ["edit", guests300],
    ["rsvps", GUESTS_300],
  ] as const) {
    it(`the bar's controls stay clear of its sub-tabs as they step up: ${sub}`, async () => {
      for (const width of [1440, 1839, 1840, 2479, 2480]) {
        await page.viewport(width, 900);
        const shown = render({ module: "guests", sub }, { ...FULL, guests: rows });
        await loaded(sub);
        await whenStill();
        expect(rect(document.querySelector("[data-rail]")!).width).toBeGreaterThan(200);
        expectClear(`${sub} bar, window ${width}`);
        shown.unmount();
      }
    });
  }
});
