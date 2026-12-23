import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { CIRE_GUEST, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { badgeTip, consentLink, demoPair, guestSheet, replyKey } from "../support/cire-buttons";
import { eyebrowOver } from "../support/cire-eyebrows";
import { builderFeedback, landingFeedback } from "../support/cire-feedback";
import { builderForms, claimForms, demoForms, hostForms, sheetForms } from "../support/cire-forms";
import { navSurfaces } from "../support/cire-nav";
import { builderPreviewWave } from "../support/cire-preview-wave";
import {
  addGuestFaq,
  builderSurfaces,
  guestFaqSurfaces,
  hostSurfaces,
  landingSurfaces,
  loginSurfaces,
  overviewSurfaces,
  removeGuestFaq,
  wordmarkSwap,
} from "../support/cire-surfaces";
import {
  claimFromOrganiserAddress,
  expect,
  sitePaths,
  signInToCireHost,
  test,
  type Flow,
} from "../support/fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "cire-soft-shapes");
const WIDTHS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
] as const;
const SCHEMES = ["light", "dark"] as const;

const { weddingId, slug, code, guestName } = CIRE_GUEST;
const HOST = `${ORIGINS.cireHost}/#/w/${weddingId}`;
const INVITE = `${ORIGINS.cireInvites}/cire/invite?slug=${slug}`;
const CLAIM_URL = `${ORIGINS.cireApi}/api/claim`;
const FRAME_URL = `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/invite/frame`;
const EVENT = "Reception";

type Scheme = (typeof SCHEMES)[number];

function corner(target: Locator): Promise<{ radius: string; height: number; transform: string }> {
  return target.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      radius: style.borderTopLeftRadius,
      height: el.getBoundingClientRect().height,
      transform: style.textTransform,
    };
  });
}

const PILL = "a pill";
const BUTTON = `${PILL}, label as written`;

async function pillShape(target: Locator): Promise<string> {
  const { radius, height } = await corner(target);
  const r = Number.parseFloat(radius);
  return r >= height / 2 && r > 16 ? PILL : `${radius} on ${height}px`;
}

async function buttonShape(target: Locator): Promise<string> {
  const { transform } = await corner(target);
  const label = transform === "none" ? "label as written" : `label ${transform}`;
  return `${await pillShape(target)}, ${label}`;
}

const FILTER = "28px, round ends at the 14px corner";
const FORM_FIELD = "34px, the 14px corner short of a pill";

async function fieldShape(target: Locator): Promise<string> {
  const { radius, height } = await corner(target);
  const r = Number.parseFloat(radius);
  if (radius === "14px" && height === 28 && r >= height / 2) return FILTER;
  if (radius === "14px" && height === 34 && r < height / 2) return FORM_FIELD;
  return `${radius} on ${height}px`;
}

async function radiusOf(target: Locator): Promise<string> {
  return (await corner(target)).radius;
}

async function shootAll(
  page: Page,
  view: string,
  settle: (scheme: Scheme) => Promise<void>,
): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
  for (const size of WIDTHS) {
    for (const colorScheme of SCHEMES) {
      await page.setViewportSize(size);
      await page.emulateMedia({ colorScheme });
      await page.mouse.move(0, 0);
      await settle(colorScheme);
      await page.screenshot({
        path: resolve(SHOTS, `${view}-${size.width}-${colorScheme}.png`),
        animations: "disabled",
      });
    }
  }
}

const hostTheme = (page: Page) => async (scheme: Scheme) => {
  await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
};

async function galaPreview(page: Page): Promise<void> {
  const [, desktop] = WIDTHS;
  await page.setViewportSize(desktop);
  await expect(page.getByTestId("preview-frame")).toHaveText("Gala frame");
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    await hostTheme(page)(colorScheme);
    await page.getByRole("figure", { name: "Invite preview" }).scrollIntoViewIfNeeded();
    await page.screenshot({
      path: resolve(SHOTS, `host-builder-gala-${desktop.width}-${colorScheme}.png`),
      animations: "disabled",
    });
  }
}

