/**
 * Heading size, as a multiplier on each pack's existing `clamp(...)` — the
 * packs keep their own responsive curves, the organiser just nudges the whole
 * family. Three steps: fewer decisions than a free size, and a step is big
 * enough to see but too small to break a layout.
 */
export const HEADING_SIZE_CHOICES = ["default", "small", "large"] as const;
export type HeadingSizeChoice = (typeof HEADING_SIZE_CHOICES)[number];

const HEADING_SIZE_SCALES = {
  small: "0.85",
  large: "1.15",
} satisfies Record<string, string>;

/**
 * Weight, shared by the heading and body selects. The numeric values are
 * faces the loaded fonts actually SHIP — Cormorant Garamond and Lato both
 * carry true 300 / 400 / 700 (upright and italic; the guest + organiser font
 * links load them) — so a pick maps to a real face, never faux-bold
 * synthesis. Lato has no 500/600, which is why there is no `medium` /
 * `semibold` step.
 */
export const FONT_WEIGHT_CHOICES = ["default", "light", "regular", "bold"] as const;
export type FontWeightChoice = (typeof FONT_WEIGHT_CHOICES)[number];

const FONT_WEIGHT_VALUES = {
  light: "300",
  regular: "400",
  bold: "700",
} satisfies Record<string, string>;

/**
 * Style, shared by the heading and body selects. `"normal"` is kept distinct
 * from `"default"` even though today they render the same: `default` means
 * "whatever the pack does", `normal` pins it — so a future pack whose default
 * heading is italic stays overridable in both directions.
 */
export const FONT_STYLE_CHOICES = ["default", "normal", "italic"] as const;
export type FontStyleChoice = (typeof FONT_STYLE_CHOICES)[number];

const FONT_STYLE_VALUES = {
  normal: "normal",
  italic: "italic",
} satisfies Record<string, string>;

function ownValue(map: Record<string, string>, choice: string): string | null {
  return Object.hasOwn(map, choice) ? map[choice] : null;
}

/** Resolve a heading-size key to its scale factor, or `null` to keep the default. */
export function headingScale(choice: string | null | undefined): string | null {
  if (!choice || choice === "default") return null;
  return ownValue(HEADING_SIZE_SCALES, choice);
}

/** Resolve a weight key to its numeric CSS value, or `null` to keep the default. */
export function fontWeightValue(choice: string | null | undefined): string | null {
  if (!choice || choice === "default") return null;
  return ownValue(FONT_WEIGHT_VALUES, choice);
}

/** Resolve a style key to its CSS `font-style`, or `null` to keep the default. */
export function fontStyleValue(choice: string | null | undefined): string | null {
  if (!choice || choice === "default") return null;
  return ownValue(FONT_STYLE_VALUES, choice);
}

/**
 * The five typography settings as they ride on the invite theme. Every field
 * nullable — `null` means "use the pack's built-in look", same contract as the
 * palette seeds and font faces.
 */
export interface TypographySettings {
  headingSize: string | null;
  headingWeight: string | null;
  headingStyle: string | null;
  bodyWeight: string | null;
  bodyStyle: string | null;
}

/** The custom property each typography setting rides on. */
export const TYPOGRAPHY_VAR_NAMES = {
  headingSize: "--invite-heading-scale",
  headingWeight: "--invite-heading-weight",
  headingStyle: "--invite-heading-style",
  bodyWeight: "--invite-body-weight",
  bodyStyle: "--invite-body-style",
} as const satisfies Record<keyof TypographySettings, string>;

/**
 * What each setting looks like when it is NOT set — i.e. the design pack's own
 * base look, which every consumer writes as the `var()` fallback:
 * `var(--invite-heading-weight, 300)`.
 *
 * These are the counterpart to the value maps above: those say what a SET
 * option resolves to, these what an un-set one looks like. A consumer whose
 * fallback differs shows "Default" wrongly.
 *
 * Consumers that build their declarations at runtime (the organiser's preview
 * samples) import {@link typographyVar} and hold no literal at all. The guest
 * site CANNOT: Tailwind generates CSS by scanning source text, so an
 * interpolated name emits no rule. Its stylesheet holds the literals: the
 * heading three once each, in the `invite-heading-*` utility every frame's
 * headings use, and the body pair in the page's own rule. The organiser's
 * class-based body previews hold theirs in the class.
 * `typography-fallbacks.test.ts` holds them all to these values, and every
 * frame's headings to the utility.
 */
export const TYPOGRAPHY_FALLBACKS = {
  headingSize: "1",
  headingWeight: "300",
  headingStyle: "normal",
  bodyWeight: "400",
  bodyStyle: "normal",
} as const satisfies Record<keyof TypographySettings, string>;

export type TypographyKey = keyof TypographySettings;

/**
 * The CSS reference a consumer writes for one setting, fallback included —
 * `var(--invite-heading-weight, 300)`. Use this instead of typing the literal.
 */
export function typographyVar(key: TypographyKey): string {
  return `var(${TYPOGRAPHY_VAR_NAMES[key]}, ${TYPOGRAPHY_FALLBACKS[key]})`;
}

/**
 * A heading `font-size` scaled by the organiser's heading-size option. The
 * pack (or preview) supplies its own base — a literal or its own `clamp(...)`
 * curve — and the multiplier rides on top, so the responsive curves stay where
 * they belong and only the scale is shared.
 */
export function headingSizeCss(base: string): string {
  return `calc(${base} * ${typographyVar("headingSize")})`;
}

/**
 * The custom properties {@link typographyVars} may emit. Exported so the guest
 * site's theme-variable allow-list (`ALLOWED_THEME_VAR_KEYS`) can include them
 * without hand-listing — the set and the emitter cannot drift.
 */
export const TYPOGRAPHY_VAR_KEYS = Object.values(
  TYPOGRAPHY_VAR_NAMES,
) as readonly (typeof TYPOGRAPHY_VAR_NAMES)[TypographyKey][];

/**
 * The root style map for an invite's typography. Emits a variable only for a
 * set-and-known key — an absent/unknown key emits nothing, so the design
 * pack's literal fallback wins (`var(--invite-heading-weight, 300)` etc.).
 * Values come from the closed maps above, never from the payload, so nothing
 * new crosses the CSS-injection gate.
 *
 * The heading variables are consumed by the packs' heading elements; the body
 * pair is applied to the page content wrapper and cascades by inheritance,
 * with headings' explicit declarations overriding it.
 */
export function typographyVars(settings: Partial<TypographySettings> | null | undefined) {
  const vars: Record<string, string> = {};
  if (!settings) return vars;
  const scale = headingScale(settings.headingSize);
  if (scale) vars[TYPOGRAPHY_VAR_NAMES.headingSize] = scale;
  const headingWeight = fontWeightValue(settings.headingWeight);
  if (headingWeight) vars[TYPOGRAPHY_VAR_NAMES.headingWeight] = headingWeight;
  const headingStyle = fontStyleValue(settings.headingStyle);
  if (headingStyle) vars[TYPOGRAPHY_VAR_NAMES.headingStyle] = headingStyle;
  const bodyWeight = fontWeightValue(settings.bodyWeight);
  if (bodyWeight) vars[TYPOGRAPHY_VAR_NAMES.bodyWeight] = bodyWeight;
  const bodyStyle = fontStyleValue(settings.bodyStyle);
  if (bodyStyle) vars[TYPOGRAPHY_VAR_NAMES.bodyStyle] = bodyStyle;
  return vars;
}
