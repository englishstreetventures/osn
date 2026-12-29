import { describe, expect, it } from "vitest";

import {
  endAtTime,
  endDay,
  type EventTimes,
  moveDate,
  stampIn,
  startAtTime,
} from "../../src/lib/event-times";

const times = (startAt: string, endAt: string, timezone = "Australia/Sydney"): EventTimes => ({
  startAt,
  endAt,
  timezone,
});

const AFTERNOON = times("2026-11-14T15:00:00+11:00", "2026-11-14T22:00:00+11:00");

describe("moveDate", () => {
  it("carries the end by the same distance", () => {
    expect(moveDate(AFTERNOON, "2026-11-21")).toEqual({
      startAt: "2026-11-21T15:00:00+11:00",
      endAt: "2026-11-21T22:00:00+11:00",
    });
  });

  it("keeps an end past midnight on the day after, over a month's end and back", () => {
    const late = times("2026-11-14T18:00:00+11:00", "2026-11-15T01:00:00+11:00");
    const moved = moveDate(late, "2027-02-28");
    expect(moved).toEqual({
      startAt: "2027-02-28T18:00:00+11:00",
      endAt: "2027-03-01T01:00:00+11:00",
    });
    expect(moveDate({ ...late, ...moved }, "2026-11-14")).toEqual({
      startAt: late.startAt,
      endAt: late.endAt,
    });
  });

  it("carries the end of an event over three days", () => {
    const festival = times("2026-11-13T15:00:00+11:00", "2026-11-15T11:00:00+11:00");
    expect(moveDate(festival, "2026-12-30").endAt).toBe("2027-01-01T11:00:00+11:00");
  });

  it("restamps each offset for the day it falls on, over a daylight-saving night", () => {
    const evening = times("2027-03-27T20:00:00+11:00", "2027-03-28T04:00:00+11:00");
    expect(moveDate(evening, "2027-04-03")).toEqual({
      startAt: "2027-04-03T20:00:00+11:00",
      endAt: "2027-04-04T04:00:00+10:00",
    });
    expect(moveDate(evening, "2027-10-02")).toEqual({
      startAt: "2027-10-02T20:00:00+10:00",
      endAt: "2027-10-03T04:00:00+11:00",
    });
    expect(moveDate(evening, "2027-07-10")).toEqual({
      startAt: "2027-07-10T20:00:00+10:00",
      endAt: "2027-07-11T04:00:00+10:00",
    });
  });

  it("leaves an end it cannot read as it is, and one that is empty", () => {
    for (const endAt of ["", "whenever", "2026-02-30T22:00:00+11:00", "2026-11-14T99:00:00Z"]) {
      expect(moveDate({ ...AFTERNOON, endAt }, "2026-11-21")).toEqual({
        startAt: "2026-11-21T15:00:00+11:00",
        endAt,
      });
    }
  });

  it("carries an end stored with no offset, and one with a day and no time", () => {
    const moved = (endAt: string) => moveDate({ ...AFTERNOON, endAt }, "2026-11-21").endAt;
    expect(moved("2026-11-14T22:00")).toBe("2026-11-21T22:00:00+11:00");
    expect(moved("2026-11-15")).toBe("2026-11-22");
  });

  it("keeps the distance of an end already before its start", () => {
    const backwards = times("2026-11-14T15:00:00+11:00", "2026-11-12T22:00:00+11:00");
    expect(moveDate(backwards, "2026-11-21").endAt).toBe("2026-11-19T22:00:00+11:00");
  });

  it("works the end's day out from its clock when the start had no day to measure from", () => {
    const endAt = "2026-01-02T01:00:00+11:00";
    expect(moveDate(times("", endAt), "2026-11-14")).toEqual({
      startAt: "2026-11-14",
      endAt: "2026-11-14T01:00:00+11:00",
    });
  });

  it("keeps the end when the date is taken away", () => {
    expect(moveDate(AFTERNOON, "")).toEqual({ startAt: "", endAt: AFTERNOON.endAt });
  });

  it("keeps the offsets it had in a zone it cannot read", () => {
    expect(moveDate({ ...AFTERNOON, timezone: "AEST" }, "2027-07-10")).toEqual({
      startAt: "2027-07-10T15:00:00+11:00",
      endAt: "2027-07-10T22:00:00+11:00",
    });
  });
});

