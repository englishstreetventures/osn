import {
  contrastOklch,
  ensureContrast,
  formatOklch,
  luminance,
  type Oklch,
  oklchToRgb,
  parseColor,
  shiftLightness,
  WCAG_TEXT_MIN,
  WCAG_UI_MIN,
  withAlpha,
} from "@shared/color";

/**
 * The five colours an organiser actually chooses. Named for their job on the
 * invite rather than `primary`/`secondary`, because these names are what the
 * builder shows them.
 *
 * Five is the smallest set that still works:
 *  - `card` must be independent of `ground` — "dark page, lit cards" and "cream
 *    page, white cards" are different designs, not one design at two
 *    lightnesses.
 *  - `bloom` must be independent of `gilt` — without a second chromatic colour
 *    every template reads metallic, and there is nothing to give timeline dots,
 *    ornament and ambient light their own voice.
 * Four collapses one of those pairs; six starts asking for distinctions the
 * organiser cannot see on the page.
 */
export interface PaletteSeeds {
  /** The page itself — body background, hero base, scrims. */
  ground: string;
  /** Raised paper — event cards, modals, panels, the code-entry box. */
  card: string;
  /** Everything written — headings, body, muted text, hairlines. */
  ink: string;
  /** The metal — rules, eyebrows, buttons, links, focus ring. */
  gilt: string;
  /** The festive counter-colour — dots, ornament, motifs, ambient light. */
  bloom: string;
}

export const PALETTE_SEED_KEYS = ["ground", "card", "ink", "gilt", "bloom"] as const;
export type PaletteSeedKey = (typeof PALETTE_SEED_KEYS)[number];

/**
 * Curated schemes, so the common path is one click and zero colour decisions.
 * Keys are shared with the invite-template registry (see
 * `cire/wiki/architecture/invite-templates.md`) so a template can name its
 * default scheme; picking a preset and then nudging one seed re-derives the
 * rest, so the result stays coherent by construction.
 *
 * Adding a scheme is a data change — the same bounded-allow-list philosophy as
 * `INVITE_IMAGE_SLOTS` and `FONT_CHOICES`.
 */
export const PALETTE_PRESETS = {
  /**
   * The built-in look — deep evergreen ground, gold metal. `ground`, `card`,
   * `ink` and `gilt` are the literal values of today's `@theme` tokens, so an
   * invite on this preset renders as the product always has.
   */
  evergreen: {
    ground: "oklch(19.96% 0.0331 147.34)",
    card: "oklch(22.7% 0.0275 152.78)",
    ink: "oklch(94.62% 0.0111 89.72)",
    gilt: "oklch(74.99% 0.0854 82.08)",
    bloom: "oklch(70.5% 0.1123 24.5)",
  },
  /** Ceremonial and dark: aubergine night, gold, marigold. Pairs with `hindu-jewel`. */
  jewel: {
    ground: "oklch(19.5% 0.045 305)",
    card: "oklch(25.5% 0.052 300)",
    ink: "oklch(95.5% 0.014 85)",
    gilt: "oklch(78% 0.098 84)",
    bloom: "oklch(74% 0.163 62)",
  },
  /** Bright and restrained: paper white, slate ink, a cool grey-blue accent. Pairs with `minimal`. */
  fog: {
    ground: "oklch(96.5% 0.004 250)",
    card: "oklch(99.2% 0.002 250)",
    ink: "oklch(29% 0.016 255)",
    gilt: "oklch(52% 0.042 250)",
    bloom: "oklch(50% 0.072 215)",
  },
  /** Warm and traditional: candle-cream ground, brass, sage. */
  chapel: {
    ground: "oklch(94.5% 0.014 85)",
    card: "oklch(98.5% 0.008 85)",
    ink: "oklch(28% 0.018 70)",
    gilt: "oklch(58% 0.079 76)",
    bloom: "oklch(50% 0.058 145)",
  },
  /** Garden party: blush ground, white paper, plum ink, olive bloom. */
  garden: {
    ground: "oklch(93.5% 0.021 25)",
    card: "oklch(98.8% 0.006 25)",
    ink: "oklch(30% 0.052 350)",
    gilt: "oklch(57% 0.101 15)",
    bloom: "oklch(50% 0.068 128)",
  },
} as const satisfies Record<string, PaletteSeeds>;

