import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { expect } from "./fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "cire-rsvp-questions");
const PHONE = { width: 390, height: 844 } as const;
const DESKTOP = { width: 1280, height: 900 } as const;

/** One guest's answers on the open form, or the household's, under their own heading. */
export function answersFor(sheet: Locator, heading: string): Locator {
  return sheet.getByRole("group", { name: heading });
}

/** The choices under one question, by the couple's words. */
export function choicesFor(group: Locator, prompt: string): Locator {
  return group.getByRole("radiogroup", { name: prompt, exact: true });
}

/** The form's one consent box, whichever people it speaks for. */
export function consentBox(sheet: Locator): Locator {
  return sheet.getByRole("checkbox", { name: /^I (agree|confirm)/ });
}

/** The words beside a box, as a guest reads them. */
export function wordsBeside(box: Locator): Promise<string> {
  return box.evaluate((el) => (el.closest("label")?.textContent ?? "").replace(/\s+/g, " ").trim());
}

/** The choice a question holds, or `none`. */
export async function chosenIn(choices: Locator): Promise<string> {
  const chosen = choices.getByRole("radio", { checked: true });
  return (await chosen.count()) === 0 ? "none" : wordsBeside(chosen);
}

/**
 * Waits for the page to say that `event`'s RSVP saved, in its own hidden line:
 * the toast's text starts with its tone, so the match leaves it out. The words
 * go in once the sheet has closed and stay until a sheet opens, so a poll cannot
 * miss them. The button's "Saved" is up for as little as 300ms, which a poll can
 * miss.
 */
export async function rsvpSaid(page: Page, event: string): Promise<void> {
  const words = new RegExp(`^Your RSVP for ${event} has been saved\\.$`);
  await expect(page.getByRole("status").filter({ hasText: words })).toHaveCount(1);
}

/** Opens `event`'s RSVP form from its card. */
export async function openRsvpForm(page: Page, event: string): Promise<Locator> {
  await page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: event, exact: true }) })
    .getByRole("button", { name: /^(Respond|RSVP given)$/ })
    .click();
  const sheet = page.getByRole("dialog");
  await expect(
    sheet.getByRole("heading", { name: new RegExp(`^Respond,\\s*${event}$`) }),
  ).toBeVisible();
  return sheet;
}

/** Presses Save and waits for the form to close, returning the save's status. */
export async function saveRsvpForm(page: Page, sheet: Locator): Promise<number> {
  const response = page.waitForResponse(
    (r) => r.url() === `${ORIGINS.cireApi}/api/rsvp` && r.request().method() === "POST",
  );
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  const status = (await response).status();
  await expect(sheet).toBeHidden();
  return status;
}

/** Shoots the open form on a phone and on a desk, with `target` in the middle of it once
 *  it has stopped moving. */
export async function shootRsvpForm(page: Page, view: string, target: Locator): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  const before = page.viewportSize();
  await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
  for (const size of [PHONE, DESKTOP]) {
    await page.setViewportSize(size);
    await page.mouse.move(0, 0);
    await target.scrollIntoViewIfNeeded();
    await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(target).toBeInViewport();
    await page.screenshot({
      path: resolve(SHOTS, `${view}-${size.width}.png`),
      animations: "disabled",
    });
  }
  if (before) await page.setViewportSize(before);
}
