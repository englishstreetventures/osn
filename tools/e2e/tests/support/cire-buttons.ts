import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { CIRE_EVENT_EDIT, SCREENSHOT_DIR } from "../../src/config";
import { expect, type Flow } from "./fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "cire-buttons");
const PHONE = { width: 390, height: 844 } as const;
const DESKTOP = { width: 1440, height: 900 } as const;
const NARROW = { width: 320, height: 568 } as const;
const CLEAR = "rgba(0, 0, 0, 0)";
const HOST_ENTERED = "Recorded by a host (phone/paper RSVP)";

function painted(target: Locator) {
  return target.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => undefined)));
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const layers = style.boxShadow === "none" ? [] : style.boxShadow.split(/,(?![^(]*\))/);
    const ring = layers.map((l) => l.trim()).find((l) => !l.startsWith("rgba(0, 0, 0, 0)"));
    const spread = ring?.match(/-?\d+(\.\d+)?px/g)?.at(-1);
    return {
      size: `${Math.round(box.width)}x${Math.round(box.height)}`,
      height: box.height,
      fill: style.backgroundColor,
      edge: style.borderTopColor,
      radius: Number.parseFloat(style.borderTopLeftRadius),
      ring: spread ? Number.parseFloat(spread) : 0,
      underline: style.textDecorationLine,
    };
  });
}

const TEXT_MIN = 4.5;

/**
 * The contrast of `target`'s words against what is painted under them, once
 * its transitions have finished: every background from the document down to
 * its own, translucent ones included, laid on a 1px canvas, then its ink laid
 * over that, and the WCAG 2 ratio of the two.
 */
export function inkRatio(target: Locator): Promise<number> {
  return target.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => undefined)));
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    const paint = (layers: readonly string[]) => {
      for (const layer of layers) {
        ctx.fillStyle = layer;
        ctx.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!] as const;
    };
    const layers: string[] = [];
    for (let node: Element | null = el; node; node = node.parentElement) {
      layers.unshift(getComputedStyle(node).backgroundColor);
    }
    const ground = paint(["#fff", ...layers]);
    const ink = paint([`rgb(${ground.join(",")})`, getComputedStyle(el).color]);
    const luminance = (rgb: readonly number[]) => {
      const [r, g, b] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const [hi, lo] = [luminance(ground), luminance(ink)].toSorted((a, b) => b - a);
    return (hi! + 0.05) / (lo! + 0.05);
  });
}

async function shoot(
  page: Page,
  view: string,
  size: { width: number; height: number },
  settle: () => Promise<void>,
): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme });
    await page.mouse.move(0, 0);
    await settle();
    await page.screenshot({
      path: resolve(SHOTS, `${view}-${size.width}-${colorScheme}.png`),
      animations: "disabled",
    });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/**
 * The RSVP table's reply key, at a desktop width: the bar's 28px icon button,
 * a circle on the portals' pill ground in a hairline, which stands on the
 * raised surface in its hairline while the popover it opens is showing, the
 * pointer still on it. Leaves it closed.
 */
export async function replyKey(flow: Flow, page: Page): Promise<void> {
  const key = page.getByRole("button", { name: "What the reply icons mean" });
  await page.setViewportSize(DESKTOP);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  const shut = await painted(key);
  flow.check("buttons: the reply key's box", "28x28", shut.size);
  flow.check(
    "buttons: the reply key is a grounded circle",
    true,
    shut.fill !== CLEAR && shut.radius >= 14,
  );
  await flow.step("buttons: open the reply key", async () => {
    await key.click();
    await expect(key).toHaveAttribute("aria-expanded", "true");
  });
  const [raised, hairline] = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = "var(--surface-raised)";
    probe.style.borderTopColor = "var(--border)";
    document.body.append(probe);
    const style = getComputedStyle(probe);
    const colors = [style.backgroundColor, style.borderTopColor];
    probe.remove();
    return colors;
  });
  const open = await painted(key);
  flow.check("buttons: the open reply key stands on the raised surface", raised, open.fill);
  flow.check("buttons: the open reply key keeps its hairline", hairline, open.edge);
  await flow.step("buttons: shoot the reply key open", () =>
    shoot(page, "host-reply-key-open", DESKTOP, async () => {
      await expect(key).toHaveAttribute("aria-expanded", "true");
    }),
  );
  await flow.step("buttons: close the reply key", async () => {
    await page.keyboard.press("Escape");
    await expect(key).toHaveAttribute("aria-expanded", "false");
  });
}

/**
 * The RSVP table's Host-entered badge, in the row of a guest whose reply the
 * host has just recorded, reached by Tab from the control before it. The save
 * is over once focus is back on that guest's reply button. The badge takes the
 * focus, shows its explanation at once in a tooltip, and has the same words as
 * its description. Escape closes the tooltip and leaves the focus on the badge.
 * Shot open, at a desktop width.
 */