export type PalettePresetKey = keyof typeof PALETTE_PRESETS;

export const PALETTE_PRESET_KEYS = Object.keys(PALETTE_PRESETS) as PalettePresetKey[];

/** The scheme an invite falls back to when the organiser has picked nothing. */
export const DEFAULT_PRESET: PalettePresetKey = "evergreen";

export function isPalettePresetKey(value: string): value is PalettePresetKey {
  return Object.hasOwn(PALETTE_PRESETS, value);
}

/**
 * Which derived surface a section sits on. Replaces the per-section surface
 * picker: three named steps in one family always read as a deliberate rhythm,
 * where three freely-chosen colours usually do not.
 *
 * Deliberately excludes an inverted "sit on the accent" tone — that needs the
 * text tokens to flip too, and a half-flipped section is exactly the kind of
 * unreadable output the derivation exists to prevent.
 */
export const SECTION_TONES = ["ground", "card", "raised"] as const;
export type SectionTone = (typeof SECTION_TONES)[number];

export const DEFAULT_SECTION_TONE: SectionTone = "ground";

export function isSectionTone(value: string): value is SectionTone {
  return (SECTION_TONES as readonly string[]).includes(value);
}

const TONE_TOKEN = {
  ground: "var(--color-bg)",
  card: "var(--color-surface)",
  raised: "var(--color-surface-raised)",
} satisfies Record<SectionTone, string>;

/**
 * The style map a section wrapper applies for its tone. One variable — the
 * section paints `background-color: var(--invite-section-bg)` and inherits
 * every other token from the palette root.
 */
export function sectionToneVars(tone: SectionTone | null | undefined) {
  const key = tone && isSectionTone(tone) ? tone : DEFAULT_SECTION_TONE;
  return { "--invite-section-bg": TONE_TOKEN[key] } satisfies Record<string, string>;
}

/**
 * Closed allow-list of fonts the guest site will load, and the concrete stack
 * each key resolves to. Only the KEY is ever persisted or sent over the wire —
 * free-text font names are deliberately impossible (an arbitrary `@font-face`
 * URL on the static guest site is both a render-blocking performance footgun
 * and a CSS/SSRF-injection surface).
 *
 * No new web font is introduced: Cormorant Garamond and Lato are already loaded
 * by the guest document, everything else is a pure system stack.
 *
 * This map used to exist in three hand-maintained copies (guest render, API
 * enum, organiser preview). One copy is the point.
 */
export const FONT_STACKS = {
  cormorant: '"Cormorant Garamond", Georgia, serif',
  lato: '"Lato", system-ui, sans-serif',
  georgia: 'Georgia, "Times New Roman", serif',
  "system-sans": 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  "system-mono": 'ui-monospace, "SF Mono", "Cascadia Code", Menlo, monospace',
} as const satisfies Record<string, string>;

/**
 * `"default"` plus every stack key — the persisted enum. Spelled out rather
 * than derived from `FONT_STACKS` so the literal union survives into the API's
 * `Schema.Literal(...)`; the test below locks the two together.
 */
export const FONT_CHOICES = [
  "default",
  "cormorant",
  "lato",
  "georgia",
  "system-sans",
  "system-mono",
] as const;
export type FontChoice = (typeof FONT_CHOICES)[number];

/** Every stack key is a valid choice, and every non-default choice has a stack. */
export function fontChoiceHasStack(choice: FontChoice): boolean {
  return choice === "default" || Object.hasOwn(FONT_STACKS, choice);
}

/** Resolve a font-choice key to its CSS stack, or `null` to keep the default. */
export function fontStack(choice: string | null | undefined): string | null {
  if (!choice || choice === "default") return null;
  return Object.hasOwn(FONT_STACKS, choice)
    ? FONT_STACKS[choice as keyof typeof FONT_STACKS]
    : null;
}

