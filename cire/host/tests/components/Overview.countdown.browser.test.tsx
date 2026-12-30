import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, screen, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { addDays, localDay } from "../../src/lib/days";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { pictureEach } from "../test-support/picture-each";
import { wordBox } from "../test-support/text-lines";
import { resetViewCaches } from "../test-support/view-caches";

const LONG_NAME = "Ceremony and blessing at the old boathouse down by the river";
const UNBROKEN_NAME = "Eheschließungszeremoniegartengesellschaftsnachmittagsvorbereitung";
const ARABIC_NAME = "حفل الزفاف والعشاء في البيت القديم على ضفة النهر مع العائلة والأصدقاء!";
const ARABIC_FIRST_WORD = "حفل";

const eventIn = (days: number, name: string) => {
  const start = isoToEpochMilliseconds(`${addDays(localDay(epochMilliseconds()), days)}T15:00:00`);
  return {
    id: `ev_${name}`,
    name,
    slug: "event",
    sortOrder: 0,
    startAt: epochMillisecondsToIso(start),
  };
};

const GUEST = {
  guestId: "g_1",
  familyId: "f_1",
  publicId: "p_1",
  familyName: "Okafor",
  firstName: "Ada",
  lastName: "Okafor",
  nickname: null,
};

const strip = () => document.querySelector<HTMLElement>("[data-overview-strip]")!;
const sayer = (width: number) => {
  const el = width < 1000 ? strip() : block();
  expect(rect(el).width, `${width}px draws what is measured`).toBeGreaterThan(0);
  expect(rect(el).height, `${width}px draws what is measured`).toBeGreaterThan(0);
  return el;
};
const block = () => screen.getByText(/^(Countdown|Wedding month)$/).parentElement!;
const rect = (el: Element) => el.getBoundingClientRect();
// WARNING: hidden classic scrollbars leave the root's gutter in `clientWidth` and `innerWidth`; only the root's box is the page.
const pageWidth = () => rect(document.documentElement).width;

async function openOverview(
  events: unknown[],
  weddingMonth: string | null | "unread" = "2099-06",
  canManage = true,
  repliesTo = "Ceremony",
) {
  routeFetch(authFetch, {
    settings: { wedding: { weddingMonth, currency: "AUD", budgetTotalMinor: null } },
    events,
    guests: [GUEST],
    rsvps: {
      events: [
        {
          id: "ev_1",
          name: repliesTo,
          invited: 120,
          attending: 70,
          declined: 10,
          maybe: 4,
          responded: 84,
          noResponse: 36,
        },
      ],
    },
  });
  const routed = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (input: unknown) => {
    if (weddingMonth === "unread" && String(input).endsWith("/settings")) {
      return new Response("{}", { status: 500 });
    }
    return String(input).endsWith("/budget")
      ? new Response(
          JSON.stringify({ items: [], payments: [], budgetTotalMinor: null, currency: "AUD" }),
          { headers: { "Content-Type": "application/json" } },
        )
      : routed(input);
  });
  renderOrganiserPage({ module: "overview", sub: "", canManage });
  await screen.findByText(/attending across/);
  await vi.waitFor(() => expect(document.querySelector("[data-skeleton-outline]")).toBeNull());
}

