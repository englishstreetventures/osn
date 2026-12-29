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
import type { RsvpBasisKey } from "../lib/rsvp-basis";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { runCire } from "../observability";
import { MAX_RSVP_BYTES, OrganiserRsvpBody, type RemovalKind } from "../schemas/rsvp";
import { organiserRsvpService, type RecordedReply } from "../services/organiser-rsvp";

const manualParse = { parse: () => ({}) };

const KNOWN_ATTESTATIONS: ReadonlySet<string> = new Set([
  ORGANISER_DIETARY_ATTESTATION.version,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
  ORGANISER_RSVP_ATTESTATION.version,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
]);

type SetLike = { status?: number | string };

const REFUSALS = {
  SchemaError: [400, "Missing or invalid fields", null],
  GuestNotInWedding: [404, "guest_not_found", null],
  EventNotInWedding: [404, "event_not_found", null],
  GuestNotInvitedToEvent: [409, "guest_not_invited_to_event", null],
  PlusOneChanged: [409, "plus_one_changed", "plus-one renamed since the form opened"],
  ReplyChanged: [409, "reply_changed", "the reply changed since it was read"],
  RemovalUnconfirmed: [409, "removal_unconfirmed", null],
  PlusOneDietaryUnavailable: [
    422,
    "plus_one_dietary_unavailable",
    "plus-one dietary attestation refused",
  ],
  DietaryAttestationMismatch: [
    422,
    "dietary_attestation_mismatch",
    "dietary attestation names another person",
  ],
  ConsentOutdated: [
    422,
    "dietary_attestation_outdated",
    "dietary-only attestation over a record that covers answers",
  ],
  AnswersNeedGold: [402, "payment_required", null],
  AnswerInvalid: [422, "answer_invalid", null],
  AnswerConsentRequired: [422, "consent_required", null],
  QuestionChanged: [409, "question_changed", "an answer's question changed"],
} as const satisfies Record<string, readonly [number, string, string | null]>;

type Refusal =
  | { readonly _tag: Exclude<keyof typeof REFUSALS, "RemovalUnconfirmed"> }
  | { readonly _tag: "RemovalUnconfirmed"; readonly removes: readonly RemovalKind[] };

function refusalOf(error: Refusal) {
  const code = REFUSALS[error._tag][1];
  if (error._tag === "RemovalUnconfirmed") return { error: code, removes: error.removes };
  if (error._tag === "AnswersNeedGold") return { error: code, tier: "gold" };
  return { error: code };
}

const answer =
  (db: Db, set: SetLike, weddingId: string, operation: "read" | "record") =>
  <A, E extends Refusal>(effect: Effect.Effect<A, E, DbService>) =>
    runCire(
      effect.pipe(
        Effect.provideService(DbService, db),
        Effect.catch((error: E) =>
          Effect.gen(function* () {
            const [status, , warning] = REFUSALS[error._tag];
            set.status = status;
            if (warning !== null) yield* Effect.logWarning(`organiser rsvp: ${warning}`);
            if (error._tag === "RemovalUnconfirmed") {
              yield* Effect.logInfo("organiser rsvp: a removal was not confirmed");
            }
            return refusalOf(error);
          }),
        ),
        Effect.catchDefect(() =>
          Effect.logError("organiser rsvp request failed", { weddingId, operation }).pipe(
            Effect.andThen(
              Effect.sync(() => {
                set.status = 500;
                return { error: "Internal error" };
              }),
            ),
          ),
        ),
      ),
    );

const noWedding = (set: SetLike) => {
  set.status = 500;
  return { error: "Internal error" };
};

const createOrganiserRsvpReadRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
  basisKey: RsvpBasisKey | null,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(limiter))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .get("/guests/:guestId/rsvps/:eventId", ({ weddingId, params, set }) => {
          if (!weddingId) return noWedding(set);
          set.headers["cache-control"] = "no-store";
          if (basisKey === null) {
            set.status = 503;
            return { error: "unavailable" };
          }
          const { guestId, eventId } = params;
          return answer(
            db,
            set,
            weddingId,
            "read",
          )<RecordedReply, Refusal>(
            organiserRsvpService.read({ weddingId, guestId, eventId }, basisKey),
          );
        }),
    );

const createOrganiserRsvpWriteRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
  basisKey: RsvpBasisKey | null,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(limiter))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .put(
          "/guests/:guestId/rsvps/:eventId",
          manualParse,
          async ({ weddingId, osnProfileId, params, request, set }) => {
            if (!weddingId || !osnProfileId) return noWedding(set);
            const raw = await readBoundedJson(request, MAX_RSVP_BYTES);
            if (raw === null) {
              set.status = 413;
              return PAYLOAD_TOO_LARGE;
            }
            return answer(
              db,
              set,
              weddingId,
              "record",
            )(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(OrganiserRsvpBody)(raw.value);

                const dietaryEdit = body.dietary !== undefined || body.dietaryPresets !== undefined;
                const dietary = body.dietary ?? "";

                const requestedPresets = body.dietaryPresets ?? [];
                const attests =
                  body.status !== "declined" && (dietary.length > 0 || requestedPresets.length > 0);
                if (attests && !body.dietaryConsent) {
                  set.status = 422;
                  return { error: "Dietary requirements need the guest's consent to store" };
                }
                if (attests && !KNOWN_ATTESTATIONS.has(body.dietaryAttestation)) {
                  set.status = 422;
                  yield* Effect.logWarning("organiser rsvp: dietary attestation version refused");
                  return { error: "dietary_attestation_outdated" };
                }

                const dietaryPresets =
                  dietary.trim().length > 0 && !requestedPresets.includes("other")
                    ? ([...requestedPresets, "other"] as const)
                    : requestedPresets;

                const rsvp = yield* organiserRsvpService.record(
                  {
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
                    basis: body.basis,
                    confirmedRemoval: body.confirmedRemoval,
                  },
                  basisKey,
                );
                return { rsvp };
              }),
            );
          },
        ),
    );