/**
 * Every custom property {@link derivePalette} emits. Exported so the guest
 * site's style sink can allow-list exactly these names (a caller wiring
 * unvalidated data into a `style` must not be able to smuggle in an arbitrary
 * CSS property) and so a test can assert the two sides agree.
 */
export const DERIVED_TOKENS = [
  "--color-bg",
  "--color-surface",
  "--color-surface-raised",
  "--color-border",
  "--color-border-strong",
  "--color-text",
  "--color-text-muted",
  "--color-gold",
  "--color-gold-dim",
  "--color-gold-ink",
  "--color-on-gold",
  "--color-bloom",
  "--color-bloom-dim",
  "--color-error",
  "--color-success",
  "--toast-surface",
  "--toast-ink",
  "--toast-border",
  "--toast-error",
  "--toast-success",
  "--invite-hero-grad-1",
  "--invite-hero-grad-2",
  "--invite-hero-grad-3",
  "--invite-scrim-from",
  "--invite-scrim-to",
  "--invite-panel",
  "--invite-card-edge",
  "--invite-focus",
] as const;

export type DerivedToken = (typeof DERIVED_TOKENS)[number];

function mix(a: Oklch, b: Oklch, t: number): Oklch {
  let dh = b.h - a.h;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  return {
    l: a.l + (b.l - a.l) * t,
    c: a.c + (b.c - a.c) * t,
    h: (((a.h + dh * t) % 360) + 360) % 360,
    a: a.a + (b.a - a.a) * t,
  };
}

function seed(
  value: string | null | undefined,
  role: PaletteSeedKey,
  preset: PalettePresetKey,
): Oklch {
  const parsed = value ? parseColor(value) : null;
  return parsed ?? (parseColor(PALETTE_PRESETS[preset][role]) as Oklch);
}

function basePreset(preset: string | null | undefined): PalettePresetKey {
  return preset && isPalettePresetKey(preset) ? preset : DEFAULT_PRESET;
}

/**
 * The five colours a scheme resolves to: the organiser's own picks laid over
 * the preset they started from. This is the single definition of "what does
 * this scheme actually mean" — the guest render, the organiser preview and the
 * contrast report all go through it.
 */
export function resolveSeeds(
  seeds: Partial<Record<keyof PaletteSeeds, string | null>> | null | undefined,
  preset?: string | null,
): PaletteSeeds {
  const base = PALETTE_PRESETS[basePreset(preset)];
  return {
    ground: seeds?.ground ?? base.ground,
    card: seeds?.card ?? base.card,
    ink: seeds?.ink ?? base.ink,
    gilt: seeds?.gilt ?? base.gilt,
    bloom: seeds?.bloom ?? base.bloom,
  };
}

function isDark(color: Oklch): boolean {
  return color.l < 0.5;
}

function scrim(ground: Oklch, alpha: number): Oklch {
  const dark = isDark(ground);
  return { l: dark ? 0.08 : 0.97, c: ground.c * 0.4, h: ground.h, a: alpha };
}

function semantic(hue: number, chroma: number, card: Oklch, darkStart = 0.72): string {
  const start: Oklch = { l: card.l < 0.5 ? darkStart : 0.48, c: chroma, h: hue, a: 1 };
  return formatOklch(ensureContrast(start, card, WCAG_TEXT_MIN));
}

function inSrgb(l: number, c: number, hue: Hue): boolean {
  const a = c * hue.cos;
  const b = c * hue.sin;
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const EPSILON = 1e-9;
  const inRange = (v: number) => v >= -EPSILON && v <= 1 + EPSILON;
  return (
    inRange(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S) &&
    inRange(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S) &&
    inRange(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S)
  );
}

interface Hue {
  cos: number;
  sin: number;
}

function intoSrgb(colour: Oklch, hue: Hue): Oklch {
  if (inSrgb(colour.l, colour.c, hue)) return colour;
  let inside = 0;
  let outside = colour.c;
  for (let i = 0; i < 20; i++) {
    const c = (inside + outside) / 2;
    if (inSrgb(colour.l, c, hue)) inside = c;
    else outside = c;
  }
  return { ...colour, c: Math.floor(inside * 1e4) / 1e4 };
}

