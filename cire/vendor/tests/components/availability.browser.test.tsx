import { contrastRatio, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION } = await import("../test-support/dashboard");
  const { calendarFetch } = await import("../test-support/calendar-api");
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch: calendarFetch,
      logout: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
}));

import VendorApp from "../../src/components/VendorApp";
import { setThemePreference } from "../../src/lib/preferences";
import { api, calendar, MARKED, resetApi } from "../test-support/calendar-api";
import { ORGS } from "../test-support/dashboard";
import { useFallbackFonts } from "../test-support/fonts";

const VIEWPORTS = [
  { name: "390", width: 390, height: 844 },
  { name: "1280", width: 1280, height: 900 },
] as const;
const THEMES = ["light", "dark"] as const;
const shot = (name: string) => `../../../../e2e-artifacts/cire-availability/vendor/${name}.png`;

const ORG = ORGS[0]!;
const PANE = `/#/orgs/${ORG.id}/availability`;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(isoToEpochMilliseconds("2026-12-08T09:00:00Z"));
});
afterAll(() => vi.useRealTimers());

beforeEach(() => {
  resetApi();
  api.calendars.set(ORG.id, calendar(MARKED));
});
afterEach(() => {
  cleanup();
  setThemePreference("system");
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.removeAttribute("style");
  history.replaceState(null, "", "/");
});

const open = async (at: string, shows: RegExp) => {
  useFallbackFonts();
  history.replaceState(null, "", at);
  render(() => (
    <div class="@container/frame">
      <VendorApp />
    </div>
  ));
  await screen.findByText(shows, {}, { timeout: 5_000 });
  await document.fonts.ready;
};
const openPane = () => open(PANE, /^December 2026$/);
const settle = () =>
  Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));

const day = (words: string) => screen.getByRole("gridcell", { name: new RegExp(`\\b${words}`) });
const heading = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}:`) });
const pick = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const save = () => screen.getByRole("button", { name: /^Sav/ });
const unsaved = (text: string) => screen.findByText(text);

function composite(layers: readonly string[]): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function inkRatio(element: Element): number {
  const layers: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    layers.unshift(getComputedStyle(node).backgroundColor);
  }
  const under = [getComputedStyle(document.documentElement).getPropertyValue("--bg"), ...layers];
  const ink = composite([...under, getComputedStyle(element).color]);
  return contrastRatio(ink, composite(under)) ?? 0;
}

function ringRatio(disc: Element): number {
  const layers: string[] = [];
  for (let node = disc.parentElement; node; node = node.parentElement) {
    layers.unshift(getComputedStyle(node).backgroundColor);
  }
  const under = [getComputedStyle(document.documentElement).getPropertyValue("--bg"), ...layers];
  const ring = composite([...under, getComputedStyle(disc).borderTopColor]);
  return contrastRatio(ring, composite(under)) ?? 0;
}

interface Case {
  name: string;
  at?: string;
  shows: RegExp;
  set?: () => void;
  act?: () => Promise<void>;
  grid?: true;
}

const CASES: Case[] = [
  { name: "marked", shows: /^December 2026$/, grid: true },
  {
    name: "unsaved",
    shows: /^December 2026$/,
    grid: true,
    act: async () => {
      await pick("Booked");
      await userEvent.click(heading("Fridays"));
      await userEvent.click(heading("Saturdays"));
      await pick("Clear");
      await userEvent.click(day("24 December 2026"));
      await unsaved("3 unsaved days");
    },
  },
  ...(["booked", "blocked"] as const).map((status): Case => ({
    name: `today-${status}`,
    shows: /^December 2026$/,
    grid: true,
    set: () => void api.calendars.set(ORG.id, calendar({ "2026-12-08": status })),
  })),
  {
    name: "save-failed",
    shows: /^December 2026$/,
    grid: true,
    set: () => {
      api.answers = [500];
    },
    act: async () => {
      await userEvent.click(day("16 December 2026"));
      await userEvent.click(save());
      await screen.findByRole("alert");
    },
  },
  {
    name: "draft",
    shows: /is a draft/,
    grid: true,
    set: () => void api.calendars.set(ORG.id, calendar({}, { listed: "draft" })),
  },
  {
    name: "no-listing",
    shows: /There is no listing yet/,
    set: () => void api.calendars.delete(ORG.id),
  },
  {
    name: "awaiting-confirmation",
    shows: /Awaiting confirmation/,
    set: () =>
      void api.calendars.set(ORG.id, calendar({}, { state: "awaiting_confirmation", days: [] })),
  },
  {
    name: "read-failed",
    shows: /couldn't be read/,
    set: () => {
      api.readStatus = 500;
    },
  },
  {
    name: "listing-prompt",
    at: `/#/orgs/${ORG.id}`,
    shows: /Couples can't see which days you're free/,
    set: () => void api.calendars.set(ORG.id, calendar()),
  },
];

