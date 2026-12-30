import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, it } from "vitest";

import {
  allGrants,
  CONSENT_POLICY_VERSION,
  CONSENT_RECORD_VERSION,
  decodeConsentRecord,
  defaultGrants,
  encodeConsentRecord,
  isGranted,
  makeConsentRecord,
  normaliseGrants,
  preDecisionGrants,
} from "../../../src/lib/consent/record";

const NOW = isoToEpochMilliseconds("2026-07-29T10:00:00.000Z");

describe("defaultGrants — the floor", () => {
  it("switches every consent switch OFF and the required category ON", () => {
    expect(defaultGrants()).toEqual({
      necessary: true,
      pinterest: false,
      maps: false,
      visits: false,
    });
  });
});

describe("preDecisionGrants — what applies before the guest decides", () => {
  it("keeps both embeds OFF for an undecided guest, and counts visits", () => {
    expect(preDecisionGrants()).toEqual({
      necessary: true,
      pinterest: false,
      maps: false,
      visits: true,
    });
  });

  it("is less than accept-all", () => {
    expect(preDecisionGrants()).not.toEqual(allGrants());
  });
});

describe("normaliseGrants", () => {
  it("forces required categories on regardless of the input", () => {
    expect(normaliseGrants({ necessary: false, pinterest: true }).necessary).toBe(true);
  });

  it("drops unknown keys instead of carrying them into the record", () => {
    const grants = normaliseGrants({ maps: true, marketing: true });
    expect(grants).toEqual({ necessary: true, pinterest: false, maps: true, visits: false });
    expect("marketing" in grants).toBe(false);
  });

  it("ignores the keys of categories the site no longer has", () => {
    const grants = normaliseGrants({ functional: true, analytics: true, embeds: true, maps: true });
    expect(grants).toEqual({ necessary: true, pinterest: false, maps: true, visits: false });
  });

  it("does not pollute Object.prototype from a JSON-parsed __proto__ key", () => {
    const hostile = JSON.parse('{"__proto__": {"polluted": true}, "pinterest": true}') as unknown;
    const grants = normaliseGrants(hostile);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(grants)).toBe(Object.prototype);
    expect(grants.pinterest).toBe(true);
  });

  it("treats any non-`true` value as a refusal", () => {
    const grants = normaliseGrants({ pinterest: "yes", maps: 1 });
    expect(grants.pinterest).toBe(false);
    expect(grants.maps).toBe(false);
  });

  it("fills in missing categories as refused", () => {
    expect(normaliseGrants({}).pinterest).toBe(false);
    expect(normaliseGrants({}).maps).toBe(false);
    expect(normaliseGrants({}).visits).toBe(false);
  });

  it("returns the safe default for non-object input", () => {
    expect(normaliseGrants(null)).toEqual(defaultGrants());
    expect(normaliseGrants("pinterest")).toEqual(defaultGrants());
  });
});

describe("encode/decode round trip", () => {
  it("preserves the grants, the timestamp and both versions", () => {
    const record = makeConsentRecord({ ...defaultGrants(), pinterest: true }, NOW);
    const decoded = decodeConsentRecord(encodeConsentRecord(record));

    expect(decoded).not.toBeNull();
    expect(decoded!.grants.pinterest).toBe(true);
    expect(decoded!.grants.maps).toBe(false);
    expect(decoded!.decidedAt).toBe(epochMillisecondsToIso(NOW));
    expect(decoded!.v).toBe(CONSENT_RECORD_VERSION);
    expect(decoded!.policy).toBe(CONSENT_POLICY_VERSION);
  });

  it("round-trips an accept-all record", () => {
    const decoded = decodeConsentRecord(encodeConsentRecord(makeConsentRecord(allGrants(), NOW)));
    expect(decoded!.grants).toEqual(allGrants());
  });

  it("round-trips a reject-all record as a real decision, not an absence", () => {
    const decoded = decodeConsentRecord(
      encodeConsentRecord(makeConsentRecord(defaultGrants(), NOW)),
    );
    expect(decoded).not.toBeNull();
    expect(decoded!.grants.pinterest).toBe(false);
    expect(decoded!.grants.maps).toBe(false);
  });

  it("loads a current record that still carries keys of removed categories", () => {
    const raw = encodeURIComponent(
      JSON.stringify({
        v: CONSENT_RECORD_VERSION,
        policy: CONSENT_POLICY_VERSION,
        decidedAt: epochMillisecondsToIso(NOW),
        grants: { necessary: true, functional: true, analytics: false, embeds: true, maps: true },
      }),
    );
    const decoded = decodeConsentRecord(raw);
    expect(decoded?.grants).toEqual({
      necessary: true,
      pinterest: false,
      maps: true,
      visits: false,
    });
  });
});

