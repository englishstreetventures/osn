import type { JSX } from "@solidjs/web";

import { cireStyle } from "./cire-mapping.ts";

/** The landing and guest sites' own colours, as both stylesheets declare them. */
export const SITE_COLOR = {
  "--color-bg": "oklch(19.96% 0.0331 147.34)",
  "--color-surface": "oklch(22.7% 0.0275 152.78)",
  "--color-text": "oklch(94.62% 0.0111 89.72)",
  "--color-text-muted": "oklch(69.24% 0.0186 109.31)",
  "--color-gold": "oklch(74.99% 0.0854 82.08)",
} as const;

/** The portals' dark mapping with the landing and guest sites' colours over it. */
export function siteStyle(): JSX.CSSProperties {
  return {
    ...cireStyle("dark"),
    ...SITE_COLOR,
    "--ui-ground": "var(--color-bg)",
    "--ui-surface": "var(--color-surface)",
    "--ui-ink": "var(--color-text)",
    "--ui-ink-secondary": "var(--color-text-muted)",
    "--ui-accent": "var(--color-gold)",
  };
}
