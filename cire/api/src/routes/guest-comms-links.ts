import { LEGAL_ENTITY } from "@shared/legal";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { type GuestLinkKeys, type GuestLinkTarget, openGuestLink } from "../lib/guest-comms-links";
import { metricGuestCommsLink } from "../metrics";
import { rateLimitMiddleware } from "../middleware/rate-limit";
import { runCire } from "../observability";
import {
  type ConfirmResult,
  guestCommsService,
  type UnsubscribeResult,
} from "../services/guest-comms";

/**
 * The two links in every email to a wedding's guests, which work without
 * signing in:
 *
 *   GET  /api/guest-comms/unsubscribe?t=<token>   a page asking to confirm
 *   POST /api/guest-comms/unsubscribe?t=<token>   stops this wedding's emails to the address
 *   GET  /api/guest-comms/confirm?t=<token>       a page asking to confirm
 *   POST /api/guest-comms/confirm?t=<token>       confirms the address for the wedding
 *
 * Each email names the unsubscribe POST in its `List-Unsubscribe` and
 * `List-Unsubscribe-Post` headers (RFC 8058), so a mail client can stop it in
 * one click. A token (`lib/guest-comms-links.ts`) is sealed under
 * `CIRE_GUEST_LINK_SECRET`, with a key of its own for each link, and names one
 * seat, one wedding and where the email went; nothing happens without a valid
 * one.
 *
 * GET never changes anything: mail scanners and link previews fetch every link
 * in a message. The page's button POSTs back to the same URL.
 *
 * Mounted BEFORE the app-wide CSRF origin guard: a mail client's one-click POST
 * carries no Origin, and the page's own form carries this API's origin, which
 * is not a site origin. The sealed token is what authorises the request.
 *
 * The page says what is now true: stopped, confirmed, confirmed at an address
 * whose emails are stopped, or that the link no longer applies because nothing
 * was there to change. Only the link's holder sees it, and it names nobody.
 * Without a key no email carries a link, and the routes answer 503.
 */
export interface GuestCommsLinkRouteOptions {
  /** Both link keys, derived on first use, or `null` when guest links are off. */
  keys: (() => Promise<GuestLinkKeys>) | null;
  /** Per-IP limiter. Generous: a real person clicks once. */
  limiter: RateLimiterBackend;
}

const UNSUBSCRIBE_PATH = "/api/guest-comms/unsubscribe";
const CONFIRM_PATH = "/api/guest-comms/confirm";

const page = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{font-family:system-ui,-apple-system,sans-serif;color:#0a0a0a;max-width:480px;margin:0 auto;padding:48px 24px;line-height:1.5}button{font:inherit;padding:10px 22px;border-radius:999px;border:1px solid #0a0a0a;background:#0a0a0a;color:#fff;cursor:pointer}p.muted{color:#666;font-size:14px}</style></head><body>${body}<p class="muted">Cire Weddings</p></body></html>`;

const OTHER_WAYS = `Remove your email address on your invitation, or write to <a href="mailto:${LEGAL_ENTITY.privacyEmail}">${LEGAL_ENTITY.privacyEmail}</a>, and we will stop emailing you about this wedding.`;

const PAGES = {
  unsubscribeAsk: page(
    "Stop emails about this wedding",
    `<h1>Stop emails about this wedding?</h1><p>You will stop getting emails about this wedding at this address.</p><form method="post"><button type="submit">Stop these emails</button></form>`,
  ),
  unsubscribedAddress: page(
    "Emails stopped",
    `<h1>Done</h1><p>We will not email this address about this wedding again. If you change your mind, save your address again on your invitation.</p>`,
  ),
  unsubscribedAccount: page(
    "Emails stopped",
    `<h1>Done</h1><p>We will not email your musubi account’s address about this wedding again, at any seat it is linked to. If you change your mind, unlink your musubi account on your invitation and link it again.</p>`,
  ),
  confirmAsk: page(
    "Confirm your email",
    `<h1>Confirm your email?</h1><p>This wedding’s hosts can then send you its news at this address. Every email has a link to stop them.</p><form method="post"><button type="submit">Confirm my email</button></form>`,
  ),
  confirmed: page(
    "Email confirmed",
    `<h1>Thank you</h1><p>Your email address is confirmed for this wedding. Every email about it has a link to stop them.</p>`,
  ),
  confirmedStopped: page(
    "Email confirmed, emails stopped",
    `<h1>Your address is confirmed, but emails to it are stopped</h1><p>Someone stopped this wedding’s emails to this address. To get them again, save your address again on your invitation.</p>`,
  ),
  nothing: page(
    "Link no longer applies",
    `<h1>This link no longer applies</h1><p>Nothing was changed. ${OTHER_WAYS}</p>`,
  ),
  invalid: page(
    "Link not recognised",
    `<h1>This link is not recognised</h1><p>It may be incomplete. ${OTHER_WAYS}</p>`,
  ),
  unavailable: page(
    "Not available",
    `<h1>This link is not available right now</h1><p>${OTHER_WAYS}</p>`,
  ),
  failed: page(
    "Something went wrong",
    `<h1>Something went wrong</h1><p>Nothing was changed. Please try again in a moment.</p>`,
  ),
} as const;

const html = (body: string, status: number): Response =>
  new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  });

