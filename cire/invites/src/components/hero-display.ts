import type { HeroDisplay } from "../frames/types";

function clampNum(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * The panel behind the hero's title, for every frame: `opacity` from 0 to 100
 * and `blur` from 0 to 20. A stale or malformed payload is held to those
 * ranges, and a value that is not a number, or not there, is 0: no panel, no
 * frosting.
 */
export function titleBackdropOf(
  display: Partial<HeroDisplay> | null | undefined,
): HeroDisplay["titleBackdrop"] {
  const panel = display?.titleBackdrop;
  return {
    opacity: clampNum(panel?.opacity, 0, 100, 0),
    blur: clampNum(panel?.blur, 0, 20, 0),
  };
}
