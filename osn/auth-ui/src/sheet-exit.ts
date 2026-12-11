import type { JSX } from "@solidjs/web";
import { onCleanup } from "solid-js";

/**
 * How long after closing a sheet hands its outcome over even though its exit
 * has not ended, at least. The exit is the host's: below `md` the sheet
 * slides down, or under reduced motion fades, over `--ui-dur-base` (200ms
 * unless the host retimes it), and from `md` the card fades over
 * `--ui-dur-exit` (80ms in Musubi). A sheet dragged down and let go leaves on
 * a spring instead, as long as its release needs (about 280 to 360ms), which
 * it writes as the panel's `transition-duration`; so the wait is this or the
 * exit's own length plus {@link EXIT_MARGIN_MS}, whichever is longer, read
 * once the sheet has closed ({@link exitWaitMs}). It must stay above the exit,
 * or the outcome arrives while the sheet is still on its way out. A tab the
 * browser has hidden runs no animation, so its end never comes; without this
 * the outcome would wait for the person to come back.
 */
export const EXIT_FALLBACK_MS = 300;
/** How far past the exit's own length the fallback waits, so the exit's end comes first. */
export const EXIT_MARGIN_MS = 100;
const EXIT_RUN_CAP_MS = 2000;

function timesMs(list: string | undefined): number[] {
  return (list ?? "").split(",").map((entry) => {
    const value = entry.trim();
    const n = Number.parseFloat(value);
    if (!Number.isFinite(n)) return 0;
    return value.endsWith("ms") ? n : n * 1000;
  });
}

function longestRunMs(delays: string | undefined, durations: string | undefined): number {
  const delay = timesMs(delays);
  const duration = timesMs(durations);
  let longest = 0;
  for (let i = 0; i < Math.max(delay.length, duration.length); i++) {
    longest = Math.max(longest, delay[i % delay.length]! + duration[i % duration.length]!);
  }
  return longest;
}

function exitRunMs(panel: Element | undefined): number {
  if (!panel?.isConnected) return 0;
  const style = getComputedStyle(panel);
  const longest = Math.max(
    longestRunMs(style.animationDelay, style.animationDuration),
    longestRunMs(style.transitionDelay, style.transitionDuration),
  );
  return Math.min(EXIT_RUN_CAP_MS, longest);
}

/**
 * How long the fallback waits for `panel`: the longest of its CSS animations
 * and transitions, each its delay plus its duration, taken as 2s at most, plus
 * {@link EXIT_MARGIN_MS}, never under {@link EXIT_FALLBACK_MS}. A card leaves on an animation and a
 * sheet on transitions. Call it once the close has landed (after `flush()`):
 * before that the panel still carries its open state's timing, and a drag's
 * inline timing until the drag lets go.
 */
export function exitWaitMs(panel: Element | undefined): number {
  return Math.max(EXIT_FALLBACK_MS, exitRunMs(panel) + EXIT_MARGIN_MS);
}

/** Runs `onGone` when the sheet's content unmounts, its exit over. */
export function OnUnmount(props: { onGone: () => void }): JSX.Element {
  onCleanup(() => props.onGone());
  return null;
}
