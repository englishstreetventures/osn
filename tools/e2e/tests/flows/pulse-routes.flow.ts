import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { ORIGINS, PULSE_SEED, SCREENSHOT_DIR } from "../../src/config";
import { expect, type Flow, test } from "../support/fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "pulse-routes");

interface Route {
  readonly name: string;
  readonly path: string;
  readonly landmarks: (page: Page) => Locator[];
}

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, level: 1, exact: true });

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

  await flow.step("switch the series between its upcoming and past nights", async () => {
    await cold(page, `/series/${PULSE_SEED.series.id}`);
    await expect(heading(page, PULSE_SEED.series.title)).toBeVisible();
    const night = page.locator(`a[href="/events/${PULSE_SEED.event.id}"]`);
    const noUpcoming = page.getByText("No upcoming instances.", { exact: true });
    await expect(noUpcoming).toBeVisible();
    flow.check("series upcoming: no night listed", 0, await night.count());

    await page.getByRole("tab", { name: "Past", exact: true }).click();
    await expect(night).toBeVisible();
    flow.check("series past: the seeded night", 1, await night.count());
    await expect(night).toContainText(PULSE_SEED.event.title);
    flow.check(
      "series past: no empty line",
      0,
      await page.getByText("No past instances.", { exact: true }).count(),
    );
    await shoot(page, "series-past");

    await page.getByRole("tab", { name: "Upcoming", exact: true }).click();
    await expect(noUpcoming).toBeVisible();
    flow.check("series upcoming again: no night listed", 0, await night.count());
  });

  await flow.step("open a series that does not exist", async () => {
    const status = await cold(page, "/series/srs_e2e_missing");
    flow.check("/series/srs_e2e_missing: the server answers", 200, status);
    await expect(page.getByText("Series not found.", { exact: true })).toBeVisible();
    flow.check(
      "/series/srs_e2e_missing: no loading or failure line",
      0,
      await page.getByText(/^(Loading…|Couldn't load this series\.)$/).count(),
    );
    await shoot(page, "series-missing");
  });

  await flow.step("open a path no route matches", async () => {
    const status = await cold(page, "/nope");
    flow.check("/nope: the server answers", 200, status);
    await expect(page.getByRole("button", { name: "Continue with musubi" })).toBeVisible();
    flow.check("/nope: the address stays", `${ORIGINS.pulseWeb}/nope`, page.url());
    flow.check("/nope: no page draws a heading", 0, await page.getByRole("heading").count());
    await shoot(page, "nope");
  });
});
