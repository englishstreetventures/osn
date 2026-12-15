import { events, families, guestEvents, guests, rsvps, weddings } from "@cire/db";
import {
  consentCoversAnswers,
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
  rsvpConsentVersionFor,
  type DietaryPreset,
} from "@cire/dietary";
import { and, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { DbService, dbQuery, outerColumn } from "../db";
import {
  type ConsentOutdated,
  type ConsentSource,
  PlusOneChanged,
  QuestionChanged,
  type RsvpInput,
  rsvpService,
} from "./rsvp";
import {
  type AnswerPlan,
  type AnswerRequest,
  aliased,
  answerContextColumns,
  decodeAnswerContext,
  givesAnswer,
  NO_ANSWER_CONTEXT,
  planAnswers,
} from "./rsvp-answers";
import { pairKey } from "./rsvp-changes";
import { type Tier, tierAtLeast } from "./tiers";

class GuestNotInWedding extends Data.TaggedError("GuestNotInWedding") {}

class EventNotInWedding extends Data.TaggedError("EventNotInWedding") {}

class GuestNotInvitedToEvent extends Data.TaggedError("GuestNotInvitedToEvent") {}

class PlusOneDietaryUnavailable extends Data.TaggedError("PlusOneDietaryUnavailable") {}

class DietaryAttestationMismatch extends Data.TaggedError("DietaryAttestationMismatch") {}

class AnswersNeedGold extends Data.TaggedError("AnswersNeedGold") {}

class AnswerInvalid extends Data.TaggedError("AnswerInvalid") {}

class AnswerConsentRequired extends Data.TaggedError("AnswerConsentRequired") {}

const ORGANISER_ATTESTATIONS: ReadonlySet<string> = new Set([
  ORGANISER_DIETARY_ATTESTATION.version,
  ORGANISER_RSVP_ATTESTATION.version,
]);

const ORGANISER_PLUS_ONE_ATTESTATIONS: ReadonlySet<string> = new Set([
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
]);

interface OrganiserRsvpInput {
  weddingId: string;
  /** The OSN profile id of the organiser making this write, from the route's
   *  auth context. Stored as the row's latest writer and, on a dietary answer,
   *  as its attester. */
  actorOsnProfileId: string;
  guestId: string;
  eventId: string;
  status: "attending" | "declined" | "maybe";
  /** The dietary answer as recorded by the organiser from a phone or paper
   *  reply: free text and picks from the closed vocabulary. `null` when the
   *  organiser recorded a status only, which keeps the stored answer. */
  dietary: { text: string; presets: readonly DietaryPreset[] } | null;
  /** Whether the organiser attests the guest consented to storing their dietary
   *  requirements. Only meaningful when there IS dietary data — presets or free
   *  text, both special-category (the route collapses those); stamps the
   *  Art. 9(2)(a) consent record as organiser-attested. */
  dietaryConsent: boolean;
  /** The version of the attestation wording the portal showed. Checked only
   *  when there is dietary data; the route has already refused any version
   *  that is neither organiser attestation's. */
  dietaryAttestation: string;
  /** The full name the portal showed a plus-one under. Checked only on a
   *  plus-one's dietary data or answers, cleared ones included, and on a no
   *  that gives one, since a no takes their answers away: on the read, and
   *  again inside the write. */
  dietaryAttestedName: string;
  /** Answers to the couple's questions of this event: the guest's own, and
   *  their household's. Absent or empty keeps every stored answer. */
  answers?: readonly AnswerRequest[];
}

export interface OrganiserRsvpResult {
  guestId: string;
  eventId: string;
  status: "attending" | "declined" | "maybe";
  dietary: string;
  dietaryPresets: readonly DietaryPreset[];
  consentSource: ConsentSource;
}

const NO_ANSWER_FACTS = {
  ...NO_ANSWER_CONTEXT,
  tier: sql<Tier>`'ivory'`.as("answer_tier"),
  eventGuests: sql<string>`'[]'`.as("event_guests"),
};

function answerFacts(eventId: string, questionIds: readonly string[]) {
  const member = alias(guests, "event_member");
  const invite = alias(guestEvents, "event_invite");
  const reply = alias(rsvps, "event_reply");
  return {
    ...answerContextColumns(
      { familyId: outerColumn(guests.familyId), weddingId: outerColumn(families.weddingId) },
      questionIds,
    ),
    tier: sql<Tier>`(SELECT ${weddings.tier} FROM ${weddings} WHERE ${weddings.id} = ${families.weddingId})`.as(
      "answer_tier",
    ),
    eventGuests:
      sql<string>`(SELECT json_group_array(json_object('guestId', ${member.id}, 'plusOne', ${member.plusOneOfGuestId} IS NOT NULL, 'status', ${reply.status})) FROM ${aliased(guests, member)} INNER JOIN ${aliased(guestEvents, invite)} ON ${invite.guestId} = ${member.id} AND ${invite.eventId} = ${eventId} LEFT JOIN ${aliased(rsvps, reply)} ON ${reply.guestId} = ${member.id} AND ${reply.eventId} = ${eventId} WHERE ${member.familyId} = ${outerColumn(guests.familyId)})`.as(
        "event_guests",
      ),
  };
}

export const organiserRsvpService = {
  record(
    input: OrganiserRsvpInput,
  ): Effect.Effect<
    OrganiserRsvpResult,
    | GuestNotInWedding
    | EventNotInWedding
    | GuestNotInvitedToEvent
    | PlusOneDietaryUnavailable
    | PlusOneChanged
    | DietaryAttestationMismatch
    | AnswersNeedGold
    | AnswerInvalid
    | QuestionChanged
    | AnswerConsentRequired
    | ConsentOutdated,
    DbService
  > {
    const { weddingId, guestId, eventId, status, actorOsnProfileId } = input;
    const dietary = input.dietary?.text ?? "";
    const dietaryPresets = input.dietary?.presets ?? [];
    const consentSource: ConsentSource = "organiser_attested";
    const hasDietaryData = dietary.length > 0 || dietaryPresets.length > 0;
    const requests = input.answers ?? [];

    return Effect.gen(function* () {
      const db = yield* DbService;

      const [guestRow] = yield* dbQuery(() =>
        db
          .select({
            familyId: guests.familyId,
            plusOneOf: guests.plusOneOfGuestId,
            firstName: guests.firstName,
            lastName: guests.lastName,
            eventInWedding:
              sql<number>`EXISTS (SELECT 1 FROM ${events} WHERE ${events.id} = ${eventId} AND ${events.weddingId} = ${weddingId})`.mapWith(
                Number,
              ),
            invited:
              sql<number>`EXISTS (SELECT 1 FROM ${guestEvents} WHERE ${guestEvents.guestId} = ${guestId} AND ${guestEvents.eventId} = ${eventId})`.mapWith(
                Number,
              ),
            ...(requests.length === 0
              ? NO_ANSWER_FACTS
              : answerFacts(
                  eventId,
                  requests.map((request) => request.questionId),
                )),
          })
          .from(guests)
          .innerJoin(families, eq(guests.familyId, families.id))
          .where(
            and(
              eq(guests.id, guestId),
              eq(families.weddingId, weddingId),
              eq(families.kind, "guest"),
            ),
          )
          .all(),
      );
      if (!guestRow) return yield* Effect.fail(new GuestNotInWedding());
      if (!guestRow.eventInWedding) return yield* Effect.fail(new EventNotInWedding());
      if (!guestRow.invited) return yield* Effect.fail(new GuestNotInvitedToEvent());

      const isPlusOne = guestRow.plusOneOf !== null;
      if (
        hasDietaryData &&
        isPlusOne &&
        !ORGANISER_PLUS_ONE_ATTESTATIONS.has(input.dietaryAttestation)
      ) {
        return yield* Effect.fail(new PlusOneDietaryUnavailable());
      }
      if (hasDietaryData && !isPlusOne && !ORGANISER_ATTESTATIONS.has(input.dietaryAttestation)) {
        return yield* Effect.fail(new DietaryAttestationMismatch());
      }

      const covered =
        input.dietaryConsent &&
        consentCoversAnswers(input.dietaryAttestation, consentSource, isPlusOne);
      let plan: AnswerPlan | null = null;
      if (requests.length > 0) {
        if (givesAnswer(requests) && !tierAtLeast(guestRow.tier, "gold")) {
          return yield* Effect.fail(new AnswersNeedGold());
        }
        const invited = JSON.parse(guestRow.eventGuests) as Array<{
          guestId: string;
          plusOne: number;
          status: string | null;
        }>;
        const planned = yield* Effect.sync(() =>
          planAnswers({
            familyId: guestRow.familyId,
            requests,
            replies: [{ guestId, eventId, status, covers: covered }],
            guests: new Map(invited.map((g) => [g.guestId, { plusOne: g.plusOne === 1 }])),
            storedStatus: new Map(
              invited.flatMap((g) =>
                g.status === null ? [] : [[pairKey(g.guestId, eventId), g.status] as const],
              ),
            ),
            context: decodeAnswerContext(guestRow),
            answeredBy: () => "organiser",
            defaultGuestId: guestId,
          }),
        ).pipe(Effect.withSpan("cire.rsvp.answers.validate"));
        if (planned === "answer_invalid") return yield* Effect.fail(new AnswerInvalid());
        if (planned === "question_changed") return yield* Effect.fail(new QuestionChanged());
        if (planned === "consent_required") return yield* Effect.fail(new AnswerConsentRequired());
        plan = planned;
      }
      const carries = plan?.carrying.has(pairKey(guestId, eventId)) === true;
      const clears = plan?.clearing.has(pairKey(guestId, eventId)) === true;
      const writes = plan?.writes;
      const namedNo = status === "declined" && input.dietaryAttestedName !== "";
      const attestedName =
        isPlusOne && (hasDietaryData || carries || clears || namedNo)
          ? input.dietaryAttestedName
          : undefined;
      if (
        attestedName !== undefined &&
        attestedName.trim() !== `${guestRow.firstName} ${guestRow.lastName}`.trim()
      ) {
        return yield* Effect.fail(new PlusOneChanged());
      }

      if (input.dietary === null) {
        const stored = yield* rsvpService.recordStatus({
          weddingId,
          familyId: guestRow.familyId,
          guestId,
          eventId,
          status,
          recordedByOsnProfileId: actorOsnProfileId,
          attestedName,
          answers:
            writes === undefined
              ? undefined
              : {
                  writes,
                  plusOne: isPlusOne,
                  consentVersion: carries ? rsvpConsentVersionFor(consentSource, isPlusOne) : null,
                },
        });
        return { guestId, eventId, ...stored };
      }

      const reply: RsvpInput = {
        guestId,
        eventId,
        status,
        dietary,
        dietaryPresets,
        dietaryConsent: input.dietaryConsent && (hasDietaryData || carries),
        consentSource,
        consentVersion: covered ? rsvpConsentVersionFor(consentSource, isPlusOne) : undefined,
        answersConsent: covered && (attestedName !== undefined || !isPlusOne) ? "stamp" : "keep",
        plusOne: isPlusOne,
        recordedByOsnProfileId: actorOsnProfileId,
        attestedName,
      };
      const stored = yield* rsvpService.recordReply(reply, writes);

      return { guestId, eventId, status, dietary, dietaryPresets, ...stored };
    }).pipe(Effect.withSpan("cire.organiser-rsvp.record"));
  },
};
