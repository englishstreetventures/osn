import { families, guests, guestEvents, rsvps, weddings } from "@cire/db";
import {
  consentCoversAnswers,
  GUEST_RSVP_CONSENT,
  PLUS_ONE_DIETARY_ATTESTATION,
  PLUS_ONE_RSVP_ATTESTATION,
  type DietaryPreset,
} from "@cire/dietary";
import type { RateLimiterBackend } from "@shared/rate-limit";
import type { TurnstileVerifier } from "@shared/turnstile";
import { and, eq, sql } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService, dbQuery, outerColumn } from "../db";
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
import type { ConsentSource, RsvpInput } from "../services/rsvp";
import {
  answerContextColumns,
  answersOnConsent,
  decodeAnswerContext,
  planAnswers,
  type AnswerPlan,
} from "../services/rsvp-answers";
import { classifyRsvpChanges, pairKey, type PriorReply } from "../services/rsvp-changes";
import { tierAtLeast } from "../services/tiers";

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
}

export const createRsvpRoutes = (
  db: Db,
  { turnstileVerifier = null, limiter, accountLinking }: RsvpRouteOptions,
) =>
  new Elysia({ prefix: "/api/rsvp" })
    .use(rateLimitMiddleware(limiter))
    .use(sessionAuth(db))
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
                      parseOrganiserSessionToken(request.headers.get("cookie")),
                      accountLinking?.resolveAccountIdFresh,
                    )
                    .pipe(Effect.map((m) => m.result === "match"));
            const answerRequests = body.answers ?? [];
            const contextRead =
              answerRequests.length === 0
                ? Effect.succeed(null)
                : dbQuery(() =>
                    dbService
                      .select(answerContextColumns(outerColumn(families.id)))
                      .from(families)
                      .where(eq(families.id, familyId))
                      .all(),
                  ).pipe(Effect.map(([row]) => (row ? decodeAnswerContext(row) : null)));
            const [[family], familyGuestEvents, submittedViaLink, answerContext] =
              yield* Effect.all(
                [
                  dbQuery(() =>
                    dbService
                      .select({
                        kind: families.kind,
                        weddingId: families.weddingId,
                        tier: weddings.tier,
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
                        answersConsent:
                          sql<ConsentSource | null>`CASE WHEN ${guests.plusOneOfGuestId} IS NULL THEN CASE WHEN ${answersOnConsent.guest} THEN ${rsvps.consentSource} END WHEN ${answersOnConsent.plusOne} THEN ${rsvps.consentSource} END`.as(
                            "answers_consent",
                          ),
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
                  contextRead,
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
            const lastByPair = new Map(
              body.rsvps.map((rsvp) => [pairKey(rsvp.guestId, rsvp.eventId), rsvp]),
            );
            const covers = (rsvp: (typeof body.rsvps)[number]): boolean =>
              rsvp.dietaryConsent &&
              (plusOneNames.has(rsvp.guestId)
                ? consentCoversAnswers(rsvp.dietaryAttestation, "inviter_attested", true)
                : consentCoversAnswers(body.consentVersion ?? "", "guest", false));

            let plan: AnswerPlan | null = null;
            if (answerRequests.length > 0) {
              if (!tierAtLeast(family.tier, "gold") || answerContext === null) {
                set.status = 409;
                yield* Effect.sync(() => metricRsvpBlocked("question_changed"));
                return { error: "question_changed" };
              }
              const planned = yield* Effect.sync(() =>
                planAnswers({
                  familyId,
                  requests: answerRequests,
                  replies: [...lastByPair.values()].map((rsvp) => ({
                    guestId: rsvp.guestId,
                    eventId: rsvp.eventId,
                    status: rsvp.status,
                    covers: covers(rsvp),
                  })),
                  guests: new Map(
                    familyGuestEvents.map((row) => [
                      row.guestId,
                      { plusOne: row.plusOneOf !== null },
                    ]),
                  ),
                  storedStatus: new Map(
                    familyGuestEvents.flatMap((row) =>
                      row.eventId === null || row.priorStatus === null
                        ? []
                        : [[pairKey(row.guestId, row.eventId), row.priorStatus] as const],
                    ),
                  ),
                  context: answerContext,
                  answeredBy: (guestId) =>
                    guestId !== null && guestId === submittedByGuestId ? "guest" : "household",
                  actorGuestId: submittedByGuestId,
                }),
              ).pipe(Effect.withSpan("cire.rsvp.answers.validate"));
              if (typeof planned === "string") {
                set.status = planned === "question_changed" ? 409 : 422;
                yield* Effect.sync(() => metricRsvpBlocked(planned));
                return { error: planned };
              }
              plan = planned;
            }
            const carries = (rsvp: { guestId: string; eventId: string }): boolean =>
              plan?.carrying.has(pairKey(rsvp.guestId, rsvp.eventId)) === true;
            const speaksFor = (rsvp: (typeof body.rsvps)[number]): boolean =>
              hasDietaryData(rsvp) ||
              carries(rsvp) ||
              plan?.clearing.has(pairKey(rsvp.guestId, rsvp.eventId)) === true;

            for (const rsvp of body.rsvps) {
              const plusOneName = plusOneNames.get(rsvp.guestId);
              if (plusOneName === undefined || !speaksFor(rsvp)) continue;
              if (
                hasDietaryData(rsvp) &&
                rsvp.dietaryAttestation !== PLUS_ONE_DIETARY_ATTESTATION.version &&
                rsvp.dietaryAttestation !== PLUS_ONE_RSVP_ATTESTATION.version
              ) {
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

            const answersConsent = new Map(
              familyGuestEvents.flatMap((row) =>
                row.eventId === null || row.answersConsent === null
                  ? []
                  : [[pairKey(row.guestId, row.eventId), row.answersConsent] as const],
              ),
            );
            for (const rsvp of body.rsvps) {
              if (!hasDietaryData(rsvp) || covers(rsvp)) continue;
              const plusOne = plusOneNames.has(rsvp.guestId);
              const standsOn = answersConsent.get(pairKey(rsvp.guestId, rsvp.eventId));
              if (standsOn === undefined || standsOn === (plusOne ? "inviter_attested" : "guest")) {
                continue;
              }
              set.status = 422;
              yield* Effect.sync(() => metricRsvpBlocked("consent_outdated"));
              return {
                error: plusOne ? "plus_one_dietary_unavailable" : "dietary_consent_outdated",
              };
            }

            const replies = body.rsvps.map((rsvp): RsvpInput => {
              const plusOne = plusOneNames.has(rsvp.guestId);
              const named = plusOne && speaksFor(rsvp);
              const covered = covers(rsvp);
              return {
                guestId: rsvp.guestId,
                eventId: rsvp.eventId,
                status: rsvp.status,
                dietary: rsvp.dietary,
                dietaryPresets: withOtherForFreeText(rsvp),
                dietaryConsent: rsvp.dietaryConsent && (hasDietaryData(rsvp) || carries(rsvp)),
                consentSource: plusOne ? "inviter_attested" : "guest",
                plusOne,
                consentVersion: covered
                  ? plusOne
                    ? PLUS_ONE_RSVP_ATTESTATION.version
                    : GUEST_RSVP_CONSENT.version
                  : undefined,
                answersConsent: covered && (named || !plusOne) ? "stamp" : "keep",
                submittedByGuestId,
                submittedViaLink,
                attestedName: named ? rsvp.dietaryAttestedName : undefined,
              };
            });

            const prior = new Map<string, PriorReply>();
            for (const row of familyGuestEvents) {
              if (row.eventId === null || row.priorStatus === null) continue;
              prior.set(pairKey(row.guestId, row.eventId), {
                status: row.priorStatus,
                dietary: row.priorDietary ?? "",
                dietaryPresets: row.priorDietaryPresets ?? "",
              });
            }
            const changes = classifyRsvpChanges(prior, replies, plan?.changed);

            const saved = yield* rsvpService.submitRsvpsAndList(
              replies,
              familyId,
              { weddingId: family.weddingId, changes, actorGuestId: submittedByGuestId },
              plan?.writes,
            );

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

            const listed = memberStep ? saved.rsvps : saved.rsvps.map(withoutSubmitter);
            return saved.answers === undefined
              ? { rsvps: listed }
              : { rsvps: listed, answers: saved.answers };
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
            Effect.catchTag("ConsentOutdated", () =>
              Effect.gen(function* () {
                yield* Effect.logWarning(
                  "rsvp refused: another writer recorded the answers' consent during the write",
                );
                yield* Effect.sync(() => metricRsvpBlocked("consent_outdated"));
                set.status = 422;
                return { error: "dietary_consent_outdated" };
              }),
            ),
            Effect.catchTag("QuestionChanged", () =>
              Effect.gen(function* () {
                yield* Effect.logWarning(
                  "rsvp refused: an answer's question changed during the write",
                );
                yield* Effect.sync(() => metricRsvpBlocked("question_changed"));
                set.status = 409;
                return { error: "question_changed" };
              }),
            ),
            Effect.catchTag("TooManyAnswers", () =>
              Effect.sync(() => {
                metricRsvpBlocked("too_many_answers");
                set.status = 400;
                return { error: "too_many_answers" };
              }),
            ),
          ),
        );
      },
      { parse: () => ({}) },
    );
