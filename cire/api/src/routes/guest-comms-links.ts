import type { DeletionRecordStore } from "@shared/db-utils/deletion-records";
import { LEGAL_ENTITY } from "@shared/legal";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { instrumentDeletionRecords } from "../lib/deletion-records";
import { getWaitUntil } from "../lib/execution-ctx";
import { type GuestLinkKeys, type GuestLinkTarget, openGuestLink } from "../lib/guest-comms-links";
import { linkPage, linkPageResponse, tooManyLinksResponse } from "../lib/link-page";
import { metricGuestCommsLink } from "../metrics";
import { rateLimitMiddleware } from "../middleware/rate-limit";
import { runCire } from "../observability";
import { mailboxKey } from "../services/email-suppression";
import {
  type ConfirmResult,
  guestCommsService,
  type UnsubscribeResult,
} from "../services/guest-comms";

/**
 * The links in emails to a wedding's guests, which work without signing in.
 * Every email has the first; the second is in the one that asks whether an
 * unsubscribed address may be emailed again:
 *
 *   GET  /api/guest-comms/unsubscribe?t=<token>   a page asking to confirm
 *   POST /api/guest-comms/unsubscribe?t=<token>   stops this wedding's emails to the address
 *   GET  /api/guest-comms/confirm?t=<token>       a page asking to confirm
 *   POST /api/guest-comms/confirm?t=<token>       starts them again
 *
 * Each email names the unsubscribe POST in its `List-Unsubscribe` and
 * `List-Unsubscribe-Post` headers (RFC 8058), so a mail client can stop it in
 * one click. A token (`lib/guest-comms-links.ts`) is sealed under
 * `CIRE_GUEST_LINK_SECRET`, with a key of its own for each link, and names one
 * seat, one wedding, where the email went and when; nothing happens without a
 * valid one.
 *
 * GET never changes anything: mail scanners and link previews fetch every link
 * in a message. The page's button POSTs back to the same URL.
 *
 * Mounted BEFORE the app-wide CSRF origin guard: a mail client's one-click POST
 * carries no Origin, and the page's own form carries this API's origin, which
 * is not a site origin. The sealed token is what authorises the request.
 *
 * The page says what is now true: stopped, confirmed, still stopped because the
 * address was unsubscribed or removed after the email went, or that the wedding
 * is gone. Only the link's holder sees it, and it names nobody.
 * Each link has its own pages for a bad link, a missing key and a failed
 * write, because one reader wants the emails and the other does not. Over the
 * limit the answer is a page too. Without a key no email carries a link, and
 * the routes answer 503.
 *
 * An unsubscribe that changed something, a time moved on aside, is recorded
 * outside the database once its batch has run (`guest_unsubscribed`: the
 * wedding, the mailbox's hash and the account, or none), so a restore of the
 * database cannot bring the address back unseen. One try, after the page
 * answers where the Worker can wait for it: a record that cannot be written is
 * logged and counted, and the page says what the batch did.
 */
export interface GuestCommsLinkRouteOptions {
  /** Both link keys, derived on first use, or `null` when guest links are off. */
  keys: (() => Promise<GuestLinkKeys>) | null;
  /** Per-IP limiter. Generous: a real person clicks once. */
  limiter: RateLimiterBackend;
  /** Where an unsubscribe is recorded; absent, none is, and the unsubscribe still goes ahead. */
  deletionRecords?: DeletionRecordStore;
}

const UNSUBSCRIBE_PATH = "/api/guest-comms/unsubscribe";
const CONFIRM_PATH = "/api/guest-comms/confirm";

type Link = "unsubscribe" | "confirm";

const PRIVACY_EMAIL = `<a href="mailto:${LEGAL_ENTITY.privacyEmail}">${LEGAL_ENTITY.privacyEmail}</a>`;

const OTHER_WAYS = `remove your email address on your invitation. If your invitation is linked to your musubi account, unlink it there as well. Or write to ${PRIVACY_EMAIL} and we will stop them.`;

const NOT_CONFIRMED = "Until you confirm, we send no other wedding emails to this address.";

