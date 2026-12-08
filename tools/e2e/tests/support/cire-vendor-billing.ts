/**
 * Vendor billing's gate, end to end on the stack: cire-api enforces it
 * (`VENDOR_BILLING_ENFORCED`), asks the billing stand-in (`src/billing.ts`)
 * whether a listing's organisation holds `vendor_pro`, and sends an enquiry
 * to a vendor that does not as an email, telling the couple first that the
 * vendor will get their address.
 *
 * The listing is Lumen Photography (`CIRE_ORGANISER.vendorBilling`), claimed,
 * its organisation subscribed when the run starts. On Email Enquiry Wedding
 * the owner opens the composer: cire-api's read of the listing says the
 * vendor replies in Cire, and the composer says nothing of email. Then the
 * subscription ends, as a webhook would record it, before the owner sends.
 * cire-api refuses the send, 409 `replies_by_email`, writing no enquiry,
 * sending no mail and opening no chat; the composer keeps the words and
 * says, announced and under the message box above Send, that the vendor
 * replies by email and will receive the couple's address, and to send
 * again. No toast says it a second time. That composer is
 * `screenshots/cire-registry-money/enquire-replies-by-email.png`. The owner
 * sends again: the enquiry is stored routed by email, with no chat and the
 * message kept, and its one email reaches the listing's address with the
 * message, the wedding's name and the owner's address, replying to that
 * address. Its thread in the inbox says so and offers no reply box.
 *
 * While the vendor still does not subscribe, the owner opens the composer on
 * Told Enquiry Wedding: cire-api's read says the vendor replies by email,
 * and the composer says so as it opens, the line describing the message box
 * (`screenshots/cire-registry-money/enquire-replies-by-email-on-open.png`).
 * The first Send goes by email, with no refusal first, because the composer
 * sends what its read told the couple: a second email, naming that wedding.
 * The vendor subscribes again, and on Thread Enquiry Wedding the composer
 * says nothing of email, and the enquiry opens a thread: a chat in the Zap
 * stand-in holding the owner and the vendor's claimant and the message, and
 * a notice to the vendor that carries no address and no reply-to. Each
 * composer opens with Send off until a message is typed.
 *
 * cire-api asked billing about Lumen seven times, each with the reference
 * `<osn-api origin>:org_e2e_lumen_photo`: the three composer reads, the
 * refused send and the three sends. These steps join `cire-registry-money`'s
 * sign-in. Every id the run makes is compared, never recorded.
 */

import type { Page } from "@playwright/test";

import { billingRef, CIRE_ORGANISER, DB_FILES, ORIGINS } from "../../src/config";
import type { CapturedMail } from "../../src/mail";
import { shoot } from "./cire-fund-gift";
import { expect, mailFor, queryOne, type Flow } from "./fixtures";

const {
  email: EMAIL_WEDDING,
  told: TOLD_WEDDING,
  thread: THREAD_WEDDING,
  listing,
} = CIRE_ORGANISER.vendorBilling;
const REF = billingRef(listing.orgId);
const LINE = "This vendor replies by email and will receive your email address.";
/** What the line adds once cire-api has refused a send for want of it. */
const SEND_AGAIN = "Send again to go ahead.";
const OWNER_ADDRESS = CIRE_ORGANISER.email;

interface BillingCall {
  readonly method: string;
  readonly ref: string;
  readonly feature: string;
}

interface StandInChat {
  readonly memberProfileIds: readonly string[];
  readonly messages: ReadonlyArray<{ readonly senderProfileId: string; readonly body: string }>;
}

/** Lumen's `check` calls the billing stand-in has served. */
async function lumenChecks(): Promise<BillingCall[]> {
  const calls = (await (
    await fetch(`${ORIGINS.billing}/__e2e/billing/calls`)
  ).json()) as BillingCall[];
  return calls.filter((call) => call.method === "check" && call.ref === REF);
}

