import { families, guests, guestEvents, rsvps, weddings } from "@cire/db";
import { PLUS_ONE_DIETARY_ATTESTATION, type DietaryPreset } from "@cire/dietary";
import type { RateLimiterBackend } from "@shared/rate-limit";
import type { TurnstileVerifier } from "@shared/turnstile";
import { and, eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService, dbQuery } from "../db";
import type { Db } from "../db";
import { type AccountLinking, isAccountLinkingOn, memberStepOn } from "../lib/account-linking";
import { parseOrganiserSessionToken } from "../lib/cookie";
import { getWaitUntil } from "../lib/execution-ctx";
import { isRsvpClosed } from "../lib/rsvp-deadline";
import {
  metricDietaryPreset,
  metricRsvpBatchSize,
  metricRsvpBlocked,
  metricRsvpChangeRecorded,
} from "../metrics";
import { sessionAuth } from "../middleware/auth";
import { rateLimitMiddleware } from "../middleware/rate-limit";
import { turnstileGate } from "../middleware/turnstile";
import { runCire } from "../observability";
import { BulkRsvpBody } from "../schemas/rsvp";
import { accountLinkService } from "../services/account-link";
import { rsvpService, withoutSubmitter } from "../services/rsvp";
import type { RsvpInput } from "../services/rsvp";
import { classifyRsvpChanges, pairKey, type PriorReply } from "../services/rsvp-changes";

const MAX_RSVP_BYTES = 256 * 1024;

function hasDietaryData(rsvp: { dietary: string; dietaryPresets: readonly DietaryPreset[] }) {
  return rsvp.dietary.length > 0 || rsvp.dietaryPresets.length > 0;
}

function withOtherForFreeText(rsvp: {
  dietary: string;
  dietaryPresets: readonly DietaryPreset[];
}): readonly DietaryPreset[] {
  if (rsvp.dietary.trim().length === 0) return rsvp.dietaryPresets;
  if (rsvp.dietaryPresets.includes("other")) return rsvp.dietaryPresets;
  return [...rsvp.dietaryPresets, "other"];
}

export interface RsvpRouteOptions {
  /**
   * Turnstile verifier (KEY-OPTIONAL). `null` ⇒ gate skipped; configured ⇒ a
   * missing/invalid token fails closed (403) after auth, before any write.
   */
  turnstileVerifier?: TurnstileVerifier | null;
  /**
   * Per-IP limiter for the write (see `defaultRsvpLimiter` in `app.ts`). An
   * unresolvable client IP is refused, as on every limited guest write.
   */
  limiter: RateLimiterBackend;
  /**
   * Decides whether a reply can be marked as sent through a linked musubi
   * account (`submitted_via_link`): only while `cire.account-linking` is on
   * for the household, like the link box. Absent ⇒ never. With the member
   * step on (`memberStepOn`: every guest household, but in an excluded
   * wedding only while the flag is), a household of two or more choosable
   * members must have chosen one, and each reply records who sent it.
   */
  accountLinking?: AccountLinking;
  /** True on HTTPS tiers (`__Host-` cookies); false on local HTTP. */
  secureCookies?: boolean;
}