type Link = "unsubscribe" | "confirm";

async function targetOf(
  keys: () => Promise<GuestLinkKeys>,
  link: Link,
  token: string,
): Promise<GuestLinkTarget | null> {
  const target = await openGuestLink((await keys())[link], token);
  if (link === "confirm" && target?.to.address === undefined) return null;
  return target;
}

const act = (db: Db, link: Link, target: GuestLinkTarget) =>
  runCire(
    (link === "unsubscribe"
      ? guestCommsService.unsubscribe(target)
      : guestCommsService.confirm({
          weddingId: target.weddingId,
          guestId: target.guestId,
          emailHash: target.to.address!,
        })
    ).pipe(
      Effect.provideService(DbService, db),
      Effect.catch(() => Effect.succeed("failed" as const)),
      Effect.catchDefect(() => Effect.succeed("failed" as const)),
    ),
  );

const answerPage = (
  link: Link,
  target: GuestLinkTarget,
  result: UnsubscribeResult | ConfirmResult,
): string => {
  if (result === "nothing") return PAGES.nothing;
  if (link === "unsubscribe") {
    return target.to.account === undefined ? PAGES.unsubscribedAddress : PAGES.unsubscribedAccount;
  }
  return result === "stopped" ? PAGES.confirmedStopped : PAGES.confirmed;
};

export const createGuestCommsLinkRoutes = (
  db: Db,
  { keys, limiter }: GuestCommsLinkRouteOptions,
) => {
  const routes = new Elysia().use(rateLimitMiddleware(limiter));
  for (const [path, link] of [
    [UNSUBSCRIBE_PATH, "unsubscribe"],
    [CONFIRM_PATH, "confirm"],
  ] as const) {
    routes
      .get(path, async ({ query }) => {
        if (!keys) return html(PAGES.unavailable, 503);
        const target = await targetOf(keys, link, typeof query.t === "string" ? query.t : "");
        if (!target) return html(PAGES.invalid, 400);
        return html(link === "unsubscribe" ? PAGES.unsubscribeAsk : PAGES.confirmAsk, 200);
      })
      .post(
        path,
        async ({ query }) => {
          if (!keys) {
            metricGuestCommsLink(link, "unavailable");
            return html(PAGES.unavailable, 503);
          }
          const target = await targetOf(keys, link, typeof query.t === "string" ? query.t : "");
          if (!target) {
            metricGuestCommsLink(link, "invalid");
            await runCire(Effect.logInfo("guest comms link", { link, outcome: "invalid" }));
            return html(PAGES.invalid, 400);
          }
          const result = await act(db, link, target);
          if (result === "failed") {
            metricGuestCommsLink(link, "failed");
            await runCire(Effect.logError("guest comms link write failed", { link }));
            return html(PAGES.failed, 500);
          }
          const outcome = result === "nothing" ? "nothing" : "done";
          metricGuestCommsLink(link, outcome);
          await runCire(Effect.logInfo("guest comms link", { link, outcome }));
          return html(answerPage(link, target, result), 200);
        },
        { parse: () => ({}) },
      );
  }
  return routes;
};
