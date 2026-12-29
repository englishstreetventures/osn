import { events, families, guestEvents, guests, rsvps, weddings } from "@cire/db";
import {
  consentCoversAnswers,
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
  rsvpConsentVersionFor,
  parsePresets,
  type DietaryPreset,
} from "@cire/dietary";
import { and, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { DbService, dbQuery, outerColumn } from "../db";
import { rsvpBasis, type RsvpBasisKey } from "../lib/rsvp-basis";
import type { GuestAnswer, RemovalKind } from "../schemas/rsvp";
import { decodeReplyFacts, kindsOf, removedBy, replyAsRead, replyFactColumns } from "./reply-basis";
import {
  type ConsentOutdated,
  type ConsentSource,
  PlusOneChanged,
  QuestionChanged,
  ReplyChanged,
  type RsvpInput,
  rsvpService,
} from "./rsvp";
import {
  type AnswerPlan,
  type AnswerRequest,
  aliased,
  dietaryUnlessDeclined,
  answerContextColumns,
  decodeAnswerContext,
  decodeGuestAnswers,
  decodeGuestQuestions,
  eventQuestionsJson,
  givesAnswer,
  type GuestQuestion,
  NO_ANSWER_CONTEXT,
  planAnswers,
  recordedAnswersJson,
  restsOnWordOf,
  type SavedReply,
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

class RemovalUnconfirmed extends Data.TaggedError("RemovalUnconfirmed")<{
  readonly removes: readonly RemovalKind[];
}> {}

const GUEST_ATTESTATIONS: ReadonlySet<string> = new Set([
  ORGANISER_DIETARY_ATTESTATION.version,
  ORGANISER_RSVP_ATTESTATION.version,
]);

const PLUS_ONE_ATTESTATIONS: ReadonlySet<string> = new Set([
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
   *  organiser recorded a status only, which keeps the stored answer unless
   *  the status is a no. */
  dietary: { text: string; presets: readonly DietaryPreset[] } | null;
  /** Whether the organiser attests the guest consented to storing their dietary
   *  requirements. Only meaningful when there IS dietary data — presets or free
   *  text, both special-category (the route collapses those); stores an
   *  organiser-attested Art. 9(2)(a) consent record, beside the guest's or
   *  household's own where the reply holds one. */
  dietaryConsent: boolean;
  /** The version of the attestation wording the portal showed. Checked only
   *  when there is dietary data; the route has already refused any version
   *  that is neither organiser attestation's. */
  dietaryAttestation: string;
  /** The full name the portal showed a plus-one under. Required with a
   *  plus-one's dietary data or answers, cleared ones included, and checked on
   *  any reply of theirs that gives one: on the read, and again inside the
   *  write. */
  dietaryAttestedName: string;
  /** Answers to the couple's questions of this event: the guest's own, and
   *  their household's. Absent or empty keeps every stored answer. */
  answers?: readonly AnswerRequest[];
  /** The basis {@link organiserRsvpService.read} gave for this reply. The save
   *  is refused unless the reply is still what was read. */
  basis?: string;
  /** The kinds of data the organiser agreed this save deletes. */
  confirmedRemoval?: readonly RemovalKind[];
}

export interface OrganiserRsvpResult {
  guestId: string;
  eventId: string;
  status: "attending" | "declined" | "maybe";
  dietary: string;
  dietaryPresets: readonly DietaryPreset[];
  /** On whose word the reply's data rests: the organiser's once a host has
   *  attested any of it. */
  consentSource: ConsentSource;
  /** Whether the caterer may be told these needs, as the RSVP view says it. */
  toldToCaterer: boolean;
}

/** One reply as the portal's form opens on it. */
export interface RecordedReply {
  /** The guest's full name, which a plus-one's save attests. */
  name: string;
  plusOne: boolean;
  reply: {
    status: "attending" | "declined" | "maybe";
    dietary: string;
    dietaryPresets: readonly DietaryPreset[];
    consentSource: ConsentSource;
  } | null;
  /** Whether the wedding may ask questions. Below gold `questions` is empty and
   *  a stored answer can only be cleared. */
  canAsk: boolean;
  /** The event's live questions, in order. */
  questions: readonly GuestQuestion[];
  /** The guest's answers and their household's at the event, those the couple
   *  may read. */
  answers: readonly GuestAnswer[];
  /** The kinds of answer held that the couple may not read. */
  hidden: readonly RemovalKind[];
  /** What saving each status would delete, by what is stored: a no on file may
   *  still hold dietary needs `reply` leaves out. A yes deletes nothing. */
  removedBy: { declined: readonly RemovalKind[]; maybe: readonly RemovalKind[] };
  /** Stands for the reply as it was read, for the save to name. */
  basis: string;
}

interface ReplyTarget {
  weddingId: string;
  guestId: string;
  eventId: string;
}

const ofReply = ({ weddingId, guestId, eventId }: ReplyTarget, leaves: boolean) => ({
  columns: {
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
    ...replyFactColumns({ guestId, familyId: outerColumn(guests.familyId), eventId }, leaves),
  },
  where: and(eq(guests.id, guestId), eq(families.weddingId, weddingId), eq(families.kind, "guest")),
});

function found<Row extends { eventInWedding: number; invited: number }>(
  row: Row | undefined,
): Effect.Effect<Row, GuestNotInWedding | EventNotInWedding | GuestNotInvitedToEvent> {
  if (!row) return Effect.fail(new GuestNotInWedding());
  if (!row.eventInWedding) return Effect.fail(new EventNotInWedding());
  if (!row.invited) return Effect.fail(new GuestNotInvitedToEvent());
  return Effect.succeed(row);
}

const fullName = (guest: { firstName: string; lastName: string }): string =>
  `${guest.firstName} ${guest.lastName}`.trim();

function clearedBy(requests: readonly AnswerRequest[]): ReadonlySet<string> {
  const last = new Map(requests.map((request) => [request.questionId, request.clear === true]));
  return new Set([...last].flatMap(([questionId, clear]) => (clear ? [questionId] : [])));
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
  /**
   * One reply for the organiser's form: what is stored, the questions its event
   * asks, and what each status would delete. An answer the couple may not read
   * ({@link personAnswerShows}, {@link householdAnswerShows}), and any of a
   * household whose invite was withdrawn, is named by kind alone, in `hidden`
   * and `removedBy`. One statement, so every part of the result is of one
   * moment.
   */
  read(
    target: ReplyTarget,
    basisKey: RsvpBasisKey,
  ): Effect.Effect<
    RecordedReply,
    GuestNotInWedding | EventNotInWedding | GuestNotInvitedToEvent,
    DbService
  > {
    const { weddingId, guestId, eventId } = target;
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { columns, where } = ofReply(target, false);
      const at = { eventId: sql`${eventId}`, tier: outerColumn(weddings.tier) };
      const [stored] = yield* dbQuery(() =>
        db
          .select({
            ...columns,
            status: rsvps.status,
            ...dietaryUnlessDeclined,
            consentSource: restsOnWordOf,
            questions: eventQuestionsJson({ ...at, weddingId: sql`${weddingId}` }).as(
              "reply_questions",
            ),
            answers: sql<
              string | null
            >`CASE WHEN ${families.deactivatedAt} IS NULL THEN ${recordedAnswersJson({
              ...at,
              guestId: sql`${guestId}`,
              familyId: outerColumn(guests.familyId),
            })} END`.as("reply_answers"),
          })
          .from(guests)
          .innerJoin(families, eq(guests.familyId, families.id))
          .innerJoin(weddings, eq(weddings.id, families.weddingId))
          .leftJoin(rsvps, and(eq(rsvps.guestId, guests.id), eq(rsvps.eventId, eventId)))
          .where(where)
          .all(),
      );
      const row = yield* found(stored);
      const facts = decodeReplyFacts(row);
      const plusOne = row.plusOneOf !== null;
      const questions = decodeGuestQuestions(row.questions);
      const answers = decodeGuestAnswers(row.answers) ?? [];
      const shown = new Set(answers.map((answer) => answer.questionId));
      const savedAs = (status: SavedReply["status"]): SavedReply => ({
        guestId,
        eventId,
        status,
        plusOne,
      });
      const { status, dietary, dietaryPresets, consentSource } = row;
      return {
        name: fullName(row),
        plusOne,
        reply:
          status === null || consentSource === null
            ? null
            : {
                status,
                dietary: dietary ?? "",
                dietaryPresets: parsePresets(dietaryPresets ?? ""),
                consentSource,
              },
        canAsk: questions !== undefined,
        questions: questions ?? [],
        answers,
        hidden: kindsOf(
          facts.held.filter(({ questionId }) => questionId !== null && !shown.has(questionId)),
        ),
        removedBy: {
          declined: removedBy(facts, savedAs("declined")),
          maybe: removedBy(facts, savedAs("maybe")),
        },
        basis: yield* Effect.promise(() => rsvpBasis(basisKey, target, facts.replyText)),
      };
    }).pipe(Effect.withSpan("cire.organiser-rsvp.read"));
  },

  /**
   * Record one reply as the organiser heard it. Refusals come in one order: the
   * guest, the event and the invitation; a plus-one of another name
   * ({@link PlusOneChanged}); a reply that is no longer the one `basis` stands
   * for ({@link ReplyChanged}); data the save would delete and nobody confirmed
   * ({@link RemovalUnconfirmed}); then the dietary needs' and the answers' own.
   *
   * A save that deletes something it does not name needs both `basis` and each
   * kind in `confirmedRemoval`, so what goes is what the organiser was shown. A
   * no stores no dietary need and no answer of the guest's
   * ({@link AnswerInvalid}). Without `basis` any other save is written over
   * whatever is stored. What the save read of the reply, and what it would
   * delete, named or not, is tested again inside the write
   * ({@link replyAsRead}).
   */
  record(
    input: OrganiserRsvpInput,
    basisKey: RsvpBasisKey | null = null,
  ): Effect.Effect<
    OrganiserRsvpResult,
    | GuestNotInWedding
    | EventNotInWedding
    | GuestNotInvitedToEvent
    | PlusOneDietaryUnavailable
    | PlusOneChanged
    | ReplyChanged
    | RemovalUnconfirmed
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

      const { columns, where } = ofReply(input, status !== "attending");
      const [stored] = yield* dbQuery(() =>
        db
          .select({
            ...columns,
            ...(requests.length === 0
              ? NO_ANSWER_FACTS
              : answerFacts(
                  eventId,
                  requests.map((request) => request.questionId),
                )),
          })
          .from(guests)
          .innerJoin(families, eq(guests.familyId, families.id))
          .where(where)
          .all(),
      );
      const guestRow = yield* found(stored);
      const isPlusOne = guestRow.plusOneOf !== null;
      const renamed = input.dietaryAttestedName.trim() !== fullName(guestRow);
      if (isPlusOne && input.dietaryAttestedName !== "" && renamed) {
        return yield* Effect.fail(new PlusOneChanged());
      }

      const facts = decodeReplyFacts(guestRow);
      if (input.basis !== undefined) {
        const basis =
          basisKey === null
            ? null
            : yield* Effect.promise(() => rsvpBasis(basisKey, input, facts.replyText));
        if (basis !== input.basis) return yield* Effect.fail(new ReplyChanged());
      }
      const saved: SavedReply = { guestId, eventId, status, plusOne: isPlusOne };
      const removes = removedBy(facts, saved, clearedBy(requests));
      const confirmed = input.basis === undefined ? [] : (input.confirmedRemoval ?? []);
      if (!removes.every((kind) => confirmed.includes(kind))) {
        return yield* Effect.fail(new RemovalUnconfirmed({ removes }));
      }
      const asRead = replyAsRead(facts, saved, input.basis !== undefined);

      if (hasDietaryData && status === "declined") return yield* Effect.fail(new AnswerInvalid());
      if (hasDietaryData && isPlusOne && !PLUS_ONE_ATTESTATIONS.has(input.dietaryAttestation)) {
        return yield* Effect.fail(new PlusOneDietaryUnavailable());
      }
      if (hasDietaryData && !isPlusOne && !GUEST_ATTESTATIONS.has(input.dietaryAttestation)) {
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
      const speaksFor = isPlusOne && (hasDietaryData || carries || clears);
      if (speaksFor && renamed) return yield* Effect.fail(new PlusOneChanged());
      const attestedName =
        isPlusOne && input.dietaryAttestedName !== "" ? input.dietaryAttestedName : undefined;

      if (input.dietary === null || status === "declined") {
        const recorded = yield* rsvpService.recordStatus({
          weddingId,
          familyId: guestRow.familyId,
          guestId,
          eventId,
          status,
          recordedByOsnProfileId: actorOsnProfileId,
          plusOne: isPlusOne,
          attestedName,
          asRead,
          answers:
            writes === undefined
              ? undefined
              : {
                  writes,
                  consentVersion: carries ? rsvpConsentVersionFor(consentSource, isPlusOne) : null,
                },
        });
        return { guestId, eventId, ...recorded };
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
        answersConsent: covered && (speaksFor || !isPlusOne) ? "stamp" : "keep",
        plusOne: isPlusOne,
        recordedByOsnProfileId: actorOsnProfileId,
        attestedName,
      };
      const recorded = yield* rsvpService.recordReply(reply, writes, asRead);

      return { guestId, eventId, status, dietary, dietaryPresets, ...recorded };
    }).pipe(Effect.withSpan("cire.organiser-rsvp.record"));
  },
};