describe("endAtTime", () => {
  it("puts an end on the start's day", () => {
    expect(endAtTime({ ...AFTERNOON, endAt: "" }, "22:30")).toBe("2026-11-14T22:30:00+11:00");
    expect(endAtTime(AFTERNOON, "15:00")).toBe("2026-11-14T15:00:00+11:00");
  });

  it("puts an end earlier on the clock than the start on the next day", () => {
    expect(endAtTime(AFTERNOON, "14:59")).toBe("2026-11-15T14:59:00+11:00");
    expect(endAtTime({ ...AFTERNOON, startAt: "2026-12-31T18:00:00+11:00" }, "01:00")).toBe(
      "2027-01-01T01:00:00+11:00",
    );
  });

  it("brings the end back to the start's day when it is later on the clock again", () => {
    const late = times("2026-11-14T18:00:00+11:00", "2026-11-15T01:00:00+11:00");
    expect(endAtTime(late, "23:00")).toBe("2026-11-14T23:00:00+11:00");
  });

  it("stamps the offset of the night the clocks change, and of an hour they skip", () => {
    const night = times("2027-10-02T20:00:00+10:00", "");
    expect(endAtTime(night, "23:00")).toBe("2027-10-02T23:00:00+10:00");
    expect(endAtTime(night, "04:00")).toBe("2027-10-03T04:00:00+11:00");
    expect(endAtTime(night, "02:30")).toBe("2027-10-03T02:30:00+10:00");
  });

  it("clears the end", () => {
    expect(endAtTime(AFTERNOON, "")).toBe("");
  });

  it("keeps the day of an end the host put on another day, its clock half typed included", () => {
    const festival = times("2026-11-13T15:00:00+11:00", "2026-11-15T11:00:00+11:00");
    expect(endAtTime(festival, "18:00")).toBe("2026-11-15T18:00:00+11:00");
    const halfTyped = endAtTime(festival, "");
    expect(halfTyped).toBe("2026-11-15");
    expect(endAtTime({ ...festival, endAt: halfTyped }, "12:00")).toBe("2026-11-15T12:00:00+11:00");
    const longDay = times("2026-11-14T15:00:00+11:00", "2026-11-15T18:00:00+11:00");
    expect(endAtTime(longDay, "19:00")).toBe("2026-11-15T19:00:00+11:00");
  });

  it("keeps an end put on the very next day while its clock is typed again", () => {
    const longDay = times("2026-11-14T15:00:00+11:00", "2026-11-15T18:00:00+11:00");
    const halfTyped = endAtTime(longDay, "");
    expect(halfTyped).toBe("2026-11-15");
    expect(endAtTime({ ...longDay, endAt: halfTyped }, "19:00")).toBe("2026-11-15T19:00:00+11:00");
  });

  it("mends an end before its start, and one it cannot read, once a time is typed", () => {
    for (const endAt of ["2026-11-12T22:00:00+11:00", "whenever"]) {
      expect(endAtTime({ ...AFTERNOON, endAt }, "23:00")).toBe("2026-11-14T23:00:00+11:00");
    }
  });

  it("leaves the end alone while the start has no day to put it on", () => {
    for (const startAt of ["", "soon"]) {
      expect(endAtTime({ ...AFTERNOON, startAt }, "23:00")).toBe(AFTERNOON.endAt);
    }
  });
});

