import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page, Route } from "@playwright/test";

import { ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { eyebrowOver } from "../support/cire-eyebrows";
import { expect, test } from "../support/fixtures";

const HOME = `${ORIGINS.cireLanding}/`;
const SHOTS = resolve(SCREENSHOT_DIR, "cire-landing-home");
const PORTAL = ORIGINS.cireHost;

const HERO_STATES = [
  {
    id: "sealed",
    label: "Sealed",
    caption:
      "Sealed: the invitation as a guest first sees it, with the couple’s names, the date and a field for their household’s code.",
  },
  {
    id: "opened",
    label: "Opened",
    caption: "Opened: the couple’s words, the date, and the ceremony and reception to reply to.",
  },
  {
    id: "rsvp",
    label: "RSVP",
    caption: "The reply: each person in the household answers for each event, with dietary notes.",
  },
  {
    id: "on-the-day",
    label: "On the day",
    caption: "On the day: the timings, the dress code and the way to the venue.",
  },
] as const;

const PLAN_IDS = ["ivory", "gold", "crimson"] as const;

const CRAFT_PHOTO =
  "A newlywed couple hand in hand beside a pool, releasing white balloons while their guests hold up red ones";

const JOURNEY = [
  { id: "invite", label: "Invite", heading: "An invitation in your colours.", gold: false },
  { id: "rsvp", label: "RSVP", heading: "Every reply, counted as it lands.", gold: false },
  { id: "seating", label: "Seating", heading: "Seat everyone who said yes.", gold: true },
  { id: "on-the-day", label: "On the day", heading: "Run the day from one sheet.", gold: true },
  { id: "gifts", label: "Gifts", heading: "A gift list nobody doubles up on.", gold: true },
] as const;

const SECTIONS = ["hero", "see-it-live", "journey", "pricing", "faq", "cta"] as const;

async function allText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement?.closest("script, style, template")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    const parts: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      parts.push(node.textContent ?? "");
    }
    return parts.join(" ").replace(/\s+/g, " ");
  });
}

async function organiserHrefs(page: Page): Promise<string[]> {
  return page
    .locator(`a[href^="${PORTAL}"]`)
    .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
}

async function hrefOf(scope: Locator, name: string): Promise<string> {
  return (await scope.getByRole("link", { name, exact: true }).getAttribute("href")) ?? "";
}

async function heroFiguresNamed(page: Page, caption: string): Promise<number> {
  return page.locator("#hero").getByRole("figure", { name: caption, exact: true }).count();
}

async function visibleHeroState(page: Page): Promise<string> {
  const shown = page.locator("#hero [data-state]:visible");
  await expect(shown).toHaveCount(1);
  return (await shown.getAttribute("data-state")) ?? "";
}

async function visibleJourneyStep(page: Page): Promise<string> {
  const shown = page.locator("#journey [data-step]:visible");
  await expect(shown).toHaveCount(1);
  return (await shown.getAttribute("data-step")) ?? "";
}

async function journeyPhoneDrawn(page: Page): Promise<string> {
  const drawn = page.locator("#journey [data-step] .inv:visible");
  await expect(drawn).toHaveCount(1);
  return drawn.evaluate((phone) => phone.closest("[data-step]")?.getAttribute("data-step") ?? "");
}

const linkedStylesheetsIn = (page: Page): Promise<number> =>
  page.evaluate(() => [...document.styleSheets].filter((sheet) => sheet.href !== null).length);

async function claimPreview(page: Page): Promise<string> {
  return ((await page.locator("[data-claim-preview]").textContent()) ?? "").replace(/\s+/g, "");
}

async function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
}

const navBrand = (page: Page): Locator =>
  page.locator("[data-site-nav]").getByRole("link", { name: "Cire Weddings", exact: true });

const visibleMarks = (page: Page): Promise<number> => navBrand(page).locator("svg:visible").count();

async function navMarks(page: Page) {
  return navBrand(page).evaluate((link) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--color-gold)";
    link.append(probe);
    const gold = getComputedStyle(probe).color;
    probe.remove();
    const shapes = [...link.querySelectorAll("svg path")];
    return {
      heights: [...link.querySelectorAll("svg")]
        .map((mark) => `${Math.round(mark.getBoundingClientRect().height)}px`)
        .join(" and "),
      gold: shapes.length > 0 && shapes.every((shape) => getComputedStyle(shape).fill === gold),
    };
  });
}

