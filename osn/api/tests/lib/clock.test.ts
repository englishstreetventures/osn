import { Temporal } from "@shared/temporal";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  duration,
  fromDbDate,
  fromEpochSeconds,
  now,
  toDbDate,
  toEpochSeconds,
} from "../../src/lib/clock";

afterEach(() => {
  vi.useRealTimers();
});

describe("duration", () => {
  it("builds a length from clock units that an Instant can add", () => {
    const at = Temporal.Instant.fromEpochMilliseconds(1_767_225_600_000);
    const week = duration({ hours: 168 });
    expect(at.add(week).epochMilliseconds).toBe(1_767_225_600_000 + 7 * 86_400_000);
  });

  it("refuses calendar units at type-check time", () => {
    // @ts-expect-error days are a calendar unit, which Instant.add refuses
    expect(() => Temporal.Instant.fromEpochMilliseconds(0).add(duration({ days: 7 }))).toThrow(
      RangeError,
    );
  });
});

describe("now", () => {
  it("reads the clock to the whole millisecond", () => {
    vi.setSystemTime(1_767_225_600_789);
    const at = now();
    expect(at.epochMilliseconds).toBe(1_767_225_600_789);
    expect(at.epochNanoseconds % 1_000_000n).toBe(0n);
  });
});

describe("toEpochSeconds", () => {
  it("floors to the second, as Math.floor(Date.now() / 1000) did", () => {
    expect(toEpochSeconds(Temporal.Instant.fromEpochMilliseconds(1999))).toBe(1);
    expect(toEpochSeconds(Temporal.Instant.fromEpochMilliseconds(1_767_225_600_789))).toBe(
      1_767_225_600,
    );
  });

  it("round-trips through fromEpochSeconds", () => {
    expect(toEpochSeconds(fromEpochSeconds(1_767_225_600))).toBe(1_767_225_600);
    expect(fromEpochSeconds(1_767_225_600).epochMilliseconds).toBe(1_767_225_600_000);
  });
});

describe("toDbDate and fromDbDate", () => {
  it("keep every millisecond through a round trip", () => {
    const at = Temporal.Instant.fromEpochMilliseconds(1_767_225_600_789);
    const row = toDbDate(at);
    expect(row.getTime()).toBe(1_767_225_600_789);
    expect(fromDbDate(row).epochMilliseconds).toBe(1_767_225_600_789);
  });

  it("reads anything with getTime", () => {
    expect(fromDbDate({ getTime: () => 42 }).epochMilliseconds).toBe(42);
  });
});
