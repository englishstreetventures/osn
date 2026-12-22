import { afterEach, describe, expect, it, vi } from "vitest";

import { clockTime, dateTime, dayDate } from "../src/time-labels";

const AT = 1_797_501_600;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("time labels", () => {
  it.each([
    ["dayDate", dayDate],
    ["dateTime", dateTime],
    ["clockTime", clockTime],
  ])("%s says so when a time is missing or malformed, and does not throw", (_name, label) => {
    expect(label(Number.NaN)).toBe("Invalid Date");
    expect(label(8.65e12)).toBe("Invalid Date");
    expect(label(undefined as unknown as number)).toBe("Invalid Date");
  });

  it("dayDate names the day in the reader's zone", () => {
    vi.stubEnv("TZ", "Pacific/Auckland");
    expect(dayDate(AT + 2 * 3600)).toContain("18");
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect(dayDate(AT - 4 * 3600)).toContain("16");
  });
});
