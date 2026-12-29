import { chromeFoot } from "./scroll-to-results";

const EDGE = 96;

/**
 * Bring a row just added to a planning page's list (its `data-pick`) to the
 * middle of the window, at once, unless it lands in view already: below the
 * bars stuck at the top and clear of the window's foot. Call it before the row
 * is painted, so that it is only ever seen in one place.
 */
export function showNewRow(id: string): void {
  const row = document.querySelector(`[data-pick="${CSS.escape(id)}"]`)?.closest("li");
  if (!row) return;
  const { top } = row.getBoundingClientRect();
  if (top >= chromeFoot(row) && top <= window.innerHeight - EDGE) return;
  row.scrollIntoView({ block: "center", behavior: "instant" });
}
