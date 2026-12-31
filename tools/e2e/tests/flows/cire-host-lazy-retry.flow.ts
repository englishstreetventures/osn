import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Page } from "@playwright/test";

import { ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { expect, test } from "../support/fixtures";
import { holdOrganiserSession, writeWedding } from "../support/organiser-session";

const WEDDING = {
  id: "wed_e2e_lazy_retry",
  slug: "lazy-retry-wedding",
  name: "Dropped Connection Wedding",
  ownerHostId: "whost_e2e_lazy_retry_owner",
  tier: "gold",
} as const;
const OVERVIEW = `${ORIGINS.cireHost}/#/w/${WEDDING.id}`;
const SHOTS = resolve(SCREENSHOT_DIR, "cire-host-lazy-retry");
const DESK = { width: 1280, height: 800 } as const;
const PHONE = { width: 360, height: 740 } as const;

async function blockable(page: Page, file: string) {
  let isBlocked = true;
  let asked = 0;
  await page.route(
    (url) => url.origin === ORIGINS.cireHost && url.pathname.endsWith(`/components/${file}`),
    async (route) => {
      asked += 1;
      await (isBlocked ? route.abort("internetdisconnected") : route.continue());
    },
  );
  return {
    asked: () => asked,
    unblock: () => {
      isBlocked = false;
    },
  };
}

async function shoot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({
      path: resolve(SHOTS, `${name}-${colorScheme}.png`),
      animations: "disabled",
    });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

const focused = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return at?.getAttribute("aria-label") ?? at?.textContent?.trim() ?? "nothing";
  });

test("cire-host-lazy-retry", async ({ page, context, flow }) => {
  const FIRST = "This page didn't load.";
  const AGAIN = "This page still didn't load. Check your connection.";
  const alert = page.getByRole("main").getByRole("alert");
  const tryAgain = page.getByRole("button", { name: "Try again" });
  const reload = page.getByRole("button", { name: "Reload the page" });
  const rail = page.getByRole("navigation", { name: "Wedding modules" });
  const mark = () => page.evaluate(() => void Object.assign(window, { stillHere: true }));
  const isSamePage = () => page.evaluate(() => "stillHere" in window);

  const events = await blockable(page, "EventsView.tsx");
  const runSheet = await blockable(page, "RunSheetView.tsx");
  const menu = await blockable(page, "MenuSheet.tsx");

  await flow.step("open a wedding with Events, the run sheet and the menu blocked", async () => {
    await holdOrganiserSession(context, "lazy_retry");
    writeWedding(WEDDING);
    await page.setViewportSize(DESK);
    await page.goto(OVERVIEW);
    await expect(rail.getByRole("button", { name: /^Events/ })).toBeVisible();
    await expect.poll(events.asked).toBeGreaterThan(0);
    await mark();
  });
  flow.check("the early load of Events fails without a word", 0, await alert.count());

  await flow.step("open Events: it says it didn't load, and offers to try again", async () => {
    await rail.getByRole("button", { name: /^Events/ }).click();
    await expect(alert).toHaveText(`Error: ${FIRST}`);
    await expect(tryAgain).toBeVisible();
    await shoot(page, "events-first-1280");
    await page.setViewportSize(PHONE);
    await expect(page.getByRole("navigation", { name: "Main modules" })).toBeVisible();
    await shoot(page, "events-first-360");
    await page.setViewportSize(DESK);
    await expect(rail).toBeVisible();
  });
  flow.check("no reload is offered at the first failure", 0, await reload.count());

  const askedBefore = events.asked();
  await flow.step("try again, still blocked: a reload is offered too", async () => {
    await tryAgain.click();
    await expect(alert).toHaveText(`Error: ${AGAIN}`);
    await expect(reload).toBeVisible();
    await shoot(page, "events-again-1280");
    await page.setViewportSize(PHONE);
    await expect(page.getByRole("navigation", { name: "Main modules" })).toBeVisible();
    await shoot(page, "events-again-360");
    await page.setViewportSize(DESK);
    await expect(rail).toBeVisible();
  });
  flow.check("the retry asked for the file again", 1, events.asked() - askedBefore);

  await flow.step("unblocked, try again from the keyboard: Events is drawn", async () => {
    events.unblock();
    await tryAgain.press("Enter");
    await expect(page.getByText("No events yet").first()).toBeVisible();
    await expect(alert).toHaveCount(0);
  });
  flow.check("focus goes to the page's heading", "Events", await focused(page));
  flow.check("nothing reloaded the page by itself", true, await isSamePage());

  await flow.step("the run sheet: a reload brings back what a retry could not", async () => {
    await rail.getByRole("button", { name: /^Run sheet/ }).click();
    await expect(alert).toHaveText(`Error: ${FIRST}`);
    await tryAgain.click();
    await expect(alert).toHaveText(`Error: ${AGAIN}`);
    runSheet.unblock();
    await reload.click();
    await expect.poll(isSamePage).toBe(false);
    await expect(page.getByText("Nothing is timed for the day yet.")).toBeVisible();
    await expect(alert).toHaveCount(0);
  });

  const more = page.getByRole("button", { name: /open wedding navigation$/ });
  const failed = page.getByRole("dialog", { name: "The menu didn't load" });
  const sheet = page.getByRole("dialog", { name: "Wedding modules" });

  await flow.step("a phone: the menu's early load fails without a word", async () => {
    await page.setViewportSize(PHONE);
    await page.goto(OVERVIEW);
    await expect(more).toBeVisible();
    await expect.poll(menu.asked).toBeGreaterThan(0);
  });
  flow.check("no dialog shows before More is pressed", 0, await page.getByRole("dialog").count());

  await flow.step("More says the menu didn't load", async () => {
    await more.click();
    await expect(failed).toBeVisible();
    await expect(tryAgain).toBeFocused();
    await shoot(page, "menu-first-360");
  });

  const askedAtClose = menu.asked();
  await flow.step("close it, and More asks again", async () => {
    await failed.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(more).toBeFocused();
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await more.click();
    await expect(failed).toBeVisible();
    await expect(failed.getByRole("button", { name: "Reload the page" })).toBeVisible();
    await shoot(page, "menu-again-360");
  });
  flow.check("the second press asked for the file again", 1, menu.asked() - askedAtClose);

  await flow.step("unblocked, try again: the menu opens", async () => {
    menu.unblock();
    await tryAgain.click();
    await expect(sheet).toBeVisible();
    await expect(failed).toHaveCount(0);
    await expect(sheet.locator(":focus")).toHaveCount(1);
    await shoot(page, "menu-loaded-360");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
  flow.check("focus is back on More", "More, open wedding navigation", await focused(page));
});
