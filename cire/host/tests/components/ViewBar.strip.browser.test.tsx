import Button from "@cire/ui/button";
import { cleanup, render, screen } from "@tools/solid-testing";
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

import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { eventPayload, guestList } from "../test-support/rsvp-guests";
import { resetViewCaches } from "../test-support/view-caches";

const STEPS = [
  { from: 1400, height: 28, text: 11.52, topBar: 65 },
  { from: 1439, height: 28, text: 11.52, topBar: 65 },
  { from: 1440, height: 32, text: 12.48, topBar: 65 },
  { from: 1839, height: 32, text: 12.48, topBar: 65 },
  { from: 1840, height: 36, text: 13.44, topBar: 69 },
  { from: 2479, height: 36, text: 13.44, topBar: 69 },
  { from: 2480, height: 40, text: 14.4, topBar: 73 },
] as const;

const bar = () => document.querySelector<HTMLElement>("[data-view-bar]")!;
const height = (el: Element) => el.getBoundingClientRect().height;

beforeEach(() =>
  routeFetch(authFetch, {
    rsvps: { events: [eventPayload("evt_ceremony", "Ceremony", guestList(6), 0)] },
  }),
);

afterEach(() => {
  cleanup();
  resetViewCaches();
});

describe("the strips step up with the frame", () => {
  it("draws the tabs, the search and the top bar at each step's height", async () => {
    await page.viewport(2600, 900);
    const shown = renderOrganiserPage({ module: "guests", sub: "rsvps" });
    const frame = shown.container.firstElementChild as HTMLElement;
    const views = await screen.findByRole("tablist", { name: "Views" });
    const search = await screen.findByRole("searchbox");
    await document.fonts.ready;
    for (const step of STEPS) {
      frame.style.width = `${step.from}px`;
      await expect.poll(() => height(views), { message: `tabs at ${step.from}` }).toBe(step.height);
      const tab = views.querySelector("button")!;
      expect(height(tab), `one tab at ${step.from}`).toBeCloseTo(step.height - 6, 1);
      expect(parseFloat(getComputedStyle(tab).fontSize)).toBeCloseTo(step.text, 1);
      expect(height(search), `search at ${step.from}`).toBe(step.height);
      expect(height(document.querySelector("header")!)).toBeCloseTo(step.topBar, 0);
      for (const strip of bar().querySelectorAll("[data-segmented-glass]")) {
        expect(height(strip.parentElement!.parentElement!)).toBe(step.height);
      }
    }
  });

  it("keeps the glass on the chosen tab across a step", async () => {
    await page.viewport(2600, 900);
    const shown = renderOrganiserPage({ module: "guests", sub: "rsvps" });
    const frame = shown.container.firstElementChild as HTMLElement;
    const views = await screen.findByRole("tablist", { name: "Views" });
    const glass = views.querySelector("[data-segmented-glass]")!;
    const chosen = () => views.querySelector("[aria-selected=true]")!.getBoundingClientRect();
    for (const width of [1400, 2480]) {
      frame.style.width = `${width}px`;
      await expect
        .poll(() => {
          const [a, b] = [glass.getBoundingClientRect(), chosen()];
          return Math.max(Math.abs(a.left - b.left), Math.abs(a.width - b.width)) < 1;
        })
        .toBe(true);
    }
  });

  it("leaves a small button outside the bars at 28px", async () => {
    await page.viewport(2600, 900);
    render(() => (
      <div class="@container/frame">
        <div class="chrome-scope">
          <main>
            <Button size="sm">Add a payment</Button>
          </main>
        </div>
      </div>
    ));
    expect(height(screen.getByRole("button", { name: "Add a payment" }))).toBe(28);
  });
});

describe("what stands beside the strips", () => {
  const sizes = [
    { from: 1400, field: 13.12, corner: 14, row: 13.12, icon: 18, air: 8, button: 36 },
    { from: 1440, field: 13.12, corner: 16, row: 13.12, icon: 18, air: 8, button: 36 },
    { from: 1840, field: 14.08, corner: 18, row: 14.08, icon: 19, air: 9, button: 36 },
    { from: 2480, field: 15.04, corner: 20, row: 15.04, icon: 20, air: 10, button: 40 },
  ] as const;

  it("steps the fields, the sidebar's rows and the top bar's buttons, and leaves the badge", async () => {
    await page.viewport(2600, 900);
    const shown = renderOrganiserPage({ module: "guests", sub: "rsvps" });
    const frame = shown.container.firstElementChild as HTMLElement;
    const search = await screen.findByRole("searchbox");
    await document.fonts.ready;
    const px = (el: Element, property: "fontSize" | "borderTopLeftRadius" | "paddingTop") =>
      Number.parseFloat(getComputedStyle(el)[property]);
    for (const step of sizes) {
      frame.style.width = `${step.from}px`;
      await expect
        .poll(() => px(search, "borderTopLeftRadius"), { message: `corner at ${step.from}` })
        .toBeCloseTo(step.corner, 1);
      expect(px(search, "fontSize"), `field at ${step.from}`).toBeCloseTo(step.field, 1);
      const row = document.querySelector("[data-rail] [aria-current=page]")!;
      expect(px(row, "fontSize"), `row at ${step.from}`).toBeCloseTo(step.row, 1);
      expect(px(row, "paddingTop"), `row at ${step.from}`).toBeCloseTo(step.air, 1);
      expect(row.querySelector("svg")!.getBoundingClientRect().width).toBeCloseTo(step.icon, 1);
      const jump = screen.getByRole("button", { name: "Search and jump to" });
      expect(height(jump), `top bar button at ${step.from}`).toBe(step.button);
      const badge = document.querySelector("header [data-badge-tip] *:not(:has(*))")!;
      expect(px(badge, "fontSize"), `badge at ${step.from}`).toBeCloseTo(11.52, 1);
    }
  });

  for (const [width, windowHeight] of [
    [382, 580],
    [594, 368],
  ] as const) {
    it(`keeps room for a focus ring over a stuck bar, ${width} by ${windowHeight}`, async () => {
      await page.viewport(width, windowHeight);
      renderOrganiserPage({ module: "guests", sub: "rsvps" });
      const views = await screen.findByRole("tablist", { name: "Views" });
      await document.fonts.ready;
      const panel = document.querySelector<HTMLElement>('[class*="@container/panel"]')!;
      const atRest = views.getBoundingClientRect().top - panel.getBoundingClientRect().top;
      expect(atRest, "nothing moves at rest").toBeCloseTo(0, 0);
      panel.style.minHeight = "3000px";
      window.scrollTo(0, 400);
      await expect.poll(() => window.scrollY).toBe(400);
      const over = Math.max(0, document.querySelector("header")!.getBoundingClientRect().bottom);
      const air = views.getBoundingClientRect().top - over;
      expect(air).toBeGreaterThanOrEqual(4);
      expect(air).toBeLessThan(8);
      window.scrollTo(0, 0);
    });
  }
});
