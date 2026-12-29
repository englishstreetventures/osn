import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, it } from "vitest";

import { nextSendWords } from "../../src/lib/next-send";

const NOW = isoToEpochMilliseconds("2026-12-25T09:00:00");
const at = (local: string) => epochMillisecondsToIso(isoToEpochMilliseconds(local));

describe("nextSendWords", () => {
  it.each([
    ["later the same day", at("2026-12-25T16:20:00"), "today at 4:20 pm"],
    ["the next morning", at("2026-12-26T09:05:00"), "tomorrow at 9:05 am"],
    ["midnight, the next day", at("2026-12-26T00:00:00"), "tomorrow at 12:00 am"],
    ["noon", at("2026-12-25T12:00:00"), "today at 12:00 pm"],
  ])("names the day and the clock time in the reader's zone: %s", (_label, instant, words) => {
    expect(nextSendWords(instant, NOW)).toBe(words);
  });

  it("names the next whole minute, so a send at the time it gives goes through", () => {
    expect(nextSendWords(at("2026-12-25T16:20:01"), NOW)).toBe("today at 4:21 pm");
    expect(nextSendWords(at("2026-12-25T23:59:30"), NOW)).toBe("tomorrow at 12:00 am");
  });

  it("goes by the calendar day, not by 24 hours, on the day the clocks change", () => {
    const eve = isoToEpochMilliseconds("2026-10-03T23:30:00");
    expect(nextSendWords(at("2026-10-04T22:00:00"), eve)).toBe("tomorrow at 10:00 pm");
    const back = isoToEpochMilliseconds("2027-04-03T23:30:00");
    expect(nextSendWords(at("2027-04-04T22:00:00"), back)).toBe("tomorrow at 10:00 pm");
  });

  it("gives the date when a slow clock puts it past tomorrow", () => {
    expect(nextSendWords(at("2026-12-28T08:00:00"), NOW)).toBe("on Mon, 28 Dec 2026 at 8:00 am");
  });

  it("says nothing of an instant a fast clock has passed, or one it cannot read", () => {
    expect(nextSendWords(at("2026-12-25T08:00:00"), NOW)).toBeNull();
    expect(nextSendWords("soon", NOW)).toBeNull();
    expect(nextSendWords("", NOW)).toBeNull();
  });
});
