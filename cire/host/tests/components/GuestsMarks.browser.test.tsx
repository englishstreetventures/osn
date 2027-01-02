import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render, within } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch, changes } = vi.hoisted(() => ({
  authFetch: vi.fn(),
  changes: {
    value: null as null | { markSeq: number; rows: { guestId: string; eventId: string | null }[] },
  },
}));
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
  fetchRsvpChangeRows: async () => changes.value,
  markRsvpChangesSeen: async () => {},
}));
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
  CIRE_MARKETING_URL: "https://cire.test",
}));

import GuestTable from "../../src/components/GuestTable";
import { OpenedGlyph, SentGlyph } from "../../src/components/InviteGlyphs";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetHouseholdsCache } from "../../src/lib/households-store";
import { EVENTS_300, GUESTS_300, HOUSEHOLDS_300, RSVPS_300 } from "../test-support/guests-300";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { backdrop, over } from "../test-support/painted";
import { everyDrawn, rangeTotal, revealWhere } from "../test-support/reveal";
import { resetViewCaches } from "../test-support/view-caches";

const ROUTES = {
  rsvps: RSVPS_300,
  guests: GUESTS_300,
  events: EVENTS_300,
  households: HOUSEHOLDS_300,
};
const ROWS = 'tbody > tr[data-row-key], ul[aria-label^="Replies"] > li[data-row-key]';
const FIRST_EVENT = RSVPS_300.events[0]!.guests.length + RSVPS_300.events[0]!.unresponded.length;
const THEMES = ["light", "dark"] as const;

beforeAll(() => {
  const style = document.createElement("style");
  style.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(style);
});

afterEach(() => {
  resetViewCaches();
  cleanup();
  authFetch.mockReset();
  changes.value = null;
  __resetGuestsCache();
  __resetEventsCache();
  __resetHouseholdsCache();
  window.scrollTo(0, 0);
  delete document.documentElement.dataset.theme;
});

async function repliesIn() {
  await vi.waitFor(
    () => {
      expect(rangeTotal()).toBe(FIRST_EVENT);
      expect(document.querySelectorAll(ROWS).length).toBeGreaterThan(2);
      expect(document.querySelector("[aria-busy=true]")).toBeNull();
    },
    { timeout: 10_000 },
  );
  await document.fonts.ready;
}

const TABLE_WIDTH = 1440;

async function rsvps(compact: boolean) {
  await page.viewport(compact ? 390 : TABLE_WIDTH, 844);
  routeFetch(authFetch, ROUTES);
  renderOrganiserPage({ module: "guests", sub: "rsvps" });
  await repliesIn();
  expect(document.querySelector("tbody > tr[data-row-key]") === null).toBe(compact);
}

async function households(compact: boolean) {
  routeFetch(authFetch, ROUTES);
  render(() => (
    <GuestTable
      weddingId="wed_1"
      canManage
      canEdit
      compact={compact}
      weddingName="Rosa & Viktor"
      weddingSlug="rosa-and-viktor"
    />
  ));
  await vi.waitFor(
    () =>
      expect(
        document.querySelectorAll("[data-household-bar]").length > 2 &&
          document.documentElement.scrollHeight > 10 * innerHeight,
      ).toBe(true),
    { timeout: 10_000 },
  );
  await document.fonts.ready;
}

const inkRatio = (el: Element) => {
  const ground = backdrop(el);
  return contrastRatio(over(getComputedStyle(el).color, ground), ground)!;
};

function visibleText(el: Element): string {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const out: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent) continue;
    if (parent.closest('[class~="sr-only"], [class~="base:sr-only"], [hidden]')) continue;
    out.push(node.textContent ?? "");
  }
  return out.join(" ").replace(/\s+/g, " ").trim();
}

function probe(className: string, property: "backgroundColor" | "color"): string {
  const el = document.createElement("div");
  el.className = className;
  document.body.append(el);
  const value = getComputedStyle(el)[property];
  el.remove();
  return value;
}

