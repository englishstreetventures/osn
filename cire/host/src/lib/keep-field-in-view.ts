import { claimFocus, type FocusClaim } from "./focus-claim";
import { chromeFoot } from "./scroll-to-results";

const FIELD = "input, select, textarea";

const SETTLING_FRAMES = 4;

const AIR_PX = 8;

const marginOf = (value: string) => Number.parseFloat(value) || 0;

/**
 * Keeps the field a host is typing in on screen as the window changes size. A
 * phone unfolded or turned over lays the whole page out again under a scroll
 * position that no longer means the same place, so the field in hand can end up
 * above the bars or below the window.
 *
 * Only a field that was on screen before the change is brought back: one the
 * host has scrolled away from stays where it is, and so does the page when they
 * scroll, press or type before it has settled. A window that changes in height
 * alone leaves the page where the host last scrolled it: a phone's address bar
 * folds away on a scroll, and that is a change of size too. `page` holds the
 * fields. The function it answers stops it.
 */
export function keepFieldInView(page: HTMLElement): () => void {
  let seen: HTMLElement | null = null;
  let settling = 0;
  let claim: FocusClaim | null = null;
  let width = window.innerWidth;
  let hasScrolled = false;
  let ours = 0;

  const look = () => {
    if (settling !== 0) return;
    const at = document.activeElement;
    seen = null;
    if (!(at instanceof HTMLElement) || !page.contains(at) || !at.matches(FIELD)) return;
    const { top, bottom } = at.getBoundingClientRect();
    if (bottom > 0 && top < window.innerHeight) seen = at;
  };

  const takePlace = () => {
    hasScrolled = false;
    cancelAnimationFrame(ours);
    ours = requestAnimationFrame(() => {
      ours = 0;
    });
  };

  const bringBack = (field: HTMLElement) => {
    const tabs = document.querySelector("nav[data-tab-bar]")?.getBoundingClientRect().height ?? 0;
    const own = getComputedStyle(field);
    const top = Math.max(marginOf(own.scrollMarginTop), chromeFoot(field) + AIR_PX);
    const bottom = Math.max(marginOf(own.scrollMarginBottom), tabs + AIR_PX);
    field.style.scrollMarginBlock = `${top}px ${bottom}px`;
    field.scrollIntoView({ block: "nearest", behavior: "instant" });
    field.style.scrollMarginBlock = "";
    takePlace();
  };

  const letGo = () => {
    const taken = claim?.signal.aborted ?? false;
    claim?.end();
    claim = null;
    return taken;
  };

  const settle = (left: number) => {
    settling = requestAnimationFrame(() => {
      if (left > 1) return settle(left - 1);
      settling = 0;
      const taken = letGo();
      if (seen && !taken && document.activeElement === seen) bringBack(seen);
      look();
    });
  };

  const onScroll = () => {
    if (ours === 0 && settling === 0) hasScrolled = true;
    look();
  };
  const onTyping = () => {
    takePlace();
    look();
  };

  const onResize = () => {
    const hasNewWidth = window.innerWidth !== width;
    width = window.innerWidth;
    if (!seen || (hasScrolled && !hasNewWidth && settling === 0)) return;
    cancelAnimationFrame(settling);
    claim ??= claimFocus();
    settle(SETTLING_FRAMES);
  };

  page.addEventListener("focusin", onTyping);
  page.addEventListener("input", onTyping);
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", onResize);
  return () => {
    cancelAnimationFrame(settling);
    cancelAnimationFrame(ours);
    letGo();
    page.removeEventListener("focusin", onTyping);
    page.removeEventListener("input", onTyping);
    window.removeEventListener("scroll", onScroll, { capture: true });
    window.removeEventListener("resize", onResize);
  };
}