async function eventNamePopover(flow: Flow, page: Page): Promise<void> {
  const head = page
    .locator("[data-edit-card] [data-head-strip] button[aria-label^='Event: ']")
    .first();
  const panel = page.locator('[data-slot="popover-content"]');
  await page.setViewportSize(WIDTHS[1]);
  await flow.step("guest editor: open a cut-short event name", async () => {
    await head.focus();
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await expect(panel).toBeFocused();
  });
  flow.check(
    "guest editor: the event name's panel holds the whole name",
    (await head.getAttribute("aria-label")) ?? "no head",
    `Event: ${(await panel.textContent()) ?? ""}`,
  );
  flow.check(
    "guest editor: the cut-short head says it is open",
    "true",
    (await head.getAttribute("aria-expanded")) ?? "missing",
  );
  await flow.step("guest editor: close the event name with Escape", async () => {
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(head).toBeFocused();
  });
}

async function atEachWidth(page: Page, measure: (width: number) => Promise<void>): Promise<void> {
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: "light" });
    await measure(size.width);
  }
}

function boxOf(
  target: Locator,
): Promise<{ left: number; right: number; width: number; height: number }> {
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, width: r.width, height: r.height };
  });
}

async function editBarHoldsStill(flow: Flow, page: Page, addHousehold: Locator): Promise<void> {
  const bar = page.locator("[data-view-bar]");
  const divider = bar.locator("[data-bar-divider]");
  const modes = page.getByRole("radiogroup", { name: "How do you want to edit?" });
  const inBar = bar.getByRole("button", { name: "Add household", exact: true });
  const still = (a: { left: number; width: number }, b: { left: number; width: number }) =>
    Math.abs(a.left - b.left) <= 0.5 && Math.abs(a.width - b.width) <= 0.5;
  await atEachWidth(page, async (width) => {
    await expect(addHousehold).toBeVisible();
    flow.check(`edit bar at ${width}: Add household is in the view bar`, 1, await inBar.count());
    const editor = await boxOf(modes);
    const editorBar = await boxOf(bar);
    const add = await boxOf(addHousehold);
    flow.check(
      `edit bar at ${width}: Add household sits left of the divider`,
      true,
      add.right <= (await boxOf(divider)).left,
    );
    await flow.step(`edit bar at ${width}: choose Spreadsheet import`, async () => {
      await modes.getByRole("radio", { name: "Spreadsheet import" }).click();
      await expect(addHousehold).toBeHidden();
    });
    flow.check(
      `edit bar at ${width}: the mode switch stays put in import`,
      true,
      still(editor, await boxOf(modes)),
    );
    flow.check(
      `edit bar at ${width}: the bar keeps its height in import`,
      true,
      Math.abs(editorBar.height - (await boxOf(bar)).height) <= 0.5,
    );
    await flow.step(`edit bar at ${width}: choose Web editor`, async () => {
      await modes.getByRole("radio", { name: "Web editor" }).click();
      await expect(addHousehold).toBeVisible();
    });
    flow.check(
      `edit bar at ${width}: Add household is back in the view bar`,
      1,
      await inBar.count(),
    );
    flow.check(
      `edit bar at ${width}: the mode switch stays put back in the editor`,
      true,
      still(editor, await boxOf(modes)),
    );
    flow.check(
      `edit bar at ${width}: Add household is back left of the divider`,
      true,
      (await boxOf(addHousehold)).right <= (await boxOf(divider)).left,
    );
  });
}

