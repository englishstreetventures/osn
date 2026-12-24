import { globSync, mkdirSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

import type { Locator, Page, Route } from "@playwright/test";

import {
  CIRE_HOUSEHOLD,
  CIRE_ORGANISER,
  ORIGINS,
  REPO_ROOT,
  SCREENSHOT_DIR,
} from "../../src/config";
import { expect, guestSitePaths, test } from "../support/fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "cire-invite-first-paint");
const INVITE = `${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_ORGANISER.envelope.noneSlug}`;
const NO_HERO = `${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_HOUSEHOLD.slug}`;
const PHOTO = `${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_ORGANISER.seating.slug}`;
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

async function hold(page: Page, matches: (url: URL) => boolean) {
  const asked = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  await page.route(matches, async (route: Route) => {
    asked.resolve();
    await released.promise;
    await route.continue();
  });
  return {
    asked: asked.promise,
    release: () => released.resolve(),
    stop: () => page.unroute(matches),
  };
}

const heroPhoto = (page: Page) => page.locator(`${HERO} img`).first();
const opacityOf = (photo: Locator) => photo.evaluate((img) => getComputedStyle(img).opacity);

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

  const paths = guestSitePaths(page);
  flow.check("the frames folder holds classic", true, FRAMES.includes("classic"));
  await page.goto("about:blank");
  for (const frame of FRAMES) {
    const from = paths.length;
    await flow.step(`open the ${frame} frame and let it fetch what it prepares`, async () => {
      const prepared = page.waitForResponse((response) =>
        response.url().includes(`/src/frames/${frame}/UnlockReveal.motion.ts`),
      );
      await page.goto(`${INVITE}&frame=${frame}`);
      await expect(page.getByLabel("Invitation code")).toBeVisible();
      await prepared;
    });
    await page.goto("about:blank");
    const frames = paths
      .slice(from)
      .flatMap((path) => /\/src\/frames\/([\w-]+)\//.exec(path)?.[1] ?? []);
    flow.check(
      `the ${frame} page asks for no other frame's files`,
      frame,
      [...new Set(frames)].join(", "),
    );
  }
  for (const frame of FRAMES) {
    const header = page.locator('astro-island[component-url*="/InviteHeader."]');
    const hydrated = () => header.evaluate((island) => !island.hasAttribute("ssr"));
    const photo = await hold(page, (url) => url.searchParams.get("variant") === "hero-bg");
    const island = await hold(page, (url) =>
      url.pathname.endsWith(`/frames/${frame}/InviteHeader.tsx`),
    );

    await flow.step(`open a ${frame} page with its hero photo and header island held`, async () => {
      await page.goto(`${PHOTO}&frame=${frame}`, { waitUntil: "commit" });
      await expect(heroPhoto(page)).toBeAttached();
      await Promise.all([photo.asked, island.asked]);
    });
    flow.check(
      `the ${frame} hero photo is unseen while it downloads`,
      "0",
      await opacityOf(heroPhoto(page)),
    );

    await flow.step(`let the ${frame} hero photo arrive`, async () => {
      photo.release();
      await expect.poll(() => opacityOf(heroPhoto(page))).toBe("1");
    });
    flow.check(`the ${frame} hero photo shows before its island runs`, false, await hydrated());
    await page.screenshot({ path: resolve(SHOTS, `05-${frame}-photo-before-island.png`) });

    await heroPhoto(page).evaluate((img) => {
      const seen = { lowest: 1 };
      Object.assign(window, { heroPhotoSeen: seen });
      const look = () => {
        seen.lowest = Math.min(seen.lowest, Number(getComputedStyle(img).opacity));
        requestAnimationFrame(look);
      };
      look();
    });
    await flow.step(`let the ${frame} header island run`, async () => {
      island.release();
      await expect.poll(hydrated).toBe(true);
      await expect(page.getByLabel("Invitation code")).toBeVisible();
    });
    flow.check(
      `the ${frame} hero photo never dims as its island takes over`,
      1,
      await page.evaluate(
        () => (window as unknown as { heroPhotoSeen: { lowest: number } }).heroPhotoSeen.lowest,
      ),
    );
    await photo.stop();
    await island.stop();

    const isPhoto = (url: URL) => url.searchParams.get("variant") === "hero-bg";
    const latePhoto = await hold(page, isPhoto);
    await flow.step(`let the ${frame} header island run before its photo arrives`, async () => {
      await page.goto(`${PHOTO}&frame=${frame}`, { waitUntil: "commit" });
      await latePhoto.asked;
      await expect.poll(hydrated).toBe(true);
    });
    flow.check(
      `the ${frame} hero photo still downloading stays unseen once its island runs`,
      "pending, 0",
      `${await page.locator(HERO).getAttribute("data-hero-backdrop")}, ${await opacityOf(heroPhoto(page))}`,
    );
    await flow.step(`let the ${frame} hero photo arrive after its island`, async () => {
      latePhoto.release();
      await expect.poll(() => opacityOf(heroPhoto(page))).toBe("1");
    });
    await latePhoto.stop();
    const lateIsland = await hold(page, (url) =>
      url.pathname.endsWith(`/frames/${frame}/InviteHeader.tsx`),
    );
    await page.route(isPhoto, (route) => route.abort());
    await flow.step(`open a ${frame} page whose hero photo fails`, async () => {
      await page.goto(`${PHOTO}&frame=${frame}`, { waitUntil: "commit" });
      await lateIsland.asked;
      await expect
        .poll(() =>
          heroPhoto(page).evaluate((img: HTMLImageElement) => [img.complete, img.naturalWidth]),
        )
        .toEqual([true, 0]);
    });
    flow.check(
      `the ${frame} hero photo that failed stays unseen and has no words to show`,
      '0, alt ""',
      `${await opacityOf(heroPhoto(page))}, alt "${await heroPhoto(page).getAttribute("alt")}"`,
    );
    await flow.step(`let the ${frame} header island drop the failed photo`, async () => {
      lateIsland.release();
      await expect(heroPhoto(page)).toHaveCount(0);
    });
    await page.unroute(isPhoto);
    await lateIsland.stop();
  }

  const bare = await page.request.get(`${ORIGINS.cireInvites}/`, { maxRedirects: 0 });
  const sent = bare.headers();
  flow.check("the bare domain redirects, not for good", 302, bare.status());
  flow.check(
    "the bare domain goes to the marketing site",
    new URL(ORIGINS.cireLanding).origin,
    new URL(sent["location"] ?? "").origin,
  );
  flow.check(
    "a cache may keep that redirect for five minutes",
    "public, max-age=300",
    sent["cache-control"] ?? "",
  );
  flow.check(
    "the redirect stays out of search and out of frames",
    "noindex, nofollow | DENY",
    `${sent["x-robots-tag"]} | ${sent["x-frame-options"]}`,
  );

  const giftHtml = await (await page.request.get(GIFTS)).text();
  flow.check(
    "the gift list links its invite's stylesheet",
    sheets.join(),
    sheetsIn(giftHtml).join(),
  );
});
