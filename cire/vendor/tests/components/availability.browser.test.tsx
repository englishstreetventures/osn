import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

type Status = "available" | "tentative" | "booked" | "blocked";
interface Change {
  date: string;
  status: Status | null;
}

const FIRST = "2026-12-07";
const LAST = "2029-12-08";

const { api, json } = vi.hoisted(() => ({
  api: {
    calendars: new Map<string, unknown>(),
    listing: undefined as unknown,
    readStatus: 200 as number,
    answers: [] as number[],
    sent: [] as Change[][],
    reads: 0,
    hold: null as Promise<void> | null,
  },
  json: (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
}));

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION, dashboardFetch } = await import("../test-support/dashboard");
  const authFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input));
    const orgId = pathname.split("/")[4]!;
    if (pathname.endsWith("/listing") && api.listing !== undefined) {
      if (init?.method === "PUT") return json({ listing: api.listing });
      return json({ listing: api.listing });
    }
    if (!pathname.endsWith("/availability")) return dashboardFetch(input);
    if (init?.method !== "PATCH") {
      api.reads++;
      if (api.readStatus !== 200) return json({ error: "x" }, api.readStatus);
      return json({ availability: api.calendars.get(orgId) ?? null });
    }
    const { changes } = JSON.parse(String(init.body)) as { changes: Change[] };
    api.sent.push(changes);
    await api.hold;
    const status = api.answers.shift() ?? 200;
    if (status !== 200) return json({ error: "x" }, status);
    const held = api.calendars.get(orgId) as { days: { date: string; status: Status }[] };
    const days = new Map(held.days.map((day) => [day.date, day.status]));
    for (const change of changes) {
      if (change.status === null) days.delete(change.date);
      else days.set(change.date, change.status);
    }
    const sorted = [...days].map(([date, value]) => ({ date, status: value }));
    sorted.sort(byDate);
    const next = { ...held, days: sorted };
    api.calendars.set(orgId, next);
    return json({ availability: next });
  };
  const byDate = (a: { date: string }, b: { date: string }) => (a.date < b.date ? -1 : 1);
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch,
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
import { LISTING, ORGS } from "../test-support/dashboard";
import { useFallbackFonts } from "../test-support/fonts";

const VIEWPORTS = [
  { name: "390", width: 390, height: 844 },
  { name: "1280", width: 1280, height: 900 },
] as const;
const THEMES = ["light", "dark"] as const;
const shot = (name: string) => `../../../../e2e-artifacts/cire-availability/vendor/${name}.png`;

const [ORG, OTHER] = [ORGS[0]!, ORGS[1]!];
const PANE = `/#/orgs/${ORG.id}/availability`;

const calendar = (days: Record<string, Status> = {}, over: Record<string, unknown> = {}) => ({
  state: "open",
  listed: "live",
  first: FIRST,
  last: LAST,
  days: Object.entries(days).map(([date, status]) => ({ date, status })),
  ...over,
});

const MARKED = {
  "2026-12-12": "booked",
  "2026-12-18": "tentative",
  "2026-12-19": "available",
  "2026-12-20": "available",
  "2026-12-24": "blocked",
  "2026-12-25": "blocked",
  "2026-12-31": "booked",
} as const;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(Date.parse("2026-12-08T09:00:00Z"));
});
afterAll(() => vi.useRealTimers());

beforeEach(() => {
  api.calendars = new Map([
    [ORG.id, calendar(MARKED)],
    [OTHER.id, calendar()],
  ]);
  api.listing = undefined;
  api.readStatus = 200;
  api.answers = [];
  api.sent = [];
  api.reads = 0;
  api.hold = null;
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
const tab = (name: string) =>
  within(screen.getByRole("group", { name: ORG.name })).getByRole("button", { name });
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
          }

          await page.viewport(viewport.width, document.documentElement.scrollHeight);
          await page.screenshot({ path: shot(`${state.name}-${viewport.name}-${theme}`) });
        });
      }
    }
  }

  it("tells the four marks apart by their glyphs, with colour taken away", async () => {
    await page.viewport(390, 844);
    await openPane();
    const glyph = (date: string) => day(date).querySelector("svg")!.innerHTML;
    const glyphs = ["12 December", "18 December", "19 December", "24 December"].map(glyph);
    expect(new Set(glyphs).size).toBe(4);
  });
});

