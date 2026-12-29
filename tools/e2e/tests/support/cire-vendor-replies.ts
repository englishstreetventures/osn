import { createHash } from "node:crypto";

import type { APIRequestContext, Page } from "@playwright/test";

import { CIRE_ORGANISER, DB_FILES, MUSUBI_ORG, ORIGINS, VENDOR_ORG } from "../../src/config";
import { YEN_CHAT, type StandInChat } from "../../src/zap";
import { shoot } from "./cire-fund-gift";
import { chats } from "./cire-vendor-billing";
import { expect, mailFor, queryOne, suiteNow, writeRow, type Flow } from "./fixtures";

const { profileId: DEV_OWNER, name: DEV_OWNER_NAME } = CIRE_ORGANISER;
const { undated: yen, listing: bower } = CIRE_ORGANISER.availability;
const { weddingId, name: WEDDING_NAME, waiting } = CIRE_ORGANISER.enquiries;
const { listing } = VENDOR_ORG;
const FLOW = "cire-registry-money";
const VENDOR_ENQUIRIES = `${ORIGINS.cireVendor}/#/enquiries`;
const VENDOR_LISTING = `${ORIGINS.cireVendor}/#/orgs/${VENDOR_ORG.id}`;
const ORG_URL = `${ORIGINS.cireApi}/api/vendor/orgs/${VENDOR_ORG.id}`;
const LISTING_URL = `${ORG_URL}/listing`;
/** Where {@link messageOnPage} finds a message the reader's own side wrote. */
export const FROM_THE_READERS_SIDE = "the reader's side";
/** And one the other side wrote. */
export const FROM_THE_OTHER_SIDE = "the other side";

const coupleEnquiries = (wedding: string): string =>
  `${ORIGINS.cireHost}/#/w/${wedding}/vendors/enquiries`;

const rowFor = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name}`) });

function readOf(page: Page, url: string): Promise<unknown> {
  return page.waitForResponse((r) => r.request().method() === "GET" && r.url() === url);
}

async function openCoupleThread(
  flow: Flow,
  page: Page,
  wedding: string,
  vendorName: string,
): Promise<Page> {
  const couple = await flow.newPage(page.context());
  const budget = readOf(couple, `${ORIGINS.cireApi}/api/organiser/weddings/${wedding}/budget`);
  await couple.goto(coupleEnquiries(wedding));
  await rowFor(couple, vendorName).click({ timeout: 60_000 });
  await budget;
  return couple;
}

async function chatHolding(body: string): Promise<StandInChat | undefined> {
  return (await chats()).find((chat) => chat.messages.some((message) => message.body === body));
}

const membersOf = (chat: StandInChat | undefined): string =>
  chat?.memberProfileIds.join(" ") ?? "none";

const messagesOf = (chat: StandInChat | undefined): string =>
  chat?.messages
    .map(({ senderProfileId, side, body }) => `${senderProfileId} ${side}: ${body}`)
    .join(" | ") ?? "none";

/** Which side of a thread's page holds `body`, and the name it is read under. */
export async function messageOnPage(
  page: Page,
  body: string,
): Promise<{ side: string; writer: string }> {
  const message = page.locator("[data-message-id]").filter({ hasText: body });
  await expect(message).toBeVisible();
  return message.evaluate(
    (row, [readers, others]) => {
      const spoken = (row.getAttribute("aria-labelledby") ?? "")
        .split(" ")
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join("");
      return {
        side: row.getAttribute("data-mine") === "true" ? readers! : others!,
        writer: /^(.+?) wrote\b/.exec(spoken)?.[1] ?? "nobody",
      };
    },
    [FROM_THE_READERS_SIDE, FROM_THE_OTHER_SIDE],
  );
}

const MESSAGE_KEY = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Whether what a portal sent carries a message key of the shape cire-api
 * takes. The key itself is random, so it never enters a check:
 * `results.json` repeats byte for byte.
 */
export const keyOf = (sent: unknown): string =>
  MESSAGE_KEY.test(String((sent as { key?: unknown } | null)?.key ?? ""))
    ? "under a key"
    : "with no key";

/**
 * Answers the enquiry open in the vendor portal with `body`: cire-api's status,
 * and whether the reply went under a message key.
 */
export async function replyAsVendor(page: Page, body: string): Promise<string> {
  const box = page.getByRole("textbox", { name: "Reply", exact: true });
  await box.fill(body);
  const answered = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      /\/api\/vendor\/enquiries\/[^/]+\/messages$/.test(new URL(r.url()).pathname),
  );
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await answered;
  await expect(box).toHaveValue("");
  return `${response.status()} ${keyOf(response.request().postDataJSON())}`;
}

async function enquire(page: Page, name: string, message: string): Promise<number> {
  await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/vendors/browse`);
  await rowFor(page, `Enquire with ${name}`).click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: `Enquire with ${name}` });
  await dialog.getByLabel("Your message", { exact: true }).fill(message);
  const answered = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      r.url() === `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/enquiries`,
  );
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  const status = (await answered).status();
  await expect(dialog).toBeHidden();
  return status;
}