/**
 * Organiser-recorded RSVPs (platform Phase 0, [[platform-plan]] §3.3):
 *
 *   GET /api/organiser/weddings/:weddingId/guests/:guestId/rsvps/:eventId
 *   PUT /api/organiser/weddings/:weddingId/guests/:guestId/rsvps/:eventId
 *
 * An editor records a phone/paper RSVP on a guest's behalf, into the SAME
 * `rsvps` table the guest invite writes to (upsert on `(guest_id, event_id)`).
 * The row is stamped `consent_source='organiser_attested'` so it stays
 * distinguishable from a self-submitted answer, except where the reply holds
 * the guest's or household's own consent record: that stays as it is, and the
 * organiser's attestation is stored beside it in the `host_attested_*` columns.
 * Every save records the caller's OSN profile id as the row's latest
 * writer, and as the attester of any consent it stores.
 *
 * Both are gated `weddingEditor()` (owner OR editor; a viewer gets 403
 * `read_only_role`; a guest session has no OSN token → osnAuth 401). A
 * per-organiser limiter sits between the two, one for reads and one for writes,
 * so opening a form never spends the budget of a save: it keys on the profile
 * `osnAuth` resolves, and it answers before the editor gate so a refused request
 * costs the session lookup alone. Its budget is the caller's own, so a refused
 * non-editor spends nobody else's. The service re-validates guest ∈ wedding,
 * event ∈ wedding, and (guest,event) is a real invitation IN wedding scope, so a
 * cross-tenant read or write is impossible.
 *
 * Deliberately its OWN direct endpoint, NOT routed through `changes/*` — RSVPs
 * sit outside the reconcile pipeline ([[platform-plan]] §5 blast-radius).
 *
 * The GET is what the portal's form opens on ({@link RecordedReply}): the
 * reply, the event's questions, the answers the couple may read, the kinds of
 * answer they may not (`hidden`), what each status would delete (`removedBy`),
 * and a `basis` that stands for all of it. The basis is a keyed hash, since it
 * covers answers the couple may not read; without the key's secret the GET
 * answers 503 `unavailable`.
 *
 * A PUT that names that `basis` is refused (409 `reply_changed`) when the reply
 * is no longer the one that was read, and one without it VISIBLY OVERWRITES
 * whatever is stored, unless what it would delete changes before its write (409
 * `reply_changed`). Either is refused (409 `removal_unconfirmed`, with
 * `removes`) when it would delete dietary needs or answers it does not name,
 * unless it has the `basis` and lists each kind in `confirmedRemoval`.
 *
 * A body with neither `dietary` nor `dietaryPresets` is status-only: a yes or a
 * maybe then keeps the stored dietary answer, that answer's consent record and
 * its `consent_source`, whoever gave them. The portal sends one whenever the
 * organiser left the dietary fields as they were, so a status change never
 * re-attests data nobody re-confirmed. A no deletes the dietary answer, and one
 * that carries dietary data or an answer of the guest's is refused (422
 * `answer_invalid`).
 *
 * Dietary data on a plus-one's reply needs the organiser's plus-one
 * attestation (`ORGANISER_PLUS_ONE_RSVP_ATTESTATION`, or its dietary-only copy
 * from a page loaded before the form asked the couple's questions) for the name
 * the row carries now; on anyone else's, the guest attestation.
 *
 * `answers` records the guest's answers to the couple's questions of this
 * event and their household's, written with the reply in one D1 batch; absent
 * keeps every stored answer the status does not delete, and clearing one needs
 * no tick and no tier. An answer given needs a gold wedding (402), the
 * organiser's RSVP attestation ticked (422 `consent_required`), to be one the
 * guest may give (422 `answer_invalid`) and the wording the portal showed (409
 * `question_changed`). A plus-one's answers, cleared ones included, need the
 * name the row carries now (409 `plus_one_changed`).
 *
 * Dietary data attested under a dietary-only copy is refused (422
 * `dietary_attestation_outdated`) while the reply holds answers on the record
 * the guest or their household made for them: the page that sent it is older
 * than the questions.
 *
 * The wedding's RSVP DEADLINE does not gate either. It closes the GUEST
 * invite (`POST /api/rsvp` → 403 `rsvp_closed`) so late self-service replies
 * can't land; an organiser entering a phone/paper reply that arrived after the
 * date is the very case the deadline creates, and they own the date anyway.
 */
export const createOrganiserRsvpRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiters: { read: RateLimiterBackend; write: RateLimiterBackend },
  basisKey: RsvpBasisKey | null,
) =>
  new Elysia()
    .use(createOrganiserRsvpReadRoutes(db, osnAuthOptions, limiters.read, basisKey))
    .use(createOrganiserRsvpWriteRoutes(db, osnAuthOptions, limiters.write, basisKey));
