import { globSync, mkdirSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

import type { Page, Route } from "@playwright/test";

import {
  CIRE_HOUSEHOLD,
  CIRE_ORGANISER,
  ORIGINS,
  REPO_ROOT,
  SCREENSHOT_DIR,
} from "../../src/config";
import { expect, sitePaths, test } from "../support/fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "cire-invite-first-paint");
const INVITE = `${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_ORGANISER.envelope.noneSlug}`;
const NO_HERO = `${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_HOUSEHOLD.slug}`;
const GIFTS = `${ORIGINS.cireInvites}/cire/registry?slug=${CIRE_ORGANISER.envelope.noneSlug}`;
const FRAMES = globSync("cire/invites/src/frames/*/Document.astro", { cwd: REPO_ROOT })
  .map((path) => basename(dirname(path)))
  .toSorted();
const HERO = "section[data-edge-hero]";

function sheetsIn(html: string): string[] {
  return [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*>/g)].map(
    ([tag]) => /\bhref="([^"]*)"/.exec(tag)?.[1] ?? "",
  );
}

async function gutterWidth(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.documentElement;
    root.style.scrollbarGutter = "stable";
    return window.innerWidth - root.getBoundingClientRect().width;
  });
}

async function heroLook(page: Page) {
  return page.locator(HERO).evaluate((hero) => {
    const title = hero.querySelector(".font-display");
    if (!title) throw new Error("the hero has no title");
    const box = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height].map((n) => n.toFixed(2)).join(" ");
    };
    const { fontFamily, fontSize, color } = getComputedStyle(title);
    return {
      hero: box(hero),
      title: box(title),
      text: `${fontFamily} | ${fontSize} | ${color}`,
      background: getComputedStyle(hero).backgroundColor,
    };
  });
}

