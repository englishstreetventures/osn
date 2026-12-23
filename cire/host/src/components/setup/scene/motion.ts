/** `--ease-out`, for an animation run from script. */
export const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
/** Two pictures crossing at a steady rate, so neither dips. */
export const EASE_CROSS = "cubic-bezier(0.42, 0, 0.58, 1)";

/** Whether the reader has asked for less motion. */
export const still = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Answers after `ms`. */
export const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Answers after `n` frames have been drawn. */
export const frames = (n: number): Promise<void> =>
  new Promise((resolve) => {
    const next = (left: number) =>
      left === 0 ? resolve() : requestAnimationFrame(() => next(left - 1));
    next(n);
  });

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
