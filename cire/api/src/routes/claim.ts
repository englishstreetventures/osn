import { families, guests } from "@cire/db";
import { GUEST_EMAIL_CONSENT, parseGuestEmail } from "@cire/guest-email";
import {
  type DeletionRecord,
  type DeletionRecordStore,
  missingDeletionRecordStore,
  withDeletionRecord,
} from "@shared/db-utils/deletion-records";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import type { TurnstileVerifier } from "@shared/turnstile";
import { and, eq } from "drizzle-orm";
import { Data, Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService, dbQuery } from "../db";
import type { Db } from "../db";
import { type AccountLinking, isAccountLinkingOn } from "../lib/account-linking";
import {
  buildSessionCookies,
  clearSessionCookies,
  parseOrganiserSessionToken,
  parseSessionToken,
} from "../lib/cookie";
import { afterWrite, instrumentDeletionRecords, runToTheEnd } from "../lib/deletion-records";
import { getWaitUntil } from "../lib/execution-ctx";
import {
  metricGuestEmailBlocked,
  metricHouseholdMemberChosen,
  metricHouseholdMemberCleared,
} from "../metrics";
import { sessionAuth } from "../middleware/auth";
import { rateLimitMiddleware } from "../middleware/rate-limit";
import { turnstileGate } from "../middleware/turnstile";
import { runCire } from "../observability";
import {
  type AccountLinkState,
  ChooseMemberBody,
  ClaimBody,
  GuestEmailBody,
  GuestEmailRemoveBody,
} from "../schemas/claim";
import { accountLinkService } from "../services/account-link";
import { type AccountLinkGate, claimService } from "../services/claim";
import {
  type GuestEmailSeatRefused,
  guestEmailService,
  type SeatRefusal,
} from "../services/guest-email";
import { inviteService } from "../services/invite";
import type { SavedAddressMail } from "../services/saved-address-mail";
import { sessionService } from "../services/session";

const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

function accountLinkGate(
  linking: AccountLinking,
  request: Request,
  memberGuestId: string | null,
  secureCookies: boolean,
): AccountLinkGate {
  const waitUntil = getWaitUntil(request);
  return {
    enabledFor: (familyId) => {
      const answer = isAccountLinkingOn(linking, familyId, waitUntil);
      waitUntil?.(answer);
      return answer;
    },
    osnSessionToken: parseOrganiserSessionToken(request.headers.get("cookie"), secureCookies),
    memberGuestId,
    resolveAccountId: linking.resolveAccountId,
    avatarOrigins: linking.avatarOrigins,
    resolveProfileDisplays: linking.resolveProfileDisplays,
    memberStepExcludedWeddings: linking.memberStepExcludedWeddings,
  };
}

export interface ClaimRouteOptions {
  /** Primary origin (used for the session cookie's `secure` flag). */
  webOrigin: string;
  /** Per-IP rate limiter (brute-force protection). */
  limiter: RateLimiterBackend;
  /**
   * Turnstile verifier (KEY-OPTIONAL). `null` ⇒ gate skipped; configured ⇒
   * a missing/invalid token fails closed (403) before the credential lookup.
   */
  turnstileVerifier?: TurnstileVerifier | null;
  /** Decides the account-link state the payload carries. */
  accountLinking: AccountLinking;
}

