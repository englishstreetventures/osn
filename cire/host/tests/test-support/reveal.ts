/**
 * Find a row a long list has not drawn yet.
 *
 * The household list draws only the rows near the screen (`src/lib/window-list.ts`),
 * so a test that wants household 120 cannot index into the rows on the page:
 * it has to scroll until the list draws it. `revealWhere` scrolls the page
 * down from the top, half a window at a time, until a row matching `match` is
 * drawn, and returns it where it landed. It gives up, and throws, once it has
 * passed the page's end.
 *
 * Browser tier only: it waits on animation frames, which a happy-dom window
 * never runs. Bring the row to where the test wants it afterwards; this only
 * finds it.
 */

/** Wait `n` animation frames. */
function frames(n: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number) =>
      requestAnimationFrame(() => (left <= 1 ? resolve() : step(left - 1)));
    step(n);
  });
}

/**
 * Scroll until a row in `rows` matches `match`, and return it. A number
 * matches the row whose `data-index` it is.
 */
export async function revealWhere(
  match: number | ((row: HTMLElement) => boolean),
  rows = "[data-index]",
): Promise<HTMLElement> {
  const test =
    typeof match === "number"
      ? (row: HTMLElement) => row.getAttribute("data-index") === String(match)
      : match;
  const find = () => [...document.querySelectorAll<HTMLElement>(rows)].find(test);
  window.scrollTo(0, 0);
  await frames(2);
  const step = Math.max(1, Math.floor(innerHeight / 2));
  const steps = Math.ceil(document.documentElement.scrollHeight / step) + 1;
  for (let i = 0; i <= steps; i += 1) {
    const hit = find();
    if (hit) return hit;
    window.scrollBy(0, step);
    await frames(2);
  }
  const hit = find();
  if (hit) return hit;
  throw new Error(`no row in ${rows} matched after scrolling to the end`);
}