describe("a reply's status", () => {
  for (const theme of THEMES) {
    for (const compact of [false, true]) {
      it(`is a filled mark and a word, readable, in the ${theme} theme${compact ? " on a phone" : ""}`, async () => {
        document.documentElement.dataset.theme = theme;
        await rsvps(compact);
        for (const status of ["attending", "declined", "maybe", "none"]) {
          const selector = `[data-status="${status}"]`;
          const row = await revealWhere((r) => r.querySelector(selector) !== null, ROWS);
          const mark = row.querySelector(selector)!;
          expect([status, mark !== null]).toEqual([status, true]);
          const dot = mark.querySelector("[data-status-dot]")!;
          const word = mark.querySelector("[data-status-label]")!;
          const r = dot.getBoundingClientRect();
          expect([status, Math.abs(r.width - r.height) < 0.5]).toEqual([status, true]);
          expect([status, parseFloat(getComputedStyle(dot).borderRadius) >= r.height / 2]).toEqual([
            status,
            true,
          ]);
          for (const el of [mark, word]) {
            expect([status, getComputedStyle(el).borderTopWidth]).toEqual([status, "0px"]);
          }
          expect([status, getComputedStyle(word).textTransform]).toEqual([status, "uppercase"]);
          const wordRatio = inkRatio(word);
          expect([status, theme, wordRatio >= WCAG_TEXT_MIN]).toEqual([status, theme, true]);
          const glyph = dot.querySelector("svg");
          const fill = backdrop(dot);
          const ink = glyph ? contrastRatio(over(getComputedStyle(glyph).color, fill), fill)! : 0;
          expect([status, theme, glyph === null || ink >= WCAG_TEXT_MIN]).toEqual([
            status,
            theme,
            true,
          ]);
          expect([status, glyph === null]).toEqual([status, status === "none"]);
        }
        const ring = document.querySelector('[data-status="none"] [data-status-dot]')!;
        const ground = backdrop(ring.parentElement!);
        const edge = over(getComputedStyle(ring).borderTopColor, ground);
        expect([theme, contrastRatio(edge, ground)! >= 3]).toEqual([theme, true]);
        const faint = getComputedStyle(document.documentElement).getPropertyValue("--text-faint");
        expect([theme, edge]).toEqual([theme, over(faint, ground)]);
      });
    }
  }
});

describe("a household's invite", () => {
  const paths = (el: Element) => [...el.querySelectorAll<SVGPathElement>("svg path")];
  const drawing = (el: Element) => paths(el).map((path) => path.getAttribute("d"));
  const inked = (el: Element, x: number, y: number) =>
    paths(el).some((path) => path.isPointInFill({ x, y }) || path.isPointInStroke({ x, y }));

  async function markOf(word: string) {
    const isIt = (mark: Element) =>
      mark.querySelector("[data-status-label]")?.textContent?.trim() === word;
    const marksIn = (el: Element) =>
      [...el.querySelectorAll("[data-status-dot]")].map((dot) => dot.parentElement!);
    const bar = await revealWhere((b) => marksIn(b).some(isIt), "[data-household-bar]");
    return marksIn(bar).find(isIt)!;
  }

  it("is a closed envelope once sent and an open one once opened, flap and front apart", async () => {
    await page.viewport(1280, 844);
    await households(false);
    for (const { word, Glyph, flap, gap, front } of [
      { word: "Sent", Glyph: SentGlyph, flap: 8, gap: 14, front: 18 },
      { word: "Opened", Glyph: OpenedGlyph, flap: 9, gap: 16.3, front: 19.5 },
    ]) {
      const mark = await markOf(word);
      const { container } = render(() => <Glyph />);
      expect([word, drawing(mark)]).toEqual([word, drawing(container)]);
      const down = [flap, gap, front].map((y) => inked(mark, 12, y));
      expect([word, down]).toEqual([word, [true, false, true]]);
    }
    expect(drawing(await markOf("Sent"))).not.toEqual(drawing(await markOf("Opened")));
  });
});

