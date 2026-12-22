import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/vendors-store", () => ({
  invalidateVendors: vi.fn(),
  upsertCachedVendor: vi.fn(),
}));

import DirectoryBrowseView from "../../src/components/DirectoryBrowseView";
import { __resetDirectoryCache } from "../../src/lib/directory-store";

const LISTING = {
  id: "LA",
  name: "Acme Venue",
  description: "garden venue",
  categories: ["venue"],
  locationText: "Sydney",
  priceBand: "$$",
  priceMinMinor: null,
  priceMaxMinor: null,
  website: null,
  instagram: null,
  email: "a@x.com",
  phone: null,
  inWedding: false,
};

afterEach(() => {
  cleanup();
  __resetDirectoryCache();
  authFetch.mockReset();
});

describe("the vendor directory, painted", () => {
  it("draws no closed listing dialog over its filters", async () => {
    await page.viewport(1280, 800);
    authFetch.mockResolvedValue(
      new Response(JSON.stringify({ listings: [LISTING], total: 1 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    render(() => <DirectoryBrowseView weddingId="w1" canEdit={true} />);
    await screen.findByText("Acme Venue");
    const closed = [...document.querySelectorAll("dialog")].filter((d) => !d.open);
    expect(closed.length).toBeGreaterThan(0);
    expect(closed.map((d) => getComputedStyle(d).display)).toEqual(closed.map(() => "none"));
    for (const name of ["Category", "Keyword", "Location"]) {
      const label = screen.getByText(name, { selector: "label" });
      const r = label.getBoundingClientRect();
      expect(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)).toBe(label);
    }
  });
});

const EVENTS = [
  { eventId: "ev_mehndi", eventName: "Mehndi", day: "2027-02-12" },
  { eventId: "ev_ceremony", eventName: "Ceremony", day: "2027-02-14" },
  { eventId: "ev_reception", eventName: "Reception with everyone we know", day: "2027-02-14" },
  { eventId: "ev_brunch", eventName: "Farewell brunch", day: "2027-03-06" },
  { eventId: "ev_party", eventName: "Sydney party", day: "2027-04-10" },
];
const DAYS = [
  { date: "2027-02-06", status: "available" },
  { date: "2027-02-12", status: "tentative" },
  { date: "2027-02-13", status: "available" },
  { date: "2027-02-14", status: "unavailable" },
  { date: "2027-02-20", status: "unavailable" },
  { date: "2027-02-21", status: "available" },
  { date: "2027-03-06", status: "available" },
];
const answersFor = (days: typeof DAYS) =>
  EVENTS.flatMap((event) => {
    const status = days.find((held) => held.date === event.day)?.status;
    return status ? [{ ...event, status }] : [];
  });
const calendar = (days = DAYS, events = EVENTS) => ({
  first: "2026-12-07",
  last: "2029-12-08",
  days,
  events,
});
const listings = (days = DAYS) => [
  { ...LISTING, availability: answersFor(days) },
  { ...LISTING, id: "LB", name: "Quiet Quartet", categories: ["music"], availability: [] },
];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("a vendor's days in the directory", () => {
  const VIEWPORTS = [
    { name: "390", width: 390, height: 844 },
    { name: "1280", width: 1280, height: 900 },
  ] as const;
  const THEMES = ["light", "dark"] as const;
  const shot = (name: string) => `../../../../e2e-artifacts/cire-availability/host/${name}.png`;

  let answer: () => Response | Promise<Response>;
  let rows: unknown[];

  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(Date.parse("2026-12-08T09:00:00Z"));
  });
  afterAll(() => vi.useRealTimers());
  beforeEach(() => {
    const root = document.documentElement;
    root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
    root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
    rows = listings();
    answer = () => json({ availability: calendar() });
    authFetch.mockImplementation(async (url: string) =>
      new URL(url, location.href).pathname.endsWith("/availability")
        ? answer()
        : json({ listings: rows, total: rows.length }),
    );
  });
  afterEach(() => {
    delete document.documentElement.dataset.theme;
    document.documentElement.removeAttribute("style");
  });

  const browse = async () => {
    render(() => (
      <main class="page-frame py-8">
        <DirectoryBrowseView weddingId="w1" canEdit={true} />
      </main>
    ));
    return (await screen.findByText("Acme Venue")).closest("li")!;
  };
  const openListing = async () => {
    const card = await browse();
    await userEvent.click(within(card).getByRole("button", { name: "View" }));
    return within(await screen.findByRole("dialog", { name: "Acme Venue" }));
  };
  const settle = () =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));

  function composite(layers: readonly string[]): string {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    for (const layer of layers) {
      ctx.fillStyle = layer;
      ctx.fillRect(0, 0, 1, 1);
    }
    const [red, green, blue] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgb(${red}, ${green}, ${blue})`;
  }
  function inkRatio(element: Element): number {
    const under = [getComputedStyle(document.documentElement).getPropertyValue("--bg")];
    const layers: string[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      layers.unshift(getComputedStyle(node).backgroundColor);
      if (node.tagName === "DIALOG") break;
    }
    under.push(...layers);
    const ink = composite([...under, getComputedStyle(element).color]);
    return contrastRatio(ink, composite(under)) ?? 0;
  }

  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      const name = `${viewport.name}-${theme}`;

      it(`names each marked event on the card, ${name}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        const card = await browse();
        const lines = within(within(card).getByRole("list", { name: "Your events" }))
          .getAllByRole("listitem")
          .map((line) => line.textContent);
        expect(lines).toEqual([
          "MehndiFri, 12 Feb 2027Tentative",
          "CeremonySun, 14 Feb 2027Unavailable",
          "Reception with everyone we knowSun, 14 Feb 2027Unavailable",
          "and 1 more",
        ]);
        const quiet = screen.getByText("Quiet Quartet").closest("li")!;
        expect(within(quiet).queryByRole("list", { name: "Your events" })).toBeNull();
        for (const word of card.querySelectorAll("[data-status-label]")) {
          expect(inkRatio(word)).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
        }
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(viewport.width);
        await page.screenshot({ path: shot(`cards-${name}`) });
      });

      it(`opens a listing on its calendar, ${name}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        const dialog = await openListing();
        const grid = await dialog.findByRole("grid", { name: "February 2027" });
        expect(
          within(grid).getByRole("gridcell", { name: /14 February 2027/ }),
        ).toHaveAccessibleName(/Unavailable, your Ceremony and Reception with everyone we know$/);
        await settle();
        for (const cell of [
          ...within(grid).getAllByRole("gridcell"),
          ...document.querySelectorAll("dialog [data-status-label]"),
        ]) {
          expect(inkRatio(cell)).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
        }
        const panel = document.querySelector("dialog[open]")!;
        expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
        await page.screenshot({ path: shot(`listing-${name}`) });
        if (viewport.name === "390") {
          grid.scrollIntoView({ block: "center" });
          await page.screenshot({ path: shot(`listing-calendar-${name}`) });
        }
      });

      it(`says when a vendor has marked nothing, ${name}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.dataset.theme = theme;
        rows = listings([]);
        answer = () => json({ availability: calendar([]) });
        const dialog = await openListing();
        expect(await dialog.findByText("Acme Venue hasn't marked any days yet.")).toBeVisible();
        expect(dialog.queryByRole("grid")).toBeNull();
        await settle();
        await page.screenshot({ path: shot(`listing-unmarked-${name}`) });
      });
    }
  }

  it("opens on the first coming event's month, marked or not", async () => {
    const [, , , , party] = EVENTS;
    answer = () => json({ availability: calendar(DAYS, [party!]) });
    const dialog = await openListing();
    expect(await dialog.findByRole("grid", { name: "April 2027" })).toBeVisible();
    expect(dialog.getByRole("gridcell", { name: /^Saturday,? 10 April/ })).toHaveAccessibleName(
      /not marked, your Sydney party$/,
    );
  });

  it("opens on this month with no event to come", async () => {
    answer = () => json({ availability: calendar(DAYS, []) });
    const dialog = await openListing();
    expect(await dialog.findByRole("grid", { name: "December 2026" })).toBeVisible();
  });

  it("turns the calendar to an event's month from its line, and marks nothing on a press", async () => {
    await page.viewport(390, 844);
    const dialog = await openListing();
    await dialog.findByRole("grid", { name: "February 2027" });
    await userEvent.click(dialog.getByRole("button", { name: /^Farewell brunch/ }));
    const grid = await dialog.findByRole("grid", { name: "March 2027" });
    await waitFor(() => {
      const box = grid.getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(innerHeight);
    });
    const day = within(grid).getByRole("gridcell", { name: /^Saturday,? 6 March 2027/ });
    const before = day.getAttribute("aria-label");
    await userEvent.click(day);
    expect(day.getAttribute("aria-label")).toBe(before);
  });

  it("says a calendar didn't load, and reads it again on request", async () => {
    answer = () => json({ error: "x" }, 500);
    const dialog = await openListing();
    expect(await dialog.findByText(/calendar didn't load/)).toBeVisible();
    answer = () => json({ availability: calendar() });
    await userEvent.click(dialog.getByRole("button", { name: "Try again" }));
    expect(await dialog.findByRole("grid", { name: "February 2027" })).toBeVisible();
  });

  it("draws nothing of a calendar before the API sends one", async () => {
    rows = [LISTING];
    const dialog = await openListing();
    expect(dialog.queryByRole("heading", { name: "Availability" })).toBeNull();
    expect(authFetch.mock.calls.map(([url]) => String(url))).toHaveLength(1);
  });
});
