import { describe, expect, it } from "bun:test";

import {
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
  PLUS_ONE_DIETARY_ATTESTATION,
} from "../src/index";

const stem = (version: string): string => version.replace(/-\d{4}-\d{2}-\d{2}$/, "");

describe("PLUS_ONE_DIETARY_ATTESTATION", () => {
  it("pins the wording to its version", () => {
    expect(PLUS_ONE_DIETARY_ATTESTATION.version).toBe("inviter-2026-09-27");
    expect(PLUS_ONE_DIETARY_ATTESTATION.text("Sam")).toBe(
      "I confirm that Sam agreed to their dietary requirements above being stored and shared with the caterers for this wedding.",
    );
  });

  it("can never be mistaken for a date-only consent version", () => {
    expect(PLUS_ONE_DIETARY_ATTESTATION.version).not.toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("ORGANISER_DIETARY_ATTESTATION", () => {
  it("pins the wording to its version", () => {
    expect(ORGANISER_DIETARY_ATTESTATION.version).toBe("organiser-2026-10-01");
    expect(ORGANISER_DIETARY_ATTESTATION.text).toBe(
      "I confirm the guest consented to their dietary requirements being stored and shared with the caterers for this wedding.",
    );
  });

  it("can never be mistaken for another copy's version", () => {
    expect(ORGANISER_DIETARY_ATTESTATION.version).not.toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ORGANISER_DIETARY_ATTESTATION.version.split("-")[0]).not.toBe(
      PLUS_ONE_DIETARY_ATTESTATION.version.split("-")[0],
    );
  });
});

describe("ORGANISER_PLUS_ONE_DIETARY_ATTESTATION", () => {
  it("pins the wording to its version", () => {
    expect(ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version).toBe("organiser-plus-one-2026-10-01");
    expect(ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.text).toBe(
      "I confirm the plus-one consented to their dietary requirements being stored and shared with the caterers for this wedding.",
    );
  });

  it("speaks of the plus-one, not the guest", () => {
    expect(ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.text).toContain("the plus-one");
    expect(ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.text).not.toContain("the guest");
  });
});

describe("attestation versions", () => {
  it("each names one copy", () => {
    const versions = [
      PLUS_ONE_DIETARY_ATTESTATION.version,
      ORGANISER_DIETARY_ATTESTATION.version,
      ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
    ];
    for (const version of versions) {
      expect(version).not.toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(stem(version)).not.toBe(version);
    }
    expect(new Set(versions.map(stem)).size).toBe(versions.length);
  });
});