async function setSubscribed(active: boolean): Promise<number> {
  const response = await fetch(`${ORIGINS.billing}/__e2e/billing/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ref: REF, active }),
  });
  return response.status;
}

async function chats(): Promise<StandInChat[]> {
  return (await (await fetch(`${ORIGINS.zap}/__e2e/zap/chats`)).json()) as StandInChat[];
}

/** Every message sent to the listing's address so far, without waiting for one. */
async function lumenMail(): Promise<CapturedMail[]> {
  const url = `${ORIGINS.mail}/__e2e/mail?to=${encodeURIComponent(listing.email)}`;
  return (await (await fetch(url)).json()) as CapturedMail[];
}

/** The enquiry stored for `weddingId` and Lumen, as the flow checks it. */
function storedEnquiry(weddingId: string) {
  return queryOne<{
    routing: string;
    chat: string | null;
    body: string | null;
    emailed: number;
    address: number;
  }>(
    DB_FILES.cire,
    `SELECT routing, zap_chat_id AS chat, pending_body AS body,
            emailed_at IS NOT NULL AS emailed, email_carries_address AS address
       FROM vendor_enquiries WHERE wedding_id = ? AND directory_vendor_id = ?`,
    weddingId,
    listing.id,
  );
}

const reachUrl = (weddingId: string) =>
  `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/directory/${listing.id}/reach`;
const enquiriesUrl = (weddingId: string) =>
  `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/enquiries`;

/**
 * Opens Lumen's composer from `weddingId`'s directory and answers what
 * cire-api's read of the listing said, whether the email line shows, and
 * whether Send is off while the message box is empty.
 */
async function openComposer(page: Page, weddingId: string) {
  await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/vendors/browse`);
  const enquire = page.getByRole("button", { name: `Enquire with ${listing.name}` });
  await expect(enquire).toBeVisible({ timeout: 60_000 });
  const read = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url() === reachUrl(weddingId),
  );
  await enquire.click();
  const response = await read;
  const body = (await response.json()) as {
    listing?: { repliesByEmail?: boolean; canReceive?: boolean };
  };
  const dialog = page.getByRole("dialog", { name: `Enquire with ${listing.name}` });
  await expect(dialog).toBeVisible();
  return {
    dialog,
    status: response.status(),
    repliesByEmail: body.listing?.repliesByEmail ?? null,
    canReceive: body.listing?.canReceive ?? null,
    line: await dialog.getByText(LINE).count(),
    sendOffWhileEmpty: await dialog.getByRole("button", { name: "Send", exact: true }).isDisabled(),
  };
}

/**
 * Presses Send and answers cire-api's status and error code. An earlier
 * send's "Enquiry sent" toast is first left to run out (4 s), so a check for
 * the toast after this send reads this send's toast and no other.
 */
async function send(page: Page, weddingId: string) {
  await expect(page.getByText("Enquiry sent")).toHaveCount(0);
  const answered = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url() === enquiriesUrl(weddingId),
  );
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await answered;
  const body = (await response.json()) as { error?: string };
  return { status: response.status(), error: body.error ?? "none" };
}

