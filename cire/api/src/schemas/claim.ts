import { RSVP_QUESTION_KINDS, RSVP_QUESTION_SCOPES } from "@cire/db";
import { DIETARY_PRESETS } from "@cire/dietary";
import { Schema } from "effect";

import { GuestAnswer, ReplySubmitter } from "./rsvp";

export const ClaimBody = Schema.Struct({
  publicId: Schema.NonEmptyString,
});
export type ClaimBody = Schema.Schema.Type<typeof ClaimBody>;

/** `POST /api/claim/member`: which household member this session says it is. */
export const ChooseMemberBody = Schema.Struct({
  guestId: Schema.NonEmptyString,
});
export type ChooseMemberBody = Schema.Schema.Type<typeof ChooseMemberBody>;

const MAX_RAW_EMAIL_LENGTH = 1024;

/**
 * `PUT /api/claim/member/email`: the address the chosen member gives for
 * themselves. `memberGuestId` is the member the page showed, so a reply from a
 * tab another tab has since replaced is refused rather than filed under the
 * wrong seat; `consentVersion` names the consent wording the page showed.
 */
export const GuestEmailBody = Schema.Struct({
  memberGuestId: Schema.NonEmptyString,
  email: Schema.String.check(Schema.isMaxLength(MAX_RAW_EMAIL_LENGTH)),
  consentVersion: Schema.String,
});
export type GuestEmailBody = Schema.Schema.Type<typeof GuestEmailBody>;

/** `DELETE /api/claim/member/email`: remove the chosen member's address. */
export const GuestEmailRemoveBody = Schema.Struct({
  memberGuestId: Schema.NonEmptyString,
});
export type GuestEmailRemoveBody = Schema.Schema.Type<typeof GuestEmailRemoveBody>;

/**
 * A member's address as the household sees it: the stored form, and who gave
 * it — the guest on this invite, or the hosts.
 */
export const MemberEmail = Schema.Struct({
  address: Schema.String,
  source: Schema.Literals(["guest", "organiser_attested"]),
});
export type MemberEmail = Schema.Schema.Type<typeof MemberEmail>;

/**
 * Where a member's wedding emails go when not simply to their own address.
 * `account`: the seat is linked to a Musubi account that was told the emails
 * go to it. It says nothing more, because the whole household reads it: not
 * whether cire holds that account's address, nor whether its emails are
 * stopped. `stopped`: someone in this household removed or corrected the seat's
 * own address. `unsubscribed`: they unsubscribed it, and it is gone until given
 * again; only a confirmation from its mailbox starts its emails.
 */
export const MailDelivery = Schema.Literals(["account", "stopped", "unsubscribed"]);
export type MailDelivery = Schema.Schema.Type<typeof MailDelivery>;

export const DressSwatch = Schema.Struct({
  name: Schema.String,
  color: Schema.String,
});
export type DressSwatch = Schema.Schema.Type<typeof DressSwatch>;

/**
 * A question the couple ask about one event, as the household answers it:
 * live, with its live options in order. An event carries them as `questions`,
 * absent while the wedding is below gold. An answer sends back `rev`, so one
 * given to wording that has since changed is refused.
 */
export const EventQuestion = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(RSVP_QUESTION_KINDS),
  scope: Schema.Literals(RSVP_QUESTION_SCOPES),
  prompt: Schema.String,
  rev: Schema.Number,
  options: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
});
export type EventQuestion = Schema.Schema.Type<typeof EventQuestion>;

const EventSummary = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  startAt: Schema.String,
  endAt: Schema.String,
  timezone: Schema.String,
  venueName: Schema.NullOr(Schema.String),
  address: Schema.NullOr(Schema.String),
  runOfShow: Schema.Array(Schema.Struct({ time: Schema.String, label: Schema.String })),
  gettingThere: Schema.NullOr(Schema.String),
  childrenPolicy: Schema.NullOr(Schema.String),
  plusOnePolicy: Schema.NullOr(Schema.String),
  guestPolicyNote: Schema.NullOr(Schema.String),
  dressCodeDescription: Schema.NullOr(Schema.String),
  dressCodePalette: Schema.NullOr(Schema.Array(DressSwatch)),
  pinterestUrl: Schema.NullOr(Schema.String),
  mapsUrl: Schema.NullOr(Schema.String),
  sortOrder: Schema.Number,
  imageUrl: Schema.NullOr(Schema.String),
  imageCrop: Schema.NullOr(
    Schema.Struct({
      x: Schema.Number,
      y: Schema.Number,
      w: Schema.Number,
      h: Schema.Number,
      natW: Schema.optional(Schema.Number),
      natH: Schema.optional(Schema.Number),
    }),
  ),
  questions: Schema.optionalKey(Schema.Array(EventQuestion)),
});
type EventSummary = Schema.Schema.Type<typeof EventSummary>;

const FamilyMember = Schema.Struct({
  guestId: Schema.String,
  firstName: Schema.String,
  lastName: Schema.String,
  eventIds: Schema.Array(Schema.String),
  plusOneAllowed: Schema.Boolean,
  plusOneOf: Schema.NullOr(Schema.String),
});
type FamilyMember = Schema.Schema.Type<typeof FamilyMember>;

