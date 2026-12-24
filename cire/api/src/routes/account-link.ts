import { ACCOUNT_EMAIL_NOTICE } from "@cire/guest-email";
import type { DeletionRecordStore } from "@shared/db-utils/deletion-records";
import type { FeatureFlags } from "@shared/feature-flags";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { Data, Effect, Option, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import {
  ACCOUNT_LINKING_FLAG,
  type AccountLinking,
  isAccountLinkingOn,
} from "../lib/account-linking";
import { buildSessionCookies, parseOrganiserSessionToken, parseSessionToken } from "../lib/cookie";
import { recordAfterWrite, runToTheEnd } from "../lib/deletion-records";
import {
  measureAccountLinkResolve,
  metricAccountLinkRequest,
  metricAccountLinkUnlink,
} from "../metrics";
import { sessionAuth } from "../middleware/auth";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddleware } from "../middleware/rate-limit";
import { runCire } from "../observability";
import { accountLinkService } from "../services/account-link";
import { guestEmailService } from "../services/guest-email";
import type { OsnAccountResolver } from "../services/osn-bridge";
import { sessionService } from "../services/session";

const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

const PREFIX = "/api/account/link";

class OsnAccountLookupError extends Data.TaggedError("OsnAccountLookupError")<{
  reason: string;
}> {}

/**
 * The guest-only account-link route (DELETE unlink). Gated by the guest session
 * cookie alone — an invitee removes their own household's links without
 * needing a live OSN token. The household's link state is not read here: the
 * claim and restore responses carry it (`accountLink`), so the guest site
 * draws the account-link box without a request of its own. The POST link
 * lives in a separate instance ({@link createAccountLinkPostRoute}) because it
 * additionally requires an OSN token; keeping them apart is what method-gates
 * the OSN check to POST (the same sibling-instance pattern rsvp + organiser routes
 * use).
 *
 * Both instances share a per-IP `limiter` so a session can't drive unbounded
 * membership probes or unlink churn.
 *
 * An unlink that removed a link is recorded outside the database in
 * `deletionRecords` once it is written (`guest_unlinked`: the wedding, the seat
 * and the account), so a restore of the database cannot bring the link back
 * unseen. The answer does not wait for the record where the Worker can, and is
 * the same when the record cannot be written.
 */
