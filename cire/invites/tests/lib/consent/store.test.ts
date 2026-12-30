import { epochMilliseconds } from "@shared/temporal/now";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CONSENT_COOKIE_NAME,
  PREFIXED_CONSENT_COOKIE_NAME,
  writeConsentToDocument,
} from "../../../src/lib/consent/cookie";
import {
  allGrants,
  defaultGrants,
  encodeConsentRecord,
  makeConsentRecord,
} from "../../../src/lib/consent/record";
import {
  acceptAllConsent,
  consentRecord,
  hydrateConsent,
  isCategoryGranted,
  needsConsentDecision,
  noteGatedContentLoaded,
  refreshConsentFromDocument,
  rejectAllConsent,
  saveConsent,
  setReloadPageForTest,
  withdrawCategory,
} from "../../../src/lib/consent/store";
import { resetConsentForTest, seedConsentForTest } from "../../test-support/consent";
import { onSecureOriginWithJar } from "../../test-support/secure-origin";

describe("saveConsent — the moment of the decision", () => {
  it("stamps the record with the time it is saved", () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: 1_785_319_205_000 });
    try {
      resetConsentForTest();
      saveConsent(defaultGrants());
      expect(consentRecord()?.decidedAt).toBe("2026-07-29T10:00:05.000Z");
    } finally {
      vi.useRealTimers();
      resetConsentForTest();
    }
  });
});

describe("saveConsent — reload on granted → revoked", () => {
  const reload = vi.fn();

  beforeEach(() => {
    resetConsentForTest();
    reload.mockClear();
  });

  afterEach(() => {
    resetConsentForTest();
  });

  it("reloads when the Pinterest switch goes from granted to revoked, after the board ran", () => {
    seedConsentForTest({ pinterest: true });
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "pinterest");
    setReloadPageForTest(reload);

    saveConsent({ ...defaultGrants(), pinterest: false });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload on a FIRST-EVER refusal, though the visit count has run", () => {
    resetConsentForTest();
    hydrateConsent();
    noteGatedContentLoaded("visits", "cloudflare-web-analytics");
    setReloadPageForTest(reload);

    rejectAllConsent();

    expect(reload).not.toHaveBeenCalled();
  });

  it("does NOT reload when no gated content ever rendered this visit", () => {
    resetConsentForTest();
    hydrateConsent();
    setReloadPageForTest(reload);

    rejectAllConsent();

    expect(reload).not.toHaveBeenCalled();
  });

  it("does NOT reload when the switch that ran is not the one revoked", () => {
    seedConsentForTest({ pinterest: true, maps: true });
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "pinterest");
    setReloadPageForTest(reload);

    saveConsent({ ...defaultGrants(), pinterest: true, maps: false });

    expect(reload).not.toHaveBeenCalled();
  });

  it("does NOT reload when only an iframe vendor (the map) rendered", () => {
    seedConsentForTest({ maps: true });
    hydrateConsent();
    noteGatedContentLoaded("maps", "google-maps");
    setReloadPageForTest(reload);

    saveConsent({ ...defaultGrants(), maps: false });

    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads when the map AND the Pinterest board rendered and both are revoked", () => {
    seedConsentForTest({ pinterest: true, maps: true });
    hydrateConsent();
    noteGatedContentLoaded("maps", "google-maps");
    noteGatedContentLoaded("pinterest", "pinterest");
    setReloadPageForTest(reload);

    saveConsent(defaultGrants());

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads on the gate's own category, even where the registry files the vendor elsewhere", () => {
    seedConsentForTest({ pinterest: true, maps: true });
    hydrateConsent();
    noteGatedContentLoaded("maps", "pinterest");
    setReloadPageForTest(reload);

    saveConsent({ ...defaultGrants(), pinterest: true, maps: false });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does NOT reload for a vendor id the registry does not know", () => {
    seedConsentForTest({ pinterest: true });
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "not-in-the-registry");
    setReloadPageForTest(reload);

    saveConsent({ ...defaultGrants(), pinterest: false });

    expect(reload).not.toHaveBeenCalled();
  });

  it("does NOT reload for an `always` vendor, even under a revoked category", () => {
    seedConsentForTest({ pinterest: true });
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "turnstile");
    setReloadPageForTest(reload);

    saveConsent({ ...defaultGrants(), pinterest: false });

    expect(reload).not.toHaveBeenCalled();
  });

  it("does NOT reload on revoked → granted", () => {
    seedConsentForTest({ pinterest: false });
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "pinterest");
    setReloadPageForTest(reload);

    saveConsent({ ...defaultGrants(), pinterest: true });

    expect(reload).not.toHaveBeenCalled();
  });

  it("does NOT reload on a no-op save", () => {
    seedConsentForTest({ pinterest: true });
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "pinterest");
    setReloadPageForTest(reload);

    saveConsent({ ...defaultGrants(), pinterest: true });

    expect(reload).not.toHaveBeenCalled();
  });

  it("does NOT reload on a first-time grant (off → on, nothing was ever running)", () => {
    resetConsentForTest();
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "pinterest");
    setReloadPageForTest(reload);

    acceptAllConsent();

    expect(reload).not.toHaveBeenCalled();
  });

  it("does NOT reload when the cookie write's read-back fails, even on a real revoke", () => {
    seedConsentForTest({ pinterest: true });
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "pinterest");
    setReloadPageForTest(reload);

    const originalCookieDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => `${CONSENT_COOKIE_NAME}=stale`,
      set: () => {},
    });

    try {
      saveConsent({ ...defaultGrants(), pinterest: false });
    } finally {
      if (originalCookieDescriptor) {
        Object.defineProperty(document, "cookie", originalCookieDescriptor);
      }
    }

    expect(reload).not.toHaveBeenCalled();
  });

  it("round-trips through allGrants() without reloading (accept-all is never a revoke)", () => {
    seedConsentForTest({ pinterest: false });
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "pinterest");
    setReloadPageForTest(reload);

    saveConsent(allGrants());

    expect(reload).not.toHaveBeenCalled();
  });
});

