import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, it } from "vitest";

import {
  formatDayLabel,
  formatTimeRange,
  groupEntriesByDay,
  type CalendarEntry,
} from "../../src/lib/calendar";

const at = isoToEpochMilliseconds;

function entry(title: string, start: number, end: number | null = null): CalendarEntry {
  return {
    event: {
      id: `evt_${title}`,
      title,
      description: null,
      location: null,
      venue: null,
      category: null,
      startTime: epochMillisecondsToIso(start),
      endTime: end === null ? null : epochMillisecondsToIso(end),
      status: "upcoming",
      imageUrl: null,
      createdByProfileId: "usr_x",
      createdByName: null,
      createdByAvatar: null,
    },
    myStatus: "going",
    isHost: false,
  };
}

describe("groupEntriesByDay", () => {
  it("buckets same-day entries together and keeps separate days apart", () => {
    const entries = [
      entry("morning", at("2026-05-28T09:00")),
      entry("evening", at("2026-05-28T19:00")),
      entry("next-day", at("2026-05-29T12:00")),
    ];
    const groups = groupEntriesByDay(entries, at("2026-05-28T08:00"));
    expect(groups).toHaveLength(2);
    expect(groups[0]!.entries.map((e) => e.event.title)).toEqual(["morning", "evening"]);
    expect(groups[1]!.entries.map((e) => e.event.title)).toEqual(["next-day"]);
  });

  it("labels the first two days Today and Tomorrow", () => {
    const now = at("2026-05-28T08:00");
    const groups = groupEntriesByDay(
      [entry("a", at("2026-05-28T09:00")), entry("b", at("2026-05-29T09:00"))],
      now,
    );
    expect(groups[0]!.label).toBe("Today");
    expect(groups[1]!.label).toBe("Tomorrow");
  });
});

describe("formatDayLabel", () => {
  const now = at("2026-05-28T08:00");
  it("returns Today / Tomorrow for the next two days", () => {
    expect(formatDayLabel(at("2026-05-28T20:00"), now)).toBe("Today");
    expect(formatDayLabel(at("2026-05-29T06:00"), now)).toBe("Tomorrow");
  });
});

describe("formatTimeRange", () => {
  it("formats a start-only time", () => {
    expect(formatTimeRange(epochMillisecondsToIso(at("2026-05-28T19:00")), null)).toBe("7 PM");
  });
  it("formats a start–end range with minutes", () => {
    expect(
      formatTimeRange(
        epochMillisecondsToIso(at("2026-05-28T19:30")),
        epochMillisecondsToIso(at("2026-05-28T21:00")),
      ),
    ).toBe("7:30 PM – 9 PM");
  });
});