const COLLEAGUE_REPLY = "Yes, the clear roof takes sixty guests with room to dance.";

/**
 * The dev profile answers an enquiry to its organisation's listing, which
 * someone else there claimed and whose chat it is not in: the reply goes
 * through, and it is in the chat after. Signed in already: the vendor portal
 * takes the host portal's session.
 */
export async function colleagueReplySteps(flow: Flow, page: Page): Promise<void> {
  flow.check(
    "the chat holds the couple's sender and the listing's claimant",
    `${YEN_CHAT.coupleProfileId} ${YEN_CHAT.vendorProfileId}`,
    membersOf(await chatHolding(YEN_CHAT.message)),
  );

  const replied = await flow.step(
    "vendor portal: a colleague of the claimant answers the couple",
    async () => {
      const vendor = await flow.newPage(page.context());
      await vendor.goto(VENDOR_ENQUIRIES);
      await rowFor(vendor, yen.name).click({ timeout: 60_000 });
      await expect(vendor.getByText(YEN_CHAT.message)).toBeVisible();
      const answer = await replyAsVendor(vendor, COLLEAGUE_REPLY);
      const { side, writer } = await messageOnPage(vendor, COLLEAGUE_REPLY);
      await vendor.close();
      return { answer, drawn: `${side}, ${writer}` };
    },
  );
  flow.check("cire-api takes the colleague's reply", "201 under a key", replied.answer);
  flow.check(
    "the vendor portal draws it on the vendor's side, as the reader's own",
    `${FROM_THE_READERS_SIDE}, You`,
    replied.drawn,
  );
  const joined = await chatHolding(COLLEAGUE_REPLY);
  flow.check(
    "the colleague is in the chat now",
    `${YEN_CHAT.coupleProfileId} ${YEN_CHAT.vendorProfileId} ${DEV_OWNER}`,
    membersOf(joined),
  );
  flow.check(
    "the chat holds their reply once, from the vendor's side",
    `${YEN_CHAT.coupleProfileId} consumer: ${YEN_CHAT.message} | ${DEV_OWNER} business: ${COLLEAGUE_REPLY}`,
    messagesOf(joined),
  );
}

/**
 * The couple read the colleague's reply and the quote that followed it, whose
 * message is `quote`, each under the colleague's name.
 */
export async function coupleReadsColleagueSteps(
  flow: Flow,
  page: Page,
  quote: string,
): Promise<void> {
  const read = await flow.step("the couple read the colleague's reply and quote", async () => {
    const couple = await openCoupleThread(flow, page, yen.weddingId, bower.name);
    const reply = await messageOnPage(couple, COLLEAGUE_REPLY);
    const quoted = await messageOnPage(couple, quote);
    await shoot(couple, FLOW, "couple-thread-colleague.png");
    await couple.close();
    return { reply, quoted };
  });
  flow.check(
    "the reply is on the vendor's side, under the colleague's name",
    `${FROM_THE_OTHER_SIDE}, ${DEV_OWNER_NAME}`,
    `${read.reply.side}, ${read.reply.writer}`,
  );
  flow.check(
    "so is the quote",
    `${FROM_THE_OTHER_SIDE}, ${DEV_OWNER_NAME}`,
    `${read.quoted.side}, ${read.quoted.writer}`,
  );
}

