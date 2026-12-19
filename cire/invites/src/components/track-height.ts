/**
 * Keeps `property` on `box` at the height of `bar`, a bar stuck to the edge of
 * the sheet's scrollport, as its words wrap or a line joins it. What scrolls
 * under the bar is kept clear of it by that property when it takes focus, since
 * a browser counts a control behind a stuck bar as in view (WCAG 2.4.11).
 * Returns what stops it.
 */
export function trackHeight(
  bar: HTMLElement | undefined,
  box: HTMLElement | null | undefined,
  property: `--${string}`,
): (() => void) | undefined {
  if (!bar || !box || typeof ResizeObserver === "undefined") return undefined;
  const observer = new ResizeObserver(([entry]) => {
    const height = entry?.borderBoxSize[0]?.blockSize;
    if (height !== undefined) box.style.setProperty(property, `${height}px`);
  });
  observer.observe(bar, { box: "border-box" });
  return () => observer.disconnect();
}
