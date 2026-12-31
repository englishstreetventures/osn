import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Browser, BrowserContext, Locator, Page, Route } from "@playwright/test";

import { CIRE_ORGANISER, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { expect, type Flow } from "./fixtures";
import { holdOrganiserSession, type SessionHolder } from "./organiser-session";
import { settled } from "./settled";

const INBOX = `${ORIGINS.support}/`;
const API = `${ORIGINS.cireApi}/api/support`;
const SUMMARY = (url: URL): boolean => url.href.startsWith(`${API}?`);
const TICKETS = `${API}/tickets`;

const HOST_TEXT =
  "The venue moved our start time and the checklist still counts down to the old one. Where do I change it?";
const HOST_AGAIN = "Found it, thank you. Does the invite change too?";
const HOST_ANSWER =
  "Open Events, then the ceremony, and change its start time there.\n\nThe checklist follows it.";
const VENDOR_TEXT = "A couple asked for our winter rates. Can a listing hold two price guides?";
const GENERAL_TEXT = "Can two of us share one sign-in?";

const SIZES = [
  { device: "laptop", width: 1280, height: 800 },
  { device: "phone", width: 390, height: 844 },
] as const;

async function shootHelp(flow: Flow, page: Page, view: string, at?: Locator): Promise<void> {
  await flow.step(`${view}: pictures at two widths, light and dark`, async () => {
    const dir = resolve(SCREENSHOT_DIR, "help");
    mkdirSync(dir, { recursive: true });
    const before = page.viewportSize();
    const wide: string[] = [];
    await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
    await page.mouse.move(0, 0);
    await expect(page.locator(".ui-toast")).toHaveCount(0);
    await page.evaluate(() => {
      for (const element of document.querySelectorAll('time, [translate="no"]')) {
        const words = element.firstChild;
        if (!(words instanceof Text)) continue;
        if (element.matches("time")) words.data = "30 December 2026";
        else if (/^CS-[A-Z0-9]+$/.test(words.data)) words.data = "CS-7K4M2Q";
      }
    });
    for (const { device, width, height } of SIZES) {
      await page.setViewportSize({ width, height });
      await at?.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await settled(page);
        await page.screenshot({
          path: resolve(dir, `${view}-${device}-${colorScheme}.png`),
          animations: "disabled",
        });
      }
      const beyond = await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth - clientWidth;
      });
      if (beyond > 0) wide.push(`${device} ${beyond}px`);
    }
    await page.emulateMedia({ colorScheme: "light" });
    if (before) await page.setViewportSize(before);
    flow.check(`${view}: pixels past the page's edge`, "none", wide.join(", ") || "none");
  });
}

/** Deletes a ticket in the inbox, as the owner does, so that the inbox is left as it was found. */
export async function deleteInInbox(owner: Page, ticketId: string): Promise<void> {
  await owner.goto(`${INBOX}tickets/${ticketId}`);
  await owner.getByRole("link", { name: "Delete this ticket" }).click();
  await owner.getByRole("button", { name: "Delete the ticket" }).click();
  await expect(owner.getByRole("heading", { name: "Waiting", exact: true })).toBeVisible();
}

async function deleteAll(owner: Page, tickets: Iterable<string>): Promise<void> {
  // oxlint-disable-next-line no-await-in-loop -- one page deletes them, one at a time
  for (const id of tickets) await deleteInInbox(owner, id);
}

interface Opened {
  readonly id: string;
  readonly reference: string;
}

const helpBox = (page: Page) => page.getByRole("textbox", { name: "How can we help?" });
const addressBox = (page: Page) => page.getByRole("textbox", { name: /^Your email address/ });
const requestRow = (page: Page, name: RegExp) =>
  page.getByRole("region", { name: "Help", exact: true }).getByRole("button", { name });
const askHere = (page: Page) => page.getByRole("button", { name: "Help with this page" });

async function askInGeneral(
  flow: Flow,
  page: Page,
  view: string,
  fill?: () => Promise<void>,
): Promise<void> {
  const boxes = await flow.step(`${view}: ask for help from the Help page`, async () => {
    await page
      .getByRole("region", { name: "Help", exact: true })
      .getByRole("button", { name: "Ask for help", exact: true })
      .click();
    await expect(helpBox(page)).toBeVisible();
    return page.getByText("What this is about", { exact: true }).count();
  });
  flow.check(`${view}: the form names no page it is about`, 0, boxes);
  await shootHelp(flow, page, view);
  await fill?.();
  await flow.step(`${view}: close the form`, async () => {
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(helpBox(page)).toBeHidden();
  });
}

const HOST_FORM = (url: URL): boolean =>
  url.origin === ORIGINS.cireHost && url.pathname.endsWith("/components/HelpDialog.tsx");

