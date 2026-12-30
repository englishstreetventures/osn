import { DIETARY_PRESETS, MAX_ANSWERS_PER_SUBMIT, MAX_TEXT_ANSWER_CHARS } from "@cire/dietary";
import { Effect, Schema } from "effect";

import { RsvpId, rsvpWording } from "./rsvp-questions";

/** The most bytes a body that records replies may be, a guest's or an
 *  organiser's. */
export const MAX_RSVP_BYTES = 256 * 1024;

const MAX_DIETARY_CHARS = 500;
const MAX_RSVP_BATCH = 200;

const DietaryText = Schema.String.check(Schema.isMaxLength(MAX_DIETARY_CHARS));

const DietaryPresets = Schema.Array(Schema.Literals(DIETARY_PRESETS)).check(
  Schema.isMaxLength(DIETARY_PRESETS.length),
);

const RsvpStatus = Schema.Literals(["attending", "declined", "maybe"]);

const RsvpItem = Schema.Struct({
  guestId: Schema.NonEmptyString,
  eventId: Schema.NonEmptyString,
  status: RsvpStatus,
  dietary: DietaryText.pipe(Schema.withDecodingDefaultType(Effect.succeed(""))),
  dietaryPresets: DietaryPresets.pipe(Schema.withDecodingDefaultType(Effect.succeed([]))),
  dietaryConsent: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(false))),
  dietaryAttestation: Schema.String.check(Schema.isMaxLength(64)).pipe(
    Schema.withDecodingDefaultType(Effect.succeed("")),
  ),
  dietaryAttestedName: Schema.String.check(Schema.isMaxLength(256)).pipe(
    Schema.withDecodingDefaultType(Effect.succeed("")),
  ),
  unchanged: Schema.optionalKey(
    Schema.Struct({
      status: Schema.optionalKey(RsvpStatus),
      dietary: Schema.optionalKey(DietaryText),
      dietaryPresets: Schema.optionalKey(DietaryPresets),
    }),
  ),
});

const answerValues = {
  rev: Schema.optionalKey(Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  optionId: Schema.optionalKey(RsvpId),
  textValue: Schema.optionalKey(rsvpWording(MAX_TEXT_ANSWER_CHARS)),
  boolValue: Schema.optionalKey(Schema.Boolean),
  clear: Schema.optionalKey(Schema.Literal(true)),
};

const oneValue = Schema.makeFilter(
  (answer: {
    rev?: number;
    optionId?: string;
    textValue?: string;
    boolValue?: boolean;
    clear?: true;
  }) => {
    const values = [answer.optionId, answer.textValue, answer.boolValue, answer.clear];
    if (values.filter((value) => value !== undefined).length !== 1) {
      return "An answer holds exactly one of optionId, textValue, boolValue or clear";
    }
    if (answer.clear === undefined && answer.rev === undefined) {
      return "An answer names the rev of the question it answers";
    }
    return undefined;
  },
);

/**
 * One answer a household gives: to a person question, for `guestId`, whose
 * reply to that question's event rides in the same save; to a household
 * question, with no `guestId`. `rev` is the question's rev the page showed.
 * Exactly one of a chosen option, a text, a yes or no, or `clear: true` to
 * remove the stored answer. An answer the save does not name keeps whatever is
 * stored.
 */
export const RsvpAnswerItem = Schema.Struct({
  questionId: RsvpId,
  guestId: Schema.optionalKey(RsvpId),
  ...answerValues,
}).check(oneValue);
export type RsvpAnswerItem = Schema.Schema.Type<typeof RsvpAnswerItem>;

/**
 * One answer an organiser records with a guest's reply: to a person question
 * of the reply's event, for that guest, or to a household question of it, for
 * their household. The route's path names the guest, so a `guestId` key is
 * refused. See {@link RsvpAnswerItem}.
 */
export const OrganiserAnswerItem = Schema.Struct({
  questionId: RsvpId,
  guestId: Schema.optionalKey(Schema.Never),
  ...answerValues,
}).check(oneValue);
export type OrganiserAnswerItem = Schema.Schema.Type<typeof OrganiserAnswerItem>;

const Answers = <S extends Schema.Top>(item: S) =>
  Schema.Array(item).check(Schema.isMaxLength(MAX_ANSWERS_PER_SUBMIT));

export const RsvpBody = RsvpItem;
export type RsvpBody = Schema.Schema.Type<typeof RsvpBody>;

export const BulkRsvpBody = Schema.Struct({
  /** One reply per guest and event. `unchanged` is what the page has on file for
   *  each part of that reply the household left alone: the save is refused with
   *  409 `reply_changed` when a part sent there is no longer what is stored, so
   *  a page that is behind cannot put an old value back. A part the household
   *  changed is left out, and the last write of it wins. */
  rsvps: Schema.Array(RsvpItem).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_RSVP_BATCH)),
  memberGuestId: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
  /** The version of the RSVP consent wording the page showed beside the box. A
   *  member's dietary needs and answers are stored only under the current guest
   *  copy's; a save that gives neither needs none. */
  consentVersion: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  answers: Schema.optionalKey(Answers(RsvpAnswerItem)),
});
export type BulkRsvpBody = Schema.Schema.Type<typeof BulkRsvpBody>;