describe("decodeConsentRecord — inputs it must refuse to trust", () => {
  it("returns null for absent input", () => {
    expect(decodeConsentRecord(null)).toBeNull();
    expect(decodeConsentRecord(undefined)).toBeNull();
    expect(decodeConsentRecord("")).toBeNull();
  });

  it("returns null for malformed JSON rather than throwing", () => {
    expect(decodeConsentRecord("not-json")).toBeNull();
    expect(decodeConsentRecord(encodeURIComponent("{ broken"))).toBeNull();
  });

  it("returns null for invalid percent-escapes rather than throwing", () => {
    expect(decodeConsentRecord("%E0%A4%A")).toBeNull();
  });

  it("returns null for a non-object payload", () => {
    expect(decodeConsentRecord(encodeURIComponent(JSON.stringify("granted")))).toBeNull();
    expect(decodeConsentRecord(encodeURIComponent(JSON.stringify(null)))).toBeNull();
  });

  it("returns null when the storage version does not match", () => {
    const stale = encodeURIComponent(
      JSON.stringify({
        v: CONSENT_RECORD_VERSION + 1,
        policy: CONSENT_POLICY_VERSION,
        decidedAt: epochMillisecondsToIso(NOW),
        grants: allGrants(),
      }),
    );
    expect(decodeConsentRecord(stale)).toBeNull();
  });

  it("returns null when the POLICY version does not match, so the guest is re-asked", () => {
    const stale = encodeURIComponent(
      JSON.stringify({
        v: CONSENT_RECORD_VERSION,
        policy: "2020-01-01",
        decidedAt: epochMillisecondsToIso(NOW),
        grants: allGrants(),
      }),
    );
    expect(decodeConsentRecord(stale)).toBeNull();
  });

  it("returns null when the decision timestamp is missing, unparsable, or absurdly long", () => {
    const withTimestamp = (decidedAt: unknown) =>
      encodeURIComponent(
        JSON.stringify({
          v: CONSENT_RECORD_VERSION,
          policy: CONSENT_POLICY_VERSION,
          decidedAt,
          grants: allGrants(),
        }),
      );

    expect(decodeConsentRecord(withTimestamp(undefined))).toBeNull();
    expect(decodeConsentRecord(withTimestamp("not-a-date"))).toBeNull();
    expect(decodeConsentRecord(withTimestamp(""))).toBeNull();
    expect(decodeConsentRecord(withTimestamp(1234567890))).toBeNull();
    expect(
      decodeConsentRecord(withTimestamp("2026-07-29T00:00:00.000Z".padEnd(200, "0"))),
    ).toBeNull();
    expect(decodeConsentRecord(withTimestamp(epochMillisecondsToIso(NOW)))).not.toBeNull();
  });

  it("does not pollute Object.prototype via a tampered cookie", () => {
    const raw = encodeURIComponent(
      '{"v":' +
        CONSENT_RECORD_VERSION +
        ',"policy":"' +
        CONSENT_POLICY_VERSION +
        '","decidedAt":"' +
        epochMillisecondsToIso(NOW) +
        '","grants":{"__proto__":{"polluted":true},"pinterest":true}}',
    );
    const decoded = decodeConsentRecord(raw);

    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(decoded!.grants.pinterest).toBe(true);
  });

  it("sanitises a tampered record instead of honouring it", () => {
    const tampered = encodeURIComponent(
      JSON.stringify({
        v: CONSENT_RECORD_VERSION,
        policy: CONSENT_POLICY_VERSION,
        decidedAt: epochMillisecondsToIso(NOW),
        grants: { necessary: false, pinterest: "yes", marketing: true },
      }),
    );
    const decoded = decodeConsentRecord(tampered)!;
    expect(decoded.grants.necessary).toBe(true);
    expect(decoded.grants.pinterest).toBe(false);
    expect("marketing" in decoded.grants).toBe(false);
  });
});

describe("a record made under the previous disclosure", () => {
  it("is not reused: one switch for all third-party content is not consent to either new switch", () => {
    const raw = encodeURIComponent(
      JSON.stringify({
        v: CONSENT_RECORD_VERSION,
        policy: "2026-07-29",
        decidedAt: epochMillisecondsToIso(NOW),
        grants: { necessary: true, functional: true, embeds: true, analytics: false },
      }),
    );
    expect(decodeConsentRecord(raw)).toBeNull();
  });
});

describe("isGranted", () => {
  it("falls back to the pre-decision defaults for a null record", () => {
    expect(isGranted(null, "pinterest")).toBe(false);
    expect(isGranted(null, "maps")).toBe(false);
    expect(isGranted(null, "necessary")).toBe(true);
    expect(isGranted(null, "visits")).toBe(true);
  });

  it("reads each switch of the stored decision on its own", () => {
    const record = makeConsentRecord({ ...defaultGrants(), maps: true }, NOW);
    expect(isGranted(record, "maps")).toBe(true);
    expect(isGranted(record, "pinterest")).toBe(false);
  });
});
