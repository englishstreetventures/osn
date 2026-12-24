import { describe, expect, it } from "bun:test";

import {
  cleanLine,
  detailRows,
  eventNameToSend,
  formatEventDay,
  isRealDay,
  namesPlace,
  placeFinder,
} from "../src/enquiry-details";

const at = (venueName: string | null, address: string | null = null) => [
  { venueName, address, mapsUrl: null },
];

describe("the wedding's own street address is refused", () => {
  it.each([
    ["8 Kangaloon Road, Bowral NSW 2576", "8 Kangaloon Rd, Bowral"],
    ["488 George Street, Sydney NSW 2000", "Dinner at 488 George St"],
    ["Level 1 Hilton Hotel, 488 George Street, Sydney NSW 2000", "488 George Street"],
    ["Shop 4 Grand Arcade, 12 Main Street, Bowral", "12 Main Street"],
    ["8-10 Kangaloon Road, Bowral", "8 Kangaloon Road"],
    ["8–10 Kangaloon Road, Bowral", "near 10 kangaloon rd"],
    ["Hauptstraße 5, 10115 Berlin", "Hauptstrasse 5"],
    ["Rue de Rivoli 14b, Paris", "Rivoli 14B"],
    ["No. 45, MG Road, Bengaluru", "45 MG Rd"],
    ["Calle Mayor, 5, Madrid", "Mayor 5"],
    ["8a Kangaloon Road, Bowral", "8A Kangaloon"],
    ["8 Broadway", "8 Broadway"],
    ["12/3 The Esplanade, Manly", "3 Esplanade"],
    ["5 1st Avenue", "5 1st Ave"],
    ["Unit 4\r12 Garden Lane; Bowral", "12 Garden Lane"],
    ["8 Kanga\u00ADloon Road", "8 Kangaloon Road"],
    ["Bahnhofstrasse 1-3, 8001 Zürich", "Bahnhofstrasse 1-3"],
    ["Bahnhofstrasse 1-3, 8001 Zürich", "Bahnhofstr. 3"],
    ["Hauptstraße 5 10115 Berlin", "Hauptstr. 5"],
    ["Karlova 1, Praha 1", "Karlova 1"],
    ["Hauptstraße 5 Berlin", "Hauptstraße 5"],
    ["10115 Berlin, Hauptstraße 5", "Hauptstraße 5"],
    ["2. OG, Hauptstraße 5, Berlin", "Hauptstraße 5"],
    ["2. OG links, Hauptstraße 5, Berlin", "Hauptstraße 5"],
    ["Hall 2, Hauptstraße 5, Berlin", "Hauptstraße 5"],
    ["Level 1 Hilton Hotel, Hauptstraße 5, Berlin", "Hauptstraße 5"],
    ["Blockweg 5, Berlin", "Blockweg 5"],
    ["Kronward 5, Berlin", "Kronward 5"],
    ["12,, Garden Lane", "12 Garden Lane"],
    ["Level 2, Hauptstraße 5, Berlin", "Hauptstraße 5"],
    ["Hall 2, 3020 Old Hume Highway, Berrima", "3020 Old Hume Hwy"],
    ["上海市黄浦区中山路12号", "中山路12号"],
    ["세종대로 110, 서울", "세종대로 110"],
  ])("%s: %s", (address, text) => {
    expect(namesPlace(text, at(null, address))).toBe(true);
  });

  it.each([
    ["8 Kangaloon Road, Bowral NSW 2576", "Bowral NSW 2576"],
    ["8 Kangaloon Road, Bowral NSW 2576, Australia", "Bowral, Australia"],
    ["8 Kangaloon Road, Bowral", "18 Kangaloon Road"],
    ["8 Kangaloon Road, Bowral", "Kangaloon"],
    ["Moss Vale Park, NSW", "Moss Vale Park"],
    ["Bowral, NSW, 2576, Australia", "Bowral 2576"],
    ["Bowral, NSW, 2576, Australia", "2576 Australia"],
    ["", "Bowral"],
    ["12 Merrion Road, Ballsbridge, Dublin 4", "Dublin 4"],
    ["12 Merrion Road Dublin 4", "Dublin 4"],
    ["Flat 2, 12 Merrion Road, Dublin 4", "Dublin 4"],
    ["Karlova 1, Praha 1", "Praha 1"],
    ["Karlova 8, Praha 1", "Praha 1"],
    ["12 Main Street, Dublin 4", "Dublin 4"],
    ["12a Main Street, Dublin 4", "Dublin 4"],
    ["8-10 Main Street, Dublin 4", "Dublin 4"],
    ["12 Le Loi, District 1, Ho Chi Minh City", "District 1"],
    ["District 1, Ho Chi Minh City", "District 1"],
    ["SCO 5, Sector 17, Chandigarh", "Sector 17"],
    ["Moss Vale, Bowral", "Moss Vale 2577"],
    ["中山路12号", "南京路12号"],
    ["中山路12号", "中山路15号"],
    ["Shop B12, 8 Main Street", "Table B12"],
    ["", "🎉"],
  ])("but not a town or another number: %s, %s", (address, text) => {
    expect(namesPlace(text, at(null, address))).toBe(false);
  });
});