/**
 * An enquiry to a listing nobody owns waits on it: no chat opens, the message
 * is kept, and the listing's address is sent a claim link. `page` is signed in
 * as the wedding's owner.
 */
export async function waitingEnquirySteps(flow: Flow, page: Page): Promise<void> {
  const message = "We marry on 20 June 2099 in Sydney. Could you bake for ninety?";
  const sent = await flow.step(`enquire with ${waiting.name}, which nobody owns`, () =>
    enquire(page, waiting.name, message),
  );
  flow.check("cire-api opens the enquiry nobody can answer yet", 201, sent);
  const stored = queryOne<{ held: string; body: string | null; vendor: string }>(
    DB_FILES.cire,
    `SELECT e.status || ' ' || e.routing || ' ' || coalesce(e.zap_chat_id, 'none') AS held,
            e.pending_body AS body, v.name || ' ' || v.category AS vendor
       FROM vendor_enquiries e JOIN vendors v ON v.id = e.vendor_id
      WHERE e.wedding_id = ? AND e.directory_vendor_id = ?`,
    weddingId,
    waiting.listingId,
  );
  flow.check("it waits on the listing, with no chat", "open thread none", stored?.held ?? "none");
  flow.check("its message is held for whoever claims it", message, stored?.body ?? "none");
  flow.check(
    "that vendor too joins the wedding's own list",
    `${waiting.name} ${waiting.category}`,
    stored?.vendor ?? "none",
  );
  flow.check(
    "one claim link is minted for the listing",
    1,
    queryOne<{ n: number }>(
      DB_FILES.cire,
      "SELECT count(*) AS n FROM vendor_claims WHERE directory_vendor_id = ?",
      waiting.listingId,
    )?.n ?? -1,
  );
  const [mail] = await mailFor(waiting.email);
  flow.check(
    "the listing's address is asked to claim it, and not to reply",
    "claim",
    [
      mail?.text.includes(`${ORIGINS.cireVendor}/claim/?token=`) ? "claim" : "",
      mail?.text.includes(VENDOR_ENQUIRIES) ? "reply" : "",
    ]
      .filter(Boolean)
      .join(" "),
  );

  const thread = await flow.step("the inbox shows the enquiry as waiting", async () => {
    await page.goto(coupleEnquiries(weddingId));
    const read = page.waitForResponse(
      (r) => r.request().method() === "GET" && /\/enquiries\/[^/]+\/messages$/.test(r.url()),
    );
    await rowFor(page, waiting.name).click({ timeout: 60_000 });
    const status = (await read).status();
    const { side } = await messageOnPage(page, message);
    await expect(
      page.getByText(
        `We've emailed your message to ${waiting.name}. You can write again here once they join Cire.`,
        { exact: true },
      ),
    ).toBeVisible();
    const undelivered = await page.getByText(/not delivered yet/i).count();
    const replyBox = await page.getByRole("textbox", { name: "Reply", exact: true }).count();
    return { status, side, undelivered, replyBox };
  });
  flow.check("the thread reads its held message", 200, thread.status);
  flow.check("on the couple's side", FROM_THE_READERS_SIDE, thread.side);
  flow.check("a message that went by email is not called undelivered", 0, thread.undelivered);
  flow.check("there is no reply box until the vendor joins", 0, thread.replyBox);
}

const FIRST_LISTING_ENQUIRY = "We marry on 20 June 2099 in Sydney. Could you cook for ninety?";
const VENDOR_REPLY = "Ninety is a good number for one long table. Shall we talk menus?";
const MEMBER_REPLY = "I can answer you too, though our admin keeps the listing.";

const storedListing = (): string =>
  queryOne<{ listing: string }>(
    DB_FILES.cire,
    `SELECT v.name || ', ' || c.category || ', ' || v.listed || ', claimed by '
            || coalesce(v.claimed_by_profile_id, 'nobody') AS listing
       FROM directory_vendors v
       JOIN directory_vendor_categories c ON c.directory_vendor_id = v.id
      WHERE v.owner_org_id = ?`,
    VENDOR_ORG.id,
  )?.listing ?? "none";