export async function vendorBillingSteps(flow: Flow, page: Page): Promise<void> {
  const message = "We marry on 14 March 2099 in Sydney. Could you photograph the day?";
  const chatsAtStart = (await chats()).length;

  const subscribed = await flow.step(
    `open ${listing.name}'s composer while it subscribes`,
    async () => openComposer(page, EMAIL_WEDDING.weddingId),
  );
  flow.check("cire-api reads the listing for the composer", 200, subscribed.status);
  flow.check("a subscriber does not reply by email", false, subscribed.repliesByEmail ?? "absent");
  flow.check("the composer says nothing of email", 0, subscribed.line);
  flow.check("Send waits for a message", true, subscribed.sendOffWhileEmpty);
  const firstCheck = await lumenChecks();
  flow.check("billing was asked once about the listing's organisation", 1, firstCheck.length);
  flow.check(
    "by its customer reference, for vendor_pro",
    `${REF} vendor_pro`,
    `${firstCheck[0]?.ref ?? "none"} ${firstCheck[0]?.feature ?? "none"}`,
  );

  flow.check("the subscription ends", 204, await setSubscribed(false));

  const refused = await flow.step(
    "send: cire-api refuses an email the couple was not told of",
    async () => {
      const box = subscribed.dialog.getByLabel("Your message", { exact: true });
      await box.fill(message);
      const answer = await send(page, EMAIL_WEDDING.weddingId);
      const notice = subscribed.dialog.getByRole("alert");
      await expect(notice).toHaveText(`${LINE} ${SEND_AGAIN}`);
      const sendButton = subscribed.dialog.getByRole("button", { name: "Send", exact: true });
      const [boxAt, noticeAt, sendAt] = await Promise.all([
        box.boundingBox(),
        notice.boundingBox(),
        sendButton.boundingBox(),
      ]);
      return {
        ...answer,
        kept: await box.inputValue(),
        // A toast saying it as well would make two.
        told: await page.getByText(SEND_AGAIN).count(),
        underTheBox: boxAt !== null && noticeAt !== null && noticeAt.y >= boxAt.y + boxAt.height,
        aboveSend: noticeAt !== null && sendAt !== null && noticeAt.y + noticeAt.height <= sendAt.y,
      };
    },
  );
  flow.check("cire-api refuses the send", 409, refused.status);
  flow.check("because the vendor replies by email", "replies_by_email", refused.error);
  flow.check("the composer keeps the words", message, refused.kept);
  flow.check("it says so once, in the dialog, with no toast", 1, refused.told);
  flow.check("under the message box", true, refused.underTheBox);
  flow.check("and above Send", true, refused.aboveSend);
  flow.check(
    "no enquiry is stored",
    "none",
    storedEnquiry(EMAIL_WEDDING.weddingId)?.routing ?? "none",
  );
  flow.check("no mail reaches the vendor", 0, (await lumenMail()).length);
  flow.check("no chat is opened", chatsAtStart, (await chats()).length);
  await shoot(page, "cire-registry-money", "enquire-replies-by-email.png");

  const emailed = await flow.step("send again: the enquiry goes by email", async () => {
    const answer = await send(page, EMAIL_WEDDING.weddingId);
    await expect(page.getByText("Enquiry sent")).toBeVisible();
    await expect(subscribed.dialog).toBeHidden();
    return answer;
  });
  flow.check("cire-api opens the enquiry", 201, emailed.status);
  const stored = storedEnquiry(EMAIL_WEDDING.weddingId);
  flow.check(
    "stored routed by email, with no chat, its email sent with the couple's address",
    "email none 1 1",
    `${stored?.routing} ${stored?.chat ?? "none"} ${stored?.emailed} ${stored?.address}`,
  );
  flow.check("its message is kept", message, stored?.body ?? "none");
  const [enquiryMail] = await mailFor(listing.email);
  flow.check("one email reaches the vendor", 1, (await lumenMail()).length);
  flow.check(
    "it names the wedding",
    `New enquiry from ${EMAIL_WEDDING.name}`,
    enquiryMail?.subject ?? "none",
  );
  flow.check("it carries the message", true, enquiryMail?.text.includes(message) ?? false);
  flow.check(
    "it carries the owner's address",
    true,
    enquiryMail?.text.includes(OWNER_ADDRESS) ?? false,
  );
  flow.check("the vendor's reply goes to the owner", OWNER_ADDRESS, enquiryMail?.replyTo ?? "none");
  flow.check("still no chat", chatsAtStart, (await chats()).length);

  const thread = await flow.step("the inbox shows the enquiry as sent by email", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${EMAIL_WEDDING.weddingId}/vendors/enquiries`);
    const row = page.getByRole("button", { name: new RegExp(`^${listing.name}`) });
    await expect(row).toBeVisible();
    const read = page.waitForResponse(
      (r) => r.request().method() === "GET" && /\/enquiries\/[^/]+\/messages$/.test(r.url()),
    );
    await row.click();
    const status = (await read).status();
    await expect(page.getByText(message).first()).toBeVisible();
    await expect(
      page.getByText(
        `Sent to ${listing.name} by email with your email address; they reply to you there.`,
      ),
    ).toBeVisible();
    return { status, replyBox: await page.getByPlaceholder(/write a reply/i).count() };
  });
  flow.check("the thread reads its message", 200, thread.status);
  flow.check("an email enquiry offers no reply box", 0, thread.replyBox);

  const told = await flow.step(
    `open ${listing.name}'s composer from a second wedding while it does not subscribe`,
    async () => {
      const composer = await openComposer(page, TOLD_WEDDING.weddingId);
      await expect(composer.dialog.getByText(LINE)).toBeVisible();
      // The message box names the line as its description.
      const described = await composer.dialog
        .getByLabel("Your message", { exact: true })
        .evaluate((box, line) => {
          const ids = box.getAttribute("aria-describedby")?.split(" ") ?? [];
          return ids.some((id) => document.getElementById(id)?.textContent?.includes(line));
        }, LINE);
      // The earlier send's toast runs out first, so the picture is this composer's.
      await expect(page.getByText("Enquiry sent")).toHaveCount(0);
      await shoot(page, "cire-registry-money", "enquire-replies-by-email-on-open.png");
      return { ...composer, described };
    },
  );
  flow.check("cire-api reads the listing", 200, told.status);
  flow.check(
    "a vendor that does not subscribe replies by email",
    true,
    told.repliesByEmail ?? "absent",
  );
  flow.check("the composer says so as it opens", true, told.described);
  flow.check("Send waits for a message there too", true, told.sendOffWhileEmpty);

  const toldMessage = "We marry on 9 April 2099 in Sydney. Could you photograph the day?";
  const toldSent = await flow.step(
    "send: told first, the enquiry goes by email at once",
    async () => {
      await told.dialog.getByLabel("Your message", { exact: true }).fill(toldMessage);
      const answer = await send(page, TOLD_WEDDING.weddingId);
      await expect(page.getByText("Enquiry sent")).toBeVisible();
      await expect(told.dialog).toBeHidden();
      return answer;
    },
  );
  // The composer sends what its read told the couple, so cire-api does not
  // refuse this first Send.
  flow.check("cire-api opens it at the first Send", 201, toldSent.status);
  const toldRow = storedEnquiry(TOLD_WEDDING.weddingId);
  flow.check(
    "this one too stored routed by email, with no chat, sent with the couple's address",
    "email none 1 1",
    `${toldRow?.routing} ${toldRow?.chat ?? "none"} ${toldRow?.emailed} ${toldRow?.address}`,
  );
  const toldMail = (
    await mailFor(listing.email, (m) => m.subject.includes(TOLD_WEDDING.name))
  ).find((m) => m.subject.includes(TOLD_WEDDING.name));
  flow.check("a second email reaches the vendor", 2, (await lumenMail()).length);
  flow.check(
    "it names the second wedding",
    `New enquiry from ${TOLD_WEDDING.name}`,
    toldMail?.subject ?? "none",
  );
  flow.check("it carries that message", true, toldMail?.text.includes(toldMessage) ?? false);
  flow.check("its reply goes to the owner", OWNER_ADDRESS, toldMail?.replyTo ?? "none");

  flow.check("the vendor subscribes again", 204, await setSubscribed(true));

  const threadMessage = "We marry on 2 May 2099 in Sydney. Are you free that day?";
  const again = await flow.step(`open ${listing.name}'s composer from a third wedding`, async () =>
    openComposer(page, THREAD_WEDDING.weddingId),
  );
  flow.check("cire-api reads the listing again", 200, again.status);
  flow.check("a subscriber still does not reply by email", false, again.repliesByEmail ?? "absent");
  flow.check("the composer says nothing of email again", 0, again.line);
  flow.check("Send waits for a message once more", true, again.sendOffWhileEmpty);
  const opened = await flow.step("send: the enquiry opens a thread", async () => {
    await again.dialog.getByLabel("Your message", { exact: true }).fill(threadMessage);
    const answer = await send(page, THREAD_WEDDING.weddingId);
    await expect(page.getByText("Enquiry sent")).toBeVisible();
    return answer;
  });
  flow.check("cire-api opens the thread", 201, opened.status);
  const threadRow = storedEnquiry(THREAD_WEDDING.weddingId);
  flow.check(
    "stored as a thread with a chat and nothing held",
    "thread true none",
    `${threadRow?.routing} ${threadRow?.chat !== null && threadRow?.chat !== undefined} ${threadRow?.body ?? "none"}`,
  );
  const opener = (await chats()).find((chat) =>
    chat.messages.some((m) => m.body === threadMessage),
  );
  flow.check("the Zap stand-in opened one more chat", chatsAtStart + 1, (await chats()).length);
  flow.check(
    "between the owner and the vendor's claimant",
    `${CIRE_ORGANISER.profileId} ${listing.claimantProfileId}`,
    opener?.memberProfileIds.join(" ") ?? "none",
  );
  flow.check(
    "holding the owner's message alone",
    `1 ${CIRE_ORGANISER.profileId}`,
    `${opener?.messages.length ?? 0} ${opener?.messages[0]?.senderProfileId ?? "none"}`,
  );
  const notices = await mailFor(listing.email, (m) => m.subject.includes(THREAD_WEDDING.name));
  const notice = notices.find((m) => m.subject.includes(THREAD_WEDDING.name));
  flow.check(
    "the vendor's notice of the thread carries no address",
    false,
    notice?.text.includes(OWNER_ADDRESS) ?? true,
  );
  flow.check("and no reply-to", "", notice?.replyTo ?? "none");

  flow.check(
    "billing was asked about the listing's organisation seven times",
    7,
    (await lumenChecks()).length,
  );
}
