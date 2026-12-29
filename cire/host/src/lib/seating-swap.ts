import { endIfStalled } from "@cire/ui/lib/view-transition";

/** The class on `<html>` while the seating module swaps List and Floor. */
export const SEATING_SWAP_CLASS = "cire-seating-swap";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

let running = 0;

/**
 * Apply a change between the seating module's List and Floor inside a View
 * Transition, so the parts both views show hold their place while the rest
 * cross-fades (`components/seating/seating-swap.css`, DESIGN.md §4).
 *
 * The class on `<html>` names the shared parts and times the run; it is on
 * from before the old picture is taken until the last swap ends, so a theme
 * fade or the Gilded wave never meets those names. Under reduced motion, or
 * where the browser has no `startViewTransition`, the change lands at once.
 * A swap the browser stops before its first frame is skipped (`endIfStalled`).
 * `update` must change the page before it returns.
 */
export function swapSeatingView(update: () => void): void {
  if (
    typeof document.startViewTransition !== "function" ||
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  ) {
    update();
    return;
  }
  const root = document.documentElement;
  running += 1;
  root.classList.add(SEATING_SWAP_CLASS);
  const release = () => {
    running -= 1;
    if (running === 0) root.classList.remove(SEATING_SWAP_CLASS);
  };
  const transition = document.startViewTransition(update);
  transition.finished.then(release, release);
  endIfStalled(transition);
}
