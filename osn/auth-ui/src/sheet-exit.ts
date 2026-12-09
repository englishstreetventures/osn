import type { JSX } from "@solidjs/web";
import { onCleanup } from "solid-js";

/**
 * How long after closing a sheet hands its outcome over even though its exit
 * has not ended, at least. The exit is the host's: below `md` the sheet
 * slides down, or under reduced motion fades, over `--ui-dur-base` (200ms
 * unless the host retimes it), and from `md` the card fades over
 * `--ui-dur-exit` (80ms in Musubi). A sheet dragged down and let go leaves on
 * a spring instead, as long as its release needs (about 300 to 460ms), which
 * it writes as the panel's `animation-duration`; so the wait is this or that
 * run plus {@link EXIT_MARGIN_MS}, whichever is longer, read as the sheet
 * closes ({@link exitWaitMs}). It must stay above the exit, or the outcome
 * arrives while the sheet is still on its way out. A tab the browser has
 * hidden runs no animation, so its end never comes; without this the outcome
 * would wait for the person to come back.
 */
export const EXIT_FALLBACK_MS = 300;
/** How far past the exit's own length the fallback waits, so the exit's end comes first. */
export const EXIT_MARGIN_MS = 100;
const EXIT_RUN_CAP_MS = 2000;

function exitRunMs(panel: Element | undefined): number {
  if (!panel?.isConnected) return 0;
  const run = getComputedStyle(panel).animationDuration.split(",")[0]!.trim();
  const n = Number.parseFloat(run);
  if (!Number.isFinite(n)) return 0;
  return Math.min(EXIT_RUN_CAP_MS, run.endsWith("ms") ? n : n * 1000);
}

/**
 * How long the fallback waits for `panel`, read once it has closed: its exit
 * run plus {@link EXIT_MARGIN_MS}, never under {@link EXIT_FALLBACK_MS}.
 */
export function exitWaitMs(panel: Element | undefined): number {
  return Math.max(EXIT_FALLBACK_MS, exitRunMs(panel) + EXIT_MARGIN_MS);
}

/** Runs `onGone` when the sheet's content unmounts, its exit over. */
export function OnUnmount(props: { onGone: () => void }): JSX.Element {
  onCleanup(() => props.onGone());
  return null;
}
