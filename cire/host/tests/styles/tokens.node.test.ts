import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { contrastOklch, cssRamp, type Oklch, oklchToRgb, rgbToOklch } from "@cire/theme";
import { checkContractConformance } from "@shared/design-tokens/conformance";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(
  fileURLToPath(new URL("../../src/styles/global.css", import.meta.url)),
  "utf8",
);

const SCOPES = [
  { name: "dark", selectors: [":root"] },
  { name: "light", selectors: [":root", ':root[data-theme="light"]'] },
] as const;

describe("design-token contract", () => {
  it("maps every role without breaking contrast, in both themes", () => {
    const failures = checkContractConformance({ css: CSS, scopes: SCOPES });
    expect(failures.map((f) => `[${f.scope}] ${f.fg} on ${f.bg} — ${f.reason}`)).toEqual([]);
  });

  it("imports the contract stylesheet, or none of the above is loaded at all", () => {
    expect(CSS).toMatch(/@import\s+["']@shared\/design-tokens\/tokens\.css["']/);
  });

  it("sends the accent to gold, not to the brand green", () => {
    expect(CSS).toMatch(/--ui-accent:\s*var\(--gold\)/);
    expect(CSS).not.toMatch(/--ui-accent:\s*var\(--brand\)/);
  });

  it("maps the contract through aliases, so `data-theme` carries it", () => {
    const mapping = CSS.slice(CSS.indexOf("--ui-ground:"), CSS.indexOf("--ui-radius-hair:"));
    expect([...mapping.matchAll(/(--ui-[\w-]+):\s*(oklch|#)/gi)].map((m) => m[1])).toEqual([]);
  });

  it("maps all seven type steps rather than leaving gaps for the fallback", () => {
    for (const step of ["xs", "sm", "base", "md", "lg", "xl", "2xl"]) {
      expect(CSS).toMatch(new RegExp(`--ui-text-${step}:`));
    }
  });
});

function ramp(selector: string): Map<string, Oklch> {
  return cssRamp(CSS, selector);
}

const DARK = ramp(":root {\n  color-scheme: dark;");
const LIGHT = ramp(':root[data-theme="light"]');
const LIGHT_SYSTEM = ramp(":root:not([data-theme])");

function ratio(tokens: Map<string, Oklch>, fg: string, bg: string): number {
  const f = tokens.get(fg);
  const b = tokens.get(bg);
  if (!f) throw new Error(`missing token --${fg}`);
  if (!b) throw new Error(`missing token --${bg}`);
  if (f.a < 1) throw new Error(`--${fg} is translucent; measure it through the contract harness`);
  return contrastOklch(f, b);
}

describe.each([
  ["dark", DARK],
  ["light", LIGHT],
] as const)("%s ramp — the brand family", (_name, tokens) => {
  it.each([
    ["brand-ink", "bg"],
    ["brand-ink", "surface"],
    ["on-brand", "brand"],
  ] as const)("--%s on --%s clears 4.5:1", (fg, bg) => {
    expect(ratio(tokens, fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("--on-brand on the hover fill --brand-hi clears 3:1", () => {
    expect(ratio(tokens, "on-brand", "brand-hi")).toBeGreaterThanOrEqual(3);
  });
});

describe.each([
  ["dark", DARK],
  ["light", LIGHT],
] as const)("%s ramp — the warning mark", (_name, tokens) => {
  it.each(["bg", "surface"] as const)("--warn on --%s clears 4.5:1", (bg) => {
    expect(ratio(tokens, "warn", bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("--warn-mark on --surface-raised clears 3:1", () => {
    expect(ratio(tokens, "warn-mark", "surface-raised")).toBeGreaterThanOrEqual(3);
  });

  it("--warn-mark-ink on --warn-mark clears 4.5:1", () => {
    expect(ratio(tokens, "warn-mark-ink", "warn-mark")).toBeGreaterThanOrEqual(4.5);
  });
});

describe.each([
  ["dark", DARK],
  ["light", LIGHT],
] as const)("%s ramp — gold as a mark", (_name, tokens) => {
  it.each(["bg", "surface", "surface-raised", "surface-sunk"] as const)(
    "--gold-mark on --%s clears 3:1",
    (bg) => {
      expect(ratio(tokens, "gold-mark", bg)).toBeGreaterThanOrEqual(3);
    },
  );
});

function over(top: Oklch, alpha: number, under: Oklch): Oklch {
  const [t, u] = [oklchToRgb(top), oklchToRgb(under)];
  const mix = (a: number, b: number) => a * alpha + b * (1 - alpha);
  return rgbToOklch({ r: mix(t.r, u.r), g: mix(t.g, u.g), b: mix(t.b, u.b) });
}

describe.each([
  ["dark", DARK],
  ["light", LIGHT],
] as const)("%s ramp — an open row of a list", (_name, tokens) => {
  const page = tokens.get("bg")!;
  const card = over(tokens.get("surface")!, 0.3, page);
  it.each(["text", "text-muted", "gold-ink", "error"] as const)(
    "--%s on --brand-wash clears 4.5:1, over a card and over the page",
    (ink) => {
      const wash = tokens.get("brand-wash")!;
      for (const under of [card, page]) {
        const ground = over(wash, wash.a, under);
        expect(contrastOklch(tokens.get(ink)!, ground)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );
});

describe.each([
  ["dark", DARK],
  ["light", LIGHT],
] as const)("%s ramp — a menu's lit row", (_name, tokens) => {
  it("--text-muted on 10% --gold over --surface-raised clears 4.5:1", () => {
    const lit = over(tokens.get("gold")!, 0.1, tokens.get("surface-raised")!);
    expect(contrastOklch(tokens.get("text-muted")!, lit)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("ramp shape", () => {
  it("declares the same tokens in both ramps", () => {
    expect(new Set(LIGHT.keys())).toEqual(new Set(DARK.keys()));
  });

  it("keeps the system-preference light block identical to the explicit one", () => {
    expect([...LIGHT_SYSTEM].map(([k, v]) => [k, v])).toEqual([...LIGHT].map(([k, v]) => [k, v]));
  });

  it("emits the aliases whether or not a utility uses them", () => {
    expect(CSS).toContain("@theme static {");
  });

  it("gives every ramp a whole set of grounds and ink", () => {
    for (const key of [
      "bg",
      "bg-deep",
      "surface",
      "surface-raised",
      "surface-sunk",
      "text",
      "brand",
      "focus",
    ]) {
      expect(DARK.has(key)).toBe(true);
    }
  });
});