describe("the vendor availability view, drawn", () => {
  for (const state of CASES) {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        it(`${state.name}, ${viewport.name}px ${theme}`, async () => {
          await page.viewport(viewport.width, viewport.height);
          setThemePreference(theme);
          state.set?.();
          await open(state.at ?? PANE, state.shows);
          await state.act?.();
          await settle();
          expect(document.documentElement.dataset.theme).toBe(theme);
          expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(viewport.width);

          expect(screen.queryAllByRole("grid")).toHaveLength(state.grid ? 1 : 0);
          for (const cell of screen.queryAllByRole("gridcell")) {
            const box = cell.getBoundingClientRect();
            expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(36);
            if (cell.getAttribute("aria-disabled") === "true") continue;
            expect(inkRatio(cell)).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
            for (const ink of cell.querySelectorAll<HTMLElement>("span")) {
              if (!ink.checkVisibility() || !ink.textContent) continue;
              expect(inkRatio(ink)).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
            }
          }

          await page.viewport(viewport.width, document.documentElement.scrollHeight);
          await page.screenshot({ path: shot(`${state.name}-${viewport.name}-${theme}`) });
        });
      }
    }
  }

  for (const theme of THEMES) {
    it(`rings Clear at 3:1 on its pill, at rest and pressed, in ${theme}`, async () => {
      await page.viewport(1280, 900);
      setThemePreference(theme);
      await openPane();
      const clear = screen.getByRole("button", { name: "Clear" });
      const disc = clear.querySelector("[data-status-dot]")!;
      for (const pressed of ["false", "true"]) {
        if (pressed === "true") {
          await pick("Clear");
          await userEvent.unhover(clear);
        }
        await settle();
        expect(clear.getAttribute("aria-pressed")).toBe(pressed);
        expect([pressed, ringRatio(disc) >= WCAG_UI_MIN]).toEqual([pressed, true]);
      }
    });
  }

  for (const theme of THEMES) {
    it(`tints a free day and a tentative one in the colour of its own disc, in ${theme}`, async () => {
      await page.viewport(1280, 900);
      setThemePreference(theme);
      await openPane();
      await settle();
      for (const date of ["18 December", "19 December"]) {
        const cell = day(date);
        const disc = cell.querySelector("[data-status-dot]")!;
        const probe = document.createElement("i");
        probe.style.color = `color-mix(in srgb, ${getComputedStyle(disc).backgroundColor} 16%, transparent)`;
        cell.append(probe);
        const wanted = composite(["white", getComputedStyle(probe).color]);
        probe.remove();
        const tint = composite(["white", getComputedStyle(cell).backgroundColor]);
        expect([date, tint]).toEqual([date, wanted]);
      }
    });
  }

  it("tells the four marks apart by their glyphs, with colour taken away", async () => {
    await page.viewport(390, 844);
    await openPane();
    const glyph = (date: string) => day(date).querySelector("svg")!.innerHTML;
    const glyphs = ["12 December", "18 December", "19 December", "24 December"].map(glyph);
    expect(new Set(glyphs).size).toBe(4);
  });

  it("is one tab stop for the headings, with the arrows between them, then one for the days", async () => {
    await page.viewport(1280, 900);
    await openPane();
    screen.getByRole("button", { name: "Next month" }).focus();
    await userEvent.keyboard("{Tab}");
    expect(heading("Sundays")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(heading("Tuesdays")).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(heading("Saturdays")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await unsaved("1 unsaved day");
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toHaveRole("gridcell");
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(heading("Saturdays")).toHaveFocus();
  });
});