const firstListingEnquiry = (): string =>
  queryOne<{ id: string }>(
    DB_FILES.cire,
    `SELECT e.id AS id
       FROM vendor_enquiries e JOIN directory_vendors v ON v.id = e.directory_vendor_id
      WHERE e.wedding_id = ? AND v.owner_org_id = ?`,
    weddingId,
    VENDOR_ORG.id,
  )?.id ?? "none";

const organisationsOf = (profileId: string): string =>
  queryOne<{ ids: string | null }>(
    DB_FILES.osn,
    `SELECT group_concat(organisation_id, ' ') AS ids
       FROM (SELECT organisation_id FROM organisation_members
              WHERE profile_id = ? ORDER BY organisation_id)`,
    profileId,
  )?.ids ?? "none";

async function readAndWriteThread(
  flow: Flow,
  request: APIRequestContext,
  body: string,
): Promise<string> {
  const url = `${ORIGINS.cireApi}/api/vendor/enquiries/${firstListingEnquiry()}/messages`;
  const headers = { origin: ORIGINS.cireVendor };
  const read = await request.get(url, { headers });
  flow.recordRequest("GET", url, read.status());
  const wrote = await request.post(url, { headers, data: { message: body } });
  flow.recordRequest("POST", url, wrote.status());
  const said = await Promise.all(
    [read, wrote].map(async (response) => {
      const { error } = (await response.json()) as { error?: string };
      return `${response.status()} ${error ?? "no error"}`;
    }),
  );
  return `read ${said[0]}, write ${said[1]}`;
}

const REFUSED = "read 404 enquiry_not_found, write 404 enquiry_not_found";
const OUTSIDER_SESSION = { id: "oss_e2e_outsider", token: "e2e-vendor-outsider-cire-session" };