export const createClaimRoutes = (
  db: Db,
  { webOrigin, limiter, turnstileVerifier = null, accountLinking }: ClaimRouteOptions,
) => {
  const secureCookies = webOrigin.startsWith("https://");
  return new Elysia({ prefix: "/api/claim" })
    .use(rateLimitMiddleware(limiter))
    .post("/", { parse: () => ({}) }, async ({ request, set }) => {
      set.headers["cache-control"] = "no-store";
      set.headers.vary = "Origin, Cookie";

      const raw: unknown = await request.json().catch(() => null);

      const tsErr = await turnstileGate(turnstileVerifier, "claim", raw, request.headers);
      if (tsErr) {
        set.status = tsErr.status;
        return { error: tsErr.error };
      }

      return runCire(
        Effect.gen(function* () {
          const { publicId } = yield* Schema.decodeUnknownEffect(ClaimBody)(raw);
          const gate = accountLinkGate(accountLinking, request, null, secureCookies);
          const found = yield* claimService.lookup(publicId.trim().toUpperCase(), gate);
          const member = found.member?.guestId ?? null;
          const session = yield* sessionService
            .create(found, SESSION_TTL_SECONDS, member)
            .pipe(Effect.catchTag("SessionWriteError", () => Effect.succeed(undefined)));
          const leftSince = session !== undefined && session.memberGuestId !== member;
          const result = leftSince
            ? yield* claimService.restore(found.familyId, { ...gate, chooseOnlyMember: false })
            : found;
          if (session !== undefined && session.memberGuestId !== null) {
            yield* Effect.sync(() => metricHouseholdMemberChosen("auto_single"));
          }
          if (session) {
            set.headers["set-cookie"] = buildSessionCookies(session.token, {
              secure: secureCookies,
              maxAgeSeconds: SESSION_TTL_SECONDS,
            });
          }
          return result;
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.catchTag("SchemaError", () =>
            Effect.sync(() => {
              set.status = 400;
              return { error: "Missing or invalid fields" };
            }),
          ),
          Effect.catchTag(["InvalidCredentials", "SessionInvalid"], () =>
            Effect.sync(() => {
              set.status = 401;
              return { error: "Invalid credentials" };
            }),
          ),
        ),
      );
    });
};

export interface ClaimSignoutRouteOptions {
  /** Primary origin (used for the cleared cookie's `secure` flag). */
  webOrigin: string;
  /** Per-IP limiter. Shares the restore route's page-load-sized budget. */
  limiter: RateLimiterBackend;
}

/**
 * `POST /api/claim/signout` — end the household session this browser holds.
 *
 * The guest counterpart to the organiser's `POST /api/auth/signout`, and the
 * server half of the guest site's "Not the <name> family? Sign out" control.
 * Until this existed there was NO way for a guest to end a `cire_session`:
 * `sessionService.revoke` had no guest-facing caller, so a 30-day credential
 * that auto-exercises on every page load could only be ended by expiry or an
 * organiser action (deactivate / remint). Shared and borrowed devices are the
 * normal case for a wedding invite — a family tablet, a phone handed to a
 * relative, a venue kiosk — and on those the surviving cookie is a live *write*
 * capability: it reads guest names and per-event dietary free text (Art. 9) and
 * it can submit or overwrite the household's RSVPs.
 *
 * A THIRD sibling instance rather than another route on `createClaimSessionRoutes`,
 * because it deliberately does NOT mount `sessionAuth`. Signing out is
 * idempotent and inherently safe: the only thing a caller can revoke is a token
 * they already present, so there is nothing to authorise. Requiring auth would
 * make the one case that most needs to succeed — an expired or already-revoked
 * cookie still sitting in the browser — answer 401 and leave the cookie in
 * place. This always clears it and always answers 204.
 *
 * The revoke is best-effort: a D1 blip must not leave the guest believing they
 * are still signed in, and the cleared cookie already makes the token
 * unreachable from this browser. `POST`, so `originGuard` covers it.
 */
export const createClaimSignoutRoutes = (
  db: Db,
  { webOrigin, limiter }: ClaimSignoutRouteOptions,
) => {
  const secureCookies = webOrigin.startsWith("https://");
  return new Elysia({ prefix: "/api/claim" })
    .use(rateLimitMiddleware(limiter))
    .post("/signout", async ({ request, set }) => {
      const token = parseSessionToken(request.headers.get("cookie"), secureCookies);

      set.headers["set-cookie"] = clearSessionCookies({
        secure: secureCookies,
      });
      set.headers["cache-control"] = "no-store";

      if (token) {
        await runCire(
          sessionService.revoke(token).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("SessionWriteError", () => Effect.void),
          ),
        );
      }

      set.status = 204;
      return null;
    });
};

class SessionNotForWedding extends Data.TaggedError("SessionNotForWedding") {}

export interface ClaimSessionRouteOptions {
  /** Primary origin (used for the cleared cookie's `secure` flag). */
  webOrigin: string;
  /**
   * Per-IP limiter for the restore read. Deliberately NOT the claim limiter:
   * that one is a 5/min brute-force budget sized for a credential surface, and
   * this route is hit on every page load by guests who already hold a session —
   * a household behind one NAT would 429 itself just by reloading. See the
   * sibling-instance split below.
   */
  limiter: RateLimiterBackend;
  /** Decides the account-link state the payload carries. */
  accountLinking: AccountLinking;
}

