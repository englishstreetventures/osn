import { describe, expect, it } from "bun:test";

import {
  GUEST_RSVP_CONSENT_VERSION as SEED_GUEST_RSVP_CONSENT_VERSION,
  ORGANISER_RSVP_ATTESTATION_VERSION as SEED_ORGANISER_RSVP_ATTESTATION_VERSION,
} from "@cire/db/seed";
import { DIETARY_PRESETS, GUEST_RSVP_CONSENT, ORGANISER_RSVP_ATTESTATION } from "@cire/dietary";
import { Schema } from "effect";

import { BulkRsvpBody, OrganiserRsvpBody, RsvpBody } from "../../src/schemas/rsvp";

const dec = <A>(s: Schema.Codec<A>, v: unknown) => Schema.decodeUnknownResult(s)(v);

const base = {
  guestId: "b0000000-0000-4000-8000-000000000001",
  eventId: "9f7a2c14-1b3d-4e5f-8a01-000000000003",
  status: "attending",
  dietaryConsent: true,
} as const;

describe("dietary presets in the RSVP bodies", () => {
  it("accepts every key in the vocabulary", () => {
    expect(dec(RsvpBody, { ...base, dietaryPresets: [...DIETARY_PRESETS] })._tag).toBe("Success");
  });

  it("rejects a key outside the vocabulary", () => {
    expect(dec(RsvpBody, { ...base, dietaryPresets: ["vegetarian", "gluten_free"] })._tag).toBe(
      "Failure",
    );
    expect(dec(RsvpBody, { ...base, dietaryPresets: ["Vegetarian"] })._tag).toBe("Failure");
    expect(dec(RsvpBody, { ...base, dietaryPresets: [""] })._tag).toBe("Failure");
  });

  it("admits a repeated key, because the server canonicalises rather than rejects", () => {
    expect(dec(RsvpBody, { ...base, dietaryPresets: ["nuts", "nuts", "nuts"] })._tag).toBe(
      "Success",
    );
  });

  it("caps the array at the size of the vocabulary", () => {
    const atCap = [...DIETARY_PRESETS];
    expect(atCap).toHaveLength(16);
    expect(dec(RsvpBody, { ...base, dietaryPresets: atCap })._tag).toBe("Success");
    expect(dec(RsvpBody, { ...base, dietaryPresets: [...atCap, "nuts"] })._tag).toBe("Failure");
  });

  it("defaults to an empty selection when the field is absent", () => {
    const result = dec(RsvpBody, base);
    expect(result._tag).toBe("Success");
    if (result._tag === "Success") expect(result.success.dietaryPresets).toEqual([]);
  });

  it("applies the same union and cap on the bulk body", () => {
    expect(dec(BulkRsvpBody, { rsvps: [{ ...base, dietaryPresets: ["halal"] }] })._tag).toBe(
      "Success",
    );
    expect(dec(BulkRsvpBody, { rsvps: [{ ...base, dietaryPresets: ["not_a_preset"] }] })._tag).toBe(
      "Failure",
    );
    expect(
      dec(BulkRsvpBody, { rsvps: [{ ...base, dietaryPresets: [...DIETARY_PRESETS, "nuts"] }] })
        ._tag,
    ).toBe("Failure");
  });

  it("applies the same union and cap on the organiser body", () => {
    const organiser = { status: "attending", dietaryConsent: true } as const;
    expect(dec(OrganiserRsvpBody, { ...organiser, dietaryPresets: ["kosher"] })._tag).toBe(
      "Success",
    );
    expect(dec(OrganiserRsvpBody, { ...organiser, dietaryPresets: ["kosher!"] })._tag).toBe(
      "Failure",
    );
    expect(
      dec(OrganiserRsvpBody, { ...organiser, dietaryPresets: [...DIETARY_PRESETS, "nuts"] })._tag,
    ).toBe("Failure");
  });

  it("leaves the organiser body's dietary fields absent when the body omits them", () => {
    const statusOnly = dec(OrganiserRsvpBody, { status: "maybe" });
    expect(statusOnly).toMatchObject({
      _tag: "Success",
      success: { status: "maybe", dietaryConsent: false },
    });
    if (statusOnly._tag !== "Success") throw new Error("unreachable");
    expect("dietary" in statusOnly.success).toBe(false);
    expect("dietaryPresets" in statusOnly.success).toBe(false);

    const presetsOnly = dec(OrganiserRsvpBody, { status: "maybe", dietaryPresets: [] });
    if (presetsOnly._tag !== "Success") throw new Error("expected success");
    expect(presetsOnly.success.dietaryPresets).toEqual([]);
    expect("dietary" in presetsOnly.success).toBe(false);
  });
});

describe("OrganiserRsvpBody.dietaryAttestation", () => {
  const organiser = { status: "attending" } as const;
  it("defaults to an empty string, so a status-only reply needs none", () => {
    const r = dec(OrganiserRsvpBody, organiser);
    expect(r._tag).toBe("Success");
    if (r._tag === "Success") expect(r.success.dietaryAttestation).toBe("");
  });
  it("accepts 64 characters and refuses 65", () => {
    expect(dec(OrganiserRsvpBody, { ...organiser, dietaryAttestation: "x".repeat(64) })._tag).toBe(
      "Success",
    );
    expect(dec(OrganiserRsvpBody, { ...organiser, dietaryAttestation: "x".repeat(65) })._tag).toBe(
      "Failure",
    );
  });
});

describe("RSVP body caps", () => {
  it("accepts a bulk save of 200 replies and refuses 201", () => {
    const rsvps = (count: number) => ({ rsvps: Array.from({ length: count }, () => base) });
    expect(dec(BulkRsvpBody, rsvps(200))._tag).toBe("Success");
    expect(dec(BulkRsvpBody, rsvps(201))._tag).toBe("Failure");
  });

  it("accepts 500 characters of organiser dietary text and refuses 501", () => {
    const organiser = (length: number) => ({ status: "attending", dietary: "x".repeat(length) });
    expect(dec(OrganiserRsvpBody, organiser(500))._tag).toBe("Success");
    expect(dec(OrganiserRsvpBody, organiser(501))._tag).toBe("Failure");
  });
});

describe("seeded consent versions", () => {
  it("match the versions a reply made today holds", () => {
    expect(SEED_GUEST_RSVP_CONSENT_VERSION).toBe(GUEST_RSVP_CONSENT.version);
    expect(SEED_ORGANISER_RSVP_ATTESTATION_VERSION).toBe(ORGANISER_RSVP_ATTESTATION.version);
  });
});
