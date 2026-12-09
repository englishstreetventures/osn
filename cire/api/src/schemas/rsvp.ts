import { DIETARY_PRESETS } from "@cire/dietary";
import { Effect, Schema } from "effect";

const MAX_DIETARY_CHARS = 500;
const MAX_RSVP_BATCH = 200;

// WARNING: change this in one commit with cire/db/seed/data/rsvps.ts, the generated cire/db/seed/dev-seed.sql and wiki/compliance/data-map.md.
export const DIETARY_CONSENT_VERSION = "2026-09-17";

const DietaryText = Schema.String.check(Schema.isMaxLength(MAX_DIETARY_CHARS));

const DietaryPresets = Schema.Array(Schema.Literals(DIETARY_PRESETS)).check(
  Schema.isMaxLength(DIETARY_PRESETS.length),
);

const RsvpItem = Schema.Struct({
  guestId: Schema.NonEmptyString,
  eventId: Schema.NonEmptyString,
  status: Schema.Literals(["attending", "declined", "maybe"]),
  dietary: DietaryText.pipe(Schema.withDecodingDefaultType(Effect.succeed(""))),
  dietaryPresets: DietaryPresets.pipe(Schema.withDecodingDefaultType(Effect.succeed([]))),
  dietaryConsent: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(false))),
  dietaryAttestation: Schema.String.check(Schema.isMaxLength(64)).pipe(
    Schema.withDecodingDefaultType(Effect.succeed("")),
  ),
  dietaryAttestedName: Schema.String.check(Schema.isMaxLength(256)).pipe(
    Schema.withDecodingDefaultType(Effect.succeed("")),
  ),
});

export const RsvpBody = RsvpItem;
export type RsvpBody = Schema.Schema.Type<typeof RsvpBody>;

export const BulkRsvpBody = Schema.Struct({
  rsvps: Schema.Array(RsvpItem).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_RSVP_BATCH)),
  memberGuestId: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
});
export type BulkRsvpBody = Schema.Schema.Type<typeof BulkRsvpBody>;

export const OrganiserRsvpBody = Schema.Struct({
  status: Schema.Literals(["attending", "declined", "maybe"]),
  dietary: Schema.optionalKey(DietaryText),
  dietaryPresets: Schema.optionalKey(DietaryPresets),
  dietaryConsent: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(false))),
  dietaryAttestation: Schema.String.check(Schema.isMaxLength(64)).pipe(
    Schema.withDecodingDefaultType(Effect.succeed("")),
  ),
  dietaryAttestedName: Schema.String.check(Schema.isMaxLength(256)).pipe(
    Schema.withDecodingDefaultType(Effect.succeed("")),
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
  dietaryConsentCurrent: Schema.Boolean,
  submittedBy: Schema.optional(Schema.NullOr(ReplySubmitter)),
});
export type RsvpRecord = Schema.Schema.Type<typeof RsvpRecord>;