const VENDOR_FORM = (url: URL): boolean =>
  url.origin === ORIGINS.cireVendor && url.pathname.endsWith("/help/help-form.tsx");

const isNewTicket = (url: string, method: string) => method === "POST" && url === TICKETS;

async function sendUnanswered(page: Page, meet: (route: Route) => Promise<void>) {
  const refuse = (route: Route) =>
    route.request().method() === "POST" ? meet(route) : route.fallback();
  await page.route(TICKETS, refuse);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator(":focus")).toContainText("We couldn't send this.");
  await page.unroute(TICKETS, refuse);
  return {
    text: await helpBox(page).inputValue(),
    address: await addressBox(page).inputValue(),
    writeTo: (await page.getByRole("link", { name: /@/ }).getAttribute("href")) ?? "none",
  };
}

type Note = (ticket: Opened) => void;

async function sendRequest(page: Page, note: Note) {
  const answered = page.waitForResponse((r) => isNewTicket(r.url(), r.request().method()));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await answered;
  const asked = response.request().postDataJSON() as Record<string, string | undefined>;
  const ticket = (await response.json()) as Opened;
  note(ticket);
  await expect(page.getByRole("region", { name: /^Your message is sent\./ })).toBeFocused();
  await expect(page.getByText(ticket.reference, { exact: true })).toBeVisible();
  return { status: response.status(), asked, ticket };
}

const openMenu = async (page: Page, name: string) => {
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
};

async function waysToHelp(
  page: Page,
  { url, ready, summary }: { url: string; ready: string; summary: (route: Route) => Promise<void> },
): Promise<number> {
  await page.route(SUMMARY, summary);
  const asked = page.waitForRequest((r) => r.url().startsWith(`${API}?`));
  await page.goto("about:blank");
  await page.goto(url);
  await expect(page.getByText(ready).first()).toBeVisible({ timeout: 60_000 });
  await (await asked).response();
  await openMenu(page, "Account menu");
  const ways = await page.getByRole("button", { name: /help/i }).count();
  const rows = await page.getByRole("menuitem", { name: /help/i }).count();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toHaveCount(0);
  await page.unroute(SUMMARY, summary);
  return ways + rows;
}

/**
 * The host on `page` asks for help from the checklist of `wedding`, the owner
 * answers in the inbox, and the host reads it, writes again and closes it. A
 * co-host of the same wedding sees none of it.
 */
