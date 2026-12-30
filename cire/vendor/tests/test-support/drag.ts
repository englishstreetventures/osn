import { fireEvent } from "@tools/solid-testing";
import { vi } from "vitest";

const ROW = 50;

/**
 * Drag a list's row by its grip and let go over the row at `to`. The rows are
 * given a place each, one under the other, as a page would.
 */
export function dragTo(grip: Element, to: number): void {
  const rows = [...grip.closest("ol")!.children];
  for (const [index, row] of rows.entries()) {
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, index * ROW, 200, ROW));
  }
  const over = (row: number) => ({
    pointerId: 1,
    button: 0,
    clientX: 10,
    clientY: (row + 0.5) * ROW,
  });
  fireEvent.pointerDown(grip, over(rows.indexOf(grip.closest("li")!)));
  for (const type of ["pointermove", "pointerup"]) {
    fireEvent(document, new PointerEvent(type, over(to)));
  }
}
