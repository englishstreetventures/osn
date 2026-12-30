import { contrastRatio, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/vendors-store", () => ({
  ensureVendors: vi.fn(() => Promise.resolve(true)),
  invalidateVendors: vi.fn(),
  upsertCachedVendor: vi.fn(),
}));

import DirectoryBrowseView from "../../src/components/DirectoryBrowseView";
import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { over } from "../test-support/painted";
import { calendar, json, LISTING, listings } from "../test-support/vendor-days";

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

describe("a vendor's days in the directory", () => {
  const VIEWPORTS = [
    { name: "390", width: 390, height: 844 },
    { name: "1280", width: 1280, height: 900 },
  ] as const;
  const THEMES = ["light", "dark"] as const;
  const shot = (name: string) => `../../../../e2e-artifacts/cire-availability/host/${name}.png`;

  let answer: () => Response | Promise<Response>;
  let contact: () => Response | Promise<Response>;
  let rows: unknown[];

  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(isoToEpochMilliseconds("2026-12-08T09:00:00Z"));
  });
  afterAll(() => vi.useRealTimers());
  beforeEach(() => {
    const root = document.documentElement;
    root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
    root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
    rows = listings();
    answer = () => json({ availability: calendar() });
    contact = () => json({ contact: { email: "a@x.com", phone: null } });
    authFetch.mockImplementation(async (url: string) => {
      const { pathname } = new URL(url, location.href);
      if (pathname.endsWith("/availability")) return answer();
      if (pathname.endsWith("/contact")) return contact();
      return json({ listings: rows, total: rows.length });
    });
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
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    );
  const openDialog = () => document.querySelector("dialog[open]")!;

  function ground(element: Element): string {
    const layers: string[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      layers.unshift(getComputedStyle(node).backgroundColor);
      if (node.tagName === "DIALOG") break;
    }
    const root = over(getComputedStyle(document.documentElement).getPropertyValue("--bg"), "white");
    return layers.reduce((under, layer) => over(layer, under), root);
  }
  function inkRatio(element: Element): number {
    const under = ground(element);
    return contrastRatio(over(getComputedStyle(element).color, under), under) ?? 0;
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
        const panel = openDialog();
        for (const cell of grid.querySelectorAll("[data-event]")) {
          const edge = getComputedStyle(cell).borderTopColor;
          expect(contrastRatio(edge, ground(panel))).toBeGreaterThanOrEqual(WCAG_UI_MIN);
        }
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

  it("keeps a long email inside its own column beside the calendar", async () => {
    await page.viewport(768, 1024);
    const email = `${"weddings".repeat(6)}@example.com`;
    contact = () => json({ contact: { email, phone: null } });
    rows = [{ ...LISTING, availability: [] }];
    const dialog = await openListing();
    await dialog.findByRole("grid");
    await dialog.findByText(email);
    const words = document.createRange();
    words.selectNodeContents(dialog.getByText(email));
    const days = dialog.getByRole("group", { name: "Acme Venue's days" });
    const details = dialog.getByText(email).parentElement!.getBoundingClientRect();
    expect(details.right).toBeLessThan(days.getBoundingClientRect().left);
    expect(words.getBoundingClientRect().right).toBeLessThanOrEqual(details.right);
    await settle();
    await page.screenshot({ path: shot("listing-768-long-email") });
  });

  it.each([
    ["both", { email: "hello@acme.example", phone: "02 5550 0101" }],
    ["one", { email: "hello@acme.example", phone: null }],
    ["neither", { email: null, phone: null }],
    ["a failure", null],
  ] as const)("moves nothing when its contact details land, with %s", async (_label, details) => {
    await page.viewport(390, 844);
    let land: (res: Response) => void = () => {};
    contact = () => new Promise((resolve) => (land = resolve));
    const dialog = await openListing();
    await dialog.findByRole("grid");
    await dialog.findByText("Loading contact details…");
    await settle();
    const places = () => {
      const { top, height } = openDialog().getBoundingClientRect();
      const days = dialog.getByRole("group", { name: "Acme Venue's days" });
      return [top, height, days.getBoundingClientRect().top].map(Math.round);
    };
    const held = places();
    land(details ? json({ contact: details }) : json({ error: "x" }, 500));
    await waitFor(() => expect(dialog.queryByText("Loading contact details…")).toBeNull());
    await settle();
    expect(places()).toEqual(held);
  });

  it("stays still when its calendar arrives, and closes in steps on a line in its place", async () => {
    await page.viewport(1280, 900);
    const top = () => openDialog().getBoundingClientRect().top;
    let send: (res: Response) => void = () => {};
    answer = () => new Promise((resolve) => (send = resolve));
    rows = [{ ...LISTING, availability: [] }];
    const dialog = await openListing();
    await dialog.findByText("Loading calendar…");
    await settle();
    const held = top();
    send(json({ availability: calendar(undefined, []) }));
    await dialog.findByRole("grid");
    await settle();
    expect(Math.abs(top() - held)).toBeLessThan(1);

    cleanup();
    __resetDirectoryCache();
    const again = await openListing();
    await again.findByText("Loading calendar…");
    await settle();
    const box = again.getByText("Loading calendar…").closest<HTMLElement>(".scroll-m-4")!;
    const open = box.getBoundingClientRect().height;
    let steps: number[] = [];
    box.addEventListener("transitionrun", (event) => {
      if (event.target !== box || event.propertyName !== "height") return;
      const closing = box
        .getAnimations()
        .find((a) => a instanceof CSSTransition && a.transitionProperty === "height")!;
      const length = Number(closing.effect!.getComputedTiming().duration);
      steps = [0, 0.25, 0.5, 0.75].map((part) => {
        closing.currentTime = part * length;
        return Math.round(box.getBoundingClientRect().height);
      });
    });
    send(json({ availability: calendar([], []) }));
    await again.findByText(/hasn't marked any days yet/);
    await waitFor(() => expect(steps).toHaveLength(4));
    await waitFor(() => expect(box.getAttribute("style")).toBeFalsy());
    const closed = Math.round(box.getBoundingClientRect().height);
    expect(steps[0]).toBe(Math.round(open));
    expect([...new Set([...steps, closed])].toSorted((x, y) => y - x)).toEqual([...steps, closed]);
  });

  it("turns the calendar to an event's month from its line, and brings it into view", async () => {
    await page.viewport(390, 540);
    const dialog = await openListing();
    await dialog.findByRole("grid", { name: "February 2027" });
    const line = dialog.getByRole("button", { name: /^Farewell brunch/ });
    line.scrollIntoView({ block: "start" });
    const below = () =>
      dialog.getByRole("grid").getBoundingClientRect().bottom -
      openDialog().getBoundingClientRect().bottom;
    expect(below()).toBeGreaterThan(0);
    await userEvent.click(line);
    await dialog.findByRole("grid", { name: "March 2027" });
    await waitFor(() => expect(below()).toBeLessThanOrEqual(0));
  });
});