/**
 * `GET /api/claim/session` — re-read the invite for the household this
 * `cire_session` cookie already belongs to.
 *
 * A SIBLING instance to `createClaimRoutes` rather than another route on it, so
 * the two get different limiters (Elysia applies a scoped middleware per
 * instance) — the same split as the organiser hosts read/write routes. The
 * credential surface keeps its tight budget; the restore read gets a page-load-
 * sized one.
 *
 * No Turnstile: the caller isn't presenting a code, they're presenting a session
 * this API minted. No Origin guard concerns either — it is a safe GET.
 *
 * Two different 401s, and the difference matters. A DEAD session (family
 * withdrawn, or its row gone) gets its cookie cleared, so the household lands
 * on the code form instead of retrying a dead cookie forever. A session that is
 * merely for ANOTHER WEDDING keeps its cookie — it is a perfectly good session,
 * and clearing it would sign a guest out of their own invite just because they
 * opened someone else's link. Both answer the same generic body, so the
 * endpoint still discloses nothing beyond "not your invite".
 */
export const createClaimSessionRoutes = (
  db: Db,
  { webOrigin, limiter, accountLinking }: ClaimSessionRouteOptions,
) => {
  const secureCookies = webOrigin.startsWith("https://");
  return new Elysia({ prefix: "/api/claim" })
    .use(rateLimitMiddleware(limiter))
    .onBeforeHandle("plugin", ({ set }) => {
      set.headers["cache-control"] = "no-store";
      set.headers.vary = "Origin, Cookie";
    })
    .use(sessionAuth(db, secureCookies))
    .get("/session", async ({ familyId, memberGuestId, set, query, request }) => {
      if (!familyId) {
        set.status = 401;
        return { error: "Unauthorized" };
      }

      const slug = typeof query.slug === "string" ? query.slug : "";
      if (!slug) {
        set.status = 400;
        return { error: "Missing slug" };
      }

      return runCire(
        Effect.gen(function* () {
          const ownsWedding = yield* inviteService.sessionOwnsWedding(familyId, slug);
          if (!ownsWedding) return yield* Effect.fail(new SessionNotForWedding());
          const gate = accountLinkGate(accountLinking, request, memberGuestId, secureCookies);
          const result = yield* claimService.restore(familyId, gate);
          const chosen = result.member?.guestId ?? null;
          const token = parseSessionToken(request.headers.get("cookie"), secureCookies);
          if (memberGuestId !== null || chosen === null || !token) return result;
          const written = yield* sessionService
            .setMember(token, familyId, chosen)
            .pipe(Effect.catchTag("SessionWriteError", () => Effect.succeed(false)));
          if (written) {
            yield* Effect.sync(() => metricHouseholdMemberChosen("auto_single"));
            return result;
          }
          const now = yield* sessionService.validate(token);
          return yield* claimService.restore(familyId, {
            ...gate,
            memberGuestId: now.memberGuestId,
            chooseOnlyMember: false,
          });
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.catchTag(["InvalidCredentials", "SessionInvalid"], () =>
            Effect.sync(() => {
              set.status = 401;
              set.headers["set-cookie"] = clearSessionCookies({
                secure: secureCookies,
              });
              return { error: "Invalid credentials" };
            }),
          ),
          Effect.catchTag("SessionNotForWedding", () =>
            Effect.sync(() => {
              set.status = 401;
              return { error: "Invalid credentials" };
            }),
          ),
        ),
      );
    });
};

export interface ClaimMemberRouteOptions {
  /** Per-IP limiter. Shares the restore route's page-load-sized budget. */
  limiter: RateLimiterBackend;
  /** Decides whether the answer carries the household's account-link state. */
  accountLinking: AccountLinking;
  /**
   * Where a guest's removal of their own email address is recorded, before
   * it is written; absent, every removal answers 503 (`lib/deletion-records.ts`).
   */
  deletionRecords?: DeletionRecordStore;
  /** The email that follows a save of an address; absent, no save sends one. */
  savedAddressMail?: SavedAddressMail;
  /** True on HTTPS tiers (`__Host-` cookies); false on local HTTP. */
  secureCookies?: boolean;
}

const LINKING_OFF: AccountLinkState = { enabled: false };

async function memberStepOffFor(
  linking: AccountLinking,
  familyId: string,
  request: Request,
): Promise<ReadonlySet<string>> {
  const excluded = linking.memberStepExcludedWeddings ?? new Set<string>();
  if (excluded.size === 0) return excluded;
  const waitUntil = getWaitUntil(request);
  const on = isAccountLinkingOn(linking, familyId, waitUntil);
  waitUntil?.(on);
  return (await on) ? new Set<string>() : excluded;
}

function seatRefusal(
  reason: SeatRefusal,
  set: { status?: number | string },
): Effect.Effect<{ error: string }> {
  return Effect.logWarning("guest email refused", { reason }).pipe(
    Effect.andThen(
      Effect.sync(() => {
        metricGuestEmailBlocked(reason);
        switch (reason) {
          case "not_a_guest":
            set.status = 403;
            return { error: "not_a_guest" };
          case "member_step_off":
            set.status = 404;
            return { error: "Not found" };
          case "member_required":
          case "member_changed":
            set.status = 409;
            return { error: reason };
        }
      }),
    ),
  );
}

function addressRefusal(
  reason: "invalid" | "consent_outdated" | "rsvp_closed",
  set: { status?: number | string },
): Effect.Effect<{ error: string }> {
  return Effect.logWarning("guest email refused", { reason }).pipe(
    Effect.andThen(
      Effect.sync(() => {
        metricGuestEmailBlocked(reason === "rsvp_closed" ? "deadline" : reason);
        if (reason === "rsvp_closed") {
          set.status = 403;
          return { error: "rsvp_closed" };
        }
        if (reason === "invalid") {
          set.status = 400;
          return { error: "invalid_email" };
        }
        set.status = 422;
        return { error: "email_consent_outdated" };
      }),
    ),
  );
}

function writeFailed(
  message: string,
  set: { status?: number | string },
): Effect.Effect<{ error: string }> {
  return Effect.logError("guest email write failed").pipe(
    Effect.andThen(
      Effect.sync(() => {
        set.status = 500;
        return { error: message };
      }),
    ),
  );
}

class NotHouseholdMember extends Data.TaggedError("NotHouseholdMember") {}
class PlusOneSeat extends Data.TaggedError("PlusOneSeat") {}
class MemberStepOff extends Data.TaggedError("MemberStepOff") {}
class SessionGone extends Data.TaggedError("SessionGone") {}

/**
 * `POST` / `DELETE /api/claim/member` — "Who are you?".
 *
 * A claim code proves a household, not a person. `POST { guestId }` records
 * which member this browser's session says it is; replies and the musubi link
 * then hang off that choice. `DELETE` is the "Not you?" control: it clears the
 * choice and keeps the household claimed.
 *
 * The choice is the guest's word, backed only by the household's code — the
 * household trust model the claim has always had. Only a member of the
 * session's own household may be named, and never a plus-one.
 *
 * The step is on for every guest household but those of a wedding listed in
 * `CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS`, where it is on only while
 * `cire.account-linking` is: off, `POST` answers 404 and records nothing.
 * Otherwise `POST` answers 200 with the
 * member and the household's account-link state for that member, since only
 * the server can tell whether this browser's sign-in is the account the member
 * is linked to. While `cire.account-linking` is off for the household that
 * state is `{ enabled: false }`, naming no musubi account. The flag read is
 * the stale-ok one the claim payload makes: it only shapes the answer, and the
 * link POST enforces the flag itself. `DELETE` is idempotent: 204, or 500
 * when the write fails.
 * Both are behind `originGuard` (mounted after it in `app.ts`).
 */
export const createClaimMemberRoutes = (
  db: Db,
  {
    limiter,
    accountLinking,
    deletionRecords = missingDeletionRecordStore(),
    savedAddressMail,
    secureCookies = false,
  }: ClaimMemberRouteOptions,
) =>
  new Elysia({ prefix: "/api/claim" })
    .use(rateLimitMiddleware(limiter))
    .onBeforeHandle("plugin", ({ set }) => {
      set.headers["cache-control"] = "no-store";
    })
    .use(sessionAuth(db, secureCookies))
    .post("/member", { parse: () => ({}) }, async ({ familyId, request, set }) => {
      if (!familyId) {
        set.status = 401;
        return { error: "Unauthorized" };
      }
      const token = parseSessionToken(request.headers.get("cookie"), secureCookies);
      if (!token) {
        set.status = 401;
        return { error: "Unauthorized" };
      }
      const waitUntil = getWaitUntil(request);
      const linkingRead = isAccountLinkingOn(accountLinking, familyId, waitUntil);
      waitUntil?.(linkingRead);
      const raw: unknown = await request.json().catch(() => null);
      return runCire(
        Effect.gen(function* () {
          const { guestId } = yield* Schema.decodeUnknownEffect(ChooseMemberBody)(raw);
          const excluded = accountLinking.memberStepExcludedWeddings ?? new Set<string>();
          const keptOut =
            excluded.size > 0 && !(yield* Effect.promise(() => linkingRead)) ? [...excluded] : [];
          const linkState: Effect.Effect<AccountLinkState, never, DbService> = Effect.promise(
            () => linkingRead,
          ).pipe(
            Effect.flatMap((on): Effect.Effect<AccountLinkState, never, DbService> =>
              on
                ? accountLinkService
                    .householdState(
                      familyId,
                      parseOrganiserSessionToken(request.headers.get("cookie"), secureCookies),
                      {
                        guestId,
                        resolveAccountId: accountLinking.resolveAccountId,
                        avatarOrigins: accountLinking.avatarOrigins,
                        resolveProfileDisplays: accountLinking.resolveProfileDisplays,
                      },
                    )
                    .pipe(Effect.map(({ match: _match, ...state }) => state))
                : Effect.succeed(LINKING_OFF),
            ),
          );
          const [written, accountLink, mail] = yield* Effect.all(
            [
              sessionService.chooseMember(token, familyId, guestId, keptOut),
              linkState,
              guestEmailService.memberMail(familyId, guestId),
            ],
            { concurrency: "unbounded" },
          );
          if (!written) {
            const database = yield* DbService;
            const [row] = yield* dbQuery(() =>
              database
                .select({
                  plusOneOf: guests.plusOneOfGuestId,
                  kind: families.kind,
                  weddingId: families.weddingId,
                })
                .from(guests)
                .innerJoin(families, eq(families.id, guests.familyId))
                .where(and(eq(guests.id, guestId), eq(guests.familyId, familyId)))
                .all(),
            );
            if (!row || row.kind !== "guest") return yield* Effect.fail(new NotHouseholdMember());
            if (row.plusOneOf !== null) return yield* Effect.fail(new PlusOneSeat());
            if (keptOut.includes(row.weddingId)) return yield* Effect.fail(new MemberStepOff());
            return yield* Effect.fail(new SessionGone());
          }
          yield* Effect.sync(() => metricHouseholdMemberChosen("picked"));
          return { member: { guestId, ...mail }, accountLink };
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.withSpan("cire.claim.chooseMember"),
          Effect.catchTags({
            SchemaError: () =>
              Effect.sync(() => {
                set.status = 400;
                return { error: "Missing or invalid fields" };
              }),
            NotHouseholdMember: () =>
              Effect.sync(() => {
                set.status = 403;
                return { error: "not_household_member" };
              }),
            PlusOneSeat: () =>
              Effect.sync(() => {
                set.status = 403;
                return { error: "plus_one_seat" };
              }),
            MemberStepOff: () =>
              Effect.sync(() => {
                set.status = 404;
                return { error: "Not found" };
              }),
            SessionGone: () =>
              Effect.sync(() => {
                set.status = 401;
                return { error: "Unauthorized" };
              }),
            SessionWriteError: () =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Could not save your choice" };
              }),
          }),
        ),
      );
    })
    .delete("/member", async ({ familyId, request, set }) => {
      const token = parseSessionToken(request.headers.get("cookie"), secureCookies);
      if (familyId && token) {
        const cleared = await runCire(
          sessionService.setMember(token, familyId, null).pipe(
            Effect.provideService(DbService, db),
            Effect.tap(() => Effect.sync(() => metricHouseholdMemberCleared())),
            Effect.withSpan("cire.claim.clearMember"),
            Effect.as(true),
            Effect.catchTag("SessionWriteError", () => Effect.succeed(false)),
          ),
        );
        if (!cleared) {
          set.status = 500;
          return { error: "Could not clear your choice" };
        }
      }
      set.status = 204;
      return null;
    })
    .put(
      "/member/email",
      { parse: () => ({}) },
      async ({ familyId, memberGuestId, request, set }) => {
        if (!familyId) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        const memberStepOff = memberStepOffFor(accountLinking, familyId, request);
        const raw: unknown = await request.json().catch(() => null);
        return runToTheEnd(
          request,
          Effect.gen(function* () {
            const body = yield* Schema.decodeUnknownEffect(GuestEmailBody)(raw);
            const seat = yield* guestEmailService.resolveSeat({
              familyId,
              sessionMember: memberGuestId,
              bodyMember: body.memberGuestId,
              memberStepOff,
              countOptOuts: true,
            });
            const address = parseGuestEmail(body.email);
            if (seat.rsvpClosed) {
              const own =
                address !== null && (yield* guestEmailService.isOwnAddress(seat, address));
              if (!own) return yield* addressRefusal("rsvp_closed", set);
            }
            if (address === null) return yield* addressRefusal("invalid", set);
            if (body.consentVersion !== GUEST_EMAIL_CONSENT.version) {
              return yield* addressRefusal("consent_outdated", set);
            }
            const counting = yield* (
              savedAddressMail?.counting(seat.weddingId) ?? Effect.succeed(undefined)
            );
            const { promised, ...mail } = yield* guestEmailService.setOwn(seat, address, {
              counting,
            });
            if (savedAddressMail === undefined || promised === undefined) return mail;
            const send = savedAddressMail.send(promised).pipe(Effect.provideService(DbService, db));
            yield* Effect.promise(() => afterWrite(request, send));
            const elsewhere = mail.delivery === "account" || mail.delivery === "stopped";
            return elsewhere ? mail : { ...mail, emailComing: true };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTags({
              SchemaError: () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Missing or invalid fields" };
                }),
              GuestEmailSeatRefused: (e: GuestEmailSeatRefused) => seatRefusal(e.reason, set),
              GuestEmailTooManyChanges: () =>
                Effect.logWarning("guest email refused", { reason: "too_many_changes" }).pipe(
                  Effect.andThen(
                    Effect.sync(() => {
                      metricGuestEmailBlocked("too_many_changes");
                      set.status = 429;
                      return { error: "too_many_changes" };
                    }),
                  ),
                ),
              GuestEmailWriteError: () => writeFailed("Could not save your email", set),
            }),
          ),
        );
      },
    )
    .delete(
      "/member/email",
      { parse: () => ({}) },
      async ({ familyId, memberGuestId, request, set }) => {
        if (!familyId) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        const memberStepOff = memberStepOffFor(accountLinking, familyId, request);
        const raw: unknown = await request.json().catch(() => null);
        return runToTheEnd(
          request,
          Effect.gen(function* () {
            const body = yield* Schema.decodeUnknownEffect(GuestEmailRemoveBody)(raw);
            const seat = yield* guestEmailService.resolveSeat({
              familyId,
              sessionMember: memberGuestId,
              bodyMember: body.memberGuestId,
              memberStepOff,
            });
            yield* withDeletionRecord(instrumentDeletionRecords(deletionRecords), {
              build: (at: number): DeletionRecord => ({
                v: 1,
                kind: "guest_email_removed",
                at,
                weddingId: seat.weddingId,
                guestId: seat.guestId,
              }),
              perform: (write) =>
                (seat.email === null
                  ? Effect.void
                  : write(Temporal.Now.instant().epochMilliseconds)
                ).pipe(Effect.andThen(guestEmailService.removeOwn(seat))),
              accepted: () => true,
              refused: () => false,
              later: (work) => Effect.promise(() => afterWrite(request, work)),
            });
            return { email: null };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTags({
              SchemaError: () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Missing or invalid fields" };
                }),
              GuestEmailSeatRefused: (e: GuestEmailSeatRefused) => seatRefusal(e.reason, set),
              GuestEmailWriteError: () => writeFailed("Could not remove your email", set),
              DeletionRecordWriteError: () =>
                Effect.sync(() => {
                  set.status = 503;
                  return { error: "Could not remove your email, try again" };
                }),
              DeletionRecordRefused: () => writeFailed("Could not remove your email", set),
            }),
          ),
        );
      },
    );
