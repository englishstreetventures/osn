import type { JSX } from "@solidjs/web";

import type {
  ColorToken,
  LeadingStep,
  RadiusToken,
  TextStep,
  TrackingStep,
} from "../design-system/utilities.ts";

export type CireTheme = "dark" | "light";

const CIRE_COLOR = {
  dark: {
    "--ui-ground": "oklch(16.9% 0.025 142)",
    "--ui-ground-deep": "oklch(12.3% 0.019 142)",
    "--ui-scrim": "color-mix(in srgb, oklch(12.3% 0.019 142) 72%, transparent)",
    "--ui-surface": "oklch(20.8% 0.03 143)",
    "--ui-surface-raised": "oklch(24.8% 0.036 143)",
    "--ui-surface-sunk": "oklch(13.9% 0.021 142)",
    "--ui-hairline": "oklch(88% 0.05 122 / 0.14)",
    "--ui-hairline-strong": "oklch(88% 0.05 122 / 0.5)",
    "--ui-choice-edge": "oklch(88% 0.05 122 / 0.5)",
    "--ui-ink": "oklch(94.4% 0.014 85)",
    "--ui-ink-secondary": "oklch(94.4% 0.014 85 / 0.68)",
    "--ui-ink-tertiary": "oklch(94.4% 0.014 85 / 0.48)",
    "--ui-accent": "oklch(68.2% 0.078 77)",
    "--ui-accent-strong": "oklch(75% 0.078 78)",
    "--ui-accent-soft": "oklch(68.2% 0.078 77 / 0.34)",
    "--ui-accent-ink": "oklch(82% 0.072 80)",
    "--ui-accent-mark": "oklch(68.2% 0.078 77)",
    "--ui-on-accent": "oklch(16.9% 0.025 142)",
    "--ui-success": "oklch(78% 0.14 145)",
    "--ui-warn": "oklch(81% 0.125 78)",
    "--ui-danger": "oklch(72% 0.13 21)",
    "--ui-on-danger": "oklch(16.9% 0.025 142)",
    "--ui-focus": "oklch(75% 0.078 78)",
  },
  light: {
    "--ui-ground": "oklch(90.2% 0.02 85)",
    "--ui-ground-deep": "oklch(86.4% 0.022 85)",
    "--ui-scrim": "color-mix(in srgb, oklch(86.4% 0.022 85) 72%, transparent)",
    "--ui-surface": "oklch(94.4% 0.014 85)",
    "--ui-surface-raised": "oklch(96.6% 0.01 85)",
    "--ui-surface-sunk": "oklch(87.6% 0.021 85)",
    "--ui-hairline": "oklch(22.1% 0.053 144 / 0.15)",
    "--ui-hairline-strong": "oklch(22.1% 0.053 144 / 0.6)",
    "--ui-choice-edge": "oklch(22.1% 0.053 144 / 0.6)",
    "--ui-ink": "oklch(20% 0.035 143)",
    "--ui-ink-secondary": "oklch(41% 0.03 140)",
    "--ui-ink-tertiary": "oklch(41% 0.03 140 / 0.76)",
    "--ui-accent": "oklch(77% 0.066 83)",
    "--ui-accent-strong": "oklch(80.5% 0.062 84)",
    "--ui-accent-soft": "oklch(66% 0.066 80 / 0.4)",
    "--ui-accent-ink": "oklch(45% 0.062 74)",
    "--ui-accent-mark": "oklch(50% 0.068 76)",
    "--ui-on-accent": "oklch(16.9% 0.025 142)",
    "--ui-success": "oklch(43% 0.115 148)",
    "--ui-warn": "oklch(45% 0.105 62)",
    "--ui-danger": "oklch(46% 0.15 25)",
    "--ui-on-danger": "oklch(90.2% 0.02 85)",
    "--ui-focus": "oklch(45% 0.062 74)",
  },
} as const satisfies Record<CireTheme, Record<ColorToken, string>>;

const CIRE_STATUS = {
  dark: {
    "--status-yes": "oklch(68.2% 0.078 77)",
    "--status-no": "oklch(42% 0.1 22)",
    "--status-no-ink": "oklch(95% 0.015 22)",
    "--status-maybe": "oklch(40% 0.05 80)",
    "--status-maybe-ink": "oklch(88% 0.06 82)",
  },
  light: {
    "--status-yes": "oklch(77% 0.066 83)",
    "--status-no": "oklch(47% 0.14 24)",
    "--status-no-ink": "oklch(97% 0.01 24)",
    "--status-maybe": "oklch(84% 0.045 84)",
    "--status-maybe-ink": "oklch(38% 0.055 76)",
  },
} as const satisfies Record<CireTheme, Record<`--status-${string}`, string>>;

const CIRE_RADIUS = {
  "--ui-radius-hair": "2px",
  "--ui-radius-sm": "6px",
  "--ui-radius-md": "10px",
  "--ui-radius-lg": "16px",
  "--ui-radius-pill": "999px",
  "--ui-radius-control": "999px",
  "--ui-radius-field": "14px",
  "--ui-radius-sheet": "28px",
  "--ui-radius-menu-row": "initial",
} as const satisfies Record<RadiusToken, string>;

const CIRE_TEXT = {
  "--ui-text-xs": "0.72rem",
  "--ui-text-sm": "0.82rem",
  "--ui-text-base": "0.9rem",
  "--ui-text-md": "1.05rem",
  "--ui-text-lg": "1.3rem",
  "--ui-text-xl": "1.75rem",
  "--ui-text-2xl": "2.5rem",
} as const satisfies Record<`--ui-text-${TextStep}`, string>;

const CIRE_TRACKING = {
  "--ui-tracking-tight": "-0.02em",
  "--ui-tracking-normal": "0em",
  "--ui-tracking-wide": "0.04em",
  "--ui-tracking-wider": "0.1em",
  "--ui-tracking-widest": "0.16em",
  "--ui-tracking-ultra": "0.2em",
} as const satisfies Record<`--ui-tracking-${TrackingStep}`, string>;

const CIRE_LEADING = {
  "--ui-leading-none": "1.1",
  "--ui-leading-tight": "1.2",
  "--ui-leading-snug": "1.4",
  "--ui-leading-normal": "1.6",
  "--ui-leading-relaxed": "1.75",
} as const satisfies Record<`--ui-leading-${LeadingStep}`, string>;

const CIRE_UNMAPPED = {
  "--ui-weight-title": "initial",
  "--ui-scale-enter": "initial",
  "--ui-scale-exit": "initial",
} as const;

/** Every `--ui-*` token cire maps, and the portals' status marks, for one theme, ready for a `style` prop. */
export function cireStyle(which: CireTheme): JSX.CSSProperties {
  return {
    ...CIRE_COLOR[which],
    ...CIRE_STATUS[which],
    ...CIRE_RADIUS,
    ...CIRE_TEXT,
    ...CIRE_TRACKING,
    ...CIRE_LEADING,
    ...CIRE_UNMAPPED,
  };
}
