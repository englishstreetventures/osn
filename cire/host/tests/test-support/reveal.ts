/** Wait for `n` animation frames. */
export function frames(n = 2): Promise<void> {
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
  const atEnd = () => scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
  for (let still = 0; still < 2; still = atEnd() ? still + 1 : 0) {
    const hit = find();
    if (hit) return hit;
    window.scrollBy(0, step);
    await frames(2);
  }
  const hit = find();
  if (hit) return hit;
  throw new Error(`no row in ${rows} matched after scrolling to the end`);
}

/**
 * Scroll the page from the top to the end, half a window at a time, and hand
 * `visit` each row in `rows` once, the first time it is drawn: a check that
 * must see every row of a list that draws only those near the screen. Rows
 * are told apart by `data-row-key`. Resolves to how many rows it visited.
 * Leaves the page at the end.
 */
export async function everyDrawn(
  visit: (row: HTMLElement) => void,
  rows = "[data-row-key]",
): Promise<number> {
  const seen = new Set<string>();
  const take = () => {
    for (const row of document.querySelectorAll<HTMLElement>(rows)) {
      const key = row.getAttribute("data-row-key") ?? "";
      if (seen.has(key)) continue;
      seen.add(key);
      visit(row);
    }
  };
  window.scrollTo(0, 0);
  await frames(2);
  const step = Math.max(1, Math.floor(innerHeight / 2));
  for (let i = 0; i <= Math.ceil(document.documentElement.scrollHeight / step) + 1; i += 1) {
    take();
    if (scrollY + innerHeight >= document.documentElement.scrollHeight - 1) break;
    window.scrollBy(0, step);
    await frames(2);
  }
  take();
  return seen.size;
}

/**
 * The total a list's screen-reader line names ("Showing guests 1–24 of 600;
 * …"), or NaN when no such line is in the page.
 */
export function rangeTotal(noun = "guests"): number {
  const line = [...document.querySelectorAll(".sr-only")].find((el) =>
    el.textContent?.startsWith(`Showing ${noun} `),
  );
  const match = / of (\d+)/.exec(line?.textContent ?? "");
  return match ? Number(match[1]) : Number.NaN;
}