function onGoldInk(gilt: Oklch, ground: Oklch, ink: Oklch): Oklch {
  const giltY = luminance(oklchToRgb(gilt));
  const ratioTo = (y: number) => (Math.max(y, giltY) + 0.05) / (Math.min(y, giltY) + 0.05);
  const reads = (colour: Oklch) => ratioTo(luminance(oklchToRgb(colour))) >= WCAG_TEXT_MIN;

  for (const colour of [ground, ink]) {
    if (reads(colour)) return colour;
  }
  const lighter = ratioTo(1) >= ratioTo(0);
  const start = ground.l > ink.l === lighter ? ground : ink;
  const STEP = 0.02;
  const hr = (start.h * Math.PI) / 180;
  const hue: Hue = { cos: Math.cos(hr), sin: Math.sin(hr) };
  let label = start;
  for (let i = 1; i <= 50; i++) {
    const l = Math.min(1, Math.max(0, start.l + (lighter ? i : -i) * STEP));
    label = intoSrgb({ ...start, l }, hue);
    if (reads(label)) break;
  }
  return label;
}

/**
 * Derive the full token set from a scheme: five seeds laid over the preset they
 * were chosen from.
 *
 * Two rules run through all of it:
 *
 * 1. **Direction, not absolutes.** Derived surfaces move AWAY from `ground`'s
 *    lightness rather than "lighter" or "darker", so one function produces a
 *    coherent dark invite and a coherent light one with no `isDark` flag
 *    threaded through the components.
 * 2. **Contrast is enforced, not advised.** Text and accent tokens are nudged
 *    until they clear WCAG on the surfaces they actually sit on. The organiser
 *    can still choose any five colours; the invite cannot come out unreadable.
 *    A well-chosen palette is returned untouched.
 */
export function derivePalette(
  seeds: Partial<PaletteSeeds> | null | undefined,
  preset?: string | null,
) {
  const base = basePreset(preset);
  const ground = seed(seeds?.ground, "ground", base);
  const card = seed(seeds?.card, "card", base);
  const inkSeed = seed(seeds?.ink, "ink", base);
  const giltSeed = seed(seeds?.gilt, "gilt", base);
  const bloomSeed = seed(seeds?.bloom, "bloom", base);

  const STEP = 0.05;
  const away = card.l >= ground.l ? 1 : -1;
  const clips = card.l + away * STEP > 1 || card.l + away * STEP < 0;
  const raised = shiftLightness(card, (clips ? -away : away) * STEP);

  const onCard = ensureContrast(inkSeed, card, WCAG_TEXT_MIN);
  const ink = ensureContrast(onCard, ground, WCAG_TEXT_MIN);
  const muted = [card, raised, ground].reduce(
    (colour, surface) => ensureContrast(colour, surface, WCAG_TEXT_MIN),
    mix(ink, ground, 0.34),
  );

  const borderStrong = [card, raised, ground].reduce(
    (colour, surface) => ensureContrast(colour, surface, WCAG_UI_MIN),
    mix(ink, card, 0.45),
  );

  const gilt = ensureContrast(giltSeed, ground, WCAG_UI_MIN);
  const bloom = ensureContrast(bloomSeed, ground, WCAG_TEXT_MIN);

  const giltInk = [card, raised, ground].reduce(
    (colour, surface) => ensureContrast(colour, surface, WCAG_TEXT_MIN),
    gilt,
  );

  return {
    "--color-bg": formatOklch(ground),
    "--color-surface": formatOklch(card),
    "--color-surface-raised": formatOklch(raised),
    "--color-border": formatOklch(withAlpha(ink, 0.12)),
    "--color-border-strong": formatOklch(borderStrong),
    "--color-text": formatOklch(ink),
    "--color-text-muted": formatOklch(muted),
    "--color-gold": formatOklch(gilt),
    "--color-gold-dim": formatOklch(withAlpha(gilt, 0.35)),
    "--color-gold-ink": formatOklch(giltInk),
    "--color-on-gold": formatOklch(onGoldInk(gilt, ground, ink)),
    "--color-bloom": formatOklch(bloom),
    "--color-bloom-dim": formatOklch(withAlpha(bloom, 0.3)),
    "--color-error": semantic(21.48, 0.1401, card),
    "--color-success": semantic(146.94, 0.1421, card, 0.64),

    "--toast-surface": formatOklch(raised),
    "--toast-ink": formatOklch(ensureContrast(ink, raised, WCAG_TEXT_MIN)),
    "--toast-border": formatOklch(withAlpha(ink, 0.18)),
    "--toast-error": semantic(21.48, 0.1401, raised),
    "--toast-success": semantic(146.94, 0.1421, raised, 0.64),

    "--invite-hero-grad-1": formatOklch(raised),
    "--invite-hero-grad-2": formatOklch(ground),
    "--invite-hero-grad-3": formatOklch(card),
    "--invite-scrim-from": formatOklch(scrim(ground, 0.3)),
    "--invite-scrim-to": formatOklch(scrim(ground, 0.55)),
    "--invite-panel": formatOklch(card),
    "--invite-card-edge": formatOklch(withAlpha(gilt, 0.4)),
    "--invite-focus": formatOklch(ensureContrast(gilt, ground, WCAG_UI_MIN)),
  } satisfies Record<DerivedToken, string>;
}

