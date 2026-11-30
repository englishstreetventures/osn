import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { derivePalette, PALETTE_PRESETS } from "@cire/theme";
import { describe, expect, it } from "vitest";

import {
  applyPaletteToRoot,
  filterThemeVars,
  type InviteTheme,
  paletteRootVars,
  sectionScheme,
  sectionVars,
  styleAttr,
} from "../../src/components/invite-theme";

const themed: InviteTheme = {
  headingFont: "cormorant",
  bodyFont: "system-sans",
  palettePreset: "jewel",
  palette: PALETTE_PRESETS.jewel,
  tones: { hero: "ground", story: "card", details: "raised", welcome: null },
};

describe("paletteRootVars", () => {
  it("derives the whole token set from the five seeds", () => {
    const vars = paletteRootVars(themed);
    // The colour half is exactly what @cire/theme derives — the guest site adds
    // no colour maths of its own, so the organiser's preview cannot disagree.
    for (const [token, value] of Object.entries(derivePalette(PALETTE_PRESETS.jewel))) {
      expect({ token, value: vars[token] }).toEqual({ token, value });
    }
  });

  it("covers the tokens the old per-section bridge could not reach", () => {
    const vars = paletteRootVars(themed);
    // These were hard-locked before: an organiser could pick eight colours and
    // still not change the page background, borders, or body text.
    for (const token of ["--color-bg", "--color-border", "--color-text", "--color-text-muted"]) {
      expect(typeof vars[token]).toBe("string");
      expect(vars[token]).not.toBe("");
    }
  });

  it("resolves fonts through the closed allow-list", () => {
    const vars = paletteRootVars(themed);
    expect(vars["--font-display"]).toContain("Cormorant Garamond");
    expect(vars["--font-body"]).toContain("system-ui");
    // Tailwind's default family must follow the body face, or unclassed text
    // keeps the built-in one and the page reads as two typefaces.
    expect(vars["--default-font-family"]).toBe(vars["--font-body"]);
  });

  it("omits the font variables for an unknown or default choice", () => {
    for (const choice of [null, "default", "unknown-font", "../../etc/passwd"]) {
      const vars = paletteRootVars({ ...themed, headingFont: choice, bodyFont: choice });
      expect(vars["--font-display"]).toBeUndefined();
      expect(vars["--font-body"]).toBeUndefined();
      expect(vars["--default-font-family"]).toBeUndefined();
    }
  });

  it("resolves typography option keys to fixed CSS values (0048)", () => {
    const vars = paletteRootVars({
      ...themed,
      headingSize: "small",
      headingWeight: "bold",
      headingStyle: "italic",
      bodyWeight: "light",
      bodyStyle: "italic",
    });
    expect(vars["--invite-heading-scale"]).toBe("0.85");
    expect(vars["--invite-heading-weight"]).toBe("700");
    expect(vars["--invite-heading-style"]).toBe("italic");
    expect(vars["--invite-body-weight"]).toBe("300");
    expect(vars["--invite-body-style"]).toBe("italic");
  });

  it("omits the typography variables for unknown, default or absent keys", () => {
    // `themed` predates the options entirely (fields absent) — nothing emitted.
    const absent = paletteRootVars(themed);
    // A raw CSS value where a key belongs must not pass through.
    const garbage = paletteRootVars({
      ...themed,
      headingSize: "12rem",
      headingWeight: "900",
      headingStyle: "oblique 14deg; background:url(https://evil.example/x)",
      bodyWeight: "default",
      bodyStyle: null,
    });
    for (const vars of [absent, garbage]) {
      expect(vars["--invite-heading-scale"]).toBeUndefined();
      expect(vars["--invite-heading-weight"]).toBeUndefined();
      expect(vars["--invite-heading-style"]).toBeUndefined();
      expect(vars["--invite-body-weight"]).toBeUndefined();
      expect(vars["--invite-body-style"]).toBeUndefined();
    }
  });

  it("keeps the typography variables through the style-attribute filter", () => {
    const attr = styleAttr(
      paletteRootVars({ ...themed, headingStyle: "italic", bodyWeight: "light" }),
    );
    expect(attr).toContain("--invite-heading-style:italic");
    expect(attr).toContain("--invite-body-weight:300");
  });

  it("renders a chosen preset when the organiser edited no seed", () => {
    // Caught on a live preview: the API returns `palettePreset: "chapel"` with
    // five null seeds, and the guest rendered evergreen.
    const vars = paletteRootVars({
      headingFont: null,
      bodyFont: null,
      palettePreset: "chapel",
      palette: { ground: null, card: null, ink: null, gilt: null, bloom: null },
    });
    expect(vars["--color-bg"]).toBe(derivePalette(PALETTE_PRESETS.chapel)["--color-bg"]);
    expect(vars["--color-gold"]).toBe(derivePalette(PALETTE_PRESETS.chapel)["--color-gold"]);
  });

  it("ignores an unrecognised preset key (stale value degrades to the built-in)", () => {
    const vars = paletteRootVars({
      headingFont: null,
      bodyFont: null,
      palettePreset: "some-removed-preset",
      palette: null,
    });
    expect(vars).toEqual(derivePalette(PALETTE_PRESETS.evergreen));
  });

  it("renders the built-in scheme for a null theme", () => {
    expect(paletteRootVars(null)).toEqual(derivePalette(PALETTE_PRESETS.evergreen));
    expect(paletteRootVars(undefined)).toEqual(derivePalette(PALETTE_PRESETS.evergreen));
  });

  it("drops a seed that fails the allow-list (defence in depth at the render boundary)", () => {
    // The API rejects these on write; this is the second half of the same gate.
    const malicious: InviteTheme = {
      headingFont: null,
      bodyFont: null,
      palette: {
        ground: "red; background:url(https://evil.example/x)",
        card: "rebeccapurple",
        ink: "javascript:alert(1)",
        gilt: `rgb(${" ".repeat(80)}0, 0, 0)`,
        bloom: "",
      },
    };
    // Every seed is rejected, so the whole scheme falls back to the built-in —
    // a corrupt value degrades to the default look, never to broken CSS.
    expect(paletteRootVars(malicious)).toEqual(derivePalette(PALETTE_PRESETS.evergreen));
  });

  it("never emits a value carrying a CSS declaration terminator", () => {
    for (const value of Object.values(paletteRootVars(themed))) {
      expect(value).not.toMatch(/[;<>]/);
    }
  });

  it("never throws on a truthy-but-partial theme (shape drift mid-deploy)", () => {
    // This map styles the guest's EVENTS section; a throw here would crash the
    // island and make the events disappear entirely.
    const partial = { headingFont: "cormorant" } as InviteTheme;
    expect(() => paletteRootVars(partial)).not.toThrow();
    expect(paletteRootVars(partial)["--color-bg"]).toBeDefined();
  });
});

