import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Page } from "@playwright/test";

import { ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { expect, type Flow } from "./fixtures";
import { menuSeparator } from "./menu-separator";
import { type HeldFrame, holdOverlay } from "./overlay-frames";

const SHOTS = resolve(SCREENSHOT_DIR, "pulse-menus");
const SIZES = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
] as const;
const SCHEMES = ["light", "dark"] as const;
const CONTRACT_SCALE_ENTER = 0.96;
const MODAL_SCALE_ENTER = 0.98;
const MODAL_RISE_ENTER = 24;
const PULSE_ROW_CORNER = "6px";

/** The avatar trigger, the last menu trigger in the page's header. */
export const trigger = (page: Page) => page.locator('header button[aria-haspopup="true"]').last();

async function dark(page: Page, on: boolean): Promise<void> {
  await page.evaluate((value) => document.documentElement.classList.toggle("dark", value), on);
}

function zooms(flow: Flow, what: string, frame: HeldFrame): void {
  flow.check(`${what}: scaled as it opens`, false, frame.identity);
  flow.check(`${what}: grows from 96%`, CONTRACT_SCALE_ENTER, frame.scale);
}

async function avatarMenu(flow: Flow, page: Page, where: string, what: string): Promise<void> {
  for (const size of SIZES) {
    for (const scheme of SCHEMES) {
      const at = `${what} at ${size.width} (${scheme})`;
      await page.setViewportSize(size);
      await dark(page, scheme === "dark");
      const menu = page.getByRole("menu");
      const rule = menu.getByRole("separator").first();
      const opened = await holdOverlay(page, '[role="menu"]', "ui-enter", 0);
      await flow.step(`pulse menus: open the ${at}`, async () => {
        await expect(trigger(page)).toBeVisible();
        await trigger(page).click();
        await expect(rule).toBeVisible();
      });
      zooms(flow, at, await opened());
      await menuSeparator(flow, `${at} separator`, rule);
      if (size === SIZES[0] && scheme === "light") {
        flow.check(
          `${what}: a row keeps pulse's small corner`,
          PULSE_ROW_CORNER,
          await menu
            .getByRole("menuitem")
            .first()
            .evaluate((el) => getComputedStyle(el).borderTopLeftRadius),
        );
      }
      await flow.step(`pulse menus: shoot and close the ${at}`, async () => {
        await menu.screenshot({
          path: resolve(SHOTS, `${where}-${size.width}-${scheme}.png`),
          animations: "disabled",
        });
        await page.keyboard.press("Escape");
        await expect(menu).toHaveCount(0);
      });
    }
  }
}

export async function pulseMenus(flow: Flow, page: Page): Promise<void> {
  const viewport = page.viewportSize();
  mkdirSync(SHOTS, { recursive: true });
  try {
    await flow.step("pulse menus: on /", async () => {
      await expect(page).toHaveURL(`${ORIGINS.pulseWeb}/`);
      await expect(trigger(page)).toBeVisible();
    });
    await avatarMenu(flow, page, "explore", "ExploreNav menu");

    await page.setViewportSize(SIZES[1]);
    await dark(page, false);
    const filters = page.getByRole("dialog", { name: "More filters" });
    const opened = await holdOverlay(page, "dialog", "modal-in", 0);
    await flow.step("pulse menus: open More filters", async () => {
      await page.getByRole("button", { name: "More filters" }).click();
      await expect(filters).toBeVisible();
    });
    const rising = await opened();
    const what = "More filters dialog at 1440 (light)";
    flow.check(`${what}: grows from 98%`, MODAL_SCALE_ENTER, rising.scale);
    flow.check(`${what}: rises 24px as it opens`, MODAL_RISE_ENTER, rising.rise);
    const leaving = await holdOverlay(page, "dialog", "modal-out", 0.5);
    await flow.step("pulse menus: close More filters on Escape", async () => {
      await page.keyboard.press("Escape");
      await expect(filters).toHaveCount(0);
    });
    const left = await leaving();
    flow.check(`${what}: Escape plays the exit`, false, left.identity);
    flow.check(`${what}: half faded halfway out`, true, left.opacity > 0 && left.opacity < 1);

    await flow.step("pulse menus: open /settings", async () => {
      await page.goto(`${ORIGINS.pulseWeb}/settings`);
      await expect(trigger(page)).toBeVisible();
    });
    await avatarMenu(flow, page, "header", "Header menu");
  } finally {
    await dark(page, false);
    if (viewport) await page.setViewportSize(viewport);
  }
  await flow.step("pulse menus: back to /", async () => {
    await page.goto(`${ORIGINS.pulseWeb}/`);
    await expect(page.getByRole("button", { name: "Host", exact: true })).toBeVisible();
  });
}