/**
 * A readable report of which derived tokens had to be moved to stay legible,
 * for the builder to show ("ink lightened to stay readable on your card
 * colour"). Empty when the organiser's five colours already work — which is the
 * signal that no explaining is needed.
 */
export interface PaletteAdjustment {
  token: string;
  reason: string;
}

export function paletteAdjustments(
  seeds: Partial<PaletteSeeds> | null | undefined,
  preset?: string | null,
): PaletteAdjustment[] {
  const base = basePreset(preset);
  const ground = seed(seeds?.ground, "ground", base);
  const card = seed(seeds?.card, "card", base);
  const out: PaletteAdjustment[] = [];

  const inkSeed = seed(seeds?.ink, "ink", base);
  if (
    contrastOklch(inkSeed, card) < WCAG_TEXT_MIN ||
    contrastOklch(inkSeed, ground) < WCAG_TEXT_MIN
  ) {
    out.push({
      token: "ink",
      reason: "Adjusted to stay readable on your page and card colours.",
    });
  }

  const giltSeed = seed(seeds?.gilt, "gilt", base);
  if (contrastOklch(giltSeed, ground) < WCAG_UI_MIN) {
    out.push({ token: "gilt", reason: "Adjusted so buttons and rules stay visible." });
  }

  const bloomSeed = seed(seeds?.bloom, "bloom", base);
  if (contrastOklch(bloomSeed, ground) < WCAG_TEXT_MIN) {
    out.push({ token: "bloom", reason: "Adjusted so the RSVP button's label stays readable." });
  }

  return out;
}