describe("a venue's name is refused however it is spelled", () => {
  it.each([
    ["St John's Church", "Nuptials at St Johns Church"],
    ["St Johns Church", "St John’s Church"],
    ["Château Wyuna", "Chateau Wyuna"],
    ["Chateau Wyuna", "CHÂTEAU WYUNA"],
    ["Smith & Co", "Smith and Co"],
    ["The Grounds of Alexandria", "Grounds of Alexandria"],
    ["Grounds of Alexandria", "Grounds of the Alexandria"],
    ["Bendooley Estate, Berrima", "Bendooley Estate"],
    ["Bendooley Estate (Berrima)", "bendooley estate"],
    ["The Old Mill, Berrima", "Old Mill"],
    ["(The Mill)", "at the mill"],
    ["The -- Mill", "The Mill"],
    ["Centen\u00ADnial House", "Centennial House"],
    ["Centennial House", "Ceremony at Centen\u00ADnial\u200B House"],
    ["Centennial House", "Centen\u200Dnial House"],
    ["ຫໍພະແກ້ວ", "ງານຫໍພະແກ້ວນີ້"],
    ["Bendooley Estate", `${"\u200B".repeat(600)}Bendooley Estate`],
  ])("%s: %s", (venue, text) => {
    expect(namesPlace(text, at(venue))).toBe(true);
  });

  it.each([
    ["Bowral, NSW", "Bowral"],
    ["The Mill", "Mill Park"],
    ["Bendooley Estate, Berrima", "Berrima"],
    ["", "Bowral"],
    [" , ", "Bowral"],
  ])("but not a town in it: %s, %s", (venue, text) => {
    expect(namesPlace(text, at(venue))).toBe(false);
  });

  it.each([
    ["Byron Bay, NSW", "12 Jonson Street, Byron Bay NSW 2481", "Byron Bay"],
    ["Palm Beach, NSW", "1 Ocean Rd, Palm Beach NSW 2108", "Palm Beach"],
    ["Palm Beach, NSW", "Shop 2, 1 Ocean Rd, Palm Beach NSW 2108", "Palm Beach"],
  ])("lets a venue's town through when the address repeats it: %s, %s", (venue, address, text) => {
    expect(namesPlace(text, at(venue, address))).toBe(false);
  });

  it.each([
    ["Bendooley Estate, Berrima", "Bendooley Estate, 3020 Old Hume Highway", "Bendooley Estate"],
    [
      "Bendooley Estate, Berrima",
      "3020 Old Hume Highway, Bendooley Estate, Berrima NSW",
      "Bendooley Estate",
    ],
    [
      "Bendooley Estate, Berrima",
      "3020 Old Hume Highway, Bendooley Estate Berrima NSW 2577",
      "Bendooley Estate",
    ],
    ["Bendooley Estate, NSW", "3020 Old Hume Highway, Bendooley Estate, NSW", "Bendooley Estate"],
    ["Bendooley Estate, NSW", "Bendooley Estate NSW, 3020 Old Hume Highway", "Bendooley Estate"],
    ["Villa Rosa, Como", "Via Roma, Villa Rosa, Como", "Villa Rosa"],
    ["Villa Rosa, Lake Como", "Via Roma, Villa Rosa Lake Como", "Villa Rosa"],
    ["Villa Rosa, Berrima NSW", "Old Road, Villa Rosa Berrima NSW", "Villa Rosa"],
    ["Bendooley Estate, Berrima", "\nBendooley Estate, 3020 Old Hume Highway", "Bendooley Estate"],
    ["Bendooley Estate, Berrima", ", Bendooley Estate, 3020 Old Hume Highway", "Bendooley Estate"],
    ["Bendooley Estate, NSW", "\nBendooley Estate NSW, 3020 Old Hume Highway", "Bendooley Estate"],
  ])("but refuses a venue its own address names again: %s, %s", (venue, address, text) => {
    expect(namesPlace(text, at(venue, address))).toBe(true);
  });
});

