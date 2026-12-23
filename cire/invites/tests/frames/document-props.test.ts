import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe.each(["classic", "gala", "atelier"])("frames/%s/Document.astro", (pack) => {
  const source = readFileSync(
    join(import.meta.dirname, `../../src/frames/${pack}/Document.astro`),
    "utf8",
  );
  const element = (name: string) => {
    const match = new RegExp(`<${name}\\b[^>]*/>`, "s").exec(source);
    expect(match, `<${name} … /> in ${pack}/Document.astro`).not.toBeNull();
    return match![0];
  };

  it("hands the header the route's payload, null when the fetch failed", () => {
    expect(element("InviteHeader")).toMatch(/\binitial=\{initialInvite\}/);
  });

  it("flags the page exactly when the route's fetch failed", () => {
    expect(element("InvitePage")).toMatch(/\binviteMissing=\{initialInvite === null\}/);
  });

  it("builds the hero preload with heroPreloadHref, never inline", () => {
    expect(source).toMatch(/\bconst preloadHeroHref = heroPreloadHref\(apiUrl, initialInvite\)/);
    expect(source).not.toMatch(/variant=hero-bg/);
    expect(source).not.toMatch(/\bheroBase\b/);
  });

  it("shows the hero photo from the head, on a page that has one", () => {
    const head = source.slice(source.indexOf("<head>"), source.indexOf("</head>"));
    expect(head).toMatch(
      /\{preloadHeroHref && <script is:inline set:html=\{HERO_PHOTO_BOOT_SCRIPT\}><\/script>\}/,
    );
  });
});
