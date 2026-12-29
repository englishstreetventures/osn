/**
 * Lucide's tick, half a unit lower. The host's reply circles
 * (`cire/host/DESIGN.md` §Status marks), the seating chart's chairs and a
 * vendor's days all draw from this file, so the three cannot drift. Each path
 * sits in a 24-unit box with a 3-unit round stroke, and its outline, not its
 * ink, is in the middle of the box.
 */
export const TICK_PATH = "M20 6.5 9 17.5l-5-5";

/** A question mark as wide and as tall as the tick and the cross beside it. */
export const QUESTION_PATH =
  "M6.8 9.1a5.2 4.5 0 1 1 8.43 3.52C13.6 13.74 12 13.45 12 14.85M12 19.35h.01";

/**
 * The thin edge of a filled mark: 1px inside its circle, the fill mixed with
 * the ink. Set `--mark` to the fill on the same element. A forced-colours theme
 * drops the fill and the shadow, so there it is a border.
 */
export const MARK_EDGE =
  "base:shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--mark)_55%,var(--ui-ink))] base:forced-colors:border";
