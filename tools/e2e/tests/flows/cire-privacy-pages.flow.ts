import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { CIRE_GIFT_LIST, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { inkRatio } from "../support/cire-buttons";
import { countVisitsIn, hideFromScript, openCounting, withCode } from "../support/cire-visit-count";
import { expect, type Flow, test } from "../support/fixtures";

const PRIVACY = `${ORIGINS.cireLanding}/privacy`;
const SHOTS = resolve(SCREENSHOT_DIR, "cire-privacy-pages");

const PAGES = [
  { id: "overview", label: "Overview", path: "/privacy", heading: "Privacy at Cire" },
  { id: "hosts", label: "Hosts", path: "/privacy/hosts", heading: "Privacy Notice for Hosts" },
  { id: "guests", label: "Guests", path: "/privacy/guests", heading: "Privacy Notice for Guests" },
  {
    id: "vendors",
    label: "Vendors",
    path: "/privacy/vendors",
    heading: "Privacy Notice for Vendors",
  },
] as const;

const HOST_RECORDS_PLUS_ONE =
  "One of your hosts may also record your RSVP, dietary requirements, meal choice and answers";

const NAMES_ANSWERS = [
  ["what is collected", "Your meal choice and answers to your hosts’ questions, if they ask any"],
  ["why", "Meal choices and answers to your hosts’ questions — so your hosts"],
  ["the basis", "The basis is the same explicit consent, yours or that of a guest you bring"],
  [
    "a plus-one's consent",
    "Your dietary requirements, meal choice and answers rest on your explicit",
  ],
  ["who sees them", "their caterers and the venue may be given them"],
  [
    "how long they are kept",
    "dietary needs, meal choices, answers to your hosts’ questions, email",
  ],
  [
    "the right to withdraw",
    "consent to the dietary and access information, to your meal choice and",
  ],
  ["how to withdraw", "or by replying that you are not coming, while RSVPs are open, or by asking"],
  [
    "after a no",
    "we delete your dietary requirements, your meal choice and your own answers for that event",
  ],
  ["after a maybe", "stop showing to your hosts, though they can tell that some are kept"],
  ["after a yes again", "They show to your hosts again if your reply becomes a yes"],
] as const;

async function guestNoticeText(page: Page): Promise<string> {
  return page.locator("[data-guest-notice]").evaluate((root) => {
    const copy = root.cloneNode(true) as HTMLElement;
    for (const node of copy.querySelectorAll("[data-notice-choices]")) node.remove();
    return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
  });
}

async function allHydrated(page: Page): Promise<void> {
  await expect(
    page.locator("astro-island[ssr]"),
    "an island on the page has not hydrated",
  ).toHaveCount(0, { timeout: 60_000 });
}

async function paragraphGap(page: Page): Promise<number> {
  return page.locator("[data-guest-notice]").evaluate((root) => {
    const next = root.querySelector("p + p");
    const first = next?.previousElementSibling;
    if (!next || !first) return 0;
    return Math.round(next.getBoundingClientRect().top - first.getBoundingClientRect().bottom);
  });
}

async function currentLink(page: Page): Promise<string> {
  const nav = page.getByRole("navigation", { name: "Privacy notices" });
  const marked = nav.locator('a[aria-current="page"]');
  return (await marked.count()) === 1 ? ((await marked.textContent()) ?? "").trim() : "";
}

const TEXT_MIN = 4.5;

const LEGAL_PAGES = [
  {
    site: "guest",
    origin: ORIGINS.cireInvites,
    path: "/privacy",
    title: "Privacy Notice",
    links: "Privacy notice /privacy/ | Terms /terms/",
  },
  {
    site: "guest",
    origin: ORIGINS.cireInvites,
    path: "/terms",
    title: "Terms of Use",
    links: "Privacy notice /privacy/ | Terms /terms/",
  },
  {
    site: "marketing",
    origin: ORIGINS.cireLanding,
    path: "/privacy",
    title: "Privacy — Cire",
    links: "Privacy notice /privacy/ | Terms /terms/ | Refunds /refunds/",
  },
  {
    site: "marketing",
    origin: ORIGINS.cireLanding,
    path: "/terms",
    title: "Terms of Service — Cire",
    links: "Privacy notice /privacy/ | Terms /terms/ | Refunds /refunds/",
  },
  {
    site: "marketing",
    origin: ORIGINS.cireLanding,
    path: "/refunds",
    title: "Refund Policy — Cire",
    links: "Privacy notice /privacy/ | Terms /terms/ | Refunds /refunds/",
  },
] as const;

function hitAbove(target: Locator, above: number): Promise<string> {
  return target.evaluate((el, dy) => {
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const rect = el.getBoundingClientRect();
    const hit = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2 - dy,
    );
    if (hit === el) return "the link";
    if (!hit) return "nothing";
    return `${hit.tagName.toLowerCase()}.${hit.className} "${(hit.textContent ?? "").trim().slice(0, 30)}"`;
  }, above);
}

