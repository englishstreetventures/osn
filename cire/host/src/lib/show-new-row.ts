const EDGE = 96;

/**
 * Bring a row just added to a planning page's list (its `data-pick`) to the
 * middle of the window, at once, unless it lands inside the window already.
 * Call it before the row is painted, so that it is only ever seen in one place.
 */
export function showNewRow(id: string): void {
  const row = document.querySelector(`[data-pick="${CSS.escape(id)}"]`)?.closest("li");
  if (!row) return;
  const { top } = row.getBoundingClientRect();
  if (top >= 0 && top <= window.innerHeight - EDGE) return;
  row.scrollIntoView({ block: "center", behavior: "instant" });
}
