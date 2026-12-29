import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { SCREENSHOT_DIR } from "../../src/config";
import { CIRE_DESKTOP } from "./cire-desktop";
import { expect, type Flow } from "./fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "cire-feedback");
const PHONE = { width: 390, height: 844 } as const;
type Scheme = "light" | "dark";

function computed(target: Locator, property: string): Promise<string> {
  return target.evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop), property);
}

async function shoot(
  page: Page,
  view: string,
  size: { width: number; height: number },
  settle: (scheme: Scheme) => Promise<void>,
): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme });
    await page.mouse.move(0, 0);
    await settle(colorScheme);
    await page.screenshot({
      path: resolve(SHOTS, `${view}-${size.width}-${colorScheme}.png`),
      animations: "disabled",
    });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

async function isPill(target: Locator): Promise<boolean> {
  const [radius, height] = await Promise.all([
    computed(target, "border-top-left-radius"),
    target.evaluate((el) => el.getBoundingClientRect().height),
  ]);
  return height > 0 && Number.parseFloat(radius) >= height / 2;
}

/**
 * The demo sheet, open on a phone with one of its two guests answered: press
 * "Send RSVP", read the error line and the preview note, and shoot them.
 */
export async function landingFeedback(flow: Flow, landing: Page, demo: Locator): Promise<void> {
  const alert = demo.getByRole("alert");
  await flow.step("feedback: send the demo RSVP with a guest unanswered", async () => {
    await landing.setViewportSize(PHONE);
    await demo.getByRole("button", { name: "Send RSVP" }).click();
    await expect(alert).toBeVisible();
  });
  flow.check(
    "feedback: the demo's error line names its words",
    true,
    ((await alert.textContent()) ?? "").startsWith("Error: "),
  );
  flow.check(
    "feedback: the demo's error line leads with a hidden icon",
    1,
    await alert.locator("[aria-hidden='true'] svg").count(),
  );
  flow.check(
    "feedback: the demo's error line draws no border",
    "0px",
    await computed(alert, "border-top-width"),
  );
  flow.check(
    "feedback: the demo's error line draws no fill",
    "rgba(0, 0, 0, 0)",
    await computed(alert, "background-color"),
  );
  const note = demo
    .getByRole("status")
    .filter({ hasText: "Interactive preview" })
    .locator(":scope > div");
  flow.check(
    "feedback: the demo's preview note has a border",
    "1px",
    await computed(note, "border-top-width"),
  );
  flow.check(
    "feedback: the demo's preview note takes the 6px step",
    "6px",
    await computed(note, "border-top-left-radius"),
  );
  flow.check(
    "feedback: the demo's preview note carries no mark",
    0,
    await note.locator("[aria-hidden='true']").count(),
  );
  const uncovered = () =>
    alert.evaluate((el) => {
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit !== null && el.contains(hit);
    });
  flow.check("feedback: the demo's error line is on screen, uncovered", true, await uncovered());
  await flow.step("feedback: shoot the demo's error line and note", () =>
    shoot(landing, "landing-demo-error", PHONE, async () => {
      await expect.poll(uncovered).toBe(true);
    }),
  );
}

/**
 * The invite builder, open on its sections: the Hero card's switch and its
 * "Applies immediately" marker, at a desktop width where the sections are a
 * strip in the view bar, under Content.
 */
export async function builderFeedback(flow: Flow, page: Page): Promise<void> {
  const views = page.getByRole("tablist", { name: "Views" });
  const sections = page.getByRole("tablist", { name: "Invite sections" });
  const panel = page.locator("#invite-hero");
  const visibilitySwitch = panel.getByLabel("Show on the invite");
  const badge = panel.getByText("Applies immediately", { exact: true }).first();
  await flow.step("feedback: open the builder's Hero section", async () => {
    await page.setViewportSize(CIRE_DESKTOP);
    await views.getByRole("tab", { name: "Content" }).click();
    await sections.getByRole("tab", { name: /^Hero/ }).click();
    await expect(visibilitySwitch).toBeVisible();
    await expect(badge).toBeVisible();
  });
  const stateWords = panel.getByText(/^(Shown|Hidden — empty|Hidden — switched off)$/);
  flow.check("feedback: the Hero card's state words appear once", 1, await stateWords.count());
  flow.check(
    "feedback: the Hero card's state words are its live region, an <output>",
    "OUTPUT",
    await stateWords.evaluate((el) => el.tagName),
  );
  flow.check(
    "feedback: the Hero card's live region is visually hidden",
    "1px",
    await computed(stateWords, "width"),
  );
  flow.check("feedback: the instant marker is a pill", true, await isPill(badge));
  flow.check(
    "feedback: the instant marker is outlined",
    "1px",
    await computed(badge, "border-top-width"),
  );
  flow.check(
    "feedback: the instant marker draws no fill",
    "rgba(0, 0, 0, 0)",
    await computed(badge, "background-color"),
  );
  await flow.step("feedback: shoot the instant marker", () =>
    shoot(page, "host-builder-instant-marker", CIRE_DESKTOP, async (scheme) => {
      await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
      await badge.scrollIntoViewIfNeeded();
      await expect(badge).toBeInViewport();
    }),
  );
  await flow.step("feedback: back to the builder's Template view", async () => {
    await views.getByRole("tab", { name: "Template" }).click();
  });
}

/**
 * The invitation, open from "Preview invite" on a phone: read the welcome's
 * preview note and shoot it.
 */
export async function invitePreviewFeedback(flow: Flow, page: Page): Promise<void> {
  const note = page
    .getByRole("status")
    .filter({ hasText: "Preview mode. Every event is shown" })
    .locator(":scope > div");
  flow.check(
    "feedback: the invitation's preview note has a border",
    "1px",
    await computed(note, "border-top-width"),
  );
  flow.check(
    "feedback: the invitation's preview note draws no fill",
    "rgba(0, 0, 0, 0)",
    await computed(note, "background-color"),
  );
  flow.check(
    "feedback: the invitation's preview note carries no mark",
    0,
    await note.locator("[aria-hidden='true']").count(),
  );
  await flow.step("feedback: shoot the invitation's preview note", async () => {
    mkdirSync(SHOTS, { recursive: true });
    await note.scrollIntoViewIfNeeded();
    await note.screenshot({
      path: resolve(SHOTS, "invite-preview-note-390.png"),
      animations: "disabled",
    });
  });
}
