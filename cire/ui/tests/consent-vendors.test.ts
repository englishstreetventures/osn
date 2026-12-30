import { describe, expect, it } from "vitest";

import { CATEGORY_LIST, CONSENT_CATEGORIES, isConsentCategory } from "../src/consent-categories";
import {
  CONSENT_VENDORS,
  gatedVendorsInCategory,
  vendorById,
  vendorsInCategory,
} from "../src/consent-vendors";

describe("vendor registry shape", () => {
  it("gives every vendor a known category", () => {
    for (const vendor of CONSENT_VENDORS) {
      expect(isConsentCategory(vendor.category)).toBe(true);
    }
  });

  it("uses unique ids", () => {
    const ids = CONSENT_VENDORS.map((vendor) => vendor.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("records which gated vendors run code in the page itself", () => {
    const runsInPage = Object.fromEntries(
      CONSENT_VENDORS.filter((vendor) => vendor.enforcement === "gated").map((vendor) => [
        vendor.id,
        vendor.runsInPage,
      ]),
    );
    expect(runsInPage).toEqual({
      "cloudflare-web-analytics": true,
      "google-maps": false,
      pinterest: true,
    });
  });

  it("never marks a `necessary` vendor as gated", () => {
    for (const vendor of vendorsInCategory("necessary")) {
      expect(vendor.enforcement).toBe("always");
    }
  });

  it("gives every third party a privacy policy link and a named transfer destination", () => {
    for (const vendor of CONSENT_VENDORS.filter((v) => v.origins.length > 0)) {
      expect(vendor.privacyUrl, `${vendor.name} has no privacy URL`).toBeTruthy();
      expect(vendor.transfer, `${vendor.name} has no transfer destination`).toBeTruthy();
    }
  });

  it("only ever puts an https URL in the privacy-policy link", () => {
    for (const vendor of CONSENT_VENDORS) {
      if (vendor.privacyUrl === null) continue;
      expect(
        vendor.privacyUrl.startsWith("https://"),
        `${vendor.name}: privacyUrl must be https, got ${vendor.privacyUrl}`,
      ).toBe(true);
    }
  });

  it("declares no origins for first-party-only entries", () => {
    expect(vendorById("cire-session")!.origins).toEqual([]);
    expect(vendorById("consent-record")!.origins).toEqual([]);
  });
});

describe("what applies before a guest decides", () => {
  it("is the visit count and nothing else that a guest can switch off", () => {
    expect(
      CATEGORY_LIST.filter((category) => category.defaultGranted && !category.required).map(
        (category) => category.id,
      ),
    ).toEqual(["visits"]);
  });
});

describe("category partitioning", () => {
  it("gives each consent switch exactly its own vendor", () => {
    expect(gatedVendorsInCategory("pinterest").map((vendor) => vendor.id)).toEqual(["pinterest"]);
    expect(gatedVendorsInCategory("maps").map((vendor) => vendor.id)).toEqual(["google-maps"]);
    expect(gatedVendorsInCategory("visits").map((vendor) => vendor.id)).toEqual([
      "cloudflare-web-analytics",
    ]);
  });

  it("gates every vendor that is not strictly necessary", () => {
    for (const category of CONSENT_CATEGORIES) {
      if (category === "necessary") continue;
      expect(vendorsInCategory(category).every((vendor) => vendor.enforcement === "gated")).toBe(
        true,
      );
    }
  });

  it("defines no advertising, marketing or preferences category, and reuses no id a stored cookie may still carry", () => {
    for (const absent of ["marketing", "analytics", "functional", "embeds"]) {
      expect(CONSENT_CATEGORIES as readonly string[]).not.toContain(absent);
    }
    expect(CONSENT_VENDORS.every((vendor) => (vendor.category as string) !== "marketing")).toBe(
      true,
    );
  });
});
