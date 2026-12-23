/** `--ease-out`, for an animation run from script. */
export const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
/** Two pictures crossing at a steady rate, so neither dips. */
export const EASE_CROSS = "cubic-bezier(0.42, 0, 0.58, 1)";

/** Whether the reader has asked for less motion. */
export const still = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Fades `el` from one opacity to another, then calls `after`. */
export function fade(
  el: Element,
  [from, to]: readonly [number, number],
  timing: { duration: number; easing: string; hold?: boolean },
  after?: () => void,
): Animation {
  const run = el.animate([{ opacity: from }, { opacity: to }], {
    duration: timing.duration,
    easing: timing.easing,
    fill: timing.hold ? "forwards" : "none",
  });
  if (after) run.addEventListener("finish", after);
  return run;
}
