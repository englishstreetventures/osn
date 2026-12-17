import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { BrowserContext, Page } from "@playwright/test";

import {
  ARTIFACT_DIR,
  CIRE_GIFT_LIST,
  CIRE_HOUSEHOLD,
  CIRE_ORGANISER,
  ORIGINS,
  SCREENSHOT_DIR,
} from "../../src/config";
import { expect, test } from "../support/fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "cire-invite-edges");
const INVITE = `${ORIGINS.cireInvites}/${CIRE_HOUSEHOLD.slug}`;
const VIEWPORT_META =
  'name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"';

const PHONE = { width: 390, height: 844 };
const NOTCH = { top: 47, bottom: 34, left: 0, right: 0 };

const LANDSCAPE = { width: 844, height: 390 };
const SIDES = { top: 0, bottom: 21, left: 47, right: 47 };

const HEX = /^#[0-9a-f]{6}$/;

const PREVIEW_DIR = resolve(ARTIFACT_DIR, "cire-invite-edges");
const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const CRAWLERS = [
  "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  "WhatsApp/2.23.20.0",
  "Twitterbot/1.0",
  "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
] as const;
const PREVIEW_KEYS = [
  "og:title",
  "og:description",
  "og:image",
  "og:image:alt",
  "twitter:card",
  "twitter:image:alt",
] as const;

function headOf(html: string): string {
  return html.slice(0, Math.max(0, html.indexOf("</head>")));
}

function decode(text: string): string {
  return text.replaceAll("&amp;", "&").replaceAll("&#39;", "'");
}

function titleOf(head: string): string {
  return decode(/<title>([^<]*)<\/title>/.exec(head)?.[1] ?? "");
}

function previewTags(head: string): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const m of head.matchAll(
    /<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)"/g,
  )) {
    tags[m[1]] = decode(m[2]);
  }
  return tags;
}

async function setInsets(page: Page, insets: typeof NOTCH) {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setSafeAreaInsetsOverride", { insets });
}

async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

async function rejectConsent(page: Page) {
  const prompt = page.getByRole("dialog", { name: "Privacy choices" });
  await expect(prompt).toBeVisible({ timeout: 60_000 });
  await prompt.getByRole("button", { name: "Reject all" }).click();
  await expect(prompt).toBeHidden();
}

async function openInvite(page: Page) {
  await page.goto(INVITE);
  await expect(page.getByLabel("Invitation code")).toBeVisible();
  await rejectConsent(page);
}

async function stripMetrics(page: Page) {
  return page.evaluate(() => {
    const read = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        display: cs.display,
        position: cs.position,
        pointerEvents: cs.pointerEvents,
        height: Math.round(parseFloat(cs.height)),
      };
    };
    return {
      classes: [...document.documentElement.classList].toSorted().join(" "),
      top: read(".edge-top"),
      bottom: read(".edge-bottom"),
      topVar: document.documentElement.style.getPropertyValue("--edge-top-bg"),
      bottomVar: document.documentElement.style.getPropertyValue("--edge-bottom-bg"),
      themeColor:
        document.querySelector('meta[name="theme-color"]')?.getAttribute("content") ?? null,
      scrollPaddingTop: getComputedStyle(document.documentElement).scrollPaddingTop,
      bodyPaddingLeft: getComputedStyle(document.body).paddingLeft,
      bodyPaddingRight: getComputedStyle(document.body).paddingRight,
    };
  });
}