async function outsiderSteps(flow: Flow, page: Page): Promise<void> {
  const { member: outsider, otherOrg } = MUSUBI_ORG;
  const theirs = organisationsOf(outsider.profileId).split(" ");
  flow.check(
    "a person of another organisation is not in the listing's",
    "in their own, not in the listing's",
    `${theirs.includes(otherOrg.id) ? "in their own" : "in none"}, ${theirs.includes(VENDOR_ORG.id) ? "in" : "not in"} the listing's`,
  );
  const refused = await flow.step("cire-api: that person tries the enquiry's thread", async () => {
    const now = Math.floor(Date.now() / 1000);
    writeRow(
      DB_FILES.cire,
      "INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, email, handle, display_name, avatar_url, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
      OUTSIDER_SESSION.id,
      createHash("sha256").update(OUTSIDER_SESSION.token).digest("hex"),
      outsider.profileId,
      `sub_${outsider.profileId}`,
      outsider.email,
      outsider.handle,
      outsider.name,
      now + 24 * 60 * 60,
      now,
    );
    const context = await page.context().browser()!.newContext();
    try {
      await context.addCookies([
        {
          name: "cire_org_session",
          value: OUTSIDER_SESSION.token,
          url: ORIGINS.cireApi,
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
      const inbox = `${ORIGINS.cireApi}/api/vendor/enquiries`;
      const signedIn = await context.request.get(inbox, {
        headers: { origin: ORIGINS.cireVendor },
      });
      flow.recordRequest("GET", inbox, signedIn.status());
      return {
        inbox: signedIn.status(),
        thread: await readAndWriteThread(flow, context.request, "I am from somewhere else."),
      };
    } finally {
      await context.close();
      writeRow(DB_FILES.cire, "DELETE FROM organiser_sessions WHERE id = ?", OUTSIDER_SESSION.id);
    }
  });
  flow.check("they are signed in", 200, refused.inbox);
  flow.check("cire-api finds no such enquiry for them", REFUSED, refused.thread);
}

async function memberReadsListingSteps(flow: Flow, page: Page): Promise<void> {
  await flow.step("osn: the vendor is a member of its organisation, not an admin", async () =>
    writeRow(
      DB_FILES.osn,
      "UPDATE organisation_members SET role = 'member' WHERE id = ?",
      VENDOR_ORG.membershipId,
    ),
  );
  const listed = await flow.step("vendor portal: the member opens the listing", async () => {
    const member = await flow.newPage(page.context());
    await member.goto(VENDOR_LISTING);
    await expect(
      member.getByText("edits the listing. You can still answer enquiries."),
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      member.getByRole("definition").filter({ hasText: listing.name }).first(),
    ).toBeVisible();
    const admin = member.getByRole("link", { name: /^An admin of this organisation/ });
    const seen = {
      controls:
        (await member.getByRole("textbox").count()) +
        (await member.getByRole("button", { name: "Save listing" }).count()),
      admin: (await admin.getAttribute("href")) ?? "none",
    };
    await shoot(member, FLOW, "vendor-listing-read-only.png");
    await member.close();
    return seen;
  });
  flow.check("the listing has no field and no Save", 0, listed.controls);
  flow.check(
    "the note links to the organisation in musubi",
    `${ORIGINS.musubi}/organisations/${VENDOR_ORG.handle}`,
    listed.admin,
  );

  const refused = await flow.step("cire-api: a member's save of the listing", async () => {
    const response = await page.context().request.put(LISTING_URL, {
      headers: { origin: ORIGINS.cireVendor },
      data: { name: "Renamed by a member", categories: [listing.category] },
    });
    flow.recordRequest("PUT", LISTING_URL, response.status());
    const { error } = (await response.json()) as { error?: string };
    return `${response.status()} ${error ?? "no error"}`;
  });
  flow.check("cire-api refuses it", "403 forbidden", refused);
  flow.check(
    "and the listing keeps its name",
    `${listing.name}, ${listing.category}, live, claimed by nobody`,
    storedListing(),
  );
}

/**
 * A vendor makes its organisation's first listing in the vendor portal, a
 * couple enquires with it, and the vendor's reply reaches the couple's thread.
 * The dev profile is on both sides, so each message has to sit on the side it
 * was written from. Then the vendor is a member and no longer an admin: the
 * listing is there to read alone, and a reply still goes. A person of another
 * organisation finds no such enquiry, and neither does the vendor once it has
 * left. The organisation is written straight to osn-api's database and taken
 * away at the end, so no later flow meets it. Its listing and the enquiry stay
 * in cire's: the listing is live, and any later search of the directory finds
 * it.
 */
export async function vendorListingSteps(flow: Flow, page: Page): Promise<void> {
  await flow.step("osn: an organisation with the dev profile as its admin", async () => {
    const at = Math.floor(suiteNow() / 1000);
    writeRow(
      DB_FILES.osn,
      "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      VENDOR_ORG.id,
      VENDOR_ORG.handle,
      VENDOR_ORG.name,
      DEV_OWNER,
      at,
      at,
    );
    writeRow(
      DB_FILES.osn,
      "INSERT INTO organisation_members (id, organisation_id, profile_id, role, created_at) VALUES (?, ?, ?, 'admin', ?)",
      VENDOR_ORG.membershipId,
      VENDOR_ORG.id,
      DEV_OWNER,
      at,
    );
  });

  const saved = await flow.step(
    "vendor portal: save the organisation's first listing",
    async () => {
      const editor = await flow.newPage(page.context());
      const reads = Promise.all([
        readOf(editor, `${ORG_URL}/billing`),
        readOf(editor, `${ORG_URL}/availability`),
      ]);
      await editor.goto(VENDOR_LISTING);
      await editor.getByRole("textbox", { name: /^Name/ }).fill(listing.name, { timeout: 60_000 });
      await editor.getByRole("checkbox", { name: listing.categoryLabel, exact: true }).check();
      await editor.getByRole("textbox", { name: "Email", exact: true }).fill(listing.email);
      const answered = editor.waitForResponse(
        (r) => r.request().method() === "PUT" && r.url() === LISTING_URL,
      );
      await editor.getByRole("button", { name: "Save listing", exact: true }).click();
      const status = (await answered).status();
      await expect(editor.getByText("Listing saved")).toBeVisible();
      await reads;
      await editor.close();
      return status;
    },
  );
  flow.check("cire-api saves it", 200, saved);
  flow.check(
    "the listing is live, and nobody claimed it",
    `${listing.name}, ${listing.category}, live, claimed by nobody`,
    storedListing(),
  );

  const sent = await flow.step(`enquire with ${listing.name}`, () =>
    enquire(page, listing.name, FIRST_LISTING_ENQUIRY),
  );
  flow.check("cire-api opens the enquiry to the new listing", 201, sent);
  flow.check(
    "its chat holds the couple's sender alone",
    DEV_OWNER,
    membersOf(await chatHolding(FIRST_LISTING_ENQUIRY)),
  );
  const [notice] = await mailFor(listing.email);
  const link = /^https?:\/\/\S+$/m.exec(notice?.text ?? "")?.[0] ?? "no link";
  flow.check("the vendor's email links to the vendor portal's enquiries", VENDOR_ENQUIRIES, link);

  const vendor = await flow.newPage(page.context());
  const answered = await flow.step("vendor portal: open that link and answer", async () => {
    await vendor.goto(link);
    await expect(vendor.getByRole("heading", { name: "Your inbox" })).toBeVisible({
      timeout: 60_000,
    });
    await rowFor(vendor, WEDDING_NAME).click();
    const couples = await messageOnPage(vendor, FIRST_LISTING_ENQUIRY);
    const answer = await replyAsVendor(vendor, VENDOR_REPLY);
    const own = await messageOnPage(vendor, VENDOR_REPLY);
    await shoot(vendor, FLOW, "vendor-thread-first-listing.png");
    return { answer, sides: `${couples.side}, then ${own.side}` };
  });
  flow.check("cire-api takes the vendor's reply", "201 under a key", answered.answer);
  flow.check(
    "the vendor reads the couple's message across from its own",
    `${FROM_THE_OTHER_SIDE}, then ${FROM_THE_READERS_SIDE}`,
    answered.sides,
  );
  flow.check(
    "one person wrote both, each from its own side",
    `${DEV_OWNER} consumer: ${FIRST_LISTING_ENQUIRY} | ${DEV_OWNER} business: ${VENDOR_REPLY}`,
    messagesOf(await chatHolding(VENDOR_REPLY)),
  );

  const read = await flow.step("the couple open their enquiries and read the reply", async () => {
    const couple = await openCoupleThread(flow, page, weddingId, listing.name);
    const own = await messageOnPage(couple, FIRST_LISTING_ENQUIRY);
    const reply = await messageOnPage(couple, VENDOR_REPLY);
    await shoot(couple, FLOW, "couple-thread-first-listing.png");
    await couple.close();
    return { own, reply };
  });
  flow.check(
    "the couple's message is on their own side",
    `${FROM_THE_READERS_SIDE}, You`,
    `${read.own.side}, ${read.own.writer}`,
  );
  flow.check(
    "the vendor's reply is across from it, under the name of whoever wrote it",
    `${FROM_THE_OTHER_SIDE}, ${DEV_OWNER_NAME}`,
    `${read.reply.side}, ${read.reply.writer}`,
  );

  await memberReadsListingSteps(flow, page);
  const byMember = await flow.step("vendor portal: the member answers the couple", async () => {
    const answer = await replyAsVendor(vendor, MEMBER_REPLY);
    await vendor.close();
    return answer;
  });
  flow.check("cire-api takes the member's reply", "201 under a key", byMember);
  const written = messagesOf(await chatHolding(MEMBER_REPLY));

  await outsiderSteps(flow, page);
  flow.check("the chat is as it was", written, messagesOf(await chatHolding(MEMBER_REPLY)));

  await flow.step("osn: the vendor leaves the organisation", async () =>
    writeRow(
      DB_FILES.osn,
      "DELETE FROM organisation_members WHERE id = ?",
      VENDOR_ORG.membershipId,
    ),
  );
  const afterLeaving = await flow.step("cire-api: they try the enquiry's thread again", () =>
    readAndWriteThread(flow, page.context().request, "I have left, but here is more."),
  );
  flow.check("cire-api finds no such enquiry for them either", REFUSED, afterLeaving);
  flow.check("and the chat is as it was", written, messagesOf(await chatHolding(MEMBER_REPLY)));

  await flow.step("osn: the organisation goes", async () =>
    writeRow(DB_FILES.osn, "DELETE FROM organisations WHERE id = ?", VENDOR_ORG.id),
  );
}
