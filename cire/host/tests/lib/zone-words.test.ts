import { describe, expect, it } from "vitest";

import { zoneWordsOn } from "../../src/lib/zone-words";

describe("a zone in words", () => {
  it.each([
    ["Europe/Paris", "2027-07-15", "France time (GMT+2)"],
    ["Asia/Dubai", "2027-07-15", "United Arab Emirates time (GMT+4)"],
    ["Asia/Kolkata", "2027-07-15", "India time (GMT+5:30)"],
    ["Australia/Sydney", "2027-07-15", "Sydney time (GMT+10)"],
    ["Africa/Accra", "2027-07-15", "GMT"],
  ])("says %s on %s as %s", (zone, on, words) => {
    expect(zoneWordsOn(zone, on)).toBe(words);
  });
});