describe("marking days", () => {
  beforeEach(async () => {
    await page.viewport(1280, 900);
  });

  it("opens on Availability when the page is loaded on its address", async () => {
    await openPane();
    expect(tab("Availability")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("grid", { name: "December 2026" })).toBeVisible();
  });

  it("marks a day in the picked status, clears it again, and sends one save", async () => {
    await openPane();
    await pick("Tentative");
    await userEvent.click(day("16 December 2026"));
    expect(day("16 December 2026")).toHaveAccessibleName(/Tentative, not saved/);
    await userEvent.click(day("16 December 2026"));
    expect(day("16 December 2026")).toHaveAccessibleName(/not marked$/);
    expect(save()).toHaveAttribute("aria-disabled", "true");

    await userEvent.click(day("16 December 2026"));
    await userEvent.click(day("12 December 2026"));
    await unsaved("2 unsaved days");
    await userEvent.click(save());
    await unsaved("Nothing to save");
    expect(api.sent).toEqual([
      [
        { date: "2026-12-16", status: "tentative" },
        { date: "2026-12-12", status: "tentative" },
      ],
    ]);
    expect(day("12 December 2026")).toHaveAccessibleName(/Tentative$/);
  });

  it("fills only the unmarked days under a weekday, so a booking stays", async () => {
    await openPane();
    await pick("Available");
    await userEvent.click(heading("Saturdays"));
    expect(day("12 December 2026")).toHaveAccessibleName(/Booked$/);
    expect(day("26 December 2026")).toHaveAccessibleName(/Available, not saved/);
    await unsaved("1 unsaved day");

    await userEvent.click(heading("Saturdays"));
    expect(day("12 December 2026")).toHaveAccessibleName(/Booked$/);
    expect(day("19 December 2026")).toHaveAccessibleName(/not marked, not saved/);
    expect(day("26 December 2026")).toHaveAccessibleName(/not marked$/);

    await pick("Clear");
    await userEvent.click(heading("Saturdays"));
    expect(day("12 December 2026")).toHaveAccessibleName(/not marked, not saved/);
  });

  it("changes nothing from a heading whose days all hold another status", async () => {
    api.calendars.set(
      ORG.id,
      calendar({
        "2026-12-12": "booked",
        "2026-12-19": "booked",
        "2026-12-26": "booked",
      }),
    );
    await openPane();
    await pick("Available");
    expect(heading("Saturdays")).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(heading("Saturdays"), { force: true });
    await unsaved("Nothing to save");
  });

  it("is one tab stop for the headings, with the arrows between them, then one for the days", async () => {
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

  it("keeps the marks when a save fails, says so, and saves them when pressed again", async () => {
    api.answers = [500];
    await openPane();
    await userEvent.click(day("16 December 2026"));
    await userEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain("1 day wasn't saved.");
    expect(day("16 December 2026")).toHaveAccessibleName(/Available, not saved/);
    await userEvent.click(save());
    await unsaved("Nothing to save");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.sent).toHaveLength(2);
  });

  it("asks for a minute when it has sent too many", async () => {
    api.answers = [429];
    await openPane();
    await userEvent.click(day("16 December 2026"));
    await userEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain("Wait a minute");
  });

  it("splits a save over 200 days, and keeps only the days of the part that failed", async () => {
    api.calendars.set(ORG.id, calendar());
    api.answers = [200, 500];
    await openPane();
    const next = screen.getByRole("button", { name: "Next month" });
    for (let month = 0; month < 8; month++) {
      for (const name of [
        "Sundays",
        "Mondays",
        "Tuesdays",
        "Wednesdays",
        "Thursdays",
        "Fridays",
        "Saturdays",
      ]) {
        await userEvent.click(heading(name));
      }
      await userEvent.click(next);
    }
    const total = 25 + 31 + 28 + 31 + 30 + 31 + 30 + 31;
    await unsaved(`${total} unsaved days`);
    await userEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain(
      `Saved 200 days, but not the other ${total - 200}`,
    );
    expect(api.sent.map((changes) => changes.length)).toEqual([200, total - 200]);
    await unsaved(`${total - 200} unsaved days`);
    await userEvent.click(save());
    await unsaved("Nothing to save");
    expect(api.sent[2]).toEqual(api.sent[1]);
  });

  it("keeps a day marked while the save is on its way", async () => {
    let answer!: () => void;
    api.hold = new Promise((resolve) => (answer = resolve));
    await openPane();
    await userEvent.click(day("16 December 2026"));
    await userEvent.click(save());
    await pick("Booked");
    await userEvent.click(day("16 December 2026"));
    await userEvent.click(day("17 December 2026"));
    answer();
    await unsaved("2 unsaved days");
    expect(day("16 December 2026")).toHaveAccessibleName(/Booked, not saved/);
  });

  it("discards every unsaved day", async () => {
    await openPane();
    await userEvent.click(day("16 December 2026"));
    await userEvent.click(day("12 December 2026"));
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    await unsaved("Nothing to save");
    expect(day("12 December 2026")).toHaveAccessibleName(/Booked$/);
  });

  it("keeps unsaved days across the organisation's panes, and carries none to another", async () => {
    await openPane();
    await userEvent.click(day("16 December 2026"));
    await userEvent.click(tab("Listing"));
    await userEvent.click(tab("Billing"));
    await userEvent.click(tab("Availability"));
    expect(day("16 December 2026")).toHaveAccessibleName(/Available, not saved/);

    history.replaceState(null, "", `/#/orgs/${OTHER.id}/availability`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await screen.findByRole("group", { name: OTHER.name });
    await screen.findByText("Nothing to save");
    expect(day("16 December 2026")).toHaveAccessibleName(/not marked$/);
  });
});

describe("the way in from the listing", () => {
  it("prompts a live listing with no coming day, opens the calendar, and goes once a day is saved", async () => {
    api.calendars.set(ORG.id, calendar({ [FIRST]: "available" }));
    await open(`/#/orgs/${ORG.id}`, /which days you're free/);
    await userEvent.click(screen.getByRole("button", { name: "Mark your days" }));
    await screen.findByRole("grid");
    expect(location.hash).toBe(`#/orgs/${ORG.id}/availability`);
    await userEvent.click(day("16 December 2026"));
    await userEvent.click(save());
    await unsaved("Nothing to save");
    await userEvent.click(tab("Listing"));
    expect(screen.queryByText(/which days you're free/)).toBeNull();
  });

  it.each([
    ["a draft", calendar({}, { listed: "draft" })],
    ["a calendar with a coming day", calendar(MARKED)],
    ["a claim not yet confirmed", calendar({}, { state: "awaiting_confirmation" })],
  ])("does not prompt %s", async (_what, held) => {
    api.calendars.set(ORG.id, held);
    await open(`/#/orgs/${ORG.id}`, /Save listing/);
    await waitFor(() => expect(api.reads).toBe(1));
    expect(screen.queryByText(/which days you're free/)).toBeNull();
  });

  it("reads the calendar again once a listing is saved", async () => {
    api.listing = LISTING;
    api.calendars.delete(ORG.id);
    await open(`/#/orgs/${ORG.id}`, /Save listing/);
    api.calendars.set(ORG.id, calendar());
    await userEvent.click(screen.getByRole("button", { name: "Save listing" }));
    expect(await screen.findByText(/which days you're free/)).toBeVisible();
  });

  it("shows the way back to the listing when there is none, and tries a failed read again", async () => {
    api.readStatus = 500;
    api.calendars.delete(ORG.id);
    await open(PANE, /couldn't be read/);
    api.readStatus = 200;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/There is no listing yet/);
    await userEvent.click(screen.getByRole("button", { name: "Open the listing" }));
    expect(location.hash).toBe(`#/orgs/${ORG.id}`);
  });
});
