/**
 * How far to scroll (negative is up) so a list whose top is `resultsTop` in
 * the window starts at `stackFoot`. Zero when it already starts there or
 * below; a gap of a pixel or less is layout rounding, not a list out of view.
 */
export function scrollDelta(resultsTop: number, stackFoot: number): number {
  return resultsTop < stackFoot - 1 ? resultsTop - stackFoot : 0;
}

/** Move the page so `results` starts at `stackFoot`, if it starts above it. */
export function scrollToResults(results: Element, stackFoot: number): void {
  const move = scrollDelta(results.getBoundingClientRect().top, stackFoot);
  if (move !== 0) window.scrollBy({ top: move, behavior: "instant" });
}

/**
 * True where a bar stays at its edge as the page scrolls. In a frame narrower
 * than 20rem the tall bars stay in the page's flow, so nothing clears them.
 */
export function sticks(bar: Element | null | undefined): boolean {
  if (!bar) return false;
  const { position } = getComputedStyle(bar);
  return position === "sticky" || position === "fixed";
}

/**
 * Where the stuck chrome above a view ends: the bottom of the view bar when
 * the module draws one that sticks, else the top bar's, read from the page as it is now.
 * The view bar is the last layer above a list's own head row, which is part of
 * the list, so this is the line a list's top is brought to.
 */
export function chromeFoot(from: Element): number {
  const bar = document.querySelector("[data-view-bar]");
  if (bar && sticks(bar)) return bar.getBoundingClientRect().bottom;
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;visibility:hidden;height:var(--chrome-h)";
  from.parentElement?.append(probe);
  const height = probe.offsetHeight;
  probe.remove();
  return height;
}