async function legalPage(flow: Flow, page: Page, target: (typeof LEGAL_PAGES)[number]) {
  const name = `${target.site} ${target.path}`;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${target.origin}${target.path}`);
  await expect(page.locator("footer.site-footer")).toBeVisible();
  await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
  const footer = page.locator("footer.site-footer");
  const legal = footer.locator('nav[aria-label="Legal"]');

  flow.check(`${name}: the tab's title`, target.title, await page.title());
  flow.check(
    `${name}: the footer's legal links, in order`,
    target.links,
    (
      await legal
        .locator("a")
        .evaluateAll((links) =>
          links.map((a) => `${(a.textContent ?? "").trim()} ${a.getAttribute("href") ?? ""}`),
        )
    ).join(" | "),
  );
  const version = footer.locator(".version");
  flow.check(
    `${name}: the footer prints the build's version`,
    "Version local",
    ((await version.textContent()) ?? "").trim(),
  );

  const words = [...(await legal.locator("a").all()), version];
  if (target.site === "guest") {
    const choices = legal.getByRole("button", { name: "Privacy choices" });
    await expect(choices).toBeVisible({ timeout: 60_000 });
    flow.check(
      `${name}: the privacy-choices control is in the legal row`,
      1,
      await choices.count(),
    );
    flow.check(
      `${name}: the privacy-choices control carries the footer's class`,
      true,
      await choices.evaluate((el) => el.classList.contains("consent-link")),
    );
    words.push(choices);
  } else {
    const back = page.locator("main .legal-back a");
    flow.check(
      `${name}: the line back to the home page`,
      "← Back to Cire /",
      `${((await back.textContent()) ?? "").trim()} ${(await back.getAttribute("href")) ?? ""}`,
    );
    flow.check(
      `${name}: the sign-off is in italic`,
      "Cire italic",
      await footer
        .locator(".signoff")
        .evaluate((el) => `${(el.textContent ?? "").trim()} ${getComputedStyle(el).fontStyle}`),
    );
    words.push(
      footer.locator(".signoff"),
      footer.locator(".tagline"),
      ...(await footer.locator('nav[aria-label="Sections"] a').all()),
      footer.locator(".small-print"),
    );
  }

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    flow.check(
      `${name} at ${width}px: a tap 18px above a footer link's centre lands on it`,
      "the link",
      await hitAbove(legal.locator("a").first(), 18),
    );
  }

  const short: string[] = [];
  for (const word of words) {
    const ratio = await inkRatio(word);
    if (ratio < TEXT_MIN) short.push(`${(await word.textContent())?.trim()}: ${ratio.toFixed(2)}`);
  }
  flow.check(`${name}: every word in the footer reads at 4.5:1`, "", short.join(", "));

  mkdirSync(SHOTS, { recursive: true });
  const file = `${target.site}${target.path.replaceAll("/", "-")}`;
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: resolve(SHOTS, `${file}-${width}-top.png`),
      animations: "disabled",
    });
    await footer.screenshot({
      path: resolve(SHOTS, `${file}-${width}-footer.png`),
      animations: "disabled",
    });
  }
}

async function mainText(page: Page): Promise<string> {
  return ((await page.locator("main").textContent()) ?? "").replace(/\s+/g, " ");
}

