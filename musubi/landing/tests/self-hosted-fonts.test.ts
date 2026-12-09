import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const pkgRoot = join(import.meta.dirname, "..");
const layoutDir = join(pkgRoot, "src", "layouts");

describe("self-hosted fonts", () => {
  const csp = readFileSync(join(pkgRoot, "public", "_headers"), "utf8")
    .split("\n")
    .find((line) => line.trim().startsWith("Content-Security-Policy:"));

  it("has a Content-Security-Policy to check", () => {
    expect(csp).toBeDefined();
  });

  it("allows fonts from our own origin only", () => {
    expect(csp).toContain("font-src 'self'");
    expect(csp).not.toContain("fonts.gstatic.com");
    expect(csp).not.toContain("fonts.googleapis.com");
  });

  it.each(readdirSync(layoutDir).filter((f) => f.endsWith(".astro")))(
    "%s links no Google Fonts stylesheet",
    (file) => {
      const source = readFileSync(join(layoutDir, file), "utf8");
      expect(source).not.toContain("fonts.googleapis.com");
      expect(source).not.toContain("fonts.gstatic.com");
    },
  );
});
