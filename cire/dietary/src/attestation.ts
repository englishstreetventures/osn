/**
 * Who made a consent record: the guest about themself, the household about its
 * plus-one, or an organiser recording a phone or paper reply. The values of
 * `rsvps.consent_source`.
 */
export type ConsentSource = "guest" | "inviter_attested" | "organiser_attested";

/**
 * The RSVP consent copies: one tick covers everything a reply holds, its
 * dietary needs, meal choice and answers to the couple's questions. The invite
 * shows the guest's and the household's, the organiser portal the organiser's
 * two. A page sends the `version` whose `text` it showed, and the API stores a
 * reply's dietary needs or answers only under these versions, so a page and an
 * API built from different commits cannot store evidence naming words that were
 * not on screen: a mismatch is refused.
 *
 * A member's tick is their own consent (GDPR Art. 9(2)(a)). A plus-one never
 * holds the household's code, and an organiser is not the guest, so theirs is
 * an attestation that the person agreed; see
 * `wiki/compliance/dpia/cire-guest-data.md`. The guest's version is a bare date
 * and each attestation's starts with its writer, so the value stored in
 * `rsvps.dietary_consent_version` says alone which copy it names.
 *
 * Changing a copy's `text` means changing its `version` in the same commit (the
 * test beside this file pins each pair), and `wiki/compliance/data-map.md` with
 * them, where the copies a stored reply may still name are kept. A version once
 * used never names other words. The seed's guest and organiser replies name
 * their versions: move them in `cire/db/seed/data/rsvps.ts` and the generated
 * `cire/db/seed/dev-seed.sql` too.
 */
export const GUEST_RSVP_CONSENT = {
  version: "2026-12-15",
  /** The sentence beside the box. `names` is every member it covers, already
   *  joined. */
  text: (names: string): string =>
    `I agree to any dietary requirements, meal choices and answers above — for ${names} — being stored for this wedding and shared with the couple, their caterers and the venue.`,
} as const;

/**
 * The household's RSVP attestation for its plus-ones, in two forms of one
 * version. `names` is every plus-one it covers, already joined. See
 * {@link GUEST_RSVP_CONSENT}.
 */
export const PLUS_ONE_RSVP_ATTESTATION = {
  version: "inviter-2026-12-15",
  /** The whole sentence, for a box that speaks of plus-ones alone. */
  text: (names: string): string =>
    `I confirm that ${names} agreed to any dietary requirements, meal choices and answers above being stored for this wedding and shared with the couple, their caterers and the venue.`,
  /** The sentence a box adds straight after {@link GUEST_RSVP_CONSENT}'s,
   *  whose terms "this" stands for. Never shown without it. */
  added: (names: string): string => `I confirm that ${names} agreed to this too.`,
} as const;

/** The organiser's RSVP attestation for a guest. See {@link GUEST_RSVP_CONSENT}. */
export const ORGANISER_RSVP_ATTESTATION = {
  version: "organiser-2026-12-15",
  text: "I confirm the guest consented to any dietary requirements, meal choices and answers to the couple's questions being stored for this wedding and shared with the couple, their caterers and the venue.",
} as const;

/** The organiser's RSVP attestation for a plus-one. See {@link GUEST_RSVP_CONSENT}. */
export const ORGANISER_PLUS_ONE_RSVP_ATTESTATION = {
  version: "organiser-plus-one-2026-12-15",
  text: "I confirm the plus-one consented to any dietary requirements, meal choices and answers to the couple's questions being stored for this wedding and shared with the couple, their caterers and the venue.",
} as const;

/**
 * The RSVP consent version a writer ticks for a reply about one person: the
 * guest's own copy, the household's attestation for its plus-one, or the
 * organiser's attestation, which speaks of the guest or, on a plus-one's reply,
 * of the plus-one.
 */
export function rsvpConsentVersionFor(source: ConsentSource, isPlusOne: boolean): string {
  switch (source) {
    case "inviter_attested":
      return PLUS_ONE_RSVP_ATTESTATION.version;
    case "organiser_attested":
      return isPlusOne
        ? ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version
        : ORGANISER_RSVP_ATTESTATION.version;
    case "guest":
      return GUEST_RSVP_CONSENT.version;
  }
}

/**
 * Whether a reply's consent record covers its answers and meal choice: the
 * version stored must be the RSVP copy its writer ticks for that person. An
 * older version never does, since those words named no answers.
 */
export function consentCoversAnswers(
  version: string | null,
  source: ConsentSource,
  isPlusOne: boolean,
): boolean {
  return version === rsvpConsentVersionFor(source, isPlusOne);
}