describe("withdrawCategory", () => {
  const reload = vi.fn();

  beforeEach(() => {
    resetConsentForTest();
    reload.mockClear();
  });

  afterEach(resetConsentForTest);

  it("switches off the one category, leaves the others as they were, and records it (F20)", () => {
    seedConsentForTest({ pinterest: true, maps: true });
    hydrateConsent();

    withdrawCategory("pinterest");

    expect(isCategoryGranted("pinterest")).toBe(false);
    expect(isCategoryGranted("maps")).toBe(true);
    expect(consentRecord()?.grants).toMatchObject({ pinterest: false, maps: true });
    expect(needsConsentDecision()).toBe(false);
  });

  it("reloads, as any withdrawal does, once the board's script has run (F22)", () => {
    seedConsentForTest({ pinterest: true });
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "pinterest");
    setReloadPageForTest(reload);

    withdrawCategory("pinterest");

    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("refreshConsentFromDocument", () => {
  beforeEach(resetConsentForTest);
  afterEach(resetConsentForTest);

  it("picks up a decision written since the store was hydrated", () => {
    hydrateConsent();
    expect(needsConsentDecision()).toBe(true);

    writeConsentToDocument(makeConsentRecord(defaultGrants(), epochMilliseconds()));
    refreshConsentFromDocument();

    expect(needsConsentDecision()).toBe(false);
    expect(consentRecord()?.grants.pinterest).toBe(false);
  });

  it("reloads when the restored page learns of a withdrawal after the Pinterest board ran", () => {
    const reload = vi.fn();
    seedConsentForTest({ pinterest: true });
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "pinterest");
    setReloadPageForTest(reload);

    writeConsentToDocument(makeConsentRecord(defaultGrants(), epochMilliseconds()));
    refreshConsentFromDocument();

    expect(isCategoryGranted("pinterest")).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload for a withdrawal when only the map ran, which its frame took with it", () => {
    const reload = vi.fn();
    seedConsentForTest({ maps: true });
    hydrateConsent();
    noteGatedContentLoaded("maps", "google-maps");
    setReloadPageForTest(reload);

    writeConsentToDocument(makeConsentRecord(defaultGrants(), epochMilliseconds()));
    refreshConsentFromDocument();

    expect(isCategoryGranted("maps")).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("asks again when the stored decision has gone", () => {
    seedConsentForTest({ pinterest: false });
    hydrateConsent();
    expect(needsConsentDecision()).toBe(false);

    resetConsentCookieOnly();
    refreshConsentFromDocument();

    expect(needsConsentDecision()).toBe(true);
  });

  it("reloads when the stored decision has gone after the Pinterest board ran", () => {
    const reload = vi.fn();
    seedConsentForTest({ pinterest: true, visits: true });
    hydrateConsent();
    noteGatedContentLoaded("pinterest", "pinterest");
    setReloadPageForTest(reload);

    resetConsentCookieOnly();
    refreshConsentFromDocument();

    expect(isCategoryGranted("pinterest")).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does nothing before the first hydration, which still holds the floor", () => {
    writeConsentToDocument(makeConsentRecord(allGrants(), epochMilliseconds()));
    refreshConsentFromDocument();

    expect(consentRecord()).toBeNull();
    expect(needsConsentDecision()).toBe(false);
  });
});

function resetConsentCookieOnly(): void {
  document.cookie = `${CONSENT_COOKIE_NAME}=; Path=/; Max-Age=0`;
  document.cookie = `${PREFIXED_CONSENT_COOKIE_NAME}=; Path=/; Max-Age=0; Secure`;
}

describe("hydrateConsent on a secure origin", () => {
  beforeEach(resetConsentForTest);
  afterEach(resetConsentForTest);

  it("ignores a planted bare cookie, so the guest is still asked", () => {
    const planted = encodeConsentRecord(makeConsentRecord(allGrants(), epochMilliseconds()));
    onSecureOriginWithJar(`${CONSENT_COOKIE_NAME}=${planted}`, (jar) => {
      hydrateConsent();

      expect(needsConsentDecision()).toBe(true);
      expect(jar()).toBe(`${CONSENT_COOKIE_NAME}=${planted}`);
    });
  });

  it("reads the guest's own __Host- cookie", () => {
    const own = encodeConsentRecord(makeConsentRecord(defaultGrants(), epochMilliseconds()));
    onSecureOriginWithJar(`${PREFIXED_CONSENT_COOKIE_NAME}=${own}`, () => {
      hydrateConsent();

      expect(needsConsentDecision()).toBe(false);
      expect(isCategoryGranted("pinterest")).toBe(false);
    });
  });
});
