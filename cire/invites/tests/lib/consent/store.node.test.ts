import { describe, expect, it } from "vitest";

import { consentHydrated, consentPreferencesOpen } from "../../../src/lib/consent/store";

describe("the consent store, as a page loads", () => {
  it("has read no consent before the page hydrates it, and keeps its preferences shut", () => {
    expect([consentHydrated(), consentPreferencesOpen()]).toEqual([false, false]);
  });
});