const START_AGAIN = "We will then ask you, by email, to confirm that you want these emails.";

type LinkPages = Record<"ask" | "nothing" | "invalid" | "unavailable" | "failed", string>;

const STOP_BUTTON = `<form method="post"><button type="submit">Stop these emails</button></form>`;

const ACCOUNT_ASK = linkPage(
  "Stop emails about this wedding",
  `<h1>Stop emails about this wedding?</h1><p>We delete the address we keep from your musubi account for this wedding, and you get no more of its emails.</p>${STOP_BUTTON}`,
);

const PAGES = {
  unsubscribe: {
    ask: linkPage(
      "Stop emails about this wedding",
      `<h1>Stop emails about this wedding?</h1><p>We take this address off this wedding’s guest list, and you get no more of its emails here.</p>${STOP_BUTTON}`,
    ),
    nothing: linkPage(
      "Link no longer applies",
      `<h1>This link no longer applies</h1><p>This wedding is no longer on Cire, so there are no emails to stop.</p>`,
    ),
    invalid: linkPage(
      "Link not recognised",
      `<h1>This link is not recognised</h1><p>It may be incomplete. To stop these emails, ${OTHER_WAYS}</p>`,
    ),
    unavailable: linkPage(
      "Not available",
      `<h1>This link is not available right now</h1><p>To stop these emails, ${OTHER_WAYS}</p>`,
    ),
    failed: linkPage(
      "Something went wrong",
      `<h1>Something went wrong</h1><p>We could not stop these emails just now. Go back and press the button again in a moment.</p><p>If that does not work, ${OTHER_WAYS}</p>`,
    ),
  },
  confirm: {
    ask: linkPage(
      "Confirm your email",
      `<h1>Confirm your email?</h1><p>This address was unsubscribed from this wedding’s emails. If you confirm, its hosts can send you their news here again. Each email has a link that stops them.</p><form method="post"><button type="submit">Confirm my email</button></form>`,
    ),
    nothing: linkPage(
      "Link no longer applies",
      `<h1>This link no longer applies</h1><p>This wedding is no longer on Cire, so there is nothing to confirm.</p>`,
    ),
    invalid: linkPage(
      "Link not recognised",
      `<h1>This link is not recognised</h1><p>It may be incomplete. Go back to the email and press “Confirm my email” again, or copy the whole link under the button.</p><p>${NOT_CONFIRMED}</p>`,
    ),
    unavailable: linkPage(
      "Not available",
      `<h1>This link is not available right now</h1><p>Please try again later. ${NOT_CONFIRMED}</p>`,
    ),
    failed: linkPage(
      "Something went wrong",
      `<h1>Something went wrong</h1><p>We could not confirm your email just now. Go back and press the button again in a moment.</p>`,
    ),
  },
} satisfies Record<Link, LinkPages>;

const DONE = {
  addressStopped: linkPage(
    "Emails stopped",
    `<h1>Emails stopped</h1><p>We have taken this address off this wedding’s guest list, and will not send its emails here again unless you ask for them.</p><p>If you change your mind, add the address again on your invitation, under “Wedding emails”. ${START_AGAIN}</p>`,
  ),
  accountStopped: linkPage(
    "Emails stopped",
    `<h1>Emails stopped</h1><p>We have deleted the address we kept from your musubi account for this wedding. You get no more of its emails there, or at the address on your invitation if it has one, unless you ask for them.</p><p>If you change your mind, unlink your musubi account on your invitation, then link it again. ${START_AGAIN}</p>`,
  ),
  confirmed: linkPage(
    "Email confirmed",
    `<h1>Thank you</h1><p>Your email is confirmed. You will get this wedding’s news here the next time your hosts send some. Each email has a link that stops them.</p>`,
  ),
  stillStopped: linkPage(
    "Emails are still stopped",
    `<h1>Emails to this address are still stopped</h1><p>After we sent you this link, the address was unsubscribed again, or removed on the invitation.</p><p>To start the emails, add it again on your invitation, under “Wedding emails”.</p>`,
  ),
} as const;

