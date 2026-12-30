import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { describe, it, expect } from "vitest";

import {
  deadlineNotice,
  deadlineSummary,
  formatDeadlineDay,
  isRsvpClosed,
  rsvpDeadlineState,
  RSVP_SOON_WINDOW_DAYS,
} from "../../src/components/rsvp-deadline";
import type { RsvpDeadline } from "../../src/components/types";

const deadline = (over: Partial<RsvpDeadline> = {}): RsvpDeadline => ({
  date: "2026-09-01",
  timezone: "Australia/Sydney",
  closesAt: "2026-09-01T13:59:59.999Z",
  closed: false,
  ...over,
});

describe("isRsvpClosed", () => {
  it("is false when the wedding has no deadline", () => {
    expect(isRsvpClosed(null, isoToEpochMilliseconds("2030-01-01T00:00:00Z"))).toBe(false);
    expect(isRsvpClosed(undefined, isoToEpochMilliseconds("2030-01-01T00:00:00Z"))).toBe(false);
  });

  it("tracks the clock past closesAt, not the payload's snapshot", () => {
    const d = deadline({ closed: false });
    expect(isRsvpClosed(d, isoToEpochMilliseconds("2026-09-01T13:59:59.999Z"))).toBe(false);
    expect(isRsvpClosed(d, isoToEpochMilliseconds("2026-09-01T14:00:00.000Z"))).toBe(true);
  });

  it("falls back to the server's verdict when closesAt is unparseable", () => {
    expect(isRsvpClosed(deadline({ closesAt: "soon", closed: true }), epochMilliseconds())).toBe(
      true,
    );
    expect(isRsvpClosed(deadline({ closesAt: "soon", closed: false }), epochMilliseconds())).toBe(
      false,
    );
  });
});

describe("formatDeadlineDay", () => {
  it("renders the day in the WEDDING's zone, not the reader's", () => {
    expect(formatDeadlineDay(deadline())).toBe("Tuesday 1 September 2026");
  });

  it("falls back to the raw date for an unknown zone", () => {
    expect(formatDeadlineDay(deadline({ timezone: "Mars/Olympus_Mons" }))).toBe("2026-09-01");
  });

  it("falls back to the raw date for a malformed one", () => {
    expect(formatDeadlineDay(deadline({ date: "not-a-date" }))).toBe("not-a-date");
  });
});

describe("rsvpDeadlineState", () => {
  const daysBefore = (days: number) =>
    isoToEpochMilliseconds("2026-09-01T13:59:59.999Z") - days * 86_400_000;

  it("is null only when the wedding has no deadline", () => {
    expect(rsvpDeadlineState(null, daysBefore(1))).toBeNull();
    expect(rsvpDeadlineState(undefined, daysBefore(1))).toBeNull();
  });

  it("reads open while the deadline is further off than the window", () => {
    expect(rsvpDeadlineState(deadline(), daysBefore(RSVP_SOON_WINDOW_DAYS + 1))).toBe("open");
  });

  it("reads closing-soon from the window's edge inwards", () => {
    expect(rsvpDeadlineState(deadline(), daysBefore(RSVP_SOON_WINDOW_DAYS))).toBe("closing-soon");
    expect(rsvpDeadlineState(deadline(), daysBefore(1))).toBe("closing-soon");
  });

  it("reads closed once the instant has passed", () => {
    expect(rsvpDeadlineState(deadline(), isoToEpochMilliseconds("2026-09-01T14:00:00.000Z"))).toBe(
      "closed",
    );
  });

  it("reads open, never null, for an unparseable closesAt the server calls open", () => {
    expect(
      rsvpDeadlineState(deadline({ closesAt: "soon", closed: false }), epochMilliseconds()),
    ).toBe("open");
  });

  it("follows the server's verdict for an unparseable closesAt it calls closed", () => {
    expect(
      rsvpDeadlineState(deadline({ closesAt: "soon", closed: true }), epochMilliseconds()),
    ).toBe("closed");
  });
});

describe("deadlineNotice", () => {
  it("renders nothing when there is no deadline", () => {
    expect(deadlineNotice(null, "open")).toBeNull();
    expect(deadlineNotice(deadline(), null)).toBeNull();
  });
});

describe("deadlineSummary", () => {
  it("renders nothing when there is no deadline", () => {
    expect(deadlineSummary(null, "open")).toBeNull();
    expect(deadlineSummary(deadline(), null)).toBeNull();
  });
});