export async function hostAsksForHelp(
  flow: Flow,
  page: Page,
  browser: Browser,
  {
    wedding,
    coHost,
  }: {
    wedding: { readonly id: string; readonly task: string };
    coHost: SessionHolder;
  },
): Promise<void> {
  const checklist = `${ORIGINS.cireHost}/#/w/${wedding.id}/checklist`;
  const ownerContext = await browser.newContext();
  const theirs = await browser.newContext();
  const owner = await flow.newPage(ownerContext);
  const opened = new Set<string>();
  const note: Note = ({ id }) => opened.add(id);
  try {
    await flow.step("find Help at the foot of the checklist", async () => {
      await page.goto(checklist);
      await expect(askHere(page)).toBeVisible();
    });
    await shootHelp(flow, page, "host-foot", askHere(page));
    await flow.step("open it with the form's code blocked: a dialog says so", async () => {
      await page.route(HOST_FORM, (route) => route.abort("internetdisconnected"));
      await askHere(page).click();
      await expect(
        page.getByRole("dialog", { name: "The Help form didn't load", exact: true }),
      ).toBeVisible();
    });
    await shootHelp(flow, page, "host-not-loaded");
    await flow.step("try again, unblocked", async () => {
      await page.unroute(HOST_FORM);
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByRole("dialog", { name: "Ask for help" })).toBeVisible();
      await expect(helpBox(page)).toBeVisible();
    });
    flow.check("the host's address is not filled in", "", await addressBox(page).inputValue());
    await shootHelp(flow, page, "host-form");

    const kept = await flow.step("send while cire-api cannot be reached", async () => {
      await helpBox(page).fill(HOST_TEXT);
      await addressBox(page).fill("sam@example.com");
      return sendUnanswered(page, (route) => route.abort("failed"));
    });
    flow.check("the message stays in its box", HOST_TEXT, kept.text);
    flow.check("the address stays in its box", "sam@example.com", kept.address);
    flow.check("the support address is there to write to", true, /^mailto:.+@/.test(kept.writeTo));
    await shootHelp(flow, page, "host-not-sent");

    const sent = await flow.step("send again, with no address", async () => {
      await addressBox(page).fill("");
      return sendRequest(page, note);
    });
    flow.check("cire-api opens the ticket", 201, sent.status);
    flow.check(
      "it is asked about the page and the wedding, and sent no address",
      `host/checklist/index ${wedding.id} none`,
      `${sent.asked["page"]} ${sent.asked["weddingId"]} ${sent.asked["replyTo"] ?? "none"}`,
    );
    await shootHelp(flow, page, "host-sent");
    await flow.step("close the form", async () => {
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await expect(askHere(page)).toBeFocused();
    });
    const { id, reference } = sent.ticket;

    await flow.step("the owner answers it in the inbox", async () => {
      await owner.goto(INBOX);
      await owner.getByRole("link", { name: reference, exact: true }).click();
      await expect(owner.getByRole("heading", { name: `Ticket ${reference}` })).toBeVisible();
      await expect(owner.getByText(HOST_TEXT)).toBeVisible();
      await owner.getByRole("textbox", { name: "Your answer", exact: true }).fill(HOST_ANSWER);
      await owner.getByRole("button", { name: "Send answer" }).click();
      await expect(owner.getByText("Answered", { exact: true })).toBeVisible();
    });

    const read = await flow.step("the host reloads, and the account menu says so", async () => {
      await page.reload();
      await openMenu(page, "Account menu, 1 unread answer");
      const row = page.getByRole("menuitem", { name: /^Help/ });
      return (await row.textContent())?.replace(/\s+/g, " ").trim() ?? "";
    });
    flow.check("the Help row says how many answers wait", "Help 1 unread answer", read);
    await shootHelp(flow, page, "host-menu");

    await flow.step("open Help: the request is listed with a new answer", async () => {
      await page.getByRole("menuitem", { name: /^Help/ }).click();
      await expect(page).toHaveURL(/#\/help$/);
      await expect(requestRow(page, /^Checklist.*New answer/s)).toBeVisible();
    });
    await shootHelp(flow, page, "host-list");

    await flow.step("read the answer, and the dot goes", async () => {
      await requestRow(page, /^Checklist/).click();
      await expect(page).toHaveURL(new RegExp(`#/help/${id}$`));
      await expect(page.getByText("The checklist follows it.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Account menu", exact: true })).toBeVisible();
    });
    await shootHelp(flow, page, "host-request");

    const statusShown = page.getByRole("article").getByText(/^(Sent|Answered|Closed)$/);
    await flow.step("write again, and it is under the answer", async () => {
      await page.getByRole("button", { name: "Write again" }).click();
      await page.getByRole("textbox", { name: "Your message" }).fill(HOST_AGAIN);
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByRole("listitem").last()).toContainText(HOST_AGAIN);
      await expect(page.getByRole("button", { name: "Write again" })).toBeFocused();
      await expect(statusShown).toHaveText("Sent");
    });
    await flow.step("the owner answers that too, and the host closes the request", async () => {
      await owner.goto(`${INBOX}tickets/${id}`);
      await expect(owner.getByText(HOST_AGAIN)).toBeVisible();
      await owner.getByRole("textbox", { name: "Your answer", exact: true }).fill("It does.");
      await owner.getByRole("button", { name: "Send answer" }).click();
      await expect(owner.getByText("Answered", { exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByText("It does.", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "That fixed it" }).click();
      await expect(statusShown).toHaveText("Closed");
      await expect(page.getByRole("article")).toBeFocused();
    });
    await shootHelp(flow, page, "host-closed");

    const other = await flow.newPage(theirs);
    await flow.step("a co-host opens Help: no request is there", async () => {
      await holdOrganiserSession(theirs, "help-co-host", coHost);
      await other.goto(`${ORIGINS.cireHost}/#/help`);
      await expect(other.getByText("No requests yet")).toBeVisible({ timeout: 60_000 });
      await expect(other.getByText("Holders Wedding")).toHaveCount(0);
    });
    await shootHelp(flow, other, "host-empty");
    await askInGeneral(flow, other, "host-general");
    await flow.step("nor is it at its own address", async () => {
      await other.goto(`${ORIGINS.cireHost}/#/help/${id}`);
      await expect(other.getByText("We can't find this request")).toBeVisible();
      await expect(other.getByText(HOST_ANSWER.split("\n")[0]!)).toHaveCount(0);
    });
    await shootHelp(flow, other, "host-not-found");

    const ways = await flow.step("with support not answering, the portal has no Help", () =>
      waysToHelp(other, {
        url: checklist,
        ready: wedding.task,
        summary: (route) => route.abort("failed"),
      }),
    );
    flow.check("ways to Help while support does not answer", 0, ways);
    await shootHelp(flow, other, "host-off");
  } finally {
    await deleteAll(owner, opened);
    await theirs.close();
    await ownerContext.close();
  }
}

/**
 * A vendor, signed in to `theirs`, asks for help from their listing's page and
 * finds the request in their list.
 */
