import { Temporal } from "@shared/temporal";
import { afterEach, describe, expect, it, vi } from "vitest";

import { after, fromEpochSeconds, instantOrNull, now, toEpochSeconds } from "../src/clock";

const at = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms);
const LAST_MS = 8.64e15;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("now", () => {
  it("cuts the digits a runtime clock has below the millisecond", () => {
    vi.spyOn(Temporal.Now, "instant").mockReturnValue(
      Temporal.Instant.fromEpochNanoseconds(1_906_502_400_789_123_456n),
    );
    expect(now()).toEqual(at(1_906_502_400_789));
  });
});

describe("after", () => {
  it("cuts a fraction of a millisecond toward zero, as new Date did", () => {
    expect(after(at(1_000), 1.9)).toEqual(at(1_001));
    expect(after(at(1_000), -0.5)).toEqual(at(999));
    expect(after(at(-1_000), 0.5)).toEqual(at(-999));
  });
});

describe("instantOrNull", () => {
  it("is null for a number that is no moment, where new Date went invalid", () => {
    for (const ms of [Number.NaN, Number.POSITIVE_INFINITY, LAST_MS + 1, -LAST_MS - 1, 1e300]) {
      expect(instantOrNull(ms)).toBeNull();
    }
    expect(instantOrNull(LAST_MS)).toEqual(at(LAST_MS));
  });
});

describe("epoch seconds", () => {
  it("read in as the exact moment, to the millisecond, or null when out of range", () => {
    expect(fromEpochSeconds(1_906_502_400)).toEqual(at(1_906_502_400_000));
    expect(fromEpochSeconds(1.0005)).toEqual(at(1_000));
    expect(fromEpochSeconds(LAST_MS / 1000 + 1)).toBeNull();
  });

  it("write out floored, before the epoch too", () => {
    expect(toEpochSeconds(at(1_906_502_400_999))).toBe(1_906_502_400);
    expect(toEpochSeconds(at(-1))).toBe(-1);
  });
});