async function navRowFits(page: Page): Promise<boolean> {
  const cta = page.locator("[data-site-nav]").getByRole("link", { name: "Create your invitation" });
  const [brand, action, lines] = await Promise.all([
    navBrand(page).boundingBox(),
    cta.boundingBox(),
    cta.evaluate((link) => {
      const text = document.createRange();
      text.selectNodeContents(link);
      return new Set([...text.getClientRects()].map((line) => Math.round(line.top))).size;
    }),
  ]);
  if (!brand || !action) return false;
  const end = action.x + action.width;
  return lines === 1 && brand.x + brand.width < action.x && end <= page.viewportSize()!.width;
}

const BESIDE_THE_PAGE = ".sr-only, .vine-layer, [data-fan]:not([data-fan='centre']), script, style";

async function browserTextSize(page: Page, px: number): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Page.setFontSizes", { fontSizes: { standard: px } });
}

const FRAMES_AT_REST = 10;

async function atRest(page: Page): Promise<void> {
  await page.evaluate(
    async ({ beside, frames }) => {
      const places = () =>
        [...document.querySelectorAll("body *")]
          .filter((el) => !el.closest(beside))
          .map((el) => el.getBoundingClientRect())
          .map((box) => `${box.x} ${box.y} ${box.width} ${box.height}`)
          .join();
      let last = "";
      for (let still = 0; still < frames;) {
        await document.fonts.ready;
        await new Promise(requestAnimationFrame);
        const now = places();
        still = now === last ? still + 1 : 0;
        last = now;
      }
    },
    { beside: BESIDE_THE_PAGE, frames: FRAMES_AT_REST },
  );
}

async function pastTheScreen(page: Page): Promise<string[]> {
  await atRest(page);
  return page.evaluate((beside) => {
    const screen = document.documentElement.clientWidth;
    const outside = (box: DOMRect) =>
      box.width > 0 && box.height > 0 && (box.left < -0.5 || box.right > screen + 0.5);
    const nameOf = (el: Element) => {
      const place = el.closest("[data-step], [data-state], section, nav, footer");
      const id = place?.getAttribute("data-step") ?? place?.getAttribute("data-state");
      return `${id ?? place?.id ?? ""} ${el.localName}.${el.classList[0] ?? ""}`.trim();
    };
    const found = new Set<string>();
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest(beside)) continue;
      const text = document.createRange();
      const words = [...el.childNodes].flatMap((node) => {
        if (node.nodeType !== Node.TEXT_NODE) return [];
        text.selectNodeContents(node);
        return Array.from(text.getClientRects());
      });
      if ([el.getBoundingClientRect(), ...words].some(outside)) found.add(nameOf(el));
    }
    return [...found];
  }, BESIDE_THE_PAGE);
}

async function pastTheirBox(page: Page): Promise<string[]> {
  await atRest(page);
  return page.evaluate(() => {
    const holds = (el: Element) => {
      const style = getComputedStyle(el);
      return Number.parseFloat(style.borderRightWidth) > 0 || /hidden|clip/.test(style.overflowX);
    };
    const found = new Set<string>();
    for (const el of document.querySelectorAll("#journey .board *")) {
      let box = el;
      while (!holds(box) && !box.matches(".board")) box = box.parentElement!;
      const edge = box.getBoundingClientRect().right + 0.5;
      const text = document.createRange();
      for (const node of el.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE) continue;
        text.selectNodeContents(node);
        if ([...text.getClientRects()].some((line) => line.width > 0 && line.right > edge)) {
          const step = el.closest("[data-step]")?.getAttribute("data-step");
          found.add(`${step} "${node.textContent!.trim()}"`);
        }
      }
    }
    return [...found];
  });
}

async function tabsLostToFocus(page: Page): Promise<string[]> {
  const lost: string[] = [];
  for (const { id, label } of JOURNEY) {
    await page.evaluate((step) => {
      const tabs = document.querySelector("#journey .tabs")!;
      (document.activeElement as HTMLElement | null)?.blur();
      scrollBy({ top: tabs.getBoundingClientRect().top - innerHeight + 60, behavior: "instant" });
      document.getElementById(`js-${step}`)!.focus();
    }, id);
    await atRest(page);
    const seen = await page.locator(`#journey [for="js-${id}"]`).evaluate((el) => {
      const tab = el.getBoundingClientRect();
      return tab.top >= 0 && tab.bottom <= innerHeight;
    });
    if (!seen) lost.push(label);
  }
  return lost;
}

async function readyForScreenshot(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("[data-reveal]"))
      el.setAttribute("data-revealed", "");
  });
}