test("cire-privacy-pages", async ({ page, browser, flow }) => {
  const nav = page.getByRole("navigation", { name: "Privacy notices" });

  await flow.step("open the common privacy page", async () => {
    await page.goto(PRIVACY);
    await expect(page.getByRole("heading", { name: "Privacy at Cire", level: 1 })).toBeVisible();
    flow.check(
      "the row of links names all four pages",
      "Overview Hosts Guests Vendors",
      (await nav.getByRole("link").allTextContents()).map((text) => text.trim()).join(" "),
    );
    flow.check(
      "the row of links points at each page",
      "/privacy/ /privacy/hosts/ /privacy/guests/ /privacy/vendors/",
      (
        await nav
          .getByRole("link")
          .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""))
      ).join(" "),
    );
    flow.check("/privacy marks Overview as the current page", "Overview", await currentLink(page));
    flow.check(
      "/privacy links to the hosts' notice",
      "/privacy/hosts/",
      (
        await page
          .getByRole("main")
          .getByRole("listitem")
          .filter({ hasText: "couples, co-hosts and organisers" })
          .getByRole("link")
          .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""))
      ).join(" "),
    );
  });

  for (const target of PAGES.slice(1)) {
    await flow.step(`follow the ${target.label} link`, async () => {
      await nav.getByRole("link", { name: target.label, exact: true }).click();
      await expect(page).toHaveURL(`${ORIGINS.cireLanding}${target.path}/`);
      await expect(page.getByRole("heading", { name: target.heading, level: 1 })).toBeVisible();
      flow.check(
        `${target.path} marks ${target.label} as the current page`,
        target.label,
        await currentLink(page),
      );
    });
  }

  await flow.step("tell the hosts' and the vendors' notices apart", async () => {
    await page.goto(PRIVACY);
    flow.check(
      "the overview says meal choices and answers rest on consent",
      true,
      (await mainText(page)).includes(
        "Dietary and access details, meal choices and answers to hosts’ questions are optional, and kept only with explicit consent, which can be withdrawn at any time",
      ),
    );
    await page.goto(`${PRIVACY}/hosts`);
    const hosts = await mainText(page);
    flow.check(
      "the hosts' notice lists meal choices and answers among guest information",
      true,
      hosts.includes("dietary needs, meal choices, answers to the questions you ask guests"),
    );
    flow.check(
      "the hosts' notice deletes meal choices and answers with the guest information",
      true,
      hosts.includes("dietary needs, meal choices, answers to your questions, email addresses"),
    );
    flow.check(
      "the hosts' notice names the limit on enquiries and what is kept to hold it",
      true,
      hosts.includes(
        "A wedding can send up to 20 new enquiries in 24 hours, no more than one of them to the same listing. If you made more than one wedding, what you send from them has a second limit: up to 40 new enquiries in 24 hours across the weddings you made and are still part of, counting those a co-host sent, and no more than one to the same listing. We keep which listings your wedding wrote to, and when each was last sent an enquiry or an email about one, to hold these limits, even if you remove the vendor. We delete it when your wedding next sends an enquiry a day or more later, or with the wedding.",
      ),
    );
    await page.goto(`${PRIVACY}/vendors`);
    const vendors = await mainText(page);
    flow.check(
      "the vendors' notice says couples on any plan see a listing",
      true,
      vendors.includes(
        "couples planning a wedding on Cire, on any plan, and the co-hosts who share their planning, can find it",
      ),
    );
    flow.check(
      "the hosts' notice covers organiser accounts",
      true,
      hosts.includes("Organiser accounts"),
    );
    flow.check(
      "the hosts' notice leaves vendor listings to the vendors' notice",
      false,
      hosts.includes("the contact details on your directory listing"),
    );
    flow.check(
      "the vendors' notice covers directory listings",
      true,
      vendors.includes("the contact details on your directory listing"),
    );
    flow.check(
      "the vendors' notice leaves organiser records to the hosts' notice",
      false,
      vendors.includes("Which organiser changed a guest"),
    );
    flow.check(
      "the vendors' notice has a section on the vendor's own account",
      1,
      await page
        .getByRole("heading", { name: "Your vendor account", level: 2, exact: true })
        .count(),
    );
    flow.check(
      "the vendor account section has its four parts, in order",
      "What it holds | Why we keep it | Who sees it | How long we keep it",
      await page.locator("#your-vendor-account").evaluate((heading) => {
        const parts: string[] = [];
        for (let at = heading.nextElementSibling; at && at.tagName !== "H2";) {
          if (at.tagName === "H3") parts.push(at.textContent?.trim() ?? "");
          at = at.nextElementSibling;
        }
        return parts.join(" | ");
      }),
    );
    flow.check(
      "the vendor account section keeps the id the retention paragraph links to",
      1,
      await page.locator("#your-vendor-account").count(),
    );
  });

  await flow.step("compare the guests' page with the guest site's notice", async () => {
    await page.goto(`${PRIVACY}/guests`);
    const landing = await guestNoticeText(page);
    flow.check(
      "cireweddings.com leaves a gap between paragraphs",
      true,
      (await paragraphGap(page)) >= 12,
    );
    flow.check(
      "the notice's sections are level 2 on cireweddings.com",
      1,
      await page.getByRole("heading", { name: "Who decides what", level: 2 }).count(),
    );
    const choices = page.locator("[data-notice-choices]");
    flow.check(
      "cireweddings.com points at the invitation's footer",
      true,
      ((await choices.textContent()) ?? "")
        .replace(/\s+/g, " ")
        .includes("footer of every page of the site."),
    );
    flow.check(
      "cireweddings.com shows no privacy-choices button",
      0,
      await choices.getByRole("button").count(),
    );

    const invites = await page.context().newPage();
    await invites.goto(`${ORIGINS.cireInvites}/privacy`);
    await expect(invites.locator("[data-guest-notice]")).toBeVisible();
    const guestSite = await guestNoticeText(invites);
    flow.check(
      "the guest site leaves a gap between paragraphs",
      true,
      (await paragraphGap(invites)) >= 12,
    );
    flow.check(
      "the notice's sections are level 2 on the guest site",
      1,
      await invites.getByRole("heading", { name: "Who decides what", level: 2 }).count(),
    );
    await allHydrated(invites);
    await invites.getByRole("button", { name: "Open my privacy choices" }).click();
    const sheet = invites.getByRole("dialog", { name: "Privacy choices", exact: true });
    await expect(sheet).toBeVisible();
    flow.check("the guest site's button opens the privacy choices", true, await sheet.isVisible());
    await invites.close();
    flow.check("the guest notice is the same text on both sites", true, landing === guestSite);
    flow.check(
      "cireweddings.com names a host recording a plus-one",
      true,
      landing.includes(HOST_RECORDS_PLUS_ONE),
    );
    flow.check(
      "the guest site names a host recording a plus-one",
      true,
      guestSite.includes(HOST_RECORDS_PLUS_ONE),
    );
    for (const [part, words] of NAMES_ANSWERS) {
      flow.check(
        `the guest notice on both sites names meal choices and answers: ${part}`,
        true,
        landing.includes(words) && guestSite.includes(words),
      );
    }
  });

  await flow.step("print the guests' page", async () => {
    await page.emulateMedia({ media: "print" });
    flow.check("print leaves out the row of links", false, await nav.isVisible());
    flow.check(
      "print carries the notice",
      true,
      await page.locator("[data-guest-notice]").isVisible(),
    );
    await page.emulateMedia({ media: "screen" });
  });

  await flow.step("read the pages with JavaScript off", async () => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const noScript = await context.newPage();
    for (const target of PAGES) {
      await noScript.goto(`${ORIGINS.cireLanding}${target.path}`);
      await expect(noScript.getByRole("heading", { name: target.heading, level: 1 })).toBeVisible();
      flow.check(
        `with JavaScript off ${target.path} marks ${target.label}`,
        target.label,
        await currentLink(noScript),
      );
    }
    await context.close();
  });

  await flow.step("count a visit until the guest switches it off", async () => {
    mkdirSync(SHOTS, { recursive: true });
    const privacy = `${ORIGINS.cireInvites}/privacy`;
    const bannerOn = (tab: Page) => tab.getByRole("region", { name: "Privacy choices" });

    const without = await browser.newContext();
    const uncounted = await flow.newPage(without);
    await uncounted.goto(privacy);
    await expect(bannerOn(uncounted)).toBeVisible({ timeout: 60_000 });
    await bannerOn(uncounted).getByRole("button", { name: "Accept all" }).click();
    await expect(bannerOn(uncounted)).toBeHidden();
    flow.check("a site with no token asks Cloudflare for nothing", 0, flow.visitCountRequests());
    await without.close();

    const context = await browser.newContext();
    const first = await flow.newPage(context);
    const log = await countVisitsIn(context);
    const cookies = async () => (await context.cookies(privacy)).map((cookie) => cookie.name);

    await openCounting(first, privacy, log);
    await expect(bannerOn(first)).toBeVisible();
    await log.postsReach(1);
    flow.check(
      "a guest who has not answered is counted once",
      "load with the token",
      log.posts[0]!,
    );
    await hideFromScript(first);
    await log.postsReach(2);
    await first.close();
    flow.check("their load times follow when they leave", "hide with the token", log.posts[1]!);

    for (const [opened, address] of [
      ["the privacy notice", withCode("/privacy", "?")],
      ["an invitation", withCode(`/cire/invite?slug=${CIRE_GIFT_LIST.slug}`, "&")],
      [
        "an invitation with the code inside its name",
        `/cire/invite?slug=${CIRE_GIFT_LIST.slug}%26${withCode("", "&").slice(1)}`,
      ],
      ["the not-found page", withCode("/no-such-wedding", "&")],
    ] as const) {
      const tab = await flow.newPage(context);
      await openCounting(tab, `${ORIGINS.cireInvites}${address}`, log);
      flow.check(`${opened} opened with a code loads no script`, 1, log.scripts);
      await tab.close();
    }
    const coded = await flow.newPage(context);
    await openCounting(coded, withCode(privacy, "?"), log);
    for (const [step, link, path] of [
      ["the page after it", "Terms", /\/terms\/?$/],
      ["the page after that, whose own link holds no code", "Privacy notice", /\/privacy\/?$/],
    ] as const) {
      await coded.locator("footer.site-footer").getByRole("link", { name: link }).click();
      await expect(coded).toHaveURL(path);
      await allHydrated(coded);
      await expect(bannerOn(coded)).toBeVisible();
      flow.check(`nor does ${step}`, 1, log.scripts);
    }
    await coded.close();

    const guest = await flow.newPage(context);
    const banner = bannerOn(guest);
    await openCounting(guest, privacy, log);
    await log.postsReach(3);
    await banner.getByRole("button", { name: "Choose" }).click();
    const sheet = guest.getByRole("dialog", { name: "Privacy choices", exact: true });
    const count = sheet.getByRole("checkbox", { name: "Visit counts" });
    await expect(count).toBeVisible();
    flow.check("the sheet shows the visit count on", true, await count.isChecked());
    await guest.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
    for (const width of [390, 1280]) {
      await guest.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await guest.screenshot({
        path: resolve(SHOTS, `visit-counts-${width}.png`),
        animations: "disabled",
      });
    }
    await count.uncheck();
    await sheet.getByRole("button", { name: "Save choices" }).click();
    await expect(sheet).toBeHidden();
    await hideFromScript(guest);
    flow.check("switched off, the script in the page sends nothing more", 3, log.posts.length);
    await expect
      .poll(cookies, { message: "the guest site has not set the cookie that keeps counting off" })
      .toContain("cire_visits_off");

    for (const path of ["/privacy", "/terms"]) {
      await openCounting(guest, `${ORIGINS.cireInvites}${path}`, log);
      flow.check(`the next page, ${path}, does not load the script`, 2, log.scripts);
    }

    await context.clearCookies({ name: "cire_consent" });
    await openCounting(guest, privacy, log);
    await expect(banner).toBeVisible();
    flow.check("a refusal outlives the stored choice", 2, log.scripts);

    await banner.getByRole("button", { name: "Accept all" }).click();
    await log.postsReach(4);
    flow.check("a guest who allows it again is counted", 3, log.scripts);
    flow.check("and is not marked as off", false, (await cookies()).includes("cire_visits_off"));

    await guest.evaluate(() => Reflect.set(window, "__e2eBeforeReload", true));
    await guest
      .locator("footer.site-footer")
      .getByRole("button", { name: "Privacy choices" })
      .click();
    await count.uncheck();
    await sheet.getByRole("button", { name: "Save choices" }).click();
    await expect
      .poll(
        () => guest.evaluate(() => Reflect.has(window, "__e2eBeforeReload")).catch(() => true),
        {
          message: "the page has not reloaded since the guest switched counting off",
        },
      )
      .toBe(false);
    await allHydrated(guest);
    flow.check("a yes switched off reloads the page, without the script", 3, log.scripts);
    flow.check("and nothing more is sent", 4, log.posts.length);
    await context.close();
  });

  await flow.step("answer the guest site's consent banner", async () => {
    await page.goto(`${ORIGINS.cireInvites}/privacy`);
    const banner = page.getByRole("region", { name: "Privacy choices" });
    await expect(banner).toBeVisible({ timeout: 60_000 });
    await banner.getByRole("button", { name: "Reject all" }).click();
    await expect(banner).toBeHidden();
  });

  for (const target of LEGAL_PAGES) {
    await flow.step(`read the ${target.site} site's ${target.path} frame and footer`, async () => {
      await legalPage(flow, page, target);
    });
  }

  await flow.step("screenshot every page at phone and desktop width, light and dark", async () => {
    mkdirSync(SHOTS, { recursive: true });
    for (const target of [PAGES[0], PAGES[1], PAGES[3], PAGES[2]]) {
      await page.goto(`${ORIGINS.cireLanding}${target.path}`);
      await expect(page.getByRole("heading", { name: target.heading, level: 1 })).toBeVisible();
      await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
      for (const width of [390, 1280]) {
        for (const colorScheme of ["dark", "light"] as const) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await page.emulateMedia({ colorScheme });
          await page.screenshot({
            path: resolve(SHOTS, `${target.id}-${width}-${colorScheme}.png`),
            fullPage: true,
            animations: "disabled",
          });
        }
      }
    }
  });
});
