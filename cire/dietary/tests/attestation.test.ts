import { describe, expect, it } from "bun:test";

import {
  consentCoversAnswers,
  GUEST_RSVP_CONSENT,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
  PLUS_ONE_RSVP_ATTESTATION,
  rsvpConsentVersionFor,
} from "../src/index";

const stem = (version: string): string => version.replace(/-\d{4}-\d{2}-\d{2}$/, "");

const OLD_VERSIONS = [
  "2026-06-17",
  "2026-09-17",
  "inviter-2026-09-27",
  "organiser-2026-10-01",
  "organiser-plus-one-2026-10-01",
];

describe("the RSVP consent copies", () => {
  it("pin each wording to its version", () => {
    expect(GUEST_RSVP_CONSENT.version).toBe("2026-12-15");
    expect(GUEST_RSVP_CONSENT.text("Ada and Bo")).toBe(
      "I agree to any dietary requirements, meal choices and answers above — for Ada and Bo — being stored for this wedding and shared with the couple, their caterers and the venue.",
    );
    expect(PLUS_ONE_RSVP_ATTESTATION.version).toBe("inviter-2026-12-15");
    expect(PLUS_ONE_RSVP_ATTESTATION.text("Sam")).toBe(
      "I confirm that Sam agreed to any dietary requirements, meal choices and answers above being stored for this wedding and shared with the couple, their caterers and the venue.",
    );
    expect(PLUS_ONE_RSVP_ATTESTATION.added("Sam")).toBe("I confirm that Sam agreed to this too.");
    expect(ORGANISER_RSVP_ATTESTATION.version).toBe("organiser-2026-12-15");
    expect(ORGANISER_RSVP_ATTESTATION.text).toBe(
      "I confirm the guest consented to any dietary requirements, meal choices and answers to the couple's questions being stored for this wedding and shared with the couple, their caterers and the venue.",
    );
    expect(ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version).toBe("organiser-plus-one-2026-12-15");
    expect(ORGANISER_PLUS_ONE_RSVP_ATTESTATION.text).toBe(
      "I confirm the plus-one consented to any dietary requirements, meal choices and answers to the couple's questions being stored for this wedding and shared with the couple, their caterers and the venue.",
    );
  });
});

describe("rsvpConsentVersionFor", () => {
  it("names the RSVP copy each writer ticks, for the person it speaks of", () => {
    expect(rsvpConsentVersionFor("guest", false)).toBe(GUEST_RSVP_CONSENT.version);
    expect(rsvpConsentVersionFor("inviter_attested", true)).toBe(PLUS_ONE_RSVP_ATTESTATION.version);
    expect(rsvpConsentVersionFor("organiser_attested", false)).toBe(
      ORGANISER_RSVP_ATTESTATION.version,
    );
    expect(rsvpConsentVersionFor("organiser_attested", true)).toBe(
      ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
    );
  });
});

describe("consentCoversAnswers", () => {
  it("accepts the RSVP copy its writer ticks", () => {
    expect(consentCoversAnswers(GUEST_RSVP_CONSENT.version, "guest", false)).toBe(true);
    expect(consentCoversAnswers(PLUS_ONE_RSVP_ATTESTATION.version, "inviter_attested", true)).toBe(
      true,
    );
    expect(
      consentCoversAnswers(ORGANISER_RSVP_ATTESTATION.version, "organiser_attested", false),
    ).toBe(true);
    expect(
      consentCoversAnswers(ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version, "organiser_attested", true),
    ).toBe(true);
  });

  it("refuses every old version, which never named answers", () => {
    for (const version of OLD_VERSIONS) {
      for (const source of ["guest", "inviter_attested", "organiser_attested"] as const) {
        for (const isPlusOne of [false, true]) {
          expect(consentCoversAnswers(version, source, isPlusOne)).toBe(false);
        }
      }
    }
  });

  it("refuses another writer's copy, or the copy for the other person", () => {
    expect(consentCoversAnswers(GUEST_RSVP_CONSENT.version, "organiser_attested", false)).toBe(
      false,
    );
    expect(consentCoversAnswers(PLUS_ONE_RSVP_ATTESTATION.version, "guest", false)).toBe(false);
    expect(
      consentCoversAnswers(ORGANISER_RSVP_ATTESTATION.version, "organiser_attested", true),
    ).toBe(false);
    expect(
      consentCoversAnswers(
        ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
        "organiser_attested",
        false,
      ),
    ).toBe(false);
  });

  it("refuses no consent at all", () => {
    expect(consentCoversAnswers(null, "guest", false)).toBe(false);
    expect(consentCoversAnswers("", "guest", false)).toBe(false);
  });
});

describe("consent versions", () => {
  const attestations = [
    PLUS_ONE_RSVP_ATTESTATION.version,
    ORGANISER_RSVP_ATTESTATION.version,
    ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
  ];

  it("each names one copy, and never one a stored reply already names", () => {
    const all = [...OLD_VERSIONS, GUEST_RSVP_CONSENT.version, ...attestations];
    expect(new Set(all).size).toBe(all.length);
  });

  it("date a guest's own consent bare, and prefix every attestation with its writer", () => {
    expect(GUEST_RSVP_CONSENT.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(attestations.map(stem)).toEqual(["inviter", "organiser", "organiser-plus-one"]);
  });
});
