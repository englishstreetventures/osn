import { describe, expect, it } from "vitest";

import { createSharedSignal } from "../../src/lib/shared-signal";

describe("createSharedSignal", () => {
  it("applies a function write to the value it holds", () => {
    const [count, setCount] = createSharedSignal(1);
    setCount((n) => n + 1);
    expect(count()).toBe(2);
  });
});
