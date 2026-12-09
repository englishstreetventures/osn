import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe("pages/index.astro (bare-domain redirect)", () => {
  const source = readFileSync(join(import.meta.dirname, "../../src/pages/index.astro"), "utf8");
  const code = source.replaceAll(/^\s*\/\/.*$/gm, "");

  it("redirects to MARKETING_URL with a 302", () => {
    expect(code).toContain("Astro.redirect(MARKETING_URL, 302)");
  });

  it("never hardcodes the destination, so the resolver's fallback always applies", () => {
    expect(code).not.toContain("cireweddings.com");
  });

  it("is not a permanent redirect", () => {
    expect(code).not.toContain("301");
  });

  it("reads nothing from the request, so no query string can be forwarded", () => {
    expect(code).not.toContain("Astro.url");
    expect(code).not.toContain("Astro.request");
    expect(code).not.toContain("search");
  });
});
