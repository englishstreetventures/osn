/**
 * What a guest agrees to about their own dietary requirements alone, and the
 * version that names those words. The invite's box shows
 * {@link GUEST_RSVP_CONSENT}, not this. The API still takes this copy from a
 * page loaded before that one, which sends no `consentVersion`: it stamps this
 * version, and stores the dietary requirements and no answer under it. The box
 * of a reply holding it opens unticked.
 *
 * Changing `text` means changing `version` in the same commit (the test beside
 * this file pins the two together), and with it the consent-record row of
 * `wiki/compliance/data-map.md`. A bare date, so it can never equal an
 * attestation's prefixed version.
 */
export const GUEST_DIETARY_CONSENT = {
  version: "2026-09-17",
  /** The sentence beside the box. `names` is every member it covers, already
   *  joined ("Ada", "Ada and Bo"). */
  text: (names: string): string =>
    `I agree to the dietary requirements above — for ${names} — being stored and shared with the caterers for this wedding.`,
} as const;

/**
 * What a household confirms about a plus-one's dietary requirements alone, and
 * the version that names those words. The invite's box shows
 * {@link PLUS_ONE_RSVP_ATTESTATION}, not this; the API still takes this one
 * from a page loaded before it, for dietary requirements and no answer.
 *
 * A plus-one never holds the household's code and never sees the invite, so
 * the household's tick for them is not the plus-one's own consent: it is the
 * household's confirmation that the plus-one agreed (GDPR Art. 9(2)(a), the
 * inviter-attested variant in `wiki/compliance/dpia/cire-guest-data.md`).
 *
 * The words and the version live in one constant, in the one package both
 * sides already share. A page shows `text` beside its box and sends `version`
 * with the reply; the API refuses a plus-one's dietary data unless the version
 * sent is this one or the RSVP attestation's, and stamps the one it was sent.
 * So a guest site and an API built from different commits cannot store evidence
 * naming words that were not on screen: a mismatch is refused.
 *
 * Changing `text` means changing `version` in the same commit (the test beside
 * this file pins the two together). `wiki/compliance/data-map.md` names the
 * current version on the consent-record row and moves with it.
 */
export const PLUS_ONE_DIETARY_ATTESTATION = {
  /**
   * Stamped into `rsvps.dietary_consent_version` on a plus-one's attested
   * reply. Prefixed so it can never equal the guest's own-consent version, a
   * bare date: the stored value alone says which copy it names.
   */
  version: "inviter-2026-09-27",
  /** The sentence beside the box. `names` is every plus-one it covers,
   *  already joined ("Sam", "Sam and Alex"). */
  text: (names: string): string =>
    `I confirm that ${names} agreed to their dietary requirements above being stored and shared with the caterers for this wedding.`,
} as const;

/**
 * What an organiser confirms when they record a guest's dietary requirements
 * from a phone or paper reply, and the version that names those words.
 *
 * The organiser is not the guest, so their tick is an attestation that the
 * guest consented (GDPR Art. 9(2)(a), the organiser-attested variant in
 * `wiki/compliance/dpia/cire-guest-data.md`). The organiser portal shows
 * {@link ORGANISER_RSVP_ATTESTATION}, not this; the API still takes this one
 * from a page loaded before it, for dietary requirements and no answer. It
 * refuses the reply's dietary data unless the version sent is one of the two,
 * and stamps the one it was sent, so a portal and an API built from different
 * commits cannot store evidence naming words that were not on screen.
 *
 * Changing `text` means changing `version` in the same commit (the test beside
 * this file pins the two together). `wiki/compliance/data-map.md` names the
 * current version on the consent-record row and moves with it, as do the copy
 * in `cire/db/seed/data/rsvps.ts` and the generated `cire/db/seed/dev-seed.sql`.
 */
export const ORGANISER_DIETARY_ATTESTATION = {
  /**
   * Stamped into `rsvps.dietary_consent_version` on an organiser-recorded
   * reply. Prefixed, like the household's, so the stored value alone says
   * which copy it names.
   */
  version: "organiser-2026-10-01",
  /** The sentence beside the box. */
  text: "I confirm the guest consented to their dietary requirements being stored and shared with the caterers for this wedding.",
} as const;

/**
 * What an organiser confirms when they record a plus-one's dietary
 * requirements from a phone or paper reply, and the version that names those
 * words.
 *
 * Its own wording, apart from the organiser's attestation for a guest, because
 * the person it speaks of is different: a plus-one never holds the household's
 * code, so what the organiser hears comes from the plus-one or from the
 * household that brought them. The tick is the organiser's confirmation that
 * the plus-one consented (GDPR Art. 9(2)(a), the organiser-attested variant in
 * `wiki/compliance/dpia/cire-guest-data.md`). The organiser portal shows
 * {@link ORGANISER_PLUS_ONE_RSVP_ATTESTATION}, not this; the API still takes
 * this one from a page loaded before it, for dietary requirements and no
 * answer. It stores a plus-one's dietary data from the organiser only when the
 * version sent is one of the two, and stamps the one it was sent.
 *
 * Changing `text` means changing `version` in the same commit (the test beside
 * this file pins the two together). `wiki/compliance/data-map.md` names the
 * current version on the consent-record row and moves with it.
 */
export const ORGANISER_PLUS_ONE_DIETARY_ATTESTATION = {
  /**
   * Stamped into `rsvps.dietary_consent_version` on an organiser-recorded
   * plus-one's reply. Its stem (`organiser-plus-one`) differs from every other
   * copy's, so the stored value alone says which words it names.
   */
  version: "organiser-plus-one-2026-10-01",
  /** The sentence beside the box. */
  text: "I confirm the plus-one consented to their dietary requirements being stored and shared with the caterers for this wedding.",
} as const;

/**
 * Who made a consent record: the guest about themself, the household about its
 * plus-one, or an organiser recording a phone or paper reply. The values of
 * `rsvps.consent_source`.
 */
export type ConsentSource = "guest" | "inviter_attested" | "organiser_attested";

/**
 * The RSVP consent copies: each widens its dietary copy above to cover meal
 * choices and the answers to the couple's questions, so one tick covers
 * everything a reply holds. A reply's answers are stored only under one of
 * these versions ({@link consentCoversAnswers}). The invite shows the guest's
 * and the household's, the organiser portal the organiser's two. The
 * dietary-only versions above stay accepted for dietary data alone, from a page
 * loaded before these words.
 *
 * Changing a copy's `text` means changing its `version` in the same commit (the
 * test beside this file pins each pair), and `wiki/compliance/data-map.md` with
 * them. The seed's guest replies name the guest's version: move it in
 * `cire/db/seed/data/rsvps.ts` and the generated `cire/db/seed/dev-seed.sql` too.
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
 * version stored must be the RSVP copy its writer ticks for that person. A
 * dietary-only version never does, since those words named no answers.
 */
export function consentCoversAnswers(
  version: string | null,
  source: ConsentSource,
  isPlusOne: boolean,
): boolean {
  return version === rsvpConsentVersionFor(source, isPlusOne);
}
