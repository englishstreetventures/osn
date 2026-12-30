import type { ConsentCategory } from "@cire/ui/consent-categories";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";

import {
  CONSENT_COOKIE_NAME,
  PREFIXED_CONSENT_COOKIE_NAME,
  PREFIXED_VISITS_OFF_COOKIE_NAME,
  VISITS_OFF_COOKIE_NAME,
} from "../../src/lib/consent/cookie";
import {
  type ConsentGrants,
  defaultGrants,
  encodeConsentRecord,
  makeConsentRecord,
} from "../../src/lib/consent/record";
import { resetConsentStoreForTest } from "../../src/lib/consent/store";

/**
 * Delete the consent cookie and the off marker — both names of each,
 * since a browser-tier test running on https may have left the `__Host-` form
 * set by a real `saveConsent` call — and return the store to its pre-hydration
 * state.
 */
export function resetConsentForTest(): void {
  if (typeof document !== "undefined") {
    for (const name of [CONSENT_COOKIE_NAME, VISITS_OFF_COOKIE_NAME]) {
      document.cookie = `${name}=; Path=/; Max-Age=0`;
    }
    for (const name of [PREFIXED_CONSENT_COOKIE_NAME, PREFIXED_VISITS_OFF_COOKIE_NAME]) {
      document.cookie = `${name}=; Path=/; Max-Age=0; Secure`;
    }
  }
  resetConsentStoreForTest();
}

/**
 * Simulate a returning guest who already decided: write a real consent cookie
 * and reset the store so the next mount hydrates from it, exactly as a fresh
 * page load would.
 *
 * It writes the http name, `cire_consent`. An https origin reads only
 * `__Host-cire_consent`, so inside `onSecureOriginWithJar` the seed is ignored
 * and the store stays undecided.
 */
export function seedConsentForTest(granted: Partial<Record<ConsentCategory, boolean>>): void {
  const grants: ConsentGrants = { ...defaultGrants(), ...granted };
  const record = makeConsentRecord(grants, isoToEpochMilliseconds("2026-07-29T00:00:00.000Z"));
  document.cookie = `${CONSENT_COOKIE_NAME}=${encodeConsentRecord(record)}; Path=/`;
  resetConsentStoreForTest();
}