export const createAccountLinkRoutes = (
  db: Db,
  limiter: RateLimiterBackend,
  linking: AccountLinking,
  secureCookies: boolean = false,
  deletionRecords?: DeletionRecordStore,
) =>
  new Elysia({ prefix: PREFIX })
    .use(rateLimitMiddleware(limiter))
    .use(sessionAuth(db, secureCookies))
    .delete("/:guestId", async ({ familyId, memberGuestId, params, request, set }) => {
      if (!familyId) {
        set.status = 401;
        return { error: "Unauthorized" };
      }
      const guestId = params.guestId;
      if (guestId !== memberGuestId) {
        metricAccountLinkUnlink("error");
        set.status = 403;
        return { error: "not_your_seat" };
      }
      const linkingOn = await isAccountLinkingOn(linking, familyId);
      return runToTheEnd(
        request,
        Effect.gen(function* () {
          const { result, linkedAccountId } = yield* accountLinkService.memberMatch(
            guestId,
            parseOrganiserSessionToken(request.headers.get("cookie"), secureCookies),
            linkingOn ? linking.resolveAccountIdFresh : undefined,
          );
          if (!linkingOn && result !== "match") {
            yield* Effect.sync(() => metricAccountLinkUnlink("error"));
            set.status = 403;
            return { error: "not_your_seat" };
          }
          if (result !== "match" && result !== "unlinked") {
            yield* Effect.sync(() => metricAccountLinkUnlink("error"));
            set.status = 403;
            return { error: "not_linked_account" };
          }
          if (linkedAccountId !== null) {
            const unlinked = yield* accountLinkService.unlink({
              familyId,
              guestId,
              osnAccountId: linkedAccountId,
            });
            if (unlinked !== null) {
              const { weddingId } = unlinked;
              yield* Effect.promise(() =>
                recordAfterWrite(
                  deletionRecords,
                  {
                    v: 1,
                    kind: "guest_unlinked",
                    at: Temporal.Now.instant().epochMilliseconds,
                    weddingId,
                    guestId,
                    osnAccountId: linkedAccountId,
                  },
                  request,
                ),
              );
            }
          }
          yield* Effect.sync(() => metricAccountLinkUnlink("ok"));
          const { delivery } = yield* guestEmailService.memberMail(familyId, guestId);
          return { linked: false, guestId, delivery };
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.catchTag("AccountLinkWriteError", () =>
            Effect.sync(() => {
              metricAccountLinkUnlink("error");
              set.status = 500;
              return { error: "Could not unlink account" };
            }),
          ),
        ),
      );
    });

const LinkBody = Schema.Struct({
  emailNoticeVersion: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
  confirmedGuestId: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
});

async function readLinkBody(request: Request): Promise<typeof LinkBody.Type | null> {
  const text = await request.text().catch(() => "");
  if (text.trim() === "") return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  return Option.getOrNull(Schema.decodeUnknownOption(LinkBody)(raw));
}

/**
 * POST /api/account/link — attach the session's household member to the
 * caller's OSN account. The member is the one this session chose
 * (`POST /api/claim/member`, or the server's choice for a one-member
 * household); with none chosen it answers 409 `member_required`. The body is
 * empty or `{ emailNoticeVersion?, confirmedGuestId? }`: 400 `invalid_request`
 * for any other body.
 *
 * `emailNoticeVersion` is the version of `ACCOUNT_EMAIL_NOTICE` the link box
 * showed: 400 `email_notice_outdated` for one that is not current. With it, the
 * link keeps the version and the address of this browser's `cire_org_session`.
 *
 * The sign-in's display name has to be the member's. Otherwise the answer is
 * 422, and nothing is linked:
 *
 *   { error: "other_guest_matches", guest: { guestId, firstName, lastName, nickname } }
 *   { error: "confirmation_required" }
 *
 * The first names the one other guest of the household whose name it is, whom
 * this session already sees and whom no account has taken; the second is for a
 * name that is nobody's, or none. `confirmedGuestId`, the id of the session's
 * member, links despite either; any other id confirms nothing.
 *
 * The one deliberate dual-credential route: the guest session cookie (gives
 * `familyId`) proves the household; the OSN sign-in (gives `osnProfileId`)
 * proves the OSN identity. Both `sessionAuth` and `osnAuth` gate this
 * instance, so the OSN gate applies to POST only — DELETE lives in the sibling
 * instance above. A seat in the organiser's host-preview family is never
 * linkable (403, like a seat from another household). The profile is resolved
 * to its account id S2S over ARC so account-level linking lets any of the
 * user's OSN profiles later see the invitation in Pulse; the account id is
 * never returned to the client.
 */
export const createAccountLinkPostRoute = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
  flags: FeatureFlags,
  resolveOsnAccountId?: OsnAccountResolver,
  webOrigin = "http://localhost:4321",
) => {
  const secureCookies = webOrigin.startsWith("https://");
  return new Elysia({ prefix: PREFIX })
    .use(rateLimitMiddleware(limiter))
    .use(sessionAuth(db, secureCookies))
    .use(osnAuth(osnAuthOptions))
    .post(
      "/",
      { parse: () => ({}) },
      async ({ request, familyId, memberGuestId, osnProfileId, organiserSession, set }) => {
        if (!familyId || !osnProfileId) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        const linking = await flags.forRequest({ id: familyId });
        if (!linking.isOn(ACCOUNT_LINKING_FLAG)) {
          metricAccountLinkRequest("disabled");
          set.status = 503;
          return { error: "Account linking is not available" };
        }
        if (!resolveOsnAccountId) {
          metricAccountLinkRequest("disabled");
          set.status = 503;
          return { error: "Account linking is not available" };
        }
        if (memberGuestId === null) {
          metricAccountLinkRequest("error");
          set.status = 409;
          return { error: "member_required" };
        }
        const body = await readLinkBody(request);
        if (body === null) {
          metricAccountLinkRequest("error");
          set.status = 400;
          return { error: "invalid_request" };
        }
        const noticeShown = body.emailNoticeVersion !== undefined;
        if (noticeShown && body.emailNoticeVersion !== ACCOUNT_EMAIL_NOTICE.version) {
          metricAccountLinkRequest("error");
          set.status = 400;
          return { error: "email_notice_outdated" };
        }
        const guestId = memberGuestId;
        const resolveAccount = resolveOsnAccountId;
        const profileId = osnProfileId;

        return runCire(
          Effect.gen(function* () {
            const resolution = yield* Effect.tryPromise({
              try: () => resolveAccount(profileId),
              catch: (cause) => new OsnAccountLookupError({ reason: String(cause) }),
            }).pipe(measureAccountLinkResolve);
            if (!resolution.ok) {
              yield* Effect.sync(() => metricAccountLinkRequest("profile_not_found"));
              set.status = 404;
              return { error: "OSN profile not found" };
            }

            const link = yield* accountLinkService.link({
              familyId,
              guestId,
              osnAccountId: resolution.accountId,
              osnProfileId: profileId,
              signIn: organiserSession,
              confirmed: body.confirmedGuestId === guestId,
              emailNoticeVersion: noticeShown ? ACCOUNT_EMAIL_NOTICE.version : null,
            });

            const oldToken = parseSessionToken(request.headers.get("cookie"), secureCookies);
            if (oldToken) {
              const rotated = yield* sessionService
                .rotate(familyId, oldToken, SESSION_TTL_SECONDS)
                .pipe(
                  Effect.catchTags({
                    SessionWriteError: () => Effect.succeed(undefined),
                    SessionInvalid: () => Effect.succeed(undefined),
                  }),
                );
              if (rotated) {
                set.headers["set-cookie"] = buildSessionCookies(rotated.token, {
                  secure: secureCookies,
                  maxAgeSeconds: SESSION_TTL_SECONDS,
                });
              }
            }

            yield* Effect.sync(() => metricAccountLinkRequest("ok"));
            set.status = 201;
            return { linked: true, guestId: link.guestId };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTags({
              GuestNotInFamily: () =>
                Effect.sync(() => {
                  metricAccountLinkRequest("error");
                  set.status = 403;
                  return { error: "Guest does not belong to this family" };
                }),
              PlusOneSeatNotLinkable: () =>
                Effect.sync(() => {
                  metricAccountLinkRequest("error");
                  set.status = 403;
                  return { error: "plus_one_seat" };
                }),
              AccountLinkConflict: () =>
                Effect.sync(() => {
                  metricAccountLinkRequest("already_linked");
                  set.status = 409;
                  return { error: "already_linked" };
                }),
              OtherGuestMatches: ({ guest }) =>
                Effect.sync(() => {
                  metricAccountLinkRequest("other_guest_matches");
                  set.status = 422;
                  return { error: "other_guest_matches", guest };
                }),
              LinkConfirmationRequired: () =>
                Effect.sync(() => {
                  metricAccountLinkRequest("confirmation_required");
                  set.status = 422;
                  return { error: "confirmation_required" };
                }),
              OsnAccountLookupError: (err) =>
                Effect.logError("osn account lookup failed", { reason: err.reason }).pipe(
                  Effect.flatMap(() =>
                    Effect.sync(() => {
                      metricAccountLinkRequest("osn_unavailable");
                      set.status = 502;
                      return { error: "OSN account lookup failed" };
                    }),
                  ),
                ),
              AccountLinkWriteError: () =>
                Effect.sync(() => {
                  metricAccountLinkRequest("error");
                  set.status = 500;
                  return { error: "Could not link account" };
                }),
            }),
          ),
        );
      },
    );
};
