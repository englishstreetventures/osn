import { describe, expect, it, vi } from "vitest";

import { eventTimesChanged, onEventTimesChanged } from "../../src/lib/event-times-changed";

describe("onEventTimesChanged", () => {
  it("tells a listener of each change until it unsubscribes", () => {
    const listener = vi.fn();
    const stop = onEventTimesChanged(listener);

    eventTimesChanged("wed_a");
    stop();
    eventTimesChanged("wed_b");

    expect(listener.mock.calls).toEqual([["wed_a"]]);
  });
});