export const createRsvpRoutes = (
  db: Db,
  { turnstileVerifier = null, limiter, accountLinking, secureCookies = false }: RsvpRouteOptions,
) =>
  new Elysia({ prefix: "/api/rsvp" })
    .use(rateLimitMiddleware(limiter))
    .use(sessionAuth(db, secureCookies))
    .post(
      "/",
      async ({ request, familyId, memberGuestId, set }) => {
        if (!familyId) {
          set.status = 401;
          return { error: "Unauthorized" };
        }

        const contentLengthHeader = request.headers.get("content-length");
        if (contentLengthHeader) {
          const declared = Number.parseInt(contentLengthHeader, 10);
          if (Number.isFinite(declared) && declared > MAX_RSVP_BYTES) {
            set.status = 413;
            return { error: "Payload too large" };
          }
        }

        const waitUntil = getWaitUntil(request);
        const linkingRead =
          accountLinking === undefined
            ? Promise.resolve(false)
            : isAccountLinkingOn(accountLinking, familyId, waitUntil);
        waitUntil?.(linkingRead);

        const raw: unknown = await request.json().catch(() => null);

        const tsErr = await turnstileGate(turnstileVerifier, "rsvp", raw, request.headers);
        if (tsErr) {
          set.status = tsErr.status;
          return { error: tsErr.error };
        }

        const linkingOn = await linkingRead;

        return runCire(
          Effect.gen(function* () {
            const body = yield* Schema.decodeUnknownEffect(BulkRsvpBody)(raw);

            const dbService = yield* DbService;

            const matchRead =
              memberGuestId === null || !linkingOn
                ? Effect.succeed(false)
                : accountLinkService
                    .memberMatch(
                      memberGuestId,
                      parseOrganiserSessionToken(request.headers.get("cookie"), secureCookies),
                      accountLinking?.resolveAccountIdFresh,
                    )
                    .pipe(Effect.map((m) => m.result === "match"));
            const [[family], familyGuestEvents, submittedViaLink] = yield* Effect.all(
              [
                dbQuery(() =>
                  dbService
                    .select({
                      kind: families.kind,
                      weddingId: families.weddingId,
                      rsvpDeadline: weddings.rsvpDeadline,
                      rsvpDeadlineTimezone: weddings.rsvpDeadlineTimezone,
                    })
                    .from(families)
                    .innerJoin(weddings, eq(weddings.id, families.weddingId))
                    .where(eq(families.id, familyId))
                    .all(),
                ),
                dbQuery(() =>
                  dbService
                    .select({
                      guestId: guests.id,
                      eventId: guestEvents.eventId,
                      priorStatus: rsvps.status,
                      priorDietary: rsvps.dietary,
                      priorDietaryPresets: rsvps.dietaryPresets,
                      plusOneOf: guests.plusOneOfGuestId,
                      firstName: guests.firstName,
                      lastName: guests.lastName,
                    })
                    .from(guests)
                    .leftJoin(guestEvents, eq(guestEvents.guestId, guests.id))
                    .leftJoin(
                      rsvps,
                      and(
                        eq(rsvps.guestId, guestEvents.guestId),
                        eq(rsvps.eventId, guestEvents.eventId),
                      ),
                    )
                    .where(eq(guests.familyId, familyId))
                    .all(),
                ),
                matchRead,
              ],
              { concurrency: "unbounded" },
            );

            // WARNING: refuse a missing family here; optional chaining on it would let a zero-row join pass the preview ban and the deadline.
            if (!family) {
              set.status = 403;
              return { error: "Unauthorized" };
            }

            if (family.kind === "host") {
              set.status = 403;
              yield* Effect.sync(() => metricRsvpBlocked("preview"));
              return { error: "Preview sessions cannot submit RSVPs" };
            }

            if (isRsvpClosed(family.rsvpDeadline, family.rsvpDeadlineTimezone, new Date())) {
              set.status = 403;
              yield* Effect.sync(() => metricRsvpBlocked("deadline"));
              return { error: "rsvp_closed" };
            }

            const familyGuestIds = new Set(familyGuestEvents.map((row) => row.guestId));

            const memberStep = memberStepOn(
              accountLinking?.memberStepExcludedWeddings,
              family.weddingId,
              linkingOn,
            );
            const submittedByGuestId = memberStep ? memberGuestId : null;

            if (
              submittedByGuestId !== null &&
              !familyGuestEvents.some(
                (row) => row.guestId === submittedByGuestId && row.plusOneOf === null,
              )
            ) {
              set.status = 409;
              yield* Effect.sync(() => metricRsvpBlocked("member_required"));
              return { error: "member_required" };
            }

            if (
              submittedByGuestId !== null &&
              body.memberGuestId !== undefined &&
              body.memberGuestId !== submittedByGuestId
            ) {
              set.status = 409;
              yield* Effect.sync(() => metricRsvpBlocked("member_changed"));
              return { error: "member_changed" };
            }

            if (memberStep && memberGuestId === null) {
              const choosable = new Set(
                familyGuestEvents.filter((row) => row.plusOneOf === null).map((row) => row.guestId),
              );
              if (choosable.size >= 2) {
                set.status = 409;
                yield* Effect.sync(() => metricRsvpBlocked("member_required"));
                return { error: "member_required" };
              }
            }

            for (const rsvp of body.rsvps) {
              if (!familyGuestIds.has(rsvp.guestId)) {
                set.status = 403;
                return { error: "One or more guests do not belong to this family" };
              }
            }

            const invitedSet = new Set(
              familyGuestEvents
                .filter((row) => row.eventId !== null)
                .map((row) => `${row.guestId}::${row.eventId}`),
            );
            for (const rsvp of body.rsvps) {
              if (!invitedSet.has(`${rsvp.guestId}::${rsvp.eventId}`)) {
                set.status = 403;
                return { error: "One or more guests are not invited to that event" };
              }
            }

            for (const rsvp of body.rsvps) {
              if (hasDietaryData(rsvp) && !rsvp.dietaryConsent) {
                set.status = 422;
                yield* Effect.sync(() => metricRsvpBlocked("dietary_consent"));
                return { error: "Dietary requirements need your consent to store" };
              }
            }

            const plusOneNames = new Map(
              familyGuestEvents
                .filter((row) => row.plusOneOf !== null)
                .map((row) => [row.guestId, `${row.firstName} ${row.lastName}`.trim()] as const),
            );
            for (const rsvp of body.rsvps) {
              const plusOneName = plusOneNames.get(rsvp.guestId);
              if (plusOneName === undefined || !hasDietaryData(rsvp)) continue;
              if (rsvp.dietaryAttestation !== PLUS_ONE_DIETARY_ATTESTATION.version) {
                set.status = 422;
                yield* Effect.sync(() => metricRsvpBlocked("plus_one_dietary"));
                return { error: "plus_one_dietary_unavailable" };
              }
              if (rsvp.dietaryAttestedName.trim() !== plusOneName) {
                set.status = 409;
                yield* Effect.sync(() => metricRsvpBlocked("plus_one_dietary"));
                return { error: "plus_one_changed" };
              }
            }

            const replies = body.rsvps.map((rsvp): RsvpInput => ({
              guestId: rsvp.guestId,
              eventId: rsvp.eventId,
              status: rsvp.status,
              dietary: rsvp.dietary,
              dietaryPresets: withOtherForFreeText(rsvp),
              dietaryConsent: hasDietaryData(rsvp) && rsvp.dietaryConsent,
              consentSource: plusOneNames.has(rsvp.guestId) ? "inviter_attested" : "guest",
              submittedByGuestId,
              submittedViaLink,
              attestedName:
                plusOneNames.has(rsvp.guestId) && hasDietaryData(rsvp)
                  ? rsvp.dietaryAttestedName
                  : undefined,
            }));

            const prior = new Map<string, PriorReply>();
            for (const row of familyGuestEvents) {
              if (row.eventId === null || row.priorStatus === null) continue;
              prior.set(pairKey(row.guestId, row.eventId), {
                status: row.priorStatus,
                dietary: row.priorDietary ?? "",
                dietaryPresets: row.priorDietaryPresets ?? "",
              });
            }
            const changes = classifyRsvpChanges(prior, replies);

            const updatedRsvps = yield* rsvpService.submitRsvpsAndList(replies, familyId, {
              weddingId: family.weddingId,
              changes,
              actorGuestId: submittedByGuestId,
            });

            yield* Effect.sync(() => {
              metricRsvpBatchSize(body.rsvps.length);
              for (const change of changes) metricRsvpChangeRecorded(change.kind);
              for (const reply of replies) {
                if (reply.status === "declined") continue;
                const presets = reply.dietaryPresets;
                for (const preset of presets.length > 1 ? new Set(presets) : presets) {
                  metricDietaryPreset(preset);
                }
              }
            });

            return { rsvps: memberStep ? updatedRsvps : updatedRsvps.map(withoutSubmitter) };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("SchemaError", () =>
              Effect.sync(() => {
                set.status = 400;
                return { error: "Missing or invalid fields" };
              }),
            ),
            Effect.catchTag("PlusOneChanged", () =>
              Effect.gen(function* () {
                yield* Effect.logWarning("rsvp refused: a plus-one was renamed during the write");
                yield* Effect.sync(() => metricRsvpBlocked("plus_one_dietary"));
                set.status = 409;
                return { error: "plus_one_changed" };
              }),
            ),
          ),
        );
      },
      { parse: () => ({}) },
    );
