import { fireEvent } from "@tools/solid-testing";
import { vi } from "vitest";

const ROW = 50;

/**
 * Drag a list's row by its grip through each of `places` in turn and let go
 * over the last, or over its own place when none is given. The first few
 * pixels stay in the row's own place, as a hand's do. The rows are given a
 * place each, one under the other, as a page would.
 */
export function dragTo(grip: Element, ...places: number[]): void {
  const rows = [...grip.closest("ol")!.children];
  for (const [index, row] of rows.entries()) {
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, index * ROW, 200, ROW));
  }
  const start = rows.indexOf(grip.closest("li")!);
  const over = (row: number, past = 0) => ({
    pointerId: 1,
    button: 0,
    clientX: 10,
    clientY: (row + 0.5) * ROW + past,
  });
  const move = (at: PointerEventInit) => fireEvent(document, new PointerEvent("pointermove", at));
  fireEvent.pointerDown(grip, over(start));
  move(over(start, 5));
  for (const place of places) move(over(place));
  fireEvent(document, new PointerEvent("pointerup", over(places.at(-1) ?? start)));
}
