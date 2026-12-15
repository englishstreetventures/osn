import {
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
} from "@cire/dietary";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { runCire } from "../observability";
import { MAX_RSVP_BYTES, OrganiserRsvpBody } from "../schemas/rsvp";
import { organiserRsvpService } from "../services/organiser-rsvp";

const manualParse = { parse: () => ({}) };

const ORGANISER_ATTESTATIONS: ReadonlySet<string> = new Set([
  ORGANISER_DIETARY_ATTESTATION.version,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
  ORGANISER_RSVP_ATTESTATION.version,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
]);

/**
 * Organiser-recorded RSVPs (platform Phase 0, [[platform-plan]] §3.3):
 *
 *   PUT /api/organiser/weddings/:weddingId/guests/:guestId/rsvps/:eventId
 *
 * An editor records a phone/paper RSVP on a guest's behalf, into the SAME
 * `rsvps` table the guest invite writes to (upsert on `(guest_id, event_id)`;
 * last-writer-wins, so it VISIBLY OVERWRITES a prior guest reply). The row is
 * stamped `consent_source='organiser_attested'` so it stays distinguishable
 * from a self-submitted answer, except on a status-only save (below). Every
 * save records the caller's OSN profile id as the row's latest writer, and as
 * the attester of any dietary consent it stores.
 *
 * Gated `weddingEditor()` (owner OR editor may write; a viewer gets 403
 * `read_only_role`; a guest session has no OSN token → osnAuth 401). A
 * per-organiser limiter sits between the two: it keys on the profile `osnAuth`
 * resolves, and it answers before the editor gate so a refused request costs
 * the session lookup alone. Its budget is the caller's own, so a refused
 * non-editor spends nobody else's. The service re-validates guest ∈ wedding, event ∈ wedding, and (guest,event) is a
 * real invitation IN wedding scope, so a cross-tenant write is impossible.
 *
 * Deliberately its OWN direct endpoint, NOT routed through `changes/*` — RSVPs
 * sit outside the reconcile pipeline ([[platform-plan]] §5 blast-radius).
 *
 * A body with neither `dietary` nor `dietaryPresets` is status-only: it sets
 * the status and keeps the stored dietary answer, that answer's consent
 * record and its `consent_source`, whoever gave them. The portal sends one
 * whenever the organiser left the dietary fields as they were, so a status
 * change never re-attests data nobody re-confirmed.
 *
 * Dietary data on a plus-one's reply needs the organiser's plus-one
 * attestation (`ORGANISER_PLUS_ONE_DIETARY_ATTESTATION` or its RSVP copy) for
 * the name the row carries now; on anyone else's, the guest attestation.
 *
 * `answers` records the guest's answers to the couple's questions of this
 * event and their household's, written with the reply in one D1 batch; absent
 * keeps every stored answer, and clearing one needs no tick and no tier. An
 * answer given needs a gold wedding (402), the organiser's RSVP attestation
 * ticked (422 `consent_required`), to be one the guest may give (422
 * `answer_invalid`) and the wording the portal showed (409
 * `question_changed`). A plus-one's answers, cleared ones included, need the
 * name the row carries now (409 `plus_one_changed`).
 *
 * Dietary data attested under a dietary-only copy is refused (422
 * `dietary_attestation_outdated`) while the reply holds answers on a record
 * another kind of writer made, since that copy would replace the only consent
 * the answers have.
 *
 * The wedding's RSVP DEADLINE does not gate this route. It closes the GUEST
 * invite (`POST /api/rsvp` → 403 `rsvp_closed`) so late self-service replies
 * can't land; an organiser entering a phone/paper reply that arrived after the
 * date is the very case the deadline creates, and they own the date anyway.
 */
