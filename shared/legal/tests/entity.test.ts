import { describe, expect, it } from "vitest";

import {
  draftPending,
  IDENTITY_FIELD_NAMES,
  identityPending,
  isPlaceholder,
  LEGAL_DETAILS_PENDING,
  LEGAL_ENTITY,
} from "../src/index";

describe("isPlaceholder", () => {
  it("recognises an unfilled token", () => {
    expect(isPlaceholder("{{LEGAL_ENTITY}}")).toBe(true);
  });

  it("does not fire on ordinary copy that merely contains braces", () => {
    expect(isPlaceholder("Example Pty Ltd {trading as Example}")).toBe(false);
    expect(isPlaceholder("Example Pty Ltd")).toBe(false);
  });
});

describe("IDENTITY_FIELD_NAMES", () => {
  it("names the operator and both mailboxes", () => {
    expect(new Set(IDENTITY_FIELD_NAMES)).toEqual(
      new Set(["name", "privacyEmail", "supportEmail"]),
    );
    expect(IDENTITY_FIELD_NAMES).toHaveLength(3);
  });
});

describe("identityPending", () => {
  it.each(IDENTITY_FIELD_NAMES)("is true while %s alone is a placeholder", (field) => {
    expect(identityPending({ ...LEGAL_ENTITY, [field]: "{{UNFILLED}}" })).toBe(true);
  });

  it("is false for a record whose identity fields are all filled", () => {
    expect(identityPending(LEGAL_ENTITY)).toBe(false);
  });
});

describe("LEGAL_DETAILS_PENDING", () => {
  it("is false once every identity field is filled", () => {
    expect(IDENTITY_FIELD_NAMES.filter((field) => isPlaceholder(LEGAL_ENTITY[field]))).toEqual([]);
    expect(LEGAL_DETAILS_PENDING).toBe(false);
  });

  it("is the identity check of the published record", () => {
    expect(LEGAL_DETAILS_PENDING).toBe(identityPending(LEGAL_ENTITY));
  });
});

describe("LEGAL_ENTITY", () => {
  it("names New South Wales as the governing law", () => {
    expect(LEGAL_ENTITY.governingLaw).toBe("New South Wales, Australia");
  });

  it("keeps privacy requests and everything else in separate mailboxes", () => {
    expect(LEGAL_ENTITY.privacyEmail).toMatch(/^privacy@/);
    expect(LEGAL_ENTITY.supportEmail).toMatch(/^hello@/);
  });

  it("holds the operator's published details and nothing else", () => {
    expect(new Set(Object.keys(LEGAL_ENTITY))).toEqual(
      new Set(["name", "privacyEmail", "supportEmail", "regulator", "governingLaw"]),
    );
  });
});

describe("draftPending", () => {
  it("passes a page whose extra fields are all answered", () => {
    expect(draftPending(LEGAL_ENTITY.governingLaw)).toBe(LEGAL_DETAILS_PENDING);
  });

  it("keeps flagging an unfilled extra once the identity is complete", () => {
    expect(draftPending("Example Pty Ltd", "{{EXTRA_FIELD}}")).toBe(true);
  });

  it("covers the identity half even when handed nothing", () => {
    expect(draftPending()).toBe(LEGAL_DETAILS_PENDING);
  });
});