describe("a link is refused with or without its scheme", () => {
  it.each([
    "maps.apple/p/abc",
    "g.page/venue",
    "google.de/maps",
    "maps.google.fr/x",
    "waze.to/x",
    "bit.ly/abc",
    "example\u2024com",
    "RSVP example\u200B.com",
    "ftp://x",
    "WWW.x",
    "St.Kilda.example/x",
    "st.example/x",
    "123.com",
  ])("%s", (text) => {
    expect(namesPlace(text, [])).toBe(true);
  });

  it.each([
    "St. Kilda/Elwood",
    "St.Kilda/Elwood",
    "Mt.Eliza/Frankston",
    "Mr.Smith/Jones",
    "Dinner .late/early",
    "Doors 6.30pm/late",
    "N.S.W/A.C.T",
    "Bowral and/or Berrima",
  ])("but not %s", (text) => {
    expect(namesPlace(text, [])).toBe(false);
  });
});

it("reads the map link's own words as a place", () => {
  const events = [{ venueName: null, address: null, mapsUrl: "secret pin" }];
  expect(namesPlace("the secret pin", events)).toBe(true);
});

it("answers for many texts from one read of the events", () => {
  let reads = 0;
  const saysWhere = placeFinder([
    {
      get venueName() {
        reads += 1;
        return "Bendooley Estate";
      },
      address: null,
      mapsUrl: null,
    },
  ]);
  expect(["Bendooley Estate", "Berrima", "x"].map(saysWhere)).toEqual([true, false, false]);
  expect(reads).toBe(1);
});

it("reads the first eight streets of an address", () => {
  const address = Array.from({ length: 9 }, (_, i) => `${i + 1} Street${"abcdefghi"[i]}`).join(
    ", ",
  );
  expect(namesPlace("8 Streeth", at(null, address))).toBe(true);
  expect(namesPlace("9 Streeti", at(null, address))).toBe(false);
});

describe("isRealDay and formatEventDay", () => {
  it.each([
    ["x2027-03-06", false],
    ["2027-03-00", false],
    ["2000-02-29", true],
  ])("%s is %s", (day, real) => {
    expect(isRealDay(day)).toBe(real);
  });

  it("prints what is not a day as it came", () => {
    expect(formatEventDay("soon")).toBe("soon");
  });
});

it("cuts a long name without leaving a space before the mark", () => {
  expect(eventNameToSend(`${"x".repeat(118)} ${"y".repeat(40)}`)).toBe(`${"x".repeat(118)}…`);
});

it("joins an accent to its letter when a hidden character stood between them", () => {
  expect(cleanLine("Cafe\u200B\u0301")).toBe("Caf\u00E9");
});

it("groups the thousands in a guest number", () => {
  expect(detailRows({ guestCount: 1200 })).toEqual([{ label: "Guests", values: ["About 1,200"] }]);
});