export async function vendorAsksForHelp(
  flow: Flow,
  browser: Browser,
  theirs: BrowserContext,
  { orgId, orgName, listing }: { orgId: string; orgName: string; listing: string },
): Promise<void> {
  const ownerContext = await browser.newContext();
  const page = await flow.newPage(theirs);
  const card = page.getByRole("region", { name: "Ask for help" });
  const opened = new Set<string>();
  const note: Note = ({ id }) => opened.add(id);
  try {
    await flow.step("vendor portal: open Help with the form's code blocked", async () => {
      await page.route(VENDOR_FORM, (route) => route.abort("internetdisconnected"));
      await page.goto(`${ORIGINS.cireVendor}/#/orgs/${orgId}`);
      await askHere(page).click({ timeout: 60_000 });
      await expect(card.getByText(/^The Help form didn't load/)).toBeVisible();
    });
    flow.check(
      "with no form, there is an address to write to",
      true,
      /^mailto:.+@/.test((await card.getByRole("link", { name: /@/ }).getAttribute("href")) ?? ""),
    );
    await shootHelp(flow, page, "vendor-not-loaded", card);
    await flow.step("try again, unblocked", async () => {
      await page.unroute(VENDOR_FORM);
      await card.getByRole("button", { name: "Try again" }).click();
      await expect(helpBox(page)).toBeVisible();
      await expect(card).toContainText(listing);
      await card.getByRole("button", { name: "Close", exact: true }).click();
      await askHere(page).click();
      await expect(page.getByRole("heading", { name: "Ask for help" })).toBeFocused();
      await expect(page.getByRole("button", { name: "Send", exact: true })).toBeInViewport();
    });
    flow.check("the vendor's address is not filled in", "", await addressBox(page).inputValue());
    await shootHelp(flow, page, "vendor-form", card);

    let lost = "none";
    const kept = await flow.step("send, and lose the answer on its way back", async () => {
      await helpBox(page).fill(VENDOR_TEXT);
      return sendUnanswered(page, async (route) => {
        const ticket = (await (await route.fetch()).json()) as Opened;
        note(ticket);
        lost = ticket.id;
        await route.abort("failed");
      });
    });
    flow.check("the vendor's message stays in its box", VENDOR_TEXT, kept.text);
    await shootHelp(flow, page, "vendor-not-sent", card);

    const sent = await flow.step("send it again", () => sendRequest(page, note));
    flow.check("cire-api answers with a ticket", 201, sent.status);
    flow.check("it is the ticket the lost answer named", true, sent.ticket.id === lost);
    flow.check(
      "it is asked about the page and the organisation, and sent no address",
      `vendor/listing ${orgId} none`,
      `${sent.asked["page"]} ${sent.asked["orgId"]} ${sent.asked["replyTo"] ?? "none"}`,
    );
    await shootHelp(flow, page, "vendor-sent", card);

    await flow.step("open Help from the account menu: the request is listed", async () => {
      await openMenu(page, "Account menu");
      await page.getByRole("menuitem", { name: "Help", exact: true }).click();
      await expect(page).toHaveURL(/#\/help$/);
      await expect(requestRow(page, /^Listing/)).toContainText(listing);
    });
    flow.check("two sends made one request", 1, await requestRow(page, /^Listing/).count());
    await shootHelp(flow, page, "vendor-list");
    await askInGeneral(flow, page, "vendor-general", () =>
      flow.step("send a general request: it joins the list with no reload", async () => {
        await helpBox(page).fill(GENERAL_TEXT);
        const { asked } = await sendRequest(page, note);
        flow.check(
          "it is asked about no page and no organisation",
          "vendor/help none",
          `${asked["page"]} ${asked["orgId"] ?? "none"}`,
        );
        await expect(requestRow(page, /^A general question/)).toBeVisible();
      }),
    );
    await flow.step("open it", async () => {
      await requestRow(page, /^Listing/).click();
      await expect(page.getByText(VENDOR_TEXT)).toBeVisible();
    });
    await shootHelp(flow, page, "vendor-request");

    const ways = await flow.step("with support off, the portal has no Help", () =>
      waysToHelp(page, {
        url: `${ORIGINS.cireVendor}/`,
        ready: orgName,
        summary: (route) =>
          route.fulfill({
            json: { on: false, unread: 0 },
            headers: {
              "access-control-allow-origin": ORIGINS.cireVendor,
              "access-control-allow-credentials": "true",
            },
          }),
      }),
    );
    flow.check("the vendor's ways to Help while support is off", 0, ways);
    await shootHelp(flow, page, "vendor-off");
  } finally {
    await deleteAll(await flow.newPage(ownerContext), opened);
    await page.close();
    await ownerContext.close();
  }
}

/** The dev organiser's viewer on the holders wedding, as a session holds them. */
export const HOLDERS_CO_HOST: SessionHolder = {
  profileId: CIRE_ORGANISER.holders.viewer.profileId,
  email: "cal@e2e.test",
  handle: "e2e_cal",
  name: "Cal Viewer",
};