const RESIDUAL_PAIRS: {
  id: string;
  fg: string;
  bg: string;
  min: number;
  message: string;
}[] = [
  {
    id: "text-on-raised",
    fg: "--color-text",
    bg: "--color-surface-raised",
    min: WCAG_TEXT_MIN,
    message: "Event titles are hard to read on the cards they sit on.",
  },
  {
    id: "muted-on-raised",
    fg: "--color-text-muted",
    bg: "--color-surface-raised",
    min: WCAG_TEXT_MIN,
    message: "Venue and description text is hard to read on event cards.",
  },
  {
    id: "muted-on-ground",
    fg: "--color-text-muted",
    bg: "--color-bg",
    min: WCAG_TEXT_MIN,
    message: "Secondary text — captions and notes — is hard to read on the page.",
  },
  {
    id: "gilt-on-raised",
    fg: "--color-gold",
    bg: "--color-surface-raised",
    min: WCAG_UI_MIN,
    message: "Buttons and rules are hard to see on event cards.",
  },
  {
    id: "bloom-on-raised",
    fg: "--color-bloom",
    bg: "--color-surface-raised",
    min: WCAG_UI_MIN,
    message: "The RSVP confirmation fill and tick are hard to see on event cards.",
  },
  {
    id: "label-on-bloom",
    fg: "--color-bg",
    bg: "--color-bloom",
    min: WCAG_TEXT_MIN,
    message: "The “RSVP given” label is hard to read on its button.",
  },
  {
    id: "label-on-gold",
    fg: "--color-on-gold",
    bg: "--color-gold",
    min: WCAG_TEXT_MIN,
    message: "Labels on gold buttons are hard to read.",
  },
  {
    id: "gilt-ink-on-surface",
    fg: "--color-gold-ink",
    bg: "--color-surface",
    min: WCAG_TEXT_MIN,
    message: "Text in the RSVP sheet and pop-ups is hard to read.",
  },
  {
    id: "muted-on-surface",
    fg: "--color-text-muted",
    bg: "--color-surface",
    min: WCAG_TEXT_MIN,
    message: "Secondary text in the RSVP sheet and pop-ups is hard to read.",
  },
  {
    id: "border-strong-on-surface",
    fg: "--color-border-strong",
    bg: "--color-surface",
    min: WCAG_UI_MIN,
    message: "Dress-code colour swatches are hard to see in the event details.",
  },
  {
    id: "gilt-ink-on-raised",
    fg: "--color-gold-ink",
    bg: "--color-surface-raised",
    min: WCAG_TEXT_MIN,
    message: "The RSVP-by line and event dates are hard to read on event cards.",
  },
];

/**
 * One legibility problem the derived palette still has, in the builder's own
 * words plus the numbers behind it.
 */
export interface PaletteContrastWarning {
  /** Stable identifier for the pair — keys the list, and pins tests. */
  id: string;
  /** What a guest experiences, phrased for an organiser, not a token name. */
  message: string;
  /** The measured WCAG 2.x ratio, to two decimals. */
  ratio: number;
  /** The ratio the pair needed to clear (4.5 for text, 3 for everything else). */
  required: number;
}

/**
 * The legibility warnings a derived palette still carries — empty for a scheme
 * that works, which is what makes a non-empty list worth reading.
 *
 * Takes the DERIVED token map rather than the seeds: the builder already holds
 * one (it derives once per drag frame and shares it), and measuring the same
 * map the invite is painted from means this can never report a pair the render
 * doesn't actually have.
 */
export function paletteContrastWarnings(tokens: Record<string, string>): PaletteContrastWarning[] {
  const out: PaletteContrastWarning[] = [];
  for (const pair of RESIDUAL_PAIRS) {
    const fg = parseColor(tokens[pair.fg] ?? "");
    const bg = parseColor(tokens[pair.bg] ?? "");
    if (!fg || !bg) continue;
    const ratio = contrastOklch(fg, bg);
    if (ratio >= pair.min) continue;
    out.push({
      id: pair.id,
      message: pair.message,
      ratio: Math.round(ratio * 100) / 100,
      required: pair.min,
    });
  }
  return out;
}

/** Whether a surface reads as light or dark. */
export type ColorScheme = "light" | "dark";

const TONE_SURFACE = {
  ground: "--color-bg",
  card: "--color-surface",
  raised: "--color-surface-raised",
} as const satisfies Record<SectionTone, DerivedToken>;

/**
 * Whether a section on `tone` sits on a light or a dark surface, for content a
 * third party draws that takes only a light or a dark theme (the Turnstile
 * challenge). Reads the tone's own derived surface, not the page ground: a
 * card can sit on the other side of half lightness from the page. An absent or
 * unknown tone is the ground, as in `sectionToneVars`.
 *
 * Takes the derived token map rather than the seeds, as
 * `paletteContrastWarnings` does: the caller already holds the one it paints.
 */
export function toneScheme(
  tokens: Readonly<Record<string, string>>,
  tone: string | null | undefined,
): ColorScheme {
  const key = tone && isSectionTone(tone) ? tone : DEFAULT_SECTION_TONE;
  const surface = parseColor(tokens[TONE_SURFACE[key]] ?? "");
  return surface && isDark(surface) ? "dark" : "light";
}