async function inviteViews(flow: Flow, guest: Page, design: "classic" | "gala"): Promise<void> {
  const card = guest
    .getByRole("article")
    .filter({ has: guest.getByRole("heading", { name: EVENT, exact: true }) });
  const respond = card.getByRole("button", { name: "Respond", exact: true });
  const sheet = guest.getByRole("dialog");

  await flow.step(`${design}: shoot the top of the invitation and the ${EVENT} card`, async () => {
    await expect(respond).toBeVisible();
    await shootAll(guest, `invite-${design}-top`, async () => {
      await guest.evaluate(() => window.scrollTo(0, 0));
      await expect.poll(() => guest.evaluate(() => window.scrollY)).toBe(0);
    });
    await shootAll(guest, `invite-${design}`, async () => {
      await card.scrollIntoViewIfNeeded();
      await expect(card).toBeInViewport();
    });
  });
  const email = guest.getByRole("textbox", { name: `Your email, ${guestName}` });
  await atEachWidth(guest, async (width) => {
    flow.check(`${design} at ${width}: the email field's corner`, "14px", await radiusOf(email));
    flow.check(`${design} at ${width}: the event card's corner`, "16px", await radiusOf(card));
    flow.check(
      `${design} at ${width}: Respond's corner and label`,
      BUTTON,
      await buttonShape(respond),
    );
  });

  await flow.step(`${design}: open the ${EVENT} RSVP sheet, Attending, Other`, async () => {
    await respond.click();
    await expect(sheet.getByRole("heading", { name: `Respond, ${EVENT}` })).toBeVisible();
    const attending = sheet.getByRole("button", { name: "Attending", exact: true });
    await attending.click();
    await expect(attending).toHaveAttribute("aria-pressed", "true");
    const other = sheet.getByRole("checkbox", { name: "Other", exact: true });
    await sheet
      .locator("label")
      .filter({ has: guest.getByRole("checkbox", { name: "Other", exact: true }) })
      .click();
    await expect(other).toBeChecked();
    await expect(sheet.getByRole("textbox", { name: "Anything else" })).toBeVisible();
  });
  await guestSheet(flow, guest, sheet, design);
  await sheetForms(flow, guest, sheet, design);

  const field = sheet.getByRole("textbox", { name: "Anything else" });
  const save = sheet.getByRole("button", { name: "Save", exact: true });
  await atEachWidth(guest, async (width) => {
    flow.check(
      `${design} sheet at ${width}: the text field's corner`,
      "14px",
      await radiusOf(field),
    );
    flow.check(
      `${design} sheet at ${width}: Save's corner and label`,
      BUTTON,
      await buttonShape(save),
    );
  });

  await flow.step(`${design}: shoot the RSVP sheet`, async () => {
    await shootAll(guest, `invite-${design}-rsvp`, async () => {
      await field.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await expect(field).toBeInViewport({ ratio: 1 });
      await expect(save).toBeInViewport();
    });
  });
}

