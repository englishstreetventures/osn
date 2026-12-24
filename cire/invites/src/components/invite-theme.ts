import {
  type ColorScheme,
  DERIVED_TOKENS,
  derivePalette,
  fontStack,
  type PaletteSeeds,
  type SectionTone,
  sectionToneVars,
  toneScheme,
  TYPOGRAPHY_VAR_KEYS,
  typographyVars,
} from "@cire/theme";

import { isValidColor } from "./dress-code-render";

/**
 * The invite theme as it arrives from the public invite endpoint. Mirrors
 * `InviteTheme` in `cire/api/src/services/invite.ts`.
 *
 * Colour is a five-seed SCHEME, not eight per-section colours: `derivePalette`
 * turns the seeds into the whole token set once, at the document root, so the
 * organiser's colours reach every section, every modal, the footer and the hero
 * gradient — instead of the five tokens the old per-section bridge could reach.
 * Section identity comes from `tones` (which derived surface a section sits on).
 *
 * Every field is nullable — `null` means "use the built-in default", so an
 * un-themed invite renders exactly as it always has.
 */
export interface InviteTheme {
  headingFont: string | null;
  bodyFont: string | null;
  /**
   * Global typography options (0048) — closed enum KEYS, resolved to fixed CSS
   * values by `@cire/theme` (`typographyVars`); an unknown/absent key emits
   * nothing and the design pack's built-in look wins.
   */
  headingSize?: string | null;
  headingWeight?: string | null;
  headingStyle?: string | null;
  bodyWeight?: string | null;
  bodyStyle?: string | null;
  palettePreset?: string | null;
  palette?: Partial<Record<keyof PaletteSeeds, string | null>> | null;
  tones?: Partial<Record<ThemeSection, string | null>> | null;
}

export type ThemeSection = "hero" | "story" | "details" | "welcome" | "registry";

function safeSeeds(theme: InviteTheme | null | undefined): Partial<PaletteSeeds> {
  const raw = theme?.palette;
  if (!raw) return {};
  const out: Partial<PaletteSeeds> = {};
  for (const key of ["ground", "card", "ink", "gilt", "bloom"] as const) {
    const value = raw[key];
    if (typeof value === "string" && isValidColor(value)) out[key] = value;
  }
  return out;
}

function paletteInput(theme: InviteTheme | null | undefined) {
  return {
    seeds: safeSeeds(theme),
    preset: theme?.palettePreset ?? null,
    headingFont: theme?.headingFont ?? null,
    bodyFont: theme?.bodyFont ?? null,
    typography: {
      headingSize: theme?.headingSize,
      headingWeight: theme?.headingWeight,
      headingStyle: theme?.headingStyle,
      bodyWeight: theme?.bodyWeight,
      bodyStyle: theme?.bodyStyle,
    },
  };
}

function deriveVars(input: ReturnType<typeof paletteInput>): Record<string, string> {
  const vars: Record<string, string> = derivePalette(input.seeds, input.preset);

  const heading = fontStack(input.headingFont);
  if (heading) vars["--font-display"] = heading;
  const body = fontStack(input.bodyFont);
  if (body) {
    vars["--font-body"] = body;
    vars["--default-font-family"] = body;
  }

  return Object.assign(vars, typographyVars(input.typography));
}

let latest: { readonly key: string; readonly vars: Readonly<Record<string, string>> } | null = null;

function varsOf(theme: InviteTheme | null | undefined): Readonly<Record<string, string>> {
  const input = paletteInput(theme);
  const key = JSON.stringify(input);
  if (latest?.key !== key) latest = { key, vars: deriveVars(input) };
  return latest.vars;
}

/**
 * The full derived token set for an invite, as one style map for the document
 * root. This is what makes the organiser's scheme reach EVERY descendant —
 * including hover/focus states and opacity-modified Tailwind utilities, which
 * per-element inline styles cannot reach.
 *
 * Fonts ride along here too: they were always global (one heading face, one
 * body face), so applying them per-section was only ever repeated work.
 */
export function paletteRootVars(
  theme: InviteTheme | null | undefined,
): Readonly<Record<string, string>> {
  return varsOf(theme);
}

