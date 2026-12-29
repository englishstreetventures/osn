const FOCUS_TAKERS = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

/** A page's hold on where focus goes next, dropped once the host moves. */
export interface FocusClaim {
  /** Aborted by a key, a press or a scroll: focus is the host's again. */
  signal: AbortSignal;
  end: () => void;
}

/** Take the right to move focus once some work is done, for as long as the host
 *  does nothing else meanwhile. */
export function claimFocus(): FocusClaim {
  const dropped = new AbortController();
  const listening = new AbortController();
  const drop = () => {
    dropped.abort();
    listening.abort();
  };
  for (const type of FOCUS_TAKERS) {
    window.addEventListener(type, drop, { capture: true, passive: true, signal: listening.signal });
  }
  return { signal: dropped.signal, end: () => listening.abort() };
}
