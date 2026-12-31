import type { Page, Request } from "@playwright/test";

import { subscribe } from "../../src/billing";
import { billingRef, DB_FILES, MUSUBI_ORG, ORIGINS } from "../../src/config";
import type { CapturedMail } from "../../src/mail";
import { shoot } from "../support/cire-fund-gift";
import { vendorAsksForHelp } from "../support/cire-help";
import { chats } from "../support/cire-vendor-billing";
import {
  FROM_THE_OTHER_SIDE,
  FROM_THE_READERS_SIDE,
  messageOnPage,
  replyAsVendor,
} from "../support/cire-vendor-replies";
import { expect, mailFor, queryOne, suiteNow, test, writeRow } from "../support/fixtures";
import { holdOrganiserSession, writeWedding } from "../support/organiser-session";

const FLOW = "cire-vendor-every-plan";

const WEDDING = {
  id: "wed_e2e_every_plan",
  slug: "every-plan-wedding",
  name: "Every Plan Wedding",
  ownerHostId: "whost_e2e_every_plan_owner",
} as const;

const VENDOR = MUSUBI_ORG.member;
const ORG = {
  id: "org_e2e_every_plan",
  handle: "e2e_every_plan",
  name: "Paddock Org",
  membershipId: "orgm_e2e_every_plan",
} as const;

const ANSWERS = {
  id: "dir_e2e_every_plan_paddock",
  name: "Paddock Portraits",
  category: "photography",
  email: "paddock@e2e.test",
} as const;
const NEXT = {
  id: "dir_e2e_every_plan_quince",
  name: "Quince Cakes",
  category: "cake",
  email: "quince@e2e.test",
} as const;

const DAY_S = 24 * 60 * 60;
const EARLIER_SENDS = 19;
const RETURN_AFTER_MS = 15_000;

const HOST = `${ORIGINS.cireHost}/#/w/${WEDDING.id}`;
const WEDDING_API = `${ORIGINS.cireApi}/api/organiser/weddings/${WEDDING.id}`;
const VENDOR_ENQUIRIES = `${ORIGINS.cireVendor}/#/enquiries`;

const FIRST = "We marry on 20 June 2099 in Sydney. Could you photograph the day?";
const REPLY = "I would love to. Shall we meet at the venue first?";
const ANSWER = "Yes please. Any Saturday in May suits us.";
const MEANWHILE = "The first Saturday is free. I have put it in my diary.";
const DRAFT = "Thank you, could we";
const REFUSED = "We marry on 20 June 2099 in Sydney. Could you bake for ninety?";

const nowS = (): number => Math.floor(suiteNow() / 1000);

function writeListing(
  listing: { id: string; name: string; category: string; email: string },
  ownerOrgId: string | null,
): void {
  const owner = ownerOrgId === null ? "NULL" : `'${ownerOrgId}'`;
  writeRow(
    DB_FILES.cire,
    `INSERT INTO directory_vendors (id, owner_org_id, name, email, location_text, listed, created_at, updated_at) VALUES (?, ${owner}, ?, ?, 'Sydney', 'live', ?, ?)`,
    listing.id,
    listing.name,
    listing.email,
    nowS(),
    nowS(),
  );
  writeRow(
    DB_FILES.cire,
    "INSERT INTO directory_vendor_categories (directory_vendor_id, category) VALUES (?, ?)",
    listing.id,
    listing.category,
  );
}

function writeOrg(): void {
  writeRow(
    DB_FILES.osn,
    "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ORG.id,
    ORG.handle,
    ORG.name,
    VENDOR.profileId,
    nowS(),
    nowS(),
  );
  writeRow(
    DB_FILES.osn,
    "INSERT INTO organisation_members (id, organisation_id, profile_id, role, created_at) VALUES (?, ?, ?, 'admin', ?)",
    ORG.membershipId,
    ORG.id,
    VENDOR.profileId,
    nowS(),
  );
}

function removeOrg(): void {
  writeRow(DB_FILES.osn, "DELETE FROM organisation_members WHERE id = ?", ORG.membershipId);
  writeRow(DB_FILES.osn, "DELETE FROM organisations WHERE id = ?", ORG.id);
}

const rowsOf = (table: "vendor_enquiries" | "vendors" | "vendor_enquiry_sends"): number =>
  queryOne<{ n: number }>(
    DB_FILES.cire,
    `SELECT count(*) AS n FROM ${table} WHERE wedding_id = ?`,
    WEDDING.id,
  )?.n ?? -1;

