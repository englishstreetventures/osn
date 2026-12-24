import { vi } from "vitest";

/**
 * Stop `performance.now()`, the clock a skeleton's 300ms hold is counted on, so
 * a slow machine cannot use up part of the hold. The returned function moves it
 * on. Call it before anything is drawn; `vi.restoreAllMocks()` starts it again.
 */
export function stopClock(): (ms: number) => void {
  let now = performance.now();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  return (ms) => {
    now += ms;
  };
}

/**
 * Keep every `late-in` animation paused at its start, so the hold cannot run out
 * before a test reads it. The returned function lets them run again.
 */
export function pauseHolds(): () => void {
  const style = document.createElement("style");
  style.textContent = ".late-in { animation-play-state: paused !important; }";
  document.head.append(style);
  return () => style.remove();
}

/** The animation that holds a skeleton unseen. Throws when it is not held. */
export function holdOf(skeleton: Element): Animation {
  const hold = skeleton
    .getAnimations()
    .find((a) => a instanceof CSSAnimation && a.animationName === "late-in");
  if (!hold) throw new Error("the skeleton is not held");
  return hold;
}

/**
 * A skeleton's opacity 250ms and 310ms into its hold, read in one go so nothing
 * can replace the skeleton between the two. Throws when it is not held.
 */
export function opacityAcrossHold(skeleton: Element): [string, string] {
  const hold = holdOf(skeleton);
  return [250, 310].map((ms) => {
    hold.currentTime = ms;
    return getComputedStyle(skeleton).opacity;
  }) as [string, string];
}
