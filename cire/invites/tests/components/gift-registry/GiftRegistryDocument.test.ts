import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe("GiftRegistryDocument.astro (the gift page's shell)", () => {
  const source = readFileSync(
    join(import.meta.dirname, "../../../src/components/gift-registry/GiftRegistryDocument.astro"),
    "utf8",
  );
  const code = source
    .replaceAll(/\{[ \t]*\/\*[\s\S]*?\*\/[ \t]*\}/g, "")
    .replaceAll(/^[ \t]*\/\/.*$/gm, "");

  it("builds the way back through invitePath, so the slug is encoded", () => {
    expect(code).toContain("invitePath(slug)");
    expect(code).not.toContain("`/${slug}`");
  });

  it("puts the sticky rail on its own layer, not a hand-written z-index", () => {
    expect(code).toContain("Z_CLASS.STICKY_RAIL");
    expect(code).not.toMatch(/class=["'][^"']*\bz-\d+/);
  });

  it("hydrates the island on load, never on visible", () => {
    expect(code).toContain("client:load");
    expect(code).not.toContain("client:visible");
  });

  it("resolves the masthead heading from the invite's copy alone", () => {
    expect(code).toContain("giftRegistryHeading(invite?.registry?.heading, null)");
  });

  it("filters theme values before they reach a style attribute", () => {
    expect(code).toContain("filterThemeVars(sectionVars(");
  });
});
