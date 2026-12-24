import { describe, expect, it } from "bun:test";

import { Temporal } from "@shared/temporal";

import { availabilityWindow } from "../../src/lib/availability-window";

const windowAt = (moment: string) => availabilityWindow(Temporal.Instant.from(moment));

describe("availabilityWindow", () => {
  it("runs from yesterday in UTC to three years on, whatever the offset of the moment", () => {
    const expected = { first: "2026-11-13", last: "2029-11-14" };
    expect(windowAt("2026-11-14T00:00:00Z")).toEqual(expected);
    expect(windowAt("2026-11-14T23:59:59.999Z")).toEqual(expected);
    expect(windowAt("2026-11-15T09:00:00+11:00")).toEqual(expected);
  });

  it("goes back over a year's start and a leap day", () => {
    expect(windowAt("2027-01-01T12:00:00Z").first).toBe("2026-12-31");
    expect(windowAt("2028-03-01T12:00:00Z").first).toBe("2028-02-29");
  });

  it("ends on 28 February three years after a leap day", () => {
    expect(windowAt("2028-02-29T12:00:00Z").last).toBe("2031-02-28");
  });
});
