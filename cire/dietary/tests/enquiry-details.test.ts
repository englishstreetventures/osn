import { describe, expect, it } from "bun:test";

import {
  cleanLine,
  detailLine,
  detailRows,
  eventNameToSend,
  formatEventDay,
  isRealDay,
  MAX_EVENT_NAME_CHARS,
  namesPlace,
  packDetails,
} from "../src/enquiry-details";

describe("cleanLine", () => {
  it.each([
    ["folds a line break and a tab to one space", "Bowral\r\n\tNSW", "Bowral NSW"],
    ["drops a right-to-left override", "Bow\u202Eral", "Bowral"],
    ["turns a NUL into a gap", "Bowral\u0000NSW", "Bowral NSW"],
    ["turns a line separator into a gap", "Bowral\u2028NSW", "Bowral NSW"],
    ["trims", "  Bowral  ", "Bowral"],
    ["keeps an accent and an apostrophe", "Côte d'Azur", "Côte d'Azur"],
    ["reads as empty when nothing would draw", "\u200B\u3164 \u00A0", ""],
    ["reads as empty when only joiners are left", "\u200D\uFE0F", ""],
  ])("%s", (_label, typed, kept) => {
    expect(cleanLine(typed)).toBe(kept);
  });
});

describe("eventNameToSend", () => {
  it("cuts a long name whole characters at a time, and says so with an ellipsis", () => {
    const long = "💍".repeat(MAX_EVENT_NAME_CHARS + 1);
    expect(eventNameToSend(long)).toBe(`${"💍".repeat(MAX_EVENT_NAME_CHARS - 1)}…`);
    const fits = "💍".repeat(MAX_EVENT_NAME_CHARS);
    expect(eventNameToSend(fits)).toBe(fits);
  });
});

describe("isRealDay", () => {
  it.each([
    ["2027-03-06", true],
    ["2028-02-29", true],
    ["2027-02-29", false],
    ["2100-02-29", false],
    ["2027-13-01", false],
    ["2027-04-31", false],
    ["2027-00-10", false],
    ["2027-3-6", false],
    ["2027-03-06T", false],
    ["", false],
  ])("%s is %s", (day, real) => {
    expect(isRealDay(day)).toBe(real);
  });
});

describe("formatEventDay", () => {
  it.each([
    ["2027-03-06", "Sat, 6 Mar 2027"],
    ["2028-02-29", "Tue, 29 Feb 2028"],
    ["2027-01-01", "Fri, 1 Jan 2027"],
    ["2026-12-31", "Thu, 31 Dec 2026"],
    ["2000-06-04", "Sun, 4 June 2000"],
  ])("prints %s as %s in every runtime", (day, printed) => {
    expect(formatEventDay(day)).toBe(printed);
  });
});

describe("packDetails", () => {
  it("answers nothing at all when nothing was chosen", () => {
    expect(packDetails({})).toBeUndefined();
    expect(packDetails({ events: [], area: "", guestCount: undefined })).toBeUndefined();
  });

  it("holds no key for a choice left out", () => {
    expect(Object.keys(packDetails({ area: "Bowral" })!)).toEqual(["area"]);
    expect(Object.keys(packDetails({ guestCount: 80 })!)).toEqual(["guestCount"]);
    expect(packDetails({ events: [{ date: "2027-03-06" }] })).toEqual({
      events: [{ date: "2027-03-06" }],
    });
  });

  it("sends one date once, and never drops a named event", () => {
    expect(
      packDetails({
        events: [
          { date: "2027-03-06" },
          { date: "2027-03-06", name: "Ceremony" },
          { date: "2027-03-06", name: "Dinner" },
          { date: "2027-03-07" },
          { date: "2027-03-07" },
        ],
      }),
    ).toEqual({
      events: [
        { date: "2027-03-06", name: "Ceremony" },
        { date: "2027-03-06", name: "Dinner" },
        { date: "2027-03-07" },
      ],
    });
  });
});

describe("detailRows and detailLine", () => {
  it("print a named event, an area and a guest number", () => {
    const details = {
      events: [{ date: "2027-03-06", name: "Garden Ceremony" }],
      area: "Bowral",
      guestCount: 120,
    };
    expect(detailRows(details)).toEqual([
      { label: "Event", values: ["Garden Ceremony on Sat, 6 Mar 2027"] },
      { label: "Area", values: ["Bowral"] },
      { label: "Guests", values: ["About 120"] },
    ]);
    expect(detailLine(details)).toBe(
      "Garden Ceremony on Sat, 6 Mar 2027 · Bowral · About 120 guests",
    );
  });

  it("call a date without a name a date, and one guest one guest", () => {
    expect(detailRows({ events: [{ date: "2027-03-06" }], guestCount: 1 })).toEqual([
      { label: "Date", values: ["Sat, 6 Mar 2027"] },
      { label: "Guests", values: ["About 1"] },
    ]);
    expect(detailLine({ guestCount: 1 })).toBe("About 1 guest");
  });

  it("say Events and Dates for more than one", () => {
    expect(detailRows({ events: [{ date: "2027-03-06" }, { date: "2027-03-07" }] })[0]!.label).toBe(
      "Dates",
    );
    expect(
      detailRows({ events: [{ date: "2027-03-06", name: "Sangeet" }, { date: "2027-03-07" }] })[0],
    ).toEqual({
      label: "Events",
      values: ["Sangeet on Sat, 6 Mar 2027", "Sun, 7 Mar 2027"],
    });
  });

  it("print nothing for a detail left out", () => {
    expect(detailRows({})).toEqual([]);
    expect(detailLine({ area: "Bowral" })).toBe("Bowral");
  });
});

describe("namesPlace", () => {
  const places = [
    {
      venueName: "Bendooley Estate",
      address: "3020 Old Hume Highway, Berrima NSW 2577",
      mapsUrl: "https://maps.app.goo.gl/abc",
    },
    { venueName: null, address: "Unit 4, 12 Garden Lane\nBowral", mapsUrl: null },
    { venueName: "", address: "Bowral, NSW 2576", mapsUrl: "" },
  ];

  it.each([
    ["the venue's name", "Near Bendooley Estate"],
    ["the venue's name in other letters and marks", "BENDOOLEY-ESTATE, Berrima"],
    ["an address's street line", "3020 Old Hume Highway"],
    ["a street line after a unit number", "12 garden lane, Bowral"],
    ["a link", "https://maps.google.com/?q=x"],
    ["a link without its scheme", "maps.app.goo.gl/abc"],
    ["a www address", "www.bendooley.example"],
  ])("finds %s", (_label, text) => {
    expect(namesPlace(text, places)).toBe(true);
  });

  it.each([
    ["Berrima"],
    ["Bowral, NSW 2576"],
    ["Southern Highlands"],
    ["Old Bendooley"],
    ["St. Kilda"],
    ["112 Garden Lanes"],
  ])("lets %s through", (text) => {
    expect(namesPlace(text, places)).toBe(false);
  });

  it("finds a venue written in letters without case or spaces", () => {
    expect(
      namesPlace("東京迎賓館で", [{ venueName: "東京迎賓館", address: null, mapsUrl: null }]),
    ).toBe(true);
  });
});