/**
 * What saving a reply can delete with no field of the body asking for it: the
 * guest's dietary needs, their meal, their other answers, and the answers of
 * their household.
 */
export const REMOVAL_KINDS = ["dietary", "meal", "answers", "household_answers"] as const;
export type RemovalKind = (typeof REMOVAL_KINDS)[number];

export const OrganiserRsvpBody = Schema.Struct({
  status: RsvpStatus,
  dietary: Schema.optionalKey(DietaryText),
  dietaryPresets: Schema.optionalKey(DietaryPresets),
  dietaryConsent: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(false))),
  dietaryAttestation: Schema.String.check(Schema.isMaxLength(64)).pipe(
    Schema.withDecodingDefaultType(Effect.succeed("")),
  ),
  dietaryAttestedName: Schema.String.check(Schema.isMaxLength(256)).pipe(
    Schema.withDecodingDefaultType(Effect.succeed("")),
  ),
  answers: Schema.optionalKey(Answers(OrganiserAnswerItem)),
  /** The `basis` the read of this reply gave: the save is refused with 409
   *  `reply_changed` unless the reply is still the one that was read. */
  basis: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  /** The kinds of data the organiser agreed this save deletes. */
  confirmedRemoval: Schema.optionalKey(
    Schema.Array(Schema.Literals(REMOVAL_KINDS)).check(Schema.isMaxLength(REMOVAL_KINDS.length)),
  ),
});
export type OrganiserRsvpBody = Schema.Schema.Type<typeof OrganiserRsvpBody>;

/**
 * The household member whose session sent a reply, for "Answered by" on the
 * invite. Sent wherever the member step is on (`memberStepOn`): absent on a
 * host preview, and for an excluded wedding's household while account linking
 * is off for it.
 */
export const ReplySubmitter = Schema.Struct({
  guestId: Schema.String,
  firstName: Schema.String,
});
export type ReplySubmitter = Schema.Schema.Type<typeof ReplySubmitter>;

export const RsvpRecord = Schema.Struct({
  guestId: Schema.String,
  eventId: Schema.String,
  status: Schema.String,
  dietary: Schema.String,
  dietaryPresets: Schema.Array(Schema.Literals(DIETARY_PRESETS)),
  consentCurrent: Schema.Boolean,
  submittedBy: Schema.optional(Schema.NullOr(ReplySubmitter)),
});
export type RsvpRecord = Schema.Schema.Type<typeof RsvpRecord>;

/**
 * A stored answer as the household reads it back: on the claim, and after a
 * save, whatever the status of the reply behind it. `guestId` is null for a
 * household question. `optionRetired` marks a
 * choice of an option the couple has since taken off the list. `asked` is
 * false once the question is retired or the wedding is below gold: the answer
 * can then be cleared and not changed. `prompt` carries the question's wording
 * only then, and `retiredLabel` the chosen option's wording only then or with
 * `optionRetired`, since the event's `questions` hold neither.
 */
export const GuestAnswer = Schema.Struct({
  questionId: Schema.String,
  eventId: Schema.String,
  guestId: Schema.NullOr(Schema.String),
  optionId: Schema.NullOr(Schema.String),
  textValue: Schema.NullOr(Schema.String),
  boolValue: Schema.NullOr(Schema.Boolean),
  optionRetired: Schema.Boolean,
  retiredLabel: Schema.optional(Schema.String),
  asked: Schema.Boolean,
  prompt: Schema.optional(Schema.String),
});
export type GuestAnswer = Schema.Schema.Type<typeof GuestAnswer>;
