import { ACCOUNT_EMAIL_NOTICE, parseGuestEmail } from "@cire/guest-email";
import type { FeatureFlags } from "@shared/feature-flags";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Data, Effect, Option, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import {
  ACCOUNT_LINKING_FLAG,
  type AccountLinking,
  isAccountLinkingOn,
} from "../lib/account-linking";
import { buildSessionCookie, parseOrganiserSessionToken, parseSessionToken } from "../lib/cookie";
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
import { organiserSessionService } from "../services/organiser-session";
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
 */
export const createAccountLinkRoutes = (
  db: Db,
  limiter: RateLimiterBackend,
  linking: AccountLinking,
) =>
  new Elysia({ prefix: PREFIX })
    .use(rateLimitMiddleware(limiter))
    .use(sessionAuth(db))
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
      return runCire(
        Effect.gen(function* () {
          const { result, linkedAccountId } = yield* accountLinkService.memberMatch(
            guestId,
            parseOrganiserSessionToken(request.headers.get("cookie")),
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
            yield* accountLinkService.unlink({ familyId, guestId, osnAccountId: linkedAccountId });
          }
          yield* Effect.sync(() => metricAccountLinkUnlink("ok"));
          return { linked: false, guestId };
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
});

async function readLinkBody(request: Request): Promise<{ emailNoticeVersion?: string } | null> {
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

const sessionEmailOf = (request: Request, osnProfileId: string) =>
  Effect.gen(function* () {
    const token = parseOrganiserSessionToken(request.headers.get("cookie"));
    if (!token) return null;
    const session = yield* organiserSessionService
      .validate(token)
      .pipe(Effect.catchTag("OrganiserSessionInvalid", () => Effect.succeed(null)));
    if (!session || session.osnProfileId !== osnProfileId || !session.email) return null;
    return parseGuestEmail(session.email);
  });

/**
 * POST /api/account/link — attach the session's household member to the
 * caller's OSN account. The member is the one this session chose
 * (`POST /api/claim/member`, or the server's choice for a one-member
 * household); with none chosen it answers 409 `member_required`. The body is
 * empty or `{ emailNoticeVersion }`, the version of `ACCOUNT_EMAIL_NOTICE` the
 * link box showed: 400 `invalid_request` for any other body, 400
 * `email_notice_outdated` for a version that is not current. With it, the link
 * keeps the version and the address of this browser's `cire_org_session` when
 * that session is the linking profile's.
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
) =>
  new Elysia({ prefix: PREFIX })
    .use(rateLimitMiddleware(limiter))
    .use(sessionAuth(db))
    .use(osnAuth(osnAuthOptions))
    .post(
      "/",
      async ({ request, familyId, memberGuestId, osnProfileId, set }) => {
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

            const accountEmail = noticeShown ? yield* sessionEmailOf(request, profileId) : null;
            const link = yield* accountLinkService.link({
              familyId,
              guestId,
              osnAccountId: resolution.accountId,
              osnProfileId: profileId,
              emailNoticeVersion: noticeShown ? ACCOUNT_EMAIL_NOTICE.version : null,
              accountEmail,
            });

            const oldToken = parseSessionToken(request.headers.get("cookie"));
            if (oldToken) {
              const rotated = yield* sessionService
                .rotate(familyId, oldToken, SESSION_TTL_SECONDS)
                .pipe(Effect.catchTag("SessionWriteError", () => Effect.succeed(undefined)));
              if (rotated) {
                set.headers["set-cookie"] = buildSessionCookie(rotated.token, {
                  secure: webOrigin.startsWith("https://"),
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
      { parse: () => ({}) },
    );