describe("the Overview's countdown", () => {
  beforeEach(() => {
    const root = document.documentElement;
    root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
    root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
  });
  afterEach(() => {
    cleanup();
    authFetch.mockReset();
    resetViewCaches();
    __resetBudgetCache();
    __resetEventsCache();
    __resetGuestsCache();
    __resetTasksCache();
    __resetVendorsCache();
    document.documentElement.removeAttribute("style");
    delete document.documentElement.dataset.theme;
  });

  for (const [name, events, month, words, canManage] of [
    [
      "event",
      [eventIn(12, "Ceremony"), eventIn(40, "Church wedding")],
      "2099-06",
      /^Countdown12days to go/,
    ],
    ["long-name", [eventIn(12, LONG_NAME)], "2099-06", /12days to go/],
    ["unbroken-name", [eventIn(12, UNBROKEN_NAME)], "2099-06", /12days to go/],
    ["month", [eventIn(-12, "Engagement party")], "2099-06", /^Wedding monthJune 2099$/],
    ["no-month", [], null, /^Wedding monthNo month yetSet your wedding month/],
    ["no-month-co-host", [], null, /^Wedding monthNo month yet$/, false],
    ["arabic-name", [eventIn(12, ARABIC_NAME)], "2099-06", /12days to go/],
    [
      "month-unread",
      [],
      "unread",
      /^Wedding monthError: Couldn't load your wedding month\. Refresh to try again\.$/,
    ],
  ] as const) {
    it(`keeps its words whole and inside its column, on a phone and a computer: ${name}`, async () => {
      await openOverview([...events], month, canManage);
      expect(block().textContent).toMatch(words);
      for (const width of [390, 1280]) {
        await page.viewport(width, 844);
        expect(document.documentElement.scrollWidth, `${width}px no sideways scroll`).toBe(
          pageWidth(),
        );
        const said = sayer(width);
        const edge = rect(said);
        for (const line of said.querySelectorAll<HTMLElement>("p")) {
          expect(line.scrollWidth, `${width}px "${line.textContent}"`).toBeLessThanOrEqual(
            line.clientWidth,
          );
          expect(rect(line).right, `${width}px "${line.textContent}"`).toBeLessThanOrEqual(
            edge.right + 0.5,
          );
        }
      }
      await pictureEach(`overview-${name}`, {
        dir: "../../../../test-artifacts/wedding-month",
        setTheme: (theme) => {
          document.documentElement.dataset.theme = theme;
        },
      });
    });
  }

  it("sets a wrapped name on the tight step, as its siblings are", async () => {
    await openOverview([eventIn(12, LONG_NAME)]);
    const name = getComputedStyle(within(block()).getByText(LONG_NAME));
    expect(parseFloat(name.lineHeight) / parseFloat(name.fontSize)).toBeCloseTo(1.4, 2);
  });

  it("reads an Arabic name from its own side, under the count and in the two lists", async () => {
    await openOverview([eventIn(12, ARABIC_NAME)], "2099-06", true, ARABIC_NAME);
    const agenda = document.querySelector<HTMLElement>(".overview-agenda")!;
    const byEvent = screen.getByRole("list", { name: "Attending by event" });
    await page.viewport(1280, 844);
    const counted = within(block()).getByText(ARABIC_NAME);
    expect(wordBox(counted, "!").left, "its last mark ends the last line").toBeCloseTo(
      rect(counted).left,
      0,
    );
    for (const width of [390, 1280]) {
      await page.viewport(width, 844);
      for (const list of [agenda, byEvent, ...(width === 390 ? [strip()] : [])]) {
        const name = within(list).getByText(ARABIC_NAME);
        const first = wordBox(name, ARABIC_FIRST_WORD);
        expect(first.left, `${width}px the first word shows`).toBeGreaterThan(rect(name).left);
        expect(first.right, `${width}px the first word shows`).toBeLessThanOrEqual(
          rect(name).right + 1,
        );
      }
    }
  });

  it("keeps a long name in What's next inside its card, cut after two lines", async () => {
    await openOverview([eventIn(12, UNBROKEN_NAME)]);
    const card = document.querySelector<HTMLElement>(".overview-agenda")!;
    const name = within(card).getByText(UNBROKEN_NAME);
    for (const width of [390, 1280]) {
      await page.viewport(width, 844);
      expect(rect(name).right, `${width}px`).toBeLessThan(rect(card).right);
      expect(name.scrollWidth, `${width}px, no sideways overflow`).toBe(name.clientWidth);
      const lines = name.clientHeight / Number.parseFloat(getComputedStyle(name).lineHeight);
      expect(Math.round(lines), `${width}px lines`).toBeLessThanOrEqual(2);
    }
    await page.viewport(320, 844);
    expect(name.scrollHeight, "320px cut").toBeGreaterThan(name.clientHeight);
  });
});
