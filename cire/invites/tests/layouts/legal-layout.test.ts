import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(join(import.meta.dirname, "../../src", path), "utf8");

describe("LegalPage.astro", () => {
  it("keeps the consent banner after the footer, so the prompt never stands over the legal pages", () => {
    expect(source("layouts/LegalPage.astro")).toContain(
      '<ConsentBanner slot="after" client:idle prompt="banner" />',
    );
  });

  it("ends on the guest footer", () => {
    expect(source("layouts/LegalPage.astro")).toContain('<GuestFooter slot="footer"');
  });
});

describe("GuestFooter.astro", () => {
  it("puts the privacy-choices control in the footer's legal row, styled as its peers", () => {
    const footer = source("components/GuestFooter.astro");
    const control = /<ConsentPreferencesLink slot="consent"[^>]*\/>/.exec(footer)?.[0];
    expect(control).toBeDefined();
    expect(control).toContain('class="consent-link"');
  });
});

describe.each([
  "frames/classic/Document.astro",
  "frames/gala/Document.astro",
  "frames/atelier/Document.astro",
  "components/gift-registry/GiftRegistryDocument.astro",
  "components/NotFoundDocument.astro",
])("%s", (path) => {
  it("asks in a dialog, leaving nothing over the page once answered", () => {
    const banner = /<ConsentBanner client:idle[^>]*\/>/.exec(source(path))?.[0];
    expect(banner).toBeDefined();
    expect(banner).not.toContain("prompt");
  });

  it("ends on the guest footer", () => {
    expect(source(path)).toContain("<GuestFooter");
  });
});
