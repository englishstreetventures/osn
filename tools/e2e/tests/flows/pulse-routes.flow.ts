/**
 * Pulse: each of the ten pages under `pulse/web/src/routes/`, loaded cold by
 * a visitor who is not signed in, and one path that names no page.
 *
 * Each page is read by its own landmark: the heading or the field the route
 * itself draws, not the shell around it. The event, series and venue pages
 * open the rows `seedPulse` writes (`PULSE_SEED`), so a route that lost its
 * params shows "not found" and fails rather than passing as a page that read
 * nothing. Each step checks the address is still the one it asked for, so a
 * redirect fails it too, and shoots the page into `pulse-routes/`.
 *
 * `/welcome` keeps a signed-out visitor where they are and asks them to sign
 * in; it does not send them home. A path no route matches gets the app's
 * shell: the dev server answers 200 with the same document, and the router
 * draws the header and nothing under it.
 *
 * The flow signs nobody in: the suite's sign-in budgets are spent
 * (`tests/flows.test.ts`). It runs after `pulse-event-rsvp`, whose upcoming
 * events are still in the feed, so `/` checks that discovery answered, not
 * what it lists.
 */

import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { ORIGINS, PULSE_SEED, SCREENSHOT_DIR } from "../../src/config";
import { expect, type Flow, test } from "../support/fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "pulse-routes");

interface Route {
  /** The screenshot's file name. */
  readonly name: string;
  readonly path: string;
  /** What only this page draws, each visible once the page has loaded. */
  readonly landmarks: (page: Page) => Locator[];
}

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, level: 1, exact: true });

/** The ten pages, in the order of their files under `src/routes/`. */
const ROUTES: readonly Route[] = [
  {
    name: "calendar",
    path: "/calendar",
    landmarks: (page) => [
      heading(page, "What's coming up"),
      page.getByText("Sign in to see the events you're going to.", { exact: true }),
    ],
  },
  {
    name: "close-friends",
    path: "/close-friends",
    landmarks: (page) => [
      heading(page, "Close friends"),
      page.getByText("Sign in to manage close friends.", { exact: true }),
    ],
  },
  {
    name: "event",
    path: `/events/${PULSE_SEED.event.id}`,
    landmarks: (page) => [heading(page, PULSE_SEED.event.title)],
  },
  {
    name: "explore",
    path: "/",
    landmarks: (page) => [page.getByRole("textbox", { name: "Search events, people, venues" })],
  },
  {
    name: "privacy",
    path: "/privacy",
    landmarks: (page) => [heading(page, "Privacy Notice")],
  },
  {
    name: "series",
    path: `/series/${PULSE_SEED.series.id}`,
    landmarks: (page) => [heading(page, PULSE_SEED.series.title)],
  },
  {
    name: "settings",
    path: "/settings",
    landmarks: (page) => [
      heading(page, "Pulse settings"),
      page.getByText("Sign in to change your settings.", { exact: true }),
    ],
  },
  {
    name: "terms",
    path: "/terms",
    landmarks: (page) => [heading(page, "Terms of Service")],
  },
  {
    name: "venue",
    path: `/venues/${PULSE_SEED.venue.orgHandle}/${PULSE_SEED.venue.handle}`,
    landmarks: (page) => [heading(page, PULSE_SEED.venue.name)],
  },
  {
    name: "welcome",
    path: "/welcome",
    landmarks: (page) => [
      heading(page, "Sign in to continue"),
      page.getByText("You need an OSN account to set up Pulse.", { exact: true }),
    ],
  },
];

/** Loads `path` in a fresh document and returns the status the server answered with. */
async function cold(page: Page, path: string): Promise<number> {
  const response = await page.goto(`${ORIGINS.pulseWeb}${path}`);
  return response?.status() ?? 0;
}

async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), animations: "disabled" });
}

async function openRoute(flow: Flow, page: Page, route: Route): Promise<void> {
  const status = await cold(page, route.path);
  flow.check(`${route.path}: the server answers`, 200, status);
  for (const landmark of route.landmarks(page)) await expect(landmark).toBeVisible();
  if (route.name === "explore") {
    // Discovery has answered once its loading line goes, and answered well
    // when no error line takes its place.
    await expect(page.getByText("Loading events…", { exact: true })).toBeHidden();
    flow.check(
      "/: discovery answered",
      0,
      await page.getByText("Failed to load events.", { exact: true }).count(),
    );
  }
  flow.check(`${route.path}: the address stays`, `${ORIGINS.pulseWeb}${route.path}`, page.url());
  await shoot(page, route.name);
}

test("pulse-routes", async ({ page, flow }) => {
  for (const route of ROUTES) {
    await flow.step(`open ${route.path} signed out`, () => openRoute(flow, page, route));
  }

  await flow.step("open a path no route matches", async () => {
    const status = await cold(page, "/nope");
    flow.check("/nope: the server answers", 200, status);
    // The header is the shell's, drawn on every path but `/` and `/welcome`.
    await expect(page.getByRole("button", { name: "Continue with musubi" })).toBeVisible();
    flow.check("/nope: the address stays", `${ORIGINS.pulseWeb}/nope`, page.url());
    flow.check("/nope: no page draws a heading", 0, await page.getByRole("heading").count());
    await shoot(page, "nope");
  });
});
