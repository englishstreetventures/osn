import { describe, expect, it, afterEach, vi } from "vitest";

import { storedNow } from "../../src/lib/storedNow";

describe("storedNow", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("truncates to the second the database actually stores", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-06-01T10:17:33.750Z"));
    expect(storedNow().toISOString()).toBe("2030-06-01T10:17:33.000Z");
  });

  it("leaves a timestamp already on a second boundary alone", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-06-01T10:17:33.000Z"));
    expect(storedNow().toISOString()).toBe("2030-06-01T10:17:33.000Z");
  });
});
