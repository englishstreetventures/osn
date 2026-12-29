import type { DeletionRecordStore } from "@shared/db-utils/deletion-records";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { holdToTheEnd, recordAfterWrite } from "../lib/deletion-records";
import { verifyDigestStopToken } from "../lib/digest-stop";
import { linkPage, linkPageResponse } from "../lib/link-page";
import { rateLimitMiddleware } from "../middleware/rate-limit";
import { runCire } from "../observability";
import { rsvpDigestService } from "../services/rsvp-digest";

/**
 * One-click stop for the daily RSVP digest, without signing in:
 *
 *   GET  /api/rsvp-digest/stop?t=<token>   a page asking to confirm
 *   POST /api/rsvp-digest/stop?t=<token>   turns the digest off
 *
 * Each digest email links the GET and names the POST in its
 * `List-Unsubscribe` / `List-Unsubscribe-Post` headers (RFC 8058), so a mail
 * client can stop it in one click. The token (`lib/digest-stop.ts`) names one
 * person and one wedding and is HMAC-signed; nothing happens without a valid
 * one.
 *
 * GET never changes anything: mail scanners and link previews fetch every link
 * in a message, and a stop that fired on GET would turn digests off nobody
 * asked to stop. The page's button POSTs back to the same URL.
 *
 * Mounted BEFORE the app-wide CSRF origin guard. A mail provider's one-click
 * POST carries no Origin, and the confirm page's own form carries this API's
 * origin, which is not a portal origin; the guard would refuse both. The
 * signed token is what authorises the request, and all it can do is turn one
 * person's digest off.
 *
 * Answers the same "stopped" page whether or not the person still holds a
 * seat that receives the digest, so the link says nothing about who is a host
 * now. Without a signing key (no `CIRE_OIDC_CLIENT_SECRET`) no email carries a
 * link, and the route answers 503.
 *
 * A stop that turned a digest off is recorded outside the database once it is
 * written (`rsvp_digest_stopped`: the wedding and the person's profile), so a
 * restore of the database cannot turn it on again unseen. The page does not
 * wait for the record where the Worker can, and says what the write did
 * whether or not the record could be written.
 */

export interface RsvpDigestStopRouteOptions {
  /** The stop-link MAC key, derived on first use, or `null` when stop links are off. */
  key: (() => Promise<CryptoKey>) | null;
  /** Per-IP limiter. Generous: a real person clicks once. */
  limiter: RateLimiterBackend;
  /** Where a stop is recorded; absent, none is, and the stop still goes ahead. */
  deletionRecords?: DeletionRecordStore;
}

const PATH = "/api/rsvp-digest/stop";

const CONFIRM = linkPage(
  "Stop the daily RSVP summary",
  `<h1>Stop the daily RSVP summary?</h1><p>You will stop getting the daily email about RSVP changes for this wedding. Your co-hosts keep theirs.</p><form method="post"><button type="submit">Stop these emails</button></form>`,
);

const STOPPED = linkPage(
  "Daily RSVP summary stopped",
  `<h1>Done</h1><p>You will not get the daily RSVP summary for this wedding again. To get it again, sign in and turn on "Email me a daily summary" on the wedding's Overview page.</p>`,
);

const INVALID = linkPage(
  "Link not recognised",
  `<h1>This link is not recognised</h1><p>It may be incomplete. To stop the daily RSVP summary, sign in and turn off "Email me a daily summary" on the wedding's Overview page.</p>`,
);

const UNAVAILABLE = linkPage(
  "Not available",
  `<h1>This link is not available right now</h1><p>To stop the daily RSVP summary, sign in and turn off "Email me a daily summary" on the wedding's Overview page.</p>`,
);

const FAILED = linkPage(
  "Something went wrong",
  `<h1>Something went wrong</h1><p>Your daily RSVP summary was not stopped. Please try again in a moment.</p>`,
);

type StopOutcome = "stopped" | "no_seat" | "invalid";

const logOutcome = (outcome: StopOutcome) =>
  runCire(Effect.logInfo("rsvp digest stop", { outcome }));

export const createRsvpDigestStopRoutes = (
  db: Db,
  { key, limiter, deletionRecords }: RsvpDigestStopRouteOptions,
) =>
  new Elysia()
    .use(rateLimitMiddleware(limiter))
    .get(PATH, async ({ query }) => {
      if (!key) return linkPageResponse(UNAVAILABLE, 503);
      const token = typeof query.t === "string" ? query.t : "";
      const target = await verifyDigestStopToken(await key(), token);
      if (!target) {
        await logOutcome("invalid");
        return linkPageResponse(INVALID, 400);
      }
      return linkPageResponse(CONFIRM, 200);
    })
    .post(PATH, { parse: () => ({}) }, ({ query, request }) =>
      holdToTheEnd(request, async () => {
        if (!key) return linkPageResponse(UNAVAILABLE, 503);
        const token = typeof query.t === "string" ? query.t : "";
        const target = await verifyDigestStopToken(await key(), token);
        if (!target) {
          await logOutcome("invalid");
          return linkPageResponse(INVALID, 400);
        }
        const done = await runCire(
          rsvpDigestService.stop(target).pipe(
            Effect.provideService(DbService, db),
            Effect.catch(() => Effect.succeed(null)),
            Effect.catchDefect(() => Effect.succeed(null)),
          ),
        );
        if (done === null) {
          await runCire(Effect.logError("rsvp digest stop failed"));
          return linkPageResponse(FAILED, 500);
        }
        if (done.changed) {
          await recordAfterWrite(
            deletionRecords,
            {
              v: 1,
              kind: "rsvp_digest_stopped",
              at: Temporal.Now.instant().epochMilliseconds,
              weddingId: target.weddingId,
              profileId: target.osnProfileId,
            },
            request,
          );
        }
        await logOutcome(done.outcome);
        return linkPageResponse(STOPPED, 200);
      }),
    );
