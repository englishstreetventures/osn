import { describe, expect, it } from "vitest";

import {
  claimConsentDialogHost,
  consentHydrated,
  consentPreferencesOpen,
} from "../../../src/lib/consent/store";

describe("the consent store, as a page loads", () => {
  it("has read no consent before the page hydrates it, and keeps its preferences shut", () => {
    expect([consentHydrated(), consentPreferencesOpen()]).toEqual([false, false]);
  });
});

describe("claimConsentDialogHost, in the Worker", () => {
  it("lets no server render own the preferences dialog", () => {
    const first = claimConsentDialogHost();
    const second = claimConsentDialogHost();
    expect([first.owns(), second.owns()]).toEqual([false, false]);
    first.release();
    second.release();
  });
});