describe("startAtTime", () => {
  it("sets the start's clock and leaves an end that still follows it", () => {
    expect(startAtTime(AFTERNOON, "16:30")).toEqual({
      startAt: "2026-11-14T16:30:00+11:00",
      endAt: AFTERNOON.endAt,
    });
  });

  it("works the end's day out again when the start passes it on the clock, and passes back", () => {
    const passed = startAtTime(AFTERNOON, "23:00");
    expect(passed).toEqual({
      startAt: "2026-11-14T23:00:00+11:00",
      endAt: "2026-11-15T22:00:00+11:00",
    });
    expect(startAtTime({ ...AFTERNOON, ...passed }, "15:00")).toEqual({
      startAt: AFTERNOON.startAt,
      endAt: AFTERNOON.endAt,
    });
  });

  it("keeps the day of an end the host put on another day", () => {
    const festival = times("2026-11-13T15:00:00+11:00", "2026-11-15T11:00:00+11:00");
    expect(startAtTime(festival, "09:00").endAt).toBe(festival.endAt);
  });

  it("puts an end typed first on the right day once the start's time is typed", () => {
    const dated = times("2026-11-14", "");
    const ended = { ...dated, endAt: endAtTime(dated, "01:00") };
    expect(ended.endAt).toBe("2026-11-14T01:00:00+11:00");
    expect(startAtTime(ended, "18:00")).toEqual({
      startAt: "2026-11-14T18:00:00+11:00",
      endAt: "2026-11-15T01:00:00+11:00",
    });
  });

  it("leaves an end with a day and no time on its day", () => {
    for (const endAt of ["2026-11-14", "2026-11-15"]) {
      expect(startAtTime({ ...AFTERNOON, endAt }, "18:00").endAt).toBe(endAt);
    }
  });

  it("leaves an end it cannot read, one that is empty, and a start with no day", () => {
    for (const endAt of ["", "whenever"]) {
      expect(startAtTime({ ...AFTERNOON, endAt }, "23:00").endAt).toBe(endAt);
    }
    expect(startAtTime({ ...AFTERNOON, startAt: "soon" }, "23:00")).toEqual({
      startAt: "soon",
      endAt: AFTERNOON.endAt,
    });
  });
});

describe("endDay", () => {
  it("names the day the end falls on, and how many days after the start that is", () => {
    expect(endDay(AFTERNOON)).toEqual({ date: "2026-11-14", daysAfter: 0 });
    expect(endDay({ ...AFTERNOON, endAt: endAtTime(AFTERNOON, "01:00") })).toEqual({
      date: "2026-11-15",
      daysAfter: 1,
    });
    expect(endDay(times("2027-10-02T20:00:00+10:00", "2027-10-04T04:00:00+11:00"))).toEqual({
      date: "2027-10-04",
      daysAfter: 2,
    });
    expect(endDay({ ...AFTERNOON, endAt: "2026-11-13T22:00:00+11:00" })).toEqual({
      date: "2026-11-13",
      daysAfter: -1,
    });
  });

  it("names none for an end that is empty or cannot be read, or a start with no day", () => {
    expect(endDay({ ...AFTERNOON, endAt: "" })).toBeNull();
    expect(endDay({ ...AFTERNOON, endAt: "2026-02-30T22:00:00+11:00" })).toBeNull();
    expect(endDay({ ...AFTERNOON, startAt: "" })).toBeNull();
  });
});

describe("stampIn", () => {
  it("writes a day and clock time with the zone's offset then", () => {
    const at = (date: string, time: string) =>
      stampIn("Australia/Sydney", { date, time, offset: "+00:00" });
    expect(at("2027-01-10", "15:00")).toBe("2027-01-10T15:00:00+11:00");
    expect(at("2027-07-10", "15:00")).toBe("2027-07-10T15:00:00+10:00");
    expect(at("2027-07-10", "")).toBe("2027-07-10");
    expect(stampIn("AEST", { date: "2027-07-10", time: "15:00", offset: "+10:00" })).toBe(
      "2027-07-10T15:00:00+10:00",
    );
  });
});