describe("sectionScheme", () => {
  const blank = { headingFont: null, bodyFont: null };

  it("reads the section's tone over the organiser's preset and seeds", () => {
    // A cream invite whose welcome section sits on a dark card.
    const theme: InviteTheme = {
      ...blank,
      palettePreset: "chapel",
      palette: { card: "oklch(25% 0.03 85)" },
      tones: { welcome: "card", details: "ground" },
    };
    expect(sectionScheme(theme, "welcome")).toBe("dark");
    expect(sectionScheme(theme, "details")).toBe("light");
    // The preset alone decides when nothing is picked.
    expect(sectionScheme({ ...blank, palettePreset: "fog" }, "welcome")).toBe("light");
    expect(sectionScheme({ ...blank, palettePreset: "jewel" }, "welcome")).toBe("dark");
  });

  it("falls back the way the painted palette does", () => {
    // No theme: the built-in evergreen, which is dark.
    expect(sectionScheme(null, "welcome")).toBe("dark");
    expect(sectionScheme(undefined, "welcome")).toBe("dark");
    // A seed that fails validation is dropped, so the preset's own card wins,
    // exactly as `paletteRootVars` paints it.
    const theme: InviteTheme = {
      ...blank,
      palettePreset: "chapel",
      palette: { card: "url(x)" },
      tones: { welcome: "card" },
    };
    expect(paletteRootVars(theme)["--color-surface"]).toBe(
      derivePalette({}, "chapel")["--color-surface"],
    );
    expect(sectionScheme(theme, "welcome")).toBe("light");
    // An unknown preset key paints the built-in scheme, so it reads dark.
    expect(sectionScheme({ ...blank, palettePreset: "nope" }, "welcome")).toBe("dark");
  });
});

