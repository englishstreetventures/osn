import { describe, expect, it, vi } from "vitest";

import { onScheduleChanged, scheduleChanged } from "../../src/lib/schedule-changed";

describe("onScheduleChanged", () => {
  it("tells a listener of each change until it unsubscribes", () => {
    const listener = vi.fn();
    const stop = onScheduleChanged(listener);

    scheduleChanged("wed_a");
    stop();
    scheduleChanged("wed_b");

    expect(listener.mock.calls).toEqual([["wed_a"]]);
  });

  it("tells no listener of a change the page is about to reload over", () => {
    const listener = vi.fn();
    const stop = onScheduleChanged(listener);

    scheduleChanged("wed_a", { reloading: true });
    stop();

    expect(listener).not.toHaveBeenCalled();
  });
});
