import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, onCleanup, onSettled } from "solid-js";

/** The subset of DOMRect the geometry needs. Named so the maths can be tested. */
export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the pill should be, in the track's own coordinates. */
export interface PillBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The pill's position relative to the track's padding box.
 *
 * Rect maths rather than `offsetLeft` so the item may sit at any depth under the
 * track without the caller having to guarantee it is the offset parent, and so a
 * scrolled track (an overflowing tab strip) stays correct.
 *
 * Returns `null` for a zero-area item, which is how a surface hidden by
 * `display: none` reports itself — the rail and the sheet render the same nav
 * twice, and the hidden copy must not claim a position.
 */
export function pillBox(
  track: RectLike,
  item: RectLike,
  scroll: { left: number; top: number } = { left: 0, top: 0 },
): PillBox | null {
  if (item.width <= 0 && item.height <= 0) return null;
  return {
    x: item.left - track.left + scroll.left,
    y: item.top - track.top + scroll.top,
    width: item.width,
    height: item.height,
  };
}

/** Whether two boxes describe the same place. */
export function samePlace(a: PillBox, b: PillBox): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** How the pill moves. */
export type PillEase = "out" | "spring";

const EASE_OUT = "var(--ease-out,var(--ui-ease-out,cubic-bezier(0.22,1,0.36,1)))";
const DUR_BASE = "var(--dur-base,var(--ui-dur-base,200ms))";
const DUR_SLOW = "var(--dur-slow,var(--ui-dur-slow,320ms))";

const MOVE = {
  out: { place: `${DUR_BASE} ${EASE_OUT}`, size: `${DUR_BASE} ${EASE_OUT}` },
  spring: {
    place: `${DUR_SLOW} var(--ease-glide,${EASE_OUT})`,
    size: `${DUR_SLOW} ${EASE_OUT}`,
  },
} as const satisfies Readonly<Record<PillEase, { place: string; size: string }>>;

/**
 * The pill's inline style.
 *
 * `settled` is false for the first frame at a new position and on the frame the
 * pill first appears, so it arrives where it belongs instead of sliding in from
 * the track's corner.
 *
 * Position moves by `transform` rather than `left`/`top`, which is the half of
 * this that is composited. `width` and `height` are not, and they are in the
 * list on purpose: the tab strip's items are genuinely different widths, and a
 * pill that slid to a new place and then snapped to a new size would read as two
 * events. The pill is `position: absolute` and childless, so the layout it costs
 * is its own and touches no sibling.
 *
 * A change of place mid-move is a CSS transition retargeted: it starts from
 * where the pill is on screen, so it never jumps, though it starts at the
 * curve's own speed rather than the pill's.
 */
export function pillStyle(
  box: PillBox | null,
  settled: boolean,
  ease: PillEase = "out",
): JSX.CSSProperties {
  if (!box) return { opacity: 0, transition: "none" };
  const { place, size } = MOVE[ease];
  return {
    opacity: 1,
    transform: `translate3d(${box.x}px, ${box.y}px, 0)`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    transition: settled ? `transform ${place}, width ${size}, height ${size}` : "none",
  };
}

function createMotionReduced(): () => boolean {
  const query = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  const [reduced, setReduced] = createSignal(query?.matches ?? false);
  if (query) {
    const follow = () => setReduced(query.matches);
    query.addEventListener("change", follow);
    onCleanup(() => query.removeEventListener("change", follow));
  }
  return reduced;
}

export interface SlidingPill {
  /** `ref` for the track. Must be the pill's containing block. */
  track: (el: HTMLElement) => void;
  /**
   * `ref` factory for each item, keyed by the same value `active` returns.
   * Call it in the item's JSX (`ref={pill.item(key)}`), where the item is
   * built: the item lets go of its element when that scope ends.
   */
  item: (key: string) => (el: HTMLElement) => void;
  /** `style` for the pill element. */
  style: () => JSX.CSSProperties;
}

/**
 * @param active the key of the item the pill should sit on.
 * @param options.ease how it moves: `out` (default) or `spring`.
 */
export function createSlidingPill(
  active: () => string,
  options: { ease?: PillEase } = {},
): SlidingPill {
  const items = new Map<string, HTMLElement>();
  const [box, setBox] = createSignal<PillBox | null>(null);
  const [settled, setSettled] = createSignal(false);
  const motionReduced = createMotionReduced();

  let trackEl: HTMLElement | undefined;
  let observer: ResizeObserver | undefined;
  let mounted = false;
  let sitsOn: string | undefined;
  let last: PillBox | null = null;
  let lastWidth: number | null = null;

  function measure() {
    const el = sitsOn === undefined ? undefined : items.get(sitsOn);
    if (!trackEl || !el?.isConnected) {
      last = null;
      lastWidth = null;
      setBox(null);
      setSettled(false);
      return;
    }
    const track = trackEl.getBoundingClientRect();
    const next = pillBox(track, el.getBoundingClientRect(), {
      left: trackEl.scrollLeft,
      top: trackEl.scrollTop,
    });
    const reflowed = lastWidth !== null && lastWidth !== track.width;
    lastWidth = track.width;
    if (next && last && samePlace(last, next)) return;
    const appearing = next !== null && last === null;
    last = next;
    setBox(next);
    if (next === null || appearing || reflowed) setSettled(false);
    if (next !== null && (appearing || reflowed)) requestAnimationFrame(() => setSettled(true));
  }

  function watch(el: HTMLElement) {
    observer ??= new ResizeObserver(() => measure());
    observer.observe(el);
  }

  createEffect(active, (key) => {
    sitsOn = key;
    if (mounted) measure();
  });

  onSettled(() => {
    mounted = true;
    measure();
    return () => observer?.disconnect();
  });

  return {
    track: (el) => {
      trackEl = el;
      watch(el);
      if (mounted) measure();
    },
    item: (key) => {
      let held: HTMLElement | undefined;
      onCleanup(() => {
        if (!held) return;
        observer?.unobserve(held);
        if (items.get(key) === held) items.delete(key);
      });
      return (el) => {
        held = el;
        items.set(key, el);
        watch(el);
        if (mounted && el.isConnected) measure();
      };
    },
    style: () => pillStyle(box(), settled() && !motionReduced(), options.ease),
  };
}