const RsvpSummary = Schema.Struct({
  guestId: Schema.String,
  eventId: Schema.String,
  status: Schema.String,
  dietary: Schema.String,
  dietaryPresets: Schema.Array(Schema.Literals(DIETARY_PRESETS)),
  consentCurrent: Schema.Boolean,
  submittedBy: Schema.optional(Schema.NullOr(ReplySubmitter)),
});
type RsvpSummary = Schema.Schema.Type<typeof RsvpSummary>;

const RsvpDeadline = Schema.Struct({
  date: Schema.String,
  timezone: Schema.String,
  closesAt: Schema.String,
  closed: Schema.Boolean,
});
type RsvpDeadline = Schema.Schema.Type<typeof RsvpDeadline>;

/**
 * The household's Pulse account-link state, carried in the claim and restore
 * responses so the guest site can draw the account-link box in the same pass
 * as the welcome panel, with no request of its own after the invite lands.
 *
 * - `enabled: false` — linking is not offered to this household: the flag is
 *   off for it, the deployment cannot complete a link, it is the organiser's
 *   host preview, or its state could not be read in time.
 * - `enabled: true` — `linkedGuestIds` are the household's seats already
 *   linked (never the OSN account id, which stays server-to-server), and
 *   `signedIn` says whether this request carried a live `cire_org_session`,
 *   the OSN sign-in a link is made with.
 */
export const AccountLinkState = Schema.Union([
  Schema.Struct({ enabled: Schema.Literal(false) }),
  Schema.Struct({
    enabled: Schema.Literal(true),
    signedIn: Schema.Boolean,
    linkedGuestIds: Schema.Array(Schema.String),
    account: Schema.optional(
      Schema.Struct({
        displayName: Schema.NullOr(Schema.String),
        handle: Schema.NullOr(Schema.String),
        avatarUrl: Schema.NullOr(Schema.String),
        matchesMember: Schema.Boolean,
      }),
    ),
  }),
]);
export type AccountLinkState = Schema.Schema.Type<typeof AccountLinkState>;

export const ClaimResponse = Schema.Struct({
  familyId: Schema.String,
  publicId: Schema.String,
  familyName: Schema.String,
  preview: Schema.Boolean,
  members: Schema.Array(FamilyMember),
  events: Schema.Array(EventSummary),
  rsvps: Schema.Array(RsvpSummary),
  householdReplied: Schema.Boolean,
  rsvpDeadline: Schema.NullOr(RsvpDeadline),
  faq: Schema.Struct({
    visible: Schema.Boolean,
    entries: Schema.Array(Schema.Struct({ question: Schema.String, answer: Schema.String })),
  }),
  accountLink: AccountLinkState,
  member: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        guestId: Schema.String,
        email: Schema.optional(MemberEmail),
        delivery: Schema.optional(MailDelivery),
      }),
    ),
  ),
  /** The household's answers it may see: to live questions, from replies that
   *  attend and hold consent. Absent while the wedding is below gold. */
  answers: Schema.optionalKey(Schema.Array(GuestAnswer)),
});
export type ClaimResponse = Schema.Schema.Type<typeof ClaimResponse>;

export const OrganiserGuestRow = Schema.Struct({
  guestId: Schema.String,
  familyId: Schema.String,
  publicId: Schema.String,
  familyName: Schema.String,
  firstName: Schema.String,
  lastName: Schema.String,
  nickname: Schema.NullOr(Schema.String),
  /** The ids of the events they are invited to, in date order. */
  events: Schema.Array(Schema.String),
  plusOneAllowed: Schema.Boolean,
  plusOneOf: Schema.NullOr(Schema.String),
  codeSharedAt: Schema.NullOr(Schema.Number),
  firstOpenedAt: Schema.NullOr(Schema.Number),
  deactivatedAt: Schema.NullOr(Schema.Number),
  email: Schema.NullOr(Schema.String),
  emailSource: Schema.NullOr(Schema.Literals(["guest", "organiser_attested"])),
  emailOptedOut: Schema.Boolean,
  emailUnsubscribed: Schema.Boolean,
});
export type OrganiserGuestRow = Schema.Schema.Type<typeof OrganiserGuestRow>;

/**
 * One HOUSEHOLD as the organiser reads it — the family row itself, independent
 * of whether it currently has any guests.
 *
 * {@link OrganiserGuestRow} is guest-shaped (one row per guest), so a household
 * with no guests produces no rows at all and is invisible to every consumer that
 * groups guests into households. That is a hole in the guest EDITOR specifically:
 * its draft is the whole truth for a save, so a household it never saw reads as
 * "deleted" and the next save removes it — silently destroying a live claim code.
 * The editor loads this alongside the guest rows and carries the guest-less
 * households through, so they can be filled in or deliberately deleted.
 *
 * Host-preview families (`kind = 'host'`) are excluded, exactly as they are from
 * the guest read.
 */
export const OrganiserHouseholdRow = Schema.Struct({
  familyId: Schema.String,
  publicId: Schema.String,
  familyName: Schema.String,
  /** How many guests the household currently holds (0 for a code-only one). */
  guestCount: Schema.Number,
  codeSharedAt: Schema.NullOr(Schema.Number),
  firstOpenedAt: Schema.NullOr(Schema.Number),
  deactivatedAt: Schema.NullOr(Schema.Number),
});
export type OrganiserHouseholdRow = Schema.Schema.Type<typeof OrganiserHouseholdRow>;
