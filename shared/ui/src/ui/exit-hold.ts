import {
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  useContext,
  type Accessor,
} from "solid-js";

/**
 * Keeps an overlay's parts drawn until their exits have run.
 *
 * Kobalte unmounts an overlay's parts the moment it closes, so the
 * `data-closed` animations and transitions their classes set would never
 * play. A root that holds its own open state makes one of these and passes
 * `mounted` to Kobalte's `forceMount`: on while the overlay is open, and held
 * on after a close until every part (`useExitPart`) has finished moving. CSS
 * animations and CSS transitions both count, as `getAnimations()` lists them,
 * so a part that leaves on transitions alone, such as a `Dialog` sheet, needs
 * no keyframes. Only the parts' own count: one inside a part, such as a
 * countdown, is not an exit. A part that still holds focus then stays drawn
 * until focus leaves it, for at most three frames: Kobalte hands focus back
 * two frames after a close, and a focused element taken out of the page first
 * drops focus to `<body>`. A reopen while it leaves takes over at once. Where
 * the browser runs no CSS animations at all (happy-dom), it lets go in the
 * same flush as the close.
 */
export interface ExitHold {
  /** For the root's `forceMount`: open, or still leaving. */
  mounted: Accessor<boolean>;
  /** The parts whose animations and transitions the exit waits for. */
  parts: Set<HTMLElement>;
}

/** The overlay's hold, for its parts to register with. `null` outside one. */
export const ExitHoldContext = createContext<ExitHold | null>(null);

const EXIT_LIMIT_MS = 10_000;

const HANDBACK_FRAMES = 3;

const animates = () => typeof CSSAnimation === "function";

function holdsFocus(parts: Iterable<HTMLElement>): boolean {
  for (const part of parts) {
    if (part.isConnected && part.contains(part.ownerDocument.activeElement)) return true;
  }
  return false;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function running(parts: Iterable<HTMLElement>): Animation[] {
  const found: Animation[] = [];
  for (const part of parts) {
    if (!part.isConnected || typeof part.getAnimations !== "function") continue;
    for (const animation of part.getAnimations()) {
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
      await Promise.resolve();
      // oxlint-disable-next-line no-unmodified-loop-condition -- the effect's cleanup sets it while a round waits
      for (let round = 0; round < 10 && !cancelled; round++) {
        const now = running(parts);
        if (now.length === 0) break;
        // oxlint-disable-next-line no-await-in-loop -- each round waits on what the last one left running
        await Promise.allSettled(now.map((animation) => animation.finished));
      }
      // oxlint-disable-next-line no-unmodified-loop-condition -- the effect's cleanup sets it while a frame waits
      for (let frame = 0; frame < HANDBACK_FRAMES && !cancelled && holdsFocus(parts); frame++) {
        // oxlint-disable-next-line no-await-in-loop -- each frame checks whether focus has been handed back
        await nextFrame();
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

function callRef(ref: unknown, el: HTMLElement) {
  if (typeof ref === "function") ref(el);
  else if (Array.isArray(ref)) for (const each of ref) callRef(each, el);
}
