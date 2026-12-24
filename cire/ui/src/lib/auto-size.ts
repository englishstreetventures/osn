import { createSignal, onSettled } from "solid-js";

/** Past this many px, snap instead of animate. Roughly a tall laptop viewport. */
export const AUTO_SIZE_CAP = 480;

const RELEASE_MS = 800;

/**
 * Whether a change of height is short enough to be worth animating.
 *
 * Both ends are tested, so a collapse *from* something enormous snaps too — the
 * distance is what makes it unreadable, not the direction.
 */
export function autoSizeAnimates(from: number | null, to: number, cap = AUTO_SIZE_CAP): boolean {
  if (from === null) return false;
  return from <= cap && to <= cap;
}

const GROWING_SLACK_PX = 0.01;

function detailsGrowing(content: HTMLElement): boolean {
  for (const details of content.querySelectorAll("details[open]")) {
    const shown = Number.parseFloat(getComputedStyle(details, "::details-content").height);
    const summary = details.querySelector(":scope > summary");
    let body = 0;
    for (const child of details.children) {
      if (child !== summary) body += child.getBoundingClientRect().height;
    }
    if (shown < body - GROWING_SLACK_PX) return true;
  }
  return false;
}

export interface AutoSize {
  /** `ref` for the box that moves. Clipped and given a height while it does. */
  frame: (el: HTMLElement) => void;
  /** `ref` for the measured box. Must be the frame's child, not the frame. */
  content: (el: HTMLElement) => void;
  /** Last measured content height in px, or `null` before the first measure. */
  height: () => number | null;
}

/**
 * Animates a frame between its content's own heights. It takes the size the
 * content is laid out at from the observer, not the painted one, so a frame in
 * a dialog that scales as it opens still knows its height and width.
 */
export function createAutoSize(cap = AUTO_SIZE_CAP): AutoSize {
  const [height, setHeight] = createSignal<number | null>(null);

  let frameEl: HTMLElement | undefined;
  let contentEl: HTMLElement | undefined;
  let observer: ResizeObserver | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last: number | null = null;
  let lastWidth: number | null = null;
  let growing = false;

  function release() {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (!frameEl) return;
    frameEl.style.height = "";
    frameEl.style.overflow = "";
    frameEl.style.transition = "";
    frameEl.style.contain = "";
  }

  function onTransitionEnd(event: TransitionEvent) {
    if (event.target === frameEl && event.propertyName === "height") release();
  }

  function apply(content: HTMLElement, next: number, width: number) {
    if (!frameEl) return;
    const from = last;
    const reflowed = lastWidth !== null && lastWidth !== width;
    lastWidth = width;
    if (from === next) return;
    last = next;
    setHeight(next);
    const grew = growing;
    growing = detailsGrowing(content);

    if (reflowed || growing || grew || !autoSizeAnimates(from, next, cap)) {
      release();
      return;
    }

    release();
    frameEl.style.overflow = "hidden";
    frameEl.style.contain = "layout paint";
    frameEl.style.transition = "none";
    frameEl.style.height = `${from}px`;
    frameEl.getBoundingClientRect();
    frameEl.style.transition = "height var(--dur-base) var(--ease-out)";
    frameEl.style.height = `${next}px`;
    timer = setTimeout(release, RELEASE_MS);
  }

  function measure(laidOut?: ResizeObserverSize) {
    if (!contentEl?.isConnected) return;
    const painted = contentEl.getBoundingClientRect();
    apply(contentEl, laidOut?.blockSize ?? painted.height, laidOut?.inlineSize ?? painted.width);
  }

  function start() {
    if (!contentEl || observer) return;
    observer = new ResizeObserver((entries) => measure(entries?.at(-1)?.borderBoxSize[0]));
    observer.observe(contentEl, { box: "border-box" });
  }

  onSettled(() => {
    start();
    measure();
    return () => {
      observer?.disconnect();
      frameEl?.removeEventListener("transitionend", onTransitionEnd);
      if (timer !== undefined) clearTimeout(timer);
    };
  });

  return {
    frame: (el) => {
      frameEl = el;
      el.addEventListener("transitionend", onTransitionEnd);
      measure();
    },
    content: (el) => {
      contentEl = el;
      start();
      measure();
    },
    height,
  };
}