async function mailAboutWedding(): Promise<number> {
  const response = await fetch(`${ORIGINS.mail}/__e2e/mail/all`);
  const messages = (await response.json()) as CapturedMail[];
  return messages.filter(({ subject, text }) => `${subject} ${text}`.includes(WEDDING.name)).length;
}

const written = async (): Promise<string> =>
  `${rowsOf("vendor_enquiries")} enquiries, ${rowsOf("vendors")} vendors, ${rowsOf("vendor_enquiry_sends")} sends, ${await mailAboutWedding()} emails, ${(await chats()).length} chats`;

function wordsInUtc(atS: number, now: number): string {
  const at = new Date(Math.ceil(atS / 60) * 60_000);
  const day = at.toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10);
  const hour = at.getUTCHours();
  const minute = String(at.getUTCMinutes()).padStart(2, "0");
  return `${day ? "today" : "tomorrow"} at ${hour % 12 || 12}:${minute} ${hour < 12 ? "am" : "pm"}`;
}

async function openComposer(page: Page, name: string) {
  await page.getByRole("button", { name: `Enquire with ${name}`, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Enquire with ${name}` });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function pressSend(page: Page, name: string): Promise<{ status: number; error: string }> {
  const answered = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url() === `${WEDDING_API}/enquiries`,
  );
  await page
    .getByRole("dialog", { name: `Enquire with ${name}` })
    .getByRole("button", { name: "Send", exact: true })
    .click();
  const response = await answered;
  const { error = "none" } = (await response.json()) as { error?: string };
  return { status: response.status(), error };
}

test("cire-vendor-every-plan", async ({ page, context, browser, flow }) => {
  const listReads: string[] = [];
  context.on("request", (request) => {
    const { origin, pathname } = new URL(request.url());
    if (origin === ORIGINS.cireApi && /\/(vendors|budget)$/.test(pathname)) {
      listReads.push(pathname);
    }
  });

  await flow.step("hold a session, an Ivory wedding and two live listings", async () => {
    await holdOrganiserSession(context, "every-plan");
    writeWedding(WEDDING);
    writeOrg();
    writeListing(ANSWERS, ORG.id);
    writeListing(NEXT, null);
  });
  const subscribed = await flow.step(`${ANSWERS.name}'s organisation subscribes`, () =>
    subscribe(billingRef(ORG.id)),
  );
  flow.check("the billing Worker starts its trial", "trialing", subscribed);

  const nav = page.getByRole("navigation", { name: "Wedding modules" });
  const views = page.getByRole("tablist", { name: "Views" });
  const panel = page.getByRole("tabpanel");

  const browsed = await flow.step("open Vendors from the rail", async () => {
    await page.goto(`${HOST}/events`);
    await nav.getByRole("button", { name: "Vendors", exact: true }).click({ timeout: 60_000 });
    await page.waitForURL(/\/vendors\/browse$/);
    await expect(
      page.getByRole("button", { name: `Enquire with ${ANSWERS.name}`, exact: true }),
    ).toBeVisible();
    await shoot(page, FLOW, "browse-on-ivory.png");
    return {
      view: (await views.getByRole("tab", { selected: true }).textContent())?.trim() ?? "",
      add: await page.getByRole("button", { name: /Add to wedding/ }).count(),
    };
  });
  flow.check("Vendors opens on Browse", "Browse", browsed.view);
  flow.check("no listing offers to join a list this plan has not got", 0, browsed.add);

  const card = await flow.step("My vendors shows the card, and its Upgrade opens", async () => {
    await views.getByRole("tab", { name: "My vendors" }).click();
    await expect(panel.getByRole("heading", { name: "My vendors" })).toBeVisible();
    const eyebrow = (await panel.getByText(/^Included with /).textContent()) ?? "";
    await shoot(page, FLOW, "my-vendors-card.png");
    const catalogue = page.waitForResponse((r) => r.url() === `${WEDDING_API}/upgrade/catalogue`);
    await panel.getByRole("button", { name: "Upgrade to Crimson" }).click();
    const dialog = page.getByRole("dialog", { name: "Upgrade: Crimson" });
    await expect(dialog.getByRole("button", { name: "Continue to payment" })).toBeEnabled();
    const price = dialog.locator("p", { hasText: "paid once" });
    const status = (await catalogue).status();
    const words = (await price.textContent()) ?? "";
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    return { eyebrow, status, words };
  });
  flow.check("the card names the plan that has the list", "Included with Crimson", card.eyebrow);
  flow.check("cire-api answers the catalogue", 200, card.status);
  flow.check("the dialog shows Crimson's full 149.00", true, card.words.includes("149.00"));

  const sent = await flow.step(`enquire with ${ANSWERS.name}`, async () => {
    await views.getByRole("tab", { name: "Browse" }).click();
    const dialog = await openComposer(page, ANSWERS.name);
    await dialog.getByLabel("Your message", { exact: true }).fill(FIRST);
    const { status } = await pressSend(page, ANSWERS.name);
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("link", { name: `See your enquiry with ${ANSWERS.name}` }),
    ).toBeVisible();
    return {
      status,
      enquire: await page
        .getByRole("button", { name: `Enquire with ${ANSWERS.name}`, exact: true })
        .count(),
    };
  });
  flow.check("cire-api opens the enquiry", 201, sent.status);
  flow.check("the listing no longer offers Enquire", 0, sent.enquire);
  const stored = queryOne<{ held: string }>(
    DB_FILES.cire,
    `SELECT e.status || ' ' || e.routing || ', ' || v.name || ' ' || v.category || ', '
            || CASE WHEN s.email_at IS NULL THEN 'no email' ELSE 'emailed' END AS held
       FROM vendor_enquiries e
       JOIN vendors v ON v.id = e.vendor_id
       JOIN vendor_enquiry_sends s
         ON s.wedding_id = e.wedding_id AND s.directory_vendor_id = e.directory_vendor_id
      WHERE e.wedding_id = ? AND e.directory_vendor_id = ? AND s.opened_at = e.created_at`,
    WEDDING.id,
    ANSWERS.id,
  );
  flow.check(
    "it is stored with the couple's vendor row and the record of its email",
    `open thread, ${ANSWERS.name} ${ANSWERS.category}, emailed`,
    stored?.held ?? "none",
  );
  const notices = await mailFor(ANSWERS.email);
  flow.check("one email reaches the vendor", 1, notices.length);
  flow.check(
    "it links to the vendor portal's enquiries",
    true,
    notices[0]?.text.includes(VENDOR_ENQUIRIES) ?? false,
  );

  const theirs = await browser.newContext();
  const vendorAnswers = async (reads: string, words: string) => {
    const vendor = await flow.newPage(theirs);
    try {
      await vendor.goto(VENDOR_ENQUIRIES);
      await vendor
        .getByRole("button", { name: new RegExp(`^${WEDDING.name}`) })
        .click({ timeout: 60_000 });
      const { side } = await messageOnPage(vendor, reads);
      const answer = await replyAsVendor(vendor, words);
      await messageOnPage(vendor, words);
      return { side, answer };
    } finally {
      await vendor.close();
    }
  };
  const replied = await flow.step("vendor portal: the vendor reads it and answers", async () => {
    await holdOrganiserSession(theirs, "every-plan-vendor", VENDOR);
    return vendorAnswers(FIRST, REPLY);
  });
  flow.check("the vendor reads the couple's message", FROM_THE_OTHER_SIDE, replied.side);
  flow.check("cire-api takes the vendor's reply", "201 under a key", replied.answer);

  const answered = await flow.step("the couple open their enquiry and answer", async () => {
    await page.getByRole("link", { name: `See your enquiry with ${ANSWERS.name}` }).click();
    await page.waitForURL(/\/vendors\/enquiries$/);
    await page.getByRole("button", { name: new RegExp(`^${ANSWERS.name}`) }).click();
    const reply = await messageOnPage(page, REPLY);
    const box = page.getByRole("textbox", { name: "Reply", exact: true });
    await box.fill(ANSWER);
    const response = page.waitForResponse(
      (r) => r.request().method() === "POST" && /\/enquiries\/[^/]+\/messages$/.test(r.url()),
    );
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const status = (await response).status();
    await expect(box).toHaveValue("");
    const own = await messageOnPage(page, ANSWER);
    await shoot(page, FLOW, "couple-thread.png");
    return { reply: `${reply.side}, ${reply.writer}`, status, own: own.side };
  });
  flow.check(
    "the vendor's reply is under the vendor's name",
    `${FROM_THE_OTHER_SIDE}, ${VENDOR.name}`,
    answered.reply,
  );
  flow.check("cire-api takes the couple's answer", 201, answered.status);
  flow.check("the page shows it on the couple's side", FROM_THE_READERS_SIDE, answered.own);
  const chat = (await chats()).find(({ messages }) => messages.some(({ body }) => body === FIRST));
  flow.check(
    "the chat holds the three messages in order",
    `consumer: ${FIRST} | business: ${REPLY} | consumer: ${ANSWER}`,
    chat?.messages.map(({ side, body }) => `${side}: ${body}`).join(" | ") ?? "none",
  );

  const backInTab = await flow.step(
    "the vendor answers while the couple are in another tab with a reply begun",
    async () => {
      const inbox = `${WEDDING_API}/enquiries`;
      const reads: string[] = [];
      const note = (request: Request) => {
        if (request.method() === "GET" && request.url().startsWith(inbox)) {
          reads.push(request.url().endsWith("/messages") ? "thread" : "list");
        }
      };
      const box = page.getByRole("textbox", { name: "Reply", exact: true });
      await box.fill(DRAFT);
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => "hidden",
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      page.on("request", note);
      const { answer } = await vendorAnswers(ANSWER, MEANWHILE);
      await page.clock.setSystemTime((await page.evaluate(() => Date.now())) + RETURN_AFTER_MS);
      const hiddenReads = reads.length;
      await page.evaluate(() => {
        Reflect.deleteProperty(document, "visibilityState");
        document.dispatchEvent(new Event("visibilitychange"));
      });
      const { side } = await messageOnPage(page, MEANWHILE);
      page.off("request", note);
      await shoot(page, FLOW, "couple-back-in-tab.png");
      const row = page.getByRole("button", { name: new RegExp(`^${ANSWERS.name}`) });
      const seen = {
        answer,
        hiddenReads,
        reads: reads.join(", "),
        side,
        draft: await box.inputValue(),
        row: (await row.getAttribute("aria-current")) ?? "none",
      };
      await box.fill("");
      await page.clock.setSystemTime(suiteNow());
      return seen;
    },
  );
  flow.check("cire-api takes the vendor's second reply", "201 under a key", backInTab.answer);
  flow.check("the couple's page reads nothing while hidden", 0, backInTab.hiddenReads);
  flow.check(
    "back in front, it reads the list and the thread once",
    "list, thread",
    backInTab.reads,
  );
  flow.check("the vendor's answer is in the open thread", FROM_THE_OTHER_SIDE, backInTab.side);
  flow.check("the reply begun is still in the box", DRAFT, backInTab.draft);
  flow.check("the enquiry's row is still the open one", "true", backInTab.row);
  await vendorAsksForHelp(flow, browser, theirs, {
    orgId: ORG.id,
    orgName: ORG.name,
    listing: ANSWERS.name,
  });
  await theirs.close();

  const deleted = await flow.step("the couple delete their enquiry in its thread", async () => {
    const answer = page.waitForResponse(
      (r) => r.request().method() === "DELETE" && /\/enquiries\/[^/]+$/.test(r.url()),
      { timeout: 30_000 },
    );
    await page.getByRole("button", { name: `Delete enquiry with ${ANSWERS.name}` }).click();
    await expect(page.getByText("No enquiries yet")).toBeVisible();
    const said = await page.getByText(/^Deleted your enquiry with/).textContent();
    await shoot(page, FLOW, "enquiry-deleted.png");
    return { status: (await answer).status(), said };
  });
  flow.check("cire-api deletes it once the toast has gone", 200, deleted.status);
  flow.check(
    "the toast says what goes and what the vendor keeps",
    `Deleted your enquiry with “${ANSWERS.name}” and what you shared with it. The vendor keeps any email they already got.`,
    deleted.said ?? "none",
  );
  flow.check(
    "the enquiry is gone; the vendor's row and the record of the send stay",
    "0 enquiries, 1 vendors, 1 sends",
    `${rowsOf("vendor_enquiries")} enquiries, ${rowsOf("vendors")} vendors, ${rowsOf("vendor_enquiry_sends")} sends`,
  );
  const tooSoon = await flow.step(
    "its listing offers Enquire again, and the composer says it is too soon",
    async () => {
      await views.getByRole("tab", { name: "Browse" }).click();
      const dialog = await openComposer(page, ANSWERS.name);
      const words = dialog.getByText(/^It's too soon to write to this vendor again\./);
      await expect(words).toBeVisible();
      await shoot(page, FLOW, "too-soon.png");
      const said = (await words.textContent()) ?? "";
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      return said;
    },
  );
  flow.check(
    "with when the next can go",
    true,
    /You can send your enquiry (today|tomorrow) at \d{1,2}:\d\d [ap]m\.$/.test(tooSoon),
  );

  const oldest = await flow.step(
    `write ${EARLIER_SENDS} more enquiries into today's record`,
    async () => {
      const from = nowS() - 3 * 60 * 60;
      for (let i = 0; i < EARLIER_SENDS; i++) {
        writeRow(
          DB_FILES.cire,
          "INSERT INTO vendor_enquiry_sends (wedding_id, directory_vendor_id, opened_at, email_at) VALUES (?, ?, ?, NULL)",
          WEDDING.id,
          `dir_e2e_every_plan_sent_${i}`,
          from + i * 60,
        );
      }
      return from;
    },
  );
  const before = await written();
  const refused = await flow.step(`enquire with ${NEXT.name}, the 21st in a day`, async () => {
    await views.getByRole("tab", { name: "Browse" }).click();
    const dialog = await openComposer(page, NEXT.name);
    const box = dialog.getByLabel("Your message", { exact: true });
    await box.fill(REFUSED);
    const pressed = suiteNow();
    const answer = await pressSend(page, NEXT.name);
    const alert = dialog.getByRole("alert");
    await expect(alert).toBeVisible();
    const words = (await alert.textContent()) ?? "";
    await shoot(page, FLOW, "refusal.png");
    const kept = await box.inputValue();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    return { ...answer, words, kept, when: wordsInUtc(oldest + DAY_S, pressed) };
  });
  flow.check("cire-api refuses it", "429 enquiry_limit", `${refused.status} ${refused.error}`);
  flow.check(
    "the dialog says why, and when the next can go",
    "This wedding has sent 20 enquiries in the last 24 hours. You can send the next one <when the oldest of the 20 is a day old>.",
    refused.words.replace(refused.when, "<when the oldest of the 20 is a day old>"),
  );
  flow.check("the message is still in the box", REFUSED, refused.kept);
  flow.check("nothing is written and nothing is sent", before, await written());
  flow.check(
    "the listing still offers Enquire",
    1,
    await page.getByRole("button", { name: `Enquire with ${NEXT.name}`, exact: true }).count(),
  );
  flow.check("no page read the vendor list or the budget", "", listReads.join(" "));

  const locked = nav.getByRole("button", {
    name: "Checklist — locked. Included with Gold.",
    exact: true,
  });
  const offered = await flow.step(
    "open and close a locked module's card from the collapsed rail",
    async () => {
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
      await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeFocused();
      const offer = page.getByRole("dialog", { name: "Planning checklist" });
      const upgrade = offer.getByRole("button", { name: "Upgrade to Gold" });
      await locked.click();
      await expect(upgrade).toBeFocused();
      const eyebrow = (await offer.getByText(/^Included with /).textContent()) ?? "";
      await locked.click();
      await expect(offer).toBeHidden();
      const closedByClick = !(await offer.isVisible());
      await locked.press("Enter");
      await expect(upgrade).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(offer).toBeHidden();
      await expect(locked).toBeFocused();
      const returned = await locked.evaluate((row) => row === document.activeElement);
      await page.getByRole("button", { name: "Expand sidebar" }).click();
      await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
      return { eyebrow, closedByClick, returned };
    },
  );
  flow.check(
    "rail: a press on a locked icon opens its card",
    "Included with Gold",
    offered.eyebrow,
  );
  flow.check(
    "rail: a second click on the locked icon closes its card",
    true,
    offered.closedByClick,
  );
  flow.check("rail: Escape hands focus back to the locked row", true, offered.returned);

  const desk = page.viewportSize();
  const tile = await flow.step("on a phone, press a locked module's tile", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
    await page
      .getByRole("navigation", { name: "Main modules" })
      .getByRole("button", { name: "Vendors, open wedding navigation" })
      .click();
    const menu = page.getByRole("dialog", { name: "Wedding modules" });
    await expect(menu).toBeVisible();
    const vendorsOpen = await menu.getByRole("button", { name: "Vendors", exact: true }).count();
    await menu.getByRole("button", { name: /^Checklist — locked/ }).click();
    const offer = page.getByText("Included with Gold").first();
    await expect(offer).toBeVisible();
    const words = (await offer.textContent()) ?? "";
    await page.keyboard.press("Escape");
    await expect(offer).toBeHidden();
    await menu.getByRole("button", { name: "Vendors", exact: true }).click();
    await expect(menu).toBeHidden();
    if (desk) await page.setViewportSize(desk);
    await expect(nav).toBeVisible();
    return { vendorsOpen, words, on: new URL(page.url()).hash.split("/").slice(-2).join("/") };
  });
  flow.check("phone: Vendors is an open tile", 1, tile.vendorsOpen);
  flow.check("phone: a locked tile opens its offer", "Included with Gold", tile.words);
  flow.check("phone: the Vendors tile opens Browse", "vendors/browse", tile.on);

  await flow.step("the vendor's organisation goes", async () => removeOrg());
});