/**
 * The style map a section wrapper applies: which derived surface it sits on.
 * One variable — the section paints `background-color: var(--invite-section-bg)`.
 *
 * A missing/garbage tone falls back to the page ground rather than throwing.
 * This styles the wrapper around the guest's EVENTS list, so a throw here would
 * crash the island and make the events disappear entirely — the failure mode the
 * old per-section helper was hardened against. Keep that property.
 */
export function sectionVars(
  theme: InviteTheme | null | undefined,
  section: ThemeSection,
): Record<string, string> {
  const tone = theme?.tones?.[section] ?? null;
  return sectionToneVars(tone as SectionTone | null);
}

/**
 * Whether a section sits on a light or a dark surface, read from the tokens
 * `paletteRootVars` paints, so the answer always matches the colour on screen
 * and costs no second derivation. For content a third party draws in a fixed light or dark
 * theme (the claim form's Turnstile challenge). Never throws: a missing or
 * garbage tone is the ground.
 */
export function sectionScheme(
  theme: InviteTheme | null | undefined,
  section: ThemeSection,
): ColorScheme {
  return toneScheme(varsOf(theme), theme?.tones?.[section] ?? null);
}

const ALLOWED_THEME_VAR_KEYS: ReadonlySet<string> = new Set<string>([
  ...DERIVED_TOKENS,
  "--font-display",
  "--font-body",
  "--default-font-family",
  "--invite-section-bg",
  ...TYPOGRAPHY_VAR_KEYS,
]);

/** Drop any key outside the theme-variable allow-list (undefined stays undefined). */
export function filterThemeVars(
  vars: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!vars) return undefined;
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(vars)) {
    if (ALLOWED_THEME_VAR_KEYS.has(key)) safe[key] = value;
  }
  return safe;
}

/**
 * Serialise a style map into a CSS declaration string for the Astro shell,
 * which renders the palette into the SSR'd HTML so the FIRST paint is already
 * themed (no flash of the built-in dark green before a cream invite loads).
 *
 * Values reaching here are `derivePalette` output or an allow-listed font stack,
 * but the map is filtered and each value re-checked anyway: this writes into a
 * raw `style="…"` attribute.
 *
 * The character that matters is `;` — the only one that can close this
 * declaration and open another. `<`/`>` are rejected as belt-and-braces against
 * a future caller writing this somewhere Astro doesn't escape, and `\` because
 * a CSS escape sequence could otherwise reconstruct a `;`.
 *
 * Quotes are NOT rejected. An earlier version filtered them too, which silently
 * dropped every font declaration — every stack in `FONT_STACKS` contains a
 * quoted family name — so a themed invite server-rendered its colours but not
 * its typography, and only picked the fonts up on hydration. Astro escapes the
 * attribute, so a quote here cannot break out; over-broad filtering just voided
 * the feature the SSR path exists for.
 */
export function styleAttr(vars: Record<string, string>): string {
  return Object.entries(filterThemeVars(vars) ?? {})
    .filter(([, value]) => !/[;<>\\]/.test(value))
    .map(([key, value]) => `${key}:${value}`)
    .join(";");
}

/**
 * Apply the palette to the document root from a client island, so a theme the
 * browser-side invite retry brings in repaints the whole page — not just the
 * island that fetched it. Idempotent, and a no-op outside the browser (the Astro
 * shell owns the server-rendered copy).
 *
 * The header and the page island both call it with the same theme. A theme the
 * root already wears, judged by the only fields the variables are made from, is
 * neither derived nor written again. `cire:palette` is sent either way, because
 * the edge strips also learn from it that a hero has arrived.
 */
export function applyPaletteToRoot(theme: InviteTheme | null | undefined): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const vars = varsOf(theme);

  if (vars !== applied || root.style.getPropertyValue("--color-bg") === "") {
    for (const name of Object.keys(applied)) {
      if (!(name in vars)) root.style.removeProperty(name);
    }
    for (const [name, value] of Object.entries(vars)) {
      root.style.setProperty(name, value);
    }
    applied = vars;
  }
  document.dispatchEvent(new Event("cire:palette"));
}

let applied: Readonly<Record<string, string>> = {};
