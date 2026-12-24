import { describe, expect, it } from "vitest";

import { nextSendWords } from "../../src/lib/next-send";

const NOW = new Date(2026, 11, 25, 9, 0, 0).getTime();
const at = (...parts: [number, number, number, number, number, number?]) =>
  new Date(...parts).toISOString();

describe("nextSendWords", () => {
  it.each([
    ["later the same day", at(2026, 11, 25, 16, 20), "today at 4:20 pm"],
    ["the next morning", at(2026, 11, 26, 9, 5), "tomorrow at 9:05 am"],
    ["midnight, the next day", at(2026, 11, 26, 0, 0), "tomorrow at 12:00 am"],
    ["noon", at(2026, 11, 25, 12, 0), "today at 12:00 pm"],
  ])("names the day and the clock time in the reader's zone: %s", (_label, instant, words) => {
    expect(nextSendWords(instant, NOW)).toBe(words);
  });

  it("names the next whole minute, so a send at the time it gives goes through", () => {
    expect(nextSendWords(at(2026, 11, 25, 16, 20, 1), NOW)).toBe("today at 4:21 pm");
    expect(nextSendWords(at(2026, 11, 25, 23, 59, 30), NOW)).toBe("tomorrow at 12:00 am");
  });

  it("goes by the calendar day, not by 24 hours, on the day the clocks change", () => {
    const eve = new Date(2026, 9, 3, 23, 30).getTime();
    expect(nextSendWords(at(2026, 9, 4, 22, 0), eve)).toBe("tomorrow at 10:00 pm");
    const back = new Date(2027, 3, 3, 23, 30).getTime();
    expect(nextSendWords(at(2027, 3, 4, 22, 0), back)).toBe("tomorrow at 10:00 pm");
  });

  it("gives the date when a slow clock puts it past tomorrow", () => {
    expect(nextSendWords(at(2026, 11, 28, 8, 0), NOW)).toBe("on Mon, 28 Dec 2026 at 8:00 am");
  });

  it("says nothing of an instant a fast clock has passed, or one it cannot read", () => {
    expect(nextSendWords(at(2026, 11, 25, 8, 0), NOW)).toBeNull();
    expect(nextSendWords("soon", NOW)).toBeNull();
    expect(nextSendWords("", NOW)).toBeNull();
  });
});