describe("a guest's name", () => {
  for (const [width, compact] of [
    [TABLE_WIDTH, false],
    [390, true],
  ] as const) {
    it(`holds one line and ends in an ellipsis at ${width}`, async () => {
      await rsvps(compact);
      const long = await revealWhere(
        (row) =>
          row.querySelector("[data-name]")?.textContent?.includes("Wolfeschlegel") === true &&
          row.querySelector("[data-meta]") !== null,
        ROWS,
      );
      const name = long.querySelector<HTMLElement>("[data-name]")!;
      const style = getComputedStyle(name);
      expect(style.whiteSpace).toBe("nowrap");
      expect(style.textOverflow).toBe("ellipsis");
      expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
      expect(name.getBoundingClientRect().height).toBeLessThanOrEqual(
        parseFloat(style.lineHeight) + 1,
      );
      const meta = long.querySelector<HTMLElement>("[data-meta]")!;
      expect(meta.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        name.getBoundingClientRect().bottom - 1,
      );
      expect(getComputedStyle(meta).whiteSpace).toBe("nowrap");
      const right = long.getBoundingClientRect().right;
      for (const el of long.querySelectorAll("span, p, button")) {
        expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(right + 0.5);
      }
    });
  }

  it("is the household list's too, on the narrowest phone", async () => {
    await page.viewport(320, 844);
    await households(true);
    const group = await revealWhere(
      (g) => g.querySelector("[data-name]")?.textContent?.includes("Wolfeschlegel") === true,
      "[role=group][aria-labelledby]",
    );
    const long = [...group.querySelectorAll<HTMLElement>("[data-name]")].find((n) =>
      n.textContent?.includes("Wolfeschlegel"),
    )!;
    long.textContent = `${long.textContent} ${long.textContent}`;
    expect(getComputedStyle(long).whiteSpace).toBe("nowrap");
    expect(getComputedStyle(long).textOverflow).toBe("ellipsis");
    expect(long.scrollWidth).toBeGreaterThan(long.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
  });
});

describe("a plus-one", () => {
  it.each([
    ["a desktop", false],
    ["a phone", true],
  ] as const)("reads +1 and whose, never Plus-one, on both lists on %s", async (_, compact) => {
    await rsvps(compact);
    const texts: string[] = [];
    await everyDrawn((row) => texts.push(visibleText(row)), ROWS);
    expect([compact, texts.length]).toEqual([compact, FIRST_EVENT]);
    const rsvpText = texts.join(" ");
    expect([compact, /plus-one/i.test(rsvpText)]).toEqual([compact, false]);
    expect([compact, /\+1 · \S+/.test(rsvpText)]).toEqual([compact, true]);
    cleanup();
    __resetGuestsCache();
    __resetEventsCache();
    await households(compact);
    await revealWhere(
      (g) => g.textContent?.includes("Plus-one of") === true,
      "[role=group][aria-labelledby]",
    );
    const listText = visibleText(document.body);
    expect([compact, /plus-one/i.test(listText)]).toEqual([compact, false]);
    expect([compact, /\+1 · \S+/.test(listText)]).toEqual([compact, true]);
    cleanup();
    __resetGuestsCache();
    __resetEventsCache();
  });

  it("is still named in full for a screen reader", async () => {
    await rsvps(false);
    let named = 0;
    await everyDrawn((row) => {
      named += within(row).queryAllByText(/^Plus-one of /).length;
    }, ROWS);
    expect(named).toBeGreaterThan(10);
  });
});

describe("a provenance badge", () => {
  it("is an icon with a name and a tooltip, and no word beside it", async () => {
    await rsvps(false);
    for (const name of ["Host-entered", "Household-entered"]) {
      const row = await revealWhere((r) => within(r).queryAllByText(name).length > 0, ROWS);
      const hidden = within(row).getAllByText(name)[0]!;
      const trigger = hidden.closest("[data-provenance]")!;
      expect([name, trigger !== null]).toEqual([name, true]);
      expect([name, visibleText(trigger)]).toEqual([name, ""]);
      expect([name, trigger.querySelector("svg") !== null]).toEqual([name, true]);
      expect([name, getComputedStyle(trigger).whiteSpace]).toEqual([name, "nowrap"]);
    }
  });
});

describe("the RSVP page's bar", () => {
  const bar = () => document.querySelector<HTMLElement>("[data-view-bar]")!;

  for (const [width, height] of [
    [1280, 800],
    [390, 844],
  ] as const) {
    for (const theme of THEMES) {
      it(`sets the sections apart from the events at ${width}, ${theme}`, async () => {
        document.documentElement.dataset.theme = theme;
        await page.viewport(width, height);
        changes.value = { markSeq: 1, rows: [{ guestId: "g1", eventId: null }] };
        routeFetch(authFetch, ROUTES);
        renderOrganiserPage({ module: "guests", sub: "rsvps" });
        await repliesIn();
        const sections = within(bar()).getByRole("tablist", { name: "Views" });
        const events = within(bar()).getByRole("tablist", { name: "Events" });
        const divider = bar().querySelector("[data-bar-divider]")!;
        expect(divider).not.toBeNull();
        expect(divider.getBoundingClientRect().left).toBeGreaterThanOrEqual(
          sections.getBoundingClientRect().right - 0.5,
        );
        expect(divider.getBoundingClientRect().right).toBeLessThanOrEqual(
          events.getBoundingClientRect().left + 0.5,
        );
        for (const strip of [sections, events]) {
          expect(strip.getBoundingClientRect().height).toBeCloseTo(28, 0);
          expect(getComputedStyle(strip).borderTopWidth).toBe("1px");
        }
        const [chosen, other] = within(events).getAllByRole("tab");
        expect(getComputedStyle(chosen!).color).toBe(probe("text-gold-ink", "color"));
        const glass = getComputedStyle(events.querySelector("[data-segmented-glass]")!);
        const onGlass = over(glass.backgroundColor, backdrop(chosen!));
        const onGlassRatio = (el: Element) =>
          contrastRatio(over(getComputedStyle(el).color, onGlass), onGlass)!;
        const chosenNew = await vi.waitFor(() => {
          const mark = [...chosen!.querySelectorAll("span")].find((s) => s.textContent === "New");
          expect(mark).toBeDefined();
          return mark!;
        });
        const marks = {
          word: chosen!,
          count: chosen!.querySelector("[data-count]")!,
          new: chosenNew,
        };
        for (const [name, el] of Object.entries(marks)) {
          expect([name, theme, onGlassRatio(el) >= WCAG_TEXT_MIN]).toEqual([name, theme, true]);
        }
        const count = other!.querySelector("[data-count]")!;
        expect(getComputedStyle(count).color).toBe(probe("text-text-muted", "color"));
        expect([theme, inkRatio(count) >= WCAG_TEXT_MIN]).toEqual([theme, true]);
      });
    }
  }

  for (const theme of THEMES) {
    it(`keeps the reply filter in one glass strip that scrolls, and only All clears it, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(390, 844);
      routeFetch(authFetch, ROUTES);
      renderOrganiserPage({ module: "guests", sub: "rsvps" });
      await repliesIn();
      const strip = within(bar()).getByRole("radiogroup", { name: /by reply$/ });
      const radios = within(strip).getAllByRole("radio");
      expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual([
        expect.stringMatching(/^All, \d+ guests?$/),
        expect.stringMatching(/^Attending, \d+ guests?$/),
        expect.stringMatching(/^Declined, \d+ guests?$/),
        expect.stringMatching(/^Maybe, \d+ guests?$/),
        expect.stringMatching(/^No reply, \d+ guests?$/),
      ]);
      expect(strip.getBoundingClientRect().height).toBeCloseTo(28, 0);
      expect(getComputedStyle(strip).borderTopWidth).toBe("1px");
      const tops = new Set(radios.map((r) => Math.round(r.getBoundingClientRect().top)));
      expect(tops.size).toBe(1);
      expect(getComputedStyle(strip.parentElement!).overflowX).toBe("auto");
      const [all, , declined] = radios as [HTMLElement, HTMLElement, HTMLElement];
      const word = (r: HTMLElement) => r.querySelector<HTMLElement>("[data-label]")!;
      expect(word(all).className).not.toContain("sr-only");
      for (const reply of radios.slice(1)) {
        expect(word(reply).className).toContain("sr-only");
        expect(reply.querySelector("[data-status-dot]")).not.toBeNull();
      }
      const count = (r: HTMLElement) => r.querySelector<HTMLElement>("[data-count]")!;
      expect([theme, inkRatio(count(declined)) >= WCAG_TEXT_MIN]).toEqual([theme, true]);

      await userEvent.click(declined);
      expect(declined.getAttribute("aria-checked")).toBe("true");
      const glass = strip.querySelector<HTMLElement>("[data-segmented-glass]")!;
      await vi.waitFor(() =>
        expect(
          Math.abs(glass.getBoundingClientRect().left - declined.getBoundingClientRect().left),
        ).toBeLessThan(1),
      );
      expect(getComputedStyle(declined).color).toBe(probe("text-gold-ink", "color"));
      expect(getComputedStyle(declined).fontWeight).toBe("500");
      const onGlass = over(getComputedStyle(glass).backgroundColor, backdrop(declined));
      const ratio = contrastRatio(over(getComputedStyle(count(declined)).color, onGlass), onGlass)!;
      expect([theme, ratio >= WCAG_TEXT_MIN]).toEqual([theme, true]);
      const before = rangeTotal();
      expect(before).toBeLessThan(400);
      await userEvent.click(declined);
      expect(declined.getAttribute("aria-checked")).toBe("true");
      expect(rangeTotal()).toBe(before);
      await userEvent.click(all);
      expect(all.getAttribute("aria-checked")).toBe("true");
      expect(rangeTotal()).toBeGreaterThan(before);
    });
  }

  it.each([1280, 1400])("shows every reply's word beside its mark at %i", async (width) => {
    await page.viewport(width, 800);
    routeFetch(authFetch, ROUTES);
    renderOrganiserPage({ module: "guests", sub: "rsvps" });
    await repliesIn();
    const strip = within(bar()).getByRole("radiogroup", { name: /by reply$/ });
    for (const radio of within(strip).getAllByRole("radio")) {
      expect(radio.querySelector("[data-label]")!.className).not.toContain("sr-only");
    }
  });
});
