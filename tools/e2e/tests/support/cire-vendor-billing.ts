import type { Page } from "@playwright/test";

import { billingCalls, endSubscription, subscribe, type BillingCall } from "../../src/billing";
import { billingRef, CIRE_ORGANISER, DB_FILES, ORIGINS } from "../../src/config";
import type { CapturedMail } from "../../src/mail";
import type { StandInChat } from "../../src/zap";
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
const SEND_AGAIN = "Send again to go ahead.";
const OWNER_ADDRESS = CIRE_ORGANISER.email;

async function lumenChecks(): Promise<BillingCall[]> {
  return (await billingCalls()).filter((call) => call.method === "check" && call.ref === REF);
}

/** Every chat the Zap stand-in holds, its seeded ones first. */
export async function chats(): Promise<StandInChat[]> {
  return (await (await fetch(`${ORIGINS.zap}/__e2e/zap/chats`)).json()) as StandInChat[];
}

async function lumenMail(): Promise<CapturedMail[]> {
  const url = `${ORIGINS.mail}/__e2e/mail?to=${encodeURIComponent(listing.email)}`;
  return (await (await fetch(url)).json()) as CapturedMail[];
}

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

  flow.check("the subscription ends", "canceled", await endSubscription(REF));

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
    const askedToMove = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === reachUrl(EMAIL_WEDDING.weddingId),
    );
    await row.click();
    const status = (await read).status();
    const reach = (await (await askedToMove).json()) as { sharing: { enquired: string | null } };
    await expect(page.getByText(message).first()).toBeVisible();
    await expect(
      page.getByText(
        `Sent to ${listing.name} by email with your email address; they reply to you there.`,
      ),
    ).toBeVisible();
    await page.evaluate(
      () => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))),
    );
    return {
      status,
      enquired: reach.sharing.enquired,
      replyBox: await page.getByPlaceholder(/write a reply/i).count(),
      offers: await page.getByRole("button", { name: "Move to a conversation" }).count(),
    };
  });
  flow.check("the thread reads its message", 200, thread.status);
  flow.check("an email enquiry offers no reply box", 0, thread.replyBox);
  flow.check(
    "nor a move to a conversation while its vendor replies by email",
    "stands 0",
    `${thread.enquired} ${thread.offers}`,
  );

  const told = await flow.step(
    `open ${listing.name}'s composer from a second wedding while it does not subscribe`,
    async () => {
      const composer = await openComposer(page, TOLD_WEDDING.weddingId);
      await expect(composer.dialog.getByText(LINE)).toBeVisible();
      const described = await composer.dialog
        .getByLabel("Your message", { exact: true })
        .evaluate((box, line) => {
          const ids = box.getAttribute("aria-describedby")?.split(" ") ?? [];
          return ids.some((id) => document.getElementById(id)?.textContent?.includes(line));
        }, LINE);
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

  flow.check("the vendor subscribes again, with no second trial", "active", await subscribe(REF));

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
    "with the couple's sender alone in it",
    CIRE_ORGANISER.profileId,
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

  const mailBefore = (await lumenMail()).length;
  const moved = await flow.step(
    "the first enquiry can move now that its vendor subscribes, and does",
    async () => {
      await page.goto(`${ORIGINS.cireHost}/#/w/${EMAIL_WEDDING.weddingId}/vendors/enquiries`);
      const row = page.getByRole("button", { name: new RegExp(`^${listing.name}`) });
      await expect(row).toBeVisible();
      const askedToMove = page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url() === reachUrl(EMAIL_WEDDING.weddingId),
      );
      await row.click();
      const reach = (await (await askedToMove).json()) as { sharing: { enquired: string | null } };
      const answered = page.waitForResponse(
        (r) => r.request().method() === "POST" && /\/enquiries\/[^/]+\/move$/.test(r.url()),
      );
      await page.getByRole("button", { name: "Move to a conversation" }).click();
      const response = await answered;
      const { outcome } = (await response.json()) as { outcome?: string };
      await expect(page.getByPlaceholder(/write a reply/i)).toBeVisible();
      await expect(page.getByText("Your enquiry is now a conversation in Cire")).toBeVisible();
      await expect(page.getByText(message)).toHaveCount(1);
      await shoot(page, "cire-registry-money", "enquiry-moved.png");
      return {
        enquired: reach.sharing.enquired,
        answer: `${response.status()} ${outcome ?? "none"}`,
        undelivered: await page.getByText(/not delivered yet/i).count(),
      };
    },
  );
  flow.check("cire-api says the enquiry can move", "can_move", moved.enquired ?? "none");
  flow.check("and moves it", "201 moved", moved.answer);
  flow.check("the page calls no message undelivered", 0, moved.undelivered);
  const movedRow = storedEnquiry(EMAIL_WEDDING.weddingId);
  flow.check(
    "it is stored as a thread with a chat and nothing held",
    "thread true none",
    `${movedRow?.routing} ${Boolean(movedRow?.chat)} ${movedRow?.body ?? "none"}`,
  );
  const movedChat = (await chats()).find((c) => c.messages.some((m) => m.body === message));
  flow.check("the Zap stand-in opened a second chat", chatsAtStart + 2, (await chats()).length);
  flow.check("holding the first message alone", 1, movedChat?.messages.length ?? 0);
  flow.check("the vendor gets no further email", mailBefore, (await lumenMail()).length);

  flow.check(
    "billing was asked about the listing's organisation ten times",
    10,
    (await lumenChecks()).length,
  );
}