test("cire-soft-shapes", async ({ page, context, flow }) => {
  test.slow();
  await claimFromOrganiserAddress(context);
  await loginSurfaces(flow, page);
  await signInToCireHost(flow, page);
  const weddingName = page
    .getByRole("button", { name: /Cire Wedding/ })
    .getByText("Cire Wedding", { exact: true });
  await flow.step("see the wedding list", async () => {
    await expect(weddingName).toBeVisible({ timeout: 60_000 });
  });
  flow.check("wedding list: no eyebrow over a wedding's name", "", await eyebrowOver(weddingName));
  flow.check(
    "wedding list: the slug under a wedding's name",
    "cire-wedding",
    await weddingName.evaluate((el) => el.nextElementSibling?.textContent?.trim() ?? ""),
  );
  await wordmarkSwap(flow, page);

  const guestsCard = page.getByText("Guests & events", { exact: true }).locator("xpath=..");
  await flow.step("open the sample wedding's overview", async () => {
    await page.goto(HOST);
    await expect(guestsCard).toBeVisible({ timeout: 60_000 });
  });
  await atEachWidth(page, async (width) => {
    flow.check(
      `overview at ${width}: the Guests card's corner`,
      "16px",
      await radiusOf(guestsCard),
    );
  });
  await overviewSurfaces(flow, page);

  const preview = page.getByRole("button", { name: "Preview invite" });
  const checkPreview = async (view: string, width: number) => {
    if (width === WIDTHS[0].width) {
      flow.check(`${view} at ${width}: Preview invite's corner`, PILL, await pillShape(preview));
    } else {
      flow.check(
        `${view} at ${width}: Preview invite's corner and label`,
        BUTTON,
        await buttonShape(preview),
      );
    }
  };
  const guestSearch = page.getByRole("searchbox", { name: "Search guests" });
  await flow.step("open the guest list", async () => {
    await page.getByRole("button", { name: "Open the guest list" }).click();
    await expect(guestSearch).toBeVisible();
  });
  flow.check(
    "guest list: no eyebrow over the panel's heading",
    "",
    await eyebrowOver(page.getByRole("heading", { name: "Households, invites & RSVPs" })),
  );
  await atEachWidth(page, async (width) => {
    await checkPreview("guest list", width);
    flow.check(`guest list at ${width}: the search field`, FILTER, await fieldShape(guestSearch));
  });
  await flow.step("shoot the guest list", () => shootAll(page, "host-guests", hostTheme(page)));

  const householdName = page.getByRole("textbox", { name: "Household name" }).first();
  const firstName = page.getByRole("textbox", { name: "First name" }).first();
  const addHousehold = page.getByRole("button", { name: "Add household", exact: true });
  const addGuest = page.getByRole("button", { name: "Add guest", exact: true }).first();
  const deleteHousehold = page
    .getByRole("button", { name: "Delete household", exact: true })
    .first();
  await flow.step("open the guest editor", async () => {
    await page.goto(`${HOST}/guests/edit`);
    await expect(householdName).toBeVisible({ timeout: 60_000 });
    await expect(addHousehold).toBeVisible();
  });
  flow.check(
    "guest editor: no eyebrow over the panel's heading",
    "",
    await eyebrowOver(page.getByRole("heading", { name: "Edit households & guests" })),
  );
  await atEachWidth(page, async (width) => {
    flow.check(
      `guest editor at ${width}: the household name field`,
      FORM_FIELD,
      await fieldShape(householdName),
    );
    flow.check(
      `guest editor at ${width}: the first name field`,
      FORM_FIELD,
      await fieldShape(firstName),
    );
    flow.check(
      `guest editor at ${width}: Add household's height`,
      28,
      (await corner(addHousehold)).height,
    );
    flow.check(
      `guest editor at ${width}: Delete household's height`,
      34,
      (await corner(deleteHousehold)).height,
    );
    flow.check(`guest editor at ${width}: Add guest's height`, 34, (await corner(addGuest)).height);
  });
  await flow.step("shoot the guest editor", () =>
    shootAll(page, "host-guest-editor", hostTheme(page)),
  );
  await eventNamePopover(flow, page);

  const rsvpSearch = page.getByRole("searchbox", { name: /^Search .+ guests$/ });
  await flow.step("open the RSVP table", async () => {
    await page.goto(`${HOST}/guests/rsvps`);
    await expect(page.getByRole("tablist", { name: "Events" })).toBeVisible();
    await expect(rsvpSearch).toBeVisible();
  });
  const rsvpSort = page.getByRole("combobox", { name: "Sort guests" });
  await atEachWidth(page, async (width) => {
    await checkPreview("RSVP table", width);
    flow.check(`RSVP table at ${width}: the search field`, FILTER, await fieldShape(rsvpSearch));
    if (width === WIDTHS[0].width) {
      flow.check(`RSVP table at ${width}: the sort select`, FILTER, await fieldShape(rsvpSort));
    }
  });
  await flow.step("shoot the RSVP table", () => shootAll(page, "host-rsvps", hostTheme(page)));
  await replyKey(flow, page);
  await badgeTip(flow, page);

  await hostSurfaces(flow, page);
  await hostForms(flow, page, HOST);

  await flow.step("open the guest editor again", async () => {
    await page.goto(`${HOST}/guests/edit`);
    await page.getByRole("radio", { name: "Web editor" }).click({ timeout: 60_000 });
    await expect(addHousehold).toBeVisible();
  });
  await editBarHoldsStill(flow, page, addHousehold);

  const design = (name: "Classic" | "Gala") =>
    page
      .getByRole("radiogroup", { name: "Invite frame" })
      .getByRole("radio", { name: new RegExp(`^${name}`) });
  const portal = sitePaths(page, ORIGINS.cireHost);
  const FRAME_FILES = ["gallery", "gala/preview", "atelier/preview"];
  const frameFiles = () =>
    FRAME_FILES.filter((file) => portal.includes(`/src/components/invite/frames/${file}.tsx`)).join(
      ", ",
    );
  await flow.step("open the invite designs", async () => {
    await page.goto(`${HOST}/invite/template`);
    await expect(design("Classic")).toBeVisible({ timeout: 60_000 });
  });
  flow.check(
    "the sample wedding starts on Classic",
    "true",
    (await design("Classic").getAttribute("aria-checked")) ?? "missing",
  );
  await builderSurfaces(flow, page, design);
  await builderForms(flow, page);
  await builderFeedback(flow, page);
  await builderPreviewWave(flow, page, ORIGINS.cireHost, weddingId);
  await navSurfaces(flow, page, HOST);

  const landing = await flow.newPage(context);
  const main = landing.getByRole("main");
  const hero = main.locator("#hero");
  const create = hero.getByRole("link", { name: "Create your invitation", exact: true });
  const live = hero.getByRole("link", { name: "See a live invite", exact: true });
  await flow.step("open the marketing site", async () => {
    await landing.goto(ORIGINS.cireLanding);
    await expect(create).toBeVisible({ timeout: 60_000 });
  });
  await atEachWidth(landing, async (width) => {
    flow.check(
      `landing at ${width}: Create your invitation's corner and label`,
      BUTTON,
      await buttonShape(create),
    );
    flow.check(
      `landing at ${width}: See a live invite's corner and label`,
      BUTTON,
      await buttonShape(live),
    );
  });
  await flow.step("shoot the marketing site's top", () =>
    shootAll(landing, "landing-top", async () => {
      await landing.evaluate(() => window.scrollTo(0, 0));
      await expect.poll(() => landing.evaluate(() => window.scrollY)).toBe(0);
    }),
  );
  await landingSurfaces(flow, landing);

  const demoRespond = landing.getByRole("article").first().getByRole("button", {
    name: "Respond",
    exact: true,
  });
  const demo = landing.getByRole("dialog");
  const demoField = demo.getByRole("textbox", { name: "Anything else" });
  await flow.step("open the demo's Respond sheet, Attending, Other", async () => {
    await landing.setViewportSize(WIDTHS[0]);
    await demoRespond.scrollIntoViewIfNeeded();
    await expect(async () => {
      await demoRespond.click();
      await expect(demo).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await demo.getByRole("button", { name: "Attending", exact: true }).first().click();
    await demo
      .locator("label")
      .filter({ has: landing.getByRole("checkbox", { name: "Other", exact: true }) })
      .first()
      .click();
    await expect(demoField.first()).toBeVisible();
  });
  flow.check(
    "landing: no eyebrow over the demo sheet's heading",
    "",
    await eyebrowOver(demo.getByRole("heading", { name: /^Respond, / })),
  );
  await demoPair(flow, landing, demo);
  await demoForms(flow, landing, demo);
  flow.check(
    "landing at 390: the demo sheet holds its contents",
    true,
    await demo.evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  flow.check(
    "landing at 390: the demo's Anything else field's corner",
    "14px",
    await radiusOf(demoField.first()),
  );
  await flow.step("shoot the demo's Respond sheet", () =>
    shootAll(landing, "landing-demo", async () => {
      await demoField.first().evaluate((el) => el.scrollIntoView({ block: "center" }));
      await expect(demoField.first()).toBeInViewport();
    }),
  );
  await landingFeedback(flow, landing, demo);
  await landing.close();

  await claimForms(flow, context, INVITE);
  const faqIds = await addGuestFaq(flow, page);
  const guest = await flow.newPage(context);
  try {
    const served = sitePaths(guest, ORIGINS.cireInvites);
    const claimed = await flow.step(`open ${guestName}'s invitation from its link`, async () => {
      const response = guest.waitForResponse(
        (r) => r.url() === CLAIM_URL && r.request().method() === "POST",
      );
      await guest.goto(`${INVITE}&code=${code}`);
      const status = (await response).status();
      await expect(guest.getByText(`Answering as ${guestName}`)).toBeVisible();
      return status;
    });
    flow.check(`claim with ${guestName}'s code`, 200, claimed);

    const prompt = guest.getByRole("dialog", { name: "Privacy choices" });
    await flow.step("see the consent prompt", async () => {
      await expect(prompt).toBeVisible({ timeout: 60_000 });
    });
    await consentLink(flow, prompt);
    await flow.step("decline optional storage", async () => {
      await prompt.getByRole("button", { name: "Reject all" }).click();
      await expect(prompt).toBeHidden();
    });
    const designModules = (name: string, from = 0) =>
      served.slice(from).some((path) => path.includes(`/src/frames/${name}/`));
    flow.check("Classic's modules served", true, designModules("classic"));
    flow.check("Gala's modules not served", false, designModules("gala"));

    await guestFaqSurfaces(flow, guest, "classic");
    await inviteViews(flow, guest, "classic");

    const switchTo = async (name: "Classic" | "Gala") => {
      const response = page.waitForResponse(
        (r) => r.url() === FRAME_URL && r.request().method() === "PUT",
      );
      await design(name).click();
      const status = (await response).status();
      await expect(design(name)).toHaveAttribute("aria-checked", "true");
      return status;
    };
    const switchBack = async () =>
      flow.check(
        "the organiser switches the wedding back to Classic",
        200,
        await flow.step("switch back to Classic", () => switchTo("Classic")),
      );

    flow.check(
      "on Classic, the builder loads the gallery and no other frame's preview",
      "gallery",
      frameFiles(),
    );
    try {
      flow.check(
        "the organiser switches the wedding to Gala",
        200,
        await flow.step("switch to Gala", () => switchTo("Gala")),
      );
      await flow.step("the builder's preview turns to Gala", () => galaPreview(page));
      flow.check(
        "on Gala, the builder loads that frame's preview and not Atelier's",
        "gallery, gala/preview",
        frameFiles(),
      );

      const sinceReload = served.length;
      const restored = await flow.step("reload the invitation", async () => {
        const session = guest.waitForResponse(
          (r) => r.url().startsWith(`${CLAIM_URL}/session`) && r.request().method() === "GET",
        );
        await guest.goto(INVITE);
        const status = (await session).status();
        await expect(guest.getByText(`Answering as ${guestName}`)).toBeVisible();
        return status;
      });
      flow.check(`${guestName}'s session restored from the claim's cookie`, 200, restored);
      flow.check("Gala's modules served", true, designModules("gala", sinceReload));
      flow.check("Classic's modules not served", false, designModules("classic", sinceReload));

      await guestFaqSurfaces(flow, guest, "gala");
      await inviteViews(flow, guest, "gala");
    } catch (error) {
      const classicChosen = await design("Classic")
        .getAttribute("aria-checked")
        .catch(() => null);
      if (classicChosen !== "true") await switchBack().catch(() => undefined);
      throw error;
    }

    await switchBack();
  } catch (error) {
    await removeGuestFaq(flow, page, faqIds).catch(() => undefined);
    throw error;
  }
  await removeGuestFaq(flow, page, faqIds);

  await guest.setViewportSize(WIDTHS[0]);
  await guest.emulateMedia({ colorScheme: "light" });
  flow.finalPage = guest;
});