describe("sectionVars", () => {
  it("maps each section's tone to the surface it sits on", () => {
    expect(sectionVars(themed, "hero")).toEqual({ "--invite-section-bg": "var(--color-bg)" });
    expect(sectionVars(themed, "story")).toEqual({ "--invite-section-bg": "var(--color-surface)" });
    expect(sectionVars(themed, "details")).toEqual({
      "--invite-section-bg": "var(--color-surface-raised)",
    });
  });

  it("falls back to the page ground for a null tone, theme, or payload", () => {
    const ground = { "--invite-section-bg": "var(--color-bg)" };
    expect(sectionVars(themed, "welcome")).toEqual(ground);
    expect(sectionVars(null, "details")).toEqual(ground);
    expect(sectionVars({ headingFont: null, bodyFont: null }, "story")).toEqual(ground);
  });

  it("never throws on a garbage tone (the events section must always render)", () => {
    const junk = { headingFont: null, bodyFont: null, tones: { details: "url(evil)" } } as never;
    expect(() => sectionVars(junk, "details")).not.toThrow();
    expect(sectionVars(junk, "details")).toEqual({ "--invite-section-bg": "var(--color-bg)" });
  });
});

describe("global.css lockstep (T-S1)", () => {
  it("declares every derived token, so an un-themed invite has a fallback", () => {
    // The palette overrides these at the root; global.css is what paints when
    // no scheme is set. A token derived here but missing there would render as
    // an empty custom property on an un-themed invite.
    const css = readFileSync(resolve(import.meta.dirname, "../../src/styles/global.css"), "utf8");
    for (const token of Object.keys(derivePalette(PALETTE_PRESETS.evergreen))) {
      expect(css).toContain(`${token}:`);
    }
  });

  it("keeps the built-in scheme identical to the evergreen preset's own tokens", () => {
    // `evergreen` IS today's look, spelled out in `@cire/theme`. If someone
    // retunes a token in global.css without updating the preset, an un-themed
    // invite and an explicitly-evergreen one would drift apart.
    const css = readFileSync(resolve(import.meta.dirname, "../../src/styles/global.css"), "utf8");
    const token = (name: string): string => {
      const match = css.match(new RegExp(`${name}:\\s*([^;]+);`));
      expect(match, `${name} must exist in global.css`).not.toBeNull();
      return match![1].trim();
    };
    // EVERY derived token, not a hand-picked four. The short list let
    // `--color-text-muted` drift to an alpha form that no longer matched the
    // derivation — and because the legal pages never receive a derived palette,
    // they painted the drifted value with nothing to catch it.
    const derived = derivePalette(PALETTE_PRESETS.evergreen);
    for (const [name, value] of Object.entries(derived)) {
      expect({ name, value: token(name) }).toEqual({ name, value });
    }
  });
});

describe("filterThemeVars", () => {
  it("passes through the full palette map unchanged", () => {
    const vars = paletteRootVars(themed);
    expect(filterThemeVars(vars)).toEqual(vars);
  });

  it("passes through a section tone map unchanged", () => {
    const vars = sectionVars(themed, "story");
    expect(filterThemeVars(vars)).toEqual(vars);
  });

  it("drops keys outside the theme-variable allow-list (the style-sink gate)", () => {
    const filtered = filterThemeVars({
      "--color-gold": "#abcdef",
      "background-image": "url(https://evil.example/x)",
      color: "red",
      "--not-a-theme-var": "x",
    });
    expect(filtered).toEqual({ "--color-gold": "#abcdef" });
  });

  it("keeps undefined as undefined (absent prop stays absent)", () => {
    expect(filterThemeVars(undefined)).toBeUndefined();
  });
});