async function targetOf(
  keys: () => Promise<GuestLinkKeys>,
  link: Link,
  token: string,
): Promise<GuestLinkTarget | null> {
  return openGuestLink((await keys())[link], token);
}

const act = (db: Db, link: Link, target: GuestLinkTarget, at: Date) =>
  runCire(
    (link === "unsubscribe"
      ? guestCommsService.unsubscribe(target, at)
      : guestCommsService.confirm(target).pipe(Effect.map((result) => ({ result, changed: 0 })))
    ).pipe(
      Effect.provideService(DbService, db),
      Effect.catch(() => Effect.succeed("failed" as const)),
      Effect.catchDefect(() => Effect.succeed("failed" as const)),
    ),
  );

const recordUnsubscribe = (store: DeletionRecordStore, target: GuestLinkTarget, at: Date) =>
  runCire(
    instrumentDeletionRecords(store)
      .write({
        v: 1,
        kind: "guest_unsubscribed",
        at: at.getTime(),
        weddingId: target.weddingId,
        mailbox: mailboxKey(target.emailHash),
        osnAccountId: target.osnAccountId,
      })
      .pipe(
        Effect.catch(() => Effect.void),
        Effect.catchDefect(() =>
          Effect.logError("deletion record write failed", { kind: "guest_unsubscribed" }),
        ),
      ),
  );

const answerPage = (
  link: Link,
  target: GuestLinkTarget,
  result: UnsubscribeResult | ConfirmResult,
): string => {
  if (result === "nothing") return PAGES[link].nothing;
  if (link === "unsubscribe") {
    return target.osnAccountId === null ? DONE.addressStopped : DONE.accountStopped;
  }
  return result === "stopped" ? DONE.stillStopped : DONE.confirmed;
};

export const createGuestCommsLinkRoutes = (
  db: Db,
  { keys, limiter, deletionRecords }: GuestCommsLinkRouteOptions,
) => {
  const routes = new Elysia().use(rateLimitMiddleware(limiter, tooManyLinksResponse));
  for (const [path, link] of [
    [UNSUBSCRIBE_PATH, "unsubscribe"],
    [CONFIRM_PATH, "confirm"],
  ] as const) {
    routes
      .get(path, async ({ query }) => {
        if (!keys) return linkPageResponse(PAGES[link].unavailable, 503);
        const target = await targetOf(keys, link, typeof query.t === "string" ? query.t : "");
        if (!target) return linkPageResponse(PAGES[link].invalid, 400);
        const ofAccount = link === "unsubscribe" && target.osnAccountId !== null;
        return linkPageResponse(ofAccount ? ACCOUNT_ASK : PAGES[link].ask, 200);
      })
      .post(path, { parse: () => ({}) }, async ({ query, request }) => {
        if (!keys) {
          metricGuestCommsLink(link, "unavailable");
          return linkPageResponse(PAGES[link].unavailable, 503);
        }
        const target = await targetOf(keys, link, typeof query.t === "string" ? query.t : "");
        if (!target) {
          metricGuestCommsLink(link, "invalid");
          await runCire(Effect.logInfo("guest comms link", { link, outcome: "invalid" }));
          return linkPageResponse(PAGES[link].invalid, 400);
        }
        const at = new Date();
        const done = await act(db, link, target, at);
        if (done === "failed") {
          metricGuestCommsLink(link, "failed");
          await runCire(Effect.logError("guest comms link write failed", { link }));
          return linkPageResponse(PAGES[link].failed, 500);
        }
        const { result, changed } = done;
        if (changed > 0 && deletionRecords !== undefined) {
          const recording = recordUnsubscribe(deletionRecords, target, at);
          const waitUntil = getWaitUntil(request);
          if (waitUntil) waitUntil(recording);
          else await recording;
        }
        const outcome = result === "nothing" ? "nothing" : "done";
        metricGuestCommsLink(link, outcome);
        await runCire(Effect.logInfo("guest comms link", { link, outcome }));
        return linkPageResponse(answerPage(link, target, result), 200);
      });
  }
  return routes;
};