export async function badgeTip(flow: Flow, page: Page): Promise<void> {
  await page.setViewportSize(DESKTOP);
  await page.emulateMedia({ colorScheme: "light" });
  const reply = await flow.step(
    "buttons: record a reply, which marks its guest Host-entered",
    async () => {
      const event = page.getByRole("tab", { name: new RegExp(`^${CIRE_EVENT_EDIT.seeded[0]}, `) });
      await event.click();
      await expect(event).toHaveAttribute("aria-selected", "true");
      const record = page.getByRole("button", { name: /^Record reply for / }).first();
      const label = (await record.getAttribute("aria-label"))!;
      await record.click();
      await page.getByLabel("Status").selectOption("attending");
      await page.getByRole("button", { name: "Save reply" }).click();
      const edit = page.getByRole("button", {
        name: label.replace(/^Record/, "Edit"),
        exact: true,
      });
      await expect(edit).toBeFocused();
      await expect(page.getByRole("button", { name: "Save reply" })).toHaveCount(0);
      return edit;
    },
  );
  const badge = page
    .locator("tbody tr")
    .filter({ has: reply })
    .locator("[data-meta] button")
    .first();
  await expect(badge).toBeVisible();
  await flow.step("buttons: Tab onto the recorded guest's RSVP badge", async () => {
    await badge.evaluate((el) => {
      const tabbable = [
        ...document.querySelectorAll<HTMLElement>(
          "a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]",
        ),
      ].filter((node) => node.tabIndex >= 0 && node.checkVisibility());
      tabbable[tabbable.indexOf(el as HTMLElement) - 1]?.focus();
    });
    await page.keyboard.press("Tab");
    await expect(badge).toBeFocused();
  });
  const tip = page.locator('[role="tooltip"]:visible');
  await expect(tip).toBeVisible();
  flow.check(
    "buttons: the recorded guest's RSVP badge says who entered the reply",
    HOST_ENTERED,
    await tip.innerText(),
  );
  await expect(badge).toHaveAccessibleDescription(HOST_ENTERED);
  flow.check(
    "buttons: the focused RSVP badge draws its ring inside its own box",
    "solid -2px",
    await badge.evaluate((el) => {
      const style = getComputedStyle(el.firstElementChild!);
      return `${style.outlineStyle} ${style.outlineOffset}`;
    }),
  );
  await flow.step("buttons: shoot the RSVP badge's tooltip", () =>
    shoot(page, "host-rsvp-badge-tip", DESKTOP, async () => {
      await expect(badge).toBeFocused();
      await expect(tip).toBeVisible();
    }),
  );
  await flow.step("buttons: Escape closes the RSVP badge's tooltip", async () => {
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await expect(badge).toBeFocused();
  });
}

/** The consent prompt's "Privacy notice", underlined while nothing points at it. */
export async function consentLink(flow: Flow, prompt: Locator): Promise<void> {
  const link = prompt.getByRole("link", { name: "Privacy notice" });
  flow.check(
    "buttons: the consent prompt's Privacy notice is underlined at rest",
    "underline",
    (await painted(link)).underline,
  );
}

async function pair(flow: Flow, where: string, within: Locator): Promise<void> {
  const attending = await painted(
    within.getByRole("button", { name: "Attending", exact: true }).first(),
  );
  const declined = await painted(
    within.getByRole("button", { name: "Not attending", exact: true }).first(),
  );
  flow.check(`buttons: ${where}'s chosen Attending wears a 2px ring`, 2, attending.ring);
  flow.check(`buttons: ${where}'s Not attending wears no ring`, 0, declined.ring);
  flow.check(
    `buttons: ${where}'s answers stand at least 44px tall`,
    true,
    attending.height >= 44 && declined.height >= 44,
  );
}

/**
 * The guest RSVP sheet on a phone, with Attending chosen: its close × and its
 * answer pair, measured and shot in `design`.
 */
export async function guestSheet(
  flow: Flow,
  guest: Page,
  sheet: Locator,
  design: "classic" | "gala",
): Promise<void> {
  await guest.setViewportSize(PHONE);
  await guest.emulateMedia({ colorScheme: "light" });
  const close = await painted(sheet.getByRole("button", { name: "Close", exact: true }));
  flow.check(`buttons: ${design} sheet's close box`, "44x44", close.size);
  flow.check(
    `buttons: ${design} sheet's close is a filled disc`,
    true,
    close.fill !== CLEAR && close.radius >= 22,
  );
  await pair(flow, `${design} sheet`, sheet);
  const attending = sheet.getByRole("button", { name: "Attending", exact: true });
  await flow.step(`buttons: shoot the ${design} sheet's answer pair`, () =>
    shoot(guest, `invite-${design}-pair`, PHONE, async () => {
      await attending.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await expect(attending).toBeInViewport();
    }),
  );
}

/** The marketing site's demo sheet on a phone, with Attending chosen for its first guest. */
export async function demoPair(flow: Flow, landing: Page, demo: Locator): Promise<void> {
  await pair(flow, "the demo", demo);
  const chosen = demo.getByRole("button", { name: "Attending", exact: true }).first();
  const other = demo.getByRole("button", { name: "Not attending", exact: true }).first();
  flow.check(
    `buttons: the demo's chosen Attending reads at ${TEXT_MIN}:1 or more`,
    true,
    (await inkRatio(chosen)) >= TEXT_MIN,
  );
  const rest = await other.evaluate((el) => getComputedStyle(el).color);
  await other.hover();
  const hovered = await inkRatio(other);
  flow.check(
    "buttons: the demo's Not attending changes its ink under the pointer",
    true,
    await other.evaluate((el, before) => getComputedStyle(el).color !== before, rest),
  );
  flow.check(
    `buttons: the demo's Not attending under the pointer reads at ${TEXT_MIN}:1 or more`,
    true,
    hovered >= TEXT_MIN,
  );
  await landing.mouse.move(0, 0);
  await landing.setViewportSize(NARROW);
  const attending = demo.getByRole("button", { name: "Attending", exact: true }).first();
  const declined = demo.getByRole("button", { name: "Not attending", exact: true }).first();
  await expect(declined).toBeVisible();
  const [above, below] = await Promise.all([attending.boundingBox(), declined.boundingBox()]);
  flow.check(
    "buttons: the demo's pair stacks on a 320px phone",
    true,
    above !== null && below !== null && below.y >= above.y + above.height,
  );
  flow.check(
    "buttons: the demo's sheet holds its pair on a 320px phone",
    true,
    await demo.evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await landing.setViewportSize(PHONE);
}
