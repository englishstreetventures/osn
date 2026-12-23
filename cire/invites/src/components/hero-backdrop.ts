import { createEffect, createSignal, onSettled, type Accessor } from "solid-js";

/**
 * Hero backdrop load lifecycle, shared by every design pack's header.
 * The image fades in on `loaded`; on `error` (a 404'd / unreachable image) the
 * pack DROPS it entirely so the gradient base layer shows through, instead of
 * leaving a permanently-invisible <img> pinned over the gradient.
 * `pending` keeps it unseen only until the first load/error resolves.
 * On a served page `HERO_PHOTO_BOOT_SCRIPT` shows the image if it loads before
 * the island runs; this state then settles on the same `loaded`.
 */
type HeroBackdropState = "pending" | "loaded" | "error";

interface HeroBackdrop {
  state: Accessor<HeroBackdropState>;
  /**
   * The hero section's `--hero-photo`: 1 once loaded, and 0.01 before, too faint
   * to see (`DESIGN.md` §5).
   */
  opacity: Accessor<string>;
  /** Attach to the backdrop <img ref={…}> — powers the SSR already-loaded check. */
  setImgRef: (el: HTMLImageElement) => void;
  onLoad: () => void;
  onError: () => void;
}

export function createHeroBackdrop(src: Accessor<string | null>): HeroBackdrop {
  const [state, setState] = createSignal<HeroBackdropState>("pending");

  let imgEl: HTMLImageElement | undefined;
  const revealIfAlreadyLoaded = () => {
    const el = imgEl;
    if (el && el.complete && el.naturalWidth > 0) setState("loaded");
  };
  onSettled(() => {
    const el = imgEl;
    if (el?.complete) setState(el.naturalWidth > 0 ? "loaded" : "error");
  });

  let shownSrc: string | null | undefined;
  createEffect(src, (current) => {
    const before = shownSrc;
    shownSrc = current;
    if (before === undefined || current === before) return;
    setState("pending");
    queueMicrotask(revealIfAlreadyLoaded);
  });

  return {
    state,
    opacity: () => (state() === "loaded" ? "1" : "0.01"),
    setImgRef: (el) => {
      imgEl = el;
    },
    onLoad: () => setState("loaded"),
    onError: () => setState("error"),
  };
}