test("cire-invite-edges", async ({ page, browser, flow }) => {
  mkdirSync(SHOTS, { recursive: true });

  await flow.step(
    "the served pages carry viewport-fit=cover only where the edge strips are",
    async () => {
      const served = async (url: string) => await (await page.request.get(url)).text();
      const invite = await served(INVITE);
      flow.check("invite page has viewport-fit=cover", true, invite.includes(VIEWPORT_META));
      flow.check(
        "invite page first paint carries both edge colours",
        true,
        /--edge-top-bg:#[0-9a-f]{6};--edge-bottom-bg:#[0-9a-f]{6}/.test(invite),
      );
      flow.check(
        "invite page theme-color is a hex value",
        true,
        /<meta name="theme-color" content="#[0-9a-f]{6}"/.test(invite),
      );
      flow.check(
        "invite page renders both strip elements",
        true,
        invite.includes("edge-strip edge-bottom"),
      );

      const gift = await served(`${ORIGINS.cireInvites}/${CIRE_GIFT_LIST.slug}/registry`);
      flow.check(
        "gift-registry page has no viewport-fit=cover",
        false,
        gift.includes("viewport-fit=cover"),
      );
      const missing = await served(`${ORIGINS.cireInvites}/no-such-wedding-for-edges`);
      flow.check(
        "not-found page has no viewport-fit=cover",
        false,
        missing.includes("viewport-fit=cover"),
      );
      const legal = await served(`${ORIGINS.cireInvites}/privacy`);
      flow.check(
        "legal page has no viewport-fit=cover",
        false,
        legal.includes("viewport-fit=cover"),
      );
    },
  );

  await flow.step("a link-preview crawler gets a card with no guest data", async () => {
    mkdirSync(PREVIEW_DIR, { recursive: true });
    const fetchHead = async (url: string, ua: string) => {
      const response = await page.request.get(url, { headers: { "user-agent": ua } });
      return { status: response.status(), head: headOf(await response.text()) };
    };
    const fetchImage = async (url: string) => {
      const response = await page.request.get(url, {
        headers: { "user-agent": CRAWLERS[0], accept: "*/*" },
      });
      return {
        status: response.status(),
        type: response.headers()["content-type"] ?? "",
        bytes: (await response.body()).length,
      };
    };
    const record: Record<string, unknown> = {};

    const envelope = CIRE_ORGANISER.envelope.slug;
    const cases = [
      {
        name: "no hero photo",
        url: INVITE,
        image: "seal",
        canonical: `/cire/invite?slug=${CIRE_HOUSEHOLD.slug}`,
      },
      {
        name: "hero photo",
        url: `${ORIGINS.cireInvites}/cire/invite?slug=${envelope}`,
        image: "hero",
        canonical: `/cire/invite?slug=${envelope}`,
      },
      {
        name: "gala design",
        url: `${ORIGINS.cireInvites}/cire/invite?slug=${envelope}&design=gala`,
        image: "hero",
        canonical: `/cire/invite?slug=${envelope}`,
      },
      {
        name: "gift list",
        url: `${ORIGINS.cireInvites}/${CIRE_GIFT_LIST.slug}/registry`,
        image: "any",
        canonical: `/cire/registry?slug=${CIRE_GIFT_LIST.slug}`,
      },
    ] as const;
    for (const c of cases) {
      const browserView = await fetchHead(c.url, BROWSER_UA);
      const tags = previewTags(browserView.head);
      for (const key of PREVIEW_KEYS) {
        flow.check(`${c.name}: ${key} is present`, true, (tags[key] ?? "").length > 0);
      }
      flow.check(`${c.name}: og:type`, "website", tags["og:type"] ?? "missing");
      flow.check(
        `${c.name}: og:title is the page title`,
        titleOf(browserView.head),
        tags["og:title"] ?? "missing",
      );
      flow.check(
        `${c.name}: og:url is the canonical path`,
        `${ORIGINS.cireInvites}${c.canonical}`,
        tags["og:url"] ?? "missing",
      );
      if (c.image === "hero") {
        flow.check(
          `${c.name}: og:title is the couple's, with no em-dash`,
          `${CIRE_ORGANISER.envelope.heroTitle} \u00b7 You're Invited`,
          tags["og:title"] ?? "missing",
        );
      }
      flow.check(
        `${c.name}: twitter:card`,
        "summary_large_image",
        tags["twitter:card"] ?? "missing",
      );
      const crawlers: Record<string, number> = {};
      for (const ua of CRAWLERS) {
        const crawled = await fetchHead(c.url, ua);
        crawlers[ua] = crawled.status;
        flow.check(`${c.name}: ${ua.split(/[ /]/)[0]} gets 200`, 200, crawled.status);
        flow.check(
          `${c.name}: ${ua.split(/[ /]/)[0]} gets the browser's head`,
          true,
          crawled.head === browserView.head,
        );
      }
      const imageUrl = tags["og:image"] ?? "";
      const image = await fetchImage(imageUrl);
      flow.check(`${c.name}: og:image answers 200`, 200, image.status);
      flow.check(`${c.name}: og:image is an image`, true, image.type.startsWith("image/"));
      flow.check(
        `${c.name}: og:image is under 300 KB`,
        true,
        image.bytes > 0 && image.bytes < 300 * 1024,
      );
      if (c.image === "seal") {
        flow.check(
          `${c.name}: og:image is the seal card`,
          `${ORIGINS.cireInvites}/link-preview.png`,
          imageUrl,
        );
        flow.check(`${c.name}: seal card is a PNG`, "image/png", image.type);
        flow.check(`${c.name}: og:image:type`, "image/png", tags["og:image:type"] ?? "missing");
        flow.check(`${c.name}: og:image:width`, "1200", tags["og:image:width"] ?? "missing");
        flow.check(`${c.name}: og:image:height`, "630", tags["og:image:height"] ?? "missing");
      } else if (c.image === "hero") {
        flow.check(
          `${c.name}: og:image is the hero card variant`,
          true,
          /\/image\/hero\b.*variant=card/.test(imageUrl),
        );
      }
      record[c.name] = { url: c.url, tags, crawlers, image: { url: imageUrl, ...image } };
    }

    const household = (await fetchHead(INVITE, CRAWLERS[0])).head;
    flow.check("the head names no household", false, household.includes("Sampleton"));
    flow.check("the head holds no guest code", false, household.includes(CIRE_HOUSEHOLD.code));
    for (const member of CIRE_HOUSEHOLD.members) {
      flow.check(
        `the head names no guest ${member}`,
        false,
        new RegExp(`\\b${member}\\b`).test(household),
      );
    }

    const previewQuery = new URLSearchParams({
      slug: CIRE_GIFT_LIST.slug,
      code: CIRE_GIFT_LIST.previewCode,
    });
    const preview = `${ORIGINS.cireInvites}/cire/invite?${previewQuery}`;
    const previewTagsSeen = previewTags((await fetchHead(preview, CRAWLERS[1])).head);
    flow.check(
      "og:url drops the code the link carried",
      false,
      (previewTagsSeen["og:url"] ?? "").includes("code="),
    );
    flow.check(
      "no preview tag carries the code",
      false,
      Object.values(previewTagsSeen).some((v) => v.includes(CIRE_GIFT_LIST.previewCode)),
    );
    record["code in the link"] = {
      url: preview.replace(CIRE_GIFT_LIST.previewCode, "<code>"),
      tags: previewTagsSeen,
    };

    writeFileSync(
      resolve(PREVIEW_DIR, "link-preview.json"),
      `${JSON.stringify(record, null, 2)}\n`,
    );
  });

  await flow.step("a notched phone gets both strips at the inset height", async () => {
    await page.setViewportSize(PHONE);
    await setInsets(page, NOTCH);
    await openInvite(page);
    const m = await stripMetrics(page);
    flow.check("classes on a notched phone", "has-safe-bottom has-safe-top", m.classes);
    flow.check("top strip display", "block", m.top?.display ?? "missing");
    flow.check("top strip position", "fixed", m.top?.position ?? "missing");
    flow.check("top strip ignores taps", "none", m.top?.pointerEvents ?? "missing");
    flow.check("top strip height", 47, m.top?.height ?? -1);
    flow.check("bottom strip display", "block", m.bottom?.display ?? "missing");
    flow.check("bottom strip position", "fixed", m.bottom?.position ?? "missing");
    flow.check("bottom strip ignores taps", "none", m.bottom?.pointerEvents ?? "missing");
    flow.check("bottom strip height", 34, m.bottom?.height ?? -1);
    flow.check("top colour is a hex value", true, HEX.test(m.topVar));
    flow.check("bottom colour is a hex value", true, HEX.test(m.bottomVar));
    flow.check("theme-color matches the top colour", m.topVar, m.themeColor ?? "missing");
    flow.check("anchors scroll below the top strip", "47px", m.scrollPaddingTop);
    const clearOfStrip = await page.evaluate(() => {
      const target = [...document.querySelectorAll<HTMLElement>("footer button, footer a")].find(
        (el) => /Privacy choices/.test(el.textContent ?? ""),
      );
      if (!target) return "missing";
      target.focus();
      return window.innerHeight - target.getBoundingClientRect().bottom >= 34;
    });
    flow.check("focused footer control clears the bottom strip", true, clearOfStrip === true);
    await page.screenshot({ path: resolve(SHOTS, "phone-top.png") });
  });

  await flow.step("rotating a notched phone updates the strips without a reload", async () => {
    await setInsets(page, SIDES);
    await page.setViewportSize(LANDSCAPE);
    await settle(page);
    const m = await stripMetrics(page);
    flow.check(
      "top edge has no inset when held sideways",
      false,
      m.classes.includes("has-safe-top"),
    );
    flow.check(
      "bottom edge keeps its inset when held sideways",
      true,
      m.classes.includes("has-safe-bottom"),
    );
    flow.check("body keeps its left side inset", "47px", m.bodyPaddingLeft);
    flow.check("body keeps its right side inset", "47px", m.bodyPaddingRight);
    await page.screenshot({ path: resolve(SHOTS, "landscape.png") });
  });

  await flow.step("the not-found page's footer is the legal row alone", async () => {
    const response = await page.goto(`${ORIGINS.cireInvites}/no-such-wedding-for-edges`);
    flow.check("an unknown wedding is a 404", 404, response?.status() ?? 0);
    const footer = page.getByRole("contentinfo");
    const legal = footer.locator('nav[aria-label="Legal"]');
    flow.check(
      "the not-found footer links the legal pages",
      "Privacy notice /privacy/ | Terms /terms/",
      (
        await legal
          .locator("a")
          .evaluateAll((links) =>
            links.map((a) => `${(a.textContent ?? "").trim()} ${a.getAttribute("href") ?? ""}`),
          )
      ).join(" | "),
    );
    const choices = legal.getByRole("button", { name: "Privacy choices" });
    await expect(choices).toBeVisible({ timeout: 60_000 });
    flow.check("the not-found footer has no sign-off", 0, await footer.locator(".signoff").count());
    await footer.scrollIntoViewIfNeeded();
    await footer.screenshot({
      path: resolve(SHOTS, "not-found-footer.png"),
      animations: "disabled",
    });
  });

  await flow.step("a phone with no inset gets no strips and no classes", async () => {
    const context: BrowserContext = await browser.newContext({ viewport: PHONE, hasTouch: true });
    try {
      const plain = await context.newPage();
      await openInvite(plain);
      const m = await stripMetrics(plain);
      flow.check("no classes without an inset", "", m.classes);
      flow.check("top strip hidden without an inset", "none", m.top?.display ?? "missing");
      flow.check("bottom strip hidden without an inset", "none", m.bottom?.display ?? "missing");
      flow.check("no scroll padding without an inset", "auto", m.scrollPaddingTop);
    } finally {
      await context.close();
    }
  });
});
