import {
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  useContext,
  type Accessor,
} from "solid-js";

/**
 * Keeps an overlay's parts drawn until their exit animations have run.
 *
 * Kobalte unmounts an overlay's parts the moment it closes, so the
 * `data-closed` animations their classes set would never play. A root that
 * holds its own open state makes one of these and passes `mounted` to
 * Kobalte's `forceMount`: on while the overlay is open, and held on after a
 * close until every part (`useExitPart`) has finished animating. A reopen
 * while it leaves takes over at once. Where the browser runs no CSS
 * animations at all (happy-dom), it lets go in the same flush as the close.
 */
export interface ExitHold {
  /** For the root's `forceMount`: open, or still leaving. */
  mounted: Accessor<boolean>;
  /** The parts whose animations the exit waits for. */
  parts: Set<HTMLElement>;
}

/** The overlay's hold, for its parts to register with. `null` outside one. */
export const ExitHoldContext = createContext<ExitHold | null>(null);

/** The longest an exit is waited for; past it, the parts go anyway. */
const EXIT_LIMIT_MS = 10_000;

/** Whether this browser runs CSS animations: happy-dom, for one, does not. */
const animates = () => typeof CSSAnimation === "function";

/**
 * What is still running on the parts, theirs and their children's: every
 * finite animation and transition on the document's clock. One driven by a
 * scroll position (a header's scroll-edge fade) never ends by itself.
 */
function running(parts: Iterable<HTMLElement>): Animation[] {
  const found: Animation[] = [];
  for (const part of parts) {
    if (!part.isConnected || typeof part.getAnimations !== "function") continue;
    for (const animation of part.getAnimations({ subtree: true })) {
      if (animation.playState === "paused" || animation.playState === "finished") continue;
      if (animation.timeline !== part.ownerDocument.timeline) continue;
      if (animation.effect?.getComputedTiming().endTime === Infinity) continue;
      found.push(animation);
    }
  }
  return found;
}

export function createExitHold(open: Accessor<boolean>): ExitHold {
  const parts = new Set<HTMLElement>();
  // On from an open until the exit that follows its close has run.
  const [held, setHeld] = createSignal(false);

  createEffect(open, (isOpen) => {
    if (isOpen) {
      setHeld(true);
      return;
    }
    if (!animates() || parts.size === 0) {
      setHeld(false);
      return;
    }
    let cancelled = false;
    const limit = setTimeout(() => setHeld(false), EXIT_LIMIT_MS);
    const wait = async () => {
      // First read once the rest of this flush has run: an effect there may
      // still set a part's timing for its exit (a sheet let go mid-drag), and
      // the read starts the exit on whatever timing the part has then.
      await Promise.resolve();
      // An animation that starts as another ends (a transition after a
      // keyframe run) is waited for too, a few rounds deep.
      // oxlint-disable-next-line no-unmodified-loop-condition -- the effect's cleanup sets it while a round waits
      for (let round = 0; round < 10 && !cancelled; round++) {
        const now = running(parts);
        if (now.length === 0) break;
        // oxlint-disable-next-line no-await-in-loop -- each round waits on what the last one left running
        await Promise.allSettled(now.map((animation) => animation.finished));
      }
      if (cancelled) return;
      clearTimeout(limit);
      setHeld(false);
    };
    void wait();
    return () => {
      cancelled = true;
      clearTimeout(limit);
    };
  });

  return { mounted: () => open() || held(), parts };
}

/**
 * A `ref` for one of an overlay's parts: it registers the element with the
 * overlay's hold, then hands it to `forward`, the caller's own `ref`. Call it
 * in the part's component body.
 */
export function useExitPart<T extends HTMLElement>(forward?: unknown): (el: T) => void {
  const hold = useContext(ExitHoldContext);
  let held: T | undefined;
  onCleanup(() => {
    if (held) hold?.parts.delete(held);
  });
  return (el) => {
    if (held) hold?.parts.delete(held);
    held = el;
    hold?.parts.add(el);
    callRef(forward, el);
  };
}

/** Calls a `ref` as Solid does: a callback, or each of an array of them. */
function callRef(ref: unknown, el: HTMLElement) {
  if (typeof ref === "function") ref(el);
  else if (Array.isArray(ref)) for (const each of ref) callRef(each, el);
}
