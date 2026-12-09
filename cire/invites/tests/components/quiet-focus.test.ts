import { describe, expect, it } from "vitest";

import { pressedByPointer } from "../../src/components/quiet-focus";

describe("pressedByPointer", () => {
  it("reads a click Chromium names a touch's as a pointer's, though it counts no presses", () => {
    expect(pressedByPointer(new PointerEvent("click", { pointerType: "touch", detail: 0 }))).toBe(
      true,
    );
  });
});