test("cire-landing-home", async ({ page, browser, flow }) => {
  let organiserLinkCount = 0;

  await flow.step("open the home page at 1280 px", async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(HOME);
    await expect(
      page.getByRole("heading", { name: "Invitations worthy of the moment", level: 1 }),
    ).toBeVisible();
    const brand = navBrand(page);
    flow.check("the nav's brand link goes home", "/", (await brand.getAttribute("href")) ?? "");
    flow.check(
      "the nav's brand link draws the monogram and the lettering",
      2,
      await visibleMarks(page),
    );
    const marks = await navMarks(page);
    flow.check("the nav's monogram and lettering are this tall", "44px and 26px", marks.heights);
    flow.check("the nav's marks are painted in the page's gold", true, marks.gold);
    flow.check(
      "the page is the built site, not the dev server's",
      0,
      await page.locator('script[src*="/@vite/"]').count(),
    );
    flow.check(
      "the page's sections, in order",
      SECTIONS.join(" "),
      (
        await page
          .locator(SECTIONS.map((id) => `#${id}`).join(", "))
          .evaluateAll((sections) => sections.map((section) => section.id))
      ).join(" "),
    );
    const text = await allText(page);
    flow.check(
      "no copy on the page, hidden states included, has an em-dash",
      false,
      text.includes("—"),
    );
    flow.check("no copy on the page says premium", false, /premium/i.test(text));
    const anchors = await page.locator('a[href^="#"], a[href^="/#"]').evaluateAll((links) =>
      links.map((link) => {
        const id = (link.getAttribute("href") ?? "").replace(/^\/?#/, "");
        return { id, found: document.getElementById(id) !== null };
      }),
    );
    flow.check("the page has in-page links", true, anchors.length > 0);
    flow.check(
      "every in-page link lands on an element of the page",
      "",
      anchors
        .filter((anchor) => !anchor.found)
        .map((anchor) => anchor.id)
        .join(" "),
    );
    flow.check(
      "with no demo invite configured, See a live invite scrolls to the demo",
      "#see-it-live",
      (await page
        .locator("#hero")
        .getByRole("link", { name: "See a live invite" })
        .getAttribute("href")) ?? "",
    );
  });

  await flow.step("every organiser link points at the portal", async () => {
    const hrefs = await organiserHrefs(page);
    organiserLinkCount = hrefs.length;
    flow.check(
      "every organiser link is the portal root, or the claim link carrying a name",
      "",
      hrefs.filter((href) => href !== PORTAL && !href.startsWith(`${PORTAL}/?name=`)).join(" "),
    );
    flow.check(
      "the nav's call to action opens the portal",
      PORTAL,
      await hrefOf(page.locator("[data-site-nav]"), "Create your invitation"),
    );
    flow.check(
      "the hero's primary call to action opens the portal",
      PORTAL,
      await hrefOf(page.locator("#hero"), "Create your invitation"),
    );
    for (const id of PLAN_IDS) {
      flow.check(
        `the ${id} plan's call to action opens the portal`,
        PORTAL,
        await hrefOf(page.locator(`#pricing [data-plan="${id}"]`), "Create your invitation"),
      );
    }
    flow.check(
      "the footer's Create an invitation opens the portal",
      PORTAL,
      await hrefOf(page.getByRole("contentinfo"), "Create an invitation"),
    );
  });

  await flow.step("read the closing thread before typing a name", async () => {
    const cta = page.locator("#cta");
    flow.check(
      "the thread carries the couple's guest link",
      "invite.cireweddings.com/cire/invite?slug=amara-sam-4c1e9a",
      ((await cta.locator("[data-thread-link]").textContent()) ?? "").trim(),
    );
    flow.check(
      "with the field empty, the preview shows the fallback slug",
      "invite.cireweddings.com/cire/invite?slug=wedding-······",
      await claimPreview(page),
    );
    flow.check(
      "with the field empty, the claim link opens the portal with no name",
      PORTAL,
      (await cta.locator("[data-claim-cta]").getAttribute("href")) ?? "",
    );
  });

  await flow.step("type the couple's names into the claim field", async () => {
    await page.locator("#cta").getByLabel("Your names").fill("Amara & Sam");
    await expect(page.locator("[data-claim-preview]")).toContainText("amara-sam");
    flow.check(
      "the preview shows the slug Cire would make",
      "invite.cireweddings.com/cire/invite?slug=amara-sam-······",
      await claimPreview(page),
    );
    flow.check(
      "the claim link carries the names to the portal",
      `${PORTAL}/?name=Amara%20%26%20Sam`,
      (await page.locator("[data-claim-cta]").getAttribute("href")) ?? "",
    );
    flow.check(
      "the claim link is still a link the portal accepts",
      "",
      (await organiserHrefs(page))
        .filter((href) => href !== PORTAL && !href.startsWith(`${PORTAL}/?name=`))
        .join(" "),
    );
    const field = page.locator("#cta").getByLabel("Your names");
    const claimLink = page.locator("[data-claim-cta]");
    await field.fill("   ");
    flow.check(
      "with only spaces in the field, the claim link opens the portal with no name",
      PORTAL,
      (await claimLink.getAttribute("href")) ?? "",
    );
    await field.fill("  Amara & Sam  ");
    flow.check(
      "the claim link carries the names without the spaces around them",
      `${PORTAL}/?name=Amara%20%26%20Sam`,
      (await claimLink.getAttribute("href")) ?? "",
    );
    flow.check(
      "the field takes no more than the 120 characters cire-api accepts",
      "120",
      (await field.getAttribute("maxlength")) ?? "",
    );
  });

  await flow.step("press Enter in the claim field", async () => {
    const portal = (url: URL): boolean => url.origin === PORTAL;
    const standIn = (route: Route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<title>portal</title>" });
    await page.route(portal, standIn);
    await page.locator("#cta").getByLabel("Your names").press("Enter");
    await page.waitForURL(portal);
    flow.check(
      "Enter in the claim field follows the claim link",
      `${PORTAL}/?name=Amara%20%26%20Sam`,
      page.url(),
    );
    await page.goBack();
    const back = await page.locator("[data-claim]").evaluate((claim) => ({
      value: claim.querySelector<HTMLInputElement>("[data-claim-input]")?.value ?? "",
      href: claim.querySelector("[data-claim-cta]")?.getAttribute("href") ?? "",
    }));
    const trimmed = back.value.trim();
    const expected = trimmed === "" ? PORTAL : `${PORTAL}/?name=${encodeURIComponent(trimmed)}`;
    flow.check(
      "back on the home page, the claim link matches the field",
      true,
      back.href === expected,
    );
    await page.unroute(portal, standIn);
  });

  await flow.step("switch the hero's invitation with the chips", async () => {
    await page.locator("#hero").scrollIntoViewIfNeeded();
    flow.check("the hero opens on the sealed invitation", "sealed", await visibleHeroState(page));
    flow.check(
      "a screen reader hears the sealed invitation's caption, and only it",
      1,
      await heroFiguresNamed(page, HERO_STATES[0].caption),
    );
    const sealed = page.locator('#hero [data-state="sealed"]');
    const sealedText = ((await sealed.textContent()) ?? "").replace(/\s+/g, " ");
    flow.check("the sealed invitation names the couple", true, sealedText.includes("Amara & Sam"));
    flow.check(
      "the sealed invitation carries the date",
      true,
      sealedText.includes("Saturday 20 March 2027"),
    );
    flow.check(
      "the sealed invitation shows the guest site's button",
      true,
      sealedText.includes("Open Invitation"),
    );
    flow.check(
      "the couple's names are sized to the phone's screen, in hundredths of its width",
      "13.4",
      await sealed.locator(".inv__names").evaluate((names) => {
        const screen = names.closest(".phone__screen")!.getBoundingClientRect().width;
        return ((parseFloat(getComputedStyle(names).fontSize) / screen) * 100).toFixed(1);
      }),
    );
    flow.check(
      "the chips, in order",
      HERO_STATES.map((state) => state.label).join(" | "),
      (await page.locator("#hero label[for^='hs-']").allTextContents())
        .map((text) => text.trim())
        .join(" | "),
    );
    for (const state of HERO_STATES.slice(1)) {
      await page.locator(`#hero label[for="hs-${state.id}"]`).click();
      flow.check(
        `the ${state.label} chip shows that invitation`,
        state.id,
        await visibleHeroState(page),
      );
      flow.check(
        `a screen reader hears the ${state.label} invitation's caption, and only it`,
        1,
        await heroFiguresNamed(page, state.caption),
      );
    }
    await page.locator("#hs-on-the-day").focus();
    await page.keyboard.press("ArrowRight");
    flow.check(
      "ArrowRight from the last chip wraps to the first",
      "sealed",
      await visibleHeroState(page),
    );
    await page.keyboard.press("ArrowLeft");
    flow.check(
      "ArrowLeft from the first chip wraps to the last",
      "on-the-day",
      await visibleHeroState(page),
    );
    await page.keyboard.press("ArrowLeft");
    flow.check("ArrowLeft steps back one chip", "rsvp", await visibleHeroState(page));
    flow.check(
      "the chips are one named group",
      1,
      await page.getByRole("group", { name: "Show the invitation" }).count(),
    );
    await page.locator('#hero label[for="hs-sealed"]').click();
    await visibleHeroState(page);
  });

  await flow.step("reply to the demo invitation, and see nothing sent", async () => {
    const demo = page.locator("#see-it-live");
    await demo.scrollIntoViewIfNeeded();
    await expect(demo.locator("astro-island:not([ssr])")).toHaveCount(1);
    const pageImages = new Set(
      await page
        .locator("img[src]")
        .evaluateAll((images: HTMLImageElement[]) => images.map((image) => image.src)),
    );
    const sent: string[] = [];
    const collect = (request: { resourceType(): string; method(): string; url(): string }) => {
      if (request.method() === "GET" && pageImages.has(request.url())) return;
      if (["fetch", "xhr", "eventsource", "ping"].includes(request.resourceType())) {
        sent.push(`${request.method()} ${request.url()}`);
      }
    };
    page.on("request", collect);
    await demo.getByRole("button", { name: "Respond" }).first().click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("heading", { name: "The Ceremony" })).toBeVisible();
    const amara = sheet.getByRole("group", { name: "Amara Reyes", exact: true });
    const sam = sheet.getByRole("group", { name: "Sam Reyes", exact: true });
    await amara.getByRole("button", { name: "Attending", exact: true }).click();
    await sam.getByRole("button", { name: "Not attending" }).click();
    await sheet.getByRole("button", { name: "Send RSVP" }).click();
    const confirmation = sheet.getByRole("heading", { name: /That.s the feeling/ });
    await expect(confirmation).toBeVisible();
    flow.check(
      "the demo's confirmation has no eyebrow over it",
      "",
      await eyebrowOver(confirmation),
    );
    await expect(sheet).toHaveAccessibleName(/That.s the feeling/);
    flow.check(
      "the demo confirms the reply",
      true,
      await sheet.getByText(/nothing is saved/).isVisible(),
    );
    page.off("request", collect);
    flow.check("requests the demo sent", "", sent.join(" "));
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });

  await flow.step("walk the journey's five tabs", async () => {
    const journey = page.locator("#journey");
    await journey.scrollIntoViewIfNeeded();
    flow.check(
      "the journey's tabs, in order",
      JOURNEY.map((step) => step.label).join(" "),
      (await journey.locator("label[for^='js-']").allTextContents())
        .map((text) => text.trim())
        .join(" "),
    );
    flow.check("the journey opens on the invitation", "invite", await visibleJourneyStep(page));
    for (const step of JOURNEY) {
      await journey.locator(`label[for="js-${step.id}"]`).click();
      flow.check(`the ${step.label} tab shows its panel`, step.id, await visibleJourneyStep(page));
      const panel = journey.locator(`[data-step="${step.id}"]`);
      flow.check(
        `the ${step.label} panel's heading`,
        step.heading,
        ((await panel.getByRole("heading", { level: 3 }).textContent()) ?? "").trim(),
      );
      flow.check(
        `the ${step.label} panel ${step.gold ? "is" : "is not"} marked Gold`,
        step.gold ? "Gold" : "",
        (await panel.locator("[data-tier]").allTextContents()).join(" ").trim(),
      );
      flow.check(
        `the ${step.label} panel says its data is a sample`,
        true,
        ((await panel.textContent()) ?? "").includes("Sample wedding"),
      );
    }
    await journey.locator('label[for="js-invite"]').click();
    await visibleJourneyStep(page);
  });

  await flow.step("read the plans", async () => {
    const pricing = page.locator("#pricing");
    await pricing.scrollIntoViewIfNeeded();
    const cards = await pricing.locator("[data-plan]").evaluateAll((articles) =>
      articles.map((article) => {
        const [name, price, cap] = ["[data-plan-name]", "[data-plan-price]", "[data-plan-cap]"].map(
          (part) => (article.querySelector(part)?.textContent ?? "").replace(/\s+/g, ""),
        );
        const vendors = [...article.querySelectorAll("li")]
          .map((item) => (item.textContent ?? "").trim())
          .filter((item) => /vendor/i.test(item));
        return { name: name ?? "", price: price ?? "", cap: cap ?? "", vendors };
      }),
    );
    flow.check(
      "each plan's name, price and guest cap",
      "Ivory, Free, 100 / Gold, A$99, 500 / Crimson, A$149, 1,000",
      cards.map((card) => `${card.name}, ${card.price}, ${card.cap}`).join(" / "),
    );
    flow.check(
      "Ivory lists the vendor directory and enquiries, and Crimson the couple's own vendors",
      "Ivory: Vendor directory, and enquiries to vendors / Gold: / Crimson: Your vendors in one place; Vendor quotes in your budget",
      cards.map((card) => `${card.name}: ${card.vendors.join("; ")}`.trim()).join(" / "),
    );
    const upgrade = (await pricing.locator("[data-plan-upgrade]").textContent()) ?? "";
    flow.check("the footnote prices the move from Gold to Crimson", true, upgrade.includes("A$50"));
    const faq = ((await page.locator("#faq").textContent()) ?? "").replace(/\s+/g, " ");
    flow.check(
      "the FAQ gives each plan the price and guest cap its card shows",
      "",
      cards
        .map(
          (card) =>
            `${card.name} is ${card.price === "Free" ? "free" : card.price} for up to ${card.cap} guests`,
        )
        .filter((phrase) => !faq.includes(phrase))
        .join(" / "),
    );
    flow.check(
      "the FAQ prices the move from Gold to Crimson as the footnote does",
      true,
      faq.includes(`from Gold, Crimson is ${upgrade.match(/A\$\d+/)?.[0] ?? "no price"}`),
    );
  });

  await flow.step("see the craft photograph served from the site itself", async () => {
    const photo = page.getByRole("img", { name: CRAFT_PHOTO, exact: true });
    await photo.scrollIntoViewIfNeeded();
    await expect
      .poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    const source = await photo.evaluate((img: HTMLImageElement) => img.currentSrc);
    flow.check(
      "the craft photograph loads from the landing site's own origin",
      ORIGINS.cireLanding,
      new URL(source).origin,
    );
    flow.check(
      "the craft photograph credits its photographer",
      "Photo: Jonathan Borba / Unsplash",
      (
        (await page.locator("figure", { has: photo }).locator("figcaption").textContent()) ?? ""
      ).trim(),
    );
  });

  await flow.step("fetch a craft photograph with a pixel for each one drawn", async () => {
    for (const [width, scale, fileWidth] of [
      [1920, 1, 480],
      [1920, 2, 854],
      [900, 1, 480],
      [390, 2, 720],
      [430, 2, 760],
    ] as const) {
      const at = `at ${width} px and ${scale}x`;
      const context = await browser.newContext({
        viewport: { width, height: 1080 },
        deviceScaleFactor: scale,
      });
      const sized = await flow.newPage(context);
      await sized.goto(HOME);
      const photo = sized.getByRole("img", { name: CRAFT_PHOTO, exact: true });
      await photo.scrollIntoViewIfNeeded();
      await expect
        .poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
        .toBe(true);
      const read = await photo.evaluate(async (img: HTMLImageElement) => {
        const file = new Image();
        file.src = img.currentSrc;
        await file.decode();
        const box = img.getBoundingClientRect();
        const cover = Math.max(box.width / file.naturalWidth, box.height / file.naturalHeight);
        return {
          file: file.naturalWidth,
          widest: Math.max(
            ...img.srcset
              .split(",")
              .map((entry) => parseInt(entry.trim().split(" ")[1] ?? "0", 10)),
          ),
          drawn: Math.round(cover * file.naturalWidth),
          sizes: Math.round(img.naturalWidth),
        };
      });
      flow.check(
        `${at} the photograph is drawn as wide as its sizes say, to the pixel`,
        true,
        Math.abs(read.drawn - read.sizes) <= 1,
      );
      flow.check(
        `${at} the photograph's file has a pixel for each one drawn, or is the widest`,
        true,
        read.file >= read.drawn * scale || read.file === read.widest,
      );
      flow.check(`${at} the photograph's file is this wide`, fileWidth, read.file);
      await context.close();
    }
  });

  await flow.step("read the page with JavaScript off", async () => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 1280, height: 900 },
    });
    const noScript = await context.newPage();
    await noScript.goto(HOME);
    flow.check(
      "with JavaScript off the hero opens sealed",
      "sealed",
      await visibleHeroState(noScript),
    );
    for (const state of HERO_STATES.slice(1)) {
      await noScript.locator(`#hero label[for="hs-${state.id}"]`).click();
      flow.check(
        `with JavaScript off the ${state.label} chip still switches`,
        state.id,
        await visibleHeroState(noScript),
      );
    }
    for (const step of JOURNEY.slice(1)) {
      await noScript.locator(`#journey label[for="js-${step.id}"]`).click();
      flow.check(
        `with JavaScript off the ${step.label} tab still switches`,
        step.id,
        await visibleJourneyStep(noScript),
      );
    }
    flow.check(
      "with JavaScript off the page has the same organiser links",
      organiserLinkCount,
      (await organiserHrefs(noScript)).length,
    );
    await noScript.locator("#cta").getByLabel("Your names").fill("Amara & Sam");
    flow.check(
      "with JavaScript off the claim link opens the portal with no name",
      PORTAL,
      (await noScript.locator("[data-claim-cta]").getAttribute("href")) ?? "",
    );
    await context.close();
  });

  await flow.step("read the page with JavaScript off, each stylesheet last in turn", async () => {
    const stylesheets = await page
      .locator('link[rel="stylesheet"]')
      .evaluateAll((links: HTMLLinkElement[]) => links.map((link) => link.href));
    flow.check("the page links more than one stylesheet", true, stylesheets.length > 1);
    for (const [index, last] of stylesheets.entries()) {
      const when = `with JavaScript off and stylesheet ${index + 1} last`;
      const context = await browser.newContext({
        javaScriptEnabled: false,
        viewport: { width: 1280, height: 900 },
      });
      const noScript = await context.newPage();
      const held = Promise.withResolvers<void>();
      await noScript.route(last, async (route) => {
        await held.promise;
        await route.continue();
      });
      await noScript.goto(HOME, { waitUntil: "domcontentloaded" });
      await expect.poll(() => linkedStylesheetsIn(noScript)).toBe(stylesheets.length - 1);
      // WARNING: this read is the test: without a layout before the last stylesheet, no phone can come up empty.
      await noScript.locator("body").boundingBox();
      held.resolve();
      await noScript.waitForLoadState("load");
      flow.check(`${when} the hero opens sealed`, "sealed", await visibleHeroState(noScript));
      for (const step of JOURNEY) {
        await noScript.locator(`#journey label[for="js-${step.id}"]`).click();
        flow.check(
          `${when} the ${step.label} tab draws its phone`,
          step.id,
          await journeyPhoneDrawn(noScript),
        );
      }
      await context.close();
    }
  });

  await flow.step("ask for reduced motion", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#hero").scrollIntoViewIfNeeded();
    const seconds = await page
      .locator('#hero [data-state="sealed"]')
      .evaluate((screen) => parseFloat(getComputedStyle(screen).transitionDuration));
    flow.check("with reduced motion the hero's screens switch at once", true, seconds < 0.01);
    await page.emulateMedia({ reducedMotion: "no-preference" });
  });

  await flow.step("lay out at phone and tablet width", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(HOME);
    await expect(
      page.getByRole("heading", { name: "Invitations worthy of the moment", level: 1 }),
    ).toBeVisible();
    flow.check("at 390 px nothing pans sideways", false, await overflowsSideways(page));
    flow.check("at 390 px the nav's marks end before its action", true, await navRowFits(page));
    const middle = await page.locator('#hero [data-fan="centre"]').boundingBox();
    flow.check(
      "at 390 px the invitation phone sits inside the screen",
      true,
      middle !== null && middle.x >= 0 && middle.x + middle.width <= 390,
    );
    const cta = await page
      .locator("#hero")
      .getByRole("link", { name: "Create your invitation" })
      .boundingBox();
    flow.check(
      "at 390 x 844 the primary call to action is above the fold",
      true,
      cta !== null && cta.y + cta.height <= 844,
    );
    flow.check(
      "at 390 px the outer pair of phones is not drawn",
      "none none",
      (
        await page
          .locator('#hero [data-fan^="far-"]')
          .evaluateAll((phones) => phones.map((phone) => getComputedStyle(phone).display))
      ).join(" "),
    );
    const chipHeights = await page
      .locator("#hero label[for^='hs-']")
      .evaluateAll((labels) => labels.map((label) => label.getBoundingClientRect().height));
    flow.check(
      "at 390 px every chip is at least 44 px tall",
      true,
      chipHeights.length === 4 && chipHeights.every((height) => height >= 44),
    );
    await page.setViewportSize({ width: 768, height: 1024 });
    flow.check("at 768 px nothing pans sideways", false, await overflowsSideways(page));
    await page.setViewportSize({ width: 320, height: 640 });
    flow.check("at 320 px the nav's marks end before its action", true, await navRowFits(page));
    flow.check("at 320 px the nav draws both marks", 2, await visibleMarks(page));
  });

  await flow.step(
    "read the site on a 320 px screen, at the browser's text size, half again and twice it",
    async () => {
      await page.setViewportSize({ width: 320, height: 640 });
      for (const [size, rootSize] of [
        ["100%", 16],
        ["150%", 24],
        ["200%", 32],
      ] as const) {
        const at = `at 320 px with the browser's text at ${size}`;
        await browserTextSize(page, rootSize);
        await page.goto(HOME);
        flow.check(
          `${at} the page's root size follows it`,
          `${rootSize}px`,
          await page.locator("html").evaluate((html) => getComputedStyle(html).fontSize),
        );
        flow.check(
          `${at} nothing ends past the screen`,
          "",
          (await pastTheScreen(page)).join(", "),
        );
        flow.check(
          `${at} the journey's dashboard cuts no word and none leaves its box`,
          "",
          (await pastTheirBox(page)).join(", "),
        );
        flow.check(
          `${at} each journey tab is on the screen when it takes focus`,
          "",
          (await tabsLostToFocus(page)).join(", "),
        );
        const demo = page.locator("#see-it-live");
        await demo.scrollIntoViewIfNeeded();
        await expect(demo.locator("astro-island:not([ssr])")).toHaveCount(1);
        await demo.getByRole("button", { name: "Respond" }).first().click();
        const sheet = page.getByRole("dialog");
        await expect(sheet.getByRole("button", { name: "Send RSVP" })).toBeVisible();
        flow.check(
          `${at} nothing in the demo's reply sheet ends past the screen`,
          "",
          (await pastTheScreen(page)).join(", "),
        );
        await page.keyboard.press("Escape");
        await expect(sheet).toBeHidden();
        for (const path of ["privacy/", "terms/"]) {
          await page.goto(`${HOME}${path}`);
          flow.check(
            `${at} nothing on /${path} ends past the screen`,
            "",
            (await pastTheScreen(page)).join(", "),
          );
        }
      }
      await page.goto(HOME);
      await atRest(page);
      flow.check(
        "at 320 px with the browser's text at 200% the nav draws one mark",
        1,
        await visibleMarks(page),
      );
      flow.check(
        "at 320 px with the browser's text at 200% the nav's action ends on the screen",
        true,
        await page
          .locator("[data-site-nav] a")
          .last()
          .evaluate((link) => {
            const text = document.createRange();
            text.selectNodeContents(link);
            return [...text.getClientRects()].every((line) => line.right <= innerWidth);
          }),
      );
    },
  );

  await flow.step("read the page on a 1024 px screen at twice the text size", async () => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto(HOME);
    flow.check(
      "at 1024 px with the browser's text at 200% the plans take one column",
      1,
      await page
        .locator("#pricing .plans")
        .evaluate((plans) => getComputedStyle(plans).gridTemplateColumns.split(" ").length),
    );
    flow.check(
      "at 1024 px with the browser's text at 200% the outer pair of phones is not drawn",
      "none none",
      (
        await page
          .locator('#hero [data-fan^="far-"]')
          .evaluateAll((phones) => phones.map((phone) => getComputedStyle(phone).display))
      ).join(" "),
    );
    flow.check(
      "at 1024 px with the browser's text at 200% nothing ends past the screen",
      "",
      (await pastTheScreen(page)).join(", "),
    );
    await browserTextSize(page, 16);
  });

  await flow.step("screenshot the page, each hero state and each journey tab", async () => {
    mkdirSync(SHOTS, { recursive: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(HOME);
    await readyForScreenshot(page);
    await page.screenshot({
      path: resolve(SHOTS, "home-390.png"),
      fullPage: true,
      animations: "disabled",
    });
    for (const state of HERO_STATES) {
      await page.locator(`#hero label[for="hs-${state.id}"]`).click();
      await visibleHeroState(page);
      await page.locator("#hero").screenshot({
        path: resolve(SHOTS, `hero-${state.id}-390.png`),
        animations: "disabled",
      });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(HOME);
    await readyForScreenshot(page);
    await page.screenshot({
      path: resolve(SHOTS, "home-1280.png"),
      fullPage: true,
      animations: "disabled",
    });
    for (const step of JOURNEY) {
      await page.locator(`#journey label[for="js-${step.id}"]`).click();
      await visibleJourneyStep(page);
      await page.locator("#journey").screenshot({
        path: resolve(SHOTS, `journey-${step.id}-1280.png`),
        animations: "disabled",
      });
    }
    await page.locator("#hero").scrollIntoViewIfNeeded();
    await page.locator('#hero label[for="hs-sealed"]').click();
    await visibleHeroState(page);
    await page.evaluate(() => window.scrollTo(0, 0));
  });
});