test("cire-invite-first-paint", async ({ page, flow }) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.setViewportSize({ width: 1280 + (await gutterWidth(page)), height: 800 });

  const html = await (await page.request.get(INVITE)).text();
  const headEnd = html.indexOf("</head>");
  const sheets = sheetsIn(html.slice(headEnd));
  flow.check("the page links one stylesheet after its head", 1, sheets.length);
  flow.check("the head carries the hero's styles", true, /<style data-critical/.test(html));

  let release!: () => void;
  let released!: Promise<void>;
  let held = 0;
  const holdSheet = () => {
    held = 0;
    released = new Promise<void>((done) => {
      release = done;
    });
  };
  holdSheet();
  const galaHtml = await (await page.request.get(`${INVITE}&frame=gala`)).text();
  const galaSheets = sheetsIn(galaHtml.slice(galaHtml.indexOf("</head>")));
  flow.check("the gala page links one stylesheet after its head", 1, galaSheets.length);
  flow.check("the gala page's stylesheet is its own", true, galaSheets[0] !== sheets[0]);
  const heldSheets = new Set(
    [...sheets, ...galaSheets].map((href) => new URL(href, ORIGINS.cireInvites).href),
  );
  await page.route(
    (url) => heldSheets.has(url.href),
    async (route: Route) => {
      held += 1;
      await released;
      await route.continue();
    },
  );

  await page.addInitScript(() => {
    const paints: PerformanceEntry[] = [];
    new PerformanceObserver((list) => paints.push(...list.getEntries())).observe({
      type: "paint",
      buffered: true,
    });
    performance.getEntriesByName = (name) => paints.filter((entry) => entry.name === name);
  });

  await flow.step("open the invitation with its page stylesheet held back", async () => {
    await page.goto(INVITE, { waitUntil: "commit" });
    await expect.poll(() => held).toBe(1);
    await expect(page.locator(`${HERO} .font-display`)).toBeVisible();
    await page.evaluate(() => document.fonts.load('300 100px "Cormorant Garamond"'));
  });
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName("first-contentful-paint").length))
    .toBe(1);
  const before = await heroLook(page);
  flow.check("the hero is painted in the display face", true, /Cormorant/.test(before.text));
  flow.check("the hero fills the window", true, before.hero === "0.00 0.00 1280.00 800.00");
  flow.check(
    "nothing below the hero is on the page yet",
    0,
    await page.locator('input[aria-label="Invitation code"], footer').count(),
  );
  await page.screenshot({ path: resolve(SHOTS, "01-stylesheet-held.png") });

  await flow.step("let the stylesheet arrive", async () => {
    release();
    await expect(page.getByLabel("Invitation code")).toBeVisible();
    await expect(page.locator("footer")).toBeAttached();
  });
  await flow.step("turn down the consent prompt", async () => {
    const prompt = page.getByRole("dialog", { name: "Privacy choices" });
    await expect(prompt).toBeVisible({ timeout: 60_000 });
    await prompt.getByRole("button", { name: "Reject all" }).click();
    await expect(prompt).toBeHidden();
  });
  flow.check(
    "the hero has not moved or changed its look",
    JSON.stringify(before),
    JSON.stringify(await heroLook(page)),
  );
  flow.check(
    "the code field below is styled",
    true,
    await page
      .getByLabel("Invitation code")
      .evaluate((field) => Number.parseFloat(getComputedStyle(field).paddingLeft) > 2),
  );
  await page.screenshot({ path: resolve(SHOTS, "02-stylesheet-arrived.png") });

  holdSheet();
  await flow.step("open it in the gala frame, its stylesheet held back again", async () => {
    await page.goto(`${INVITE}&frame=gala`, { waitUntil: "commit" });
    await expect.poll(() => held).toBe(1);
    await expect(page.locator(`${HERO} .font-display`)).toBeVisible();
    await page.evaluate(() => document.fonts.load('300 100px "Cormorant Garamond"'));
  });
  const galaBefore = await heroLook(page);
  await page.screenshot({ path: resolve(SHOTS, "03-gala-stylesheet-held.png") });
  await flow.step("let the gala page's stylesheet arrive", async () => {
    release();
    await expect(page.getByLabel("Invitation code")).toBeVisible();
    await expect(page.locator("footer")).toBeAttached();
  });
  const galaAfter = await heroLook(page);
  flow.check("the gala hero sets its title elsewhere", true, galaBefore.title !== before.title);
  flow.check(
    "the gala hero has not moved or changed its look",
    true,
    JSON.stringify(galaBefore) === JSON.stringify(galaAfter),
  );
  await page.screenshot({ path: resolve(SHOTS, "04-gala-stylesheet-arrived.png") });

  const gutter = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).scrollbarGutter);
  flow.check("a page with a hero keeps room for the scrollbar", "stable", await gutter());
  await flow.step("open an invitation with no hero", async () => {
    await page.goto(NO_HERO);
    await expect(page.getByLabel("Invitation code")).toBeVisible();
  });
  flow.check("a page with no hero keeps none", "auto", await gutter());

  const paths = sitePaths(page, ORIGINS.cireInvites);
  flow.check("the frames folder holds classic", true, FRAMES.includes("classic"));
  for (const frame of FRAMES) {
    const from = paths.length;
    await flow.step(`open the ${frame} frame and let it fetch what it prepares`, async () => {
      await page.goto("about:blank");
      const prepared = page.waitForResponse((response) =>
        response.url().includes(`/src/frames/${frame}/UnlockReveal.motion.ts`),
      );
      await page.goto(`${INVITE}&frame=${frame}`);
      await expect(page.getByLabel("Invitation code")).toBeVisible();
      await prepared;
    });
    const frames = paths
      .slice(from)
      .flatMap((path) => /\/src\/frames\/([\w-]+)\//.exec(path)?.[1] ?? []);
    flow.check(
      `the ${frame} page asks for no other frame's files`,
      frame,
      [...new Set(frames)].join(", "),
    );
  }
  const giftHtml = await (await page.request.get(GIFTS)).text();
  flow.check(
    "the gift list links its invite's stylesheet",
    sheets.join(),
    sheetsIn(giftHtml).join(),
  );
});