export const createOrganiserRsvpRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
) => {
  return new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(limiter))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .put(
          "/guests/:guestId/rsvps/:eventId",
          manualParse,
          async ({ weddingId, osnProfileId, params, request, set }) => {
            if (!weddingId || !osnProfileId) {
              set.status = 500;
              return { error: "Internal error" };
            }
            const raw = await readBoundedJson(request, MAX_RSVP_BYTES);
            if (raw === null) {
              set.status = 413;
              return PAYLOAD_TOO_LARGE;
            }
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(OrganiserRsvpBody)(raw.value);

                const dietaryEdit = body.dietary !== undefined || body.dietaryPresets !== undefined;
                const dietary = body.dietary ?? "";

                const requestedPresets = body.dietaryPresets ?? [];
                const hasDietaryData = dietary.length > 0 || requestedPresets.length > 0;
                if (hasDietaryData && !body.dietaryConsent) {
                  set.status = 422;
                  return { error: "Dietary requirements need the guest's consent to store" };
                }
                if (hasDietaryData && !ORGANISER_ATTESTATIONS.has(body.dietaryAttestation)) {
                  set.status = 422;
                  yield* Effect.logWarning("organiser rsvp: dietary attestation version refused");
                  return { error: "dietary_attestation_outdated" };
                }

                const dietaryPresets =
                  dietary.trim().length > 0 && !requestedPresets.includes("other")
                    ? ([...requestedPresets, "other"] as const)
                    : requestedPresets;

                const rsvp = yield* organiserRsvpService.record({
                  weddingId,
                  actorOsnProfileId: osnProfileId,
                  guestId: params.guestId,
                  eventId: params.eventId,
                  status: body.status,
                  dietary: dietaryEdit ? { text: dietary, presets: dietaryPresets } : null,
                  dietaryConsent: body.dietaryConsent,
                  dietaryAttestation: body.dietaryAttestation,
                  dietaryAttestedName: body.dietaryAttestedName,
                  answers: body.answers,
                });
                return { rsvp };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () =>
                    Effect.sync(() => {
                      set.status = 400;
                      return { error: "Missing or invalid fields" };
                    }),
                  GuestNotInWedding: () =>
                    Effect.sync(() => {
                      set.status = 404;
                      return { error: "guest_not_found" };
                    }),
                  EventNotInWedding: () =>
                    Effect.sync(() => {
                      set.status = 404;
                      return { error: "event_not_found" };
                    }),
                  GuestNotInvitedToEvent: () =>
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: "guest_not_invited_to_event" };
                    }),
                  PlusOneDietaryUnavailable: () =>
                    Effect.gen(function* () {
                      set.status = 422;
                      yield* Effect.logWarning(
                        "organiser rsvp: plus-one dietary attestation refused",
                      );
                      return { error: "plus_one_dietary_unavailable" };
                    }),
                  PlusOneChanged: () =>
                    Effect.gen(function* () {
                      set.status = 409;
                      yield* Effect.logWarning(
                        "organiser rsvp: plus-one renamed since the form opened",
                      );
                      return { error: "plus_one_changed" };
                    }),
                  ConsentOutdated: () =>
                    Effect.gen(function* () {
                      set.status = 422;
                      yield* Effect.logWarning(
                        "organiser rsvp: dietary-only attestation over a record that covers answers",
                      );
                      return { error: "dietary_attestation_outdated" };
                    }),
                  DietaryAttestationMismatch: () =>
                    Effect.gen(function* () {
                      set.status = 422;
                      yield* Effect.logWarning(
                        "organiser rsvp: dietary attestation names another person",
                      );
                      return { error: "dietary_attestation_mismatch" };
                    }),
                  AnswersNeedGold: () =>
                    Effect.sync(() => {
                      set.status = 402;
                      return { error: "payment_required", tier: "gold" };
                    }),
                  AnswerInvalid: () =>
                    Effect.sync(() => {
                      set.status = 422;
                      return { error: "answer_invalid" };
                    }),
                  AnswerConsentRequired: () =>
                    Effect.sync(() => {
                      set.status = 422;
                      return { error: "consent_required" };
                    }),
                  QuestionChanged: () =>
                    Effect.gen(function* () {
                      set.status = 409;
                      yield* Effect.logWarning("organiser rsvp: an answer's question changed");
                      return { error: "question_changed" };
                    }),
                }),
                Effect.catchDefect(() =>
                  Effect.sync(() => {
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        ),
    );
};