describe("styleAttr", () => {
  it("serialises the palette into a style attribute the Astro shell can inline", () => {
    const attr = styleAttr(paletteRootVars(themed));
    expect(attr).toContain("--color-bg:");
    expect(attr).toContain("--color-gold:");
    expect(attr.split(";").length).toBeGreaterThan(10);
  });

  it("carries the FONT declarations too (they contain quoted family names)", () => {
    // Regression: an earlier filter rejected `"` as well, which silently dropped
    // every font — a themed invite server-rendered its colours but not its
    // typography, and only picked the fonts up on hydration.
    const attr = styleAttr(paletteRootVars(themed));
    expect(attr).toContain("--font-display:");
    expect(attr).toContain("Cormorant Garamond");
    expect(attr).toContain("--default-font-family:");
  });

  it("drops any value that could open a second declaration (raw-attribute sink)", () => {
    expect(
      styleAttr({
        "--color-gold": "#fff;background-image:url(https://evil.example/x)",
        "--color-bg": "#123456",
      }),
    ).toBe("--color-bg:#123456");
    // A CSS escape sequence must not be able to reconstruct a terminator.
    expect(styleAttr({ "--color-gold": "#fff\\3b x", "--color-bg": "#123456" })).toBe(
      "--color-bg:#123456",
    );
    expect(styleAttr({ "--color-gold": "#fff<script>", "--color-bg": "#123456" })).toBe(
      "--color-bg:#123456",
    );
  });

  it("drops keys outside the allow-list before serialising", () => {
    expect(styleAttr({ "background-image": "url(x)" } as never)).toBe("");
  });
});

describe("applyPaletteToRoot", () => {
  it("writes every derived token onto the document root", () => {
    applyPaletteToRoot(themed);
    const root = document.documentElement;
    const derived = derivePalette(PALETTE_PRESETS.jewel);
    expect(root.style.getPropertyValue("--color-bg")).toBe(derived["--color-bg"]);
    expect(root.style.getPropertyValue("--color-gold")).toBe(derived["--color-gold"]);
    // The footer sits outside every section wrapper — the root is the only
    // place a theme can reach it from.
    expect(root.style.getPropertyValue("--color-text-muted")).toBe(derived["--color-text-muted"]);
  });

  it("repaints when the theme changes (organiser saved a new scheme)", () => {
    applyPaletteToRoot(themed);
    applyPaletteToRoot({ ...themed, palette: PALETTE_PRESETS.fog });
    expect(document.documentElement.style.getPropertyValue("--color-bg")).toBe(
      derivePalette(PALETTE_PRESETS.fog)["--color-bg"],
    );
  });

  it("clears a variable the new theme no longer sets", () => {
    // An organiser clearing their heading font back to the default stops
    // `paletteRootVars` emitting --font-display. Without removal the value from
    // the previous apply (or the SSR shell) would stick forever, and the guest
    // would keep seeing a font the invite no longer specifies.
    applyPaletteToRoot(themed);
    expect(document.documentElement.style.getPropertyValue("--font-display")).toContain(
      "Cormorant Garamond",
    );
    applyPaletteToRoot({ ...themed, headingFont: null });
    expect(document.documentElement.style.getPropertyValue("--font-display")).toBe("");
    // …while the colours it still sets are untouched.
    expect(document.documentElement.style.getPropertyValue("--color-bg")).not.toBe("");
  });
});

describe("applyPaletteToRoot announces the palette", () => {
  it("dispatches cire:palette once, after the variables are on the root", () => {
    const root = document.documentElement;
    let seenWhenFired: string | null = null;
    const listener = () => {
      seenWhenFired = root.style.getPropertyValue("--invite-hero-grad-1");
    };
    document.addEventListener("cire:palette", listener);
    try {
      applyPaletteToRoot(themed);
      expect(seenWhenFired).not.toBe("");
      expect(seenWhenFired).toBe(root.style.getPropertyValue("--invite-hero-grad-1"));
    } finally {
      document.removeEventListener("cire:palette", listener);
    }
  });
});
